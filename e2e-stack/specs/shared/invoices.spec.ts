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

import type { Page } from '@playwright/test';
import { expect, featureSwitch, test } from '../fixtures/environment';
import { trackRequests, waitForNetworkQuiet } from '../fixtures/network-quiet';
import { normPath } from '../fixtures/routes';

/** The switch rootLoginRedirect of the app the run tests, read inside the case that follows it. */
function rootLoginRedirect(): boolean {
  return featureSwitch('rootLoginRedirect');
}

// waitForPublicPath of payment-links.spec.ts, copied: a spec of a real environment may import only the reviewed
// fixture modules (fixtures/test-environments.ts, ALLOWED_LOCAL_MODULES). Its wait for a quiet page is the one of
// fixtures/network-quiet.ts, with a limit that names the requests still open.

test.beforeEach(({ page }) => trackRequests(page));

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
