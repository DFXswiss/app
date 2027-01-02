import { test, expect, APIRequestContext, Page, Route } from '@playwright/test';
import * as fs from 'fs';
import * as path from 'path';
import {
  accountPermissionsForRole,
  StaffAccount,
  staffCapabilitiesForRole,
  withAccountPermissions,
  withStaffCapabilities,
} from './helpers/staff-capabilities';
import { createTestCredentials } from './test-wallet';

/**
 * E2E Visual Regression Tests: Compliance Pages
 *
 * Tests all compliance subpages:
 * 1. /compliance - Main search page
 * 2. /compliance/user/:id - User details page
 * 3. /compliance/bank-tx/:id/return - Bank transaction return page
 *
 * NOTE: These tests use the ADMIN_SEED from the API .env file.
 * The admin user has ADMIN role which includes COMPLIANCE permissions.
 * Run `npm run setup` in the API directory first to create the admin user.
 */

// Test data - uses "max" search which returns Max Mueller (ID 1005)
const TEST_USER_DATA_ID = '1005';
const TEST_SWITCH_USER_DATA_ID = '1006';
const TEST_SEARCH_QUERY = 'max';
// Requires a local transaction with this id whose userData differs from the user data with the same id,
// so the screenshot shows both the customer hits and the transaction hit. Seed one before regenerating.
const TEST_TRANSACTION_ID = '42';
// Requires a local transaction with this id that has no userData, and no user data with the same id,
// so the screenshot shows the transaction as the only hit, without a customer. Seed one before regenerating.
const TEST_TRANSACTION_WITHOUT_CUSTOMER_ID = '300';
// Requires a local BuyCrypto on this transaction uid, owned by TEST_USER_DATA_ID, with status
// Stopped, amlCheck Pass and not completed — that combination is what renders the resume button
// (see canResume in transactions-tab.tsx). The standard test data has no stopped transaction, so
// seed one before regenerating these baselines.
const TEST_STOPPED_TX_UID = 'T2AC46F80RESUME01';
// Requires a local BuyCrypto on this transaction uid, owned by TEST_USER_DATA_ID, on a buy route, not completed,
// not stopped, in no payout batch, without a refund and with a status before the payout (for example Created or
// MissingLiquidity) — then the local API allows the route change, and that renders the change route button. The
// customer needs a second active buy route so the dialog shows a choice. Seed both before regenerating these
// baselines.
const TEST_PENDING_TX_UID = 'T2AC46F80ROUTE001';

const API_URL = `${process.env.REACT_APP_API_URL}/v1`;

/**
 * Read ADMIN_SEED from the API .env file
 */
function getAdminSeed(): string {
  const apiEnvPath = path.join(__dirname, '../../api/.env');
  if (!fs.existsSync(apiEnvPath)) {
    throw new Error(`API .env file not found at ${apiEnvPath}. Run 'npm run setup' in the API directory first.`);
  }
  const content = fs.readFileSync(apiEnvPath, 'utf8');
  const match = content.match(/^ADMIN_SEED=(.*)$/m);
  if (!match || !match[1]) {
    throw new Error('ADMIN_SEED not found in API .env file. Run "npm run setup" in the API directory first.');
  }
  return match[1];
}

/**
 * Authenticate with admin credentials
 */
async function getAdminAuth(request: APIRequestContext): Promise<string> {
  const adminSeed = getAdminSeed();
  const credentials = await createTestCredentials(adminSeed);

  const response = await request.post(`${API_URL}/auth`, {
    data: credentials,
  });

  if (!response.ok()) {
    const body = await response.text().catch(() => 'unknown');
    throw new Error(`Admin auth failed: ${response.status()} - ${body}`);
  }

  const data = await response.json();
  return data.accessToken;
}

type SupportAnswer = { userData: StaffAccount & Record<string, unknown>; permissions?: Record<string, unknown> };
type UserAnswer = { accountId: number; capabilities?: Record<string, unknown> } & Record<string, unknown>;

// The fields of GET support/:id permissions and of GET /v2/user capabilities that the API decides by the session.
const ACCOUNT_STAFF_FIELDS = Object.keys(accountPermissionsForRole('Admin'));
const STAFF_CAPABILITY_FIELDS = Object.keys(staffCapabilitiesForRole('Admin'));

const without = (values: Record<string, unknown> | undefined, keys: string[]) =>
  Object.fromEntries(Object.entries(values ?? {}).filter(([key]) => !keys.includes(key)));

// Answers GET support/:id of the test customer with the API's answer changed.
const changeAccountAnswer = (page: Page, change: (data: SupportAnswer) => SupportAnswer) =>
  page.route(`**/v1/support/${TEST_USER_DATA_ID}`, async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: change(await response.json()) });
  });

// The test customer is a personal account; these shots give it a linked organization in the answer.
const organizationAccount = (data: SupportAnswer): SupportAnswer => ({
  ...data,
  userData: {
    ...data.userData,
    accountType: 'Organization',
    organization: {
      id: 1,
      name: 'Muster Handels AG',
      street: 'Bahnhofstrasse',
      houseNumber: '1',
      zip: '8001',
      location: 'Zürich',
      country: { name: 'Switzerland', symbol: 'CH' },
      legalEntity: 'AG',
      signatoryPower: 'Single',
    },
  },
});

// The account answer as the API gives it to a session of the role: the role's staff actions on the account as it is
// answered (its organization fields only for an organization account with a linked organization), the account's own
// fields (its read permissions) kept.
const accountForRole =
  (role: string) =>
  (data: SupportAnswer): SupportAnswer => ({
    ...data,
    permissions: withAccountPermissions(without(data.permissions, ACCOUNT_STAFF_FIELDS), role, data.userData),
  });
const complianceAccount = accountForRole('Compliance');
const adminAccount = accountForRole('Admin');

// Opens the dossier of the test customer as a Compliance session. The browser holds an unsigned Compliance token, which
// the API refuses, so every API request is forwarded with the real Admin token; the two answers that depend on the
// session, the capabilities of GET /v2/user and the staff actions of GET support/:id, are given as the API gives them
// to Compliance. changeAccount changes the account answer before that.
async function openAsCompliance(
  page: Page,
  adminToken: string,
  changeAccount: (data: SupportAnswer) => SupportAnswer = (data) => data,
): Promise<void> {
  const adminPayload = JSON.parse(Buffer.from(adminToken.split('.')[1], 'base64url').toString('utf8')) as Record<
    string,
    unknown
  >;
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const complianceToken = `${encode({ alg: 'none', typ: 'JWT' })}.${encode({
    account: adminPayload.account,
    user: adminPayload.user,
    role: 'Compliance',
    hardwareKey: 1, // a proven staff session: the hardware-key gate lets it through
    exp: adminPayload.exp,
  })}.unsigned`;

  // The last route registered runs first: it swaps the token and falls back to the answers below, whose fetch then
  // carries the Admin token too.
  await changeAccountAnswer(page, (data) => complianceAccount(changeAccount(data)));
  await page.route(
    (url) => url.pathname.endsWith('/v2/user'),
    async (route) => {
      if (route.request().method() !== 'GET') return route.fallback();
      const response = await route.fetch();
      const user = (await response.json()) as UserAnswer;
      const own = { ...user, capabilities: without(user.capabilities, STAFF_CAPABILITY_FIELDS) };
      await route.fulfill({ response, json: withStaffCapabilities(own, 'Compliance') });
    },
  );
  const asAdmin = (route: Route) =>
    route.fallback({ headers: { ...route.request().headers(), authorization: `Bearer ${adminToken}` } });
  await page.route('**/v1/**', asAdmin);
  await page.route('**/v2/**', asAdmin);

  await page.goto(`/compliance/user/${TEST_USER_DATA_ID}?session=${complianceToken}`);
}

