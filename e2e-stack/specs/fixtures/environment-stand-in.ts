/**
 * A local stand-in for a real environment, to prove the run mode of playwright.environments.config.ts, its request
 * guard and its log without sending anything to dev, stg or prd (test-environments.unit.spec.ts without a browser,
 * environment-run.spec.ts with one).
 *
 * startStandIn serves an app and an API on 127.0.0.1 (one port for both) and counts every request it gets, so a test
 * can show that a blocked request never arrived. runStandIn writes a test-only configuration (E2E_ENVIRONMENT_TEST_CONFIG:
 * a name that is none of ci, dev, stg and prd, loopback addresses only, its own allowed list) and starts Playwright on
 * the checks of specs/environment-checks it switches on, as a child process (asynchronously, so the stand-in in this
 * process keeps answering).
 *
 * startAppStandIn and standInListOf make a stand-in of a real environment out of the test stack for a shared spec file
 * (specs/shared/, shared-run-mode.spec.ts): the stack's app behind a loopback address, the stack's front-api at its
 * loopback address, and the environment's allowed list carried onto both.
 */

import { spawn } from 'child_process';
import * as fs from 'fs';
import * as http from 'http';
import type { AddressInfo } from 'net';
import * as os from 'os';
import * as path from 'path';
import { runSwitchSet } from './feature-switches';
import { GUARD_FINAL_URL_HEADER } from './guard-final-url';
import { SLOW_MS, type AllowedRequest, type EnvironmentAddresses } from './test-environments';

export const STAND_IN_NAME = 'stand-in';
export const STAND_IN_COMMIT = '0123456789abcdef0123456789abcdef01234567';
export const STAND_IN_SECRET = 'stand-in-secret-value';
/**
 * The account the stand-in page names in its error report. Ten digits, so a search for it in a text of the run finds
 * the account alone: a port has at most five digits.
 */
export const STAND_IN_ACCOUNT_ID = 4242424242;
const HARNESS_DIR = path.join(__dirname, '..', '..');
export const CHECKS_DIR = path.join(__dirname, '..', 'environment-checks');

const page = (outside: string): string => `<!doctype html>
<html><head><title>stand-in</title></head>
<body>
<p id="state">loading</p>
<img src="/redirect-in" alt="">
<img src="/redirect-out" alt="">
<img src="/redirect-chain" alt="">
<img src="/redirect-two" alt="">
<script>
  setTimeout(() => {
    throw new Error('stand-in page error otp=123456 token=${STAND_IN_SECRET} auth: Bearer ${STAND_IN_SECRET}');
  });
  (async () => {
    console.error('stand-in console error with token=${STAND_IN_SECRET}');
    console.warn('stand-in console warning');
    const read = await fetch('/v1/read?token=${STAND_IN_SECRET}&lang=en').then((r) => r.status, () => 'failed');
    const slow = await fetch('/v1/slow').then((r) => r.status, () => 'failed');
    // Ten redirects are followed, an eleventh is not.
    const ten = await fetch('/redirect-n/10').then((r) => r.status, () => 'blocked');
    const eleven = await fetch('/redirect-n/11').then((r) => r.status, () => 'blocked');
    const write = await fetch('/v1/write', { method: 'POST', body: '{}' }).then((r) => r.status, () => 'blocked');
    // An error report as the app sends it (reportClientError): blocked, and the log names what it reports.
    const report = await fetch('/v1/log/clientError', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        message: 'stand-in failure for someone@example.com token=${STAND_IN_SECRET}',
        type: 'StandInError',
        stack: 'stand-in stack line',
        route: '/swap',
        version: 'stand-in-build',
        accountId: ${STAND_IN_ACCOUNT_ID},
      }),
    }).then((r) => r.status, () => 'blocked');
    const outside = await fetch('${outside}/elsewhere').then((r) => r.status, () => 'blocked');
    let worker = 'none';
    // serviceWorkers 'block' answers register() without registering anything, so count what is really registered.
    try { await navigator.serviceWorker.register('/sw.js'); } catch (e) {}
    worker = (await navigator.serviceWorker.getRegistrations()).length === 0 ? 'refused' : 'registered';
    let socket = 'none';
    await new Promise((resolve) => {
      const ws = new WebSocket(location.origin.replace('http', 'ws') + '/ws');
      ws.onopen = () => { socket = 'open'; resolve(); };
      ws.onclose = () => { if (socket === 'none') socket = 'closed'; resolve(); };
      ws.onerror = () => { socket = 'closed'; resolve(); };
      setTimeout(resolve, 3000);
    });
    document.getElementById('state').textContent = JSON.stringify({ read, slow, ten, eleven, write, report, outside, worker, socket });
  })();
</script>
</body></html>`;

