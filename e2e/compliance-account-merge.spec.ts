import { expect, Page, Route, test } from './visual/fixtures';
import { fulfillInviteSwitchesOff, isInviteConfigRequest } from './helpers/invite-config';
import { withAccountPermissions, withStaffCapabilities } from './helpers/staff-capabilities';

const MASTER_ID = 322301;
const OTHER_ID = 322302;
const STAFF_ID = 322303;
const STAFF_ROLE = 'Admin';
const REASON = 'Synthetic duplicate accounts with full name and initials';

const READ_PERMISSIONS = {
  viewKycFiles: true,
  viewKycLogs: true,
  viewIpLogs: true,
  viewSupportIssues: true,
  canRequestLimit: true,
  canPerformTransactionActions: true,
  viewRecommendation: true,
};

const masterUserData = {
  id: MASTER_ID,
  created: '2026-07-31T08:00:00.000Z',
  status: 'Active',
  riskStatus: 'Normal',
  kycStatus: 'Completed',
  kycLevel: 50,
  accountType: 'Personal',
  firstname: 'Anna Maria',
  surname: 'Muster',
  verifiedName: 'Anna Maria Muster',
  mail: 'synthetic.master@example.com',
  language: { name: 'German', symbol: 'DE' },
  nationality: { name: 'Switzerland', symbol: 'CH' },
};

const complianceFixture = {
  userData: masterUserData,
  kycFiles: [],
  kycSteps: [],
  kycLogs: [],
  transactions: [],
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
  permissions: withAccountPermissions(READ_PERMISSIONS, STAFF_ROLE, masterUserData),
};

const otherUserData = {
  ...masterUserData,
  id: OTHER_ID,
  kycLevel: 30,
  firstname: 'A.M.',
  verifiedName: 'A.M. Muster',
  mail: 'synthetic.other@example.com',
};

const otherFixture = {
  ...complianceFixture,
  userData: otherUserData,
  permissions: withAccountPermissions(READ_PERMISSIONS, STAFF_ROLE, otherUserData),
};

function jwt(): string {
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${encode({ alg: 'none', typ: 'JWT' })}.${encode({
    account: STAFF_ID,
    user: 1,
    role: STAFF_ROLE,
    hardwareKey: 1, // a proven staff session: the hardware-key gate lets it through
    exp: Math.floor(Date.now() / 1000) + 3600,
  })}.synthetic`;
}

async function fulfillJson(route: Route, body: unknown): Promise<void> {
  await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
}

async function installSyntheticApi(page: Page): Promise<{ unexpectedRequests: string[]; mergeBodies: unknown[] }> {
  const unexpectedRequests: string[] = [];
  const mergeBodies: unknown[] = [];

  async function unexpected(route: Route): Promise<void> {
    const request = route.request();
    unexpectedRequests.push(`${request.method()} ${new URL(request.url()).pathname}`);
    await route.fulfill({
      status: 501,
      contentType: 'application/json',
      body: JSON.stringify({ error: 'Unexpected test request' }),
    });
  }

  await page.route('**/v1/**', async (route) => {
    if (isInviteConfigRequest(route)) return fulfillInviteSwitchesOff(route);
    const request = route.request();
    const path = new URL(request.url()).pathname;

    if (request.method() === 'GET' && path === `/v1/support/${MASTER_ID}`) {
      await fulfillJson(route, complianceFixture);
      return;
    }

    if (request.method() === 'GET' && path === `/v1/support/${OTHER_ID}`) {
      await fulfillJson(route, otherFixture);
      return;
    }

    // Admin resolves the clerk here; a nonempty name avoids the support/<STAFF_ID> fallback.
    if (request.method() === 'GET' && path === '/v1/support/issue/clerk') {
      await fulfillJson(route, { clerk: 'Synthetic Operator' });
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

    if (request.method() === 'PUT' && path === `/v1/userData/${MASTER_ID}/operatorMerge`) {
      mergeBodies.push(request.postDataJSON());
      await route.fulfill({
        status: 400,
        contentType: 'application/json',
        body: JSON.stringify({ statusCode: 400, message: 'Verified name mismatch', error: 'Bad Request' }),
      });
      return;
    }

    await unexpected(route);
  });

  await page.route('**/v2/**', async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;

    if (request.method() === 'GET' && path === '/v2/user') {
      await fulfillJson(
        route,
        withStaffCapabilities(
          {
            id: 1,
            accountId: STAFF_ID,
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

    await unexpected(route);
  });

  return { unexpectedRequests, mergeBodies };
}

// Synthetic handbook baselines only. The real merge behaviour is covered in e2e-stack/specs/compliance.spec.ts.
test.describe('Compliance account merge form', () => {
  test('shows the verified name preview and the confirmed name mismatch', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 1200 });
    const { unexpectedRequests, mergeBodies } = await installSyntheticApi(page);

    await page.goto(`/compliance/user/${MASTER_ID}?session=${jwt()}`);
    await page.getByRole('button', { name: 'Merge accounts', exact: true }).click();
    await page.locator('#account-merge-other-id').fill(String(OTHER_ID));
    await page.getByRole('button', { name: 'Load', exact: true }).click();
    await expect(page.getByRole('columnheader', { name: 'Other account', exact: true })).toBeVisible();
    await expect(page.getByRole('radio', { name: `Keep this account (${MASTER_ID})`, exact: true })).toBeChecked();
    await page.locator('#account-merge-reason').fill(REASON);
    await expect(page.getByText('Mail after merge: synthetic.master@example.com', { exact: true })).toBeVisible();
    await expect(page.getByText('Verified name after merge: Anna Maria Muster', { exact: true })).toBeVisible();
    await expect(page.getByTestId('account-merge-validation')).toHaveCount(0);
    await expect(page.getByTestId('account-merge-name-mismatch')).toHaveCount(0);
    const mergeButton = page.getByRole('button', { name: 'Merge', exact: true });
    await expect(mergeButton).toBeEnabled();

    // The dossier scrolls in its own column; start each shot at the section heading.
    const sectionHeading = page.getByText('UserData', { exact: true }).first();
    await sectionHeading.evaluate((element) => element.scrollIntoView({ block: 'start' }));
    await expect(page).toHaveScreenshot('compliance-account-merge-01-preview.png', {
      fullPage: true,
    });
    expect(unexpectedRequests).toEqual([]);

    await mergeButton.click();
    await expect(page.getByTestId('account-merge-name-mismatch')).toHaveText(
      `The verified names differ: account ${MASTER_ID} «Anna Maria Muster», account ${OTHER_ID} «A.M. Muster».`,
    );
    await expect(mergeButton).toBeDisabled();
    await page.locator('#account-merge-accept-name-mismatch').check();
    await expect(page.locator('#account-merge-accept-name-mismatch')).toBeChecked();
    await expect(mergeButton).toBeEnabled();
    expect(mergeBodies).toEqual([{ slaveId: OTHER_ID, comment: REASON }]);

    await sectionHeading.evaluate((element) => element.scrollIntoView({ block: 'start' }));
    await expect(page).toHaveScreenshot('compliance-account-merge-02-name-mismatch.png', {
      fullPage: true,
    });
    expect(unexpectedRequests).toEqual([]);
  });
});
