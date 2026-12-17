import { expect, test, type Page, type Route } from './visual/fixtures';
import { CHF, EUR, BTC } from './helpers/handbook-api-fixtures';
import { fulfillJson, openDesk, registerThroughGuidance } from './helpers/passkey-wallet';

/**
 * The passkey wallet's own buy and sell pages (/wallet/buy, /wallet/sell) when the DFX API trades nothing on the
 * wallet's chain: instead of an empty form, the page says that buying into, or selling from, this wallet is not
 * available yet. That is the case where the API's environment does not open the chain (on DEV the sell of Bitcoin
 * Regtest, `sellBlockchains.BitcoinRegtest` of the API).
 *
 * The wallet is the fixture wallet of helpers/passkey-wallet.ts. Its DFX sign-in is answered here: the login text of
 * the wallet's own login address (as the local API words it), and a synthetic unsigned JWT for the address that
 * signed. The DFX user, the fiat catalogue and an asset catalogue whose only asset on the wallet's chain is not
 * buyable, or not sellable, are synthetic fixtures (docs/test-architecture.md, "The wallet trade-unavailable visuals
 * answer the DFX API themselves"). A green run does not prove what the real API reports for a chain.
 */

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
    mail: 'wallet-trade-unavailable@example.com',
    currency: CHF,
    language: { id: 2, name: 'English', symbol: 'EN', foreignName: 'English', enable: true },
    kyc: { level: 30, status: 'Completed', hash: '' },
    tradingLimit: { limit: 50000, period: 'Month' },
    disabledAddresses: [],
  };
}

// The DFX API as the wallet's trade pages ask it, with the wallet chain's only asset closed for the page's side.
// Registered after the wallet's own routes, so it answers first; the wallet's own calls go on to them (`fallback`).
// Every other DFX API call is recorded and answered 404: the notice asks the API for nothing more.
async function installDfxRoutes(page: Page, closed: 'buyable' | 'sellable'): Promise<string[]> {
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
    if (method === 'GET' && path === '/v1/asset') return fulfillJson(route, [{ ...BTC_REGTEST, [closed]: false }]);
    if (method === 'GET' && path === '/v1/fiat') return fulfillJson(route, [CHF, EUR]);
    if (method === 'GET' && path === '/v1/bankAccount') return fulfillJson(route, []);
    if (method === 'GET' && path === '/v1/buy/personalIban') return fulfillJson(route, []);
    if (method === 'POST' && path === '/v1/log/clientError') return route.fulfill({ status: 204, body: '' });
    unexpected.push(`${method} ${path}`);
    return fulfillJson(route, { statusCode: 404, message: 'No fixture' }, 404);
  });
  return unexpected;
}

// Opens the fixture wallet, then the trade page by an in-app navigation, as the wallet's tiles make it: the wallet
// stays unlocked and signs in to DFX against the routes above.
async function openTradePage(
  page: Page,
  path: '/wallet/buy' | '/wallet/sell',
  closed: 'buyable' | 'sellable',
): Promise<string[]> {
  await openDesk(page, 'unlocked', true);
  await registerThroughGuidance(page);
  await expect(page.getByRole('button', { name: 'Settings' })).toBeVisible();
  const unexpected = await installDfxRoutes(page, closed);
  await page.evaluate((target) => {
    window.history.pushState({}, '', target);
    window.dispatchEvent(new PopStateEvent('popstate'));
  }, path);
  return unexpected;
}

test.describe('wallet trade pages: the DFX API trades nothing on the wallet chain', () => {
  test.use({ contextOptions: { reducedMotion: 'reduce' } });

  test('the sell page says selling is not available instead of an empty form', async ({ page }) => {
    // The app's sell form in the page, as a build with the switch walletSellFlow off shows it (the wallet's own sale
    // says the same in wallet-sell-flow.spec.ts).
    await page.addInitScript(() => {
      (window as unknown as { __dfxWalletSellFlowOff?: boolean }).__dfxWalletSellFlowOff = true;
    });
    const unexpected = await openTradePage(page, '/wallet/sell', 'sellable');
    const sell = page.getByRole('region', { name: 'Sell' });
    const notice = sell.getByTestId('wallet-trade-unavailable');
    await expect(notice).toHaveText('Selling from this wallet is not available yet.', { timeout: 30_000 });
    await expect(sell.getByRole('spinbutton')).toHaveCount(0);
    await expect(sell.getByRole('button', { name: 'Complete transaction in your wallet' })).toHaveCount(0);
    await expect(page).toHaveScreenshot('wallet-sell-unavailable.png');
    expect(unexpected).toEqual([]);
  });

  test('the buy page says buying is not available instead of an empty form', async ({ page }) => {
    const unexpected = await openTradePage(page, '/wallet/buy', 'buyable');
    const buy = page.getByRole('region', { name: 'Buy' });
    const notice = buy.getByTestId('wallet-trade-unavailable');
    await expect(notice).toHaveText('Buying into this wallet is not available yet.', { timeout: 30_000 });
    await expect(buy.getByRole('spinbutton')).toHaveCount(0);
    await expect(page).toHaveScreenshot('wallet-buy-unavailable.png');
    expect(unexpected).toEqual([]);
  });
});
