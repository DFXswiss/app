import { expect, test, type Page, type Route } from './visual/fixtures';

/**
 * Handbook baselines of the payment-link page in the in-app wallet browser (MetaMask mobile), one per visual variant
 * of the in-app payment: payable with Pay, sent, unsupported blockchain, insufficient balance, a wallet error of a
 * payment attempt with Pay, a refused report's message with Pay, a lost report with "Report the payment again"
 * instead of Pay, and the hint to confirm or close the pending request in the wallet when the wallet rejects the
 * account request with "Already processing … Please wait." (without Pay) or the transfer of a tap on Pay (above Pay,
 * which stays). Each picture is the whole page.
 * The page opens an invoice (/pl?routeId=…), whose payment request, the API's answer for the wallet
 * (GET /v1/lnurlp/wallet/…) and the report (GET /v1/lnurlp/tx/…) these specs answer themselves; the wallet is an
 * in-page EIP-1193 object installed with addInitScript, and the user agent is the one of MetaMask mobile.
 * These specs run in the visual gate (.github/workflows/visual.yml). They only bring the page into the state they
 * photograph: what the API decides and what the page does with it is tested by the full-stack harness
 * (e2e-stack/specs/payment-links.spec.ts). A green run does not prove that the API answers this way.
 */

const IN_APP_USER_AGENT =
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36 MetaMaskMobile/7.40.0';
const ACCOUNT = '0x00000000000000000000000000000000000E2E01';
const NOW = new Date('2026-12-01T12:00:00.000Z');

const PAY_REQUEST = {
  id: 'pl_handbook',
  externalId: 'handbook-1',
  tag: 'payRequest',
  displayName: 'Bäckerei Muster',
  standard: 'OpenCryptoPay',
  possibleStandards: ['OpenCryptoPay'],
  displayQr: false,
  mode: 'Single',
  route: 'shop-route',
  currency: 'CHF',
  recipient: { name: 'Bäckerei Muster AG' },
  transferAmounts: [{ method: 'Ethereum', minFee: 1, assets: [{ asset: 'dEURO', amount: 10.62 }] }],
  quote: { id: 'quote-1', expiration: new Date(NOW.getTime() + 10 * 60 * 1000).toISOString(), payment: 'payment-1' },
  metadata: '',
  minSendable: 1,
  maxSendable: 1,
  requestedAmount: { asset: 'CHF', amount: 10 },
};

const PAYABLE = { state: 'Payable', blockchain: 'Ethereum', asset: 'dEURO', amount: 10.62 };
const TRANSACTION = {
  chainId: '0x1',
  from: ACCOUNT,
  to: '0xbA3f535bbCcCcA2A154b573Ca6c5A49BAAE0a3ea',
  data: '0xa9059cbb',
  value: '0x0',
};

interface Answers {
  /** the API's answer for the wallet without send (the wallet check) */
  check: unknown;
  /** the status and body of the report */
  report?: { status: number; body: unknown };
}

async function fulfillJson(route: Route, status: number, body: unknown): Promise<void> {
  await route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
}

async function stubApi(page: Page, answers: Answers): Promise<void> {
  await page.route('**/v1/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/v1/setting/infoBanner') return fulfillJson(route, 200, null);
    if (path === '/v1/language') {
      return fulfillJson(route, 200, [
        { id: 1, name: 'Deutsch', symbol: 'DE' },
        { id: 2, name: 'English', symbol: 'EN' },
      ]);
    }
    return fulfillJson(route, 200, []);
  });
  await page.route('**/v2/**', (route) => fulfillJson(route, 200, {}));
  // the page accepts a pay request only with a callback on the origin of the API it talks to
  // (isDfxPaymentUrl of src/util/payment-link-origin.ts), so the callback takes the origin of this request
  await page.route(
    (url) => url.pathname === '/v1/paymentLink/payment',
    (route) =>
      fulfillJson(route, 200, {
        ...PAY_REQUEST,
        callback: new URL('/v1/lnurlp/cb/pl_handbook', route.request().url()).href,
      }),
  );
  // the wait for the payment stays open, so the page does not reload the payment request while it is photographed
  await page.route('**/v1/lnurlp/wait/**', () => new Promise<void>(() => undefined));
  await page.route('**/v1/lnurlp/wallet/**', (route) => {
    const send = new URL(route.request().url()).searchParams.get('send') === 'true';
    return fulfillJson(route, 200, send ? { ...PAYABLE, transaction: TRANSACTION } : answers.check);
  });
  await page.route('**/v1/lnurlp/tx/**', (route) =>
    fulfillJson(route, answers.report?.status ?? 200, answers.report?.body ?? {}),
  );
}

