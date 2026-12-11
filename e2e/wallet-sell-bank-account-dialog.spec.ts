import { expect, test, type Page, type Route } from './visual/fixtures';
import { CHF, EUR, BTC, quoteFixture } from './helpers/handbook-api-fixtures';
import { fulfillJson, openDesk, registerThroughGuidance } from './helpers/passkey-wallet';

/**
 * The add-bank-account dialog of the passkey wallet's sell page (/wallet/sell), open over the sell form, on a desktop
 * and a mobile width. The dialog once had no surface and no close control: the sell form showed through it and there
 * was no way back (CONTRIBUTING.md, "Overlays"). This spec pins the opaque surface and the close control in pixels,
 * and checks that the close control, Escape and a click on the backdrop each return to the sell form with its amount.
 *
 * The wallet is the fixture wallet of helpers/passkey-wallet.ts. Its DFX sign-in is answered here: the login text of
 * the wallet's own login address (as the local API words it), and a synthetic unsigned JWT for the address that
 * signed. The DFX user, the asset and fiat catalogues, an empty bank-account list, the sell quote and the address check
 * are synthetic fixtures (docs/test-architecture.md, "The wallet sell bank-account dialog visual answers the DFX API
 * itself"). A green run does not prove a DFX sign-in, a quote, a bank account or any sell.
 */

const VIEWPORTS = {
  desktop: { width: 1280, height: 800 },
  mobile: { width: 390, height: 844 },
} as const;

// The local API's login text (prefix `[loc]_` of @dfx.swiss/wallet's SIGN_MESSAGE_PREFIX, its `general` template).
const LOGIN_TEXT =
  '[loc]_By_signing_this_message,_you_confirm_that_you_are_the_sole_owner_of_the_provided_Blockchain_address._Your_ID:_';

const BTC_REGTEST = { ...BTC, id: 334, uniqueName: 'BitcoinRegtest/BTC', blockchain: 'BitcoinRegtest' };

