import type { Locator, Page } from '@playwright/test';
import { expect, test } from './visual/fixtures';
import {
  SEND_TXID,
  TO_REVIEW,
  fulfillJson,
  installHandbookSend,
  installPasskeySpecHooks,
  openCameraFixture,
  openSendAmount,
  registerUnlockedDesk,
  waitForGlassRest,
} from './helpers/passkey-spec';
import {
  BITCOIN_ONLY,
  SEND_DESTINATION,
  deskAccountAnswer,
  deskOutgoing,
  openDesk,
  openHistory,
  registerThroughGuidance,
} from './helpers/passkey-wallet';

// A sent payment whose outcome is open. The Bitcoin network refused wallet-api's last attempt to send it: its row in the
// account answer is rejected. An attempt before it may have reached the network, also when wallet-api got no answer and
// `broadcastAt` is null, so the payment can still be confirmed. The page after the send, the history and the
// transaction page say so in the same words, and the first offers no new payment. Desktop and phone; wallet-api's
// answers are fixtures and prove no real payment. The same state of an imported wallet is in passkey-imports.spec.ts,
// that of a sale in wallet-sell-flow.spec.ts.
// Two more outcomes of a send are here as well. The page after the send follows wallet-api's row of the payment, so a
// row that is confirmed shows as a sent payment with the status Confirmed and without a warning (desktop and phone).
// And a payment without an answer to its submit is kept on Send: beside it the page leads on to a Lightning payment and
// refuses a second Bitcoin destination (phone).
test.describe.configure({ mode: 'parallel' });

installPasskeySpecHooks();

for (const viewport of [
  { width: 1280, height: 720, tag: 'desk' },
  { width: 390, height: 844, tag: 'phone' },
]) {
  test(`shows a sent payment with an open outcome at ${viewport.width}×${viewport.height}`, async ({ page }) => {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await openCameraFixture(page);
    await installHandbookSend(page, 'complete');
    await registerUnlockedDesk(page);
    const amount = await openSendAmount(page);
    await amount.getByLabel('Amount (BTC)').fill('0.00015');
    await amount.getByRole('button', { name: TO_REVIEW }).click();

    const row = deskOutgoing(SEND_TXID, 'rejected');
    await page.route('**/v1/wallet/bitcoin/BitcoinRegtest/account', (route) =>
      fulfillJson(route, deskAccountAnswer(route.request().postData(), { outgoing: [row] })),
    );
    await page.getByTestId('passkey-send-review').getByRole('button', { name: 'Confirm and send' }).click();

    const done = page.getByTestId('passkey-send-done');
    await expect(done.getByText('Payment sent, outcome open', { exact: true })).toBeVisible({ timeout: 30_000 });
    await expect(done.getByRole('alert')).toContainText('please do not pay again');
    await expect(done.getByRole('button', { name: 'Back', exact: true })).toHaveCount(0);
    await expect(done.getByRole('button', { name: 'Done' })).toBeInViewport({ ratio: 1 });
    // No line of the facts is cut off, also on the narrowest phone.
    const facts = done.locator('.passkey-send-facts');
    await expect(facts).toContainText('Outcome open');
    const cutOff = () => facts.evaluate((list) => list.scrollWidth - list.clientWidth);
    await expect.poll(cutOff).toBeLessThanOrEqual(0);
    await waitForGlassRest(page);
    await expect(page).toHaveScreenshot(`passkey-${viewport.tag}-send-not-final.png`, { fullPage: false });
    if (viewport.tag === 'phone') {
      await page.setViewportSize({ width: 320, height: viewport.height });
      await expect.poll(cutOff).toBeLessThanOrEqual(0);
    }
  });
}

