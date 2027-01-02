import { readRepeats } from './helpers/read-repeats';
import { expect, Page, Route, test } from './visual/fixtures';

/**
 * Visual regression: a connection the user cancels in an injected wallet (MetaMask) ends back at the
 * wallet selection with no error, while a connection the wallet fails still shows "Connection failed!"
 * with the wallet's message. A connection the wallet is still processing ("Already processing unlock.
 * Please wait.") shows the hint to confirm or close the pending request in the wallet instead of that
 * text. With walletLoginResilience (on in the test switch set) both error screens of the connection also
 * offer "Try again" next to Back. On the sell form, a transaction the user cancels in the wallet keeps
 * the form without an error, while a transaction the wallet fails still shows "Transaction failed".
 * A login whose deadline runs out while the wallet still holds a request (#2225) names that request: a network change
 * or a signature left open in MetaMask, and a signature left open in Phantom, a wallet of the common connect path
 * whose text does not name the wallet. These variants install the browser clock and run it 121 seconds past the
 * 120-second deadline; the wallet doubles never answer the open request. A green run does not prove how long a real
 * wallet keeps a request open. The timeouts with a retry to a real login run in the full-stack harness
 * (e2e-stack/specs/wallet-login.spec.ts, e2e-stack/specs/trezor-suite.spec.ts).
 * A DFX API that cannot be reached while the browser is online is named as such, never as an offline browser, and a
 * signature request of the page before a reload is named before a new one is sent (#2225); the full-stack harness runs
 * both against the real API (e2e-stack/specs/wallet-login.spec.ts).
 * Every connection sends a wallet login record (walletLoginMetrics) to POST /v1/telemetry/wallet-login,
 * which the 501 of unmatched calls answers; the app ignores every answer of that request.
 *
 * The injected wallet is an in-page EIP-1193 object installed with addInitScript: it rejects the
 * account request with a plain object, the way MetaMask does (code 4001 with data for the cancel,
 * code -32603 for the failure and for the pending request). Bootstrap GETs are mocked via page.route, so the suite does not need
 * a live API; the client-error POST is fulfilled and recorded. A green run does not prove that a real
 * wallet rejects with that shape. The cancel, the retry to a real login and the reported failure run
 * against the real API and database in the full-stack harness (e2e-stack/specs/auth.spec.ts).
 *
 * UI language is pinned with `lang=en`. Unmatched v1/v2 calls are fulfilled with 501 (not
 * continued), so an unexpected request would show up as an error in the screenshot.
 *
 * Intercepted endpoints:
 *   - GET /v1/language, /v1/fiat, /v1/asset, /v1/bankAccount, /v1/country
 *   - GET /v1/setting/infoBanner  (no banner)
 *   - POST /v1/log/clientError    (recorded, answered 201)
 *   - GET /v1/auth/signMessage    (a synthetic challenge for the wallet's address; the signature variants)
 *
 * The sell variants log in through the injected MetaMask, which signs any message with a fixed
 * signature, and the sign-in returns a synthetic unsigned JWT (`alg: none`, role User, Ethereum
 * address). They additionally answer:
 *   - GET /v1/auth/signMessage, POST /v1/auth
 *   - GET /v1/sell/address-check  (Ok)
 *   - PUT /v1/sell/quote, /v1/sell/paymentInfos  (synthetic quote)
 *   - GET /v2/user
 * The injected wallet then accepts the chain switch, answers the fee lookups, and rejects
 * `eth_sendTransaction` (code 4001 with data for the cancel, code -32603 for the failure). A green run
 * does not prove production auth, that the API returns that quote, or that a real wallet rejects that way.
 */

const ETH = {
  id: 111,
  name: 'ETH',
  uniqueName: 'Ethereum/ETH',
  description: 'Ether',
  blockchain: 'Ethereum',
  type: 'Coin',
  category: 'Public',
  buyable: true,
  sellable: true,
  cardBuyable: false,
  cardSellable: false,
  instantBuyable: false,
  instantSellable: false,
  comingSoon: false,
  decimals: 18,
};

