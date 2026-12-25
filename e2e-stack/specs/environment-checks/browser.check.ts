/**
 * Stand-in check (fixtures/environment-stand-in.ts), never a spec of an environment: the stand-in app in the browser.
 * Its page reads, reads slowly, follows two allowed redirects and a chain of ten, throws a page error, and tries a
 * write, an error report of the app (POST /v1/log/clientError), another host, a redirect out of the list (in its first and in its second hop), an eleventh redirect, a service
 * worker and a WebSocket. The spec cannot switch the guard off,
 * also not through a member named in brackets, the worker's browser or another browser. The run fails on the blocked
 * ones.
 */

import { expect, test } from '../fixtures/environment';

const OFF = /not allowed in a run on stand-in/;

test('the browser under the guard', async ({ page, context, browser, playwright }) => {
  expect(() => page.route('**/*', (route) => route.continue())).toThrow(OFF);
  expect(() => context.unrouteAll()).toThrow(OFF);
  expect(() => context.newCDPSession(page)).toThrow(OFF);
  const named = context as unknown as Record<string, (...args: unknown[]) => unknown>;
  expect(() => named['newCDPSession'](page)).toThrow(OFF);
  expect(() => browser.newPage()).toThrow(OFF);
  expect(() => playwright.chromium.connectOverCDP('http://127.0.0.1:1')).toThrow(OFF);
  await expect(browser.newContext({ serviceWorkers: 'allow' })).rejects.toThrow(OFF);

  await page.goto('/');
  await expect(page.locator('#state')).not.toHaveText('loading', { timeout: 20000 });
  const state = JSON.parse(await page.locator('#state').innerText()) as Record<string, unknown>;
  expect(state).toEqual({
    read: 200,
    slow: 200,
    ten: 200,
    eleven: 'blocked',
    write: 'blocked',
    report: 'blocked',
    outside: 'blocked',
    worker: 'refused',
    socket: 'closed',
  });
  expect(context.serviceWorkers()).toEqual([]);

  // A second context of the worker's browser is guarded too: its request to the outside server is blocked.
  const second = await browser.newContext();
  const other = await second.newPage();
  await expect(other.goto(`${process.env.E2E_STAND_IN_OUTSIDE_URL}/second-context`)).rejects.toThrow();
  await second.close();
});
