"use client";
// Short messages at the bottom of the window.
import { createContext, use, useMemo, useRef, useState, type ReactNode } from "react";

const SHOWN_FOR = 6000;

interface Notice {
  say: (message: string, kind?: string) => void;
  /** Wraps a handler: stops the browser's own action, and shows any error as a message. */
  act: <E = unknown>(work: (event: E) => unknown) => (event?: E) => Promise<void>;
}

const NoticeContext = createContext<Notice | null>(null);

export function useNotice(): Notice {
  const notice = use(NoticeContext);
  if (!notice) throw new Error("useNotice needs a NoticeProvider");
  return notice;
}

export function NoticeProvider({ children }: { children: ReactNode }) {
  const [shown, setShown] = useState({ message: "", kind: "" });
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const notice = useMemo<Notice>(() => {
    const say = (message: string, kind = "") => {
      setShown({ message, kind });
      clearTimeout(timer.current);
      timer.current = setTimeout(() => setShown({ message: "", kind: "" }), SHOWN_FOR);
    };
    return {
      say,
      act:
        <E,>(work: (event: E) => unknown) =>
        async (event?: E) => {
          (event as { preventDefault?: () => void } | undefined)?.preventDefault?.();
          try {
            await work(event as E);
          } catch (error) {
            say(error instanceof Error ? error.message : "Something went wrong. Try again.", "error");
          }
        },
    };
  }, []);
  return (
    <NoticeContext value={notice}>
      {children}
      <div id="notice" role="status" aria-live="polite" className={shown.kind}>
        {shown.message}
      </div>
    </NoticeContext>
  );
}
