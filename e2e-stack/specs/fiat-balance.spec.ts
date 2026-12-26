/**
 * Fiat balance orders: /wallet/fiat-balance. The app has no switch for these pages: the DFX API decides with its own
 * switch FiatBalance and refuses its fiat balance routes while that is off (404 or TRANSACTIONS_PAUSED), which the page
 * shows as not available. These cases need that switch on in the harness's DFX API.
 *
 * The browser drives the real order page against the real DFX API and its database: the deposit details of a
 * currency, the refusal without verification, a buy and a payout that the API refuses without an available balance,
 * and a sale into the balance that the API answers with its deposit address. Each case reads the API's own answer for
 * the same customer to compare what the page shows; none of them writes the outcome.
 *
 * The balances themselves are shown only in the passkey wallet, from wallet-api; the wallet section and the hand-off
 * from the wallet are covered by passkey-fiat-balances.spec.ts against the harness's wallet-api, not here.
 */

import type { Page } from '@playwright/test';
import { randomInt } from 'node:crypto';
import { apiGet, expect, gotoWithSession, normPath, queryRows, test, testWallet } from './fixtures';
import { cleanupCreatedData, createBankAccount, createUser } from './fixtures/factories';
import { injectWallet, walletAnswers } from './fixtures/injected-wallet';

interface Deposit {
  iban: string;
  bic: string;
  reference?: string;
}

interface Order {
  id: number;
  type: string;
}

// Each case signs in with its own wallet, away from the indexes of the other suites.
let walletIndex = 9100;
function nextWalletIndex(): number {
  walletIndex += 1;
  return walletIndex;
}

// The Idempotency-Key format the DFX API accepts on a buy and a payout of the balance.
const IDEMPOTENCY_KEY = /^[A-Za-z0-9_-]{16,64}$/;

// The Idempotency-Key header of every POST the page sends to a route, in order; the request itself is not touched.
function idempotencyKeys(page: Page, path: string): (string | undefined)[] {
  const keys: (string | undefined)[] = [];
  page.on('request', (request) => {
    if (request.method() === 'POST' && new URL(request.url()).pathname.endsWith(path)) {
      keys.push(request.headers()['idempotency-key']);
    }
  });
  return keys;
}

// A valid Swiss IBAN of this case alone: an approved IBAN is unique in bank_data, so the shared TEST_IBAN of other
// suites cannot be approved here.
function syntheticSwissIban(): string {
  const bban = `00000${Array.from({ length: 12 }, () => randomInt(10)).join('')}`;
  const checkDigits = (98n - (BigInt(`${bban}121700`) % 97n)).toString().padStart(2, '0');
  return `CH${checkDigits}${bban}`;
}

// The option the order page renders for ETH on Ethereum (`${asset.name} (${asset.blockchain})` in
// src/screens/fiat-balance.screen.tsx), the asset the buy and sell suites of the harness trade. The order of the options
// follows the API's asset list, which is not stable, so a case chooses its asset by this exact label (not WETH).
const ETH_ON_ETHEREUM = 'ETH (Ethereum)';

async function chooseAsset(page: Page, label: string): Promise<void> {
  const asset = page.getByLabel('Asset', { exact: true });
  const exact = new RegExp(`^${label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`);
  await expect(asset.locator('option').filter({ hasText: exact })).toHaveCount(1, { timeout: 15000 });
  await asset.selectOption({ label });
}

async function verifiedUser(tag: string) {
  return createUser({ walletIndex: nextWalletIndex(), tag, kycLevel: 50, completePersonalData: true, language: 'EN' });
}

