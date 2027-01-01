/**
 * Stand-in check (environment-run.spec.ts), never a spec of an environment: the checks of the live tests take an answer
 * only from the tested API, without a redirect, and for the assets only to a request with its query. The page /buy of the
 * stand-in asks for the same paths in every run; where the lists come from is the run's. Each variable holds the reason
 * with which the read must fail, or nothing where it must pass.
 */

import { expect, test } from '../fixtures/environment';
import { checkCurrencies } from '../fixtures/master-data';
import { trackRequests } from '../fixtures/network-quiet';
import { openBuyForm } from '../fixtures/test-customer';

const outcome = (work: Promise<unknown>): Promise<string> =>
  work.then(
    () => 'passed',
    (error: Error) => error.message.split('\n')[0],
  );

const expected = (reason: string | undefined, separator: string, path: string): string =>
  reason ? `GET ${path}${separator} ${reason}` : 'passed';

const LISTS_REASON = process.env.E2E_STAND_IN_LISTS_REASON;

test('the check without a session', async ({ page }) => {
  expect(await outcome(checkCurrencies(page))).toBe(expected(LISTS_REASON, ':', '/v1/fiat'));
});

test('the reads of a signed-in page', async ({ page }) => {
  trackRequests(page);
  // No API sees this session: the page of the stand-in asks for its lists without it.
  const opened = await openBuyForm(page, { address: 'no address', token: 'no session' });
  expect(await outcome(opened.read('/v1/fiat'))).toBe(expected(LISTS_REASON, ',', '/v1/fiat'));
  const assets = process.env.E2E_STAND_IN_ASSET_REASON ?? LISTS_REASON;
  expect(await outcome(opened.read('/v1/asset'))).toBe(expected(assets, ',', '/v1/asset'));
});
