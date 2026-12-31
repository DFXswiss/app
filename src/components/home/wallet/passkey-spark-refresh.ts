import type { SparkWalletSessionStatus } from '@dfx.swiss/core';
import { isWalletFeatureEnabled } from './passkey-wallet-features';

// The comparison of the Spark wallet with the Spark network (POST /v1/wallet/spark/refresh). wallet-api takes the
// request, answers at once and compares outside the request; the newest comparison of the account stands in its state
// (`refresh` of GET /v1/wallet/spark/state), and a live event tells when it changed. This file asks for a comparison,
// follows it to its end and says how it ended; it reads no state itself (passkey-spark-live.ts does) and decides nothing
// about a balance. All callers of this device share the one comparison under way, and wallet-api shares it between the
// devices of the account.

/** One comparison, as wallet-api names it. */
export interface SparkRefresh {
  id: string;
  status: 'running' | 'done' | 'failed';
  requestedAt: string;
  finishedAt: string | null;
  errorCode: string | null;
}

/** The transfers that arrived and are not part of the balance yet, as wallet-api counts them. */
export interface SparkIncoming {
  count: number;
  amountSats: number;
}

/**
 * How a comparison the user asked for ended: `done`; `failed` with wallet-api's code, or null where none is known, also
 * where its end never reached this device (it is never told as `done`); `limit`, refused because the account asked too
 * often, with the seconds until the next one; `none`, nothing to say (this wallet-api compares nothing on demand, or the
 * wallet closed meanwhile).
 */
export type SparkRefreshOutcome =
  { kind: 'done' } | { kind: 'failed'; code: string | null } | { kind: 'limit'; seconds: number } | { kind: 'none' };

/** Whether wallet-api compares on demand: its constant `sparkRefresh` in `features` of GET /v1/wallet/config. */
export function sparkRefreshOffered(config: object | undefined): boolean {
  return isWalletFeatureEnabled(config, 'sparkRefresh');
}

const STATUSES: readonly unknown[] = ['running', 'done', 'failed'];

/** The comparison an answer of wallet-api names; undefined when it names none that can be read. */
export function readSparkRefresh(value: unknown): SparkRefresh | undefined {
  const { id, status, requestedAt, finishedAt, errorCode } = (value ?? {}) as Record<string, unknown>;
  if (typeof id !== 'string' || typeof requestedAt !== 'string' || !STATUSES.includes(status)) return undefined;
  return {
    id,
    status: status as SparkRefresh['status'],
    requestedAt,
    finishedAt: typeof finishedAt === 'string' ? finishedAt : null,
    errorCode: typeof errorCode === 'string' ? errorCode : null,
  };
}

/** The incoming transfers an answer of wallet-api names; undefined for none, also from an older wallet-api. */
export function readSparkIncoming(value: unknown): SparkIncoming | undefined {
  const { count, amountSats } = (value ?? {}) as Record<string, unknown>;
  if (typeof count !== 'number' || typeof amountSats !== 'number' || count <= 0) return undefined;
  return { count, amountSats };
}

/** The newer of two comparisons: a state read before the request was stored never takes a newer one back. */
export function newerSparkRefresh(known: SparkRefresh | undefined, next: SparkRefresh): SparkRefresh {
  if (!known) return next;
  if (known.id === next.id) return known.status === 'running' ? next : known;
  return Date.parse(next.requestedAt) >= Date.parse(known.requestedAt) ? next : known;
}

// wallet-api ends every comparison after 90 seconds. Should its end never reach this device, the wait ends here. A
// request without an answer is given up after the same time, counted from its own start.
export const SPARK_REFRESH_DEADLINE_MS = 95_000;
/** wallet-api did not know the device session yet (409): the package announces it again, and the request goes once more. */
export const SPARK_REFRESH_RETRY_MS = 1_000;

/**
 * A comparison nobody asked for is sent at most this often per account. wallet-api allows an account ten starts a minute
 * over all its devices; without this floor a page that goes back and forth, or a session that keeps being retried, uses
 * them up and the user's own reload is refused.
 */
