/**
 * The checks of the live tests of the master data (shared/master-data.spec.ts): the languages, countries, currencies
 * and assets the app loads from the DFX API at its start. Each check opens a page as a visitor without a session, takes
 * the answer to the request the app itself sends, and demands that the tested API gave it directly (expectFromApi), its
 * status, its content and, where front-api answers the request itself, the response header `x-front-api`
 * (docs/test-environments.md, "What counts as live coverage of an endpoint"). For the languages and the countries it
 * also demands that the page works with the list.
 *
 * The info banner is loaded at the start too (checkInfoBanner): its answer is a banner or nothing at all, and a support
 * page shows it exactly when there is one.
 *
 * They live here and not in the spec, because master-data-proof.spec.ts (ci only) runs the same functions against a
 * planted 503, an empty list, a missing header, a request for the assets without its query and an info banner of
 * another form, and demands that they fail. That an answer of another origin or behind a redirect fails them is proven
 * against the local stand-in (environment-checks/answer-origin.check.ts).
 *
 * What the app does with each list without a session (src/, @dfx.swiss/react):
 * - languages (SettingsContextProvider): a page is shown in a language only when the list offers it;
 * - countries (support-issue.screen.tsx): the sender IBAN of a ticket about an order is taken only from a country of the
 *   list that is open for KYC;
 * - currencies and assets (FiatContextProvider, AssetContextProvider): loaded at the start, but every page that shows
 *   them is behind the sign-in. Their checks stop at the answer, which alone is no full coverage; that the app shows the
 *   entries is checked signed in (checkBuyForm of test-customer.ts).
 *
 * A listed module (ALLOWED_LOCAL_MODULES of test-environments.ts): it opens pages of the app, reads answers, chooses a
 * reason and fills one field of a form it never submits; it sends no request of its own and routes nothing.
 */

import type { Page, Response } from '@playwright/test';
import { expect, runEnvironment } from './environment';
import { GUARD_FINAL_URL_HEADER } from './guard-final-url';

/** How long the app may take to get an answer; below the 60 s of a test, so a wait that runs out names its step. */
const ANSWER_MS = 20_000;
/** How long a page may take to show what it does with a list. */
const SHOWN_MS = 15_000;

/** The headers of an answer front-api gave itself: from its cache, or from the database (its database routes). */
export const ANSWERED_BY_FRONT_API = ['hit', 'db'];

/** The languages of the app (settings.context.tsx, appLanguages). */
export const APP_LANGUAGES = ['DE', 'EN', 'FR', 'IT'];

/** The UID of an order that does not exist: the DFX API answers 404 and changes nothing (allowed-requests.json). */
export const UNKNOWN_ORDER = 'Q0000000000000000';
/** The Swiss example IBAN of the IBAN registry, no real account. */
const SWISS_IBAN = 'CH93 0076 2011 6238 5295 7';
/** The same number in a country that does not exist: ZZ is a user-assigned code of ISO 3166. */
const UNKNOWN_COUNTRY = 'ZZ';

/** What the app's request for the assets must carry (App.tsx, includePrivateAssets): it decides who answers it. */
export const ASSET_QUERY = 'includePrivate=true';

type Entry = Record<string, unknown>;

/** The first answer a page gets to a GET of `path`, from whatever origin: expectFromApi decides whether it counts. */
export function answerTo(page: Page, path: string): Promise<Response> {
  return page.waitForResponse(
    (response) => response.request().method() === 'GET' && new URL(response.url()).pathname === path,
    { timeout: ANSWER_MS },
  );
}

/**
 * Demands that an answer is the one the check is for: it comes from the API this run tests, directly, and to a request
 * with `query` (the pair `name=value`) where one is named. A redirect does not count, and neither does an answer behind
 * one, whether the browser followed it (`redirectedFrom`) or the guard did (GUARD_FINAL_URL_HEADER). `what` starts each
 * message. Booleans are compared, so no message prints an address or a header.
 */
