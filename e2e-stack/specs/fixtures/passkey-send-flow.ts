import { expect, type Locator, type Page } from '@playwright/test';
import { allowHostedNames, ensureLocalBuildPage, openWalletAt } from './hosted-wallet';
import {
  backToDesk,
  expectDesk,
  installPrfAuthenticator,
  openReceiveAddress,
  openSendAmount,
  registerWallet,
  reloadUntilShown,
  type VirtualPasskeyDevice,
} from './passkey-wallet';
import { blockCount, mineBlocks, payTo } from './regtest';
import {
  REGTEST,
  waitFor,
  waitForAccountSynced,
  waitForChainTip,
  walletAccountOfCredential,
  walletDb,
} from './wallet-api';

/**
 * The send flow of the passkey wallet on the DEV build (http://localhost:3003) against wallet-api in DEV, the one
 * wallet-api of the harness with `fiatValues`, `customFeeRate`, `bitcoinCancel` and `passwordWallet` on: a funded wallet
 * of a PRF account or of a password account (a passkey without PRF), the review of a payment, and the rows wallet-api
 * keeps of prepared and sent payments, and the way to Cancel payment. Used by passkey-btc-amount.spec.ts,
 * passkey-fiat-values-cases.spec.ts, passkey-custom-fee-cases.spec.ts and passkey-cancel-cases.spec.ts.
 *
 * What the helpers plant: a payment from the funding wallet of the regtest chain to the wallet's receive address and the
 * block that confirms it. Everything else runs through the screen.
 */

/** The wallet-api of the DEV build. */
export const ENV = 'dev';

/** The password of the password accounts of these specs. Regtest play money, not a credential. */
export const WALLET_PASSWORD = 'e2e send flow password 7';

export type FeeRates = { fast: number; normal: number };

/**
 * The rates of Fast and Normal as «Check the payment» shows them (test.json has walletUltraFee on: Fast is preselected,
 * there is no Slow, and Ultra shows only while wallet-api sends its next-block rate). They are wallet-api's: its
 * fallback rates while the regtest node has no fee estimates, and the node's estimates once enough blocks with payments
 * were mined. No case assumes either.
 */
export async function reviewRates(review: Locator): Promise<FeeRates> {
  const group = review.getByRole('group', { name: 'Network fee' });
  const rate = async (label: string) => {
    const text = (await group.getByRole('button', { name: new RegExp(`^${label}`) }).textContent()) ?? '';
    const value = Number(/(\d+(?:\.\d+)?) sat\/vB/.exec(text)?.[1]);
    expect(Number.isFinite(value) && value > 0, `${label}: ${text}`).toBe(true);
    return value;
  };
  return { fast: await rate('Fast'), normal: await rate('Normal') };
}

/**
 * wallet-api's bounds of a custom rate as the open Custom field names them ("1 to 15 sat/vB"), before anything is
 * typed. wallet-api derives them from its rates (five times Fast, at least 10, at most 1000; 1000 while its feature
 * nextBlockFee is on); the cases read them from the screen instead of assuming either rule.
 */
export async function customBounds(review: Locator): Promise<{ min: number; max: number; text: string }> {
  const hint = review.getByText(/^\d+(?:\.\d)? to \d+(?:\.\d)? sat\/vB$/);
  await expect(hint, 'wallet-api in DEV names the bounds of a custom fee rate').toBeVisible({ timeout: 10_000 });
  const text = ((await hint.textContent()) ?? '').trim();
  const [min, max] = (text.match(/\d+(?:\.\d)?/g) ?? []).map(Number);
  expect(Number.isFinite(min) && Number.isFinite(max) && max > min, `bounds ${text}`).toBe(true);
  return { min, max, text };
}

/**
 * Taps the unit chip of the amount step until the amount field is the one labelled `label` (for example
 * 'Amount (BTC)', 'Amount (sats)', 'Betrag (BTC)'). With walletFiatAmount (test.json) the chip goes BTC, sats, then the
 * display currencies wallet-api has a price for, then BTC again; a switch keeps the sats the text names.
 */
