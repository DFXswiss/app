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
// An event names what changed (`{"kinds":["spark"]}`). The kind `spark` (the Spark wallet: an incoming transfer, the
// balance, a payment, a send, an invoice, a comparison with the Spark network) does not raise the live version: it tells
// the listeners of subscribeSparkEvents at once, without the debounce, and they read only the Spark data
// (passkey-spark-live.ts). Every other kind raises the live version. `ready`, and a `changed` whose kinds cannot be read,
// do both.
//
// The stream runs while the wallet is open and the tab is visible: a hidden tab closes it, a visible one opens it again
// and loads once. Each `ready` (the first event of every stream, also after a reconnect) loads once, so nothing missed
// while the stream was down stays unseen. A stream that lived longer than 30 s and ends is opened again at once; any
// other that ends or fails after 1 s, 2 s, 4 s ... up to 30 s, with jitter. 45 s without a byte (wallet-api
// sends a heartbeat every 15 s) count as a dead stream. Only while the stream is down does the wallet load every 60 s.
// 401 (the session ended) and 403 (wallet-api has the feature off) end the stream for this session. Without wallet-api's
// feature liveUpdates there is no stream and no poll. A config that cannot be read says nothing of that feature: it
// counts as a failed stream and is asked again with the same delays. The load every 60 s is the safety net of the hard
// rule on events (CONTRIBUTING.md, point 6): a screen hands what it finds to logLostEvent, which logs a change as a
// defect of the event path. With the switch on, the wallet also loads when the window gets the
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
// The newest version the safety net raised, not an event, the focus or the connection.
let safetyNetVersion: number | undefined;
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
export function publishLiveVersion(safetyNet = false): void {
  liveVersion += 1;
  if (safetyNet) safetyNetVersion = liveVersion;
  liveListeners.forEach((listener) => listener());
}

/** Whether the safety net raised `version`: what a load for it finds changed, no event had announced. */
export function raisedBySafetyNet(version: number): boolean {
  return version === safetyNetVersion;
}

// The height of the chain and the confirmations move on with every block, which is no event of an account.
const newsOf = (answer: unknown): string =>
  JSON.stringify(answer, (key, value) => (key === 'tipHeight' || key === 'confirmations' ? undefined : value));

/**
 * Logs a defect of the event path when the safety net found `after` in place of the `before` a screen shows. `what` names
 * the data in general words, never data of the account.
 */
export function logLostEvent(what: string, before: unknown, after: unknown): void {
  if (before === undefined || newsOf(before) === newsOf(after)) return;
  console.error(`Defect of the event path: the periodic comparison found a change of ${what} that no event announced.`);
}

/** The live version, for a screen that loads its data again when it changes. */
export function useLiveVersion(): number {
  return useSyncExternalStore(subscribeLiveVersion, getLiveVersion, getLiveVersion);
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

type Timer = ReturnType<typeof setTimeout>;

/**
 * Starts the live updates of the session `token`: with `stream` true the event stream of wallet-api, always the refresh
 * on focus and visibility. `stream` may ask wallet-api whether it offers the stream: it is asked before the first stream,
 * and again after a failure, until it answers. Returns the stop, which ends everything it started.
 */
export function startLiveUpdates(token: string, stream: boolean | (() => Promise<boolean>)): () => void {
  let stopped = false;
  // No stream: wallet-api does not offer it, or refused it for this session (401, 403).
  let streamOff = stream === false;
  // The question to wallet-api, until it has answered.
  let askOffer = typeof stream === 'function' ? stream : undefined;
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

  // Whether nothing but the safety net asked for the pending refresh.
  let onlySafetyNet = false;

  function raise(safetyNet: boolean): void {
    if (stopped || !online()) return;
    onlySafetyNet = safetyNet && (refreshTimer === undefined || onlySafetyNet);
    if (refreshTimer !== undefined) return;
    refreshTimer = setTimeout(() => {
      refreshTimer = undefined;
      if (online()) publishLiveVersion(onlySafetyNet);
    }, LIVE_DEBOUNCE_MS);
  }

  function refresh(): void {
    raise(false);
  }

  function stopPoll(): void {
    clearInterval(pollTimer);
    pollTimer = undefined;
  }

  // The safety net, only while the stream is down.
  function startPoll(): void {
    if (pollTimer !== undefined) return;
    pollTimer = setInterval(() => raise(true), LIVE_FALLBACK_POLL_MS);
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
    setStreamOpen(false);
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
    setStreamOpen(false);
    clearTimeout(heartbeatTimer);
    if (error instanceof WalletStreamRefused && (error.status === 401 || error.status === 403)) {
      streamOff = true;
      stopPoll();
      return;
    }
    const stable = openedAt !== undefined && Date.now() - openedAt > LIVE_STABLE_MS;
    if (stable) failures = 0;
    // A stream the lost network broke: the `online` event opens it again.
    if (!online()) return;
    startPoll();
    // A stable stream (wallet-api ends each after a while) is opened again at once; only a stream that did not last
    // waits, so streams that end each other, such as those of too many devices, never spin.
    if (stable) connect();
    else scheduleRetry();
  }

  // Waits for wallet-api's answer whether it offers the stream; one it does not offer ends like one it refuses. An answer
  // that never comes ends with the signal, as a dead stream does.
  function offered(ask: () => Promise<boolean>, signal: AbortSignal): Promise<void> {
    return new Promise((resolve, reject) => {
      signal.addEventListener('abort', () => reject(new Error('No answer whether the stream is offered')));
      ask().then((on) => {
        // The next connection asks for itself.
        if (signal.aborted) return;
        askOffer = undefined;
        if (on) resolve();
        else reject(new WalletStreamRefused(403, undefined));
      }, reject);
    });
  }

  function connect(): void {
    if (streamOff || connection !== undefined || retryTimer !== undefined || !visible() || !online()) return;
    const current = new AbortController();
    connection = current;
    let openedAt: number | undefined;
    const open = () => {
      armHeartbeat(current);
      return openWalletEventStream(token, {
        signal: current.signal,
        onOpen: () => {
          if (connection !== current) return;
          openedAt = Date.now();
          stopPoll();
          setStreamOpen(true);
        },
        onActivity: () => armHeartbeat(current),
        onEvent: ({ event, data }) => {
          if (connection !== current || (event !== 'ready' && event !== 'changed')) return;
          const kinds = event === 'changed' ? changedKinds(data) : undefined;
          if (kinds === undefined || kinds.includes(SPARK_KIND)) publishSparkEvent();
          if (kinds === undefined || kinds.some((kind) => kind !== SPARK_KIND)) refresh();
        },
      });
    };
    armHeartbeat(current);
    (askOffer === undefined ? open() : offered(askOffer, current.signal).then(open)).then(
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
    stopPoll();
    clearTimeout(refreshTimer);
    refreshTimer = undefined;
  };
}

/**
 * Runs the live updates while the wallet session `token` is open (unlocked) and the switch walletLiveUpdates is on. The
 * stream runs only when wallet-api's config offers it; a config that cannot be read is asked again until it answers.
 */
export function usePasskeyLiveUpdates(token: string | undefined): void {
  const walletApi = useWalletApi(token);
  const walletApiRef = useRef(walletApi);
  walletApiRef.current = walletApi;

  useEffect(() => {
    if (token === undefined || !FeatureFlags.walletLiveUpdates) return;
    return startLiveUpdates(token, async () => liveUpdatesOffered(await walletApiRef.current.getConfig()));
  }, [token]);
}
