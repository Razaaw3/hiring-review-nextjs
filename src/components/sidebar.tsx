"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { api, findPeople } from "@/client/api";
import { useNotice } from "@/client/notice";
import { useReviewer } from "@/client/reviewer";
import { useSession } from "@/client/session";
import type { PeoplePage } from "@/client/types";
import { useLoad } from "@/client/use-load";
import { Icon, type IconName } from "@/components/ui";

const LISTED = 12;
const PAGES: { key: IconName; name: string; href: string }[] = [
  { key: "home", name: "Home", href: "/" },
  { key: "resumes", name: "Resumes", href: "/resumes" },
  { key: "ranking", name: "Ranking", href: "/ranking" },
  { key: "questions", name: "Questions", href: "/questions" },
  { key: "scoring", name: "Scoring", href: "/scoring" },
];
const NOBODY: PeoplePage = { candidates: [], total: 0 };

function IconButton({ name, icon, onClick }: { name: string; icon: IconName; onClick: () => void }) {
  return (
    <button type="button" className="icon" aria-label={name} title={name} onClick={onClick}>
      <Icon name={icon} />
    </button>
  );
}

function Shortlist({ path }: { path: string }) {
  const { me } = useReviewer();
  const { data } = useLoad(
    async () => (me.starred.length ? findPeople({ only: me.starred, limit: LISTED }) : NOBODY),
    `${path} ${me.starred.join()}`, // people can have been deleted since the last page
  );
  const { candidates, total } = (me.starred.length ? data : null) ?? NOBODY;
  return (
    <section className="side-list">
      <h2>Your shortlist</h2>
      {candidates.map((person) => {
        const href = `/candidate/${person.id}`;
        return (
          <Link key={person.id} href={href} aria-current={path === href ? "page" : undefined}>
            <span>{person.name}</span>
          </Link>
        );
      })}
      {total > LISTED && <Link href="/ranking/shortlist">See all {total}</Link>}
      {!candidates.length && <p>Star a candidate to keep them here.</p>}
    </section>
  );
}

export function Sidebar() {
  const path = usePathname();
  const session = useSession();
  const { me, remember } = useReviewer();
  const { act } = useNotice();
  const dark = me.theme === "dark";
  const first = path.split("/")[1] || "home";
  const section = first === "candidate" ? "ranking" : first;

  const signOut = act(async () => {
    await api("logout", { method: "POST" });
    window.dispatchEvent(new Event("signedout"));
  });
  return (
    <aside id="side">
      <div className="brand">
        <img src="/icon.svg" alt="" />
        <div>
          Hiring review
          <small>Excel &amp; Cost Accountant</small>
        </div>
      </div>
      <nav aria-label="Main">
        {PAGES.map(({ key, name, href }) => (
          <Link key={key} href={href} aria-current={key === section ? "page" : undefined}>
            <Icon name={key} />
            {name}
          </Link>
        ))}
      </nav>
      <Shortlist path={path} />
      <div className="profile">
        <span className="avatar" aria-hidden="true">
          {(me.name || "R").charAt(0).toUpperCase()}
        </span>
        <strong>{me.name || "Reviewer"}</strong>
        <IconButton
          name={dark ? "Light mode" : "Dark mode"}
          icon={dark ? "sun" : "moon"}
          onClick={() => remember({ theme: dark ? "light" : "dark" })}
        />
        {session.password_required && <IconButton name="Sign out" icon="leave" onClick={() => void signOut()} />}
      </div>
    </aside>
  );
}
