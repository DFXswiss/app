import { fulfillInviteSwitchesOff, isInviteConfigRequest } from './helpers/invite-config';
import { withAccountPermissions, withStaffCapabilities } from './helpers/staff-capabilities';
import { expect, Page, Route, test } from './visual/fixtures';

/**
 * The "Route ändern" dialog of the compliance user screen (src/components/compliance/change-route-dialog.tsx), open on
 * a desktop and a mobile width (CONTRIBUTING.md, "Overlays", rules 4 and 5): resting with the current route and the
 * mail note, with a chosen route, and after a refusal of the API whose reloaded transaction no longer allows the change.
 *
 * The staff session is a synthetic unsigned JWT (`alg: none`, role Admin) whose `GET /v2/user` carries the staff
 * capabilities the API answers an Admin session (e2e/helpers/staff-capabilities.ts). The customer's dossier, the
 * transaction detail and the refusal are synthetic fixtures (fake ids and names), the switches of the invitation flow
 * are off (e2e/helpers/invite-config.ts); every other API call is answered with 501.
 * This spec is only the visual baseline of the dialog: the change itself is tested in the unit tests
 * (compliance-transaction-route-change.test.tsx) and in e2e-stack/specs/compliance-cases.spec.ts.
 */

const VIEWPORTS = {
  desktop: { width: 1280, height: 1200 },
  mobile: { width: 390, height: 844 },
} as const;

const REFUSAL_MESSAGE = 'Cannot update route: payout already in progress or completed';
const REFUSAL_REASON = 'Die Route kann nicht mehr geändert werden: die Auszahlung läuft oder ist abgeschlossen.';

const USER_DATA_ID = 322191;
const TX_ID = 326325;
const TX_UID = 'T-CHANGE-ROUTE-DIALOG';
const BUY_CRYPTO_ID = 118220;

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

const BUY_ROUTES = [
  { id: 7101, bankUsage: 'AAAA-BBBB-CCCC', assetName: 'BTC', blockchain: 'Lightning' },
  { id: 7102, bankUsage: 'DDDD-EEEE-FFFF', assetName: 'BTC', blockchain: 'Bitcoin' },
  { id: 7103, bankUsage: 'GGGG-HHHH-IIII', assetName: 'ETH', blockchain: 'Ethereum' },
].map((route) => ({ ...route, volume: 0, active: true, created: '2026-07-31T08:10:00.000Z' }));

const PENDING_TX = {
  id: TX_ID,
  uid: TX_UID,
  type: 'BuyCrypto',
  sourceType: 'BankTx',
  inputAmount: 250,
  inputAsset: 'EUR',
  outputAsset: 'BTC',
  amountInChf: 235,
  amlCheck: 'Pending',
  isCompleted: false,
  created: '2026-07-31T08:30:00.000Z',
  buyCryptoId: BUY_CRYPTO_ID,
  buyCryptoBuyId: 7101,
  buyCryptoRouteChangeAllowed: true,
  buyCryptoRouteChangeResetsMail: true,
  buyCryptoRouteChangeBuyIds: [7102, 7103],
};

// The transaction after the refused change: its payout started meanwhile.
const PAID_OUT_TX = {
  ...PENDING_TX,
  buyCryptoRouteChangeAllowed: false,
  buyCryptoRouteChangeRefusal: 'PayoutStarted',
  buyCryptoRouteChangeResetsMail: undefined,
  buyCryptoRouteChangeBuyIds: undefined,
};

