/**
 * Unit test of the wait for a quiet page of the shared spec files (fixtures/network-quiet.ts). It needs no stack, no
 * browser and no page: a stand-in page emits the request events and waits in real time, so it runs in the project
 * `coverage-gate` with the light checks (playwright.config.ts) as well as in a full run.
 *
 * Covered: a page whose requests ended becomes quiet; a request still open at the limit fails the wait, naming its
 * method, its address without the query and how long it has waited; a page whose requests keep starting fails it too;
 * a failed request ends like a finished one; the long polls of a pending payment are not waited for; and a page whose
 * requests are not tracked is refused at once. The request guard's report (requestEndedByGuard): a request the guard
 * ended is not open although the browser never reports its end; a request nobody ended still fails the wait and is the
 * only one named; the browser's later report is a change of its own; and a report of a request nobody follows changes
 * nothing.
 */

import { EventEmitter } from 'events';
import { expect, test, type Request } from '@playwright/test';
import {
  QUIET_LIMIT_MS,
  requestEndedByGuard,
  trackRequests,
  waitForNetworkQuiet,
  type QuietPage,
} from './fixtures/network-quiet';

const LIMIT_MS = 1000;

class StandInPage extends EventEmitter {
  loadStates: string[] = [];

  async waitForLoadState(state: string): Promise<void> {
    this.loadStates.push(state);
  }

  async waitForTimeout(ms: number): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve, ms));
  }

  quiet(): QuietPage {
    return this as unknown as QuietPage;
  }
}

const request = (method: string, url: string): Request => ({ method: () => method, url: () => url }) as Request;

function tracked(): StandInPage {
  const page = new StandInPage();
  trackRequests(page.quiet());
  return page;
}

