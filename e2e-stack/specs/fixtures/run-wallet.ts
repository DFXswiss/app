/**
 * The pure rules of the run's one wallet (fixture `runWallet` of fixtures/environment.ts): whether a run may create it
 * (the registration budget), what the marker of a run says to a later worker, and how a refused wallet-api call reads
 * for an operator. No file, no request, no clock of its own: environment.ts reads the time and the marker file and
 * passes them in, so every rule here is proven on its own (environment-run.spec.ts).
 *
 * The budget: wallet-api allows 10 `POST /v1/wallet/register/finish` per client address and hour (sliding window,
 * src/passkey/registration-limiter.ts of DFXswiss/wallet-api), and the live check starts a run every full fifth minute,
 * 12 runs an hour from one address. So a run creates its wallet only when it started in an even 5-minute slot of the
 * epoch: the timer starts at most one run per slot, inside its slot, so the even slots of a clock hour register at most
 * 6 wallets. wallet-api's window slides, and a run starts some seconds into its slot: a 60-minute window that begins
 * with a late start in one even slot and ends just after the start of the sixth even slot after it holds 7 runs of
 * even slots (for example 10:00:50, 10:10, ..., 10:50, 11:00:10). At most 7 in any 60 minutes, below wallet-api's 10.
 */

import * as path from 'path';

/** The variable with the start time of a run (epoch ms), set once by its runner (playwright.environments.config.ts). */
export const RUN_STARTED_AT_ENV = 'E2E_RUN_STARTED_AT';

/** The length of the live check's slot: it starts a run every full fifth minute. */
export const WALLET_SLOT_MS = 5 * 60 * 1000;

/** The name of the marker file in the run's own output directory (runOutputDir below). */
export const RUN_WALLET_MARKER = 'run-wallet.json';

/** The wallet-api calls of the creation that fail the creating test at once when not answered with 2xx. */
export const CREATION_CALLS = ['/wallet/register/begin', '/wallet/register/finish', '/wallet/authenticate/begin'];

/**
 * The start time of the run from its variable: a whole, positive number of epoch milliseconds. Throws for anything
 * else, so a run never guesses its slot.
 */
export function runStartedAt(env: Record<string, string | undefined>): number {
  const raw = env[RUN_STARTED_AT_ENV];
  const value = raw === undefined || !/^\d{1,16}$/.test(raw.trim()) ? NaN : Number(raw.trim());
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new Error(
      `${RUN_STARTED_AT_ENV} must be the start time of the run in epoch milliseconds (set by playwright.environments.config.ts), not ${JSON.stringify(raw)}`,
    );
  }
  return value;
}

/**
 * The variable with the ID of a run. Its runner makes a new one at every start and its workers inherit it
 * (playwright.environments.config.ts); unlike the start time above it is never taken from outside, so no two runs share
 * one, also when they start in the same millisecond.
 */
export const RUN_ID_ENV = 'E2E_RUN_ID';

const RUN_ID = /^(\d{13})-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

/** The ID of a run that starts at `startMs` (epoch ms): that time, then a random UUID. */
export function newRunId(startMs: number, uuid: string): string {
  return `${startMs}-${uuid}`;
}

/** When the run of this ID started (epoch ms); undefined for a text that is no run ID. */
export function runIdStart(id: string): number | undefined {
  const found = RUN_ID.exec(id);
  return found ? Number(found[1]) : undefined;
}

/** The ID of this run from its variable; throws without a valid one, so nothing counts for a run it cannot name. */
export function runId(env: Record<string, string | undefined>): string {
  const id = env[RUN_ID_ENV];
  if (id === undefined || runIdStart(id) === undefined) {
    throw new Error(
      `${RUN_ID_ENV} must be the ID of the run (set by playwright.environments.config.ts), not ${JSON.stringify(id)}`,
    );
  }
  return id;
}

/**
 * The output directory of the run `id`: a directory of its own below the one `base` of its environment. Playwright empties
 * its output directory at every start, so runs that shared one would delete each other's evidence and markers.
 */
export function runOutputDir(base: string, id: string): string {
  return path.join(base, id);
}

/** Whether a run that started at `startMs` (epoch ms) may create a wallet: its 5-minute slot of the epoch is even. */
export function walletSlotOpen(startMs: number): boolean {
  return Math.floor(startMs / WALLET_SLOT_MS) % 2 === 0;
}

/** The UTC time of day of a start, `HH:MM:SS UTC`, for the texts an operator reads. */
function utcTime(startMs: number): string {
  return `${new Date(startMs).toISOString().slice(11, 19)} UTC`;
}