export async function switchAmountUnit(step: Locator, label: string): Promise<Locator> {
  const field = step.getByLabel(label, { exact: true });
  for (let tap = 0; tap < 8 && (await field.count()) === 0; tap += 1) {
    await step.locator('button.passkey-amount-unit').click();
  }
  await expect(field).toBeVisible();
  return field;
}

/** The prices of the price mock (images/price-mock/server.mjs) in hundredths, per BTC. */
export const CENTS_PER_BTC = { chf: 7_251_431n, eur: 7_781_020n, usd: 9_023_350n } as const;

export type Fiat = keyof typeof CENTS_PER_BTC;

/** The value of `sats` in `currency` as wallet-api writes it: 2 decimals, rounded half-up ("10.88"). */
export function fiatOf(sats: number | bigint, currency: Fiat = 'chf'): string {
  const cents = (BigInt(sats) * CENTS_PER_BTC[currency] + 50_000_000n) / 100_000_000n;
  return `${cents / 100n}.${String(cents % 100n).padStart(2, '0')}`;
}

/** A decimal value of wallet-api as the app shows it in English: grouped thousands, 2 decimals ("1,234.50"). */
export function englishMoney(value: string): string {
  return new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Number(value));
}

export type FundedWallet = {
  accountId: string;
  device: VirtualPasskeyDevice;
  origin: string;
};

export type AccountKind = 'prf' | 'password';

/**
 * Creates a wallet on the DEV build as a visitor does: with a PRF passkey (`prf`), or with a passkey without PRF, which
 * asks for a password and keeps the wallet unlocked on this device (`password`).
 */
export async function createWallet(
  page: Page,
  name: string,
  kind: AccountKind = 'prf',
): Promise<{ accountId: string; device: VirtualPasskeyDevice; origin: string }> {
  await allowHostedNames(page);
  const device = await installPrfAuthenticator(page, { prf: kind === 'prf' });
  const origin = await ensureLocalBuildPage(ENV);
  await openWalletAt(page, origin);
  if (kind === 'prf') {
    await registerWallet(page, name);
  } else {
    await page.getByRole('button', { name: 'Log in' }).click();
    await expect(page.getByText('Do you already have a DFX wallet?')).toBeVisible({ timeout: 30_000 });
    await page.getByRole('button', { name: 'Create a new wallet' }).click();
    await page.getByLabel('Wallet name').fill(name);
    await page.getByRole('button', { name: 'Create wallet' }).click();
    await expect(page.getByRole('heading', { name: 'Set your wallet password' })).toBeVisible({ timeout: 30_000 });
    await page.getByLabel('Password', { exact: true }).fill(WALLET_PASSWORD);
    await page.getByLabel('Confirm password').fill(WALLET_PASSWORD);
    await page.getByRole('button', { name: 'Set password' }).click();
    await expectDesk(page);
  }
  const credentialId = await device.onlyCredentialId();
  const account = await waitFor(
    'wallet-api in DEV to store the passkey',
    () => walletAccountOfCredential(credentialId, ENV),
    (row) => row !== undefined,
  );
  const accountId = account!.wallet_account_id;
  const [seed] = await walletDb<{ seed_protection: string }>(
    `SELECT seed_protection FROM wallet_account WHERE id = $1`,
    [accountId],
    ENV,
  );
  expect(seed.seed_protection, 'how wallet-api keeps the seed of this account').toBe(kind);
  return { accountId, device, origin };
}

/**
 * Pays `sats` (one output each) from the funding wallet to the wallet's receive address, mines a block, waits until
 * wallet-api in DEV has read it and the desk shows the balance (`balance`, the accessible name of the total balance
 * button, for example /^Total balance 145 \.03 CHF/), and until every address the desk asked about is synced.
 */
