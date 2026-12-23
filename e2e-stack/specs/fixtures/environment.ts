/**
 * The `test` of a spec file that may run outside the test stack: in `ci` (playwright.config.ts) it is the harness's
 * page as today; on dev, stg and prd (playwright.environments.config.ts) it is the request guard and the log of the
 * run. A spec that test-environments.json switches on for a real environment takes `test` from here (checked by
 * checkEnvironmentSpecs in test-environments.ts) and never from ./index, which carries the database helpers.
 *
 * On a real environment (and on a test-only stand-in, see test-environments.ts):
 * - Every request of the browser context, and of `request`, `page.request`, `context.request` and Node's `fetch`,
 *   is checked against the environment's list of e2e-stack/allowed-requests.json before it leaves. A request that is
 *   not on it is aborted (browser) or refused (the others), logged as blocked, and fails the test when the test ends,
 *   also when the test caught the error.
 * - The browser's allowed requests go out through the guard's own HTTP client (passOn), not through the browser:
 *   Playwright never routes the hop of a redirect, so the guard answers a redirect to an address outside the list
 *   itself (blocked) and gives the browser only redirects whose target is on it. The browser then follows that hop
 *   without a route; a further redirect of that hop cannot be held, and when it leads outside the list the run fails
 *   with it named (outcome `unchecked`). The phase times of a request the guard sent are measured by the guard
 *   (`timing: "guard"`), those of a redirect hop by the browser (`timing: "browser"`); the request fixtures give only
 *   the total time. A time nobody measured is null.
 * - It cannot be switched off from a spec: the context's and page's route, unroute, HAR and WebSocket routing, CDP
 *   sessions and new contexts throw; the options serviceWorkers (must stay `block`) and storageState (must stay
 *   empty) are checked; WebSockets are closed and logged as blocked. A spec that takes `test` from elsewhere writes
 *   no log, and the reporter (environment-reporter.ts) fails the run for the missing log.
 * - Each context starts empty (Playwright's new context per test: no cookies, cache or storage) and with service
 *   workers blocked.
 */

import * as http from 'http';
import * as https from 'https';
import * as zlib from 'zlib';
import {
  test as base,
  expect,
  type APIRequestContext,
  type APIResponse,
  type BrowserContext,
  type Page,
  type Request,
  type TestInfo,
} from '@playwright/test';
import { isolateFromExternalHosts } from './external-hosts';
import { switchSet } from './feature-switches';
import { recordVisitedRoute } from './routes';
import {
  allowedEntry,
  ENVIRONMENT_LOG,
  redactText,
  redactUrl,
  requestRecord,
  resolveEnvironmentRun,
  type AllowedRequest,
  type EnvironmentRun,
  type LogRecord,
  type RequestFields,
} from './test-environments';

export { expect };

/** The address of the API the app's bundle calls in the test stack (the tests container forwards it to front-api). */
const CI_API_URL = 'http://localhost:3000';
const REQUEST_TIMEOUT_MS = 30_000;

export interface RunEnvironment {
  /** ci, dev, stg, prd, or the name of a test-only stand-in. */
  name: string;
  /** True in the test stack (playwright.config.ts). */
  ci: boolean;
  appUrl: string;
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
        apiUrl: CI_API_URL,
        switchSet: 'test',
      },
    };
  }
  if (process.env.E2E_ENVIRONMENT_CONFIG !== '1') {
    throw new Error('E2E_RUN_ENVIRONMENT is set, but the run does not use playwright.environments.config.ts.');
  }
  const run = resolveEnvironmentRun(process.env);
  return {
    info: { name: run.name, ci: false, appUrl: run.appUrl, apiUrl: run.apiUrl, switchSet: run.switchSet },
    run,
  };
}

const CURRENT = currentEnvironment();

/** Where this run runs: the test stack (`ci`) or a real environment. */
export function runEnvironment(): RunEnvironment {
  return CURRENT.info;
}

/** One feature switch of the app this run tests: test.json in the test stack, the environment's own file outside. */
export function featureSwitch(name: string): boolean {
  const value = switchSet(CURRENT.info.switchSet)[name];
  if (value === undefined) throw new Error(`The switch set ${CURRENT.info.switchSet} holds no switch ${name}`);
  return value;
}

// ---------------------------------------------------------------------------------------------------------------------
// The log of one test
// ---------------------------------------------------------------------------------------------------------------------

class TestLog {
  readonly records: LogRecord[] = [];
  readonly violations: string[] = [];
  private readonly pending = new Set<Promise<unknown>>();

