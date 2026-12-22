/**
 * Answer questions about one resume or the whole batch.
 *
 * Code decides which resumes are covered, checks every citation, and counts results.
 */

import { setImmediate as breathe } from "node:timers/promises";
import { wrapResume } from "../extraction/prompt";
import { type Provider, ProviderError } from "../providers";
import { ResumeText } from "../quotes";
import type { Review, Reviews } from "../reviews";
import { calculateTenure } from "../scoring/dates";
import { type Evidence, GATES, Gate, Rating, describeOff } from "../scoring/results";
import { rateCriterion } from "../scoring/rules";
import { casefold } from "../text";
import { ANSWER, Answer, CHECK, type Claim, ClaimSource, Criterion, Label, Mode, PLAN, Plan, Refusal } from "./prompts";

const MAX_NAMED = 5;
/** Names shown for each label in one answer. Tests make it smaller. */
export const LIMITS = { listed: 200 };

interface FoundCitation {
  section: string;
  quote: string;
  page: number | null;
}
export interface CheckedClaim {
  text: string;
  label: Label;
  source: ClaimSource;
  citations: FoundCitation[];
  warning?: string;
}
interface PersonAnswer {
  id: number;
  name: string;
  filename: string;
  claims: CheckedClaim[];
}
interface Unassessed {
  filename: string;
  reason: string | null;
}
type Refused = Exclude<Refusal, "none">;
type CheckResult = PersonAnswer | Unassessed | { refusal: Refused };

const REFUSED: Record<Refused, { kind: string; flag: string; message: string }> = {
  [Refusal.PERSONAL_TRAIT]: {
    kind: "message",
    flag: "Declined",
    message: "This tool does not judge or sort candidates by personal traits such as age, gender or nationality.",
  },
  [Refusal.OFF_TOPIC]: {
    kind: "message",
    flag: "Off topic",
    message:
      "This question is not about the candidates. Ask about their experience, skills, education, scores or ranking.",
  },
};
const LABEL_FOR: Record<Rating, Label> = {
  [Rating.YES]: Label.DOCUMENTED,
  [Rating.MAYBE]: Label.UNCERTAIN,
  [Rating.NO]: Label.NOT_FOUND,
};

export function calculatedFacts(review: Review): string {
  const { score } = review;
  const lines = ["Calculated by code (not written in the resume):"];
  for (const job of review.facts.jobs) {
    const tenure = calculateTenure(job.start_text, job.end_text);
    const dates = [job.start_text, job.end_text].filter(Boolean).join(" - ") || "no dates";
    const ongoing = tenure.ongoing ? ", ongoing on December 16, 2026" : "";
    lines.push(`- Tenure as ${job.title} at ${job.employer} (${dates}): ${tenure.label}${ongoing}`);
  }
  for (const [label, item] of [
    ["Customer materials invoicing", score.materials_invoicing],
    ["AR follow-through", score.ar_follow_through],
    ["Payroll", score.payroll],
    ["Vendor AP (not scored)", score.vendor_ap],
  ] as const) {
    const missing = item.missing_fact ? ` Missing: ${item.missing_fact}.` : "";
    const points = `${item.points.toFixed(2)} of ${item.maximum.toFixed(2)} points`;
    lines.push(`- ${label}: ${item.rating}, ${points}. ${item.explanation}${missing}`);
  }
  lines.push(`- Accounting degree gate: ${score.accounting_degree.status}. ${score.accounting_degree.explanation}`);
  lines.push(`- Advanced Excel gate: ${score.advanced_excel.status}. ${score.advanced_excel.explanation}`);
  lines.push(`- Total: ${score.total.toFixed(2)} of ${score.maximum.toFixed(2)}`);
  const changed = describeOff(score.off);
  if (changed) lines.push(`- ${changed} What is turned off does not count toward the total or rank.`);
  return lines.join("\n");
}

function numbers(text: string): Set<string> {
  return new Set((text.match(/\p{Nd}[\p{Nd},]*(?:\.\p{Nd}+)?/gu) ?? []).map((n) => n.replaceAll(",", "")));
}

