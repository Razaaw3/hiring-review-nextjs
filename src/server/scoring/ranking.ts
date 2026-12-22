/** Ranking order, following section 8 of the Scoring Rules. */

import type { Score } from "@/server/scoring/results";
import { plainText } from "@/server/text";

export { plainText };

const SUFFIXES = new Set("jr sr ii iii iv v cpa mba cma cfe phd ea msa macc".split(" "));
const PARTICLES = new Set("de del della di da dos la las los van von der den al el bin ibn st".split(" "));

const withoutOuterDots = (text: string): string => text.toLowerCase().replace(/^\.+|\.+$/g, "");

/** Last name used only to order ties. Keeps particles: 'Mona De La Fuente' -> 'De La Fuente'. */
export function surname(name: string): string {
  const parts = name
    .replace(/\([^)]*\)/g, " ")
    .split(",")
    .map((part) => part.trim());
  const words = parts[0].split(/\s+/).filter(Boolean);
  if (words.length === 1 && parts.length > 1 && !SUFFIXES.has(withoutOuterDots(parts[1]))) {
    return words[0]; // "Smith, Jane"
  }
  while (words.length > 1 && SUFFIXES.has(words[words.length - 1].toLowerCase().replaceAll(".", ""))) words.pop();
  let start = words.length - 1;
  while (start > 1 && PARTICLES.has(withoutOuterDots(words[start - 1]))) start -= 1;
  return words.slice(Math.max(start, 0)).join(" ") || name;
}

export interface Candidate {
  readonly id: number;
  readonly name: string;
  readonly score: Score;
}

export interface RankedCandidate {
  readonly rank: number;
  readonly candidate: Candidate;
}

const compare = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

export function rankCandidates(candidates: readonly Candidate[]): RankedCandidate[] {
  const ordered = candidates
    .map((candidate) => ({
      candidate,
      gates: candidate.score.meets_both_gates,
      total: candidate.score.total,
      last: plainText(surname(candidate.name)),
      plain: plainText(candidate.name),
    }))
    .sort(
      (a, b) =>
        Number(b.gates) - Number(a.gates) ||
        b.total - a.total ||
        compare(a.last, b.last) ||
        compare(a.plain, b.plain) ||
        a.candidate.id - b.candidate.id,
    );
  let rank = 0;
  return ordered.map(({ candidate, gates, total }, index) => {
    const previous = ordered[index - 1];
    if (!previous || previous.gates !== gates || previous.total !== total) rank = index + 1;
    return { rank, candidate };
  });
}
