/**
 * Stand-in check (fixtures/environment-stand-in.ts), never a spec of an environment: a test whose page starts a
 * navigation to a document that does not come (/v1/trickle never completes), and that fails. While the page waits for
 * that document the browser passes no question on to it, so it answers nothing although its script is idle. The run
 * must keep that this page waits for a document and computes nothing (fixtures/failure-evidence.ts), which tells it
 * from a page whose script never returns (silent-page.check.ts); environment-run.spec.ts looks for it.
 */

import { expect, test } from '../fixtures/environment';

test('a failed test whose page waits for its next document keeps that it waits', async ({ page }) => {
  // An allowed read, shown as the page.
  await page.goto('/v1/read?feature=Agent');
  // The page itself goes on to a document whose answer never completes.
  await page.evaluate(() => void window.setTimeout(() => window.location.assign('/v1/trickle'), 0));
  await page.waitForTimeout(500);
  expect('a page that answers', 'the failure this check is for').toBe('a page that waits for a document');
});
