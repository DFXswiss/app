/**
 * The sticker page for a visitor without a session: /stickers opens without a sign-in, a route name DFX does not know is
 * explained and shown as text (no markup, no resolved translation placeholders), and opened from a link the first Back
 * leads to the root. Moved unchanged from sepa-misc.spec.ts.
 *
 * The page reads only the public recipient lookup (GET /v1/paymentLink/recipient?id=<name>) once a route is entered,
 * which changes nothing; an unknown name is shown with UnknownRecipientHint, which reports nothing to the API. Its
 * ErrorHint is only for a failed sticker download, which no test asks for. The switch rootLoginRedirect is read from
 * the switch set of the environment the run tests (fixtures/environment.ts, featureSwitch): test.json in `ci`, as
 * sepa-misc.spec.ts read it.
 *
 * A shared test (docs/test-environments.md, "Shared and ci-only spec files"): where it runs is the line of this file in
 * e2e-stack/test-environments.json.
 *
 * Owns no route: /stickers is claimed by sepa-misc.spec.ts (registry/), whose other case opens it with a real route.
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

// A test ends only when its page is quiet: the page it ends on may still load what it arrived at (the recipient lookup,
// or /login after Back). In a run on dev, stg or prd a request the browser announced but the guard had not taken yet
// when the context closed counts as sent without the guard and fails the run (logUncheckedRequests,
// fixtures/environment.ts).
test.afterEach(({ page }) => waitForNetworkQuiet(page));

test.describe('Sticker page without a session', () => {
  test(
    '/stickers is reachable without authentication',
    {
      annotation: [
        { type: 'topic-group', description: 'Payments / Stickers' },
        { type: 'topic-label', description: 'Stickers page opens' },
      ],
    },
    async ({ page }) => {
      await page.goto('/stickers');

      // Ready when the page shows its heading; the path is checked on that page.
      await expect(page.getByText('Open CryptoPay Stickers', { exact: true }).first()).toBeVisible({
        timeout: 15000,
      });
      expect(normPath(new URL(page.url()).pathname)).toBe('/stickers');
      await expect(page.getByText('Route', { exact: true }).first()).toBeVisible();
      await expect(page.getByText('External IDs (comma separated)', { exact: true })).toBeVisible();
      await expect(page.getByText('Type', { exact: true }).first()).toBeVisible();
      await expect(page.getByText('Mode', { exact: true }).first()).toBeVisible();
      await expect(page.getByRole('button', { name: 'Download' })).toBeVisible();
      await expect(page.getByRole('button', { name: 'Download' })).toBeDisabled();
    },
  );

  test(
    '/stickers invalid route shows recipient-not-recognized error',
    {
      annotation: [
        { type: 'topic-group', description: 'Payments / Stickers' },
        { type: 'topic-label', description: 'Unknown sticker route is explained' },
      ],
    },
    async ({ page }) => {
      await page.goto('/stickers');

      // Route input: autocomplete="route" becomes HTML name="route". Ready when it shows.
      const routeInput = page.locator('input[name="route"]');
      await expect(routeInput).toBeVisible({ timeout: 15000 });
      await routeInput.fill('e2e-unknown-route-does-not-exist');
      await routeInput.blur();

      // Debounced validation (~500ms) → errorRecipient text with the unknown name.
      await expect(page.getByText(/DFX does not recognize a recipient with the name/i)).toBeVisible({ timeout: 15000 });
      await expect(page.getByText('e2e-unknown-route-does-not-exist')).toBeVisible();
      await expect(page.getByRole('button', { name: 'Download' })).toBeDisabled();
    },
  );

  // A shared /stickers?route=… link puts the route into the hint. Tags in it must stay text.
  test(
    '/stickers unknown route with markup from the link is shown as text',
    {
      annotation: [
        { type: 'topic-group', description: 'Payments / Stickers' },
        { type: 'topic-label', description: 'Unknown route name is shown as plain text' },
      ],
    },
    async ({ page }) => {
      const route = '<link>Pay here</link> <strong>now</strong>';
      await page.goto(`/stickers?route=${encodeURIComponent(route)}`);

      await expect(page.getByText(/DFX does not recognize a recipient with the name/i)).toBeVisible({ timeout: 20000 });
      const name = page.getByText(route, { exact: true });
      await expect(name).toBeVisible();
      expect(await name.evaluate((element) => element.tagName)).toBe('STRONG');
      await expect(page.getByRole('link', { name: 'Pay here' })).toHaveCount(0);
    },
  );

  // i18next placeholders and nesting in the route must not be resolved by the hint's translation.
  test(
    '/stickers unknown route with i18next placeholders from the link is shown verbatim',
    {
      annotation: [
        { type: 'topic-group', description: 'Payments / Stickers' },
        { type: 'topic-label', description: 'Unknown route placeholders are shown verbatim' },
      ],
    },
    async ({ page }) => {
      const route = '{{supportLink}} $t(general/errors.invoice)';
      await page.goto(`/stickers?route=${encodeURIComponent(route)}`);

      await expect(page.getByText(/DFX does not recognize a recipient with the name/i)).toBeVisible({ timeout: 20000 });
      const name = page.getByText(route, { exact: true });
      await expect(name).toBeVisible();
      expect(await name.evaluate((element) => element.tagName)).toBe('STRONG');
    },
  );

  // The page clears ?route=… from its URL by a replace: a push left a second /stickers entry, so the first Back stayed
  // on the page (navigation rule, CONTRIBUTING.md "Navigation: the way back"). The first Back leads to the root, which
  // follows rootLoginRedirect: signed out, it goes on to /login, or stays at `/` when the switch is off.
  test(
    '/stickers?route=…: opened directly, the first Back leads to the root',
    {
      annotation: [
        { type: 'topic-group', description: 'Payments / Stickers' },
        { type: 'topic-label', description: 'Opened from a link, Back leads to the root' },
      ],
    },
    async ({ page }) => {
      await page.goto('/stickers?route=e2e-unknown-route-does-not-exist');
      await expect.poll(() => normPath(new URL(page.url()).pathname), { timeout: 20000 }).toBe('/stickers');
      await expect.poll(() => new URL(page.url()).search, { timeout: 20000 }).toBe('');

      await page.getByRole('button', { name: 'Back' }).first().click();
      await expect
        .poll(() => normPath(new URL(page.url()).pathname), { timeout: 20000 })
        .toBe(featureSwitch('rootLoginRedirect') ? '/login' : '/');
    },
  );
});
