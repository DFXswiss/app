/**
 * The check of a browser's own CORS preflight (master-data-browser-preflight.spec.ts, ci only): the OPTIONS request
 * Chromium sends by itself before a GET of the app that carries `Authorization` and `Content-Type`.
 *
 * Why it needs a page without a route. While any route is set on a page or its context, Playwright answers each
 * preflight of Chromium itself, with a 204 that allows everything, so the real one never leaves the browser
 * (fixtures/preflight.ts says where that is in Playwright). Every page of the harness has a route: the stack's pages
 * answer the hosts outside the stack (fixtures/external-hosts.ts), and a run on dev, stg or prd puts the request guard
 * on every context. So the page of this check is one the spec opens itself, in a context without any route.
 *
 * How the preflight is seen. Playwright reports a preflight to no `request` or `response` event, with or without a
 * route. The browser's own network log does: a DevTools protocol session on the page listens to the Network events,
 * which only report and intercept nothing. Read from it, in the order of arrival:
 * - the app's GET of the path (`Network.requestWillBeSent`);
 * - its preflight: the OPTIONS request whose initiator is of the type `preflight` and names that GET;
 * - the headers the preflight left the browser with (`Network.requestWillBeSentExtraInfo`) and the headers and status
 *   its answer arrived with (`Network.responseReceivedExtraInfo`): both exist only for a request that went over the
 *   network;
 * - where the answer came from (`Network.responseReceived`: the address and port of the connection);
 * - the answer to the GET and its end (`Network.responseReceived`, `Network.loadingFinished`).
 *
 * A preflight Playwright answered is in the log as well, which is what tells the two apart: it has neither of the two
 * `ExtraInfo` events, and its answer names no address and the port 0. Measured on 2027-01-02 with playwright-core
 * 1.56.0 on a page of one origin that asks another with the app's two headers: without a route the server received
 * OPTIONS and GET, with a route for every address it received the GET alone. The control case of the spec shows the
 * same on a page of the app, with the browser of the run.
 *
 * What the check demands (expectBrowserPreflight): the preflight left the browser from the origin of the app and asks
 * for GET with the app's headers; it was answered over a connection to the API of the run with what lets a browser
 * send the GET (expectPreflightAnswer of fixtures/preflight.ts, the same demands as the preflight the shared test
 * sends itself); the GET was answered 200 over such a connection, after the preflight, and loaded to its end.
 *
 * browser-preflight.unit.spec.ts (light checks) proves on recorded logs that each of these demands fails on its own.
 *
 * Only for the test stack: it opens a DevTools protocol session, which the request guard of dev, stg and prd refuses.
 * It sends no request of its own and routes nothing.
 */

import type { BrowserContext, Page } from '@playwright/test';
import { expect, runEnvironment, test } from './environment';
import {
  answeredBy,
  expectPreflightAnswer,
  PREFLIGHT_HEADERS,
  PREFLIGHT_METHOD,
  type PreflightAnswer,
  type PreflightCheck,
} from './preflight';

/** What the check reads of an event of the DevTools protocol's Network domain. */
export interface NetworkEventParams {
  requestId?: string;
  request?: { method?: string; url?: string };
  initiator?: { type?: string; requestId?: string };
  response?: { status?: number; remoteIPAddress?: string; remotePort?: number };
  /** Of an `ExtraInfo` event: the headers as they went over the network. */
  headers?: Record<string, string>;
  /** Of `Network.responseReceivedExtraInfo`: the status as it arrived. */
  statusCode?: number;
}

/** One event of the browser's network log; a log holds them in the order of arrival. */
export interface NetworkEvent {
  name: string;
  params: NetworkEventParams;
}

const RECORDED = [
  'Network.requestWillBeSent',
  'Network.requestWillBeSentExtraInfo',
  'Network.responseReceived',
  'Network.responseReceivedExtraInfo',
  'Network.loadingFinished',
  'Network.loadingFailed',
] as const;

/** How long the log may take to hold the events of a preflight and its GET after the page showed its data. */
const LOG_MS = 10_000;