/**
 * Where the currencies and the assets of the stand-in's /buy page come from (environment-checks/answer-origin.check.ts):
 * the stand-in itself, the stand-in through a redirect, or the second server; or from the stand-in, with the assets
 * asked for without their query.
 */
export type ListSource = 'direct' | 'redirected' | 'outside' | 'without-query';

/** The lists of the stand-in's /buy page, complete enough for the checks of master-data.ts and test-customer.ts. */
const LISTS: Record<string, unknown> = {
  '/v1/fiat': [
    { id: 1, name: 'CHF', buyable: true, sellable: true },
    { id: 2, name: 'EUR', buyable: true, sellable: true },
  ],
  '/v1/asset': [{ id: 3, name: 'BTC', uniqueName: 'Bitcoin/BTC', blockchain: 'Bitcoin', buyable: true }],
};

/** The page asks for both lists by the same path in every case; only the origin, a redirect or the query differs. */
const buyPage = (source: ListSource, outside: string): string => `<!doctype html>
<html><head><title>stand-in buy</title></head>
<body>
<script>
  const from = ${JSON.stringify(source === 'outside' ? outside : '')};
  fetch(from + '/v1/fiat').catch(() => undefined);
  fetch(from + '/v1/asset${source === 'without-query' ? '' : '?includePrivate=true'}').catch(() => undefined);
</script>
</body></html>`;

export interface StandIn {
  url: string;
  host: string;
  /** Where the lists of the page /buy come from, for the next run; undefined: the stand-in has no such page. */
  lists?: ListSource;
  /** Every request the stand-in got, as `METHOD /path`. */
  hits: string[];
  /** A second server on another port: an address on no list. Its hits prove that nothing reached it. */
  outside: { url: string; hits: string[] };
  /** A third server whose version addresses are broken: /version.json answers no JSON, /version answers 503. */
  broken: { url: string; host: string };
  /** Version addresses that answer 200 with JSON that names no commit: `{}` and `[]`. */
  empty: { url: string; host: string };
  /** Version addresses that answer 200 with JSON of another kind: an empty commit, and an unrelated object. */
  unrelated: { url: string; host: string };
  /** A loopback address where nothing listens (a port that was free when the stand-in started). */
  unreachable: { url: string; host: string };
  close: () => Promise<void>;
}

async function listen(server: http.Server): Promise<number> {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return (server.address() as AddressInfo).port;
}

/** A list as front-api answers it from its cache, readable from a page of another origin. */
function answerList(response: http.ServerResponse, list: unknown): void {
  response.writeHead(200, {
    'content-type': 'application/json',
    'x-front-api': 'hit',
    'access-control-allow-origin': '*',
  });
  response.end(JSON.stringify(list));
}

