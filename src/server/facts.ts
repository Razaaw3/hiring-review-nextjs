/**
 * Facts extracted from one resume.
 *
 * This is the only thing the AI may return. There is deliberately no field for a
 * rating, points, gate status, total or rank: those are calculated in src/server/scoring.
 */

import { z } from "zod";

export const Activity = {
  CUSTOMER_INVOICING: "customer_invoicing",
  CUSTOMER_RECONCILIATION: "customer_reconciliation",
  CASH_APPLICATION: "cash_application",
  COLLECTIONS: "collections",
  AR_GENERAL: "ar_general",
  PAYROLL_PROCESSING: "payroll_processing",
  PAYROLL_ADJACENT: "payroll_adjacent",
  VENDOR_AP: "vendor_ap",
  INVOICES_DIRECTION_UNCLEAR: "invoices_direction_unclear",
} as const;
export type Activity = (typeof Activity)[keyof typeof Activity];

export const InvoiceSubject = {
  PHYSICAL: "physical",
  MIXED: "mixed",
  LABOR_ONLY: "labor_only",
  SERVICE_ONLY: "service_only",
  RENT_ONLY: "rent_only",
  UNCLEAR: "unclear",
  NOT_APPLICABLE: "not_applicable",
} as const;
export type InvoiceSubject = (typeof InvoiceSubject)[keyof typeof InvoiceSubject];

export const Involvement = {
  PERSONAL: "personal",
  OVERSIGHT: "oversight",
  UNCLEAR: "unclear",
} as const;
export type Involvement = (typeof Involvement)[keyof typeof Involvement];

export const DegreeLevel = {
  BACHELOR: "bachelor",
  MASTER: "master",
  DOCTORATE: "doctorate",
  ASSOCIATE: "associate",
  OTHER: "other",
  UNCLEAR: "unclear",
} as const;
export type DegreeLevel = (typeof DegreeLevel)[keyof typeof DegreeLevel];

export const AccountingField = {
  EXPLICIT: "explicit",
  OTHER_FIELD: "other_field",
  NOT_STATED: "not_stated",
} as const;
export type AccountingField = (typeof AccountingField)[keyof typeof AccountingField];

export const DegreeStatus = {
  COMPLETED: "completed",
  IN_PROGRESS: "in_progress",
  NOT_COMPLETED: "not_completed",
  UNCLEAR: "unclear",
} as const;
export type DegreeStatus = (typeof DegreeStatus)[keyof typeof DegreeStatus];

export const ExcelKind = {
  PIVOT_TABLES: "pivot_tables",
  ADVANCED_LOOKUP: "advanced_lookup",
  POWER_QUERY: "power_query",
  MACROS_VBA: "macros_vba",
  WORKFLOW: "workflow",
  GENERIC: "generic",
  DOES_NOT_USE: "does_not_use",
} as const;
export type ExcelKind = (typeof ExcelKind)[keyof typeof ExcelKind];

export const Duty = z.strictObject({
  quote: z.string(),
  subject_quote: z.string().nullable(),
  activity: z.enum(Activity),
  invoice_subject: z.enum(InvoiceSubject),
  involvement: z.enum(Involvement),
});
export type Duty = z.infer<typeof Duty>;

export const Job = z.strictObject({
  section: z.string(),
  employer: z.string(),
  title: z.string(),
  start_text: z.string().nullable(),
  end_text: z.string().nullable(),
  duties: z.array(Duty),
});
export type Job = z.infer<typeof Job>;

export const Education = z.strictObject({
  section: z.string(),
  quote: z.string(),
  degree_text: z.string(),
  date_text: z.string().nullable(),
  level: z.enum(DegreeLevel),
  accounting: z.enum(AccountingField),
  status: z.enum(DegreeStatus),
});
export type Education = z.infer<typeof Education>;

export const ExcelEvidence = z.strictObject({
  section: z.string(),
  quote: z.string(),
  kind: z.enum(ExcelKind),
});
export type ExcelEvidence = z.infer<typeof ExcelEvidence>;

/** A relevant statement in a summary or skills list, not tied to a job. */
export const UnlinkedEvidence = z
  .strictObject({ section: z.string(), quote: z.string(), activity: z.enum(Activity) })
  .describe("A relevant statement in a summary or skills list, not tied to a job.");
export type UnlinkedEvidence = z.infer<typeof UnlinkedEvidence>;

export const ResumeFacts = z.strictObject({
  jobs: z.array(Job),
  education: z.array(Education),
  excel: z.array(ExcelEvidence),
  unlinked: z.array(UnlinkedEvidence),
});
export type ResumeFacts = z.infer<typeof ResumeFacts>;