test.describe('Fiat balance orders', () => {
  test.afterAll(async () => {
    await cleanupCreatedData();
  });

  test('shows the deposit details of a currency without choosing an asset', async ({ page }) => {
    const user = await verifiedUser('fiat-deposit');
    await gotoWithSession(page, '/wallet/fiat-balance?action=deposit&currency=EUR', user.jwt);
    expect(normPath(new URL(page.url()).pathname)).toBe('/wallet/fiat-balance');

    const details = page.getByTestId('fiat-deposit-details');
    await expect(details).toBeVisible({ timeout: 15000 });
    const deposit = await apiGet<Deposit>('fiatBalance/deposit?currency=EUR', { jwt: user.jwt });
    await expect(details).toContainText(deposit.iban);
    await expect(details).toContainText(deposit.bic);
    if (deposit.reference) await expect(details).toContainText(deposit.reference);
  });

  test('asks an unverified customer to complete the verification', async ({ page }) => {
    const user = await createUser({ walletIndex: nextWalletIndex(), tag: 'fiat-kyc', kycLevel: 0, language: 'EN' });
    await gotoWithSession(page, '/wallet/fiat-balance?action=deposit&currency=CHF', user.jwt);

    await expect(page.getByText('Please complete your verification first.')).toBeVisible({ timeout: 15000 });
    await page.getByRole('button', { name: 'Complete verification' }).click();
    await expect.poll(() => normPath(new URL(page.url()).pathname)).toBe('/kyc');
  });

  test('refuses a buy from an empty balance and places no order', async ({ page }) => {
    const user = await verifiedUser('fiat-buy-empty');
    await gotoWithSession(page, '/wallet/fiat-balance?action=buy&currency=CHF', user.jwt);

    await chooseAsset(page, ETH_ON_ETHEREUM);
    await page.getByLabel('Amount in CHF').fill('25');
    const keys = idempotencyKeys(page, '/v1/fiatBalance/buy');
    const button = page.getByRole('button', { name: 'Buy', exact: true });
    await button.click();

    // The API accepted the key (a missing or malformed one is refused before the balance is read).
    const refusal = page.getByText('Your available balance is too low for this amount.');
    await expect(refusal).toBeVisible({ timeout: 15000 });
    // A second try of the same buy is the same order for the API: it carries the key of the first.
    await button.click();
    await expect.poll(() => keys.length, { timeout: 15000 }).toBe(2);
    await expect(refusal).toBeVisible();
    expect(keys[0]).toMatch(IDEMPOTENCY_KEY);
    expect(keys[1]).toBe(keys[0]);
    const orders = await apiGet<Order[]>('fiatBalance/orders', { jwt: user.jwt });
    expect(orders.filter((order) => order.type === 'Buy')).toEqual([]);
  });

  test('refuses a payout from an empty balance to the own bank account', async ({ page }) => {
    const user = await verifiedUser('fiat-payout-empty');
    const { bankAccountId } = await createBankAccount(user.jwt, { iban: syntheticSwissIban(), label: 'Fiat payout' });
    // A verified customer with an approved own bank account is the visitor's starting state: the API pays out only to
    // a verified name and an approved account and checks both before the balance, so without these rows the refusal
    // would be KYC_REQUIRED or BANK_ACCOUNT_NOT_VERIFIED instead of the empty balance.
    await queryRows(`UPDATE user_data SET "verifiedName" = $1 WHERE id = $2`, ['E2E Tester', user.userDataId]);
    await queryRows(`UPDATE bank_data SET approved = true, status = 'Completed' WHERE id = $1`, [bankAccountId]);
    await gotoWithSession(page, '/wallet/fiat-balance?action=payout&currency=CHF', user.jwt);

    const account = page.getByLabel('Bank account');
    await expect(account.locator('option')).toHaveCount(2, { timeout: 15000 });
    await account.selectOption({ index: 1 });
    await page.getByLabel('Amount in CHF').fill('10');
    const keys = idempotencyKeys(page, '/v1/fiatBalance/payout');
    const button = page.getByRole('button', { name: 'Pay out', exact: true });
    await button.click();

    const refusal = page.getByText('Your available balance is too low for this amount.');
    await expect(refusal).toBeVisible({ timeout: 15000 });
    // Another amount is another order: it gets a new key.
    await page.getByLabel('Amount in CHF').fill('12');
    await button.click();
    await expect.poll(() => keys.length, { timeout: 15000 }).toBe(2);
    await expect(refusal).toBeVisible();
    expect(keys[0]).toMatch(IDEMPOTENCY_KEY);
    expect(keys[1]).toMatch(IDEMPOTENCY_KEY);
    expect(keys[1]).not.toBe(keys[0]);
    const orders = await apiGet<Order[]>('fiatBalance/orders', { jwt: user.jwt });
    expect(orders.filter((order) => order.type === 'Payout')).toEqual([]);
  });

  test('places a sale into the balance and shows the deposit address of the API', async ({ page }) => {
    const user = await verifiedUser('fiat-sell');
    await gotoWithSession(page, '/wallet/fiat-balance?action=sell&currency=EUR', user.jwt);

    // 0.1 ETH is above the seeded ETH minimum (scripts/up.sh) and a sale the API accepts; 0.1 of an asset in the order
    // the API happens to list could be a BTC-priced token that a sale without a bank transaction may not reach.
    await chooseAsset(page, ETH_ON_ETHEREUM);
    await page.getByLabel('Amount of the asset').fill('0.1');
    const answer = page.waitForResponse(
      (response) => response.request().method() === 'PUT' && response.url().endsWith('/v1/fiatBalance/sell'),
    );
    await page.getByRole('button', { name: 'Continue', exact: true }).click();
    const sell = (await (await answer).json()) as { depositAddress: string; isValid: boolean };

    expect(sell.isValid).toBe(true);
    await expect(page.getByTestId('fiat-sell-details')).toContainText(sell.depositAddress);
  });

  // A customer signed in with an injected EVM wallet (MetaMask) pays the sale from the wallet, which rejects the transfer
  // while an earlier request is still open in it, with English text only. The page shows the hint to confirm or close
  // that request instead of the wallet's text and reports exactly the hint's key to the API.
  test('shows and reports the pending-request hint when the wallet is still processing the payment of a sale', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const walletIndex = nextWalletIndex();
    await createUser({
      walletIndex,
      tag: 'fiat-sell-pending',
      kycLevel: 50,
      completePersonalData: true,
      language: 'EN',
    });
    const wallet = testWallet(walletIndex);
    const calls = await injectWallet(
      page,
      walletAnswers(wallet, {
        connected: () => true,
        requestAccounts: () => ({ result: [wallet.address] }),
        sendTransaction: () => ({
          error: { code: -32603, message: 'Already processing eth_sendTransaction. Please wait.' },
        }),
      }),
    );

    // the sign-in with the wallet makes it the session's wallet, which pays the sale
    await page.goto('/login?blockchain=Ethereum');
    await page.locator('[data-dfx-tile="login-with-crypto-wallet"]').click({ timeout: 15000 });
    await page.locator('[data-dfx-tile="metamask"]').click();
    await expect.poll(() => normPath(new URL(page.url()).pathname), { timeout: 20000 }).toBe('/buy');
    await page.waitForLoadState('networkidle');

    await page.goto('/wallet/fiat-balance?action=sell&currency=EUR');
    await chooseAsset(page, ETH_ON_ETHEREUM);
    await page.getByLabel('Amount of the asset').fill('0.1');
    await page.getByRole('button', { name: 'Continue', exact: true }).click();
    await expect(page.getByTestId('fiat-sell-details')).toBeVisible({ timeout: 15000 });

    const report = page.waitForResponse(
      (response) =>
        response.request().method() === 'POST' && new URL(response.url()).pathname.endsWith('/v1/log/clientError'),
      { timeout: 20000 },
    );
    await page.getByRole('button', { name: 'Pay from wallet', exact: true }).click();

    await expect.poll(() => calls.includes('eth_sendTransaction'), { timeout: 20000 }).toBe(true);
    await expect(page.getByText('Please confirm or close the pending request in your wallet.')).toBeVisible({
      timeout: 15000,
    });
    await expect(page.getByText('Already processing eth_sendTransaction. Please wait.')).toHaveCount(0);
    const response = await report;
    expect(response.ok()).toBe(true);
    expect(JSON.parse(response.request().postData() ?? '{}').message).toBe(
      'Please confirm or close the pending request in your wallet.',
    );
  });
});
