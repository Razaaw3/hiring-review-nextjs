import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import ExcelJS from "exceljs";
import { afterEach, beforeEach, expect, test } from "vitest";
import { buildWorkbook } from "@/server/export";
import { Reviews } from "@/server/reviews";
import { Store } from "@/server/store";
import { FakeAI } from "../helpers/fake-ai";

const SETTINGS = {
  provider: "anthropic",
  model: null,
  password: null,
  production: false,
  concurrency: 2,
  requests_per_minute: null,
  max_file_mb: 10,
  max_files: 500,
  confirm_above: 25,
};
let folder: string;
let reviews: Reviews;

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "export-"));
  const store = new Store(folder);
  for (const [name, note] of [
    ["Ann Lee", "=1+1"],
    ["Bo Ray", "note"],
  ]) {
    const id = store.addFile(name, `${name}.pdf`, new Uint8Array());
    const facts = { jobs: [], education: [], excel: [], unlinked: [] };
    store.updateFile(id, { name, status: "done", pages: ["text"], flags: [], notes: [note], facts });
  }
  const bad = store.addFile("bad", "=bad.pdf", new Uint8Array());
  store.updateFile(bad, { status: "unreadable", reason: "No text." });
  store.close();
  reviews = new Reviews({ ...SETTINGS, data_dir: folder }, new FakeAI());
});

afterEach(async () => {
  await reviews.close();
  rmSync(folder, { recursive: true });
});

async function open(maxRows?: number): Promise<ExcelJS.Workbook> {
  const book = new ExcelJS.Workbook();
  const content = await buildWorkbook(reviews, maxRows);
  await book.xlsx.load(content.buffer.slice(content.byteOffset, content.byteOffset + content.length) as ArrayBuffer);
  return book;
}

const column = (sheet: ExcelJS.Worksheet, number: number) => sheet.getColumn(number).values.slice(1);

test("three tabs with headings, widths, a frozen row and a filter", async () => {
  const book = await open();
  expect(book.worksheets.map((s) => s.name)).toEqual(["Ranking", "Evidence", "Scoring Rules"]);
  const [ranking, evidence, rules] = book.worksheets;
  expect([ranking.columnCount, evidence.columnCount, rules.columnCount]).toEqual([16, 12, 3]);
  expect(ranking.views[0]).toMatchObject({ state: "frozen", ySplit: 1 });
  expect(ranking.autoFilter).toBe("A1:P4");
  expect(ranking.getColumn(15).width).toBe(60);
  expect(ranking.getCell("A1").font).toMatchObject({ bold: true, color: { argb: "FFFFFFFF" } });
  expect(ranking.getCell("N2")).toMatchObject({ value: 0, numFmt: "0.00" });
  expect(ranking.getCell("O2").alignment).toMatchObject({ vertical: "top", wrapText: true });
  expect(evidence.rowCount).toBe(13); // 2 people, 6 items each
});

test("resume text is never a formula, and unread files are listed", async () => {
  const [ranking] = (await open()).worksheets;
  expect(column(ranking, 1)).toEqual(["Rank", 1, 1, "Not assessed"]);
  expect(ranking.getCell("O2").type).toBe(ExcelJS.ValueType.String);
  expect(String(ranking.getCell("O2").value)).toContain("=1+1");
  expect(ranking.getCell("P4")).toMatchObject({ value: "=bad.pdf", type: ExcelJS.ValueType.String });
  expect(ranking.getCell("O4").value).toBe("No text.");
});

test("a full tab continues on a new one", async () => {
  const book = await open(3);
  const tabs = book.worksheets.map((s) => s.name);
  expect(tabs).toEqual(expect.arrayContaining(["Ranking", "Ranking 2", "Evidence 6", "Scoring Rules 6"]));
  expect(column(book.getWorksheet("Ranking 2") as ExcelJS.Worksheet, 1)).toEqual(["Rank", "Not assessed"]);
});

test("rules a reviewer turned off are stated", async () => {
  reviews.turnOff(new Set(["payroll", "advanced_excel"]));
  const [ranking, , rules] = (await open()).worksheets;
  expect(ranking.getCell("J2").value).toBe("Not counted");
  expect(rules.getCell("A2").value).toBe("Changed by a reviewer");
  expect(rules.getCell("C2").value).toContain("Payroll, Advanced Excel gate");
  expect(() => reviews.turnOff(new Set(["zzz"]))).toThrow("Unknown check: zzz.");
  expect(() => reviews.turnOff(new Set(["payroll", "materials_invoicing", "ar_follow_through"]))).toThrow("Keep");
});
