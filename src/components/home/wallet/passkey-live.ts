import { useWalletApi } from '@dfx.swiss/react';
import { useEffect, useRef, useSyncExternalStore } from 'react';
import { FeatureFlags } from '../../../config/feature-flags';
import { openWalletEventStream, WalletStreamRefused } from '../../../util/wallet-event-stream';
import { isWalletFeatureEnabled } from './passkey-wallet-features';

// Live updates of the open passkey wallet (switch walletLiveUpdates, src/config/features/). wallet-api pushes an event
// whenever the data of the session changes (GET /v1/wallet/events, its feature liveUpdates): a payment in the mempool,
// a confirmation, a replacement, a dropped payment, a new entry of the DFX account history, the state of an outgoing
// payment. Each of these raises the live version below, and every screen of the open wallet that shows wallet-api data
// (the desk with its account, outgoing payments, history and portfolio, and the transaction pages) loads its data again
// in the background when it changes, keeping what it shows until the answer is in. The event `assets`, a new price or
// history of assets, loads only the page of such an asset (publishAssetChange below).
//
// An event names what changed (`{"kinds":["spark"]}`). The kind `spark` (the Spark wallet: an incoming transfer, the
// balance, a payment, a send, an invoice, a comparison with the Spark network) does not raise the live version: it tells
// the listeners of subscribeSparkEvents at once, without the debounce, and they read only the Spark data
// (passkey-spark-live.ts). Every other kind raises the live version. `ready`, and a `changed` whose kinds cannot be read,
// do both. Waystone follows a version of its own (useWaystoneVersion), which a kind that never concerns it does not raise.
//
// The stream runs while the wallet is open, and on the pages outside the wallet that follow a submitted payment
// (passkey-payment-status.ts), while the tab is visible: a hidden tab closes it, a visible one opens it again
// and loads once. Each `ready` (the first event of every stream, also after a reconnect) loads once, so nothing missed
// while the stream was down stays unseen. A stream that lived longer than 30 s and ends is opened again at once; any
// other that ends or fails after 1 s, 2 s, 4 s ... up to 30 s, with jitter. 45 s without a byte (wallet-api
// sends a heartbeat every 15 s) count as a dead stream. Only while the stream is down does the wallet load every 60 s:
// a safety net that no page depends on (the reconnect delivers what was missed), and news it finds before an event did
// is logged as a defect of the event path (noteNews).
// The page of an asset takes no part in that load (usePushedVersion below): it loads with the events, with `ready` after
// a reconnect, on focus and when the tab shows or is online again, and says while the stream is down that live updates
// are interrupted (useLiveInterrupted).
// 401 (the session ended) and 403 (wallet-api has the feature off) end the stream for this session. After a 401 the
// screens load once, so their own reads find the end of the session at once and not with the next focus. Where
// wallet-api's config says that it does not offer liveUpdates there is no stream and no poll; a config that cannot be
// read opens the stream all the same and is read again. With the switch on, the wallet also loads when the window gets
// the focus and when the tab becomes visible. While the browser is offline nothing of this runs (the offline view sends
// nothing): the `offline` event closes the stream and stops the poll, no retry or load starts, and the `online` event
// opens the stream again with its first delay and loads once.

export const LIVE_DEBOUNCE_MS = 250;
export const LIVE_HEARTBEAT_TIMEOUT_MS = 45_000;
export const LIVE_FALLBACK_POLL_MS = 60_000;
export const LIVE_BACKOFF_MIN_MS = 1_000;
export const LIVE_BACKOFF_MAX_MS = 30_000;
export const LIVE_STABLE_MS = 30_000;
// A stream wallet-api ends at its age limit is open again within about a second: only a longer gap is an interruption.
export const LIVE_INTERRUPTED_AFTER_MS = 3_000;

let liveVersion = 0;
// How many of these versions only the 60 s load raised.
let pollLoads = 0;
const liveListeners = new Set<() => void>();

/** Raised by every (debounced) refresh of the open wallet; screens load their data again when it changes. */
export function getLiveVersion(): number {
  return liveVersion;
}

export function subscribeLiveVersion(listener: () => void): () => void {
  liveListeners.add(listener);
  return () => {
    liveListeners.delete(listener);
  };
}