function unsignedToken(address: string): string {
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${encode({ alg: 'none', typ: 'JWT' })}.${encode({
    account: 7,
    user: 17,
    address,
    role: 'User',
    blockchains: ['BitcoinRegtest'],
    exp: 4102444800,
  })}.visual`;
}

function dfxUser(address: string): Record<string, unknown> {
  const active = { address, wallet: 'DFX', blockchains: ['BitcoinRegtest'], isCustody: false };
  return {
    id: 17,
    accountId: 7,
    activeAddress: active,
    addresses: [active],
    mail: 'wallet-sell-dialog@example.com',
    currency: CHF,
    language: { id: 2, name: 'English', symbol: 'EN', foreignName: 'English', enable: true },
    kyc: { level: 30, status: 'Completed', hash: '' },
    tradingLimit: { limit: 50000, period: 'Month' },
    disabledAddresses: [],
  };
}

// The DFX API as the wallet's sell page asks it. Registered after the wallet's own routes, so it answers first; what it
// does not know goes on to them (`fallback`).
async function installDfxRoutes(page: Page): Promise<string[]> {
  const unexpected: string[] = [];
  let address = '';
  await page.route(/\/v[12]\//, async (route: Route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    const method = request.method();
    if (path.startsWith('/v1/wallet/')) return route.fallback();
    if (method === 'GET' && path === '/v1/auth/signMessage') {
      address = url.searchParams.get('address') ?? '';
      return fulfillJson(route, { message: `${LOGIN_TEXT}${address}`, blockchains: ['BitcoinRegtest'] });
    }
    if (method === 'POST' && path === '/v1/auth') {
      const body = (request.postDataJSON() ?? {}) as { address?: string };
      return fulfillJson(route, { accessToken: unsignedToken(body.address ?? address) }, 201);
    }
    if (method === 'GET' && path === '/v2/user') return fulfillJson(route, dfxUser(address));
    if (method === 'GET' && path === '/v1/asset') return fulfillJson(route, [BTC_REGTEST]);
    if (method === 'GET' && path === '/v1/fiat') return fulfillJson(route, [CHF, EUR]);
    if (method === 'GET' && path === '/v1/bankAccount') return fulfillJson(route, []);
    if (method === 'GET' && path === '/v1/sell/address-check') return fulfillJson(route, { result: 'Ok' });
    if (method === 'PUT' && (path === '/v1/sell/paymentInfos' || path === '/v1/sell/quote')) {
      const body = (request.postDataJSON() ?? {}) as Record<string, unknown>;
      return fulfillJson(route, { ...quoteFixture('sell', false, body), asset: BTC_REGTEST });
    }
    if (method === 'POST' && path === '/v1/log/clientError') return route.fulfill({ status: 204, body: '' });
    if (path.startsWith('/v2/')) {
      unexpected.push(`${method} ${path}`);
      return fulfillJson(route, { statusCode: 404, message: 'No fixture' }, 404);
    }
    return route.fallback();
  });
  return unexpected;
}

async function openSellDialog(page: Page, viewport: keyof typeof VIEWPORTS): Promise<string[]> {
  await page.setViewportSize(VIEWPORTS[viewport]);
  await openDesk(page, 'unlocked', true);
  await registerThroughGuidance(page);
  await expect(page.getByRole('button', { name: 'Settings' })).toBeVisible();
  const unexpected = await installDfxRoutes(page);

  // An in-app navigation, as the wallet's To bank tile makes it: the wallet stays unlocked and signs in to DFX.
  await page.evaluate(() => {
    window.history.pushState({}, '', '/wallet/sell');
    window.dispatchEvent(new PopStateEvent('popstate'));
  });
  const sell = page.getByRole('region', { name: 'Sell' });
  const amount = sell.getByRole('spinbutton').first();
  await expect(amount).toBeVisible({ timeout: 30_000 });
  await amount.fill('0.01');

  await sell.getByRole('button').filter({ hasText: 'Add or select your IBAN' }).click();
  return unexpected;
}

test.describe('wallet sell: add-bank-account dialog', () => {
  test.use({ contextOptions: { reducedMotion: 'reduce' } });

  for (const viewport of ['desktop', 'mobile'] as const) {
    test(`${viewport}: the dialog is opaque, has a close control and returns to the form`, async ({ page }) => {
      const unexpected = await openSellDialog(page, viewport);

      const dialog = page.getByRole('dialog', { name: 'Select payment account' });
      await expect(dialog).toBeVisible();
      // The last part of the dialog to appear: its add form.
      await expect(dialog.getByText('IBAN', { exact: true })).toBeVisible();
      // The pixels first: they fail on their own when the sell form shows through or the close control is gone.
      await expect(page).toHaveScreenshot(`wallet-sell-bank-account-dialog-${viewport}.png`);
      await expect(dialog.getByRole('heading', { name: 'Select payment account' })).toBeVisible();
      // Nothing of the sell form shows through the surface.
      await expect(dialog).toHaveCSS('background-color', 'rgb(255, 255, 255)');
      const close = dialog.getByRole('button', { name: 'Close' });
      await expect(close).toBeVisible();

      const sell = page.getByRole('region', { name: 'Sell' });
      const amount = sell.getByRole('spinbutton').first();

      // The close control.
      await close.click();
      await expect(dialog).toHaveCount(0);
      await expect(amount).toHaveValue('0.01');

      // Escape.
      await sell.getByRole('button').filter({ hasText: 'Add or select your IBAN' }).click();
      await expect(dialog).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(dialog).toHaveCount(0);
      await expect(amount).toHaveValue('0.01');

      // A click on the backdrop beside the surface.
      await sell.getByRole('button').filter({ hasText: 'Add or select your IBAN' }).click();
      await expect(dialog).toBeVisible();
      await page.mouse.click(4, 4);
      await expect(dialog).toHaveCount(0);
      await expect(amount).toHaveValue('0.01');

      expect(unexpected).toEqual([]);
    });
  }
});
