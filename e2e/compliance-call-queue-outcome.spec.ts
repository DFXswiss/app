import { expect, Page, Route, test } from './visual/fixtures';
import { fulfillInviteSwitchesOff, isInviteConfigRequest } from './helpers/invite-config';
import { withAccountPermissions, withStaffCapabilities } from './helpers/staff-capabilities';

const STAFF_ROLE = 'Compliance';
const USER_DATA_ID = 2001;
const STAFF_ACCOUNT = 9001;
const QUEUE = 'ManualCheckPhone';
const SIGNATURE = 'Jane Clerk';

const customerUserData = {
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
  phone: '+41791234567',
  language: { name: 'German', symbol: 'DE' },
  nationality: { name: 'Switzerland', symbol: 'CH' },
  country: { name: 'Switzerland', symbol: 'CH' },
  phoneCallStatus: 'Pending',
  phoneCallCheckDate: '2026-07-31T09:00:00.000Z',
};

const userFixture = {
  userData: customerUserData,
  kycFiles: [],
  kycSteps: [],
  kycLogs: [],
  transactions: [
    {
      id: 101,
      uid: 'synthetic-buy-crypto-42',
      buyCryptoId: 42,
      type: 'Buy',
      sourceType: 'BuyCrypto',
      inputAmount: 500,
      inputAsset: 'EUR',
      outputAsset: 'BTC',
      amountInChf: 480,
      amlCheck: 'Pass',
      amlReason: 'NA',
      isCompleted: false,
      buyCryptoIsComplete: false,
      buyCryptoStatus: 'AMLPending',
      buyCryptoHasBatch: false,
      buyCryptoHasChargeback: false,
      buyCryptoReviewResetBlocked: false,
      created: '2026-07-31T08:30:00.000Z',
    },
  ],
  bankTxs: [],
  cryptoInputs: [],
  ipLogs: [],
  supportIssues: [],
  users: [
    {
      id: 1,
      address: '0x0000000000000000000000000000000000000001',
      role: 'User',
      status: 'Active',
      walletName: 'Synthetic wallet',
      created: '2026-07-31T08:00:00.000Z',
    },
  ],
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
      viewKycLogs: true,
      viewIpLogs: true,
      viewSupportIssues: true,
      canRequestLimit: true,
      canPerformTransactionActions: true,
      viewRecommendation: true,
    },
    STAFF_ROLE,
    customerUserData,
  ),
};