// Whether the current live version comes from the safety poll alone.
let livePolled = false;
// The live version the safety poll raised alone (no event, no `ready`, no focus stood behind it), if the newest is one.
let safetyVersion: number | undefined;

// Counts the live versions that may concern Waystone.
let waystoneVersion = 0;
// Whether an event of wallet-api asked for the newest of them, not only the focus, the return of the tab or the poll.
let waystonePushed = false;

/**
 * Raises the live version at once: every screen of the open wallet loads its data again, Waystone only where the refresh
 * may concern it (`waystone`). `polled`: only the safety poll, the 60 s load, asked for it (the stream is down): the
 * screens of `usePushedVersion` leave it out, and a change a screen finds with it is one the event path did not deliver.
 * `pushed`: an event that may concern Waystone is among what asked for it.
 */
export function publishLiveVersion(polled = false, waystone = true, pushed = !polled): void {
  livePolled = polled;
  liveVersion += 1;
  safetyVersion = polled ? liveVersion : undefined;
  if (waystone) {
    waystoneVersion += 1;
    waystonePushed = pushed;
  }
  if (polled) pollLoads += 1;
  liveListeners.forEach((listener) => listener());
}

/** Raised as the live version, except by events whose kinds all never concern Waystone (KINDS_WITHOUT_WAYSTONE). */
export function getWaystoneVersion(): number {
  return waystoneVersion;
}

/**
 * A screen read its data again for the live version `version` and found it changed. When only the safety poll raised
 * that version, the change is an event the event path lost, and it is logged as that defect (CONTRIBUTING.md, hard rule
 * on events, point 6). `what` names the kind of data, never a value of the wallet. For a screen that compares the data
 * itself; noteNews below does the comparison too.
 */
export function noteLiveChange(version: number, what: string): void {
  if (safetyVersion !== version) return;
  console.error(`The safety poll of the open wallet found a change its event stream did not deliver: ${what}.`);
}

/** Whether the current live version comes from the safety poll alone: news a load finds then was announced by no event. */
export function liveVersionPolled(): boolean {
  return livePolled;
}

/** Whether an event of wallet-api raised the current Waystone version (WAYSTONE_CALL_BUDGET, util/waystone-wallet.ts). */
export function waystoneVersionPushed(): boolean {
  return waystonePushed;
}

export const LOST_LIVE_EVENT =
  'Defect of the live event path: the safety poll found a change of the wallet that no event had announced.';

/**
 * Notes what a load says (`news`, compared with the load before in `seen`). News found by the safety poll is logged as a
 * defect of the event path (CONTRIBUTING.md, hard rule, point 6), without any data of the wallet.
 */
export function noteNews(seen: { current: string | undefined }, news: string, polled: boolean): void {
  if (polled && seen.current !== undefined && seen.current !== news) console.error(LOST_LIVE_EVENT);
  seen.current = news;
}

// What the screens show of the state of a payment (saleOutgoingTitle and titleOf of passkey-outgoing.tsx): its status,
// its cancellation with its state, and the versions of a payment that was sped up. Not `cancellable` and `speedUp`: they
// say what the visitor may ask for and can change without a change of the payment.
const PAYMENT_NEWS = [
  'txid',
  'status',
  'cancellation',
  'state',
  'currentTxid',
  'replacesTxid',
  'replacementKind',
  'parentTxid',
];

/** What wallet-api's row of a payment says that its events announce: its status, its cancellation, its versions. */
export function paymentNews(payment: object): string {
  return JSON.stringify(payment, PAYMENT_NEWS);
}

/** What wallet-api's account answer says that its events announce: the balance, the chain rows and the payments. */
export function accountNews(answer: object): string {
  return JSON.stringify(answer, [
    'balance',
    'confirmed',
    'unconfirmed',
    'total',
    'history',
    'outgoing',
    'unresolvedPayment',
    'height',
    ...PAYMENT_NEWS,
  ]);
}

/** The live version, for a screen that loads its data again when it changes. */
export function useLiveVersion(): number {
  return useSyncExternalStore(subscribeLiveVersion, getLiveVersion, getLiveVersion);
}

