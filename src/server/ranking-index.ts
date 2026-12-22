/**
 * The ranking, stored in order, so a page of it can be read without loading every resume.
 *
 * The order is the one in `scoring/ranking.ts`; tests check that the two always agree.
 */

import type { SQLInputValue } from "node:sqlite";
import type { scoreJson } from "@/server/score-json";
import { plainText, surname } from "@/server/scoring/ranking";
import { like, type Store } from "@/server/store";
import { splitWords } from "@/server/unicode";

const SCHEMA = `
CREATE TABLE IF NOT EXISTS ranking (
    file_id INTEGER PRIMARY KEY REFERENCES files(id) ON DELETE CASCADE,
    tier INTEGER NOT NULL,         -- 0 meets both gates, 1 does not
    minus INTEGER NOT NULL,        -- total in cents, negative, so the best total sorts first
    last TEXT NOT NULL,
    plain TEXT NOT NULL,           -- name in small letters without accents, for sorting and search
    checks INTEGER NOT NULL,       -- how many points a reviewer should check
    duplicate INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS ranking_order ON ranking (tier, minus, last, plain, file_id);
CREATE INDEX IF NOT EXISTS ranking_checks ON ranking (tier, minus, last, plain, file_id) WHERE checks + duplicate > 0;
CREATE TABLE IF NOT EXISTS ranking_summary (
    file_id INTEGER PRIMARY KEY REFERENCES files(id) ON DELETE CASCADE,
    summary TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS identities (  -- email, phone and full name, to spot the same person in two files
    key TEXT NOT NULL,
    file_id INTEGER NOT NULL REFERENCES files(id) ON DELETE CASCADE,
    PRIMARY KEY (key, file_id)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS identities_file ON identities (file_id);
`;
const ORDER = "tier, minus, last, plain, file_id";
const REVERSED = "tier DESC, minus DESC, last DESC, plain DESC, file_id DESC";
const FILTERS = { all: "1", gates: "tier = 0", check: "checks + duplicate > 0" } as const;

export type RankingFilter = keyof typeof FILTERS;

export interface RankingQuery {
  search?: string;
  filter?: RankingFilter;
  only?: number[] | null; // for example, a reviewer's shortlist
  exclude?: number[];
  offset?: number;
  limit?: number;
}

/** Ratings and points as stored with the ranking: `scoreJson` without the resume text, and the review notes. */
export type RankingSummary = ReturnType<typeof scoreJson> & { flags: string[] };
export type RankedPerson = RankingSummary & { id: number; name: string; filename: string; rank: number };

export interface Position {
  rank: number | null;
  ranked: number;
  previous: number | null;
  next: number | null;
}

interface Group {
  tier: number;
  minus: number;
  size: number;
}

interface Place {
  tier: number;
  minus: number;
  last: string;
  plain: string;
  file_id: number;
}

const placeValues = (p: Place): SQLInputValue[] => [p.tier, p.minus, p.last, p.plain, p.file_id];

export class RankingIndex {
  constructor(readonly store: Store) {
    store.script(SCHEMA);
  }

  // Changes
  put(fileId: number, name: string, minus: number, summary: RankingSummary, keys: ReadonlySet<string>): void {
    this.store.transaction(() => {
      this.store.run("DELETE FROM identities WHERE file_id = ?", [fileId]);
      this.store.run(
        "INSERT OR REPLACE INTO ranking (file_id, tier, minus, last, plain, checks) VALUES (?, ?, ?, ?, ?, ?)",
        [
          fileId,
          summary.meets_both_gates ? 0 : 1,
          minus,
          plainText(surname(name)),
          plainText(name),
          summary.flags.length,
        ],
      );
      this.store.run("INSERT OR REPLACE INTO ranking_summary VALUES (?, ?)", [fileId, JSON.stringify(summary)]);
      for (const key of keys) this.store.run("INSERT INTO identities VALUES (?, ?)", [key, fileId]);
      this.markDuplicates(keys);
    });
  }

  remove(fileId: number): void {
    this.store.transaction(() => {
      const found = this.store.rows<{ key: string }>("SELECT key FROM identities WHERE file_id = ?", [fileId]);
      for (const table of ["identities", "ranking", "ranking_summary"]) {
        this.store.run(`DELETE FROM ${table} WHERE file_id = ?`, [fileId]);
      }
      this.markDuplicates(new Set(found.map((row) => row.key)));
    });
  }

  /** Update everyone who shares, or shared, one of these keys. */
  private markDuplicates(keys: ReadonlySet<string>): void {
    this.store.run(
      `UPDATE ranking SET duplicate = EXISTS (
           SELECT 1 FROM identities mine JOIN identities other
           ON other.key = mine.key AND other.file_id != mine.file_id WHERE mine.file_id = ranking.file_id)
       WHERE file_id IN (SELECT file_id FROM identities WHERE key IN (SELECT value FROM json_each(?)))`,
      [JSON.stringify([...keys])],
    );
  }

  // Reading
  /** How many candidates share each gate group and total, best first. There are few distinct totals. */
  groups(): Group[] {
    return this.store.rows(
      "SELECT tier, minus, COUNT(*) AS size FROM ranking GROUP BY tier, minus ORDER BY tier, minus",
    );
  }

  /** The rank of each gate group and total. */
  private ranks(): (place: { tier: number; minus: number }) => number {
    const ranks = new Map<string, number>();
    let position = 1;
    for (const group of this.groups()) {
      ranks.set(`${group.tier} ${group.minus}`, position);
      position += group.size;
    }
    return (place) => ranks.get(`${place.tier} ${place.minus}`) ?? 0;
  }

  private ranked(): number {
    return this.store.rows<{ n: number }>("SELECT COUNT(*) AS n FROM ranking")[0].n;
  }

