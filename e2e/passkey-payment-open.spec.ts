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
import { deskAccountAnswer, deskOutgoing } from './helpers/passkey-wallet';

// A sent payment whose outcome is open. The Bitcoin network refused wallet-api's last attempt to send it: its row in the
// account answer is rejected. An attempt before it may have reached the network, also when wallet-api got no answer and
// `broadcastAt` is null, so the payment can still be confirmed. The page says so and offers no new payment. Desktop and
// phone; wallet-api's answers are fixtures and prove no real payment. The same state of an imported wallet is in
// passkey-imports.spec.ts, that of a sale in wallet-sell-flow.spec.ts.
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
