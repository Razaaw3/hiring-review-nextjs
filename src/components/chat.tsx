"use client";
// The chat. Each question is answered on its own, from the resumes.
import Link from "next/link";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { FormEvent, KeyboardEvent } from "react";
import { api, findPeople } from "@/client/api";
import { useNotice } from "@/client/notice";
import { useReviewer } from "@/client/reviewer";
import type { Person, QuestionItem } from "@/client/types";
import { usePoll } from "@/client/use-poll";
import { AnswerView } from "@/components/answer-view";
import { ABOUT_ALL, SHORTEST, aboutOne, sendQuestion } from "@/components/ask-bar";
import { Picker } from "@/components/picker";
import type { PickerOption } from "@/components/picker";
import { SummaryPanel } from "@/components/summary-panel";
import { Icon, Tag, ViewCv } from "@/components/ui";

const LISTED = 20;
const REFRESH = 1000;
const EVERYONE: PickerOption<Person> = { value: null, text: "All resumes" };
const choice = (person: Person): PickerOption<Person> => ({ value: person.id, text: person.name, data: person });
const LABELS = [
  ["Documented", "Written in the resume. The quote is shown."],
  ["Uncertain", "Mentioned, but something is missing or unclear."],
  ["Not found in reviewed documents", "The resume does not say. It may still be true."],
];

async function searchPeople(text: string) {
  const search = text.trim();
  const { candidates, total } = await findPeople({ search, limit: LISTED });
  return { options: [...(search ? [] : [EVERYONE]), ...candidates.map(choice)], more: total > LISTED };
}

/** Beside the chat: the chosen person, or people worth asking about and what the labels mean. */
function SidePanel({ person, picks }: { person?: Person; picks: Person[] }) {
  if (person) {
    return (
      <SummaryPanel
        person={person}
        actions={
          <>
            <Link className="button plain" href={`/candidate/${person.id}`}>
              Full review
            </Link>
            <ViewCv id={person.id} name={person.name} />
          </>
        }
      />
    );
  }
  return (
    <>
      <section className="panel stack tight">
        <h2>Ask about one person</h2>
        <ul className="lined">
          {picks.map((p) => (
            <li key={p.id} className="row spread">
              <Link className="quiet" href={`/questions/${p.id}`}>
                {p.name}
              </Link>
              <span className="small">{p.total}</span>
            </li>
          ))}
        </ul>
      </section>
      <section className="panel stack tight">
        <h2>What the labels mean</h2>
        <dl className="labels">
          {LABELS.map(([label, meaning]) => (
            <div key={label}>
              <dt>
                <Tag text={label} />
              </dt>
              <dd>{meaning}</dd>
            </div>
          ))}
        </dl>
      </section>
    </>
  );
}

const Exchange = ({ item, refresh }: { item: QuestionItem; refresh: () => Promise<void> }) => (
  <article id={`question-${item.id}`}>
    <div className="asked">
      {item.person && <small>{`About ${item.person}`}</small>}
      {item.question}
    </div>
    <div className="answered">
      <img src="/icon.svg" alt="" />
      <div>
        <AnswerView item={item} refresh={refresh} />
      </div>
    </div>
  </article>
);

export function Chat({ asked, picks, first }: { asked: Person | null; picks: Person[]; first: QuestionItem[] }) {
  const { me } = useReviewer();
  const { say } = useNotice();
  const [items, setItems] = useState(first);
  const [scope, setScope] = useState(asked ? choice(asked) : EVERYONE);
  const [text, setText] = useState("");
  const [ideas, setIdeas] = useState(!first.length || asked !== null);
  const [sending, setSending] = useState(false);
  const [latest, setLatest] = useState<number | null>(null); // asked last on this visit: stays in view as it is answered
  const list = useRef<HTMLDivElement>(null);
  const form = useRef<HTMLFormElement>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  const busy = useRef(false);
  const request = useRef(0);

  const watched = items.find((i) => i.id === latest);
  const progress = watched && `${watched.status} ${watched.done} ${watched.total}`;
  useLayoutEffect(() => {
    const node =
      [...(list.current?.children ?? [])].find((n) => n.id === `question-${latest}`) ?? list.current?.lastElementChild;
    if (list.current && node instanceof HTMLElement) list.current.scrollTop = node.offsetTop - list.current.offsetTop;
  }, [latest, progress]);
  useEffect(() => {
    // on a phone this would open the keyboard
    if (matchMedia("(hover: hover)").matches) box.current?.focus({ preventScroll: true });
  }, []);

  async function refresh() {
    const number = ++request.current;
    const all = await api<QuestionItem[]>("questions");
    if (number === request.current) setItems(all);
  }
  usePoll(
    refresh,
    REFRESH,
    items.some((i) => i.status === "running"),
  );

  async function send(question: string) {
    if (busy.current || question.trim().length < SHORTEST) return;
    busy.current = true;
    setSending(true);
    try {
      const { id } = await sendQuestion(question.trim(), scope.data?.id ?? null);
      setText("");
      setIdeas(false);
      await refresh();
      setLatest(id);
    } catch (error) {
      say(error instanceof Error ? error.message : String(error), "error");
    } finally {
      busy.current = false;
      setSending(false);
    }
  }
  function submit(event: FormEvent) {
    event.preventDefault();
    void send(text);
  }
  function onKey(event: KeyboardEvent) {
    if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    form.current?.requestSubmit();
  }

  const person = scope.data;
  return (
    <div className="split full">
      <section className={items.length ? "panel chat started" : "panel chat"}>
        <header>
          <h1>Ask about your candidates</h1>
          <p className="small">Answers come only from the uploaded resumes.</p>
        </header>
        <div className="welcome">
          <img src="/icon.svg" alt="" />
          <h2>{me.name ? `What would you like to know, ${me.name}?` : "What would you like to know?"}</h2>
          <p className="muted">Ask about one person or everyone. Every answer shows where it came from.</p>
        </div>
        <div className="messages" role="log" tabIndex={0} aria-label="Conversation" ref={list}>
          {items.map((item) => (
            <Exchange key={item.id} item={item} refresh={refresh} />
          ))}
        </div>
        <div className="suggestions" hidden={!ideas}>
          {(person ? aboutOne(person.name) : ABOUT_ALL).map((idea) => (
            <button
              key={idea}
              type="button"
              className="plain"
              onClick={() => {
                setText(idea);
                void send(idea);
              }}
            >
              {idea}
            </button>
          ))}
        </div>
        <form className="composer" onSubmit={submit} ref={form}>
          <textarea
            rows={1}
            required
            minLength={SHORTEST}
            maxLength={1000}
            aria-label="Your question"
            ref={box}
            placeholder="Ask anything about the resumes"
            value={text}
            onKeyDown={onKey}
            onChange={(e) => setText(e.target.value)}
          />
          <div className="row spread">
            <Picker
              label="Ask about"
              chosen={scope}
              find={searchPeople}
              onChange={(option) => {
                setScope(option);
                setIdeas(true);
              }}
            />
            <button aria-label="Ask" disabled={sending || text.trim().length < SHORTEST}>
              <Icon name="send" />
            </button>
          </div>
        </form>
      </section>
      <div className="context stack">
        <SidePanel person={person} picks={picks} />
      </div>
    </div>
  );
}
