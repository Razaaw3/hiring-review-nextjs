"use client";
// The form for correcting a fact. Reviewers correct facts; the server recalculates the points.
import { useState } from "react";
import { api } from "@/client/api";
import { useNotice } from "@/client/notice";
import { useReviewer } from "@/client/reviewer";
import type { CandidateDetail, CandidateFacts } from "@/client/types";
import { Picker } from "@/components/picker";

const OPTIONS: Record<string, string[]> = {
  activity: [
    "customer_invoicing",
    "customer_reconciliation",
    "cash_application",
    "collections",
    "ar_general",
    "payroll_processing",
    "payroll_adjacent",
    "vendor_ap",
    "invoices_direction_unclear",
  ],
  invoice_subject: ["physical", "mixed", "labor_only", "service_only", "rent_only", "unclear", "not_applicable"],
  involvement: ["personal", "oversight", "unclear"],
  accounting: ["explicit", "other_field", "not_stated"],
  level: ["bachelor", "master", "doctorate", "associate", "other", "unclear"],
  status: ["completed", "in_progress", "not_completed", "unclear"],
  kind: ["pivot_tables", "advanced_lookup", "power_query", "macros_vba", "workflow", "generic", "does_not_use"],
};
const FIELD_NAMES: Record<string, string> = {
  activity: "Activity",
  invoice_subject: "What was invoiced",
  involvement: "Involvement",
  accounting: "Accounting field",
  level: "Degree level",
  status: "Degree status",
  kind: "Excel evidence",
  start_text: "Start date",
  end_text: "End date",
};

const fieldOf = (path: string) => path.slice(path.lastIndexOf(".") + 1);
export const fieldName = (path: string) => FIELD_NAMES[fieldOf(path)] ?? path;
export const words = (value: string | null) => (value ? value.replaceAll("_", " ") : "none");
const quoted = (text: string) => `“${text.length > 60 ? `${text.slice(0, 60)}…` : text}”`;

interface Field {
  path: string;
  value: string | null;
  about: string;
}

function correctable({ jobs, education, excel }: CandidateFacts): Field[] {
  return [
    ...jobs.flatMap((job, i) => {
      const about = `${job.title}, ${job.employer}`;
      return [
        ...(["start_text", "end_text"] as const).map((f) => ({ path: `jobs.${i}.${f}`, value: job[f], about })),
        ...job.duties.flatMap((duty, j) =>
          (["activity", "invoice_subject", "involvement"] as const).map((f) => ({
            path: `jobs.${i}.duties.${j}.${f}`,
            value: duty[f],
            about: quoted(duty.quote),
          })),
        ),
      ];
    }),
    ...education.flatMap((item, i) =>
      (["accounting", "level", "status"] as const).map((f) => ({
        path: `education.${i}.${f}`,
        value: item[f],
        about: quoted(item.quote),
      })),
    ),
    ...excel.map((item, i) => ({ path: `excel.${i}.kind`, value: item.kind, about: quoted(item.quote) })),
  ];
}

interface Props {
  data: CandidateDetail;
  onSaved: (data: CandidateDetail) => void;
}

export function CorrectionForm({ data, onSaved }: Props) {
  const { me, remember } = useReviewer();
  const { act, say } = useNotice();
  const fields = correctable(data.facts);
  const [path, setPath] = useState(fields[0]?.path);
  const [value, setValue] = useState(fields[0]?.value ?? "");
  const [note, setNote] = useState("");
  const [reviewer, setReviewer] = useState(me.name);

  const field = fields.find((item) => item.path === path);
  if (!field) return <p className="muted">No extracted facts to correct.</p>;

  const choices = fields.map((item) => ({
    value: item.path,
    text: `${fieldName(item.path)}: ${words(item.value)}`,
    detail: item.about,
  }));
  const choose = (next: string) => {
    setPath(next);
    setValue(fields.find((item) => item.path === next)?.value ?? "");
  };
  const save = act(async () => {
    const json = { path: field.path, value: value || null, note, reviewer };
    const saved = await api<CandidateDetail>(`candidates/${data.id}/corrections`, { method: "POST", json });
    if (!me.name) remember({ name: reviewer.trim() });
    onSaved(saved);
    say("Correction saved. The score was recalculated.");
  });
  const options = OPTIONS[fieldOf(field.path)];
  return (
    <form className="stack tight" onSubmit={save}>
      <div className="field">
        Fact to correct
        <Picker
          label="Fact to correct"
          options={choices}
          chosen={choices.find((item) => item.value === field.path) ?? choices[0]}
          onChange={(item) => choose(String(item.value))}
        />
      </div>
      <label>
        Correct value
        {options ? (
          <select value={value} onChange={(event) => setValue(event.target.value)}>
            {options.map((option) => (
              <option key={option} value={option}>
                {words(option)}
              </option>
            ))}
          </select>
        ) : (
          <input
            value={value}
            placeholder="March 2021"
            maxLength={100}
            onChange={(event) => setValue(event.target.value)}
          />
        )}
      </label>
      <label>
        Reason
        <input required maxLength={500} value={note} onChange={(event) => setNote(event.target.value)} />
      </label>
      <label>
        Your name
        <input
          required
          maxLength={500}
          autoComplete="name"
          value={reviewer}
          onChange={(event) => setReviewer(event.target.value)}
        />
      </label>
      <button>Save correction</button>
    </form>
  );
}
