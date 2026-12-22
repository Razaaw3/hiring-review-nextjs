/** SQLite storage. Uploaded PDFs are kept beside the database, named by content hash. */

import { closeSync, existsSync, mkdirSync, openSync, readSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync, type SQLInputValue, type StatementResultingChanges } from "node:sqlite";
import { splitWords } from "@/server/unicode";

const SCHEMA = `
CREATE TABLE IF NOT EXISTS files (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    sha256 TEXT NOT NULL UNIQUE,
    filename TEXT NOT NULL,
    name TEXT,
    status TEXT NOT NULL,          -- queued, processing, done, unreadable, failed
    reason TEXT,
    pages TEXT, flags TEXT, facts TEXT, notes TEXT,
    model TEXT, prompt_version TEXT,
    created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS corrections (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    file_id INTEGER NOT NULL REFERENCES files(id) ON DELETE CASCADE,
    path TEXT NOT NULL, old TEXT, new TEXT, note TEXT NOT NULL, reviewer TEXT NOT NULL,
    total_before TEXT NOT NULL, total_after TEXT NOT NULL,
    created_at TEXT NOT NULL, undone_at TEXT
);
CREATE TABLE IF NOT EXISTS questions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    question TEXT NOT NULL,
    file_id INTEGER,
    status TEXT NOT NULL,          -- running, needs_confirmation, done, failed
    done INTEGER NOT NULL DEFAULT 0, total INTEGER NOT NULL DEFAULT 0,
    answer TEXT, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS settings (name TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS files_status ON files (status, id);
CREATE INDEX IF NOT EXISTS files_names ON files (id, status, filename, name);
CREATE INDEX IF NOT EXISTS corrections_file ON corrections (file_id);
`;
const STATES = {
  all: "1",
  done: "status = 'done'",
  waiting: "status IN ('queued', 'processing')",
  problem: "status IN ('unreadable', 'failed')",
} as const;
const QUESTIONS = "SELECT q.*, f.name AS person FROM questions q LEFT JOIN files f ON f.id = q.file_id";
const JSON_COLUMNS: ReadonlySet<string> = new Set(["pages", "flags", "facts", "notes", "answer"]);

export type FileState = keyof typeof STATES;
export type FileStatus = "queued" | "processing" | "done" | "unreadable" | "failed";
export type QuestionStatus = "running" | "needs_confirmation" | "done" | "failed";

export interface FileListing {
  id: number;
  filename: string;
  name: string | null;
  status: FileStatus;
  reason: string | null;
  sha256: string;
}

export interface FileRecord extends FileListing {
  pages: string[] | null;
  flags: string[] | null;
  facts: unknown;
  notes: string[] | null;
  model: string | null;
  prompt_version: string | null;
  created_at: string;
}

export interface CorrectionRecord {
  id: number;
  file_id: number;
  path: string;
  old: string | null;
  new: string | null;
  note: string;
  reviewer: string;
  total_before: string;
  total_after: string;
  created_at: string;
  undone_at: string | null;
}

export interface QuestionRecord {
  id: number;
  question: string;
  file_id: number | null;
  status: QuestionStatus;
  done: number;
  total: number;
  answer: object | null;
  created_at: string;
  person: string | null;
}

/** Column names always come from this app's code. Refuse anything else before it reaches SQL. */
function names(values: object): string[] {
  const found = Object.keys(values);
  if (!found.every((name) => /^[a-z_][a-z0-9_]*$/i.test(name))) throw new Error("Invalid column name");
  return found;
}

/** A pattern that finds `word` anywhere, with %, _ and \ meaning only themselves. */
export function like(word: string): string {
  return `%${word.replace(/[\\%_]/g, "\\$&")}%`;
}

function now(): string {
  return new Date().toISOString().replace(/\.\d+Z$/, "+00:00");
}

/** Everything here is synchronous: one thread, so nothing else can run in the middle of a transaction. */
export class Store {
  private readonly uploads: string;
  private readonly db: DatabaseSync;

