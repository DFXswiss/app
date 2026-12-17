import { test, expect } from '@playwright/test';
import { gotoWithSession, loginAs } from '../e2e-stack/specs/fixtures/auth';
import { queryOne } from '../e2e-stack/specs/fixtures/db';

/**
 * E2E Visual Regression Tests: Partner onboarding fee
 *
 * Route:
 *   - /partner/onboarding-fee (whoever the API grants the canManagePartnerOnboardingFee capability:
 *     Partner, Admin and SuperAdmin)
 *
 * Runs against a real local API (see CONTRIBUTING.md, "Visual regression tests"). The screen loads
 * the capability from the API, so the fixture logs in a deterministic
 * Partner or Admin wallet and elevates its DB role. A Partner sees the referral-code sentence; an
 * Admin, whose assignments the API does not attribute to the caller, sees the intro without it.
 *
 * Precondition of the Admin case: the Admin account holds the API's staff KYC clearance (verified
 * name, account in the staffKycClearance setting, capability granted). This project has no global
 * setup that seeds it, so the case waits for it with ensureStaffKycClearance below.
 *
 * Required environment (in addition to REACT_APP_API_URL for the frontend):
 *   E2E_API_URL        API base URL, e.g. http://localhost:3000
 *   E2E_FRONTEND_URL   Frontend base URL, e.g. http://localhost:3001
 *   E2E_PG_HOST        host of the local API database, e.g. localhost
 *   E2E_PG_PASSWORD    password of the local API database
 * Optional: E2E_PG_PORT / E2E_PG_USER / E2E_PG_DATABASE (harness defaults 5432 / sa / dfx).
 * The harness dependencies must be installed (`npm ci --prefix e2e-stack`).
 *
 * The screenshots capture the empty assign dialog and the same dialog with an out-of-range amount: no
 * customer address is entered and no fee is assigned, so the run changes no customer data. The page
 * with its customer overview and every dialog on both widths is pinned by the gate spec
 * e2e/partner-customer-overview.spec.ts.
 */

const REQUIRED_ENV = ['E2E_API_URL', 'E2E_FRONTEND_URL', 'E2E_PG_HOST', 'E2E_PG_PASSWORD'];

/**
 * An Admin uses the partner endpoints on the API's staff path, which requires the staff KYC
 * clearance; without it the API reports canManagePartnerOnboardingFee as false and the screen sends
 * the Admin away. This project has no global setup, so the step is taken here, like
 * ensureStaffKycClearance of e2e-stack/specs/dashboard-financial.spec.ts: a verified name on the
 * account (loginAs sets it), then wait until the API's clearance job put the account into the
 * staffKycClearance setting and the API, which refreshes its set from that setting, grants the
 * capability to this session.
 */
async function ensureStaffKycClearance(address: string, jwt: string): Promise<void> {
  const account = await queryOne<{ userDataId: number }>('SELECT "userDataId" FROM "user" WHERE address = $1', [
    address,
  ]);
  if (account?.userDataId == null) throw new Error(`ensureStaffKycClearance: no account for ${address}`);
  await queryOne('UPDATE user_data SET "verifiedName" = $1 WHERE id = $2', ['E2E Test Staff', account.userDataId]);

  const timeoutMs = 120_000;
  const intervalMs = 3_000;
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const row = await queryOne<{ value: unknown }>('SELECT value FROM setting WHERE key = $1', ['staffKycClearance']);
    const ids: unknown = typeof row?.value === 'string' ? JSON.parse(row.value) : row?.value;
    const cleared = Array.isArray(ids) && ids.some((id) => Number(id) === account.userDataId);
    if (cleared) {
      const response = await fetch(`${process.env.E2E_API_URL}/v2/user`, {
        headers: { Authorization: `Bearer ${jwt}` },
      });
      const user = response.ok
        ? ((await response.json()) as { capabilities?: { canManagePartnerOnboardingFee?: unknown } })
        : undefined;
      if (user?.capabilities?.canManagePartnerOnboardingFee === true) return;
    }
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
  throw new Error(`ensureStaffKycClearance: the API did not clear account ${account.userDataId} within ${timeoutMs}ms`);
}

