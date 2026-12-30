/**
 * Stand-in check (fixtures/environment-stand-in.ts), never a spec of an environment: an expect on a locator that fails.
 * Playwright writes the locator into its message with `String(locator)`; the run must show that message, the real
 * error, and not a refusal of the fixtures' shield in its place.
 */

import { expect, test } from '../fixtures/environment';

test('a failed expect on a locator keeps its own message', async ({ page }) => {
  // An allowed read, shown as the page: it starts no further request (the stand-in's root page sends blocked ones).
  await page.goto('/v1/read');
  await expect(page.locator('#never-on-the-page')).toBeVisible({ timeout: 500 });
});
