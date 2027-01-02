import { expect, Locator, Page, Route, test } from './visual/fixtures';
import { fulfillInviteSwitchesOff, isInviteConfigRequest } from './helpers/invite-config';

/**
 * E2E Visual Regression Tests: Partner onboarding fee with the customer overview
 *
 * Route: /partner/onboarding-fee. The synthetic /v2/user grants canManagePartnerOnboardingFee and, in every case but
 * the last, canViewPartnerCustomerOverview: the customers are the centre of the page, a table on a desktop and compact
 * cards on a phone, with the assign dialog and the removal question of a row. The last case denies the overview: the
 * page offers the two dialogs by wallet address and sends no customer request.
 *
 * Auth and data are fully synthetic: a JWT with role VipPartner is built in the test, and every `/v1` and `/v2` request
 * is answered by the test; the assignment and the removal get an empty 200 (case 4b: a 409 refusal) only to bring the
 * page to its notice or its error. Which requests the dialogs send is not checked here. No backend is needed.
 * Unexpected requests are collected and asserted empty. The dates shown are dates of the fixtures, not of today, so
 * the clock is not fixed. Every dialog is photographed open on the desktop and the mobile width (CONTRIBUTING.md,
 * "Overlays").
 *
 * Case 6 answers with the optional fields of the API's account-wide overview (refs, account count, commission per
 * ref, history totals, fee capability per customer); case 6b denies the attribution to the caller (an Admin).
 *
 * This spec only brings the screen into the states it photographs (handbook baseline). The real test of the page runs
 * against the real API and database in e2e-stack/specs/partner.spec.ts.
 */

const PARTNER_ACCOUNT = 9201;

const VIEWPORTS = {
  desktop: { width: 1280, height: 800 },
  mobile: { width: 390, height: 844 },
} as const;

type Viewport = keyof typeof VIEWPORTS;

// More customers exist than the first page shows, so "Show more" is part of the picture.
const CUSTOMERS = {
  total: 25,
  customers: [
    {
      address: '0x1111111111111111111111111111111111111111',
      registered: '2026-11-20T09:00:00.000Z',
      onboardingFee: {
        state: 'Charged',
        amount: 400,
        chargeCount: 1,
        charges: [{ transactionId: 92101, date: '2026-11-25T10:00:00.000Z', amount: 400 }],
      },
      transactionCount: 2,
      commissionEur: 4.75,
      bonusChf: 103.12,
      // Synthetic names: a person with an organization, a person alone, nobody (customer 3) and a long organization
      // name alone (customer 4), as the API may send them.
      firstname: 'Ada',
      surname: 'Example',
      organizationName: 'Example Trading AG',
    },
    {
      address: 'bc1qexampleexampleexampleexampleexample0000',
      registered: '2026-11-28T09:00:00.000Z',
      onboardingFee: { state: 'Assigned', amount: 800, chargeCount: 0, charges: [] },
      transactionCount: 0,
      commissionEur: 0,
      bonusChf: 0,
      firstname: 'Max',
      surname: 'Mustermann-Beispielhausen',
    },
    {
      address: '0x2222222222222222222222222222222222222222',
      registered: '2026-11-29T09:00:00.000Z',
      onboardingFee: { state: 'NotAssigned', chargeCount: 0, charges: [] },
      transactionCount: 0,
      commissionEur: 0,
      bonusChf: 0,
    },
    {
      address: '0x3333333333333333333333333333333333333333',
      registered: '2026-11-15T09:00:00.000Z',
      onboardingFee: {
        state: 'Charged',
        amount: 1200,
        chargeCount: 2,
        // In the order the API sends them, oldest first (by claim id ascending); the screen keeps this order.
        charges: [
          { transactionId: 92111, date: '2026-11-16T10:00:00.000Z', amount: 1200 },
          { transactionId: 92112, date: '2026-11-18T10:00:00.000Z', amount: 1200 },
        ],
      },
      transactionCount: 2,
      commissionEur: 12.4,
      bonusChf: 0,
      organizationName: 'Synthetische Beispiel Holding und Beteiligungsverwaltungsgesellschaft AG',
    },
  ],
};

const COMMISSION = {
  totalChf: 123.12,
  completeChf: 103.12,
  openChf: 20,
  failedChf: 0,
  openCreditEur: 21,
  commissions: [
    { id: 92302, date: '2026-12-01T03:00:00.000Z', amountChf: 20, amountEur: 21, state: 'Created' },
    {
      id: 92301,
      date: '2026-11-26T03:00:00.000Z',
      customerAddress: '0x1111111111111111111111111111111111111111',
      transactionId: 92101,
      amount: 0.00118,
      asset: 'BTC',
      amountChf: 103.12,
      amountEur: 110,
      state: 'Complete',
      outputDate: '2026-11-26T08:00:00.000Z',
    },
  ],
};

