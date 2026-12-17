import { expect, test, type Page, type Route } from './visual/fixtures';
import { CHF, EUR, BTC, ETH, quoteFixture } from './helpers/handbook-api-fixtures';
import { fulfillJson, openDesk, registerThroughGuidance } from './helpers/passkey-wallet';
import { fulfillInviteSwitchesOff, isInviteConfigRequest } from './helpers/invite-config';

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
async function installDfxRoutes(page: Page, bankAccounts: unknown[] = []): Promise<string[]> {
  const unexpected: string[] = [];
  let address = '';
  await page.route(/\/v[12]\//, async (route: Route) => {
    if (isInviteConfigRequest(route)) return fulfillInviteSwitchesOff(route);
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
    if (method === 'GET' && path === '/v1/bankAccount') return fulfillJson(route, bankAccounts);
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
  // The app's sell form in the page, as a build with the switch walletSellFlow off shows it (the wallet's own sale and
  // its dialog are in wallet-sell-flow.spec.ts).
  await switchSellFlowOff(page);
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

// The app's own /sell (no wallet): the same selector opens its list full screen below the app header. A synthetic
// unsigned session JWT and the fixtures below answer the DFX API; every other API call fails with 501.
const APP_ADDRESS = '0x1111111111111111111111111111111111111111';
const APP_PAYOUT_IBAN = 'CH3500000123456789012';

function appSessionToken(): string {
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${encode({ alg: 'none', typ: 'JWT' })}.${encode({
    account: 7,
    user: 17,
    address: APP_ADDRESS,
    role: 'User',
    blockchains: ['Ethereum'],
    exp: 4102444800,
  })}.visual`;
}

async function installAppSellRoutes(page: Page): Promise<string[]> {
  const unexpected: string[] = [];
  const bankAccount = {
    id: 501,
    iban: APP_PAYOUT_IBAN,
    preferredCurrency: CHF,
    label: 'Payout',
    default: true,
    active: true,
  };
  const address = { address: APP_ADDRESS, wallet: 'DFX', blockchains: ['Ethereum'], isCustody: false };
  await page.route('**/*', async (route: Route) => {
    if (isInviteConfigRequest(route)) return fulfillInviteSwitchesOff(route);
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    const method = request.method();
    if (path.startsWith('/v1/') || path.startsWith('/v2/')) {
      if (method === 'GET' && path === '/v1/language') {
        return fulfillJson(route, [{ id: 2, name: 'English', symbol: 'EN', foreignName: 'English', enable: true }]);
      }
      if (method === 'GET' && path === '/v1/fiat') return fulfillJson(route, [CHF, EUR]);
      if (method === 'GET' && path === '/v1/asset') return fulfillJson(route, [ETH]);
      if (method === 'GET' && path === '/v1/bankAccount') return fulfillJson(route, [bankAccount]);
      if (method === 'GET' && path === '/v1/country') return fulfillJson(route, []);
      if (method === 'GET' && path === '/v1/setting/infoBanner') return fulfillJson(route, null);
      if (method === 'GET' && path === '/v1/sell/address-check') return fulfillJson(route, { result: 'Ok' });
      if (method === 'GET' && path === '/v2/user') {
        return fulfillJson(route, { ...dfxUser(APP_ADDRESS), activeAddress: address, addresses: [address] });
      }
      if (method === 'PUT' && path === '/v1/sell/paymentInfos') {
        return fulfillJson(route, quoteFixture('sell', false, {}, APP_PAYOUT_IBAN));
      }
      if (method === 'POST' && path === '/v1/log/clientError') return route.fulfill({ status: 204, body: '' });
      unexpected.push(`${method} ${path}`);
      return fulfillJson(route, { statusCode: 501, message: `No fixture for ${method} ${path}` }, 501);
    }
    return route.fallback();
  });
  return unexpected;
}

test.describe('app sell: full-screen bank-account list', () => {
  test.use({ contextOptions: { reducedMotion: 'reduce' } });

  for (const viewport of ['desktop', 'mobile'] as const) {
    test(`${viewport}: the list is opaque, has a close control and returns to the form`, async ({ page }) => {
      await page.setViewportSize(VIEWPORTS[viewport]);
      const unexpected = await installAppSellRoutes(page);
      await page.goto(
        `/sell?blockchain=Ethereum&asset-in=ETH&asset-out=CHF&amount-in=0.1&lang=en&session=${encodeURIComponent(appSessionToken())}`,
      );
      const ibanButton = page.getByRole('button').filter({ hasText: 'CH35 0000 0123 4567 8901 2' });
      await expect(ibanButton).toBeVisible({ timeout: 30_000 });
      await ibanButton.click();

      const list = page.getByRole('dialog', { name: 'Select payment account' });
      await expect(list).toBeVisible();
      await expect(list.getByText('Payout')).toBeVisible();
      await expect(list.getByText('IBAN', { exact: true })).toBeVisible();
      await expect(page).toHaveScreenshot(`app-sell-bank-account-list-${viewport}.png`);
      await expect(page.getByTestId('modal-backdrop')).toHaveCSS('background-color', 'rgb(255, 255, 255)');

      await list.getByRole('button', { name: 'Close' }).click();
      await expect(list).toHaveCount(0);
      await expect(ibanButton).toBeVisible();

      await ibanButton.click();
      await expect(list).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(list).toHaveCount(0);
      expect(unexpected).toEqual([]);
    });
  }
});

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

// The same page with a payout account and an amount above what the fixture wallet can spend (150,000 sats): the
// balance message alone, the quote as information, no payment text, no general error and a confirmation that is
// disabled and looks disabled. Handbook baseline only; the real test is e2e-stack/specs/passkey-wallet.spec.ts.
test.describe('wallet sell: an amount above the wallet balance', () => {
  test.use({ contextOptions: { reducedMotion: 'reduce' } });

  for (const viewport of ['desktop', 'mobile'] as const) {
    test(`${viewport}: one blocked state with a disabled confirmation`, async ({ page }) => {
      await switchSellFlowOff(page);
      await page.setViewportSize(VIEWPORTS[viewport]);
      await openDesk(page, 'unlocked', true);
      await registerThroughGuidance(page);
      await expect(page.getByRole('button', { name: 'Settings' })).toBeVisible();
      const payout = { id: 501, iban: APP_PAYOUT_IBAN, preferredCurrency: CHF, label: 'Payout', default: true };
      const unexpected = await installDfxRoutes(page, [{ ...payout, active: true }]);
      await page.evaluate(() => {
        window.history.pushState({}, '', '/wallet/sell');
        window.dispatchEvent(new PopStateEvent('popstate'));
      });
      const sell = page.getByRole('region', { name: 'Sell' });
      const amount = sell.getByRole('spinbutton').first();
      await expect(amount).toBeVisible({ timeout: 30_000 });
      await amount.fill('0.01');

      await expect(sell.getByText(/Entered amount is higher than available balance of .* BTC/)).toBeVisible({
        timeout: 30_000,
      });
      const confirm = sell.getByRole('button', { name: 'Complete transaction in your wallet' });
      await expect(confirm).toBeDisabled();
      await expect(sell.getByTestId('wallet-sell-info')).toHaveCount(0);
      await expect(sell.getByText('Something went wrong', { exact: false })).toHaveCount(0);
      await expect(page).toHaveScreenshot(`wallet-sell-over-balance-${viewport}.png`);
      await expect(confirm).toHaveCSS('background-color', 'rgb(232, 237, 244)');
      expect(unexpected).toEqual([]);
    });
  }
});

// The runtime switch-off of walletSellFlow (src/components/home/wallet-sell/wallet-sell-switch.ts), before the page loads.
async function switchSellFlowOff(page: Page): Promise<void> {
  await page.addInitScript(() => {
    (window as unknown as { __dfxWalletSellFlowOff?: boolean }).__dfxWalletSellFlowOff = true;
  });
}
