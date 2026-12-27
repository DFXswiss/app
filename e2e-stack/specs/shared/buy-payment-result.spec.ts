/**
 * The result pages of a card payment for a visitor without a session: /buy/success without a payment ID goes through
 * the root, and /buy/failure, open to anyone, explains the failure and Retry leads back to /buy (without a session the
 * address guard of /buy then sends /login). Moved unchanged from buy.spec.ts.
 *
 * Neither page asks the API for anything here: /buy/success reads a transaction only for a payment ID and otherwise
 * waits for the user, and Retry only navigates. The switch rootLoginRedirect is read from the switch set of the
 * environment the run tests (fixtures/environment.ts, featureSwitch): the switch set of the run in `ci`, as buy.spec.ts read it.
 *
 * A shared test (docs/test-environments.md, "Shared and ci-only spec files"): where it runs is the line of this file in
 * e2e-stack/test-environments.json.
 *
 * Owns no route: /buy/success and /buy/failure are claimed by buy.spec.ts (registry/buy.ts), whose other cases open
 * them with a session.
 *
 * What the test plants: nothing. No login, no database, no test data.
 */

import { expect, featureSwitch, test } from '../fixtures/environment';
import { trackRequests, waitForNetworkQuiet } from '../fixtures/network-quiet';
import { normPath } from '../fixtures/routes';

test.beforeEach(({ page }) => trackRequests(page));

// A test ends only when its page is quiet: a redirect test ends as soon as the address changed, while the page it
// arrived at (/login, /) may still load. In a run on dev, stg or prd a request the browser announced but the guard
// had not taken yet when the context closed counts as sent without the guard and fails the run
// (logUncheckedRequests, fixtures/environment.ts).
test.afterEach(({ page }) => waitForNetworkQuiet(page));

test.describe('Buy payment result', () => {
  test(
    '/buy/success: a logged-out user (no cko-payment-id) is sent through the root',
    {
      annotation: [
        { type: 'topic-group', description: 'Buy / Payment result' },
        { type: 'topic-label', description: 'Successful payment shows its result' },
      ],
    },
    async ({ page }) => {
      await page.goto('/buy/success');
      // The poll waits for the redirect itself.
      await expect
        .poll(() => normPath(new URL(page.url()).pathname), {
          message: 'logged-out /buy/success must go through the root (useAddressGuard when cko-payment-id is absent)',
          timeout: 15000,
        })
        .toBe(featureSwitch('rootLoginRedirect') ? '/login' : '/');
    },
  );

  test(
    '/buy/failure: renders for anyone and Retry navigates to /buy',
    {
      annotation: [
        { type: 'topic-group', description: 'Buy / Payment result' },
        { type: 'topic-label', description: 'Failed payment offers a retry' },
      ],
    },
    async ({ page }) => {
      // No guard — accessible without login.
      await page.goto('/buy/failure');
      // Ready when the page shows its result; the path is checked on that page.
      await expect(page.getByText('Failed!', { exact: true }).first()).toBeVisible();
      await expect.poll(() => normPath(new URL(page.url()).pathname)).toBe('/buy/failure');
      await expect(page.getByText('Your payment has failed. Please try again.')).toBeVisible();

      await page.getByRole('button', { name: 'Retry' }).click();
      // Retry navigates to /buy; without a session the address guard then sends /login.
      await expect.poll(() => normPath(new URL(page.url()).pathname), { timeout: 15000 }).not.toBe('/buy/failure');
      const path = normPath(new URL(page.url()).pathname);
      expect(['/buy', '/login']).toContain(path);
    },
  );
});
