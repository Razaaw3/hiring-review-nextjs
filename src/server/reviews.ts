/** Main workflow: upload, read, extract, score, rank, correct and find duplicates. */

import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { setImmediate as nextTurn } from "node:timers/promises";
import { ConfigurationError, type Settings } from "@/server/config";
import { applyAll, applyCorrection, InvalidCorrection, readValue } from "@/server/corrections";
import { PROMPT_VERSION } from "@/server/extraction/prompt";
import { extractFacts } from "@/server/extraction/service";
import { ResumeFacts } from "@/server/facts";
import { candidateName, contactKeys } from "@/server/ingest/identity";
import { readPdf, UnreadableFile } from "@/server/ingest/reader";
import { createProvider, type Provider, ProviderError } from "@/server/providers";
import { RankingIndex } from "@/server/ranking-index";
import { scoreJson } from "@/server/score-json";
import { GATES, type Score, SCORED } from "@/server/scoring/results";
import { scoreResume } from "@/server/scoring/rules";
import { type CorrectionRecord, type FileRecord, Store } from "@/server/store";
import { casefold } from "@/server/text";
import { splitWords } from "@/server/unicode";

/**
 * Raise this ("ts-2", "ts-3", ...) whenever a change to `scoring/`, `score-json.ts`, `ranking-index.ts` or this
 * file alters scores, order or the stored summary. Every resume is then scored again at the next start.
 */
export const SCORING_VERSION = "ts-1";

/** One assessed resume, with any reviewer corrections applied. */
export interface Review {
  file: FileRecord;
  facts: ResumeFacts;
  score: Score;
}

export type UploadResult =
  { filename: string; result: "added"; id: number } | { filename: string; result: "duplicate"; duplicate_of: string };

export class InvalidRules extends Error {
  override name = "InvalidRules";
}

export class Reviews {
  readonly store: Store;
  readonly index: RankingIndex;
  readonly provider: Provider | null;
  readonly providerError: string | null = null;
  private readonly queue: number[] = [];
  private readonly waiters: (() => void)[] = [];
  private running = 0;
  private closed = false;

  constructor(
    readonly settings: Settings,
    provider: Provider | null = null,
  ) {
    if (!provider) {
      try {
        provider = createProvider(settings);
      } catch (error) {
        if (!(error instanceof ConfigurationError)) throw error;
        this.providerError = error.message;
      }
    }
    this.provider = provider;
    this.store = new Store(settings.data_dir);
    this.index = new RankingIndex(this.store);
    this.store.transaction(() => this.rebuildIndex());
    for (const file of this.store.listFiles("waiting")[0]) this.submit(file.id); // interrupted by a restart
  }

