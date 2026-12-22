"use client";
// Asking a question, from any page.
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import type { FormEvent } from "react";
import { api } from "@/client/api";
import { useNotice } from "@/client/notice";
import type { QuestionItem } from "@/client/types";
import { Icon } from "@/components/ui";

export const SHORTEST = 3;
export const ABOUT_ALL = [
  "Who are the top 5 candidates?",
  "Who has at least 12 months issuing customer invoices for physical products?",
  "Who has processed payroll for at least 24 months in one job?",
  "Who has an accounting degree?",
];
export const aboutOne = (name: string) => [
  `What did ${name} do in their current or most recent job, and when?`,
  `What payroll work has ${name} done?`,
  `Which points are missing for ${name}, and why?`,
  `What Excel skills does ${name} describe?`,
];

export const sendQuestion = (question: string, person: number | null = null) =>
  api<QuestionItem>("questions", { method: "POST", json: { question, file_id: person } });

/** A one-line question box. The answer opens in the chat. */
export function AskBar({
  placeholder,
  person = null,
  ideas = [],
}: {
  placeholder: string;
  person?: number | null;
  ideas?: string[];
}) {
  const router = useRouter();
  const { say } = useNotice();
  const [text, setText] = useState("");
  const sending = useRef(false);

  async function send(question: string) {
    if (sending.current || question.trim().length < SHORTEST) return;
    sending.current = true;
    try {
      await sendQuestion(question.trim(), person);
      router.push(person ? `/questions/${person}` : "/questions");
    } catch (error) {
      say(error instanceof Error ? error.message : String(error), "error");
    } finally {
      sending.current = false;
    }
  }
  function submit(event: FormEvent) {
    event.preventDefault();
    void send(text);
  }

  return (
    <div className="stack close ask">
      <form className="ask-bar" onSubmit={submit}>
        <input
          type="text"
          required
          minLength={SHORTEST}
          maxLength={1000}
          aria-label="Your question"
          placeholder={placeholder}
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        <button aria-label="Ask">
          <Icon name="send" />
        </button>
      </form>
      {ideas.length > 0 && (
        <div className="ideas">
          {ideas.map((idea) => (
            <button key={idea} type="button" onClick={() => void send(idea)}>
              {idea}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
