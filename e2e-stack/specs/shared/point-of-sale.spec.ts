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

import type { Page, Request } from '@playwright/test';
import { expect, test } from '../fixtures/environment';
import { normPath } from '../fixtures/routes';

// The request tracking and waitForNetworkQuiet of payment-links.spec.ts, copied unchanged: a spec of a real environment
// may import only the reviewed fixture modules (fixtures/test-environments.ts, ALLOWED_LOCAL_MODULES).

/**
 * The long polls of a pending payment: the API holds each up to 60 s until the payment changes
 * (`/lnurlp/wait/` of src/contexts/payment-link.context.tsx, `paymentLink/payment/wait` of
 * src/contexts/payment-link-pos.context.tsx), and the app asks again at once. While a payment is
 * pending one of them is always open, so `networkidle` never comes before the API ends it.
 */
const LONG_POLLS = ['/lnurlp/wait/', '/paymentLink/payment/wait'];

interface PageRequests {
  open: Set<Request>;
  /** When the last of these requests started or ended. */
  lastChange: number;
}

const pageRequests = new WeakMap<Page, PageRequests>();

/** Follows the requests of the page from its first one on, apart from the long polls. */
function trackRequests(page: Page): void {
  const requests: PageRequests = { open: new Set(), lastChange: Date.now() };
  const isLongPoll = (request: Request) => LONG_POLLS.some((path) => request.url().includes(path));
  page.on('request', (request) => {
    if (isLongPoll(request)) return;
    requests.open.add(request);
    requests.lastChange = Date.now();
  });
  const settle = (request: Request) => {
    if (requests.open.delete(request)) requests.lastChange = Date.now();
  };
  page.on('requestfinished', settle);
  page.on('requestfailed', settle);
  pageRequests.set(page, requests);
}

test.beforeEach(({ page }) => trackRequests(page));

/**
 * `networkidle` without the long polls: the page has loaded, and for 500 ms no other request was
 * open, started or ended. A page this file did not track waits for `networkidle` itself.
 */
async function waitForNetworkQuiet(page: Page): Promise<void> {
  const requests = pageRequests.get(page);
  if (!requests) return page.waitForLoadState('networkidle');

  await page.waitForLoadState('load');
  while (requests.open.size > 0 || Date.now() - requests.lastChange < 500) {
    await page.waitForTimeout(100);
  }
}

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
      await page.waitForLoadState('networkidle');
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
