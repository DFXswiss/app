import { expect, imagesLoaded, Page, Route, test } from './visual/fixtures';
import { fulfillInviteSwitchesOff, isInviteConfigRequest } from './helpers/invite-config';
import { withStaffCapabilities } from './helpers/staff-capabilities';

/**
 * E2E Visual Regression Tests: Compliance transaction list
 *
 * Route: /compliance/transactions
 *
 * Auth and data are fully synthetic: a JWT with role Compliance is built in the test, and every `/v1` and `/v2`
 * request is answered by the test. No backend is needed. Unexpected requests are collected and asserted empty, and
 * every test states which list requests it expects, so a control that sends a request of its own fails here.
 *
 * The clock stands still at NOW, because the default date range of the page is today and the three days before.
 */

const STAFF_ACCOUNT = 9001;
const STAFF_ROLE = 'Compliance';
const NOW = new Date('2026-03-20T10:00:00.000Z');

const DEFAULT_RANGE = '?createdFrom=2026-03-17&createdTo=2026-03-20&outputFrom=2026-03-17&outputTo=2026-03-20';

const PHONE = { width: 390, height: 844 };
const DESKTOP = { width: 1280, height: 800 };
const WIDE = { width: 2000, height: 1000 };

// ---------------------------------------------------------------------------
// Synthetic fixtures (mirror TransactionListEntry of src/hooks/compliance.hook.ts)
// ---------------------------------------------------------------------------

type Entry = {
  id: number;
  type?: string;
  accountId?: number;
  kycFileId?: number;
  name?: string;
  domicile?: string;
  created?: string;
  eventDate?: string;
  outputDate?: string;
  assets?: string;
  amountInChf?: number;
  highRisk?: boolean;
};

// A full row, a high-risk row without output date, a row with the file number 0, and a row with nothing but its id.
const ENTRIES: Entry[] = [
  {
    id: 9201,
    type: 'BuyCrypto',
    accountId: 9101,
    kycFileId: 801,
    name: 'Ada Example',
    domicile: 'Switzerland',
    created: '2026-03-18T10:00:00.000Z',
    eventDate: '2026-03-18T10:05:00.000Z',
    outputDate: '2026-03-18T11:00:00.000Z',
    assets: 'CHF-BTC',
    amountInChf: 1250,
    highRisk: false,
  },
  {
    id: 9202,
    type: 'BuyFiat',
    accountId: 9102,
    kycFileId: 802,
    name: 'Bruno Beispiel AG',
    domicile: 'Liechtenstein',
    created: '2026-03-19T10:00:00.000Z',
    eventDate: '2026-03-19T10:05:00.000Z',
    assets: 'ETH-EUR',
    amountInChf: 98000.5,
    highRisk: true,
  },
  {
    id: 9203,
    type: 'BuyCrypto',
    accountId: 9103,
    kycFileId: 0,
    name: 'Cara Nofile',
    domicile: 'Germany',
    created: '2026-03-20T08:00:00.000Z',
    eventDate: '2026-03-20T08:05:00.000Z',
    outputDate: '2026-03-20T09:00:00.000Z',
    assets: 'EUR-ETH',
    amountInChf: 75.25,
    highRisk: false,
  },
  { id: 9204 },
];

// A long name that wraps, and a name and an asset without any place to break.
const LONG_ENTRIES: Entry[] = [
  {
    ...ENTRIES[0],
    name: 'Internationale Beispielgesellschaft für ausführlich benannte Beteiligungen und Verwaltungen AG in Liquidation',
    domicile: 'Saint Helena, Ascension and Tristan da Cunha',
  },
  {
    ...ENTRIES[1],
    name: 'Donaudampfschifffahrtselektrizitätenhauptbetriebswerkbauunterbeamtengesellschaft',
    assets: 'EXAMPLELONGASSETNAMEWITHOUTBREAK-ANOTHERLONGASSETNAMEWITHOUTBREAK',
    amountInChf: 1234567890.12,
  },
  ENTRIES[2],
];

const MANY_ENTRIES: Entry[] = Array.from({ length: 200 }, (_, index) => ({
  ...ENTRIES[index % 3],
  id: 9300 + index,
  accountId: 9500 + index,
}));

const LANGUAGES = [
  { id: 1, name: 'English', symbol: 'EN', foreignName: 'English', enable: true },
  { id: 2, name: 'German', symbol: 'DE', foreignName: 'Deutsch', enable: true },
  { id: 3, name: 'French', symbol: 'FR', foreignName: 'Français', enable: true },
  { id: 4, name: 'Italian', symbol: 'IT', foreignName: 'Italiano', enable: true },
];

// The word of the search button in each language: it shows once the catalog of the language is there.
const SEARCH = { EN: 'Search', DE: 'Suchen', FR: 'Recherche', IT: 'Ricerca' };
type Language = keyof typeof SEARCH;