/** Keep only citations found in the resume, and lower the label when support is missing. */
export function checkClaim(claim: Claim, text: ResumeText, calculated: string): CheckedClaim {
  const citations: FoundCitation[] = [];
  for (const item of claim.citations) {
    const found = text.find(item.quote, 3);
    if (found) {
      citations.push({ section: text.section(item.section, found.excerpt), quote: found.excerpt, page: found.page });
    }
  }
  const result: CheckedClaim = { text: claim.text, label: claim.label, source: claim.source, citations };
  if (claim.label === Label.NOT_FOUND) return { ...result, citations: [] };

  const calculatedClaim = claim.source === ClaimSource.CALCULATED;
  if (citations.length === 0 && !calculatedClaim) {
    return {
      ...result,
      text: "An answer was withheld because its source could not be found in the resume.",
      label: Label.UNCERTAIN,
    };
  }
  const known = numbers(calculated);
  if (!calculatedClaim) for (const number of numbers(text.pages.join("\n"))) known.add(number);
  const unknown = [...numbers(claim.text)].filter((number) => !known.has(number));
  if (unknown.length === 0) return result;
  if (calculatedClaim) {
    return {
      ...result,
      text: "An answer was withheld because its figures do not match the calculated results.",
      label: Label.UNCERTAIN,
    };
  }
  return { ...result, label: Label.UNCERTAIN, warning: `Not written in the resume: ${unknown.sort().join(", ")}` };
}

/** Runs work in the background, a few pieces at a time. */
class Pool {
  private readonly queue: (() => Promise<void>)[] = [];
  private readonly running = new Set<Promise<void>>();
  private closed = false;

  constructor(private readonly size: number) {}

  /** `work` starts later, never inside this call, and must not throw. */
  submit(work: () => Promise<void>): void {
    if (this.closed) return;
    this.queue.push(work);
    queueMicrotask(() => this.next());
  }

  private next(): void {
    while (this.running.size < this.size) {
      const work = this.queue.shift();
      if (!work) return;
      const task = work().finally(() => {
        this.running.delete(task);
        this.next();
      });
      this.running.add(task);
    }
  }

  async idle(): Promise<void> {
    while (this.queue.length > 0 || this.running.size > 0) {
      await Promise.all(this.running);
      await breathe();
    }
  }

  /** Drops what has not started and waits for the rest. */
  async close(): Promise<void> {
    this.closed = true;
    this.queue.length = 0;
    await this.idle();
  }
}

export class QuestionService {
  private readonly store: Reviews["store"];
  private readonly questions = new Pool(2);
  private readonly checks: Pool;
  private closing = false;

  constructor(private readonly reviews: Reviews) {
    this.store = reviews.store;
    this.checks = new Pool(Math.max(1, reviews.settings.concurrency));
    for (const item of this.store.questions()) {
      if (item.status === "running") this.fail(item.id, "The app restarted before this was answered. Ask again.");
    }
  }

  async idle(): Promise<void> {
    await this.questions.idle();
    await this.checks.idle();
  }

  async close(): Promise<void> {
    this.closing = true;
    await this.questions.close();
    await this.checks.close();
  }

  ask(question: string, fileId: number | null): number {
    const id = this.store.addQuestion(question, fileId);
    this.questions.submit(() => this.guard(id, () => this.answer(id, question, fileId)));
    return id;
  }

  confirm(questionId: number): void {
    const item = this.store.question(questionId);
    if (!item) return;
    this.store.updateQuestion(questionId, { status: "running" });
    this.questions.submit(() => this.guard(questionId, () => this.perResume(questionId, item.question)));
  }

  private fail(questionId: number, message: string): void {
    this.store.updateQuestion(questionId, { status: "failed", answer: { message } });
  }

  private async guard(questionId: number, work: () => Promise<object | null>): Promise<void> {
    try {
      const answer = await work();
      if (answer !== null) this.store.updateQuestion(questionId, { status: "done", answer });
    } catch (error) {
      if (error instanceof ProviderError) return this.fail(questionId, error.message);
      console.error(`Could not answer question ${questionId}`, error);
      this.fail(questionId, "An unexpected error occurred. Try again.");
    }
  }

  private provider(): Provider {
    if (!this.reviews.provider) throw new ProviderError(this.reviews.providerError ?? "The AI is not set up.");
    return this.reviews.provider;
  }

