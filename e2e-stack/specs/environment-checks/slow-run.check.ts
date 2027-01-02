/**
 * Stand-in check (fixtures/environment-stand-in.ts), never a spec of an environment: a run that is too slow. The first
 * test passes, the page of the second one waits for /v1/trickle, whose answer never completes, and the third one is never
 * reached. Run with a short limit for the whole run (runLimitMs), which ends before the limits of the test and of the
 * guard's own client.
 */

import { expect, runEnvironment, test } from '../fixtures/environment';

test('a test that ends before the limit of the run', async ({ request }) => {
  expect((await request.get(`${runEnvironment().apiUrl}/v1/read`)).status()).toBe(200);
});

test('a test that is under way at the limit of the run', async ({ page }) => {
  await page.goto(`${runEnvironment().appUrl}/v1/read`);
  await page.evaluate(() => fetch('/v1/trickle').then((answer) => answer.text()));
});

test('a test that never starts', async ({ request }) => {
  await request.get(`${runEnvironment().apiUrl}/v1/reset`);
});
