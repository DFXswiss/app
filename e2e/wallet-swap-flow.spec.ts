import { expect, test, type Page } from './visual/fixtures';
import { counterChecks, fitsEverywhere, settle, type TradeFitOptions } from './helpers/trade-fit';
import {
  goInWallet,
  openSwapWallet,
  openWalletSwap,
  SWAP_PAYABLE,
  type SwapFixture,
  type SwapRequests,
} from './helpers/wallet-swap-fixtures';

/**
 * The DFX Web Wallet's swap through DFX on /wallet/swap (wallet-api's feature dfxSwap; the app has no switch of its
 * own): the entry on the home, the amount, the review, the confirmation of the Lightning payment and the result. Every
 * screen fits the display in every state, measured as the bank sale is (e2e/helpers/trade-fit.ts). wallet-api and the
 * DFX API are answered by the synthetic fixtures of helpers/wallet-swap-fixtures.ts.
 *
 * Counter-checks as in e2e/wallet-sell-flow.spec.ts: WALLET_SWAP_FIT_OFF=1 and WALLET_SWAP_TOP_OFF=1 must fail. A run
 * without either variable is the gate.
 */

test.describe.configure({ mode: 'parallel' });

const FIT: TradeFitOptions = {
  // The sizes of e2e/wallet-sell-flow.spec.ts.
  sizes: [
    { width: 320, height: 568 },
    { width: 360, height: 640 },
    { width: 375, height: 667 },
    { width: 390, height: 844 },
    { width: 430, height: 932 },
    { width: 667, height: 375 },
    { width: 844, height: 390 },
    { width: 768, height: 1024 },
    { width: 1280, height: 720 },
    { width: 1440, height: 900 },
  ],
  mayScrollSizes: [
    { width: 568, height: 320 },
    { width: 740, height: 320 },
    { width: 667, height: 250 },
    { width: 360, height: 330 },
    { width: 480, height: 360 },
  ],
  fitOff: 'WALLET_SWAP_FIT_OFF',
  topOff: 'WALLET_SWAP_TOP_OFF',
};

const fits = (page: Page, state: string) => fitsEverywhere(page, state, FIT);

// Every screenshot with the pointer at rest in the top-left corner, never on the control it just clicked.
async function shot(page: Page, name: string): Promise<void> {
  await page.mouse.move(0, 0);
  await expect(page).toHaveScreenshot(name);
}

async function openForm(page: Page, fixture: SwapFixture = {}): Promise<SwapRequests> {
  await counterChecks(page, FIT);
  await page.setViewportSize({ width: 390, height: 844 });
  return openWalletSwap(page, fixture);
}

const amountField = (page: Page) => page.getByRole('textbox', { name: 'You swap' });

async function quoted(page: Page): Promise<void> {
  await amountField(page).fill(SWAP_PAYABLE);
  await expect(page.getByTestId('wallet-swap-received')).toHaveText(/[1-9]/, { timeout: 30_000 });
  await expect(page.getByTestId('wallet-swap-primary')).toBeEnabled();
}

async function openReview(page: Page): Promise<void> {
  await quoted(page);
  await page.getByTestId('wallet-swap-primary').click();
  await expect(page.getByTestId('wallet-swap-review')).toBeVisible();
}

async function openConfirmation(page: Page): Promise<void> {
  await openReview(page);
  await page.getByTestId('wallet-swap-confirm').click();
  await expect(page.getByTestId('wallet-swap-payment')).toBeVisible({ timeout: 30_000 });
}

