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

import type { Page, Request } from '@playwright/test';
import { expect, test } from '../fixtures/environment';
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
