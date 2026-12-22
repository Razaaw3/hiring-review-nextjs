import { useEffect, useEffectEvent } from "react";

/** While `active`, run `work` again and again with a pause of `delay` ms after each run. Stops when the page closes. */
export function usePoll(work: () => unknown, delay: number, active: boolean) {
  const run = useEffectEvent(work);
  useEffect(() => {
    if (!active) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const next = () => {
      timer = setTimeout(async () => {
        try {
          await run();
        } catch {
          // a missed update is tried again after the next pause
        }
        if (!stopped) next();
      }, delay);
    };
    next();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [delay, active]);
}
