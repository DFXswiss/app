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

import type { Page, Request } from '@playwright/test';
import { expect, featureSwitch, test } from '../fixtures/environment';
import { normPath } from '../fixtures/routes';

// The request tracking and waitForNetworkQuiet of payment-links.spec.ts, copied: a spec of a real environment may import
// only the reviewed fixture modules (fixtures/test-environments.ts, ALLOWED_LOCAL_MODULES). Here waitForNetworkQuiet
// has a limit and names the requests still open.

/**
 * The long polls of a pending payment: the API holds each up to 60 s until the payment changes
 * (`/lnurlp/wait/` of src/contexts/payment-link.context.tsx, `paymentLink/payment/wait` of
 * src/contexts/payment-link-pos.context.tsx), and the app asks again at once. While a payment is
 * pending one of them is always open, so `networkidle` never comes before the API ends it.
 */
const LONG_POLLS = ['/lnurlp/wait/', '/paymentLink/payment/wait'];

interface PageRequests {
  /** The open requests, each with the time it started. */
  open: Map<Request, number>;
  /** When the last of these requests started or ended. */
  lastChange: number;
}

const pageRequests = new WeakMap<Page, PageRequests>();

/** Follows the requests of the page from its first one on, apart from the long polls. */
function trackRequests(page: Page): void {
  const requests: PageRequests = { open: new Map(), lastChange: Date.now() };
  const isLongPoll = (request: Request) => LONG_POLLS.some((path) => request.url().includes(path));
  page.on('request', (request) => {
    if (isLongPoll(request)) return;
    requests.open.set(request, Date.now());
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

/** How long a page may take to become quiet before the test fails, naming what is still open. */
const QUIET_LIMIT_MS = 20000;

/**
 * `networkidle` without the long polls, and with a limit: the page has loaded, and for 500 ms no other request was
 * open, started or ended. A page that is not quiet within QUIET_LIMIT_MS fails the test with each request still open,
 * its address without the query and how long it has waited; Playwright's own networkidle has no limit and names none.
 */
async function waitForNetworkQuiet(page: Page): Promise<void> {
  const requests = pageRequests.get(page);
  if (!requests) throw new Error('waitForNetworkQuiet: the requests of this page are not tracked (trackRequests)');

  const end = Date.now() + QUIET_LIMIT_MS;
  await page.waitForLoadState('load', { timeout: QUIET_LIMIT_MS });
  while (requests.open.size > 0 || Date.now() - requests.lastChange < 500) {
    if (Date.now() > end) {
      const now = Date.now();
      const open = [...requests.open].map(([request, start]) => {
        const url = new URL(request.url());
        return `${request.method()} ${url.origin}${url.pathname} (no answer after ${now - start} ms)`;
      });
      throw new Error(
        `The page did not become quiet within ${QUIET_LIMIT_MS} ms: ${
          open.length > 0 ? `still open ${open.join(', ')}` : 'no request open, but new ones kept starting'
        }`,
      );
    }
    await page.waitForTimeout(100);
  }
}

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
