/**
 * Fiat balance orders: /fiat-balance (switch fiatBalances, on in loc).
 *
 * The browser drives the real order page against the real DFX API and its database: the deposit details of a
 * currency, the refusal without verification, a buy and a payout that the API refuses without an available balance,
 * and a sale into the balance that the API answers with its deposit address. Each case reads the API's own answer for
 * the same customer to compare what the page shows; none of them writes the outcome.
 *
 * The balances themselves are shown only in the passkey wallet, from wallet-api; this stack does not start
 * wallet-api (see docs/test-architecture.md), so the wallet section and the hand-off from the wallet are not covered
 * here.
 */

import { apiGet, expect, gotoWithSession, normPath, test } from './fixtures';
import { cleanupCreatedData, createBankAccount, createUser, TEST_IBAN } from './fixtures/factories';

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

async function verifiedUser(tag: string) {
  return createUser({ walletIndex: nextWalletIndex(), tag, kycLevel: 50, completePersonalData: true, language: 'EN' });
}

test.describe('Fiat balance orders', () => {
  test.afterAll(async () => {
    await cleanupCreatedData();
  });

  test('shows the deposit details of a currency without choosing an asset', async ({ page }) => {
    const user = await verifiedUser('fiat-deposit');
    await gotoWithSession(page, '/fiat-balance?action=deposit&currency=EUR', user.jwt);
    expect(normPath(new URL(page.url()).pathname)).toBe('/fiat-balance');

    const details = page.getByTestId('fiat-deposit-details');
    await expect(details).toBeVisible({ timeout: 15000 });
    const deposit = await apiGet<Deposit>('fiat-balance/deposit?currency=EUR', { jwt: user.jwt });
    await expect(details).toContainText(deposit.iban);
    await expect(details).toContainText(deposit.bic);
    if (deposit.reference) await expect(details).toContainText(deposit.reference);
  });

  test('asks an unverified customer to complete the verification', async ({ page }) => {
    const user = await createUser({ walletIndex: nextWalletIndex(), tag: 'fiat-kyc', kycLevel: 0, language: 'EN' });
    await gotoWithSession(page, '/fiat-balance?action=deposit&currency=CHF', user.jwt);

    await expect(page.getByText('Please complete your verification first.')).toBeVisible({ timeout: 15000 });
    await page.getByRole('button', { name: 'Complete verification' }).click();
    await expect.poll(() => normPath(new URL(page.url()).pathname)).toBe('/kyc');
  });

  test('refuses a buy from an empty balance and places no order', async ({ page }) => {
    const user = await verifiedUser('fiat-buy-empty');
    await gotoWithSession(page, '/fiat-balance?action=buy&currency=CHF', user.jwt);

    const asset = page.getByLabel('Asset', { exact: true });
    await expect(asset.locator('option')).not.toHaveCount(1, { timeout: 15000 });
    await asset.selectOption({ index: 1 });
    await page.getByLabel('Amount in CHF').fill('25');
    await page.getByRole('button', { name: 'Buy', exact: true }).click();

    await expect(page.getByText('Your available balance is too low for this amount.')).toBeVisible({ timeout: 15000 });
    const orders = await apiGet<Order[]>('fiat-balance/orders', { jwt: user.jwt });
    expect(orders.filter((order) => order.type === 'Buy')).toEqual([]);
  });

  test('refuses a payout from an empty balance to the own bank account', async ({ page }) => {
    const user = await verifiedUser('fiat-payout-empty');
    await createBankAccount(user.jwt, { iban: TEST_IBAN, label: 'Fiat payout' });
    await gotoWithSession(page, '/fiat-balance?action=payout&currency=CHF', user.jwt);

    const account = page.getByLabel('Bank account');
    await expect(account.locator('option')).toHaveCount(2, { timeout: 15000 });
    await account.selectOption({ index: 1 });
    await page.getByLabel('Amount in CHF').fill('10');
    await page.getByRole('button', { name: 'Pay out', exact: true }).click();

    await expect(page.getByText('Your available balance is too low for this amount.')).toBeVisible({ timeout: 15000 });
    const orders = await apiGet<Order[]>('fiat-balance/orders', { jwt: user.jwt });
    expect(orders.filter((order) => order.type === 'Payout')).toEqual([]);
  });

  test('places a sale into the balance and shows the deposit address of the API', async ({ page }) => {
    const user = await verifiedUser('fiat-sell');
    await gotoWithSession(page, '/fiat-balance?action=sell&currency=EUR', user.jwt);

    const asset = page.getByLabel('Asset', { exact: true });
    await expect(asset.locator('option')).not.toHaveCount(1, { timeout: 15000 });
    await asset.selectOption({ index: 1 });
    await page.getByLabel('Amount of the asset').fill('0.1');
    const answer = page.waitForResponse(
      (response) => response.request().method() === 'PUT' && response.url().endsWith('/v1/fiat-balance/sell'),
    );
    await page.getByRole('button', { name: 'Continue', exact: true }).click();
    const sell = (await (await answer).json()) as { depositAddress: string; isValid: boolean };

    expect(sell.isValid).toBe(true);
    await expect(page.getByTestId('fiat-sell-details')).toContainText(sell.depositAddress);
  });
});
