/**
 * The `test` of a spec file that may run in `ci` and on dev, stg or prd: in `ci` (playwright.config.ts) it is the
 * harness's page as today; on dev, stg and prd (playwright.environments.config.ts) it is the request guard and the
 * log of the run. A spec that test-environments.json switches on for dev, stg or prd takes `test` from here, as its
 * first import (checked by checkEnvironmentSpecs in test-environments.ts), and never from ./index, which carries the
 * database helpers.
 *
 * On dev, stg and prd (and on a test-only stand-in, see test-environments.ts):
 * - Every request of a browser context, and of `request`, `page.request`, `context.request` and Node's `fetch`, is
 *   checked against the environment's list of e2e-stack/allowed-requests.json before it leaves. A request that is
 *   not on it is aborted (browser) or refused (the others), logged as blocked, and fails the test when the test ends,
 *   also when the test caught the error.
 * - On stg and prd (`readsOnly`) a write is refused although the list names it, from a page as from the test: the one
 *   sign-in of the test customer leaves only through sendClaimedWrite below, which fixtures/test-customer.ts alone calls.
 * - Every other way out of the worker process is closed below that, by node-guard.cjs, which the run loads into each
 *   worker before any spec module: TCP and TLS connections (so also a fetch or WebSocket a spec saved before this
 *   file loaded, and a network module it loaded without an import), UDP, child processes, worker threads and native
 *   bindings. Only this file's own HTTP client (through the access it claims once, when it loads) and Playwright's own
 *   code pass. A refused attempt is logged as blocked and fails the test, also when it was made at module level.
 * - The browser's allowed requests go out through the guard's own HTTP client (passOn), not through the browser. The
 *   guard follows a redirect itself: it refuses every redirect of a request that carries a credential
 *   (CREDENTIAL_HEADERS of test-environments.ts), checks each other hop against the list before it sends it, blocks the
 *   request when a hop is not on it, and gives the browser the final answer, so no redirect reaches the browser; after
 *   any redirect that answer names its own address in the header of fixtures/guard-final-url.ts, because the browser
 *   sees it under the first, and a direct answer never carries that header. Each hop is logged with the times the
 *   guard measured (`timing: "guard"`); `fetch` goes through the same client and follows no redirect. The request
 *   fixtures give only the total time (`timing: "total-only"`) and follow no redirect either. A time nobody measured is
 *   null.
 * - A spec reaches only the listed members of the objects it gets here (SURFACE below): `playwright`, `browser`,
 *   `context`, `page`, `request` and every object of a class named in SURFACE that their listed members return
 *   (pages, frames, locators, responses, `page.request`, ...) are handed out behind a shield; an object of another
 *   class (the element and JS handles of `waitForSelector` or `waitForFunction`) is handed out as it is. Any other member - Playwright's internals such as
 *   `_innerFetch` or `_channel`, and public members not on the list (routing, HAR, CDP, `exposeBinding`,
 *   `storageState`, `browserType`, ...) - throws and is logged as blocked; the shield has no own keys and no prototype
 *   for a spec. Playwright's own code, recognised by the Node guard's snapshot of its files, gets the real object. The
 *   static check (test-environments.ts) refuses every name starting with `_` and the reflection that would find one.
 * - Behind the shield: a new context of the worker's browser gets the guard too, and its serviceWorkers (must stay
 *   `block`) and storageState (must stay empty) are checked; a new request context gets the guard; WebSockets are
 *   closed and logged as blocked. A spec that takes `test` from elsewhere writes no log, and the reporter
 *   (environment-reporter.ts) fails the run for the missing log. What a spec does is limited by these checks, by the
 *   static check and by review; code that the static check does not refuse and that misuses a listed member is the
 *   reviewers' to find.
 * - Each context starts empty (Playwright's new context per test: no cookies, cache or storage) and with service
 *   workers blocked. The one exception is the run's wallet (fixture `runWallet`, below): one passkey wallet per run in
 *   a context of its own that lives through the worker's tests and is guarded like every other; each of its requests,
 *   console lines and refusals goes to the log of the test that runs when it ends (no test's end waits for this page),
 *   and what ends between two tests to the next test (after the last test: to the end of the worker), each once. An
 *   event stream (text/event-stream) of any context is passed on with what arrived in its first seconds and then
 *   ended (EVENT_STREAM_WINDOW_MS): a route answers with a whole body only. In a run on dev, stg or prd it is
 *   created only in a run of an even 5-minute slot and at most once per run (fixtures/run-wallet.ts).
 */

import * as fs from 'fs';
import * as http from 'http';
import * as https from 'https';
import * as path from 'path';
import * as zlib from 'zlib';
import {
  test as base,
  expect,
  type APIRequestContext,
  type APIResponse,
  type Browser,
  type BrowserContext,
  type CDPSession,
  type Page,
  type Request,
  type Response as PageResponse,
  type Route,
  type TestInfo,
} from '@playwright/test';
import { isolateFromExternalHosts } from './external-hosts';
import {
  EVIDENCE_FILE,
  evidenceRecords,
  evidenceStatus,
  evidenceTest,
  fitEvidence,
  HISTORY_BINDING,
  historyRecorderSource,
  known,
  MAX_PAGES,
  NavigationRecorder,
  notKeptNote,
  pageEvidence,
  PageProbe,
  RefusedFulfils,
  watchFulfils,
  watchNavigations,
  type PageEvidence,
  type ProbeSession,
} from './failure-evidence';
import { runSwitchSet, switchSet } from './feature-switches';
import { GUARD_FINAL_URL_HEADER } from './guard-final-url';
import { requestEndedByGuard } from './network-quiet';
import { recordVisitedRoute } from './routes';
import {
  budgetSkipReason,
  creationCall,
  failedCreationCall,
  markerDecision,
  parseRunWalletMarker,
  readMarkerFile,
  refusedCreationCall,
  RouteWatch,
  RUN_WALLET_MARKER,
  runStartedAt,
  untilRouted,
  walletSlotOpen,
  type RunWalletMarker,
} from './run-wallet';
import {
  abortOrRejected,
  allowedEntry,
  answerBegun,
  blockedReason,
  CONNECT_ATTEMPT_MS,
  CONNECTIONS_PER_HOST,
  credentialRedirect,
  ENVIRONMENT_LOG,
  fulfilOrAborted,
  GuardTimeout,
  guardLookup,
  heldRecord,
  IDLE_CONNECTION_MS,
  keepsConnection,
  keptConnectionClosed,
  redactText,
  redactUrl,
  refusal,
  REFUSED_AFTER_TESTS,
  requestRecord,
  resolveEnvironmentRun,
  socketUsedBefore,
  unansweredRecord,
  uncheckedRecord,
  withLimit,
  type AllowedRequest,
  type EnvironmentRun,
  type LogRecord,
  type RequestFields,
} from './test-environments';

export { expect };

/** The address of the API the app's bundle calls in the test stack (the tests container forwards it to front-api). */
const CI_API_URL = 'http://localhost:3000';
/**
 * The stack's app at the address of the passkey relying party of the stack's wallet-api (PASSKEY_PAGE_ORIGIN of
 * specs/passkey-virtual-authenticator.ts, which this file may not import: it starts a process).
 */
const CI_PASSKEY_APP_URL = 'http://localhost:3001';
const REQUEST_TIMEOUT_MS = 30_000;

export interface RunEnvironment {
  /** ci, dev, stg, prd, or the name of a test-only stand-in. */
  name: string;
  /** True in the test stack (playwright.config.ts). */
  ci: boolean;
  appUrl: string;
  /**
   * Where a test with a passkey opens the app: the address whose passkeys the wallet-api of the run takes. On dev, stg
   * and prd that is the app itself; the test stack's wallet-api takes passkeys of http://localhost:3001 only
   * (compose.yml, PASSKEY_ORIGIN), where global.setup.ts forwards to the stack's app.
   */
  passkeyAppUrl: string;
  apiUrl: string;
  /** The switch set of src/config/features the app of this environment is built with. */
  switchSet: string;
}

function currentEnvironment(): { info: RunEnvironment; run?: EnvironmentRun } {
  const name = process.env.E2E_RUN_ENVIRONMENT;
  if (name === undefined || name === '') {
    return {
      info: {
        name: 'ci',
        ci: true,
        appUrl: process.env.E2E_FRONTEND_URL ?? 'http://frontend.e2e.test',
        passkeyAppUrl: CI_PASSKEY_APP_URL,
        apiUrl: CI_API_URL,
        // Read at each use: a run with E2E_SWITCH_SET=prd follows prd.json (feature-switches.ts).
        get switchSet() {
          return runSwitchSet();
        },
      },
    };
  }
  if (process.env.E2E_ENVIRONMENT_CONFIG !== '1') {
    throw new Error('E2E_RUN_ENVIRONMENT is set, but the run does not use playwright.environments.config.ts.');
  }
  const run = resolveEnvironmentRun(process.env);
  return {
    info: {
      name: run.name,
      ci: false,
      appUrl: run.appUrl,
      passkeyAppUrl: run.appUrl,
      apiUrl: run.apiUrl,
      switchSet: run.switchSet,
    },
    run,
  };
}

const CURRENT = currentEnvironment();

interface NodeGuard {
  allow<T>(work: () => T): T;
  drain(): Array<{ what: string; target: string | null; time: string }>;
  playwrightCalls(skip: string): boolean;
}

/**
 * The guard's own access to the network, claimed once when this file loads (node-guard.cjs refuses a second claim). The
 * run installs node-guard.cjs in its runner and in every worker before any spec module (playwright.environments.config.ts,
 * NODE_OPTIONS); a process without it stops here instead of installing it late.
 */
function claimNodeGuard(run: EnvironmentRun): NodeGuard {
  const guard = (globalThis as Record<symbol, { claim(): NodeGuard } | undefined>)[Symbol.for('dfx.e2e.node-guard')];
  if (!guard || !(process.env.NODE_OPTIONS ?? '').includes('node-guard.cjs')) {
    throw new Error(
      `The run on ${run.name} has no Node guard in this process: start it with playwright.environments.config.ts.`,
    );
  }
  return guard.claim();
}

// A worker claims it here. The runner also evaluates this file while it collects the tests, but runs none there: its
// guard belongs to the reporter (environment-reporter.ts), so here nothing in the runner passes the guard.
const NODE_GUARD = CURRENT.run && process.env.TEST_WORKER_INDEX !== undefined ? claimNodeGuard(CURRENT.run) : undefined;

/** The log of the test that runs now in this worker; undefined between tests. */
let currentLog: TestLog | undefined;
/**
 * Requests refused while no test ran (at module level, in a hook outside a test, or through a fixture of a test whose
 * log is already written): the next test takes them into its log and fails; those after the last test (a final
 * afterAll) the end of the worker reports (refusedAfterTests).
 */
const refusedOutsideTests: Array<{ text?: string; record?: LogRecord }> = [];

function refuseOutsideTest(text: string, record?: LogRecord): void {
  if (currentLog) currentLog.violation(text);
  else refusedOutsideTests.push({ text: redactText(text), record });
}

/** Where this run runs: the test stack (`ci`) or a real environment. */
export function runEnvironment(): RunEnvironment {
  return CURRENT.info;
}

/**
 * One feature switch of the app this run tests: the switch set of the run in the test stack (E2E_SWITCH_SET), the
 * environment's own file on dev, stg and prd. Call it only inside a running case or hook: in the test stack it records
 * the position on the case (annotation `switch`), as followSwitch of follow-switch.ts does.
 */
export function featureSwitch(name: string): boolean {
  const value = switchSet(CURRENT.info.switchSet)[name];
  if (value === undefined) throw new Error(`The switch set ${CURRENT.info.switchSet} holds no switch ${name}`);
  if (CURRENT.info.ci) base.info().annotations.push({ type: 'switch', description: `${name}=${value ? 'on' : 'off'}` });
  return value;
}

/**
 * One feature of the wallet-api the app of this run uses, as that wallet-api names it in `features` of its
 * GET /v1/wallet/config (no session; on dev a read of the list's GET /v1/wallet/*), asked with the test's `request`
 * at the run's API address. The test stack's wallet-api runs `loc`, whose features differ from dev's (wallet-api,
 * src/config/environments/). Recorded on the case as `wallet-api:<name>=on|off`; a wallet-api that answers no boolean
 * for the feature fails the test.
 */
export async function walletApiFeature(request: APIRequestContext, name: string): Promise<boolean> {
  const response = await request.get(`${CURRENT.info.apiUrl}/v1/wallet/config`);
  const body = (await response.json().catch(() => null)) as { features?: Record<string, unknown> } | null;
  const value = response.ok() ? new Map(Object.entries(body?.features ?? {})).get(name) : undefined;
  if (typeof value !== 'boolean') {
    throw new Error(
      `wallet-api of ${CURRENT.info.name} names no feature ${name} in GET /v1/wallet/config (HTTP ${response.status()})`,
    );
  }
  base.info().annotations.push({ type: 'switch', description: `wallet-api:${name}=${value ? 'on' : 'off'}` });
  return value;
}

// ---------------------------------------------------------------------------------------------------------------------
// The log of one test
// ---------------------------------------------------------------------------------------------------------------------

