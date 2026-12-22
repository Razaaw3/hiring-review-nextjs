import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { expect, test } from "vitest";

import type { Education, ExcelKind, Job } from "@/server/facts";
import { Gate, Rating } from "@/server/scoring/results";
import type { Score } from "@/server/scoring/results";
import { scoreResume } from "@/server/scoring/rules";
import { AP, BOTH_GATES, CASH, INVOICING, PAYROLL, degree, duty, excel, facts, job } from "../helpers/facts";
import type { FactsOptions } from "../helpers/facts";

const score = (jobs: Job[], options: FactsOptions = {}): Score => scoreResume(facts(jobs, options));

test("full marks", () => {
  const result = score([job([INVOICING, CASH, PAYROLL, AP])], BOTH_GATES);
  expect(result.ar_score).toBe(75);
  expect(result.total).toBe(100);
  expect(result.meets_both_gates).toBe(true);
});

test("half points", () => {
  const result = score([job([duty("customer_invoicing"), duty("ar_general"), duty("payroll_adjacent")])]);
  expect(result.materials_invoicing.points).toBe(32.5);
  expect(result.ar_follow_through.points).toBe(5);
  expect(result.payroll.points).toBe(12.5);
  expect(result.total.toFixed(2)).toBe("50.00");
  for (const item of [result.materials_invoicing, result.ar_follow_through, result.payroll]) {
    expect(item.rating).toBe(Rating.MAYBE);
    expect(item.missing_fact).toBeTruthy();
  }
});

test.each([
  ["physical", "personal", "Yes"],
  ["mixed", "personal", "Yes"],
  ["physical", "oversight", "Maybe"],
  ["mixed", "unclear", "Maybe"],
  ["unclear", "personal", "Maybe"],
  ["not_applicable", "personal", "Maybe"],
  ["labor_only", "personal", "No"],
  ["service_only", "personal", "No"],
  ["rent_only", "personal", "No"],
] as const)("materials rating: %s, %s", (subject, involvement, rating) => {
  const result = score([job([duty("customer_invoicing", subject, involvement)])]);
  expect(result.materials_invoicing.rating).toBe(rating);
});

test.each(["customer_reconciliation", "cash_application", "collections"] as const)(
  "any one AR activity is enough: %s",
  (activity) => {
    expect(score([job([duty(activity)])]).ar_follow_through.points).toBe(10);
    expect(score([job([duty(activity, null, "oversight")])]).ar_follow_through.points).toBe(5);
  },
);

test("vendor AP is shown but never scored", () => {
  const result = score([job([AP])]);
  expect(result.vendor_ap.rating).toBe(Rating.YES);
  expect([result.total, result.vendor_ap.points]).toEqual([0, 0]);
  expect(result.ar_follow_through.rating).toBe(Rating.NO);
});

test("invoices without a direction earn nothing and are flagged", () => {
  const result = score([job([duty("invoices_direction_unclear")])]);
  expect(result.total).toBe(0);
  expect(result.vendor_ap.rating).toBe(Rating.MAYBE);
  expect(result.flags.some((flag) => flag.includes("without saying whose"))).toBe(true);
});

test("exactly twelve months qualifies and eleven does not", () => {
  expect(score([job([INVOICING], { start: "Jan 2024", end: "Jan 2025" })]).total).toBe(65);
  const short = score([job([INVOICING], { start: "Jan 2024", end: "Dec 2024" })]);
  expect(short.total).toBe(0);
  expect(short.materials_invoicing.evidence[0].status).toBe("excluded by tenure");
});

test("short jobs are never added together", () => {
  const first = job([INVOICING], { start: "Jan 2022", end: "Oct 2022" });
  const second = job([INVOICING], { start: "Oct 2022", end: "Aug 2023" });
  expect(score([first, second]).total).toBe(0);
});

test("long jobs do not stack", () => {
  expect(score([job([INVOICING]), job([INVOICING])]).total).toBe(65);
});

test("the strongest single job wins", () => {
  const unclear = job([duty("customer_invoicing")], { start: "2010", end: "2020" });
  const short = job([INVOICING], { start: "Jan 2024", end: "Mar 2024" });
  expect(score([unclear, short]).materials_invoicing.rating).toBe(Rating.MAYBE);
  expect(score([unclear, job([INVOICING])]).materials_invoicing.rating).toBe(Rating.YES);
});

