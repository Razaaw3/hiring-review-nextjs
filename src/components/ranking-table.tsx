"use client";
// Two ways to show the ranking: a short list, or a table with every score.
import Link from "next/link";
import { Fragment, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";
import { useReviewer } from "@/client/reviewer";
import { gatesInUse, mostPoints } from "@/client/rules";
import type { CriterionSummary, GateSummary, Person } from "@/client/types";
import { ScoreBar } from "@/components/score-bar";
import { StarButton, Tag } from "@/components/ui";

interface Column {
  head: string;
  kind?: string; // class of the heading
  cell: (person: Person) => ReactNode;
  cellKind?: string; // class of the cells, when it differs from the heading's
}

function NameLink({ person }: { person: Person }) {
  const { me } = useReviewer();
  const seen = me.seen.includes(person.id);
  return (
    <>
      <Link className={seen ? "quiet seen" : "quiet"} href={`/candidate/${person.id}`}>
        {person.name}
      </Link>
      {seen && <span className="unseen"> (opened)</span>}
    </>
  );
}

const rating = (item: CriterionSummary) => (
  <>
    <Tag text={item.rating} />
    <span className="small">{item.counted ? item.points : "Not counted"}</span>
  </>
);
const gate = (item: GateSummary) => (
  <>
    <Tag text={item.status} />
    {!item.counted && <span className="small">Not counted</span>}
  </>
);
const gatesMet = (person: Person) => {
  const used = [person.accounting_degree, person.advanced_excel].filter((item) => item.counted);
  return used.length ? `${used.filter((item) => item.status === "Met").length} of ${used.length}` : "Not used";
};

const FIRST: Column[] = [
  { head: "Shortlist", cell: (person) => <StarButton person={person} /> },
  { head: "Rank", kind: "number", cell: (person) => person.rank },
  { head: "Candidate", cellKind: "name", cell: (person) => <NameLink person={person} /> },
];
const LIST: Column[] = [
  ...FIRST,
  { head: "Score", kind: "roomy", cell: (person) => <ScoreBar score={person} small /> },
  { head: "Total", kind: "number", cellKind: "number total", cell: (person) => person.total },
  { head: "Gates met", kind: "detail", cellKind: "detail muted", cell: gatesMet },
  {
    head: "To check",
    kind: "detail",
    cellKind: "detail muted check",
    cell: ({ flags }) => (flags.length ? `${flags.length} to check` : ""),
  },
];
const allColumns = (off: string[]): Column[] => [
  ...FIRST,
  { head: `Total (${mostPoints(off)})`, kind: "number", cellKind: "number total", cell: (person) => person.total },
  { head: "Materials invoicing (65)", cell: (person) => rating(person.materials_invoicing) },
  { head: "AR follow-through (10)", cell: (person) => rating(person.ar_follow_through) },
  {
    head: `AR score (${mostPoints(off, ["materials_invoicing", "ar_follow_through"])})`,
    kind: "number",
    cell: (person) => person.ar_score,
  },
  { head: "Payroll (25)", cell: (person) => rating(person.payroll) },
  { head: "Vendor AP (not scored)", cell: (person) => <Tag text={person.vendor_ap.rating} /> },
  { head: "Accounting degree", cell: (person) => gate(person.accounting_degree) },
  { head: "Advanced Excel", cell: (person) => gate(person.advanced_excel) },
  { head: "To check", kind: "number", cell: ({ flags }) => flags.length || "" },
];

/** Up and down arrows move between names. */
function moveBetweenNames(event: KeyboardEvent<HTMLElement>) {
  const step = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
  if (!step) return;
  const links = [...event.currentTarget.querySelectorAll<HTMLElement>("td.name a")];
  const here = links.findIndex((link) => link === document.activeElement);
  const next = here < 0 ? undefined : links[here + step];
  if (!next) return;
  event.preventDefault();
  next.focus();
}

interface Props {
  people: Person[];
  all: boolean;
  off: string[];
  picked: number | null;
  /** A row was clicked, or its name reached with the keyboard. */
  onPick: (person: Person, clicked: boolean) => void;
}

export function RankingTable({ people, all, off, picked, onPick }: Props) {
  const columns = all ? allColumns(off) : LIST;
  const gates = gatesInUse(off);
  const groupName = (meets: boolean) =>
    meets ? (gates === 2 ? "Meets both gates" : "Meets the gate") : "Other candidates";
  const click = (event: MouseEvent, person: Person) => {
    const onControl = event.target instanceof Element && event.target.closest("a, button");
    if (!onControl && !String(getSelection())) onPick(person, true);
  };

  return (
    <div className={all ? "scroll" : "scroll short"} tabIndex={0} role="region" aria-label="Ranking table">
      <table>
        <thead>
          <tr>
            {columns.map(({ head, kind }, i) => (
              <th key={head} className={kind}>
                {i ? head : <span className="unseen">{head}</span>}
              </th>
            ))}
          </tr>
        </thead>
        <tbody onKeyDown={moveBetweenNames}>
          {people.map((person, i) => (
            <Fragment key={person.id}>
              {gates > 0 && person.meets_both_gates !== people[i - 1]?.meets_both_gates && (
                <tr className="group">
                  <td colSpan={columns.length}>{groupName(person.meets_both_gates)}</td>
                </tr>
              )}
              <tr
                className="opens"
                aria-current={person.id === picked ? "true" : undefined}
                onClick={(event) => click(event, person)}
                onFocus={(event) => event.target.matches("td.name a") && onPick(person, false)}
              >
                {columns.map(({ head, kind, cellKind = kind, cell }) => (
                  <td key={head} className={cellKind}>
                    {cell(person)}
                  </td>
                ))}
              </tr>
            </Fragment>
          ))}
          {!people.length && (
            <tr>
              <td colSpan={columns.length} className="nothing">
                No candidates match. Change the search or filter.
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}