  overview(): { ranked: number; both_gates: number; to_check: number; spread: number[] } {
    const spread = Array<number>(10).fill(0);
    let [ranked, bothGates] = [0, 0];
    for (const { tier, minus, size } of this.groups()) {
      spread[Math.min(9, Math.floor(-minus / 1000))] += size;
      ranked += size;
      if (tier === 0) bothGates += size;
    }
    const flagged = this.store.rows<{ n: number }>("SELECT COUNT(*) AS n FROM ranking WHERE checks + duplicate > 0");
    return { ranked, both_gates: bothGates, to_check: flagged[0].n, spread };
  }

  /** Rank and file number of everyone, best first, read a few at a time. */
  *inOrder(): Generator<[rank: number, fileId: number]> {
    const rankOf = this.ranks();
    const sql = `SELECT ${ORDER} FROM ranking WHERE (${ORDER}) > (?, ?, ?, ?, ?) ORDER BY ${ORDER} LIMIT 500`;
    let last: SQLInputValue[] = [-1, 0, "", "", 0];
    for (;;) {
      const found = this.store.rows<Place>(sql, last);
      if (!found.length) return;
      for (const row of found) yield [rankOf(row), row.file_id];
      last = placeValues(found[found.length - 1]);
    }
  }

  count(ids: number[]): number {
    const sql = "SELECT COUNT(*) AS n FROM ranking WHERE file_id IN (SELECT value FROM json_each(?))";
    return this.store.rows<{ n: number }>(sql, [JSON.stringify(ids)])[0].n;
  }

  /** One page of candidates in ranking order, and how many match in all. */
  page(query: RankingQuery = {}): [RankedPerson[], number] {
    const { search = "", filter = "all", only = null, exclude = [], offset = 0, limit = 50 } = query;
    const where: string[] = [FILTERS[filter]];
    const values: SQLInputValue[] = [];
    for (const word of splitWords(plainText(search))) {
      where.push("plain LIKE ? ESCAPE '\\'");
      values.push(like(word));
    }
    if (only) {
      where.push("file_id IN (SELECT value FROM json_each(?))");
      values.push(JSON.stringify(only));
    }
    if (exclude.length) {
      where.push("file_id NOT IN (SELECT value FROM json_each(?))");
      values.push(JSON.stringify(exclude));
    }
    const condition = where.join(" AND "); // built only from the fixed texts above; every value is a parameter
    const total = this.store.rows<{ n: number }>(`SELECT COUNT(*) AS n FROM ranking WHERE ${condition}`, values)[0].n;
    const found = this.store.rows<{ file_id: number }>(
      `SELECT file_id FROM ranking WHERE ${condition} ORDER BY ${ORDER} LIMIT ? OFFSET ?`,
      [...values, limit, offset],
    );
    return [this.describe(found.map((row) => row.file_id)), total];
  }

  /** Everyone ranked `rank` or better, ties included. */
  top(rank: number): RankedPerson[] {
    let size = 0;
    for (const group of this.groups()) {
      if (size >= rank) break;
      size += group.size;
    }
    return this.page({ limit: size })[0];
  }

  private describe(ids: number[]): RankedPerson[] {
    const rows = this.store.rows<{
      id: number;
      tier: number;
      minus: number;
      name: string;
      filename: string;
      summary: string;
    }>(
      `SELECT r.file_id AS id, r.tier, r.minus, f.name, f.filename, s.summary FROM ranking r
       JOIN files f ON f.id = r.file_id JOIN ranking_summary s ON s.file_id = r.file_id
       WHERE r.file_id IN (SELECT value FROM json_each(?))
       ORDER BY r.tier, r.minus, r.last, r.plain, r.file_id`,
      [JSON.stringify(ids)],
    );
    const rankOf = this.ranks();
    const same = this.duplicates(ids);
    return rows.map((row) => {
      const summary = JSON.parse(row.summary) as RankingSummary;
      return {
        ...summary,
        id: row.id,
        name: row.name,
        filename: row.filename,
        rank: rankOf(row),
        flags: [...(same.get(row.id) ?? []), ...summary.flags],
      };
    });
  }

  /** Notes about other files that appear to belong to the same person. */
  duplicates(ids: number[]): Map<number, string[]> {
    const rows = this.store.rows<{ id: number; filename: string }>(
      `SELECT DISTINCT mine.file_id AS id, f.filename FROM identities mine
       JOIN identities other ON other.key = mine.key AND other.file_id != mine.file_id
       JOIN files f ON f.id = other.file_id
       WHERE mine.file_id IN (SELECT value FROM json_each(?)) ORDER BY f.filename`,
      [JSON.stringify(ids)],
    );
    const notes = new Map<number, string[]>();
    for (const { id, filename } of rows) {
      notes.set(id, [...(notes.get(id) ?? []), `Possibly the same person as ${filename}`]);
    }
    return notes;
  }

  /** Rank, how many are ranked, and who comes just before and after. */
  position(fileId: number): Position {
    const ranked = this.ranked();
    const here = this.store.rows<Place>(`SELECT ${ORDER} FROM ranking WHERE file_id = ?`, [fileId])[0];
    if (!here) return { rank: null, ranked, previous: null, next: null };
    const beside = (test: "<" | ">", order: string): number | null => {
      const sql = `SELECT file_id FROM ranking WHERE (${ORDER}) ${test} (?, ?, ?, ?, ?) ORDER BY ${order} LIMIT 1`;
      return this.store.rows<{ file_id: number }>(sql, placeValues(here))[0]?.file_id ?? null;
    };
    return { rank: this.ranks()(here), ranked, previous: beside("<", REVERSED), next: beside(">", ORDER) };
  }
}