test.describe('waitForNetworkQuiet (fixtures/network-quiet.ts)', () => {
  test('the shared files wait 20 s', () => {
    expect(QUIET_LIMIT_MS).toBe(20000);
  });

  test('a page whose requests ended becomes quiet after 500 ms without a change', async () => {
    const page = tracked();
    const picture = request('GET', 'https://app.example.test/images/wallets/picture.svg');
    page.emit('request', picture);
    setTimeout(() => page.emit('requestfinished', picture), 200);
    const start = Date.now();
    await waitForNetworkQuiet(page.quiet(), LIMIT_MS);
    expect(Date.now() - start).toBeGreaterThanOrEqual(700);
    expect(page.loadStates).toEqual(['load']);
  });

  test('a failed request ends like a finished one', async () => {
    const page = tracked();
    const chunk = request('GET', 'https://app.example.test/static/js/chunk.js');
    page.emit('request', chunk);
    page.emit('requestfailed', chunk);
    await waitForNetworkQuiet(page.quiet(), LIMIT_MS);
  });

  test('a request still open at the limit fails the wait, named without its query and with its waiting time', async () => {
    const page = tracked();
    const picture = request('GET', 'https://app.example.test/images/wallets/picture.svg?v=1');
    const ended = request('GET', 'https://api.example.test/v1/read');
    page.emit('request', picture);
    page.emit('request', ended);
    page.emit('requestfinished', ended);
    const start = Date.now();
    const error = await waitForNetworkQuiet(page.quiet(), LIMIT_MS).then(
      () => undefined,
      (failure: Error) => failure,
    );
    const waited = Date.now() - start;
    // Not before its limit; no upper bound: no test judges how long work took (CONTRIBUTING.md, "Heavy tests and
    // response times").
    expect(waited).toBeGreaterThanOrEqual(LIMIT_MS);
    expect(error?.message).toMatch(
      new RegExp(
        `^The page did not become quiet within ${LIMIT_MS} ms: still open ` +
          'GET https://app\\.example\\.test/images/wallets/picture\\.svg \\(no answer after (\\d+) ms\\)$',
      ),
    );
    const named = Number(/no answer after (\d+) ms/.exec(error?.message ?? '')?.[1]);
    expect(named).toBeGreaterThanOrEqual(LIMIT_MS);
  });

  test('a page whose requests keep starting fails the wait at the limit', async () => {
    const page = tracked();
    let n = 0;
    const timer = setInterval(() => {
      const next = request('GET', `https://api.example.test/v1/read/${(n += 1)}`);
      page.emit('request', next);
      page.emit('requestfinished', next);
    }, 100);
    try {
      await expect(waitForNetworkQuiet(page.quiet(), LIMIT_MS)).rejects.toThrow(
        `The page did not become quiet within ${LIMIT_MS} ms: no request open, but new ones kept starting`,
      );
    } finally {
      clearInterval(timer);
    }
  });

  test('the long polls of a pending payment are not waited for', async () => {
    const page = tracked();
    // Written out, not taken from LONG_POLLS: a path dropped there turns this test red instead of shrinking it.
    page.emit('request', request('GET', 'https://api.example.test/v1/lnurlp/wait/42'));
    page.emit('request', request('GET', 'https://api.example.test/v1/paymentLink/payment/wait?id=42'));
    await waitForNetworkQuiet(page.quiet(), LIMIT_MS);
  });

  test('a request the guard ended is not open, also when the browser never reports its end', async () => {
    const page = tracked();
    const picture = request('GET', 'https://app.example.test/images/wallets/picture.svg');
    page.emit('request', picture);
    // The guard handed its answer over; neither `requestfinished` nor `requestfailed` ever comes for this request.
    setTimeout(() => requestEndedByGuard(picture), 200);
    const start = Date.now();
    await waitForNetworkQuiet(page.quiet(), LIMIT_MS);
    // Quiet 500 ms after the guard's report, not at once.
    expect(Date.now() - start).toBeGreaterThanOrEqual(700);
  });

  test('a request without an answer still fails the wait and is named, beside one the guard ended', async () => {
    const page = tracked();
    const answered = request('GET', 'https://app.example.test/images/wallets/answered.svg');
    const unanswered = request('GET', 'https://api.example.test/v1/unanswered?page=1');
    page.emit('request', answered);
    page.emit('request', unanswered);
    requestEndedByGuard(answered);
    const start = Date.now();
    const error = await waitForNetworkQuiet(page.quiet(), LIMIT_MS).then(
      () => undefined,
      (failure: Error) => failure,
    );
    expect(Date.now() - start).toBeGreaterThanOrEqual(LIMIT_MS);
    // Only the request nobody ended is named: the time that passed ended none.
    expect(error?.message).toMatch(
      new RegExp(
        `^The page did not become quiet within ${LIMIT_MS} ms: still open ` +
          'GET https://api\\.example\\.test/v1/unanswered \\(no answer after (\\d+) ms\\)$',
      ),
    );
  });

  test("the browser's report after the guard's is a change too: quiet 500 ms after the later one", async () => {
    const page = tracked();
    const picture = request('GET', 'https://app.example.test/images/wallets/picture.svg');
    page.emit('request', picture);
    requestEndedByGuard(picture);
    setTimeout(() => page.emit('requestfinished', picture), 300);
    const start = Date.now();
    await waitForNetworkQuiet(page.quiet(), LIMIT_MS);
    expect(Date.now() - start).toBeGreaterThanOrEqual(800);
  });

  test("the guard's report of a request nobody follows changes nothing", async () => {
    const page = tracked();
    // A long poll is not followed, a request of a page without tracking neither, and a second report finds none open.
    const poll = request('GET', 'https://api.example.test/v1/lnurlp/wait/42');
    const picture = request('GET', 'https://app.example.test/images/wallets/picture.svg');
    page.emit('request', poll);
    page.emit('request', picture);
    requestEndedByGuard(poll);
    requestEndedByGuard(request('GET', 'https://app.example.test/never-announced'));
    requestEndedByGuard(picture);
    requestEndedByGuard(picture);
    await waitForNetworkQuiet(page.quiet(), LIMIT_MS);
  });

  test('a page whose requests are not tracked is refused at once', async () => {
    await expect(waitForNetworkQuiet(new StandInPage().quiet(), LIMIT_MS)).rejects.toThrow(
      'waitForNetworkQuiet: the requests of this page are not tracked (trackRequests)',
    );
  });
});