/**
 * Starts the network log of a page, before its first navigation: every Network event of RECORDED, as the browser
 * reports it. The session listens only; no request is paused, changed or answered by it.
 */
export async function recordNetwork(context: BrowserContext, page: Page): Promise<NetworkEvent[]> {
  const log: NetworkEvent[] = [];
  const session = await context.newCDPSession(page);
  for (const name of RECORDED) {
    session.on(name, (params) => log.push({ name, params: params as NetworkEventParams }));
  }
  await session.send('Network.enable');
  return log;
}

/** What a log holds of the app's first GET of a path and of the preflight the browser sent for it. */
export interface BrowserPreflight {
  /** The request ID of the app's first GET of the path at the API. */
  get?: string;
  /** The request ID of the OPTIONS request whose initiator is the preflight of that GET. */
  preflight?: string;
  /** The headers the preflight left the browser with, names in lower case; none for one that stayed in the browser. */
  sent?: Record<string, string>;
  /** Where the answer to the preflight came from, and its place in the log. */
  answer?: { address: string; port: number; index: number };
  /** The status and headers the answer to the preflight arrived with, names in lower case. */
  arrived?: PreflightAnswer;
  /** The answer to the GET: its status, where it came from, and its place in the log. */
  getAnswer?: { status: number; address: string; port: number; index: number };
  /** Whether the GET loaded to its end. */
  getFinished: boolean;
}

function lowerCased(headers: Record<string, string> | undefined): Record<string, string> {
  return Object.fromEntries(Object.entries(headers ?? {}).map(([name, value]) => [name.toLowerCase(), value]));
}

/** Reads the app's first GET of `path` at the API and its preflight out of a network log. */
export function browserPreflightOf(log: readonly NetworkEvent[], apiUrl: string, path: string): BrowserPreflight {
  const api = new URL(apiUrl).origin;
  const sentTo = (event: NetworkEvent, method: string): boolean => {
    if (event.name !== 'Network.requestWillBeSent' || event.params.request?.method !== method) return false;
    const url = new URL(event.params.request.url ?? 'about:blank');
    return url.origin === api && url.pathname === path;
  };
  const indexOf = (name: string, requestId: string | undefined): number =>
    requestId === undefined
      ? -1
      : log.findIndex((event) => event.name === name && event.params.requestId === requestId);
  const paramsOf = (name: string, requestId: string | undefined): NetworkEventParams | undefined =>
    log[indexOf(name, requestId)]?.params;

  const get = log.find((event) => sentTo(event, 'GET'))?.params.requestId;
  const preflight =
    get === undefined
      ? undefined
      : log.find(
          (event) =>
            sentTo(event, 'OPTIONS') &&
            event.params.initiator?.type === 'preflight' &&
            event.params.initiator.requestId === get,
        )?.params.requestId;

  const sent = paramsOf('Network.requestWillBeSentExtraInfo', preflight);
  const answerIndex = indexOf('Network.responseReceived', preflight);
  const answer = log[answerIndex]?.params.response;
  const arrived = paramsOf('Network.responseReceivedExtraInfo', preflight);
  const getAnswerIndex = indexOf('Network.responseReceived', get);
  const getAnswer = log[getAnswerIndex]?.params.response;

  return {
    get,
    preflight,
    sent: sent === undefined ? undefined : lowerCased(sent.headers),
    answer:
      answer === undefined
        ? undefined
        : { address: answer.remoteIPAddress ?? '', port: answer.remotePort ?? 0, index: answerIndex },
    arrived:
      arrived === undefined ? undefined : { status: arrived.statusCode ?? 0, headers: lowerCased(arrived.headers) },
    getAnswer:
      getAnswer === undefined
        ? undefined
        : {
            status: getAnswer.status ?? 0,
            address: getAnswer.remoteIPAddress ?? '',
            port: getAnswer.remotePort ?? 0,
            index: getAnswerIndex,
          },
    getFinished: indexOf('Network.loadingFinished', get) !== -1,
  };
}

/** The port a connection to `url` goes to. */
function portOf(url: string): number {
  const { port, protocol } = new URL(url);
  if (port !== '') return Number(port);
  return protocol === 'https:' ? 443 : 80;
}

