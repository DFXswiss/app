import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { isRefusal, retriedRead } from '../util/retried-read.util';

// A load of the app start from the DFX API (countries, languages, the info banner) that failed is tried again by
// itself, so an offline start recovers without a manual reload: at once when the browser reports that it is online
// again, and otherwise after each of these delays, then only on the online event. `retry` tries it again by hand at any
// time after a failure. Each failed try, also one by hand or on the online event, uses up one of the delays. A load that
// succeeded runs no more, and one the API refused (401 or 403) is tried again only by hand. The answers are never kept on the device: the service worker answers no API request
// (CONTRIBUTING.md, "Installable app"), and this hook only holds them in memory.
export const RETRY_DELAYS_MS: readonly number[] = [5_000, 15_000, 30_000, 60_000];

export interface RetriedLoad<T> {
  // true once a load succeeded; `value` is its answer
  loaded: boolean;
  value?: T;
  // true from the first failure until a load succeeds or `retry` starts a new one
  failed: boolean;
  // tries again at once, for a button beside the error; it does nothing while a load runs or after one succeeded
  retry: () => void;
}

// The browser's online state, followed through its online and offline events.
function subscribeOnline(listener: () => void): () => void {
  window.addEventListener('online', listener);
  window.addEventListener('offline', listener);
  return () => {
    window.removeEventListener('online', listener);
    window.removeEventListener('offline', listener);
  };
}

function isOnline(): boolean {
  return navigator.onLine !== false;
}

export function useBrowserOnline(): boolean {
  return useSyncExternalStore(subscribeOnline, isOnline, isOnline);
}

// retriedRead (retried-read.util.ts) for a component: a read that failed for a moment is asked again a bounded number
// of times, never after a refusal, and no more once the component is gone.
export function useRetriedRead(): <T>(read: () => Promise<T>) => Promise<T> {
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  return useCallback(<T>(read: () => Promise<T>) => retriedRead(read, { isCurrent: () => mounted.current }), []);
}

// Runs `load` once `start` is true (it stays started when `start` turns false again) and repeats it after a failure as
// described above, until it succeeds or the component unmounts.
export function useRetriedLoad<T>(load: () => Promise<T>, start = true): RetriedLoad<T> {
  const [state, setState] = useState<Omit<RetriedLoad<T>, 'retry'>>({ loaded: false, failed: false });
  const [started, setStarted] = useState(start);
  const loadRef = useRef(load);
  loadRef.current = load;
  // the run function of the current effect; undefined before the start
  const runRef = useRef<() => void>();

  if (start && !started) setStarted(true);

  useEffect(() => {
    if (!started) return;

    let active = true;
    let done = false;
    let running = false;
    let attempt = 0;
    let refused = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    // A try the hook starts by itself (a delay, the online event): never after the API refused the request.
    function rerun(): void {
      if (!refused) run();
    }

    function run(): void {
      if (!active || done || running) return;
      running = true;
      clearTimeout(timer);
      timer = undefined;

      let pending: Promise<T>;
      try {
        pending = loadRef.current();
      } catch (error) {
        pending = Promise.reject(error);
      }

      pending.then(
        (value) => {
          running = false;
          if (!active) return;
          done = true;
          window.removeEventListener('online', rerun);
          setState({ loaded: true, value, failed: false });
        },
        (error: unknown) => {
          running = false;
          if (!active) return;
          setState((current) => (current.failed ? current : { ...current, failed: true }));
          // A request the API refused (401 or 403) is never repeated by itself; `retry` still asks by hand.
          refused = isRefusal(error);
          if (refused) return;
          const delay = RETRY_DELAYS_MS[attempt];
          attempt += 1;
          if (delay !== undefined) timer = setTimeout(rerun, delay);
        },
      );
    }

    runRef.current = run;
    window.addEventListener('online', rerun);
    run();

    return () => {
      active = false;
      clearTimeout(timer);
      window.removeEventListener('online', rerun);
    };
  }, [started]);

  const retry = useCallback(() => {
    // the error goes while the new load runs and comes back when it fails too
    setState((current) => (current.failed ? { ...current, failed: false } : current));
    runRef.current?.();
  }, []);

  return { ...state, retry };
}
