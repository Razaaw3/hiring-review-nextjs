"use client";
// A list to choose from, with search. Works with a mouse, touch, keyboard and screen reader.
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import type { FocusEvent, KeyboardEvent } from "react";
import { useNotice } from "@/client/notice";
import { Icon } from "@/components/ui";

const TYPING_PAUSE = 200;

export interface PickerOption<T = undefined> {
  value: string | number | null;
  text: string;
  detail?: string;
  data?: T;
}

export interface Found<T = undefined> {
  options: PickerOption<T>[];
  more: boolean;
}

interface PickerProps<T> {
  label: string;
  options?: PickerOption<T>[];
  /** Asks the server for choices as the person types, instead of `options`. */
  find?: (text: string) => Promise<Found<T>>;
  chosen: PickerOption<T>;
  onChange: (option: PickerOption<T>) => void;
}

const plain = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

function among<T>(options: PickerOption<T>[], text: string): PickerOption<T>[] {
  const words = plain(text).split(/\s+/);
  return options.filter((o) => words.every((w) => plain(`${o.text} ${o.detail ?? ""}`).includes(w)));
}

export function Picker<T = undefined>({ label, options = [], find, chosen, onChange }: PickerProps<T>) {
  const id = useId();
  const { say } = useNotice();
  const [place, setPlace] = useState<{ up: boolean; height: number } | null>(null); // null while closed
  const [text, setText] = useState("");
  const [found, setFound] = useState<Found<T>>({ options: [], more: false });
  const [active, setActive] = useState(0);
  const node = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const latest = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const waiting = useRef(false); // a search that has not been answered yet
  const enter = useRef(false); // Enter was pressed before the answer came

  const isOpen = place !== null;
  const shown = find ? found.options : among(options, text);
  const more = find !== undefined && found.more;

  useLayoutEffect(() => {
    if (!isOpen) return;
    if (list.current && place) list.current.style.maxHeight = `${place.height}px`;
    search.current?.focus({ preventScroll: true });
  }, [isOpen, place]);

  useLayoutEffect(() => {
    if (isOpen) list.current?.children[active]?.scrollIntoView({ block: "nearest" });
  }, [isOpen, active, shown.length]);

  useEffect(
    () => () => {
      latest.current++;
      clearTimeout(timer.current);
    },
    [],
  );

  function lookUp(wanted: string, pause = TYPING_PAUSE) {
    if (!find) return;
    const request = ++latest.current;
    waiting.current = true;
    enter.current = false;
    clearTimeout(timer.current);
    timer.current = setTimeout(async () => {
      try {
        const reply = await find(wanted);
        if (request !== latest.current) return;
        waiting.current = false;
        setFound(reply);
        const first = reply.options[0];
        if (enter.current && first) choose(first);
      } catch (error) {
        say(error instanceof Error ? error.message : String(error), "error");
      }
    }, pause);
  }

  function open() {
    if (!button.current) return;
    const box = button.current.getBoundingClientRect();
    const below = innerHeight - box.bottom;
    const up = below < 400 && box.top > below;
    setPlace({ up, height: Math.max(120, Math.min(320, (up ? box.top : below) - 96)) });
    setText("");
    setActive(
      Math.max(
        0,
        options.findIndex((o) => o.value === chosen.value),
      ),
    );
    lookUp("", 0);
  }

  function close(focus = true) {
    latest.current++; // an answer that comes after closing is ignored
    clearTimeout(timer.current);
    waiting.current = false;
    if (focus) button.current?.focus();
    setPlace(null);
  }

  function choose(option: PickerOption<T>) {
    close();
    onChange(option);
  }

  function onKey(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing) return;
    const moves: Record<string, number> = {
      ArrowDown: active + 1,
      ArrowUp: active - 1,
      Home: 0,
      End: shown.length - 1,
    };
    const move = moves[event.key];
    const current = shown[active];
    if (move !== undefined) {
      if (!waiting.current) setActive(Math.max(0, Math.min(move, shown.length - 1)));
    } else if (event.key === "Enter") {
      if (waiting.current) enter.current = true;
      else if (current) choose(current);
    } else if (event.key === "Escape") close();
    else return;
    event.preventDefault();
  }

  function onBlur(event: FocusEvent<HTMLDivElement>) {
    if (isOpen && !node.current?.contains(event.relatedTarget)) close(false);
  }

  const note = (words: string) => (
    <li role="option" aria-disabled="true" aria-selected="false">
      {words}
    </li>
  );
  return (
    <div className="picker" ref={node} onBlur={onBlur}>
      <button
        type="button"
        ref={button}
        aria-haspopup="listbox"
        aria-expanded={isOpen}
        aria-label={`${label}: ${chosen.text}`}
        onClick={() => (isOpen ? close() : open())}
      >
        <span>{chosen.text}</span>
        <Icon name="down" />
      </button>
      {place && (
        <div className={place.up ? "popup up" : "popup"}>
          <input
            type="text"
            role="combobox"
            ref={search}
            autoComplete="off"
            placeholder="Search"
            aria-label={`Search: ${label}`}
            aria-expanded="true"
            aria-controls={id}
            aria-autocomplete="list"
            aria-activedescendant={shown.length ? `${id}-${active}` : undefined}
            value={text}
            onKeyDown={onKey}
            onChange={(e) => {
              setText(e.target.value);
              setActive(0);
              lookUp(e.target.value);
            }}
          />
          <ul id={id} role="listbox" aria-label={label} ref={list}>
            {shown.map((o, i) => (
              <li
                key={String(o.value)}
                id={`${id}-${i}`}
                role="option"
                aria-selected={o.value === chosen.value}
                className={i === active ? "active" : undefined}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => choose(o)}
              >
                {o.text}
                {o.detail && <small>{o.detail}</small>}
              </li>
            ))}
            {!shown.length && note("No matches")}
            {more && note("Type a name to find more")}
          </ul>
        </div>
      )}
    </div>
  );
}
