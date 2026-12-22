"use client";
// Every score for one candidate, in a small panel.
import type { ReactNode } from "react";
import { useReviewer } from "@/client/reviewer";
import type { CriterionSummary, GateSummary, Person } from "@/client/types";
import { ScoreBar } from "@/components/score-bar";
import { StarButton, Tag } from "@/components/ui";

const MAX_FLAGS = 3;

function Line({ label, status, points }: { label: string; status?: string; points?: string | null }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>
        {status && <Tag text={status} />}
        {points && <span className="points">{points}</span>}
      </dd>
    </div>
  );
}

const outOf = (item: CriterionSummary) => (item.counted ? `${item.points} / ${item.maximum}` : "Not counted");
const gate = (item: GateSummary) => (item.counted ? null : "Not counted");

export function SummaryPanel({ person, actions }: { person: Person; actions: ReactNode }) {
  const { me } = useReviewer();
  const more = person.flags.length - MAX_FLAGS;
  return (
    <section className="panel stack summary" aria-label={`Summary of ${person.name}`}>
      <header className="stack close">
        <div className="row spread top">
          <h2>{person.name}</h2>
          <StarButton person={person} />
        </div>
        <p className="small">
          Rank {person.rank}
          {me.seen.includes(person.id) && " · Opened"}
        </p>
      </header>
      <div className="stack close">
        <div className="total-figure">
          {person.total}
          <small> of {Number(person.maximum)}</small>
        </div>
        <ScoreBar score={person} />
      </div>
      <div className="row">{actions}</div>
      <dl className="facts">
        <Line
          label="Materials invoicing"
          status={person.materials_invoicing.rating}
          points={outOf(person.materials_invoicing)}
        />
        <Line
          label="AR follow-through"
          status={person.ar_follow_through.rating}
          points={outOf(person.ar_follow_through)}
        />
        <Line label="Combined AR score" points={`${person.ar_score} / ${person.ar_maximum}`} />
        <Line label="Payroll" status={person.payroll.rating} points={outOf(person.payroll)} />
        <Line label="Vendor AP" status={person.vendor_ap.rating} points="Not scored" />
      </dl>
      <dl className="facts">
        <Line
          label="Accounting degree gate"
          status={person.accounting_degree.status}
          points={gate(person.accounting_degree)}
        />
        <Line label="Advanced Excel gate" status={person.advanced_excel.status} points={gate(person.advanced_excel)} />
      </dl>
      {person.flags.length > 0 && (
        <div className="stack close">
          <h3>Check before deciding</h3>
          <ul className="small">
            {person.flags.slice(0, MAX_FLAGS).map((flag, i) => (
              <li key={i}>{flag}</li>
            ))}
            {more > 0 && <li>{more} more in the full review</li>}
          </ul>
        </div>
      )}
    </section>
  );
}