const CANCEL = { code: 4001, message: 'User rejected the request.', data: { cause: 'rejectAllApprovals' } };
const FAILURE = { code: -32603, message: 'Internal JSON-RPC error.' };
// The extension rejects a second request while the first one is still open in its popup
const PENDING = { code: -32603, message: 'Already processing unlock. Please wait.' };
const SELL_CANCEL = { code: 4001, message: 'User rejected the request.', data: { location: 'confirmation' } };

const SELL_ADDRESS = '0x1111111111111111111111111111111111111111';
const SELL_SIGN_MESSAGE = `By_signing_this_message,_you_confirm_that_you_are_the_sole_owner_of_the_provided_Blockchain_address._Your_ID:_${SELL_ADDRESS}`;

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

const EUR_FIAT = {
  id: 2,
  name: 'EUR',
  buyable: true,
  sellable: true,
  cardBuyable: false,
  cardSellable: false,
  instantBuyable: false,
  instantSellable: false,
};

const ETH_ASSET = {
  id: 1,
  name: 'ETH',
  uniqueName: 'Ethereum/ETH',
  description: 'Ethereum',
  type: 'Coin',
  category: 'Public',
  dexName: 'ETH',
  feeTier: 'Tier0',
  comingSoon: false,
  buyable: true,
  sellable: true,
  cardBuyable: false,
  cardSellable: false,
  instantBuyable: false,
  instantSellable: false,
  blockchain: 'Ethereum',
  decimals: 18,
  sortOrder: 0,
};

const SELL_FEES = {
  rate: 0.0099,
  fixed: 0,
  min: 0,
  dfx: 5,
  bank: 0,
  network: 0.5,
  total: 5.5,
  platform: 0,
};

const SYNTHETIC_SELL = {
  id: 1,
  uid: 'synthetic-sell-1',
  routeId: 1,
  timestamp: '2026-11-11T10:00:00.000Z',
  depositAddress: '0x2222222222222222222222222222222222222222',
  blockchain: 'Ethereum',
  fees: SELL_FEES,
  minVolume: 0.01,
  maxVolume: 100,
  amount: 0.1,
  asset: ETH_ASSET,
  feesTarget: SELL_FEES,
  minVolumeTarget: 10,
  maxVolumeTarget: 250000,
  exchangeRate: 0.000407,
  priceSteps: [],
  rate: 0.000404,
  exactPrice: true,
  estimatedAmount: 245.5,
  currency: CHF_FIAT,
  beneficiary: { name: 'Synthetic Customer', iban: 'CH4100000994963628619' },
  isValid: true,
};

