/**
 * Stand-in check (fixtures/environment-stand-in.ts), never a spec of an environment: the stand-in app in the browser.
 * Its page reads, reads slowly, follows an allowed redirect, and tries a write, another host, a redirect out of the
 * list, a service worker and a WebSocket. The spec cannot switch the guard off. The run fails on the blocked ones.
 */

import { expect, test } from '../fixtures/environment';

test('the browser under the guard', async ({ page, context }) => {
  expect(() => page.route('**/*', (route) => route.continue())).toThrow(/not allowed in a run on stand-in/);
  expect(() => context.unrouteAll()).toThrow(/not allowed in a run on stand-in/);
  expect(() => context.newCDPSession(page)).toThrow(/not allowed in a run on stand-in/);

  await page.goto('/');
  await expect(page.locator('#state')).not.toHaveText('loading', { timeout: 20000 });
  const state = JSON.parse(await page.locator('#state').innerText()) as Record<string, unknown>;
  expect(state).toEqual({
    read: 200,
    slow: 200,
    write: 'blocked',
    outside: 'blocked',
    worker: 'refused',
    socket: 'closed',
  });
  expect(context.serviceWorkers()).toEqual([]);
});
