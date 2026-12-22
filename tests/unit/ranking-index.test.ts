import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test } from "vitest";
import { RankingIndex, type RankingQuery, type RankingSummary } from "@/server/ranking-index";
import { rankCandidates } from "@/server/scoring/ranking";
import type { Score } from "@/server/scoring/results";
import { Store } from "@/server/store";

const NAMES = [
  "Ann Lee",
  "Bo de la Cruz",
  "Zoë Ångström",
  "Zoe Angstrom",
  "Al Ray, CPA",
  "José Núñez",
  "100% Real_Name",
  "Cy Lee Jr.",
];
let folder: string;
let index: RankingIndex;

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "ranking-"));
  index = new RankingIndex(new Store(folder));
});

afterEach(() => {
  index.store.close();
  rmSync(folder, { recursive: true });
});

interface Extra {
  total?: number;
  gates?: boolean;
  flags?: string[];
  keys?: string[];
}

function add(name: string, { total = 0, gates = false, flags = [], keys = [] }: Extra = {}): number {
  const number = index.store.fileCounts().all;
  const id = index.store.addFile(`hash${number}`, `${name}.pdf`, new Uint8Array());
  index.store.updateFile(id, { name, status: "done" });
  const summary = { meets_both_gates: gates, total: total.toFixed(2), flags } as RankingSummary;
  index.put(id, name, 0 - total * 100, summary, new Set(keys));
  return id;
}

function names(query: RankingQuery): string[] {
  const [people, total] = index.page(query);
  expect(total).toBe(people.length);
  return people.map((p) => p.name).sort();
}

test("the stored order matches the scoring rules", () => {
  let seed = 7;
  const chance = (size: number) => {
    seed = (seed * 48271) % 2147483647;
    return seed % size;
  };
  const people = Array.from({ length: 300 }, () => {
    const name = NAMES[chance(NAMES.length)];
    const total = [0, 5, 32.5, 67.5, 100][chance(5)];
    const gates = chance(10) < 3;
    return { id: add(name, { total, gates }), name, score: { total, meets_both_gates: gates } as Score };
  });
  const expected = rankCandidates(people).map((r) => [r.rank, r.candidate.id]);
  const paged = [0, 70, 140, 210, 280].flatMap((offset) => index.page({ offset, limit: 70 })[0]);
  expect(paged.map((p) => [p.rank, p.id])).toEqual(expected);
  expect([...index.inOrder()]).toEqual(expected);
  for (const place of [0, 1, 150, 299]) {
    expect(index.position(expected[place][1])).toEqual({
      rank: expected[place][0],
      ranked: 300,
      previous: expected[place - 1]?.[1] ?? null,
      next: expected[place + 1]?.[1] ?? null,
    });
  }
  expect(index.top(5).map((p) => [p.rank, p.id])).toEqual(expected.filter(([rank]) => rank <= 5));
});

test("search ignores case, accents and word order", () => {
  for (const name of NAMES) add(name);
  expect(names({ search: "nunez JOSE" })).toEqual(["José Núñez"]);
  expect(names({ search: "angstrom" })).toEqual(["Zoe Angstrom", "Zoë Ångström"]);
  expect(names({ search: "%" })).toEqual(["100% Real_Name"]);
  expect(names({ search: "l_n" })).toEqual(["100% Real_Name"]);
  expect(names({ search: "' OR 1=1 --" })).toEqual([]);
});

test("filters, shortlist and unopened", () => {
  const ann = add("Ann Lee", { total: 5, gates: true });
  const bo = add("Bo Ray", { total: 5, flags: ["look"] });
  const cy = add("Cy Poe");
  expect(names({ filter: "gates" })).toEqual(["Ann Lee"]);
  expect(names({ filter: "check" })).toEqual(["Bo Ray"]);
  expect(names({ only: [bo, cy, 999] })).toEqual(["Bo Ray", "Cy Poe"]);
  expect(names({ only: [] })).toEqual([]);
  expect(names({ exclude: [ann, bo] })).toEqual(["Cy Poe"]);
  expect(index.count([ann, 999])).toBe(1);
  expect(index.overview()).toEqual({
    ranked: 3,
    both_gates: 1,
    to_check: 1,
    spread: [3, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  });
});

test("duplicates are marked and cleared on both files", () => {
  const first = add("Ann Lee", { keys: ["ann@example.com"] });
  const second = add("A. Lee", { keys: ["ann@example.com", "a. lee"] });
  expect(names({ filter: "check" })).toEqual(["A. Lee", "Ann Lee"]);
  expect(index.duplicates([first])).toEqual(new Map([[first, ["Possibly the same person as A. Lee.pdf"]]]));
  index.remove(second);
  expect(names({ filter: "check" })).toEqual([]);
  expect(names({})).toEqual(["Ann Lee"]);
});
