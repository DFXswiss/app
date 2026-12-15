/**
 * The device's own limit of the fee of a cancellation (SEC-276), against the real wallet-api (switch
 * `walletBitcoinCancel` of the app, on in test.json; wallet-api's features `bitcoinCancel` and `customFeeRate`, on in
 * its `dev` environment). wallet-api builds the replacement of an unconfirmed payment and its fee; before the review
 * shows it, the device checks that fee against the current Fast rate of wallet-api's fee answer
 * (passkey-send-review.ts, checkCancelFee): at most what a payment over the same inputs with one more output paid at
 * Fast, plus 1 sat/vB of the replacement's own size. The review shows the refund and the new fee, and no longer the fee
 * of the cancelled payment, which wallet-api reports and nothing on the device proves.
 *
 * - A payment sent at Normal is cancelled: the review shows two rows, the replacement goes out. Once with a PRF passkey
 *   and once with a passkey without PRF, a password account (CONTRIBUTING.md, "Password wallets are equal to PRF
 *   wallets"): the check needs no key and no login state, so both accounts get it alike.
 * - A payment sent at the highest Custom rate wallet-api allows (five times Fast, at least 10 sat/vB): its replacement
 *   has to pay more than that rate, far above Fast, so the device refuses it with the send flow's text, shows no
 *   review, and wallet-api's outbox holds no replacement; the payment stays in the mempool.
 *
 * The cases run on the DEV build of the app on http://localhost:3003 against wallet-api in DEV behind front-api-dev
 * (compose.yml, "The hosted relying parties"), as passkey-cancel.spec.ts does. They are a file of their own so that
 * they do not touch the cancel and fiat value specs of other open pull requests.
 *
 * Owns no route: the /wallet routes are claimed by auth.spec.ts (registry/auth-account.ts).
 *
 * What the tests plant: a payment from the funding wallet of the regtest chain to the wallet's receive address, and the
 * block that confirms it. Outcomes are checked on the screen first, then in wallet-api's outbox
 * (`btc_outgoing_transaction`) and the mempool.
 */

