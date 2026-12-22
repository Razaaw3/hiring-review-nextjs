"use client";
import { useParams, useRouter } from "next/navigation";
import { useState } from "react";
import { api } from "@/client/api";
import { useNotice } from "@/client/notice";
import type { FileCounts, FileList, FileRow } from "@/client/types";
import { usePageTitle } from "@/client/use-page-title";
import { usePoll } from "@/client/use-poll";
import { FileTable } from "@/components/file-table";
import { FilterButtons } from "@/components/filter-buttons";
import { useListing } from "@/components/listing";
import { PageLoading, SetupProblem, Steps } from "@/components/ui";
import { UploadPanel, uploadFiles } from "@/components/upload-panel";

type Filter = keyof FileCounts;

const REFRESH = 2000;
const FILTERS: [key: Filter, name: string][] = [
  ["all", "All"],
  ["done", "Assessed"],
  ["waiting", "Being read"],
  ["problem", "Could not be assessed"],
];
const kept = { filter: "all" as Filter, search: "", offset: 0 };

/** The search is kept between filters, but each one starts at its first page. */
function startFilter(filter: Filter) {
  if (filter !== kept.filter) Object.assign(kept, { filter, offset: 0 });
  return kept;
}

function Resumes({ filter }: { filter: Filter }) {
  const router = useRouter();
  const { act } = useNotice();
  const [state] = useState(() => startFilter(filter));
  const [counts, setCounts] = useState<FileCounts | null>(null);
  const [message, setMessage] = useState("");
  const [uploading, setUploading] = useState(false);
  const list = useListing<FileRow>({
    label: "Search resumes",
    state,
    load: async ({ search, offset, limit }) => {
      const query = new URLSearchParams({ state: filter, search, offset: String(offset), limit: String(limit) });
      const reply = await api<FileList>(`files?${query}`);
      setCounts(reply.counts);
      return { items: reply.files, total: reply.total };
    },
  });
  usePoll(list.refresh, REFRESH, !uploading && counts !== null && counts.waiting > 0);
  usePageTitle(list.ready ? "Resumes" : null);

  const upload = (files: File[]) =>
    act(async () => {
      setUploading(true);
      try {
        await uploadFiles(files, setMessage);
      } finally {
        setUploading(false);
        await list.refresh();
      }
    })();

  if (!list.ready || !counts) return <PageLoading error={list.error} />;
  const heading = (
    <header>
      <h1>Resumes</h1>
      <p className="lead">Each file is read, checked and scored on its own.</p>
    </header>
  );
  const panel = <UploadPanel empty={!counts.all} message={message} upload={upload} />;
  if (!counts.all)
    return (
      <>
        {heading}
        <SetupProblem />
        {panel}
        <Steps />
      </>
    );

  const done = counts.all - counts.waiting;
  const useful = FILTERS.filter(([key]) => key === "all" || key === filter || counts[key] > 0);
  return (
    <div className="full list-page tall">
      {heading}
      <SetupProblem />
      {panel}
      <div className="progress" hidden={!counts.waiting}>
        <progress aria-label="Resumes finished" max={counts.all} value={done} />
        <p className="small">{`${done.toLocaleString()} of ${counts.all.toLocaleString()} finished`}</p>
      </div>
      <div className="tools">
        {list.search}
        <FilterButtons
          options={useful.map(([key, name]) => [key, name, counts[key]] as const)}
          chosen={filter}
          onChoose={(key) => router.push(key === "all" ? "/resumes" : `/resumes/${key}`)}
        />
      </div>
      <div className="card">
        <FileTable files={list.items} update={list.refresh} />
        {list.pager}
      </div>
    </div>
  );
}

export default function ResumesPage() {
  const params = useParams<{ filter?: string[] }>();
  const filter = FILTERS.find(([key]) => key === params.filter?.[0])?.[0] ?? "all";
  return <Resumes key={filter} filter={filter} />;
}