export async function startStandIn(): Promise<StandIn> {
  const hits: string[] = [];
  const outsideHits: string[] = [];
  let resets = 0;
  const outsideServer = http.createServer((request, response) => {
    const { pathname } = new URL(request.url ?? '/', 'http://outside');
    outsideHits.push(`${request.method} ${pathname}`);
    const list = LISTS[pathname];
    if (list !== undefined) return answerList(response, list);
    response.writeHead(200, { 'content-type': 'text/plain' });
    response.end('outside');
  });
  outsideServer.on('upgrade', (request, socket) => {
    outsideHits.push(`UPGRADE ${request.url ?? '/'}`);
    socket.destroy();
  });
  const outside = `http://127.0.0.1:${await listen(outsideServer)}`;
  const brokenServer = http.createServer((request, response) => {
    if (new URL(request.url ?? '/', 'http://broken').pathname === '/version.json') {
      response.writeHead(200, { 'content-type': 'text/html' });
      response.end('<html>no version here</html>');
    } else {
      response.writeHead(503, { 'content-type': 'application/json' });
      response.end('{"message":"unavailable"}');
    }
  });
  const brokenPort = await listen(brokenServer);
  const versionServer = (app: string, api: string): http.Server =>
    http.createServer((request, response) => {
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(new URL(request.url ?? '/', 'http://versions').pathname === '/version.json' ? app : api);
    });
  const emptyServer = versionServer('{}', '[]');
  const emptyPort = await listen(emptyServer);
  const unrelatedServer = versionServer('{"version":"1.0.0","commit":""}', '{"ok":true}');
  const unrelatedPort = await listen(unrelatedServer);
  const closed = http.createServer();
  const unreachablePort = await listen(closed);
  await new Promise<void>((resolve) => closed.close(() => resolve()));
  // The addresses whose round-trip challenge has gone out and is on its way back (via=round-trip, below).
  const roundTrips = new Set<string>();
  const server = http.createServer((request, response) => {
    const url = new URL(request.url ?? '/', 'http://stand-in');
    hits.push(`${request.method} ${url.pathname}`);
    const json = (status: number, body: unknown): void => {
      const text = JSON.stringify(body);
      response.writeHead(status, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(text) });
      response.end(text);
    };
    if (url.pathname === '/') {
      response.writeHead(200, { 'content-type': 'text/html' });
      response.end(page(outside));
    } else if (standIn.lists && url.pathname === '/buy') {
      response.writeHead(200, { 'content-type': 'text/html' });
      response.end(buyPage(standIn.lists, outside));
    } else if (standIn.lists && url.pathname === '/robots.txt') {
      response.writeHead(200, { 'content-type': 'text/plain' });
      response.end('User-agent: *');
    } else if (standIn.lists === 'redirected' && LISTS[url.pathname] !== undefined) {
      response.writeHead(302, { location: `/moved${url.pathname}${url.search}` });
      response.end();
    } else if (standIn.lists && LISTS[url.pathname.replace(/^\/moved/, '')] !== undefined)
      answerList(response, LISTS[url.pathname.replace(/^\/moved/, '')]);
    else if (url.pathname === '/version.json')
      json(200, { version: '0.0.0-stand-in', commit: STAND_IN_COMMIT, buildTime: '2026-12-23T00:00:00.000Z' });
    else if (url.pathname === '/version')
      json(200, {
        commit: STAND_IN_COMMIT,
        startedAt: '2026-12-23T00:00:00.000Z',
        upstreams: { backend: { commit: STAND_IN_COMMIT } },
      });
    else if (url.pathname === '/v1/read') json(200, { ok: true });
    else if (url.pathname === '/v1/fiat') json(200, [{ id: 1, name: 'CHF', buyable: true }]);
    else if (url.pathname === '/v1/asset') json(200, [{ id: 2, name: 'BTC', blockchain: 'Bitcoin', buyable: true }]);
    else if (url.pathname === '/v1/buy/quote' && request.method === 'PUT') {
      let body = '';
      request.on('data', (chunk: Buffer) => (body += chunk.toString('utf8')));
      request.on('end', () => {
        // A synthetic quote at 50,000 CHF per BTC with 1 CHF fees, only for CHF id 1 to BTC id 2.
        const asked = JSON.parse(body || '{}') as {
          currency?: { id?: number };
          asset?: { id?: number };
          amount?: number;
        };
        const amount = asked.amount ?? 0;
        const valid = asked.currency?.id === 1 && asked.asset?.id === 2 && amount > 1;
        json(200, {
          amount,
          estimatedAmount: valid ? (amount - 1) / 50_000 : 0,
          exchangeRate: valid ? 50_000 : 0,
          rate: valid ? amount / ((amount - 1) / 50_000) : 0,
          fees: { total: valid ? 1 : 0 },
          isValid: valid,
          error: valid ? null : 'Unsupported',
        });
      });
    } else if (url.pathname === '/v1/auth/challenge') {
      // A company challenge, which the guard follows itself through any redirect
      // (environment-checks/challenge-redirect.check.ts):
      // - via=redirect: a redirect to the same path and address without `via`;
      // - via=round-trip: A -> B -> A, a redirect to via=back, which redirects back to exactly the first address; the
      //   second arrival there answers the challenge, so the final address equals the one asked;
      // - via=planted: a direct answer that carries the guard's header itself, which the guard removes.
      const address = url.searchParams.get('address') ?? '';
      const challengeAt = (via: string | null): string =>
        `/v1/auth/challenge?address=${encodeURIComponent(address)}${via === null ? '' : `&via=${via}`}`;
      const redirectTo = (location: string): void => {
        response.writeHead(302, { location });
        response.end();
      };
      const via = url.searchParams.get('via');
      if (via === 'redirect') redirectTo(challengeAt(null));
      else if (via === 'back') redirectTo(challengeAt('round-trip'));
      else if (via === 'round-trip' && !roundTrips.has(address)) {
        roundTrips.add(address);
        redirectTo(challengeAt('back'));
      } else if (via === 'planted') {
        const text = JSON.stringify({ challenge: `stand-in challenge for ${address}` });
        response.writeHead(200, { 'content-type': 'application/json', [GUARD_FINAL_URL_HEADER]: `${outside}/planted` });
        response.end(text);
      } else {
        roundTrips.delete(address);
        json(200, { challenge: `stand-in challenge for ${address}` });
      }
    } else if (url.pathname === '/v1/auth/signMessage') {
      // The sign-in of the test customer (environment-checks/sign-in-once.check.ts), with the stand-in's own mark.
      json(200, {
        message:
          '[stand-in]_By_signing_this_message,_you_confirm_that_you_are_the_sole_owner_of_the_provided_Blockchain_' +
          `address._Your_ID:_${url.searchParams.get('address') ?? ''}`,
      });
    } else if (url.pathname === '/v1/auth/signIn' && request.method === 'POST') {
      json(201, { accessToken: STAND_IN_SECRET });
    } else if (url.pathname === '/v1/slow') setTimeout(() => json(200, { slow: true }), SLOW_MS + 100);
    else if (url.pathname === '/v1/delayed') setTimeout(() => json(200, { delayed: true }), 500);
    else if (url.pathname === '/v1/trickle') {
      // An answer that never completes: the headers at once, then one byte every 100 ms, so the connection is never
      // idle. Its end is a hit of its own (`CLOSED /v1/trickle`): the client gave up and closed the connection.
      response.writeHead(200, { 'content-type': 'text/plain' });
      const timer = setInterval(() => response.write('.'), 100);
      response.on('close', () => {
        clearInterval(timer);
        hits.push('CLOSED /v1/trickle');
      });
    } else if (url.pathname === '/v1/cut') {
      // An answer that breaks off in its body: it announces 1000 bytes, sends 10 and then loses its connection, as a
      // script whose download is cut on the way. The guard's own client fails it; the browser gets the abort `failed`.
      response.writeHead(200, { 'content-type': 'application/javascript', 'content-length': '1000' });
      response.write('/* cut */ ', () => setTimeout(() => request.socket.destroy(), 50));
    } else if (url.pathname === '/static/js/main.0a1b2c3d.js') {
      // A script file of a build, delivered as a script (environment-checks/failure-evidence.check.ts).
      response.writeHead(200, { 'content-type': 'application/javascript' });
      response.end("window.__standInPush = function (to) { window.history.pushState({ idx: 1 }, '', to); };\n");
    } else if (url.pathname === '/static/js/7.0a1b2c3d.chunk.js') {
      // The same form of address answered as a page, as an app's host answers a file it does not have.
      response.writeHead(200, { 'content-type': 'text/html' });
      response.end("window.__standInReplace = function (to) { window.history.replaceState({ idx: 1 }, '', to); };\n");
    } else if (url.pathname === '/v1/reset') {
      // Every first, third, ... request loses its connection before any answer: what a client may retry.
      resets += 1;
      if (resets % 2 === 1) request.socket.destroy();
      else json(200, { reset: false });
    } else if (/^\/redirect-n\/\d+$/.test(url.pathname)) {
      // /redirect-n/<n> redirects n times (to /redirect-n/<n-1>) and then answers.
      const left = Number(url.pathname.split('/')[2]);
      if (left === 0) json(200, { redirects: 'done' });
      else {
        response.writeHead(302, { location: `/redirect-n/${left - 1}` });
        response.end();
      }
    } else if (url.pathname === '/redirect-in') {
      response.writeHead(302, { location: '/v1/read' });
      response.end();
    } else if (url.pathname === '/redirect-out') {
      response.writeHead(302, { location: `${outside}/outside` });
      response.end();
    } else if (url.pathname === '/redirect-chain') {
      // Two allowed hops: /redirect-chain -> /redirect-in -> /v1/read.
      response.writeHead(301, { location: '/redirect-in' });
      response.end();
    } else if (url.pathname === '/redirect-two') {
      // An allowed hop, then one outside the list: /redirect-two -> /redirect-out -> the outside server.
      response.writeHead(307, { location: '/redirect-out' });
      response.end();
    } else json(404, { message: 'not found' });
  });
  server.on('upgrade', (request, socket) => {
    hits.push(`UPGRADE ${new URL(request.url ?? '/', 'http://stand-in').pathname}`);
    socket.destroy();
  });
  const port = await listen(server);
  const standIn: StandIn = {
    url: `http://127.0.0.1:${port}`,
    host: `127.0.0.1:${port}`,
    hits,
    outside: { url: outside, hits: outsideHits },
    broken: { url: `http://127.0.0.1:${brokenPort}`, host: `127.0.0.1:${brokenPort}` },
    empty: { url: `http://127.0.0.1:${emptyPort}`, host: `127.0.0.1:${emptyPort}` },
    unrelated: { url: `http://127.0.0.1:${unrelatedPort}`, host: `127.0.0.1:${unrelatedPort}` },
    unreachable: { url: `http://127.0.0.1:${unreachablePort}`, host: `127.0.0.1:${unreachablePort}` },
    close: async () => {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await new Promise<void>((resolve) => outsideServer.close(() => resolve()));
      await new Promise<void>((resolve) => brokenServer.close(() => resolve()));
      await new Promise<void>((resolve) => emptyServer.close(() => resolve()));
      await new Promise<void>((resolve) => unrelatedServer.close(() => resolve()));
    },
  };
  return standIn;
}

