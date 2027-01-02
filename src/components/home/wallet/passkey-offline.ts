import type { WalletPortfolioHolding } from '@dfx.swiss/react';
import { useSyncExternalStore } from 'react';
import { FeatureFlags } from '../../../config/feature-flags';
import type { PasskeyBitcoinHistoryRow, PasskeyBitcoinNetwork, ShownHistoryRow } from './passkey-bitcoin';
import type { ShownHolding } from './passkey-portfolio';
import type { WalletCurrency } from './passkey-price';
import type { PasskeyTx } from './passkey-wallet-history';
import { getOpenPasskey, subscribeOpenPasskey, type OpenPasskey } from './passkey-session';

// Offline view of the passkey wallet (switch `walletOfflineView`, owner decision of 2026-12-12: "auch ohne internet soll
// der letzte stand angezeigt werden, es muss aber sowas stehen wie: zuletzt synchronisiert am ..."). wallet-api stays
// the only source of the wallet's data: this is a display copy of the last state the desk showed from wallet-api's
// answers, read-only, never merged, replaced after every successful sync. Nothing can be changed or sent with it.
//
// What a display copy holds, and nothing else: the wallet-api account id it belongs to, the time of the sync, the shown
// currency and network, the total and its test-value mark, the holdings of the asset list as its rows read them (per
// asset its key, symbol, name, decimals, balance, value and state; nothing about its networks), the mark that wallet-api
// named no holdings (also where its asset list is off: no amount of an account stands in), and the rows of the history
// list the desk showed, with the mark that wallet-api cut the list: the Bitcoin history (confirmation, time, amount,
// direction) while that list shows, or the merged history of wallet-api (switch `walletBusinessHistory`) as its rows
// read on the screen (icon kind, title, ownTitle flag, date, amounts, direction, state labels and on-chain mark) while
// that list shows, never both. No txid and no history entry id, since the offline view opens no transaction. No key, no
// words, no session token, no address, nothing the user typed.
//
// It lives in this tab's memory while the wallet is open, and passkey-reload.ts keeps one copy on the device for the
// open wallet only, beside the reload entry (`wallet-display-cache` / `current` in the IndexedDB store `dfx-wallet`),
// while switches `walletReload` and `walletOfflineView` are on; every removal of the reload entry removes it too.
// Version 2 names the history list (`list`). A merged row records in `ownTitle` whether its title names its kind.
// Rows kept before that flag show their stored title.
// A copy written before `holdings` has the rows of its asset list per network (`assets`). Those are never shown and
// never summed here: the offline view says that the assets are not available and keeps the rest of the copy, until the
// next sync replaces it.
// Version 3 has the total of the Bitcoin account only while that account is all of the asset (no Lightning, no other chain
// of its test asset). A version 2 copy does not say whether it was, so `shownDisplay` shows no such total of it.
// A copy of either version may still hold the amount of the Bitcoin account (`bitcoin`), which earlier apps kept where
// the asset list was off. It is never shown either, by the field and not by the version, so the version stays.
export const DISPLAY_VERSION = 3;
// The earlier version that is still read, for what it has by asset, its history and its time.
const EARLIER_VERSION = 2;

// A history row as the list shows it: direction, date from its time, amount and the pending mark, and for a row of a sale
// the currency and the quoted proceeds it shows (never the payout account).
export type DisplayHistoryRow = Pick<ShownHistoryRow, 'confirmed' | 'time' | 'netAmount' | 'direction' | 'sale'>;

// A row of the merged history as its list shows it, without the entry id (txid) or the opaque history id (historyId)
// that open its page.
export type DisplayBusinessRow = Omit<PasskeyTx, 'txid' | 'historyId'>;

export type WalletDisplayHistory =
  | { list: 'bitcoin'; rows: DisplayHistoryRow[]; truncated: boolean }
  | { list: 'merged'; rows: DisplayBusinessRow[]; truncated: boolean };

// The history list the desk shows now, as PasskeyBusinessHistory reports it for the session `token`: the Bitcoin
// history (its fallback), the merged history with the rows it shows, or none (its error).
export type ShownHistoryList =
  | { token?: string; list: 'bitcoin' }
  | { token?: string; list: 'merged'; rows: DisplayBusinessRow[]; truncated: boolean }
  | { token?: string; list: 'none' };

