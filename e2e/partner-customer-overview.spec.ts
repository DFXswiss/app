import { expect, Locator, Page, Route, test } from './visual/fixtures';
import { fulfillInviteSwitchesOff, isInviteConfigRequest } from './helpers/invite-config';

/**
 * E2E Visual Regression Tests: Partner customer overview
 *
 * Route: /partner/onboarding-fee, the overview below the onboarding-fee forms; the synthetic /v2/user grants the
 * capabilities canManagePartnerOnboardingFee and canViewPartnerCustomerOverview.
 *
 * Auth and data are fully synthetic: a JWT with role Partner is built in the test, and every `/v1` and `/v2`
 * request is answered by the test. No backend is needed. Unexpected requests are collected and asserted
 * empty. The dates shown are dates of the fixtures, not of today, so the clock is not fixed.
 *
 * Case 5 answers with the optional fields of the API's account-wide overview (refs, account count, commission per
 * ref, history totals, fee capability per customer).
 *
 * This spec only brings the screen into the state it photographs (handbook baseline). The real test of the
 * overview runs against the real API and database in e2e-stack/specs/partner.spec.ts.
 */

const PARTNER_ACCOUNT = 9201;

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
    },
    {
      address: 'bc1qexampleexampleexampleexampleexample0000',
      registered: '2026-11-28T09:00:00.000Z',
      onboardingFee: { state: 'Assigned', amount: 800, chargeCount: 0, charges: [] },
      transactionCount: 0,
      commissionEur: 0,
      bonusChf: 0,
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

function jwt(): string {
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${encode({ alg: 'none', typ: 'JWT' })}.${encode({
    account: PARTNER_ACCOUNT,
    user: PARTNER_ACCOUNT,
    role: 'Partner',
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

async function installSyntheticApi(
  page: Page,
  customers: Answer,
  commission: Answer,
  detail: unknown = DETAIL,
): Promise<{ unexpectedRequests: string[]; seenGets: string[] }> {
  const unexpectedRequests: string[] = [];
  const seenGets: string[] = [];

  await page.route('**/v1/**', async (route) => {
    if (isInviteConfigRequest(route)) return fulfillInviteSwitchesOff(route);
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (request.method() === 'GET') seenGets.push(path);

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

    unexpectedRequests.push(`${request.method()} ${path}`);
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
        activeAddress: { address: '0x0000000000000000000000000000000000000001' },
        addresses: [],
        kyc: { level: 50, status: 'Completed' },
        language: { id: 1, name: 'English', symbol: 'EN' },
        // The API's decisions for a Partner session: the screen and the overview follow them, not the role.
        capabilities: {
          canManagePartnerOnboardingFee: true,
          partnerOnboardingFeeAttributesToCaller: true,
          canManageAccountOnboardingFee: false,
          canViewPartnerCustomerOverview: true,
        },
      });
      return;
    }

    unexpectedRequests.push(`${request.method()} ${path}`);
    await route.fulfill({
      status: 501,
      contentType: 'application/json',
      body: JSON.stringify({ error: 'Unexpected test request' }),
    });
  });

  return { unexpectedRequests, seenGets };
}

// The assign form is the top of the screen; the screenshot waits for its amount input. StyledInput neither ties its
// label to the input (no htmlFor) nor puts its `name` on the DOM input, so getByLabel finds nothing: the field is
// found from its label (the nearest ancestor that holds an input), as in partner-onboarding-fee.spec.ts.
async function gotoScreen(page: Page): Promise<void> {
  await page.goto(`/partner/onboarding-fee?session=${jwt()}`);
  await page.waitForLoadState('networkidle');
  const amountInput = page
    .getByText('Onboarding fee (CHF)', { exact: true })
    .first()
    .locator('xpath=ancestor::*[.//input][1]')
    .locator('input')
    .first();
  await expect(amountInput).toBeVisible({ timeout: 20000 });
}

function customerItem(page: Page, address: string) {
  return page.getByTestId('partner-customer').filter({ hasText: address });
}

// The app scrolls inside its own layout, not the document, so a page screenshot (even fullPage) shows only
// the forms at the top. Each screenshot therefore photographs the region its test is about.
function overview(page: Page) {
  return page.getByTestId('partner-customer-overview');
}

function formSection(page: Page, heading: string) {
  return page.locator('section').filter({ has: page.getByRole('heading', { name: heading, exact: true }) });
}

// A region taller than the visible part of the layout's scroll container would be cut off in its screenshot:
// the viewport first grows by the hidden part, so the container shows the whole page.
async function expectRegionScreenshot(page: Page, region: Locator, name: string): Promise<void> {
  const hidden = await page.locator('.dfx-wallet-scroll').evaluate((node) => node.scrollHeight - node.clientHeight);
  const viewport = page.viewportSize();
  if (viewport === null) throw new Error(`viewport is missing before ${name}`);
  if (hidden > 0) await page.setViewportSize({ width: viewport.width, height: viewport.height + hidden });
  await expect(region).toHaveScreenshot(name);
}

test.describe('Partner customer overview - Visual Regression Tests', () => {
  test('1. customers with their fee state, the commission and the details of a customer', async ({ page }) => {
    const { unexpectedRequests, seenGets } = await installSyntheticApi(page, ok(CUSTOMERS), ok(COMMISSION));

    await gotoScreen(page);

    await expect(page.getByRole('heading', { name: 'Your customers', exact: true })).toBeVisible({ timeout: 20000 });
    const charged = customerItem(page, CUSTOMERS.customers[0].address);
    await expect(
      charged.getByText('Onboarding fee: Charged: CHF 400 on transaction 92101 (25.11.2026)', { exact: true }),
    ).toBeVisible();
    await expect(page.getByText('Onboarding fee: Not assigned', { exact: true })).toBeVisible();
    await expect(page.getByText('The onboarding fee was charged 2 times.', { exact: true })).toBeVisible();
    await expect(page.getByText('EUR 21.00', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Show more', exact: true })).toBeVisible();

    await expectRegionScreenshot(page, overview(page), 'partner-customer-overview-01-list.png');

    await charged.getByRole('button', { name: 'Show details', exact: true }).click();
    await expect(charged.getByText('Onboarding fee charged', { exact: true })).toBeVisible({ timeout: 10000 });
    await expect(charged.getByText('Paid out', { exact: true })).toBeVisible();

    await expectRegionScreenshot(page, overview(page), 'partner-customer-overview-02-details.png');

    expect(seenGets).toEqual(
      expect.arrayContaining(['/v1/partner/customers', '/v1/partner/commission', '/v1/partner/customer']),
    );
    expect(unexpectedRequests).toEqual([]);
  });

  test('2. set and remove the fee of a listed customer through the forms', async ({ page }) => {
    const { unexpectedRequests } = await installSyntheticApi(page, ok(CUSTOMERS), ok(COMMISSION));
    const assigned = CUSTOMERS.customers[1].address;

    await gotoScreen(page);

    const item = customerItem(page, assigned);
    await item.getByRole('button', { name: 'Set fee', exact: true }).click();
    const assignSection = formSection(page, 'Assign onboarding fee');
    const assignAddress = assignSection
      .getByText('Customer address', { exact: true })
      .first()
      .locator('xpath=ancestor::*[.//input][1]')
      .locator('input')
      .first();
    await expect(assignAddress).toHaveValue(assigned);

    await expectRegionScreenshot(page, assignSection, 'partner-customer-overview-03-set-fee.png');

    await item.getByRole('button', { name: 'Remove fee', exact: true }).click();
    const removeSection = formSection(page, 'Remove onboarding fee');
    await expect(removeSection.getByText(`Remove the onboarding fee of ${assigned}?`, { exact: true })).toBeVisible();

    await expectRegionScreenshot(page, removeSection, 'partner-customer-overview-04-remove-confirmation.png');

    expect(unexpectedRequests).toEqual([]);
  });

  test('3. a partner without customers and commission', async ({ page }) => {
    const { unexpectedRequests } = await installSyntheticApi(
      page,
      ok({ total: 0, customers: [] }),
      ok({ totalChf: 0, completeChf: 0, openChf: 0, failedChf: 0, openCreditEur: 0, commissions: [] }),
    );

    await gotoScreen(page);

    await expect(page.getByText('You have no customers yet.', { exact: true })).toBeVisible({ timeout: 20000 });
    await expect(page.getByText('No commission yet.', { exact: true })).toBeVisible();

    await expectRegionScreenshot(page, overview(page), 'partner-customer-overview-05-empty.png');

    expect(unexpectedRequests).toEqual([]);
  });

  test('4. the overview cannot be loaded', async ({ page }) => {
    const { unexpectedRequests } = await installSyntheticApi(
      page,
      { status: 500, body: { statusCode: 500, message: 'Customers could not be read' } },
      // The switched-off API answers a bare 404.
      { status: 404, body: { statusCode: 404, message: 'Not Found' } },
    );

    await gotoScreen(page);

    await expect(page.getByText('Customers could not be read', { exact: true })).toBeVisible({ timeout: 20000 });
    await expect(page.getByText('The onboarding fee API is switched off.', { exact: true })).toBeVisible();

    await expectRegionScreenshot(page, overview(page), 'partner-customer-overview-06-errors.png');

    // A failed request is reported to the API; that report is the only other request.
    expect(unexpectedRequests).toEqual([]);
  });

  test('5. the account-wide overview of a partner account with two refs', async ({ page }) => {
    const { unexpectedRequests } = await installSyntheticApi(
      page,
      ok(ACCOUNT_CUSTOMERS),
      ok(ACCOUNT_COMMISSION),
      ACCOUNT_DETAIL,
    );

    await gotoScreen(page);

    await expect(page.getByText('Wallets: 3, customer accounts: 2', { exact: true })).toBeVisible({ timeout: 20000 });
    await expect(page.getByText('Commission per ref', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Show more commissions', exact: true })).toBeVisible();
    const otherRef = customerItem(page, ACCOUNT_CUSTOMERS.customers[1].address);
    await expect(
      otherRef.getByText('The onboarding fee of this customer is managed through its ref.', { exact: true }),
    ).toBeVisible();

    await expectRegionScreenshot(page, overview(page), 'partner-customer-overview-07-account-wide.png');

    const own = customerItem(page, ACCOUNT_CUSTOMERS.customers[0].address);
    await own.getByRole('button', { name: 'Show details', exact: true }).click();
    await expect(own.getByRole('button', { name: 'Show more history', exact: true })).toBeVisible({ timeout: 10000 });

    await expectRegionScreenshot(page, overview(page), 'partner-customer-overview-08-account-wide-details.png');

    expect(unexpectedRequests).toEqual([]);
  });
});
