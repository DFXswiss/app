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

// The contact book has an event of its own: wallet-api names the kind `contacts` in `changed` whenever a contact of the
// account was created, changed or deleted (DFXswiss/wallet-api#474), on this device or another one. A wallet-api that
// sends it says so in `features.contactEvents` of its config, and the wallet has a contact book only then
// (passkey-contacts-api.ts, CONTACTS_FEATURE): the routes of an instance without the event open nothing. The contacts
// version below rises on that event alone, not on an event of another kind, and on every occasion on which events may
// have been missed: each `ready`, the focus, the tab visible again, the browser online again. The safety poll never
// raises it.

let liveVersion = 0;
let contactsVersion = 0;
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
 * Raises the live version at once: every screen of the open wallet loads its data again. `polled`: only the safety poll
 * asked for it. `contacts`: the contacts may have changed too (their event, or an occasion on which events may have been
 * missed), so the contacts version rises as well; never for the safety poll.
 */
export function publishLiveVersion(polled = false, contacts = true): void {
  liveVersion += 1;
  if (!polled && contacts) contactsVersion += 1;
  liveListeners.forEach((listener) => listener());
}

/** The live version, for a screen that loads its data again when it changes. */
export function useLiveVersion(): number {
  return useSyncExternalStore(subscribeLiveVersion, getLiveVersion, getLiveVersion);
}

const getContactsVersion = (): number => contactsVersion;

/**
 * The version of the contact book, for every place that shows contacts: it changes when wallet-api's stream names the
 * kind `contacts`, on each `ready`, on focus, when the tab shows again and when the browser is online again. No timer
 * and no event of another kind changes it.
 */
export function useContactsVersion(): number {
  return useSyncExternalStore(subscribeLiveVersion, getContactsVersion, getContactsVersion);
}

/**
 * Whether a `changed` of the stream concerns the contacts: its `kinds` name `contacts`. Data that cannot be read, or
 * that names no list of kinds, counts as every kind, so no change is lost to a payload this version does not know.
 */
export function namesContacts(data: string): boolean {
  try {
    const kinds: unknown = (JSON.parse(data) as { kinds?: unknown }).kinds;
    return !Array.isArray(kinds) || kinds.includes('contacts');
  } catch {
    return true;
  }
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
 * on focus and visibility. Returns the stop, which ends everything it started.
 */
export function startLiveUpdates(token: string, stream: boolean): () => void {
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

  // Whether only the safety poll asked for the pending load, and whether it concerns the contacts too.
  let polled = true;
  let contactsDue = false;

  function schedule(): void {
    if (stopped || refreshTimer !== undefined || !online()) return;
    refreshTimer = setTimeout(() => {
      refreshTimer = undefined;
      const onlyPolled = polled;
      const contacts = contactsDue;
      polled = true;
      contactsDue = false;
      if (online()) publishLiveVersion(onlyPolled, contacts);
    }, LIVE_DEBOUNCE_MS);
  }

  // `contacts`: false only for an event of the stream that names other kinds than the contacts.
  function refresh(contacts = true): void {
    polled = false;
    if (contacts) contactsDue = true;
    schedule();
  }

  const onFocus = (): void => refresh();

  function stopPoll(): void {
    clearInterval(pollTimer);
    pollTimer = undefined;
  }

  // The safety poll, only while the stream is down.
  function startPoll(): void {
    if (pollTimer !== undefined) return;
    pollTimer = setInterval(schedule, LIVE_FALLBACK_POLL_MS);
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

  function connect(): void {
    if (streamOff || connection !== undefined || retryTimer !== undefined || !visible() || !online()) return;
    const current = new AbortController();
    connection = current;
    let openedAt: number | undefined;
    armHeartbeat(current);
    openWalletEventStream(token, {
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
        // `ready`, and a `changed` whose kinds cannot be read: events may have been missed, so everything loads, the
        // contacts too. Otherwise the contacts load only when the event names them.
        const kinds = event === 'changed' ? changedKinds(data) : undefined;
        if (kinds === undefined || kinds.includes(SPARK_KIND)) publishSparkEvent();
        if (kinds === undefined || kinds.some((kind) => kind !== SPARK_KIND))
          refresh(kinds === undefined || namesContacts(data));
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
  window.addEventListener('focus', onFocus);
  window.addEventListener('offline', onOffline);
  window.addEventListener('online', onOnline);
  connect();

  return () => {
    stopped = true;
    document.removeEventListener('visibilitychange', onVisibility);
    window.removeEventListener('focus', onFocus);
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
 * stream runs only when wallet-api's config offers it. A config that cannot be read leaves the refresh on focus and
 * visibility for the moment and is read again, after 1 s, 2 s, 4 s ... up to 30 s, until it answers: the desk reads the
 * config on its own and may open what needs the stream (the contact book) meanwhile, so one failed reading must not
 * leave the session without it. The stream that then starts sends `ready`, on which everything loads once, the contacts
 * too. While the browser is offline the config is not asked; the `online` event asks at once.
 */
export function usePasskeyLiveUpdates(token: string | undefined): void {
  const walletApi = useWalletApi(token);
  const walletApiRef = useRef(walletApi);
  walletApiRef.current = walletApi;

  useEffect(() => {
    if (token === undefined || !FeatureFlags.walletLiveUpdates) return;
    let stop: (() => void) | undefined;
    let cancelled = false;
    let failures = 0;
    let retryTimer: Timer | undefined;

    function begin(stream: boolean): void {
      stop?.();
      stop = startLiveUpdates(token as string, stream);
    }

    function readConfig(): void {
      clearTimeout(retryTimer);
      retryTimer = undefined;
      Promise.resolve()
        .then(() => walletApiRef.current.getConfig())
        .then(
          (config) => {
            if (cancelled) return;
            window.removeEventListener('online', readConfig);
            begin(liveUpdatesOffered(config));
          },
          () => {
            if (cancelled) return;
            // Until the config answers: the refresh on focus and visibility, without the stream.
            if (!stop) {
              begin(false);
              window.addEventListener('online', readConfig);
            }
            if (navigator.onLine === false) return;
            const delay = Math.min(LIVE_BACKOFF_MAX_MS, LIVE_BACKOFF_MIN_MS * 2 ** failures);
            failures += 1;
            retryTimer = setTimeout(readConfig, delay);
          },
        );
    }

    readConfig();
    return () => {
      cancelled = true;
      clearTimeout(retryTimer);
      window.removeEventListener('online', readConfig);
      stop?.();
    };
  }, [token]);
}
