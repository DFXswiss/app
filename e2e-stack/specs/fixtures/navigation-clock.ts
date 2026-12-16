import type { BrowserContext } from '@playwright/test';

/** The contexts whose clock is installed (once per context: Playwright's clock belongs to the context). */
const clocked = new WeakSet<BrowserContext>();

/**
 * Playwright's clock for every page of `context`, with the real navigation timing kept, as installClock of
 * passkey-open.spec.ts installs it. Playwright 1.56.0 replaces `performance` when the clock is installed, and its
 * `getEntriesByType('navigation')` answers an empty list, so `passkey-opening.ts` would take every load, a reload of the
 * same tab too, for an opening (switch `walletPasskeyOnOpen`), and the tab mark a reload needs is a time on the real
 * performance timeline, which the clock replaces as well. A context script before the clock keeps each document's real
 * navigation entries, real time origin and real `performance.now`, and one after it answers them again; the clock's own
 * timers and `Date` stay fake (docs/test-architecture.md). Installed once per context: a second install would come
 * after that answer. Call it before the first page load of the case.
 */
export async function installNavigationClock(context: BrowserContext): Promise<void> {
  if (clocked.has(context)) return;
  clocked.add(context);
  await context.addInitScript(() => {
    const entries = performance.getEntriesByType('navigation').map((entry) => entry.toJSON() as unknown);
    Object.defineProperty(window, '__e2eNavigation', { value: entries, configurable: true });
    const real = { origin: performance.timeOrigin, now: performance.now.bind(performance) };
    Object.defineProperty(window, '__e2eTimeline', { value: real, configurable: true });
  });
  await context.clock.install();
  await context.addInitScript(() => {
    const kept = window as unknown as {
      __e2eNavigation?: unknown[];
      __e2eTimeline?: { origin: number; now: () => number };
    };
    const saved = kept.__e2eNavigation ?? [];
    const original = performance.getEntriesByType?.bind(performance);
    performance.getEntriesByType = ((type: string) =>
      type === 'navigation' ? saved : original ? original(type) : []) as Performance['getEntriesByType'];
    const real = kept.__e2eTimeline;
    if (real) {
      Object.defineProperty(performance, 'timeOrigin', { get: () => real.origin, configurable: true });
      performance.now = real.now;
    }
  });
}