  private async answer(questionId: number, question: string, fileId: number | null): Promise<object | null> {
    if (fileId !== null) {
      const review = this.reviews.review(fileId);
      if (!review) {
        return { kind: "message", message: "This resume could not be assessed, so it cannot be answered from." };
      }
      return this.aboutPeople(question, [review]);
    }
    const { ranked } = this.reviews.index.overview();
    if (!ranked) return { kind: "message", message: "No resumes have been assessed yet." };
    const named = this.named(question);
    if (named.length > 0) return this.aboutPeople(question, named);

    const plan = await this.provider().complete(PLAN, question, Plan);
    if (plan.mode === Mode.DECLINED) return REFUSED[Refusal.PERSONAL_TRAIT];
    if (plan.mode === Mode.OFF_TOPIC) return REFUSED[Refusal.OFF_TOPIC];
    if (plan.mode === Mode.RANKING) return this.ranking(plan.top || 10);
    if (plan.mode === Mode.CRITERION && plan.criterion) {
      return this.criterion(plan.criterion, Math.max(plan.minimum_months ?? 0, 0));
    }
    if (ranked > this.reviews.settings.confirm_above) {
      this.store.updateQuestion(questionId, { status: "needs_confirmation", total: ranked });
      return null;
    }
    return this.perResume(questionId, question);
  }

  /** Resumes whose candidate is named in the question. Too many matches means a batch question. */
  private named(question: string): Review[] {
    const asked = new Set(words(question));
    const named: number[] = [];
    for (const person of this.store.names()) {
      const parts = words(person.name ?? "").filter((word) => Array.from(word).length > 1);
      if (parts.length >= 2 && asked.has(parts[0]) && asked.has(parts[parts.length - 1])) {
        named.push(person.id);
        if (named.length > MAX_NAMED) return [];
      }
    }
    return named.map((id) => this.reviews.review(id)).filter((review) => review !== null);
  }

  private async askResume(instructions: string, question: string, review: Review) {
    const calculated = calculatedFacts(review);
    const pages = review.file.pages ?? [];
    const message = `${wrapResume(pages.join("\n"))}\n\n${calculated}\n\nQuestion: ${question}`;
    const answer = await this.provider().complete(instructions, message, Answer);
    const text = new ResumeText(pages);
    return { refusal: answer.refusal, claims: answer.claims.map((claim) => checkClaim(claim, text, calculated)) };
  }

  private async aboutPeople(question: string, reviews: Review[]): Promise<object> {
    const people: PersonAnswer[] = [];
    for (const review of reviews) {
      const { refusal, claims } = await this.askResume(ANSWER, question, review);
      if (refusal !== Refusal.NONE) return REFUSED[refusal];
      people.push({ ...person(review), claims: claims.length > 0 ? claims : [nothingFound()] });
    }
    return { kind: "people", people };
  }

  /** Files without a result: how many in all, and the first of them by name. */
  private notAssessed(failed: Unassessed[] = []) {
    const [problems, problemCount] = this.store.listFiles("problem", "", 0, LIMITS.listed);
    const [waiting, waitingCount] = this.store.listFiles("waiting", "", 0, LIMITS.listed);
    const files: Unassessed[] = [
      ...problems.map((f) => ({ filename: f.filename, reason: f.reason })),
      ...waiting.map((f) => ({ filename: f.filename, reason: "Still being processed." })),
      ...failed,
    ];
    const count = problemCount + waitingCount + failed.length;
    return { not_assessed: files.slice(0, LIMITS.listed), not_assessed_count: count };
  }

  /** Combine results. Everyone is counted; very long lists name only the first of each label. */
  private async batch(
    method: string,
    people: Iterable<PersonAnswer> | AsyncIterable<PersonAnswer>,
    failed: Unassessed[] = [],
  ): Promise<object> {
    const labels = Object.values(Label);
    const counts = Object.fromEntries(labels.map((label) => [label, 0])) as Record<Label, number>;
    const listed = Object.fromEntries(labels.map((label) => [label, []])) as unknown as Record<Label, PersonAnswer[]>;
    for await (const one of people) {
      const { label } = one.claims[0];
      counts[label] += 1;
      if (listed[label].length < LIMITS.listed) listed[label].push(one);
    }
    return {
      kind: "batch",
      method,
      reviewed: labels.reduce((sum, label) => sum + counts[label], 0),
      ...this.notAssessed(failed),
      counts,
      people: labels.flatMap((label) => listed[label]),
    };
  }

  private ranking(top: number): object {
    const { off } = this.reviews;
    const gated = !Object.keys(GATES).every((gate) => off.has(gate));
    const rows = this.reviews.index.top(Math.min(Math.max(top, 1), LIMITS.listed)).map((c) => ({
      rank: c.rank,
      id: c.id,
      name: c.name,
      total: c.total,
      gates: gated ? c.meets_both_gates : null,
    }));
    const reviewed = this.reviews.index.overview().ranked;
    return { kind: "ranking", method: describeOff(off), rows, reviewed, ...this.notAssessed() };
  }

