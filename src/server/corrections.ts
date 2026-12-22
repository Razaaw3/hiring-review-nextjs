/** Reviewer corrections. A reviewer corrects facts, never points; code then recalculates. */

import { ResumeFacts } from "@/server/facts";
import { isOngoing, parseDate } from "@/server/scoring/dates";

const ALLOWED = new RegExp(
  "^(?:" +
    String.raw`jobs\.\d+\.(start_text|end_text)|jobs\.\d+\.duties\.\d+\.(activity|invoice_subject|involvement)` +
    String.raw`|education\.\d+\.(accounting|level|status)|excel\.\d+\.kind` +
    ")$",
);

export class InvalidCorrection extends Error {
  override name = "InvalidCorrection";
}

type Fields = Record<string, unknown>;

/** The object that holds the field, and the field's name. */
function parent(data: ResumeFacts, path: string): [Fields, string] {
  if (!ALLOWED.test(path)) throw new InvalidCorrection("This field cannot be corrected.");
  const steps = path.split(".");
  const last = steps.pop() as string;
  let target: unknown = data;
  for (const step of steps) target = (target as Fields | undefined)?.[/^\d+$/.test(step) ? Number(step) : step];
  if (!target) throw new InvalidCorrection("This field does not exist.");
  return [target as Fields, last];
}

export function readValue(facts: ResumeFacts, path: string): string | null {
  const [target, last] = parent(facts, path);
  return target[last] as string | null;
}

export function applyCorrection(facts: ResumeFacts, path: string, value: string | null): ResumeFacts {
  const data = structuredClone(facts);
  const [target, last] = parent(data, path);
  if (last === "start_text" || last === "end_text") {
    value = (value ?? "").trim() || null;
    if (value && !parseDate(value) && !(last === "end_text" && isOngoing(value))) {
      throw new InvalidCorrection("Enter a date such as March 2021, or Present for an end date.");
    }
  }
  target[last] = value;
  const checked = ResumeFacts.safeParse(data);
  if (!checked.success) throw new InvalidCorrection("This is not a valid value for the field.");
  return checked.data;
}

/** The part of a stored correction that is needed to apply it. */
export interface StoredCorrection {
  readonly path: string;
  readonly new: string | null;
  readonly undone_at: string | null;
}

export function applyAll(facts: ResumeFacts, corrections: readonly StoredCorrection[]): ResumeFacts {
  return corrections
    .filter((item) => !item.undone_at)
    .reduce((current, item) => applyCorrection(current, item.path, item.new), facts);
}
