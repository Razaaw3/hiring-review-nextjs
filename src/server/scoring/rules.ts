/** Criterion ratings and points, following sections 1 to 6 of the Scoring Rules. */

import { Activity, InvoiceSubject, Involvement } from "@/server/facts";
import type { Duty, Job, ResumeFacts } from "@/server/facts";
import { MINIMUM_MONTHS, calculateTenure } from "@/server/scoring/dates";
import type { Tenure } from "@/server/scoring/dates";
import { rateAccountingDegree, rateAdvancedExcel } from "@/server/scoring/gates";
import { Rating, Score, makeEvidence } from "@/server/scoring/results";
import type { CriterionName, CriterionResult, Evidence, EvidenceStatus } from "@/server/scoring/results";

export const MATERIALS_POINTS = 65;
export const AR_POINTS = 10;
export const PAYROLL_POINTS = 25;
export const NO_POINTS = 0;

const ORDER: Record<Rating, number> = { No: 0, Maybe: 1, Yes: 2 };
const SHARE: Record<Rating, number> = { No: 0, Maybe: 0.5, Yes: 1 };
const NON_MATERIAL: Partial<Record<InvoiceSubject, string>> = {
  labor_only: "labor only",
  service_only: "services only",
  rent_only: "rent only",
};
const AR_ACTIVITIES: Partial<Record<Activity, string>> = {
  customer_reconciliation: "customer-account reconciliation",
  cash_application: "cash application",
  collections: "collections",
};

export interface DutyRating {
  readonly rating: Rating;
  readonly reason: string;
  readonly missing: string | null;
}

const rated = (rating: Rating, reason: string, missing: string | null = null): DutyRating => ({
  rating,
  reason,
  missing,
});

export function rateMaterials(duty: Duty): DutyRating | null {
  if (duty.activity === Activity.INVOICES_DIRECTION_UNCLEAR) {
    return rated(Rating.NO, "processes invoices, but the resume does not say they were customer invoices");
  }
  if (duty.activity !== Activity.CUSTOMER_INVOICING) return null;
  const other = NON_MATERIAL[duty.invoice_subject];
  if (other) return rated(Rating.NO, `billing covers ${other}`);
  if (duty.invoice_subject !== InvoiceSubject.PHYSICAL && duty.invoice_subject !== InvoiceSubject.MIXED) {
    return rated(
      Rating.MAYBE,
      "customer invoicing is documented",
      "unclear whether invoices included materials or covered labor or services only",
    );
  }
  if (duty.involvement !== Involvement.PERSONAL) {
    return rated(
      Rating.MAYBE,
      "invoicing for physical products is documented",
      "unclear whether the candidate personally prepared, processed or issued the invoices",
    );
  }
  return rated(Rating.YES, "personally invoiced customers for physical products");
}

export function rateAr(duty: Duty): DutyRating | null {
  if (duty.activity === Activity.AR_GENERAL) {
    return rated(
      Rating.MAYBE,
      "accounts receivable work is documented",
      "unclear whether it included customer reconciliation, cash application or collections",
    );
  }
  const name = AR_ACTIVITIES[duty.activity];
  if (!name) return null;
  if (duty.involvement !== Involvement.PERSONAL) {
    return rated(Rating.MAYBE, `${name} is documented`, "unclear whether the work was hands-on");
  }
  return rated(Rating.YES, `performed ${name}`);
}

export function ratePayroll(duty: Duty): DutyRating | null {
  const missing = "unclear whether the candidate processed payroll directly";
  if (duty.activity === Activity.PAYROLL_ADJACENT) {
    return rated(Rating.MAYBE, "work next to payroll is documented", missing);
  }
  if (duty.activity !== Activity.PAYROLL_PROCESSING) return null;
  if (duty.involvement !== Involvement.PERSONAL) {
    return rated(Rating.MAYBE, "payroll oversight is documented", missing);
  }
  return rated(Rating.YES, "performed hands-on payroll work");
}

export function rateVendorAp(duty: Duty): DutyRating | null {
  if (duty.activity === Activity.INVOICES_DIRECTION_UNCLEAR) {
    return rated(Rating.MAYBE, "invoice processing is documented", "unclear whether these were vendor invoices");
  }
  if (duty.activity !== Activity.VENDOR_AP) return null;
  if (duty.involvement !== Involvement.PERSONAL) {
    return rated(Rating.MAYBE, "vendor AP is documented", "unclear whether the work was hands-on");
  }
  return rated(Rating.YES, "performed vendor invoice work");
}

interface Criterion {
  readonly rate: (duty: Duty) => DutyRating | null;
  readonly maximum: number;
  readonly noun: string;
  /** Activities that are worth showing even when they are not tied to a job. */
  readonly unlinked: readonly Activity[];
}

export const CRITERIA: Record<CriterionName, Criterion> = {
  materials_invoicing: {
    rate: rateMaterials,
    maximum: MATERIALS_POINTS,
    noun: "customer invoicing",
    unlinked: [Activity.CUSTOMER_INVOICING],
  },
  ar_follow_through: {
    rate: rateAr,
    maximum: AR_POINTS,
    noun: "AR follow-through",
    unlinked: [Activity.CUSTOMER_RECONCILIATION, Activity.CASH_APPLICATION, Activity.COLLECTIONS, Activity.AR_GENERAL],
  },
  payroll: {
    rate: ratePayroll,
    maximum: PAYROLL_POINTS,
    noun: "payroll work",
    unlinked: [Activity.PAYROLL_PROCESSING, Activity.PAYROLL_ADJACENT],
  },
  vendor_ap: { rate: rateVendorAp, maximum: NO_POINTS, noun: "vendor AP work", unlinked: [Activity.VENDOR_AP] },
};

