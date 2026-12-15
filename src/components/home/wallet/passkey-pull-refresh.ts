import { useEffect, useRef, useState } from 'react';

// Pull to reload on the passkey wallet home (switch walletPullToRefresh, src/config/features/). An installed app runs
// without the browser bar, so it has no reload button of its own: pulling the page down at its top and letting go past
// PULL_THRESHOLD starts the same reload as «Reload data» of the settings (passkey-desk.tsx). The gesture only starts
// while the page and every scrolled box under the finger are at their top, follows the finger with resistance, and
// stops the browser's own scroll only while it really pulls; an upward move, a second finger or a reload that runs end it.

/** How far the indicator moves before a release reloads, in pixels. */
export const PULL_THRESHOLD = 64;
/** The indicator never moves further than this. */
export const PULL_MAX = 96;
/** The indicator moves this share of the finger's way. */
export const PULL_RESISTANCE = 0.5;
/** A finger that moves less than this is a tap, not a pull. */
export const PULL_SLOP = 8;

type StandaloneNavigator = Navigator & { standalone?: boolean };

/** Whether the page runs as an installed app: display mode standalone, or Safari's home screen app on iOS. */
export function isStandaloneDisplay(view: Window = window): boolean {
  if (typeof view.matchMedia === 'function' && view.matchMedia('(display-mode: standalone)').matches) return true;
  return (view.navigator as StandaloneNavigator).standalone === true;
}

/** The offset of the indicator for a finger that moved `distance` pixels down from where it touched. */
export function pullOffset(distance: number): number {
  if (distance <= PULL_SLOP) return 0;
  return Math.min(PULL_MAX, (distance - PULL_SLOP) * PULL_RESISTANCE);
}

/** Whether the page and every box between `target` and the page are scrolled to their top. */
export function atScrollTop(target: EventTarget | null, doc: Document = document): boolean {
  if ((doc.scrollingElement?.scrollTop ?? 0) > 0 || (doc.defaultView?.scrollY ?? 0) > 0) return false;
  for (let node = target instanceof Element ? target : null; node; node = node.parentElement) {
    if (node.scrollTop > 0) return false;
  }
  return true;
}

/**
 * Follows pulls on the page while `enabled` and returns the offset of the indicator (0 while nothing is pulled). A
 * release past PULL_THRESHOLD calls `onReload`, unless `reloading` is true; a pull that starts while `reloading` is
 * ignored. While enabled, the page keeps its overscroll to itself (`overscroll-behavior-y: contain`), so the browser's
 * own pull (Chrome's reload, the bounce) does not run against it.
 */
export function usePullToRefresh(enabled: boolean, reloading: boolean, onReload: () => void): number {
  const [offset, setOffset] = useState(0);
  const reloadingRef = useRef(reloading);
  reloadingRef.current = reloading;
  const onReloadRef = useRef(onReload);
  onReloadRef.current = onReload;

  useEffect(() => {
    if (!enabled) return;
    const root = document.documentElement;
    const overscroll = root.style.overscrollBehaviorY;
    root.style.overscrollBehaviorY = 'contain';
    let startY: number | undefined;
    let current = 0;
    const show = (value: number) => {
      if (value === current) return;
      current = value;
      setOffset(value);
    };
    const stop = () => {
      startY = undefined;
      show(0);
    };
    const onStart = (event: TouchEvent) => {
      stop();
      if (reloadingRef.current || event.touches.length !== 1 || !atScrollTop(event.target)) return;
      startY = event.touches[0].clientY;
    };
    const onMove = (event: TouchEvent) => {
      if (startY === undefined) return;
      const distance = event.touches[0].clientY - startY;
      // Upwards the page scrolls as always.
      if (reloadingRef.current || event.touches.length !== 1 || distance < 0) {
        stop();
        return;
      }
      const next = pullOffset(distance);
      if (next > 0 && event.cancelable) event.preventDefault();
      show(next);
    };
    const onEnd = () => {
      if (startY === undefined) return;
      const release = current >= PULL_THRESHOLD && !reloadingRef.current;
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
      root.style.overscrollBehaviorY = overscroll;
      setOffset(0);
    };
  }, [enabled]);

  return offset;
}
