/**
 * The staff pages of bank transfers for a visitor without a session: /sepa, /sepa/manual and /blockchain/tx go through
 * the root. Moved unchanged from sepa-misc.spec.ts.
 *
 * The admin guard leaves each page before it asks the API for anything, and none shows an error. The switch
 * rootLoginRedirect is read from the switch set of the environment the run tests (fixtures/environment.ts,
 * featureSwitch): test.json in `ci`, as sepa-misc.spec.ts read it.
 *
 * A shared test (docs/test-environments.md, "Shared and ci-only spec files"): where it runs is the line of this file in
 * e2e-stack/test-environments.json.
 *
 * Owns no route: /sepa, /sepa/manual and /blockchain/tx are claimed by sepa-misc.spec.ts (registry/), whose other cases
 * open them with a staff session.
 *
 * What the test plants: nothing. No login, no database, no test data.
 */

import type { Page, Request } from '@playwright/test';
import { expect, featureSwitch, test } from '../fixtures/environment';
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

test.describe('Bank transfer pages without a session', () => {
  test(
    'unauthenticated /sepa, /sepa/manual, /blockchain/tx redirect away',
    {
      annotation: [
        { type: 'topic-group', description: 'Payments / Bank transfer' },
        { type: 'topic-label', description: 'Bank transfer pages open' },
      ],
    },
    async ({ page }) => {
      for (const target of ['/sepa', '/sepa/manual', '/blockchain/tx'] as const) {
        await page.goto(target);
        await page.waitForLoadState('networkidle');
        await expect
          .poll(() => normPath(new URL(page.url()).pathname), {
            message: `unauthenticated visit must go through the root from ${target}`,
            timeout: 15000,
          })
          .toBe(featureSwitch('rootLoginRedirect') ? '/login' : '/');
        // The next address, and the end of the test, only once the page it arrived at is quiet: in a run on dev, stg
        // or prd a request the browser announced but the guard had not taken yet when the page left or the context
        // closed counts as sent without the guard and fails the run (logUncheckedRequests, fixtures/environment.ts).
        await waitForNetworkQuiet(page);
      }
    },
  );
});