export interface WalletDisplay {
  v: typeof DISPLAY_VERSION | typeof EARLIER_VERSION;
  accountId: string;
  // When the desk last loaded the wallet from wallet-api (ms since the epoch).
  syncedAt: number;
  currency: WalletCurrency;
  network: PasskeyBitcoinNetwork;
  total?: number;
  testValue?: boolean;
  // The asset list (portfolio and registry on).
  holdings?: ShownHolding[];
  // Set where the desk said that the assets are not available: wallet-api's portfolio named no holdings, or its asset
  // list is off (portfolio off or no registry).
  holdingsMissing?: boolean;
  // Only in a copy of an earlier app: that its asset list was per network is all that is read of it.
  assets?: unknown[];
  // Only in a copy of an earlier app: that it had a row of the Bitcoin account is all that is read of it.
  bitcoin?: unknown;
  history?: WalletDisplayHistory;
}

export const LAST_SYNCED = 'Last synchronized on {{date}}';
export const OFFLINE_HINT = 'You are offline. Sending, receiving and changes need a connection.';

// The history rows as the list shows them, without anything else wallet-api answered.
export function displayHistoryRows(rows: PasskeyBitcoinHistoryRow[]): DisplayHistoryRow[] {
  return rows.map(({ confirmed, time, netAmount, direction, sale }) => ({
    confirmed,
    time,
    netAmount,
    direction,
    ...(sale && { sale: { currency: sale.currency, amount: sale.amount } }),
  }));
}

// The rows of the merged history as its list shows them, without the entry id and without empty fields. The pending
// label only of a pending row: the list shows it nowhere else.
export function displayBusinessRows(rows: PasskeyTx[]): DisplayBusinessRow[] {
  return rows.map(
    ({ type, title, ownTitle, date, amount, direction, fiatValue, pending, pendingLabel, statusLabel, onchain }) => ({
      type,
      title,
      ownTitle: ownTitle === true,
      date,
      amount,
      direction,
      fiatValue,
      ...(pending !== undefined && { pending }),
      ...(pending === true && pendingLabel !== undefined && { pendingLabel }),
      ...(statusLabel !== undefined && { statusLabel }),
      // The chain icon of a transaction on the blockchain, offline as online (switch walletOnchainIcon).
      ...(onchain === true && { onchain }),
    }),
  );
}

// The holdings as the rows of the asset list read them, without their networks and the rest of wallet-api's records.
export function displayHoldings(holdings: WalletPortfolioHolding[]): ShownHolding[] {
  return holdings.map(({ asset, symbol, name, decimals, balance, value, state }) => ({
    asset,
    symbol,
    name,
    decimals,
    balance,
    value,
    state,
  }));
}

// Structural check of what the device store hands back: an entry of another shape or version is not shown.
export function isWalletDisplay(value: unknown): value is WalletDisplay {
  const display = value as Partial<WalletDisplay> | undefined;
  return Boolean(
    display &&
    (display.v === DISPLAY_VERSION || display.v === EARLIER_VERSION) &&
    typeof display.accountId === 'string' &&
    display.accountId !== '' &&
    typeof display.syncedAt === 'number' &&
    typeof display.currency === 'string' &&
    typeof display.network === 'string' &&
    (display.holdings === undefined || Array.isArray(display.holdings)) &&
    (display.assets === undefined || Array.isArray(display.assets)) &&
    (display.history === undefined ||
      ((display.history.list === 'bitcoin' || display.history.list === 'merged') &&
        Array.isArray(display.history.rows))),
  );
}

// What the offline view may show of a copy: of none the Bitcoin row an earlier app kept (the list says instead that the
// assets are not available), and of a version 2 copy the total only beside an asset list or its failure, where it is the
// portfolio's; any other total of that version may be the balance of one network of the asset.
export function shownDisplay(display: WalletDisplay): WalletDisplay {
  const { bitcoin, total, testValue, ...kept } = display;
  const listed = Boolean(kept.holdings ?? kept.holdingsMissing ?? kept.assets);
  return {
    ...kept,
    ...((listed || display.v === DISPLAY_VERSION) && { total, testValue }),
    ...(!listed && bitcoin !== undefined && { holdingsMissing: true }),
  };
}

// "8 Dec 2026, 09:30" in the app's locale.
export function formatSyncedTime(syncedAt: number, locale: string): string {
  return new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(syncedAt));
}