export async function fund(page: Page, accountId: string, sats: number[], balance: RegExp): Promise<void> {
  const address = await openReceiveAddress(page);
  await backToDesk(page, 'Receive');
  for (const amount of sats) await payTo(address, amount);
  await mineBlocks(1);
  await waitForChainTip(await blockCount(), 60_000, ENV);
  await reloadUntilShown(page, page.getByRole('button', { name: balance }), 180_000);
  await waitForAccountSynced(accountId, 90_000, ENV);
}

/** A new wallet of `kind` with 200 000 sats on the desk (145.03 CHF at the mock price). */
export async function fundedWallet(page: Page, name: string, kind: AccountKind = 'prf'): Promise<FundedWallet> {
  const wallet = await createWallet(page, name, kind);
  await fund(page, wallet.accountId, [200_000], /^Total balance 145 \.03 CHF/);
  return wallet;
}

/**
 * Waits on «Check the payment» until wallet-api prepared the payment: until the sync service has read the addresses
 * Send asked about, prepare answers 409 AccountSyncPending ("still being synchronised") with Try again; the visitor
 * waits and tries again, the test a bounded number of times. Returns the review.
 */
export async function preparedReview(
  page: Page,
  accountId: string,
  texts: ReviewTexts = ENGLISH_REVIEW,
): Promise<Locator> {
  const review = page.getByTestId('passkey-send-review');
  await expect(page.getByRole('heading', { level: 1, name: texts.heading })).toBeVisible({ timeout: 30_000 });
  const confirm = review.getByRole('button', { name: texts.confirm });
  const prepareError = page.getByTestId('passkey-send-review-error');
  for (let attempt = 0; ; attempt += 1) {
    await expect(confirm.or(prepareError)).toBeVisible({ timeout: 30_000 });
    if (await confirm.isVisible()) break;
    await expect(prepareError).toContainText(texts.syncing);
    expect(attempt, 'prepare still refused after the account was synced').toBeLessThan(5);
    await waitForAccountSynced(accountId, 90_000, ENV);
    await page.getByRole('button', { name: texts.tryAgain }).click();
  }
  return review;
}

/** The texts of «Check the payment» that preparedReview waits for, in the app language. */
export type ReviewTexts = { heading: string; confirm: string; syncing: string; tryAgain: string };

export const ENGLISH_REVIEW: ReviewTexts = {
  heading: 'Check the payment',
  confirm: 'Confirm and send',
  syncing: 'still being synchronised',
  tryAgain: 'Try again',
};

export const GERMAN_REVIEW: ReviewTexts = {
  heading: 'Prüfe die Zahlung',
  confirm: 'Bestätigen und senden',
  syncing: 'synchronisiert',
  tryAgain: 'Erneut versuchen',
};

/** Opens Send to `destination`, types `amount` in `unit` and continues to the prepared review. */
export async function reviewPayment(
  page: Page,
  accountId: string,
  destination: string,
  amount: string,
  unit: 'btc' | 'sats' = 'btc',
): Promise<Locator> {
  const step = await openSendAmount(page, destination);
  if (unit === 'sats') await step.getByRole('button', { name: 'BTC, switch to sats' }).click();
  await step.getByLabel(unit === 'btc' ? 'Amount (BTC)' : 'Amount (sats)').fill(amount);
  await step.getByRole('button', { name: 'Continue', exact: true }).click();
  return preparedReview(page, accountId);
}

/** The value of a row of a description list (for example «Network fee» of the review). */
export function listValue(scope: Locator, label: string): Locator {
  return scope
    .locator('dl > div')
    .filter({ has: scope.page().locator('dt', { hasText: label }) })
    .locator('dd');
}

/** The whole sats of «Network fee» on the review. */
export async function reviewFeeSats(review: Locator): Promise<number> {
  const text = (await listValue(review, 'Network fee').textContent()) ?? '';
  const fee = Number(/(\d+) sats/.exec(text)?.[1]);
  expect(Number.isInteger(fee) && fee > 0, `network fee ${text}`).toBe(true);
  return fee;
}