/** The reads of the stand-in: its page, its static files, the version addresses, /v1/read and /v1/slow. */
export function standInReads(host: string): AllowedRequest[] {
  return [
    { method: 'GET', host, path: '/', why: 'the stand-in app' },
    { method: 'GET', host, path: '/redirect-in', why: 'a redirect to an allowed address' },
    { method: 'GET', host, path: '/redirect-out', why: 'a redirect to an address outside the list' },
    { method: 'GET', host, path: '/redirect-chain', why: 'two redirects to allowed addresses' },
    { method: 'GET', host, path: '/redirect-two', why: 'a redirect to an allowed address that redirects outside' },
    { method: 'GET', host, path: '/v1/bypass/*', why: 'addresses a check reaches around the guard (never reached)' },
    { method: 'GET', host, path: '/version.json', why: 'the app version' },
    { method: 'GET', host, path: '/version', why: 'the API version' },
    { method: 'GET', host, path: '/v1/read', why: 'a read' },
    { method: 'GET', host, path: '/v1/slow', why: 'a read slower than SLOW_MS' },
    { method: 'GET', host, path: '/v1/delayed', why: 'a read that answers after the test ended' },
    { method: 'GET', host, path: '/v1/trickle', why: 'a read whose answer never completes' },
    { method: 'GET', host, path: '/v1/cut', why: 'a script whose answer breaks off in its body' },
    { method: 'GET', host, path: '/v1/reset', why: 'a read whose first connection is reset' },
    { method: 'GET', host, path: '/redirect-n/*', why: 'a chain of n redirects' },
    {
      method: 'GET',
      host,
      path: '/v1/auth/challenge',
      why: 'a company challenge, also one answered through a redirect',
    },
  ];
}

