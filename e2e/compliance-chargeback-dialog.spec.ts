import { fulfillInviteSwitchesOff, isInviteConfigRequest } from './helpers/invite-config';
import { withAccountPermissions, withStaffCapabilities } from './helpers/staff-capabilities';
import { expect, Page, Route, test } from './visual/fixtures';

/**
 * The chargeback dialog of the compliance user screen (src/components/compliance/chargeback-modal.tsx), open on a
 * desktop and a mobile width (CONTRIBUTING.md, "Overlays", rules 4 and 5): resting with the loaded refund data, with
 * the country hint of a country text that names no country, and with the submit hint of a submit attempt that left
 * invalid fields (#1932).
 *
 * The staff session is a synthetic unsigned JWT (`alg: none`, role Admin) whose `GET /v2/user` carries the staff
 * capabilities the API answers an Admin session (e2e/helpers/staff-capabilities.ts). The customer's dossier, the transaction
 * detail and the refund data are synthetic fixtures (fake ids and names), the switches of the invitation flow are off
 * (e2e/helpers/invite-config.ts); every other API call is answered with 501.
 * This spec is only the handbook baseline of the dialog: the chargeback itself is tested in the unit tests
 * (chargeback-modal-danger-button.test.tsx) and in e2e-stack/specs/compliance-cases.spec.ts.
 */

const VIEWPORTS = {
  // tall enough for the whole dialog with its error lines
  desktop: { width: 1280, height: 1200 },
  mobile: { width: 390, height: 844 },
} as const;

const COUNTRY_HINT = 'Please select a country from the list';
const SUBMIT_HINT = 'Please complete the marked fields.';
const UNKNOWN_COUNTRY = 'Atlantis';

const USER_DATA_ID = 322190;
const TX_ID = 326324;
const TX_UID = 'T-CHARGEBACK-DIALOG';

const COUNTRY_CH = {
  id: 1,
  symbol: 'CH',
  name: 'Switzerland',
  foreignName: 'Schweiz',
  kycAllowed: true,
  kycOrganizationAllowed: true,
  nationalityAllowed: true,
  bankAllowed: true,
  cardAllowed: true,
  cryptoAllowed: true,
};
const COUNTRY_DE = { ...COUNTRY_CH, id: 2, symbol: 'DE', name: 'Germany', foreignName: 'Deutschland' };

const USER_DATA = {
  id: USER_DATA_ID,
  created: '2026-07-31T08:00:00.000Z',
  status: 'Active',
  riskStatus: 'Normal',
  kycStatus: 'Completed',
  kycLevel: 50,
  accountType: 'Personal',
  firstname: 'Test',
  surname: 'Customer',
  verifiedName: 'Test Customer',
  mail: 'test.customer@example.com',
  language: { name: 'German', symbol: 'DE' },
  nationality: { name: 'Switzerland', symbol: 'CH' },
};

const DOSSIER = {
  userData: USER_DATA,
  kycFiles: [],
  kycSteps: [],
  kycLogs: [],
  transactions: [
    {
      id: TX_ID,
      uid: TX_UID,
      type: 'BuyCrypto',
      sourceType: 'BankTx',
      inputAmount: 250,
      inputAsset: 'EUR',
      outputAsset: 'BTC',
      amountInChf: 235,
      amlCheck: 'Fail',
      amlReason: 'NameCheckWithoutKyc',
      isCompleted: false,
      created: '2026-07-31T08:30:00.000Z',
    },
  ],
  bankTxs: [],
  cryptoInputs: [],
  ipLogs: [],
  supportIssues: [],
  users: [],
  bankDatas: [],
  buyRoutes: [],
  sellRoutes: [],
  swapRoutes: [],
  virtualIbans: [],
  refRewards: [],
  notifications: [],
  notes: [],
  // the read permissions of the dossier, with the account actions the API grants an Admin session on this account
  // (e2e/helpers/staff-capabilities.ts), among them the editable fields of the 'Edit personal data' form
  permissions: withAccountPermissions(
    {
      viewKycFiles: false,
      viewKycLogs: false,
      viewIpLogs: false,
      viewSupportIssues: false,
      canRequestLimit: false,
      canPerformTransactionActions: true,
      viewRecommendation: false,
    },
    'Admin',
    USER_DATA,
  ),
};

const TX_DETAIL = {
  id: TX_ID,
  uid: TX_UID,
  date: '2026-07-31T08:30:00.000Z',
  type: 'Buy',
  state: 'Failed',
  inputAsset: 'EUR',
  inputAmount: 250,
  inputPaymentMethod: 'Bank',
  outputAsset: 'BTC',
  outputAmount: 0.004,
};

