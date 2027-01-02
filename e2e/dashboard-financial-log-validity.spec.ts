import { expect, Page, Route, test } from './visual/fixtures';
import { withStaffCapabilities } from './helpers/staff-capabilities';

/**
 * Visual regression for the Log Validity admin screen (/dashboard/financial/log-validity): the empty
 * form with both sections, the confirmation shown before an info point is recorded, and the success
 * message after it.
 *
 * Auth is a synthetic Admin JWT and the app shell reads are mocked, the same way as the RealUnit
 * workspace spec. The screen fetches nothing on mount; the info-point request is answered with a synthetic
 * `{ affected: 1, audited: 3 }`. A green run proves the form, the info-point confirmation and the success message
 * render. It does not prove production auth, that the API accepts `reference` or `auditAll`, or that it returns
 * `{ affected, audited }`.
 */

const STAFF_ROLE = 'Admin';

function jwt(): string {
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${encode({ alg: 'none', typ: 'JWT' })}.${encode({
    account: 1,
    user: 1,
    role: STAFF_ROLE,
    hardwareKey: 1, // a proven staff session: the hardware-key gate lets it through
    exp: Math.floor(Date.now() / 1000) + 3600,
  })}.synthetic`;
}

async function json(route: Route, body: unknown): Promise<void> {
  await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
}

async function installShellRoutes(page: Page): Promise<void> {
  await page.route('**/v1/**', async (route: Route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (
      request.method() === 'GET' &&
      ['/v1/language', '/v1/fiat', '/v1/asset', '/v1/bankAccount', '/v1/country'].includes(path)
    ) {
      return json(route, []);
    }
    if (request.method() === 'GET' && path === '/v1/setting/infoBanner') return json(route, null);
    if (request.method() === 'PUT' && path === '/v1/log/financial/validity')
      return json(route, { affected: 1, audited: 3 });
    await route.continue();
  });

  await page.route('**/v2/**', async (route: Route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (request.method() === 'GET' && path === '/v2/user') {
      return json(
        route,
        withStaffCapabilities(
          {
            id: 1,
            accountId: 1, // the account of the JWT: the app drops a user answer of any other account
            activeAddress: { address: '0x0000000000000000000000000000000000000001', wallet: 'DFX' },
            addresses: [],
            kyc: { level: 50, status: 'Completed' },
            language: { id: 1, name: 'English', symbol: 'EN' },
          },
          STAFF_ROLE,
        ),
      );
    }
    await route.continue();
  });
}

const shot = { fullPage: true, animations: 'disabled' as const };

test.describe('Log Validity - Visual Regression Tests', () => {
  // The confirmation prints the picked local time as UTC, so the zone is pinned for a stable baseline.
  test.use({ timezoneId: 'Europe/Zurich', locale: 'en-US' });

  test('form and info point confirmation', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 1400 });
    await installShellRoutes(page);
    await page.clock.install();
    await page.goto(`/dashboard/financial/log-validity?session=${encodeURIComponent(jwt())}&lang=en`);
    await page.waitForLoadState('networkidle');
    await expect(page.getByRole('heading', { name: 'By financial range / threshold' })).toBeVisible();
    await page.waitForTimeout(500);

    await expect(page).toHaveScreenshot('log-validity-01-form.png', shot);

    const dates = page.locator('input[type="datetime-local"]');
    await dates.nth(0).fill('2026-09-30T19:00');
    await dates.nth(1).fill('2026-09-30T19:02');
    await page.getByPlaceholder('Reason').fill('Bank fee debit');
    await page.getByRole('button', { name: 'Add info point (set valid)' }).click();
    await expect(page.getByText(/Record an info point for all financial data logs matching/)).toBeVisible();

    await expect(page).toHaveScreenshot('log-validity-02-info-point-confirmation.png', shot);

    // Pause before confirming, so the success message's 4 s auto-hide timer cannot fire before the capture.
    const pauseTime = await page.evaluate(() => Date.now() + 1000);
    await page.clock.pauseAt(pauseTime);
    await page.getByRole('button', { name: 'Confirm' }).click();
    await expect(page.getByText('Recorded an info point for 3 entries (1 changed to valid = true).')).toBeVisible();

    await expect(page).toHaveScreenshot('log-validity-03-info-point-success.png', shot);
  });
});
