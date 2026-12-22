"use client";
// Around every page: the side bar, messages, and sign-in when it is needed.
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { api } from "@/client/api";
import { NoticeProvider } from "@/client/notice";
import { SessionContext } from "@/client/session";
import type { Status } from "@/client/types";
import { Login } from "@/components/login";
import { Sidebar } from "@/components/sidebar";
import { PageLoading } from "@/components/ui";

export function Shell({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Status | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const main = useRef<HTMLElement>(null);
  const path = usePathname();

  const loadSession = async () => setSession(await api<Status>("status"));

  useEffect(() => {
    api<Status>("status").then(setSession, setError);
    const signedOut = () => setSession((old) => ({ password_required: true, ...old, signed_in: false }));
    const ignore = (event: Event) => event.preventDefault(); // a missed drop must not open the PDF over the app
    window.addEventListener("signedout", signedOut);
    window.addEventListener("dragover", ignore);
    window.addEventListener("drop", ignore);
    return () => {
      window.removeEventListener("signedout", signedOut);
      window.removeEventListener("dragover", ignore);
      window.removeEventListener("drop", ignore);
    };
  }, []);

  const shownPath = useRef(path);
  useEffect(() => {
    if (shownPath.current === path) return;
    shownPath.current = path;
    // tell screen readers where they are
    if (document.activeElement === document.body) main.current?.focus({ preventScroll: true });
  }, [path]);

  let page = children;
  if (!session) page = <PageLoading error={error} />;
  else if (!session.signed_in) page = <Login signedIn={loadSession} />;

  return (
    <NoticeProvider>
      <SessionContext value={session ?? { signed_in: false, password_required: false }}>
        <div id="shell" className={session && !session.signed_in ? "signed-out" : undefined}>
          {session?.signed_in && <Sidebar />}
          {!session && <aside id="side" />}
          <main id="main" tabIndex={-1} ref={main}>
            {page}
          </main>
        </div>
      </SessionContext>
    </NoticeProvider>
  );
}
