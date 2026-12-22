"use client";
// A searchable list that loads one page at a time, so it stays quick however many resumes there are.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { plural } from "@/client/format";
import { useNotice } from "@/client/notice";
import { useLoad } from "@/client/use-load";
import { Icon } from "@/components/ui";

const PAGE = 50;
const TYPING_PAUSE = 250;

/** Kept by the page outside its component, so a reviewer returns to where they were. */
export interface ListingState {
  search: string;
  offset: number;
}
export interface ListingQuery extends ListingState {
  limit: number;
}

function keep(state: ListingState, changes: Partial<ListingState>) {
  Object.assign(state, changes);
}

interface Options<T> {
  state: ListingState;
  load: (query: ListingQuery) => Promise<{ items: T[]; total: number }>;
  label: string;
  /** The list loads again when this changes. */
  watch?: unknown;
}

interface Listing<T> {
  items: T[];
  total: number;
  /** False until the first page has arrived. */
  ready: boolean;
  /** Why the first page could not be loaded. */
  error: Error | null;
  refresh: () => Promise<void>;
  search: ReactNode;
  /** Goes below the list, inside the same `.card`. */
  pager: ReactNode;
}

export function useListing<T>({ state, load, label, watch = null }: Options<T>): Listing<T> {
  const { act } = useNotice();
  const [text, setText] = useState(state.search);
  const typing = useRef<ReturnType<typeof setTimeout>>(undefined);
  const footer = useRef<HTMLElement>(null);

  const loadPage = async (): Promise<{ items: T[]; total: number; offset: number }> => {
    const { search, offset } = state;
    const { items, total } = await load({ search, offset, limit: PAGE });
    if (!items.length && total && state.offset === offset && state.search === search) {
      keep(state, { offset: Math.floor((total - 1) / PAGE) * PAGE }); // the last page has gone
      return loadPage();
    }
    return { items, total, offset };
  };
  const { data, error, refresh } = useLoad(loadPage, watch);
  useEffect(() => () => clearTimeout(typing.current), []);

  const go = async (changes: Partial<ListingState>) => {
    keep(state, changes);
    await refresh();
    footer.current?.closest(".card")?.querySelector(".scroll")?.scrollTo(0, 0);
  };
  const type = (value: string) => {
    setText(value);
    clearTimeout(typing.current);
    typing.current = setTimeout(() => void act(() => go({ search: value.trim(), offset: 0 }))(), TYPING_PAUSE);
  };
  const turn = (by: number) => void act(() => go({ offset: Math.max(0, state.offset + by) }))();

  const { items, total, offset } = data ?? { items: [], total: 0, offset: 0 };
  const range = `${(offset + 1).toLocaleString()}–${(offset + items.length).toLocaleString()}`;
  return {
    items,
    total,
    ready: data !== null,
    error,
    refresh,
    search: (
      <div className="search">
        <input
          type="search"
          placeholder={label}
          aria-label={label}
          maxLength={100}
          value={text}
          onChange={(event) => type(event.target.value)}
        />
      </div>
    ),
    pager: (
      <footer className="pager" ref={footer}>
        <p className="small" role="status">
          {total <= PAGE ? plural(total, "result") : `${range} of ${total.toLocaleString()}`}
        </p>
        <div className="row">
          <button
            type="button"
            className="icon"
            aria-label="Previous page"
            title="Previous page"
            disabled={offset === 0}
            onClick={() => turn(-PAGE)}
          >
            <Icon name="left" />
          </button>
          <button
            type="button"
            className="icon"
            aria-label="Next page"
            title="Next page"
            disabled={offset + items.length >= total}
            onClick={() => turn(PAGE)}
          >
            <Icon name="right" />
          </button>
        </div>
      </footer>
    ),
  };
}
