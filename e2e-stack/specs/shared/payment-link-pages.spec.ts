/**
 * The payment link pages for a visitor without a session or a link: /routes, /pl and /pl/assign send the visitor away,
 * /pl/result shows a status only from its query, and the old address /payment-link hands its query to /pl. Moved
 * unchanged from payment-links.spec.ts.
 *
 * None of these pages writes or shows an error here: /routes leaves through its address guard; /pl without a link,
 * /pl/assign without a pending payment request and /payment-link (through its redirect to /pl) read only the public
 * list of payment standards (GET /v1/paymentLink/standard, PaymentLinkProvider on mount) and, on /pl, the public list
 * of wallet apps (GET /v1/paymentLink/walletApp, usePaymentLinkWallets on mount), and navigate away; /pl/result reads
 * only its query. The
 * switch rootLoginRedirect is read from the switch set of the environment the run tests (fixtures/environment.ts,
 * featureSwitch): test.json in `ci`, as payment-links.spec.ts read it. (A link to a foreign host stays in
 * payment-links.spec.ts, ci only: the page shows "Invalid payment link" with ErrorHint, which reports it to the API, a
 * write.)
 *
 * A shared test (docs/test-environments.md, "Shared and ci-only spec files"): where it runs is the line of this file in
 * e2e-stack/test-environments.json.
 *
 * Owns /payment-link (registry/payment-links.ts): its only case is the one here, which ci runs as before. /routes, /pl,
 * /pl/assign and /pl/result stay claimed by payment-links.spec.ts, whose other cases open them.
 *
 * What the test plants: nothing. No login, no database, no test data.
 */

import type { Page, Request } from '@playwright/test';
import { expect, featureSwitch, test } from '../fixtures/environment';
import { normPath } from '../fixtures/routes';

const ROOT_LOGIN_REDIRECT = featureSwitch('rootLoginRedirect');

// The request tracking and waitForPublicPath of payment-links.spec.ts, copied unchanged: a spec of a real environment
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

// A test ends only when its page is quiet: the page it ends on may still load what it arrived at (the reads, script
// chunks and images of /login after a redirect). In a run on dev, stg or prd a request the browser announced but the
// guard had not taken yet when the context closed counts as sent without the guard and fails the run
// (logUncheckedRequests, fixtures/environment.ts).
test.afterEach(({ page }) => waitForNetworkQuiet(page));

/** Wait until the app has left a loading spinner (best-effort) and pathname is stable. */
async function waitForPublicPath(page: Page, expectedPath: string, timeout = 20000): Promise<void> {
  await waitForNetworkQuiet(page);
  const spinner = page.locator('[role="status"], .animate-spin').first();
  if ((await spinner.count()) > 0) {
    await spinner.waitFor({ state: 'detached', timeout: 15000 }).catch(() => {
      /* spinner may remain on purpose (e.g. /pl/pos without lightning) */
    });
  }
  await expect
    .poll(() => normPath(new URL(page.url()).pathname), {
      message: `expected pathname ${expectedPath}`,
      timeout,
    })
    .toBe(normPath(expectedPath));
}