export interface AppStandIn {
  url: string;
  host: string;
  /** Every request it passed on, as `METHOD /path`. */
  hits: string[];
  close: () => Promise<void>;
}

/**
 * A loopback address in front of an app that is not on one (the test stack's frontend): every GET and HEAD is passed
 * on to `upstream` with its path and query, and the answer comes back as it is. Any other method is answered 405 and
 * never passed on, so the stand-in itself can write nothing.
 */
export async function startAppStandIn(upstream: string): Promise<AppStandIn> {
  const target = new URL(upstream);
  const hits: string[] = [];
  const server = http.createServer((request, response) => {
    const method = request.method ?? 'GET';
    const raw = request.url ?? '/';
    // Only a path of the upstream itself: an absolute-form address names no other host through the stand-in.
    if (!raw.startsWith('/')) {
      hits.push(`${method} ${raw}`);
      response.writeHead(400, { 'content-type': 'text/plain' });
      response.end('the app stand-in takes paths only');
      return;
    }
    const url = new URL(`${target.origin}${raw}`);
    hits.push(`${method} ${url.pathname}`);
    if (method !== 'GET' && method !== 'HEAD') {
      response.writeHead(405, { 'content-type': 'text/plain' });
      response.end('the app stand-in passes on reads only');
      return;
    }
    const headers = { ...request.headers, host: target.host };
    const forward = http.request(url, { method, headers }, (answer) => {
      response.writeHead(answer.statusCode ?? 502, answer.headers);
      answer.pipe(response);
    });
    forward.on('error', (error) => {
      response.writeHead(502, { 'content-type': 'text/plain' });
      response.end(`the app stand-in could not reach ${target.host}: ${error.message}`);
    });
    forward.end();
  });
  const port = await listen(server);
  return {
    url: `http://127.0.0.1:${port}`,
    host: `127.0.0.1:${port}`,
    hits,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

/**
 * A real environment's allowed list carried onto a local stand-in of it: a read of the environment's app host goes to
 * the stand-in's app, one of its API host to the stand-in's API, with method, path and reason unchanged; a read of any
 * other host (the pictures on dfx.swiss) is answered by the guard (`answered`), because the stand-in's network has no
 * route there, as fixtures/external-hosts.ts answers it in `ci`. A shared spec that passes with this list sends nothing
 * the environment's list lacks.
 */
export function standInListOf(
  list: readonly AllowedRequest[],
  environment: EnvironmentAddresses,
  standIn: { appHost: string; apiHost: string },
): { allowed: AllowedRequest[]; answered: AllowedRequest[] } {
  const appHost = new URL(environment.appUrl).host;
  const apiHost = new URL(environment.apiUrl).host;
  const allowed: AllowedRequest[] = [];
  const answered: AllowedRequest[] = [];
  for (const entry of list) {
    if (entry.host === appHost) allowed.push({ ...entry, host: standIn.appHost });
    else if (entry.host === apiHost) allowed.push({ ...entry, host: standIn.apiHost });
    else answered.push({ ...entry });
  }
  return { allowed, answered };
}

export interface StandInRun {
  status: number | null;
  stdout: string;
  stderr: string;
  /** The JSON lines of stdout; a line that is no JSON is kept as { type: 'not-json', text }. */
  lines: Array<Record<string, unknown>>;
  /**
   * The output directory of the stand-in environment, with the run's own one below it, where a failed test keeps its
   * screenshot (a new temporary directory per run, unless the caller named it).
   */
  outputDir: string;
}

/** Runs playwright.environments.config.ts as the stand-in with the checks of `specs` switched on. */
export async function runStandIn(options: {
  /** The synthetic stand-in; without it, appUrl, apiUrl and allowed name the stand-in (startAppStandIn). */
  standIn?: StandIn;
  specs: Record<string, boolean>;
  /** Where the switched-on files are: the stand-in checks by default, or e2e-stack/specs for a real spec file. */
  specsDir?: string;
  allowed?: AllowedRequest[];
  /** A run that only reads, as on stg and prd: a write its list names is refused unless it is the claimed sign-in. */
  readsOnly?: boolean;
  /**
   * The output directory of the stand-in environment, for runs that share one as the runs against a real environment do;
   * each run writes into one of its own below it.
   */
  outputDir?: string;
  /** How long the whole run may take (none by default). */
  runLimitMs?: number;
  /** Reads the guard answers itself and never sends (answeredByGuard of the test-only configuration). */
  answered?: AllowedRequest[];
  name?: string;
  /** The app and API addresses of the run (loopback, path /); the stand-in's own address by default. */
  appUrl?: string;
  apiUrl?: string;
  /** How long the end of a test waits for its requests still running (the guard's own limit by default). */
  settleLimitMs?: number;
  /** How long the guard's own client waits for a complete answer (the guard's own limit by default). */
  requestLimitMs?: number;
  env?: Record<string, string | undefined>;
}): Promise<StandInRun> {
  const { standIn } = options;
  const appUrl = options.appUrl ?? standIn?.url;
  const apiUrl = options.apiUrl ?? standIn?.url;
  const allowedRequests = options.allowed ?? (standIn ? standInReads(standIn.host) : undefined);
  if (!appUrl || !apiUrl || !allowedRequests) {
    throw new Error('runStandIn needs a stand-in, or appUrl, apiUrl and allowed');
  }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'environment-run-'));
  const outputDir = options.outputDir ?? path.join(dir, 'output');
  const config = path.join(dir, 'stand-in.json');
  fs.writeFileSync(
    config,
    JSON.stringify({
      name: options.name ?? STAND_IN_NAME,
      appUrl: `${appUrl}/`,
      apiUrl: `${apiUrl}/`,
      switchSet: runSwitchSet(),
      specsDir: options.specsDir ?? CHECKS_DIR,
      specs: options.specs,
      allowedRequests,
      readsOnly: options.readsOnly,
      outputDir,
      runLimitMs: options.runLimitMs,
      settleLimitMs: options.settleLimitMs,
      requestLimitMs: options.requestLimitMs,
      answeredByGuard: options.answered,
    }),
  );
  // The configuration file stays until the child ended; the directory goes with the operating system's temp files.
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    E2E_RUN_ENVIRONMENT: STAND_IN_NAME,
    E2E_ENVIRONMENT_TEST_CONFIG: config,
    E2E_ENVIRONMENT_CONFIG: undefined,
    // The child is a run of its own, not a worker of this one.
    TEST_WORKER_INDEX: undefined,
    TEST_PARALLEL_INDEX: undefined,
    E2E_STAND_IN_URL: standIn?.url,
    E2E_STAND_IN_OUTSIDE_URL: standIn?.outside.url,
    ...options.env,
  };
  for (const key of Object.keys(env)) if (env[key] === undefined) delete env[key];
  return await new Promise<StandInRun>((resolve, reject) => {
    const child = spawn(
      process.execPath,
      [require.resolve('@playwright/test/cli'), 'test', '-c', 'playwright.environments.config.ts'],
      { cwd: HARNESS_DIR, env, stdio: ['ignore', 'pipe', 'pipe'] },
    );
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk: Buffer) => (stdout += chunk.toString('utf8')));
    child.stderr.on('data', (chunk: Buffer) => (stderr += chunk.toString('utf8')));
    const timer = setTimeout(() => child.kill('SIGKILL'), 120_000);
    child.on('error', reject);
    child.on('close', (status) => {
      clearTimeout(timer);
      const lines = stdout
        .split('\n')
        .filter((line) => line.trim() !== '')
        .map((line) => {
          try {
            return JSON.parse(line) as Record<string, unknown>;
          } catch {
            return { type: 'not-json', text: line };
          }
        });
      resolve({ status, stdout, stderr, lines, outputDir });
    });
  });
}