// The page after the send follows wallet-api's row of the payment (useSubmittedPayment): once a block holds the payment,
// the row is confirmed, and the page names that state as the history does. It stays a sent payment: the heading and the
// check mark do not change, and nothing warns of an open outcome.
for (const viewport of [
  { width: 1280, height: 720, tag: 'desk' },
  { width: 390, height: 844, tag: 'phone' },
]) {
  test(`shows a sent payment that was confirmed at ${viewport.width}×${viewport.height}`, async ({ page }) => {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await openCameraFixture(page);
    await installHandbookSend(page, 'complete');
    await registerUnlockedDesk(page);
    const amount = await openSendAmount(page);
    await amount.getByLabel('Amount (BTC)').fill('0.00015');
    await amount.getByRole('button', { name: TO_REVIEW }).click();

    const row = {
      ...deskOutgoing(SEND_TXID, 'confirmed'),
      broadcastAt: '2026-11-28T10:00:05.000Z',
      confirmedAt: '2026-11-28T10:12:00.000Z',
      blockHeight: 210,
    };
    await page.route('**/v1/wallet/bitcoin/BitcoinRegtest/account', (route) =>
      fulfillJson(route, deskAccountAnswer(route.request().postData(), { outgoing: [row] })),
    );
    await page.getByTestId('passkey-send-review').getByRole('button', { name: 'Confirm and send' }).click();

    const done = page.getByTestId('passkey-send-done');
    const facts = done.locator('.passkey-send-facts');
    await expect(facts.getByText('Confirmed', { exact: true })).toBeVisible({ timeout: 30_000 });
    await expect(done.getByText('Waiting for confirmation', { exact: true })).toHaveCount(0);
    await expect(done.getByRole('status')).toHaveText('Payment sent');
    await expect(done.getByText('Payment sent, outcome open', { exact: true })).toHaveCount(0);
    await expect(done.getByRole('alert')).toHaveCount(0);
    await expect(done.getByText('This payment was already submitted.')).toHaveCount(0);
    await expect(done.getByTestId('passkey-send-txid')).toHaveAttribute('aria-label', SEND_TXID);
    await expect(done.getByRole('button', { name: 'Done' })).toBeInViewport({ ratio: 1 });
    await waitForGlassRest(page);
    await expect(page).toHaveScreenshot(`passkey-${viewport.tag}-send-confirmed.png`, { fullPage: false });
  });
}

// A wallet with Lightning whose Bitcoin payment got no answer to its submit: Send keeps that payment on its review, with
// Try again and Pay with Lightning. The Spark session is the handbook's (window.__dfxHandbookSpark, passkey-spark.tsx);
// no device session runs. wallet-api's destination check answers every text as the Bitcoin address SEND_DESTINATION.
async function openKeptPayment(page: Page): Promise<Locator> {
  await page.setViewportSize({ width: 390, height: 844 });
  await openCameraFixture(page);
  await installHandbookSend(page, 'submit-unknown');
  await page.addInitScript(() => {
    (window as unknown as { __dfxHandbookSpark?: unknown }).__dfxHandbookSpark = {
      sessionState: { status: 'running', attempt: 0 },
      on: () => () => undefined,
      state: () =>
        Promise.resolve({
          session: null,
          wallet: { status: 'idle', errorCode: null, balanceSats: 21000, syncedAt: '2026-12-01T10:00:00.000Z' },
        }),
      payments: () => Promise.resolve({ payments: [] }),
      sends: () => Promise.resolve({ sends: [] }),
    };
  });
  await openDesk(page, 'unlocked', true, {
    config: {
      ...BITCOIN_ONLY,
      families: { bitcoin: true, evm: false, spark: true },
      sparkNetwork: 'regtest',
      features: { ...BITCOIN_ONLY.features, destinationCheck: true },
    },
    sparkAccount: true,
    destination: {
      kind: 'bitcoinAddress',
      family: 'bitcoin',
      normalized: SEND_DESTINATION,
      blockchain: 'BitcoinRegtest',
    },
  });
  await registerThroughGuidance(page);
  await expect(page.getByRole('region', { name: 'Your assets' }).getByTestId('passkey-asset-row')).toHaveCount(1);
  const amount = await openSendAmount(page);
  await amount.getByLabel('Amount (BTC)').fill('0.00015');
  await amount.getByRole('button', { name: TO_REVIEW }).click();
  const review = page.getByTestId('passkey-send-review');
  await review.getByRole('button', { name: 'Confirm and send' }).click();
  await expect(page.getByTestId('passkey-send-confirmed-error')).toContainText('The payment may have been sent.');
  return review;
}

