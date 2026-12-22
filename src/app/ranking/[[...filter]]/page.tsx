"use client";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useState } from "react";
import { findPeople, overview } from "@/client/api";
import { plural } from "@/client/format";
import { useReviewer } from "@/client/reviewer";
import { gatesInUse } from "@/client/rules";
import type { Me, Overview, PeopleQuery, Person } from "@/client/types";
import { useLoad } from "@/client/use-load";
import { usePageTitle } from "@/client/use-page-title";
import { usePoll } from "@/client/use-poll";
import { FilterButtons } from "@/components/filter-buttons";
import { useListing } from "@/components/listing";
import { RankingTable } from "@/components/ranking-table";
import { SummaryPanel } from "@/components/summary-panel";
import { Icon, NoResumes, PageLoading, RulesNote, ViewCv } from "@/components/ui";

type Filter = "all" | "gates" | "check" | "shortlist" | "unseen";
type FilterOption = [key: Filter, name: string, count: number];

const REFRESH = 4000;
const REFRESH_EMPTY = 2000;
const BESIDE_LIST = "(min-width: 1161px)"; // wide enough for the summary next to the list

// Where the reviewer was in the list, for when they come back.
const place = { filter: "all" as Filter, search: "", offset: 0, picked: null as number | null };

function openAt(filter: Filter) {
  if (filter !== place.filter) Object.assign(place, { filter, offset: 0 });
  return place;
}
function rememberPicked(id: number) {
  place.picked = id;
}

function queryFor(filter: Filter, me: Me): PeopleQuery {
  switch (filter) {
    case "all":
      return {};
    case "gates":
    case "check":
      return { filter };
    case "shortlist":
      return { only: me.starred };
    case "unseen":
      return { exclude: me.seen };
  }
}

function filterOptions(numbers: Overview): FilterOption[] {
  const gates = gatesInUse(numbers.off);
  const options: FilterOption[] = [
    ["all", "Everyone", numbers.ranked],
    ["gates", gates === 1 ? "Gate met" : "Both gates met", numbers.both_gates],
    ["check", "Needs checking", numbers.to_check],
    ["shortlist", "Shortlist", numbers.starred],
    ["unseen", "Not opened", numbers.ranked - numbers.opened],
  ];
  return options.filter(([key]) => gates || key !== "gates");
}

function Lead({ numbers }: { numbers: Overview }) {
  return (
    <p className="lead">
      {plural(numbers.ranked, "resume")} ranked.
      {numbers.waiting > 0 && ` ${numbers.waiting.toLocaleString()} still being read, so this order can change.`}
      {numbers.not_assessed > 0 && (
        <>
          {" "}
          <Link href="/resumes/problem">{numbers.not_assessed.toLocaleString()} could not be assessed</Link>.
        </>
      )}
    </p>
  );
}

function PersonSummary({ person }: { person: Person }) {
  return (
    <SummaryPanel
      person={person}
      actions={
        <>
          <Link className="button" href={`/candidate/${person.id}`}>
            Full review
          </Link>
          <Link className="button plain" href={`/questions/${person.id}`} aria-label={`Ask about ${person.name}`}>
            Ask
          </Link>
          <ViewCv id={person.id} name={person.name} />
        </>
      }
    />
  );
}

interface RankingProps {
  filter: Filter;
  options: FilterOption[];
  numbers: Overview;
  refreshNumbers: () => Promise<void>;
}

function Ranking({ filter, options, numbers, refreshNumbers }: RankingProps) {
  const router = useRouter();
  const { me, remember } = useReviewer();
  const [state] = useState(() => openAt(filter));
  const [picked, setPicked] = useState(state.picked);
  const list = useListing<Person>({
    state,
    label: "Search by name",
    load: async (query) => {
      const { candidates, total } = await findPeople({ ...query, ...queryFor(filter, me) });
      return { items: candidates, total };
    },
    watch: filter === "shortlist" ? me.starred : null,
  });
  usePoll(() => Promise.all([refreshNumbers(), list.refresh()]), REFRESH, numbers.waiting > 0);
  usePageTitle(list.ready ? "Ranking" : null);
  if (!list.ready) return <PageLoading error={list.error} />;

  const all = me.columns === "all";
  const person = list.items.find(({ id }) => id === picked) ?? list.items[0];
  const pick = ({ id }: Person, clicked: boolean) => {
    rememberPicked(id);
    if (clicked && (all || !matchMedia(BESIDE_LIST).matches)) router.push(`/candidate/${id}`);
    else setPicked(id);
  };
  const card = (
    <div className="card">
      <RankingTable
        people={list.items}
        all={all}
        off={numbers.off}
        picked={all ? null : (person?.id ?? null)}
        onPick={pick}
      />
      {list.pager}
    </div>
  );
  return (
    <div className="full list-page">
      <header className="row spread">
        <div>
          <h1>Ranking</h1>
          <Lead numbers={numbers} />
          <RulesNote off={numbers.off} />
        </div>
        <div className="row">
          <div className="choices switch detail" role="group" aria-label="View">
            <button type="button" aria-pressed={!all} onClick={() => remember({ columns: "list" })}>
              List
            </button>
            <button type="button" aria-pressed={all} onClick={() => remember({ columns: "all" })}>
              All columns
            </button>
          </div>
          <a className="button plain" href="/api/export" download="" aria-label="Download Excel file">
            <Icon name="download" />
            <span className="hint">Download Excel file</span>
          </a>
        </div>
      </header>
      <div className="tools">
        {list.search}
        <FilterButtons
          options={options}
          chosen={filter}
          onChoose={(key) => router.push(key === "all" ? "/ranking" : `/ranking/${key}`)}
        />
      </div>
      {all ? (
        card
      ) : (
        <div className="split">
          {card}
          <div className="context">{person && <PersonSummary person={person} />}</div>
        </div>
      )}
    </div>
  );
}

function NothingRanked({ waiting }: { waiting: number }) {
  usePageTitle("Ranking");
  const reading = `${plural(waiting, "resume")} still being read. The ranking appears as each one finishes.`;
  return (
    <>
      <header>
        <h1>Ranking</h1>
        <p className="lead">Candidates in order, by the scoring rules.</p>
      </header>
      <NoResumes text={waiting ? reading : "Add resumes to see them ranked here."} />
    </>
  );
}

export default function RankingPage() {
  const chosen = useParams<{ filter?: string[] }>().filter?.[0];
  const { me } = useReviewer();
  const { data: numbers, error, refresh } = useLoad(() => overview(me), me.starred);
  usePoll(refresh, REFRESH_EMPTY, numbers !== null && !numbers.ranked && numbers.waiting > 0);
  if (!numbers) return <PageLoading error={error} />;
  if (!numbers.ranked) return <NothingRanked waiting={numbers.waiting} />;

  const options = filterOptions(numbers);
  const filter = options.find(([key]) => key === chosen)?.[0] ?? "all";
  return <Ranking key={filter} filter={filter} options={options} numbers={numbers} refreshNumbers={refresh} />;
}
