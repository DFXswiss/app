/**
 * The browser's own CORS preflight of four reads of the master data: the languages, the countries, the currencies and
 * the info banner, which the app loads at its start for a visitor without a session. The app sends `Authorization` and
 * `Content-Type` with each of these GETs, so Chromium first asks the API with an OPTIONS request of its own and sends
 * the GET only after an answer that allows it. A wrong answer to that request leaves the page without its data.
 *
 * No other page test lets that request out: every page of the harness has a route, and behind a route the test's
 * browser driver answers each preflight itself (fixtures/browser-preflight.ts). The pages here are opened in a browser
 * context of their own without any route, neither on the page nor on the context, and without a recorded or replayed
 * HAR. The app of the stack and its API are two origins (http://frontend.e2e.test and http://localhost:3000) and the
 * browser runs with its web security on, so the preflight leaves the browser and reaches the API.
 *
 * Each case demands both halves:
 * 1. the page shows the loaded data, with the checks of shared/master-data.spec.ts (fixtures/master-data.ts), which also
 *    demand the status and the content of the answer to the app's GET;
 * 2. the network log of the browser, read over the DevTools protocol without intercepting anything, holds the
 *    preflight of that GET as a request that left the browser and was answered over a connection to the API, and the
 *    GET answered 200 after it (checkBrowserPreflight of fixtures/browser-preflight.ts).
 *
 * A control case opens the same page behind the route the stack's pages have and demands the opposite: the page still
 * works, its preflight is in the log, but it never left the browser, and the check of half 2 fails on it. So a green
 * case says that the preflight really reached the API, not that the log names every preflight as real.
 *
 * Who answers the preflight is not demanded: the cases pass whether the API process that receives it answers it or
 * passes it on. Each read has one line in READS; turning its `frontApi` to true makes its case demand the header
 * `x-front-api` of an answer front-api gave itself. Until then each case records who answered as the annotation
 * `answered-by`.
 *
 * What is asserted of the info banner: the answer is a banner or empty, and the page shows the banner exactly when the
 * answer has one (checkInfoBanner). On a stack whose API answers no banner the case proves the empty answer and a page
 * without a banner, not that a banner would be shown; it records which of the two it saw as the annotation
 * `info-banner`. The preflight is demanded the same way in both.
 *
 * Ci only, and not a shared test: on dev, stg and prd every browser context is behind the request guard, which is a
 * route, and the guard refuses a DevTools protocol session. There the preflight is checked by the request
 * shared/preflight.spec.ts sends itself.
 *
 * Without the answer for hosts outside the stack (fixtures/external-hosts.ts), a request of these pages to such a host
 * is not answered empty. It still cannot leave: the browser runs in a container whose only network is the stack's
 * internal one, without a way to the internet (compose.yml, `sandbox`), so such a request fails in the browser. The
 * cases assert nothing about the console, where such a failure shows.
 *
 * Not proven: the preflight of a signed-in page, of the assets and of any other read; the answer of an API of dev, stg
 * or prd; a browser other than Chromium.
 *
 * Owns no route: /login, /support/issue and /buy are claimed by auth.spec.ts, support.spec.ts and buy.spec.ts
 * (registry/), whose other cases open them.
 *
 * What the test plants: nothing. No login, no database, no test data; the control sets a route that passes every
 * request of the stack on unchanged.
 */

import type { Browser, Page } from '@playwright/test';
import { expect, runEnvironment, test } from './fixtures/environment';
import {
  browserPreflightOf,
  checkBrowserPreflight,
  recordNetwork,
  type NetworkEvent,
} from './fixtures/browser-preflight';
import { isolateFromExternalHosts } from './fixtures/external-hosts';
import { checkCountries, checkCurrencies, checkInfoBanner, checkLanguages } from './fixtures/master-data';
import type { PreflightCheck } from './fixtures/preflight';
import { normPath } from './fixtures/routes';

/**
 * One line per read: its path, and whether its case demands that front-api answered the preflight itself. All four are
 * false today, so the header `x-front-api` is neither demanded nor refused and the cases pass before and after the
 * answering process changes.
 */
