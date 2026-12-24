/**
 * The sell page for a visitor without a session: /sell sends the visitor to the sign-in. Moved unchanged from
 * sell-swap.spec.ts.
 *
 * The page sends no write before the address guard leaves it: a quote needs a chosen asset and an address, and it shows
 * no error on mount. Its wallet helper reads the public WalletConnect wallet list (GET /v3/wallets, on the lists of
 * allowed-requests.json). (/sell/info stays in sell-swap.spec.ts, ci only: it shows an error on mount that ErrorHint
 * reports to the API, a write.)
 *
 * A shared test (docs/test-environments.md, "Shared and ci-only spec files"): where it runs is the line of this file in
 * e2e-stack/test-environments.json.
 *
 * Owns no route: /sell is claimed by sell-swap.spec.ts (registry/sell-swap-misc.ts), whose other cases open it.
 *
 * What the test plants: nothing. No login, no database, no test data.
 */

import { expect, test } from '../fixtures/environment';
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
});
