/**
 * The links of the app's mails, opened without a valid code: a login link without its code, and an account merge link
 * with a code the API does not know. Moved unchanged from auth.spec.ts.
 *
 * The API's reads: GET /v1/auth/merge?code=… answers 404 for an unknown code and changes nothing (the preview of a merge
 * request, read-only). The login link with an unknown code stays in auth.spec.ts (ci only): the API answers it with a
 * redirect to its own frontend address, which a run against the local stand-in cannot follow.
 *
 * A shared test (docs/test-environments.md, "Shared and ci-only spec files"): where it runs is the line of this file in
 * e2e-stack/test-environments.json.
 *
 * Owns no route: /mail-login and /account-merge are claimed by auth.spec.ts (registry/auth-account.ts), whose other
 * cases open them.
 *
 * What the test plants: nothing. No login, no database, no test data.
 */

import { expect, test } from '../fixtures/environment';
import { trackRequests, waitForNetworkQuiet } from '../fixtures/network-quiet';
import { normPath } from '../fixtures/routes';

test.beforeEach(({ page }) => trackRequests(page));

// A test ends only when its page is quiet: a redirect test ends as soon as the address changed, while the page it
// arrived at (/login, /) may still load. In a run on dev, stg or prd a request the browser announced but the guard
// had not taken yet when the context closed counts as sent without the guard and fails the run
// (logUncheckedRequests, fixtures/environment.ts).
test.afterEach(({ page }) => waitForNetworkQuiet(page));

test.describe('Email links', () => {
  test(
    '/mail-login without otp redirects to /login',
    {
      annotation: [
        { type: 'topic-group', description: 'App / Email links' },
        { type: 'topic-label', description: 'Login link without a code is refused clearly' },
      ],
    },
    async ({ page }) => {
      await page.goto('/mail-login');

      // The poll waits for the redirect itself.
      await expect
        .poll(() => normPath(new URL(page.url()).pathname), {
          message: 'missing otp should redirect to /login',
          timeout: 15000,
        })
        .toBe('/login');
    },
  );

  test(
    '/account-merge garbage otp shows an invalid link without buttons',
    {
      annotation: [
        { type: 'topic-group', description: 'App / Email links' },
        { type: 'topic-label', description: 'Account merge link with a wrong code is refused' },
      ],
    },
    async ({ page }) => {
      await page.goto('/account-merge?otp=not-a-real-merge-code-0000');

      // The preview answers 404 for an unknown code; the page stays on /account-merge and ends there.
      await expect(page.getByText('Invalid link', { exact: true })).toBeVisible({ timeout: 20000 });
      await expect(page.getByText('Please check the link in your email.', { exact: true })).toBeVisible();
      expect(normPath(new URL(page.url()).pathname)).toBe('/account-merge');
      await expect(page.getByRole('button', { name: 'Add wallet address', exact: true })).toHaveCount(0);
      await expect(page.getByRole('button', { name: 'Reject wallet address', exact: true })).toHaveCount(0);
    },
  );
});