test.describe('Payment link pages without a session', () => {
  test(
    '/routes: unauthenticated visit redirects to /login',
    {
      annotation: [
        { type: 'topic-group', description: 'Payments / Payment links' },
        { type: 'topic-label', description: 'Payment link pages open' },
      ],
    },
    async ({ page }) => {
      await page.goto('/routes');
      await page.waitForLoadState('networkidle');
      await expect
        .poll(() => normPath(new URL(page.url()).pathname), {
          message: 'logged-out /routes must redirect to /login (useAddressGuard)',
          timeout: 15000,
        })
        .toBe('/login');
    },
  );

  test(
    '/pl: missing params follow rootLoginRedirect for a signed-out visitor',
    {
      annotation: [
        { type: 'topic-group', description: 'Payments / Payment links' },
        { type: 'topic-label', description: 'Payment link without its details is explained' },
      ],
    },
    async ({ page }) => {
      await page.goto('/pl');
      await page.waitForLoadState('networkidle');
      if (ROOT_LOGIN_REDIRECT) {
        await expect
          .poll(() => normPath(new URL(page.url()).pathname), {
            message: 'PaymentLinkProvider without lightning/invoice/session should lead to /login',
            timeout: 15000,
          })
          .toBe('/login');
      } else {
        await expect
          .poll(() => normPath(new URL(page.url()).pathname), {
            message: 'PaymentLinkProvider without lightning/invoice/session should replace-navigate to /',
            timeout: 15000,
          })
          .toBe('/');
      }
    },
  );

  test(
    '/pl/assign: direct visit without a pending payRequest follows rootLoginRedirect',
    {
      annotation: [
        { type: 'topic-group', description: 'Payments / Payment links' },
        { type: 'topic-label', description: 'Assigning a payment link opens' },
      ],
    },
    async ({ page }) => {
      // PaymentLinkAssignScreen's own guard: `useEffect(() => { if (!payRequest) navigate('/'); ... })`
      // (src/screens/payment-link-assign.screen.tsx). Visiting the route directly, with no prior
      // fetchPayRequest call having populated PaymentLinkContext, is a real, reachable case (e.g. a
      // bookmarked or hand-typed /pl/assign URL) and exercises that guard without any backend state.
      await page.goto('/pl/assign');
      await page.waitForLoadState('networkidle');
      if (ROOT_LOGIN_REDIRECT) {
        await expect
          .poll(() => normPath(new URL(page.url()).pathname), {
            message: '/pl/assign with no payRequest in context should lead to /login',
            timeout: 15000,
          })
          .toBe('/login');
      } else {
        await expect
          .poll(() => normPath(new URL(page.url()).pathname), {
            message: '/pl/assign with no payRequest in context should redirect to /',
            timeout: 15000,
          })
          .toBe('/');
      }
    },
  );

  test(
    '/pl/result: Completed status shows COMPLETED tile; garbage/missing status shows no tile',
    {
      annotation: [
        { type: 'topic-group', description: 'Payments / Payment links' },
        { type: 'topic-label', description: 'Payment link result opens' },
      ],
    },
    async ({ page }) => {
      // Success path.
      await page.goto('/pl/result?status=Completed&lightning=dummy');
      await waitForPublicPath(page, '/pl/result');

      await expect(page.getByText('COMPLETED', { exact: true })).toBeVisible({ timeout: 10000 });
      await expect(page.getByRole('button', { name: 'Go back to the payment page', exact: true })).toBeVisible();
      // Screen-specific legal footer always present on this route.
      await expect(page.getByText(/By using this service, the outstanding claim/i)).toBeVisible();

      // No status: PaymentStatusTile renders nothing for undefined / PENDING.
      await page.goto('/pl/result');
      await waitForPublicPath(page, '/pl/result');
      await expect(page.getByText('COMPLETED', { exact: true })).toHaveCount(0);
      await expect(page.getByText('CANCELLED', { exact: true })).toHaveCount(0);
      await expect(page.getByText('EXPIRED', { exact: true })).toHaveCount(0);
      await expect(page.getByRole('button', { name: 'Go back to the payment page', exact: true })).toHaveCount(0);
      await expect(page.getByText(/By using this service, the outstanding claim/i)).toBeVisible();

      // Garbage status: no dedicated error UI — tile has no matching label entry.
      await page.goto('/pl/result?status=NotARealStatus');
      await waitForPublicPath(page, '/pl/result');
      await expect(page.getByText('COMPLETED', { exact: true })).toHaveCount(0);
      await expect(page.getByText('CANCELLED', { exact: true })).toHaveCount(0);
      await expect(page.getByText('EXPIRED', { exact: true })).toHaveCount(0);
      await expect(page.getByText(/By using this service, the outstanding claim/i)).toBeVisible();
    },
  );

  test(
    '/payment-link: loader redirects to /pl preserving query string',
    {
      annotation: [
        { type: 'topic-group', description: 'Payments / Payment links' },
        { type: 'topic-label', description: 'Old payment link address opens the payment' },
      ],
    },
    async ({ page }) => {
      // The App.tsx loader does redirect(`/pl${url.search}`). PaymentLinkProvider may then
      // immediately replace-navigate to `/` when the query is not a usable lightning/invoice
      // payload — so assert the loader hop itself rather than a long-lived final URL.
      const seen: string[] = [];
      page.on('framenavigated', (frame) => {
        if (frame === page.mainFrame()) {
          const u = new URL(frame.url());
          seen.push(`${normPath(u.pathname)}${u.search}`);
        }
      });

      await page.goto('/payment-link?foo=bar');
      await page.waitForLoadState('domcontentloaded');

      await expect
        .poll(() => seen.some((s) => s === '/pl?foo=bar' || (s.startsWith('/pl') && s.includes('foo=bar'))), {
          message: 'loader must visit /pl with the original query preserved',
          timeout: 15000,
        })
        .toBe(true);

      // Never remain on the legacy path.
      await expect
        .poll(() => normPath(new URL(page.url()).pathname), {
          message: 'must leave /payment-link after the loader redirect',
          timeout: 10000,
        })
        .not.toBe('/payment-link');
    },
  );
});