/**
 * The wallet of MetaMask mobile on Ethereum with one account; `sendAnswer` answers eth_sendTransaction, and
 * `accountError`, when given, rejects the account request.
 */
async function injectInAppWallet(
  page: Page,
  sendAnswer: { result: string } | { error: object },
  accountError?: object,
): Promise<void> {
  await page.addInitScript(
    ({ account, answer, accountRejection }) => {
      (window as unknown as { ethereum: unknown }).ethereum = {
        isMetaMask: true,
        request: async ({ method }: { method: string }) => {
          switch (method) {
            case 'eth_accounts':
              return [account];
            case 'eth_requestAccounts':
              if (accountRejection) throw accountRejection;
              return [account];
            case 'eth_chainId':
              return '0x1';
            case 'net_version':
              return '1';
            case 'eth_sendTransaction':
              if ('error' in answer) throw answer.error;
              return answer.result;
            default:
              throw { code: 4200, message: `Unsupported method ${method}` };
          }
        },
        on: () => undefined,
        removeListener: () => undefined,
      };
    },
    { account: ACCOUNT, answer: sendAnswer, accountRejection: accountError },
  );
}

async function openPayPage(
  page: Page,
  answers: Answers,
  sendAnswer: { result: string } | { error: object } = { result: `0x${'5e'.repeat(32)}` },
  accountError?: object,
): Promise<void> {
  await page.clock.setFixedTime(NOW);
  await stubApi(page, answers);
  await injectInAppWallet(page, sendAnswer, accountError);
  await page.goto('/pl?routeId=shop-route&externalId=handbook-1&amount=10&lang=en');
}

const pay = (page: Page) => page.getByRole('button', { name: 'Pay', exact: true });
const payableText = (page: Page) =>
  page.getByText('Complete this payment using 10.62 dEURO on Ethereum.', { exact: true });