import type { Locator, Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { allowHostedNames, ensureLocalBuildPage, HOSTED_RESOLVER_ARGS, openWalletAt } from './fixtures/hosted-wallet';
import {
  backToDesk,
  expectDesk,
  installPrfAuthenticator,
  openReceiveAddress,
  openSendAmount,
  registerPasswordWallet,
  registerWallet,
  reloadUntilShown,
} from './fixtures/passkey-wallet';
import { blockCount, mempoolTxids, mineBlocks, payTo, receiverAddress } from './fixtures/regtest';
import {
  setWalletApiReachable,
  waitFor,
  waitForAccountSynced,
  waitForChainTip,
  walletAccountOfCredential,
  walletDb,
} from './fixtures/wallet-api';

test.use({ launchOptions: { args: [...HOSTED_RESOLVER_ARGS] } });

/** The wallet-api of the DEV build: the environment of the harness with `bitcoinCancel` and `customFeeRate` on. */
const ENV = 'dev';
const FEE_REFUSED = 'The network fee rate of this payment is above the current fast rate.';

type Outbox = { txid: string; status: string; replaces_txid: string | null; fee: string };

const outbox = (accountId: string) =>
  walletDb<Outbox>(
    `SELECT txid, status, replaces_txid, fee::text FROM btc_outgoing_transaction
     WHERE wallet_account_id = $1 ORDER BY created_at`,
    [accountId],
    ENV,
  );

type Account = 'prf' | 'password';

/**
 * A funded wallet of the given kind on the DEV build that sent 15 000 sats, unconfirmed, at Normal or at the highest
 * Custom rate wallet-api allows: its account and the payment's txid.
 */
async function walletWithUnconfirmedPayment(
  page: Page,
  kind: Account,
  rate: 'normal' | 'highest-custom',
): Promise<{ accountId: string; txid: string }> {
  await allowHostedNames(page);
  const device = await installPrfAuthenticator(page, { prf: kind === 'prf' });
  await openWalletAt(page, await ensureLocalBuildPage(ENV));
  if (kind === 'prf') await registerWallet(page, 'E2E cancel fee limit');
  else await registerPasswordWallet(page, 'E2E cancel fee limit password', 'correct horse battery staple 42');
  const address = await openReceiveAddress(page);
  await backToDesk(page, 'Receive');
  await payTo(address, 200_000);
  await mineBlocks(1);
  await waitForChainTip(await blockCount(), 60_000, ENV);
  const account = await waitFor(
    'wallet-api in DEV to store the passkey',
    async () => walletAccountOfCredential(await device.onlyCredentialId(), ENV),
    (row) => row !== undefined,
  );
  const accountId = account!.wallet_account_id;
  await waitForAccountSynced(accountId, 90_000, ENV);

  const amount = await openSendAmount(page, await receiverAddress());
  await amount.getByLabel('Amount (BTC)').fill('0.00015');
  await amount.getByRole('button', { name: 'Continue', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Check the payment' })).toBeVisible({ timeout: 30_000 });
  const review = page.getByTestId('passkey-send-review');
  const confirm = review.getByRole('button', { name: 'Confirm and send' });
  const notice = page.getByTestId('passkey-send-review-error');
  // Until the sync service has read the addresses Send asked about, prepare answers AccountSyncPending; the visitor
  // tries again, the test a bounded number of times.
  for (let attempt = 0; ; attempt += 1) {
    await expect(confirm.or(notice)).toBeVisible({ timeout: 30_000 });
    if (await confirm.isVisible()) break;
    await expect(notice).toContainText('still being synchronised');
    expect(attempt, 'prepare still refused after the account was synced').toBeLessThan(5);
    await waitForAccountSynced(accountId, 90_000, ENV);
    await page.getByRole('button', { name: 'Try again' }).click();
  }
  if (rate === 'highest-custom') {
    // wallet-api's bounds of a Custom rate: 1 sat/vB to five times Fast, at least 10.
    const fastText = (await review.getByRole('button', { name: /^Fast/ }).textContent()) ?? '';
    const fast = Number(/(\d+) sat\/vB/.exec(fastText)?.[1]);
    expect(Number.isInteger(fast) && fast > 0, `Fast: ${fastText}`).toBe(true);
    const max = Math.min(1000, Math.max(10, 5 * fast));
    expect(max, 'the highest Custom rate lies far above Fast').toBeGreaterThanOrEqual(2 * fast);
    await review.getByRole('button', { name: 'Custom', exact: true }).click();
    await review.getByLabel('Fee rate (sat/vB)').fill(String(max));
    await review.getByRole('button', { name: 'Apply' }).click();
    await expect(review.getByRole('button', { name: /^Custom/ })).toContainText(`${max} sat/vB`, { timeout: 30_000 });
    await expect(confirm).toBeEnabled();
  }
  await confirm.click();
  const done = page.getByTestId('passkey-send-done');
  await expect(done.getByRole('status')).toHaveText('Payment sent', { timeout: 60_000 });
  const [sent] = await waitFor(
    'the payment to be broadcast',
    () => outbox(accountId),
    (rows) => rows[0]?.status === 'broadcast',
  );
  expect(await mempoolTxids()).toContain(sent.txid);
  await done.getByRole('button', { name: 'Done' }).click();
  await expectDesk(page);
  return { accountId, txid: sent.txid };
}

/**
 * From the payment's page back to the home screen and in again through its row of Outgoing payments, which reads
 * wallet-api's answer again.
 */
async function reopenPayment(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await expectDesk(page);
  const row = page.getByTestId('passkey-outgoing').getByRole('listitem').first().getByRole('button').first();
  await expect(row).toBeVisible({ timeout: 30_000 });
  await row.click();
}

/**
 * Opens the payment's Bitcoin page from Outgoing payments and taps Cancel payment, as a visitor does, once wallet-api
 * says the payment can be cancelled. Returns the cancel card, which then prepares the cancellation.
 */
async function startCancel(page: Page): Promise<Locator> {
  const row = page
    .getByTestId('passkey-outgoing')
    .getByRole('button')
    .filter({ hasText: 'Sent, waiting for confirmation' });
  await reloadUntilShown(page, row);
  await row.click();
  const cancel = page.getByRole('button', { name: 'Cancel payment' });
  await expect(async () => {
    try {
      await expect(cancel).toBeVisible({ timeout: 10_000 });
    } catch (error) {
      await reopenPayment(page);
      throw error;
    }
  }).toPass({ timeout: 90_000 });
  await cancel.click();
  return page.getByTestId('passkey-cancel-payment');
}

test.describe('Passkey wallet: the device limits the fee of a cancellation', () => {
  test.beforeEach(async () => {
    await setWalletApiReachable(true, ENV);
  });

  for (const kind of ['prf', 'password'] as const) {
    test(`a payment sent at Normal is cancelled with a fee inside the limit, without the old fee row (${kind} account)`, async ({
      page,
    }) => {
      test.setTimeout(360_000);
      const { accountId, txid } = await walletWithUnconfirmedPayment(page, kind, 'normal');
      const card = await startCancel(page);
      await expect(card.getByText('New network fee', { exact: true })).toBeVisible({ timeout: 30_000 });
      await expect(card.getByText('Refund to your wallet', { exact: true })).toBeVisible();
      // Two rows: the refund and the new fee; the fee of the cancelled payment is not shown.
      await expect(card.getByRole('definition')).toHaveCount(2);
      await expect(card.getByText('Network fee paid so far')).toHaveCount(0);
      await expect(card.getByRole('alert')).toHaveCount(0);

      await card.getByRole('button', { name: 'Cancel payment' }).click();
      await expect(page.getByText('The cancellation was sent. Its status is shown on this page.')).toBeVisible({
        timeout: 60_000,
      });
      const [, replacement] = await waitFor(
        'the replacement to be broadcast',
        () => outbox(accountId),
        (rows) => rows[1]?.replaces_txid === txid && rows[1]?.status === 'broadcast',
      );
      const mempool = await mempoolTxids();
      expect(mempool).toContain(replacement.txid);
      expect(mempool).not.toContain(txid);
    });
  }

  test('a replacement that has to pay far above Fast is refused on the device and nothing is sent', async ({
    page,
  }) => {
    test.setTimeout(360_000);
    const { accountId, txid } = await walletWithUnconfirmedPayment(page, 'prf', 'highest-custom');
    const card = await startCancel(page);
    await expect(card.getByRole('alert')).toHaveText(FEE_REFUSED, { timeout: 30_000 });
    // No review: nothing to confirm, no fee shown, and no Try again.
    await expect(card.getByText('New network fee', { exact: true })).toHaveCount(0);
    await expect(card.getByRole('button', { name: 'Cancel payment' })).toHaveCount(0);
    await expect(card.getByRole('button', { name: 'Try again' })).toHaveCount(0);
    // wallet-api queued no replacement; the payment is still waiting in the mempool.
    expect((await outbox(accountId)).filter((row) => row.replaces_txid === txid)).toEqual([]);
    expect(await mempoolTxids()).toContain(txid);
    await card.getByRole('button', { name: 'Close' }).click();
    await expect(card).toHaveCount(0);
  });
});
