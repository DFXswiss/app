/**
 * The master data the app loads from the DFX API at its start, for a visitor without a session: the languages, the
 * countries, the currencies and the assets. Each test takes the answer to the request the app itself sends and demands
 * its status and its content, so an HTTP 503 or an empty list of one of the four alone turns its test red.
 *
 * front-api answers languages, countries and currencies itself, in `ci` as on the real environments: those tests also
 * demand the response header `x-front-api`. The app asks for the assets with `includePrivate=true`, which front-api
 * forwards to the DFX API, so that answer has no such header; the test demands that the request carries that query.
 *
 * The languages and the countries are also checked on the page: the login in German, and the IBAN check of a ticket
 * about an order (a quote link; the form is never submitted, the order does not exist). No page shows the currencies or
 * the assets without a session, so for these two this file checks the answer only, which is no full coverage; the signed-in
 * half is in test-customer.spec.ts (docs/test-environments.md, "What counts as live coverage of an endpoint").
 *
 * The info banner is the one setting the app loads at its start. Its answer is empty while no banner is set, so its test
 * demands the status and one of the two forms of the answer, and that a support page shows the banner exactly when the
 * answer has one. front-api forwards that request to the DFX API today, so no header is demanded yet
 * (INFO_BANNER_FROM_FRONT_API of fixtures/master-data.ts).
 *
 * The checks are functions of fixtures/master-data.ts, because master-data-proof.spec.ts (ci only) proves on the same
 * functions that a 503, an empty list, a missing header, a request for the assets without its query and an info banner
 * of another form fail them.
 *
 * A shared test (docs/test-environments.md, "Shared and ci-only spec files"): where it runs is the line of this file in
 * e2e-stack/test-environments.json.
 *
 * Owns no route: /login, /support/issue, /buy and /sell are claimed by auth.spec.ts, support.spec.ts, buy.spec.ts and
 * sell-swap.spec.ts (registry/), whose other cases open them.
 *
 * What the test plants: nothing. No login, no database, no test data.
 */

import { expect, test } from '../fixtures/environment';
import { checkAssets, checkCountries, checkCurrencies, checkInfoBanner, checkLanguages } from '../fixtures/master-data';
import { trackRequests, waitForNetworkQuiet } from '../fixtures/network-quiet';
import { normPath } from '../fixtures/routes';

test.beforeEach(({ page }) => trackRequests(page));

// A test ends only when its page is quiet: in a run on dev, stg or prd a request the browser announced but the guard
// had not taken yet when the context closed counts as sent without the guard and fails the run (logUncheckedRequests,
// fixtures/environment.ts).
test.afterEach(({ page }) => waitForNetworkQuiet(page));

test.describe('Master data without a session', () => {
  test(
    'the API offers the languages of the app, and a link opens the login in German',
    {
      annotation: [
        { type: 'topic-group', description: 'API / Master data' },
        { type: 'topic-label', description: 'Languages load and the login opens in German' },
      ],
    },
    async ({ page }) => {
      await checkLanguages(page);
    },
  );

  test(
    'the API lists the countries, and a ticket about an order checks the country of an IBAN',
    {
      annotation: [
        { type: 'topic-group', description: 'API / Master data' },
        { type: 'topic-label', description: 'Countries load and decide which IBAN is taken' },
      ],
    },
    async ({ page }) => {
      await checkCountries(page);
    },
  );

  test(
    'the API offers the currencies when a visitor opens Buy',
    {
      annotation: [
        { type: 'topic-group', description: 'API / Master data' },
        { type: 'topic-label', description: 'Currencies load when Buy is opened' },
      ],
    },
    async ({ page }) => {
      await checkCurrencies(page);
      await expect.poll(() => normPath(new URL(page.url()).pathname), { timeout: 15000 }).toBe('/login');
    },
  );

  test(
    'the API offers the assets when a visitor opens Sell',
    {
      annotation: [
        { type: 'topic-group', description: 'API / Master data' },
        { type: 'topic-label', description: 'Assets load when Sell is opened' },
      ],
    },
    async ({ page }) => {
      await checkAssets(page);
      await expect.poll(() => normPath(new URL(page.url()).pathname), { timeout: 15000 }).toBe('/login');
    },
  );

  test(
    'the API answers the info banner, and a support page shows it exactly when there is one',
    {
      annotation: [
        { type: 'topic-group', description: 'API / Master data' },
        { type: 'topic-label', description: 'Info banner loads and shows when one is set' },
      ],
    },
    async ({ page }) => {
      await checkInfoBanner(page);
    },
  );
});