/** The version Waystone follows: each of its account reads counts against a limit of wallet-api. */
export function useWaystoneVersion(): number {
  return useSyncExternalStore(subscribeLiveVersion, getWaystoneVersion, getWaystoneVersion);
}

// Whether the open session has an event stream that brings its changes: true from the start of a stream wallet-api
// offers, also while it is opened again (the safety poll loads then), false once the session has none (not offered,
// refused with 401 or 403, switched off, or the wallet closed).
let streamRuns = false;
const streamRunsListeners = new Set<() => void>();

function setStreamRuns(runs: boolean): void {
  if (streamRuns === runs) return;
  streamRuns = runs;
  streamRunsListeners.forEach((listener) => listener());
}

function subscribeStreamRuns(listener: () => void): () => void {
  streamRunsListeners.add(listener);
  return () => {
    streamRunsListeners.delete(listener);
  };
}

const getStreamRuns = () => streamRuns;

/** Whether the live version follows wallet-api's events, so a screen needs no timer of its own to see a change. */
export function useLiveStreamRuns(): boolean {
  return useSyncExternalStore(subscribeStreamRuns, getStreamRuns, getStreamRuns);
}

const getPushedVersion = () => liveVersion - pollLoads;

/**
 * The live version without the 60 s load, for a screen that must not depend on a timer (CONTRIBUTING.md, hard rule on
 * events, points 3 and 6). Such a screen shows `useLiveInterrupted`.
 */
export function usePushedVersion(): number {
  return useSyncExternalStore(subscribeLiveVersion, getPushedVersion, getPushedVersion);
}

// Whether the event stream of the open wallet is down although it should run: no connection for longer than
// LIVE_INTERRUPTED_AFTER_MS, or refused for this session. A config of wallet-api that cannot be read starts the stream
// all the same (holdLiveUpdates), so it is judged like any other. The next open stream ends it. A wallet-api that does not offer the stream interrupts nothing.
let interrupted = false;
const interruptedListeners = new Set<() => void>();

function setInterrupted(value: boolean): void {
  if (interrupted === value) return;
  interrupted = value;
  interruptedListeners.forEach((listener) => listener());
}

function subscribeInterrupted(listener: () => void): () => void {
  interruptedListeners.add(listener);
  return () => {
    interruptedListeners.delete(listener);
  };
}

const getInterrupted = () => interrupted;

/** Whether live updates are interrupted at the moment, for a screen that says so. */
export function useLiveInterrupted(): boolean {
  return useSyncExternalStore(subscribeInterrupted, getInterrupted, getInterrupted);
}

// News of one asset, beside the live version: a new price or a new history of an asset loads only what shows it, on the
// page of that asset (passkey-asset-details.tsx), and no other screen. The event `assets` of the stream names them by
// asset key: {"price":["BTC","ETH"],"history":["ETH"]} (DFXswiss/wallet-api#422, docs/asset-prices.md, "Live event"). It
// goes to every open wallet about once a minute and carries no price. A wallet-api without it sends none; what a broken
// stream missed comes with the load after its next `ready`.
export type AssetPart = 'price' | 'history';
const ASSET_PARTS: readonly AssetPart[] = ['price', 'history'];

const assetVersions = new Map<string, number>();
const assetListeners = new Set<() => void>();
const assetPartKey = (asset: string, part: AssetPart) => `${part}:${asset}`;

/** Tells the page of `asset` (wallet-api's asset key) that this part of its data changed: it loads the part again. */
export function publishAssetChange(asset: string, part: AssetPart): void {
  const key = assetPartKey(asset, part);
  assetVersions.set(key, (assetVersions.get(key) ?? 0) + 1);
  assetListeners.forEach((listener) => listener());
}

// Hands on the data of one event `assets`. Data of another form names no asset.
function publishAssetNews(data: string): void {
  let news: unknown;
  try {
    news = JSON.parse(data);
  } catch {
    return;
  }
  for (const part of ASSET_PARTS) {
    const assets = (news as Partial<Record<AssetPart, unknown>> | null)?.[part];
    if (!Array.isArray(assets)) continue;
    assets.forEach((asset: unknown) => {
      if (typeof asset === 'string') publishAssetChange(asset, part);
    });
  }
}