export const SPARK_AUTOMATIC_FLOOR_MS = 10_000;

// When this page last sent such a comparison, by account. In memory only: a new session of the same account (locked and
// opened again) keeps the floor, and nothing is stored on the device for it (CONTRIBUTING.md, "The device never stores
// wallet data").
const automaticStarts = new Map<string, number>();

/** For tests: as after a new page load. */
export function forgetSparkStarts(): void {
  automaticStarts.clear();
}

function justNow(at: number | undefined): boolean {
  return at !== undefined && Math.abs(Date.now() - at) < SPARK_AUTOMATIC_FLOOR_MS;
}

export interface SparkComparisonOptions {
  /** The account of the open wallet, for the floor of the comparisons nobody asked for. */
  account: string;
  /** Whether wallet-api's events arrive now: then this device learns of every change without a comparison. */
  live: () => boolean;
  /** POST /v1/wallet/spark/refresh of the open wallet; answers wallet-api's body. */
  request: () => Promise<unknown>;
  /** The comparison under way changed: `running` is what the wallet shows. */
  onRunning: (running: boolean) => void;
  /** A comparison ended, and no read of the wallet told it: what it brought is still to be read. */
  onEnded: () => void;
  /** The route is missing (404): an older wallet-api, which sends no events of the Spark wallet either. */
  onUnsupported: () => void;
}

/** Who named a comparison: a read of the whole wallet, a read of the state alone, or the answer of the request. */
export type SparkRefreshSource = 'wallet' | 'state' | 'request';

// Somebody who waits for the end of a comparison: of the one with this id, once it is known.
interface Waiter {
  id?: string;
  resolve: (outcome: SparkRefreshOutcome) => void;
}

// Who waits for the answer of the request itself.
const unnamed = ({ id }: Waiter): boolean => id === undefined;

/** Asks for comparisons of one Spark session and follows them. */
export class SparkComparison {
  private newest?: SparkRefresh;
  private waiting: Waiter[] = [];
  private asking = false;
  // The number of the newest request: the answer of one that was given up counts no more.
  private requests = 0;
  // The ends the state named while a request was on its way, by comparison: its answer may still call one running.
  private ends = new Map<string, SparkRefresh>();
  private unsupported = false;
  private disposed = false;
  private session: SparkWalletSessionStatus = 'idle';
  // A comparison runs or is waited for: the wallet shows it, and the deadline counts.
  private running = false;
  // The comparison whose end the wallet was read for last.
  private read?: string;
  private endedAt?: number;
  private deadline?: ReturnType<typeof setTimeout>;
  // The comparison the deadline counts for.
  private timed?: string;
  // The time of the request on its way, apart from the deadline: no comparison the state names changes it.
  private requestDeadline?: ReturnType<typeof setTimeout>;
  private retry?: ReturnType<typeof setTimeout>;

  constructor(private readonly options: SparkComparisonOptions) {}

  /**
   * The state of the device session. When it starts to run (the wallet was opened or unlocked, or came back to the
   * foreground) a comparison starts by itself, unless one was just made (`due`); how that one ends is not said to
   * anybody. Where the user already waits for one, it is the user's and always starts.
   */
  follow(session: SparkWalletSessionStatus): void {
    const before = this.session;
    this.session = session;
    if (session === 'running' && before !== 'running') {
      const asked = this.waiting.length > 0 && !this.compares();
      if (asked || this.due()) this.start();
    }
    // Without a session that comes up, nothing can be compared for those who wait for one.
    if ((session === 'stopped' || session === 'retrying') && !this.asking && !this.compares()) {
      this.settle({ kind: 'failed', code: null });
    }
    this.changed();
  }

  /**
   * The page shows or is online again. The device session may have run all the while, since it learns of a hidden page
   * only when its long poll of wallet-api ends (25 s), so this is a moment of its own; `follow` has the other.
   */
  back(): void {
    if (this.session === 'running' && this.due()) this.start();
  }