const READS: Record<'languages' | 'countries' | 'currencies' | 'infoBanner', PreflightCheck> = {
  // ANSWERING PROCESS, languages: turn to true to demand `x-front-api` on the preflight of GET /v1/language.
  languages: { path: '/v1/language', frontApi: false },
  // ANSWERING PROCESS, countries: turn to true to demand `x-front-api` on the preflight of GET /v1/country.
  countries: { path: '/v1/country', frontApi: false },
  // ANSWERING PROCESS, currencies: turn to true to demand `x-front-api` on the preflight of GET /v1/fiat.
  currencies: { path: '/v1/fiat', frontApi: false },
  // ANSWERING PROCESS, info banner: turn to true to demand `x-front-api` on the preflight of GET /v1/setting/infoBanner.
  infoBanner: { path: '/v1/setting/infoBanner', frontApi: false },
};

/**
 * Opens a page in a browser context of its own and hands it to `use` with its network log, started before the first
 * navigation. With `routed: false` neither the page nor the context has a route. With `routed: true`, the control, the
 * page gets the route every page of the stack has, which passes the requests of the stack on unchanged.
 */
async function onOwnPage(
  browser: Browser,
  { routed }: { routed: boolean },
  use: (page: Page, network: NetworkEvent[]) => Promise<void>,
): Promise<void> {
  const context = await browser.newContext();
  try {
    const page = await context.newPage();
    if (routed) await isolateFromExternalHosts(page);
    await use(page, await recordNetwork(context, page));
  } finally {
    await context.close();
  }
}

test.describe("The browser's own preflight of the master data", () => {
  test("languages: the browser's own preflight reaches the API, and a link opens the login in German", async ({
    browser,
  }) => {
    await onOwnPage(browser, { routed: false }, async (page, network) => {
      await checkLanguages(page);
      await checkBrowserPreflight(page, network, READS.languages);
    });
  });

  test("countries: the browser's own preflight reaches the API, and a ticket about an order checks the country of an IBAN", async ({
    browser,
  }) => {
    await onOwnPage(browser, { routed: false }, async (page, network) => {
      await checkCountries(page);
      await checkBrowserPreflight(page, network, READS.countries);
    });
  });

  test("currencies: the browser's own preflight reaches the API when a visitor opens Buy", async ({ browser }) => {
    await onOwnPage(browser, { routed: false }, async (page, network) => {
      await checkCurrencies(page);
      await expect.poll(() => normPath(new URL(page.url()).pathname), { timeout: 15000 }).toBe('/login');
      await checkBrowserPreflight(page, network, READS.currencies);
    });
  });

  test("info banner: the browser's own preflight reaches the API, and a support page shows the banner exactly when there is one", async ({
    browser,
  }) => {
    await onOwnPage(browser, { routed: false }, async (page, network) => {
      await checkInfoBanner(page);
      const shown = (await page.getByTestId('info-banner').count()) > 0;
      test.info().annotations.push({
        type: 'info-banner',
        description: shown
          ? 'the API answered a banner and the page shows it'
          : 'the API answered no banner and the page shows none',
      });
      await checkBrowserPreflight(page, network, READS.infoBanner);
    });
  });

  test('control: behind a route the preflight of the same page never leaves the browser, and the check fails on it', async ({
    browser,
  }) => {
    await onOwnPage(browser, { routed: true }, async (page, network) => {
      // The page works all the same: the preflight was answered inside the browser, and the GET went to the API.
      await checkLanguages(page);
      await expect(checkBrowserPreflight(page, network, READS.languages)).rejects.toThrow(
        'OPTIONS /v1/language: the preflight left the browser',
      );
      const seen = browserPreflightOf(network, runEnvironment().apiUrl, READS.languages.path);
      expect(seen.preflight !== undefined, 'the log holds the preflight of the GET').toBe(true);
      expect(seen.sent, 'no headers of a request that went over the network').toBeUndefined();
      expect(seen.arrived, 'no answer that arrived over the network').toBeUndefined();
      expect(seen.answer, 'answered without a connection').toMatchObject({ address: '', port: 0 });
      expect(seen.getAnswer?.status, 'the GET itself was answered by the API').toBe(200);
    });
  });
});
