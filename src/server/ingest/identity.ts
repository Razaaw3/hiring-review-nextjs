/**
 * Find the candidate's name and mask contact details. No AI is involved.
 *
 * The name is used for display and for ordering ties. It is masked, together with
 * contact details, before any text is sent for the extraction that feeds scoring.
 */

import { posix } from "node:path";
import { plainText } from "@/server/text";
import { splitLines, splitWords, unicode } from "@/server/unicode";

const EMAIL = unicode(/[\w.+%-]+\s?@\s?[\w-]+(?:\.[\w-]+)*/g);
const PHONE = unicode(/(?<![\w$])(?:\+?\d{1,3}[\s.-]?)?(?:\(\d{3}\)|\d{3})[\s.-]{1,3}\d{3}[\s.-]{1,3}\d{4}(?!\d)/g);
const LINK = unicode(/(?:https?:\/\/|www\.|(?:[\w-]+\.)?linkedin(?:\.com)?\/|github\.com)\S*/gi);
const STREET = unicode(
  new RegExp(
    String.raw`\b\d{1,6}\s+(?:[A-Z][\w.]*\s+){1,5}(?:St|Street|Ave|Avenue|Rd|Road|Dr|Drive|Ln|Lane|Blvd|Ct|Court|` +
      String.raw`Way|Pkwy|Parkway|Cir|Circle|Trl|Trail|Pl|Place)\b\.?(?:,?\s*(?:Apt|Unit|#)\s*\w+)?`,
    "g",
  ),
);
const PERSONAL = unicode(
  /^.*\b(date of birth|dob|nationality|citizenship|gender|sex|marital status|religion|age)\s*[:\-–].*$/gim,
);
const HEADINGS = unicode(
  new RegExp(
    String.raw`\b(resume|résumé|curriculum|vitae|summary|profile|objective|experience|education|skills|contact|` +
      String.raw`accountant|accounting|manager|analyst|specialist|phone|email|address)\b`,
    "i",
  ),
);
const LETTER = String.raw`[\p{L}\p{Nl}\p{No}]`;
const NAME_PART = String.raw`${LETTER}[\p{L}\p{N}_.'’-]*`;
const PERSON = new RegExp(String.raw`^${NAME_PART}(?:\s+\(?${NAME_PART}\)?){1,4}$`, "u");

const words = (text: string): string[] => plainText(text).match(/[\p{L}\p{Nl}\p{No}]+/gu) ?? [];

/** Keep the name when a line also holds contact details, a job title or a city. */
function trim(line: string): string {
  const parts = line
    .replace(PHONE, "|")
    .replace(EMAIL, "|")
    .replace(LINK, "|")
    .split(/[|•·*■]+|\s{3,}|\t/);
  const size = (part: string): number => {
    const count = words(part).length;
    return count <= 6 ? count : 0;
  };
  const longest = parts.reduce((best, part) => (size(part) > size(best) ? part : best));
  const [first, ...rest] = longest.split(",");
  const credentials = rest.filter((r) => /^\s*(?:[A-Z]{2,5}|Jr\.?|Sr\.?)\s*$/.test(r)).map((r) => r.trim());
  return [first.trim(), ...credentials]
    .join(", ")
    .replace(/^(?:mr|mrs|ms|dr)\.?\s+/i, "")
    .replace(/^[ ,;:\-–]+|[ ,;:\-–]+$/g, "");
}

/** Return the name as written in the resume, or the file name if it cannot be found. */
export function candidateName(text: string, filename: string): string {
  const stem = posix.parse(filename).name.replaceAll("_", "'");
  const expected = new Set(words(stem).filter((w) => w.length > 1));
  const lines = splitLines(text)
    .map((line) => line.trim())
    .filter(Boolean);

  for (const [index, line] of lines.entries()) {
    const following = lines[index + 1] ?? "";
    const name = trim(line);
    const found = words(name);
    const known = new Set(found);
    const shared = [...expected].filter((w) => known.has(w)).length;
    if (found.length >= 2 && found.length <= 6 && shared >= Math.min(2, expected.size)) {
      const more = words(following).some((w) => expected.has(w) && !known.has(w));
      return splitWords(following).length === 1 && more ? `${name} ${following}` : name; // a long name on two lines
    }
  }
  const all = new Set(words(text));
  if (expected.size >= 2 && [...expected].every((w) => all.has(w))) return stem;
  for (const line of lines.slice(0, 5)) {
    const name = trim(line);
    if (PERSON.test(name) && !HEADINGS.test(name)) return name;
  }
  return stem;
}

export function maskIdentity(text: string, name: string): string {
  for (const pattern of [EMAIL, LINK, PHONE, STREET, PERSONAL]) text = text.replace(pattern, "[removed]");
  const parts = splitWords(name);
  if (parts.length >= 2) {
    const pattern = parts.map((w) => w.replace(/[\\^$.*+?()[\]{}|/]/g, String.raw`\$&`)).join(String.raw`\s+`);
    text = text.replace(new RegExp(pattern, "giu"), "[candidate]");
  }
  return text;
}

/** Emails and phone numbers, used only to spot the same person in two files. */
export function contactKeys(text: string): Set<string> {
  const emails = (text.match(EMAIL) ?? []).map((m) => m.replace(/\s/g, "").toLowerCase());
  const phones = (text.match(PHONE) ?? []).map((m) => m.replace(/\P{Nd}/gu, "").slice(-10));
  return new Set([...emails, ...phones]);
}
