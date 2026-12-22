// What the server sends to the pages.

export type Rating = "Yes" | "Maybe" | "No";
export type CheckName = "materials_invoicing" | "ar_follow_through" | "payroll";
export type GateName = "accounting_degree" | "advanced_excel";

export interface Evidence {
  quote: string;
  section: string;
  page: number | null;
  employer: string | null;
  title: string | null;
  dates: string | null;
  tenure: string | null;
  status: string;
  reason: string;
}

export interface CriterionSummary {
  rating: string;
  points: string;
  maximum: string;
  counted?: boolean;
}

export interface Criterion extends CriterionSummary {
  explanation: string;
  missing_fact: string | null;
  evidence: Evidence[];
}

export interface GateSummary {
  status: string;
  counted?: boolean;
}

export interface GateView extends GateSummary {
  explanation: string;
  evidence: Evidence[];
}

interface ScoreOf<C, G> {
  materials_invoicing: C;
  ar_follow_through: C;
  ar_score: string;
  ar_maximum: string;
  payroll: C;
  vendor_ap: C;
  accounting_degree: G;
  advanced_excel: G;
  meets_both_gates: boolean;
  total: string;
  maximum: string;
  off: string[];
}

export type ScoreSummary = ScoreOf<CriterionSummary, GateSummary>;
export type ScoreDetail = ScoreOf<Criterion, GateView>;

/** One row of the ranking. */
export interface Person extends ScoreSummary {
  id: number;
  name: string;
  filename: string;
  rank: number;
  flags: string[];
}

export interface DutyFacts {
  quote: string;
  subject_quote: string | null;
  activity: string;
  invoice_subject: string;
  involvement: string;
}

export interface JobFacts {
  section: string;
  employer: string;
  title: string;
  start_text: string | null;
  end_text: string | null;
  duties: DutyFacts[];
  tenure: string;
}

export interface EducationFacts {
  section: string;
  quote: string;
  degree_text: string;
  date_text: string | null;
  level: string;
  accounting: string;
  status: string;
}

export interface CandidateFacts {
  jobs: JobFacts[];
  education: EducationFacts[];
  excel: { section: string; quote: string; kind: string }[];
  unlinked: { section: string; quote: string; activity: string }[];
}

export interface CorrectionRow {
  id: number;
  file_id: number;
  path: string;
  old: string | null;
  new: string | null;
  note: string;
  reviewer: string;
  total_before: string;
  total_after: string;
  created_at: string;
  undone_at: string | null;
}

export type FileStatus = "queued" | "processing" | "done" | "unreadable" | "failed";

export interface CandidateDetail {
  id: number;
  filename: string;
  name: string;
  status: FileStatus;
  reason: string | null;
  model: string | null;
  score: ScoreDetail;
  flags: string[];
  rank: number | null;
  ranked: number;
  previous: number | null;
  next: number | null;
  facts: CandidateFacts;
  corrections: CorrectionRow[];
}

export interface FileRow {
  id: number;
  filename: string;
  name: string | null;
  status: FileStatus;
  reason: string | null;
  viewable: boolean;
}

export type FileCounts = Record<"all" | "done" | "waiting" | "problem", number>;

export interface FileList {
  files: FileRow[];
  total: number;
  counts: FileCounts;
}

export interface UploadResult {
  filename: string;
  result: string;
  duplicate_of?: string | null;
}

export type AnswerLabel = "Documented" | "Uncertain" | "Not found in reviewed documents";

export interface Citation {
  section: string;
  quote: string;
  page: number | null;
}

export interface Claim {
  text: string;
  label: AnswerLabel;
  source: "resume" | "calculated";
  citations: Citation[];
  warning?: string;
}

export interface AnswerPerson {
  id: number;
  name: string;
  filename: string;
  claims: Claim[];
}

export interface Coverage {
  method: string | null;
  reviewed: number;
  not_assessed: { filename: string; reason: string | null }[];
  not_assessed_count?: number;
}

export interface MessageAnswer {
  kind?: "message";
  flag?: string;
  message: string;
}

export interface PeopleAnswer {
  kind: "people";
  people: AnswerPerson[];
}

export interface RankingAnswer extends Coverage {
  kind: "ranking";
  rows: { rank: number; id: number; name: string; total: string; gates: boolean | null }[];
}

export interface BatchAnswer extends Coverage {
  kind: "batch";
  counts: Record<AnswerLabel, number>;
  people: AnswerPerson[];
}

export type AnswerData = MessageAnswer | PeopleAnswer | RankingAnswer | BatchAnswer;

export interface QuestionItem {
  id: number;
  question: string;
  file_id: number | null;
  person: string | null;
  status: "running" | "needs_confirmation" | "done" | "failed";
  done: number;
  total: number;
  answer: AnswerData | null;
  created_at: string;
}

export interface Overview {
  ranked: number;
  both_gates: number;
  to_check: number;
  spread: number[];
  uploaded: number;
  waiting: number;
  off: string[];
  not_assessed: number;
  opened: number;
  starred: number;
}

export interface PeopleQuery {
  search?: string;
  filter?: "all" | "gates" | "check";
  only?: number[];
  exclude?: number[];
  offset?: number;
  limit?: number;
}

export interface PeoplePage {
  candidates: Person[];
  total: number;
}

export interface Status {
  signed_in: boolean;
  password_required: boolean;
  model?: string | null;
  problem?: string | null;
}

/** Settings kept in this browser. Only file numbers are kept, never resume content. */
export interface Me {
  name: string;
  theme: "light" | "dark";
  starred: number[];
  seen: number[];
  last: number | null;
  columns: "list" | "all";
}
