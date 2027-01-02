/**
 * Unit test of specs/fixtures/browser-preflight.ts, the check of a browser's own CORS preflight
 * (master-data-browser-preflight.spec.ts). It needs no stack, no browser and no network, so it runs in the project
 * `coverage-gate` with the light checks.
 *
 * The proof that the check turns red: it gets a network log as Chromium reports one for a page without a route (the
 * preflight went to the API and the GET followed) and passes, and the same log with one fault each and fails, with the
 * message of the assertion that catches it. The first fault is the one the check is for: the log of the same page
 * behind a route, where the test's browser driver answered the preflight and it never left the browser.
 *
 * The logs are built here, in the form measured on 2027-01-02 (fixtures/browser-preflight.ts): the events and their
 * order are those of Chromium, the addresses those of the test stack.
 *
 * Not proven here: that Chromium reports these events for a page of the app, which the run of the spec in the stack
 * shows with its control case, and that an API ever answers with one of these faults.
 */

import { expect, test } from '@playwright/test';
import {
  browserPreflightOf,
  expectBrowserPreflight,
  type NetworkEvent,
  type NetworkEventParams,
} from './fixtures/browser-preflight';

const RUN = { appUrl: 'http://frontend.e2e.test', apiUrl: 'http://localhost:3000' };
const LANGUAGES = { path: '/v1/language', frontApi: false };
const ADDRESS = 'http://localhost:3000/v1/language';
const GET = '100.2';
const PREFLIGHT = 'A1B2C3';

const CORS = {
  'Access-Control-Allow-Headers': 'authorization,content-type',
  'Access-Control-Allow-Methods': 'GET,HEAD,PUT,PATCH,POST,DELETE',
  'Access-Control-Allow-Origin': '*',
};

const event = (name: string, params: NetworkEventParams): NetworkEvent => ({ name: `Network.${name}`, params });

/** The events of the app's GET once its preflight is answered: it is sent, answered by the API and ends. */
const getAnswered = (status = 200): NetworkEvent[] => [
  event('requestWillBeSentExtraInfo', { requestId: GET, headers: { Authorization: '', Origin: RUN.appUrl } }),
  event('responseReceivedExtraInfo', { requestId: GET, statusCode: status, headers: CORS }),
  event('responseReceived', {
    requestId: GET,
    response: { status, remoteIPAddress: '127.0.0.1', remotePort: 3000 },
  }),
  event('loadingFinished', { requestId: GET }),
];

/** The log of a page without a route: the preflight leaves the browser, the API answers it, then the GET follows. */
function realLog(): NetworkEvent[] {
  return [
    event('requestWillBeSent', {
      requestId: PREFLIGHT,
      request: { method: 'OPTIONS', url: ADDRESS },
      initiator: { type: 'preflight', requestId: GET },
    }),
    event('requestWillBeSent', { requestId: GET, request: { method: 'GET', url: ADDRESS } }),
    event('requestWillBeSentExtraInfo', {
      requestId: PREFLIGHT,
      headers: {
        Accept: '*/*',
        'Access-Control-Request-Headers': 'authorization,content-type',
        'Access-Control-Request-Method': 'GET',
        Origin: RUN.appUrl,
        Referer: `${RUN.appUrl}/`,
      },
    }),
    event('responseReceivedExtraInfo', { requestId: PREFLIGHT, statusCode: 204, headers: CORS }),
    event('responseReceived', {
      requestId: PREFLIGHT,
      response: { status: 204, remoteIPAddress: '127.0.0.1', remotePort: 3000 },
    }),
    event('loadingFinished', { requestId: PREFLIGHT }),
    ...getAnswered(),
  ];
}

/**
 * The log of the same page behind a route: the preflight is in the log, answered with a 204 that allows everything,
 * but without the headers of a request that went over the network and without an address it was answered from.
 */
function routedLog(): NetworkEvent[] {
  return [
    event('requestWillBeSent', {
      requestId: PREFLIGHT,
      request: { method: 'OPTIONS', url: ADDRESS },
      initiator: { type: 'preflight', requestId: GET },
    }),
    event('requestWillBeSent', { requestId: GET, request: { method: 'GET', url: ADDRESS } }),
    event('responseReceived', {
      requestId: PREFLIGHT,
      response: { status: 204, remoteIPAddress: '', remotePort: 0 },
    }),
    event('loadingFinished', { requestId: PREFLIGHT }),
    ...getAnswered(),
  ];
}

