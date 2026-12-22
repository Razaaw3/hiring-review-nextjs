"use client";
// How each kind of answer is shown.
import Link from "next/link";
import type { ReactNode } from "react";
import { api } from "@/client/api";
import { plural } from "@/client/format";
import { useNotice } from "@/client/notice";
import type { AnswerData, AnswerLabel, QuestionItem } from "@/client/types";
import { PdfLink, Tag } from "@/components/ui";

type People = Extract<AnswerData, { kind: "people" }>["people"][number];
type Claim = People["claims"][number];
type Batch = Extract<AnswerData, { kind: "batch" }>;
type Ranking = Extract<AnswerData, { kind: "ranking" }>;
const NOT_FOUND = "Not found in reviewed documents";

function CitationView({ citation, person }: { citation: Claim["citations"][number]; person: People }) {
  return (
    <div className="evidence">
      <blockquote>“{citation.quote}”</blockquote>
      <div className="small">
        {citation.section} ·{" "}
        <PdfLink id={person.id} page={citation.page}>
          {`${person.filename}${citation.page ? `, page ${citation.page}` : ""}`}
        </PdfLink>
      </div>
    </div>
  );
}

/** `brief` keeps long lists short: one quote each, with the rest a click away. */
function ClaimView({ claim, person, brief = false }: { claim: Claim; person: People; brief?: boolean }) {
  const quotes = claim.citations.map((c, i) => <CitationView key={i} citation={c} person={person} />);
  const first = brief ? quotes.slice(0, 1) : quotes;
  const others = quotes.slice(first.length);
  return (
    <div className="stack tight">
      <div className="stack close">
        <div className="row">
          <Tag text={claim.label} />
          {claim.source === "calculated" && <span className="small">Calculated by code</span>}
        </div>
        <p>{claim.text}</p>
        {claim.warning && <p className="small">{claim.warning}</p>}
      </div>
      {first}
      {others.length > 0 && (
        <details>
          <summary>{plural(others.length, "more quote")}</summary>
          <div className="stack tight">{others}</div>
        </details>
      )}
    </div>
  );
}

const NameLink = ({ person }: { person: { id: number; name: string } }) => (
  <Link className="quiet" href={`/candidate/${person.id}`}>
    {person.name}
  </Link>
);

const PersonView = ({ person }: { person: People }) => (
  <li className="stack close">
    <h2>
      <NameLink person={person} />
    </h2>
    {person.claims.map((c, i) => (
      <ClaimView key={i} claim={c} person={person} brief />
    ))}
  </li>
);

const Rest = ({ count }: { count: number }) =>
  count > 0 && <li className="small">{count.toLocaleString()} more are counted but not listed here.</li>;

function Coverage({ answer }: { answer: Batch | Ranking }) {
  const missed = answer.not_assessed_count ?? answer.not_assessed.length;
  return (
    <div className="stack close">
      <p>
        <strong>
          {`${plural(answer.reviewed, "resume")} reviewed. ${missed.toLocaleString()} could not be assessed.`}
        </strong>
      </p>
      {answer.method && <p className="small">{answer.method}</p>}
      {answer.not_assessed.length > 0 && (
        <details>
          <summary>Files not assessed</summary>
          <ul>
            {answer.not_assessed.map((f, i) => (
              <li key={i}>{`${f.filename}: ${f.reason}`}</li>
            ))}
            <Rest count={missed - answer.not_assessed.length} />
          </ul>
        </details>
      )}
    </div>
  );
}

function ProgressView({ item }: { item: QuestionItem }) {
  if (!item.total) return <p className="muted working">Reading the resumes</p>;
  return (
    <div className="stack close">
      <p>{`Checked ${item.done} of ${item.total} resumes`}</p>
      <progress max={item.total} value={item.done} aria-label="Resumes checked" />
    </div>
  );
}

function ConfirmView({ item, refresh }: { item: QuestionItem; refresh: () => Promise<unknown> }) {
  const { act } = useNotice();
  const confirm = act(async () => {
    await api(`questions/${item.id}/confirm`, { method: "POST" });
    await refresh();
  });
  return (
    <div className="stack tight">
      <p>
        {`This needs a separate AI check of each of the ${item.total} resumes. ` +
          "It can take several minutes and is charged to the AI account."}
      </p>
      <button onClick={confirm}>{`Check ${item.total} resumes`}</button>
    </div>
  );
}

const RankingView = ({ answer }: { answer: Ranking }) => (
  <div className="stack tight">
    <Coverage answer={answer} />
    <ul className="people lined">
      {answer.rows.map((r) => (
        <li key={r.id}>
          <span className="rank">{r.rank}</span>
          <NameLink person={r} />
          {r.gates === null ? (
            <span />
          ) : (
            <Tag text={r.gates ? "Gates met" : "Gates not met"} kind={r.gates ? "yes" : ""} />
          )}
          <strong>{r.total}</strong>
        </li>
      ))}
    </ul>
  </div>
);

function BatchView({ answer }: { answer: Batch }) {
  const having = (label: AnswerLabel) => answer.people.filter((p) => p.claims[0]?.label === label);
  const count = (label: AnswerLabel) => answer.counts[label] ?? 0;
  const section = (label: AnswerLabel, people: People[], open: boolean, show: (p: People) => ReactNode) =>
    people.length > 0 && (
      <details open={open}>
        <summary>{`${label} (${count(label).toLocaleString()})`}</summary>
        <ul className="lined">
          {people.map(show)}
          <Rest count={count(label) - people.length} />
        </ul>
      </details>
    );
  const full = (p: People) => <PersonView key={p.id} person={p} />;
  const documented = having("Documented");
  return (
    <div className="stack tight">
      <Coverage answer={answer} />
      {section("Documented", documented, true, full)}
      {section("Uncertain", having("Uncertain"), documented.length === 0, full)}
      {section(NOT_FOUND, having(NOT_FOUND), false, (p) => (
        <li key={p.id}>
          <NameLink person={p} />
          <p className="small">{p.claims[0]?.text}</p>
        </li>
      ))}
    </div>
  );
}

export function AnswerView({ item, refresh }: { item: QuestionItem; refresh: () => Promise<unknown> }) {
  const answer = item.answer;
  if (item.status === "running") return <ProgressView item={item} />;
  if (item.status === "needs_confirmation") return <ConfirmView item={item} refresh={refresh} />;
  if (!answer) return null;
  if ("message" in answer) {
    // also what a failed question holds
    return (
      <div className="stack close">
        {answer.flag && <Tag text={answer.flag} kind="maybe" />}
        <p>{answer.message}</p>
      </div>
    );
  }
  if (answer.kind === "ranking") return <RankingView answer={answer} />;
  if (answer.kind === "batch") return <BatchView answer={answer} />;
  const [only] = answer.people;
  if (answer.people.length > 1) {
    return (
      <ul className="lined">
        {answer.people.map((p) => (
          <PersonView key={p.id} person={p} />
        ))}
      </ul>
    );
  }
  return (
    <div className="stack">
      {only?.claims.map((c, i) => (
        <ClaimView key={i} claim={c} person={only} />
      ))}
    </div>
  );
}