function dossier(transaction: object): object {
  return {
    userData: USER_DATA,
    kycFiles: [],
    kycSteps: [],
    kycLogs: [],
    transactions: [transaction],
    bankTxs: [],
    cryptoInputs: [],
    ipLogs: [],
    supportIssues: [],
    users: [],
    bankDatas: [],
    buyRoutes: BUY_ROUTES,
    sellRoutes: [],
    swapRoutes: [],
    virtualIbans: [],
    refRewards: [],
    notifications: [],
    notes: [],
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
}

const TX_DETAIL = {
  id: TX_ID,
  uid: TX_UID,
  date: '2026-07-31T08:30:00.000Z',
  type: 'Buy',
  state: 'Processing',
  inputAsset: 'EUR',
  inputAmount: 250,
  inputPaymentMethod: 'Bank',
  outputAsset: 'BTC',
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
  let isRefused = false;

  await page.route(/\/v[12]\//, async (route) => {
    if (isInviteConfigRequest(route)) return fulfillInviteSwitchesOff(route);
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    const method = request.method();

    if (method === 'PUT' && path === `/v1/buyCrypto/${BUY_CRYPTO_ID}`) {
      isRefused = true;
      return fulfillJson(route, { statusCode: 400, message: REFUSAL_MESSAGE, error: 'Bad Request' }, 400);
    }

    if (method === 'GET') {
      if (path === `/v1/support/${USER_DATA_ID}`) {
        return fulfillJson(route, dossier(isRefused ? PAID_OUT_TX : PENDING_TX));
      }
      // the signed-in staff member: the clerk name and the own dossier of the header
      if (path === '/v1/support/issue/clerk') return fulfillJson(route, { clerk: 'Test Operator' });
      if (path === '/v1/support/1') return fulfillJson(route, { userData: { verifiedName: 'Test Operator' } });
      if (['/v1/country', '/v1/language', '/v1/fiat', '/v1/asset', '/v1/bankAccount'].includes(path)) {
        return fulfillJson(route, []);
      }
      if (path === '/v1/setting/infoBanner') return fulfillJson(route, null);
      if (path === '/v1/transaction/single' && url.searchParams.get('uid') === TX_UID) {
        return fulfillJson(route, TX_DETAIL);
      }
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

test.describe('Compliance change route dialog', () => {
  for (const viewport of ['desktop', 'mobile'] as const) {
    test(`${viewport}: resting, chosen route and refused change`, async ({ page }) => {
      await page.setViewportSize(VIEWPORTS[viewport]);
      const unexpected = await installSyntheticApi(page);

      await page.goto(`/compliance/user/${USER_DATA_ID}?session=${encodeURIComponent(staffJwt())}&lang=en`);
      await page.getByText(TX_UID, { exact: true }).click();
      await page.getByRole('button', { name: 'Change route', exact: true }).click();

      const dialog = page.getByRole('dialog', { name: 'Route ändern' });
      await expect(dialog).toBeVisible();
      const confirm = dialog.getByRole('button', { name: 'Change route', exact: true });
      const select = dialog.getByLabel('Neue Kaufroute');
      await expect(dialog.getByText('Aktuelle Route: #7101 · AAAA-BBBB-CCCC · BTC (Lightning)')).toBeVisible();
      await expect(dialog.getByText(/setzt das Mail-Versanddatum zurück/)).toBeVisible();
      await expect(select.locator('option')).toHaveCount(3); // the placeholder and the two targets of the API
      await expect(confirm).toBeDisabled();
      await expect(confirm).toBeInViewport({ ratio: 1 });
      await expect(page).toHaveScreenshot(`compliance-change-route-dialog-${viewport}-01-resting.png`);

      await select.selectOption('7102');
      await expect(confirm).toBeEnabled();
      await expect(page).toHaveScreenshot(`compliance-change-route-dialog-${viewport}-02-selected.png`);

      await confirm.click();
      await expect(dialog.getByText(REFUSAL_MESSAGE)).toBeVisible();
      await expect(dialog.getByText(REFUSAL_REASON)).toBeVisible();
      await expect(select).toHaveCount(0);
      await expect(confirm).toBeDisabled();
      await expect(page).toHaveScreenshot(`compliance-change-route-dialog-${viewport}-03-refused.png`);

      expect(unexpected).toEqual([]);
    });
  }
});
