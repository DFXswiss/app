/**
 * The buy pages for a visitor without a session: /buy, /buy/info and /buy/personal-iban send the visitor to the
 * sign-in, directly or through the root. Moved unchanged from buy.spec.ts.
 *
 * None of these pages asks the API for anything before the address guard leaves it: /buy quotes only for a chosen asset
 * and address, and /buy/info and /buy/personal-iban stop at their missing parameters. The switch rootLoginRedirect is
 * read from the switch set of the environment the run tests (fixtures/environment.ts, featureSwitch): test.json in
 * `ci`, as buy.spec.ts read it.
 *
 * A shared test (docs/test-environments.md, "Shared and ci-only spec files"): where it runs is the line of this file in
 * e2e-stack/test-environments.json.
 *
 * Owns no route: the /buy pages are claimed by buy.spec.ts (registry/buy.ts), whose other cases open them.
 *
 * What the test plants: nothing. No login, no database, no test data.
 */

import { expect, featureSwitch, test } from '../fixtures/environment';
import { normPath } from '../fixtures/routes';

test.describe('Buy pages without a session', () => {
  test(
    '/buy: logged-out user is redirected to /login',
    {
      annotation: [
        { type: 'topic-group', description: 'Buy / Signed out' },
        { type: 'topic-label', description: 'Buy page opens' },
      ],
    },
    async ({ page }) => {
      await page.goto('/buy');
      await page.waitForLoadState('networkidle');
      await expect
        .poll(() => normPath(new URL(page.url()).pathname), {
          message: 'logged-out /buy must redirect to /login (useAddressGuard)',
          timeout: 15000,
        })
        .toBe('/login');
    },
  );

  test(
    '/buy/info: a logged-out user is sent through the root according to rootLoginRedirect',
    {
      annotation: [
        { type: 'topic-group', description: 'Buy / Signed out' },
        { type: 'topic-label', description: 'Buy information opens' },
      ],
    },
    async ({ page }) => {
      await page.goto('/buy/info');
      await page.waitForLoadState('networkidle');
      await expect
        .poll(() => normPath(new URL(page.url()).pathname), {
          message: 'logged-out /buy/info must go through the root (useAddressGuard default /)',
          timeout: 15000,
        })
        .toBe(featureSwitch('rootLoginRedirect') ? '/login' : '/');
    },
  );

  test(
    '/buy/personal-iban: logged-out user is redirected to /login',
    {
      annotation: [
        { type: 'topic-group', description: 'Buy / Signed out' },
        { type: 'topic-label', description: 'Personal IBAN page opens' },
      ],
    },
    async ({ page }) => {
      await page.goto('/buy/personal-iban');
      await page.waitForLoadState('networkidle');
      await expect
        .poll(() => normPath(new URL(page.url()).pathname), {
          message: 'logged-out /buy/personal-iban must redirect to /login',
          timeout: 15000,
        })
        .toBe('/login');
    },
  );
});