const DETAIL = {
  address: '0x1111111111111111111111111111111111111111',
  transactions: [
    {
      id: 92102,
      date: '2026-11-30T12:00:00.000Z',
      inputAmount: 50,
      inputAsset: 'EUR',
      state: 'Pending',
      onboardingFeeCharged: false,
    },
    {
      id: 92101,
      date: '2026-11-25T10:00:00.000Z',
      inputAmount: 1000,
      inputAsset: 'CHF',
      state: 'PaidOut',
      feeAmount: 412.5,
      feeAsset: 'CHF',
      feeAmountChf: 412.5,
      onboardingFeeCharged: true,
      commissionEur: 4.75,
      outputDate: '2026-11-25T14:00:00.000Z',
    },
  ],
  commissions: [COMMISSION.commissions[1]],
};

// The dashboard's own role by default: only a VipPartner session sees the customer names the API sends. The case of a
// caller the API does not attribute customers to is an Admin session, which sees no names.
function jwt(role: 'VipPartner' | 'Admin' = 'VipPartner'): string {
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${encode({ alg: 'none', typ: 'JWT' })}.${encode({
    account: PARTNER_ACCOUNT,
    user: PARTNER_ACCOUNT,
    role,
    exp: Math.floor(Date.now() / 1000) + 3600,
  })}.synthetic`;
}

async function fulfillJson(route: Route, body: unknown, status = 200): Promise<void> {
  await route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
}

interface Answer {
  status: number;
  body: unknown;
}

const ok = (body: unknown): Answer => ({ status: 200, body });

// The account-wide overview of the API (backend switch partnerAccountOverview): two refs of the partner account, the
// customer accounts next to the wallets, the commission per ref, more commissions and buys than one page holds, and a
// customer of the other ref whose fee the caller does not manage.
const ACCOUNT_CUSTOMERS = {
  total: 3,
  accountTotal: 2,
  customers: [
    { ...CUSTOMERS.customers[0], ref: '123-456', canManageOnboardingFee: true },
    { ...CUSTOMERS.customers[3], ref: '000-044', canManageOnboardingFee: false },
    { ...CUSTOMERS.customers[2], ref: '123-456', canManageOnboardingFee: true },
  ],
};

// The same customers with five-digit commission and bonus on the first one, the widest amounts a row must hold.
const LARGE_ACCOUNT_CUSTOMERS = {
  ...ACCOUNT_CUSTOMERS,
  customers: [
    { ...ACCOUNT_CUSTOMERS.customers[0], commissionEur: 12345.67, bonusChf: 12345.67 },
    ...ACCOUNT_CUSTOMERS.customers.slice(1),
  ],
};

const ACCOUNT_COMMISSION = {
  ...COMMISSION,
  commissions: [
    { ...COMMISSION.commissions[0], ref: '000-044' },
    { ...COMMISSION.commissions[1], ref: '123-456' },
  ],
  commissionTotal: 140,
  refs: [
    {
      ref: '123-456',
      address: '0x0000000000000000000000000000000000000001',
      totalChf: 103.12,
      completeChf: 103.12,
      openChf: 0,
      failedChf: 0,
      openCreditEur: 15,
    },
    {
      ref: '000-044',
      address: '0x0000000000000000000000000000000000000044',
      totalChf: 20,
      completeChf: 0,
      openChf: 20,
      failedChf: 0,
      openCreditEur: 6,
    },
  ],
};

const ACCOUNT_DETAIL = {
  ...DETAIL,
  ref: '123-456',
  transactionTotal: 120,
  commissions: [{ ...COMMISSION.commissions[1], ref: '123-456' }],
  commissionTotal: 1,
};

interface SyntheticApi {
  unexpectedRequests: string[];
  seenGets: string[];
}

// The answer to an assignment or a removal: an empty 200 brings the page to its notice, a refusal to the dialog's
// message. Which request the page sends is no outcome this spec proves (e2e-stack/specs/partner.spec.ts does).
const STORED: Answer = { status: 200, body: '' };
const REFUSED: Answer = {
  status: 409,
  body: { statusCode: 409, message: 'The customer is attributed to another referral code.' },
};

interface SyntheticOptions {
  detail?: unknown;
  // The API's decisions for the session; the page follows them, not the role.
  canViewPartnerCustomerOverview?: boolean;
  partnerOnboardingFeeAttributesToCaller?: boolean;
  write?: Answer;
}

async function installSyntheticApi(
  page: Page,
  customers: Answer,
  commission: Answer,
  {
    detail = DETAIL,
    canViewPartnerCustomerOverview = true,
    partnerOnboardingFeeAttributesToCaller = true,
    write = STORED,
  }: SyntheticOptions = {},
): Promise<SyntheticApi> {
  const api: SyntheticApi = { unexpectedRequests: [], seenGets: [] };

  await page.route('**/v1/**', async (route) => {
    if (isInviteConfigRequest(route)) return fulfillInviteSwitchesOff(route);
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (request.method() === 'GET') api.seenGets.push(path);

    if (request.method() === 'GET' && path === '/v1/partner/customers') {
      await fulfillJson(route, customers.body, customers.status);
      return;
    }

    if (request.method() === 'GET' && path === '/v1/partner/commission') {
      await fulfillJson(route, commission.body, commission.status);
      return;
    }

    if (request.method() === 'GET' && path === '/v1/partner/customer') {
      await fulfillJson(route, detail);
      return;
    }

    if (['PUT', 'DELETE'].includes(request.method()) && path === '/v1/partner/onboardingFee') {
      if (write.body === '') await route.fulfill({ status: write.status, body: '' });
      else await fulfillJson(route, write.body, write.status);
      return;
    }

    if (
      request.method() === 'GET' &&
      ['/v1/language', '/v1/fiat', '/v1/asset', '/v1/bankAccount', '/v1/country'].includes(path)
    ) {
      await fulfillJson(route, []);
      return;
    }

    if (request.method() === 'GET' && path === '/v1/setting/infoBanner') {
      await fulfillJson(route, null);
      return;
    }

    // The app reports a failed request to the API whenever it has an API address (as in the visual gate
    // and in production): the error report is no data request of the screen.
    if (request.method() === 'POST' && path === '/v1/log/clientError') {
      await fulfillJson(route, {});
      return;
    }

    api.unexpectedRequests.push(`${request.method()} ${path}`);
    await route.fulfill({
      status: 501,
      contentType: 'application/json',
      body: JSON.stringify({ error: 'Unexpected test request' }),
    });
  });

  await page.route('**/v2/**', async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;

    if (request.method() === 'GET' && path === '/v2/user') {
      await fulfillJson(route, {
        id: PARTNER_ACCOUNT,
        accountId: PARTNER_ACCOUNT, // the account of the JWT: the app drops a user answer of any other account
        activeAddress: { address: '0x0000000000000000000000000000000000000001' },
        addresses: [],
        kyc: { level: 50, status: 'Completed' },
        language: { id: 1, name: 'English', symbol: 'EN' },
        // The API's decisions for a VipPartner session: the screen and the overview follow them; the role decides only
        // whether the customer names are shown.
        capabilities: {
          canManagePartnerOnboardingFee: true,
          partnerOnboardingFeeAttributesToCaller,
          canManageAccountOnboardingFee: false,
          canViewPartnerCustomerOverview,
        },
      });
      return;
    }

    api.unexpectedRequests.push(`${request.method()} ${path}`);
    await route.fulfill({
      status: 501,
      contentType: 'application/json',
      body: JSON.stringify({ error: 'Unexpected test request' }),
    });
  });

  return api;
}

// The page is ready once its actions by address show; they are there in both branches of the capability.
async function gotoScreen(
  page: Page,
  viewport: Viewport = 'desktop',
  role: 'VipPartner' | 'Admin' = 'VipPartner',
): Promise<void> {
  await page.setViewportSize(VIEWPORTS[viewport]);
  await page.goto(`/partner/onboarding-fee?session=${jwt(role)}`);
  await page.waitForLoadState('networkidle');
  await expect(page.getByRole('button', { name: 'Assign by address', exact: true })).toBeVisible({ timeout: 20000 });
}

function customerItem(page: Page, address: string): Locator {
  return page.getByTestId('partner-customer').filter({ hasText: address });
}

function overview(page: Page): Locator {
  return page.getByTestId('partner-customer-overview');
}

// Nothing is wider than the page.
async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  const overflow = await page.locator('.dfx-wallet-scroll').evaluate((node) => node.scrollWidth - node.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
}

// One line of text-sm or text-xs is at most about 20 px high; a second line makes it 40.
const ONE_LINE = 26;

// Where the text of an amount lies inside its cell: the rendered text itself (a Range), not the box of its element, which
// a flex column stretches to the cell whatever the text needs. The digits are the last part of the amount.
interface FigurePlace {
  left: number;
  right: number;
  textRight: number;
  digitsHeight: number;
}

async function figurePlace(cell: Locator): Promise<FigurePlace> {
  return cell.evaluate((node) => {
    const value = node.querySelector('span.tabular-nums');
    if (!value) throw new Error('the cell shows no amount');
    const range = document.createRange();
    range.selectNodeContents(value);
    const text = range.getBoundingClientRect();
    const box = node.getBoundingClientRect();
    const digits = (value.lastElementChild ?? value).getBoundingClientRect();
    return {
      left: text.left - box.left,
      right: box.right - text.right,
      textRight: text.right,
      digitsHeight: digits.height,
    };
  });
}

// Every customer row is compact, at every width and in every language: its address takes one line, the text of each
// amount stays inside its cell with its digits on one line, the row is not wider than itself, and no action leaves its
// cell. In the table (from 1024 px) the actions begin after the Bonus value, and the amounts of the Commission and the
// Bonus column end at the same right edge from row to row.
async function expectCompactRows(page: Page): Promise<void> {
  const rows = page.getByTestId('partner-customer');
  const count = await rows.count();
  expect(count).toBeGreaterThan(0);
  const width = page.viewportSize()?.width ?? 0;
  const columnRight: Record<string, Set<number>> = {
    'partner-customer-commission': new Set(),
    'partner-customer-bonus': new Set(),
  };
  for (let index = 0; index < count; index++) {
    const row = rows.nth(index);
    const address = await row.locator('p.font-mono').first().boundingBox();
    if (!address) throw new Error(`row ${index} shows no address`);
    expect(address.height).toBeLessThan(ONE_LINE);
    // The shortened address shows whole: no ellipsis cuts it further.
    expect(
      await row
        .locator('p.font-mono')
        .first()
        .evaluate((node) => node.scrollWidth <= node.clientWidth),
    ).toBe(true);

    // Nothing of the row runs out of it (its card clips what does, so the page could not show it).
    expect(await row.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);

    for (const testId of Object.keys(columnRight)) {
      const place = await figurePlace(row.getByTestId(testId));
      expect(place.left).toBeGreaterThanOrEqual(-0.5);
      expect(place.right).toBeGreaterThanOrEqual(-0.5);
      expect(place.digitsHeight).toBeLessThan(ONE_LINE);
      if (width >= 1024) columnRight[testId].add(Math.round(place.textRight));
    }

    const actions = row.getByTestId('partner-customer-actions');
    const cell = await actions.boundingBox();
    if (!cell) throw new Error(`row ${index} has no action cell`);
    const buttons = actions.getByRole('button');
    for (let b = 0; b < (await buttons.count()); b++) {
      const box = await buttons.nth(b).boundingBox();
      if (!box) throw new Error(`button ${b} of row ${index} is not shown`);
      expect(box.x).toBeGreaterThanOrEqual(cell.x - 0.5);
      expect(box.x + box.width).toBeLessThanOrEqual(cell.x + cell.width + 0.5);
    }

    if (width >= 1024) {
      const bonus = await row.getByTestId('partner-customer-bonus').boundingBox();
      if (!bonus) throw new Error(`row ${index} has no bonus cell`);
      expect(cell.x).toBeGreaterThanOrEqual(bonus.x + bonus.width);
    }
  }
  if (width >= 1024) for (const edges of Object.values(columnRight)) expect(edges.size).toBe(1);
}

function dialog(page: Page, name: string): Locator {
  return page.getByRole('dialog', { name, exact: true });
}

// The app scrolls inside its own layout, not the document, so a page screenshot (even fullPage) shows only the top of
// the page. A region taller than the visible part of the layout's scroll container would be cut off in its
// screenshot: the viewport first grows by the hidden part, so the container shows the whole page.
async function expectRegionScreenshot(page: Page, region: Locator, name: string): Promise<void> {
  const hidden = await page.locator('.dfx-wallet-scroll').evaluate((node) => node.scrollHeight - node.clientHeight);
  const viewport = page.viewportSize();
  if (viewport === null) throw new Error(`viewport is missing before ${name}`);
  if (hidden > 0) await page.setViewportSize({ width: viewport.width, height: viewport.height + hidden });
  await expect(region).toHaveScreenshot(name);
}

test.describe('Partner onboarding fee with the customer overview - Visual Regression Tests', () => {
  for (const viewport of ['desktop', 'mobile'] as const) {
    test(`1. the customers with their fee state and the commission (${viewport})`, async ({ page }) => {
      const api = await installSyntheticApi(page, ok(CUSTOMERS), ok(COMMISSION));

      await gotoScreen(page, viewport);

      await expect(page.getByRole('heading', { name: 'Your customers', exact: true })).toBeVisible({ timeout: 20000 });
      const charged = customerItem(page, CUSTOMERS.customers[0].address);
      // The row shortens the address and keeps the charges for the details; the repeated charge warns in the row.
      await expect(charged.getByText('0x111111…111111', { exact: true })).toBeVisible();
      await expect(charged.getByText('CHF 400 on transaction 92101 (25.11.2026)', { exact: true })).toHaveCount(0);
      await expect(customerItem(page, CUSTOMERS.customers[2].address).getByText('Not assigned')).toBeVisible();
      // The names the API sent stand in the collapsed row below the address; a customer without them shows none.
      await expect(charged.getByTestId('vip-partner-customer-name').locator('p')).toHaveText([
        'Ada Example',
        'Example Trading AG',
      ]);
      const names = (index: number) =>
        customerItem(page, CUSTOMERS.customers[index].address).getByTestId('vip-partner-customer-name');
      await expect(names(1)).toHaveText('Max Mustermann-Beispielhausen');
      await expect(names(2)).toHaveCount(0);
      await expect(names(3)).toHaveText('Synthetische Beispiel Holding und Beteiligungsverwaltungsgesellschaft AG');
      await expect(
        customerItem(page, CUSTOMERS.customers[3].address).getByText('Charged 2 times', { exact: true }),
      ).toBeVisible();
      await expect(page.getByRole('button', { name: 'Show more', exact: true })).toBeVisible();
      // The table and the cards are one list: every customer once, whatever the width.
      await expect(page.getByTestId('partner-customer')).toHaveCount(4);
      await expectCompactRows(page);
      await expectNoHorizontalOverflow(page);

      await expectRegionScreenshot(page, overview(page), `partner-onboarding-fee-01-customers-${viewport}.png`);

      expect(api.unexpectedRequests).toEqual([]);
    });
  }

  // German has long labels ("Zugewiesen, noch nicht abgezogen", "Über Empfehlungscode verwaltet"): the rows stay
  // compact from the smallest phone to the smallest table, with the account-wide overview's ref and its note in the
  // row. The browser speaks German too, so the page does not depend on the timing of the visit language (#2212).
  test.describe('in German', () => {
    test.use({ locale: 'de-DE' });

    for (const width of [320, 390, 768, 1024, 1280]) {
      test(`1c. the rows stay compact (${width} px)`, async ({ page }) => {
        const api = await installSyntheticApi(page, ok(LARGE_ACCOUNT_CUSTOMERS), ok(ACCOUNT_COMMISSION), {
          detail: ACCOUNT_DETAIL,
        });
        // Registered after the synthetic API, so it answers the languages first.
        await page.route('**/v1/language', (route) =>
          fulfillJson(route, [
            { id: 1, name: 'English', symbol: 'EN', foreignName: 'English', enable: true },
            { id: 2, name: 'German', symbol: 'DE', foreignName: 'Deutsch', enable: true },
          ]),
        );

        await page.setViewportSize({ width, height: 800 });
        await page.goto(`/partner/onboarding-fee?session=${jwt()}&lang=de`);
        await page.waitForLoadState('networkidle');
        await expect(page.getByRole('button', { name: 'Gebühr zuweisen', exact: true }).first()).toBeVisible({
          timeout: 20000,
        });
        await expect(page.getByText('Über Empfehlungscode verwaltet', { exact: true })).toBeVisible();
        await expect(page.getByText('2-mal abgezogen', { exact: true })).toBeVisible();

        await expectCompactRows(page);
        await expectNoHorizontalOverflow(page);
        if (width === 320 || width === 1024)
          await expectRegionScreenshot(page, overview(page), `partner-onboarding-fee-21-compact-de-${width}.png`);

        expect(api.unexpectedRequests).toEqual([]);
      });
    }
  });

  test('2. the details of a customer and the search', async ({ page }) => {
    const api = await installSyntheticApi(page, ok(CUSTOMERS), ok(COMMISSION));

    await gotoScreen(page);

    const charged = customerItem(page, CUSTOMERS.customers[0].address);
    await charged.getByRole('button', { name: 'Show details', exact: true }).click();
    await expect(charged.getByText('Onboarding fee charged', { exact: true })).toBeVisible({ timeout: 10000 });
    await expect(charged.getByText('Paid out', { exact: true })).toBeVisible();
    // The details hold the full address and every charge.
    await expect(charged.locator('code').getByText(CUSTOMERS.customers[0].address, { exact: true })).toBeVisible();
    await expect(charged.getByText('CHF 400 on transaction 92101 (25.11.2026)', { exact: true })).toBeVisible();

    await expectRegionScreenshot(page, overview(page), 'partner-onboarding-fee-02-details.png');

    const search = page.getByRole('searchbox', { name: 'Search customers' });
    await search.fill('BC1QEXAMPLE');
    await expect(page.getByTestId('partner-customer')).toHaveCount(1);
    await expect(customerItem(page, CUSTOMERS.customers[1].address)).toBeVisible();
    await expect(
      page.getByText('The search covers the 4 loaded customers. Show more to search all 25.', { exact: true }),
    ).toBeVisible();

    await expectRegionScreenshot(page, overview(page), 'partner-onboarding-fee-03-search.png');

    await search.fill('0xunknown');
    await expect(page.getByText('No customer matches your search.', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Clear search', exact: true })).toBeVisible();

    await expectRegionScreenshot(page, overview(page), 'partner-onboarding-fee-13-search-no-match.png');

    expect(api.seenGets).toEqual(
      expect.arrayContaining(['/v1/partner/customers', '/v1/partner/commission', '/v1/partner/customer']),
    );
    expect(api.unexpectedRequests).toEqual([]);
  });

  test('2b. the details of a customer charged twice on a phone', async ({ page }) => {
    const api = await installSyntheticApi(page, ok(CUSTOMERS), ok(COMMISSION));

    await gotoScreen(page, 'mobile');

    const twice = customerItem(page, CUSTOMERS.customers[3].address);
    await twice.getByRole('button', { name: 'Show details', exact: true }).click();
    await expect(twice.getByText('Paid out', { exact: true })).toBeVisible({ timeout: 10000 });
    await expect(twice.getByText('The onboarding fee was charged 2 times.', { exact: true })).toBeVisible();
    await expect(twice.getByText(/^CHF 1.200 on transaction 92111 \(16\.11\.2026\)$/)).toBeVisible();
    await expect(twice.getByText(/^CHF 1.200 on transaction 92112 \(18\.11\.2026\)$/)).toBeVisible();
    await expectNoHorizontalOverflow(page);

    await expectRegionScreenshot(page, twice, 'partner-onboarding-fee-22-details-mobile.png');

    expect(api.unexpectedRequests).toEqual([]);
  });

  for (const viewport of ['desktop', 'mobile'] as const) {
    test(`3. assign the fee of a listed customer in the dialog (${viewport})`, async ({ page }) => {
      const api = await installSyntheticApi(page, ok(CUSTOMERS), ok(COMMISSION));
      const assigned = CUSTOMERS.customers[1].address;

      await gotoScreen(page, viewport);

      await customerItem(page, assigned).getByRole('button', { name: 'Assign fee', exact: true }).click();
      const assign = dialog(page, 'Assign onboarding fee');
      // The address of the row in full, wrapped, also on a phone.
      await expect(assign.getByLabel('Customer address', { exact: true })).toHaveText(assigned);
      const amount = assign.getByLabel('Onboarding fee (CHF)', { exact: true });
      await expect(amount).toHaveValue('800');
      await expect(amount).toBeFocused();
      await expect(assign.getByText('The customer is attributed to your referral code.')).toBeVisible();

      await expect(page).toHaveScreenshot(`partner-onboarding-fee-04-assign-dialog-${viewport}.png`);

      // An amount outside the range is named once the field is left, and Assign stays disabled.
      await amount.fill('0');
      await amount.blur();
      await expect(assign.getByText(/^Enter a whole CHF amount between 1 and 1.000.000\.$/)).toBeVisible();
      await expect(assign.getByRole('button', { name: 'Assign', exact: true })).toBeDisabled();

      await expect(page).toHaveScreenshot(`partner-onboarding-fee-05-assign-invalid-${viewport}.png`);

      await amount.fill('900');
      await assign.getByRole('button', { name: 'Assign', exact: true }).click();
      await expect(page.getByText(`Onboarding fee of CHF 900 assigned to ${assigned}.`, { exact: true })).toBeVisible();

      await expect(page).toHaveScreenshot(`partner-onboarding-fee-06-assigned-${viewport}.png`);

      expect(api.unexpectedRequests).toEqual([]);
    });

    test(`4. the removal question of a listed customer and the notice after it (${viewport})`, async ({ page }) => {
      const api = await installSyntheticApi(page, ok(CUSTOMERS), ok(COMMISSION));
      const assigned = CUSTOMERS.customers[1].address;

      await gotoScreen(page, viewport);

      await customerItem(page, assigned).getByRole('button', { name: 'Remove fee', exact: true }).click();
      const remove = dialog(page, 'Remove onboarding fee');
      await expect(remove.getByText(`Remove the onboarding fee of ${assigned}?`, { exact: true })).toBeVisible();
      await expect(remove.getByRole('button', { name: 'Cancel', exact: true })).toBeFocused();

      await expect(page).toHaveScreenshot(`partner-onboarding-fee-07-remove-question-${viewport}.png`);

      await remove.getByRole('button', { name: 'Remove', exact: true }).click();
      await expect(page.getByText(`Onboarding fee of ${assigned} removed.`, { exact: true })).toBeVisible();

      await expect(page).toHaveScreenshot(`partner-onboarding-fee-16-removed-${viewport}.png`);

      expect(api.unexpectedRequests).toEqual([]);
    });

    test(`4b. the API refuses an assignment and a removal (${viewport})`, async ({ page }) => {
      const api = await installSyntheticApi(page, ok(CUSTOMERS), ok(COMMISSION), { write: REFUSED });
      const assigned = CUSTOMERS.customers[1].address;
      const message = (REFUSED.body as { message: string }).message;

      await gotoScreen(page, viewport);

      await customerItem(page, assigned).getByRole('button', { name: 'Assign fee', exact: true }).click();
      const assign = dialog(page, 'Assign onboarding fee');
      await assign.getByRole('button', { name: 'Assign', exact: true }).click();
      await expect(assign.getByRole('alert')).toHaveText(message);

      await expect(page).toHaveScreenshot(`partner-onboarding-fee-15-assign-refused-${viewport}.png`);

      await page.keyboard.press('Escape');
      await customerItem(page, assigned).getByRole('button', { name: 'Remove fee', exact: true }).click();
      const remove = dialog(page, 'Remove onboarding fee');
      await remove.getByRole('button', { name: 'Remove', exact: true }).click();
      await expect(remove.getByRole('alert')).toHaveText(message);

      await expect(page).toHaveScreenshot(`partner-onboarding-fee-17-remove-refused-${viewport}.png`);

      expect(api.unexpectedRequests).toEqual([]);
    });
  }

  test('5. a partner without customers, and an overview that cannot be loaded', async ({ page }) => {
    const empty = await installSyntheticApi(
      page,
      ok({ total: 0, customers: [] }),
      ok({ totalChf: 0, completeChf: 0, openChf: 0, failedChf: 0, openCreditEur: 0, commissions: [] }),
    );

    await gotoScreen(page);

    await expect(page.getByText('You have no customers yet.', { exact: true })).toBeVisible({ timeout: 20000 });
    await expect(page.getByText('No commission yet.', { exact: true })).toBeVisible();

    await expectRegionScreenshot(page, overview(page), 'partner-onboarding-fee-08-empty.png');
    expect(empty.unexpectedRequests).toEqual([]);

    await page.unrouteAll({ behavior: 'wait' });
    const failing = await installSyntheticApi(
      page,
      { status: 500, body: { statusCode: 500, message: 'Customers could not be read' } },
      // The switched-off API answers a bare 404.
      { status: 404, body: { statusCode: 404, message: 'Not Found' } },
    );
    await gotoScreen(page);

    await expect(page.getByText('Customers could not be read', { exact: true })).toBeVisible({ timeout: 20000 });
    await expect(page.getByText('The onboarding fee API is switched off.', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Retry', exact: true })).toBeVisible();

    await expectRegionScreenshot(page, overview(page), 'partner-onboarding-fee-09-errors.png');

    // A failed request is reported to the API; that report is the only other request.
    expect(failing.unexpectedRequests).toEqual([]);
  });

  test('6. the account-wide overview of a partner account with two refs', async ({ page }) => {
    const api = await installSyntheticApi(page, ok(ACCOUNT_CUSTOMERS), ok(ACCOUNT_COMMISSION), {
      detail: ACCOUNT_DETAIL,
    });

    await gotoScreen(page);

    await expect(page.getByText('Wallets: 3, customer accounts: 2', { exact: true })).toBeVisible({ timeout: 20000 });
    await expect(page.getByText('Commission per ref', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Show more commissions', exact: true })).toBeVisible();
    const otherRef = customerItem(page, ACCOUNT_CUSTOMERS.customers[1].address);
    await expect(otherRef.getByText('Managed via ref', { exact: true })).toBeVisible();
    await expect(otherRef.getByRole('button', { name: 'Assign fee', exact: true })).toHaveCount(0);
    await expectCompactRows(page);

    const own = customerItem(page, ACCOUNT_CUSTOMERS.customers[0].address);
    await own.getByRole('button', { name: 'Show details', exact: true }).click();
    await expect(own.getByRole('button', { name: 'Show more history', exact: true })).toBeVisible({ timeout: 10000 });

    await expectRegionScreenshot(page, overview(page), 'partner-onboarding-fee-10-account-wide.png');

    expect(api.unexpectedRequests).toEqual([]);
  });

  test('6b. a caller the API does not attribute customers to (Admin): no referral sentence', async ({ page }) => {
    const api = await installSyntheticApi(page, ok(CUSTOMERS), ok(COMMISSION), {
      partnerOnboardingFeeAttributesToCaller: false,
    });

    await gotoScreen(page, 'desktop', 'Admin');

    await expect(
      page.getByText('Enter the wallet address of your customer and the onboarding fee.', { exact: true }),
    ).toBeVisible();
    await expect(page.getByText(/attributed to your referral code/)).toHaveCount(0);
    // An Admin session is no VipPartner: the rows show no names, even where the answer held them.
    await expect(page.getByTestId('partner-customer').first()).toBeVisible();
    await expect(page.getByTestId('vip-partner-customer-name')).toHaveCount(0);
    await customerItem(page, CUSTOMERS.customers[1].address).getByRole('button', { name: 'Assign fee' }).click();
    const assign = dialog(page, 'Assign onboarding fee');
    await expect(assign.getByLabel('Onboarding fee (CHF)', { exact: true })).toBeFocused();
    await expect(assign.getByText(/attributed to your referral code/)).toHaveCount(0);

    await expect(page).toHaveScreenshot('partner-onboarding-fee-19-assign-no-attribution.png');

    expect(api.unexpectedRequests).toEqual([]);
  });

  for (const viewport of ['desktop', 'mobile'] as const) {
    test(`7. without the overview: the actions by wallet address and no customer request (${viewport})`, async ({
      page,
    }) => {
      const api = await installSyntheticApi(page, ok(CUSTOMERS), ok(COMMISSION), {
        canViewPartnerCustomerOverview: false,
      });

      await gotoScreen(page, viewport);

      await expect(page.getByRole('heading', { name: 'Manage by wallet address', exact: true })).toBeVisible();
      await expect(overview(page)).toHaveCount(0);

      await expect(page).toHaveScreenshot(`partner-onboarding-fee-11-by-address-${viewport}.png`);

      // Remove by address: the address step first.
      await page.getByRole('button', { name: 'Remove by address', exact: true }).click();
      const remove = dialog(page, 'Remove onboarding fee');
      await expect(remove.getByLabel('Customer address', { exact: true })).toBeFocused();

      await expect(page).toHaveScreenshot(`partner-onboarding-fee-18-remove-by-address-${viewport}.png`);

      await page.keyboard.press('Escape');
      await page.getByRole('button', { name: 'Assign by address', exact: true }).click();
      const assign = dialog(page, 'Assign onboarding fee');
      const address = assign.getByLabel('Customer address', { exact: true });
      await expect(address).toBeFocused();

      await expect(page).toHaveScreenshot(`partner-onboarding-fee-12-assign-by-address-${viewport}.png`);

      // Both fields left empty, the way a visitor leaves them: each names what is missing. (Enter sends nothing while
      // Assign is disabled.)
      const amount = assign.getByLabel('Onboarding fee (CHF)', { exact: true });
      await address.blur();
      await amount.focus();
      await amount.blur();
      await expect(address).toHaveAttribute('aria-invalid', 'true');
      await expect(amount).toHaveAttribute('aria-invalid', 'true');

      await expect(page).toHaveScreenshot(`partner-onboarding-fee-14-assign-required-${viewport}.png`);

      expect(api.seenGets.filter((path) => path.startsWith('/v1/partner/'))).toEqual([]);
      expect(api.unexpectedRequests).toEqual([]);
    });
  }
});