function subscribeAssetVersions(listener: () => void): () => void {
  assetListeners.add(listener);
  return () => {
    assetListeners.delete(listener);
  };
}

/** The version of one part of an asset, for the page that loads the part again when it changes. */
export function useAssetVersion(asset: string, part: AssetPart): number {
  return useSyncExternalStore(subscribeAssetVersions, () => assetVersions.get(assetPartKey(asset, part)) ?? 0);
}

const sparkListeners = new Set<() => void>();

/** Calls `listener` at once for every event that concerns the Spark wallet; returns the unsubscribe. */
export function subscribeSparkEvents(listener: () => void): () => void {
  sparkListeners.add(listener);
  return () => {
    sparkListeners.delete(listener);
  };
}

/** Tells every listener of subscribeSparkEvents that the Spark wallet changed. */
export function publishSparkEvent(): void {
  // A copy: a listener may unsubscribe and another one subscribe while it runs.
  [...sparkListeners].forEach((listener) => listener());
}

let streamOpen = false;
const streamListeners = new Set<() => void>();

/** Whether the event stream is open now. */
export function isLiveStreamOpen(): boolean {
  return streamOpen;
}

export function subscribeLiveStream(listener: () => void): () => void {
  streamListeners.add(listener);
  return () => {
    streamListeners.delete(listener);
  };
}

/** Whether the event stream is open now, for a screen that needs a timer only while it is down. */
export function useLiveStreamOpen(): boolean {
  return useSyncExternalStore(subscribeLiveStream, isLiveStreamOpen, isLiveStreamOpen);
}

function setStreamOpen(open: boolean): void {
  if (streamOpen === open) return;
  streamOpen = open;
  [...streamListeners].forEach((listener) => listener());
}

const SPARK_KIND = 'spark';

// The kinds that never stand for a change of Waystone: wallet-api announces each of those, the state of its node included,
// as `chain` (DFXswiss/wallet-api#450; all kinds: its src/live-events/live-events.channel.ts). `chain` stands for Bitcoin
// and EVM too, so some of its events bring Waystone nothing. `evmHead`, a new block of an EVM network, goes to every open
// stream up to twice a second. A kind this list does not name counts as one that may.
const KINDS_WITHOUT_WAYSTONE: ReadonlySet<string> = new Set([
  SPARK_KIND,
  'evmHead',
  'history',
  'fiat',
  'portfolio',
  'deuroFrankencoin',
  'swapAssets',
  'contacts',
]);

/** The kinds a `changed` event names; undefined when its data names none that can be read. */
export function changedKinds(data: string): string[] | undefined {
  let kinds: unknown;
  try {
    kinds = (JSON.parse(data) as { kinds?: unknown } | null)?.kinds;
  } catch {
    return undefined;
  }
  if (!Array.isArray(kinds)) return undefined;
  const names = kinds.filter((kind): kind is string => typeof kind === 'string');
  return names.length > 0 ? names : undefined;
}

/** Whether wallet-api offers the event stream (its feature `liveUpdates`, passkey-wallet-features.ts). */
export function liveUpdatesOffered(config: object): boolean {
  return isWalletFeatureEnabled(config, 'liveUpdates');
}

/**
 * The delay before the next try after `failures` earlier ones: 1 s, 2 s, 4 s ... up to 30 s, with jitter. For the stream
 * and for the failed read of a change an event announced, which is repeated until it succeeds.
 */
export function liveRetryDelay(failures: number): number {
  const delay = Math.min(LIVE_BACKOFF_MAX_MS, LIVE_BACKOFF_MIN_MS * 2 ** failures);
  return delay / 2 + (Math.random() * delay) / 2;
}

/**
 * Whether a read failed for good: wallet-api refuses it with an answer the same read gets again (4xx, for example the
 * end of the session). A timeout (408) and too many requests (429) pass.
 */
export function liveReadRefused(error: unknown): boolean {
  const status = (error as { statusCode?: unknown } | undefined)?.statusCode;
  return typeof status === 'number' && status >= 400 && status < 500 && status !== 408 && status !== 429;
}

type Timer = ReturnType<typeof setTimeout>;

