/**
 * The sticker page for a visitor without a session: /stickers opens without a sign-in, a route name DFX does not know is
 * explained and shown as text (no markup, no resolved translation placeholders), and opened from a link the first Back
 * leads to the root. Moved unchanged from sepa-misc.spec.ts.
 *
 * The page reads only the public recipient lookup (GET /v1/paymentLink/recipient?id=<name>) once a route is entered,
 * which changes nothing; an unknown name is shown with UnknownRecipientHint, which reports nothing to the API. Its
 * ErrorHint is only for a failed sticker download, which no test asks for. The switch rootLoginRedirect is read from
 * the switch set of the environment the run tests (fixtures/environment.ts, featureSwitch): the switch set of the run in `ci`, as
 * sepa-misc.spec.ts read it.
 *
 * A shared test (docs/test-environments.md, "Shared and ci-only spec files"): where it runs is the line of this file in
 * e2e-stack/test-environments.json.
 *
 * Owns no route: /stickers is claimed by sepa-misc.spec.ts (registry/), whose other case opens it with a real route.
 *
 * What the test plants: nothing. No login, no database, no test data.
 */

import { expect, featureSwitch, test } from '../fixtures/environment';
import { trackRequests, waitForNetworkQuiet } from '../fixtures/network-quiet';
import { normPath } from '../fixtures/routes';

test.beforeEach(({ page }) => trackRequests(page));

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
      await expect(name).toHaveJSProperty('tagName', 'STRONG');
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
      await expect(name).toHaveJSProperty('tagName', 'STRONG');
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
