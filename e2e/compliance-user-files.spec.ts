import { fulfillInviteSwitchesOff, isInviteConfigRequest } from './helpers/invite-config';
import { withAccountPermissions, withStaffCapabilities } from './helpers/staff-capabilities';
import { expect, imagesLoaded, Page, Route, test } from './visual/fixtures';

/**
 * The head of the compliance user screen (src/screens/compliance-user.screen.tsx) for a staff member who may read the
 * KYC files: the buttons «KYC» and «download all files», a running and a failed download of the files, and a dossier
 * that stays open although its reload failed.
 *
 * The staff session is a synthetic unsigned JWT (`alg: none`, role Admin) whose `GET /v2/user` carries the staff
 * capabilities the API answers an Admin session (e2e/helpers/staff-capabilities.ts). The customer's dossier, the
 * download and its refusal, the stopped transaction and the failed reload are synthetic fixtures (fake ids and names),
 * the switches of the invitation flow are off (e2e/helpers/invite-config.ts); every other API call is answered with 501.
 * This spec is only the visual baseline: the behaviour is tested in compliance-user-screen.test.tsx.
 */

const USER_DATA_ID = 322193;
const TX_ID = 326327;
const TX_UID = 'T-USER-FILES';

const DOWNLOAD_REFUSED = 'No files found for this customer';
const RELOAD_REFUSED = 'Internal server error';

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

const KYC_FILE = {
  id: 4711,
  name: 'identification.pdf',
  type: 'Identification',
  protected: false,
  valid: true,
  uid: 'F-USER-FILES',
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
  buyCryptoId: 118222,
};

const DOSSIER = {
  userData: USER_DATA,
  kycFiles: [KYC_FILE],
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
      viewKycFiles: true,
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

/** `download`: the request for the files never ends, or the API refuses it. */
async function installSyntheticApi(page: Page, download?: 'running' | 'refused'): Promise<string[]> {
  const unexpected: string[] = [];
  let isStopped = false;

  await page.route(/\/v[12]\//, async (route) => {
    if (isInviteConfigRequest(route)) return fulfillInviteSwitchesOff(route);
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    const method = request.method();

    if (method === 'POST' && path === '/v1/userData/download' && download) {
      if (download === 'running') return;
      return fulfillJson(route, { statusCode: 404, message: DOWNLOAD_REFUSED, error: 'Not Found' }, 404);
    }
    if (method === 'POST' && path === `/v1/transaction/admin/${TX_ID}/stop`) {
      isStopped = true;
      return fulfillJson(route, {}, 201);
    }
    // the app reports every error it shows
    if (method === 'POST' && path === '/v1/log/clientError' && (isStopped || download === 'refused')) {
      return route.fulfill({ status: 204, body: '' });
    }

    if (method === 'GET') {
      if (path === `/v1/support/${USER_DATA_ID}`) {
        return isStopped
          ? fulfillJson(route, { statusCode: 500, message: RELOAD_REFUSED }, 500)
          : fulfillJson(route, DOSSIER);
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
      // (canOpenSupportDashboard) sends the page away before the dossier shows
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

async function openDossier(page: Page): Promise<void> {
  await page.setViewportSize({ width: 1280, height: 1000 });
  await page.goto(`/compliance/user/${USER_DATA_ID}?session=${encodeURIComponent(staffJwt())}&lang=en`);
  await expect(page.getByText(KYC_FILE.name, { exact: true })).toBeVisible();
}

// The icon button has no name of its own: it stands beside the button «KYC».
const downloadButton = (page: Page) =>
  page.getByRole('button', { name: 'KYC', exact: true }).locator('xpath=following-sibling::*[1]');

async function shoot(page: Page, variant: string): Promise<void> {
  await imagesLoaded(page);
  await expect(page).toHaveScreenshot(`compliance-user-files-${variant}.png`, { animations: 'disabled' });
}

test.describe('Compliance user: files and reload', () => {
  test('dossier with the KYC files', async ({ page }) => {
    const unexpected = await installSyntheticApi(page);
    await openDossier(page);

    await expect(downloadButton(page)).toBeVisible();
    await shoot(page, 'dossier');
    expect(unexpected).toEqual([]);
  });

  test('download of the files running', async ({ page }) => {
    const unexpected = await installSyntheticApi(page, 'running');
    await openDossier(page);

    const requested = page.waitForRequest((request) => request.url().endsWith('/v1/userData/download'));
    await downloadButton(page).click();
    await requested;
    await page.mouse.move(0, 0);
    await shoot(page, 'download-running');
    expect(unexpected).toEqual([]);
  });

  test('download of the files failed', async ({ page }) => {
    const unexpected = await installSyntheticApi(page, 'refused');
    await openDossier(page);

    await downloadButton(page).click();
    await expect(page.getByText(DOWNLOAD_REFUSED, { exact: true })).toBeVisible();
    await expect(page.getByText(KYC_FILE.name, { exact: true })).toBeVisible();
    await page.mouse.move(0, 0);
    await shoot(page, 'download-failed');
    expect(unexpected).toEqual([]);
  });

  test('reload failed, the dossier stays open', async ({ page }) => {
    const unexpected = await installSyntheticApi(page);
    await openDossier(page);

    // a stopped transaction reloads the dossier
    await page.getByText(TX_UID, { exact: true }).click();
    await page.getByRole('button', { name: 'Stop', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Transaktion stoppen' });
    await dialog.getByRole('button', { name: 'Stop', exact: true }).click();

    const message = page.getByText(`Reload failed: ${RELOAD_REFUSED}`, { exact: true });
    await expect(message).toBeVisible();
    await expect(dialog).toHaveCount(0);
    await expect(page.getByText(KYC_FILE.name, { exact: true })).toBeVisible();
    // the transaction is at the end of the page, the message at its top
    await message.scrollIntoViewIfNeeded();
    await expect(message).toBeInViewport({ ratio: 1 });
    await page.mouse.move(0, 0);
    await shoot(page, 'reload-failed');
    expect(unexpected).toEqual([]);
  });
});
