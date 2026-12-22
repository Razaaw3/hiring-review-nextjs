"use client";
// Small parts used on many pages.
import Link from "next/link";
import type { ReactNode } from "react";
import { useNotice } from "@/client/notice";
import { useReviewer } from "@/client/reviewer";
import { changed } from "@/client/rules";
import { useSession } from "@/client/session";

// Line icons on a 24 by 24 grid.
export const ICONS = {
  home: "M4 11l8-7 8 7v9h-5v-6H9v6H4z",
  resumes: "M7 3h7l5 5v13H7zM14 3v5h5M10 13h6M10 17h6",
  ranking: "M5 20v-7M12 20V5M19 20v-10",
  questions: "M4 5h16v11H10l-5 4v-4H4z",
  scoring:
    "M4 7h9M19 7h1M16 4.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5M4 17h1M11 17h9M8 14.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5",
  star: "M12 3.6l2.6 5.3 5.8.8-4.2 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8-4.2-4.1 5.8-.8z",
  view: "M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6",
  send: "M12 19V5M6 11l6-6 6 6",
  down: "M6 9l6 6 6-6",
  right: "M9 6l6 6-6 6",
  left: "M15 6l-6 6 6 6",
  upload: "M12 16V4M7 9l5-5 5 5M4 16v4h16v-4",
  download: "M12 4v12M7 11l5 5 5-5M4 20h16",
  trash: "M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5",
  moon: "M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5z",
  sun: "M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8M12 2v2M12 20v2M2 12h2M20 12h2M5 5l1.4 1.4M17.6 17.6L19 19M5 19l1.4-1.4M17.6 6.4L19 5",
  leave: "M14 4h5v16h-5M10 8l-4 4 4 4M6 12h9",
} as const;
export type IconName = keyof typeof ICONS;

export function Icon({ name }: { name: IconName }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path
        d={ICONS[name]}
        fill={name === "star" ? undefined : "none"} // the style sheet fills a chosen star
        stroke="currentColor"
        strokeWidth={1.8}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

const TAGS: Record<string, string> = {
  Yes: "yes",
  Met: "yes",
  Documented: "yes",
  Maybe: "maybe",
  Unverified: "maybe",
  Uncertain: "maybe",
  "Documented mismatch": "bad",
};

export function Tag({ text, kind = TAGS[text] ?? "" }: { text: string; kind?: string }) {
  return <span className={`tag ${kind}`}>{text}</span>;
}

export function StarButton({ person }: { person: { id: number; name: string } }) {
  const { me, toggleStar } = useReviewer();
  const { act } = useNotice();
  return (
    <button
      type="button"
      className="icon star"
      aria-pressed={me.starred.includes(person.id)}
      aria-label={`Shortlist ${person.name}`}
      title="Shortlist"
      onClick={act(() => toggleStar(person))}
    >
      <Icon name="star" />
    </button>
  );
}

/** Opens the file at a page, in a new tab. */
export function PdfLink({ id, page, children }: { id: number; page?: number | null; children: ReactNode }) {
  return (
    <a href={`/api/files/${id}/pdf${page ? `#page=${page}` : ""}`} target="_blank" rel="noopener">
      {children}
    </a>
  );
}

/** Opens the file as it was uploaded, in a new tab. */
export function ViewCv({
  id,
  name,
  kind = "button plain",
  text = "View CV",
}: {
  id: number;
  name: string;
  kind?: string;
  text?: string;
}) {
  return (
    <a
      className={kind}
      href={`/api/files/${id}/pdf`}
      target="_blank"
      rel="noopener"
      title="View CV"
      aria-label={`View CV of ${name} (opens in a new tab)`}
    >
      <Icon name="view" />
      {text}
    </a>
  );
}

const STEPS = [
  ["Add resumes", "Upload PDFs, as many as you like. Any that cannot be read are listed with the reason."],
  ["Facts are checked", "AI reads out jobs, dates and duties. Every quote is matched against the resume."],
  ["You decide", "Fixed rules calculate the score. You see the evidence and make the decision."],
];

export function Steps() {
  return (
    <section className="panel stack">
      <h2>How it works</h2>
      <ol className="steps">
        {STEPS.map(([title, text]) => (
          <li key={title}>
            <h3>{title}</h3>
            <p>{text}</p>
          </li>
        ))}
      </ol>
    </section>
  );
}

/** What to show before there is anyone to show. */
export function NoResumes({ text }: { text: string }) {
  return (
    <div className="stack">
      <section className="panel empty">
        <Icon name="resumes" />
        <h2>No candidates yet</h2>
        <p className="muted">{text}</p>
        <Link className="button" href="/resumes">
          Add resumes
        </Link>
      </section>
      <Steps />
    </div>
  );
}

export function SetupProblem() {
  const { problem } = useSession();
  if (!problem) return null;
  return (
    <section className="panel stack close">
      <h2>AI is not set up</h2>
      <p>{problem}</p>
    </section>
  );
}

/** Shown wherever scores appear, so changed rules are never mistaken for the standard ones. */
export function RulesNote({ off }: { off: string[] }) {
  if (!off.length) return null;
  return (
    <p className="small">
      Not the standard scoring rules. {changed(off)} <Link href="/scoring">Change</Link>
    </p>
  );
}

/** Shown until a page's data arrives, or when it cannot be loaded. */
export function PageLoading({ error }: { error?: Error | null }) {
  if (!error) return <p className="muted">Loading…</p>;
  return (
    <>
      <h1>This page could not be loaded</h1>
      <p>{error.message}</p>
      <Link href="/">Go to Home</Link>
    </>
  );
}
