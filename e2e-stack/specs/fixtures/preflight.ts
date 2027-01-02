/**
 * The checks of the live tests of the CORS preflight (shared/preflight.spec.ts): the OPTIONS request a browser sends
 * before each GET of the app for a list that front-api holds itself.
 *
 * Why the preflight has a check of its own. The app sends `Authorization` (empty without a session) and
 * `Content-Type: application/json` with every GET (the API call of @dfx.swiss/react), so no such GET is a simple
 * request: the browser first asks the API with OPTIONS whether the app's origin may send that method and those headers,
 * and sends the GET only after an answer that allows them. No other live test sees that request. Every page of a run is
 * behind the guard's route (fixtures/environment.ts), and while a route is set Playwright answers each preflight of
 * Chromium itself, with a 204 that allows everything, and reports it to no route and no request event (playwright-core
 * 1.56.0, server/chromium/crNetworkManager.js, `isInterceptedOptionsPreflight`). The real preflight never leaves the
 * browser in a run, so a wrong answer to it would break the app for every visitor while all page tests stay green.
 *
 * So this check sends the preflight itself, with the `request` fixture of the test, which the guard checks against the
 * list like every request and logs as a line of its own: the same method, address and headers a browser sends (read
 * from Chromium on dev on 2027-01-02, below), to the API of the run, directly and without a redirect. It demands what a
 * browser demands of the answer before it sends the GET (Fetch standard, CORS-preflight fetch), and that the answer
 * names GET. It is not a browser's own preflight: a difference between the two that no header shows stays unseen.
 *
 * Who answers it. Today front-api forwards every OPTIONS of these paths to the DFX API, so the answer has no header
 * `x-front-api`. Each check has one line in PREFLIGHTS: once front-api answers the preflight of a path itself, its
 * `frontApi` turns true there and the check demands the header (docs/test-environments.md, "Who answers, and the one step").
 * While it is false the header is not demanded and not refused: the test passes before and after front-api changes,
 * and every other demand stays the same. The answer's origin is recorded on the test as the annotation `answered-by`.
 *
 * A listed module (ALLOWED_LOCAL_MODULES of test-environments.ts): its only requests are these OPTIONS requests, through
 * the guarded `request` fixture of the test. It opens no page, routes nothing and stores nothing.
 */

import type { APIRequestContext } from '@playwright/test';
import { expect, runEnvironment, test } from './environment';

export interface PreflightCheck {
  /** The path of a list front-api holds itself that the app asks for with a GET. */
  path: string;
  /** The query the app's GET carries: a browser sends the preflight to the same address, query included. */
  query?: string;
  /** Whether front-api answers the preflight of this path itself: then the answer must carry `x-front-api`. */
  frontApi: boolean;
}

/**
 * One line per check. The paths are those of the lists front-api holds itself that the app asks for at its start, each
 * with the query of the app's request (the assets: App.tsx, includePrivateAssets); docs/test-environments.md, "The
 * preflight of a list", names the paths left out. To demand `x-front-api` of a preflight, turn `frontApi` of its line
 * to true.
 */
export const PREFLIGHTS: readonly PreflightCheck[] = [
  { path: '/v1/language', frontApi: false },
  { path: '/v1/country', frontApi: false },
  { path: '/v1/fiat', frontApi: false },
  { path: '/v1/asset', query: 'includePrivate=true', frontApi: false },
  { path: '/v1/setting/infoBanner', frontApi: false },
];

/** The line of PREFLIGHTS for `path`; a path without one has no check. */
export function preflightOf(path: string): PreflightCheck {
  const check = PREFLIGHTS.find((entry) => entry.path === path);
  if (check === undefined) throw new Error(`No preflight check is listed for ${path} (PREFLIGHTS)`);
  return check;
}

/** The method the preflight asks for. */
export const PREFLIGHT_METHOD = 'GET';

/**
 * The headers of the app's GET that are not CORS-safelisted, as a browser names them in Access-Control-Request-Headers:
 * lower case, sorted, joined by a comma. `authorization` is never safelisted, and `content-type` is not with the value
 * `application/json`.
 */
export const PREFLIGHT_HEADERS = ['authorization', 'content-type'];

/** The values of `x-front-api` on an answer front-api gives itself without its cache or database. */
export const FRONT_API_PREFLIGHT = ['local'];

/** What the checks read of an answer; header names in lower case. */
export interface PreflightAnswer {
  status: number;
  headers: Record<string, string>;
}

/** The last two labels of a host name: enough to tell the hosts of one environment from those of another site. */
function site(url: string): string {
  return new URL(url).hostname.split('.').slice(-2).join('.');
}