function jwt(): string {
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${encode({ alg: 'none', typ: 'JWT' })}.${encode({
    account: 1,
    user: 1,
    address: SELL_ADDRESS,
    role: 'User',
    blockchains: ['Ethereum'],
    exp: Math.floor(Date.now() / 1000) + 3600,
  })}.synthetic`;
}

async function json(route: Route, body: unknown, status = 200): Promise<void> {
  await route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
}

async function installRoutes(page: Page, reports: string[]): Promise<void> {
  await page.route('**/v1/**', async (route: Route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const method = request.method();

    if (method === 'GET' && path === '/v1/language') {
      return json(route, [
        { id: 1, name: 'Deutsch', symbol: 'DE', foreignName: 'Deutsch', enable: true },
        { id: 2, name: 'English', symbol: 'EN', foreignName: 'English', enable: true },
      ]);
    }

    if (method === 'GET' && path === '/v1/fiat') {
      return json(route, [
        {
          id: 1,
          name: 'CHF',
          buyable: true,
          sellable: true,
          cardBuyable: false,
          cardSellable: false,
          instantBuyable: false,
          instantSellable: false,
        },
      ]);
    }

    if (method === 'GET' && path === '/v1/asset') {
      return json(route, [ETH]);
    }

    if (method === 'GET' && ['/v1/bankAccount', '/v1/country'].includes(path)) {
      return json(route, []);
    }

    if (method === 'GET' && path === '/v1/setting/infoBanner') {
      return json(route, {});
    }

    // the timeout variants reach the signature: the challenge for the wallet's address
    if (method === 'GET' && path === '/v1/auth/signMessage') {
      const address = new URL(request.url()).searchParams.get('address') ?? '';
      return json(route, {
        message: `By_signing_this_message,_you_confirm_that_you_are_the_sole_owner_of_the_provided_Blockchain_address._Your_ID:_${address}`,
        blockchains: [],
      });
    }

    if (method === 'POST' && path === '/v1/log/clientError') {
      reports.push(request.postData() ?? '');
      return json(route, {}, 201);
    }

    await json(route, { error: `Unexpected ${method} ${path}` }, 501);
  });

  await page.route('**/v2/**', async (route: Route) => {
    const request = route.request();
    await json(route, { error: `Unexpected ${request.method()} ${new URL(request.url()).pathname}` }, 501);
  });
}

const SELL_BANK_ACCOUNT = {
  id: 1,
  iban: 'CH4100000994963628619',
  preferredCurrency: CHF_FIAT,
  label: 'Main',
  default: true,
  active: true,
};

async function installSellRoutes(page: Page, reports: string[]): Promise<void> {
  await page.route('**/v1/**', async (route: Route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const method = request.method();

    if (method === 'GET' && path === '/v1/language') {
      return json(route, [
        { id: 1, name: 'Deutsch', symbol: 'DE', foreignName: 'Deutsch', enable: true },
        { id: 2, name: 'English', symbol: 'EN', foreignName: 'English', enable: true },
      ]);
    }

    if (method === 'GET' && path === '/v1/fiat') {
      return json(route, [CHF_FIAT, EUR_FIAT]);
    }

    if (method === 'GET' && path === '/v1/asset') {
      return json(route, [ETH_ASSET]);
    }

    if (method === 'GET' && path === '/v1/bankAccount') {
      return json(route, [SELL_BANK_ACCOUNT]);
    }

    if (method === 'GET' && path === '/v1/country') {
      return json(route, []);
    }

    if (method === 'GET' && path === '/v1/setting/infoBanner') {
      return json(route, null);
    }

    if (method === 'GET' && path === '/v1/sell/address-check') {
      return json(route, { result: 'Ok' });
    }

    if (method === 'PUT' && ['/v1/sell/quote', '/v1/sell/paymentInfos'].includes(path)) {
      return json(route, SYNTHETIC_SELL);
    }

    // the sell form stores the chosen currency on the bank account before the transaction
    if (method === 'PUT' && path === '/v1/bankAccount/1') {
      return json(route, SELL_BANK_ACCOUNT);
    }

    if (method === 'GET' && path === '/v1/auth/signMessage') {
      return json(route, { message: SELL_SIGN_MESSAGE, blockchains: ['Ethereum'] });
    }

    if (method === 'POST' && path === '/v1/auth') {
      return json(route, { accessToken: jwt() }, 201);
    }

    if (method === 'POST' && path === '/v1/log/clientError') {
      reports.push(request.postData() ?? '');
      return json(route, {}, 201);
    }

    await json(route, { error: `Unexpected ${method} ${path}` }, 501);
  });

  await page.route('**/v2/**', async (route: Route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const method = request.method();

    if (method === 'GET' && path === '/v2/user') {
      const address = {
        address: SELL_ADDRESS,
        wallet: 'DFX',
        explorerUrl: 'https://example.invalid',
        blockchains: ['Ethereum'],
        isCustody: false,
      };
      return json(route, {
        id: 1,
        activeAddress: address,
        addresses: [address],
        mail: 'wallet-cancel@example.com',
        currency: CHF_FIAT,
        language: { id: 2, name: 'English', symbol: 'EN' },
        kyc: { level: 30, status: 'Completed' },
        disabledAddresses: [],
      });
    }

    await json(route, { error: `Unexpected ${method} ${path}` }, 501);
  });
}

// MetaMask as the active wallet, on Ethereum with SELL_ADDRESS; it accepts the chain switch, answers the fee lookups
// and rejects the transaction with `rejection`.
async function injectSellWallet(page: Page, rejection: typeof SELL_CANCEL | typeof FAILURE): Promise<void> {
  await page.addInitScript(
    ({ address, answer }) => {
      (window as unknown as { ethereum: unknown }).ethereum = {
        isMetaMask: true,
        request: async ({ method }: { method: string }) => {
          switch (method) {
            case 'eth_accounts':
            case 'eth_requestAccounts':
              return [address];
            case 'eth_chainId':
              return '0x1';
            case 'net_version':
              return '1';
            case 'personal_sign':
              return `0x${'ab'.repeat(65)}`;
            case 'wallet_switchEthereumChain':
              return null;
            case 'eth_gasPrice':
            case 'eth_maxPriorityFeePerGas':
              return '0x3b9aca00';
            case 'eth_getBalance':
              return '0xde0b6b3a7640000';
            case 'eth_estimateGas':
              return '0x5208';
            case 'eth_getTransactionCount':
              return '0x0';
            case 'eth_getBlockByNumber':
              return { number: '0x1', baseFeePerGas: '0x3b9aca00', gasLimit: '0x1c9c380', timestamp: '0x0' };
            case 'eth_sendTransaction':
              throw answer;
            default:
              throw { code: 4200, message: `Unsupported method ${method}` };
          }
        },
        on: () => undefined,
        removeListener: () => undefined,
      };
    },
    { address: SELL_ADDRESS, answer: rejection },
  );
}

// Logs in through the injected MetaMask, which makes it the active wallet, and completes the sell form in the wallet.
async function completeSellInWallet(page: Page): Promise<void> {
  await page.goto('/login?blockchain=Ethereum&lang=en');
  await page.locator('[data-dfx-tile="login-with-crypto-wallet"]').click({ timeout: 15_000 });
  await page.locator('[data-dfx-tile="metamask"]').click();
  await expect.poll(() => new URL(page.url()).pathname, { timeout: 15_000 }).toBe('/buy');

  await page.goto('/sell?lang=en&asset-in=ETH&asset-out=CHF&amount-in=0.1');
  const complete = page.getByRole('button', { name: 'Complete transaction in your wallet' });
  await expect(complete).toBeEnabled({ timeout: 15_000 });
  await complete.click();
  await restPointer(page);
}

// Moves the pointer off the control it just clicked, to the top-left corner of the page. Otherwise the pointer rests on
// that control, and whether a screenshot shows its hover state depends on when Chromium updates the hover after the
// re-render. toHaveScreenshot disables transitions (playwright.config.ts), so no hover transition is caught halfway.
async function restPointer(page: Page): Promise<void> {
  await page.mouse.move(0, 0);
}

// An injected wallet on Ethereum with no connected account that rejects the account request with `rejection`.
async function injectWallet(page: Page, rejection: typeof CANCEL | typeof FAILURE | typeof PENDING): Promise<void> {
  await page.addInitScript((answer) => {
    (window as unknown as { ethereum: unknown }).ethereum = {
      isMetaMask: true,
      request: async ({ method }: { method: string }) => {
        if (method === 'eth_accounts') return [];
        if (method === 'eth_chainId') return '0x1';
        if (method === 'net_version') return '1';
        throw method === 'eth_requestAccounts' ? answer : { code: 4200, message: `Unsupported method ${method}` };
      },
      on: () => undefined,
      removeListener: () => undefined,
    };
  }, rejection);
}

// A MetaMask whose account is not authorized on the current network: every signature is refused at once with 4100.
async function injectWalletRefusingSignature(page: Page, chainId: string): Promise<void> {
  await page.addInitScript(
    ({ address, chainId }) => {
      (window as unknown as { ethereum: unknown }).ethereum = {
        isMetaMask: true,
        request: ({ method }: { method: string }) => {
          if (method === 'personal_sign') {
            return Promise.reject({
              code: 4100,
              message: 'The requested account and/or method has not been authorized by the user.',
            });
          }
          if (method === 'eth_accounts' || method === 'eth_requestAccounts') return Promise.resolve([address]);
          if (method === 'eth_chainId') return Promise.resolve(chainId);
          if (method === 'net_version') return Promise.resolve(String(parseInt(chainId, 16)));
          return Promise.reject({ code: 4200, message: `Unsupported method ${method}` });
        },
        on: () => undefined,
        removeListener: () => undefined,
      };
    },
    { address: SELL_ADDRESS, chainId },
  );
}

// An injected MetaMask on `chainId` that grants the account at once and leaves the request `open` unanswered for good:
// the network change (wallet_switchEthereumChain) or the signature (personal_sign).
async function injectWalletLeavingOpen(
  page: Page,
  open: 'wallet_switchEthereumChain' | 'personal_sign',
  chainId: string,
): Promise<void> {
  await page.addInitScript(
    ({ address, open, chainId }) => {
      (window as unknown as { ethereum: unknown }).ethereum = {
        isMetaMask: true,
        request: ({ method }: { method: string }) => {
          if (method === open) return new Promise(() => undefined);
          if (method === 'eth_accounts' || method === 'eth_requestAccounts') return Promise.resolve([address]);
          if (method === 'eth_chainId') return Promise.resolve(chainId);
          if (method === 'net_version') return Promise.resolve(String(parseInt(chainId, 16)));
          return Promise.reject({ code: 4200, message: `Unsupported method ${method}` });
        },
        on: () => undefined,
        removeListener: () => undefined,
      };
    },
    { address: SELL_ADDRESS, open, chainId },
  );
}

// A Phantom that connects at once and leaves the signature request unanswered for good; Phantom signs in through the
// common connect path (ConnectBase), whose timeout text does not name the wallet.
async function injectPhantomLeavingSignatureOpen(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const key = '11111111111111111111111111111112';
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
  });
}

// Runs the browser clock past the 120 s deadline of the waiting phase (DEFAULT_WALLET_LOGIN_DEADLINES).
async function passDeadline(page: Page): Promise<void> {
  await page.clock.fastForward(121_000);
  await restPointer(page);
}

async function openMetaMask(page: Page): Promise<void> {
  await page.goto('/login?blockchain=Ethereum&lang=en');
  await page.locator('[data-dfx-tile="login-with-crypto-wallet"]').click({ timeout: 15_000 });
  await page.locator('[data-dfx-tile="metamask"]').click();
  await restPointer(page);
}

test.describe('Cancel in the wallet', () => {
  test.use({ timezoneId: 'Europe/Zurich' });

  test('a cancelled connection ends back at the wallet selection', async ({ page }) => {
    const reports: string[] = [];
    await installRoutes(page, reports);
    await injectWallet(page, CANCEL);

    await openMetaMask(page);

    await expect(page.locator('[data-dfx-tile="metamask"]')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText('Connection failed!')).toHaveCount(0);
    await expect(page.getByText('User rejected the request.')).toHaveCount(0);

    await page.waitForTimeout(500);
    expect(reports).toEqual([]);
    // The pointer still rests on the tile it clicked; its hover border would differ between runs.
    await page.mouse.move(0, 0);
    await expect(page).toHaveScreenshot('wallet-cancel-01-back-at-selection.png', {
      fullPage: true,
    });
  });

  test('a failed connection still shows the error', async ({ page }) => {
    const reports: string[] = [];
    await installRoutes(page, reports);
    await injectWallet(page, FAILURE);

    await openMetaMask(page);

    await expect(page.getByText('Connection failed!')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText('Internal JSON-RPC error.')).toBeVisible();
    await expect.poll(() => reports.length).toBe(1);

    await page.waitForTimeout(500);
    await expect(page).toHaveScreenshot('wallet-cancel-02-connection-failed.png', {
      fullPage: true,
    });
  });

  test('a connection the wallet is still processing shows the pending-request hint', async ({ page }) => {
    const reports: string[] = [];
    await installRoutes(page, reports);
    await injectWallet(page, PENDING);

    await openMetaMask(page);

    await expect(page.getByText('Connection failed!')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText('Please confirm or close the pending request in your wallet.')).toBeVisible();
    await expect(page.getByText('Already processing unlock. Please wait.')).toHaveCount(0);
    await expect.poll(() => reports.length).toBe(1);

    await page.waitForTimeout(500);
    await expect(page).toHaveScreenshot('wallet-cancel-05-pending-request.png', {
      fullPage: true,
    });
  });

  // #2225: a deadline that runs out names the request still open in the wallet (walletLoginResilience, on in the test
  // switch set). The browser clock runs past the deadline; no API answer is involved in the timeout itself.
  test('a network change left open past its deadline asks to confirm or reject it', async ({ page }) => {
    await installRoutes(page, []);
    await injectWalletLeavingOpen(page, 'wallet_switchEthereumChain', '0x89');
    await page.clock.install();

    await openMetaMask(page);
    await expect(page.getByText(/Please confirm the switch to .+ in MetaMask\./)).toBeVisible({ timeout: 15_000 });
    await passDeadline(page);

    await expect(
      page.getByText(
        'MetaMask did not answer in time. Open MetaMask and confirm or reject the network change, then try again.',
      ),
    ).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible();
    await expect(page).toHaveScreenshot('wallet-cancel-06-network-change-timeout.png', {
      fullPage: true,
    });
  });

  test('a signature left open past its deadline asks to confirm or reject it', async ({ page }) => {
    await installRoutes(page, []);
    await injectWalletLeavingOpen(page, 'personal_sign', '0x1');
    await page.clock.install();

    await openMetaMask(page);
    await expect(page.getByText('Please sign the message in MetaMask.')).toBeVisible({ timeout: 15_000 });
    await passDeadline(page);

    await expect(
      page.getByText(
        'MetaMask did not answer in time. Open MetaMask and confirm or reject the signature request, then try again.',
      ),
    ).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible();
    await expect(page).toHaveScreenshot('wallet-cancel-07-signature-timeout.png', {
      fullPage: true,
    });
  });

  test('a signature left open in a wallet of the common connect path asks to confirm or reject it', async ({
    page,
  }) => {
    await installRoutes(page, []);
    await injectPhantomLeavingSignatureOpen(page);
    await page.clock.install();

    await page.goto('/login/wallet?lang=en');
    await page.locator('[data-dfx-tile="phantom-sol"]').click({ timeout: 15_000 });
    await expect(page.getByRole('button', { name: 'Cancel' })).toBeVisible({ timeout: 15_000 });
    await passDeadline(page);

    await expect(
      page.getByText(
        'Your wallet did not answer in time. Confirm or reject the signature request in your wallet, then try again.',
      ),
    ).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole('button', { name: 'Cancel' })).toHaveCount(0);
    await expect(page).toHaveScreenshot('wallet-cancel-08-signature-timeout-common.png', {
      fullPage: true,
    });
  });

  // #2225, API blocked during login: the DFX API fails at the network level while the browser is online. The screen
  // names DFX, not the visitor's internet connection, and offers Try again.
  test('a DFX API that cannot be reached is named as such, not as an offline browser', async ({ page }) => {
    await installRoutes(page, []);
    await page.route('**/v1/auth/signMessage*', (route: Route) => route.abort('connectionfailed'));
    await injectWalletLeavingOpen(page, 'personal_sign', '0x1');
    // The read fails every time: the page's clock passes the waits of its repeats, and with them the deadline of the
    // step that reads the sign message, which ends the sign-in with the failure of the read.
    const passRepeats = await readRepeats(page, '/v1/auth/signMessage');

    await openMetaMask(page);

    await passRepeats(page.getByText('DFX cannot be reached right now. Please try again in a moment.'));
    await expect(page.getByText('DFX cannot be reached right now. Please try again in a moment.')).toBeVisible({
      timeout: 15_000,
    });
    await expect(page.getByText(/offline|internet connection/i)).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible();
    await expect(page).toHaveScreenshot('wallet-cancel-09-dfx-unreachable.png', {
      fullPage: true,
    });
  });

  // #2225, test 6B: a signature request left open survives a reload in the wallet; the reloaded page names it and sends a
  // new one only after Continue.
  test('a signature request of the page before a reload is named before a new one is sent', async ({ page }) => {
    await installRoutes(page, []);
    await injectWalletLeavingOpen(page, 'personal_sign', '0x1');

    await openMetaMask(page);
    await expect(page.getByText('Please sign the message in MetaMask.')).toBeVisible({ timeout: 15_000 });
    await page.reload();
    await openMetaMask(page);

    await expect(page.getByText('Signature request still open')).toBeVisible({ timeout: 15_000 });
    await expect(
      page.getByText(
        'Before the page was reloaded, a signature request was sent to MetaMask. It may still be open there. Close it in MetaMask, then continue here.',
      ),
    ).toBeVisible();
    await expect(page.getByRole('button', { name: 'Continue' })).toBeVisible();
    await expect(page).toHaveScreenshot('wallet-cancel-10-signature-open-after-reload.png', {
      fullPage: true,
    });
  });

  // #2225: a signature request this page stopped waiting for (Cancel) is still open in the wallet; choosing the wallet
  // again names it before a second one is sent.
  test('a signature request left open by Cancel is named before a new one is sent', async ({ page }) => {
    await installRoutes(page, []);
    await injectWalletLeavingOpen(page, 'personal_sign', '0x1');

    await openMetaMask(page);
    await expect(page.getByText('Please sign the message in MetaMask.')).toBeVisible({ timeout: 15_000 });
    await page.getByRole('button', { name: 'Cancel' }).click();
    await page.locator('[data-dfx-tile="metamask"]').click({ timeout: 15_000 });
    await restPointer(page);

    await expect(page.getByText('Signature request still open')).toBeVisible({ timeout: 15_000 });
    await expect(
      page.getByText(
        'A signature request sent to MetaMask earlier was not answered yet. It may still be open there. Close it in MetaMask, then continue here.',
      ),
    ).toBeVisible();
    await expect(page.getByRole('button', { name: 'Continue' })).toBeVisible();
    await expect(page.getByText('Back', { exact: true })).toBeVisible();
    await expect(page).toHaveScreenshot('wallet-cancel-11-signature-still-open.png', {
      fullPage: true,
    });
  });

  // #2225 follow-up: MetaMask 13 refuses the signature on a network it has just added (4100, no window). The screen
  // explains it and offers to confirm the account in the wallet again, never the raw text of the wallet.
  test('a signature the wallet has not authorized is explained, with Connect again', async ({ page }) => {
    await installRoutes(page, []);
    await injectWalletRefusingSignature(page, '0x1');

    await openMetaMask(page);

    await expect(
      page.getByText(
        'MetaMask has not allowed DFX to use your account on Ethereum. Connect MetaMask again and confirm your account, then sign the message.',
      ),
    ).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole('button', { name: 'Connect MetaMask again' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Try again' })).toHaveCount(0);
    await expect(page).toHaveScreenshot('wallet-cancel-12-signature-not-authorized.png', {
      fullPage: true,
    });
  });

  test('a cancelled transaction on the sell form keeps the form without an error', async ({ page }) => {
    const reports: string[] = [];
    await installSellRoutes(page, reports);
    await injectSellWallet(page, SELL_CANCEL);

    await completeSellInWallet(page);

    await page.waitForTimeout(1000);
    await expect(page.getByText(/Transaction failed/)).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Complete transaction in your wallet' })).toBeEnabled();
    expect(reports).toEqual([]);
    await expect(page).toHaveScreenshot('wallet-cancel-03-sell-transaction-cancelled.png', {
      fullPage: true,
    });
  });

  test('a failed transaction on the sell form still shows that it failed', async ({ page }) => {
    await installSellRoutes(page, []);
    await injectSellWallet(page, FAILURE);

    await completeSellInWallet(page);

    await expect(page.getByText(/Transaction failed\. Click Retry/)).toBeVisible({ timeout: 15_000 });
    await page.waitForTimeout(500);
    await expect(page).toHaveScreenshot('wallet-cancel-04-sell-transaction-failed.png', {
      fullPage: true,
    });
  });
});
