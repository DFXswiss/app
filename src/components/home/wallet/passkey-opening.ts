// Whether this load of the app is a reload of the same tab that held the open passkey wallet, or an opening (switch
// `walletPasskeyOnOpen`, owner order of 2026-12-15: every opening of the app or the website asks for the passkey, also
// when the wallet was closed a minute ago; a reload of the same, still open tab keeps it as `walletReload` does).
//
// The browser does not tell a reload from a reopened tab in one value: a tab or a session the browser restores, or a
// duplicated tab, may report a navigation of type `reload`, and sessionStorage is copied into a duplicated tab and
// restored with a tab. A load therefore counts as the reload of the tab that held the wallet only when all three hold;
// anything else is an opening, and the stricter rule (the passkey) wins:
// - the navigation timing of this document says `reload`;
// - the previous document of this tab was of this origin and was unloaded right before this one (`unloadEventEnd` of
//   the navigation timing is above 0; a new, duplicated or restored tab has no previous document and reports 0);
// - this tab wrote its mark at the `pagehide` of exactly the document this navigation replaced, while it held the open
//   wallet (or the password step or offline view of a kept entry): the time of the mark lies inside this navigation,
//   between its start (`performance.timeOrigin`) and the end of the unload of the document it replaced
//   (`timeOrigin + unloadEventEnd`), within MARK_TOLERANCE_MS. A mark written before this navigation started (a tab
//   that left, came back with Back and was reloaded before the app's script ran and took the mark) is an opening. The
//   mark is read and removed when the app starts, and a tab duplicated or restored later finds none.
// The mark holds the time of that `pagehide` on the browser's performance timeline and the end of the kept entry the
// tab held (the value of the reload marker), nothing else (CONTRIBUTING.md, "The device never stores wallet data",
// item 4). A reload opens only that entry: an entry another tab kept since is no entry of this tab.
import { FEATURE_ENVIRONMENT, FeatureFlags } from '../../../config/feature-flags';

export const RELOAD_TAB_MARK = 'dfx.wallet.reload.tab.v1';

declare global {
  interface Window {
    __dfxWalletPasskeyOnOpenOff?: boolean;
  }
}

// Whether the switch `walletPasskeyOnOpen` is on. `window.__dfxWalletPasskeyOnOpenOff` switches it off at runtime, never
// on: it is read only in a development build and in a build of the test switch set (test.json), which no deploy builds,
// so a full-stack case can run the app as a build with the switch off has it.
export function passkeyOnOpen(
  nodeEnv: string | undefined = process.env.NODE_ENV,
  environment: string = FEATURE_ENVIRONMENT,
): boolean {
  if (!FeatureFlags.walletPasskeyOnOpen) return false;
  const overridable = nodeEnv !== 'production' || environment === 'test';
  return !(overridable && window.__dfxWalletPasskeyOnOpenOff === true);
}
// How far the time of the mark may lie outside the navigation that replaced the document which wrote it. Both times come
// from the browser's performance timeline (`performance.timeOrigin` + `performance.now()` at the `pagehide`, and the
// time origin and unload timing of the next document); measured in Chromium 141 (Playwright 1.56.0, plain pages, two
// runs of 20 reloads): the mark lay 2.3 to 6.5 ms after the start of the navigation and at most 0.1 ms after the end of the
// unload, while a mark of an earlier document (leave, Back, reload at once) lay 20 ms and more before the start.
export const MARK_TOLERANCE_MS = 2;

type NavigationOfLoad = { type?: string; unloadEventEnd?: number } | undefined;

// A time on the browser's performance timeline (milliseconds since the epoch): the time origin of this document plus
// `elapsed` (`performance.now()` when absent); undefined where the browser has none.
function timeline(elapsed?: number): number | undefined {
  try {
    const at = performance.timeOrigin + (elapsed ?? performance.now());
    return Number.isFinite(at) && at > 0 ? at : undefined;
  } catch {
    return undefined;
  }
}