/**
 * Starts the live updates of the session `token`: with `stream` true the event stream of wallet-api, always the refresh
 * on focus and visibility. Returns the stop, which ends everything it started.
 */
export function startLiveUpdates(token: string, stream: boolean): () => void {
  return createLiveUpdates(token, stream).stop;
}

interface LiveUpdates {
  stop: () => void;
  /**
   * Opens the stream of live updates that started without it; a load that is pending stays pending. Does nothing while
   * the stream is on, and after wallet-api refused it for this session (401, 403).
   */
  openStream: () => void;
  /** Ends the stream and its safety poll: wallet-api does not offer it. A load that is pending stays pending. */
  closeStream: () => void;
}

function createLiveUpdates(token: string, stream: boolean): LiveUpdates {
  let stopped = false;
  // No stream: wallet-api does not offer it, or refused it for this session (401, 403).
  let streamOff = !stream;
  let refused = false;
  let connection: AbortController | undefined;
  let failures = 0;
  let refreshTimer: Timer | undefined;
  let interruptedTimer: Timer | undefined;
  let retryTimer: Timer | undefined;
  let heartbeatTimer: Timer | undefined;
  let pollTimer: ReturnType<typeof setInterval> | undefined;

  const visible = () => document.visibilityState !== 'hidden';
  // While the browser is offline the open wallet sends nothing (its offline view, CONTRIBUTING.md `walletOfflineView`):
  // no stream, no retry, no poll and no load; the `online` event starts them again.
  const online = () => navigator.onLine !== false;

  // `polledOnly`: only the safety poll asked for the pending load, no event, focus or return of the tab.
  let polledOnly = false;
  // Whether anything that asked for the pending load may concern Waystone.
  let withWaystone = false;
  // Whether an event that may concern Waystone did.
  let withPush = false;
  function load(polled: boolean, waystone: boolean, pushed: boolean): void {
    if (stopped || !online()) return;
    polledOnly = polled && (refreshTimer === undefined || polledOnly);
    withWaystone = waystone || (refreshTimer !== undefined && withWaystone);
    withPush = (pushed && waystone) || (refreshTimer !== undefined && withPush);
    if (refreshTimer !== undefined) return;
    refreshTimer = setTimeout(() => {
      refreshTimer = undefined;
      if (online()) publishLiveVersion(polledOnly, withWaystone, withPush);
    }, LIVE_DEBOUNCE_MS);
  }
  const refresh = () => load(false, true, false);

  function armInterrupted(): void {
    interruptedTimer ??= setTimeout(() => setInterrupted(true), LIVE_INTERRUPTED_AFTER_MS);
  }

  function disarmInterrupted(): void {
    clearTimeout(interruptedTimer);
    interruptedTimer = undefined;
  }

  function stopPoll(): void {
    clearInterval(pollTimer);
    pollTimer = undefined;
  }

  // The safety poll, only while the stream is down. The version it raises is marked (publishLiveVersion), so a screen
  // that finds a change with it logs the lost event (noteLiveChange).
  function startPoll(): void {
    if (pollTimer !== undefined) return;
    pollTimer = setInterval(() => load(true, true, false), LIVE_FALLBACK_POLL_MS);
  }

  function armHeartbeat(current: AbortController): void {
    clearTimeout(heartbeatTimer);
    heartbeatTimer = setTimeout(() => current.abort(), LIVE_HEARTBEAT_TIMEOUT_MS);
  }

  function disconnect(): void {
    clearTimeout(retryTimer);
    retryTimer = undefined;
    clearTimeout(heartbeatTimer);
    disarmInterrupted();
    const current = connection;
    connection = undefined;
    setStreamOpen(false);
    current?.abort();
  }

  function scheduleRetry(): void {
    retryTimer = setTimeout(() => {
      retryTimer = undefined;
      connect();
    }, liveRetryDelay(failures));
    failures += 1;
  }

  function ended(current: AbortController, openedAt: number | undefined, error: unknown): void {
    // Closed on purpose (hidden, stopped) or replaced: nothing to do.
    if (connection !== current) return;
    connection = undefined;
    setStreamOpen(false);
    clearTimeout(heartbeatTimer);
    if (error instanceof WalletStreamRefused && (error.status === 401 || error.status === 403)) {
      streamOff = true;
      setStreamRuns(false);
      refused = true;
      stopPoll();
      disarmInterrupted();
      setInterrupted(true);
      // No event will tell the screens that the session ended: their own reads have to find out now.
      if (error.status === 401) refresh();
      return;
    }
    const stable = openedAt !== undefined && Date.now() - openedAt > LIVE_STABLE_MS;
    if (stable) failures = 0;
    // A stream the lost network broke: the `online` event opens it again.
    if (!online()) {
      disarmInterrupted();
      return;
    }
    armInterrupted();
    startPoll();
    // A stable stream (wallet-api ends each after a while) is opened again at once; only a stream that did not last
    // waits, so streams that end each other, such as those of too many devices, never spin.
    if (stable) connect();
    else scheduleRetry();
  }

  function connect(): void {
    if (streamOff || connection !== undefined || retryTimer !== undefined || !visible() || !online()) return;
    const current = new AbortController();
    connection = current;
    let openedAt: number | undefined;
    armHeartbeat(current);
    armInterrupted();
    openWalletEventStream(token, {
      signal: current.signal,
      onOpen: () => {
        if (connection !== current) return;
        openedAt = Date.now();
        stopPoll();
        disarmInterrupted();
        setInterrupted(false);
        setStreamOpen(true);
      },
      onActivity: () => armHeartbeat(current),
      onEvent: ({ event, data }) => {
        if (connection !== current) return;
        if (event === 'assets') {
          // At once: wallet-api has already merged the news of 100 ms.
          publishAssetNews(data);
          return;
        }
        if (event !== 'ready' && event !== 'changed') return;
        const kinds = event === 'changed' ? changedKinds(data) : undefined;
        if (kinds === undefined || kinds.includes(SPARK_KIND)) publishSparkEvent();
        // `ready` stands for whatever changed while no stream ran.
        if (kinds === undefined) load(false, true, true);
        else if (kinds.some((kind) => kind !== SPARK_KIND)) {
          const waystone = kinds.some((kind) => !KINDS_WITHOUT_WAYSTONE.has(kind));
          load(false, waystone, waystone);
        }
      },
    }).then(
      () => ended(current, openedAt, undefined),
      (error: unknown) => ended(current, openedAt, error),
    );
  }

  function onVisibility(): void {
    if (visible()) {
      connect();
      refresh();
    } else {
      disconnect();
      stopPoll();
    }
  }

  function onOffline(): void {
    disconnect();
    stopPoll();
    clearTimeout(refreshTimer);
    refreshTimer = undefined;
  }

  // Back online the stream starts over (its first delay again) and the screens load once, as when the tab shows again.
  function onOnline(): void {
    failures = 0;
    connect();
    refresh();
  }

  document.addEventListener('visibilitychange', onVisibility);
  window.addEventListener('focus', refresh);
  window.addEventListener('offline', onOffline);
  window.addEventListener('online', onOnline);
  setStreamRuns(stream);
  connect();

  return {
    stop: () => {
      stopped = true;
      setStreamRuns(false);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('focus', refresh);
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('online', onOnline);
      disconnect();
      setInterrupted(false);
      stopPoll();
      clearTimeout(refreshTimer);
      refreshTimer = undefined;
    },
    openStream: () => {
      if (stopped || refused || !streamOff) return;
      streamOff = false;
      setStreamRuns(true);
      failures = 0;
      connect();
    },
    closeStream: () => {
      if (stopped) return;
      // wallet-api answered that it has no stream: nothing is interrupted, also after a stream that was down or refused.
      setInterrupted(false);
      if (streamOff) return;
      streamOff = true;
      setStreamRuns(false);
      disconnect();
      stopPoll();
    },
  };
}

