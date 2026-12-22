import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test } from "vitest";
import { Store } from "@/server/store";

const PDF = new TextEncoder().encode("%PDF-1.7 test");
let folder: string;
let store: Store;

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "store-"));
  store = new Store(folder);
});

afterEach(() => {
  store.close();
  rmSync(folder, { recursive: true });
});

test("a stored database opens again with everything in it", () => {
  const id = store.addFile("a", "Ann Lee.pdf", PDF);
  store.updateFile(id, { name: "Ann Lee", status: "done", pages: ["one", "two"], flags: [], facts: { jobs: [] } });
  const question = store.addQuestion("Who?", id);
  store.updateQuestion(question, { status: "done", answer: { kind: "text" } });
  store.saveSetting("rules_off", "[]");
  store.close();
  store = new Store(folder);
  expect(store.file(id)).toMatchObject({ pages: ["one", "two"], flags: [], facts: { jobs: [] }, notes: null });
  expect(store.fileByHash("a")?.id).toBe(id);
  expect(store.questions()).toMatchObject([{ person: "Ann Lee", answer: { kind: "text" }, done: 0 }]);
  expect(store.setting("rules_off")).toBe("[]");
  expect(store.viewable("a")).toBe(true);
  expect(store.viewable("b")).toBe(false);
});

test("nested transactions are undone together", () => {
  expect(() =>
    store.transaction(() => {
      store.saveSetting("outer", "1");
      store.transaction(() => store.saveSetting("inner", "1"));
      throw new Error("stop");
    }),
  ).toThrow("stop");
  expect([store.setting("outer"), store.setting("inner")]).toEqual([null, null]);
  store.transaction(() => store.transaction(() => store.saveSetting("inner", "2")));
  expect(store.setting("inner")).toBe("2");
});

test("deleting a file removes its PDF, its corrections and every question", () => {
  const id = store.addFile("a", "a.pdf", PDF);
  store.addQuestion("Who?", null);
  store.addCorrection({
    file_id: id,
    path: "jobs.0.end_text",
    old: null,
    new: "Present",
    note: "",
    reviewer: "R",
    total_before: "0.00",
    total_after: "10.00",
  });
  store.deleteFile(id);
  expect(store.file(id)).toBeNull();
  expect(store.questions()).toEqual([]);
  expect(store.corrections()).toEqual([]);
  expect(existsSync(store.pdfPath("a"))).toBe(false);
});

test("files are listed newest first, searched literally and counted by state", () => {
  const first = store.addFile("a", "100%_a.pdf", PDF);
  const second = store.addFile("b", "b.pdf", PDF);
  store.updateFile(second, { status: "failed", reason: "x" });
  expect(store.listFiles()[0].map((f) => f.id)).toEqual([second, first]);
  expect(store.listFiles("all", "%_")).toMatchObject([[{ id: first }], 1]);
  expect(store.listFiles("all", "", 1, 1)).toMatchObject([[{ id: first }], 2]);
  expect(store.fileCounts()).toEqual({ all: 2, done: 0, waiting: 1, problem: 1 });
});

test("only plain column names reach the database", () => {
  expect(() => store.updateFile(1, { "name = 1 --": "x" } as object)).toThrow("Invalid column name");
});
