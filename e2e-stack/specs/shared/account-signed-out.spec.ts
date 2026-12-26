/**
 * The account pages for a visitor without a session: /account, /settings, /safe and /recommendation, the staff sign-in
 * /hardware-key, /kyc and /tx send the visitor to the sign-in. Moved unchanged from account.spec.ts,
 * hardware-key.spec.ts, kyc.spec.ts and transactions.spec.ts.
 *
 * None of these pages writes or shows an error before the guard leaves: every account, custody, KYC and transaction
 * call waits for a signed-in user (useUserGuard, isLoggedIn), and /kyc without a code shows only its spinner. The one
 * read without a session is the account page's public list of balance PDF blockchains (GET
 * /v1/balance/pdf/blockchains, on mount, also through /recommendation): a constant list, no database, no write.
 *
 * A shared test (docs/test-environments.md, "Shared and ci-only spec files"): where it runs is the line of this file in
 * e2e-stack/test-environments.json.
 *
 * Owns no route: each route is claimed by the spec file it came from (registry/), whose other cases open it with a
 * session.
 *
 * What the test plants: nothing. No login, no database, no test data.
 */

import type { Page } from '@playwright/test';
import { expect, test } from '../fixtures/environment';
import { trackRequests, waitForNetworkQuiet } from '../fixtures/network-quiet';
import { normPath } from '../fixtures/routes';

// waitForPath of hardware-key.spec.ts, copied unchanged: a spec of a real environment may import only the reviewed
// fixture modules (fixtures/test-environments.ts, ALLOWED_LOCAL_MODULES).
async function waitForPath(page: Page, expected: string, message: string): Promise<void> {
  await expect.poll(() => normPath(new URL(page.url()).pathname), { message, timeout: 15000 }).toBe(expected);
}

test.beforeEach(({ page }) => trackRequests(page));

// A test ends only when its page is quiet: each test here ends on /login, which may still load what it arrived at (its
// reads, script chunks and images). In a run on dev, stg or prd a request the browser announced but the guard had not
// taken yet when the context closed counts as sent without the guard and fails the run (logUncheckedRequests,
// fixtures/environment.ts).
test.afterEach(({ page }) => waitForNetworkQuiet(page));

test.describe('Account pages without a session', () => {
  test(
    '/account without session redirects away (useUserGuard → /login)',
    {
      annotation: [
        { type: 'topic-group', description: 'Account / Signed out' },
        { type: 'topic-label', description: 'Account page opens' },
      ],
    },
    async ({ page }) => {
      await page.goto('/account');
      // The poll waits for the redirect itself.
      await expect
        .poll(() => normPath(new URL(page.url()).pathname), {
          message: 'unauthenticated /account should leave /account',
          timeout: 15000,
        })
        .not.toBe('/account');
      // Where it went: polled as well, so a redirect of several hops ends before the check.
      await expect.poll(() => normPath(new URL(page.url()).pathname), { timeout: 15000 }).toMatch(/login/);
    },
  );

  test(
    '/settings without session redirects away (useUserGuard → /login)',
    {
      annotation: [
        { type: 'topic-group', description: 'Account / Signed out' },
        { type: 'topic-label', description: 'Settings page opens' },
      ],
    },
    async ({ page }) => {
      await page.goto('/settings');
      // The poll waits for the redirect itself.
      await expect
        .poll(() => normPath(new URL(page.url()).pathname), {
          message: 'unauthenticated /settings should leave /settings',
          timeout: 15000,
        })
        .not.toBe('/settings');
      // Where it went: polled as well, so a redirect of several hops ends before the check.
      await expect.poll(() => normPath(new URL(page.url()).pathname), { timeout: 15000 }).toMatch(/login/);
    },
  );

  test(
    '/safe without session redirects away (useUserGuard → /login)',
    {
      annotation: [
        { type: 'topic-group', description: 'Account / Signed out' },
        { type: 'topic-label', description: 'Safe page opens' },
      ],
    },
    async ({ page }) => {
      await page.goto('/safe');
      // The poll waits for the redirect itself.
      await expect
        .poll(() => normPath(new URL(page.url()).pathname), {
          message: 'unauthenticated /safe should leave /safe',
          timeout: 15000,
        })
        .not.toBe('/safe');
      // Where it went: polled as well, so a redirect of several hops ends before the check.
      await expect.poll(() => normPath(new URL(page.url()).pathname), { timeout: 15000 }).toMatch(/login/);
    },
  );

  test(
    '/recommendation without session ends on /login (account guard)',
    {
      annotation: [
        { type: 'topic-group', description: 'Account / Signed out' },
        { type: 'topic-label', description: 'Recommendation link opens the account' },
      ],
    },
    async ({ page }) => {
      await page.goto('/recommendation');
      // The poll waits for the redirect itself.
      await expect
        .poll(() => normPath(new URL(page.url()).pathname), {
          message: 'logged-out /recommendation → /account → /login',
          timeout: 15000,
        })
        .toBe('/login');
    },
  );

  // A bookmark of the staff sign-in, or a session that ran out: the page sends the visitor to the login, and the login
  // shows. Before the fix the redirect handed React Router 7's Promise to React as effect cleanup, and the login page
  // ended on the error page ("destroy is not a function", production 2026-12-14).
  test(
    '/hardware-key without a session opens the login page, not the error page',
    {
      annotation: [
        { type: 'topic-group', description: 'Account / Signed out' },
        { type: 'topic-label', description: 'Staff sign-in opens the login' },
      ],
    },
    async ({ page }) => {
      const pageErrors: string[] = [];
      page.on('pageerror', (error) => pageErrors.push(error.message));

      await page.goto('/hardware-key');

      await waitForPath(page, '/login', 'a visitor without a session signs in first');
      await expect(page.getByRole('heading', { name: 'Log in to DFX' })).toBeVisible({ timeout: 15000 });
      await expect(page.getByText('Oh, sorry, something went wrong')).toHaveCount(0);
      expect(pageErrors, 'the way to the login throws nothing').toEqual([]);
    },
  );

  test(
    '/kyc without session redirects to login (useUserGuard)',
    {
      annotation: [
        { type: 'topic-group', description: 'Account / Signed out' },
        { type: 'topic-label', description: 'KYC page opens' },
      ],
    },
    async ({ page }) => {
      await page.goto('/kyc');
      await page.waitForURL((url) => url.pathname.includes('/login'), { timeout: 15000 });
      expect(new URL(page.url()).pathname).toMatch(/login/);
    },
  );

  test(
    'unauthenticated visit to /tx redirects to /login',
    {
      annotation: [
        { type: 'topic-group', description: 'Account / Signed out' },
        { type: 'topic-label', description: 'Transactions page opens' },
      ],
    },
    async ({ page }) => {
      await page.goto('/tx');
      await expect(page).toHaveURL(/\/login/);
      expect(new URL(page.url()).pathname).toBe('/login');
    },
  );
});
