// Visual variants: admin list, expanded admin assign form, the list of a Support staff member, and the route picker of
// the assign form (several routes, customer search, customer without a route).
import fs from 'node:fs';
import path from 'node:path';
import { expect, Page, Route, test } from './visual/fixtures';
import { fulfillInviteSwitchesOff, isInviteConfigRequest } from './helpers/invite-config';

// The gate builds the app with this switch set. While complianceBankTxStaffAssign is on, Support and Compliance assign
// a credit to a buy route as Admin does (CONTRIBUTING.md, feature switches); with it off only Admin assigns and Support
// sees the list read-only.
const FEATURE_SWITCH_FILE = path.join(__dirname, '../src/config/features/test.json');
const featureSwitches = JSON.parse(fs.readFileSync(FEATURE_SWITCH_FILE, 'utf8')) as Record<string, unknown>;
const STAFF_ASSIGN = featureSwitches.complianceBankTxStaffAssign;
if (STAFF_ASSIGN !== true && STAFF_ASSIGN !== false) {
  throw new Error(`Feature switch "complianceBankTxStaffAssign" in ${FEATURE_SWITCH_FILE} must be true or false`);
}

type UnassignedBankTxFixture = {
  id: number;
  transactionId?: number;
  accountServiceRef: string;
  bookingDate?: string;
  amount: number;
  currency: string;
  creditDebitIndicator?: 'CRDT' | 'DBIT';
  type: string;
  name?: string;
  iban?: string;
  remittanceInfo?: string;
  endToEndId?: string;
  buyCandidateId?: number;
};

const UNASSIGNED_ROW_CREDIT_WITH_CANDIDATE: UnassignedBankTxFixture = {
  id: 501,
  accountServiceRef: 'ASR-SYN-000501',
  bookingDate: '2026-01-15T00:00:00.000Z',
  endToEndId: 'E2E-SYN-000501',
  amount: 250.5,
  currency: 'EUR',
  creditDebitIndicator: 'CRDT',
  name: 'Anna Gutschrift',
  iban: 'CH9300762011623852957',
  remittanceInfo: 'Invoice 2026-0501',
  type: 'Unknown',
  buyCandidateId: 777,
};

const UNASSIGNED_ROW_DEBIT: UnassignedBankTxFixture = {
  id: 502,
  accountServiceRef: 'ASR-SYN-000502',
  bookingDate: '2026-01-16T00:00:00.000Z',
  endToEndId: 'E2E-SYN-000502',
  amount: 100,
  currency: 'CHF',
  creditDebitIndicator: 'DBIT',
  name: 'Bruno Lastschrift',
  iban: 'CH5604835012345678009',
  remittanceInfo: 'Refund request 0502',
  type: 'Unknown',
};

const UNASSIGNED_ROW_MISSING_OPTIONALS: UnassignedBankTxFixture = {
  id: 503,
  accountServiceRef: 'ASR-SYN-000503',
  endToEndId: 'E2E-SYN-000503',
  amount: 42,
  currency: 'EUR',
  creditDebitIndicator: 'CRDT',
  type: 'Unknown',
};

