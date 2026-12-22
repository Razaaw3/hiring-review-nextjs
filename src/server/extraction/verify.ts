/**
 * Check the AI's facts against the resume text before scoring can use them.
 *
 * A quote that is not in the resume is dropped. A label the quoted words do not
 * support is lowered. Nothing here can raise a rating.
 */

import type { Activity, Duty, Education, ExcelEvidence, ExcelKind, Job, ResumeFacts } from "@/server/facts";
import { ResumeText } from "@/server/quotes";
import { EVALUATION_DATE, parseDate, rangeEnd } from "@/server/scoring/dates";
import { casefold } from "@/server/text";
import { splitLines, splitWords, unicode } from "@/server/unicode";

export const NOT_CONFIRMED = "[not confirmed in resume]";
const MINIMUM_QUOTE = 8;
const SAME_JOB_DISTANCE = 2500;
const DATE_DISTANCE = 600;
const TODAY = EVALUATION_DATE.year * 12 + EVALUATION_DATE.month;

const pattern = (...parts: string[]): RegExp => unicode(new RegExp(parts.join(""), "i"));

const SERVICE_WORDS = pattern(
  String.raw`(?<!customer )(?<!client )\bservices?\b|labou?r|\bhour|time\s?sheet|time entr|utilit|electric|`,
  String.raw`energy|telecom|subscription|freight|\bloads?\b|haul|transport|legal|\bcases?\b|litigation|\brent|`,
  String.raw`leas(e|ing)|tenant|resident|parking|tuition|student|patient|medical|clinical|insurance|consult|`,
  String.raw`professional fee|management fee|program|cleaning|waste|membership|cost recovery`,
);

