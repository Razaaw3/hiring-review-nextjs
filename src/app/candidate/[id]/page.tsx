"use client";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, type ReactNode } from "react";
import { api } from "@/client/api";
import { capital } from "@/client/format";
import { useNotice } from "@/client/notice";
import { useReviewer } from "@/client/reviewer";
import type { CandidateDetail, CorrectionRow, Criterion, Evidence, GateView, JobFacts } from "@/client/types";
import { useLoad } from "@/client/use-load";
import { usePageTitle } from "@/client/use-page-title";
import { AskBar, aboutOne } from "@/components/ask-bar";
import { CorrectionForm, fieldName, words } from "@/components/correction-form";
import { ScoreBar } from "@/components/score-bar";
import { Icon, PageLoading, PdfLink, RulesNote, StarButton, Tag, ViewCv } from "@/components/ui";

const EVIDENCE_SHOWN = 2;

function EvidenceView({ item, id }: { item: Evidence; id: number }) {
  const job = [...new Set([item.title, item.employer].filter(Boolean))].join(", ");
  const source = [capital(item.section), job, item.dates, item.tenure && `${item.tenure} (calculated)`];
  return (
    <div className="evidence">
      <blockquote>“{item.quote}”</blockquote>
      <div className="small">
        {source.filter(Boolean).join(" · ")}
        {" · "}
        <PdfLink id={id} page={item.page}>
          {item.page ? `Page ${item.page}` : "Open file"}
        </PdfLink>
      </div>
      {item.reason && (
        <div className="row">
          <Tag text={capital(item.status)} kind={item.status === "counted" ? "yes" : ""} />
          <span className="small">{capital(item.reason)}</span>
        </div>
      )}
    </div>
  );
}

function EvidenceList({ items, id }: { items: Evidence[]; id: number }) {
  if (!items.length) return null;
  const views = items.map((item, i) => <EvidenceView key={i} item={item} id={id} />);
  const more = views.slice(EVIDENCE_SHOWN);
  return (
    <div className="lined">
      {views.slice(0, EVIDENCE_SHOWN)}
      {more.length > 0 && (
        <details>
          <summary>{more.length} more from the resume</summary>
          <div className="lined">{more}</div>
        </details>
      )}
    </div>
  );
}

function pointsText(item: Criterion | GateView) {
  if (item.counted === false) return "Not counted";
  if (!("points" in item)) return null;
  return item.maximum === "0.00" ? "Not scored" : `${item.points} of ${item.maximum}`;
}

function Finding({ title, item, id }: { title: string; item: Criterion | GateView; id: number }) {
  const points = pointsText(item);
  const missing = "missing_fact" in item ? item.missing_fact : null;
  return (
    <section className="panel stack tight">
      <div className="stack close">
        <div className="row">
          <h3>{title}</h3>
          <Tag text={"rating" in item ? item.rating : item.status} />
          {points && <strong className="push">{points}</strong>}
        </div>
        <p>
          {item.explanation}
          {missing && ` Missing: ${missing}.`}
        </p>
      </div>
      <EvidenceList items={item.evidence} id={id} />
    </section>
  );
}

function Step({ id, name, icon }: { id: number | null; name: "Previous" | "Next"; icon: "left" | "right" }) {
  const shared = { className: `button plain ${name === "Next" ? "after" : ""}`, "aria-label": `${name} candidate` };
  const content = (
    <>
      <Icon name={icon} />
      <span className="hint">{name}</span>
    </>
  );
  if (id) {
    return (
      <Link {...shared} href={`/candidate/${id}`}>
        {content}
      </Link>
    );
  }
  return (
    <a {...shared} role="link" aria-disabled="true">
      {content}
    </a>
  );
}

function Part({ name, label, children }: { name?: string; label: string; children: ReactNode }) {
  return (
    <div>
      <dt>
        {name && <i className={name} />}
        {label}
      </dt>
      <dd>{children}</dd>
    </div>
  );
}

function Header({ data }: { data: CandidateDetail }) {
  const { score } = data;
  return (
    <header className="panel stack">
      <div className="row spread">
        <div>
          <div className="row">
            <h1>{data.name}</h1>
            <StarButton person={data} />
          </div>
          <p className="lead">
            Rank {data.rank?.toLocaleString()} of {data.ranked.toLocaleString()}
          </p>
          <RulesNote off={score.off} />
        </div>
        <ViewCv id={data.id} name={data.name} kind="button plain push" />
        <div className="total-figure">
          {score.total}
          <small> of {Number(score.maximum)}</small>
        </div>
      </div>
      <div className="stack tight">
        <ScoreBar score={score} />
        <dl className="key">
          <Part name="invoicing" label="Materials invoicing">
            {pointsText(score.materials_invoicing)}
          </Part>
          <Part name="ar" label="AR follow-through">
            {pointsText(score.ar_follow_through)}
          </Part>
          <Part name="payroll" label="Payroll">
            {pointsText(score.payroll)}
          </Part>
          <Part label="Combined AR score">
            {score.ar_score} of {score.ar_maximum}
          </Part>
        </dl>
      </div>
      <div className="row gates">
        <span>
          Accounting degree <Tag text={score.accounting_degree.status} />
        </span>
        <span>
          Advanced Excel <Tag text={score.advanced_excel.status} />
        </span>
        <span>
          Vendor AP <Tag text={score.vendor_ap.rating} />
        </span>
      </div>
    </header>
  );
}

