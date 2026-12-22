/** JSON shown by the web pages. */

import { ResumeText } from "@/server/quotes";
import type { Review, Reviews } from "@/server/reviews";
import { scoreJson } from "@/server/score-json";
import { calculateTenure } from "@/server/scoring/dates";
import type { FileListing } from "@/server/store";

export function fileView({ id, filename, name, status, reason }: FileListing) {
  return { id, filename, name, status, reason };
}

export function candidateView(reviews: Reviews, review: Review) {
  const { file, facts, score } = review;
  const jobs = facts.jobs.map((job) => ({ ...job, tenure: calculateTenure(job.start_text, job.end_text).label }));
  return {
    ...fileView(file),
    model: file.model,
    score: scoreJson(score, new ResumeText(file.pages ?? [])),
    flags: [
      ...(reviews.index.duplicates([file.id]).get(file.id) ?? []),
      ...score.flags,
      ...(file.flags ?? []),
      ...(file.notes ?? []),
    ],
    ...reviews.index.position(file.id),
    facts: { ...facts, jobs },
    corrections: reviews.store.corrections(file.id),
  };
}
