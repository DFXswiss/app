/**
 * The device's own limit of the fee of a cancellation (SEC-276), against the real wallet-api (switch
 * `walletBitcoinCancel` of the app, src/config/features/; wallet-api's features `bitcoinCancel` and `customFeeRate`, on in
 * its `dev` environment). wallet-api builds the replacement of an unconfirmed payment and its fee; before the review
 * shows it, the device checks that fee (passkey-send-review.ts, checkCancelFee) against the higher of two limits: the
 * fast limit (what a payment over the same inputs with one more output paid at the current Fast rate, plus 1 sat/vB of
 * the replacement's own size) and the replacement limit of the payment it replaces (that payment's fee plus the
 * incremental relay fee for the replacement's size, or above that payment's own rate, plus 1 sat/vB of margin). When
 * wallet-api sends the signed payment with the prepared cancellation (`originalTransaction`, DFXswiss/wallet-api#173),
 * the device proves that payment's fee from it and the review shows it as "Network fee paid so far"; without it the
 * replacement limit uses wallet-api's `originalFee`, and the row is not shown.
 *
 * Every case runs once with a PRF passkey and once with a passkey without PRF, a password account (CONTRIBUTING.md,
 * "Password wallets are equal to PRF wallets"): the check needs no key and no login state, so both accounts get it alike.
 * - A payment sent at the preselected rate (Fast, or Normal while the switch `walletUltraFee` is off) is
 *   cancelled: the review shows the refund, the new fee and, when proven, the fee paid so far (the payment's fee in wallet-api's outbox); the replacement goes out.
 * - A payment sent at the highest Custom rate wallet-api allows (five times Fast, at least 10 sat/vB) is cancelled too:
 *   its replacement pays more than that rate, far above Fast, and stays inside the replacement limit. With the switch
 *   `walletUltraFee` on, the review asks for an explicit confirmation of such a high fee, which the visitor gives.
 *
 * The cases run on the isolated loc build of the app (compose.yml frontend-locdev) on http://localhost:3005 against wallet-api of DEV's profile (wallet-api-locdev) behind front-api-locdev
 * (compose.yml, "The isolated loc build on DEV's wallet-api profile"), as passkey-cancel.spec.ts does. They are a file of their own so that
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
import { followSwitch } from './fixtures/follow-switch';
import { allowHostedNames, ensureLocalBuildPage, HOSTED_RESOLVER_ARGS, openWalletAt } from './fixtures/hosted-wallet';
import {
  backToDesk,
  expectDesk,
  installPrfAuthenticator,
  openHistory,
  openReceiveAddress,
  openSendAmount,
  registerPasswordWallet,
  registerWallet,
  reloadUntilShown,
  sendContinue,
} from './fixtures/passkey-wallet';
import { cancelOn, customFeeOn, fillAmount, OUTGOING_ROUTES } from './fixtures/passkey-send-flow';
import { passwordWalletOn } from './fixtures/password-wallet';
import { recordRequests } from './fixtures/switch-off';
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

/** The wallet-api of DEV's profile behind the isolated loc build: the environment of the harness with `bitcoinCancel` and `customFeeRate` on. */
const ENV = 'locdev';

type Outbox = { txid: string; status: string; replaces_txid: string | null; fee: string };

const outbox = (accountId: string) =>
  walletDb<Outbox>(
    `SELECT txid, status, replaces_txid, fee::text FROM btc_outgoing_transaction
     WHERE wallet_account_id = $1 ORDER BY created_at`,
    [accountId],
    ENV,
  );

type Account = 'prf' | 'password';

/** The line of a fee option that names its rate ("2.5 sat/vB"), below the option's name. */
function rateLine(option: Locator): Locator {
  return option.locator('small');
}

/**
 * The rate of such a line in sat/vB, or NaN for any other text. Rates are multiples of 0.1 sat/vB (feeRateText of
 * passkey-transfer.tsx), so Fast may be 1.5.
 */
function rateOf(line: string): number {
  return Number(/^(\d+(?:\.\d+)?) sat\/vB$/.exec(line.trim())?.[1]);
}

