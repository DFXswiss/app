/**
 * Passkey wallet: the recipient of a payment chosen by scanning its QR code, end to end. The camera is Chromium's
 * fake capture device playing a video of a QR code (fixtures/qr-camera.ts), with the camera allowed as a visitor
 * allows it; the page gets a real MediaStream and reads the code from its frames itself.
 *
 * The browser has no BarcodeDetector here, as Safari, Firefox and Chrome on Windows and Linux have none, so the
 * page reads the frames with its own QR decoder (jsQR). Before that decoder, such a browser showed "QR scanning is not
 * available in this browser." and could not scan at all.
 *
 * Owns no route: the /wallet routes are claimed by auth.spec.ts (registry/auth-account.ts).
 *
 * What the test plants: the funding payment to the wallet's receive address (fixtures/regtest.ts), as in
 * passkey-wallet.spec.ts. The outcome is checked on the screen first (the scanned address on the amount page, then
 * Payment sent), then where it lands: wallet-api's outbox with the scanned address as destination,
 * and the node's mempool.
 *
 * Declared only for the test switch set: a build of another set refuses the loc app's regtest chain on Send, as a hosted
 * build does (CONTRIBUTING.md, "The switch set of a run"); passkey-wallet.spec.ts proves that.
 */

import { expect, test } from './fixtures';
import { runSwitchSet } from './fixtures/feature-switches';
import { fakeCameraArgs, writeQrVideo } from './fixtures/qr-camera';
import {
  chooseDeskAction,
  backToDesk,
  glassOn,
  installPrfAuthenticator,
  openReceiveAddress,
  openWallet,
  registerWallet,
  reloadUntilShown,
  sendAmountStep,
  sendContinue,
} from './fixtures/passkey-wallet';
import { blockCount, mempoolTxids, mineBlocks, payTo } from './fixtures/regtest';
import {
  outgoingTransactions,
  resetPriceSeries,
  setPriceMockMode,
  setWalletApiReachable,
  waitFor,
  waitForAccountSynced,
  waitForChainTip,
  walletAccountOfCredential,
} from './fixtures/wallet-api';

// A regtest address outside every wallet of the stack: the QR code the camera shows. Chromium reads the video when
// it starts, so the file exists before the browser of this file launches.
const SCANNED = 'bcrt1qcdwpjvltgm5c30ufaut48hkf6d7l3l6rhesv9p';
const CAMERA = writeQrVideo('passkey-send-scan', SCANNED);

test.use({ launchOptions: { args: fakeCameraArgs(CAMERA) } });

/** Declares a case that pays on the regtest chain where the build serves it; elsewhere none. */
const it: (title: string, body: Parameters<typeof test>[2]) => void =
  runSwitchSet() === 'test' ? test : () => undefined;

test.describe('Passkey wallet: send to a scanned QR code', () => {
  test.beforeEach(async ({ page }) => {
    await setWalletApiReachable(true);
    await setPriceMockMode('ok');
    await resetPriceSeries();
    // Safari, Firefox and Chrome on Windows and Linux have no BarcodeDetector; this browser behaves as they do.
    await page.addInitScript(() => {
      Reflect.deleteProperty(globalThis, 'BarcodeDetector');
    });
  });

  it('a browser without BarcodeDetector scans the recipient and the payment goes to it', async ({ page }) => {
    test.setTimeout(300_000);
    const device = await installPrfAuthenticator(page);
    await openWallet(page);
    await registerWallet(page, 'E2E scan wallet');
    const address = await openReceiveAddress(page);
    await backToDesk(page, 'Receive');
    await payTo(address, 100_000);
    await mineBlocks(1);
    await waitForChainTip(await blockCount());
    // 100 000 sats at 72 514.31 CHF/BTC.
    await reloadUntilShown(page, page.getByRole('button', { name: /^Total balance 72 \.51 CHF/ }));
    const account = await walletAccountOfCredential(await device.onlyCredentialId());
    await waitForAccountSynced(account!.wallet_account_id);

    await chooseDeskAction(page, 'Send');
    // The camera reads the code on its own: no button, no typing. Before the reader of this page, this browser showed
    // "QR scanning is not available in this browser." and never reached the amount page this way.
    const amount = sendAmountStep(page);
    await expect(amount).toBeVisible({ timeout: 30_000 });
    // The amount page shows the address shortened in the middle.
    if (glassOn()) await expect(amount.getByTestId('passkey-send-recipient')).toHaveAccessibleName(SCANNED);
    else await expect(amount.getByText(`${SCANNED.slice(0, 10)}…${SCANNED.slice(-8)}`, { exact: true })).toBeVisible();
    await expect(page.getByTestId('passkey-send-scan')).toHaveCount(0);

    await amount.getByLabel('Amount (BTC)').fill('0.00012');
    await sendContinue(amount).click();
    const review = page.getByTestId('passkey-send-review');
    await expect(page.getByRole('heading', { level: 1, name: 'Check the payment' })).toBeVisible({ timeout: 30_000 });
    await expect(review.getByText('0.00012 BTC', { exact: true })).toBeVisible();
    await review.getByRole('button', { name: 'Confirm and send' }).click();
    await expect(page.getByTestId('passkey-send-done').getByRole('status')).toHaveText('Payment sent', {
      timeout: 60_000,
    });

    // wallet-api's outbox holds the payment to the scanned address, and the node has it.
    const [sent] = await waitFor(
      'the payment to the scanned address to be broadcast',
      () => outgoingTransactions(account!.wallet_account_id),
      (rows) => rows[0]?.status === 'broadcast',
    );
    expect(sent).toMatchObject({ amount: '12000', destination: SCANNED });
    expect(await mempoolTxids()).toContain(sent.txid);
  });
});