/** `log` with the first event of `name` for `requestId` changed by `change`, or removed when it returns undefined. */
function changed(
  log: NetworkEvent[],
  name: string,
  requestId: string,
  change: (params: NetworkEventParams) => NetworkEventParams | undefined,
): NetworkEvent[] {
  const index = log.findIndex((entry) => entry.name === `Network.${name}` && entry.params.requestId === requestId);
  expect(index, `${name} of ${requestId} in the log`).toBeGreaterThanOrEqual(0);
  const params = change(log[index].params);
  return [...log.slice(0, index), ...(params === undefined ? [] : [event(name, params)]), ...log.slice(index + 1)];
}

function messageOf(log: NetworkEvent[], check = LANGUAGES): string {
  try {
    expectBrowserPreflight(log, check, RUN);
    return 'passed';
  } catch (error) {
    return (error as Error).message;
  }
}

test.describe("The check of a browser's own preflight", () => {
  test('a preflight that reached the API, with the GET answered after it, passes', () => {
    expect(messageOf(realLog())).toBe('passed');
    expect(expectBrowserPreflight(realLog(), LANGUAGES, RUN)).toEqual({
      status: 204,
      headers: {
        'access-control-allow-headers': 'authorization,content-type',
        'access-control-allow-methods': 'GET,HEAD,PUT,PATCH,POST,DELETE',
        'access-control-allow-origin': '*',
      },
    });
    // The address of the connection may be the IPv6 loopback, and the GET may carry a query.
    const ipv6 = changed(realLog(), 'responseReceived', PREFLIGHT, (params) => ({
      ...params,
      response: { status: 204, remoteIPAddress: '[::1]', remotePort: 3000 },
    }));
    expect(messageOf(ipv6)).toBe('passed');
    const withQuery = realLog().map((entry) =>
      entry.params.request === undefined
        ? entry
        : { ...entry, params: { ...entry.params, request: { ...entry.params.request, url: `${ADDRESS}?a=1` } } },
    );
    expect(messageOf(withQuery)).toBe('passed');
  });

  test('a preflight the browser driver answered behind a route fails: it never left the browser', () => {
    const seen = browserPreflightOf(routedLog(), RUN.apiUrl, LANGUAGES.path);
    // The browser needed the preflight and got an answer, so the page works; nothing of it went over the network.
    expect(seen.preflight).toBe(PREFLIGHT);
    expect(seen.sent).toBeUndefined();
    expect(seen.arrived).toBeUndefined();
    expect(seen.answer).toEqual({ address: '', port: 0, index: 2 });
    expect(seen.getAnswer?.status).toBe(200);
    expect(messageOf(routedLog())).toContain('OPTIONS /v1/language: the preflight left the browser');
  });

  test('a log without the GET, or without a preflight of that GET, fails', () => {
    expect(messageOf([])).toContain("GET /v1/language: the app's request in the network log of the browser");
    const otherPath = realLog().map((entry) =>
      entry.params.request === undefined
        ? entry
        : {
            ...entry,
            params: { ...entry.params, request: { ...entry.params.request, url: 'http://localhost:3000/v1/fiat' } },
          },
    );
    expect(messageOf(otherPath)).toContain("GET /v1/language: the app's request in the network log of the browser");
    const otherOrigin = realLog().map((entry) =>
      entry.params.request === undefined
        ? entry
        : {
            ...entry,
            params: { ...entry.params, request: { ...entry.params.request, url: 'http://localhost:3001/v1/language' } },
          },
    );
    expect(messageOf(otherOrigin)).toContain("GET /v1/language: the app's request in the network log of the browser");

    const reason = "OPTIONS /v1/language: a preflight of the app's GET in the network log of the browser";
    // No OPTIONS at all, an OPTIONS that is no preflight, and the preflight of another request.
    expect(messageOf(changed(realLog(), 'requestWillBeSent', PREFLIGHT, () => undefined))).toContain(reason);
    expect(
      messageOf(changed(realLog(), 'requestWillBeSent', PREFLIGHT, (params) => ({ ...params, initiator: undefined }))),
    ).toContain(reason);
    expect(
      messageOf(
        changed(realLog(), 'requestWillBeSent', PREFLIGHT, (params) => ({
          ...params,
          initiator: { type: 'preflight', requestId: '100.9' },
        })),
      ),
    ).toContain(reason);
  });

  test('a preflight from another origin, or one that asks for another method or other headers, fails', () => {
    const sent = (headers: Record<string, string>) =>
      messageOf(
        changed(realLog(), 'requestWillBeSentExtraInfo', PREFLIGHT, (params) => ({
          ...params,
          headers: { ...params.headers, ...headers },
        })),
      );
    expect(sent({ Origin: 'http://localhost:3001' })).toContain(
      'OPTIONS /v1/language: sent from the origin of the app',
    );
    expect(sent({ 'Access-Control-Request-Method': 'POST' })).toContain(
      "OPTIONS /v1/language: asks for the method of the app's request",
    );
    for (const asked of ['authorization', 'content-type', 'authorization,content-type,x-other', '']) {
      expect(sent({ 'Access-Control-Request-Headers': asked }), asked).toContain(
        "OPTIONS /v1/language: asks for the headers of the app's GET",
      );
    }
  });

  test('a preflight that was not answered over a connection to the API fails', () => {
    const reason = 'OPTIONS /v1/language: answered over a connection to the API';
    expect(messageOf(changed(realLog(), 'responseReceived', PREFLIGHT, () => undefined))).toContain(reason);
    expect(messageOf(changed(realLog(), 'responseReceivedExtraInfo', PREFLIGHT, () => undefined))).toContain(reason);
    for (const response of [
      { status: 204, remoteIPAddress: '', remotePort: 0 },
      { status: 204, remoteIPAddress: '127.0.0.1', remotePort: 3001 },
      { status: 204, remoteIPAddress: '', remotePort: 3000 },
    ]) {
      expect(
        messageOf(changed(realLog(), 'responseReceived', PREFLIGHT, (params) => ({ ...params, response }))),
        JSON.stringify(response),
      ).toContain(reason);
    }
  });

  test('an answer to the preflight that would not let a browser send the GET fails', () => {
    const arrived = (statusCode: number, headers: Record<string, string>) =>
      messageOf(
        changed(realLog(), 'responseReceivedExtraInfo', PREFLIGHT, (params) => ({ ...params, statusCode, headers })),
      );
    for (const status of [503, 404, 302]) {
      expect(arrived(status, CORS), String(status)).toContain(`OPTIONS /v1/language: an ok status, was ${status}`);
    }
    expect(arrived(204, { ...CORS, 'Access-Control-Allow-Origin': 'http://localhost:3001' })).toContain(
      'OPTIONS /v1/language: access-control-allow-origin allows the origin of the app',
    );
    expect(arrived(204, { ...CORS, 'Access-Control-Allow-Headers': 'content-type' })).toContain(
      "OPTIONS /v1/language: headers of the app's GET that access-control-allow-headers does not allow",
    );
    expect(arrived(204, { ...CORS, 'Access-Control-Allow-Methods': 'POST' })).toContain(
      'OPTIONS /v1/language: access-control-allow-methods names GET',
    );
  });

  test('a GET that did not succeed after its preflight fails', () => {
    const preflightOnly = realLog().slice(0, 6);
    expect(messageOf(preflightOnly)).toContain('GET /v1/language: answered over a connection to the API');
    expect(messageOf([...preflightOnly, ...getAnswered(503)])).toContain('GET /v1/language: status');
    expect(
      messageOf(
        changed(realLog(), 'responseReceived', GET, (params) => ({
          ...params,
          response: { status: 200, remoteIPAddress: '', remotePort: 0 },
        })),
      ),
    ).toContain('GET /v1/language: answered over a connection to the API');
    // The answer to the GET before the answer to its preflight: not the order of a preflight that was needed.
    const log = realLog();
    const early = [...log.slice(0, 2), ...getAnswered(), ...log.slice(2, 6)];
    expect(messageOf(early)).toContain('GET /v1/language: answered after its preflight');
    expect(messageOf(changed(realLog(), 'loadingFinished', GET, () => undefined))).toContain(
      'GET /v1/language: loaded to its end',
    );
  });

  test('a line that demands the answering process fails without its header, and passes with it', () => {
    const demanded = { ...LANGUAGES, frontApi: true };
    const answeredWith = (headers: Record<string, string>) =>
      messageOf(
        changed(realLog(), 'responseReceivedExtraInfo', PREFLIGHT, (params) => ({ ...params, headers })),
        demanded,
      );
    expect(messageOf(realLog(), demanded)).toContain('OPTIONS /v1/language: header x-front-api');
    expect(answeredWith({ ...CORS, 'X-Front-Api': 'hit' })).toContain('OPTIONS /v1/language: header x-front-api');
    expect(answeredWith({ ...CORS, 'X-Front-Api': 'local' })).toBe('passed');
    // Without the demand the header is neither needed nor in the way.
    expect(
      messageOf(
        changed(realLog(), 'responseReceivedExtraInfo', PREFLIGHT, (params) => ({
          ...params,
          headers: { ...CORS, 'x-front-api': 'local' },
        })),
      ),
    ).toBe('passed');
  });
});