/** The start of the next even slot after `startMs`, as `HH:MM UTC`. */
function nextOpenSlot(startMs: number): string {
  const slot = Math.floor(startMs / WALLET_SLOT_MS);
  const next = (slot % 2 === 0 ? slot + 2 : slot + 1) * WALLET_SLOT_MS;
  return `${new Date(next).toISOString().slice(11, 16)} UTC`;
}

/** Why a test of the run's wallet is skipped in a run of an odd slot. */
export function budgetSkipReason(startMs: number): string {
  return (
    `Registration budget of wallet-api: it registers at most 10 wallets per address and hour, and the live check runs ` +
    `every 5 minutes, so only a run that starts in an even 5-minute slot creates the run's wallet. This run started at ` +
    `${utcTime(startMs)}, in an odd slot, and creates no wallet; the next run (from ${nextOpenSlot(startMs)}) checks ` +
    `this function.`
  );
}

/** What a run wrote into its marker file: it created (or tried to create) its wallet, and what became of it. */
export interface RunWalletMarker {
  /** The start of the run that wrote it (RUN_STARTED_AT_ENV): a marker of another run is not this run's. */
  run: number;
  /** creating: the registration started; open: the wallet was at its desk; failed: the creation failed. */
  state: 'creating' | 'open' | 'failed';
  /** The test that created, or tried to create, the wallet. */
  createdBy: string;
  /** When the creation started (ISO). */
  time: string;
  /** Why the creation failed (state failed). */
  error?: string;
  /** The last test that failed while the wallet was open: Playwright then restarts the worker, and the page is lost. */
  lostIn?: string;
}

/** The marker of a file's text; undefined when there is none or it cannot be read (a later worker then skips all the same). */
export function parseRunWalletMarker(text: string | undefined): RunWalletMarker | undefined {
  if (text === undefined) return undefined;
  try {
    const parsed = JSON.parse(text) as Partial<RunWalletMarker> | null;
    if (!parsed || typeof parsed !== 'object' || !['creating', 'open', 'failed'].includes(String(parsed.state))) {
      return undefined;
    }
    return {
      run: typeof parsed.run === 'number' ? parsed.run : NaN,
      state: parsed.state as RunWalletMarker['state'],
      createdBy: typeof parsed.createdBy === 'string' ? parsed.createdBy : 'an earlier test',
      time: typeof parsed.time === 'string' ? parsed.time : '',
      ...(typeof parsed.error === 'string' ? { error: parsed.error } : {}),
      ...(typeof parsed.lostIn === 'string' ? { lostIn: parsed.lostIn } : {}),
    };
  } catch {
    return undefined;
  }
}

/** The marker file as a worker read it: absent, its text, or a read that failed (`error`, its code or message). */
export interface MarkerFile {
  exists: boolean;
  text?: string;
  error?: string;
}

/**
 * Reads the marker file with `read` (fs.readFileSync of the marker in environment.ts, a stand-in in the tests). Only
 * ENOENT means that there is none; any other failure (no permission, a directory, an I/O error) is a file that exists and
 * cannot be read, so the run cannot tell whether it registered already.
 */
export function readMarkerFile(read: () => string): MarkerFile {
  try {
    return { exists: true, text: read() };
  } catch (error) {
    const code = (error as { code?: unknown } | null)?.code;
    if (code === 'ENOENT') return { exists: false };
    return {
      exists: true,
      error: typeof code === 'string' ? code : error instanceof Error ? error.message : String(error),
    };
  }
}

/**
 * What a worker that has no wallet of its own does in a run on a real environment, from the run's marker:
 * - no marker file (ENOENT only, readMarkerFile), or a readable marker of another run (each run has an output directory
 *   of its own, so none is expected there): this run has not tried yet, so this worker creates the wallet;
 * - a marker of this run: this run already created or tried to create its wallet, and a worker Playwright started again
 *   after a failed test has lost the page that held it (a PRF wallet lives only in the browser context that created it).
 *   It creates no second one: at most one registration per run;
 * - anything it cannot tell from (a file it cannot read, a malformed marker, a marker without a run start, a run start
 *   of its own that is no time): it counts as this run's, so no second registration, and the reason says so.
 */
