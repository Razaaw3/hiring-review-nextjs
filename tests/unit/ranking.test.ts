import { expect, test } from "vitest";

import type { Duty } from "@/server/facts";
import { rankCandidates, surname } from "@/server/scoring/ranking";
import type { Candidate } from "@/server/scoring/ranking";
import { scoreResume } from "@/server/scoring/rules";
import { BOTH_GATES, CASH, INVOICING, PAYROLL, facts, job } from "../helpers/facts";

function person(id: number, name: string, duties: Duty[], gates = true): Candidate {
  return { id, name, score: scoreResume(facts([job(duties)], gates ? BOTH_GATES : {})) };
}

test("ties share a rank and the next rank skips", () => {
  const ranked = rankCandidates([
    person(1, "Zed Young", [PAYROLL]),
    person(2, "Ann Zimmer", [INVOICING]),
    person(3, "Bob Álvarez", [INVOICING]),
    person(4, "Cy Top", [INVOICING, CASH, PAYROLL]),
    person(5, "Di Next", [INVOICING, PAYROLL]),
  ]);
  expect(ranked.map((r) => [r.rank, r.candidate.name])).toEqual([
    [1, "Cy Top"],
    [2, "Di Next"],
    [3, "Bob Álvarez"],
    [3, "Ann Zimmer"],
    [5, "Zed Young"],
  ]);
});

test("candidates who meet both gates come first", () => {
  const ranked = rankCandidates([
    person(1, "High Score", [INVOICING, CASH, PAYROLL], false),
    person(2, "Low Score", []),
  ]);
  expect(ranked.map((r) => [r.rank, r.candidate.name])).toEqual([
    [1, "Low Score"],
    [2, "High Score"],
  ]);
});

test("the same total in different groups is not a tie", () => {
  const ranked = rankCandidates([person(1, "A A", [CASH]), person(2, "B B", [CASH], false)]);
  expect(ranked.map((r) => r.rank)).toEqual([1, 2]);
});

test.each([
  ["Dana Wong", "Wong"],
  ["BENJAMIN ORTEGA III", "ORTEGA"],
  ["Mona De La Fuente", "De La Fuente"],
  ["PAULA MERCADO, MBA", "MERCADO"],
  ["Oscar (Wei) Lin", "Lin"],
  ["Asha N", "N"],
  ["Ellen (Ellie) Fontaine", "Fontaine"],
  ["Smith, Jane", "Smith"],
  ["Cher", "Cher"],
  ["John Smith Jr.", "Smith"],
])("surname of %s", (name, expected) => {
  expect(surname(name)).toBe(expected);
});