// The messages a browser gives a request that got no answer (fetch rejects with a TypeError): Chromium, Firefox, Safari.
const NETWORK_FAILURE =
  /^(Failed to fetch|NetworkError when attempting to fetch resource\.|Load failed|Network request failed)$/;
// The statuses of a request that got no answer from wallet-api itself: no HTTP answer at all (0: the wallet client,
// DfxHttpClient of @dfx.swiss/core, turns a fetch that rejects into `ApiException(0, 'Network error: …')`, so the
// browser's own error never reaches the caller), a timeout, or a gateway without an answer.
const NO_ANSWER_STATUS = [0, 408, 502, 503, 504];

// wallet-api could not be reached: the request failed in the network, timed out or a gateway had no answer from it.
// Any other error (a refusal of wallet-api, a check of this device such as a receive-address mismatch) is not.
export function unreachableError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const { statusCode, name, message } = error as { statusCode?: unknown; name?: unknown; message?: unknown };
  if (typeof statusCode === 'number') return NO_ANSWER_STATUS.includes(statusCode);
  if (name === 'AbortError' || name === 'TimeoutError') return true;
  return typeof message === 'string' && NETWORK_FAILURE.test(message);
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

export function isOnline(): boolean {
  return navigator.onLine !== false;
}

export function useOnline(): boolean {
  return useSyncExternalStore(subscribeOnline, isOnline, isOnline);
}

// The display copy in this tab's memory: of the open session (`token`), or the one a restore found on the device while
// wallet-api could not be reached (no session is open; `entry` is the token of the reload entry it was read from, kept
// in memory only, so its lock removes only that entry, and `end` is when that entry ends, the value of its reload
// marker, so its lock clears the marker at once).
export type ShownDisplay =
  | { token: string; entry?: undefined; end?: undefined; display: WalletDisplay }
  | { token?: undefined; entry: string; end: number; display: WalletDisplay };

let shown: ShownDisplay | undefined;
const listeners = new Set<() => void>();

function publish(next: ShownDisplay | undefined): void {
  shown = next;
  listeners.forEach((listener) => listener());
}

export function getWalletDisplay(): ShownDisplay | undefined {
  return shown;
}

export function subscribeWalletDisplay(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useWalletDisplay(): ShownDisplay | undefined {
  return useSyncExternalStore(subscribeWalletDisplay, getWalletDisplay, getWalletDisplay);
}

// The desk's state after a successful sync of the open session; while the switch is off nothing is kept.
export function showWalletDisplay(next: ShownDisplay): void {
  if (!FeatureFlags.walletOfflineView) return;
  publish(next);
}

// Drops the copy in memory: a lock, a sign-out, another session, the end of the reload entry.
export function dropWalletDisplay(): void {
  if (shown !== undefined) publish(undefined);
}

// A copy of a session that is no longer the open one goes: a lock (no session) and another session (account switch).
// The copy a restore found while no session is open stays until a session opens or the entry is removed.
function followOpenPasskey(open: OpenPasskey | undefined): void {
  if (shown === undefined) return;
  if (shown.token === undefined ? open !== undefined : open?.token !== shown.token) publish(undefined);
}

let unsubscribe: (() => void) | undefined;

export function installWalletDisplay(): () => void {
  if (unsubscribe) return unsubscribe;
  const stop = subscribeOpenPasskey(() => followOpenPasskey(getOpenPasskey()));
  unsubscribe = () => {
    stop();
    unsubscribe = undefined;
  };
  return unsubscribe;
}

installWalletDisplay();

declare global {
  interface Window {
    __dfxShowWalletDisplay?: (next: ShownDisplay) => void;
  }
}

// The handbook shot of /wallet/new with a kept wallet's offline view shows that copy through this hook, without
// driving a reload while wallet-api cannot be reached (e2e/passkey-new-entry.spec.ts); the switch walletOfflineView
// still decides, as for every copy.
export function installHandbookDisplayHook(target: Window | undefined, env: string | undefined): void {
  if (env === 'production' || target === undefined) return;
  // NODE_ENV is inlined. A production bundle drops the assignment and the property name.
  if (process.env.NODE_ENV === 'production') return;
  target.__dfxShowWalletDisplay = showWalletDisplay;
}

installHandbookDisplayHook(window, process.env.NODE_ENV);