// wallet-api's config as the caller reads it; undefined where the client has no such call.
type LoadConfig = () => Promise<object> | undefined;

/**
 * Reads wallet-api's config until it answers and hands the answer over once. A read that failed calls `onFailure` and is
 * repeated like a stream that failed (liveRetryDelay), only while the tab is visible and the browser online; the tab that
 * shows again and the `online` event read at once, with the first delay after it. A config refused with 401 or 403 (the
 * session ended) and a client without the call are no such failure and are not read again. Returns the stop.
 */
function readConfig(load: LoadConfig, onConfig: (config: object) => void, onFailure: () => void): () => void {
  // The config answered, or will not, or nobody waits for it any more: nothing reads it again.
  let settled = false;
  let reading = false;
  let failures = 0;
  let retryTimer: Timer | undefined;

  const idle = () => document.visibilityState === 'hidden' || navigator.onLine === false;

  function read(): void {
    if (settled || reading || retryTimer !== undefined) return;
    reading = true;
    Promise.resolve()
      .then(load)
      .then(
        (config) => {
          reading = false;
          if (settled) return;
          settled = true;
          if (config !== undefined) onConfig(config);
        },
        (error: unknown) => {
          reading = false;
          const status = (error as { statusCode?: unknown } | undefined)?.statusCode;
          if (status === 401 || status === 403) settled = true;
          if (settled) return;
          onFailure();
          // A hidden tab and a browser without network send nothing: their events below read again.
          if (idle()) return;
          retryTimer = setTimeout(() => {
            retryTimer = undefined;
            read();
          }, liveRetryDelay(failures));
          failures += 1;
        },
      );
  }

  // The tab shows again or the network is back. A tab that hides and a browser that goes offline drop the pending read.
  function wake(): void {
    clearTimeout(retryTimer);
    retryTimer = undefined;
    if (idle()) return;
    failures = 0;
    read();
  }

  document.addEventListener('visibilitychange', wake);
  window.addEventListener('online', wake);
  window.addEventListener('offline', wake);
  read();
  return () => {
    settled = true;
    document.removeEventListener('visibilitychange', wake);
    window.removeEventListener('online', wake);
    window.removeEventListener('offline', wake);
    clearTimeout(retryTimer);
  };
}

