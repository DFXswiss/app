/**
 * The sell pages for a visitor without a session: /sell sends the visitor to the sign-in, and /sell/info goes through
 * the root. Moved unchanged from sell-swap.spec.ts.
 *
 * Neither page asks the API for anything before the address guard leaves it: a quote needs a chosen asset and an
 * address, and /sell/info stops at its missing parameters. The switch rootLoginRedirect is read from the switch set of
 * the environment the run tests (fixtures/environment.ts, featureSwitch): test.json in `ci`, as sell-swap.spec.ts read
 * it.
 *
 * A shared test (docs/test-environments.md, "Shared and ci-only spec files"): where it runs is the line of this file in
 * e2e-stack/test-environments.json.
 *
 * Owns no route: /sell and /sell/info are claimed by sell-swap.spec.ts (registry/sell-swap-misc.ts), whose other cases open them.
 *
 * What the test plants: nothing. No login, no database, no test data.
 */

import { expect, featureSwitch, test } from '../fixtures/environment';
import { normPath } from '../fixtures/routes';

test.describe('Sell pages without a session', () => {
  test(
    'unauthenticated /sell redirects to /login',
    {
      annotation: [
        { type: 'topic-group', description: 'Sell / Signed out' },
        { type: 'topic-label', description: 'Sell page opens' },
      ],
    },
    async ({ page }) => {
      await page.goto('/sell');
      await page.waitForLoadState('networkidle');
      await expect
        .poll(() => normPath(new URL(page.url()).pathname), {
          message: 'useAddressGuard(/login) must redirect unauthenticated /sell to /login',
          timeout: 15000,
        })
        .toBe('/login');
    },
  );

  test(
    'unauthenticated /sell/info follows rootLoginRedirect (useAddressGuard default /)',
    {
      annotation: [
        { type: 'topic-group', description: 'Sell / Signed out' },
        { type: 'topic-label', description: 'Sell information opens' },
      ],
    },
    async ({ page }) => {
      await page.goto('/sell/info');
      await page.waitForLoadState('networkidle');
      await expect
        .poll(() => normPath(new URL(page.url()).pathname), {
          message: 'useAddressGuard() must send unauthenticated /sell/info through the root',
          timeout: 15000,
        })
        .toBe(featureSwitch('rootLoginRedirect') ? '/login' : '/');
    },
  );
});
