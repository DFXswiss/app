/**
 * Stand-in check (fixtures/environment-stand-in.ts), never a spec of an environment: a read of the test-only list
 * answeredByGuard is answered by the guard with an empty 200 and never sent; the outside server (an address on no
 * other list) shows that nothing reached it.
 */

import { expect, test } from '../fixtures/environment';

test('a read the guard answers itself', async ({ page }) => {
  const outside = process.env.E2E_STAND_IN_OUTSIDE_URL;
  const answer = await page.goto(`${outside}/answered`);
  expect(answer?.status()).toBe(200);
  expect(await answer?.text()).toBe('');
});
