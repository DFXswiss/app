import { fulfillInviteSwitchesOff, isInviteConfigRequest } from './helpers/invite-config';
import { withAccountPermissions, withStaffCapabilities } from './helpers/staff-capabilities';
import { expect, Page, Route, test } from './visual/fixtures';

/**
 * The dialogs "Transaktion stoppen" and "Transaktion fortsetzen" of the compliance user screen
 * (src/components/compliance/transactions-tab.tsx) on a desktop and a mobile width (CONTRIBUTING.md, "Overlays", rules
 * 4 and 5): after the API refused the action and the reloaded dossier no longer permits transaction actions. The dialog
 * names both, the refusal and the withdrawn permission, and can no longer be confirmed.
 *
 * The staff session is a synthetic unsigned JWT (`alg: none`, role Admin) whose `GET /v2/user` carries the staff
 * capabilities the API answers an Admin session (e2e/helpers/staff-capabilities.ts). The customer's dossier, the
 * transaction detail and the refusals are synthetic fixtures (fake ids and names), the switches of the invitation flow
 * are off (e2e/helpers/invite-config.ts); every other API call is answered with 501.
 * This spec is only the visual baseline of the dialogs: their behaviour is tested in the unit tests
 * (compliance-transactions-tab.test.tsx) and in e2e-stack/specs/compliance-cases.spec.ts.
 */

const VIEWPORTS = {
  desktop: { width: 1280, height: 1200 },
  mobile: { width: 390, height: 844 },
} as const;

const PERMISSION_WITHDRAWN = 'Du darfst auf diesem Konto keine Transaktionen mehr bearbeiten.';

const ACTIONS = {
  stop: {
    title: 'Transaktion stoppen',
    button: 'Stop',
    state: 'Processing',
    refusal: 'Transaction is already stopped',
  },
  resume: {
    title: 'Transaktion fortsetzen',
    button: 'Resume',
    state: 'Stopped',
    refusal: 'Only transactions with passed AML check can be resumed',
  },
} as const;

type Action = keyof typeof ACTIONS;

const USER_DATA_ID = 322192;
const TX_ID = 326326;
const TX_UID = 'T-STOP-RESUME-DIALOG';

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
  buyCryptoId: 118221,
};

function dossier(canPerformTransactionActions: boolean): object {
  return {
    userData: USER_DATA,
    kycFiles: [],
    kycSteps: [],
    kycLogs: [],
    transactions: [PENDING_TX],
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
    permissions: withAccountPermissions(
      {
        viewKycFiles: false,
        viewKycLogs: false,
        viewIpLogs: false,
        viewSupportIssues: false,
        canRequestLimit: false,
        canPerformTransactionActions,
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

async function installSyntheticApi(page: Page, action: Action): Promise<string[]> {
  const unexpected: string[] = [];
  let isRefused = false;

  await page.route(/\/v[12]\//, async (route) => {
    if (isInviteConfigRequest(route)) return fulfillInviteSwitchesOff(route);
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    const method = request.method();

    if (method === 'POST' && path === `/v1/transaction/admin/${TX_ID}/${action}`) {
      isRefused = true;
      return fulfillJson(route, { statusCode: 400, message: ACTIONS[action].refusal, error: 'Bad Request' }, 400);
    }

    if (method === 'GET') {
      if (path === `/v1/support/${USER_DATA_ID}`) {
        return fulfillJson(route, dossier(!isRefused));
      }
      // the signed-in staff member: the clerk name and the own dossier of the header
      if (path === '/v1/support/issue/clerk') return fulfillJson(route, { clerk: 'Test Operator' });
      if (path === '/v1/support/1') return fulfillJson(route, { userData: { verifiedName: 'Test Operator' } });
      if (['/v1/country', '/v1/language', '/v1/fiat', '/v1/asset', '/v1/bankAccount'].includes(path)) {
        return fulfillJson(route, []);
      }
      if (path === '/v1/setting/infoBanner') return fulfillJson(route, null);
      if (path === '/v1/transaction/single' && url.searchParams.get('uid') === TX_UID) {
        return fulfillJson(route, { ...TX_DETAIL, state: ACTIONS[action].state });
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

test.describe('Compliance stop and resume dialogs', () => {
  for (const viewport of ['desktop', 'mobile'] as const) {
    for (const action of ['stop', 'resume'] as const) {
      test(`${viewport}: ${action} refused and the permission withdrawn`, async ({ page }) => {
        const { title, button, refusal } = ACTIONS[action];
        await page.setViewportSize(VIEWPORTS[viewport]);
        const unexpected = await installSyntheticApi(page, action);

        await page.goto(`/compliance/user/${USER_DATA_ID}?session=${encodeURIComponent(staffJwt())}&lang=en`);
        await page.getByText(TX_UID, { exact: true }).click();
        await page.getByRole('button', { name: button, exact: true }).click();

        const dialog = page.getByRole('dialog', { name: title });
        const confirm = dialog.getByRole('button', { name: button, exact: true });
        await expect(confirm).toBeEnabled();
        await expect(dialog.getByText(PERMISSION_WITHDRAWN)).toHaveCount(0);

        await confirm.click();
        await expect(dialog.getByText(refusal, { exact: true })).toBeVisible();
        await expect(dialog.getByText(PERMISSION_WITHDRAWN, { exact: true })).toBeVisible();
        await expect(dialog.getByRole('button', { name: 'Cancel', exact: true })).toBeEnabled(); // the reload is over
        await expect(confirm).toBeDisabled();
        await expect(confirm).toBeInViewport({ ratio: 1 });
        await expect(page).toHaveScreenshot(`compliance-stop-resume-dialog-${viewport}-${action}-withdrawn.png`);

        expect(unexpected).toEqual([]);
      });
    }
  }
});
