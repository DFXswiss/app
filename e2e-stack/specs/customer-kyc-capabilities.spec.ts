/**
 * Customer KYC gates E2E — the screens follow the API's decisions on /v2/user (capabilities screeningNoticeRequired,
 * canRecommend, requestLimitIncrease, createSupportTicket), not KYC level numbers of their own.
 *
 * Runs against the full stack (real frontend, NestJS API, Postgres; external HTTP mocked). Each case reads the
 * capability from the real API for an account at a KYC level on either side of the API's threshold and checks that
 * the screen shows exactly what the capability says.
 */

import { apiGet, expect, openScreen, test } from './fixtures';
import { cleanupCreatedData, createUser } from './fixtures/factories';

interface CustomerCapabilities {
  screeningNoticeRequired?: unknown;
  canRecommend?: unknown;
  requestLimitIncrease?: { available?: unknown; missingPrerequisite?: unknown };
  createSupportTicket?: { available?: unknown };
}

const SANCTION_NOTICE =
  'Note: Your account is not verified. Your transaction will only be processed if you do not have the same name as a sanctioned or politically exposed person.';

async function capabilitiesOf(jwt: string): Promise<CustomerCapabilities> {
  const user = await apiGet<{ capabilities?: CustomerCapabilities }>('user', { jwt, version: 'v2' });
  return user.capabilities ?? {};
}

test.describe('Customer KYC capabilities', () => {
  test.afterAll(async () => {
    await cleanupCreatedData();
  });

  test('/buy: the sanction notice follows screeningNoticeRequired', async ({ page }) => {
    test.setTimeout(90000);
    for (const kycLevel of [0, 30] as const) {
      const user = await createUser({ tag: `kyc-cap-notice-${kycLevel}`, kycLevel, completePersonalData: true });
      const { screeningNoticeRequired } = await capabilitiesOf(user.jwt);
      expect(screeningNoticeRequired, `level ${kycLevel}`).toBe(kycLevel < 30);

      await openScreen(page, '/buy', user.jwt);
      await expect(page.getByRole('heading', { name: /You spend/ })).toBeVisible({ timeout: 30000 });
      await expect(page.getByText(SANCTION_NOTICE)).toHaveCount(screeningNoticeRequired === true ? 1 : 0);
    }
  });

  test('/account: the recommendation section follows canRecommend', async ({ page }) => {
    test.setTimeout(90000);
    for (const kycLevel of [30, 50] as const) {
      const user = await createUser({ tag: `kyc-cap-rec-${kycLevel}`, kycLevel, completePersonalData: true });
      const { canRecommend } = await capabilitiesOf(user.jwt);
      expect(canRecommend, `level ${kycLevel}`).toBe(kycLevel >= 50);

      await openScreen(page, '/account', user.jwt);
      await expect(page.getByText('Activity', { exact: true })).toBeVisible({ timeout: 15000 });
      await expect(page.getByRole('heading', { name: 'Recommendations' })).toHaveCount(canRecommend === true ? 1 : 0);
    }
  });

  test('/support/issue: a limit request link leads to the KYC flow exactly when the API names the missing KYC', async ({
    page,
  }) => {
    test.setTimeout(90000);
    for (const kycLevel of [30, 50] as const) {
      const user = await createUser({ tag: `kyc-cap-limit-${kycLevel}`, kycLevel, completePersonalData: true });
      const { requestLimitIncrease, createSupportTicket } = await capabilitiesOf(user.jwt);
      expect(createSupportTicket?.available, 'an account with a mail may open a ticket').toBe(true);
      expect(requestLimitIncrease?.available, `level ${kycLevel}`).toBe(kycLevel >= 50);

      await openScreen(page, '/account', user.jwt);
      await page.goto('/support/issue?issue-type=LimitRequest');
      if (requestLimitIncrease?.available === true) {
        await expect(page.getByText('Issue type', { exact: true })).toBeVisible({ timeout: 15000 });
        expect(new URL(page.url()).pathname).toBe('/support/issue');
      } else {
        expect(requestLimitIncrease?.missingPrerequisite).toBe('Kyc');
        await expect.poll(() => new URL(page.url()).pathname, { timeout: 15000 }).toBe('/kyc');
      }
    }
  });
});
