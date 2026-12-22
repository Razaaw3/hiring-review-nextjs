/** Results of scoring. These are produced by code only. */

export const Rating = { YES: "Yes", MAYBE: "Maybe", NO: "No" } as const;
export type Rating = (typeof Rating)[keyof typeof Rating];

export const Gate = { MET: "Met", UNVERIFIED: "Unverified", MISMATCH: "Documented mismatch" } as const;
export type Gate = (typeof Gate)[keyof typeof Gate];

export type EvidenceStatus = "counted" | "excluded by tenure" | "not tied to a job" | "does not qualify";

export interface Evidence {
  readonly quote: string;
  readonly section: string;
  readonly job_index: number | null;
  readonly employer: string | null;
  readonly title: string | null;
  readonly dates: string | null;
  readonly tenure: string | null;
  readonly status: EvidenceStatus;
  readonly reason: string | null;
}

/** Evidence with everything that is not given left empty. */
export function makeEvidence(given: Pick<Evidence, "quote" | "section"> & Partial<Evidence>): Evidence {
  return {
    job_index: null,
    employer: null,
    title: null,
    dates: null,
    tenure: null,
    status: "counted",
    reason: null,
    ...given,
  };
}

export interface CriterionResult {
  readonly rating: Rating;
  readonly points: number;
  readonly maximum: number;
  readonly explanation: string;
  readonly missing_fact: string | null;
  readonly evidence: readonly Evidence[];
}

export interface GateResult {
  readonly status: Gate;
  readonly explanation: string;
  readonly evidence: readonly Evidence[];
}

export const SCORED = {
  materials_invoicing: "Customer materials invoicing",
  ar_follow_through: "AR follow-through",
  payroll: "Payroll",
} as const;
export type ScoredName = keyof typeof SCORED;

export const GATES = {
  accounting_degree: "Accounting degree gate",
  advanced_excel: "Advanced Excel gate",
} as const;
export type GateName = keyof typeof GATES;

export type CriterionName = ScoredName | "vendor_ap";

export const SCORED_NAMES = Object.keys(SCORED) as ScoredName[];
export const GATE_NAMES = Object.keys(GATES) as GateName[];

/** Says which of the standard rules are turned off, or nothing. */
export function describeOff(off: ReadonlySet<string>): string {
  const names = Object.entries({ ...SCORED, ...GATES })
    .filter(([name]) => off.has(name))
    .map(([, label]) => label);
  return names.length ? `Not the standard scoring rules. Turned off: ${names.join(", ")}.` : "";
}

export type ScoreParts = Record<CriterionName, CriterionResult> &
  Record<GateName, GateResult> & { flags?: readonly string[]; off?: ReadonlySet<string> };

const sum = (values: number[]): number => values.reduce((total, value) => total + value, 0);

export class Score {
  readonly materials_invoicing: CriterionResult;
  readonly ar_follow_through: CriterionResult;
  readonly payroll: CriterionResult;
  readonly vendor_ap: CriterionResult;
  readonly accounting_degree: GateResult;
  readonly advanced_excel: GateResult;
  readonly flags: readonly string[];
  /** Checks and gates a reviewer turned off: still rated, never counted. */
  readonly off: ReadonlySet<string>;

  constructor(parts: ScoreParts) {
    this.materials_invoicing = parts.materials_invoicing;
    this.ar_follow_through = parts.ar_follow_through;
    this.payroll = parts.payroll;
    this.vendor_ap = parts.vendor_ap;
    this.accounting_degree = parts.accounting_degree;
    this.advanced_excel = parts.advanced_excel;
    this.flags = parts.flags ?? [];
    this.off = parts.off ?? new Set();
  }

  private counted(names: readonly ScoredName[]): CriterionResult[] {
    return names.filter((name) => !this.off.has(name)).map((name) => this[name]);
  }

  get ar_score(): number {
    return sum(this.counted(["materials_invoicing", "ar_follow_through"]).map((c) => c.points));
  }

  get ar_maximum(): number {
    return sum(this.counted(["materials_invoicing", "ar_follow_through"]).map((c) => c.maximum));
  }

  get total(): number {
    return sum(this.counted(SCORED_NAMES).map((c) => c.points));
  }

  get maximum(): number {
    return sum(this.counted(SCORED_NAMES).map((c) => c.maximum));
  }

  /** Every gate that is on is met. With both off, nobody is held back. */
  get meets_both_gates(): boolean {
    return GATE_NAMES.every((name) => this.off.has(name) || this[name].status === Gate.MET);
  }
}
