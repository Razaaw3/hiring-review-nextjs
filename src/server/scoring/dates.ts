/** Job tenure, following section 4 of the Scoring Rules. */

export interface CalendarDate {
  readonly year: number;
  readonly month: number;
  readonly day: number;
}

export const EVALUATION_DATE: CalendarDate = { year: 2026, month: 12, day: 16 };
export const MINIMUM_MONTHS = 12;

const MONTHS = new Map(
  [
    ["jan", "january"],
    ["feb", "february"],
    ["mar", "march"],
    ["apr", "april"],
    ["may"],
    ["jun", "june"],
    ["jul", "july"],
    ["aug", "august"],
    ["sep", "sept", "september"],
    ["oct", "october"],
    ["nov", "november"],
    ["dec", "december"],
  ].flatMap((names, index) => names.map((name) => [name, index + 1] as const)),
);
// Seasons give a range of possible months.
const SEASONS = new Map<string, readonly [number, number]>([
  ["spring", [3, 5]],
  ["summer", [6, 8]],
  ["fall", [9, 11]],
  ["autumn", [9, 11]],
]);

// Word edges that also know accented letters, which \b does not.
const START = String.raw`(?<![\p{L}\p{N}_])`;
const END = String.raw`(?![\p{L}\p{N}_])`;
const pattern = (body: string, flags = "u"): RegExp => new RegExp(body, flags);

const ONGOING = pattern(
  String.raw`${START}(present|current|currently|now|today|ongoing|to[\- ]date|till[\- ]date)${END}`,
  "iu",
);
const SINCE = pattern(`${START}since${END}`, "iu");
const ORDINAL = pattern(String.raw`(\d)(st|nd|rd|th)${END}`, "gu");
const YEAR_FIRST = pattern(String.raw`${START}(\d{4})-(\d{1,2})(?:-(\d{1,2}))?${END}`);
const NUMERIC = pattern(String.raw`${START}(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{4}|\d{2})${END}`);
const MONTH_DAY_YEAR = pattern(String.raw`${START}([a-z]+)\.?\s*(\d{1,2})\s*,\s*(\d{4})${END}`);
const DAY_MONTH_YEAR = pattern(String.raw`${START}(\d{1,2})\s+([a-z]+)\.?,?\s+(\d{4})${END}`);
const WORD_YEAR = pattern(String.raw`([a-z]+)[\s.,\/'\-]*(\d{4}|\d{2})${END}`, "gu");
const MONTH_YEAR = pattern(String.raw`${START}(\d{1,2})\s*[\/.\-]\s*(\d{4}|\d{2})${END}`);
const YEAR_ONLY = pattern(String.raw`${START}((?:19|20)\d{2})${END}`);
const RANGE_DASH = pattern(String.raw`\s*[–—]\s*|\s+-\s*|-\s+|(?<=\d{4})-(?=\d{4})|${START}to${END}`, "iu");

/** A date as precise as the resume makes it. `day` is set only for full dates. */
export class ResumeDate {
  constructor(
    readonly first_year: number,
    readonly first_month: number,
    readonly last_year: number,
    readonly last_month: number,
    readonly day: number | null = null,
  ) {}

  get first(): number {
    return this.first_year * 12 + this.first_month;
  }

  get last(): number {
    return this.last_year * 12 + this.last_month;
  }
}

/** Shortest and longest tenure the written dates allow, in elapsed months. */
export class Tenure {
  constructor(
    readonly shortest: number | null,
    readonly longest: number | null,
    readonly ongoing = false,
    readonly note: string | null = null,
  ) {}

  get known(): boolean {
    return this.shortest !== null && this.longest !== null;
  }

  /** True, false, or null when the dates cannot settle it. */
  reaches(months: number): boolean | null {
    if (this.shortest === null || this.longest === null) return null;
    if (this.shortest >= months) return true;
    if (this.longest < months) return false;
    return null;
  }

  get label(): string {
    if (!this.known) return "unknown";
    if (this.shortest === this.longest) return `${this.shortest} months`;
    return `${this.shortest}-${this.longest} months`;
  }
}

