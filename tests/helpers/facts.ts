import { Activity } from "@/server/facts";
import type { Duty, Education, ExcelEvidence, ExcelKind, Job, ResumeFacts, UnlinkedEvidence } from "@/server/facts";

interface DutyOptions {
  quote?: string;
  proof?: string | null;
}

export function duty(
  activity: Activity,
  subject: Duty["invoice_subject"] | null = null,
  involvement: Duty["involvement"] = "personal",
  { quote = "Prepared customer invoices", proof = null }: DutyOptions = {},
): Duty {
  const standard = activity === Activity.CUSTOMER_INVOICING ? "unclear" : "not_applicable";
  return { quote, subject_quote: proof, activity, invoice_subject: subject ?? standard, involvement };
}

interface JobOptions {
  start?: string | null;
  end?: string | null;
  title?: string;
  employer?: string;
}

export function job(
  duties: Duty[],
  { start = "January 2020", end = "Present", title = "Clerk", employer = "Acme" }: JobOptions = {},
): Job {
  return { section: "Experience", employer, title, start_text: start, end_text: end, duties: [...duties] };
}

interface DegreeOptions extends Partial<Pick<Education, "level" | "accounting" | "status" | "quote">> {
  date?: string | null;
}

export function degree({
  level = "bachelor",
  accounting = "explicit",
  status = "completed",
  quote = "B.S. in Accounting",
  date = null,
}: DegreeOptions = {}): Education {
  return { section: "Education", quote, degree_text: quote, date_text: date, level, accounting, status };
}

export function excel(...kinds: ExcelKind[]): ExcelEvidence[] {
  return kinds.map((kind) => ({ section: "Skills", quote: kind, kind }));
}

export interface FactsOptions {
  education?: Education[];
  excel_items?: ExcelEvidence[];
  unlinked?: UnlinkedEvidence[];
}

export function facts(
  jobs: Job[] = [],
  { education = [], excel_items = [], unlinked = [] }: FactsOptions = {},
): ResumeFacts {
  return { jobs: [...jobs], education: [...education], excel: [...excel_items], unlinked: [...unlinked] };
}

export const INVOICING = duty("customer_invoicing", "physical", "personal", { proof: "steel products" });
export const CASH = duty("cash_application", null, "personal", { quote: "Applied customer payments" });
export const PAYROLL = duty("payroll_processing", null, "personal", { quote: "Processed payroll" });
export const AP = duty("vendor_ap", null, "personal", { quote: "Entered vendor invoices" });
export const BOTH_GATES = { education: [degree()], excel_items: excel("pivot_tables", "advanced_lookup") };
