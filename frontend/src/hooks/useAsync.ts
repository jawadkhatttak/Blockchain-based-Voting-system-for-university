import { useCallback, useEffect, useRef, useState, type DependencyList } from "react";

export interface AsyncState<T> {
  data: T | undefined;
  error: unknown;
  loading: boolean;
  reload: () => void;
}

/**
 * Runs `fn` on mount and whenever `deps` change; ignores results from stale runs.
 * With `refreshMs`, re-runs in the background on an interval (keeping the previous data).
 */
export function useAsync<T>(fn: () => Promise<T>, deps: DependencyList, refreshMs?: number): AsyncState<T> {
  const [data, setData] = useState<T>();
  const [error, setError] = useState<unknown>(null);
  const [loading, setLoading] = useState(true);
  const [tick, setTick] = useState(0);
  const run = useRef(0);

  useEffect(() => {
    const id = ++run.current;
    setLoading(true);
    fn().then(
      (v) => {
        if (id !== run.current) return;
        setData(v);
        setError(null);
        setLoading(false);
      },
      (e) => {
        if (id !== run.current) return;
        setError(e);
        setLoading(false);
      }
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tick]);

  useEffect(() => {
    if (!refreshMs) return;
    const t = window.setInterval(() => setTick((n) => n + 1), refreshMs);
    return () => clearInterval(t);
  }, [refreshMs]);

  const reload = useCallback(() => setTick((n) => n + 1), []);
  return { data, error, loading: loading && data === undefined, reload };
}
