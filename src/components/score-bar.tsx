import type { ScoreSummary } from "@/client/types";

type Scored = Pick<ScoreSummary, "materials_invoicing" | "ar_follow_through" | "payroll" | "maximum">;

/** A bar out of the highest possible total showing how the three scored parts make up the total. */
export function ScoreBar({ score, small = false }: { score: Scored; small?: boolean }) {
  const parts = [
    { name: "invoicing", item: score.materials_invoicing },
    { name: "ar", item: score.ar_follow_through },
    { name: "payroll", item: score.payroll },
  ]
    .filter(({ item }) => item.counted)
    .map(({ name, item }) => ({ name, width: Number(item.points) }));
  return (
    <svg
      viewBox={`0 0 ${Number(score.maximum)} 1`}
      preserveAspectRatio="none"
      aria-hidden="true"
      className={small ? "bar small" : "bar"}
    >
      {parts.map(({ name, width }, i) => (
        <rect
          key={name}
          x={parts.slice(0, i).reduce((sum, part) => sum + part.width, 0)}
          y={0}
          width={width}
          height={1}
          className={name}
        />
      ))}
    </svg>
  );
}