  private criterion(criterion: Criterion, months: number): Promise<object> {
    const period = months ? ` in one job of at least ${months} months` : "";
    const people = this.checkEveryone(criterion, months);
    return this.batch(`Checked the verified facts of every resume${period}.`, people);
  }

  private async *checkEveryone(criterion: Criterion, months: number): AsyncGenerator<PersonAnswer> {
    let done = 0;
    for (const review of this.reviews.assessed()) {
      yield checkCriterion(review, criterion, months);
      done += 1;
      if (done % 20 === 0) await breathe(); // let other requests through during a long list
    }
  }

  private async perResume(questionId: number, question: string): Promise<object | null> {
    const ids = Array.from(this.store.names(), (one) => one.id);
    this.store.updateQuestion(questionId, { total: ids.length, done: 0 });
    let stopped = false;
    const results = ids.map((id) => {
      const { promise, resolve, reject } = Promise.withResolvers<CheckResult | null>();
      promise.catch(() => {}); // handled below, when its turn comes
      this.checks.submit(async () => {
        if (stopped || this.closing) return resolve(null);
        await this.checkOne(question, id).then(resolve, reject);
      });
      return promise;
    });
    const people: PersonAnswer[] = [];
    const failed: Unassessed[] = [];
    try {
      for (const [index, promise] of results.entries()) {
        const result = await promise;
        if (result === null) return null; // closing: the question is marked as interrupted at the next start
        if ("refusal" in result) return REFUSED[result.refusal];
        if ("reason" in result) failed.push(result);
        else people.push(result);
        this.store.updateQuestion(questionId, { done: index + 1 });
      }
    } finally {
      stopped = true;
    }
    return this.batch("Checked each resume separately against the question.", people, failed);
  }

  /** One person's answer, or the reason there is none, or why the question should not be answered. */
  private async checkOne(question: string, fileId: number): Promise<CheckResult> {
    const review = this.reviews.review(fileId);
    if (!review) return { filename: `Resume ${fileId}`, reason: "It was deleted during the check." };
    try {
      const { refusal, claims } = await this.askResume(CHECK, question, review);
      if (refusal !== Refusal.NONE) return { refusal };
      return { ...person(review), claims: claims.length > 0 ? claims.slice(0, 1) : [nothingFound()] };
    } catch (error) {
      if (error instanceof ProviderError) return { filename: review.file.filename, reason: error.message };
      throw error;
    }
  }
}

/** Words in small letters. Digits and accents that stand alone are not part of a word. */
function words(text: string): string[] {
  return casefold(text).match(/[\p{L}\p{Nl}\p{No}]+/gu) ?? [];
}

function person(review: Review): Omit<PersonAnswer, "claims"> {
  return { id: review.file.id, name: review.file.name ?? "", filename: review.file.filename };
}

function checkCriterion(review: Review, criterion: Criterion, months: number): PersonAnswer {
  const text = new ResumeText(review.file.pages ?? []);
  let label: Label;
  let claim: string;
  let evidence: readonly Evidence[];
  if (criterion === Criterion.ACCOUNTING_DEGREE || criterion === Criterion.ADVANCED_EXCEL) {
    const gate = review.score[criterion];
    label = gate.status === Gate.MET ? Label.DOCUMENTED : Label.NOT_FOUND;
    if (gate.status === Gate.UNVERIFIED && gate.evidence.length > 0) label = Label.UNCERTAIN;
    claim = `${gate.status}: ${gate.explanation}`;
    evidence = gate.evidence;
  } else {
    const result = rateCriterion(criterion, review.facts, months);
    label = LABEL_FOR[result.rating];
    const counted = result.evidence.filter((e) => e.status === "counted");
    evidence = counted.length > 0 ? counted : result.evidence;
    claim = result.explanation;
    if (counted.length > 0) {
      const [job] = counted;
      const where = [...new Set([job.title, job.employer, job.dates].filter(Boolean))].join(", ");
      claim = `${where} (calculated tenure: ${job.tenure}). ${claim}`;
    }
    if (result.missing_fact) claim += ` Missing: ${result.missing_fact}.`;
  }
  const citations = evidence.slice(0, 3).map((item) => ({
    section: item.section,
    quote: item.quote,
    page: text.find(item.quote)?.page ?? null,
  }));
  return { ...person(review), claims: [{ text: claim, label, source: ClaimSource.RESUME, citations }] };
}

function nothingFound(): CheckedClaim {
  return {
    text: "The resume does not answer this.",
    label: Label.NOT_FOUND,
    source: ClaimSource.RESUME,
    citations: [],
  };
}