test("uncertain tenure is at most Maybe and says why", () => {
  const result = score([job([INVOICING], { start: "2023", end: "2024" })]).materials_invoicing;
  expect(result.rating).toBe(Rating.MAYBE);
  expect(result.missing_fact).toContain("12 months");
  const undated = score([job([INVOICING], { start: null, end: null })]);
  expect(undated.materials_invoicing.rating).toBe(Rating.MAYBE);
});

test("skills without a job earn nothing and are flagged", () => {
  const result = score([], { unlinked: [{ section: "Skills", quote: "Payroll", activity: "payroll_processing" }] });
  expect(result.total).toBe(0);
  expect(result.flags[0]).toContain("not tied to a job");
});

test.each<[Education[], Gate]>([
  [[degree()], Gate.MET],
  [[degree({ status: "unclear" })], Gate.MET],
  [[degree({ status: "in_progress" })], Gate.UNVERIFIED],
  [[degree({ status: "not_completed" })], Gate.UNVERIFIED],
  [[degree({ date: "May 2027" })], Gate.UNVERIFIED],
  [[degree({ date: "December 2026" })], Gate.MET],
  [[degree({ level: "associate" })], Gate.UNVERIFIED],
  [[degree({ accounting: "not_stated" })], Gate.UNVERIFIED],
  [[degree({ accounting: "other_field" })], Gate.MISMATCH],
  [[degree({ accounting: "other_field" }), degree()], Gate.MET],
  [[degree({ accounting: "other_field" }), degree({ status: "in_progress" })], Gate.UNVERIFIED],
  [[degree({ accounting: "other_field" }), degree({ level: "master" })], Gate.MISMATCH],
  [[degree({ level: "associate", accounting: "other_field" })], Gate.MISMATCH],
  [[degree({ accounting: "other_field", status: "in_progress" })], Gate.UNVERIFIED],
  [[], Gate.UNVERIFIED],
])("accounting degree gate %#", (education, status) => {
  expect(score([], { education }).accounting_degree.status).toBe(status);
});

test.each<[ExcelKind[], Gate]>([
  [["pivot_tables", "advanced_lookup"], Gate.MET],
  [["power_query"], Gate.MET],
  [["workflow"], Gate.MET],
  [["pivot_tables"], Gate.UNVERIFIED],
  [["advanced_lookup"], Gate.UNVERIFIED],
  [["macros_vba"], Gate.UNVERIFIED],
  [["generic"], Gate.UNVERIFIED],
  [[], Gate.UNVERIFIED],
  [["does_not_use"], Gate.MISMATCH],
])("Excel gate: %j", (kinds, status) => {
  expect(score([], { excel_items: excel(...kinds) }).advanced_excel.status).toBe(status);
});

test("gates never change points", () => {
  expect(score([job([INVOICING])]).total).toBe(score([job([INVOICING])], BOTH_GATES).total);
});

test("scoring code cannot use the AI", () => {
  const server = fileURLToPath(new URL("../../src/server/", import.meta.url));
  const scoring = readdirSync(`${server}scoring`);
  expect(scoring.length).toBeGreaterThanOrEqual(5);
  const allowed = /^@\/server\/(scoring\/[a-z]+|facts|text)$/;
  for (const file of scoring) {
    const code = readFileSync(`${server}scoring/${file}`, "utf8");
    const imports = [...code.matchAll(/\b(?:from|import|require)\s*\(?\s*["'`]([^"'`]+)["'`]/g)].map((m) => m[1]);
    expect(
      imports.filter((name) => !allowed.test(name)),
      file,
    ).toEqual([]);
    expect(code, file).not.toMatch(/\bfetch\(/);
  }
  // The two shared files it may use reach nothing else either.
  expect(readFileSync(`${server}text.ts`, "utf8")).not.toMatch(/\bimport\b/);
  expect(readFileSync(`${server}facts.ts`, "utf8").match(/^import .*$/gm)).toEqual(['import { z } from "zod";']);
});

test("what is turned off is rated but not counted", () => {
  const everything = facts([job([INVOICING, PAYROLL, CASH])]);
  let result = scoreResume(everything, new Set(["payroll", "accounting_degree", "advanced_excel"]));
  expect([result.total, result.maximum]).toEqual([75, 75]);
  expect(result.payroll.rating).toBe(Rating.YES);
  expect(result.meets_both_gates).toBe(true); // no gate is in use
  expect(scoreResume(everything, new Set(["payroll", "accounting_degree"])).meets_both_gates).toBe(false);
  result = scoreResume(everything, new Set(["materials_invoicing"]));
  expect([result.ar_score, result.ar_maximum, result.total, result.maximum]).toEqual([10, 10, 35, 35]);
});
