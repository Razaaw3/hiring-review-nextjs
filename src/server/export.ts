/** Excel export with three tabs: Ranking, Evidence and Scoring Rules. */

import { PassThrough } from "node:stream";
import { buffer } from "node:stream/consumers";
import { setImmediate as nextTurn } from "node:timers/promises";
import ExcelJS from "exceljs";
import type { Review, Reviews } from "@/server/reviews";
import { describeOff, GATES, type Score } from "@/server/scoring/results";

export const MAX_ROWS = 1_048_576; // Excel's own limit for one tab
const MAX_TEXT = 32_767; // Excel's own limit for one cell
const ALIGNMENT: Partial<ExcelJS.Alignment> = { vertical: "top", wrapText: true };
const HEADING: Partial<ExcelJS.Style> = {
  alignment: ALIGNMENT,
  font: { bold: true, color: { argb: "FFFFFFFF" } },
  fill: { type: "pattern", pattern: "solid", fgColor: { argb: "FF1F3A5F" } },
};
const POINTS = "0.00";

type Column = readonly [heading: string, width: number, numberFormat?: string];
type Value = string | number | null | undefined;

const RULES: readonly (readonly [string, string, string])[] = [
  [
    "Customer materials invoicing",
    "Yes 65.00, Maybe 32.50, No 0.00",
    "Personally prepared, processed or issued customer invoices for physical products or materials.",
  ],
  [
    "AR follow-through",
    "Yes 10.00, Maybe 5.00, No 0.00",
    "Customer-account reconciliation, cash application or collections.",
  ],
  ["Combined AR score", "Up to 75.00", "Customer materials invoicing plus AR follow-through."],
  ["Payroll", "Yes 25.00, Maybe 12.50, No 0.00", "Direct employee payroll processing or other hands-on payroll work."],
  ["Vendor AP", "0.00", "Shown as Yes, Maybe or No. Never added to the total."],
  ["Total", "Up to 100.00", "Combined AR score plus payroll."],
  [
    "Tenure",
    "",
    "A job must last at least 12 months. Jobs are never added together. Ongoing jobs run to December 16, 2026.",
  ],
  ["Accounting degree gate", "No points", "Met: bachelor's degree with an explicit Accounting major or concentration."],
  [
    "Advanced Excel gate",
    "No points",
    "Met: PivotTables with advanced lookups, Power Query, or a specific Excel workflow.",
  ],
  [
    "Ranking",
    "",
    "Candidates who meet both gates come first, then by total. Ties share a rank and are listed by last name.",
  ],
  ["Use", "", "This supports human review. It does not make hiring decisions."],
];
const RANKING: readonly Column[] = [
  ["Rank", 10],
  ["Candidate", 28],
  ["Group", 18],
  ["Materials invoicing", 12],
  ["Materials points", 10, POINTS],
  ["AR follow-through", 12],
  ["AR points", 10, POINTS],
  ["Combined AR score", 12, POINTS],
  ["Payroll", 10],
  ["Payroll points", 10, POINTS],
  ["Vendor AP (0 points)", 12],
  ["Accounting degree", 18],
  ["Advanced Excel", 18],
  ["Total", 10, POINTS],
  ["Review notes", 60],
  ["File", 30],
];
const EVIDENCE: readonly Column[] = [
  ["Candidate", 28],
  ["Item", 24],
  ["Result", 14],
  ["Explanation", 44],
  ["How it was used", 18],
  ["Resume text", 70],
  ["Section", 24],
  ["Employer", 28],
  ["Job title", 28],
  ["Dates in resume", 24],
  ["Calculated tenure", 16],
  ["File", 30],
];
const RULE_COLUMNS: readonly Column[] = [
  ["Item", 30],
  ["Points", 34],
  ["Rule", 100],
];

/** One table, written row by row so that a long one never fills the memory. Continues on a new tab when full. */
class Sheet {
  private tabs = 0;
  private rows = 0;
  private tab: ExcelJS.Worksheet;

  constructor(
    private readonly book: ExcelJS.stream.xlsx.WorkbookWriter,
    private readonly title: string,
    private readonly columns: readonly Column[],
    private readonly maxRows: number,
  ) {
    this.tab = this.addTab();
  }

  private addTab(): ExcelJS.Worksheet {
    this.tabs += 1;
    const tab = this.book.addWorksheet(this.tabs === 1 ? this.title : `${this.title} ${this.tabs}`, {
      views: [{ state: "frozen", xSplit: 0, ySplit: 1, topLeftCell: "A2" }],
    });
    tab.columns = this.columns.map(([, width]) => ({ width }));
    const headings = tab.getRow(1);
    this.columns.forEach(([heading], index) => {
      const cell = headings.getCell(index + 1);
      cell.value = heading;
      cell.style = HEADING;
    });
    headings.commit();
    this.rows = 1;
    return tab;
  }