export function isOngoing(text: string | null): boolean {
  return Boolean(text && ONGOING.test(text));
}

function fullYear(text: string): number {
  const value = Number(text);
  if (value >= 100) return value;
  return value <= 40 ? 2000 + value : 1900 + value;
}

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function exact(year: number, month: number, day: number | null = null): ResumeDate | null {
  if (month < 1 || month > 12 || year < 1950 || year > 2100) return null;
  if (day !== null && (day < 1 || day > daysInMonth(year, month))) return null;
  return new ResumeDate(year, month, year, month, day);
}

/** Parse one date. Returns null rather than guessing. */
export function parseDate(text: string | null): ResumeDate | null {
  if (!text) return null;
  const clean = text
    .trim()
    .toLowerCase()
    .replace(/[‘’´`]/g, "'")
    .replace(ORDINAL, "$1");

  let m = YEAR_FIRST.exec(clean);
  if (m && Number(m[2]) <= 12) return exact(Number(m[1]), Number(m[2]), m[3] ? Number(m[3]) : null);

  m = NUMERIC.exec(clean);
  if (m) {
    let [month, day] = [Number(m[1]), Number(m[2])];
    if (month > 12 && day <= 12) [month, day] = [day, month]; // 25/03/2024 can only be day first
    return exact(fullYear(m[3]), month, day);
  }

  m = MONTH_DAY_YEAR.exec(clean);
  let month = m && MONTHS.get(m[1]);
  if (m && month) return exact(Number(m[3]), month, Number(m[2]));

  m = DAY_MONTH_YEAR.exec(clean);
  month = m && MONTHS.get(m[2]);
  if (m && month) return exact(Number(m[3]), month, Number(m[1]));

  for (const [, word, digits] of clean.matchAll(WORD_YEAR)) {
    const year = fullYear(digits);
    const named = MONTHS.get(word);
    if (named) return exact(year, named);
    const season = SEASONS.get(word);
    if (season) return new ResumeDate(year, season[0], year, season[1]);
    // December of the year before, to February: "Winter 2024" can be either end
    if (word === "winter") return new ResumeDate(year - 1, 12, year, 12);
  }

  m = MONTH_YEAR.exec(clean);
  if (m) return exact(fullYear(m[2]), Number(m[1]));
  m = YEAR_ONLY.exec(clean);
  if (m) return new ResumeDate(Number(m[1]), 1, Number(m[1]), 12);
  return null;
}

/** The last date in "August 2022 - May 2026", or the only one in "May 2026". */
export function rangeEnd(text: string | null): ResumeDate | null {
  return text ? parseDate(text.split(RANGE_DASH).at(-1) ?? null) : null;
}

export function calculateTenure(
  startText: string | null,
  endText: string | null,
  evaluation: CalendarDate = EVALUATION_DATE,
): Tenure {
  const start = parseDate(startText);
  if (!start) return new Tenure(null, null, false, "start date is missing or unreadable");

  const since = SINCE.test(startText ?? "");
  let ongoing = isOngoing(endText) || (!endText && (since || isOngoing(startText)));
  const { year, month, day } = evaluation;
  const today = new ResumeDate(year, month, year, month, day);
  let note: string | null = null;
  let end: ResumeDate | null = today;
  if (!ongoing) {
    end = parseDate(endText);
    if (!end) return new Tenure(null, null, false, "end date is missing or unreadable");
    if (end.first > today.last) {
      end = today;
      ongoing = true;
      note = "end date is after the evaluation date, so tenure stops there";
    } else if (end.last > today.last) {
      end = new ResumeDate(end.first_year, end.first_month, today.last_year, today.last_month);
    }
  }

  if (start.first > today.last) return new Tenure(0, 0, ongoing, "job starts after the evaluation date");
  if (end.last < start.first) return new Tenure(null, null, false, "end date is before the start date");

  let longest = end.last - start.first;
  let shortest = Math.max(0, end.first - start.last);
  if (start.day && end.day && end.day < start.day) {
    longest = shortest = Math.max(0, longest - 1); // only completed months count
  }
  return new Tenure(shortest, longest, ongoing, note);
}
