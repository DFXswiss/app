/**
 * The proof that the live tests of the master data (shared/master-data.spec.ts) turn red: the same check functions
 * (fixtures/master-data.ts) run against an endpoint whose answer this spec changes in the browser.
 *
 * Per endpoint: an HTTP 503 and an empty list must fail the check, each with the message of the assertion that catches
 * it; for the endpoints front-api answers itself also a complete answer without the header `x-front-api`. Everything
 * else of the answer stays the real one of the stack, so the planted fault alone is what fails. A control passes the
 * real answer through the same change unaltered and must pass: a failure is the fault's, not the interception's.
 *
 * The assets are asked for with `includePrivate=true`. A page whose request lost that query must fail the check, whatever
 * the answer holds.
 *
 * The languages and the countries are also checked on the page. Those checks run on their own as well, so a list that is
 * missing or empty is caught by what the page shows, not only by the answer.
 *
 * Ci only: a live test never reroutes a request, and the check of the shared files refuses `route`. A green run proves
 * that the checks catch these faults, not that a deployed front-api or DFX API ever answers this way
 * (docs/test-architecture.md, reality declaration).
 *
 * Owns no route. What the test plants: the changed answers and the changed request, in its own browser context only. No
 * database, no test data.
 */

import { expect, test } from './fixtures/environment';
import {
  checkAssets,
  checkCountries,
  checkCurrencies,
  checkLanguages,
  expectGermanLogin,
  expectIbanCheckedByCountry,
  openOrderTicket,
} from './fixtures/master-data';
import { endPlantedAnswers, type Fault, NOT_SERVED, plant, UNCHANGED } from './fixtures/planted-answer';

const EMPTY: Fault = (real) => ({ ...real, json: [] });
const NO_HEADER: Fault = (real) => {
  const headers = { ...real.headers };
  delete headers['x-front-api'];
  return { ...real, headers };
};

const CHECKS = [
  { path: '/v1/language', check: checkLanguages, frontApi: true },
  { path: '/v1/country', check: checkCountries, frontApi: true },
  { path: '/v1/fiat', check: checkCurrencies, frontApi: true },
  { path: '/v1/asset', check: checkAssets, frontApi: false },
];

test.describe('The live tests of the master data turn red', () => {
  test.afterEach(({ page }) => endPlantedAnswers(page));

  for (const { path, check, frontApi } of CHECKS) {
    test(`GET ${path}: the real answer passes, a 503 and an empty list fail`, async ({ page }) => {
      const control = await plant(page, path, UNCHANGED);
      await check(page);
      expect(control.answers, 'the control went through the interception').toBeGreaterThan(0);
      await endPlantedAnswers(page);

      const refused = await plant(page, path, NOT_SERVED);
      await expect(check(page)).rejects.toThrow(`GET ${path}: status`);
      expect(refused.answers).toBeGreaterThan(0);
      await endPlantedAnswers(page);

      const empty = await plant(page, path, EMPTY);
      await expect(check(page)).rejects.toThrow(`GET ${path}: number of entries`);
      expect(empty.answers).toBeGreaterThan(0);
      await endPlantedAnswers(page);

      if (frontApi) {
        const unmarked = await plant(page, path, NO_HEADER);
        await expect(check(page)).rejects.toThrow(`GET ${path}: header x-front-api`);
        expect(unmarked.answers).toBeGreaterThan(0);
      }
    });
  }

  test('GET /v1/asset: a request of the app without includePrivate=true fails', async ({ page }) => {
    // The page's own fetch loses the query, so the changed request is the one the page sends.
    await page.addInitScript(() => {
      const ask = window.fetch.bind(window);
      window.fetch = (input, init) => {
        const url = new URL(input instanceof Request ? input.url : input, window.location.href);
        if (url.pathname !== '/v1/asset') return ask(input, init);
        url.searchParams.delete('includePrivate');
        return ask(input instanceof Request ? new Request(url, input) : url, init);
      };
    });
    await expect(checkAssets(page)).rejects.toThrow("GET /v1/asset: the app's request carries includePrivate=true");
  });

  for (const [name, fault] of [
    ['a 503', NOT_SERVED],
    ['an empty list', EMPTY],
  ] as const) {
    test(`the page alone shows ${name} of the languages: no login in German`, async ({ page }) => {
      const planted = await plant(page, '/v1/language', fault);
      await page.goto('/login?lang=de');
      await expect(expectGermanLogin(page)).rejects.toThrow('the login card in German');
      expect(planted.answers).toBeGreaterThan(0);
    });

    test(`the page alone shows ${name} of the countries: a Swiss IBAN is refused`, async ({ page }) => {
      const planted = await plant(page, '/v1/country', fault);
      await openOrderTicket(page);
      await expect(expectIbanCheckedByCountry(page)).rejects.toThrow('a Swiss IBAN is taken');
      expect(planted.answers).toBeGreaterThan(0);
    });
  }
});
