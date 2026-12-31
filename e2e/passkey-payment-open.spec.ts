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
import { deskAccountAnswer, deskOutgoing, openDesk, registerThroughGuidance } from './helpers/passkey-wallet';

// A sent payment whose outcome is open. The Bitcoin network refused wallet-api's last attempt to send it: its row in the
// account answer is rejected. An attempt before it may have reached the network, also when wallet-api got no answer and
// `broadcastAt` is null, so the payment can still be confirmed. The page after the send, the history and the
// transaction page say so in the same words, and the first offers no new payment. Desktop and phone; wallet-api's
// answers are fixtures and prove no real payment. The same state of an imported wallet is in passkey-imports.spec.ts,
// that of a sale in wallet-sell-flow.spec.ts.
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
  const preview = history.getByRole('button').and(history.getByTestId('passkey-history-row'));
  await expect(preview).toHaveCount(2);
  await expect(preview.nth(0)).toHaveAccessibleName(/Being sent/);
  await expect(preview.nth(1)).toHaveAccessibleName(/Payment sent, outcome open/);
  await expect(preview.nth(0)).toBeVisible();
  await expect(preview.nth(1)).toBeVisible();
  await expect(history.getByText('Received Bitcoin', { exact: true })).toHaveCount(0);
  await waitForGlassRest(page);
  await expect(page).toHaveScreenshot('passkey-home-outgoing.png', { fullPage: true });
  await history.getByRole('button', { name: 'Show all', exact: true }).click();
  await expect(preview).toHaveCount(3);
  await expect(history.getByText('Received Bitcoin', { exact: true })).toHaveClass('sr-only');
  await expect(preview.nth(2)).toHaveAccessibleName(/Received Bitcoin/);

  // A tap on a row opens the payment's transaction page with the same state.
  await preview.nth(0).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Being sent' })).toBeVisible();
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await history.getByRole('button', { name: /Payment sent, outcome open/ }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Payment sent, outcome open' })).toBeVisible();
  await expect(page.getByTestId('passkey-tx-open')).toContainText('please do not pay again');
  await expect(page.locator('main dl').first()).toContainText('Outcome open');
  await waitForGlassRest(page);
  await expect(page).toHaveScreenshot('passkey-tx-open.png', { fullPage: true });
});