/**
 * A funded wallet of the given kind on the isolated loc build that sent 15 000 sats, unconfirmed, at the preselected rate or at the highest
 * Custom rate wallet-api allows: its account and the payment's txid. The switches of the case are followed here: the
 * password wallet (passwordWalletOn), the unit of the amount (fillAmount), the Custom rate (customFeeOn) and Cancel
 * payment (cancelOn). While one the case needs is off, its helper proves that position and the result is undefined, so
 * the case ends there.
 */
async function walletWithUnconfirmedPayment(
  page: Page,
  kind: Account,
  rate: 'normal' | 'highest-custom',
): Promise<{ accountId: string; txid: string } | undefined> {
  if (kind === 'password' && !(await passwordWalletOn(page))) return undefined;
  const outgoingRequests = recordRequests(page, OUTGOING_ROUTES);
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

  const amount = await openSendAmount(page, await receiverAddress(), ENV);
  await fillAmount(amount, 15_000);
  await sendContinue(amount).click();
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
    if (!(await customFeeOn(review, accountId))) return undefined;
    // wallet-api's narrow bound of a Custom rate: 0.1 sat/vB to five times Fast, at least 10; with its feature
    // nextBlockFee on the bound is 1000, so this rate lies inside the bounds either way.
    const fastOption = review.getByRole('button', { name: /^Fast/ });
    const fastText = (await rateLine(fastOption).textContent()) ?? '';
    const fast = rateOf(fastText);
    expect(Number.isFinite(fast) && fast > 0, `Fast: ${fastText}`).toBe(true);
    const max = Math.min(1000, Math.max(10, Math.round(5 * fast * 10) / 10));
    expect(max, 'the highest Custom rate lies far above Fast').toBeGreaterThanOrEqual(2 * fast);
    await review.getByRole('button', { name: 'Custom', exact: true }).click();
    await review.getByLabel('Fee rate (sat/vB)').fill(String(max));
    await review.getByRole('button', { name: 'Apply' }).click();
    await expect(review.getByRole('button', { name: /^Custom/ })).toContainText(`${max} sat/vB`, { timeout: 30_000 });
    // Apply prepares the payment again at that rate while the review of the earlier rate stays on the screen, with the
    // fee choice disabled until the new review has arrived (refreshingReview of passkey-transfer.tsx). The warning
    // below belongs to the new review: a confirmation given before it arrives is one of the earlier review, and the
    // warning opens again.
    await expect(fastOption).toBeEnabled({ timeout: 60_000 });
    // A payment at a custom rate this high asks for an explicit confirmation of its fee (switch walletUltraFee,
    // highFeeReasons of passkey-transfer.tsx): a rate above max(10, twice the highest rate offered, Ultra or else Fast),
    // or a fee above a tenth of the amount. Confirm and send stays disabled until the visitor confirms it.
    const ultra = review.getByRole('button', { name: /^Ultra/ });
    const ultraRate = (await ultra.count()) > 0 ? rateOf((await rateLine(ultra).textContent()) ?? '') : undefined;
    const offered = Math.max(fast, ultraRate !== undefined && Number.isFinite(ultraRate) ? ultraRate : 0);
    const highFee = page.getByTestId('passkey-send-high-fee');
    // While the switch is off nothing warns of a high fee: the review above has arrived, so it would show by now.
    if (!followSwitch('walletUltraFee')) await expect(highFee).toHaveCount(0);
    else if (max > Math.max(10, 2 * offered)) await expect(highFee).toBeVisible();
    if (await highFee.isVisible()) {
      await expect(confirm).toBeDisabled();
      await highFee.getByRole('checkbox', { name: 'I have checked the network fee and want to pay it.' }).check();
    }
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
  if (!(await cancelOn(page, outgoingRequests))) return undefined;
  return { accountId, txid: sent.txid };
}

/**
 * The payment's row in the history, which names wallet-api's status (there is no list of outgoing payments of its own),
 * as passkey-cancel.spec.ts finds it.
 */