  add(record: LogRecord): void {
    this.records.push(record);
  }

  violation(text: string): void {
    this.violations.push(redactText(text));
  }

  track(work: Promise<unknown>): void {
    const settled = work.catch(() => undefined);
    this.pending.add(settled);
    void settled.finally(() => this.pending.delete(settled));
  }

  async settle(): Promise<void> {
    while (this.pending.size > 0) await Promise.allSettled([...this.pending]);
  }
}

function blockedReason(run: EnvironmentRun): string {
  return `not in the allowed requests of ${run.name} (e2e-stack/allowed-requests.json)`;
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
}

class GuardTimeout extends Error {}

const HOP_HEADERS = ['connection', 'keep-alive', 'transfer-encoding', 'content-length', 'content-encoding', 'host'];

function decode(body: Buffer, encoding: string | undefined): Buffer {
  switch ((encoding ?? '').trim().toLowerCase()) {
    case 'gzip':
    case 'x-gzip':
      return zlib.gunzipSync(body);
    case 'deflate':
      return zlib.inflateSync(body);
    case 'br':
      return zlib.brotliDecompressSync(body);
    default:
      return body;
  }
}

/**
 * Sends one request on a new connection and measures it: connection (name lookup, TCP and TLS), waiting time from
 * the sent request to the first byte of the answer, download, total. Never follows a redirect.
 */
