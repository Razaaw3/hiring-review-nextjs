/** Scores as JSON, for the web pages and the ranking index. */

import type { ResumeText } from "@/server/quotes";
import type {
  CriterionName,
  CriterionResult,
  Evidence,
  Gate,
  GateName,
  GateResult,
  Rating,
  Score,
} from "@/server/scoring/results";

export interface EvidenceJson extends Omit<Evidence, "job_index"> {
  page: number | null;
}

/** The explanation and evidence are there only when the resume text was given. */
export interface CriterionJson {
  rating: Rating;
  points: string;
  maximum: string;
  explanation?: string;
  missing_fact?: string | null;
  evidence?: EvidenceJson[];
  counted?: boolean; // not for vendor AP, which never counts
}

export interface GateJson {
  status: Gate;
  explanation?: string;
  evidence?: EvidenceJson[];
  counted: boolean;
}

export type ScoreJson = Record<CriterionName, CriterionJson> &
  Record<GateName, GateJson> & {
    ar_score: string;
    ar_maximum: string;
    meets_both_gates: boolean;
    total: string;
    maximum: string;
    off: string[];
  };

function evidenceJson(item: Evidence, text: ResumeText): EvidenceJson {
  return {
    quote: item.quote,
    section: item.section,
    page: text.find(item.quote)?.page ?? null,
    employer: item.employer,
    title: item.title,
    dates: item.dates,
    tenure: item.tenure,
    status: item.status,
    reason: item.reason,
  };
}

function criterion(item: CriterionResult, text: ResumeText | null): CriterionJson {
  return {
    rating: item.rating,
    points: item.points.toFixed(2),
    maximum: item.maximum.toFixed(2),
    ...(text && {
      explanation: item.explanation,
      missing_fact: item.missing_fact,
      evidence: item.evidence.map((e) => evidenceJson(e, text)),
    }),
  };
}

function gate(item: GateResult, text: ResumeText | null, counted: boolean): GateJson {
  return {
    status: item.status,
    ...(text && { explanation: item.explanation, evidence: item.evidence.map((e) => evidenceJson(e, text)) }),
    counted,
  };
}

/** Ratings and points. With the resume text, also the explanations and evidence. */
export function scoreJson(score: Score, text: ResumeText | null = null): ScoreJson {
  const counted = (name: string): boolean => !score.off.has(name);
  return {
    materials_invoicing: {
      ...criterion(score.materials_invoicing, text),
      counted: counted("materials_invoicing"),
    },
    ar_follow_through: { ...criterion(score.ar_follow_through, text), counted: counted("ar_follow_through") },
    ar_score: score.ar_score.toFixed(2),
    ar_maximum: score.ar_maximum.toFixed(2),
    payroll: { ...criterion(score.payroll, text), counted: counted("payroll") },
    vendor_ap: criterion(score.vendor_ap, text),
    accounting_degree: gate(score.accounting_degree, text, counted("accounting_degree")),
    advanced_excel: gate(score.advanced_excel, text, counted("advanced_excel")),
    meets_both_gates: score.meets_both_gates,
    total: score.total.toFixed(2),
    maximum: score.maximum.toFixed(2),
    off: [...score.off].sort(),
  };
}
