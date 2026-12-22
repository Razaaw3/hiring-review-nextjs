"use client";
// Turn scored checks and gates on or off, for everyone who uses the app.
import { useState } from "react";
import { api } from "@/client/api";
import { useNotice } from "@/client/notice";
import { CHECKS, GATES, changed, mostPoints } from "@/client/rules";
import { useLoad } from "@/client/use-load";
import { usePageTitle } from "@/client/use-page-title";
import { PageLoading } from "@/components/ui";

interface Rules {
  off: string[];
}
interface GroupProps {
  title: string;
  about: string;
  options: Record<string, { name: string; about: string; points?: number }>;
  off: string[];
  onChange: (name: string, on: boolean) => void;
}

function Group({ title, about, options, off, onChange }: GroupProps) {
  return (
    <section className="panel stack tight">
      <div>
        <h2>{title}</h2>
        <p className="small">{about}</p>
      </div>
      <ul className="lined">
        {Object.entries(options).map(([name, option]) => (
          <li key={name}>
            <label className="option">
              <span>
                <strong>{option.name}</strong>
                <span className="small" id={`about-${name}`}>
                  {option.about}
                </span>
              </span>
              {option.points && <span className="worth">{option.points} points</span>}
              <input
                type="checkbox"
                role="switch"
                aria-describedby={`about-${name}`}
                checked={!off.includes(name)}
                onChange={(event) => onChange(name, event.target.checked)}
              />
            </label>
          </li>
        ))}
      </ul>
    </section>
  );
}

function ScoringForm({ saved, onSaved }: { saved: string[]; onSaved: (rules: Rules) => void }) {
  const { act, say } = useNotice();
  const [off, setOff] = useState(saved);
  const [saving, setSaving] = useState(false);
  const most = mostPoints(off);
  const same = off.length === saved.length && off.every((name) => saved.includes(name));

  const store = async (next: string[]) => {
    setSaving(true);
    try {
      const rules = await api<Rules>("scoring", { method: "PUT", json: { off: next } });
      setOff(rules.off);
      onSaved(rules);
      say("Saved. Every resume was scored and ranked again.");
    } finally {
      setSaving(false);
    }
  };
  const change = (name: string, on: boolean) =>
    setOff((old) => (on ? old.filter((item) => item !== name) : [...old, name]));

  return (
    <form className="stack narrow" onSubmit={act(() => store(off))}>
      <Group
        title="Scored checks"
        about="A check that is off adds no points. Its rating and evidence stay visible."
        options={CHECKS}
        off={off}
        onChange={change}
      />
      <Group
        title="Gates"
        about="Candidates who meet every gate that is on are ranked first."
        options={GATES}
        off={off}
        onChange={change}
      />
      <section className="panel stack tight">
        <p role="status">
          {most
            ? `${off.length ? changed(off) : "Standard rules."} The highest possible total is ${most}.`
            : "Keep at least one scored check on."}
        </p>
        <div className="row">
          <button disabled={saving || !most || same}>Save and update ranking</button>
          <button
            type="button"
            className="plain"
            disabled={saving || (!saved.length && !off.length)}
            onClick={act(() => store([]))}
          >
            Use standard rules
          </button>
        </div>
      </section>
      <p className="small">
        The 12-month minimum for each job always applies, and vendor AP is never scored. Scores are recalculated by
        code, without using AI.
      </p>
    </form>
  );
}

export default function ScoringPage() {
  const { data, error, replace } = useLoad(() => api<Rules>("scoring"));
  usePageTitle(data && "Scoring");
  if (!data) return <PageLoading error={error} />;
  return (
    <>
      <header>
        <h1>Scoring</h1>
        <p className="lead">Choose what counts. Changes apply to everyone who uses this app.</p>
      </header>
      <ScoringForm saved={data.off} onSaved={replace} />
    </>
  );
}