  /** Files being processed are finished; queued ones continue at the next start. */
  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    this.queue.length = 0;
    await this.idle();
    this.store.close();
  }

  /** Resolves when nothing is being processed or waiting. */
  idle(): Promise<void> {
    if (!this.running && !this.queue.length) return Promise.resolve();
    return new Promise((resolve) => this.waiters.push(resolve));
  }

  // Background work, a few files at a time
  private submit(fileId: number): void {
    if (this.closed || this.queue.includes(fileId)) return;
    this.queue.push(fileId);
    if (this.running < Math.max(1, this.settings.concurrency)) void this.work();
  }

  private async work(): Promise<void> {
    this.running += 1;
    await nextTurn(); // let the upload be answered first
    for (let fileId = this.queue.shift(); fileId !== undefined; fileId = this.queue.shift()) {
      await this.process(fileId);
    }
    this.running -= 1;
    if (!this.running) for (const resolve of this.waiters.splice(0)) resolve();
  }

  // Upload and processing
  /** Store a file and queue it. An identical file is reported, not added again. */
  upload(filename: string, content: Uint8Array): UploadResult {
    const sha256 = createHash("sha256").update(content).digest("hex");
    const existing = this.store.fileByHash(sha256);
    if (existing) return { filename, result: "duplicate", duplicate_of: existing.filename };
    const limit = this.settings.max_file_mb;
    if (content.length > limit * 1024 * 1024) {
      const id = this.store.addFile(sha256, filename, new Uint8Array());
      this.store.updateFile(id, { status: "unreadable", reason: `The file is larger than ${limit} MB.` });
      return { filename, result: "added", id };
    }
    const id = this.store.addFile(sha256, filename, content);
    this.submit(id);
    return { filename, result: "added", id };
  }

  retry(fileId: number): void {
    this.store.updateFile(fileId, { status: "queued", reason: null });
    this.submit(fileId);
  }

  async process(fileId: number): Promise<void> {
    try {
      await this.readAndScore(fileId);
    } catch (error) {
      if (!this.store.file(fileId)) return; // deleted meanwhile
      if (error instanceof ProviderError) {
        this.store.updateFile(fileId, { status: "failed", reason: error.message });
        return;
      }
      console.error(`Could not process file ${fileId}`, error);
      this.store.updateFile(fileId, { status: "failed", reason: "An unexpected error occurred. Try again." });
    }
  }

  private async readAndScore(fileId: number): Promise<void> {
    const file = this.store.file(fileId);
    if (!file) return;
    this.store.updateFile(fileId, { status: "processing" });
    let read: Awaited<ReturnType<typeof readPdf>>;
    try {
      read = await readPdf(await readFile(this.store.pdfPath(file.sha256)));
    } catch (error) {
      if (!(error instanceof UnreadableFile)) throw error;
      this.store.updateFile(fileId, { status: "unreadable", reason: error.message });
      return;
    }
    const name = candidateName(read.text, file.filename);
    this.store.updateFile(fileId, { name, pages: read.pages, flags: read.flags });
    if (!this.provider) throw new ProviderError(this.providerError ?? "No AI provider is set up.");
    if (!this.store.file(fileId)) return; // deleted meanwhile: do not send it anywhere
    const verified = await extractFacts(read.pages, name, this.provider);
    this.store.transaction(() => {
      this.store.updateFile(fileId, {
        status: "done",
        facts: verified.facts,
        notes: verified.notes,
        model: `${this.provider?.name}: ${this.provider?.model}`,
        prompt_version: PROMPT_VERSION,
      });
      const review = this.review(fileId);
      if (review) this.put(review); // none when the file was deleted meanwhile
    });
  }

  delete(fileId: number): void {
    this.index.remove(fileId);
    this.store.deleteFile(fileId);
  }

  // The stored ranking
  private put({ file, score }: Review): void {
    const shown = file.name ?? file.filename;
    const name = splitWords(casefold(shown)).join(" ");
    const keys = new Set(contactKeys((file.pages ?? []).join("\n")));
    if (name.includes(" ")) keys.add(name);
    const flags = [...score.flags, ...(file.flags ?? []), ...(file.notes ?? [])];
    this.index.put(file.id, shown, 0 - Math.round(score.total * 100), { ...scoreJson(score), flags }, keys);
  }

  /** Score everyone again when the scoring code or the chosen rules have changed since the ranking was stored. */
  private rebuildIndex(): void {
    const version = [SCORING_VERSION, ...[...this.off].sort()].join(" ");
    if (this.store.setting("ranking_version") === version) return;
    for (const review of this.assessed()) this.put(review);
    this.store.saveSetting("ranking_version", version);
  }

  // The rules a reviewer can turn off
  get off(): ReadonlySet<string> {
    return new Set(JSON.parse(this.store.setting("rules_off") ?? "[]") as string[]);
  }

  /** Choose the checks and gates that do not count, and rank everyone again. All of it is saved, or none. */
  turnOff(names: ReadonlySet<string>): void {
    const known = new Set([...Object.keys(SCORED), ...Object.keys(GATES)]);
    const unknown = [...names].filter((name) => !known.has(name)).sort();
    if (unknown.length) throw new InvalidRules(`Unknown check: ${unknown[0]}.`);
    if (Object.keys(SCORED).every((name) => names.has(name))) {
      throw new InvalidRules("Keep at least one scored check on.");
    }
    this.store.transaction(() => {
      this.store.saveSetting("rules_off", JSON.stringify([...names].sort()));
      this.rebuildIndex();
    });
  }

  // Results
  private assess(file: FileRecord, corrections: CorrectionRecord[], off: ReadonlySet<string>): Review {
    const facts = applyAll(ResumeFacts.parse(file.facts), corrections);
    return { file, facts, score: scoreResume(facts, off) };
  }

  review(fileId: number): Review | null {
    const file = this.store.file(fileId);
    if (file?.status !== "done") return null;
    return this.assess(file, this.store.corrections(fileId), this.off);
  }

  /** Every assessed resume, read a few at a time. */
  *assessed(): Generator<Review> {
    for (const file of this.store.files("done")) {
      yield this.assess(file, this.store.corrections(file.id), this.off);
    }
  }

  // Corrections
  correct(fileId: number, path: string, value: string | null, note: string, reviewer: string): Review {
    const before = this.review(fileId);
    if (!before) throw new InvalidCorrection("This resume has no score to correct.");
    const old = readValue(before.facts, path);
    const corrected = applyCorrection(before.facts, path, value);
    const changed = readValue(corrected, path);
    if (changed === old) throw new InvalidCorrection("The value is unchanged.");
    return this.store.transaction(() => {
      this.store.addCorrection({
        file_id: fileId,
        path,
        old,
        new: changed,
        note,
        reviewer,
        total_before: before.score.total.toFixed(2),
        total_after: scoreResume(corrected, before.score.off).total.toFixed(2),
      });
      return this.refresh(fileId);
    });
  }

  undo(fileId: number, correctionId: number): void {
    if (!this.store.corrections(fileId).some((c) => c.id === correctionId && !c.undone_at)) {
      throw new InvalidCorrection("This correction does not exist or was already undone.");
    }
    this.store.transaction(() => {
      this.store.undoCorrection(correctionId);
      this.refresh(fileId);
    });
  }

  private refresh(fileId: number): Review {
    const review = this.review(fileId);
    if (!review) throw new InvalidCorrection("This resume has no score to correct.");
    this.put(review);
    return review;
  }
}
