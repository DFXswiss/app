import type {
  SparkWalletFollowReceiveOptions,
  SparkWalletReceiveResult,
  SparkWalletSession,
  WalletSparkReceive,
  WalletSparkState,
} from '@dfx.swiss/core';
import type { SparkWalletInterface } from '@dfx.swiss/react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { isLiveStreamOpen, subscribeLiveStream, subscribeSparkEvents, useLiveStreamOpen } from './passkey-live';
import {
  readSparkIncoming,
  readSparkRefresh,
  SparkComparison,
  type SparkIncoming,
  type SparkRefresh,
  type SparkRefreshOutcome,
} from './passkey-spark-refresh';

// The open Spark wallet follows wallet-api's events (passkey-live.ts, kind `spark`): each one is read at once, one read at
// a time and one more after it for whatever arrived meanwhile. While the stream is open and wallet-api sends those events
// (its constant `sparkRefresh`), no timer stands between an event and the screen. The timers here are the fallback only:
// for a wallet-api without the events, while the stream is down, and to repeat a read that failed.

/** How often the wallet reads without events (an older wallet-api, or the stream is down), as before. */
export const SPARK_FALLBACK_READ_MS = 15_000;
/** How often an invoice is read without events, as the package does by itself. */
export const SPARK_FALLBACK_RECEIVE_MS = 5_000;
/** How often the state alone is read while a comparison runs and the stream is down. */
export const SPARK_COMPARE_READ_MS = 1_000;
/** The first repeat of a read that failed; it doubles up to SPARK_FALLBACK_READ_MS. */
export const SPARK_RETRY_READ_MS = 1_000;
// The package calls an invoice expired only on a read a minute after its end; the read here comes right after that.
const RECEIVE_GRACE_MS = 61_000;
const MAX_TIMEOUT_MS = 2 ** 31 - 1;

/** What the state of wallet-api says beyond what the package's hook hands on. */
export interface SparkStateExtras {
  incoming?: SparkIncoming;
  refresh?: SparkRefresh;
}

export interface SparkLink {
  /** The session of the device, for useSparkWallet: its reads of the state and of an invoice go through this link. */
  session: SparkWalletSession;
  /** The extras of the newest state read that arrived. */
  extras: () => SparkStateExtras;
  /** Ends every follow of an invoice whose caller has left it (`stopped`), which no event tells. */
  leaveStopped: () => void;
}

function pageReads(): boolean {
  return document.visibilityState !== 'hidden' && navigator.onLine !== false;
}

/**
 * Wraps the device's session: every read of the state is kept with its extras, and an invoice is followed by events
 * while `eventDriven()`, else every SPARK_FALLBACK_RECEIVE_MS. Everything else goes to the session as it is; each read
 * of an invoice is the session's own, with its check of the payment request.
 */