// A Bitcoin payment without an answer to its submit stays on Send. The Lightning balance is another one, so the page leads
// on to a Lightning payment, and Back returns to the kept payment.
test('offers a Lightning payment beside a Bitcoin payment that may have been sent', async ({ page }) => {
  const review = await openKeptPayment(page);
  const lightning = review.getByRole('button', { name: 'Pay with Lightning', exact: true });
  await expect(lightning).toBeInViewport({ ratio: 1 });
  await expect(review.getByRole('button', { name: 'Try again', exact: true })).toBeInViewport({ ratio: 1 });
  await waitForGlassRest(page);
  await expect(page).toHaveScreenshot('passkey-phone-send-kept-lightning.png', { fullPage: false });

  await lightning.click();
  await expect(page.getByRole('button', { name: 'Paste', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(review.getByRole('button', { name: 'Try again', exact: true })).toBeVisible();
});

// The camera page behind Pay with Lightning takes a Lightning destination only: the kept payment may have spent the
// wallet's coins, so a Bitcoin address is refused there with the reason, no amount step opens, and Back still returns to
// the kept payment.
test('refuses a second Bitcoin destination beside a Bitcoin payment that may have been sent', async ({ page }) => {
  const review = await openKeptPayment(page);
  await review.getByRole('button', { name: 'Pay with Lightning', exact: true }).click();
  await page.getByRole('button', { name: 'Enter', exact: true }).click();
  const entry = page.getByRole('dialog', { name: 'Enter address' });
  await entry.getByRole('textbox', { name: 'Address or invoice' }).fill(SEND_DESTINATION);
  await entry.getByRole('button', { name: 'Continue', exact: true }).click();

  const refusal = page.getByTestId('passkey-send-destination-error');
  await expect(refusal).toContainText('This destination cannot be used');
  await expect(refusal).toContainText(
    'Your last Bitcoin payment may have been sent. Go back and submit it again before you make another Bitcoin payment.',
  );
  await expect(refusal).toBeInViewport({ ratio: 1 });
  await expect(entry).toHaveCount(0);
  await expect(page.getByLabel('Amount (BTC)')).toHaveCount(0);
  await expect(page.getByTestId('passkey-send-review')).toHaveCount(0);
  // The refusal starts the camera again: the page is at rest once its finder shows.
  await expect(page.getByTestId('passkey-send-finder')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Paste', exact: true })).toBeEnabled();
  await waitForGlassRest(page);
  await expect(page).toHaveScreenshot('passkey-phone-send-kept-bitcoin-refused.png', { fullPage: false });

  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(review.getByRole('button', { name: 'Try again', exact: true })).toBeVisible();
});

test('shows the payments wallet-api still sends, or whose outcome is open, as rows of the history', async ({
  page,
}) => {
  const queued = deskOutgoing('9'.repeat(64), 'queued');
  await page.setViewportSize({ width: 390, height: 844 });
  await openDesk(page, 'unlocked', true, {
    account: { unresolvedPayment: queued, outgoing: [queued, deskOutgoing('8'.repeat(64), 'rejected')] },
  });
  await registerThroughGuidance(page);
  // There is no list of its own: each payment is a row of the history with its state.
  await expect(page.getByTestId('passkey-outgoing')).toHaveCount(0);
  const history = page.getByRole('region', { name: 'History' });
  const rows = history.getByRole('button').and(history.getByTestId('passkey-history-row'));
  // The entries are there before the list unfolds (openHistory).
  await expect(history.getByTestId('passkey-history-row')).toHaveCount(3);
  await openHistory(page);
  await expect(rows).toHaveCount(3);
  await expect(rows.nth(0)).toHaveAccessibleName(/Being sent/);
  await expect(rows.nth(1)).toHaveAccessibleName(/Payment sent, outcome open/);
  await expect(rows.nth(2)).toHaveAccessibleName(/Received Bitcoin/);
  await expect(rows.nth(0)).toBeVisible();
  await expect(rows.nth(1)).toBeVisible();
  await waitForGlassRest(page);
  await expect(page).toHaveScreenshot('passkey-home-outgoing.png', { fullPage: true });

  // A tap on a row opens the payment's transaction page with the same state.
  await rows.nth(0).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Being sent' })).toBeVisible();
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await history.getByRole('button', { name: /Payment sent, outcome open/ }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Payment sent, outcome open' })).toBeVisible();
  await expect(page.getByTestId('passkey-tx-open')).toContainText('please do not pay again');
  await expect(page.locator('main dl').first()).toContainText('Outcome open');
  await waitForGlassRest(page);
  await expect(page).toHaveScreenshot('passkey-tx-open.png', { fullPage: true });
});