/** Confirm and send on the review, then «Payment sent». Returns the done step. */
export async function confirmAndSend(page: Page, review: Locator): Promise<Locator> {
  await review.getByRole('button', { name: 'Confirm and send' }).click();
  const done = page.getByTestId('passkey-send-done');
  await expect(done.getByRole('status')).toHaveText('Payment sent', { timeout: 60_000 });
  return done;
}

export type Outbox = {
  txid: string;
  status: string;
  replaces_txid: string | null;
  amount: string;
  fee: string;
  destination: string;
};

/** The account's payments in wallet-api's outbox, oldest first. */
export function outbox(accountId: string): Promise<Outbox[]> {
  return walletDb<Outbox>(
    `SELECT txid, status, replaces_txid, amount::text, fee::text, destination FROM btc_outgoing_transaction
      WHERE wallet_account_id = $1 AND blockchain = $2 ORDER BY created_at`,
    [accountId, REGTEST],
    ENV,
  );
}

/** Waits until the account's outbox holds `count` payments and the newest is broadcast; returns them. */
export function broadcastPayments(accountId: string, count = 1): Promise<Outbox[]> {
  return waitFor(
    `${count} payment(s) of the account to be broadcast`,
    () => outbox(accountId),
    (rows) => rows.length === count && rows[count - 1].status === 'broadcast',
  );
}

export type Prepared = {
  id: string;
  txid: string;
  amount: string;
  fee: string;
  fee_rate: string;
  live: boolean;
  submitted: boolean;
  replaces_txid: string | null;
};

/** The account's prepared payments in wallet-api (`bitcoin_prepared_payment`), oldest first. */
export function preparedPayments(accountId: string): Promise<Prepared[]> {
  return walletDb<Prepared>(
    `SELECT id::text, txid, amount::text, fee::text, fee_rate::text, expires_at > now() AS live,
            submitted_at IS NOT NULL AS submitted, replaces_txid
       FROM bitcoin_prepared_payment WHERE wallet_account_id = $1 ORDER BY created_at`,
    [accountId],
    ENV,
  );
}

/** Done on «Payment sent», back on the desk. */
export async function doneToDesk(page: Page, done: Locator): Promise<void> {
  await done.getByRole('button', { name: 'Done' }).click();
  await expectDesk(page);
}

/**
 * The history row of a payment wallet-api still sends, by the status wallet-api names under its date (as
 * passkey-cancel.spec.ts). There is no list of outgoing payments of its own: the history row names wallet-api's status.
 */
export function paymentRow(
  page: Page,
  status: string | RegExp = /Being sent|Sent, waiting for confirmation|Cancelling…/,
): Locator {
  return page.getByRole('region', { name: 'History' }).getByRole('button').filter({ hasText: status });
}

/**
 * From the payment's page (Bitcoin page or merged entry, both have Back) to the home screen and back through the
 * payment's history row: the hand-off that opens the Bitcoin page with wallet-api's current answer. The account holds
 * one payment wallet-api still sends; its cancelling replacement is no row of its own.
 */
export async function reopenPayment(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await expectDesk(page);
  const row = paymentRow(page).first();
  await expect(row).toBeVisible({ timeout: 30_000 });
  await row.click();
}

/**
 * Opens Cancel payment as a visitor does (as passkey-cancel.spec.ts): the home screen offers no Cancel payment; the
 * payment's history row opens its Bitcoin page, which offers Cancel payment once wallet-api says the payment can be
 * cancelled. Until then the visitor goes back and opens the payment again. Returns the cancel step, right after the tap
 * (it then shows the prepared cancellation or wallet-api's refusal).
 */
export async function openCancelPayment(page: Page): Promise<Locator> {
  const row = paymentRow(page, 'Sent, waiting for confirmation');
  await reloadUntilShown(page, row);
  await expect(page.getByRole('button', { name: 'Cancel payment' })).toHaveCount(0);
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
