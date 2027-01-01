import { useWalletApi } from '@dfx.swiss/react';
import { useEffect, useRef, useSyncExternalStore } from 'react';
import { FeatureFlags } from '../../../config/feature-flags';
import { openWalletEventStream, WalletStreamRefused } from '../../../util/wallet-event-stream';
import { isWalletFeatureEnabled } from './passkey-wallet-features';

// Live updates of the open passkey wallet (switch walletLiveUpdates, src/config/features/). wallet-api pushes an event
// whenever the data of the session changes (GET /v1/wallet/events, its feature liveUpdates): a payment in the mempool,
// a confirmation, a replacement, a dropped payment, a new entry of the DFX account history, the state of an outgoing
// payment. Every event raises the live version below, and every screen of the open wallet that shows wallet-api data
// (the desk with its account, outgoing payments, history and portfolio, and the transaction pages) loads its data again
// in the background when it changes, keeping what it shows until the answer is in.
//
// The stream runs while the wallet is open and the tab is visible: a hidden tab closes it, a visible one opens it again
// and loads once. Each `ready` (the first event of every stream, also after a reconnect) loads once, so nothing missed
// while the stream was down stays unseen. A stream that ends or fails is opened again after 1 s, 2 s, 4 s ... up to
// 30 s, with jitter; the delay starts over after a stream that lived longer than 30 s. 45 s without a byte (wallet-api
// sends a heartbeat every 15 s) count as a dead stream. Only while the stream is down does the wallet load every 60 s.
// 401 (the session ended) and 403 (wallet-api has the feature off) end the stream for this session. Without wallet-api's
// feature liveUpdates there is no stream and no poll. With the switch on, the wallet also loads when the window gets the
// focus and when the tab becomes visible. While the browser is offline nothing of this runs (the offline view sends
// nothing): the `offline` event closes the stream and stops the poll, no retry or load starts, and the `online` event
// opens the stream again with its first delay and loads once.

export const LIVE_DEBOUNCE_MS = 250;
export const LIVE_HEARTBEAT_TIMEOUT_MS = 45_000;
export const LIVE_FALLBACK_POLL_MS = 60_000;
export const LIVE_BACKOFF_MIN_MS = 1_000;
export const LIVE_BACKOFF_MAX_MS = 30_000;
export const LIVE_STABLE_MS = 30_000;

let liveVersion = 0;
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

/** Raises the live version at once: every screen of the open wallet loads its data again. */
export function publishLiveVersion(): void {
  liveVersion += 1;
  liveListeners.forEach((listener) => listener());
}

/** The live version, for a screen that loads its data again when it changes. */
export function useLiveVersion(): number {
  return useSyncExternalStore(subscribeLiveVersion, getLiveVersion, getLiveVersion);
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
  return createLiveUpdates(token, stream).stop;
}

interface LiveUpdates {
  stop: () => void;
  /** Opens the stream of live updates that started without it; a load that is pending stays pending. */
  openStream: () => void;
}

