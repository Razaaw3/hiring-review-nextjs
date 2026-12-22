/** Buttons that choose which part of a list to see. `options` are [key, name, count]. */
export function FilterButtons<K extends string>({
  options,
  chosen,
  onChoose,
}: {
  options: (readonly [key: K, name: string, count: number])[];
  chosen: K;
  onChoose: (key: K) => void;
}) {
  return (
    <div className="choices" role="group" aria-label="Filter">
      {options.map(([key, name, count]) => (
        <button key={key} type="button" aria-pressed={key === chosen} onClick={() => onChoose(key)}>
          {name}
          <span>{count.toLocaleString()}</span>
        </button>
      ))}
    </div>
  );
}