test.describe('Compliance Pages - Visual Regression Tests', () => {
  let token: string;

  test.beforeAll(async ({ request }) => {
    token = await getAdminAuth(request);
  });

  test.describe('Compliance Search Page (/compliance)', () => {
    test('renders search page correctly', async ({ page }) => {
      await page.goto(`/compliance?session=${token}`);
      await page.waitForLoadState('networkidle');
      await page.waitForTimeout(1000);

      // Verify page loaded
      await expect(page.getByText('Database search')).toBeVisible();

      await expect(page).toHaveScreenshot('compliance-01-search-page.png', {
        fullPage: true,
        maxDiffPixels: 5000,
      });
    });

    test('shows search results', async ({ page }) => {
      await page.goto(`/compliance?session=${token}&search=${TEST_SEARCH_QUERY}`);
      await page.waitForLoadState('networkidle');
      await page.waitForTimeout(2000);

      // Wait for search results or "No entries found" message
      await page
        .waitForSelector('text=Matching Entries, text=No entries found', {
          timeout: 10000,
        })
        .catch(() => {
          // One of these should appear
        });

      await expect(page).toHaveScreenshot('compliance-02-search-results.png', {
        fullPage: true,
        maxDiffPixels: 5000,
      });
    });

    test('shows a transaction found by its id', async ({ page }) => {
      await page.setViewportSize({ width: 1280, height: 1000 });
      await page.goto(`/compliance?session=${token}&search=${TEST_TRANSACTION_ID}`);
      await page.waitForLoadState('networkidle');
      await page.waitForTimeout(2000);

      await page
        .waitForSelector('text=Matching Entries, text=No entries found', {
          timeout: 10000,
        })
        .catch(() => {
          // One of these should appear
        });

      await expect(page.getByText('Transactions', { exact: true })).toBeVisible({ timeout: 10000 });
      await expect(page).toHaveScreenshot('compliance-03-search-transaction.png', {
        fullPage: true,
        maxDiffPixels: 5000,
      });
    });

    test('shows a transaction found by its id that has no customer', async ({ page }) => {
      await page.setViewportSize({ width: 1280, height: 1000 });
      await page.goto(`/compliance?session=${token}&search=${TEST_TRANSACTION_WITHOUT_CUSTOMER_ID}`);
      await page.waitForLoadState('networkidle');
      await page.waitForTimeout(2000);

      await expect(page.getByText('Transactions', { exact: true })).toBeVisible({ timeout: 10000 });
      await expect(page.getByRole('button', { name: 'Customer' })).toHaveCount(0);
      await expect(page).toHaveScreenshot('compliance-04-search-transaction-without-customer.png', {
        fullPage: true,
        maxDiffPixels: 5000,
      });
    });
  });

  test.describe('Compliance User Details Page (/compliance/user/:id)', () => {
    test('renders user details page correctly', async ({ page }) => {
      await page.goto(`/compliance/user/${TEST_USER_DATA_ID}?session=${token}`);
      await page.waitForLoadState('networkidle');
      await page.waitForTimeout(2000);

      // Wait for data to load - either user data table or error
      await page
        .waitForSelector('text=User Data, text=Error', {
          timeout: 15000,
        })
        .catch(() => {
          // One of these should appear
        });

      await expect(page).toHaveScreenshot('compliance-user-01-overview.png', {
        fullPage: true,
        maxDiffPixels: 5000,
      });
    });

    test('shows account access toggles for a customer still onboarding', async ({ page }) => {
      await page.route(`**/v1/support/${TEST_USER_DATA_ID}`, async (route) => {
        const response = await route.fetch();
        const data = await response.json();
        const users =
          Array.isArray(data.users) && data.users.length > 0
            ? data.users.map((user: Record<string, unknown>, index: number) =>
                index === 0 ? { ...user, role: 'VIP' } : user,
              )
            : [
                {
                  id: 1,
                  address: '0x0000000000000000000000000000000000000001',
                  role: 'VIP',
                  status: 'Active',
                  created: '2026-01-01T00:00:00.000Z',
                },
              ];

        await route.fulfill({
          response,
          json: {
            ...data,
            userData: {
              ...data.userData,
              kycLevel: 10,
              provisionalApprovalDate: '2026-10-29T10:00:00.000Z',
            },
            users,
          },
        });
      });

      await page.goto(`/compliance/user/${TEST_USER_DATA_ID}?session=${token}`);
      await page.waitForLoadState('networkidle');
      await page.waitForTimeout(2000);

      await expect(page.getByText('Provisional approval: on')).toBeVisible();
      await expect(page.getByText('VIP: on')).toBeVisible();

      await expect(page).toHaveScreenshot('compliance-user-11-account-access-toggles.png', {
        fullPage: true,
        maxDiffPixels: 5000,
      });
    });

    test('shows the personal data edit form', async ({ page }) => {
      await page.goto(`/compliance/user/${TEST_USER_DATA_ID}?session=${token}`);
      await page.waitForLoadState('networkidle');
      await page.waitForTimeout(2000);

      await page.getByRole('button', { name: 'Edit personal data', exact: true }).click();
      await expect(page.locator('#user-data-edit-mail')).toBeVisible();
      // The dossier scrolls in its own column; start the shot at the section heading, not at the button.
      await page
        .getByText('Personal Data', { exact: true })
        .evaluate((element) => element.scrollIntoView({ block: 'start' }));

      await expect(page).toHaveScreenshot('compliance-user-18-edit-personal-data.png', {
        fullPage: true,
        maxDiffPixels: 5000,
      });
    });

    test('shows the account merge form', async ({ page }) => {
      await page.goto(`/compliance/user/${TEST_USER_DATA_ID}?session=${token}`);
      await page.waitForLoadState('networkidle');
      await page.waitForTimeout(2000);

      await page.getByRole('button', { name: 'Merge accounts', exact: true }).click();
      await expect(page.locator('#account-merge-other-id')).toBeVisible();
      await page.waitForTimeout(500);
      // The dossier scrolls in its own column; start the shot at the section heading, not at the button.
      await page
        .getByText('UserData', { exact: true })
        .first()
        .evaluate((element) => element.scrollIntoView({ block: 'start' }));

      await expect(page).toHaveScreenshot('compliance-user-32-account-merge.png', {
        fullPage: true,
        maxDiffPixels: 5000,
      });
    });

    test('shows the personal data edit form to Compliance without the names', async ({ page }) => {
      await openAsCompliance(page, token);
      await page.waitForLoadState('networkidle');
      await page.waitForTimeout(2000);

      await page.getByRole('button', { name: 'Edit personal data', exact: true }).click();
      await expect(page.locator('#user-data-edit-mail')).toBeVisible();
      await expect(page.locator('#user-data-edit-street')).toBeVisible();
      await expect(page.locator('#user-data-edit-firstname')).toHaveCount(0);
      await expect(page.locator('#user-data-edit-surname')).toHaveCount(0);
      // The dossier scrolls in its own column; start the shot at the section heading, not at the button.
      await page
        .getByText('Personal Data', { exact: true })
        .evaluate((element) => element.scrollIntoView({ block: 'start' }));

      await expect(page).toHaveScreenshot('compliance-user-23-edit-personal-data-compliance.png', {
        fullPage: true,
        maxDiffPixels: 5000,
      });
    });

    test('shows a validation error in the personal data edit form', async ({ page }) => {
      await page.goto(`/compliance/user/${TEST_USER_DATA_ID}?session=${token}`);
      await page.waitForLoadState('networkidle');
      await page.waitForTimeout(2000);

      await page.getByRole('button', { name: 'Edit personal data', exact: true }).click();
      await page.getByLabel('mail', { exact: true }).fill('not-an-email');
      const mailError = page.getByText('mail is not a valid e-mail address', { exact: true });
      await expect(mailError).toBeVisible();
      await mailError.evaluate((element) => element.scrollIntoView({ block: 'center' }));

      await expect(page).toHaveScreenshot('compliance-user-19-edit-personal-data-invalid.png', {
        fullPage: true,
        maxDiffPixels: 5000,
      });
    });

    test('shows that saving personal data is not enabled', async ({ page }) => {
      await page.route(`**/v1/userData/${TEST_USER_DATA_ID}/operatorMutation`, async (route) => {
        if (route.request().method() === 'PUT') {
          await route.fulfill({
            status: 404,
            contentType: 'application/json',
            body: JSON.stringify({ statusCode: 404, message: 'Not Found' }),
          });
          return;
        }
        await route.fallback();
      });

      await page.goto(`/compliance/user/${TEST_USER_DATA_ID}?session=${token}`);
      await page.waitForLoadState('networkidle');
      await page.waitForTimeout(2000);

      await page.getByRole('button', { name: 'Edit personal data', exact: true }).click();
      await page.getByLabel('phone', { exact: true }).fill('+41791234568');
      await page.getByLabel('Reason', { exact: true }).fill('Customer called to correct the phone number');
      await page.getByRole('button', { name: 'Save', exact: true }).click();

      const notEnabled = page.getByText('Editing personal data is not enabled on this environment yet.', {
        exact: false,
      });
      await expect(notEnabled).toBeVisible();
      await notEnabled.evaluate((element) => element.scrollIntoView({ block: 'center' }));

      await expect(page).toHaveScreenshot('compliance-user-20-edit-personal-data-not-enabled.png', {
        fullPage: true,
        maxDiffPixels: 5000,
      });
    });

    // The Admin shots of the organization: the account gets a linked organization, and its permissions are the
    // Admin's on such an account, which the real API cannot answer for the personal test account.
    const withOrganization = (page: Page) =>
      changeAccountAnswer(page, (data) => adminAccount(organizationAccount(data)));

    test('shows the organization data with its edit entry point', async ({ page }) => {
      await withOrganization(page);
      await page.goto(`/compliance/user/${TEST_USER_DATA_ID}?session=${token}`);
      await page.waitForLoadState('networkidle');
      await page.waitForTimeout(2000);

      const editButton = page.getByRole('button', { name: 'Edit organization data', exact: true });
      await expect(editButton).toBeVisible();
      // The dossier scrolls in its own column; start the shot at the section heading, not at the button.
      await page
        .getByText('Organization Data', { exact: true })
        .evaluate((element) => element.scrollIntoView({ block: 'start' }));

      await expect(page).toHaveScreenshot('compliance-user-38-organization-data.png', {
        fullPage: true,
        maxDiffPixels: 5000,
      });
    });

    test('shows the organization data edit form', async ({ page }) => {
      await withOrganization(page);
      await page.goto(`/compliance/user/${TEST_USER_DATA_ID}?session=${token}`);
      await page.waitForLoadState('networkidle');
      await page.waitForTimeout(2000);

      await page.getByRole('button', { name: 'Edit organization data', exact: true }).click();
      await expect(page.locator('#organization-edit-name')).toBeVisible();
      // The dossier scrolls in its own column; start the shot at the section heading, not at the button.
      await page
        .getByText('Organization Data', { exact: true })
        .evaluate((element) => element.scrollIntoView({ block: 'start' }));

      await expect(page).toHaveScreenshot('compliance-user-39-edit-organization-data.png', {
        fullPage: true,
        maxDiffPixels: 5000,
      });
    });

    test('shows a validation error in the organization data edit form', async ({ page }) => {
      await withOrganization(page);
      await page.goto(`/compliance/user/${TEST_USER_DATA_ID}?session=${token}`);
      await page.waitForLoadState('networkidle');
      await page.waitForTimeout(2000);

      await page.getByRole('button', { name: 'Edit organization data', exact: true }).click();
      await page.locator('#organization-edit-name').fill('');
      const nameError = page.getByText('name cannot be cleared', { exact: true });
      await expect(nameError).toBeVisible();
      await nameError.evaluate((element) => element.scrollIntoView({ block: 'center' }));

      await expect(page).toHaveScreenshot('compliance-user-40-edit-organization-data-invalid.png', {
        fullPage: true,
        maxDiffPixels: 5000,
      });
    });

    test('shows that saving organization data is not enabled', async ({ page }) => {
      await withOrganization(page);
      await page.route(`**/v1/userData/${TEST_USER_DATA_ID}/operatorMutation`, async (route) => {
        if (route.request().method() === 'PUT') {
          await route.fulfill({
            status: 404,
            contentType: 'application/json',
            body: JSON.stringify({ statusCode: 404, message: 'Not Found' }),
          });
          return;
        }
        await route.fallback();
      });

      await page.goto(`/compliance/user/${TEST_USER_DATA_ID}?session=${token}`);
      await page.waitForLoadState('networkidle');
      await page.waitForTimeout(2000);

      await page.getByRole('button', { name: 'Edit organization data', exact: true }).click();
      await page.locator('#organization-edit-zip').fill('8002');
      await page.locator('#organization-edit-reason').fill('Commercial register extract');
      await page.getByTestId('organization-edit-form').getByRole('button', { name: 'Save', exact: true }).click();

      const notEnabled = page.getByText('Editing organization data is not enabled on this environment yet.', {
        exact: false,
      });
      await expect(notEnabled).toBeVisible();
      await notEnabled.evaluate((element) => element.scrollIntoView({ block: 'center' }));

      await expect(page).toHaveScreenshot('compliance-user-41-edit-organization-data-not-enabled.png', {
        fullPage: true,
        maxDiffPixels: 5000,
      });
    });

    test('shows the organization data edit form to Compliance with the name read only', async ({ page }) => {
      await openAsCompliance(page, token, organizationAccount);
      await page.waitForLoadState('networkidle');
      await page.waitForTimeout(2000);

      await page.getByRole('button', { name: 'Edit organization data', exact: true }).click();
      await expect(page.locator('#organization-edit-name')).toHaveAttribute('readonly', '');
      await expect(page.locator('#organization-edit-street')).toBeEditable();
      // The dossier scrolls in its own column; start the shot at the section heading, not at the button.
      await page
        .getByText('Organization Data', { exact: true })
        .evaluate((element) => element.scrollIntoView({ block: 'start' }));

      await expect(page).toHaveScreenshot('compliance-user-42-edit-organization-data-compliance.png', {
        fullPage: true,
        maxDiffPixels: 5000,
      });
    });

    test('shows account access toggles in the off state', async ({ page }) => {
      await page.route(`**/v1/support/${TEST_USER_DATA_ID}`, async (route) => {
        const response = await route.fetch();
        const data = await response.json();
        const users =
          Array.isArray(data.users) && data.users.length > 0
            ? data.users.map((user: Record<string, unknown>) => ({ ...user, role: 'User' }))
            : [
                {
                  id: 1,
                  address: '0x0000000000000000000000000000000000000001',
                  role: 'User',
                  status: 'Active',
                  created: '2026-01-01T00:00:00.000Z',
                },
              ];

        await route.fulfill({
          response,
          json: {
            ...data,
            userData: {
              ...data.userData,
              kycLevel: 10,
              provisionalApprovalDate: undefined,
            },
            users,
          },
        });
      });

      await page.goto(`/compliance/user/${TEST_USER_DATA_ID}?session=${token}`);
      await page.waitForLoadState('networkidle');
      await page.waitForTimeout(2000);

      await expect(page.getByText('Provisional approval: off')).toBeVisible();
      await expect(page.getByText('VIP: off')).toBeVisible();

      await expect(page).toHaveScreenshot('compliance-user-12-account-access-toggles-off.png', {
        fullPage: true,
        maxDiffPixels: 5000,
      });
    });

    test('shows loading while switching to another customer', async ({ page }) => {
      await page.goto(`/compliance/user/${TEST_USER_DATA_ID}?session=${token}`);
      await page.waitForLoadState('networkidle');
      await page.waitForTimeout(2000);

      // never answered, so the screen stays in its loading state
      await page.route(`**/v1/support/${TEST_SWITCH_USER_DATA_ID}`, () => undefined);
      await page.evaluate((userDataId) => {
        window.history.pushState({}, '', `/compliance/user/${userDataId}`);
        window.dispatchEvent(new PopStateEvent('popstate'));
      }, TEST_SWITCH_USER_DATA_ID);

      await expect(page).toHaveURL(new RegExp(`/compliance/user/${TEST_SWITCH_USER_DATA_ID}$`));
      // The previous customer's dossier is gone while the new one is pending.
      await expect(page.getByText('Max Mueller')).toHaveCount(0);

      await expect(page).toHaveScreenshot('compliance-user-13-switch-loading.png', {
        fullPage: true,
        maxDiffPixels: 5000,
      });
    });

    test('shows an error when switching to another customer fails', async ({ page }) => {
      await page.goto(`/compliance/user/${TEST_USER_DATA_ID}?session=${token}`);
      await page.waitForLoadState('networkidle');
      await page.waitForTimeout(2000);

      await page.route(`**/v1/support/${TEST_SWITCH_USER_DATA_ID}`, async (route) => {
        await route.fulfill({
          status: 500,
          contentType: 'application/json',
          body: JSON.stringify({ message: 'Customer dossier could not be loaded' }),
        });
      });
      await page.evaluate((userDataId) => {
        window.history.pushState({}, '', `/compliance/user/${userDataId}`);
        window.dispatchEvent(new PopStateEvent('popstate'));
      }, TEST_SWITCH_USER_DATA_ID);

      await expect(page).toHaveURL(new RegExp(`/compliance/user/${TEST_SWITCH_USER_DATA_ID}$`));
      await expect(page.getByText(/Something went wrong/)).toBeVisible();

      await expect(page).toHaveScreenshot('compliance-user-14-switch-load-error.png', {
        fullPage: true,
        maxDiffPixels: 5000,
      });
    });

    test('shows KYC file preview (selfie.jpg)', async ({ page }) => {
      await page.goto(`/compliance/user/${TEST_USER_DATA_ID}?session=${token}`);
      await page.waitForLoadState('networkidle');
      await page.waitForTimeout(2000);

      // Click on selfie.jpg in the KYC Files table
      await page.getByText('selfie.jpg').click();
      await page.waitForTimeout(1000);

      // Wait for image preview to load
      await expect(page.locator('img[alt="selfie.jpg"]')).toBeVisible({ timeout: 10000 });

      await expect(page).toHaveScreenshot('compliance-user-02-kyc-file-preview.png', {
        fullPage: true,
        maxDiffPixels: 5000,
      });
    });

    test('shows an error when the KYC file cannot be loaded', async ({ page }) => {
      await page.route(/\/v2\/kyc\/file\/[^?]+\?access=View$/, async (route) => {
        await route.fulfill({
          status: 500,
          contentType: 'application/json',
          body: JSON.stringify({ message: 'File could not be loaded' }),
        });
      });

      await page.goto(`/compliance/user/${TEST_USER_DATA_ID}?session=${token}`);
      await page.waitForLoadState('networkidle');
      await page.waitForTimeout(2000);

      await page.getByText('selfie.jpg').click();
      await expect(page.getByText('File could not be loaded')).toBeVisible();

      await expect(page).toHaveScreenshot('compliance-user-15-kyc-file-error.png', {
        fullPage: true,
        maxDiffPixels: 5000,
      });
    });

    test('shows the onboarding fee form with an amount and a selected address', async ({ page }) => {
      await page.route(`**/v1/support/${TEST_USER_DATA_ID}`, async (route) => {
        const response = await route.fetch();
        const data = await response.json();
        const users =
          Array.isArray(data.users) && data.users.length > 0
            ? data.users
            : [
                {
                  id: 1,
                  address: '0x0000000000000000000000000000000000000001',
                  role: 'User',
                  status: 'NA',
                  usedRef: '194-687',
                  created: '2026-01-01T00:00:00.000Z',
                },
              ];

        await route.fulfill({ response, json: { ...data, users } });
      });
      await page.route('**/v1/support/issue/clerk', async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ clerk: 'E2E Clerk' }),
        });
      });

      await page.goto(`/compliance/user/${TEST_USER_DATA_ID}?session=${token}`);
      await page.waitForLoadState('networkidle');
      await page.waitForTimeout(2000);

      await page.getByRole('button', { name: 'Set onboarding fee', exact: true }).click();
      await page.locator('#onboarding-fee-amount').fill('400');
      await page.locator('#onboarding-fee-address').selectOption({ index: 1 });
      await page.waitForTimeout(500);

      await expect(page).toHaveScreenshot('compliance-user-16-onboarding-fee-form.png', {
        fullPage: true,
        maxDiffPixels: 5000,
      });
    });

    test('shows the API error when setting an onboarding fee is refused', async ({ page }) => {
      await page.route(`**/v1/support/${TEST_USER_DATA_ID}`, async (route) => {
        const response = await route.fetch();
        const data = await response.json();
        const users =
          Array.isArray(data.users) && data.users.length > 0
            ? data.users
            : [
                {
                  id: 1,
                  address: '0x0000000000000000000000000000000000000001',
                  role: 'User',
                  status: 'NA',
                  usedRef: '194-687',
                  created: '2026-01-01T00:00:00.000Z',
                },
              ];

        await route.fulfill({ response, json: { ...data, users } });
      });
      await page.route('**/v1/support/issue/clerk', async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ clerk: 'E2E Clerk' }),
        });
      });
      await page.route(`**/v1/userData/${TEST_USER_DATA_ID}/onboardingFee`, async (route) => {
        await route.fulfill({
          status: 400,
          contentType: 'application/json',
          body: JSON.stringify({ statusCode: 400, message: 'Address is blocked or deleted' }),
        });
      });

      await page.goto(`/compliance/user/${TEST_USER_DATA_ID}?session=${token}`);
      await page.waitForLoadState('networkidle');
      await page.waitForTimeout(2000);

      await page.getByRole('button', { name: 'Set onboarding fee', exact: true }).click();
      await page.locator('#onboarding-fee-amount').fill('400');
      await page.locator('#onboarding-fee-address').selectOption({ index: 1 });

      const save = page.getByRole('button', { name: 'Save', exact: true });
      await expect(save).toBeEnabled({ timeout: 10000 });
      await save.click();
      await expect(page.getByText('Address is blocked or deleted', { exact: true })).toBeVisible({
        timeout: 10000,
      });

      await expect(page).toHaveScreenshot('compliance-user-17-onboarding-fee-error.png', {
        fullPage: true,
        maxDiffPixels: 5000,
      });
    });

    test('shows the range hint for an onboarding fee amount outside the allowed range', async ({ page }) => {
      await page.route(`**/v1/support/${TEST_USER_DATA_ID}`, async (route) => {
        const response = await route.fetch();
        const data = await response.json();
        const users =
          Array.isArray(data.users) && data.users.length > 0
            ? data.users
            : [
                {
                  id: 1,
                  address: '0x0000000000000000000000000000000000000001',
                  role: 'User',
                  status: 'NA',
                  usedRef: '194-687',
                  created: '2026-01-01T00:00:00.000Z',
                },
              ];

        await route.fulfill({ response, json: { ...data, users } });
      });
      await page.route('**/v1/support/issue/clerk', async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ clerk: 'E2E Clerk' }),
        });
      });

      await page.goto(`/compliance/user/${TEST_USER_DATA_ID}?session=${token}`);
      await page.waitForLoadState('networkidle');
      await page.waitForTimeout(2000);

      await page.getByRole('button', { name: 'Set onboarding fee', exact: true }).click();
      await page.locator('#onboarding-fee-amount').fill('0');
      await page.locator('#onboarding-fee-address').selectOption({ index: 1 });

      // The upper bound carries the Swiss thousands separator, whose character depends on the
      // browser's locale data, so only its position is fixed here.
      await expect(page.getByText(/^Enter a whole CHF amount between 1 and 1.000.000\.$/)).toBeVisible({
        timeout: 10000,
      });
      await expect(page.getByRole('button', { name: 'Save', exact: true })).toBeDisabled();
      await page.waitForTimeout(500);

      await expect(page).toHaveScreenshot('compliance-user-24-onboarding-fee-invalid-amount.png', {
        fullPage: true,
        maxDiffPixels: 5000,
      });
    });

    test('shows the risk status form with a selected value and a reason', async ({ page }) => {
      await page.route('**/v1/support/issue/clerk', async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ clerk: 'E2E Clerk' }),
        });
      });

      await page.goto(`/compliance/user/${TEST_USER_DATA_ID}?session=${token}`);
      await page.waitForLoadState('networkidle');
      await page.waitForTimeout(2000);

      await page.getByRole('button', { name: 'Set risk status', exact: true }).click();
      await page.locator('#risk-status-value').selectOption('Blocked');
      await page.locator('#risk-status-reason').fill('E2E reason');
      await page.waitForTimeout(500);

      await expect(page).toHaveScreenshot('compliance-user-21-risk-status-form.png', {
        fullPage: true,
        maxDiffPixels: 5000,
      });
    });

    test('shows the API error when setting a risk status is refused', async ({ page }) => {
      await page.route('**/v1/support/issue/clerk', async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ clerk: 'E2E Clerk' }),
        });
      });
      await page.route(`**/v1/userData/${TEST_USER_DATA_ID}/riskStatus`, async (route) => {
        await route.fulfill({
          status: 400,
          contentType: 'application/json',
          body: JSON.stringify({ statusCode: 400, message: 'Risk status change refused' }),
        });
      });

      await page.goto(`/compliance/user/${TEST_USER_DATA_ID}?session=${token}`);
      await page.waitForLoadState('networkidle');
      await page.waitForTimeout(2000);

      await page.getByRole('button', { name: 'Set risk status', exact: true }).click();
      await page.locator('#risk-status-value').selectOption('Blocked');
      await page.locator('#risk-status-reason').fill('E2E reason');

      const save = page.getByRole('button', { name: 'Save', exact: true });
      await expect(save).toBeEnabled({ timeout: 10000 });
      await save.click();
      await expect(page.getByText('Risk status change refused', { exact: true })).toBeVisible({ timeout: 10000 });

      await expect(page).toHaveScreenshot('compliance-user-22-risk-status-error.png', {
        fullPage: true,
        maxDiffPixels: 5000,
      });
    });

    test('shows Transactions tab', async ({ page }) => {
      await page.goto(`/compliance/user/${TEST_USER_DATA_ID}?session=${token}`);
      await page.waitForLoadState('networkidle');
      await page.waitForTimeout(2000);

      // Click Transactions tab and scroll to it
      const transactionsTab = page.getByRole('button', { name: /Transactions \(/i });
      await transactionsTab.click();
      await transactionsTab.scrollIntoViewIfNeeded();
      await page.waitForTimeout(500);

      await expect(page).toHaveScreenshot('compliance-user-03-transactions-tab.png', {
        fullPage: true,
        maxDiffPixels: 5000,
      });
    });

    test('shows resume action for a stopped transaction', async ({ page }) => {
      await page.goto(`/compliance/user/${TEST_USER_DATA_ID}?session=${token}`);
      await page.waitForLoadState('networkidle');
      await page.waitForTimeout(2000);

      const transactionsTab = page.getByRole('button', { name: /Transactions \(/i });
      await transactionsTab.click();
      await transactionsTab.scrollIntoViewIfNeeded();
      await page.waitForTimeout(500);

      // Expand the stopped transaction via its UID cell
      await page.getByText(TEST_STOPPED_TX_UID, { exact: true }).click();

      const resumeButton = page.getByRole('button', { name: 'Resume', exact: true });
      await expect(resumeButton).toBeVisible({ timeout: 10000 });
      await resumeButton.scrollIntoViewIfNeeded();
      await page.waitForTimeout(500);

      await expect(page).toHaveScreenshot('compliance-user-09-stopped-tx-resume-action.png', {
        fullPage: true,
        maxDiffPixels: 5000,
      });

      await resumeButton.click();
      await expect(page.getByText('Transaktion fortsetzen')).toBeVisible();
      await page.waitForTimeout(500);

      await expect(page).toHaveScreenshot('compliance-user-10-resume-confirm-dialog.png', {
        fullPage: true,
        maxDiffPixels: 5000,
      });

      // The API refusal inside the dialog — answered by a stub, so nothing on the server changes
      await page.route('**/v1/transaction/admin/*/resume', async (route) => {
        if (route.request().method() !== 'POST') return route.continue();
        await route.fulfill({
          status: 400,
          json: { statusCode: 400, message: 'Only transactions with passed AML check can be resumed' },
        });
      });
      await page.getByRole('button', { name: 'Resume', exact: true }).last().click();
      await expect(page.getByText('Only transactions with passed AML check can be resumed')).toBeVisible();
      await page.waitForTimeout(300);

      await expect(page).toHaveScreenshot('compliance-user-33-resume-error.png', {
        fullPage: true,
        maxDiffPixels: 5000,
      });

      // Close without confirming — visual test must not mutate server state
      await page.getByRole('button', { name: 'Cancel', exact: true }).click();
      await expect(page.getByText('Transaktion fortsetzen')).not.toBeVisible();
    });

    test('shows the API refusal of a stop inside the dialog', async ({ page }) => {
      await page.goto(`/compliance/user/${TEST_USER_DATA_ID}?session=${token}`);
      await page.waitForLoadState('networkidle');
      await page.waitForTimeout(2000);

      const transactionsTab = page.getByRole('button', { name: /Transactions \(/i });
      await transactionsTab.click();
      await transactionsTab.scrollIntoViewIfNeeded();
      await page.waitForTimeout(500);

      // Expand the pending transaction via its UID cell
      await page.getByText(TEST_PENDING_TX_UID, { exact: true }).click();

      const stopButton = page.getByRole('button', { name: 'Stop', exact: true });
      await expect(stopButton).toBeVisible({ timeout: 10000 });
      await stopButton.scrollIntoViewIfNeeded();
      await stopButton.click();
      await expect(page.getByText('Transaktion stoppen')).toBeVisible();

      // The API refusal inside the dialog — answered by a stub, so nothing on the server changes
      await page.route('**/v1/transaction/admin/*/stop', async (route) => {
        if (route.request().method() !== 'POST') return route.continue();
        await route.fulfill({ status: 400, json: { statusCode: 400, message: 'Transaction is already stopped' } });
      });
      await page.getByRole('button', { name: 'Stop', exact: true }).last().click();
      await expect(page.getByText('Transaction is already stopped')).toBeVisible();
      await page.waitForTimeout(300);

      await expect(page).toHaveScreenshot('compliance-user-34-stop-error.png', {
        fullPage: true,
        maxDiffPixels: 5000,
      });

      await page.getByRole('button', { name: 'Cancel', exact: true }).click();
      await expect(page.getByText('Transaktion stoppen')).not.toBeVisible();
    });

    test('shows change route action for a pending BuyCrypto', async ({ page }) => {
      await page.goto(`/compliance/user/${TEST_USER_DATA_ID}?session=${token}`);
      await page.waitForLoadState('networkidle');
      await page.waitForTimeout(2000);

      const transactionsTab = page.getByRole('button', { name: /Transactions \(/i });
      await transactionsTab.click();
      await transactionsTab.scrollIntoViewIfNeeded();
      await page.waitForTimeout(500);

      // Expand the pending transaction via its UID cell
      await page.getByText(TEST_PENDING_TX_UID, { exact: true }).click();

      const changeRouteButton = page.getByRole('button', { name: 'Change route', exact: true });
      await expect(changeRouteButton).toBeVisible({ timeout: 10000 });
      await changeRouteButton.scrollIntoViewIfNeeded();
      await page.waitForTimeout(500);

      await expect(page).toHaveScreenshot('compliance-user-25-pending-tx-change-route-action.png', {
        fullPage: true,
        maxDiffPixels: 5000,
      });

      await changeRouteButton.click();
      await expect(page.getByText('Route ändern')).toBeVisible();
      await page.waitForTimeout(500);

      await expect(page).toHaveScreenshot('compliance-user-26-change-route-dialog.png', {
        fullPage: true,
        maxDiffPixels: 5000,
      });

      // A chosen route enables the confirm button
      const routeSelect = page.getByLabel('Neue Kaufroute');
      const firstRouteValue = await routeSelect.locator('option:not([disabled])').first().getAttribute('value');
      await routeSelect.selectOption(firstRouteValue ?? '');
      await page.waitForTimeout(300);

      await expect(page).toHaveScreenshot('compliance-user-27-change-route-selected.png', {
        fullPage: true,
        maxDiffPixels: 5000,
      });

      // The API refusal inside the dialog — answered by a stub, so nothing on the server changes
      await page.route('**/v1/buyCrypto/*', async (route) => {
        if (route.request().method() !== 'PUT') return route.continue();
        await route.fulfill({
          status: 400,
          json: { statusCode: 400, message: 'Cannot update route: payout already in progress or completed' },
        });
      });
      await page.getByRole('button', { name: 'Change route', exact: true }).last().click();
      await expect(page.getByText('Cannot update route: payout already in progress or completed')).toBeVisible();
      await page.waitForTimeout(300);

      await expect(page).toHaveScreenshot('compliance-user-28-change-route-error.png', {
        fullPage: true,
        maxDiffPixels: 5000,
      });

      await page.getByRole('button', { name: 'Cancel', exact: true }).click();
      await expect(page.getByText('Route ändern')).not.toBeVisible();
    });

    test('shows the change route dialog without another active buy route', async ({ page }) => {
      // The dossier offers no target for the pending transaction, as the API does when the customer has no other
      // active buy route
      await page.route(`**/v1/support/${TEST_USER_DATA_ID}`, async (route) => {
        const response = await route.fetch();
        const data = await response.json();
        const transactions = Array.isArray(data.transactions)
          ? data.transactions.map((tx: Record<string, unknown>) =>
              tx.uid === TEST_PENDING_TX_UID ? { ...tx, buyCryptoRouteChangeBuyIds: [] } : tx,
            )
          : [];
        await route.fulfill({ response, json: { ...data, transactions } });
      });

      await page.goto(`/compliance/user/${TEST_USER_DATA_ID}?session=${token}`);
      await page.waitForLoadState('networkidle');
      await page.waitForTimeout(2000);

      const transactionsTab = page.getByRole('button', { name: /Transactions \(/i });
      await transactionsTab.click();
      await page.getByText(TEST_PENDING_TX_UID, { exact: true }).click();
      await page.getByRole('button', { name: 'Change route', exact: true }).click();
      await expect(page.getByText('Keine andere wählbare Kaufroute vorhanden.')).toBeVisible();
      await page.waitForTimeout(300);

      await expect(page).toHaveScreenshot('compliance-user-29-change-route-no-route.png', {
        fullPage: true,
        maxDiffPixels: 5000,
      });

      await page.getByRole('button', { name: 'Cancel', exact: true }).click();
    });

    test('shows the change route dialog once the reload after a refusal no longer allows the change', async ({
      page,
    }) => {
      // The refusal is a stub; after it, every reloaded dossier reports the API's refusal for a payout that started
      // meanwhile. Nothing on the server changes.
      let refused = false;
      await page.route('**/v1/buyCrypto/*', async (route) => {
        if (route.request().method() !== 'PUT') return route.continue();
        refused = true;
        await route.fulfill({
          status: 400,
          json: { statusCode: 400, message: 'Cannot update route: payout already in progress or completed' },
        });
      });
      await page.route(`**/v1/support/${TEST_USER_DATA_ID}`, async (route) => {
        const response = await route.fetch();
        const data = await response.json();
        if (!refused) return route.fulfill({ response, json: data });
        const transactions = Array.isArray(data.transactions)
          ? data.transactions.map((tx: Record<string, unknown>) =>
              tx.uid === TEST_PENDING_TX_UID
                ? {
                    ...tx,
                    buyCryptoRouteChangeAllowed: false,
                    buyCryptoRouteChangeRefusal: 'PayoutStarted',
                    buyCryptoRouteChangeBuyIds: undefined,
                  }
                : tx,
            )
          : [];
        await route.fulfill({ response, json: { ...data, transactions } });
      });

      await page.goto(`/compliance/user/${TEST_USER_DATA_ID}?session=${token}`);
      await page.waitForLoadState('networkidle');
      await page.waitForTimeout(2000);

      const transactionsTab = page.getByRole('button', { name: /Transactions \(/i });
      await transactionsTab.click();
      await page.getByText(TEST_PENDING_TX_UID, { exact: true }).click();
      await page.getByRole('button', { name: 'Change route', exact: true }).click();
      const routeSelect = page.getByLabel('Neue Kaufroute');
      const firstRouteValue = await routeSelect.locator('option:not([disabled])').first().getAttribute('value');
      await routeSelect.selectOption(firstRouteValue ?? '');
      await page.getByRole('button', { name: 'Change route', exact: true }).last().click();
      await expect(page.getByText(/Die Route kann nicht mehr geändert werden/)).toBeVisible({ timeout: 10000 });
      await expect(routeSelect).toHaveCount(0);
      await page.waitForTimeout(300);

      await expect(page).toHaveScreenshot('compliance-user-35-change-route-not-offered.png', {
        fullPage: true,
        maxDiffPixels: 5000,
      });

      await page.getByRole('button', { name: 'Cancel', exact: true }).click();
    });

    test('shows the route change locked and the dossier reload failure after a refusal whose reload failed', async ({
      page,
    }) => {
      // The refusal is a stub; after it, every dossier reload fails. Nothing on the server changes.
      let refused = false;
      await page.route('**/v1/buyCrypto/*', async (route) => {
        if (route.request().method() !== 'PUT') return route.continue();
        refused = true;
        await route.fulfill({
          status: 400,
          json: { statusCode: 400, message: 'Cannot update route: payout already in progress or completed' },
        });
      });
      await page.route(`**/v1/support/${TEST_USER_DATA_ID}`, async (route) => {
        if (!refused) return route.continue();
        await route.fulfill({ status: 500, json: { statusCode: 500, message: 'Internal server error' } });
      });

      await page.goto(`/compliance/user/${TEST_USER_DATA_ID}?session=${token}`);
      await page.waitForLoadState('networkidle');
      await page.waitForTimeout(2000);

      const transactionsTab = page.getByRole('button', { name: /Transactions \(/i });
      await transactionsTab.click();
      await page.getByText(TEST_PENDING_TX_UID, { exact: true }).click();
      await page.getByRole('button', { name: 'Change route', exact: true }).click();
      const routeSelect = page.getByLabel('Neue Kaufroute');
      const firstRouteValue = await routeSelect.locator('option:not([disabled])').first().getAttribute('value');
      await routeSelect.selectOption(firstRouteValue ?? '');
      await page.getByRole('button', { name: 'Change route', exact: true }).last().click();
      await expect(page.getByText(/Die Kundendaten konnten nicht neu geladen werden/)).toBeVisible({ timeout: 10000 });
      await page.waitForTimeout(300);

      await expect(page).toHaveScreenshot('compliance-user-36-change-route-reload-failed.png', {
        fullPage: true,
        maxDiffPixels: 5000,
      });

      await page.getByRole('button', { name: 'Cancel', exact: true }).click();
      await expect(page.getByText(/^Reload failed:/)).toBeVisible();
      await expect(page.getByRole('button', { name: 'Change route', exact: true })).toHaveCount(0);
      await page.waitForTimeout(300);

      await expect(page).toHaveScreenshot('compliance-user-37-dossier-reload-failed.png', {
        fullPage: true,
        maxDiffPixels: 5000,
      });
    });

    test('shows the mail reset note and the running route change', async ({ page }) => {
      // The dossier says that the change resets the mail send date of the pending transaction
      await page.route(`**/v1/support/${TEST_USER_DATA_ID}`, async (route) => {
        const response = await route.fetch();
        const data = await response.json();
        const transactions = Array.isArray(data.transactions)
          ? data.transactions.map((tx: Record<string, unknown>) =>
              tx.uid === TEST_PENDING_TX_UID ? { ...tx, buyCryptoRouteChangeResetsMail: true } : tx,
            )
          : [];
        await route.fulfill({ response, json: { ...data, transactions } });
      });

      await page.goto(`/compliance/user/${TEST_USER_DATA_ID}?session=${token}`);
      await page.waitForLoadState('networkidle');
      await page.waitForTimeout(2000);

      const transactionsTab = page.getByRole('button', { name: /Transactions \(/i });
      await transactionsTab.click();
      await page.getByText(TEST_PENDING_TX_UID, { exact: true }).click();
      await page.getByRole('button', { name: 'Change route', exact: true }).click();
      await expect(page.getByText(/setzt das Mail-Versanddatum zurück/)).toBeVisible();
      await page.waitForTimeout(300);

      await expect(page).toHaveScreenshot('compliance-user-30-change-route-mail-reset.png', {
        fullPage: true,
        maxDiffPixels: 5000,
      });

      // The route change never gets an answer, so the dialog stays in its loading state and nothing changes
      await page.route('**/v1/buyCrypto/*', async (route) => {
        if (route.request().method() !== 'PUT') return route.continue();
      });
      const routeSelect = page.getByLabel('Neue Kaufroute');
      const firstRouteValue = await routeSelect.locator('option:not([disabled])').first().getAttribute('value');
      await routeSelect.selectOption(firstRouteValue ?? '');
      await page.getByRole('button', { name: 'Change route', exact: true }).last().click();
      await expect(routeSelect).toBeDisabled();
      await page.waitForTimeout(300);

      await expect(page).toHaveScreenshot('compliance-user-31-change-route-loading.png', {
        fullPage: true,
        maxDiffPixels: 5000,
      });
    });

    test('shows Users tab', async ({ page }) => {
      await page.goto(`/compliance/user/${TEST_USER_DATA_ID}?session=${token}`);
      await page.waitForLoadState('networkidle');
      await page.waitForTimeout(2000);

      // Click Users tab
      await page.getByRole('button', { name: /Users \(/i }).click();
      await page.waitForTimeout(500);

      await expect(page).toHaveScreenshot('compliance-user-04-users-tab.png', {
        fullPage: true,
        maxDiffPixels: 5000,
      });
    });

    test('shows KYC Steps tab', async ({ page }) => {
      await page.goto(`/compliance/user/${TEST_USER_DATA_ID}?session=${token}`);
      await page.waitForLoadState('networkidle');
      await page.waitForTimeout(2000);

      // Click KYC Steps tab
      await page.getByRole('button', { name: /KYC Steps \(/i }).click();
      await page.waitForTimeout(500);

      await expect(page).toHaveScreenshot('compliance-user-05-kyc-steps-tab.png', {
        fullPage: true,
        maxDiffPixels: 5000,
      });
    });

    test('shows Bank Data tab', async ({ page }) => {
      await page.goto(`/compliance/user/${TEST_USER_DATA_ID}?session=${token}`);
      await page.waitForLoadState('networkidle');
      await page.waitForTimeout(2000);

      // Click Bank Data tab
      await page.getByRole('button', { name: /Bank Data \(/i }).click();
      await page.waitForTimeout(500);

      await expect(page).toHaveScreenshot('compliance-user-06-bank-data-tab.png', {
        fullPage: true,
        maxDiffPixels: 5000,
      });
    });

    test('shows Buy Routes tab', async ({ page }) => {
      await page.goto(`/compliance/user/${TEST_USER_DATA_ID}?session=${token}`);
      await page.waitForLoadState('networkidle');
      await page.waitForTimeout(2000);

      // Click Buy Routes tab
      await page.getByRole('button', { name: /Buy Routes \(/i }).click();
      await page.waitForTimeout(500);

      await expect(page).toHaveScreenshot('compliance-user-07-buy-routes-tab.png', {
        fullPage: true,
        maxDiffPixels: 5000,
      });
    });

    test('shows Sell Routes tab', async ({ page }) => {
      await page.goto(`/compliance/user/${TEST_USER_DATA_ID}?session=${token}`);
      await page.waitForLoadState('networkidle');
      await page.waitForTimeout(2000);

      // Click Sell Routes tab
      await page.getByRole('button', { name: /Sell Routes \(/i }).click();
      await page.waitForTimeout(500);

      await expect(page).toHaveScreenshot('compliance-user-08-sell-routes-tab.png', {
        fullPage: true,
        maxDiffPixels: 5000,
      });
    });
  });

  // NOTE: Bank TX Return tests are skipped - no test transaction data available
  // To add these tests later, create test data and uncomment:
  // test.describe('Compliance Bank TX Return Page (/compliance/bank-tx/:id/return)', () => { ... });

  test.describe('Compliance KYC Stats Page (/compliance/kyc-stats)', () => {
    test('renders KYC stats table correctly', async ({ page }) => {
      await page.goto(`/compliance/kyc-stats?session=${token}`);
      await page.waitForLoadState('networkidle');
      await page.waitForTimeout(1000);

      // Verify page loaded with table
      await expect(page.getByText('As of 31.12.:')).toBeVisible();
      await expect(page.getByText('2021')).toBeVisible();
      await expect(page.getByText('2025')).toBeVisible();

      // Verify row labels
      await expect(page.getByText('KYC files managed on 01.01.xxxx')).toBeVisible();
      await expect(page.getByText('KYC files managed on 31.12.20xx')).toBeVisible();

      await expect(page).toHaveScreenshot('compliance-kyc-stats-01-table.png', {
        fullPage: true,
        maxDiffPixels: 5000,
      });
    });

    test('displays correct data values', async ({ page }) => {
      await page.goto(`/compliance/kyc-stats?session=${token}`);
      await page.waitForLoadState('networkidle');
      await page.waitForTimeout(1000);

      // Verify all year columns are present
      const years = ['2021', '2022', '2023', '2024', '2025', '2026'];
      for (const year of years) {
        await expect(page.getByText(year)).toBeVisible();
      }

      // Verify all row labels
      const rowLabels = [
        'KYC files managed on 01.01.xxxx',
        'Internal: Reopened KYC files',
        'Internal: New KYC files',
        'KYC files added between 01.01.20xx and 31.12.20xx',
        '*KYC files managed during the year',
        'KYC files closed between 01.01.20xx and 31.12.20xx',
        'KYC files managed on 31.12.20xx',
      ];
      for (const label of rowLabels) {
        await expect(page.getByText(label)).toBeVisible();
      }

      // Verify specific data values using regex to handle different apostrophe characters
      const table = page.locator('table');

      // 2021 values
      await expect(table.getByText('250').first()).toBeVisible();

      // 2022 values (use regex to match apostrophe variants)
      await expect(table.getByText(/1.947/).first()).toBeVisible();
      await expect(table.getByText(/2.192/).first()).toBeVisible();
      await expect(table.getByText(/2.197/).first()).toBeVisible();

      // 2023 values
      await expect(table.getByText('509').first()).toBeVisible();
      await expect(table.getByText(/2.701/).first()).toBeVisible();
      await expect(table.getByText(/2.127/).first()).toBeVisible();
      await expect(table.getByText('574').first()).toBeVisible();

      // 2024 values
      await expect(table.getByText('87').first()).toBeVisible();
      await expect(table.getByText('611').first()).toBeVisible();
      await expect(table.getByText('698').first()).toBeVisible();
      await expect(table.getByText(/1.272/).first()).toBeVisible();
      await expect(table.getByText('253').first()).toBeVisible();
      await expect(table.getByText(/1.019/).first()).toBeVisible();

      // 2025 values
      await expect(table.getByText(/2.006/).first()).toBeVisible();
      await expect(table.getByText(/3.025/).first()).toBeVisible();
    });
  });
});
