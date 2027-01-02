/**
 * Stand-in check (environment-run.spec.ts), never a spec of an environment: a page asks for an address that answers with a
 * redirect to a second server, which the list of the run names too. With the header E2E_STAND_IN_CREDENTIAL names the
 * guard must refuse the redirect; without it the redirect is followed.
 */

import { expect, runEnvironment, test } from '../fixtures/environment';

test('a page whose request is answered with a redirect', async ({ page }) => {
  const name = process.env.E2E_STAND_IN_CREDENTIAL ?? '';
  await page.goto(`${runEnvironment().appUrl}/v1/read`);
  const answer = await page.evaluate(
    (headers) =>
      fetch('/redirect-out', { headers }).then(
        (response) => response.text(),
        () => 'no answer',
      ),
    name === '' ? undefined : { [name]: process.env.E2E_STAND_IN_CREDENTIAL_VALUE ?? '' },
  );
  expect(answer).toBe(process.env.E2E_STAND_IN_EXPECTED_ANSWER);
});