function CorrectionItem({ item, onUndo }: { item: CorrectionRow; onUndo: () => void }) {
  return (
    <li>
      <div>
        {fieldName(item.path)}: {words(item.old)} to {words(item.new)}
      </div>
      <div className="small">
        Total {item.total_before} to {item.total_after} · {item.reviewer}, {new Date(item.created_at).toLocaleString()}
      </div>
      <div className="small">Reason: {item.note}</div>
      {item.undone_at ? (
        <Tag text="Undone" />
      ) : (
        <button type="button" className="link" onClick={onUndo}>
          Undo
        </button>
      )}
    </li>
  );
}

function Jobs({ jobs }: { jobs: JobFacts[] }) {
  return (
    <section className="panel stack tight">
      <h3>Jobs</h3>
      {jobs.length ? (
        <ul className="lined">
          {jobs.map((job, i) => (
            <li key={i}>
              <strong>{job.title}</strong>
              {job.employer !== job.title && <div>{job.employer}</div>}
              <div className="small">
                {[job.start_text, job.end_text].filter(Boolean).join(" – ") || "No dates given"} · {job.tenure}{" "}
                (calculated)
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <p className="small">No jobs were found.</p>
      )}
    </section>
  );
}

function Review({ data, onChange }: { data: CandidateDetail; onChange: (data: CandidateDetail) => void }) {
  const { act } = useNotice();
  const undo = act(async (correction: number) =>
    onChange(await api<CandidateDetail>(`candidates/${data.id}/corrections/${correction}`, { method: "DELETE" })),
  );
  return (
    <div className="stack tight">
      <h2>Your review</h2>
      <section className="panel stack tight">
        <h3>Check before deciding</h3>
        {data.flags.length ? (
          <ul className="stack close">
            {data.flags.map((flag, i) => (
              <li key={i}>{flag}</li>
            ))}
          </ul>
        ) : (
          <p className="small">Nothing was flagged.</p>
        )}
      </section>
      <section className="panel stack tight">
        <h3>Ask about this resume</h3>
        <AskBar placeholder="Ask a question" person={data.id} ideas={aboutOne(data.name).slice(1, 3)} />
      </section>
      <section className="panel stack tight">
        <div>
          <h3>Corrections</h3>
          <p className="small">
            Fix a fact that was read wrongly. The score is recalculated and your change is recorded.
          </p>
        </div>
        {data.corrections.length > 0 && (
          <ul className="lined">
            {data.corrections.map((item) => (
              <CorrectionItem key={item.id} item={item} onUndo={() => void undo(item.id)} />
            ))}
          </ul>
        )}
        {/* After a change, start again with a closed form that has the new facts. */}
        <details key={data.corrections.map((item) => `${item.id} ${item.undone_at ?? ""}`).join()}>
          <summary>Correct a fact</summary>
          <CorrectionForm data={data} onSaved={onChange} />
        </details>
      </section>
      <Jobs jobs={data.facts.jobs} />
      <p className="small">
        Facts read by {data.model}. Points calculated by fixed rules. People make all hiring decisions.
      </p>
    </div>
  );
}

function Candidate({ id }: { id: string }) {
  const { opened } = useReviewer();
  const { data, error, replace } = useLoad(() => api<CandidateDetail>(`candidates/${id}`));
  usePageTitle(data && data.name);
  const shown = data?.id;
  useEffect(() => {
    if (shown) opened(shown);
  }, [shown, opened]);
  if (!data) return <PageLoading error={error} />;

  const { score } = data;
  return (
    <>
      <div className="row spread review-bar">
        <Link href="/ranking">Back to ranking</Link>
        <div className="row">
          <Step id={data.previous} name="Previous" icon="left" />
          <Step id={data.next} name="Next" icon="right" />
        </div>
      </div>
      <Header data={data} />
      <div className="split top">
        <div className="stack">
          <section className="stack tight">
            <h2>How the score was reached</h2>
            <Finding title="Customer materials invoicing" item={score.materials_invoicing} id={data.id} />
            <Finding title="AR follow-through" item={score.ar_follow_through} id={data.id} />
            <Finding title="Payroll" item={score.payroll} id={data.id} />
          </section>
          <section className="stack tight">
            <h2>Gates</h2>
            <Finding title="Accounting degree" item={score.accounting_degree} id={data.id} />
            <Finding title="Advanced Excel" item={score.advanced_excel} id={data.id} />
          </section>
          <section className="stack tight">
            <h2>Shown, not scored</h2>
            <Finding title="Vendor AP" item={score.vendor_ap} id={data.id} />
          </section>
        </div>
        <Review data={data} onChange={replace} />
      </div>
    </>
  );
}

export default function CandidatePage() {
  const { id } = useParams<{ id: string }>();
  return <Candidate key={id} id={id} />;
}
