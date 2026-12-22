/**
 * Check that a quote really occurs in a resume.
 *
 * Spacing, line breaks, punctuation and letter case are ignored, because PDF text
 * often differs in those. The letters and digits must match exactly.
 */

import { casefold, isAlnum } from "@/server/text";

export const NO_SECTION = "Section not labelled";

// Spaces, word characters and line ends in any script. The shorthand \w knows only English letters.
const SPACE = String.raw`[\t-\r\x1c-\x20\x85\xa0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]`;
const WORD = String.raw`[\p{L}\p{N}_]`;
const NOT_WORD = String.raw`[^\p{L}\p{N}_]`;
const SPACES = new RegExp(`${SPACE}+`, "gu");
const OUTER_SPACES = new RegExp(`^${SPACE}+|${SPACE}+$`, "gu");
const LINE_END = new RegExp(String.raw`\r\n|[\n\r\v\f\x1c-\x1e\x85\u2028\u2029]`, "u");
const HEADING = new RegExp(
  `^${NOT_WORD}*((professional|work|relevant|career|employment|additional|technical|key|core|computer|software|` +
    `academic|executive|other)${SPACE}+)*(summary|profile|objective|experience|history|employment|education|skills|` +
    "competencies|expertise|qualifications|certifications?|licenses?|training|projects|proficienc(y|ies)|" +
    "tools|systems|software|achievements|background|strengths)" +
    `(${SPACE}*(&|and|/|,)${SPACE}*${WORD}+){0,3}${NOT_WORD}*$`,
  "iu",
);

export interface Location {
  readonly page: number;
  readonly start: number;
  readonly end: number;
  readonly excerpt: string;
}

/** Where a letter came from: its page, and where the character starts and ends on it. */
interface Origin {
  readonly page: number;
  readonly start: number;
  readonly end: number;
}

const strip = (text: string): string => text.replace(OUTER_SPACES, "");

export class ResumeText {
  readonly pages: readonly string[];
  private readonly letters: string;
  private readonly origin: Origin[] = [];

  constructor(pages: readonly string[]) {
    this.pages = pages;
    const letters: string[] = [];
    pages.forEach((text, page) => {
      let start = 0;
      for (const char of text) {
        const origin = { page, start, end: start + char.length };
        for (const plain of casefold(char.normalize("NFKC"))) {
          if (!isAlnum(plain)) continue;
          letters.push(plain);
          for (let unit = 0; unit < plain.length; unit += 1) this.origin.push(origin);
        }
        start = origin.end;
      }
    });
    this.letters = letters.join("");
  }

  private static key(quote: string): string {
    return [...casefold(quote.normalize("NFKC"))].filter(isAlnum).join("");
  }

  private positions(quote: string): [number, number][] {
    const key = ResumeText.key(quote);
    const found: [number, number][] = [];
    if (!key) return found;
    let at = this.letters.indexOf(key);
    while (at >= 0) {
      if (this.wholeWords(this.origin[at], this.origin[at + key.length - 1])) found.push([at, at + key.length]);
      at = this.letters.indexOf(key, at + 1);
    }
    return found;
  }

  /** 'PO' must not match inside 'report', nor '2020' inside '12020'. */
  private wholeWords(first: Origin, last: Origin): boolean {
    const before = [...this.pages[first.page].slice(Math.max(0, first.start - 2), first.start)].at(-1);
    const [after] = this.pages[last.page].slice(last.end, last.end + 2);
    return !(before && isAlnum(before)) && !(after && isAlnum(after));
  }

  find(quote: string | null | undefined, minimum = 1): Location | null {
    if (!quote || [...ResumeText.key(quote)].length < minimum) return null;
    const position = this.positions(quote).at(0);
    if (!position) return null;
    const [start, end] = position;
    const [first, last] = [this.origin[start], this.origin[end - 1]];
    const excerpt =
      first.page === last.page
        ? this.pages[first.page].slice(first.start, last.end)
        : `${this.pages[first.page].slice(first.start)} ${this.pages[last.page].slice(0, last.end)}`;
    return { page: first.page + 1, start, end, excerpt: strip(excerpt.replace(SPACES, " ")) };
  }

  /** The heading as written, or else the nearest recognised heading above the quote. */
  section(heading: string | null | undefined, quote: string): string {
    const found = this.find(heading);
    if (found) return found.excerpt;
    const location = this.find(quote);
    if (!location) return NO_SECTION;
    const { page, start } = this.origin[location.start];
    const above = [...this.pages.slice(0, page), this.pages[page].slice(0, start)].join("\n");
    for (const line of above.split(LINE_END).reverse()) {
      if ([...line].length < 60 && HEADING.test(strip(line))) return line.replace(/^[ :•\-–_]+|[ :•\-–_]+$/g, "");
    }
    return NO_SECTION;
  }

  /** The passage together with the rest of the lines it starts and ends on. */
  lineAround(location: Location): string {
    const first = this.origin[location.start];
    const last = this.origin[location.end - 1];
    const firstPage = this.pages[first.page];
    const lastPage = this.pages[last.page];
    const start = firstPage.slice(0, first.start).lastIndexOf("\n") + 1;
    const found = lastPage.indexOf("\n", last.start);
    const end = found < 0 ? lastPage.length : found;
    if (first.page === last.page) return firstPage.slice(start, end);
    return `${firstPage.slice(start)}\n${lastPage.slice(0, end)}`;
  }

  /** Whether two pieces of text occur within `distance` letters of each other. */
  near(quote: string, other: string, distance: number): boolean {
    const others = this.positions(other);
    return this.positions(quote).some((a) =>
      others.some((b) => Math.max(a[0], b[0]) - Math.min(a[1], b[1]) <= distance),
    );
  }
}