class TestLog {
  readonly records: LogRecord[] = [];
  readonly violations: string[] = [];
  /**
   * Requests that started and have not written their line yet, with what they are (source, method, address) and when
   * they started (epoch ms and a monotonic clock, for the waiting time of an unfinished line).
   */
  private readonly pending = new Map<
    Promise<unknown>,
    { source: RequestFields['source']; method: string; url: string; start: number; t0: number }
  >();

  /**
   * Set when the log of its test is written. A guard that captured this log (a request fixture, a page, a context
   * used in a later hook) then writes its lines and refusals to the pending refusals instead.
   */
  closed = false;

  add(record: LogRecord): void {
    if (this.closed) refusedOutsideTests.push({ record });
    else this.records.push(record);
  }

  violation(text: string): void {
    if (this.closed) refusedOutsideTests.push({ text: redactText(text) });
    else this.violations.push(redactText(text));
  }

  /** Registers a request from its start until its line is written; returns the work unchanged. */
  track<T>(source: RequestFields['source'], method: string, url: string, work: Promise<T>): Promise<T> {
    const settled = work.then(
      () => undefined,
      () => undefined,
    );
    this.pending.set(settled, { source, method, url, start: Date.now(), t0: performance.now() });
    void settled.finally(() => this.pending.delete(settled));
    return work;
  }

  /**
   * Waits, at most `limitMs`, until every request that started has written its line, so a request still running when
   * the test ended is logged with its outcome. One that is still running then gets a line `unfinished`, with its start
   * and the time it has waited for an answer so far (`wait_ms`; no first byte came), and fails the test: the log never
   * passes with a request missing.
   */
  async settle(limitMs: number): Promise<void> {
    const end = Date.now() + limitMs;
    while (this.pending.size > 0 && Date.now() < end) {
      let timer: NodeJS.Timeout | undefined;
      await Promise.race([
        Promise.allSettled([...this.pending.keys()]),
        new Promise<void>((resolve) => (timer = setTimeout(resolve, end - Date.now()))),
      ]);
      clearTimeout(timer);
    }
    for (const [work, { source, method, url, start, t0 }] of this.pending) {
      this.pending.delete(work);
      const waited = performance.now() - t0;
      const reason = `still running ${limitMs} ms after the test ended`;
      this.add(
        requestRecord({ source, method, url, start, wait: waited, timing: 'none', outcome: 'unfinished', reason }),
      );
      this.violation(`unfinished ${method} ${redactUrl(url)}: ${reason}, no answer after ${Math.round(waited)} ms`);
    }
  }
}

/** How long the end of a test waits for its requests still running: longer than the guard's own request timeout. */
const SETTLE_LIMIT_MS = REQUEST_TIMEOUT_MS + 5_000;

/**
 * What the page of the run's wallet (fixture `runWallet`) does while no test runs: the open wallet keeps polling
 * between two tests. Its request lines, console lines and refusals wait here; the next test takes them into its log
 * (takeBetweenTests), and after the last test the end of the worker does (refusedAfterTests). Never closed.
 */
const betweenTests = new TestLog();

/**
 * The log of the test whose body (with its fixtures) runs now, for the shared context of the run's wallet; unset from
 * the end of that body on. A line, console line or refusal of the wallet page goes to the log current when it is
 * written (a request's line when the request ends), so what ends after the body goes to betweenTests and the next
 * test. No test's end waits for a request of this page: they are tracked in betweenTests, which only the close of the
 * wallet's context waits for (closeRunWallet).
 */
let sharedTestLog: TestLog | undefined;

/** The log the shared context of the run's wallet writes to: the test that runs now, else the log between tests. */
const sharedLog = (): TestLog => sharedTestLog ?? betweenTests;