/**
 * The headers of the preflight, as Chromium sent them from a page of the app on dev on 2027-01-02 without a route
 * (DevTools protocol, Network.requestWillBeSentExtraInfo of the OPTIONS requests before the app's GETs): the origin of
 * the app, the method and the headers the GET will carry, and the fetch metadata of the request. Left out are the
 * headers that describe the browser and not the request (accept-encoding, accept-language, priority, user-agent). The
 * app and the API of an environment are two hosts of one site, so the browser says `same-site`.
 */
export function preflightHeaders(appUrl: string, apiUrl: string): Record<string, string> {
  const origin = new URL(appUrl).origin;
  return {
    Accept: '*/*',
    Origin: origin,
    Referer: `${origin}/`,
    'Access-Control-Request-Method': PREFLIGHT_METHOD,
    'Access-Control-Request-Headers': PREFLIGHT_HEADERS.join(','),
    'Sec-Fetch-Dest': 'empty',
    'Sec-Fetch-Mode': 'cors',
    'Sec-Fetch-Site': site(appUrl) === site(apiUrl) ? 'same-site' : 'cross-site',
  };
}

/** The entries of a comma-separated header, trimmed and in lower case. */
function listed(value: string | undefined): string[] {
  return (value ?? '')
    .split(',')
    .map((entry) => entry.trim().toLowerCase())
    .filter((entry) => entry !== '');
}

/**
 * Demands of the answer to a preflight what lets a browser send the app's GET from `origin`:
 * - an ok status (200 to 299); a redirect, a 4xx and a 503 fail, as they fail the GET in a browser;
 * - Access-Control-Allow-Origin names the app's origin or `*` (the app sends no cookies, so `*` is enough);
 * - Access-Control-Allow-Headers names each header of PREFLIGHT_HEADERS; `*` stands for `content-type` but never for
 *   `authorization`, which the standard wants named;
 * - Access-Control-Allow-Methods names GET or `*`. A browser sends a GET also without it, because GET is a safelisted
 *   method; the check demands it all the same, so an answer that stops naming the method is noticed;
 * - with `frontApi`, the header `x-front-api` of an answer front-api gave itself.
 * `what` starts each message.
 */
export function expectPreflightAnswer(
  answer: PreflightAnswer,
  origin: string,
  { path, frontApi }: PreflightCheck,
): void {
  const what = `OPTIONS ${path}:`;
  expect(answer.status >= 200 && answer.status <= 299, `${what} an ok status, was ${answer.status}`).toBe(true);

  const allowedOrigin = (answer.headers['access-control-allow-origin'] ?? '').trim();
  expect(
    allowedOrigin === '*' || allowedOrigin === origin,
    `${what} access-control-allow-origin allows the origin of the app`,
  ).toBe(true);

  const allowedHeaders = listed(answer.headers['access-control-allow-headers']);
  const refused = PREFLIGHT_HEADERS.filter(
    (name) => !allowedHeaders.includes(name) && !(name !== 'authorization' && allowedHeaders.includes('*')),
  );
  expect(refused, `${what} headers of the app's GET that access-control-allow-headers does not allow`).toEqual([]);

  const allowedMethods = listed(answer.headers['access-control-allow-methods']);
  expect(
    allowedMethods.includes(PREFLIGHT_METHOD.toLowerCase()) || allowedMethods.includes('*'),
    `${what} access-control-allow-methods names ${PREFLIGHT_METHOD}`,
  ).toBe(true);

  if (frontApi) {
    expect(FRONT_API_PREFLIGHT, `${what} header x-front-api`).toContain(answer.headers['x-front-api']);
  }
}

/** Who gave an answer, by its header `x-front-api`: front-api itself, with the value, or the DFX API behind it. */
export function answeredBy(headers: Record<string, string>): string {
  const value = headers['x-front-api'];
  return value === undefined ? 'the DFX API, forwarded (no x-front-api)' : `front-api (x-front-api: ${value})`;
}

/**
 * Sends the preflight of the app's GET of `check.path` to the API of the run and checks its answer. Only inside a
 * running test: it records who answered as the annotation `answered-by`.
 */
export async function checkPreflight(request: APIRequestContext, check: PreflightCheck): Promise<void> {
  const { appUrl, apiUrl } = runEnvironment();
  const query = check.query === undefined ? '' : `?${check.query}`;
  const answer = await request.fetch(`${apiUrl.replace(/\/$/u, '')}${check.path}${query}`, {
    method: 'OPTIONS',
    headers: preflightHeaders(appUrl, apiUrl),
    maxRedirects: 0,
  });
  const headers = answer.headers();
  test.info().annotations.push({ type: 'answered-by', description: answeredBy(headers) });
  expectPreflightAnswer({ status: answer.status(), headers }, new URL(appUrl).origin, check);
}