/** The entries of a comma-separated header, trimmed and in lower case. */
function listed(value: string | undefined): string[] {
  return (value ?? '')
    .split(',')
    .map((entry) => entry.trim().toLowerCase())
    .filter((entry) => entry !== '');
}

/**
 * Demands of a network log that the browser sent its own preflight for the app's GET of `check.path`, that the API
 * of the run answered it, and that the GET succeeded after it (the file comment lists the demands). Returns the
 * answer to the preflight as it arrived. Booleans are compared where an address would be printed.
 */
export function expectBrowserPreflight(
  log: readonly NetworkEvent[],
  check: PreflightCheck,
  { appUrl, apiUrl }: { appUrl: string; apiUrl: string },
): PreflightAnswer {
  const options = `OPTIONS ${check.path}:`;
  const get = `GET ${check.path}:`;
  const origin = new URL(appUrl).origin;
  const port = portOf(apiUrl);
  const seen = browserPreflightOf(log, apiUrl, check.path);

  expect(seen.get !== undefined, `${get} the app's request in the network log of the browser`).toBe(true);
  expect(
    seen.preflight !== undefined,
    `${options} a preflight of the app's GET in the network log of the browser`,
  ).toBe(true);

  // Only a request that went over the network has the headers it was sent with: one the test's browser driver
  // answered has none.
  expect(seen.sent !== undefined, `${options} the preflight left the browser`).toBe(true);
  const sent = seen.sent ?? {};
  expect(sent.origin === origin, `${options} sent from the origin of the app`).toBe(true);
  expect(sent['access-control-request-method'], `${options} asks for the method of the app's request`).toBe(
    PREFLIGHT_METHOD,
  );
  expect(listed(sent['access-control-request-headers']), `${options} asks for the headers of the app's GET`).toEqual(
    PREFLIGHT_HEADERS,
  );

  expect(
    seen.arrived !== undefined && seen.answer !== undefined && seen.answer.address !== '' && seen.answer.port === port,
    `${options} answered over a connection to the API`,
  ).toBe(true);
  const arrived = seen.arrived ?? { status: 0, headers: {} };
  expectPreflightAnswer(arrived, origin, check);

  expect(
    seen.getAnswer !== undefined && seen.getAnswer.address !== '' && seen.getAnswer.port === port,
    `${get} answered over a connection to the API`,
  ).toBe(true);
  expect(seen.getAnswer?.status, `${get} status`).toBe(200);
  expect(
    seen.getAnswer !== undefined && seen.answer !== undefined && seen.getAnswer.index > seen.answer.index,
    `${get} answered after its preflight`,
  ).toBe(true);
  expect(seen.getFinished, `${get} loaded to its end`).toBe(true);
  return arrived;
}

/** Whether a log holds every event expectBrowserPreflight reads of a preflight that went over the network. */
function complete(seen: BrowserPreflight): boolean {
  return seen.sent !== undefined && seen.arrived !== undefined && seen.getAnswer !== undefined && seen.getFinished;
}

/**
 * Checks the browser's own preflight of the app's GET of `check.path` on a page whose network log `log` is
 * (recordNetwork), after the page showed its data. The events of one request arrive on their own, so the check first
 * waits until the log holds them all; a log that never does (a preflight that stayed in the browser) is checked as it
 * is after LOG_MS and fails with the demand it misses. Only inside a running test: it records who answered the
 * preflight as the annotation `answered-by`.
 */
export async function checkBrowserPreflight(
  page: Page,
  log: readonly NetworkEvent[],
  check: PreflightCheck,
): Promise<PreflightAnswer> {
  const environment = runEnvironment();
  const end = Date.now() + LOG_MS;
  while (!complete(browserPreflightOf(log, environment.apiUrl, check.path)) && Date.now() < end) {
    await page.waitForTimeout(100);
  }
  const arrived = expectBrowserPreflight(log, check, environment);
  test.info().annotations.push({ type: 'answered-by', description: answeredBy(arrived.headers) });
  return arrived;
}