// Words for goods themselves. Shipping, orders and paperwork are left out: freight companies bill for them
// as a service.
const MATERIAL_WORDS = pattern(
  String.raw`\b(products?|goods|equipment|parts?|materials?|steel|metals?|alumin(i?)um|stainless|copper|pipes?|`,
  String.raw`tubes?|tubing|valves?|inventor(y|ies)|merchandise|supplies|vehicles?|trucks|tires?|fuels?|oil|gas|`,
  String.raw`ngl\W?s?|condensate|crude|petroleum|chemicals?|commodit(y|ies)|lumber|wood|concrete|cement|foods?|`,
  String.raw`beverages?|produce|meat|wine|apparel|clothing|garments?|textiles?|furniture|appliances?|machines?|`,
  String.raw`machinery|tools?|hardware|components?|devices?|electronics|computers|pharmaceuticals?|medications?|`,
  String.raw`drugs?|packaging|paper|plastics?|glass|items?|stock|feed|grain|seeds?|cotton|livestock|jewel(le)?ry|`,
  String.raw`books|flowers|plants|ingredients?|manufactured|fabricated)\b`,
);
const ACTIVITY_WORDS: Record<Activity, RegExp> = {
  customer_invoicing: pattern(String.raw`invoic|bill`),
  invoices_direction_unclear: pattern(String.raw`invoic|bill`),
  customer_reconciliation: pattern(String.raw`reconcil|balanc|statement|aging|discrepan|dispute`),
  cash_application: pattern(String.raw`cash|payment|deposit|receipt|remit|lockbox|check|ach|appl|post`),
  collections: pattern(
    String.raw`collect|past[- ]?due|overdue|delinquen|aging|outstanding|receivable|a/?r\b|dunning|unpaid|`,
    String.raw`follow|dso`,
  ),
  ar_general: pattern(String.raw`receivable|\ba/?r\b|ar/ap|ap/ar`),
  payroll_processing: pattern(String.raw`payroll|pay roll|wage|paycheck|time ?sheet|timecard|garnish|direct deposit`),
  payroll_adjacent: pattern(
    String.raw`payroll|pay roll|wage|time ?sheet|timecard|94[01]|w-?2|benefit|labou?r|compensation`,
  ),
  vendor_ap: pattern(
    String.raw`payable|vendor|supplier|invoic|\ba/?p\b|purchase|bill|check|payment|ar/ap|ap/ar|expense`,
  ),
};
const BACHELOR = pattern(
  String.raw`bachelor|baccalaur|undergraduate|\bb\.?\s?(s|a|b\.?a|sc|com|acc\w*)\b|\bbba\b|licen`,
);
const UNFINISHED = pattern(
  String.raw`\b(expected|anticipated|in progress|pursuing|currently enrolled|candidate for)\b`,
);
const STUDYING = pattern(
  String.raw`\b(present|current(ly)?|ongoing|continuing|enrolled|student|candidate|will graduate|incomplete)\b`,
);
const YEAR = unicode(/(?:[A-Za-z]+\.?\s+)?\b20\d{2}\b/g);
const POWER_QUERY = /power\s?query/i;
const EXCEL_WORDS: Partial<Record<ExcelKind, RegExp>> = {
  pivot_tables: /pivot/i,
  advanced_lookup: /[vxh][\s-]?look[\s-]?ups?|index\s*[-/&+,( ]*\s*(and\s*)?match|advanced look/i,
  power_query: POWER_QUERY,
  macros_vba: /macro|vba|visual basic/i,
  does_not_use: unicode(/\b(not|no|never|without|don.t|doesn.t)\b.*excel|excel.*\b(not|no|never)\b/is),
};
// Used to find techniques the AI missed. "Pivot" alone can be an ordinary verb.
const TECHNIQUE_SCAN: [ExcelKind, RegExp][] = [
  ["pivot_tables", unicode(/pivot\s*-?\s*(tables?|charts?)|\bpivots\b/i)],
  ["advanced_lookup", unicode(/\b[vxh][\s-]?look[\s-]?ups?\b|\bindex\s*[-/&+ ]\s*match/i)],
  ["power_query", POWER_QUERY],
];

export interface Verified {
  facts: ResumeFacts;
  failed_quotes: string[];
  notes: string[];
}

const supports = (activity: Activity, quote: string): boolean => ACTIVITY_WORDS[activity].test(quote);

/** The words that show what was invoiced, when they are in the resume near the duty. */
function proofFor(duty: Duty, text: ResumeText): string | null {
  const proof = text.find(duty.subject_quote);
  if (!proof || !duty.subject_quote || !text.near(duty.quote, duty.subject_quote, SAME_JOB_DISTANCE)) return null;
  return proof.excerpt;
}

function verifyDuty(duty: Duty, job: Job, text: ResumeText, out: Verified): Duty | null {
  const found = text.find(duty.quote, MINIMUM_QUOTE);
  if (!found) {
    out.failed_quotes.push(duty.quote);
    return null;
  }
  const quote = found.excerpt;
  if (!supports(duty.activity, quote)) {
    out.notes.push(`Ignored a label the quoted words do not support: “${quote}”`);
    return null;
  }

  let invoice_subject = duty.invoice_subject;
  let subject_quote: string | null = null;
  if (duty.activity !== "customer_invoicing") {
    invoice_subject = "not_applicable";
  } else if (invoice_subject === "physical" || invoice_subject === "mixed") {
    if (duty.subject_quote && !text.find(duty.subject_quote)) out.failed_quotes.push(duty.subject_quote);
    const proof = proofFor(duty, text);
    if (proof && MATERIAL_WORDS.test(proof)) {
      subject_quote = proof;
    } else {
      invoice_subject = "unclear";
      out.notes.push(`No wording confirms physical products were invoiced: “${quote}”`);
    }
  } else if (invoice_subject !== "unclear" && invoice_subject !== "not_applicable") {
    const proof = proofFor(duty, text);
    const heading = casefold(`${job.employer} | ${job.title}`);
    if (proof && SERVICE_WORDS.test(proof) && !heading.includes(casefold(proof))) subject_quote = proof;
    else invoice_subject = "unclear"; // an employer name or job title does not show what was billed
  } else {
    invoice_subject = "unclear";
  }
  return { ...duty, quote, invoice_subject, subject_quote };
}

function verifyJob(job: Job, text: ResumeText, out: Verified): Job {
  const confirmed = (name: "employer" | "title"): string => {
    const found = text.find(job[name]);
    if (job[name] && !found) {
      out.failed_quotes.push(job[name]);
      out.notes.push(`The ${name} of one job could not be matched to the resume text.`);
    }
    return found ? found.excerpt : NOT_CONFIRMED;
  };
  const employer = confirmed("employer");
  const title = confirmed("title");
  const anchors = [title, employer].filter((v) => v !== NOT_CONFIRMED);

  const date = (value: string | null): string | null => {
    if (!value) return null;
    const found = text.find(value);
    if (!found) {
      out.failed_quotes.push(value);
      out.notes.push(`A date for ${title} could not be matched to the resume text.`);
      return null;
    }
    if (anchors.length && !anchors.some((a) => text.near(value, a, DATE_DISTANCE))) {
      out.notes.push(`Check the dates for ${title}: they are not next to the job in the file.`);
    }
    return found.excerpt;
  };
  const start_text = date(job.start_text);
  const end_text = date(job.end_text);
  const section = text.section(job.section, job.title);
  const duties = job.duties.map((d) => verifyDuty(d, job, text, out)).filter((d) => d !== null);
  return { section, employer, title, start_text, end_text, duties };
}

/** Whether the lines around a degree say it is unfinished, whatever the AI reported. */
function shownUnfinished(lines: string): boolean {
  const dates = (lines.match(YEAR) ?? []).map((m) => parseDate(m));
  return UNFINISHED.test(lines) || dates.some((d) => d !== null && d.first > TODAY);
}

/**
 * Whether a degree the AI called unfinished ended before the evaluation month, with nothing saying otherwise.
 *
 * The AI does not know the evaluation date, so it can take a recent graduation for a future one.
 */
export function finishedByNow(item: Education, lines: string): boolean {
  const end = rangeEnd(item.date_text);
  return end !== null && end.last < TODAY && !shownUnfinished(lines) && !STUDYING.test(lines);
}

function excelKind(item: ExcelEvidence, quote: string): ExcelKind {
  if (item.kind === "workflow") {
    const concrete = /excel|spreadsheet|workbook|macro|pivot/i.test(quote) && splitWords(quote).length >= 6;
    return concrete ? "workflow" : "generic";
  }
  return EXCEL_WORDS[item.kind]?.test(quote) === false ? "generic" : item.kind;
}

function scanTechniques(text: ResumeText, known: ExcelEvidence[]): ExcelEvidence[] {
  const lines = text.pages.flatMap((page) => splitLines(page));
  return TECHNIQUE_SCAN.flatMap(([kind, words]) => {
    const line = known.some((e) => e.kind === kind) ? undefined : lines.find((l) => words.test(l));
    return line === undefined ? [] : [{ section: text.section(null, line), quote: line.trim(), kind }];
  });
}

function verifyEducation(item: Education, text: ResumeText, out: Verified): Education | null {
  const found = text.find(item.quote, 3);
  if (!found) {
    out.failed_quotes.push(item.quote);
    return null;
  }
  const quote = found.excerpt;
  const checked: Education = {
    ...item,
    quote,
    section: text.section(item.section, quote),
    degree_text: text.find(item.degree_text)?.excerpt ?? quote,
  };
  if (item.date_text && !text.find(item.date_text)) {
    out.failed_quotes.push(item.date_text);
    checked.date_text = null;
  }
  if (item.accounting === "explicit" && !quote.toLowerCase().includes("account")) checked.accounting = "not_stated";
  if (item.level === "bachelor" && !BACHELOR.test(quote)) checked.level = "unclear";
  const lines = text.lineAround(found);
  if (item.status === "completed" || item.status === "unclear") {
    if (shownUnfinished(lines)) checked.status = "in_progress";
  } else if (item.status === "in_progress" && finishedByNow(checked, lines)) {
    checked.status = "completed";
  }
  return checked;
}

export function verify(facts: ResumeFacts, pages: string[]): Verified {
  const text = new ResumeText(pages);
  const out: Verified = { facts, failed_quotes: [], notes: [] };
  const jobs = facts.jobs.map((job) => verifyJob(job, text, out));
  const education = facts.education.map((e) => verifyEducation(e, text, out)).filter((e) => e !== null);

  const excel: ExcelEvidence[] = [];
  for (const item of facts.excel) {
    const quote = text.find(item.quote, 3)?.excerpt;
    if (quote === undefined) out.failed_quotes.push(item.quote);
    else excel.push({ section: text.section(item.section, quote), quote, kind: excelKind(item, quote) });
  }
  excel.push(...scanTechniques(text, excel));

  const unlinked: ResumeFacts["unlinked"] = [];
  for (const item of facts.unlinked) {
    const quote = text.find(item.quote, 3)?.excerpt;
    if (quote === undefined) out.failed_quotes.push(item.quote);
    else if (supports(item.activity, quote)) {
      unlinked.push({ ...item, quote, section: text.section(item.section, quote) });
    }
  }
  out.facts = { jobs, education, excel, unlinked };
  out.notes = [...new Set(out.notes)];
  return out;
}