export function pointsFor(rating: Rating, maximum: number): number {
  return maximum * SHARE[rating];
}

function jobEvidence(
  index: number,
  job: Job,
  duty: Duty,
  tenure: Tenure,
  status: EvidenceStatus,
  reason: string,
): Evidence {
  return {
    quote: duty.quote,
    section: job.section,
    job_index: index,
    employer: job.employer,
    title: job.title,
    dates: [job.start_text, job.end_text].filter(Boolean).join(" - ") || "no dates given",
    tenure: tenure.label,
    status,
    reason,
  };
}

/** Use the strongest rating found in any single job. Jobs are never added together. */
export function rateCriterion(
  name: CriterionName,
  facts: ResumeFacts,
  minimumMonths: number = MINIMUM_MONTHS,
): CriterionResult {
  const { rate, maximum, noun, unlinked: wanted } = CRITERIA[name];
  let best = rated(Rating.NO, `no ${noun} found in the job descriptions`);
  const evidence: { order: number; item: Evidence }[] = [];
  let excluded = false;

  for (const [index, job] of facts.jobs.entries()) {
    const tenure = calculateTenure(job.start_text, job.end_text);
    const reaches = minimumMonths > 0 ? tenure.reaches(minimumMonths) : true;
    for (const duty of job.duties) {
      let found = rate(duty);
      if (!found) continue;
      if (reaches === false) {
        excluded ||= found.rating !== Rating.NO;
        const reason = `job lasted ${tenure.label}, below the ${minimumMonths}-month minimum`;
        evidence.push({ order: -1, item: jobEvidence(index, job, duty, tenure, "excluded by tenure", reason) });
        continue;
      }
      if (reaches === null && found.rating !== Rating.NO) {
        const doubt = tenure.note || `the dates allow ${tenure.label}`;
        const gap = `cannot confirm the job lasted ${minimumMonths} months (${doubt})`;
        found = rated(Rating.MAYBE, found.reason, found.missing ? `${found.missing}; ${gap}` : gap);
      }
      const status = found.rating === Rating.NO ? "does not qualify" : "counted";
      const item = jobEvidence(index, job, duty, tenure, status, found.missing || found.reason);
      evidence.push({ order: ORDER[found.rating], item });
      const bothNo = found.rating === Rating.NO && best.rating === Rating.NO;
      if (ORDER[found.rating] > ORDER[best.rating] || bothNo) best = found;
    }
  }

  let reason = best.reason;
  if (best.rating === Rating.NO && excluded) {
    reason = `${noun} was found only in jobs shorter than ${minimumMonths} months`;
  }
  const unlinked = facts.unlinked.filter((u) => wanted.includes(u.activity));
  if (best.rating === Rating.NO && !excluded && unlinked.length) {
    reason += "; it is mentioned elsewhere, but not tied to a job, so tenure cannot be checked";
  }

  evidence.sort((a, b) => b.order - a.order);
  return {
    rating: best.rating,
    points: pointsFor(best.rating, maximum),
    maximum,
    explanation: `${reason[0].toUpperCase()}${reason.slice(1)}.`,
    missing_fact: best.rating === Rating.MAYBE ? best.missing : null,
    evidence: [
      ...evidence.map(({ item }) => item),
      ...unlinked.map(({ quote, section }) =>
        makeEvidence({ quote, section, status: "not tied to a job", reason: "no job or dates to check" }),
      ),
    ],
  };
}

function reviewFlags(
  results: Record<CriterionName, CriterionResult>,
  facts: ResumeFacts,
  off: ReadonlySet<string>,
): string[] {
  const flags: string[] = [];
  const labels = [
    ["materials_invoicing", "Customer invoicing"],
    ["ar_follow_through", "AR follow-through"],
    ["payroll", "Payroll"],
  ] as const;
  for (const [name, label] of labels) {
    if (off.has(name)) continue;
    const result = results[name];
    if (result.missing_fact) {
      flags.push(`${label}: ${result.missing_fact}`);
    } else if (result.rating === Rating.NO && result.evidence.some((e) => e.status === "not tied to a job")) {
      flags.push(`${label}: mentioned in the resume but not tied to a job`);
    }
  }
  const unclear = facts.jobs.some((j) => j.duties.some((d) => d.activity === Activity.INVOICES_DIRECTION_UNCLEAR));
  if (!off.has("materials_invoicing") && results.materials_invoicing.rating === Rating.NO && unclear) {
    flags.push("Customer invoicing: invoices are mentioned without saying whose");
  }
  return flags;
}

/** `off` names the checks and gates that do not count. Everything is still rated, with its evidence. */
export function scoreResume(facts: ResumeFacts, off: ReadonlySet<string> = new Set()): Score {
  const results = {
    materials_invoicing: rateCriterion("materials_invoicing", facts),
    ar_follow_through: rateCriterion("ar_follow_through", facts),
    payroll: rateCriterion("payroll", facts),
    vendor_ap: rateCriterion("vendor_ap", facts),
  };
  return new Score({
    ...results,
    accounting_degree: rateAccountingDegree(facts.education),
    advanced_excel: rateAdvancedExcel(facts.excel),
    flags: reviewFlags(results, facts, off),
    off,
  });
}
