import { useEffect, useRef, useState, useSyncExternalStore, type RefObject } from 'react';

// Pull to reload on the passkey wallet home of the installed app (switch walletPullToRefresh, src/config/features/).
// An installed app runs without the browser bar, so it has no reload of its own: pulling the page down at its top and
// letting go past PULL_THRESHOLD starts the same reload as «Reload data» of the settings (passkey-desk.tsx). The gesture
// only starts while the wallet's scroll box (`.dfx-wallet-scroll` of layout.tsx) and every box under the finger are at
// their top, follows the finger with resistance, and stops the browser's own scroll only while it really pulls; an
// upward or sideways move, a second finger or a reload that runs end it.

/** How far the indicator moves before a release reloads, in pixels. */
export const PULL_THRESHOLD = 64;
/** The indicator never moves further than this. */
export const PULL_MAX = 96;
/** The indicator moves this share of the finger's way. */
export const PULL_RESISTANCE = 0.5;
/** A finger that moves less than this is a tap, not a pull. */
export const PULL_SLOP = 8;

const STANDALONE_QUERY = '(display-mode: standalone)';

type StandaloneNavigator = Navigator & { standalone?: boolean };

/** Whether the page runs as an installed app: display mode standalone, or Safari's home screen app on iOS. */
export function isStandaloneDisplay(view: Window = window): boolean {
  if (typeof view.matchMedia === 'function' && view.matchMedia(STANDALONE_QUERY)?.matches) return true;
  return (view.navigator as StandaloneNavigator).standalone === true;
}

function subscribeStandalone(onChange: () => void): () => void {
  const list = typeof window.matchMedia === 'function' ? window.matchMedia(STANDALONE_QUERY) : undefined;
  if (typeof list?.addEventListener !== 'function') return () => undefined;
  list.addEventListener('change', onChange);
  return () => list.removeEventListener('change', onChange);
}

/** isStandaloneDisplay of the page, rendered again when the display mode changes. */
export function useStandaloneDisplay(): boolean {
  return useSyncExternalStore(subscribeStandalone, () => isStandaloneDisplay());
}

/** The offset of the indicator for a finger that moved `distance` pixels down from where it touched. */
export function pullOffset(distance: number): number {
  if (distance <= PULL_SLOP) return 0;
  return Math.min(PULL_MAX, (distance - PULL_SLOP) * PULL_RESISTANCE);
}

/** Whether `scroller` and every box between `target` and the page are scrolled to their top. */
export function atScrollTop(target: EventTarget | null, scroller?: Element | null, doc: Document = document): boolean {
  if ((scroller?.scrollTop ?? 0) > 0) return false;
  if ((doc.scrollingElement?.scrollTop ?? 0) > 0 || (doc.defaultView?.scrollY ?? 0) > 0) return false;
  for (let node = target instanceof Element ? target : null; node; node = node.parentElement) {
    if (node.scrollTop > 0) return false;
  }
  return true;
}

/** The offset of the indicator, kept outside the screen's state so a pull renders only the indicator. */
export interface PullOffset {
  get: () => number;
  subscribe: (onChange: () => void) => () => void;
}

export interface PullStore extends PullOffset {
  set: (value: number) => void;
}

export function createPullStore(): PullStore {
  let value = 0;
  const listeners = new Set<() => void>();
  return {
    get: () => value,
    subscribe: (onChange) => {
      listeners.add(onChange);
      return () => listeners.delete(onChange);
    },
    set: (next) => {
      if (next === value) return;
      value = next;
      listeners.forEach((listener) => listener());
    },
  };
}

/** The current offset of a pull, rendered again on every change. */
export function usePullOffset(pull: PullOffset): number {
  return useSyncExternalStore(pull.subscribe, pull.get);
}

/**
 * Follows pulls on the page while `enabled` and returns the offset of the indicator as a store (0 while nothing is
 * pulled), so only the indicator renders while the finger moves (usePullOffset). A
 * release past PULL_THRESHOLD calls `onReload`, unless `reloading` is true; a pull that starts or moves while
 * `reloading` is ignored. While enabled, the scroll box `scroller` (else the document) keeps its overscroll to itself
 * (`overscroll-behavior-y: contain`), so the browser's own pull (Chrome's reload, the bounce) does not run against it;
 * the earlier value comes back when it is disabled.
 */
export function usePullToRefresh(
  enabled: boolean,
  reloading: boolean,
  onReload: () => void,
  scroller?: RefObject<HTMLElement | null>,
): PullOffset {
  const [pull] = useState(createPullStore);
  const reloadingRef = useRef(reloading);
  reloadingRef.current = reloading;
  const onReloadRef = useRef(onReload);
  onReloadRef.current = onReload;

  useEffect(() => {
    if (!enabled) return;
    const box = scroller?.current ?? document.documentElement;
    // An element without the style reads '' in a browser; a DOM without the property (jsdom) reads undefined, which
    // would be written back as a value of its own.
    const overscroll = box.style.overscrollBehaviorY || '';
    box.style.overscrollBehaviorY = 'contain';
    let start: { x: number; y: number } | undefined;
    let pulling = false;
    const stop = () => {
      start = undefined;
      pulling = false;
      pull.set(0);
    };
    const onStart = (event: TouchEvent) => {
      stop();
      if (reloadingRef.current || event.touches.length !== 1 || !atScrollTop(event.target, box)) return;
      start = { x: event.touches[0].clientX, y: event.touches[0].clientY };
    };
    const onMove = (event: TouchEvent) => {
      if (start === undefined) return;
      if (reloadingRef.current || event.touches.length !== 1) {
        stop();
        return;
      }
      const dx = event.touches[0].clientX - start.x;
      const dy = event.touches[0].clientY - start.y;
      if (!pulling) {
        // Within the slop it is still a tap; the first move past it decides: only a move mainly downwards pulls.
        if (Math.max(Math.abs(dx), Math.abs(dy)) <= PULL_SLOP) return;
        if (dy <= 0 || Math.abs(dx) > Math.abs(dy)) {
          stop();
          return;
        }
        pulling = true;
      }
      // Upwards the page scrolls as always.
      if (dy < 0) {
        stop();
        return;
      }
      if (event.cancelable) event.preventDefault();
      pull.set(pullOffset(dy));
    };
    const onEnd = () => {
      if (start === undefined) return;
      const release = pull.get() >= PULL_THRESHOLD && !reloadingRef.current;
      stop();
      if (release) onReloadRef.current();
    };
    window.addEventListener('touchstart', onStart, { passive: true });
    window.addEventListener('touchmove', onMove, { passive: false });
    window.addEventListener('touchend', onEnd, { passive: true });
    window.addEventListener('touchcancel', stop, { passive: true });
    return () => {
      window.removeEventListener('touchstart', onStart);
      window.removeEventListener('touchmove', onMove);
      window.removeEventListener('touchend', onEnd);
      window.removeEventListener('touchcancel', stop);
      box.style.overscrollBehaviorY = overscroll;
      pull.set(0);
    };
  }, [enabled]);

  return pull;
}
