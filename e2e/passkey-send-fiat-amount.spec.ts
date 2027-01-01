import { expect, test, type Locator, type Page } from './visual/fixtures';
import { TO_REVIEW, enterSendAddress, openSendForm } from './helpers/passkey-spec';
import { SEND_DESTINATION, fulfillJson, openDesk, registerThroughGuidance } from './helpers/passkey-wallet';

// The send amount in the display currency (switch walletFiatAmount, on in test.json with walletBtcAmount and
// walletFiatValues). The wallet-api answers are fixtures (see helpers/passkey-wallet.ts); the price of one bitcoin is
// answered here per currency. A green run proves that the app turns a fiat amount into the whole sats it asks
// wallet-api to prepare, shows those sats in BTC and refuses more than the balance; it proves no real price.

const MOBILE = { width: 390, height: 844 };
// Prices of one bitcoin (the value route for 100 000 000 sats), placeholders, not real prices.
const PRICES: Record<string, string> = { chf: '80000.00', eur: '74000.00', usd: '90000.00' };

async function openSendAmount(page: Page): Promise<Locator> {
  await page.setViewportSize(MOBILE);
  await openDesk(page, 'unlocked', true, { prepare: true, submit: 'ok', fiat: true });
  // Answered after the desk routes, so it is asked first: the price of one bitcoin; any other amount falls back to the
  // value of the desk routes.
  await page.route(/\/v1\/wallet\/prices\/btc\/value/, async (route) => {
    const url = new URL(route.request().url());
    const currency = url.searchParams.get('currency') ?? '';
    if (url.searchParams.get('sats') !== '100000000' || PRICES[currency] === undefined) return route.fallback();
    return fulfillJson(route, {
      sats: '100000000',
      currency,
      value: PRICES[currency],
      sourceTime: '2026-12-11T12:00:00.000Z',
      stale: false,
      testValue: true,
    });
  });
  await registerThroughGuidance(page);
  await expect(page.getByText('Received Bitcoin', { exact: true })).toBeAttached();
  const form = await openSendForm(page);
  await enterSendAddress(form, SEND_DESTINATION);
  await expect(form.getByTestId('passkey-send-recipient')).toBeVisible();
  return form;
}

test.describe('Passkey wallet: send amount in the display currency', () => {
  test('sends the whole sats of a CHF amount and shows them in BTC up to Payment sent', async ({ page }) => {
    const prepared: Record<string, unknown>[] = [];
    page.on('request', (request) => {
      if (request.method() === 'POST' && request.url().endsWith('/bitcoin/BitcoinRegtest/prepare')) {
        prepared.push(JSON.parse(request.postData() ?? '{}') as Record<string, unknown>);
      }
    });
    const amount = await openSendAmount(page);

    const enterIn = (name: string) => amount.getByRole('button', { name, exact: true }).click();
    await enterIn('CHF');
    const field = amount.getByLabel('Amount (CHF)');
    await expect(field).toHaveValue('');
    await expect(amount.getByText('Available ≈ CHF 120.00', { exact: true })).toBeVisible();

    // More than the 150 000 sats of the wallet: refused on the amount step.
    await field.fill('120.01');
    const note = amount.locator('#passkey-send-amount-note');
    await expect(note).toHaveText("You don't have that much available");
    await expect(amount.getByRole('button', { name: TO_REVIEW })).toBeDisabled();
    await expect(page.getByTestId('passkey-send-review')).toHaveCount(0);
    expect(prepared).toHaveLength(0);

    // CHF 40 at CHF 80 000 per bitcoin: 50 000 sats, shown in BTC with the test-value mark of a regtest wallet.
    await field.fill('40');
    await expect(note).toBeEmpty();
    await expect(amount.getByTestId('passkey-amount-btc')).toHaveText('≈ 0.0005 BTCTest value at the Bitcoin price');
    await expect(amount.getByTestId('passkey-amount-fiat')).toHaveCount(0);

    // BTC names the same sats; the way back to CHF gives the typed amount again.
    await enterIn('BTC');
    await expect(amount.getByLabel('Amount (BTC)')).toHaveValue('0.0005');
    await enterIn('CHF');
    await expect(amount.getByLabel('Amount (CHF)')).toHaveValue('40.00');

    await amount.getByRole('button', { name: TO_REVIEW }).click();
    const review = page.getByTestId('passkey-send-review');
    await expect(review.getByText('0.0005 BTC', { exact: true })).toBeVisible();
    expect(prepared).toHaveLength(1);
    expect(String(prepared[0].amount)).toBe('50000');
    await review.getByRole('button', { name: 'Confirm and send' }).click();
    const done = page.getByTestId('passkey-send-done');
    await expect(done.getByText('Payment sent', { exact: true })).toBeVisible();
    await expect(done.getByText('0.0005 BTC', { exact: true })).toBeVisible();
  });
});