const REFUND = {
  inputAmount: 250,
  inputAsset: { id: 2, name: 'EUR' },
  refundAsset: { id: 2, name: 'EUR' },
  refundAmount: 245,
  fee: { dfx: 3, bank: 1, network: 1 },
};

// The app counts a user only for the account of its session (src/contexts/session-user.context.tsx).
const STAFF_ACCOUNT = 1;

function staffJwt(): string {
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${encode({ alg: 'none', typ: 'JWT' })}.${encode({
    account: STAFF_ACCOUNT,
    user: 1,
    role: 'Admin',
    hardwareKey: 1, // a proven staff session: the hardware-key gate lets it through
    exp: 4102444800,
  })}.synthetic`;
}

async function fulfillJson(route: Route, body: unknown, status = 200): Promise<void> {
  await route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
}

async function installSyntheticApi(page: Page): Promise<string[]> {
  const unexpected: string[] = [];

  await page.route(/\/v[12]\//, async (route) => {
    if (isInviteConfigRequest(route)) return fulfillInviteSwitchesOff(route);
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    const method = request.method();

    if (method === 'GET') {
      if (path === `/v1/support/${USER_DATA_ID}`) return fulfillJson(route, DOSSIER);
      // the signed-in staff member: the clerk name and the own dossier of the header
      if (path === '/v1/support/issue/clerk') return fulfillJson(route, { clerk: 'Test Operator' });
      if (path === '/v1/support/1') return fulfillJson(route, { userData: { verifiedName: 'Test Operator' } });
      if (path === '/v1/country') return fulfillJson(route, [COUNTRY_CH, COUNTRY_DE]);
      if (['/v1/language', '/v1/fiat', '/v1/asset', '/v1/bankAccount'].includes(path)) return fulfillJson(route, []);
      if (path === '/v1/setting/infoBanner') return fulfillJson(route, null);
      if (path === '/v1/transaction/single' && url.searchParams.get('uid') === TX_UID) {
        return fulfillJson(route, TX_DETAIL);
      }
      if (path === `/v1/support/transaction/${TX_ID}/refund`) return fulfillJson(route, REFUND);
      // the staff capabilities of the Admin session: without them the guard of the compliance user screen
      // (canOpenSupportDashboard) sends the page away before the transactions show
      if (path === '/v2/user') {
        return fulfillJson(
          route,
          withStaffCapabilities(
            {
              id: 1,
              accountId: STAFF_ACCOUNT,
              activeAddress: { address: '0x0000000000000000000000000000000000000001' },
              addresses: [],
              kyc: { level: 50, status: 'Completed' },
              language: { id: 1, name: 'English', symbol: 'EN' },
            },
            'Admin',
          ),
        );
      }
    }

    unexpected.push(`${method} ${path}`);
    return fulfillJson(route, { statusCode: 501, message: `No fixture for ${method} ${path}` }, 501);
  });

  return unexpected;
}

test.describe('Compliance chargeback dialog', () => {
  for (const viewport of ['desktop', 'mobile'] as const) {
    test(`${viewport}: resting, country hint and submit hint`, async ({ page }) => {
      await page.setViewportSize(VIEWPORTS[viewport]);
      const unexpected = await installSyntheticApi(page);

      await page.goto(`/compliance/user/${USER_DATA_ID}?session=${encodeURIComponent(staffJwt())}&lang=en`);
      await page.getByText(TX_UID, { exact: true }).click();
      await page.getByRole('button', { name: 'Chargeback', exact: true }).click();

      const dialog = page.getByRole('dialog', { name: 'Transaction refund' });
      await expect(dialog).toBeVisible();
      // the last part of the dialog to appear: the form below the loaded refund data
      const country = dialog.locator('input[name="creditorCountry"]');
      await expect(country).toBeVisible({ timeout: 15_000 });
      await expect(dialog.getByRole('button', { name: 'Close' })).toBeVisible();
      await expect(page).toHaveScreenshot(`compliance-chargeback-dialog-${viewport}-01-resting.png`);

      await country.fill(UNKNOWN_COUNTRY);
      await country.blur();
      const countryHint = dialog.getByText(COUNTRY_HINT);
      await expect(countryHint).toBeVisible();
      await countryHint.scrollIntoViewIfNeeded();
      await expect(page).toHaveScreenshot(`compliance-chargeback-dialog-${viewport}-02-country-hint.png`);

      await dialog.getByRole('button', { name: 'Confirm refund' }).click();
      const submitHint = dialog.getByText(SUBMIT_HINT);
      await expect(submitHint).toBeVisible();
      await submitHint.scrollIntoViewIfNeeded();
      await expect(submitHint).toBeInViewport();
      await expect(page).toHaveScreenshot(`compliance-chargeback-dialog-${viewport}-03-submit-hint.png`);

      expect(unexpected).toEqual([]);
    });
  }
});