// ---------------------------------------------------------------------------
// Synthetic session and API
// ---------------------------------------------------------------------------

function jwt(): string {
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${encode({ alg: 'none', typ: 'JWT' })}.${encode({
    account: STAFF_ACCOUNT,
    user: STAFF_ACCOUNT,
    role: STAFF_ROLE,
    hardwareKey: 1, // a proven staff session: the hardware-key gate lets it through
    exp: Math.floor(NOW.getTime() / 1000) + 3600,
  })}.synthetic`;
}

async function fulfillJson(route: Route, body: unknown, status = 200): Promise<void> {
  await route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
}

// One answer per list request, in order; 'pending' never answers, so the page stays in its loading state.
type ListAnswer = Entry[] | 'error' | 'pending';

type Api = {
  listRequests: string[];
  unexpectedRequests: string[];
};

async function installSyntheticApi(page: Page, answers: ListAnswer[], language: Language): Promise<Api> {
  const listRequests: string[] = [];
  const unexpectedRequests: string[] = [];

  async function refuse(route: Route, path: string): Promise<void> {
    unexpectedRequests.push(`${route.request().method()} ${path}`);
    await fulfillJson(route, { error: 'Unexpected test request' }, 501);
  }

  await page.route('**/v1/**', async (route) => {
    if (isInviteConfigRequest(route)) return fulfillInviteSwitchesOff(route);
    const method = route.request().method();
    const { pathname: path, search } = new URL(route.request().url());

    if (method === 'GET' && path === '/v1/support/transactionList') {
      const answer = answers[listRequests.length];
      listRequests.push(search);
      if (answer === undefined) return refuse(route, path);
      if (answer === 'pending') return;
      if (answer === 'error') return fulfillJson(route, { statusCode: 500, message: 'Internal server error' }, 500);
      return fulfillJson(route, answer);
    }
    if (method === 'GET' && path === '/v1/language') return fulfillJson(route, LANGUAGES);
    if (method === 'GET' && ['/v1/fiat', '/v1/asset', '/v1/bankAccount', '/v1/country'].includes(path)) {
      return fulfillJson(route, []);
    }
    if (method === 'GET' && path === '/v1/setting/infoBanner') return fulfillJson(route, null);
    // The app reports a failed request to the API: the error report is no data request of the screen.
    if (method === 'POST' && path === '/v1/log/clientError') return fulfillJson(route, {});

    return refuse(route, path);
  });

  await page.route('**/v2/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (route.request().method() !== 'GET' || path !== '/v2/user') return refuse(route, path);

    return fulfillJson(
      route,
      withStaffCapabilities(
        {
          id: STAFF_ACCOUNT,
          accountId: STAFF_ACCOUNT, // the app takes the answer only for the account of its session
          activeAddress: { address: '0x0000000000000000000000000000000000000001' },
          addresses: [],
          kyc: { level: 50, status: 'Completed' },
          language: LANGUAGES.find(({ symbol }) => symbol === language),
        },
        STAFF_ROLE,
      ),
    );
  });

  return { listRequests, unexpectedRequests };
}

// ---------------------------------------------------------------------------
// The page
// ---------------------------------------------------------------------------

type OpenOptions = {
  answers?: ListAnswer[];
  viewport?: { width: number; height: number };
  dark?: boolean;
  language?: Language;
  parameter?: string;
};

async function open(
  page: Page,
  { answers = [ENTRIES], viewport = DESKTOP, dark = false, language = 'EN', parameter = '' }: OpenOptions = {},
): Promise<Api> {
  await page.setViewportSize(viewport);
  await page.clock.setFixedTime(NOW);
  if (dark) await page.addInitScript(() => localStorage.setItem('dfx.srv.darkMode', 'true'));
  const api = await installSyntheticApi(page, answers, language);

  const user = page.waitForResponse((response) => new URL(response.url()).pathname === '/v2/user');
  await page.goto(`/compliance/transactions?session=${jwt()}${parameter}`);
  await user;

  // Attached, not visible: on a phone the filters may be folded.
  const text = answers[0] === 'pending' ? 'Loading...' : SEARCH[language];
  await expect(page.getByText(text, { exact: true }).first()).toBeAttached();
  if (Array.isArray(answers[0]) && answers[0].length > 0) await expect(rows(page)).toHaveCount(answers[0].length);
  return api;
}

function rows(page: Page) {
  return page.locator('tbody tr');
}

function search(page: Page) {
  return page.getByRole('button', { name: SEARCH.EN, exact: true });
}

// The content scrolls below the header of the app, so a full-page picture would end at the window: the window takes
// the height of the whole page instead.
async function showWholePage(page: Page): Promise<void> {
  const { width, height } = page.viewportSize() ?? DESKTOP;
  const hidden = await page.evaluate(() => {
    const scroller = document.querySelector('.dfx-wallet-scroll');
    return scroller ? scroller.scrollHeight - scroller.clientHeight : 0;
  });
  if (hidden > 0) await page.setViewportSize({ width, height: height + hidden });
}

async function shoot(page: Page, name: string): Promise<void> {
  await imagesLoaded(page);
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await expect(page).toHaveScreenshot(`compliance-transaction-list-${name}.png`);
}

async function shootWholePage(page: Page, name: string): Promise<void> {
  await showWholePage(page);
  await shoot(page, name);
}

function expectRequests(api: Api, listRequests: string[] = [DEFAULT_RANGE]): void {
  expect(api.listRequests).toEqual(listRequests);
  expect(api.unexpectedRequests).toEqual([]);
}

test.describe('Compliance transaction list - Visual Regression Tests', () => {
  for (const [size, viewport] of Object.entries({ phone: PHONE, desktop: DESKTOP, wide: WIDE })) {
    for (const dark of [false, true]) {
      test(`1. loaded list, ${size}, ${dark ? 'dark' : 'light'}`, async ({ page }) => {
        const api = await open(page, { viewport, dark });

        await expect(rows(page).nth(1)).toContainText('98000.50');
        await expect(rows(page).nth(3).getByText('-', { exact: true })).toHaveCount(10);

        await shootWholePage(page, `01-loaded-${size}-${dark ? 'dark' : 'light'}`);
        expectRequests(api);
      });
    }
  }

  for (const [size, viewport] of Object.entries({ phone: PHONE, desktop: DESKTOP })) {
    test(`2. first load, ${size}`, async ({ page }) => {
      const api = await open(page, { viewport, answers: ['pending'] });

      await shootWholePage(page, `02-first-load-${size}`);
      expectRequests(api);
    });

    test(`3. no entries, ${size}`, async ({ page }) => {
      const api = await open(page, { viewport, answers: [[]] });
      await expect(page.getByText('No entries found')).toBeVisible();

      await shootWholePage(page, `03-empty-${size}`);
      expectRequests(api);
    });

    test(`4. failed first load, ${size}`, async ({ page }) => {
      const api = await open(page, { viewport, answers: ['error'] });
      await expect(page.getByText('Internal server error')).toBeVisible();

      await shootWholePage(page, `04-error-${size}`);
      expectRequests(api);
    });

    test(`5. long texts, ${size}`, async ({ page }) => {
      const api = await open(page, { viewport, answers: [LONG_ENTRIES] });

      await shootWholePage(page, `05-long-texts-${size}`);
      expectRequests(api);
    });
  }

  test('4. failed first load, dark', async ({ page }) => {
    const api = await open(page, { dark: true, answers: ['error'] });
    await expect(page.getByText('Internal server error')).toBeVisible();

    await shootWholePage(page, '04-error-dark');
    expectRequests(api);
  });

  test('6. failed search over loaded rows', async ({ page }) => {
    const api = await open(page, { answers: [ENTRIES, 'error'] });
    await search(page).click();
    await expect(page.getByText('Internal server error')).toBeVisible();
    await expect(rows(page).filter({ hasText: 'Ada Example' })).toBeVisible();
    await page.mouse.move(0, 0);

    await shootWholePage(page, '06-error-over-rows');
    expectRequests(api, [DEFAULT_RANGE, DEFAULT_RANGE]);
  });

  test('7. running search over loaded rows', async ({ page }) => {
    const api = await open(page, { answers: [ENTRIES, 'pending'] });
    await search(page).click();
    await expect(page.getByText('Loading...', { exact: true })).toBeVisible();
    await expect(rows(page).first()).toContainText('Ada Example');
    await page.mouse.move(0, 0);

    await shootWholePage(page, '07-reload');
    expectRequests(api, [DEFAULT_RANGE, DEFAULT_RANGE]);
  });

  // The window keeps its size here: the picture shows what a member of staff sees first of a long list.
  test('8. 200 rows', async ({ page }) => {
    const api = await open(page, { answers: [MANY_ENTRIES] });

    await shoot(page, '08-many-rows');
    expectRequests(api);
  });

  test('9. table scrolled to its right end', async ({ page }) => {
    const api = await open(page, { viewport: PHONE });
    await showWholePage(page);
    const scrolled = await page.locator('table').evaluate((table) => {
      const region = table.parentElement as HTMLElement;
      region.scrollLeft = region.scrollWidth;
      return region.scrollLeft;
    });
    expect(scrolled).toBeGreaterThan(0);

    await shoot(page, '09-scrolled-right');
    expectRequests(api);
  });

  test('10. only entries with a KYC file', async ({ page }) => {
    const api = await open(page);
    await page.getByRole('checkbox').click();
    await expect(rows(page)).toHaveCount(2);
    await page.mouse.move(0, 0);

    await shootWholePage(page, '10-kyc-file-filter');
    expectRequests(api);
  });

  test('11. after a reset of the dates', async ({ page }) => {
    const api = await open(page);
    await page.getByRole('button', { name: 'Reset', exact: true }).click();
    await expect(page.locator('input[type="date"]').first()).toHaveValue('');
    await page.mouse.move(0, 0);

    await shootWholePage(page, '11-reset');
    expectRequests(api);
  });

  test('12. pointer over a row', async ({ page }) => {
    const api = await open(page);
    await rows(page).first().hover();

    await shootWholePage(page, '12-row-hover');
    expectRequests(api);
  });

  test('13. keyboard focus', async ({ page }) => {
    const api = await open(page);
    // A key before the focus moves makes the browser show the focus as for a keyboard.
    await page.keyboard.press('Shift');

    await page.locator('input[type="date"]').first().focus();
    await shootWholePage(page, '13-focus-date');
    await search(page).focus();
    await shoot(page, '13-focus-search');
    await page.getByTitle('Export CSV').focus();
    await shoot(page, '13-focus-export');
    await rows(page).first().getByRole('link').focus();
    await shoot(page, '13-focus-row');
    await page.getByRole('region', { name: 'Transaction List, scrollable area' }).focus();
    await shoot(page, '13-focus-table');
    expectRequests(api);
  });

  test('13. the Tab key goes through the page in the order it is seen, and Enter opens a row', async ({ page }) => {
    const api = await open(page);
    await page.getByTitle('Export CSV').focus();
    const order: string[] = [];
    // A date field takes the key once for each of its parts, so a name may come several times in a row.
    for (let step = 0; step < 40 && order.length < 11; step++) {
      const name = await page.evaluate(() => {
        const element = document.activeElement as HTMLElement;
        const label = (element as HTMLInputElement).labels?.[0]?.textContent;
        return label ?? element.getAttribute('aria-label') ?? element.textContent ?? '';
      });
      if (name !== order[order.length - 1]) order.push(name);
      await page.keyboard.press('Tab');
    }
    expect(order).toEqual([
      'Export CSV',
      'Created von',
      'Created bis',
      'Output Datum von',
      'Output Datum bis',
      'Nur mit KYC-File',
      'Search',
      'Reset',
      'Transaction List, scrollable area',
      '9201',
      '9202',
    ]);

    // Enter in a date field sends nothing, as ever.
    await page.getByLabel('Created von').focus();
    await page.keyboard.press('Enter');
    expectRequests(api);
    await expect(rows(page).first().getByRole('link')).toHaveAttribute('href', /^\/compliance\/user\/9101(\?|$)/);
  });

  test('16. filters unfolded on a phone', async ({ page }) => {
    const api = await open(page, { viewport: PHONE });
    await page.getByRole('button', { name: 'Filters (4)' }).click();
    await expect(search(page)).toBeVisible();

    await shootWholePage(page, '16-filters-open');
    expectRequests(api);
  });

  // The width of a phone at 200% zoom: only the table may scroll sideways.
  test('17. 320px wide', async ({ page }) => {
    const api = await open(page, { viewport: { width: 320, height: 640 } });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);

    await shootWholePage(page, '17-narrow');
    expectRequests(api);
  });

  for (const language of ['DE', 'FR', 'IT'] as const) {
    test(`14. ${language}`, async ({ page }) => {
      const api = await open(page, { language });

      await shootWholePage(page, `14-language-${language.toLowerCase()}`);
      expectRequests(api);
    });
  }

  // The control: where the app shows no wallet design (src/components/layout.tsx), the page keeps its plain look.
  for (const [name, parameter, viewport, dark] of [
    ['borderless', '&borderless=true', DESKTOP, false],
    ['borderless-phone', '&borderless=true', PHONE, false],
    ['borderless-dark', '&borderless=true', DESKTOP, true],
    ['headless', '&headless=true', DESKTOP, false],
  ] as const) {
    test(`15. without the wallet design: ${name}`, async ({ page }) => {
      const api = await open(page, { parameter, viewport, dark });
      await expect(page.locator('.dfx-wallet-shell')).toHaveCount(0);

      await shootWholePage(page, `15-control-${name}`);
      expectRequests(api);
    });
  }

  for (const [name, answer] of [
    ['first-load', 'pending'],
    ['empty', []],
    ['error', 'error'],
  ] as const) {
    test(`15. without the wallet design: ${name}`, async ({ page }) => {
      const api = await open(page, { parameter: '&borderless=true', answers: [answer as ListAnswer] });
      if (name === 'error') await expect(page.getByText('Internal server error')).toBeVisible();

      await shootWholePage(page, `15-control-${name}`);
      expectRequests(api);
    });
  }
});
