import { expect, test } from "vitest";

import { calculateTenure, parseDate } from "@/server/scoring/dates";

test.each([
  ["April 2026", "November 2026", 7], // examples in the Scoring Rules
  ["January 2024", "January 2025", 12],
  ["March 2021", "Present", 69],
  ["January 2024", "December 2024", 11],
  ["December 2025", "Present", 12],
  ["Jan 2026", "Current", 11],
  ["06/2019", "08/2021", 26],
  ["6/19", "8/21", 26],
  ["Sept. 2019", "Oct 2020", 13],
  ["Jan '20", "Jan ’21", 12],
  ["2020-03", "2021-03", 12],
  ["01/15/2024", "01/15/2025", 12],
  ["01/15/2024", "01/14/2025", 11], // only completed months count
  ["12/16/2025", "Present", 12],
  ["12/17/2025", "Present", 11],
  ["Dec 1, 2023", "1 December 2024", 12],
  ["Since May 2020", null, 79],
  ["May2020", "June2021", 13],
])("exact tenure: %s to %s", (start, end, months) => {
  const tenure = calculateTenure(start, end);
  expect([tenure.shortest, tenure.longest]).toEqual([months, months]);
});

test.each([
  ["2022", "2024", [13, 35], true],
  ["2023", "2024", [1, 23], null],
  ["2024", "2024", [0, 11], false],
  ["2025", "Present", [12, 23], true],
  ["2026", "Present", [0, 11], false],
  ["Summer 2023", "Summer 2024", [10, 14], null],
  ["Fall 2023", "Fall 2025", [22, 26], true],
])("imprecise dates give a range: %s to %s", (start, end, bounds, reaches) => {
  const tenure = calculateTenure(start, end);
  expect([tenure.shortest, tenure.longest]).toEqual(bounds);
  expect(tenure.reaches(12)).toBe(reaches);
});

test.each([
  [null, "Present"],
  ["May 2020", null],
  ["May 2020", "soon"],
  ["May 2022", "May 2020"],
  ["", ""],
])("missing or impossible dates are unknown: %s to %s", (start, end) => {
  const tenure = calculateTenure(start, end);
  expect(tenure.known).toBe(false);
  expect(tenure.reaches(12)).toBeNull();
  expect(tenure.note).toBeTruthy();
});

test("future dates stop at the evaluation date", () => {
  expect(calculateTenure("August 2026", "August 2027").longest).toBe(4);
  expect(calculateTenure("January 2027", "Present").reaches(12)).toBe(false);
});

test("the evaluation date can be changed", () => {
  expect(calculateTenure("Jan 2020", "Present", { year: 2021, month: 1, day: 5 }).shortest).toBe(12);
});

test.each(["", null, "Houston", "13/2020", "Room 400", "3.7 GPA"])("unreadable date: %s", (text) => {
  expect(parseDate(text)).toBeNull();
});
