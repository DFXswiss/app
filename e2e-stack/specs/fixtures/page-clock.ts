import type { BrowserContext } from '@playwright/test';

/** The contexts whose clock is installed (once per context: Playwright's clock belongs to the context). */
const clocked = new WeakSet<BrowserContext>();

/**
 * Playwright's clock for every page of `context`, so a case can run time forward (the delay of Invariant B, the idle
 * limit of a reload); time flows as usual otherwise. Playwright 1.56.0 replaces `performance` when the clock is
 * installed, and its `getEntriesByType('navigation')` answers an empty list, so `passkey-opening.ts` would take every
 * load for an opening while `walletPasskeyOnOpen` is on (probed in the work VM, docs/test-architecture.md). The tab mark
 * is a time on the real performance timeline, which the clock replaces as well (after `runFor` its fake time is minutes
 * ahead). A context script before the clock keeps each document's real navigation entries, real time origin and real
 * `performance.now`, and one after it answers them again; the clock's own timers and `Date` stay fake (probed: a reload
 * keeps its mark inside the navigation, also after `runFor('02:01')`, and a two-minute timer still runs forward). No
 * source file of the app under `src/` but passkey-opening.ts reads the time origin or `performance.now`. Installed once
 * per context, before a page of the context that it must affect loads (pages loaded before keep the real clock); a
 * second install would come after that answer.
 */
export async function installClock(context: BrowserContext): Promise<void> {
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
