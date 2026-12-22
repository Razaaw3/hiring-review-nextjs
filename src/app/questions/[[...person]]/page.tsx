"use client";
import { useParams } from "next/navigation";
import { api, findPeople, onePerson } from "@/client/api";
import { useReviewer } from "@/client/reviewer";
import type { QuestionItem } from "@/client/types";
import { useLoad } from "@/client/use-load";
import { usePageTitle } from "@/client/use-page-title";
import { Chat } from "@/components/chat";
import { NoResumes, PageLoading } from "@/components/ui";

const TITLE = "Ask about your candidates";
const QUICK_PICKS = 5;

function Questions({ chosen }: { chosen: number }) {
  const { me } = useReviewer();
  const { data, error } = useLoad(async () => {
    const [top, starred, first, asked] = await Promise.all([
      findPeople({ limit: QUICK_PICKS }),
      findPeople({ only: me.starred, limit: QUICK_PICKS }),
      api<QuestionItem[]>("questions"),
      chosen > 0 ? onePerson(chosen) : null,
    ]);
    const known = new Set(starred.candidates.map((p) => p.id));
    const others = top.candidates.filter((p) => !known.has(p.id));
    return { asked, first, picks: [...starred.candidates, ...others].slice(0, QUICK_PICKS) };
  });
  usePageTitle(data && TITLE);

  if (!data) return <PageLoading error={error} />;
  if (data.picks.length) return <Chat {...data} />;
  return (
    <>
      <h1>{TITLE}</h1>
      <NoResumes text="Once resumes have been read, you can ask about one person or everyone." />
    </>
  );
}

export default function QuestionsPage() {
  const { person } = useParams<{ person?: string[] }>();
  const chosen = person?.[0] ?? "";
  return <Questions key={chosen} chosen={Number(chosen) || 0} />;
}