  /**
   * The user asks for a comparison; undefined when this wallet-api has none. One that is under way is shared; while the
   * session still starts, the comparison that follows its start is the answer.
   */
  ask(): Promise<SparkRefreshOutcome> | undefined {
    if (this.unsupported || this.disposed) return undefined;
    const id = this.compares() ? this.newest?.id : undefined;
    const answer = new Promise<SparkRefreshOutcome>((resolve) => this.waiting.push({ id, resolve }));
    if (id !== undefined) {
      // Shared: its end answers this caller too.
    } else if (this.session === 'running') this.start();
    else if (this.session === 'stopped' || this.session === 'retrying') this.settle({ kind: 'failed', code: null });
    this.changed();
    return answer;
  }

  /** The newest comparison an answer of wallet-api named, and which answer that was. */
  seen(refresh: SparkRefresh | undefined, by: SparkRefreshSource): void {
    if (this.disposed || !refresh) return;
    const requested = by === 'request';
    if (this.asking && refresh.status !== 'running') this.ends.set(refresh.id, refresh);
    const followed = requested || this.compares();
    const named = (requested && this.ends.get(refresh.id)) || refresh;
    this.newest = newerSparkRefresh(this.newest, named);
    if (this.newest.status !== 'running' && followed && !this.asking) this.endedAt = Date.now();
    this.answer(named, this.newest, requested);
    this.changed();
    this.readEnd(by === 'wallet');
  }

  /** The wallet closed: nobody waits any longer. */
  dispose(): void {
    this.disposed = true;
    clearTimeout(this.retry);
    clearTimeout(this.requestDeadline);
    this.settle({ kind: 'none' });
    this.changed();
  }

  private compares(): boolean {
    return this.newest?.status === 'running';
  }

  // Whether a comparison nobody asked for is sent now, and notes that it is. While the events arrive, one that runs or
  // has just ended covers this moment; without them only the floor holds, since the page may have missed something.
  private due(): boolean {
    if (this.options.live() && (this.compares() || justNow(this.endedAt))) return false;
    if (justNow(automaticStarts.get(this.options.account))) return false;
    automaticStarts.set(this.options.account, Date.now());
    return true;
  }

  private start(again = false): void {
    if (this.disposed || this.unsupported || (this.asking && !again)) return;
    this.asking = true;
    this.ends.clear();
    const request = ++this.requests;
    // The time of the request counts from here, also when nobody waits for it.
    this.requestDeadline = setTimeout(() => this.unanswered(), SPARK_REFRESH_DEADLINE_MS);
    this.options.request().then(
      (answer) => {
        if (request !== this.requests) return;
        this.answered();
        const refresh = readSparkRefresh((answer as { refresh?: unknown } | null)?.refresh);
        if (refresh) this.seen(refresh, 'request');
        else this.refused(undefined, again);
      },
      (error: unknown) => {
        if (request !== this.requests) return;
        this.answered();
        this.refused(error, again);
      },
    );
    this.changed();
  }

  private answered(): void {
    this.asking = false;
    clearTimeout(this.requestDeadline);
  }

  // The request got no answer in its time: it is given up, and its late answer counts no more. Who waits for it is told;
  // a comparison the state names, and who shares that one, keep the deadline of their own.
  private unanswered(): void {
    this.asking = false;
    this.requests += 1;
    this.settle({ kind: 'failed', code: 'timeout' }, unnamed);
    this.changed();
  }

  private refused(error: unknown, again: boolean): void {
    if (this.disposed) return;
    const { statusCode, retryAfter } = (error ?? {}) as { statusCode?: unknown; retryAfter?: unknown };
    if (statusCode === 404) {
      // A wallet-api without the route: the wallet reads what is stored, by the clock, as before.
      this.unsupported = true;
      this.settle({ kind: 'none' });
      this.options.onUnsupported();
    } else if (statusCode === 409 && !again) {
      this.asking = true;
      this.retry = setTimeout(() => this.start(true), SPARK_REFRESH_RETRY_MS);
    } else if (statusCode === 429) {
      this.settle(
        { kind: 'limit', seconds: typeof retryAfter === 'number' && retryAfter > 0 ? retryAfter : 60 },
        unnamed,
      );
    } else {
      this.settle({ kind: 'failed', code: null }, unnamed);
    }
    this.changed();
  }