export function expectFromApi(answer: Response, what: string, query?: string): void {
  const sent = new URL(answer.request().url());
  const api = new URL(runEnvironment().apiUrl).origin;
  expect(sent.origin === api && new URL(answer.url()).origin === api, `${what} an answer of the tested API`).toBe(true);
  const status = answer.status();
  const redirected =
    (status >= 300 && status < 400) ||
    answer.request().redirectedFrom() !== null ||
    answer.headers()[GUARD_FINAL_URL_HEADER] !== undefined;
  expect(redirected, `${what} an answer through a redirect`).toBe(false);
  if (query !== undefined) {
    const carried = sent.search.slice(1).split('&').includes(query);
    expect(carried, `${what} the app's request carries ${query}`).toBe(true);
  }
}

/**
 * Opens `address` and returns the list the DFX API answered to the app's own request of `path`. `query` is the pair
 * `name=value` that request must carry, where the query decides who answers it.
 */
async function openAndReadList(
  page: Page,
  address: string,
  path: string,
  { frontApi, query }: { frontApi: boolean; query?: string },
): Promise<Entry[]> {
  const [answer] = await Promise.all([answerTo(page, path), page.goto(address)]);
  expectFromApi(answer, `GET ${path}:`, query);
  expect(answer.status(), `GET ${path}: status`).toBe(200);
  if (frontApi) {
    expect(ANSWERED_BY_FRONT_API, `GET ${path}: header x-front-api`).toContain(answer.headers()['x-front-api']);
  }
  const list = (await answer.json()) as unknown;
  expect(Array.isArray(list), `GET ${path}: a list`).toBe(true);
  const entries = list as Entry[];
  expect(entries.length, `GET ${path}: number of entries`).toBeGreaterThan(0);
  return entries;
}

/** The entries whose fields are not all what `fields` demands, for a message that names them. */
function incomplete(entries: Entry[], fields: Record<string, RegExp>): Entry[] {
  return entries.filter((entry) =>
    Object.entries(fields).some(([name, form]) => !form.test(String(entry[name] ?? ''))),
  );
}

const ID = /^\d+$/;
const TEXT = /\S/;

/** The login card in German, which a page shows only when the DFX API offers the language. */
export async function expectGermanLogin(page: Page): Promise<void> {
  await expect(page.getByRole('heading', { name: 'Bei DFX anmelden' }), 'the login card in German').toBeVisible({
    timeout: SHOWN_MS,
  });
}

/** A link with `lang=de` opens the login in German: the list of languages is there and holds the app's languages. */
export async function checkLanguages(page: Page): Promise<void> {
  const languages = await openAndReadList(page, '/login?lang=de', '/v1/language', { frontApi: true });
  expect(
    incomplete(languages, { id: ID, symbol: /^[A-Z]{2}$/, name: TEXT, foreignName: TEXT }),
    'GET /v1/language: entries without their fields',
  ).toEqual([]);
  const offered = languages.filter((language) => language.enable === true).map((language) => String(language.symbol));
  expect(offered, "GET /v1/language: the app's languages").toEqual(expect.arrayContaining(APP_LANGUAGES));

  await expectGermanLogin(page);
}

/**
 * The form of a ticket about an order refuses a sender IBAN of an unknown country and takes a Swiss one. Without the
 * list no country is allowed, so the Swiss IBAN is refused too. The form is never submitted.
 */
export async function expectIbanCheckedByCountry(page: Page): Promise<void> {
  // The order's own load replaces the form with a spinner until it ended (support-issue.screen.tsx, isIssueLoading), so
  // the page must have its answer before the form is used.
  const reason = page.getByText('Reason', { exact: true }).locator('xpath=following::button[1]');
  await expect(reason, 'the ticket form').toBeVisible({ timeout: SHOWN_MS });
  await reason.click();
  await page.getByRole('button', { name: 'Transaction missing', exact: true }).click();

  const iban = page.locator('input[name="iban"]');
  const refused = page.getByText('IBAN country not allowed', { exact: true });
  await iban.fill(`${UNKNOWN_COUNTRY}${SWISS_IBAN.slice(2)}`);
  await expect(refused, 'an IBAN of an unknown country is refused').toBeVisible({ timeout: SHOWN_MS });
  await iban.fill(SWISS_IBAN);
  await expect(refused, 'a Swiss IBAN is taken').toHaveCount(0, { timeout: SHOWN_MS });
  await expect(page.getByText('Invalid pattern', { exact: true }), 'a Swiss IBAN is valid').toHaveCount(0);
}