export function markerDecision(
  exists: boolean,
  marker: RunWalletMarker | undefined,
  runStart: number,
  readError?: string,
): { create: true } | { create: false; reason: string } {
  const cannotTell = (why: string): { create: false; reason: string } => ({
    create: false,
    reason:
      `The run's wallet cannot be created: ${why}, so this run cannot tell whether it registered its wallet already, ` +
      `and a run registers at most one wallet. The next run checks this function.`,
  });
  if (!Number.isSafeInteger(runStart) || runStart <= 0) {
    return cannotTell(`the start of this run (${RUN_STARTED_AT_ENV}) is no time in epoch milliseconds`);
  }
  if (!exists) return { create: true };
  if (readError !== undefined) return cannotTell(`its marker ${RUN_WALLET_MARKER} cannot be read (${readError})`);
  if (!marker) return cannotTell(`its marker ${RUN_WALLET_MARKER} is malformed`);
  if (!Number.isSafeInteger(marker.run) || marker.run <= 0) {
    return cannotTell(`its marker ${RUN_WALLET_MARKER} names no run start`);
  }
  if (marker.run !== runStart) return { create: true };
  if (marker.state === 'failed') {
    return {
      create: false,
      reason:
        `This run already tried to create its wallet in "${marker.createdBy}", which failed` +
        `${marker.error ? `: ${marker.error}` : ''}. A run registers at most one wallet; the next run checks this function.`,
    };
  }
  if (marker.state === 'creating') {
    return {
      create: false,
      reason:
        `The run's wallet is lost: this run started creating its wallet in "${marker.createdBy}", and that worker ended ` +
        `before the wallet reached its desk (Playwright restarted the worker after a failure). A run registers at most ` +
        `one wallet; the next run checks this function.`,
    };
  }
  const lost = marker.lostIn
    ? `after "${marker.lostIn}" failed, Playwright restarted the worker, which loses the page that held the wallet`
    : `a test failed, and Playwright restarted the worker, which loses the page that held the wallet`;
  return {
    create: false,
    reason:
      `The run's wallet is lost: it was created in "${marker.createdBy}", and ${lost} (a PRF wallet lives only in the ` +
      `browser context that created it). A run registers at most one wallet; the next run checks this function.`,
  };
}

/** Which wallet-api call of the creation an address is (its path ends in one of CREATION_CALLS); undefined otherwise. */
export function creationCall(url: string): string | undefined {
  let pathname: string;
  try {
    pathname = new URL(url).pathname.replace(/\/+$/, '');
  } catch {
    return undefined;
  }
  return CREATION_CALLS.find((call) => pathname.endsWith(call));
}

/** wallet-api's error code of an answer body: `code`, else `error`, else `message` of its JSON; undefined without one. */
export function errorCodeOf(body: string | undefined): string | undefined {
  if (!body) return undefined;
  try {
    const parsed = JSON.parse(body) as Record<string, unknown> | null;
    if (!parsed || typeof parsed !== 'object') return undefined;
    for (const key of ['code', 'error', 'message']) {
      const value = parsed[key];
      if (typeof value === 'string' && value.trim() !== '') return value.trim().slice(0, 200);
      if (Array.isArray(value) && typeof value[0] === 'string') return value[0].slice(0, 200);
    }
  } catch {
    return undefined;
  }
  return undefined;
}

/**
 * Whether wallet-api syncs a Bitcoin chain, from its answer to GET /v1/wallet/esplora/<blockchain>/blocks/tip/height:
 * the height (200) when it holds a tip, however old, and 503 with the `code` ChainNotSynced when it holds none, as where
 * the deployment names no chain to sync (SYNC_BITCOIN_BLOCKCHAINS). Any other answer says neither and throws, also a 503
 * that has the word only in its message.
 */
export function syncsChain(status: number, body: string | undefined): boolean {
  if (status === 200 && /^\d+$/.test((body ?? '').trim())) return true;
  if (status === 503 && codeFieldOf(body) === 'ChainNotSynced') return false;
  const said = errorCodeOf(body);
  throw new Error(
    `wallet-api did not say whether it syncs the wallet's Bitcoin chain: the height of its tip answered ${status}` +
      `${said ? ` ${said}` : ''}, neither a height nor 503 with the code ChainNotSynced.`,
  );
}

/** The field `code` of a JSON body as it stands there; undefined for a body that is no JSON object. */
function codeFieldOf(body: string | undefined): unknown {
  try {
    return (JSON.parse(body ?? '') as { code?: unknown } | null)?.code;
  } catch {
    return undefined;
  }
}

/**
 * The failure of the creation for an answer of one of its wallet-api calls: undefined for a 2xx answer or another
 * address; else `<METHOD> <path> answered <status> <code>` with the Retry-After when present, and what it means for the
 * run. A 429 of register/finish is wallet-api's registration limit (10 per address and hour); a 5xx is front-api or
 * wallet-api failing (for example 503 `backend-api unavailable`).
 */