test.describe('Payment link in the in-app wallet browser', () => {
  test.use({ userAgent: IN_APP_USER_AGENT });

  test('visual regression - payable with Pay', async ({ page }) => {
    await openPayPage(page, { check: PAYABLE });

    await expect(payableText(page)).toBeVisible({ timeout: 15_000 });
    await expect(pay(page)).toBeVisible();
    await expect(page).toHaveScreenshot('payment-link-in-app-wallet-payable.png', { fullPage: true });
  });

  test('visual regression - sent', async ({ page }) => {
    await openPayPage(page, { check: { state: 'Sent', txId: `0x${'5e'.repeat(32)}` } });

    await expect(page.getByText('Payment sent, waiting for its confirmation.', { exact: true })).toBeVisible({
      timeout: 15_000,
    });
    await expect(pay(page)).toHaveCount(0);
    await expect(page).toHaveScreenshot('payment-link-in-app-wallet-sent.png', { fullPage: true });
  });

  test('visual regression - unsupported blockchain', async ({ page }) => {
    await openPayPage(page, { check: { state: 'UnsupportedBlockchain' } });

    await expect(page.getByText('Selected blockchain is not supported', { exact: true })).toBeVisible({
      timeout: 15_000,
    });
    await expect(pay(page)).toHaveCount(0);
    await expect(page).toHaveScreenshot('payment-link-in-app-wallet-unsupported-blockchain.png', { fullPage: true });
  });

  test('visual regression - insufficient balance', async ({ page }) => {
    await openPayPage(page, { check: { state: 'InsufficientBalance', blockchain: 'Ethereum' } });

    await expect(
      page.getByText('Your wallet does not hold enough funds for this payment on its current network.', {
        exact: true,
      }),
    ).toBeVisible({ timeout: 15_000 });
    await expect(pay(page)).toHaveCount(0);
    await expect(page).toHaveScreenshot('payment-link-in-app-wallet-insufficient-balance.png', { fullPage: true });
  });

  test('visual regression - wallet error of a payment attempt with Pay', async ({ page }) => {
    await openPayPage(page, { check: PAYABLE }, { error: { code: -32603, message: 'insufficient funds for gas' } });
    await expect(payableText(page)).toBeVisible({ timeout: 15_000 });

    await pay(page).click();

    await expect(page.getByText('insufficient funds for gas', { exact: true })).toBeVisible();
    await expect(pay(page)).toBeEnabled();
    await expect(page).toHaveScreenshot('payment-link-in-app-wallet-wallet-error.png', { fullPage: true });
  });

  test('visual regression - pending wallet request', async ({ page }) => {
    // the wallet rejects the account request while an earlier request is still open in it
    await openPayPage(page, { check: PAYABLE }, undefined, {
      code: -32603,
      message: 'Already processing unlock. Please wait.',
    });

    await expect(
      page.getByText('Please confirm or close the pending request in your wallet.', { exact: true }),
    ).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText('Already processing unlock. Please wait.')).toHaveCount(0);
    await expect(pay(page)).toHaveCount(0);
    await expect(page).toHaveScreenshot('payment-link-in-app-wallet-pending-request.png', { fullPage: true });
  });

  test('visual regression - pending wallet request of a payment attempt with Pay', async ({ page }) => {
    // the wallet rejects the transfer of a tap on Pay while an earlier request is still open in it
    await openPayPage(
      page,
      { check: PAYABLE },
      { error: { code: -32603, message: 'Already processing eth_sendTransaction. Please wait.' } },
    );
    await expect(payableText(page)).toBeVisible({ timeout: 15_000 });

    await pay(page).click();

    await expect(
      page.getByText('Please confirm or close the pending request in your wallet.', { exact: true }),
    ).toBeVisible();
    await expect(page.getByText('Already processing eth_sendTransaction. Please wait.')).toHaveCount(0);
    await expect(pay(page)).toBeEnabled();
    await expect(page).toHaveScreenshot('payment-link-in-app-wallet-pending-request-with-pay.png', { fullPage: true });
  });

  test("visual regression - refused report's message with Pay", async ({ page }) => {
    await openPayPage(page, {
      check: PAYABLE,
      report: { status: 400, body: { statusCode: 400, message: 'Invalid transaction id', error: 'Bad Request' } },
    });
    await expect(payableText(page)).toBeVisible({ timeout: 15_000 });

    await pay(page).click();

    await expect(page.getByText('Invalid transaction id', { exact: true })).toBeVisible();
    await expect(payableText(page)).toBeVisible();
    await expect(pay(page)).toBeEnabled();
    await expect(page).toHaveScreenshot('payment-link-in-app-wallet-report-refused.png', { fullPage: true });
  });

  test('visual regression - lost report with "Report the payment again"', async ({ page }) => {
    await openPayPage(page, {
      check: PAYABLE,
      report: { status: 503, body: { statusCode: 503, message: 'Service Unavailable' } },
    });
    await expect(payableText(page)).toBeVisible({ timeout: 15_000 });

    await pay(page).click();

    await expect(page.getByText('Service Unavailable', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Report the payment again', exact: true })).toBeEnabled();
    await expect(pay(page)).toHaveCount(0);
    await expect(page).toHaveScreenshot('payment-link-in-app-wallet-report-again.png', { fullPage: true });
  });
});
