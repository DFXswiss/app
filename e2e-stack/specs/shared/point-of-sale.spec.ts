/**
 * The point of sale page without a link: /pl/pos without `lightning` never shows point of sale content and stays on its
 * address. Moved unchanged from payment-links.spec.ts.
 *
 * Without a link the page asks the API for nothing: the init effect of PaymentLinkPosContext returns at once, and the
 * page shows no error. (A link to a foreign host stays in payment-links.spec.ts, ci only: the page shows "Invalid
 * payment link" with ErrorHint, which reports it to the API, a write.)
 *
 * A shared test (docs/test-environments.md, "Shared and ci-only spec files"): where it runs is the line of this file in
 * e2e-stack/test-environments.json.
 *
 * Owns no route: /pl/pos is claimed by payment-links.spec.ts (registry/), whose other cases open it with a link.
 *
 * What the test plants: nothing. No login, no database, no test data.
 */

import { expect, test } from '../fixtures/environment';
import { trackRequests, waitForNetworkQuiet } from '../fixtures/network-quiet';
import { normPath } from '../fixtures/routes';

test.beforeEach(({ page }) => trackRequests(page));

// A test ends only when its page is quiet: in a run on dev, stg or prd a request the browser announced but the guard
// had not taken yet when the context closed counts as sent without the guard and fails the run (logUncheckedRequests,
// fixtures/environment.ts).
test.afterEach(({ page }) => waitForNetworkQuiet(page));

test.describe('Point of sale without a link', () => {
  test(
    '/pl/pos: without lightning never renders POS content',
    {
      annotation: [
        { type: 'topic-group', description: 'Payments / Point of sale' },
        { type: 'topic-label', description: 'Point of sale without Lightning is explained' },
      ],
    },
    async ({ page }) => {
      await page.goto('/pl/pos');
      // The checks below prove an absence, so the page must have finished loading first: every request ended (with a
      // limit and the open requests named, waitForNetworkQuiet), not only the first content shown.
      await waitForNetworkQuiet(page);
      // Real "no link" behaviour: PaymentLinkPosContext's init effect returns immediately when
      // `!lightning`, so isLoading never clears and no POS content ever mounts -- stays stuck on
      // whatever the screen renders for `!payRequest || isLoading` (a loading placeholder with no
      // stable, implementation-independent selector). Assert the negative space instead: the
      // screen never reaches any authenticated/unauthenticated POS content, and never navigates
      // away.
      await expect(page.getByRole('button', { name: 'Authenticate', exact: true })).toHaveCount(0);
      await expect(page.getByText('Latest transactions', { exact: true })).toHaveCount(0);
      expect(normPath(new URL(page.url()).pathname)).toBe('/pl/pos');
    },
  );
});