/** Moves what the run's wallet page did between two tests into `log`; a refusal among it fails that test. */
function takeBetweenTests(log: TestLog): void {
  for (const record of betweenTests.records.splice(0, betweenTests.records.length)) log.add(record);
  for (const text of betweenTests.violations.splice(0, betweenTests.violations.length)) {
    log.violation(`${BETWEEN_TESTS_PREFIX}${text}`);
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// The guard's HTTP client for the browser's allowed requests
// ---------------------------------------------------------------------------------------------------------------------

interface Passed {
  status: number;
  headers: Record<string, string>;
  body: Buffer;
  size: number;
  start: number;
  connect: number | null;
  wait: number | null;
  download: number | null;
  total: number;
  /** An event stream (text/event-stream) the guard ended after EVENT_STREAM_WINDOW_MS; body is what arrived. */
  streamCut: boolean;
  /**
   * Set when the request went out on a kept connection that the server had closed, and the guard sent it once more on a
   * new one (passOn): what happened, for the reason of its line.
   */
  renewed?: string;
}

/**
 * How long the guard passes on an event stream (text/event-stream, for example the wallet's live updates on
 * /v1/wallet/events) before it ends it. A route answers the browser with a whole body only, so a stream that stays open
 * would hold the request until the guard's limit (30 s) and end `timed_out`; instead the browser gets the events of this
 * window as a complete answer, and its EventSource connects again by itself, each connection one line of the log.
 */
const EVENT_STREAM_WINDOW_MS = 2_000;

function isEventStream(contentType: string | string[] | undefined): boolean {
  const value = Array.isArray(contentType) ? contentType[0] : contentType;
  return (value ?? '').trim().toLowerCase().startsWith('text/event-stream');
}

/** The reason in the line of an event stream the guard ended. */
function eventStreamReason(passed: Passed): string {
  return (
    `event stream, ended by the guard after ${Math.round(passed.total)} ms with the ${passed.size} bytes that arrived ` +
    '(a route answers with a whole body only; the browser connects again by itself)'
  );
}

/** How long the guard waits for the browser to hand it the headers of a request it routes (withLimit). */
const HEADERS_TIMEOUT_MS = 10_000;

/**
 * How long the guard's own client waits for a complete answer: REQUEST_TIMEOUT_MS, or the shorter limit a test-only
 * configuration names (requestLimitMs, never on dev, stg or prd).
 */
function requestLimitMs(): number {
  return CURRENT.run?.requestLimitMs ?? REQUEST_TIMEOUT_MS;
}

/**
 * Logs a routed browser request the guard could not answer and aborts it in the browser (unansweredRecord), with how
 * far it got: when the handler took it, how long it ran, and what the guard's own client had done (`pass`). `ended`
 * reports the request as ended, and runs only when the route took the abort (abortOrRejected).
 */
async function endUnanswered(
  route: Route,
  log: Pick<TestLog, 'add'>,
  method: string,
  url: string,
  error: unknown,
  taken: { at: number; t0: number },
  pass: PassState & { hop?: number },
  ended: () => void,
): Promise<void> {
  const { record, abort } = unansweredRecord(method, url, error, {
    taken: taken.at,
    ranMs: performance.now() - taken.t0,
    ...pass,
  });
  log.add(record);
  await abortOrRejected(route, abort, ended);
}

/** The path of the app's error report (reportClientError, src/util/client-error.ts); it is a write and stays blocked. */
const CLIENT_ERROR_PATH = /\/log\/clientError$/;
const CLIENT_ERROR_TEXT_LIMIT = 300;

/**
 * For a blocked error report of the app, what it reports: `; the app reported <type> on <route> (build <version>):
 * <message>`, so the log says which error stopped the test. Only these four fields, each redacted (redactText, mail
 * addresses and IBANs taken out) and cut; never the account or the stack. Empty for every other request, and for a body that is no such report.
 */
function clientErrorReport(request: Request): string {
  if (request.method() !== 'POST' || !CLIENT_ERROR_PATH.test(new URL(request.url()).pathname)) return '';
  let report: Record<string, unknown>;
  try {
    report = JSON.parse(request.postData() ?? '') as Record<string, unknown>;
  } catch {
    return '; the app reported an error, its body is no JSON';
  }
  if (report === null || typeof report !== 'object') return '; the app reported an error, its body is no object';
  const field = (name: string): string | undefined => {
    const value = report[name];
    if (typeof value !== 'string' || !value) return undefined;
    // A mail address or an IBAN in an error text is personal data: taken out besides what redactText removes.
    const text = redactText(value)
      .replace(/[^\s@"'<>]+@[^\s@"'<>]+\.[A-Za-z]{2,}/g, '[removed]')
      .replace(/\b[A-Z]{2}\d{2}(?:\s?[A-Z0-9]{4}){2,7}(?:\s?[A-Z0-9]{1,3})?\b/g, '[removed]');
    return text.slice(0, CLIENT_ERROR_TEXT_LIMIT);
  };
  const type = field('type');
  const route = field('route');
  const version = field('version');
  // The message last: the whole line is redacted once more (TestLog.violation), and a sensitive name cuts everything
  // after it, so the type, route and build stand before it.
  return (
    `; the app reported ${type ?? 'an error'}${route ? ` on ${route}` : ''}${version ? ` (build ${version})` : ''}: ` +
    `${field('message') ?? '(no message)'}`
  );
}

const HOP_HEADERS = ['connection', 'keep-alive', 'transfer-encoding', 'content-length', 'content-encoding', 'host'];

/** The decoded body; `partial` for the part of a stream the guard ended, which has no end of its encoding. */
function decode(body: Buffer, encoding: string | undefined, partial = false): Buffer {
  const flush = partial ? { finishFlush: zlib.constants.Z_SYNC_FLUSH } : {};
  switch ((encoding ?? '').trim().toLowerCase()) {
    case 'gzip':
    case 'x-gzip':
      return zlib.gunzipSync(body, flush);
    case 'deflate':
      return zlib.inflateSync(body, flush);
    case 'br':
      return zlib.brotliDecompressSync(body, partial ? { finishFlush: zlib.constants.BROTLI_OPERATION_FLUSH } : {});
    default:
      return body;
  }
}

/** What the guard's own client has done with one hop so far (passOn writes it), for the line of a failed request. */
interface PassState {
  connected: boolean;
  sent: boolean;
  status: number | null;
  bytes: number;
}

function newPassState(): PassState {
  return { connected: false, sent: false, status: null, bytes: 0 };
}

let keptAgents: { http: http.Agent; https: https.Agent } | undefined;

/**
 * The agent of the guard's client for kept connections of one protocol, made once per worker. It opens a connection
 * only for a request passOn sends (each checked against the list before), also when it opens it later for a request
 * that waited for a free one: so its connections open inside the guard's `allow` (node-guard.cjs). No spec reaches it.
 */
function keptAgent(protocol: string): http.Agent {
  if (!NODE_GUARD) throw new Error('passOn runs only in a run on a real environment or a stand-in');
  const guard = NODE_GUARD;
  const guarded = <T extends http.Agent>(agent: T): T => {
    const own = agent as unknown as { createConnection: (...args: unknown[]) => unknown };
    const create = own.createConnection.bind(agent);
    own.createConnection = (...args: unknown[]) => guard.allow(() => create(...args));
    return agent;
  };
  const options = {
    keepAlive: true,
    maxSockets: CONNECTIONS_PER_HOST,
    maxFreeSockets: CONNECTIONS_PER_HOST,
    scheduling: 'lifo' as const,
    timeout: IDLE_CONNECTION_MS,
  };
  keptAgents ??= { http: guarded(new http.Agent(options)), https: guarded(new https.Agent(options)) };
  return protocol === 'https:' ? keptAgents.https : keptAgents.http;
}

/**
 * Sends one request and measures it: connection (name lookup, TCP and TLS; null on a kept connection, which opens
 * none), waiting time from the sent request to the first byte of the answer, download, total (with the time it waited
 * for a free kept connection). Never follows a redirect. A read goes out on a kept connection (keepsConnection); when
 * the server had closed that connection and the request failed before any answer, the guard sends it once more on a
 * new connection, as a browser does, and says so in its line (`renewed`); a request on a new connection is never sent
 * twice. Writes into `state` how far it got, so a failure can say it (endUnanswered); a body it cannot decode fails
 * naming its encoding and size.
 */
async function passOn(
  method: string,
  url: string,
  headers: Record<string, string>,
  body: Buffer | null,
  state: PassState = newPassState(),
): Promise<Passed> {
  const limit = requestLimitMs();
  const start = Date.now();
  const t0 = performance.now();
  try {
    return await passOnce(method, url, headers, body, state, keepsConnection(method, headers), limit);
  } catch (error) {
    const closed = (error as { keptConnectionClosed?: string }).keptConnectionClosed;
    const rest = Math.floor(limit - (performance.now() - t0));
    if (closed === undefined || rest < 1) throw error;
    Object.assign(state, newPassState());
    const first = performance.now() - t0;
    const renewed =
      `the kept connection it went out on was closed by the server before any answer (${closed}) after ` +
      `${Math.round(first)} ms; sent once more on a new connection`;
    let passed: Passed;
    try {
      passed = await passOnce(method, url, headers, body, state, false, rest);
    } catch (second) {
      // The line of a resend that failed as well says that it was one.
      if (second instanceof Error) second.message = `${second.message} (${renewed})`;
      throw second;
    }
    return { ...passed, start, total: passed.total + first, renewed };
  }
}

/** One attempt of passOn: on a kept connection (`keep`) or a new one, within `limit` ms. */
function passOnce(
  method: string,
  url: string,
  headers: Record<string, string>,
  body: Buffer | null,
  state: PassState,
  keep: boolean,
  limit: number,
): Promise<Passed> {
  return new Promise((resolve, reject) => {
    const target = new URL(url);
    const client = target.protocol === 'https:' ? https : http;
    const start = Date.now();
    const t0 = performance.now();
    let connected: number | null = null;
    let sent: number | null = null;
    let reused = false;
    // The bytes of the answer that came on the connection since this request got it, also of headers never ended
    // (answerBegun).
    let answerBytes = 0;
    if (!NODE_GUARD) throw new Error('passOn runs only in a run on a real environment or a stand-in');
    // A new connection opens inside this call (the kept agent opens its connections inside `allow` too, keptAgent), so
    // the Node guard lets exactly it pass. The addresses the host cannot reach are left out (guardLookup), every address
    // but the last gets CONNECT_ATTEMPT_MS, and the last one waits for the kernel's resent SYNs until the request's
    // limit, as a browser does.
    const options = {
      method,
      headers,
      agent: keep ? keptAgent(target.protocol) : false,
      timeout: limit,
      autoSelectFamilyAttemptTimeout: CONNECT_ATTEMPT_MS,
      lookup: guardLookup,
    };
    const outgoing = NODE_GUARD.allow(() =>
      client.request(target, options, (response) => {
        const first = performance.now();
        state.status = response.statusCode ?? 0;
        const chunks: Buffer[] = [];
        let size = 0;
        response.on('data', (chunk: Buffer) => {
          chunks.push(chunk);
          size += chunk.length;
          state.bytes = size;
        });
        let done = false;
        const finish = (streamCut: boolean): void => {
          if (done) return;
          done = true;
          const end = performance.now();
          const raw = Buffer.concat(chunks);
          const answerHeaders: Record<string, string> = {};
          for (const [name, value] of Object.entries(response.headers)) {
            if (value === undefined || HOP_HEADERS.includes(name)) continue;
            answerHeaders[name] = Array.isArray(value) ? value.join(name === 'set-cookie' ? '\n' : ', ') : value;
          }
          const encoding = response.headers['content-encoding'];
          let decoded: Buffer;
          try {
            decoded = decode(raw, encoding, streamCut);
          } catch (error) {
            reject(
              Object.assign(
                new Error(`the answer's body (${encoding ?? 'no encoding'}, ${size} bytes) could not be decoded`),
                { cause: error },
              ),
            );
            return;
          }
          try {
            resolve({
              status: response.statusCode ?? 0,
              headers: answerHeaders,
              body: decoded,
              size,
              start,
              connect: connected === null ? null : connected - t0,
              wait: sent === null ? null : first - sent,
              download: end - first,
              total: end - t0,
              streamCut,
            });
          } catch (error) {
            reject(error);
          }
        };
        response.on('error', (error) => {
          if (!done) reject(error);
        });
        response.on('end', () => finish(false));
        // An event stream does not end by itself: what arrived in its window is the answer, and the connection ends.
        if (isEventStream(response.headers['content-type'])) {
          const cut = setTimeout(
            () => {
              finish(true);
              outgoing.destroy();
            },
            Math.min(EVENT_STREAM_WINDOW_MS, Math.max(limit - 100, 1)),
          );
          response.on('close', () => clearTimeout(cut));
        }
      }),
    );
    outgoing.on('socket', (socket) => {
      // A kept connection is open already and opens nothing: its connect time stays null (nobody measured one). Also
      // one a queued request gets as it is freed, which Node's reusedSocket does not mark (socketUsedBefore), and one
      // Node opened for a queued request that ended before it got it, which only reusedSocket marks. socketUsedBefore
      // comes first, so every connection is marked.
      reused = socketUsedBefore(socket) || outgoing.reusedSocket;
      const counted = (chunk: Buffer): void => {
        answerBytes += chunk.length;
      };
      socket.on('data', counted);
      outgoing.once('close', () => socket.removeListener('data', counted));
      if (reused) {
        state.connected = true;
        return;
      }
      socket.once(target.protocol === 'https:' ? 'secureConnect' : 'connect', () => {
        connected = performance.now();
        state.connected = true;
      });
    });
    outgoing.on('finish', () => {
      sent = performance.now();
      state.sent = true;
    });
    // `timeout` above is the socket's idle time only: an answer that keeps trickling, or a name lookup that hangs, would
    // keep the request (and the browser's request behind it) open without end. The whole request has the same limit.
    // It rejects itself too: once the answer has started, destroying the request need not reach this promise.
    const deadline = setTimeout(() => {
      const error = new GuardTimeout(`no complete answer within ${limit} ms`);
      reject(error);
      outgoing.destroy(error);
    }, limit);
    outgoing.on('close', () => clearTimeout(deadline));
    outgoing.on('timeout', () => outgoing.destroy(new GuardTimeout(`no answer within ${limit} ms`)));
    outgoing.on('error', (error) => {
      // The server's close of a kept connection before any byte of an answer is marked, so passOn can send a read once
      // more; a close after part of an answer (a 503 cut in its headers) never is.
      const begun = answerBegun(state.status, answerBytes);
      const closed = keptConnectionClosed(reused, begun, error);
      reject(closed === undefined ? error : Object.assign(error, { keptConnectionClosed: closed }));
    });
    if (body && body.length > 0) outgoing.end(body);
    else outgoing.end();
  });
}

async function outgoingHeaders(request: Request): Promise<Record<string, string>> {
  const headers: Record<string, string> = {};
  for (const [name, value] of Object.entries(await request.allHeaders())) {
    if (name.startsWith(':') || HOP_HEADERS.includes(name) || name === 'accept-encoding') continue;
    headers[name] = value;
  }
  headers['accept-encoding'] = 'gzip, deflate, br';
  return headers;
}

const NOT_ALLOWED_IN_A_RUN = (what: string, run: EnvironmentRun): Error =>
  new Error(`${what} is not allowed in a run on ${run.name}: the request guard of fixtures/environment.ts stays on.`);

function lock(target: object, names: string[], run: EnvironmentRun, owner: string): void {
  for (const name of names) {
    Object.defineProperty(target, name, {
      configurable: false,
      writable: false,
      value: () => {
        throw NOT_ALLOWED_IN_A_RUN(`${owner}.${name}()`, run);
      },
    });
  }
}

const ROUTING = ['route', 'unroute', 'unrouteAll', 'routeFromHAR', 'routeWebSocket'];

const MAX_REDIRECTS = 10;

/** The method of the next hop: 303, and 301 or 302 after a POST, turn into GET without a body (as browsers do). */
function nextMethod(status: number, method: string): string {
  if (status === 303 && method !== 'HEAD') return 'GET';
  if ((status === 301 || status === 302) && method === 'POST') return 'GET';
  return method;
}

/** Headers for the next hop of a request without a credential: no body headers after a change to GET. */
function nextHeaders(headers: Record<string, string>, keepBody: boolean): Record<string, string> {
  const next: Record<string, string> = {};
  for (const [name, value] of Object.entries(headers)) {
    if (!keepBody && (name === 'content-type' || name === 'content-length')) continue;
    next[name] = value;
  }
  return next;
}

/** The guard's request record of one hop it sent. */
function hopRecord(
  method: string,
  url: string,
  passed: Passed,
  outcome: RequestFields['outcome'],
  reason: string | null,
): LogRecord {
  return requestRecord({
    source: 'browser',
    method,
    url,
    status: passed.status,
    size: passed.size,
    start: passed.start,
    connect: passed.connect,
    wait: passed.wait,
    download: passed.download,
    total: passed.total,
    timing: 'guard',
    outcome,
    reason: withRenewed(reason, passed),
  });
}

/** A line's reason with what passOn did when a kept connection had been closed (Passed.renewed), when it did. */
function withRenewed(reason: string | null, passed: Passed): string | null {
  if (!passed.renewed) return reason;
  return reason ? `${reason}; ${passed.renewed}` : passed.renewed;
}

/**
 * Contexts this test guarded, with the function that lists the requests they sent without the guard's route
 * (RouteWatch.take): `final` false for a context that stays open (the run's wallet), which counts only requests that
 * ended without the route and keeps those still in flight for the next check; true for a context whose test ended or
 * that closed, which counts every request the route has not seen. Each request is listed once.
 */
const guardedContexts = new WeakMap<BrowserContext, (final: boolean) => Request[]>();
/** The RouteWatch of each guarded context, for the wait at the end of its test (untilRouted). */
const routeWatches = new WeakMap<BrowserContext, RouteWatch<Request>>();
let contextsOfThisTest: BrowserContext[] = [];

/** Opens a DevTools session of a guarded context for the guard's own fixtures (set before `newCDPSession` is locked). */
const devToolsOf = new WeakMap<BrowserContext, (page: Page) => Promise<CDPSession>>();

/** The navigations of each page of a guarded context, kept in memory while its test runs (failure-evidence.ts). */
const navigationsOf = new WeakMap<Page, NavigationRecorder>();
/**
 * What the browser reports about each page of a guarded context, through a DevTools session of the guard's own
 * (PageProbe of failure-evidence.ts): its requests without an end, and the stack of a page that no longer answers.
 */
const probesOf = new WeakMap<Page, PageProbe>();
/** Opens a DevTools session of a guarded browser, kept before `newBrowserCDPSession` is locked (rendererCpu). */
const browserDevToolsOf = new WeakMap<Browser, () => Promise<CDPSession>>();
/** The answers of the guard the browser refused (Fetch.fulfillRequest), which Playwright drops: kept for the evidence. */
const refusedFulfils = new RefusedFulfils();

/**
 * Watches the answers the browser refuses, once per worker. Playwright sends its DevTools commands from this same
 * process; the package exports nothing of that side, so the class of its sessions is taken from the browser at hand:
 * the object behind `browser` in this process (the connection's `toImpl`) holds the browser's own session, and every
 * session of a page is of the same class. Where one of these parts is missing (a browser of another process, another
 * Playwright), nothing is watched and the evidence says so (fulfils_unwatched).
 */
function watchRefusedFulfils(browser: Browser): void {
  if (refusedFulfils.watched) return;
  try {
    const client = browser as unknown as { _connection?: { toImpl?: (object: unknown) => unknown } };
    const behind = client._connection?.toImpl?.(browser) as { _session?: object } | undefined;
    const session = behind?._session;
    watchFulfils(session ? Object.getPrototypeOf(session) : undefined, refusedFulfils);
  } catch {
    // Not watched.
  }
}

/** The evidence this test kept so far, and the pages it is of: a page is read once per test. */
let evidenceOfThisTest: PageEvidence[] = [];
let evidencePagesOfThisTest = new WeakSet<Page>();

/**
 * For a failed test, before its pages close: what each of `pages` shows and where it went (failure-evidence.ts), as
 * lines of the test's log and as EVIDENCE_FILE with a picture per page in the test's output directory. A test that
 * passed, or was skipped, keeps nothing: its recording is dropped with its pages. Never throws, so a page that no longer
 * answers changes nothing about the failure the test already has.
 */
async function keepFailureEvidence(testInfo: TestInfo, log: TestLog | undefined, pages: Page[]): Promise<void> {
  const failed =
    testInfo.status === 'failed' || testInfo.status === 'timedOut' || (log !== undefined && log.violations.length > 0);
  if (!failed) return;
  try {
    const added: PageEvidence[] = [];
    // What the repository knows (the app's fixed texts and route segments) and the run's own origins: only what is one
    // of them is written, everything else of the page leaves a marker or a count (failure-evidence.ts).
    const run = CURRENT.run;
    const knows = known(run ? [run.appUrl, run.apiUrl] : []);
    for (const page of pages) {
      if (evidencePagesOfThisTest.has(page) || evidenceOfThisTest.length >= MAX_PAGES) continue;
      evidencePagesOfThisTest.add(page);
      const index = evidenceOfThisTest.length + 1;
      const picture = testInfo.outputPath(`failure-evidence-page-${index}.png`);
      const browser = page.context().browser();
      const openBrowser = browser ? browserDevToolsOf.get(browser) : undefined;
      const evidence = await pageEvidence(page, navigationsOf.get(page), index, picture, knows, undefined, {
        page: probesOf.get(page),
        browser: openBrowser ? async () => (await openBrowser()) as unknown as ProbeSession : undefined,
      });
      evidenceOfThisTest.push(evidence);
      added.push(evidence);
    }
    if (added.length === 0) return;
    // The name of the test: its spec file, when the runner's title path names the file it read, and each title that
    // stands in that file as it is written; a title made at run time leaves a marker (evidenceTest).
    const titles = testInfo.titlePath.filter(Boolean);
    const namesTheFile = [testInfo.project.testDir, testInfo.config.rootDir].some(
      (dir) => titles.length > 0 && path.resolve(dir, titles[0]) === testInfo.file,
    );
    let source: string | null = null;
    try {
      source = fs.readFileSync(testInfo.file, 'utf8');
    } catch {
      // No spec file to compare with: no title is written.
    }
    const header = {
      test: evidenceTest(titles, namesTheFile ? titles[0] : null, source),
      status: evidenceStatus(testInfo.status),
      time: new Date().toISOString(),
    };
    // The answers the browser refused while this test ran; where nobody could watch them, that is said instead.
    const refused = refusedFulfils.since(Date.now() - testInfo.duration);
    const fulfils = {
      ...(refused.length > 0 ? { fulfils_refused: refused } : {}),
      ...(refusedFulfils.watched ? {} : { fulfils_unwatched: true as const }),
    };
    const file = testInfo.outputPath(EVIDENCE_FILE);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, fitEvidence({ ...header, pages: evidenceOfThisTest, ...fulfils }));
    for (const record of evidenceRecords({ ...header, pages: added, ...fulfils })) log?.add(record);
  } catch (error) {
    // Neither the error's own text nor the name of the test is written: both can name what the page showed.
    process.stderr.write(notKeptNote(error));
  }
}

/**
 * Guards a context: every request, WebSocket, console line and page error of it goes to the log `logOf` names when it
 * happens. A context of one test names that test's log: a request writes its line there, and the end of the test waits
 * for it (TestLog.settle). The shared context of the run's wallet (`pending` set) names the log of the test that runs
 * now, and between two tests the log betweenTests (sharedLog): its requests are tracked in `pending` instead, so no
 * test's end waits for them (the open wallet keeps a live-update stream and its polls running); each writes its line
 * into the log current when it ends, and what is still open is settled when the context closes (closeRunWallet).
 */
async function guardContext(
  context: BrowserContext,
  run: EnvironmentRun,
  logOf: () => TestLog,
  pending?: TestLog,
): Promise<void> {
  if (guardedContexts.has(context)) return;
  const routeWatch = new RouteWatch<Request>();
  guardedContexts.set(context, (final) => routeWatch.take(final));
  routeWatches.set(context, routeWatch);
  contextsOfThisTest.push(context);

  const handle = async (route: Route, logNow: () => TestLog): Promise<void> => {
    // When the handler took the request, before its first await: the line of a request it cannot answer names it.
    const taken = { at: Date.now(), t0: performance.now() };
    const request = route.request();
    routeWatch.routed(request);
    // The handler ends the browser's request by a fulfill or an abort of the route. Only one the route took ends it:
    // then the wait for a quiet page of the shared spec files learns it from the guard (requestEndedByGuard), because
    // the browser's own report of that end can stay away. A fulfill or an abort the route rejected, and a handler that
    // failed, report nothing: the request stays open for that wait unless the browser reports its end.
    const ended = (): void => reportEndedByGuard(request);
    // Each line goes to the log current when it is written: for a context of one test always that test's log.
    const log: Pick<TestLog, 'add' | 'violation'> = {
      add: (record) => logNow().add(record),
      violation: (text) => logNow().violation(text),
    };
    const firstMethod = request.method();
    const firstUrl = request.url();
    let method = firstMethod;
    let url = firstUrl;
    // A read a test-only configuration names (run.answered, never on dev, stg or prd): answered here, never sent.
    if (allowedEntry(run.answered, method, url, false)) {
      const { outcome, reason } = await fulfilOrAborted(
        route,
        { status: 200, contentType: 'text/plain', body: '' },
        'answered by the guard with an empty 200 (test-only configuration); never sent',
        ended,
      );
      log.add(requestRecord({ source: 'browser', method, url, status: 200, size: 0, timing: 'none', outcome, reason }));
      return;
    }
    const refused = refusal(run, method, url);
    if (refused) {
      const report = clientErrorReport(request);
      const reason = refused.reason + report;
      log.add(requestRecord({ source: 'browser', method, url, timing: 'none', outcome: 'blocked', reason }));
      log.violation(`blocked ${refused.text}${report}`);
      await abortOrRejected(route, 'blockedbyclient', ended);
      return;
    }

    // The guard sends the request and follows the redirects itself, each hop checked before it is sent and none of a
    // request that carries a credential; the browser gets only the final answer.
    // The headers come from the browser (request.allHeaders); they too get a limit, so a request whose headers never
    // come is logged and ended instead of keeping the browser's request open until the test times out.
    let headers: Record<string, string>;
    try {
      headers = await withLimit(
        outgoingHeaders(request),
        HEADERS_TIMEOUT_MS,
        `the browser gave no headers of the request within ${HEADERS_TIMEOUT_MS} ms`,
      );
    } catch (error) {
      await endUnanswered(route, log, method, url, error, taken, newPassState(), ended);
      return;
    }
    let body: Buffer | null = request.postDataBuffer();
    let passed: Passed;
    let redirects = 0;
    for (let hop = 0; ; hop += 1) {
      const state = newPassState();
      try {
        passed = await passOn(method, url, headers, body, state);
      } catch (error) {
        await endUnanswered(route, log, method, url, error, taken, { ...state, hop }, ended);
        return;
      }
      const location = passed.headers.location;
      if (passed.status < 300 || passed.status >= 400 || location === undefined) break;

      // Before anything of the target is read: the guard refuses every redirect of a request that carries a credential.
      const withCredential = credentialRedirect(passed.status, headers);
      if (withCredential) {
        log.add(hopRecord(method, url, passed, 'blocked', withCredential));
        log.violation(`blocked ${method} ${redactUrl(url)}, ${withCredential}`);
        await abortOrRejected(route, 'blockedbyclient', ended);
        return;
      }

      const next = new URL(location, url).toString();
      const method2 = nextMethod(passed.status, method);
      const refusedHop = refusal(run, method2, next);
      const stop =
        hop + 1 > MAX_REDIRECTS
          ? `redirect ${hop + 1} of ${firstMethod} ${redactUrl(firstUrl)}: more than ${MAX_REDIRECTS} redirects; the guard did not send it`
          : refusedHop
            ? `redirect ${hop + 1} of ${firstMethod} ${redactUrl(firstUrl)}, from ${redactUrl(url)} to ${method2} ${redactUrl(next)}, which is ${refusedHop.reason}; the guard did not send it`
            : null;
      if (stop) {
        log.add(hopRecord(method, url, passed, 'blocked', stop));
        log.violation(`blocked ${firstMethod} ${redactUrl(firstUrl)}: ${stop}`);
        await abortOrRejected(route, 'blockedbyclient', ended);
        return;
      }
      log.add(hopRecord(method, url, passed, 'finished', `redirect to ${redactUrl(next)}, followed by the guard`));
      const keepBody = method2 === method;
      headers = nextHeaders(headers, keepBody);
      body = keepBody ? body : null;
      method = method2;
      url = next;
      redirects += 1;
    }

    // The browser gets the final answer under the address it asked for. After at least one redirect - also a chain that
    // returns to the address asked - the answer names its real address in GUARD_FINAL_URL_HEADER, so a test can refuse
    // every redirected answer; a direct answer never carries it, not even when the server sent one itself.
    const { [GUARD_FINAL_URL_HEADER]: _planted, ...ownHeaders } = passed.headers;
    const answerHeaders = redirects > 0 ? { ...ownHeaders, [GUARD_FINAL_URL_HEADER]: url } : ownHeaders;
    const { outcome, reason } = await fulfilOrAborted(
      route,
      { status: passed.status, headers: answerHeaders, body: passed.body },
      null,
      ended,
    );
    log.add(hopRecord(method, url, passed, outcome, reason ?? (passed.streamCut ? eventStreamReason(passed) : null)));
  };
  // Each request is tracked from its start, so the end of the test waits for its line (TestLog.settle); one of the
  // shared context is tracked in `pending`, which only the close of that context waits for.
  await context.route('**/*', (route) => {
    const { method, url } = { method: route.request().method(), url: route.request().url() };
    if (pending) return pending.track('browser', method, url, handle(route, logOf));
    const log = logOf();
    return log.track(
      'browser',
      method,
      url,
      handle(route, () => log),
    );
  });

  // No WebSocket is on any list: each one is closed before it connects.
  await context.routeWebSocket(/.*/, (socket) => {
    const log = logOf();
    log.add(
      requestRecord({
        source: 'browser',
        method: 'GET',
        url: socket.url(),
        timing: 'none',
        outcome: 'blocked',
        reason: `WebSocket, ${blockedReason(run)}`,
      }),
    );
    log.violation(`blocked WebSocket ${redactUrl(socket.url())}: ${blockedReason(run)}`);
    void socket.close({ code: 1008, reason: 'blocked by the request guard' }).catch(() => undefined);
  });

  // Every request the browser sent: one that never reached the route above left without a check (outcome `unchecked`).
  // The `request` event comes before the route's handler runs, so whether a request passed the route is known only once
  // it ended (finished or failed).
  context.on('request', (request) => routeWatch.seen(request));
  context.on('requestfinished', (request) => routeWatch.ended(request));
  context.on('requestfailed', (request) => routeWatch.ended(request));

  // Where the main frame of each page goes, kept in memory for the evidence of a failed test (failure-evidence.ts): the
  // page reports its own history calls and popstate through this function, from a script that runs before its own.
  await context.exposeBinding(HISTORY_BINDING, ({ page, frame }, payload: unknown) => {
    if (frame !== page.mainFrame()) return;
    navigationsOf.get(page)?.fromPage(payload);
  });
  await context.addInitScript(historyRecorderSource());

  // Console errors and warnings, and uncaught page errors, of every page of the context.
  const openDevTools = context.newCDPSession.bind(context);
  const watch = (page: Page): void => {
    navigationsOf.set(page, watchNavigations(page));
    // The probe of the page, from its start: a page that stops answering later takes no new session and enables no
    // debugger any more. A page that is gone before the session opens is followed by nobody, which is no error.
    const probe = new PageProbe();
    probesOf.set(page, probe);
    void openDevTools(page)
      .then((session) => probe.start(session as unknown as ProbeSession))
      .catch(() => undefined);
    lock(page, ROUTING, run, 'page');
    Object.defineProperty(page, 'request', {
      value: guardApi(page.request, run, logOf, 'request', contextBaseURL(context)),
      writable: false,
    });
    page.on('console', (message) => {
      const level = message.type();
      if (level !== 'error' && level !== 'warning') return;
      const location = message.location();
      logOf().add({
        type: 'console',
        level,
        text: redactText(message.text()),
        source: location.url ? redactUrl(location.url) : null,
        time: new Date().toISOString(),
      });
    });
    page.on('pageerror', (error) => {
      logOf().add({
        type: 'console',
        level: 'error',
        text: redactText(`${error.name}: ${error.message}`),
        source: null,
        time: new Date().toISOString(),
      });
    });
  };
  for (const page of context.pages()) watch(page);
  context.on('page', watch);

  Object.defineProperty(context, 'request', {
    value: guardApi(context.request, run, logOf, 'request', contextBaseURL(context)),
    writable: false,
  });
  // The guard keeps the one use of the DevTools protocol a run has, for itself: the virtual passkey device of the
  // fixture `virtualPasskey` below. A spec never gets a session.
  devToolsOf.set(context, context.newCDPSession.bind(context));
  lock(context, [...ROUTING, 'newCDPSession'], run, 'context');
}

/**
 * A passkey device for the page, as a phone or laptop has one: a Chromium virtual authenticator with resident keys,
 * user verification and the PRF extension, which answers every passkey prompt by itself. The same device as
 * fixtures/passkey-wallet.ts gives the ci-only passkey specs; here it is all a spec gets (no session, no handle).
 */
async function installVirtualPasskey(page: Page): Promise<void> {
  // On dev, stg and prd the page of the fixture is a page of a guarded context, so the guard kept its way to a DevTools
  // session. The test stack has no guard: its context opens the session itself.
  const context = page.context();
  const open = CURRENT.run
    ? (devToolsOf.get(context) as (page: Page) => Promise<CDPSession>)
    : context.newCDPSession.bind(context);
  const session = await open(page);
  await session.send('WebAuthn.enable');
  await session.send('WebAuthn.addVirtualAuthenticator', {
    options: {
      protocol: 'ctap2',
      ctap2Version: 'ctap2_1',
      transport: 'internal',
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      hasPrf: true,
      automaticPresenceSimulation: true,
    },
  });
}

/**
 * Logs the requests one context sent without the guard's route since the last call (guardedContexts, `final` as
 * there); one outside the list fails. `prefix` starts the refusal of one that ended before the test it is logged in.
 */
function logUncheckedOf(context: BrowserContext, run: EnvironmentRun, log: TestLog, final: boolean, prefix = ''): void {
  for (const request of guardedContexts.get(context)?.(final) ?? []) {
    const { record, violation } = uncheckedRecord(request, run, Date.now());
    log.add(record);
    if (violation) log.violation(`${prefix}${violation}`);
  }
  // What the browser announced only as Playwright closed the context: held there and never sent (RouteWatch.closing).
  for (const request of routeWatches.get(context)?.takeHeld() ?? []) log.add(heldRecord(request, Date.now()));
}

/** The start of a refusal on the run's wallet page that happened while no test ran (takeBetweenTests says the same). */
const BETWEEN_TESTS_PREFIX = "between two tests, on the page of the run's wallet: ";

/**
 * At the start of a test: the requests of the run's wallet page that ended without the route since the last test
 * ended, counted in this test's log with the prefix of everything else that happened between two tests.
 */
function logUncheckedBetweenTests(run: EnvironmentRun, log: TestLog): void {
  if (runWalletState) logUncheckedOf(runWalletState.context, run, log, false, BETWEEN_TESTS_PREFIX);
}

/**
 * Logs the requests the contexts of this test, and the shared context of the run's wallet, sent without the guard's
 * route; one outside the list fails the test. Each request is listed once (guardedContexts). The shared context stays
 * open: only its requests that ended without the route count now, those in flight at the next check or its close.
 */
function logUncheckedRequests(run: EnvironmentRun, log: TestLog): void {
  const contexts = new Set(contextsOfThisTest);
  const shared = runWalletState?.context;
  if (shared) contexts.add(shared);
  for (const context of contexts) logUncheckedOf(context, run, log, context !== shared);
  contextsOfThisTest = [];
}

/**
 * The real newContext of each guarded browser, kept for the guard's own use: the shared context of the run's wallet
 * (fixture `runWallet`) lives through several tests and logs into the test that runs now, so it is made here and
 * guarded with sharedLog, not with the log of the test that happens to create it. A spec never gets it.
 */
const unguardedNewContext = new WeakMap<Browser, Browser['newContext']>();

/**
 * A browser of the run: a new context gets the guard of the test that runs now (none outside a test), with service
 * workers blocked and no stored session; a page or CDP session of its own is refused.
 */
function guardBrowser(browser: Browser, run: EnvironmentRun): Browser {
  const newContext = browser.newContext.bind(browser);
  unguardedNewContext.set(browser, newContext);
  Object.defineProperty(browser, 'newContext', {
    configurable: false,
    writable: false,
    value: async (options: Parameters<Browser['newContext']>[0] = {}) => {
      const log = currentLog;
      if (!log) throw NOT_ALLOWED_IN_A_RUN('A browser context outside a test', run);
      if ((options.serviceWorkers ?? 'block') !== 'block')
        throw NOT_ALLOWED_IN_A_RUN(`serviceWorkers: ${String(options.serviceWorkers)}`, run);
      if (options.storageState !== undefined) throw NOT_ALLOWED_IN_A_RUN('A stored session (storageState)', run);
      const context = await newContext({ ...options, serviceWorkers: 'block' });
      await guardContext(context, run, () => log);
      return context;
    },
  });
  browserDevToolsOf.set(browser, browser.newBrowserCDPSession.bind(browser));
  watchRefusedFulfils(browser);
  lock(browser, ['newPage', 'newBrowserCDPSession'], run, 'browser');
  return browser;
}

/**
 * The worker's Playwright object, once per worker: a browser it launches is guarded (guardBrowser), every other way to
 * a browser (persistent context, server, connect, CDP, devices) throws, and a new request context gets the guard of
 * the test that runs now.
 */
function guardPlaywright(playwright: unknown, run: EnvironmentRun): void {
  const types = playwright as Record<string, unknown>;
  for (const name of ['chromium', 'firefox', 'webkit', '_android', '_electron', '_bidiChromium', '_bidiFirefox']) {
    const type = types[name] as Record<string, unknown> | undefined;
    if (!type || typeof type !== 'object') continue;
    const launch = type.launch;
    lock(type, ['launchPersistentContext', 'launchServer', 'connect', 'connectOverCDP', 'devices'], run, name);
    if (typeof launch === 'function') {
      Object.defineProperty(type, 'launch', {
        configurable: false,
        writable: false,
        value: async (...args: unknown[]) =>
          guardBrowser((await (launch as (...a: unknown[]) => Promise<Browser>).apply(type, args)) as Browser, run),
      });
    }
  }
  const request = types.request as { newContext?: (options?: unknown) => Promise<APIRequestContext> } | undefined;
  if (request?.newContext) {
    const newRequestContext = request.newContext.bind(request);
    Object.defineProperty(request, 'newContext', {
      configurable: false,
      writable: false,
      value: async (options?: unknown) => {
        const log = currentLog;
        if (!log) throw NOT_ALLOWED_IN_A_RUN('A request context outside a test', run);
        // Playwright merges the options over the test's `use` options (APIRequest.newContext): the same baseURL here.
        const defaults = (playwright as { _defaultContextOptions?: object })._defaultContextOptions;
        const { baseURL } = { ...defaults, ...(options as object | undefined) } as { baseURL?: string };
        return guardApi(await newRequestContext(options), run, log, 'request', baseURL);
      },
    });
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// The request fixtures and Node's fetch
// ---------------------------------------------------------------------------------------------------------------------

const API_METHODS = ['fetch', 'get', 'post', 'put', 'patch', 'delete', 'head'];
const guardedApis = new WeakSet<APIRequestContext>();

/** The write sendClaimedWrite starts right now; it never outlives the synchronous start of that one request. */
let claimedWrite: { method: string; url: string } | undefined;

/**
 * Starts the one write a run that only reads may send (EnvironmentRun.readsOnly, stg and prd): `send` is called at once
 * and may start exactly one request of a request fixture, with this method and this whole address. The list must name it
 * all the same. Every other request of such a run, a second one of `send` and each request of a page is still refused.
 * Only fixtures/test-customer.ts calls it, after claimSignIn took the run's one sign-in; a spec file may not import it
 * (checkEnvironmentSpecs). Where writes are allowed by the list alone (dev, ci) it changes nothing.
 */
export function sendClaimedWrite<T>(method: string, url: string, send: () => Promise<T>): Promise<T> {
  claimedWrite = { method: method.toUpperCase(), url: new URL(url).toString() };
  try {
    return send();
  } finally {
    claimedWrite = undefined;
  }
}

/** Whether this request is the claimed write being started; it can be taken once. */
function takeClaimedWrite(method: string, url: string): boolean {
  if (claimedWrite?.method !== method || claimedWrite.url !== url) return false;
  claimedWrite = undefined;
  return true;
}

/**
 * The address Playwright sends a request to: a relative URL resolved against the baseURL of that request context
 * (constructURLBasedOnBaseURL in playwright-core), the URL unchanged where that fails. The guard checks and logs this
 * address, never one resolved against another base.
 */
function resolveLikePlaywright(url: string, baseURL: string | undefined): string {
  try {
    return new URL(url, baseURL).toString();
  } catch {
    return url;
  }
}

/**
 * The address with the request's `params` as Playwright adds them (APIRequestContext.fetch in playwright-core): a
 * string or URLSearchParams replaces the query, an object appends each defined value as text. The guard checks and
 * logs this address.
 */
function withParamsLikePlaywright(url: string, params: unknown): string {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return url;
  }
  if (typeof params === 'string' || params instanceof URLSearchParams) {
    const encoded = params.toString();
    if (encoded) parsed.search = encoded;
  } else if (params !== null && typeof params === 'object') {
    for (const [name, value] of Object.entries(params as Record<string, unknown>)) {
      if (value !== undefined) parsed.searchParams.append(name, String(value));
    }
  }
  return parsed.toString();
}

/** The baseURL of a browser context, which its `request` and every page's `request` use (`_options` of the client). */
function contextBaseURL(context: BrowserContext): string | undefined {
  return (context as unknown as { _options?: { baseURL?: string } })._options?.baseURL;
}

/**
 * A request context behind the guard. `logOf` is the log of one test, or (for the `request` of the run's wallet page)
 * the function that names the log current when a request starts; the request writes its line there.
 */
function guardApi(
  api: APIRequestContext,
  run: EnvironmentRun,
  logOf: TestLog | (() => TestLog),
  source: 'request',
  baseURL: string | undefined,
): APIRequestContext {
  if (guardedApis.has(api)) return api;
  const guarded = new Proxy(api, {
    get(target, property, receiver) {
      const value = Reflect.get(target, property, receiver) as unknown;
      if (typeof property !== 'string' || !API_METHODS.includes(property) || typeof value !== 'function') {
        return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(target) : value;
      }
      return (urlOrRequest: string | Request, options: Record<string, unknown> = {}): Promise<APIResponse> => {
        const rawUrl = typeof urlOrRequest === 'string' ? urlOrRequest : urlOrRequest.url();
        const url = withParamsLikePlaywright(resolveLikePlaywright(rawUrl, baseURL), options.params);
        const method =
          property === 'fetch'
            ? String(options.method || (typeof urlOrRequest === 'string' ? 'GET' : urlOrRequest.method())).toUpperCase()
            : property.toUpperCase();
        const log = logOf instanceof TestLog ? logOf : logOf();
        return log.track(source, method, url, send(urlOrRequest, options, method, url, log));
      };

      async function send(
        urlOrRequest: string | Request,
        options: Record<string, unknown>,
        method: string,
        url: string,
        log: TestLog,
      ): Promise<APIResponse> {
        // Playwright repeats a request with maxRetries on a reset connection; the log would show one request for two.
        const retries = options.maxRetries;
        const retried = `maxRetries ${String(retries)} is not allowed in a run on ${run.name}: each attempt would be a request the log does not show`;
        const refused =
          retries !== undefined && retries !== 0
            ? { reason: retried, text: `${method} ${redactUrl(url)}: ${retried}` }
            : refusal(run, method, url, takeClaimedWrite(method, url));
        if (refused) {
          const { reason, text } = refused;
          log.add(requestRecord({ source, method, url, timing: 'none', outcome: 'blocked', reason }));
          log.violation(`blocked ${text}`);
          throw new Error(`Blocked ${text}`);
        }
        const start = Date.now();
        const t0 = performance.now();
        try {
          // A redirect is never followed here: its target is a request of its own, checked when the test sends it.
          const response = await (value as (...args: unknown[]) => Promise<APIResponse>).call(target, urlOrRequest, {
            ...options,
            maxRedirects: 0,
          });
          const body = await response.body().catch(() => null);
          log.add(
            requestRecord({
              source,
              method,
              url,
              status: response.status(),
              size: body ? body.length : null,
              start,
              total: performance.now() - t0,
              timing: 'total-only',
              outcome: 'finished',
            }),
          );
          return response;
        } catch (error) {
          const message = (error as Error).message;
          log.add(
            requestRecord({
              source,
              method,
              url,
              start,
              total: null,
              timing: 'none',
              outcome: /timeout/i.test(message) ? 'timed_out' : 'failed',
              reason: message,
            }),
          );
          throw error;
        }
      }
    },
  });
  guardedApis.add(guarded);
  return guarded;
}

// ---------------------------------------------------------------------------------------------------------------------
// What a spec reaches: the public members of an explicit list, nothing else
// ---------------------------------------------------------------------------------------------------------------------

const LOCATING = [
  'locator',
  'getByRole',
  'getByText',
  'getByLabel',
  'getByPlaceholder',
  'getByAltText',
  'getByTitle',
  'getByTestId',
  'frameLocator',
];
const ACTING = [
  'click',
  'dblclick',
  'fill',
  'press',
  'type',
  'check',
  'uncheck',
  'setChecked',
  'hover',
  'focus',
  'tap',
  'selectOption',
  'dragAndDrop',
];
const READING = [
  'isVisible',
  'isHidden',
  'isEnabled',
  'isDisabled',
  'isChecked',
  'isEditable',
  'textContent',
  'innerText',
  'innerHTML',
  'getAttribute',
  'inputValue',
];
const WAITING = ['waitForLoadState', 'waitForURL', 'waitForSelector', 'waitForFunction', 'waitForTimeout'];
const EVENTS = ['on', 'once', 'off', 'addListener', 'removeListener'];

/**
 * The members a spec may use, per class of Playwright's client. A member that is not named here (also every `_`
 * internal, `route`, `newCDPSession`, `exposeBinding`, `browserType`, `selectors`, `storageState`, `screenshot`, ...)
 * throws and is logged as blocked; an object of a class not named here (an ElementHandle or JSHandle) is handed out
 * as it is, without a shield.
 */
const SURFACE: Record<string, readonly string[]> = {
  Playwright: ['request'],
  APIRequest: ['newContext'],
  APIRequestContext: ['fetch', 'get', 'head', 'post', 'put', 'patch', 'delete', 'dispose'],
  APIResponse: ['body', 'json', 'text', 'ok', 'status', 'statusText', 'headers', 'headersArray', 'url', 'dispose'],
  Browser: ['newContext', 'contexts', 'version', 'isConnected'],
  BrowserContext: [
    'newPage',
    'pages',
    'request',
    'cookies',
    'serviceWorkers',
    'close',
    'setDefaultTimeout',
    'setDefaultNavigationTimeout',
    ...EVENTS,
  ],
  Page: [
    'goto',
    'reload',
    'goBack',
    'goForward',
    'url',
    'title',
    'content',
    'isClosed',
    'close',
    'mainFrame',
    'frames',
    'frame',
    'context',
    'request',
    'keyboard',
    'mouse',
    'touchscreen',
    'viewportSize',
    'setViewportSize',
    'bringToFront',
    'evaluate',
    'waitForResponse',
    'waitForRequest',
    'setDefaultTimeout',
    'setDefaultNavigationTimeout',
    ...LOCATING,
    ...ACTING,
    ...READING,
    ...WAITING,
    ...EVENTS,
  ],
  Frame: [
    'goto',
    'url',
    'name',
    'title',
    'content',
    'page',
    'parentFrame',
    'childFrames',
    'isDetached',
    'evaluate',
    ...LOCATING,
    ...ACTING,
    ...READING,
    ...WAITING,
  ],
  Locator: [
    ...LOCATING,
    ...ACTING,
    ...READING,
    'pressSequentially',
    'blur',
    'clear',
    'selectText',
    'scrollIntoViewIfNeeded',
    'allTextContents',
    'allInnerTexts',
    'count',
    'all',
    'first',
    'last',
    'nth',
    'filter',
    'and',
    'or',
    'waitFor',
    'boundingBox',
    'evaluate',
    'evaluateAll',
    'page',
    'contentFrame',
    'ariaSnapshot',
    // The message of a failed expect writes the locator with `String(locator)` (formatMatcherMessage of Playwright's
    // matcherHint.js): the first caller is then the built-in String, which counts as the spec's own, so without this
    // member the refusal replaced the real error. It returns the locator's description and sends nothing.
    'toString',
  ],
  FrameLocator: [...LOCATING, 'first', 'last', 'nth', 'owner'],
  Request: [
    'url',
    'method',
    'headers',
    'allHeaders',
    'headersArray',
    'headerValue',
    'postData',
    'postDataJSON',
    'resourceType',
    'isNavigationRequest',
    'frame',
    'response',
    'redirectedFrom',
    'redirectedTo',
    'failure',
    'timing',
    'sizes',
  ],
  Response: [
    'url',
    'status',
    'statusText',
    'ok',
    'headers',
    'allHeaders',
    'headersArray',
    'headerValue',
    'headerValues',
    'body',
    'json',
    'text',
    'request',
    'frame',
    'finished',
  ],
  ConsoleMessage: ['type', 'text', 'location', 'page'],
  Dialog: ['type', 'message', 'defaultValue', 'accept', 'dismiss', 'page'],
  Keyboard: ['down', 'up', 'press', 'type', 'insertText'],
  Mouse: ['click', 'dblclick', 'down', 'up', 'move', 'wheel'],
  Touchscreen: ['tap'],
  Worker: ['url'],
  WebSocket: ['url', 'isClosed'],
};

/** Methods whose function argument runs in the browser: Playwright sends its text, so it is passed on as it is. */
const IN_BROWSER = ['evaluate', 'evaluateAll', 'waitForFunction'];

/** The file of this module, as V8 names it in a call site: the membrane asks who calls into it. */
const THIS_FILE = __filename;

const shieldTargets = new WeakMap<object, object>();
const shields = new WeakMap<object, object>();
const callbacks = new WeakMap<(...args: unknown[]) => unknown, (...args: unknown[]) => unknown>();

/** The class of a Playwright client object, when it is one with a surface; read without touching the object. */
function surfaceOf(value: object): string | undefined {
  const name = (Object.getPrototypeOf(value) as { constructor?: { name?: unknown } } | null)?.constructor?.name;
  return typeof name === 'string' && Object.prototype.hasOwnProperty.call(SURFACE, name) ? name : undefined;
}

function unshield(value: unknown): unknown {
  if (value === null || (typeof value !== 'object' && typeof value !== 'function')) return value;
  const target = shieldTargets.get(value as object);
  if (target) return target;
  if (Array.isArray(value)) return value.map(unshield);
  if (Object.getPrototypeOf(value) === Object.prototype) {
    const entries = Object.entries(value as Record<string, unknown>);
    if (entries.some(([, item]) => item !== null && typeof item === 'object' && shieldTargets.has(item))) {
      return Object.fromEntries(entries.map(([key, item]) => [key, unshield(item)]));
    }
  }
  return value;
}

/**
 * Tells the wait for a quiet page (fixtures/network-quiet.ts) that the guard ended a request: the route took its
 * fulfill or its abort (fulfilOrAborted, abortOrRejected of test-environments.ts). A spec follows the
 * requests of its shielded page, so its `request` event gave it the request's stand-in; the guard's own fixtures follow
 * the object itself. Both are reported; the one nobody follows changes nothing there.
 */
function reportEndedByGuard(request: Request): void {
  requestEndedByGuard(request);
  const standIn = shields.get(request);
  if (standIn) requestEndedByGuard(standIn as Request);
}

function shieldCallback(
  callback: (...args: unknown[]) => unknown,
  run: EnvironmentRun,
): (...args: unknown[]) => unknown {
  let wrapped = callbacks.get(callback);
  if (!wrapped) {
    wrapped = (...args: unknown[]) => unshield(callback(...args.map((arg) => shield(arg, run))));
    callbacks.set(callback, wrapped);
  }
  return wrapped;
}

/**
 * What a spec gets in place of a Playwright object: a stand-in that hands out only the members of SURFACE, each
 * returning a shielded result, and whose function arguments get shielded arguments. Playwright's own code (a file of
 * the Node guard's snapshot calling it) gets the real members, so Playwright's fixtures and matchers keep working with
 * the objects a spec passes them. The stand-in has no own keys and no prototype of Playwright's, so neither
 * Object.keys nor a prototype walk reaches the object behind it.
 */
function shield<T>(value: T, run: EnvironmentRun): T {
  if (value === null || value === undefined) return value;
  if (value instanceof Promise) return value.then((result: unknown) => shield(result, run)) as T;
  if (Array.isArray(value)) return value.map((item: unknown) => shield(item, run)) as T;
  if (typeof value !== 'object') return value;
  const target = value as object;
  if (shieldTargets.has(target)) return value;
  const kind = surfaceOf(target);
  if (!kind) return value;
  const known = shields.get(target);
  if (known) return known as T;
  const allowed = SURFACE[kind];
  const refuse = (what: string): Error => {
    const text = `${kind}.${what} is not allowed in a run on ${run.name}: a spec reaches only the listed members of the objects of fixtures/environment.ts`;
    currentLog?.violation(`blocked ${text}`);
    return new Error(text);
  };
  const playwrightCalls = (): boolean => NODE_GUARD?.playwrightCalls(THIS_FILE) === true;
  const proxy = new Proxy(Object.create(null) as object, {
    get(_stand, property) {
      if (typeof property === 'symbol' || property === 'then' || property === 'toJSON') {
        return playwrightCalls() ? Reflect.get(target, property, target) : undefined;
      }
      if (playwrightCalls()) {
        const real = Reflect.get(target, property, target) as unknown;
        // Methods run on the object behind the stand-in; the class itself stays as it is (matchers read its name).
        return typeof real === 'function' && property !== 'constructor'
          ? (real as (...args: unknown[]) => unknown).bind(target)
          : real;
      }
      if (!allowed.includes(property)) throw refuse(property);
      const member = Reflect.get(target, property, target) as unknown;
      if (typeof member !== 'function') return shield(member, run);
      return (...args: unknown[]) => {
        const passed = args.map((arg) =>
          typeof arg === 'function' && !IN_BROWSER.includes(property)
            ? shieldCallback(arg as (...a: unknown[]) => unknown, run)
            : unshield(arg),
        );
        const result = (member as (...a: unknown[]) => unknown).apply(target, passed);
        // on/once/... return the object itself: hand out the stand-in, not the object behind it.
        return result === target ? proxy : shield(result, run);
      };
    },
    has(_stand, property) {
      if (playwrightCalls()) return Reflect.has(target, property);
      return typeof property === 'string' && allowed.includes(property);
    },
    ownKeys() {
      return [];
    },
    getOwnPropertyDescriptor() {
      return undefined;
    },
    getPrototypeOf() {
      return playwrightCalls() ? Reflect.getPrototypeOf(target) : null;
    },
    set(_stand, property, value) {
      if (playwrightCalls()) return Reflect.set(target, property, value, target);
      throw refuse(`${String(property)} =`);
    },
    defineProperty(_stand, property) {
      throw refuse(`${String(property)} (defined)`);
    },
    deleteProperty(_stand, property) {
      if (playwrightCalls()) return Reflect.deleteProperty(target, property);
      throw refuse(`${String(property)} (deleted)`);
    },
    setPrototypeOf() {
      throw refuse('prototype (set)');
    },
  });
  shields.set(target, proxy);
  shieldTargets.set(proxy, target);
  return proxy as T;
}

async function fetchBody(
  input: Parameters<typeof fetch>[0],
  init?: Parameters<typeof fetch>[1],
): Promise<Buffer | null> {
  const body = init?.body ?? (input instanceof Request ? await input.clone().arrayBuffer() : null);
  if (body === null || body === undefined) return null;
  if (typeof body === 'string') return Buffer.from(body);
  if (body instanceof ArrayBuffer) return Buffer.from(body);
  if (ArrayBuffer.isView(body)) return Buffer.from(body.buffer, body.byteOffset, body.byteLength);
  if (body instanceof URLSearchParams) return Buffer.from(body.toString());
  throw new Error('fetch in a run on a real environment takes a body of text or bytes only');
}

function fetchHeaders(input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]): Record<string, string> {
  const headers: Record<string, string> = {};
  new Headers(input instanceof Request ? input.headers : undefined).forEach((value, name) => (headers[name] = value));
  new Headers(init?.headers).forEach((value, name) => (headers[name] = value));
  for (const name of HOP_HEADERS) delete headers[name];
  headers['accept-encoding'] = 'gzip, deflate, br';
  return headers;
}

/**
 * Node's fetch in a run: every call goes through the guard's own client (passOn), checked against the list first and
 * logged with the guard's times. A redirect is not followed (as `redirect: "manual"`): its target is a request of its
 * own, checked when the test sends it. Installed when this file loads, before any spec code runs.
 */
function guardFetch(run: EnvironmentRun): typeof fetch {
  return (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]): Promise<Response> => {
    let url: string;
    let method: string;
    try {
      url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url).toString();
      method = String(
        init?.method ?? (typeof input === 'object' && 'method' in input ? input.method : 'GET'),
      ).toUpperCase();
    } catch (error) {
      return Promise.reject(error as Error);
    }
    const log = currentLog;
    if (!log) {
      refuseOutsideTest(
        `blocked ${method} ${redactUrl(url)}: fetch outside a test`,
        requestRecord({
          source: 'fetch',
          method,
          url,
          timing: 'none',
          outcome: 'blocked',
          reason: 'fetch outside a test',
        }),
      );
      return Promise.reject(new Error(`Blocked ${method} ${redactUrl(url)}: fetch outside a test`));
    }
    // Tracked from its start, so the end of the test waits for its line (TestLog.settle).
    return log.track('fetch', method, url, send(input, init, log, method, url));
  };

  async function send(
    input: Parameters<typeof fetch>[0],
    init: Parameters<typeof fetch>[1],
    log: TestLog,
    method: string,
    url: string,
  ): Promise<Response> {
    const refused = refusal(run, method, url);
    if (refused) {
      const { reason, text } = refused;
      log.add(requestRecord({ source: 'fetch', method, url, timing: 'none', outcome: 'blocked', reason }));
      log.violation(`blocked ${text}`);
      throw new Error(`Blocked ${text}`);
    }
    let passed: Passed;
    try {
      passed = await passOn(method, url, fetchHeaders(input, init), await fetchBody(input, init));
    } catch (error) {
      const message = (error as Error).message;
      log.add(
        requestRecord({
          source: 'fetch',
          method,
          url,
          timing: 'none',
          outcome: error instanceof GuardTimeout ? 'timed_out' : 'failed',
          reason: message,
        }),
      );
      throw new TypeError(`fetch failed: ${message}`);
    }
    log.add(
      requestRecord({
        source: 'fetch',
        method,
        url,
        status: passed.status,
        size: passed.size,
        start: passed.start,
        connect: passed.connect,
        wait: passed.wait,
        download: passed.download,
        total: passed.total,
        timing: 'guard',
        outcome: 'finished',
        reason: withRenewed(null, passed),
      }),
    );
    const headers = new Headers();
    for (const [name, value] of Object.entries(passed.headers)) {
      for (const part of name === 'set-cookie' ? value.split('\n') : [value]) {
        try {
          headers.append(name, part);
        } catch {
          // A header value fetch cannot hold is left out of the answer.
        }
      }
    }
    const empty = [101, 204, 205, 304].includes(passed.status) || method === 'HEAD';
    return new Response(empty ? null : new Uint8Array(passed.body), { status: passed.status, headers });
  }
}

/** Node's WebSocket in a run: on no list, so every one is refused and logged. */
function guardWebSocket(run: EnvironmentRun): unknown {
  return class BlockedWebSocket {
    constructor(url: string | URL) {
      const text = `blocked WebSocket ${redactUrl(String(url))}: Node's WebSocket, ${blockedReason(run)}`;
      const record = requestRecord({
        source: 'fetch',
        method: 'GET',
        url: String(url),
        timing: 'none',
        outcome: 'blocked',
        reason: `Node's WebSocket, ${blockedReason(run)}`,
      });
      if (currentLog) currentLog.add(record);
      refuseOutsideTest(text, record);
      throw new Error(text.replace(/^blocked/, 'Blocked'));
    }
  };
}

if (CURRENT.run) {
  for (const [name, value] of [
    ['fetch', guardFetch(CURRENT.run)],
    ['WebSocket', guardWebSocket(CURRENT.run)],
  ] as const) {
    Object.defineProperty(globalThis, name, { value, writable: false, configurable: false, enumerable: false });
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// The run's wallet: one passkey wallet per run, shared by every test that asks for `runWallet`
// ---------------------------------------------------------------------------------------------------------------------

/** What a test of the run's wallet gets: the one open wallet page, at the desk, and the address it was opened at. */
export interface RunWallet {
  /** The page of the run's wallet, at the desk (/wallet, button Settings visible) when the test body starts. */
  page: Page;
  /** runEnvironment().passkeyAppUrl: the address whose passkeys the wallet-api of the run takes. */
  app: string;
}

interface RunWalletState {
  context: BrowserContext;
  page: Page;
  app: string;
  /** The test that created it. */
  createdBy: string;
  /** The last test that had it. */
  lastTest: string;
}

/** The run's wallet of this worker, once a test created it; the page lives until the end of the worker. */
let runWalletState: RunWalletState | undefined;
/** Why this worker has no wallet (any more): every later test that asks for it is skipped with this reason. */
let runWalletLost: string | undefined;
/** The spec file of the test that runs now, for the route recording of the wallet page in ci. */
let runWalletFile = '';

/** How long creating the wallet may take: its own limit, besides the test's. */
const RUN_WALLET_CREATION_MS = 100_000;
/**
 * How long the steps of the creation may take, below RUN_WALLET_CREATION_MS, so a creation that hangs ends on the
 * `failed` path (marker, the last wallet-api call) and leaves time for the context to close.
 */
const RUN_WALLET_STEPS_MS = 80_000;
/** How long a later test waits for the desk to show after the in-app way back or a reload. */
const DESK_WAIT_MS = 15_000;

function markerFile(run: EnvironmentRun): string {
  return path.join(run.outputDir, RUN_WALLET_MARKER);
}

function writeMarker(run: EnvironmentRun, marker: RunWalletMarker): void {
  fs.mkdirSync(run.outputDir, { recursive: true });
  fs.writeFileSync(markerFile(run), `${JSON.stringify(marker)}\n`);
}

/** The run's marker: absent only where the file is not there (ENOENT); `error` where it exists and cannot be read. */
function readMarker(run: EnvironmentRun): { exists: boolean; marker: RunWalletMarker | undefined; error?: string } {
  const file = readMarkerFile(() => fs.readFileSync(markerFile(run), 'utf8'));
  return { exists: file.exists, marker: parseRunWalletMarker(file.text), error: file.error };
}

/** A line of the test's log that says what became of the run's wallet in it, for the operator reading the log. */
function noteRunWallet(
  log: TestLog | undefined,
  event: 'created' | 'taken over' | 'skipped' | 'failed' | 'lost',
  text: string,
): void {
  log?.add({ type: 'run-wallet', event, text: redactText(text), time: new Date().toISOString() });
}

/** Skips the test with `reason`, noted in its log; never returns. */
function skipRunWalletTest(testInfo: TestInfo, log: TestLog | undefined, reason: string): never {
  noteRunWallet(log, 'skipped', reason);
  testInfo.skip(true, reason);
  throw new Error(reason);
}

/** The wallet's desk: path /wallet of the app (any query), with its button Settings visible. */
function atDeskPath(page: Page): boolean {
  try {
    return new URL(page.url()).pathname.replace(/\/+$/, '') === '/wallet';
  } catch {
    return false;
  }
}

async function deskShows(page: Page, timeout: number): Promise<boolean> {
  if (!atDeskPath(page)) return false;
  return page
    .getByRole('button', { name: 'Settings' })
    .waitFor({ state: 'visible', timeout })
    .then(
      () => true,
      () => false,
    );
}

/**
 * Creates the run's wallet through the screens, as a customer does: a fresh passkey wallet with PRF on a virtual
 * passkey device, in a context of its own that the guard watches with sharedLog (in ci: isolated from external hosts
 * and with its navigations recorded, as the `page` fixture). Fails at once, naming the call, when a wallet-api call of
 * the creation is not answered with 2xx or gets no answer (refusedCreationCall), not after the screens' wait.
 */
async function createRunWallet(browser: Browser, testInfo: TestInfo): Promise<RunWalletState> {
  const run = CURRENT.run;
  const app = CURRENT.info.passkeyAppUrl;
  let context: BrowserContext;
  if (run) {
    const newContext = unguardedNewContext.get(browser);
    if (!newContext) throw new Error(`The browser of the run on ${run.name} has no request guard (guardBrowser).`);
    context = await newContext({ serviceWorkers: 'block' });
    await guardContext(context, run, sharedLog, betweenTests);
  } else {
    context = await browser.newContext();
  }
  try {
    const page = await context.newPage();
    if (!run) {
      await isolateFromExternalHosts(page);
      page.on('framenavigated', (frame) => {
        if (frame !== page.mainFrame()) return;
        try {
          recordVisitedRoute(new URL(frame.url()).pathname, runWalletFile);
        } catch {
          // about:blank and similar non-URL navigations carry no path to record.
        }
      });
    }
    await installVirtualPasskey(page);

    let refuse: (error: Error) => void = () => undefined;
    const refused = new Promise<never>((_resolve, reject) => (refuse = reject));
    refused.catch(() => undefined);
    // The wallet-api calls of the creation so far, for the failure that names where it stopped.
    let lastCall = 'none';
    const onResponse = (response: PageResponse): void => {
      const request = response.request();
      const status = response.status();
      if (!creationCall(request.url())) return;
      lastCall = `${request.method()} ${new URL(request.url()).pathname} answered ${status}`;
      if (status >= 200 && status < 300) return;
      void (async () => {
        const body = await response.text().catch(() => undefined);
        const retryAfter = await response.headerValue('retry-after').catch(() => null);
        const text = refusedCreationCall({ method: request.method(), url: request.url(), status, body, retryAfter });
        if (text) refuse(new Error(text));
      })();
    };
    const onFailed = (request: Request): void => {
      const text = failedCreationCall(request.method(), request.url(), request.failure()?.errorText ?? 'failed');
      if (text) refuse(new Error(text));
    };
    page.on('response', onResponse);
    page.on('requestfailed', onFailed);
    // The steps of a customer who creates a wallet (as the sale's spec, now shared/wallet-z-sell.spec.ts, did it for itself). A step that fails
    // fails the creation with its own message and the last wallet-api call.
    const failure = (what: string): Error =>
      new Error(`The run's wallet could not be created: ${what} (last wallet-api call of the creation: ${lastCall}).`);
    const steps = (async () => {
      await page.goto(`${app}/wallet?lang=en`);
      // /wallet asks for the passkey by itself; a device without a passkey of this site has none, so the choice shows.
      await expect(page.getByText('Do you already have a DFX Web Wallet?')).toBeVisible({ timeout: 30_000 });
      await page.getByRole('button', { name: 'Create a new wallet' }).click();
      await page.getByLabel(/Wallet name|Give your wallet a name/).fill('Live check');
      await page.getByRole('button', { name: 'Create wallet' }).click();
      await expect(page.getByRole('button', { name: 'Settings' })).toBeVisible({ timeout: 45_000 });
    })().catch((error: unknown) => {
      throw failure(String(error instanceof Error ? error.message : error).split('\n')[0]);
    });
    steps.catch(() => undefined);
    // The steps' own limit, below the fixture's: the creation always ends on the `failed` path, with the marker saying
    // so and the call it stopped at, never in Playwright's timeout of the fixture.
    let stepsTimer: NodeJS.Timeout | undefined;
    const overdue = new Promise<never>((_resolve, reject) => {
      stepsTimer = setTimeout(
        () => reject(failure(`the wallet desk did not show within ${RUN_WALLET_STEPS_MS / 1000} s`)),
        RUN_WALLET_STEPS_MS,
      );
    });
    overdue.catch(() => undefined);
    try {
      await Promise.race([steps, refused, overdue]);
    } finally {
      clearTimeout(stepsTimer);
      page.off('response', onResponse);
      page.off('requestfailed', onFailed);
    }
    const title = testInfo.titlePath.filter(Boolean).join(' > ');
    return { context, page, app, createdBy: title, lastTest: title };
  } catch (error) {
    // The page goes with the failure: nothing of it runs on into the next test.
    await context.close().catch(() => undefined);
    throw error;
  }
}

/**
 * Brings the run's wallet back to its desk for the next test, without a new opening (no page.goto of a wallet page,
 * which asks the passkey again): a dialog is closed with Escape, then the app's own router goes to /wallet (as a link
 * of the app does), then, if the desk still does not show, page.reload(), which keeps the open wallet. False when the
 * desk does not come back: the previous test left the app, or the wallet closed.
 */
async function backToDesk(page: Page): Promise<boolean> {
  if (page.isClosed()) return false;
  if (await deskShows(page, 2_000)) return true;
  const inApp = async (): Promise<void> => {
    await page.keyboard.press('Escape').catch(() => undefined);
    if (atDeskPath(page)) return;
    // createBrowserRouter follows popstate: it renders /wallet from the history entry, without loading the document.
    await page
      .evaluate(() => {
        const state = (window.history.state ?? {}) as { idx?: number };
        window.history.pushState({ usr: null, key: 'run-wallet', idx: (state.idx ?? 0) + 1 }, '', '/wallet');
        window.dispatchEvent(new PopStateEvent('popstate', { state: window.history.state }));
      })
      .catch(() => undefined);
  };
  await inApp();
  if (await deskShows(page, DESK_WAIT_MS)) return true;
  const reloaded = await page.reload().then(
    () => true,
    () => false,
  );
  if (!reloaded) return false;
  await inApp();
  return deskShows(page, DESK_WAIT_MS);
}

/**
 * How long the close of the run's wallet lets requests the page started before it went quiet be announced (the
 * browser's `request` event reaches the guard a moment after the page's fetch), before it waits for them to be routed.
 */
const QUIET_SETTLE_MS = 250;
/** How long each DevTools call of quietRunWalletPage may take before the close goes on without it. */
const QUIET_CALL_MS = 2_000;

/**
 * Stops the run's wallet page from starting requests before its context closes: the page's JavaScript is paused in
 * DevTools' debugger (Debugger.enable, Debugger.pause), so no timer, event handler or promise callback of the app runs
 * any more, and with them no fetch. Without it a page that had just opened the wallet again (the last test signs out
 * and in) started its polls while the context closed, and each was announced too late to reach the route and was
 * counted unchecked (a dev trial: seven requests after the last test, no `route-wait:` line). Switching script
 * execution off (Emulation.setScriptExecutionDisabled) was not enough: promise callbacks still ran and fetched (Review 1,
 * measured in Chromium). The session stays attached, since the debugger resumes when it detaches; the context's close
 * ends it. Best effort, each call within QUIET_CALL_MS: a page that is gone or does not answer stays as it is, and no
 * settle time is spent then.
 */
async function quietRunWalletPage(wallet: RunWalletState): Promise<void> {
  const open = devToolsOf.get(wallet.context);
  if (!open || wallet.page.isClosed()) return;
  const within = <T>(work: Promise<T>, what: string): Promise<T | undefined> =>
    withLimit(work, QUIET_CALL_MS, `${what} took longer than ${QUIET_CALL_MS} ms`).catch(() => undefined);
  const session = await within(open(wallet.page), 'opening DevTools of the wallet page');
  if (!session) return;
  // The page's probe resumes a stop it did not ask for; this one is the guard's own and stays.
  probesOf.get(wallet.page)?.keepPauses();
  const enabled = await within(
    session.send('Debugger.enable').then(() => true),
    'Debugger.enable',
  );
  const paused = enabled
    ? await within(
        session.send('Debugger.pause').then(() => true),
        'Debugger.pause',
      )
    : undefined;
  if (!paused) return;
  await new Promise((resolve) => setTimeout(resolve, QUIET_SETTLE_MS));
}

/** Closes the run's wallet: at the end of the worker, or when it is lost. What its page still did goes to the logs. */
async function closeRunWallet(): Promise<void> {
  const wallet = runWalletState;
  runWalletState = undefined;
  const run = CURRENT.run;
  // Before the context closes: the page starts nothing new (quietRunWalletPage), and a request it announced just now (it
  // keeps polling between tests) reaches the route, instead of being counted unchecked, as at the end of a test's own
  // context (untilRouted, at most ROUTE_WAIT_MS once per close).
  const watch = wallet ? routeWatches.get(wallet.context) : undefined;
  if (run && wallet && watch) {
    await quietRunWalletPage(wallet);
    const { announced, left, waitedMs } = await untilRouted(watch);
    if (announced > 0) {
      process.stderr.write(
        `route-wait: ${announced} request(s) of the run's wallet announced as it closed, ${left} still unrouted after ${waitedMs} ms\n`,
      );
    }
    // From here on Playwright closes the context: what the page announces now is held there, never sent.
    watch.closing();
  }
  if (wallet) await wallet.context.close().catch(() => undefined);
  if (!run) return;
  // The shared page's requests are tracked in betweenTests, which no test's end waits for: here they write their lines
  // (closing the context ends them; also those of a creation that failed), and what the context sent without the route
  // and was not counted yet is counted now, once: into the test that runs now, else between tests (the next test or
  // the end of the worker).
  await betweenTests.settle(run.settleLimitMs ?? SETTLE_LIMIT_MS);
  if (wallet) logUncheckedOf(wallet.context, run, sharedLog(), true);
}

/**
 * The run's wallet for a test (fixture `runWallet`):
 * - the first test of a worker that asks creates it (createRunWallet), in a run on a real environment only when the
 *   run may (registration budget: walletSlotOpen of the run's start) and has not created one yet (the marker in the
 *   run's output directory: at most one registration per run, also after a failure and a new worker); every other
 *   test is skipped with the reason;
 * - every later test of the worker gets the same page, brought back to the desk without a new opening (backToDesk); a
 *   wallet that does not come back is lost, and the rest of the worker's tests are skipped with the reason.
 * In ci there is no budget and no marker: each worker creates its own wallet.
 */
async function takeRunWallet(browser: Browser, testInfo: TestInfo, log: TestLog | undefined): Promise<RunWalletState> {
  const run = CURRENT.run;
  const title = testInfo.titlePath.filter(Boolean).join(' > ');
  if (runWalletLost) skipRunWalletTest(testInfo, log, runWalletLost);
  if (runWalletState) {
    const wallet = runWalletState;
    if (!(await backToDesk(wallet.page))) {
      const where = wallet.page.isClosed() ? 'a closed page' : redactUrl(wallet.page.url());
      runWalletLost =
        `The run's wallet is lost: "${wallet.lastTest}" left its page at ${where}, and the wallet desk (/wallet with ` +
        `Settings) did not come back without a new opening (which would ask for the passkey again and cost a challenge ` +
        `of wallet-api). ` +
        `The rest of this run's wallet tests are skipped; the next run checks them.`;
      noteRunWallet(log, 'lost', runWalletLost);
      await closeRunWallet();
      skipRunWalletTest(testInfo, log, runWalletLost);
    }
    noteRunWallet(log, 'taken over', `the run's wallet created in "${wallet.createdBy}", at its desk`);
    wallet.lastTest = title;
    return wallet;
  }
  let start = 0;
  if (run) {
    // A start that is no time (the config checks it at the start of the run) cannot tell the slot nor the marker:
    // markerDecision skips with that reason.
    try {
      start = runStartedAt(process.env);
    } catch {
      start = NaN;
    }
    if (Number.isSafeInteger(start) && !walletSlotOpen(start))
      skipRunWalletTest(testInfo, log, budgetSkipReason(start));
    const { exists, marker, error } = readMarker(run);
    const decision = markerDecision(exists, marker, start, error);
    if (!decision.create) {
      runWalletLost = decision.reason;
      skipRunWalletTest(testInfo, log, decision.reason);
    }
    // Written before the first wallet-api call: a worker that dies in the creation still counts as this run's one try.
    writeMarker(run, { run: start, state: 'creating', createdBy: title, time: new Date().toISOString() });
  }
  try {
    runWalletState = await createRunWallet(browser, testInfo);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (run) {
      writeMarker(run, {
        run: start,
        state: 'failed',
        createdBy: title,
        time: new Date().toISOString(),
        error: redactText(message.split('\n')[0]).slice(0, 500),
      });
      const after = readMarker(run);
      const decision = markerDecision(true, after.marker, start, after.error);
      runWalletLost = decision.create ? undefined : decision.reason;
    }
    noteRunWallet(log, 'failed', message);
    throw new Error(run ? `${message} No other test of this run creates a wallet; the next run tries again.` : message);
  }
  if (run) {
    writeMarker(run, { run: start, state: 'open', createdBy: title, time: new Date().toISOString() });
  }
  noteRunWallet(log, 'created', `a fresh passkey wallet, created in this test`);
  return runWalletState;
}

/**
 * After a test failed while this worker holds the run's wallet: Playwright starts a new worker for the next test, and
 * the page with the wallet goes with this one. The marker names the failed test, so the next worker's skip says why.
 */
function noteRunWalletAtRisk(run: EnvironmentRun, title: string): void {
  const { marker } = readMarker(run);
  if (!marker || marker.state !== 'open') return;
  writeMarker(run, { ...marker, lostIn: title });
}

// ---------------------------------------------------------------------------------------------------------------------
// The fixtures
// ---------------------------------------------------------------------------------------------------------------------

async function writeLog(testInfo: TestInfo, run: EnvironmentRun, log: TestLog): Promise<void> {
  const lines = [
    JSON.stringify({ type: 'guard', environment: run.name, allowed: run.allowed.length }),
    ...log.records.map((record) => JSON.stringify(record)),
    JSON.stringify({ type: 'complete', records: log.records.length }),
  ];
  await testInfo.attach(ENVIRONMENT_LOG, { body: `${lines.join('\n')}\n`, contentType: 'application/x-ndjson' });
}

/** What the Node guard refused (node-guard.cjs), into the log of the test: one blocked line each. */
function takeNodeRefusals(log: TestLog): void {
  for (const refused of refusedOutsideTests.splice(0, refusedOutsideTests.length)) {
    if (refused.record) log.add(refused.record);
    if (refused.text !== undefined) log.violation(refused.text);
  }
  for (const refused of NODE_GUARD?.drain() ?? []) {
    log.add(
      requestRecord({
        source: 'node',
        method: null,
        url: refused.target,
        timing: 'none',
        outcome: 'blocked',
        reason: `${refused.what}, opened by the test code itself (only the request guard sends requests)`,
      }),
    );
    log.violation(`blocked ${refused.what}: opened by the test code itself, not through the request guard`);
  }
}

type EnvironmentFixtures = {
  environmentLog: TestLog | undefined;
  /** Asked for by a test that needs a passkey: its page then has a virtual passkey device (installVirtualPasskey). */
  virtualPasskey: void;
  /**
   * The run's one passkey wallet, shared by every test that asks for it, at its desk when the test body starts (see
   * takeRunWallet). A test that asks for it takes neither `page` nor `virtualPasskey`.
   */
  runWallet: RunWallet;
};
type EnvironmentWorkerFixtures = {
  refusedAfterTests: void;
  /** Holds the run's wallet for the worker: at the end of the worker it closes the wallet's context, before the browser. */
  runWalletHolder: void;
};

export const test = base.extend<EnvironmentFixtures, EnvironmentWorkerFixtures>({
  // What was refused after the last test of this worker (a final afterAll runs after the log of every test is
  // written): one stdout line with its request lines for the reporter, which logs them and fails the run, and an error
  // of the worker's end, which fails the run as well. What the page of the run's wallet did after the last test
  // (closed by runWalletHolder before this runs) is logged here too.
  refusedAfterTests: [
    // eslint-disable-next-line no-empty-pattern
    async ({}, use) => {
      await use();
      const run = CURRENT.run;
      if (!run) return;
      const log = new TestLog();
      takeBetweenTests(log);
      takeNodeRefusals(log);
      if (log.violations.length === 0 && log.records.length === 0) return;
      process.stdout.write(
        `${REFUSED_AFTER_TESTS}${JSON.stringify({ records: log.records, violations: log.violations })}\n`,
      );
      if (log.violations.length === 0) return;
      throw new Error(
        `The request guard of ${run.name} stopped requests after the last test:\n- ${log.violations.join('\n- ')}`,
      );
    },
    { scope: 'worker', auto: true },
  ],

  // The worker's Playwright: a browser it launches gets the guard (guardBrowser), a request context too, and nothing
  // else launches or connects a browser. The worker's own browser and request fixtures come from it.
  playwright: [
    async ({ playwright }, use) => {
      if (!CURRENT.run) {
        await use(playwright);
        return;
      }
      guardPlaywright(playwright, CURRENT.run);
      // The spec gets the listed members only (shield); Playwright's own fixtures, which use it too, get all of it.
      await use(shield(playwright, CURRENT.run));
    },
    { scope: 'worker' },
  ],

  browser: [
    async ({ browser }, use) => {
      await use(CURRENT.run ? shield(browser, CURRENT.run) : browser);
    },
    { scope: 'worker' },
  ],

  // Set up after the browser, so torn down before it: the wallet's context closes while the browser still runs, and
  // no request of its page runs after the worker's last log (refusedAfterTests takes what it did after the last test).
  // It hands out nothing: a spec that takes it gets no browser behind the shield.
  runWalletHolder: [
    async ({ browser }, use) => {
      void browser;
      await use();
      await closeRunWallet();
    },
    { scope: 'worker' },
  ],

  environmentLog: [
    async ({ serviceWorkers, storageState }, use, testInfo) => {
      const run = CURRENT.run;
      if (!run) {
        await use(undefined);
        return;
      }
      if (serviceWorkers !== 'block') throw NOT_ALLOWED_IN_A_RUN(`serviceWorkers: ${String(serviceWorkers)}`, run);
      if (storageState !== undefined) throw NOT_ALLOWED_IN_A_RUN('A stored session (storageState)', run);
      const log = new TestLog();
      currentLog = log;
      contextsOfThisTest = [];
      evidenceOfThisTest = [];
      evidencePagesOfThisTest = new WeakSet<Page>();
      takeNodeRefusals(log);
      takeBetweenTests(log);
      logUncheckedBetweenTests(run, log);
      sharedTestLog = log;
      try {
        await use(log);
        sharedTestLog = undefined;
        await log.settle(run.settleLimitMs ?? SETTLE_LIMIT_MS);
      } finally {
        sharedTestLog = undefined;
        currentLog = undefined;
      }
      // A line of the wallet page is written when its request ends; one that ended after this test's body ended went to
      // the log between tests, and comes into this test's log now, before the next test starts.
      takeBetweenTests(log);
      logUncheckedRequests(run, log);
      takeNodeRefusals(log);
      log.closed = true;
      // A failed test ends this worker, and the run's wallet with it: the marker names the test for the next worker.
      if (runWalletState && (testInfo.status !== testInfo.expectedStatus || log.violations.length > 0)) {
        noteRunWalletAtRisk(run, testInfo.titlePath.filter(Boolean).join(' > '));
      }
      await writeLog(testInfo, run, log);
      if (log.violations.length > 0) {
        throw new Error(`The request guard of ${run.name} stopped requests:\n- ${log.violations.join('\n- ')}`);
      }
    },
    { auto: true },
  ],

  context: async ({ context, environmentLog }, use, testInfo) => {
    const run = CURRENT.run;
    // The worker's browser guards every new context (guardWorker); this covers a context made before it was guarded.
    if (run && environmentLog) await guardContext(context, run, () => environmentLog);
    await use(run ? shield(context, run) : context);
    // Before anything closes: a failed test keeps what its pages show and where they went (keepFailureEvidence), those of
    // this context and of every other context the test opened; the page of the run's wallet is its own fixture's.
    if (run) {
      const shared = runWalletState?.context;
      const pages = [context, ...contextsOfThisTest.filter((other) => other !== context && other !== shared)].flatMap(
        (open) => {
          try {
            return open.pages();
          } catch {
            return [];
          }
        },
      );
      await keepFailureEvidence(testInfo, environmentLog, pages);
    }
    // Before Playwright closes the context: a request the browser announced as the test ended reaches the route now,
    // instead of being counted unchecked (untilRouted).
    const watch = routeWatches.get(context);
    if (run && watch) {
      // Only where the page had announced requests: what it cost, on stderr (stdout holds the log only).
      const { announced, left, waitedMs } = await untilRouted(watch);
      if (announced > 0) {
        process.stderr.write(
          `route-wait: ${announced} request(s) announced as "${testInfo.title}" ended, ${left} still unrouted after ${waitedMs} ms\n`,
        );
      }
      // Playwright closes the context next: a request the page announces from now on (a test that ends on a page that is
      // still rendering, such as the key pair test on /connect) is held there and never sent, so it is logged `held`.
      watch.closing();
    }
  },

  page: async ({ page, environmentLog }, use, testInfo) => {
    if (CURRENT.run) {
      await use(shield(page, CURRENT.run));
      // A blocked request fails the test only when it ends, after Playwright's screenshot of a failure: the screenshot
      // of the page as the guard left it.
      if (environmentLog && environmentLog.violations.length > 0 && !page.isClosed()) {
        await page.screenshot({ path: testInfo.outputPath('blocked-requests.png') }).catch(() => undefined);
      }
      return;
    }
    // The test stack, as fixtures/index.ts does it: only the stack's hosts, and every navigation recorded for the
    // route-coverage gate.
    await isolateFromExternalHosts(page);
    page.on('framenavigated', (frame) => {
      if (frame !== page.mainFrame()) return;
      try {
        recordVisitedRoute(new URL(frame.url()).pathname, testInfo.file);
      } catch {
        // about:blank and similar non-URL navigations carry no path to record.
      }
    });
    await use(page);
  },

  virtualPasskey: async ({ page }, use) => {
    await installVirtualPasskey(unshield(page) as Page);
    await use();
  },

  // The run's one wallet (takeRunWallet): created by the first test that asks, handed to every later one at its desk.
  // Its own time limit covers the creation, so the test keeps its own for its body.
  runWallet: [
    async ({ browser, runWalletHolder, environmentLog }, use, testInfo) => {
      void runWalletHolder;
      runWalletFile = testInfo.file;
      const wallet = await takeRunWallet(unshield(browser) as Browser, testInfo, environmentLog);
      await use({ page: CURRENT.run ? shield(wallet.page, CURRENT.run) : wallet.page, app: wallet.app });
      // A failed wallet test keeps what the wallet page shows and where it went, before the failure ends the worker.
      if (CURRENT.run) await keepFailureEvidence(testInfo, environmentLog, [wallet.page]);
    },
    { timeout: RUN_WALLET_CREATION_MS },
  ],

  request: async ({ request, environmentLog, baseURL }, use) => {
    const run = CURRENT.run;
    // Playwright's request fixture takes the test's `use` options, so its baseURL is the option baseURL.
    await use(
      run && environmentLog ? shield(guardApi(request, run, environmentLog, 'request', baseURL), run) : request,
    );
  },
});

export type { AllowedRequest };