export function linkSparkSession(session: SparkWalletSession, eventDriven: () => boolean): SparkLink {
  let extras: SparkStateExtras = {};
  let asked = 0;
  let shown = 0;
  const follows = new Set<() => void>();

  async function state(): Promise<WalletSparkState> {
    const read = ++asked;
    const answer = await session.state();
    // An older read that arrives later says nothing new.
    if (read > shown) {
      shown = read;
      const { wallet, refresh } = answer as { wallet?: { incoming?: unknown }; refresh?: unknown };
      extras = { incoming: readSparkIncoming(wallet?.incoming), refresh: readSparkRefresh(refresh) };
    }
    return answer;
  }

  // Reads the invoice once: the session's own follow, stopped after its first read.
  function readOnce(id: string, onUpdate?: (receive: WalletSparkReceive) => void): Promise<SparkWalletReceiveResult> {
    return session.followReceive(id, { intervalMs: 0, stopped: () => true, onUpdate });
  }

  async function followReceive(
    id: string,
    { stopped, onUpdate }: SparkWalletFollowReceiveOptions = {},
  ): Promise<SparkWalletReceiveResult> {
    // An event during a read counts for the next one.
    let events = 0;
    let wake: (() => void) | undefined;
    const signal = (): void => {
      events += 1;
      wake?.();
    };
    const subscriptions = [subscribeSparkEvents(signal), subscribeLiveStream(signal)];
    const leave = (): void => subscriptions.forEach((end) => end());
    const leaveIfStopped = (): void => {
      if (!stopped?.()) return;
      leave();
      wake?.();
    };
    follows.add(leaveIfStopped);
    // Waits for the next event; without events, and after a read that did not arrive, at most the fallback's pause.
    // With events only the end of the invoice, which no event announces, ends the wait by the clock.
    const pause = (seen: number, receive: WalletSparkReceive, lost: boolean): Promise<void> =>
      new Promise((resolve) => {
        if (events !== seen) return resolve();
        const expiry = Date.parse(receive.invoiceExpiresAt ?? '');
        const end = Number.isNaN(expiry) ? MAX_TIMEOUT_MS : expiry + RECEIVE_GRACE_MS - Date.now();
        const timer = setTimeout(
          () => wake?.(),
          eventDriven() && !lost
            ? Math.min(Math.max(end, SPARK_FALLBACK_RECEIVE_MS), MAX_TIMEOUT_MS)
            : SPARK_FALLBACK_RECEIVE_MS,
        );
        wake = () => {
          wake = undefined;
          clearTimeout(timer);
          resolve();
        };
      });
    try {
      let seen = events;
      let lost = false;
      let last = await readOnce(id, onUpdate);
      // Asked before each wait, since the caller may have left during the read, and again after it.
      while (last.outcome === 'stopped' && !stopped?.()) {
        await pause(seen, last.receive, lost);
        if (stopped?.()) break;
        seen = events;
        if (!pageReads()) continue;
        try {
          last = await readOnce(id, onUpdate);
          lost = false;
        } catch (error) {
          // A read that did not arrive is asked again; any other failure ends the follow, as in the package.
          if ((error as { statusCode?: unknown } | null)?.statusCode !== 0) throw error;
          lost = true;
        }
      }
      return last;
    } finally {
      follows.delete(leaveIfStopped);
      leave();
    }
  }

  return {
    session: new Proxy(session, {
      get(target, property) {
        if (property === 'state') return state;
        if (property === 'followReceive') return followReceive;
        const value: unknown = Reflect.get(target, property, target);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    }),
    extras: () => extras,
    leaveStopped: () => [...follows].forEach((leaveIfStopped) => leaveIfStopped()),
  };
}

/** Runs `read` for every call, but never twice at once: calls during a read are answered by one more read after it. */
export function singleFlight(read: () => Promise<unknown>): () => void {
  let reading = false;
  let again = false;
  const run = (): void => {
    if (reading) {
      again = true;
      return;
    }
    reading = true;
    const ended = (): void => {
      reading = false;
      if (!again) return;
      again = false;
      run();
    };
    read().then(ended, ended);
  };
  return run;
}

/** The session of the device wrapped for the events; undefined while there is none. */
export function useSparkLink(session: SparkWalletSession | undefined, offered: boolean): SparkLink | undefined {
  const offeredRef = useRef(offered);
  offeredRef.current = offered;
  return useMemo(() => session && linkSparkSession(session, () => offeredRef.current && isLiveStreamOpen()), [session]);
}

export interface SparkLive {
  /** A comparison with the Spark network runs. */
  comparing: boolean;
  incoming?: SparkIncoming;
  /** The user asks for a comparison; undefined while this wallet-api offers none. */
  compare?: () => Promise<SparkRefreshOutcome> | undefined;
}

/**
 * Keeps the Spark wallet of `link` current: reads it on every event, and runs the comparison with the Spark network when
 * the session starts to run and when the user asks for it. `offered`: wallet-api has the route and sends the events.
 * `account`: the account of the open wallet.
 */
export function useSparkLive(
  link: SparkLink | undefined,
  wallet: SparkWalletInterface,
  offered: boolean,
  account: string,
  request: () => Promise<unknown>,
): SparkLive {
  const streamOpen = useLiveStreamOpen();
  const [comparing, setComparing] = useState(false);
  const [incoming, setIncoming] = useState<SparkIncoming>();
  const [comparison, setComparison] = useState<SparkComparison>();
  const refreshRef = useRef(wallet.refresh);
  refreshRef.current = wallet.refresh;
  const requestRef = useRef(request);
  requestRef.current = request;
  // The reads in a row that failed, and the read counted last: the hook reports each end with a new balance object.
  const failures = useRef(0);
  const counted = useRef(wallet.balance);
  const read = useMemo(() => singleFlight(() => refreshRef.current()), [link]);

  useEffect(() => (link ? subscribeSparkEvents(read) : undefined), [link, read]);

  useEffect(() => {
    if (!link || !offered) return undefined;
    const current = new SparkComparison({
      account,
      live: isLiveStreamOpen,
      request: () => requestRef.current(),
      onRunning: setComparing,
    });
    setComparison(current);
    return () => {
      current.dispose();
      setComparison(undefined);
    };
  }, [link, offered, account]);

  // The invoice on the screen changed, was left, or the wallet closed: a follow nobody waits for ends now. The hook of
  // the package has marked it as stopped by then, its own effect comes first.
  const { receiving } = wallet;
  useEffect(() => link?.leaveStopped(), [link, receiving]);
  useEffect(() => (link ? () => link.leaveStopped() : undefined), [link]);

  const running = wallet.session.status === 'running';
  useEffect(() => comparison?.follow(wallet.session.status), [comparison, wallet.session.status]);

  // The end of a read, whoever started it: the extras show together with the balance and the payments of that read.
  const { balance, payments } = wallet;
  const failed = balance.errorCode !== undefined || payments.errorCode !== undefined;
  useEffect(() => {
    if (balance.loading) return;
    if (counted.current !== balance) {
      counted.current = balance;
      failures.current = failed ? failures.current + 1 : 0;
    }
    const extras = link ? link.extras() : {};
    setIncoming((before) =>
      before?.count === extras.incoming?.count && before?.amountSats === extras.incoming?.amountSats
        ? before
        : extras.incoming,
    );
    comparison?.seen(extras.refresh);
  }, [link, balance, comparison]);

  // The next read, where no event brings it. A further page of payments that failed (no read of the wallet, so not
  // counted above) is repeated with the first pause.
  useEffect(() => {
    if (balance.loading || !running) return undefined;
    let pause: number | undefined;
    if (failed) {
      pause = Math.min(SPARK_RETRY_READ_MS * 2 ** Math.max(failures.current - 1, 0), SPARK_FALLBACK_READ_MS);
    } else if (!offered || !streamOpen) pause = SPARK_FALLBACK_READ_MS;
    if (pause === undefined) return undefined;
    const timer = setTimeout(read, pause);
    return () => clearTimeout(timer);
  }, [balance, payments, failed, running, streamOpen, offered, read]);

  // Without the stream, the end of a comparison is asked for: the state alone, once a second. What it brought to the
  // wallet is then read once, with the payments and the sends. A hidden or offline page asks nothing, and asks at once
  // when it may read again.
  const asks = comparing && running && !streamOpen;
  useEffect(() => {
    if (!link || !comparison || !asks) return undefined;
    let left = false;
    let held = false;
    let timer: ReturnType<typeof setTimeout>;
    const next = (): void => {
      timer = setTimeout(ask, SPARK_COMPARE_READ_MS);
    };
    const ended = (): void => {
      if (left) return;
      if (comparison.seen(link.extras().refresh)) read();
      else next();
    };
    const ask = (): void => {
      held = !pageReads();
      // A state that did not arrive is asked for again.
      if (!held) link.session.state().then(ended, ended);
    };
    const back = (): void => {
      if (held) ask();
    };
    next();
    window.addEventListener('online', back);
    document.addEventListener('visibilitychange', back);
    return () => {
      left = true;
      clearTimeout(timer);
      window.removeEventListener('online', back);
      document.removeEventListener('visibilitychange', back);
    };
  }, [link, comparison, asks, read]);

  const compare = useMemo(() => (comparison ? () => comparison.ask() : undefined), [comparison]);
  return { comparing, ...(incoming ? { incoming } : {}), ...(compare ? { compare } : {}) };
}