  constructor(dataDir: string) {
    this.uploads = join(dataDir, "uploads");
    mkdirSync(this.uploads, { recursive: true });
    this.db = new DatabaseSync(join(dataDir, "reviews.sqlite"));
    this.db.exec("PRAGMA busy_timeout = 5000");
    this.db.exec("PRAGMA foreign_keys = ON");
    this.db.exec("PRAGMA journal_mode = WAL");
    this.db.exec("PRAGMA secure_delete = ON"); // deleted resumes must not linger in the file
    this.db.exec(SCHEMA);
  }

  close(): void {
    this.db.close();
  }

  /** Save everything inside together, or nothing. Can be nested. `work` must not be async. */
  transaction<T>(work: () => T): T {
    if (this.db.isTransaction) return work();
    this.db.exec("BEGIN");
    try {
      const result = work();
      this.db.exec("COMMIT");
      return result;
    } catch (error) {
      if (this.db.isTransaction) this.db.exec("ROLLBACK");
      throw error;
    }
  }

  run(sql: string, values: readonly SQLInputValue[] = []): StatementResultingChanges {
    return this.db.prepare(sql).run(...values);
  }

  script(sql: string): void {
    this.db.exec(sql);
  }

  /** The caller names the shape of a row; it must match the columns in `sql`. */
  rows<T>(sql: string, values: readonly SQLInputValue[] = []): T[] {
    return this.db
      .prepare(sql)
      .all(...values)
      .map(
        (row) =>
          Object.fromEntries(
            Object.entries(row).map(([key, value]) => [
              key,
              JSON_COLUMNS.has(key) && typeof value === "string" && value ? JSON.parse(value) : value,
            ]),
          ) as T,
      );
  }

  private insert(table: string, given: Record<string, SQLInputValue>): number {
    const values = { ...given, created_at: now() };
    const columns = names(values);
    const marks = columns.map(() => "?").join(", ");
    const sql = `INSERT INTO ${table} (${columns.join(", ")}) VALUES (${marks})`;
    return Number(this.run(sql, Object.values(values)).lastInsertRowid);
  }

  private update(table: string, rowId: number, values: object): void {
    const columns = names(values)
      .map((name) => `${name} = ?`)
      .join(", ");
    const stored = Object.entries(values).map(([key, value]) =>
      JSON_COLUMNS.has(key) && value !== null ? JSON.stringify(value) : (value as SQLInputValue),
    );
    this.run(`UPDATE ${table} SET ${columns} WHERE id = ?`, [...stored, rowId]);
  }

  // Files
  pdfPath(sha256: string): string {
    return join(this.uploads, `${sha256}.pdf`);
  }

  /** Whether the stored file really is a PDF. A scanned resume is; a renamed web page is not. */
  viewable(sha256: string): boolean {
    const path = this.pdfPath(sha256);
    if (!existsSync(path)) return false;
    const file = openSync(path, "r");
    try {
      const start = Buffer.alloc(5);
      readSync(file, start, 0, 5, 0);
      return start.toString("latin1") === "%PDF-";
    } finally {
      closeSync(file);
    }
  }

  addFile(sha256: string, filename: string, content: Uint8Array): number {
    return this.transaction(() => {
      const fileId = this.insert("files", { sha256, filename, status: "queued" });
      writeFileSync(this.pdfPath(sha256), content);
      return fileId;
    });
  }

  updateFile(fileId: number, values: Partial<Omit<FileRecord, "id">>): void {
    this.update("files", fileId, values);
  }

  /** Complete records, a few at a time, so that many resumes never fill the memory. */
  *files(state: FileState = "all"): Generator<FileRecord> {
    const sql = `SELECT * FROM files WHERE id > ? AND ${STATES[state]} ORDER BY id LIMIT 100`;
    let last = 0;
    for (;;) {
      const found = this.rows<FileRecord>(sql, [last]);
      if (!found.length) return;
      yield* found;
      last = found[found.length - 1].id;
    }
  }

  /** Number and candidate name of every assessed resume, read a few at a time. */
  *names(): Generator<{ id: number; name: string }> {
    const sql = "SELECT id, name FROM files WHERE id > ? AND status = 'done' ORDER BY id LIMIT 5000";
    let last = 0;
    for (;;) {
      const found = this.rows<{ id: number; name: string }>(sql, [last]);
      if (!found.length) return;
      yield* found;
      last = found[found.length - 1].id;
    }
  }