function jwt(): string {
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${encode({ alg: 'none', typ: 'JWT' })}.${encode({
    account: STAFF_ACCOUNT,
    user: STAFF_ACCOUNT,
    role: STAFF_ROLE,
    hardwareKey: 1, // a proven staff session: the hardware-key gate lets it through
    exp: Math.floor(Date.now() / 1000) + 3600,
  })}.synthetic`;
}

async function fulfillJson(route: Route, body: unknown): Promise<void> {
  await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
}

async function installSyntheticApi(
  page: Page,
  // How many KYC log entries the synthetic API refuses before it accepts one; without it, it takes no save at all.
  { failedLogs }: { failedLogs?: number } = {},
): Promise<{ unexpectedRequests: string[]; seenGets: string[]; mutations: string[] }> {
  const unexpectedRequests: string[] = [];
  const seenGets: string[] = [];
  const mutations: string[] = [];
  let logRefusalsLeft = failedLogs ?? 0;

  await page.route('**/v1/**', async (route) => {
    if (isInviteConfigRequest(route)) return fulfillInviteSwitchesOff(route);
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (request.method() === 'GET') seenGets.push(path);

    if (request.method() === 'GET' && path === `/v1/support/${USER_DATA_ID}`) {
      await fulfillJson(route, userFixture);
      return;
    }

    if (request.method() === 'GET' && path === '/v1/support/issue/clerk') {
      await fulfillJson(route, { clerk: SIGNATURE });
      return;
    }

    if (request.method() === 'GET' && path === `/v1/support/${STAFF_ACCOUNT}`) {
      await fulfillJson(route, { userData: { verifiedName: 'Fallback Name' } });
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

    if (failedLogs !== undefined && request.method() !== 'GET') {
      // A shown error is reported to the API (useReportDisplayedError); it is no part of the save.
      if (path !== '/v1/log/clientError') mutations.push(`${request.method()} ${path}`);
      if (path === '/v1/kyc/admin/log' && logRefusalsLeft > 0) {
        logRefusalsLeft -= 1;
        await route.fulfill({
          status: 503,
          contentType: 'application/json',
          body: JSON.stringify({ statusCode: 503, message: 'KYC log is not available' }),
        });
        return;
      }
      await fulfillJson(route, null);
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
      await fulfillJson(
        route,
        withStaffCapabilities(
          {
            id: STAFF_ACCOUNT,
            accountId: STAFF_ACCOUNT,
            activeAddress: { address: '0x0000000000000000000000000000000000000001' },
            addresses: [],
            kyc: { level: 50, status: 'Completed' },
            language: { id: 1, name: 'German', symbol: 'DE' },
          },
          STAFF_ROLE,
        ),
      );
      return;
    }

    unexpectedRequests.push(`${request.method()} ${path}`);
    await route.fulfill({
      status: 501,
      contentType: 'application/json',
      body: JSON.stringify({ error: 'Unexpected test request' }),
    });
  });

  return { unexpectedRequests, seenGets, mutations };
}

test.describe('Call-queue outcome form signature', () => {
  // Fixture timestamps are UTC; the screen formats them in the browser locale without an
  // explicit timeZone, so pin Zurich like the other fullPage compliance screenshots.
  test.use({ timezoneId: 'Europe/Zurich' });

  test('shows the logged-in staff verified name and no clerk select', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 1400 });
    const { unexpectedRequests, seenGets } = await installSyntheticApi(page);

    await page.goto(`/compliance/call-queues/${QUEUE}/${USER_DATA_ID}?session=${jwt()}&txId=101`);

    await expect(page.getByText('Signature', { exact: true })).toBeVisible();
    const signatureBlock = page.locator('label', { hasText: 'Signature' }).locator('..');
    await expect(signatureBlock.getByRole('combobox')).toHaveCount(0);
    await expect(signatureBlock.getByText(SIGNATURE)).toBeVisible();
    await expect(
      page.getByRole('combobox').filter({ has: page.locator('option', { hasText: SIGNATURE }) }),
    ).toHaveCount(0);

    await expect(page.getByRole('heading', { name: 'User Info' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Save Outcome' })).toBeVisible();
    // The app scroller is overflow-auto inside a h-full root, so Playwright fullPage
    // would otherwise clip at the 1400px viewport and drop Save Outcome.
    await page.evaluate(() => {
      const root = document.getElementById('app-root');
      const scroller = root && root.querySelector('.overflow-auto');
      if (scroller instanceof HTMLElement) {
        scroller.style.overflow = 'visible';
        scroller.style.flexGrow = '0';
        scroller.style.height = 'auto';
      }
      if (root instanceof HTMLElement) {
        root.style.height = 'auto';
        root.style.overflow = 'visible';
      }
      document.documentElement.style.height = 'auto';
      document.body.style.height = 'auto';
      document.documentElement.style.overflow = 'visible';
      document.body.style.overflow = 'visible';
    });
    const pageHeight = await page.evaluate(() =>
      Math.max(document.body.scrollHeight, document.documentElement.scrollHeight),
    );
    await page.setViewportSize({ width: 1280, height: Math.min(Math.max(pageHeight, 1400), 5000) });
    await expect(page).toHaveScreenshot('compliance-call-queue-outcome-fullpage.png', { fullPage: true });

    const form = signatureBlock.locator('xpath=ancestor::div[contains(@class,"rounded-lg")][1]');
    await form.scrollIntoViewIfNeeded();
    await expect(form).toHaveScreenshot('compliance-call-queue-outcome-signature.png', {});

    expect(seenGets).toContain('/v1/support/issue/clerk');
    expect(seenGets).not.toContain(`/v1/support/${STAFF_ACCOUNT}`);
    expect(unexpectedRequests.filter((r) => r.includes('clerk'))).toEqual([]);
    expect(unexpectedRequests).toEqual([]);
  });

  test('writes only the missing log entry of a saved outcome again', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 1400 });
    const { mutations } = await installSyntheticApi(page, { failedLogs: 1 });

    await page.goto(`/compliance/call-queues/${QUEUE}/${USER_DATA_ID}?session=${jwt()}&txId=101`);
    const form = page
      .locator('label', { hasText: 'Signature' })
      .locator('xpath=ancestor::div[contains(@class,"rounded-lg")][1]');
    await expect(form.getByText(SIGNATURE)).toBeVisible();
    await form
      .getByText('Outcome', { exact: true })
      .locator('xpath=following-sibling::select')
      .selectOption('Unavailable');
    await form.locator('textarea').fill('Nobody reached');
    await form.getByRole('button', { name: 'Save Outcome', exact: true }).click();

    const retry = form.getByRole('button', { name: 'Write only the log entry again' });
    await expect(retry).toBeEnabled();
    await expect(form.getByRole('button', { name: 'Save Outcome', exact: true })).toBeDisabled();
    await form.scrollIntoViewIfNeeded();
    await expect(form).toHaveScreenshot('compliance-call-queue-outcome-missing-log-entry.png', {});
    const saved = [...mutations];
    expect(saved.filter((m) => m === 'POST /v1/kyc/admin/log')).toHaveLength(1);

    await retry.click();
    await expect.poll(() => mutations).toEqual([...saved, 'POST /v1/kyc/admin/log']);
    await expect(page).toHaveURL(new RegExp(`/compliance/call-queues/${QUEUE}(\\?|$)`));
  });
});
