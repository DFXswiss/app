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
// The stream runs while the wallet is open and the tab is visible: a hidden tab closes it, a visible one opens it again
// and loads once. Each `ready` (the first event of every stream, also after a reconnect) loads once, so nothing missed
// while the stream was down stays unseen. A stream that ends or fails is opened again after 1 s, 2 s, 4 s ... up to
// 30 s, with jitter; the delay starts over after a stream that lived longer than 30 s. 45 s without a byte (wallet-api
// sends a heartbeat every 15 s) count as a dead stream. Only while the stream is down does the wallet load every 60 s.
// The page of an asset takes no part in that load (usePushedVersion below): it loads with the events, with `ready` after
// a reconnect, on focus and when the tab shows or is online again, and says while the stream is down that live updates
// are interrupted (useLiveInterrupted).
// 401 (the session ended) and 403 (wallet-api has the feature off) end the stream for this session. After a 401 the
// screens load once, so their own reads find the end of the session at once and not with the next focus. Without
// wallet-api's feature liveUpdates there is no stream and no poll. With the switch on, the wallet also loads when the
// window gets the focus and when the tab becomes visible. While the browser is offline nothing of this runs (the offline
// view sends nothing): the `offline` event closes the stream and stops the poll, no retry or load starts, and the
// `online` event opens the stream again with its first delay and loads once.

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

/**
 * Raises the live version at once: every screen of the open wallet loads its data again. `byPoll`: only the 60 s load
 * asked for it, which the screens of `usePushedVersion` leave out.
 */
export function publishLiveVersion(byPoll = false): void {
  liveVersion += 1;
  if (byPoll) pollLoads += 1;
  liveListeners.forEach((listener) => listener());
}

/** The live version, for a screen that loads its data again when it changes. */
export function useLiveVersion(): number {
  return useSyncExternalStore(subscribeLiveVersion, getLiveVersion, getLiveVersion);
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
// LIVE_INTERRUPTED_AFTER_MS, refused for this session, or never started because wallet-api's config could not be read.
// The next open stream ends it. A wallet-api that does not offer the stream interrupts nothing.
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

/** Whether wallet-api offers the event stream (its feature `liveUpdates`, passkey-wallet-features.ts). */
export function liveUpdatesOffered(config: object): boolean {
  return isWalletFeatureEnabled(config, 'liveUpdates');
}

type Timer = ReturnType<typeof setTimeout>;

/**
 * Starts the live updates of the session `token`: with `stream` true the event stream of wallet-api, always the refresh
 * on focus and visibility. Returns the stop, which ends everything it started.
 */
export function startLiveUpdates(token: string, stream: boolean): () => void {
  let stopped = false;
  // No stream: wallet-api does not offer it, or refused it for this session (401, 403).
  let streamOff = !stream;
  let connection: AbortController | undefined;
  let failures = 0;
  let refreshTimer: Timer | undefined;
  // Whether only the poll asked for the pending load.
  let pollOnly = false;
  let interruptedTimer: Timer | undefined;
  let retryTimer: Timer | undefined;
  let heartbeatTimer: Timer | undefined;
  let pollTimer: ReturnType<typeof setInterval> | undefined;

  const visible = () => document.visibilityState !== 'hidden';
  // While the browser is offline the open wallet sends nothing (its offline view, CONTRIBUTING.md `walletOfflineView`):
  // no stream, no retry, no poll and no load; the `online` event starts them again.
  const online = () => navigator.onLine !== false;

  function load(byPoll: boolean): void {
    if (stopped || !online()) return;
    if (refreshTimer !== undefined) {
      pollOnly = pollOnly && byPoll;
      return;
    }
    pollOnly = byPoll;
    refreshTimer = setTimeout(() => {
      refreshTimer = undefined;
      if (online()) publishLiveVersion(pollOnly);
    }, LIVE_DEBOUNCE_MS);
  }

  const refresh = (): void => load(false);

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

  // The safety poll, only while the stream is down.
  function startPoll(): void {
    if (pollTimer !== undefined) return;
    pollTimer = setInterval(() => load(true), LIVE_FALLBACK_POLL_MS);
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
    current?.abort();
  }

  function scheduleRetry(): void {
    const delay = Math.min(LIVE_BACKOFF_MAX_MS, LIVE_BACKOFF_MIN_MS * 2 ** failures);
    failures += 1;
    retryTimer = setTimeout(
      () => {
        retryTimer = undefined;
        connect();
      },
      delay / 2 + (Math.random() * delay) / 2,
    );
  }

  function ended(current: AbortController, openedAt: number | undefined, error: unknown): void {
    // Closed on purpose (hidden, stopped) or replaced: nothing to do.
    if (connection !== current) return;
    connection = undefined;
    clearTimeout(heartbeatTimer);
    if (error instanceof WalletStreamRefused && (error.status === 401 || error.status === 403)) {
      streamOff = true;
      stopPoll();
      disarmInterrupted();
      setInterrupted(true);
      // No event will tell the screens that the session ended: their own reads have to find out now.
      if (error.status === 401) refresh();
      return;
    }
    if (openedAt !== undefined && Date.now() - openedAt > LIVE_STABLE_MS) failures = 0;
    // A stream the lost network broke: the `online` event opens it again.
    if (!online()) {
      disarmInterrupted();
      return;
    }
    armInterrupted();
    startPoll();
    scheduleRetry();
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
        openedAt = Date.now();
        stopPoll();
        disarmInterrupted();
        setInterrupted(false);
      },
      onActivity: () => armHeartbeat(current),
      onEvent: ({ event, data }) => {
        if (event === 'ready' || event === 'changed') refresh();
        // At once: wallet-api has already merged the news of 100 ms.
        else if (event === 'assets') publishAssetNews(data);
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
  connect();

  return () => {
    stopped = true;
    document.removeEventListener('visibilitychange', onVisibility);
    window.removeEventListener('focus', refresh);
    window.removeEventListener('offline', onOffline);
    window.removeEventListener('online', onOnline);
    disconnect();
    setInterrupted(false);
    stopPoll();
    clearTimeout(refreshTimer);
    refreshTimer = undefined;
  };
}

/**
 * Runs the live updates while the wallet session `token` is open (unlocked) and the switch walletLiveUpdates is on. The
 * stream runs only when wallet-api's config offers it; a config that cannot be read leaves the refresh on focus and
 * visibility, and counts as interrupted live updates.
 */
export function usePasskeyLiveUpdates(token: string | undefined): void {
  const walletApi = useWalletApi(token);
  const walletApiRef = useRef(walletApi);
  walletApiRef.current = walletApi;

  useEffect(() => {
    if (token === undefined || !FeatureFlags.walletLiveUpdates) return;
    let stop: (() => void) | undefined;
    let cancelled = false;
    Promise.resolve()
      .then(() => walletApiRef.current.getConfig())
      .then(liveUpdatesOffered, () => undefined)
      .then((offered) => {
        if (cancelled) return;
        stop = startLiveUpdates(token, offered ?? false);
        // Nobody knows whether there would be a stream, and none runs: a screen must not pass for a live one.
        if (offered === undefined) setInterrupted(true);
      });
    return () => {
      cancelled = true;
      stop?.();
    };
  }, [token]);
}
