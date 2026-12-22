// Small charts, drawn as SVG.

const RADIUS = 52;
const LENGTH = 2 * Math.PI * RADIUS;

/** A ring showing how many of the candidates have been opened. */
export function ProgressRing({ done, total }: { done: number; total: number }) {
  const share = total ? done / total : 0;
  return (
    <div className="ring">
      <svg viewBox="0 0 120 120" aria-hidden="true">
        <circle cx={60} cy={60} r={RADIUS} className="track" />
        {share > 0 && (
          <circle cx={60} cy={60} r={RADIUS} className="filled" strokeDasharray={`${LENGTH * share} ${LENGTH}`} />
        )}
      </svg>
      <div>
        <b>{done.toLocaleString()}</b>
        <span>of {total.toLocaleString()} opened</span>
      </div>
    </div>
  );
}

/** How many candidates fall in each band of 10 points. */
export function ScoreSpread({ bands }: { bands: number[] }) {
  const most = Math.max(...bands, 1);
  return (
    <ol className="spread-chart">
      {bands.map((count, i) => {
        const range = i === 9 ? "90 to 100" : `${i * 10} to ${i * 10 + 9.99}`;
        const height = (count / most) * 100;
        return (
          <li key={i} title={`${count} scored ${range}`}>
            <b>{count}</b>
            <svg viewBox="0 0 10 100" preserveAspectRatio="none" aria-hidden="true">
              <rect x={0} y={100 - height} width={10} height={height} />
            </svg>
            <span aria-hidden="true">{i * 10}</span>
            <span className="unseen"> scored {range}</span>
          </li>
        );
      })}
    </ol>
  );
}