export function refusedCreationCall(answer: {
  method: string;
  url: string;
  status: number;
  body?: string;
  retryAfter?: string | null;
}): string | undefined {
  const call = creationCall(answer.url);
  if (!call || (answer.status >= 200 && answer.status < 300)) return undefined;
  const { pathname } = new URL(answer.url);
  const code = errorCodeOf(answer.body);
  const retry = answer.retryAfter ? ` (Retry-After: ${answer.retryAfter.trim().slice(0, 40)})` : '';
  const meaning =
    answer.status === 429 && call === '/wallet/register/finish'
      ? "wallet-api's registration limit (10 per address and hour) is reached"
      : answer.status === 429
        ? "wallet-api's limit of sign-in and registration challenges per address is reached"
        : answer.status >= 500
          ? 'the API failed (front-api or wallet-api)'
          : 'wallet-api refused the call';
  return (
    `The run's wallet could not be created: ${answer.method} ${pathname} answered ${answer.status}` +
    `${code ? ` ${code}` : ''}${retry}; ${meaning}.`
  );
}

/**
 * Which requests of a browser context left without the guard's route (outcome `unchecked`), each counted once. The
 * browser announces a request (`seen`) before the route's handler takes it (`routed`), so a request in flight may simply
 * not be routed yet. take(false), for a context that stays open (the run's wallet, whose page keeps polling while a test
 * ends), counts only requests that ended (`ended`: finished or failed) without the route and keeps the ones in flight
 * for the next check; take(true), for a context whose test ended or that closed, counts every request the route has not
 * seen. Routed requests are dropped at each take, so the list does not grow with a long-lived page.
 *
 * Held requests: once Playwright begins to close a context it no longer runs the context's route handlers and holds
 * every request the browser announces from then on; none of them is sent and none ends (no `requestfinished` or
 * `requestfailed`). A request announced after closing() that has not ended is therefore no request sent without the
 * route: take(true) leaves it out and keeps it for takeHeld(). One announced before closing() that is still waiting
 * then stays counted as before, and so does one that ended.
 */
export class RouteWatch<R extends object> {
  private pending: R[] = [];
  private readonly passed = new WeakSet<R>();
  private readonly over = new WeakSet<R>();
  private readonly late = new WeakSet<R>();
  private held: R[] = [];
  private closes = false;

  seen(request: R): void {
    this.pending.push(request);
    if (this.closes) this.late.add(request);
  }

  /** Marks the moment right before the context is closed (after untilRouted): later requests are held, not sent. */
  closing(): void {
    this.closes = true;
  }

  routed(request: R): void {
    this.passed.add(request);
  }

  ended(request: R): void {
    this.over.add(request);
  }

  /** The requests the browser announced that have neither reached the route nor ended yet. */
  waiting(): R[] {
    return this.pending.filter((request) => !this.passed.has(request) && !this.over.has(request));
  }

  take(final: boolean): R[] {
    const unchecked: R[] = [];
    const inFlight: R[] = [];
    for (const request of this.pending) {
      if (this.passed.has(request)) continue;
      if (this.over.has(request)) unchecked.push(request);
      else if (final && this.late.has(request)) this.held.push(request);
      else if (final) unchecked.push(request);
      else inFlight.push(request);
    }
    this.pending = inFlight;
    return unchecked;
  }

  /** The requests take(true) left out because they were announced after closing() and never ended; each once. */
  takeHeld(): R[] {
    const held = this.held;
    this.held = [];
    return held;
  }
}

/** How long the end of a test waits for requests the browser announced to reach the guard's route. */
export const ROUTE_WAIT_MS = 2_000;

/**
 * Waits, at most `limitMs`, until every request the browser announced has reached the route or ended (RouteWatch
 * .waiting), checking every `stepMs`. The browser announces a request before the route's handler runs; a test that ends
 * at that moment (for example on a URL, while the new page starts loading its pictures) would close its context before
 * the handler ran, and the request would be counted `unchecked` although it was held in the browser and never sent.
 * Waiting here lets the route take it: it is checked against the list, sent by the guard and logged like any other.
 * What is still waiting after `limitMs` stays counted as before (take(true)). Without an announced request it returns
 * at once, without waiting. Returns how many were waiting at the start, how many still wait, and how long it waited.
 */
export async function untilRouted<R extends object>(
  watch: RouteWatch<R>,
  limitMs = ROUTE_WAIT_MS,
  stepMs = 20,
): Promise<{ announced: number; left: number; waitedMs: number }> {
  const announced = watch.waiting().length;
  if (announced === 0) return { announced, left: 0, waitedMs: 0 };
  const started = Date.now();
  const end = started + limitMs;
  while (watch.waiting().length > 0 && Date.now() < end) {
    await new Promise((resolve) => setTimeout(resolve, stepMs));
  }
  return { announced, left: watch.waiting().length, waitedMs: Date.now() - started };
}

/** The failure of the creation for a call of it that got no answer at all (blocked, aborted, connection lost). */
export function failedCreationCall(method: string, url: string, failure: string): string | undefined {
  if (!creationCall(url)) return undefined;
  return `The run's wallet could not be created: ${method} ${new URL(url).pathname} got no answer (${failure.slice(0, 200)}).`;
}