// What the navigation timing of this document says, or nothing where the browser has none.
function navigationOfThisLoad(): NavigationOfLoad {
  try {
    return performance.getEntriesByType('navigation')[0] as NavigationOfLoad;
  } catch {
    return undefined;
  }
}

// Reads and removes the mark of this tab; an unreadable store counts as no mark.
function takeTabMark(): string | null {
  try {
    const mark = window.sessionStorage.getItem(RELOAD_TAB_MARK);
    window.sessionStorage.removeItem(RELOAD_TAB_MARK);
    return mark;
  } catch {
    return null;
  }
}

const MARK_PATTERN = /^(\d+(?:\.\d{1,3})?):(\d+)$/;

// The end of the kept entry this load reloads, when a load with this navigation timing, this mark and this time origin
// (`performance.timeOrigin` of this document) is a reload of the tab that held the wallet; undefined for an opening.
export function reloadedEntryOf(
  navigation: NavigationOfLoad,
  mark: string | null,
  timeOrigin: number | undefined,
): number | undefined {
  const unloadEnd = navigation?.unloadEventEnd ?? 0;
  if (navigation?.type !== 'reload' || !(unloadEnd > 0) || timeOrigin === undefined) return undefined;
  const parts = mark === null ? null : MARK_PATTERN.exec(mark);
  if (!parts) return undefined;
  const at = Number(parts[1]);
  const written = at >= timeOrigin - MARK_TOLERANCE_MS && at <= timeOrigin + unloadEnd + MARK_TOLERANCE_MS;
  return written ? Number(parts[2]) : undefined;
}

// The answer for this document, decided once, at the first call (the start of the app, installReloadPersistence): the
// mark is taken then. `null` stands for an opening and stays decided; only `undefined` means "not decided yet", so a later
// call never reads the navigation timing or takes a mark again.
let decided: number | null | undefined;

// The end of the kept entry this document may open without the passkey: only after a reload of the tab that held it.
export function reloadedEntry(): number | undefined {
  if (decided === undefined) decided = reloadedEntryOf(navigationOfThisLoad(), takeTabMark(), timeline(0)) ?? null;
  return decided ?? undefined;
}

// From now on this document counts as an opening (it went into the back/forward cache: its return is an opening).
export function forgetReloadedEntry(): void {
  decided = null;
}

// Writes the mark of this tab at its `pagehide` while it holds the kept entry that ends at `end`, with the time `at` on
// the performance timeline. A failing store, or a browser without that timeline, writes nothing, so the next load asks
// for the passkey.
export function markOpenTab(end: number, at = timeline()): void {
  if (at === undefined) return;
  try {
    window.sessionStorage.setItem(RELOAD_TAB_MARK, `${at.toFixed(3)}:${end}`);
  } catch {
    void 0;
  }
}

// Removes the mark of this tab (a `pagehide` while the tab holds no kept entry, or into the back/forward cache).
export function clearOpenTabMark(): void {
  try {
    window.sessionStorage.removeItem(RELOAD_TAB_MARK);
  } catch {
    void 0;
  }
}

// The name of the Web Lock a tab holds while it holds the wallet (`TabLock` of @dfx.swiss/wallet under its default
// name, which passkey-guard.ts claims).
export const WALLET_TAB_LOCK = 'dfx-wallet';

type LockQuery = () => Promise<{ held?: { name?: string }[] }>;

// Whether a tab of this browser holds the wallet now (the Web Lock of the wallet is held). Without Web Locks, or when
// the browser does not answer, no tab counts as holding it: an opening then removes the kept entry, which ends the
// session of a tab that may still hold the wallet in such a browser (the stricter rule wins).
export async function walletHeldByATab(): Promise<boolean> {
  try {
    const query = (navigator as { locks?: { query?: LockQuery } }).locks?.query;
    if (typeof query !== 'function') return false;
    const { held } = await query.call((navigator as { locks?: unknown }).locks);
    return (held ?? []).some((lock) => lock.name === WALLET_TAB_LOCK);
  } catch {
    return false;
  }
}
