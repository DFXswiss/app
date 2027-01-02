/**
 * Unit test of specs/fixtures/preflight.ts, the check of the live tests of the CORS preflight
 * (shared/preflight.spec.ts). It needs no stack, no browser and no network, so it runs in the project `coverage-gate`
 * with the light checks.
 *
 * The proof that those live tests turn red: the check they run (expectPreflightAnswer) gets the answer dev gave on
 * 2027-01-02 and passes, and the same answer with one fault each and fails, with the message of the assertion that
 * catches it: a 503, a redirect, a 404, another origin allowed, no origin allowed, a header of the app's request
 * missing, `authorization` covered by `*` only, GET not named, and, for a line that demands it, the header
 * `x-front-api` missing or with the value of a cached list. Also pinned: the request headers the check sends, and the
 * addresses of the lines of PREFLIGHTS.
 *
 * Not proven here: that the request leaves as built and that its answer is read, which a run of the live test shows
 * (the request line of the log), and that a real API ever answers with one of these faults.
 *
 * Beside it, because it needs no stack either: the content check of the info banner (infoBannerOf of
 * fixtures/master-data.ts). A banner with its texts and the empty answer pass; every other body fails and is named.
 * What the page shows of a banner needs a browser and is proven in master-data-proof.spec.ts (ci only).
 */

import { expect, test } from '@playwright/test';
import { infoBannerOf } from './fixtures/master-data';
import {
  answeredBy,
  expectPreflightAnswer,
  FRONT_API_PREFLIGHT,
  PREFLIGHT_HEADERS,
  preflightHeaders,
  preflightOf,
  PREFLIGHTS,
  type PreflightAnswer,
} from './fixtures/preflight';

const ORIGIN = 'https://dev-app.dfx.swiss';
const COUNTRIES = { path: '/v1/country', frontApi: false };

/** The answer of dev to the preflight of GET /v1/country on 2027-01-02, with the headers the check reads. */
const GOOD: PreflightAnswer = {
  status: 204,
  headers: {
    'access-control-allow-headers': 'authorization,content-type',
    'access-control-allow-methods': 'GET,HEAD,PUT,PATCH,POST,DELETE',
    'access-control-allow-origin': '*',
    'access-control-expose-headers': 'content-disposition,age',
    vary: 'Access-Control-Request-Headers',
  },
};

function withHeaders(changed: Record<string, string | undefined>): PreflightAnswer {
  const headers: Record<string, string> = { ...GOOD.headers };
  for (const [name, value] of Object.entries(changed)) {
    if (value === undefined) delete headers[name];
    else headers[name] = value;
  }
  return { status: GOOD.status, headers };
}

function messageOf(answer: PreflightAnswer, check = COUNTRIES, origin = ORIGIN): string {
  try {
    expectPreflightAnswer(answer, origin, check);
    return 'passed';
  } catch (error) {
    return (error as Error).message;
  }
}