function jwt(role: 'Admin' | 'Support' = 'Admin'): string {
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${encode({ alg: 'none', typ: 'JWT' })}.${encode({
    account: 1,
    user: 1,
    role,
    hardwareKey: 1, // a proven staff session: the hardware-key gate lets it through
    exp: Math.floor(Date.now() / 1000) + 3600,
  })}.synthetic`;
}

async function fulfillJson(route: Route, body: unknown): Promise<void> {
  await route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify(body),
  });
}

async function installSyntheticApi(page: Page): Promise<{ unexpectedRequests: string[] }> {
  const unexpectedRequests: string[] = [];

  await page.route('**/v1/**', async (route) => {
    if (isInviteConfigRequest(route)) return fulfillInviteSwitchesOff(route);
    const request = route.request();
    const path = new URL(request.url()).pathname;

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

    if (request.method() === 'GET' && path === '/v1/bankTx/unassigned') {
      await fulfillJson(route, [
        UNASSIGNED_ROW_CREDIT_WITH_CANDIDATE,
        UNASSIGNED_ROW_DEBIT,
        UNASSIGNED_ROW_MISSING_OPTIONALS,
      ]);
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
        id: 1,
        activeAddress: {
          address: '0x0000000000000000000000000000000000000001',
          wallet: 'DFX',
        },
        addresses: [],
        kyc: { level: 50, status: 'Completed' },
        language: { id: 1, name: 'German', symbol: 'DE' },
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

  return { unexpectedRequests };
}

/**
 * The table lives in an `overflow-x-auto` container and is wider than the layout column, so the
 * browser scrolls it sideways when a control on the right edge is clicked. Left unhandled, the
 * assign form - which sits at the left of the expanded row - ends up cut off in the screenshot.
 * Resetting the scroll before capturing keeps both shots deterministic and shows the form whole.
 */
async function resetHorizontalScroll(page: Page): Promise<void> {
  await page.evaluate(() => {
    document.querySelectorAll('.overflow-x-auto').forEach((el) => (el.scrollLeft = 0));
  });
}

test.describe('Compliance: unassigned bank transactions', () => {
  // formatSwissDate has no timeZone option; fixture dates are absolute UTC.
  test.use({ timezoneId: 'Europe/Zurich' });

  test('renders the unassigned list with the debit row highlighted', async ({ page }) => {
    await page.setViewportSize({ width: 2000, height: 1000 });
    const { unexpectedRequests } = await installSyntheticApi(page);

    await page.goto(`/compliance/bank-tx/unassigned?session=${jwt()}`);
    await page.waitForLoadState('networkidle');

    await expect(page.getByText('Anna Gutschrift')).toBeVisible();
    await expect(page.getByRole('table')).toBeVisible();
    await resetHorizontalScroll(page);

    await expect(page).toHaveScreenshot('compliance-bank-tx-unassigned-01-list.png', {
      fullPage: true,
    });

    expect(unexpectedRequests).toEqual([]);
  });

  test('renders the assign form expanded for an admin', async ({ page }) => {
    await page.setViewportSize({ width: 2000, height: 1000 });
    const { unexpectedRequests } = await installSyntheticApi(page);

    await page.goto(`/compliance/bank-tx/unassigned?session=${jwt()}`);
    await page.waitForLoadState('networkidle');

    await page.getByRole('button', { name: 'Assign' }).first().click();
    await expect(page.getByText('Buy ID')).toBeVisible();
    // Wait on the save button rather than the dropdown placeholder: the placeholder is built from a
    // translated string and therefore changes with the language, while the button only exists once
    // the row's form is open.
    await expect(page.getByRole('button', { name: 'Save' })).toBeVisible();
    await resetHorizontalScroll(page);

    await expect(page).toHaveScreenshot('compliance-bank-tx-unassigned-02-assign-form.png', {
      fullPage: true,
    });

    expect(unexpectedRequests).toEqual([]);
  });

  // Support sees the list with Assign on every row while the switch is on, and read-only while it is off; the
  // screenshot is named after what it shows. The read-only list of Support and Compliance with the switch off is also
  // tested independently of test.json by src/__tests__/compliance-bank-tx-unassigned.screen.test.tsx.
  test(`renders the list for a Support staff member ${STAFF_ASSIGN ? 'with Assign' : 'read-only'}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 2000, height: 1000 });
    const { unexpectedRequests } = await installSyntheticApi(page);

    await page.goto(`/compliance/bank-tx/unassigned?session=${jwt('Support')}`);
    await page.waitForLoadState('networkidle');

    await expect(page.getByText('Anna Gutschrift')).toBeVisible();
    await expect(page.getByRole('table')).toBeVisible();
    // one Assign button per row (three rows) while Support assigns, none while the list is read-only
    await expect(page.getByRole('button', { name: 'Assign' })).toHaveCount(STAFF_ASSIGN ? 3 : 0);
    await expect(page.getByRole('columnheader', { name: 'Assign' })).toHaveCount(STAFF_ASSIGN ? 1 : 0);
    await resetHorizontalScroll(page);

    await expect(page).toHaveScreenshot(
      STAFF_ASSIGN
        ? 'compliance-bank-tx-unassigned-03-support-assign.png'
        : 'compliance-bank-tx-unassigned-03-support-read-only.png',
      { fullPage: true },
    );

    expect(unexpectedRequests).toEqual([]);
  });
});

// The route picker of the assign form, while the API sends the routes of the suggested customer (buyCandidateRoutes,
// DFXswiss/backend switch bankTxRoutePicker): a suggested customer with several routes, the customer search with its
// candidates, and a customer without an active route. All data is synthetic.
const PICKER_ROUTES = [
  { id: 9101, assetName: 'USDC', blockchain: 'Ethereum', bankUsage: 'AAAA-1111-BBBB' },
  { id: 9102, assetName: 'USDT', blockchain: 'Ethereum', bankUsage: 'CCCC-2222-DDDD' },
  { id: 9103, assetName: 'ETH', blockchain: 'Ethereum', bankUsage: 'EEEE-3333-FFFF' },
];

const PICKER_ROW_SUGGESTED = {
  ...UNASSIGNED_ROW_CREDIT_WITH_CANDIDATE,
  id: 601,
  accountServiceRef: 'ASR-SYN-000601',
  name: 'Max Muster',
  remittanceInfo: 'Eingang IP',
  buyCandidateId: undefined,
  buyCandidateUserDataId: 8801,
  buyCandidateReason: 'Iban',
  buyCandidateRoutes: PICKER_ROUTES,
};

const PICKER_ROW_UNKNOWN = {
  ...PICKER_ROW_SUGGESTED,
  id: 602,
  accountServiceRef: 'ASR-SYN-000602',
  buyCandidateUserDataId: undefined,
  buyCandidateReason: undefined,
  buyCandidateRoutes: [],
};

const PICKER_ROW_NO_ROUTE = {
  ...PICKER_ROW_SUGGESTED,
  id: 603,
  accountServiceRef: 'ASR-SYN-000603',
  buyCandidateUserDataId: 8803,
  buyCandidateRoutes: [],
};

