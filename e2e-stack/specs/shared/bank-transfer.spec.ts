/**
 * The staff pages of bank transfers for a visitor without a session: /sepa, /sepa/manual and /blockchain/tx go through
 * the root. Moved unchanged from sepa-misc.spec.ts.
 *
 * The admin guard leaves each page before it asks the API for anything, and none shows an error. The switch
 * rootLoginRedirect is read from the switch set of the environment the run tests (fixtures/environment.ts,
 * featureSwitch): test.json in `ci`, as sepa-misc.spec.ts read it. So is internalPages: while it is off, each address
 * shows what the app shows for an unknown path.
 *
 * A shared test (docs/test-environments.md, "Shared and ci-only spec files"): where it runs is the line of this file in
 * e2e-stack/test-environments.json.
 *
 * Owns no route: /sepa, /sepa/manual and /blockchain/tx are claimed by sepa-misc.spec.ts (registry/), whose other cases
 * open them with a staff session.
 *
 * What the test plants: nothing. No login, no database, no test data.
 */

import type { Page } from '@playwright/test';
import { expect, featureSwitch, test } from '../fixtures/environment';
import { trackRequests, waitForNetworkQuiet } from '../fixtures/network-quiet';
import { normPath } from '../fixtures/routes';

/**
 * Opens `path` and returns the heading and the text of the app's error screen (src/screens/error.screen.tsx), once the
 * page is quiet. fixtures/switch-off.ts holds the same comparison for the ci-only specs; it loads modules a shared test
 * may not import.
 */
async function errorScreen(page: Page, path: string): Promise<string[]> {
  await page.goto(path);
  const heading = page.getByRole('heading', { level: 2 }).first();
  await expect(heading).toBeVisible({ timeout: 30_000 });
  const text = page.locator('h2 + p').first();
  await expect(text).toBeVisible();
  const shown = [await heading.innerText(), await text.innerText()];
  await waitForNetworkQuiet(page);
  return shown;
}

test.beforeEach(({ page }) => trackRequests(page));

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
      // While the switch is off, each address shows what the app shows for an unknown one and stays in the address bar.
      const unknown = featureSwitch('internalPages') ? undefined : await errorScreen(page, '/e2e-no-such-page');
      for (const target of ['/sepa', '/sepa/manual', '/blockchain/tx'] as const) {
        if (unknown) {
          expect(await errorScreen(page, target), `${target} shows what an unknown path shows`).toEqual(unknown);
          expect(normPath(new URL(page.url()).pathname)).toBe(target);
          continue;
        }
        await page.goto(target);
        // The poll waits for the redirect itself.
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