function createLiveUpdates(token: string, stream: boolean): LiveUpdates {
  let stopped = false;
  // No stream: wallet-api does not offer it, or refused it for this session (401, 403).
  let streamOff = !stream;
  let connection: AbortController | undefined;
  let failures = 0;
  let refreshTimer: Timer | undefined;
  let retryTimer: Timer | undefined;
  let heartbeatTimer: Timer | undefined;
  let pollTimer: ReturnType<typeof setInterval> | undefined;

  const visible = () => document.visibilityState !== 'hidden';
  // While the browser is offline the open wallet sends nothing (its offline view, CONTRIBUTING.md `walletOfflineView`):
  // no stream, no retry, no poll and no load; the `online` event starts them again.
  const online = () => navigator.onLine !== false;

  function refresh(): void {
    if (stopped || refreshTimer !== undefined || !online()) return;
    refreshTimer = setTimeout(() => {
      refreshTimer = undefined;
      if (online()) publishLiveVersion();
    }, LIVE_DEBOUNCE_MS);
  }

  function stopPoll(): void {
    clearInterval(pollTimer);
    pollTimer = undefined;
  }

  // The safety poll, only while the stream is down.
  function startPoll(): void {
    if (pollTimer !== undefined) return;
    pollTimer = setInterval(refresh, LIVE_FALLBACK_POLL_MS);
  }

  function armHeartbeat(current: AbortController): void {
    clearTimeout(heartbeatTimer);
    heartbeatTimer = setTimeout(() => current.abort(), LIVE_HEARTBEAT_TIMEOUT_MS);
  }

  function disconnect(): void {
    clearTimeout(retryTimer);
    retryTimer = undefined;
    clearTimeout(heartbeatTimer);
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
      return;
    }
    if (openedAt !== undefined && Date.now() - openedAt > LIVE_STABLE_MS) failures = 0;
    // A stream the lost network broke: the `online` event opens it again.
    if (!online()) return;
    startPoll();
    scheduleRetry();
  }

  function connect(): void {
    if (streamOff || connection !== undefined || retryTimer !== undefined || !visible() || !online()) return;
    const current = new AbortController();
    connection = current;
    let openedAt: number | undefined;
    armHeartbeat(current);
    openWalletEventStream(token, {
      signal: current.signal,
      onOpen: () => {
        openedAt = Date.now();
        stopPoll();
      },
      onActivity: () => armHeartbeat(current),
      onEvent: ({ event }) => {
        if (event === 'ready' || event === 'changed') refresh();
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

  return {
    stop: () => {
      stopped = true;
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('focus', refresh);
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('online', onOnline);
      disconnect();
      stopPoll();
      clearTimeout(refreshTimer);
      refreshTimer = undefined;
    },
    openStream: () => {
      if (stopped || !streamOff) return;
      streamOff = false;
      failures = 0;
      connect();
    },
  };
}

/**
 * Runs the live updates while the wallet session `token` is open (unlocked) and the switch walletLiveUpdates is on. The
 * refresh on focus, visibility and network runs from the start, before the config answers. The stream runs only when
 * wallet-api's config offers it. A config that cannot be read leaves that refresh and is read again like a stream that
 * failed: after 1 s, 2 s, 4 s ... up to 30 s, with
 * jitter, only while the tab is visible and the browser online (the tab that shows again and the `online` event read at
 * once). Its answer starts the stream, whose `ready` loads once, so that what happened meanwhile is not missed. A
 * config refused with 401 or 403 (the session ended) and a client without the call are not read again.
 */
export function usePasskeyLiveUpdates(token: string | undefined): void {
  const walletApi = useWalletApi(token);
  const walletApiRef = useRef(walletApi);
  walletApiRef.current = walletApi;

  useEffect(() => {
    if (token === undefined || !FeatureFlags.walletLiveUpdates) return;
    const session = token;
    // One set of live updates for the whole session, started before the config is asked for: the refresh on focus,
    // visibility and network holds from the first moment, also while the config has not answered yet, so a return to
    // the page in that time is not lost. The config's answer never replaces them (a load they have pending is not
    // dropped); it only opens the stream in them when wallet-api offers it.
    const live = createLiveUpdates(session, false);
    let cancelled = false;
    // The config answered, or will not: nothing reads it again.
    let settled = false;
    let reading = false;
    let failures = 0;
    let retryTimer: Timer | undefined;

    const idle = () => document.visibilityState === 'hidden' || navigator.onLine === false;

    function failed(error: unknown): void {
      const status = (error as { statusCode?: unknown } | undefined)?.statusCode;
      const api = walletApiRef.current as { getConfig?: unknown } | undefined;
      if (status === 401 || status === 403 || typeof api?.getConfig !== 'function') {
        settled = true;
        return;
      }
      // A hidden tab and a browser without network send nothing: their events below read again.
      if (idle()) return;
      const delay = Math.min(LIVE_BACKOFF_MAX_MS, LIVE_BACKOFF_MIN_MS * 2 ** failures);
      failures += 1;
      retryTimer = setTimeout(
        () => {
          retryTimer = undefined;
          read();
        },
        delay / 2 + (Math.random() * delay) / 2,
      );
    }

    function read(): void {
      if (cancelled || settled || reading || retryTimer !== undefined) return;
      reading = true;
      Promise.resolve()
        .then(() => walletApiRef.current.getConfig())
        .then(
          (config) => {
            reading = false;
            if (cancelled) return;
            settled = true;
            if (liveUpdatesOffered(config)) live.openStream();
          },
          (error: unknown) => {
            reading = false;
            if (!cancelled) failed(error);
          },
        );
    }

    // The tab shows again or the network is back: the config is read at once, with the first delay after it. A tab
    // that hides and a browser that goes offline drop the pending read.
    function wake(): void {
      clearTimeout(retryTimer);
      retryTimer = undefined;
      if (idle() || settled || reading) return;
      failures = 0;
      read();
    }

    document.addEventListener('visibilitychange', wake);
    window.addEventListener('online', wake);
    window.addEventListener('offline', wake);
    read();
    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', wake);
      window.removeEventListener('online', wake);
      window.removeEventListener('offline', wake);
      clearTimeout(retryTimer);
      live.stop();
    };
  }, [token]);
}
