import { test, expect, Page, Route } from './visual/fixtures';

/**
 * E2E Visual Regression Tests: Payment routes with and without deposit, and the default configuration save error
 *
 * Route:
 *   - /routes  (sell route with deposit, sell route without deposit, swap route without deposit, the default
 *     configuration form after a refused save)
 *
 * The API sends a sell or swap route without `deposit` while its chain is switched off at runtime; the cards of such
 * routes leave out deposit address and deposit blockchains. The opened default configuration names the setting "Always
 * show QR code" (switch paymentPageQrByDevice on). A refused save of the default configuration keeps the
 * form open and shows the API's message above the Cancel and Save buttons. This spec is only the handbook baseline of these
 * variants, not the real test of the screen (e2e-stack/specs/payment-links.spec.ts).
 *
 * Auth is a synthetic unsigned JWT (`alg: none`, role User). Every API call is mocked via page.route(...), so the
 * suite does not need a live API; unmatched v1/v2 calls are fulfilled with 501. UI language is pinned with `lang=en`.
 *
 * Intercepted endpoints:
 *   - GET  /v1/language, /v1/fiat, /v1/asset, /v1/bankAccount, /v1/country, /v1/setting/infoBanner
 *   - GET  /v1/route, /v1/paymentLink/config
 *   - GET  /v1/paymentLink, PUT /v1/paymentLink/config (refused with 400; only the save error test)
 *   - GET  /v2/user
 *
 * Synthetic fixtures: fake ids/addresses only — no production data.
 */

async function json(route: Route, body: unknown): Promise<void> {
  await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
}

const ADDRESS = '0x0000000000000000000000000000000000000001';

