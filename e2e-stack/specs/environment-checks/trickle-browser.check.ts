/**
 * Stand-in check (fixtures/environment-stand-in.ts), never a spec of an environment: the page reads /v1/trickle, whose
 * answer never completes (one byte every 100 ms, so the connection is never idle). Run with a short limit of the
 * guard's own client (requestLimitMs), the guard ends the request at that limit and aborts it in the browser, so the
 * page's fetch fails instead of waiting until the test times out.
 */

import { expect, runEnvironment, test } from '../fixtures/environment';

test('a page read whose answer keeps trickling', async ({ page }) => {
  await page.goto(`${runEnvironment().appUrl}/v1/read`);
  const result = await page.evaluate(() =>
    fetch('/v1/trickle').then(
      (answer) => answer.text().then(() => 'answered'),
      (error: Error) => `failed: ${error.message}`,
    ),
  );
  expect(result).toMatch(/^failed: /);
});
