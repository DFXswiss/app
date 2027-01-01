/**
 * Stand-in check (environment-run.spec.ts), never a spec of an environment: a page sends the POST of the sign-in, which
 * the list of the run names. In a run that only reads the guard must refuse it all the same.
 */

import { expect, runEnvironment, test } from '../fixtures/environment';

test('a page that sends a write of the list', async ({ page }) => {
  await page.goto(`${runEnvironment().appUrl}/v1/read`);
  const answer = await page.evaluate(() =>
    fetch('/v1/auth/signIn', { method: 'POST', body: '{}' }).then(
      (response) => `answered ${response.status}`,
      () => 'no answer',
    ),
  );
  expect(answer).toBe(process.env.E2E_STAND_IN_EXPECTED_ANSWER);
});