/** Opens the ticket form a quote link leads to and waits until the page has the answer about its order. */
export async function openOrderTicket(page: Page): Promise<void> {
  await Promise.all([
    answerTo(page, `/v1/support/issue/${UNKNOWN_ORDER}`),
    page.goto(`/support/issue?quote=${UNKNOWN_ORDER}`),
  ]);
}

/** A quote link opens the ticket form, whose IBAN check follows the list of countries. */
export async function checkCountries(page: Page): Promise<void> {
  const order = answerTo(page, `/v1/support/issue/${UNKNOWN_ORDER}`);
  // Reported by the `await` below; without it a list that fails first would leave this wait unhandled.
  order.catch(() => undefined);
  const address = `/support/issue?quote=${UNKNOWN_ORDER}`;
  const countries = await openAndReadList(page, address, '/v1/country', { frontApi: true });
  expect(
    incomplete(countries, { id: ID, symbol: /^[A-Z]{2}$/, name: TEXT }),
    'GET /v1/country: entries without their fields',
  ).toEqual([]);
  const open = countries.filter((country) => country.kycAllowed === true).map((country) => country.symbol);
  expect(open, 'GET /v1/country: Switzerland is open for KYC').toContain('CH');
  expect(
    countries.map((country) => country.symbol),
    'GET /v1/country: no unknown country',
  ).not.toContain(UNKNOWN_COUNTRY);

  expectFromApi(await order, 'GET /v1/support/issue/<order>:');
  await expectIbanCheckedByCountry(page);
}

const INFO_BANNER = '/v1/setting/infoBanner';

/**
 * Whether front-api answers the app's GET of the info banner itself. Today it forwards the request to the DFX API, so
 * the answer has no header `x-front-api` and the check demands none. Once front-api answers it from its cache, this
 * turns true and the check demands the header (docs/test-environments.md, "Who answers, and the one step that demands it"). While it is false the
 * header is neither demanded nor refused, so the test passes before and after front-api changes.
 */
export const INFO_BANNER_FROM_FRONT_API = false;

/** The languages a banner has a text in (InfoBannerDto of the DFX API): the app shows the one of the page's language. */
const BANNER_LANGUAGES = ['de', 'en', 'fr', 'it'];

/**
 * What GET /v1/setting/infoBanner answered: a banner with its texts, or undefined for the empty answer of a time without
 * a banner. The DFX API answers 200 both times (SettingController.getInfoBanner): with a banner set for now, or on a bank
 * holiday, the object `{ id, de, en, fr, it }`; otherwise nothing at all, a 200 without a body. Every other body fails:
 * text that is no JSON, a list, `null`, and an object without its `id` or without one of its four texts.
 */
export function infoBannerOf(body: string): Record<string, string> | undefined {
  if (body.trim() === '') return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    parsed = undefined;
  }
  const banner = parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Entry) : {};
  const missing = ['id', ...BANNER_LANGUAGES].filter(
    (name) => typeof banner[name] !== 'string' || (banner[name] as string).trim() === '',
  );
  expect(
    missing,
    `GET ${INFO_BANNER}: a banner without its fields, or an answer that is neither a banner nor empty`,
  ).toEqual([]);
  return banner as Record<string, string>;
}

/** The banner of the app (info-banner.tsx), which the layout shows on the support pages only. */
function shownBanner(page: Page) {
  return page.getByTestId('info-banner');
}

/**
 * The support page shows the banner exactly when the API answered one, with its English text. `banner` is what
 * infoBannerOf read of the answer the page received.
 */
