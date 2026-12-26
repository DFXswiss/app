/**
 * The invoice page for a visitor without a session: a recipient name from a shared /invoice?recipient=… link that DFX
 * does not know is shown as text (no markup, no resolved translation placeholders), and opened directly the first Back
 * leads to the root. Moved unchanged from payment-links.spec.ts.
 *
 * The page reads only the public recipient lookup (GET /v1/paymentLink/recipient?id=<name>), which changes nothing; an
 * unknown name is shown with UnknownRecipientHint, which reports nothing to the API. Without a recipient it asks the API
 * for nothing. The switch rootLoginRedirect is read from the switch set of the environment the run tests
 * (fixtures/environment.ts, featureSwitch): the switch set of the run in `ci`, as payment-links.spec.ts read it.
 *
 * A shared test (docs/test-environments.md, "Shared and ci-only spec files"): where it runs is the line of this file in
 * e2e-stack/test-environments.json.
 *
 * Owns no route: /invoice is claimed by payment-links.spec.ts (registry/), whose other cases open it with a session.
 *
 * What the test plants: nothing. No login, no database, no test data.
 */

import type { Page, Request } from '@playwright/test';
import { expect, featureSwitch, test } from '../fixtures/environment';
import { normPath } from '../fixtures/routes';

/** The switch rootLoginRedirect of the app the run tests, read inside the case that follows it. */
function rootLoginRedirect(): boolean {
  return featureSwitch('rootLoginRedirect');
}

// The request tracking and waitForPublicPath of payment-links.spec.ts, copied: a spec of a real environment may import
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

// A test ends only when its page is quiet: the page it ends on may still load what it arrived at (reads, script chunks
// and images). In a run on dev, stg or prd a request the browser announced but the guard had not taken yet when the
// context closed counts as sent without the guard and fails the run (logUncheckedRequests, fixtures/environment.ts).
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

test.describe('Invoice page without a session', () => {
  // A shared /invoice?recipient=… link puts the name into the hint. Tags in it must stay text: no
  // link, no bold text of the attacker's choosing.
  test(
    '/invoice: an unknown recipient with markup from the link is shown as text',
    {
      annotation: [
        { type: 'topic-group', description: 'Payments / Invoices' },
        { type: 'topic-label', description: 'Unknown recipient name is shown as plain text' },
      ],
    },
    async ({ page }) => {
      const recipient = '<link>Pay here</link> <strong>now</strong>';
      await page.goto(`/invoice?recipient=${encodeURIComponent(recipient)}`);

      await expect(page.getByText(/DFX does not recognize a recipient with the name/i)).toBeVisible({ timeout: 20000 });
      const name = page.getByText(recipient, { exact: true });
      await expect(name).toBeVisible();
      await expect(name).toHaveJSProperty('tagName', 'STRONG');
      await expect(page.getByRole('link', { name: 'Pay here' })).toHaveCount(0);
    },
  );

  // i18next placeholders and nesting in the recipient must not be resolved by the hint's translation.
  test(
    '/invoice: an unknown recipient with i18next placeholders from the link is shown verbatim',
    {
      annotation: [
        { type: 'topic-group', description: 'Payments / Invoices' },
        { type: 'topic-label', description: 'Unknown recipient placeholders are shown verbatim' },
      ],
    },
    async ({ page }) => {
      const recipient = '{{supportLink}} $t(general/errors.invoice)';
      await page.goto(`/invoice?recipient=${encodeURIComponent(recipient)}`);

      await expect(page.getByText(/DFX does not recognize a recipient with the name/i)).toBeVisible({ timeout: 20000 });
      const name = page.getByText(recipient, { exact: true });
      await expect(name).toBeVisible();
      await expect(name).toHaveJSProperty('tagName', 'STRONG');
    },
  );

  // The way back at the top left (CONTRIBUTING.md, "Navigation: the way back"): /invoice clears its URL parameters when
  // it opens and must replace its history entry, so the first click on Back leaves the page. With no page before it,
  // Back leads to the root, which follows rootLoginRedirect: signed out, it goes on to /login, or stays at `/` when the
  // switch is off (as the /stickers case of sepa-misc.spec.ts).
  test(
    '/invoice: opened directly, with or without a recipient, the first Back leads to the root',
    {
      annotation: [
        { type: 'topic-group', description: 'Payments / Invoices' },
        { type: 'topic-label', description: 'Invoice page opens' },
      ],
    },
    async ({ page }) => {
      for (const path of ['/invoice', `/invoice?recipient=${encodeURIComponent('unknown-recipient')}`]) {
        await page.goto(path);
        await waitForPublicPath(page, '/invoice');
        await page.getByRole('button', { name: 'Back' }).click();
        await waitForPublicPath(page, rootLoginRedirect() ? '/login' : '/');
      }
    },
  );
});