  // Answers who waits for the comparison `named`, and who waits for one that will not be named again: wallet-api's state
  // names the newest only, so behind a newer one its end is not known. The end of another comparison is never told.
  private answer(named: SparkRefresh, newest: SparkRefresh, requested: boolean): void {
    // Who waits without a comparison waits for the one of the request, or without a request for the one that runs.
    let shared: string | undefined;
    if (requested) shared = named.id;
    else if (!this.asking && newest.status === 'running') shared = newest.id;
    this.waiting.forEach((waiter) => (waiter.id ??= shared));
    const known = newest.id === named.id ? newest : named;
    if (known.status !== 'running') {
      const outcome: SparkRefreshOutcome =
        known.status === 'done' ? { kind: 'done' } : { kind: 'failed', code: known.errorCode };
      this.settle(outcome, ({ id }) => id === known.id);
    }
    this.settle({ kind: 'failed', code: null }, ({ id }) => id !== undefined && id !== newest.id);
  }

  private settle(outcome: SparkRefreshOutcome, whom: (waiter: Waiter) => boolean = () => true): void {
    const settled = this.waiting.filter(whom);
    this.waiting = this.waiting.filter((waiter) => !settled.includes(waiter));
    settled.forEach(({ resolve }) => resolve(outcome));
  }

  // Every comparison that ended is followed by one read of the wallet, whichever answer told its end first.
  private readEnd(byWallet = false): void {
    if (!this.newest || this.newest.status === 'running' || this.newest.id === this.read) return;
    this.read = this.newest.id;
    if (!byWallet) this.options.onEnded();
  }

  private changed(): void {
    const running = !this.disposed && (this.compares() || this.waiting.length > 0);
    // Another comparison than the one the deadline counts for has the whole time again. It counts from the moment this
    // device learns of it, not from `requestedAt`: a device clock that is wrong would end it at once.
    const id = this.newest?.status === 'running' ? this.newest.id : this.timed;
    if (running !== this.running || (running && id !== this.timed)) {
      this.timed = id;
      clearTimeout(this.deadline);
      if (running) this.deadline = setTimeout(() => this.expired(), SPARK_REFRESH_DEADLINE_MS);
    }
    if (running === this.running) return;
    this.running = running;
    this.options.onRunning(running);
  }

  // The time of the comparison, or of the wait for one, is over. A request sent later keeps its own time.
  private expired(): void {
    if (this.newest?.status === 'running') this.newest = { ...this.newest, status: 'failed', errorCode: 'timeout' };
    this.settle({ kind: 'failed', code: 'timeout' });
    this.changed();
    this.readEnd();
  }
}

export const SPARK_COMPARING = 'Comparing with the Spark network…';
export const SPARK_COMPARE_FAILED = 'The comparison with the Spark network failed. Please try again in a moment.';
export const SPARK_COMPARE_TIMEOUT =
  'The comparison with the Spark network took too long. Please try again in a moment.';
export const SPARK_COMPARE_LIMIT =
  'The wallet was compared with the Spark network too often. Try again in {{seconds}} seconds.';

/** What the wallet says about a comparison the user asked for; undefined when there is nothing to say. */
export function sparkRefreshText(
  outcome: SparkRefreshOutcome,
): { text: string; values?: Record<string, string> } | undefined {
  if (outcome.kind === 'limit') return { text: SPARK_COMPARE_LIMIT, values: { seconds: String(outcome.seconds) } };
  if (outcome.kind !== 'failed') return undefined;
  return { text: outcome.code === 'timeout' ? SPARK_COMPARE_TIMEOUT : SPARK_COMPARE_FAILED };
}
