import type {
  SparkWalletFollowReceiveOptions,
  SparkWalletReceiveResult,
  SparkWalletSession,
  WalletSparkPayment,
  WalletSparkReceive,
  WalletSparkState,
} from '@dfx.swiss/core';
import type { SparkWalletInterface } from '@dfx.swiss/react';
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import {
  isLiveStreamOpen,
  liveVersionPolled,
  subscribeLiveStream,
  subscribeLiveVersion,
  subscribeSparkEvents,
  useLiveStreamOpen,
} from './passkey-live';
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
// for a wallet-api without the events, while the stream is down, and to repeat a read that failed. A wallet-api without
// the events may still announce the same change by another kind (the portfolio, the history), so the wallet then reads
// with every other live event as well. The constant may be from before wallet-api was rolled back: a missing route (404), or a state that names no `refresh`, tells that too.

/** How often the wallet reads without events (an older wallet-api, or the stream is down), as before. */
export const SPARK_FALLBACK_READ_MS = 15_000;
/** How often an invoice is read without events, as the package does by itself. */
export const SPARK_FALLBACK_RECEIVE_MS = 5_000;
/** How often the state alone is read while a comparison runs and the stream is down. */
export const SPARK_COMPARE_READ_MS = 1_000;
/** The first repeat of a read that failed; it doubles up to SPARK_FALLBACK_READ_MS. */
export const SPARK_RETRY_READ_MS = 1_000;
/** How long one read may take. As long as the pause without events: the reads by the clock gave up a read by then too. */
export const SPARK_READ_DEADLINE_MS = 15_000;
/**
 * How long a request for an older page of payments may be on its way before a read of the wallet that came after it
 * gets a second request beside it: what an event tells does not wait for a request that does not settle.
 */
export const SPARK_SECOND_REQUEST_MS = 1_000;
/** How many payments "Show more" adds: the page of the package (its SPARK_WALLET_PAYMENTS_LIMIT). */
export const SPARK_PAGE_SIZE = 20;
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
  /** Every follow of an invoice reads now, and waits anew by what `eventDriven()` then answers. */
  readInvoices: () => void;
  /** Whether wallet-api turned out to be an older one, without the events, whatever its config said. */
  isOlder: () => boolean;
  /** The route of the comparison is missing: an older wallet-api, for as long as this session lasts. */
  markOlder: () => void;
  subscribeOlder: (listener: () => void) => () => void;
  /**
   * An older page of payments turned out to be another than the one the wallet was answered with: read it again. While
   * nobody listens the wallet is closed: the repeat of a failed read of such a page ends, and none starts.
   */
  subscribePayments: (listener: () => void) => () => void;
  /**
   * Whether the session of the wallet runs, which the link takes as not running until it is told. While it does not,
   * the repeat of a failed read of an older page of payments holds back, as the repeat of a failed read of the wallet.
   */
  sessionRuns: (runs: boolean) => void;
  /** The `count` payments read so far that follow `payment`, fewer only at the end of the list; undefined while unread. */
  paymentsAfter: (payment: WalletSparkPayment, count: number) => WalletSparkPayment[] | undefined;
  /** When the wallet last waited for the page behind its first `count` payments and got it; 0 while it never did. */
  answeredAt: (count: number) => number;
  /** The user asks for a page anew: no answer to a request before this counts for `answeredAt` any more. */
  forgetAnswers: () => void;
}

function pageReads(): boolean {
  return document.visibilityState !== 'hidden' && navigator.onLine !== false;
}