// the wallet context initialises from the address and blockchains of the session
function jwt(): string {
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${encode({ alg: 'none', typ: 'JWT' })}.${encode({
    account: 1,
    user: 1,
    address: ADDRESS,
    role: 'User',
    blockchains: ['Ethereum'],
    exp: Math.floor(Date.now() / 1000) + 3600,
  })}.synthetic`;
}
const SELL_DEPOSIT = '0x0000000000000000000000000000000000000012';

const SELL_WITH_DEPOSIT = {
  id: 12,
  active: true,
  currency: { id: 1, name: 'CHF' },
  iban: 'CH9300762011623852957',
  deposit: { address: SELL_DEPOSIT, blockchains: ['Ethereum', 'Polygon'] },
  volume: 200,
  annualVolume: 2000,
};

// the chain of this sell route is switched off at runtime: the API sends it without deposit
const SELL_WITHOUT_DEPOSIT = { ...SELL_WITH_DEPOSIT, id: 13, iban: 'DE89370400440532013000', deposit: undefined };

// a swap route on a switched-off chain: the API sends it without deposit (the context lists only active routes)
const SWAP_WITHOUT_DEPOSIT = {
  id: 22,
  active: true,
  asset: { id: 1, name: 'USDT', blockchain: 'Ethereum' },
  volume: 300,
  annualVolume: 3000,
};

const PAYMENT_LINK = {
  id: 'pl1',
  routeId: '12',
  externalId: 'shop-1',
  label: 'Shop',
  status: 'Active',
  mode: 'Multiple',
  lnurl: 'LNURL1DP68GURN8GHJ7',
  url: 'https://example.invalid/v1/lnurlp/pl1',
};

const SAVE_ERROR = 'Invalid payment link configuration';

// paymentLinks: the user has payment links switched on, so the context loads them (GET /v1/paymentLink)
async function installRoutes(page: Page, { paymentLinks = false }: { paymentLinks?: boolean } = {}): Promise<void> {
  await page.route('**/v1/**', async (route: Route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;

    if (request.method() === 'GET') {
      if (path === '/v1/language') {
        return json(route, [
          { id: 1, name: 'Deutsch', symbol: 'DE' },
          { id: 2, name: 'English', symbol: 'EN' },
        ]);
      }
      if (path === '/v1/fiat') return json(route, [{ id: 1, name: 'CHF', buyable: true, sellable: true }]);
      if (['/v1/asset', '/v1/bankAccount', '/v1/country'].includes(path)) return json(route, []);
      if (path === '/v1/setting/infoBanner') return json(route, null);
      if (path === '/v1/route') {
        return json(route, { buy: [], sell: [SELL_WITH_DEPOSIT, SELL_WITHOUT_DEPOSIT], swap: [SWAP_WITHOUT_DEPOSIT] });
      }
      if (path === '/v1/paymentLink/config') {
        return json(route, {
          standards: ['OpenCryptoPay'],
          minCompletionStatus: 'TxMempool',
          displayQr: false,
          paymentTimeout: 60,
          cancellable: true,
        });
      }
    }

    await route.fulfill({
      status: 501,
      contentType: 'application/json',
      body: JSON.stringify({ error: 'Unexpected test request' }),
    });
  });

  await page.route('**/v2/**', async (route: Route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;

    if (request.method() === 'GET' && path === '/v2/user') {
      const address = {
        address: ADDRESS,
        wallet: 'DFX',
        explorerUrl: 'https://example.invalid',
        blockchains: ['Ethereum'],
        isCustody: false,
      };
      return json(route, {
        id: 1,
        accountId: 1,
        activeAddress: address,
        addresses: [address],
        mail: 'payment.routes@example.com',
        currency: { id: 1, name: 'CHF' },
        language: { id: 2, name: 'English', symbol: 'EN' },
        kyc: { level: 30, status: 'Completed', phoneCallStatus: 'Completed' },
        paymentLink: { active: paymentLinks },
        disabledAddresses: [],
      });
    }

    await route.fulfill({
      status: 501,
      contentType: 'application/json',
      body: JSON.stringify({ error: 'Unexpected test request' }),
    });
  });
}

test.describe('Payment routes with and without deposit - Visual Regression Tests', () => {
  test('sell and swap routes without deposit show no deposit rows', async ({ page }) => {
    await installRoutes(page);

    await page.goto(`/routes?session=${encodeURIComponent(jwt())}&lang=en`);
    await expect(page.getByText('Route 12', { exact: true })).toBeVisible({ timeout: 15_000 });

    for (const title of ['Route 12', 'Route 13', 'Route 22']) {
      await page.getByText(title, { exact: true }).click();
    }

    // only the sell route with deposit shows the deposit rows
    await expect(page.getByText('Deposit address', { exact: true })).toHaveCount(1);
    await expect(page.getByText('Deposit blockchains', { exact: true })).toHaveCount(1);

    // the page scrolls inside the layout, so each variant is taken with its card at the top of the view
    const variants = [
      ['Route 12', 'payment-routes-deposit-01-sell-with-deposit.png'],
      ['Route 13', 'payment-routes-deposit-02-sell-without-deposit.png'],
      ['Route 22', 'payment-routes-deposit-03-swap-without-deposit.png'],
    ] as const;
    for (const [title, file] of variants) {
      await page.getByText(title, { exact: true }).evaluate((element) => element.scrollIntoView({ block: 'start' }));
      await page.waitForTimeout(500);
      await expect(page).toHaveScreenshot(file);
    }
  });

  test('a failed save of the default configuration stays in its form with the error', async ({ page }) => {
    await installRoutes(page, { paymentLinks: true });

    // the merchant has one payment link, so the screen lists the default configuration; the save is refused
    await page.route('**/v1/paymentLink**', async (route: Route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname;

      if (request.method() === 'GET' && path === '/v1/paymentLink') return json(route, [PAYMENT_LINK]);
      if (request.method() === 'PUT' && path === '/v1/paymentLink/config') {
        return route.fulfill({
          status: 400,
          contentType: 'application/json',
          body: JSON.stringify({ statusCode: 400, message: SAVE_ERROR, error: 'Bad Request' }),
        });
      }
      await route.fallback();
    });

    await page.goto(`/routes?session=${encodeURIComponent(jwt())}&lang=en`);
    // the row opens with its chevron, not with its text
    await page.getByText('Default configuration', { exact: true }).locator('xpath=..').getByRole('img').click();
    const editConfiguration = page.getByRole('button', { name: 'Edit configuration' });
    await editConfiguration.scrollIntoViewIfNeeded();
    await expect(page.getByText('Always show QR code', { exact: true })).toBeVisible();
    await page.waitForTimeout(500);
    await expect(page).toHaveScreenshot('payment-routes-deposit-05-default-configuration.png');
    await editConfiguration.click();
    await page.getByRole('button', { name: 'Save' }).click();

    await expect(page.getByText(SAVE_ERROR)).toBeVisible({ timeout: 15_000 });
    await page.waitForTimeout(500);
    await expect(page).toHaveScreenshot('payment-routes-deposit-04-default-configuration-save-error.png');
  });
});