function paymentRow(
  page: Page,
  status: string | RegExp = /Being sent|Sent, waiting for confirmation|Cancelling…/,
): Locator {
  return page.getByRole('region', { name: 'History' }).getByRole('button').filter({ hasText: status });
}

/**
 * From the payment's page back to the home screen and in again through its history row, which reads wallet-api's
 * answer again.
 */
async function reopenPayment(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await expectDesk(page);
  await openHistory(page);
  const row = paymentRow(page).first();
  await expect(row).toBeVisible({ timeout: 30_000 });
  await row.click();
}

/** Sats as the wallet shows them in BTC (formatBtc): eight decimals at most, without trailing zeros. */
function btc(sats: string): string {
  const digits = sats.padStart(9, '0');
  const fraction = digits.slice(-8).replace(/0+$/, '');
  return `${digits.slice(0, -8)}${fraction ? `.${fraction}` : ''} BTC`;
}

/** wallet-api's answer to the prepare of a cancellation (POST …/outgoing/<txid>/cancel), as the device received it. */
function cancelPrepareAnswer(page: Page): Promise<Record<string, unknown>> {
  return page
    .waitForResponse(
      (response) =>
        response.request().method() === 'POST' &&
        /\/outgoing\/[0-9a-f]{64}\/cancel$/.test(new URL(response.url()).pathname),
      { timeout: 90_000 },
    )
    .then((response) => response.json() as Promise<Record<string, unknown>>);
}

/**
 * Opens the payment's transaction page from its history row and taps Cancel payment, as a visitor does, once
 * wallet-api says the payment can be cancelled. Returns the cancel card, which then prepares the cancellation.
 */
async function startCancel(page: Page): Promise<Locator> {
  const row = paymentRow(page, 'Sent, waiting for confirmation').first();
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
    for (const rate of ['normal', 'highest-custom'] as const) {
      test(`a payment sent at ${rate === 'normal' ? 'the preselected rate' : 'the highest Custom rate'} is cancelled inside the limit (${kind} account)`, async ({
        page,
      }) => {
        test.setTimeout(360_000);
        const sent = await walletWithUnconfirmedPayment(page, kind, rate);
        if (!sent) return;
        const { accountId, txid } = sent;
        const answer = cancelPrepareAnswer(page);
        const card = await startCancel(page);
        const prepare = await answer;
        await expect(card.getByText('New network fee', { exact: true })).toBeVisible({ timeout: 30_000 });
        await expect(card.getByText('Refund to your wallet', { exact: true })).toBeVisible();
        // A payment far above Fast is not refused: the replacement limit starts from the fee it paid.
        await expect(card.getByRole('alert')).toHaveCount(0);
        const [payment] = await outbox(accountId);
        const paid = card.getByText('Network fee paid so far', { exact: true });
        if (typeof prepare.originalTransaction === 'string') {
          // wallet-api sent the signed payment: the device proved its fee, which is the one in wallet-api's outbox.
          await expect(card.getByRole('definition')).toHaveCount(3);
          await expect(paid.locator('xpath=following-sibling::dd')).toHaveText(btc(payment.fee));
        } else {
          // Without it nothing about the payment is proven, and its fee is not shown.
          await expect(card.getByRole('definition')).toHaveCount(2);
          await expect(paid).toHaveCount(0);
        }

        await card.getByRole('button', { name: 'Cancel payment' }).click();
        await expect(page.getByText('The cancellation was sent. Its status is shown on this page.')).toBeVisible({
          timeout: 60_000,
        });
        const [, replacement] = await waitFor(
          'the replacement to be broadcast',
          () => outbox(accountId),
          (rows) => rows[1]?.replaces_txid === txid && rows[1]?.status === 'broadcast',
        );
        // The replacement pays more than the payment, as the replacement rules ask.
        expect(BigInt(replacement.fee)).toBeGreaterThan(BigInt(payment.fee));
        const mempool = await mempoolTxids();
        expect(mempool).toContain(replacement.txid);
        expect(mempool).not.toContain(txid);
      });
    }
  }
});
