import { expect, Page, Route, test } from './visual/fixtures';

/**
 * Handbook baselines of the timeout texts of a wallet login (#2225): a request the wallet leaves open past the deadline
 * of its phase ends the attempt with a text that names that request. This spec only brings each screen into its state
 * and photographs it; the real tests are the component tests (src/__tests__/connect-injected.test.tsx,
 * connect-base.test.tsx) and the full-stack scenarios (e2e-stack/specs/wallet-login.spec.ts).
 *
 * Variants:
 *   - a browser wallet (MetaMask) that leaves the signature request open
 *   - a browser wallet (MetaMask) that leaves the network change open
 *   - a wallet of the common connect path (Phantom) that leaves the signature request open
 *
 * The wallets are in-page objects installed with addInitScript; the open request never answers. The browser clock
 * runs past the deadline of the phase (DEFAULT_WALLET_LOGIN_DEADLINES, 120 s). UI language is pinned with `lang=en`.
 *
 * Intercepted endpoints:
 *   - GET /v1/language, /v1/fiat, /v1/asset, /v1/bankAccount, /v1/country
 *   - GET /v1/setting/infoBanner  (no banner)
 *   - GET /v1/auth/signMessage    (the sign-in message)
 *   - POST /v1/log/clientError    (answered 201)
 * Unmatched v1/v2 calls are fulfilled with 501, so an unexpected request would show up in the screenshot.
 */

const EVM_ADDRESS = '0x1111111111111111111111111111111111111111';
const SOLANA_ADDRESS = '11111111111111111111111111111112';

async function json(route: Route, body: unknown, status = 200): Promise<void> {
  await route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
}

async function installRoutes(page: Page): Promise<void> {
  await page.route('**/v1/**', async (route: Route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    const method = request.method();

    if (method === 'GET' && path === '/v1/language') {
      return json(route, [
        { id: 1, name: 'Deutsch', symbol: 'DE', foreignName: 'Deutsch', enable: true },
        { id: 2, name: 'English', symbol: 'EN', foreignName: 'English', enable: true },
      ]);
    }
    if (method === 'GET' && ['/v1/fiat', '/v1/asset', '/v1/bankAccount', '/v1/country'].includes(path)) {
      return json(route, []);
    }
    if (method === 'GET' && path === '/v1/setting/infoBanner') return json(route, {});
    if (method === 'GET' && path === '/v1/auth/signMessage') {
      const address = url.searchParams.get('address') ?? EVM_ADDRESS;
      return json(route, {
        message: `By_signing_this_message,_you_confirm_that_you_are_the_sole_owner_of_the_provided_Blockchain_address._Your_ID:_${address}`,
        blockchains: [address.startsWith('0x') ? 'Ethereum' : 'Solana'],
      });
    }
    if (method === 'POST' && path === '/v1/log/clientError') return json(route, {}, 201);

    await json(route, { error: `Unexpected ${method} ${path}` }, 501);
  });

  await page.route('**/v2/**', async (route: Route) => {
    const request = route.request();
    await json(route, { error: `Unexpected ${request.method()} ${new URL(request.url()).pathname}` }, 501);
  });
}

// MetaMask with one account; `chainId` is its network, and the request `open` never answers.
async function injectMetaMask(page: Page, chainId: string, open: string): Promise<void> {
  await page.addInitScript(
    ({ address, chain, never }) => {
      (window as unknown as { ethereum: unknown }).ethereum = {
        isMetaMask: true,
        request: async ({ method }: { method: string }) => {
          if (method === never) return new Promise(() => undefined);
          switch (method) {
            case 'eth_accounts':
            case 'eth_requestAccounts':
              return [address];
            case 'eth_chainId':
              return chain;
            case 'net_version':
              return String(parseInt(chain, 16));
            default:
              throw { code: 4200, message: `Unsupported method ${method}` };
          }
        },
        on: () => undefined,
        removeListener: () => undefined,
      };
    },
    { address: EVM_ADDRESS, chain: chainId, never: open },
  );
}

// Phantom with one account, whose signature request never answers.
async function injectPhantom(page: Page): Promise<void> {
  await page.addInitScript((key) => {
    const bytes = new Uint8Array(32);
    bytes[31] = 1;
    const publicKey = { toBase58: () => key, toBytes: () => bytes, toString: () => key };
    (window as unknown as { phantom: unknown }).phantom = {
      solana: {
        isPhantom: true,
        isConnected: false,
        publicKey: null,
        connect() {
          (this as { publicKey: unknown; isConnected: boolean }).publicKey = publicKey;
          (this as { isConnected: boolean }).isConnected = true;
          return Promise.resolve({ publicKey });
        },
        signMessage: () => new Promise(() => undefined),
        disconnect: () => Promise.resolve(),
        on: () => undefined,
        off: () => undefined,
        removeListener: () => undefined,
      },
    };
  }, SOLANA_ADDRESS);
}

async function openMetaMask(page: Page): Promise<void> {
  await page.goto('/login?blockchain=Ethereum&lang=en');
  await page.locator('[data-dfx-tile="login-with-crypto-wallet"]').click({ timeout: 15_000 });
  await page.locator('[data-dfx-tile="metamask"]').click();
  await page.mouse.move(0, 0);
}

test.describe('A wallet that does not answer in time', () => {
  test.use({ timezoneId: 'Europe/Zurich' });

  test('a signature left open in a browser wallet', async ({ page }) => {
    await installRoutes(page);
    await injectMetaMask(page, '0x1', 'personal_sign');
    await page.clock.install();

    await openMetaMask(page);
    await expect(page.getByText('Please sign the message in MetaMask.')).toBeVisible({ timeout: 15_000 });
    await page.clock.fastForward(121_000);

    await expect(
      page.getByText(
        'MetaMask did not answer in time. Open MetaMask and confirm or reject the signature request, then try again.',
      ),
    ).toBeVisible({ timeout: 15_000 });
    await expect(page).toHaveScreenshot('wallet-login-timeout-01-signature.png', { fullPage: true });
  });

  test('a network change left open in a browser wallet', async ({ page }) => {
    await installRoutes(page);
    await injectMetaMask(page, '0x89', 'wallet_switchEthereumChain');
    await page.clock.install();

    await openMetaMask(page);
    await expect(page.getByText(/Please confirm the switch to .+ in MetaMask\./)).toBeVisible({ timeout: 15_000 });
    await page.clock.fastForward(121_000);

    await expect(
      page.getByText(
        'MetaMask did not answer in time. Open MetaMask and confirm or reject the network change, then try again.',
      ),
    ).toBeVisible({ timeout: 15_000 });
    await expect(page).toHaveScreenshot('wallet-login-timeout-02-network-change.png', { fullPage: true });
  });

  test('a signature left open in a wallet of the common connect path', async ({ page }) => {
    await installRoutes(page);
    await injectPhantom(page);
    await page.clock.install();

    await page.goto('/login/wallet?lang=en');
    await page.locator('[data-dfx-tile="phantom-sol"]').click({ timeout: 15_000 });
    await page.mouse.move(0, 0);
    await expect(page.getByRole('button', { name: 'Cancel' })).toBeVisible({ timeout: 15_000 });
    await page.clock.fastForward(121_000);

    await expect(
      page.getByText(
        'Your wallet did not answer in time. Confirm or reject the signature request in your wallet, then try again.',
      ),
    ).toBeVisible({ timeout: 15_000 });
    await expect(page).toHaveScreenshot('wallet-login-timeout-03-common-signature.png', { fullPage: true });
  });
});
