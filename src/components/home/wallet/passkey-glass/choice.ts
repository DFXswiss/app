import { createContext, useMemo, useSyncExternalStore } from 'react';

const key = 'dfx.wallet.glass';

function readChoice(): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

interface GlassChoice {
  checked: boolean;
  effect: boolean;
  available: boolean;
  toggle: () => void;
}

export const GlassChoiceContext = createContext<GlassChoice | null>(null);

function glassDisplay() {
  const transparency = window.matchMedia?.('(prefers-reduced-transparency: reduce)');
  const contrast = window.matchMedia?.('(prefers-contrast: more)');
  const forced = window.matchMedia?.('(forced-colors: active)');
  const motion = window.matchMedia?.('(prefers-reduced-motion: reduce)');
  const supported =
    window.CSS?.supports?.('backdrop-filter: blur(1px)') ||
    window.CSS?.supports?.('-webkit-backdrop-filter: blur(1px)');
  const preferences = [transparency, contrast, forced];
  let timer: number | undefined;
  let notify: () => void;

  function read(): GlassChoice {
    const choice = readChoice();
    const available = Boolean(supported && !forced?.matches);
    const checked =
      available && (choice === 'on' || (choice !== 'off' && !transparency?.matches && !contrast?.matches));
    return { checked, effect: checked, available, toggle };
  }

  let state = read();
  function sync() {
    window.clearTimeout(timer);
    state = read();
    notify();
  }
  function storage(event: StorageEvent) {
    if (event.key === key || event.key === null) sync();
  }
  function toggle() {
    window.clearTimeout(timer);
    const checked = !state.checked;
    try {
      localStorage.setItem(key, checked ? 'on' : 'off');
    } catch {
      // The control still works for this visit when the browser refuses the write.
    }
    const lift = checked && !motion?.matches;
    state = { ...state, checked, effect: checked && !lift };
    notify();
    // B5: 200 ms travel, 80 ms hold and 250 ms landing. Off takes effect before the return trip.
    if (lift) {
      timer = window.setTimeout(() => {
        state = { ...state, effect: true };
        notify();
      }, 530);
    }
  }

  function subscribe(listener: () => void) {
    notify = listener;
    preferences.forEach((query) => query?.addEventListener?.('change', sync));
    window.addEventListener('storage', storage);
    window.addEventListener('pageshow', sync);
    return () => {
      window.clearTimeout(timer);
      preferences.forEach((query) => query?.removeEventListener?.('change', sync));
      window.removeEventListener('storage', storage);
      window.removeEventListener('pageshow', sync);
    };
  }
  return { subscribe, snapshot: () => state };
}

const inactive = { subscribe: () => () => undefined, snapshot: () => null };

export function useGlassChoice(active: boolean): GlassChoice | null {
  const display = useMemo(() => (active ? glassDisplay() : inactive), [active]);
  return useSyncExternalStore<GlassChoice | null>(display.subscribe, display.snapshot);
}
