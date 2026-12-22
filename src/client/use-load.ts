import { useEffect, useEffectEvent, useRef, useState } from "react";

/**
 * Load data when the page opens, and again when `key` changes. A late reply never replaces a newer one.
 * `refresh` loads again and throws if that fails; what is shown then stays.
 */
export function useLoad<T>(load: () => Promise<T>, key: unknown = null) {
  const [result, setResult] = useState<{ data: T | null; error: Error | null }>({ data: null, error: null });
  const latest = useRef(0);

  const refresh = async () => {
    const request = ++latest.current;
    const data = await load();
    if (request === latest.current) setResult({ data, error: null });
  };
  /** Show data that has arrived some other way, such as the reply to a change. */
  const replace = (data: T) => {
    latest.current++;
    setResult({ data, error: null });
  };
  const open = useEffectEvent(() => {
    refresh().catch((error: Error) => setResult((old) => (old.data === null ? { data: null, error } : old)));
  });
  useEffect(() => {
    const count = latest;
    open();
    return () => {
      count.current++;
    };
  }, [key]);

  return { ...result, refresh, replace };
}