test.describe('Partner onboarding fee - Visual Regression Tests', () => {
  test.beforeAll(() => {
    const missing = REQUIRED_ENV.filter((name) => !process.env[name]);
    if (missing.length) throw new Error(`Set ${missing.join(', ')} to point this spec at the local API`);
  });

  test('shows the empty assign dialog and the range rule for an invalid amount (EN)', async ({ page }) => {
    const { jwt } = await loginAs('Partner');
    await gotoWithSession(page, '/partner/onboarding-fee?lang=en', jwt);

    await expect(page.getByRole('button', { name: 'Assign by address', exact: true })).toBeVisible({ timeout: 20000 });
    await expect(page.getByRole('button', { name: 'Remove by address', exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Assign by address', exact: true }).click();

    // The dialog has only the address and the free amount input; no quick-pick amounts are offered.
    const assign = page.getByRole('dialog', { name: 'Assign onboarding fee', exact: true });
    const amountInput = assign.getByLabel('Onboarding fee (CHF)', { exact: true });
    await expect(amountInput).toBeVisible({ timeout: 20000 });
    await expect(assign.getByRole('group')).toHaveCount(0);
    await expect(assign.getByRole('button', { name: 'Assign', exact: true })).toBeDisabled();
    await page.waitForTimeout(1000);

    await expect(page).toHaveScreenshot('partner-onboarding-fee-01-en.png', {
      fullPage: true,
      maxDiffPixels: 5000,
    });

    // An out-of-range amount: the rule marks the field once it is left, so the field is blurred before
    // the capture.
    await amountInput.fill('0');
    await amountInput.blur();

    // The upper bound carries the Swiss thousands separator, whose character depends on the
    // browser's locale data, so only its position is fixed here.
    await expect(amountInput).toHaveAttribute('aria-invalid', 'true', { timeout: 10000 });
    await expect(assign.getByText(/^Enter a whole CHF amount between 1 and 1.000.000\.$/)).toBeVisible();
    await expect(assign.getByRole('button', { name: 'Assign', exact: true })).toBeDisabled();
    await page.waitForTimeout(500);

    await expect(page).toHaveScreenshot('partner-onboarding-fee-02-invalid-amount-en.png', {
      fullPage: true,
      maxDiffPixels: 5000,
    });
  });

  // An Admin (like a SuperAdmin) may use the screen, but the API does not attribute the customer to
  // the caller: the intro leaves out the referral-code sentence.
  test('shows the intro without the referral-code sentence to an Admin (EN)', async ({ page }) => {
    const { jwt, wallet } = await loginAs('Admin');
    await ensureStaffKycClearance(wallet.address, jwt);
    await gotoWithSession(page, '/partner/onboarding-fee?lang=en', jwt);

    await expect(page.getByRole('button', { name: 'Assign by address', exact: true })).toBeVisible({ timeout: 20000 });
    await expect(
      page.getByText('Enter the wallet address of your customer and the onboarding fee.', { exact: true }),
    ).toBeVisible();
    await expect(page.getByText('The customer is attributed to your referral code.')).toHaveCount(0);

    await page.getByRole('button', { name: 'Assign by address', exact: true }).click();
    const assign = page.getByRole('dialog', { name: 'Assign onboarding fee', exact: true });
    await expect(assign.getByLabel('Onboarding fee (CHF)', { exact: true })).toBeVisible({ timeout: 20000 });
    await expect(assign.getByText('The customer is attributed to your referral code.')).toHaveCount(0);
    await expect(assign.getByRole('button', { name: 'Assign', exact: true })).toBeDisabled();
    await page.waitForTimeout(1000);

    await expect(page).toHaveScreenshot('partner-onboarding-fee-03-no-attribution-en.png', {
      fullPage: true,
      maxDiffPixels: 5000,
    });
  });
});
