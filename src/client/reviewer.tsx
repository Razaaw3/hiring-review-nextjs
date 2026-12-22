"use client";
// Personal settings stay in this browser. Only file numbers are kept, never resume content.
import { useSyncExternalStore } from "react";
import type { Me } from "@/client/types";

const MOST_SEEN = 4000; // these lists are sent with requests, so they have a limit
const MOST_STARRED = 500;
const START: Me = { name: "", theme: "light", starred: [], seen: [], last: null, columns: "list" };

let me: Me | null = null;
const listeners = new Set<() => void>();

function current(): Me {
  if (me) return me;
  me = START;
  try {
    me = { ...START, ...(JSON.parse(localStorage.getItem("reviewer") ?? "{}") as Partial<Me>) };
  } catch {
    // start fresh if the saved settings cannot be read
  }
  return me;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

function remember(changes: Partial<Me>) {
  me = { ...current(), ...changes };
  document.documentElement.dataset.theme = me.theme;
  try {
    localStorage.setItem("reviewer", JSON.stringify(me));
  } catch {
    // private browsing: settings last until the page closes
  }
  listeners.forEach((listener) => listener());
}

/** Remember that this candidate has been opened. */
function opened(id: number) {
  const { seen, last } = current();
  if (last === id && seen.includes(id)) return;
  remember({ last: id, seen: seen.includes(id) ? seen : [...seen, id].slice(-MOST_SEEN) });
}

/** Add to the shortlist, or remove from it. */
function toggleStar(person: { id: number }) {
  const { starred } = current();
  const on = !starred.includes(person.id);
  if (on && starred.length >= MOST_STARRED) {
    throw new Error(`A shortlist can hold ${MOST_STARRED} candidates. Remove some first.`);
  }
  remember({ starred: on ? [...starred, person.id] : starred.filter((id) => id !== person.id) });
}

/** This reviewer's settings, and ways to change them. The functions never change, so effects can use them. */
export function useReviewer() {
  const settings = useSyncExternalStore(subscribe, current, () => START);
  return { me: settings, remember, opened, toggleStar };
}
