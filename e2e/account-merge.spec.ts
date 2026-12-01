import { expect, Page, Route, test } from '@playwright/test';

const OTP = 'synthetic-merge-otp';
const KYC_HASH = 'SYNTHETIC_MASTER_KYC_HASH';

const OPEN_PREVIEW = {
  status: 'Open',
  reason: 'Mail',
  addresses: ['0x12***1234'],
  accountMail: 'mast***@example.com',
};

const CHF_FIAT = {
  id: 1,
  name: 'CHF',
  buyable: true,
  sellable: true,
  cardBuyable: false,
  cardSellable: false,
  instantBuyable: false,
  instantSellable: false,
};

// No session: the page loads only what the app loads for every visitor, and no user, KYC or bank accounts.
const GET_RESPONSES: Record<string, unknown> = {
  '/v1/language': [
    { id: 1, name: 'Deutsch', symbol: 'DE', foreignName: 'Deutsch', enable: true },
    { id: 2, name: 'English', symbol: 'EN', foreignName: 'English', enable: true },
  ],
  '/v1/fiat': [CHF_FIAT],
  '/v1/asset': [],
  '/v1/country': [],
  '/v1/setting/infoBanner': null,
};

interface MergeCalls {
  confirm: number;
  reject: number;
}

async function json(route: Route, body: unknown, status = 200): Promise<void> {
  await route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
}

async function installRoutes(page: Page, preview: unknown = OPEN_PREVIEW): Promise<MergeCalls> {
  const calls: MergeCalls = { confirm: 0, reject: 0 };

  await page.route(/\/v[12]\//, async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    const method = request.method();

    if (method === 'GET' && path === '/v1/auth/merge' && url.searchParams.get('code') === OTP) {
      return json(route, preview);
    }

    // Confirmed from a mail app without a session: the API merges but issues no access token.
    if (method === 'POST' && path === '/v1/auth/merge/confirm' && request.postDataJSON()?.code === OTP) {
      calls.confirm++;
      return json(route, { kycHash: KYC_HASH }, 201);
    }

    if (method === 'POST' && path === '/v1/auth/merge/reject' && request.postDataJSON()?.code === OTP) {
      calls.reject++;
      return route.fulfill({ status: 201, body: '' });
    }

    if (method === 'GET' && path in GET_RESPONSES) return json(route, GET_RESPONSES[path]);

    if (method === 'POST' && path === '/v1/log/clientError') return json(route, {}, 201);

    await json(route, { error: `Unexpected ${method} ${path}` }, 501);
  });

  return calls;
}

test.describe('Account Merge - UI Flow', () => {
  test('shows what will be added and changes nothing before a button is clicked', async ({ page }) => {
    const calls = await installRoutes(page);

    await page.goto(`/account-merge?otp=${OTP}&lang=en`);

    await expect(page.getByText('This wallet address will be added to the account mast***@example.com:')).toBeVisible({
      timeout: 15000,
    });
    await expect(page.getByText('0x12***1234', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Add address', exact: true })).toBeEnabled();
    await expect(page.getByRole('button', { name: 'Reject address', exact: true })).toBeEnabled();
    expect(calls).toEqual({ confirm: 0, reject: 0 });
    await expect(page).toHaveScreenshot('account-merge-preview.png', { fullPage: true, maxDiffPixels: 1000 });
  });

  test('adds the address on the click and shows the My account button', async ({ page }) => {
    const calls = await installRoutes(page);

    await page.goto(`/account-merge?otp=${OTP}&lang=en`);
    await page.getByRole('button', { name: 'Add address', exact: true }).click({ timeout: 15000 });

    await expect(page.getByText('Wallet address added', { exact: true })).toBeVisible({ timeout: 15000 });
    await expect(page.getByRole('button', { name: 'My account', exact: true })).toBeVisible();
    expect(calls).toEqual({ confirm: 1, reject: 0 });
    await expect(page).toHaveScreenshot('account-merge-confirmed.png', { fullPage: true, maxDiffPixels: 1000 });
  });

  test('rejects the address on the click and confirms that nothing was merged', async ({ page }) => {
    const calls = await installRoutes(page);

    await page.goto(`/account-merge?otp=${OTP}&lang=en`);
    await page.getByRole('button', { name: 'Reject address', exact: true }).click({ timeout: 15000 });

    await expect(page.getByText('Address rejected', { exact: true })).toBeVisible({ timeout: 15000 });
    await expect(page.getByText('Nothing was merged. The accounts stay separate.', { exact: true })).toBeVisible();
    expect(calls).toEqual({ confirm: 0, reject: 1 });
    await expect(page).toHaveScreenshot('account-merge-rejected.png', { fullPage: true, maxDiffPixels: 1000 });
  });

  test('shows a used request as final, without buttons', async ({ page }) => {
    await installRoutes(page, { status: 'Completed' });

    await page.goto(`/account-merge?otp=${OTP}&lang=en`);

    await expect(page.getByText('Request already confirmed', { exact: true })).toBeVisible({ timeout: 15000 });
    await expect(page.getByRole('button', { name: 'Add address', exact: true })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Reject address', exact: true })).toHaveCount(0);
  });
});
