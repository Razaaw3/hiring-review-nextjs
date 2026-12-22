"use client";
// The reviewer's own start page: where things stand and what to open next.
import Link from "next/link";
import { useState, type ReactNode } from "react";
import { api, findPeople, onePerson, overview } from "@/client/api";
import { plural } from "@/client/format";
import { useNotice } from "@/client/notice";
import { useReviewer } from "@/client/reviewer";
import { gatesInUse } from "@/client/rules";
import type { Overview, Person, QuestionItem } from "@/client/types";
import { useLoad } from "@/client/use-load";
import { usePageTitle } from "@/client/use-page-title";
import { usePoll } from "@/client/use-poll";
import { ABOUT_ALL, AskBar } from "@/components/ask-bar";
import { ProgressRing, ScoreSpread } from "@/components/charts";
import { ScoreBar } from "@/components/score-bar";
import { PageLoading, RulesNote, SetupProblem, Steps } from "@/components/ui";

const REFRESH = 3000;

function greeting(name: string) {
  const hour = new Date().getHours();
  const time = hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
  return name ? `${time}, ${name}` : time;
}

function leadText({ ranked, opened, waiting, uploaded }: Overview) {
  if (waiting) return `${waiting.toLocaleString()} of ${uploaded.toLocaleString()} resumes are still being read.`;
  if (opened === 0) return `${plural(ranked, "candidate")} ready for you to review.`;
  if (opened < ranked) return `You have ${plural(ranked - opened, "candidate")} left to open.`;
  return "You have opened every candidate.";
}

function NameForm() {
  const { remember } = useReviewer();
  const { act } = useNotice();
  const [name, setName] = useState("");
  return (
    <form className="panel row spread" onSubmit={act(() => remember({ name: name.trim() }))}>
      <div>
        <h2>What should we call you?</h2>
        <p className="small">Used here and to sign your corrections.</p>
      </div>
      <div className="row">
        <div className="search">
          <input
            required
            maxLength={60}
            autoComplete="given-name"
            aria-label="Your name"
            placeholder="Your name"
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </div>
        <button>Save</button>
      </div>
    </form>
  );
}

interface HeroProps {
  heading: string;
  lead: string;
  ring?: ReactNode;
  children: ReactNode;
}

function Hero({ heading, lead, ring, children }: HeroProps) {
  return (
    <header className="hero">
      <div className="stack">
        <div>
          <h1>{heading}</h1>
          <p>{lead}</p>
        </div>
        {children}
      </div>
      {ring}
    </header>
  );
}

function Figure({ value, text, href }: { value: number; text: string; href: string }) {
  return (
    <Link className="panel figure" href={href}>
      <b>{value.toLocaleString()}</b>
      <span>{text}</span>
    </Link>
  );
}

function TopOfRanking({ people }: { people: Person[] }) {
  return (
    <section className="panel stack tight">
      <div className="row spread">
        <h2>Top of the ranking</h2>
        <Link href="/ranking">See all</Link>
      </div>
      <ul className="people lined">
        {people.map((person) => (
          <li key={person.id}>
            <span className="rank">{person.rank}</span>
            <Link className="quiet" href={`/candidate/${person.id}`}>
              {person.name}
            </Link>
            <ScoreBar score={person} small />
            <strong>{person.total}</strong>
          </li>
        ))}
      </ul>
    </section>
  );
}

function RecentQuestions({ questions }: { questions: QuestionItem[] }) {
  return (
    <section className="panel stack tight fill">
      <div className="row spread">
        <h2>Recent questions</h2>
        <Link href="/questions">Open chat</Link>
      </div>
      {questions.length ? (
        <ul className="lined">
          {questions
            .slice(-3)
            .reverse()
            .map((item) => (
              <li key={item.id}>
                <Link className="quiet" href="/questions">
                  {item.question}
                </Link>
              </li>
            ))}
        </ul>
      ) : (
        <p className="small">Questions you ask appear here with their answers.</p>
      )}
    </section>
  );
}

export default function HomePage() {
  const { me } = useReviewer();
  const { data, error, refresh } = useLoad(async () => {
    const [numbers, top, unopened, last, questions] = await Promise.all([
      overview(me),
      findPeople({ limit: 8 }),
      findPeople({ exclude: me.seen, limit: 1 }),
      me.last ? onePerson(me.last) : null,
      api<QuestionItem[]>("questions"),
    ]);
    return { numbers, top: top.candidates, next: unopened.candidates[0], last, questions };
  });
  usePoll(refresh, REFRESH, Boolean(data?.numbers.waiting));
  const heading = greeting(me.name);
  usePageTitle(data && heading);
  if (!data) return <PageLoading error={error} />;

  const { numbers, top, next, last, questions } = data;
  if (!numbers.uploaded) {
    return (
      <>
        <Hero heading={heading} lead="Add the resumes for this role to get a ranking you can trace back to each one.">
          <Link className="button" href="/resumes">
            Add resumes
          </Link>
        </Hero>
        <SetupProblem />
        {!me.name && <NameForm />}
        <Steps />
      </>
    );
  }

  const { ranked, opened } = numbers;
  const gates = gatesInUse(numbers.off);
  return (
    <>
      <Hero heading={heading} lead={leadText(numbers)} ring={<ProgressRing done={opened} total={ranked} />}>
        {ranked > 0 && <AskBar placeholder="Ask about your candidates" ideas={ABOUT_ALL.slice(0, 3)} />}
        <div className="row">
          {next && (
            <Link className="button" href={`/candidate/${next.id}`}>
              {opened ? "Open next candidate" : "Start reviewing"}
            </Link>
          )}
          {last && <Link href={`/candidate/${last.id}`}>Back to {last.name}</Link>}
        </div>
      </Hero>
      <SetupProblem />
      <RulesNote off={numbers.off} />
      {!me.name && <NameForm />}
      <div className="figures">
        <Figure value={ranked} text="Ranked" href="/ranking" />
        {gates ? (
          <Figure
            value={numbers.both_gates}
            text={gates === 2 ? "Meet both gates" : "Meet the gate"}
            href="/ranking/gates"
          />
        ) : (
          <Figure value={opened} text="Opened" href="/ranking/unseen" />
        )}
        <Figure value={numbers.to_check} text="Need checking" href="/ranking/check" />
        <Figure value={numbers.not_assessed} text="Could not be assessed" href="/resumes/problem" />
      </div>
      <div className="split">
        <TopOfRanking people={top} />
        <div className="stack">
          <section className="panel stack tight">
            <div>
              <h2>Score spread</h2>
              <p className="small">Candidates in each 10-point band</p>
            </div>
            <ScoreSpread bands={numbers.spread} />
          </section>
          <RecentQuestions questions={questions} />
        </div>
      </div>
    </>
  );
}