async function installRoutePickerApi(page: Page): Promise<{ unexpectedRequests: string[] }> {
  const unexpectedRequests: string[] = [];

  await page.route('**/v1/**', async (route) => {
    if (isInviteConfigRequest(route)) return fulfillInviteSwitchesOff(route);
    const request = route.request();
    const url = new URL(request.url());

    if (
      request.method() === 'GET' &&
      ['/v1/language', '/v1/fiat', '/v1/asset', '/v1/bankAccount', '/v1/country'].includes(url.pathname)
    ) {
      await fulfillJson(route, []);
      return;
    }

    if (request.method() === 'GET' && url.pathname === '/v1/setting/infoBanner') {
      await fulfillJson(route, null);
      return;
    }

    if (request.method() === 'GET' && url.pathname === '/v1/bankTx/unassigned') {
      await fulfillJson(route, [PICKER_ROW_SUGGESTED, PICKER_ROW_UNKNOWN, PICKER_ROW_NO_ROUTE]);
      return;
    }

    if (request.method() === 'GET' && url.pathname === '/v1/support' && url.searchParams.get('key') === 'Muster') {
      await fulfillJson(route, {
        type: 'Name',
        userDatas: [
          { id: 8811, kycStatus: 'Completed', kycLevel: 20, name: 'Erika Muster' },
          { id: 8812, kycStatus: 'Completed', kycLevel: 50, name: 'MUSTER MAX' },
        ],
        bankTx: [],
      });
      return;
    }

    unexpectedRequests.push(`${request.method()} ${url.pathname}`);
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
        id: 1,
        activeAddress: { address: '0x0000000000000000000000000000000000000001', wallet: 'DFX' },
        addresses: [],
        kyc: { level: 50, status: 'Completed' },
        language: { id: 1, name: 'German', symbol: 'DE' },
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

  return { unexpectedRequests };
}

async function openPickerRow(page: Page, rowId: number): Promise<void> {
  await page.goto(`/compliance/bank-tx/unassigned?session=${jwt('Support')}`);
  await page.waitForLoadState('networkidle');
  const row = page.getByRole('cell', { name: String(rowId), exact: true }).locator('..');
  await row.getByRole('button', { name: 'Assign' }).click();
  await expect(page.getByRole('button', { name: 'Save' })).toBeVisible();
}

test.describe('Compliance: unassigned bank transactions, route picker', () => {
  test.use({ timezoneId: 'Europe/Zurich' });

  // Skipped where Support has no assignment in this build (the assign form is the subject of these shots).
  test.beforeEach(() => {
    test.skip(STAFF_ASSIGN !== true, 'Support has no assignment in this build');
  });

  test('renders the suggested customer with several routes to pick from', async ({ page }) => {
    await page.setViewportSize({ width: 2000, height: 1000 });
    const { unexpectedRequests } = await installRoutePickerApi(page);

    await openPickerRow(page, PICKER_ROW_SUGGESTED.id);
    const routeList = page.getByLabel('Buy route', { exact: true });
    await expect(routeList.locator('option')).toHaveCount(4);
    await expect(routeList).toHaveValue('');
    await expect(page.getByRole('button', { name: 'Save' })).toBeDisabled();
    await resetHorizontalScroll(page);

    await expect(page).toHaveScreenshot('compliance-bank-tx-unassigned-04-route-picker.png', { fullPage: true });

    expect(unexpectedRequests).toEqual([]);
  });

  test('renders the customer search with the candidate named like the sender first', async ({ page }) => {
    await page.setViewportSize({ width: 2000, height: 1000 });
    const { unexpectedRequests } = await installRoutePickerApi(page);

    await openPickerRow(page, PICKER_ROW_UNKNOWN.id);
    await expect(page.getByText('Choose a customer first', { exact: true })).toBeVisible();
    await page.getByLabel('Search customer', { exact: true }).fill('Muster');
    await page.getByRole('button', { name: 'Search', exact: true }).click();
    const candidates = page.getByRole('list', { name: 'Customers' }).getByRole('button');
    await expect(candidates).toHaveCount(2);
    await expect(candidates.first()).toContainText('#8812');
    await expect(candidates.first()).toContainText('Name matches sender');
    await resetHorizontalScroll(page);

    await expect(page).toHaveScreenshot('compliance-bank-tx-unassigned-05-customer-search.png', { fullPage: true });

    expect(unexpectedRequests).toEqual([]);
  });

  test('renders a customer without an active route, which cannot be saved', async ({ page }) => {
    await page.setViewportSize({ width: 2000, height: 1000 });
    const { unexpectedRequests } = await installRoutePickerApi(page);

    await openPickerRow(page, PICKER_ROW_NO_ROUTE.id);
    await expect(
      page.getByText('This customer has no active buy route, so the credit cannot be assigned to a buy route.'),
    ).toBeVisible();
    await expect(page.getByRole('button', { name: 'Save' })).toBeDisabled();
    await resetHorizontalScroll(page);

    await expect(page).toHaveScreenshot('compliance-bank-tx-unassigned-06-no-route.png', { fullPage: true });

    expect(unexpectedRequests).toEqual([]);
  });
});