// The answer of `read`, or after SPARK_READ_DEADLINE_MS a failure like the one of an answer that was lost on the way (the
// package's `statusCode` 0). What `read` answers later reaches nobody. The session's reads take no signal to end them.
async function bounded<T>(read: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(
      () => reject(Object.assign(new Error('No answer in time'), { statusCode: 0 })),
      SPARK_READ_DEADLINE_MS,
    );
  });
  try {
    return await Promise.race([read, late]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Wraps the device's session: every read of the state is kept with its extras, and an invoice is followed by events
 * while `eventDriven()` and wallet-api is no older one, else every SPARK_FALLBACK_RECEIVE_MS. Every read has a deadline
 * (`bounded`), so one that never ends holds up no other. Of the payments only the newest page is waited for; the older
 * pages are answered with what was read before and read again behind that, repeated while that read fails. Everything
 * else goes to the session as it is; each read of an invoice is the session's own, with its check of the payment request.
 */
export function linkSparkSession(session: SparkWalletSession, eventDriven: () => boolean): SparkLink {
  let extras: SparkStateExtras = {};
  let asked = 0;
  let shown = 0;
  // The route was missing: for good. The state names no `refresh`: until one does, since wallet-api may be updated again.
  let routeMissing = false;
  let refreshUnnamed = false;
  const follows = new Set<{ leaveIfStopped: () => void; signal: () => void }>();
  const olderListeners = new Set<() => void>();

  const isOlder = (): boolean => routeMissing || refreshUnnamed;
  const readInvoices = (): void => [...follows].forEach(({ signal }) => signal());

  function learn(change: () => void): void {
    const before = isOlder();
    change();
    if (isOlder() === before) return;
    // They may be waiting for an event that never comes.
    if (isOlder()) readInvoices();
    [...olderListeners].forEach((listener) => listener());
  }

  async function state(): Promise<WalletSparkState> {
    const read = ++asked;
    const answer = await bounded(session.state());
    // An older read that arrives later says nothing new.
    if (read > shown) {
      shown = read;
      const { wallet, refresh } = answer as { wallet?: { incoming?: unknown }; refresh?: unknown };
      extras = { incoming: readSparkIncoming(wallet?.incoming), refresh: readSparkRefresh(refresh) };
      // A wallet-api with the events always names it, null before the first comparison.
      learn(() => (refreshUnnamed = refresh === undefined));
    }
    return answer;
  }

  // The package reads every page of payments the list shows again with each read of the wallet, one after the other,
  // and shows the balance only when all of them answered. So only the newest page is waited for: an older page is
  // answered at once with what was read before, moved by what the newest page brought, and is read again behind that
  // answer. Where that read says something else, the wallet is read once more, and then shows it.
  let known: WalletSparkPayment[] = [];
  // No payment follows the known ones: the last page read at their end was not full.
  let ended = false;
  // Counts the reads of the newest page that arrived: each may have moved every older page.
  let newest = 0;
  // The older pages that are read behind an answer, or wait for the repeat of such a read that failed, with what the
  // wallet was answered for each last. At most two requests for a page are on their way: the session's reads take no
  // signal to end one, so a request is never replaced, and a second one goes out only beside one that takes longer
  // than SPARK_SECOND_REQUEST_MS.
  interface Reread {
    served: WalletSparkPayment[];
    // The repeats by the clock in a row that followed a failure; an answer starts the count anew.
    failures: number;
    // Counts the requests sent for the page, and names the newest one that answered: an older one says nothing after it.
    sent: number;
    answered: number;
    // The newest request that ended, and whether it failed: what the repeat by the clock is decided by.
    ended: number;
    failed: boolean;
    // The requests on their way, each with the time it was sent and who sent it: the repeat by the clock, or a read of
    // the wallet.
    flying: Map<number, { at: number; byClock: boolean }>;
    // The wallet read the page after the newest request was sent: that request may say what was before the read.
    readSince: boolean;
    // The repeat by the clock after a failure, and the second request beside one that does not settle.
    timer?: ReturnType<typeof setTimeout>;
    second?: ReturnType<typeof setTimeout>;
  }
  const rereads = new Map<string, Reread>();
  // The repeats that are due and hold back, by page: the session does not run, or the page is hidden or offline.
  const held = new Map<string, () => void>();
  let runs = false;
  let watching = false;
  const paymentsListeners = new Set<() => void>();
  const paymentsChanged = (): void => [...paymentsListeners].forEach((listener) => listener());

  // Where a page asked for now belongs once it answers: behind the payment it follows, which a read of the newest page
  // may have moved meanwhile. A page behind a gap has no place among the known ones.
  function placeOf(offset: number): () => number | undefined {
    if (offset === 0) return () => 0;
    const before = known[offset - 1]?.id;
    return () => known.findIndex(({ id }) => id === before) + 1 || undefined;
  }

  function keep(offset: number | undefined, limit: number, page: WalletSparkPayment[]): void {
    if (offset === undefined) return;
    const read = new Set(page.map(({ id }) => id));
    const unread = ({ id }: WalletSparkPayment): boolean => !read.has(id);
    const full = page.length >= limit;
    const after = full ? known.slice(offset).filter(unread) : [];
    // Nothing follows the oldest payment of a list known to its end, also where this page brought that payment itself.
    const holdsOldest = known.slice(-1).some(({ id }) => read.has(id));
    known = [...known.slice(0, offset).filter(unread), ...page, ...after];
    ended = full ? ended && (after.length > 0 || holdsOldest) : true;
    if (offset === 0) newest += 1;
  }

  // When a page the wallet waited for answered last, by its offset: a new payment changes what it follows, not that.
  // Each click of the user starts a new one, and a request notes its answer in the one it started with.
  let answers = new Map<number, number>();

  async function readPage(offset: number, limit: number): Promise<WalletSparkPayment[]> {
    const place = placeOf(offset);
    const own = answers;
    const answer = await bounded(session.payments({ offset, limit }));
    // This answer is newer than a read behind an earlier answer of the page, and than its repeat: that one ends.
    endReread(`${offset}:${limit}`);
    own.set(offset, Date.now());
    keep(place(), limit, answer.payments);
    return answer.payments;
  }

  // Ends the read of an older page behind its answer: a repeat that waits is not made, an answer on its way counts no more.
  function endReread(key: string): void {
    const ended = rereads.get(key);
    clearTimeout(ended?.timer);
    clearTimeout(ended?.second);
    rereads.delete(key);
    held.delete(key);
    watch();
  }

  // The repeats that held back are made now, where the session runs and the page reads again.
  function goOn(): void {
    if (!runs || !pageReads()) return;
    const asks = [...held.values()];
    held.clear();
    watch();
    asks.forEach((ask) => ask());
  }

  // Follows the page only while a repeat holds back: it tells when the page shows or is online again.
  function watch(): void {
    const wanted = held.size > 0;
    if (wanted === watching) return;
    watching = wanted;
    if (wanted) {
      window.addEventListener('online', goOn);
      document.addEventListener('visibilitychange', goOn);
    } else {
      window.removeEventListener('online', goOn);
      document.removeEventListener('visibilitychange', goOn);
    }
  }

  // Reads an older page behind the answer that `served` gave for it. A read that failed is repeated like a failed read
  // of the wallet, after SPARK_RETRY_READ_MS doubled up to SPARK_FALLBACK_READ_MS: with the stream open nothing else
  // would ask again before the next event. Like that one it holds back while the session does not run, and like every
  // read by the clock while the page is hidden or offline, and is made at once when both allow it again. It ends when
  // a newer read of the page answered or the wallet closed; a read that fails with the wallet closed starts none.
  // The pause and the holding back are those of the repeat by the clock alone: a read of the wallet, which an event
  // starts, ends them and asks now. While a request of a read of the wallet is on its way, a further read sends none
  // and is remembered: that request was sent before the read and may say what was before it. So once it ended, answered
  // or failed, the page is asked for once more, once per remembered read, and a request that is still on its way
  // SPARK_SECOND_REQUEST_MS after it was sent gets a second one beside it. Behind a request of the repeat by the clock
  // no read waits: it gets its own request at once. The wallet reads once more only where an answer says something
  // else than it was answered last, or is of the list before a read of the newest page that no read of this page
  // followed: an answer that says what is shown tells nobody, so no row of reads feeds itself.
  function reread(offset: number, limit: number, served: WalletSparkPayment[]): void {
    const key = `${offset}:${limit}`;
    const mine: Reread = rereads.get(key) ?? {
      served,
      failures: 0,
      sent: 0,
      answered: 0,
      ended: 0,
      failed: false,
      flying: new Map(),
      readSince: false,
    };
    rereads.set(key, mine);
    mine.served = served;
    const ask = (byClock: boolean): void => {
      const request = ++mine.sent;
      const since = newest;
      const place = placeOf(offset);
      mine.readSince = false;
      mine.flying.set(request, { at: Date.now(), byClock });
      // The request is over, and with it the wait for a second one; whether its page is still read behind an answer.
      // A request that ends after one sent later ended says nothing of how the newest one went.
      const over = (failed: boolean): boolean => {
        mine.flying.delete(request);
        clearTimeout(mine.second);
        mine.second = undefined;
        if (rereads.get(key) !== mine) return false;
        if (request > mine.ended) {
          mine.ended = request;
          mine.failed = failed;
        }
        return true;
      };
      // What follows the end of a request, whichever it is: the request of a read of the wallet that came after the
      // newest one was sent, else nothing while another is on its way, else the repeat by the clock where the newest
      // request that ended failed. So a request that runs out late starts the repeat a failure before it left open.
      const next = (): void => {
        if (mine.readSince) return ask(false);
        if (mine.flying.size > 0) return;
        if (!mine.failed) {
          rereads.delete(key);
          return;
        }
        mine.failures += 1;
        mine.timer = setTimeout(
          again,
          Math.min(SPARK_RETRY_READ_MS * 2 ** (mine.failures - 1), SPARK_FALLBACK_READ_MS),
        );
      };
      void bounded(session.payments({ offset, limit })).then(
        (answer) => {
          if (!over(false)) return;
          let tell = false;
          // After the answer of a request sent later, this one says nothing newer.
          if (request > mine.answered) {
            mine.answered = request;
            mine.failures = 0;
            if (since === newest) {
              keep(place(), limit, answer.payments);
              tell = JSON.stringify(answer.payments) !== JSON.stringify(mine.served);
              // The wallet is told of this page once: a request that follows is compared with it.
              mine.served = answer.payments;
            } else {
              // The newest page was read meanwhile: this answer is of the list before it. Where no read of this page
              // followed and no later request is on its way, the wallet asks once more; else that request says it.
              tell = !mine.readSince && ![...mine.flying.keys()].some((other) => other > request);
            }
          }
          next();
          if (tell) paymentsChanged();
        },
        () => {
          if (!over(true)) return;
          // The wallet closed before this read started: nobody is left to repeat it for.
          if (paymentsListeners.size === 0) return endReread(key);
          next();
        },
      );
    };
    const repeat = (): void => ask(true);
    const again = (): void => {
      if (runs && pageReads()) return repeat();
      held.set(key, repeat);
      watch();
    };
    if (mine.flying.size === 0) {
      // Nothing is on its way: a repeat that waits for its pause or holds back is replaced by the request of this read.
      clearTimeout(mine.timer);
      held.delete(key);
      watch();
      return ask(false);
    }
    mine.readSince = true;
    // The second request beside the one on its way, by this read or by the clock: whichever comes first ends the wait
    // of the other, and with two on their way none is sent.
    const beside = (): void => {
      clearTimeout(mine.second);
      mine.second = undefined;
      if (mine.flying.size < 2) ask(false);
    };
    // The wait of a second holds behind a request that a read of the wallet sent. The repeat by the clock asked for
    // itself, at a time no read chose: a read never waits behind its request, which may be one that does not settle.
    const [behind] = [...mine.flying.values()].filter(({ byClock }) => !byClock);
    const wait = behind ? behind.at + SPARK_SECOND_REQUEST_MS - Date.now() : 0;
    if (wait <= 0) return beside();
    mine.second ??= setTimeout(beside, wait);
  }

  const payments: SparkWalletSession['payments'] = async (query) => {
    const { offset = 0, limit } = query ?? {};
    // The package always names the size of a page; a read without one is none of its list.
    if (limit === undefined) return bounded(session.payments(query));
    if (offset === 0) return { payments: await readPage(0, limit) };
    const served = known.slice(offset, offset + limit);
    // Not read before, or not to its end: there is nothing to answer with yet. Right behind a list known to its end the
    // answer is known too: an empty page.
    const nothing = served.length === 0 && offset !== known.length;
    if (nothing || (served.length < limit && !ended)) return { payments: await readPage(offset, limit) };
    reread(offset, limit, served);
    return { payments: served };
  };
  const sends: SparkWalletSession['sends'] = (query) => bounded(session.sends(query));

  // Reads the invoice once: the session's own follow, stopped after its first read.
  async function readOnce(
    id: string,
    onUpdate?: (receive: WalletSparkReceive) => void,
  ): Promise<SparkWalletReceiveResult> {
    let over = false;
    const update = (receive: WalletSparkReceive): void => {
      if (!over) onUpdate?.(receive);
    };
    try {
      return await bounded(session.followReceive(id, { intervalMs: 0, stopped: () => true, onUpdate: update }));
    } finally {
      over = true;
    }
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
    const follow = { leaveIfStopped, signal };
    follows.add(follow);
    // Waits for the next event; without events, and after a read that did not arrive, at most the fallback's pause.
    // With events only the end of the invoice, which no event announces, ends the wait by the clock.
    const pause = (seen: number, receive: WalletSparkReceive | undefined, lost: boolean): Promise<void> =>
      new Promise((resolve) => {
        if (events !== seen) return resolve();
        const expiry = Date.parse(receive?.invoiceExpiresAt ?? '');
        const end = Number.isNaN(expiry) ? MAX_TIMEOUT_MS : expiry + RECEIVE_GRACE_MS - Date.now();
        const timer = setTimeout(
          () => wake?.(),
          eventDriven() && !isOlder() && !lost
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
      let last: SparkWalletReceiveResult | undefined;
      let lost: unknown;
      // The first read like every later one: one that did not arrive is asked again, so its late answer is not needed.
      const read = async (): Promise<void> => {
        try {
          last = await readOnce(id, onUpdate);
          lost = undefined;
        } catch (error) {
          // A read that did not arrive is asked again; any other failure ends the follow, as in the package.
          if ((error as { statusCode?: unknown } | null)?.statusCode !== 0) throw error;
          lost = error;
        }
      };
      await read();
      // Asked before each wait, since the caller may have left during the read, and again after it.
      while ((last === undefined || last.outcome === 'stopped') && !stopped?.()) {
        await pause(seen, last?.receive, lost !== undefined);
        if (stopped?.()) break;
        seen = events;
        if (pageReads()) await read();
      }
      // The caller left before any read arrived: there is no invoice to answer with.
      if (last === undefined) throw lost;
      return last;
    } finally {
      follows.delete(follow);
      leave();
    }
  }

  return {
    session: new Proxy(session, {
      get(target, property) {
        if (property === 'state') return state;
        if (property === 'payments') return payments;
        if (property === 'sends') return sends;
        if (property === 'followReceive') return followReceive;
        const value: unknown = Reflect.get(target, property, target);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    }),
    extras: () => extras,
    leaveStopped: () => [...follows].forEach(({ leaveIfStopped }) => leaveIfStopped()),
    readInvoices,
    isOlder,
    markOlder: () => learn(() => (routeMissing = true)),
    subscribeOlder: (listener) => {
      olderListeners.add(listener);
      return () => {
        olderListeners.delete(listener);
      };
    },
    subscribePayments: (listener) => {
      paymentsListeners.add(listener);
      return () => {
        paymentsListeners.delete(listener);
        // The wallet closed: nobody is left to read again for, so no older page is asked for any more.
        if (paymentsListeners.size === 0) [...rereads.keys()].forEach(endReread);
      };
    },
    sessionRuns: (now) => {
      runs = now;
      goOn();
    },
    paymentsAfter: ({ id }, count) => {
      const place = known.findIndex((payment) => payment.id === id);
      const after = known.slice(place + 1, place + 1 + count);
      // Fewer may be what a new payment pushed out of the newest page: no answer for the page behind it.
      return place >= 0 && (ended || after.length === count) ? after : undefined;
    },
    answeredAt: (count) => answers.get(count) ?? 0,
    forgetAnswers: () => {
      answers = new Map();
    },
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
  const link = useMemo(
    () => session && linkSparkSession(session, () => offeredRef.current && isLiveStreamOpen()),
    [session],
  );
  // A later config may take the events away while an invoice waits for one.
  useEffect(() => {
    if (!offered) link?.readInvoices();
  }, [link, offered]);
  return link;
}

const noLink = (): (() => void) => () => undefined;

type FailingPart = 'payments' | 'sends';

// A part of the wallet without the failure of a background read: what was read before stays, and the read is repeated.
// Before the first read there is nothing to keep, so a failure is said.
function quiet<T extends { loadedAt: number | null; errorCode?: string }>(part: T): T {
  if (part.errorCode === undefined || part.loadedAt === null) return part;
  return { ...part, errorCode: undefined };
}

/**
 * The Spark wallet as the screens show it: a failed background read is not said (CONTRIBUTING.md, `walletLiveUpdates`).
 * The two failures the package reports in the same place after an action of the user still are, until a read succeeds:
 * a further page of payments that did not load, and an unfinished payment that could not be declined.
 */
export function useQuietSparkWallet(wallet: SparkWalletInterface): SparkWalletInterface {
  const own = useRef({ payments: { asked: false, running: 0 }, sends: { asked: false, running: 0 } });
  const { payments, sends } = wallet;
  useEffect(() => {
    const parts: [FailingPart, { errorCode?: string }][] = [
      ['payments', payments],
      ['sends', sends],
    ];
    for (const [name, part] of parts) {
      const action = own.current[name];
      if (part.errorCode === undefined && action.running === 0) action.asked = false;
    }
  }, [payments, sends]);

  return useMemo(() => {
    const act = async (name: FailingPart, action: () => Promise<void>): Promise<void> => {
      const mine = own.current[name];
      mine.asked = true;
      mine.running += 1;
      try {
        await action();
      } finally {
        mine.running -= 1;
      }
    };
    return {
      ...wallet,
      balance: quiet(wallet.balance),
      payments: own.current.payments.asked ? wallet.payments : quiet(wallet.payments),
      sends: own.current.sends.asked ? wallet.sends : quiet(wallet.sends),
      loadMorePayments: () => act('payments', () => wallet.loadMorePayments()),
      declineOpenSend: (sendId: string) => act('sends', () => wallet.declineOpenSend(sendId)),
    };
  }, [wallet]);
}

// What wallet-api answered for the page behind the payments the list shows; undefined while it answered nothing. One
// page, as the package adds it: more would go again once the package has that page.
function answeredPage(link: SparkLink | undefined, items: WalletSparkPayment[]): WalletSparkPayment[] | undefined {
  const last = items[items.length - 1];
  return link && last && link.paymentsAfter(last, SPARK_PAGE_SIZE);
}

/**
 * Keeps a click on "Show more" over the reads of the wallet, which every event starts at once. The package ignores
 * loadMorePayments() while it reads the list, and a read that starts while a page loads drops that page. So the page is
 * asked for once the read ended, and the list says that it loads until then. No read waits for a page. A page that does
 * not answer is asked for again only until SPARK_READ_DEADLINE_MS after the first request of the click: the reads by the
 * clock overtake it each time before its own deadline. Then the list says that it failed, until the user asks again. A
 * page that did answer did not fail, however long the reads go on without a gap: `link` keeps it, the list shows it with
 * the next end of a read, and it is asked for until the package has it too. An answer `link` cannot show yet, because a
 * new payment moved the list and no newest page named it so far, starts that time anew, unless it answers a request of
 * an earlier click.
 */
export function useKeptShowMore(wallet: SparkWalletInterface, link: SparkLink | undefined): SparkWalletInterface {
  const [asked, setAsked] = useState(false);
  const [failed, setFailed] = useState(false);
  // When the page of the last click was asked for first; 0 until then.
  const firstAsk = useRef(0);
  const { payments, loadMorePayments } = wallet;
  useEffect(() => {
    // Another wallet, of which nothing was read yet: the failure was not its own.
    if (payments.loadedAt === null) setFailed(false);
    if (payments.loading) {
      // The read under way started while a page loaded: the package drops that page.
      if (!payments.loadingMore || asked) return;
      const since = Math.max(firstAsk.current, link?.answeredAt(payments.items.length) ?? 0);
      const waiting = Date.now() - since < SPARK_READ_DEADLINE_MS;
      if (waiting || answeredPage(link, payments.items)) setAsked(true);
      else setFailed(true);
      return;
    }
    if (!asked || payments.loadingMore) return;
    setAsked(false);
    firstAsk.current = firstAsk.current || Date.now();
    void loadMorePayments();
  }, [link, payments, asked]);

  return useMemo(() => {
    const ask = async (): Promise<void> => {
      firstAsk.current = 0;
      link?.forgetAnswers();
      setFailed(false);
      setAsked(true);
    };
    const shown = failed ? { ...wallet.payments, errorCode: 'page_timeout' } : wallet.payments;
    const loadingMore = asked || shown.loadingMore;
    const items = loadingMore ? [...shown.items, ...(answeredPage(link, shown.items) ?? [])] : shown.items;
    return {
      ...wallet,
      payments: { ...shown, items, loadingMore },
      loadMorePayments: ask,
      // "Try again" of the list reads the wallet: after such a failure it asks for the page too, behind that read.
      refresh: failed
        ? () => {
            void ask();
            return wallet.refresh();
          }
        : wallet.refresh,
    };
  }, [wallet, link, asked, failed]);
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
 * the session starts to run, when the page shows or is online again and when the user asks for it. `named`: wallet-api's
 * config says that it has the route and sends the events. `account`: the account of the open wallet.
 */
export function useSparkLive(
  link: SparkLink | undefined,
  wallet: SparkWalletInterface,
  named: boolean,
  account: string,
  request: () => Promise<unknown>,
): SparkLive {
  const older = useSyncExternalStore(link?.subscribeOlder ?? noLink, () => link?.isOlder() ?? false);
  const offered = named && !older;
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
  useEffect(() => link?.subscribePayments(read), [link, read]);
  // Without events of the kind `spark`, every other reason to load the open wallet is one to read this one too. The load
  // by the clock while the stream is down is none: the read by the clock below comes more often.
  useEffect(() => {
    if (!link || offered) return undefined;
    return subscribeLiveVersion(() => {
      if (!liveVersionPolled()) read();
    });
  }, [link, offered, read]);

  useEffect(() => {
    if (!link || !offered) return undefined;
    const current = new SparkComparison({
      account,
      live: isLiveStreamOpen,
      request: () => requestRef.current(),
      onRunning: setComparing,
      onEnded: read,
      onUnsupported: link.markOlder,
    });
    setComparison(current);
    const back = (): void => {
      if (pageReads()) current.back();
    };
    window.addEventListener('online', back);
    document.addEventListener('visibilitychange', back);
    return () => {
      window.removeEventListener('online', back);
      document.removeEventListener('visibilitychange', back);
      current.dispose();
      setComparison(undefined);
    };
  }, [link, offered, account, read]);

  // The invoice on the screen changed, was left, or the wallet closed: a follow nobody waits for ends now. The hook of
  // the package has marked it as stopped by then, its own effect comes first.
  const { receiving } = wallet;
  useEffect(() => link?.leaveStopped(), [link, receiving]);
  useEffect(() => (link ? () => link.leaveStopped() : undefined), [link]);

  const running = wallet.session.status === 'running';
  useEffect(() => comparison?.follow(wallet.session.status), [comparison, wallet.session.status]);
  useEffect(() => link?.sessionRuns(running), [link, running]);

  // The end of a read, whoever started it: the extras show together with the balance and the payments of that read.
  // The failure of an action of the user (useQuietSparkWallet) is no failed read: it changes no balance.
  const { balance, payments, sends } = wallet;
  useEffect(() => {
    if (balance.loading) return;
    if (counted.current !== balance) {
      counted.current = balance;
      const failed = [balance, payments, sends].some(({ errorCode }) => errorCode !== undefined);
      failures.current = failed ? failures.current + 1 : 0;
    }
    const extras = link ? link.extras() : {};
    setIncoming((before) =>
      before?.count === extras.incoming?.count && before?.amountSats === extras.incoming?.amountSats
        ? before
        : extras.incoming,
    );
    comparison?.seen(extras.refresh, 'wallet');
  }, [link, balance, comparison]);

  // The next read, where no event brings it.
  useEffect(() => {
    if (balance.loading || !running) return undefined;
    let pause: number | undefined;
    if (failures.current > 0) {
      pause = Math.min(SPARK_RETRY_READ_MS * 2 ** (failures.current - 1), SPARK_FALLBACK_READ_MS);
    } else if (!offered || !streamOpen) pause = SPARK_FALLBACK_READ_MS;
    if (pause === undefined) return undefined;
    const timer = setTimeout(read, pause);
    return () => clearTimeout(timer);
  }, [balance, running, streamOpen, offered, read]);

  // Without the stream, the end of a comparison is asked for: the state alone, once a second. What it brought to the
  // wallet is then read once, with the payments and the sends (`onEnded`, whichever answer told the end). A hidden or
  // offline page asks nothing, and asks at once when it may read again.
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
      // Where this was the end, the effect ends with it, and the next question with the effect.
      next();
      comparison.seen(link.extras().refresh, 'state');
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
  }, [link, comparison, asks]);

  const compare = useMemo(() => (comparison ? () => comparison.ask() : undefined), [comparison]);
  return { comparing, ...(incoming ? { incoming } : {}), ...(compare ? { compare } : {}) };
}