export async function expectInfoBannerShown(page: Page, banner: Record<string, string> | undefined): Promise<void> {
  // The ticket form stands below the banner's place, and only a page that finished loading shows it.
  await expect(page.getByText('Reason', { exact: true }).first(), 'the ticket form').toBeVisible({ timeout: SHOWN_MS });
  if (banner === undefined) {
    await expect(shownBanner(page), 'no banner on the page while the API answers none').toHaveCount(0);
    return;
  }
  await expect(shownBanner(page), 'the banner on the page').toBeVisible({ timeout: SHOWN_MS });
  await expect(shownBanner(page).locator('p'), 'the text of the banner in English').toHaveText(banner.en, {
    timeout: SHOWN_MS,
  });
}

/**
 * A quote link opens the ticket form in English, a support page, which shows the info banner the app loaded at its
 * start. The answer is the one to the app's own request: its status, its content in both of its forms (infoBannerOf)
 * and, once front-api answers it, its header. Then the page must show the banner's English text, or no banner where the
 * answer has none. Nothing is closed, filled in or sent; the order does not exist.
 *
 * An empty answer is a correct one, so a banner that is wrongly missing is not noticed here; a 503, a body of another
 * form and a banner the page does not show are.
 */
export async function checkInfoBanner(page: Page): Promise<void> {
  const order = answerTo(page, `/v1/support/issue/${UNKNOWN_ORDER}`);
  // Reported by the `await` below; without it a banner that fails first would leave this wait unhandled.
  order.catch(() => undefined);
  const [answer] = await Promise.all([
    answerTo(page, INFO_BANNER),
    page.goto(`/support/issue?quote=${UNKNOWN_ORDER}&lang=en`),
  ]);
  expectFromApi(answer, `GET ${INFO_BANNER}:`);
  expect(answer.status(), `GET ${INFO_BANNER}: status`).toBe(200);
  if (INFO_BANNER_FROM_FRONT_API) {
    expect(ANSWERED_BY_FRONT_API, `GET ${INFO_BANNER}: header x-front-api`).toContain(answer.headers()['x-front-api']);
  }
  const banner = infoBannerOf(await answer.text());

  expectFromApi(await order, 'GET /v1/support/issue/<order>:');
  await expectInfoBannerShown(page, banner);
}

/** Opening Buy loads the currencies: EUR and CHF are offered. The page then leads a visitor to the login. */
export async function checkCurrencies(page: Page): Promise<void> {
  const currencies = await openAndReadList(page, '/buy', '/v1/fiat', { frontApi: true });
  expect(incomplete(currencies, { id: ID, name: /^[A-Z]{3}$/ }), 'GET /v1/fiat: entries without their fields').toEqual(
    [],
  );
  const offered = currencies.filter((currency) => currency.buyable === true || currency.sellable === true);
  expect(
    offered.map((currency) => currency.name),
    'GET /v1/fiat: the currencies offered',
  ).toEqual(expect.arrayContaining(['CHF', 'EUR']));
}

/**
 * Opening Sell loads the assets: Bitcoin is offered. The page then leads a visitor to the login.
 *
 * The app asks with `includePrivate=true` (App.tsx, includePrivateAssets), which front-api forwards to the DFX API: the
 * answer has no header `x-front-api`, so its status and content are checked, and that the request carries this query.
 * Without it front-api would answer the request itself, so the test would check another answer than the one it is for.
 */
export async function checkAssets(page: Page): Promise<void> {
  const assets = await openAndReadList(page, '/sell', '/v1/asset', { frontApi: false, query: ASSET_QUERY });
  expect(
    incomplete(assets, { id: ID, name: TEXT, uniqueName: TEXT, blockchain: TEXT }),
    'GET /v1/asset: entries without their fields',
  ).toEqual([]);
  const offered = assets.filter((asset) => asset.buyable === true || asset.sellable === true);
  expect(
    offered.map((asset) => asset.name),
    'GET /v1/asset: the assets offered',
  ).toContain('BTC');
}