test.describe('wallet swap: every step fits the screen without scrolling', () => {
  test.use({ contextOptions: { reducedMotion: 'reduce' } });
  test.describe.configure({ timeout: 300_000 });

  test('the entry on the home of the wallet', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const requests = await openSwapWallet(page);
    const entry = page.getByTestId('passkey-swap-entry');
    await expect(entry).toBeVisible({ timeout: 30_000 });
    await entry.scrollIntoViewIfNeeded();
    await page.mouse.move(0, 0);
    await expect(entry).toHaveScreenshot('wallet-swap-entry-390.png');
    // The home asks for no order.
    expect(requests.orders).toEqual([]);
  });

  test('step 1 without an amount, and with an offer: the details closed and open', async ({ page }) => {
    const requests = await openForm(page);
    await expect(page.getByTestId('wallet-swap-amount-line')).toContainText('Available 0.00021 BTC');
    await expect(page.getByTestId('wallet-swap-target-network')).toHaveText('Bitcoin Regtest');
    await expect(page.getByTestId('wallet-swap-primary')).toBeDisabled();
    await shot(page, 'wallet-swap-empty-390.png');
    await fits(page, 'empty');

    await quoted(page);
    await expect(page.getByTestId('wallet-swap-rate')).toContainText('1 BTC (Lightning) = 1 BTC (Bitcoin Regtest)');
    await shot(page, 'wallet-swap-form-390.png');
    await fits(page, 'form');
    await page.setViewportSize({ width: 320, height: 568 });
    await settle(page);
    await shot(page, 'wallet-swap-form-320.png');
    await page.setViewportSize({ width: 390, height: 844 });
    await settle(page);

    await page.getByRole('button', { name: /Exchange rate/ }).click();
    await expect(page.getByTestId('wallet-trade-fees')).toBeVisible();
    await shot(page, 'wallet-swap-form-fees-390.png');
    await fits(page, 'form with fees');
    await page.setViewportSize({ width: 1280, height: 720 });
    await settle(page);
    await shot(page, 'wallet-swap-form-fees-1280.png');
    // The one call to the DFX API names both assets and the amount given, and asks for no transaction.
    expect(requests.orders.length).toBeGreaterThan(0);
    for (const order of requests.orders) {
      expect(order).toMatchObject({ sourceAsset: { id: 335 }, targetAsset: { id: 334 }, amount: 0.0002 });
      expect(order).not.toHaveProperty('includeTx');
    }
    expect(requests.unexpected).toEqual([]);
  });

  test('step 1 while the offer loads', async ({ page }) => {
    await openForm(page, { scenario: 'loading' });
    await amountField(page).fill(SWAP_PAYABLE);
    await expect(page.getByTestId('wallet-swap-rate')).toContainText('Loading offer');
    await expect(page.getByTestId('wallet-swap-primary')).toBeDisabled();
    await shot(page, 'wallet-swap-loading-390.png');
    await fits(page, 'loading');
  });

  test('step 1 below the minimum and above the balance', async ({ page }) => {
    await openForm(page, { scenario: 'min' });
    const line = page.getByTestId('wallet-swap-amount-line');
    await amountField(page).fill('0.00005');
    await expect(line).toHaveText('Minimum amount: 0.0001 BTC', { timeout: 30_000 });
    await expect(page.getByTestId('wallet-swap-primary')).toBeDisabled();
    await shot(page, 'wallet-swap-min-390.png');
    await fits(page, 'minimum');

    await amountField(page).fill('0.002');
    await expect(line).toHaveText('More than your balance of 0.00021 BTC');
    await expect(page.getByTestId('wallet-swap-rate')).toContainText('Enter another amount');
    await shot(page, 'wallet-swap-over-390.png');
    await fits(page, 'above the balance');
  });

  for (const { scenario, testId, text, shown } of [
    { scenario: 'kyc', testId: 'wallet-swap-wall', text: 'This swap needs a verified account.', shown: 'kyc' },
    { scenario: 'limit', testId: 'wallet-swap-wall', text: 'This swap is above your trading limit.', shown: 'limit' },
    { scenario: 'dfx', testId: 'wallet-swap-fault', text: 'DFX could not be reached', shown: 'dfx' },
    { scenario: 'refused', testId: 'wallet-swap-fault', text: 'This offer is not available.', shown: 'refused' },
  ] as const) {
    test(`step 1 without an offer (${scenario})`, async ({ page }) => {
      await openForm(page, { scenario });
      await amountField(page).fill(SWAP_PAYABLE);
      await expect(page.getByTestId(testId)).toContainText(text, { timeout: 30_000 });
      await shot(page, `wallet-swap-${shown}-390.png`);
      await fits(page, scenario);
    });
  }

  test('an offer that ran out asks for a new one', async ({ page }) => {
    await openForm(page, { scenario: 'expiring' });
    await quoted(page);
    await expect(page.getByTestId('wallet-swap-expired')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId('wallet-swap-primary')).toHaveText('New offer');
    await shot(page, 'wallet-swap-expired-390.png');
    await fits(page, 'expired');
  });

  test('step 2, the confirmation of the payment and the result', async ({ page }) => {
    const requests = await openForm(page);
    await openReview(page);
    await expect(page.getByRole('heading', { level: 1, name: 'Check the swap' })).toBeVisible();
    await expect(page.getByTestId('wallet-swap-send')).toContainText('0.0002 BTC (Lightning)');
    await shot(page, 'wallet-swap-review-390.png');
    await fits(page, 'review');
    await page.setViewportSize({ width: 320, height: 568 });
    await settle(page);
    await shot(page, 'wallet-swap-review-320.png');
    await page.setViewportSize({ width: 390, height: 844 });
    await settle(page);

    await page.getByTestId('wallet-swap-confirm').click();
    await expect(page.getByTestId('wallet-swap-payment-amount')).toContainText('20000 sats', { timeout: 30_000 });
    await expect(page.getByTestId('wallet-swap-payment-total')).toContainText('20012 sats');
    await shot(page, 'wallet-swap-payment-390.png');
    await fits(page, 'payment');

    await page.getByTestId('wallet-swap-payment-confirm').click();
    await expect(page.getByTestId('wallet-swap-done-title')).toHaveText('Sent to DFX', { timeout: 30_000 });
    await shot(page, 'wallet-swap-done-390.png');
    await fits(page, 'done');
    await page.setViewportSize({ width: 1280, height: 720 });
    await settle(page);
    await shot(page, 'wallet-swap-done-1280.png');
    // Neither the payment nor its result asks the DFX API for anything.
    expect(requests.unexpected).toEqual([]);
  });

  test('step 2 after a payment that did not go out', async ({ page }) => {
    await openForm(page, { payment: 'failed' });
    await openConfirmation(page);
    await page.getByTestId('wallet-swap-payment-confirm').click();
    await expect(page.getByTestId('wallet-swap-review-notice')).toBeVisible({ timeout: 30_000 });
    await shot(page, 'wallet-swap-send-error-390.png');
    await fits(page, 'send error');
  });
});

// No entry, no page and no request to the DFX API without a pair; with the feature off not even the pairs are asked for.
test.describe('wallet swap: not offered', () => {
  for (const { title, fixture } of [
    { title: "wallet-api's feature dfxSwap is off", fixture: { feature: false } },
    { title: 'wallet-api names no pair', fixture: { noPair: true } },
  ]) {
    test(`no entry and no page while ${title}`, async ({ page }) => {
      const requests = await openSwapWallet(page, fixture);
      if (fixture.noPair) await expect.poll(() => requests.assets).toBeGreaterThan(0);
      await expect(page.getByTestId('passkey-swap-entry')).toHaveCount(0);
      await goInWallet(page, '/wallet/swap');
      await expect(page).toHaveURL(/\/wallet(?:\?|$)/, { timeout: 30_000 });
      await expect(page.getByTestId('wallet-swap-form')).toHaveCount(0);
      expect(requests.orders).toEqual([]);
      if (!fixture.noPair) expect(requests.assets).toBe(0);
    });
  }
});