function passOn(method: string, url: string, headers: Record<string, string>, body: Buffer | null): Promise<Passed> {
  return new Promise((resolve, reject) => {
    const target = new URL(url);
    const client = target.protocol === 'https:' ? https : http;
    const start = Date.now();
    const t0 = performance.now();
    let connected: number | null = null;
    let sent: number | null = null;
    const outgoing = client.request(
      target,
      { method, headers, agent: false, timeout: REQUEST_TIMEOUT_MS },
      (response) => {
        const first = performance.now();
        const chunks: Buffer[] = [];
        let size = 0;
        response.on('data', (chunk: Buffer) => {
          chunks.push(chunk);
          size += chunk.length;
        });
        response.on('error', reject);
        response.on('end', () => {
          const end = performance.now();
          const raw = Buffer.concat(chunks);
          const answerHeaders: Record<string, string> = {};
          for (const [name, value] of Object.entries(response.headers)) {
            if (value === undefined || HOP_HEADERS.includes(name)) continue;
            answerHeaders[name] = Array.isArray(value) ? value.join(name === 'set-cookie' ? '\n' : ', ') : value;
          }
          try {
            resolve({
              status: response.statusCode ?? 0,
              headers: answerHeaders,
              body: decode(raw, response.headers['content-encoding']),
              size,
              start,
              connect: connected === null ? null : connected - t0,
              wait: sent === null ? null : first - sent,
              download: end - first,
              total: end - t0,
            });
          } catch (error) {
            reject(error);
          }
        });
      },
    );
    outgoing.on('socket', (socket) => {
      socket.once(target.protocol === 'https:' ? 'secureConnect' : 'connect', () => {
        connected = performance.now();
      });
    });
    outgoing.on('finish', () => {
      sent = performance.now();
    });
    outgoing.on('timeout', () => outgoing.destroy(new GuardTimeout(`no answer within ${REQUEST_TIMEOUT_MS} ms`)));
    outgoing.on('error', reject);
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

async function guardContext(context: BrowserContext, run: EnvironmentRun, log: TestLog): Promise<() => Request[]> {
  const routed = new WeakSet<Request>();
  const seen: Request[] = [];

  await context.route('**/*', async (route) => {
    const request = route.request();
    routed.add(request);
    const method = request.method();
    const url = request.url();
    if (!allowedEntry(run.allowed, method, url, run.requireHttps)) {
      log.add(
        requestRecord({
          source: 'browser',
          method,
          url,
          timing: 'none',
          outcome: 'blocked',
          reason: blockedReason(run),
        }),
      );
      log.violation(`blocked ${method} ${redactUrl(url)}: ${blockedReason(run)}`);
      await route.abort('blockedbyclient').catch(() => undefined);
      return;
    }
    let passed: Passed;
    try {
      passed = await passOn(method, url, await outgoingHeaders(request), request.postDataBuffer());
    } catch (error) {
      const timedOut = error instanceof GuardTimeout;
      log.add(
        requestRecord({
          source: 'browser',
          method,
          url,
          timing: 'none',
          outcome: timedOut ? 'timed_out' : 'failed',
          reason: (error as Error).message,
        }),
      );
      await route.abort(timedOut ? 'timedout' : 'failed').catch(() => undefined);
      return;
    }
    const location = passed.headers.location;
    if (passed.status >= 300 && passed.status < 400 && location !== undefined) {
      const next = new URL(location, url).toString();
      if (!allowedEntry(run.allowed, 'GET', next, run.requireHttps)) {
        const reason = `redirect to ${redactUrl(next)}, which is ${blockedReason(run)}`;
        log.add(
          requestRecord({
            source: 'browser',
            method,
            url,
            status: passed.status,
            timing: 'none',
            outcome: 'blocked',
            reason,
          }),
        );
        log.violation(`blocked ${method} ${redactUrl(url)}: ${reason}`);
        await route.abort('blockedbyclient').catch(() => undefined);
        return;
      }
    }
    let outcome: RequestFields['outcome'] = 'finished';
    let reason: string | null = null;
    try {
      await route.fulfill({ status: passed.status, headers: passed.headers, body: passed.body });
    } catch (error) {
      outcome = 'aborted';
      reason = `the browser no longer waited for the answer: ${(error as Error).message}`;
    }
    log.add(
      requestRecord({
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
        reason,
      }),
    );
  });

  // No WebSocket is on any list: each one is closed before it connects.
  await context.routeWebSocket(/.*/, (socket) => {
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

  // The hop of a redirect never reaches the route above: the browser's own record of it.
  context.on('request', (request) => seen.push(request));
  const hop = (request: Request, outcome: RequestFields['outcome'], reason: string | null): void => {
    if (request.redirectedFrom() === null) return;
    log.track(
      (async () => {
        const timing = request.timing();
        const response = outcome === 'finished' ? await request.response().catch(() => null) : null;
        const sizes = outcome === 'finished' ? await request.sizes().catch(() => null) : null;
        const allowed = allowedEntry(run.allowed, request.method(), request.url(), run.requireHttps) !== undefined;
        const rel = (value: number): number | null => (value >= 0 ? value : null);
        const pair = (from: number, to: number): number | null => (from >= 0 && to >= 0 ? to - from : null);
        log.add(
          requestRecord({
            source: 'browser',
            method: request.method(),
            url: request.url(),
            status: response?.status() ?? null,
            size: sizes?.responseBodySize ?? null,
            start: timing.startTime > 0 ? timing.startTime : null,
            connect: pair(timing.connectStart, timing.connectEnd),
            wait: pair(timing.requestStart, timing.responseStart),
            download: pair(timing.responseStart, timing.responseEnd),
            total: rel(timing.responseEnd),
            timing: 'browser',
            outcome: allowed ? outcome : 'unchecked',
            reason: allowed ? reason : `a further redirect the guard cannot hold, to an address ${blockedReason(run)}`,
          }),
        );
        if (!allowed)
          log.violation(`unchecked ${request.method()} ${redactUrl(request.url())}: a redirect left the allowed list`);
      })(),
    );
  };
  context.on('requestfinished', (request) => hop(request, 'finished', null));
  context.on('requestfailed', (request) => hop(request, 'failed', request.failure()?.errorText ?? null));

  // Console errors and warnings, and uncaught page errors, of every page of the context.
  const watch = (page: Page): void => {
    lock(page, ROUTING, run, 'page');
    Object.defineProperty(page, 'request', { value: guardApi(page.request, run, log, 'request'), writable: false });
    page.on('console', (message) => {
      const level = message.type();
      if (level !== 'error' && level !== 'warning') return;
      const location = message.location();
      log.add({
        type: 'console',
        level,
        text: redactText(message.text()),
        source: location.url ? redactUrl(location.url) : null,
        time: new Date().toISOString(),
      });
    });
    page.on('pageerror', (error) => {
      log.add({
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

  Object.defineProperty(context, 'request', { value: guardApi(context.request, run, log, 'request'), writable: false });
  lock(context, [...ROUTING, 'newCDPSession'], run, 'context');

  // Requests that neither the route nor the redirect record saw: they left without a check.
  return () => seen.filter((request) => request.redirectedFrom() === null && !routed.has(request));
}

// ---------------------------------------------------------------------------------------------------------------------
// The request fixtures and Node's fetch
// ---------------------------------------------------------------------------------------------------------------------

const API_METHODS = ['fetch', 'get', 'post', 'put', 'patch', 'delete', 'head'];

function guardApi(api: APIRequestContext, run: EnvironmentRun, log: TestLog, source: 'request'): APIRequestContext {
  return new Proxy(api, {
    get(target, property, receiver) {
      const value = Reflect.get(target, property, receiver) as unknown;
      if (typeof property !== 'string' || !API_METHODS.includes(property) || typeof value !== 'function') {
        return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(target) : value;
      }
      return async (urlOrRequest: string | Request, options: Record<string, unknown> = {}) => {
        const rawUrl = typeof urlOrRequest === 'string' ? urlOrRequest : urlOrRequest.url();
        const url = new URL(rawUrl, run.appUrl).toString();
        const method =
          property === 'fetch'
            ? String(options.method ?? (typeof urlOrRequest === 'string' ? 'GET' : urlOrRequest.method())).toUpperCase()
            : property.toUpperCase();
        if (!allowedEntry(run.allowed, method, url, run.requireHttps)) {
          log.add(
            requestRecord({ source, method, url, timing: 'none', outcome: 'blocked', reason: blockedReason(run) }),
          );
          log.violation(`blocked ${method} ${redactUrl(url)}: ${blockedReason(run)}`);
          throw new Error(`Blocked ${method} ${redactUrl(url)}: ${blockedReason(run)}`);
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
      };
    },
  });
}

function guardFetch(original: typeof fetch, run: EnvironmentRun, log: TestLog): typeof fetch {
  return async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
    const url = new URL(
      typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url,
    ).toString();
    const method = String(
      init?.method ?? (typeof input === 'object' && 'method' in input ? input.method : 'GET'),
    ).toUpperCase();
    if (!allowedEntry(run.allowed, method, url, run.requireHttps)) {
      log.add(
        requestRecord({ source: 'fetch', method, url, timing: 'none', outcome: 'blocked', reason: blockedReason(run) }),
      );
      log.violation(`blocked ${method} ${redactUrl(url)}: ${blockedReason(run)}`);
      throw new Error(`Blocked ${method} ${redactUrl(url)}: ${blockedReason(run)}`);
    }
    const start = Date.now();
    const t0 = performance.now();
    try {
      const response = await original(input, { ...init, redirect: 'manual' });
      const body = await response
        .clone()
        .arrayBuffer()
        .catch(() => null);
      log.add(
        requestRecord({
          source: 'fetch',
          method,
          url,
          status: response.status,
          size: body ? body.byteLength : null,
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
          source: 'fetch',
          method,
          url,
          start,
          timing: 'none',
          outcome: /abort|timeout/i.test(message) ? 'aborted' : 'failed',
          reason: message,
        }),
      );
      throw error;
    }
  };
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

type EnvironmentFixtures = { environmentLog: TestLog | undefined };

export const test = base.extend<EnvironmentFixtures>({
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
      const originalFetch = globalThis.fetch;
      globalThis.fetch = guardFetch(originalFetch, run, log);
      try {
        await use(log);
      } finally {
        globalThis.fetch = originalFetch;
      }
      await log.settle();
      await writeLog(testInfo, run, log);
      if (log.violations.length > 0) {
        throw new Error(`The request guard of ${run.name} stopped requests:\n- ${log.violations.join('\n- ')}`);
      }
    },
    { auto: true },
  ],

  context: async ({ context, environmentLog }, use) => {
    const run = CURRENT.run;
    if (!run || !environmentLog) {
      await use(context);
      return;
    }
    const uncheckedRequests = await guardContext(context, run, environmentLog);
    await use(context);
    for (const request of uncheckedRequests()) {
      const allowed = allowedEntry(run.allowed, request.method(), request.url(), run.requireHttps) !== undefined;
      environmentLog.add(
        requestRecord({
          source: 'browser',
          method: request.method(),
          url: request.url(),
          timing: 'none',
          outcome: 'unchecked',
          reason: `the browser sent it without the guard's route${allowed ? '' : `, to an address ${blockedReason(run)}`}`,
        }),
      );
      if (!allowed) environmentLog.violation(`unchecked ${request.method()} ${redactUrl(request.url())}`);
    }
  },

  page: async ({ page, environmentLog }, use, testInfo) => {
    if (CURRENT.run) {
      await use(page);
      // A blocked request fails the test only when it ends, after Playwright's screenshot of a failure: the screenshot
      // of the page as the guard left it, kept with the trace.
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

  request: async ({ request, environmentLog }, use) => {
    const run = CURRENT.run;
    await use(run && environmentLog ? guardApi(request, run, environmentLog, 'request') : request);
  },
});

export type { AllowedRequest };
