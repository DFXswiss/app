import { expect, Page, Route, test } from '@playwright/test';

/**
 * E2E Visual Regression Tests: optional e-mails on the settings screen
 *
 * Route:
 *   - /settings  (Emails section: optional emails on, turned off, the error when the preference cannot be read,
 *                 the error when it cannot be saved, with and without a message from the API, and the busy state
 *                 while it is saved)
 *
 * Auth is a synthetic unsigned JWT (role User). The settings bootstrap GETs and GET/PUT /v1/mailPreference are
 * mocked with synthetic fixtures (the PUT echoes its body or answers 500, with or without a message); unmatched
 * v1/v2 calls get 501. A green run proves the section renders these answers and sends the PUT on a click. It does not
 * prove production auth or that the API stores the preference; e2e-stack/specs/account.spec.ts checks that against
 * the real API.
 */

async function json(route: Route, body: unknown, status = 200): Promise<void> {
  await route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
}

function jwt(): string {
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${encode({ alg: 'none', typ: 'JWT' })}.${encode({
    account: 1,
    user: 1,
    role: 'User',
    exp: Math.floor(Date.now() / 1000) + 3600,
  })}.synthetic`;
}

const LABEL = 'Optional emails (newsletters, marketing, announcements, community invitations)';
const NOTE =
  'Emails about your transactions and payouts, KYC and compliance, login and security, and legally required notices are always sent.';

async function installRoutes(
  page: Page,
  preference: { optionalMails: boolean } | 'error',
  save: 'echo' | 'error' | 'error-without-message' | Promise<void> = 'echo',
): Promise<string[]> {
  const puts: string[] = [];

  await page.route('**/v1/**', async (route: Route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const method = request.method();

    if (method === 'GET' && path === '/v1/language') {
      return json(route, [
        { id: 1, name: 'Deutsch', symbol: 'DE' },
        { id: 2, name: 'English', symbol: 'EN' },
      ]);
    }
    if (method === 'GET' && path === '/v1/fiat')
      return json(route, [{ id: 1, name: 'CHF', buyable: true, sellable: true }]);
    if (method === 'GET' && ['/v1/asset', '/v1/bankAccount', '/v1/country'].includes(path)) return json(route, []);
    if (method === 'GET' && path === '/v1/setting/infoBanner') return json(route, null);
    if (method === 'GET' && path === '/v1/mailPreference') {
      return preference === 'error'
        ? json(route, { statusCode: 500, message: 'Mail preference unavailable' }, 500)
        : json(route, preference);
    }
    if (method === 'PUT' && path === '/v1/mailPreference') {
      const body = request.postData() ?? '';
      puts.push(body);
      // a promise holds the answer back until the test releases it, to capture the saving state
      if (save instanceof Promise) await save;
      if (save === 'error') return json(route, { statusCode: 500, message: 'Mail preference not saved' }, 500);
      // an empty message reaches the component as an error without a usable message, so it shows its own text
      if (save === 'error-without-message') return json(route, { statusCode: 500, message: '' }, 500);
      return json(route, JSON.parse(body));
    }

    await json(route, { error: 'Unexpected test request' }, 501);
  });

  await page.route('**/v2/**', async (route: Route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (request.method() === 'GET' && path === '/v2/user') {
      return json(route, {
        id: 1,
        activeAddress: {
          address: '0x0000000000000000000000000000000000000001',
          wallet: 'DFX',
          explorerUrl: 'https://example.invalid',
        },
        addresses: [
          {
            address: '0x0000000000000000000000000000000000000001',
            wallet: 'DFX',
            explorerUrl: 'https://example.invalid',
          },
        ],
        mail: 'settings.mails@example.com',
        currency: { id: 1, name: 'CHF' },
        language: { id: 2, name: 'English', symbol: 'EN' },
        kyc: { level: 20, status: 'InProgress', phoneCallStatus: 'Completed' },
        disabledAddresses: [],
      });
    }
    await json(route, { error: 'Unexpected test request' }, 501);
  });

  return puts;
}

const shot = { fullPage: true, maxDiffPixels: 5000 };

test.describe('Settings optional e-mails - Visual Regression Tests', () => {
  const token = jwt();

  test('optional e-mails on, then turned off', async ({ page }) => {
    const puts = await installRoutes(page, { optionalMails: true });

    await page.goto(`/settings?session=${encodeURIComponent(token)}&lang=en`);
    const checkbox = page.getByRole('checkbox', { name: LABEL });
    await expect(checkbox).toBeChecked({ timeout: 15_000 });
    await expect(checkbox).toHaveAccessibleDescription(NOTE);
    await page.waitForTimeout(1000);
    await expect(page).toHaveScreenshot('settings-optional-mails-01-on.png', shot);

    await checkbox.click();
    await expect(checkbox).not.toBeChecked();
    await expect(checkbox).toHaveAttribute('aria-busy', 'false');
    expect(puts).toEqual([JSON.stringify({ optionalMails: false })]);
    await expect(page).toHaveScreenshot('settings-optional-mails-02-off.png', shot);
  });

  test('preference cannot be read', async ({ page }) => {
    await installRoutes(page, 'error');

    await page.goto(`/settings?session=${encodeURIComponent(token)}&lang=en`);
    await expect(page.getByRole('alert').filter({ hasText: 'Mail preference unavailable' })).toBeVisible({
      timeout: 15_000,
    });
    await expect(page.getByRole('checkbox', { name: LABEL })).toHaveCount(0);
    await page.waitForTimeout(1000);
    await expect(page).toHaveScreenshot('settings-optional-mails-03-error.png', shot);
  });

  test('preference cannot be saved', async ({ page }) => {
    const puts = await installRoutes(page, { optionalMails: true }, 'error');

    await page.goto(`/settings?session=${encodeURIComponent(token)}&lang=en`);
    const checkbox = page.getByRole('checkbox', { name: LABEL });
    await expect(checkbox).toBeChecked({ timeout: 15_000 });

    await checkbox.click();
    await expect(page.getByRole('alert').filter({ hasText: 'Mail preference not saved' })).toBeVisible();
    await expect(checkbox).toBeChecked();
    await expect(checkbox).toHaveAttribute('aria-busy', 'false');
    expect(puts).toEqual([JSON.stringify({ optionalMails: false })]);
    await page.waitForTimeout(1000);
    await expect(page).toHaveScreenshot('settings-optional-mails-04-save-error.png', shot);
  });

  test('preference cannot be saved and the API sends no message', async ({ page }) => {
    const puts = await installRoutes(page, { optionalMails: true }, 'error-without-message');

    await page.goto(`/settings?session=${encodeURIComponent(token)}&lang=en`);
    const checkbox = page.getByRole('checkbox', { name: LABEL });
    await expect(checkbox).toBeChecked({ timeout: 15_000 });

    await checkbox.click();
    await expect(page.getByRole('alert').filter({ hasText: 'Your email setting could not be saved.' })).toBeVisible();
    await expect(checkbox).toBeChecked();
    await expect(checkbox).toHaveAttribute('aria-busy', 'false');
    expect(puts).toEqual([JSON.stringify({ optionalMails: false })]);
    await page.waitForTimeout(1000);
    await expect(page).toHaveScreenshot('settings-optional-mails-06-save-error-without-message.png', shot);
  });

  test('saving shows a busy state', async ({ page }) => {
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => (release = resolve));
    const puts = await installRoutes(page, { optionalMails: false }, held);

    await page.goto(`/settings?session=${encodeURIComponent(token)}&lang=en`);
    const checkbox = page.getByRole('checkbox', { name: LABEL });
    await expect(checkbox).not.toBeChecked({ timeout: 15_000 });

    await checkbox.click();
    await expect(checkbox).toHaveAttribute('aria-busy', 'true');
    await expect(page.getByTestId('optional-mails-saving')).toBeVisible();
    await expect(checkbox).toBeFocused();
    expect(puts).toEqual([JSON.stringify({ optionalMails: true })]);
    await expect(page).toHaveScreenshot('settings-optional-mails-05-saving.png', { ...shot, animations: 'disabled' });

    release();
    await expect(checkbox).toBeChecked();
    await expect(checkbox).toHaveAttribute('aria-busy', 'false');
    await expect(page.getByTestId('optional-mails-saving')).toHaveCount(0);
  });
});
