/**
 * The buy page for a visitor without a session: /buy sends the visitor to the sign-in. Moved unchanged from
 * buy.spec.ts.
 *
 * The page asks the API for nothing before the address guard leaves it: a quote needs a chosen asset and an address,
 * and it shows no error. (/buy/info and /buy/personal-iban stay in buy.spec.ts, ci only: they show an error on mount
 * that ErrorHint reports to the API, a write.)
 *
 * A shared test (docs/test-environments.md, "Shared and ci-only spec files"): where it runs is the line of this file in
 * e2e-stack/test-environments.json.
 *
 * Owns no route: /buy is claimed by buy.spec.ts (registry/buy.ts), whose other cases open it.
 *
 * What the test plants: nothing. No login, no database, no test data.
 */

import { expect, test } from '../fixtures/environment';
import { normPath } from '../fixtures/routes';

test.describe('Buy pages without a session', () => {
  test(
    '/buy: logged-out user is redirected to /login',
    {
      annotation: [
        { type: 'topic-group', description: 'Buy / Signed out' },
        { type: 'topic-label', description: 'Buy page opens' },
      ],
    },
    async ({ page }) => {
      await page.goto('/buy');
      await page.waitForLoadState('networkidle');
      await expect
        .poll(() => normPath(new URL(page.url()).pathname), {
          message: 'logged-out /buy must redirect to /login (useAddressGuard)',
          timeout: 15000,
        })
        .toBe('/login');
    },
  );
});