test.describe('The check of the CORS preflight', () => {
  test('an answer that lets a browser send the GET of the app passes', () => {
    expect(messageOf(GOOD)).toBe('passed');
    expect(messageOf({ ...GOOD, status: 200 })).toBe('passed');
    // The origin of the app named instead of `*`, names in another case, spaces after the commas.
    expect(messageOf(withHeaders({ 'access-control-allow-origin': ORIGIN }))).toBe('passed');
    expect(messageOf(withHeaders({ 'access-control-allow-headers': 'Content-Type, Authorization, X-Other' }))).toBe(
      'passed',
    );
    expect(messageOf(withHeaders({ 'access-control-allow-headers': 'authorization, *' }))).toBe('passed');
    expect(messageOf(withHeaders({ 'access-control-allow-methods': '*' }))).toBe('passed');
    expect(messageOf(withHeaders({ 'access-control-allow-methods': 'get' }))).toBe('passed');
    // Without a demand for it, the header of front-api is neither needed nor in the way.
    expect(messageOf(withHeaders({ 'x-front-api': 'local' }))).toBe('passed');
  });

  test('a status that is not ok fails', () => {
    for (const status of [503, 500, 404, 401, 302, 301, 100]) {
      expect(messageOf({ ...GOOD, status }), String(status)).toContain(
        `OPTIONS /v1/country: an ok status, was ${status}`,
      );
    }
  });

  test('an answer that does not allow the origin of the app fails', () => {
    for (const allowed of [undefined, '', 'null', 'https://app.dfx.swiss', `${ORIGIN}/`, `${ORIGIN}, *`]) {
      expect(messageOf(withHeaders({ 'access-control-allow-origin': allowed })), String(allowed)).toContain(
        'OPTIONS /v1/country: access-control-allow-origin allows the origin of the app',
      );
    }
  });

  test("an answer that does not allow a header of the app's GET fails", () => {
    const reason = "OPTIONS /v1/country: headers of the app's GET that access-control-allow-headers does not allow";
    for (const allowed of [undefined, '', 'content-type', 'authorization', 'x-other', 'authorizationcontent-type']) {
      expect(messageOf(withHeaders({ 'access-control-allow-headers': allowed })), String(allowed)).toContain(reason);
    }
    // `*` never stands for authorization (Fetch standard), so a browser would not send the app's GET.
    const wildcard = messageOf(withHeaders({ 'access-control-allow-headers': '*' }));
    expect(wildcard).toContain(reason);
    expect(wildcard).toContain('"authorization"');
  });

  test('an answer that names no GET fails', () => {
    for (const allowed of [undefined, '', 'POST,PUT', 'HEAD', 'GETS']) {
      expect(messageOf(withHeaders({ 'access-control-allow-methods': allowed })), String(allowed)).toContain(
        'OPTIONS /v1/country: access-control-allow-methods names GET',
      );
    }
  });

  test('a line that demands front-api fails without its header, and passes with it', () => {
    const demanded = { ...COUNTRIES, frontApi: true };
    expect(FRONT_API_PREFLIGHT).toEqual(['local']);
    expect(messageOf(GOOD, demanded)).toContain('OPTIONS /v1/country: header x-front-api');
    // The value of a list from the cache or the database is not that of a preflight front-api answers itself.
    for (const value of ['hit', 'db', 'miss', '']) {
      expect(messageOf(withHeaders({ 'x-front-api': value }), demanded), value).toContain(
        'OPTIONS /v1/country: header x-front-api',
      );
    }
    expect(messageOf(withHeaders({ 'x-front-api': 'local' }), demanded)).toBe('passed');
    // The demand is one more: every other fault still fails such a line.
    expect(messageOf({ ...withHeaders({ 'x-front-api': 'local' }), status: 503 }, demanded)).toContain('an ok status');
  });

  test('the request carries what Chromium sends before a GET of the app', () => {
    expect(PREFLIGHT_HEADERS).toEqual(['authorization', 'content-type']);
    expect(preflightHeaders('https://dev-app.dfx.swiss', 'https://dev.api.dfx.swiss')).toEqual({
      Accept: '*/*',
      Origin: 'https://dev-app.dfx.swiss',
      Referer: 'https://dev-app.dfx.swiss/',
      'Access-Control-Request-Method': 'GET',
      'Access-Control-Request-Headers': 'authorization,content-type',
      'Sec-Fetch-Dest': 'empty',
      'Sec-Fetch-Mode': 'cors',
      'Sec-Fetch-Site': 'same-site',
    });
    // The origin has no path, whatever the address of the app ends in; another site is named as one.
    const other = preflightHeaders('https://app.example/x/', 'https://api.example.org');
    expect(other.Origin).toBe('https://app.example');
    expect(other.Referer).toBe('https://app.example/');
    expect(other['Sec-Fetch-Site']).toBe('cross-site');
    expect(preflightHeaders('http://localhost:3001', 'http://localhost:3000')['Sec-Fetch-Site']).toBe('same-site');
  });

  test('one line per check, with the address the app asks', () => {
    // Whether a line demands front-api is not pinned: turning it on is the one step its line is there for.
    expect(PREFLIGHTS.map(({ path, query }) => (query === undefined ? path : `${path}?${query}`))).toEqual([
      '/v1/language',
      '/v1/country',
      '/v1/fiat',
      '/v1/asset?includePrivate=true',
      '/v1/setting/infoBanner',
    ]);
    expect(PREFLIGHTS.every((check) => typeof check.frontApi === 'boolean')).toBe(true);
    expect(preflightOf('/v1/fiat')).toBe(PREFLIGHTS[2]);
    expect(() => preflightOf('/v1/user')).toThrow('No preflight check is listed for /v1/user');
  });

  test('who answered is named by the header of front-api', () => {
    expect(answeredBy({})).toBe('the DFX API, forwarded (no x-front-api)');
    expect(answeredBy({ 'x-front-api': 'local' })).toBe('front-api (x-front-api: local)');
  });
});

test.describe('The content of the info banner (fixtures/master-data.ts)', () => {
  const BANNER = { id: 'bank-holiday', de: 'Hinweis', en: 'Notice', fr: 'Avis', it: 'Avviso' };
  const REASON =
    'GET /v1/setting/infoBanner: a banner without its fields, or an answer that is neither a banner nor empty';
  const read = (body: string): unknown => {
    try {
      return infoBannerOf(body);
    } catch (error) {
      return (error as Error).message;
    }
  };

  test('a banner with its texts and the empty answer are the two answers that pass', () => {
    expect(read(JSON.stringify(BANNER))).toEqual(BANNER);
    // A field the app does not use is no fault.
    expect(read(JSON.stringify({ ...BANNER, amount: 1 }))).toEqual({ ...BANNER, amount: 1 });
    // No banner: the DFX API answers 200 without a body.
    expect(read('')).toBeUndefined();
    expect(read(' \n')).toBeUndefined();
  });

  test('every other body fails, and the message names the missing fields', () => {
    for (const body of ['[]', 'null', '""', '0', 'true', 'not served', '{', '<html></html>', '{}']) {
      expect(read(body), body).toEqual(expect.stringContaining(REASON));
    }
    for (const name of Object.keys(BANNER)) {
      for (const value of [undefined, null, '', ' ', 1, ['x'], { en: 'x' }]) {
        const message = read(JSON.stringify({ ...BANNER, [name]: value }));
        expect(message, `${name}: ${JSON.stringify(value)}`).toEqual(expect.stringContaining(REASON));
        expect(message, name).toEqual(expect.stringContaining(`"${name}"`));
      }
    }
    // The error answer of an API is an object too, and no banner.
    expect(read(JSON.stringify({ statusCode: 503, message: 'not served' }))).toEqual(expect.stringContaining(REASON));
  });
});