// The running live updates by session token, with the number of screens that hold them: the open wallet and a page that
// follows a payment share one stream (wallet-api keeps five per account) and one read of the config.
const running = new Map<string, { users: number; stop: () => void }>();

function holdLiveUpdates(token: string, loadConfig: LoadConfig): () => void {
  let entry = running.get(token);
  if (entry === undefined) {
    // Started before the config is asked for: a return to the page while the config has not answered yet is not lost. Its
    // answer never replaces these live updates (a load they have pending is not dropped); it only opens or closes the
    // stream in them. After a config that failed the stream itself is asked at once: it is opened again until wallet-api
    // answers, and a wallet-api with the feature off refuses it with 403. So a failed read of the config never leaves a
    // page without events; the config is read on, and its answer decides.
    const live = createLiveUpdates(token, false);
    const stopConfig = readConfig(
      loadConfig,
      (config) => (liveUpdatesOffered(config) ? live.openStream() : live.closeStream()),
      live.openStream,
    );
    entry = {
      users: 0,
      stop: () => {
        stopConfig();
        live.stop();
      },
    };
    running.set(token, entry);
  }
  const own = entry;
  own.users += 1;
  return () => {
    own.users -= 1;
    if (own.users > 0) return;
    running.delete(token);
    own.stop();
  };
}

/**
 * Runs the live updates while the wallet session `token` is open (unlocked) and the switch walletLiveUpdates is on. The
 * refresh on focus, visibility and network runs from the start, before the config answers; the stream runs when
 * wallet-api's config offers it, and from the moment a read of the config failed, unless a later answer of the config says
 * that wallet-api does not offer it (readConfig reads it again until it answers). The `ready` of the stream loads once, so
 * that what happened meanwhile is not missed. Several screens of one session share all of it. A config that cannot be
 * read therefore interrupts nothing by itself: the stream it starts says whether live updates run.
 */
export function usePasskeyLiveUpdates(token: string | undefined): void {
  const walletApi = useWalletApi(token);
  const walletApiRef = useRef(walletApi);
  walletApiRef.current = walletApi;

  useEffect(() => {
    if (token === undefined || !FeatureFlags.walletLiveUpdates) return undefined;
    return holdLiveUpdates(token, () => {
      const api = walletApiRef.current as Partial<typeof walletApi> | undefined;
      return api?.getConfig?.();
    });
  }, [token]);
}