  add(values: readonly Value[]): void {
    if (this.rows === this.maxRows) {
      this.close();
      this.tab = this.addTab();
    }
    this.rows += 1;
    const row = this.tab.getRow(this.rows);
    values.forEach((value, index) => {
      const cell = row.getCell(index + 1);
      // A string is always stored as text: resume text must never run as a formula.
      cell.value = typeof value === "string" ? value.slice(0, MAX_TEXT) : (value ?? null);
      const numFmt = typeof value === "number" ? this.columns[index][2] : undefined;
      cell.style = numFmt ? { alignment: ALIGNMENT, numFmt } : { alignment: ALIGNMENT };
    });
    row.commit();
  }

  close(): void {
    this.tab.autoFilter = { from: { row: 1, column: 1 }, to: { row: this.rows, column: this.columns.length } };
    this.tab.commit();
  }
}

function group(score: Score): string {
  const off = Object.keys(GATES).filter((name) => score.off.has(name)).length;
  if (off === Object.keys(GATES).length) return "No gates in use";
  if (!score.meets_both_gates) return "Other candidates";
  return off ? "Gate met" : "Both gates met";
}

function addCandidate(ranking: Sheet, evidence: Sheet, rank: number, { file, score }: Review): void {
  const { name, filename } = file;
  const points = (part: "materials_invoicing" | "ar_follow_through" | "payroll") =>
    score.off.has(part) ? "Not counted" : score[part].points;
  ranking.add([
    rank,
    name,
    group(score),
    score.materials_invoicing.rating,
    points("materials_invoicing"),
    score.ar_follow_through.rating,
    points("ar_follow_through"),
    score.ar_score,
    score.payroll.rating,
    points("payroll"),
    score.vendor_ap.rating,
    score.accounting_degree.status,
    score.advanced_excel.status,
    score.total,
    [...score.flags, ...(file.flags ?? []), ...(file.notes ?? [])].join("\n"),
    filename,
  ]);
  for (const [label, result] of [
    ["Customer materials invoicing", score.materials_invoicing],
    ["AR follow-through", score.ar_follow_through],
    ["Payroll", score.payroll],
    ["Vendor AP", score.vendor_ap],
  ] as const) {
    const start = [name, label, result.rating, result.missing_fact || result.explanation];
    for (const e of result.evidence.length ? result.evidence : [null]) {
      const used = [e?.status, e?.quote, e?.section, e?.employer, e?.title, e?.dates, e?.tenure];
      evidence.add([...start, ...used, filename]);
    }
  }
  for (const [label, gate] of [
    ["Accounting degree", score.accounting_degree],
    ["Advanced Excel", score.advanced_excel],
  ] as const) {
    for (const e of gate.evidence.length ? gate.evidence : [null]) {
      const found = [null, e?.quote, e?.section, null, null, null, null];
      evidence.add([name, label, gate.status, gate.explanation, ...found, filename]);
    }
  }
}

export async function buildWorkbook(reviews: Reviews, maxRows = MAX_ROWS): Promise<Uint8Array> {
  const stream = new PassThrough();
  const output = buffer(stream);
  const book = new ExcelJS.stream.xlsx.WorkbookWriter({ stream, useStyles: true, useSharedStrings: true });
  const ranking = new Sheet(book, "Ranking", RANKING, maxRows);
  const evidence = new Sheet(book, "Evidence", EVIDENCE, maxRows);
  let written = 0;
  for (const [rank, fileId] of reviews.index.inOrder()) {
    const review = reviews.review(fileId);
    if (!review) continue; // deleted while the file was being made
    addCandidate(ranking, evidence, rank, review);
    written += 1;
    if (written % 50 === 0) await nextTurn(); // keep answering other requests
  }
  for (const file of reviews.store.files("problem")) {
    const empty = Array<null>(12).fill(null);
    ranking.add(["Not assessed", file.name || file.filename, ...empty, file.reason, file.filename]);
  }
  const rules = new Sheet(book, "Scoring Rules", RULE_COLUMNS, maxRows);
  const changed = describeOff(reviews.off);
  if (changed) rules.add(["Changed by a reviewer", "", changed]);
  for (const rule of RULES) rules.add(rule);
  for (const sheet of [ranking, evidence, rules]) sheet.close();
  await book.commit();
  return output;
}