  /** Names and states only, newest first, and how many match in all. */
  listFiles(state: FileState = "all", search = "", offset = 0, limit = -1): [FileListing[], number] {
    let condition: string = STATES[state];
    const values: SQLInputValue[] = [];
    for (const word of splitWords(search)) {
      condition += " AND (filename LIKE ? ESCAPE '\\' OR name LIKE ? ESCAPE '\\')";
      values.push(like(word), like(word));
    }
    const total = this.rows<{ n: number }>(`SELECT COUNT(*) AS n FROM files WHERE ${condition}`, values)[0].n;
    const rows = this.rows<FileListing>(
      `SELECT id, filename, name, status, reason, sha256 FROM files WHERE ${condition} ` +
        "ORDER BY id DESC LIMIT ? OFFSET ?",
      [...values, limit, offset],
    );
    return [rows, total];
  }

  fileCounts(): Record<FileState, number> {
    const sizes: Partial<Record<FileStatus, number>> = {};
    let all = 0;
    for (const { status, n } of this.rows<{ status: FileStatus; n: number }>(
      "SELECT status, COUNT(*) AS n FROM files GROUP BY status",
    )) {
      sizes[status] = n;
      all += n;
    }
    return {
      all,
      done: sizes.done ?? 0,
      waiting: (sizes.queued ?? 0) + (sizes.processing ?? 0),
      problem: (sizes.unreadable ?? 0) + (sizes.failed ?? 0),
    };
  }

  // Small settings of the database itself
  setting(name: string): string | null {
    return this.rows<{ value: string }>("SELECT value FROM settings WHERE name = ?", [name])[0]?.value ?? null;
  }

  saveSetting(name: string, value: string): void {
    this.run("INSERT OR REPLACE INTO settings VALUES (?, ?)", [name, value]);
  }

  file(fileId: number): FileRecord | null {
    return this.rows<FileRecord>("SELECT * FROM files WHERE id = ?", [fileId])[0] ?? null;
  }

  fileByHash(sha256: string): FileRecord | null {
    return this.rows<FileRecord>("SELECT * FROM files WHERE sha256 = ?", [sha256])[0] ?? null;
  }

  deleteFile(fileId: number): void {
    const record = this.file(fileId);
    if (!record) return;
    this.transaction(() => {
      this.run("DELETE FROM files WHERE id = ?", [fileId]);
      this.run("DELETE FROM questions"); // answers can quote the deleted resume
    });
    rmSync(this.pdfPath(record.sha256), { force: true });
    this.db.exec("PRAGMA wal_checkpoint(TRUNCATE)"); // also clear it from the write-ahead log
  }

  // Corrections
  addCorrection(values: Omit<CorrectionRecord, "id" | "created_at" | "undone_at">): number {
    return this.insert("corrections", { ...values });
  }

  corrections(fileId: number | null = null): CorrectionRecord[] {
    if (fileId === null) return this.rows("SELECT * FROM corrections ORDER BY id");
    return this.rows("SELECT * FROM corrections WHERE file_id = ? ORDER BY id", [fileId]);
  }

  undoCorrection(correctionId: number): void {
    this.update("corrections", correctionId, { undone_at: now() });
  }

  // Questions
  addQuestion(question: string, fileId: number | null): number {
    return this.insert("questions", { question, file_id: fileId, status: "running" });
  }

  updateQuestion(questionId: number, values: Partial<Omit<QuestionRecord, "id" | "person" | "created_at">>): void {
    this.update("questions", questionId, values);
  }

  question(questionId: number): QuestionRecord | null {
    return this.rows<QuestionRecord>(`${QUESTIONS} WHERE q.id = ?`, [questionId])[0] ?? null;
  }

  questions(): QuestionRecord[] {
    return this.rows<QuestionRecord>(`${QUESTIONS} ORDER BY q.id DESC LIMIT 50`).reverse();
  }
}
