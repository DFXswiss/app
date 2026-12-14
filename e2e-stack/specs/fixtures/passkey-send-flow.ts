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
 * keeps of prepared and sent payments. Used by passkey-btc-amount.spec.ts, passkey-fiat-values.spec.ts,
 * passkey-custom-fee.spec.ts and passkey-cancel.spec.ts.
 *
 * What the helpers plant: a payment from the funding wallet of the regtest chain to the wallet's receive address and the
 * block that confirms it. Everything else runs through the screen.
 */

/** The wallet-api of the DEV build. */
export const ENV = 'dev';

/** The password of the password accounts of these specs. Regtest play money, not a credential. */
export const WALLET_PASSWORD = 'e2e send flow password 7';

export type FeeRates = { fast: number; normal: number; slow: number };

/**
 * The rates of Fast, Normal and Slow as «Check the payment» shows them. They are wallet-api's: its fallback rates
 * (3, 2, 1 sat/vB) while the regtest node has no fee estimates, and the node's estimates once enough blocks with
 * payments were mined (the funding wallet pays 20 sat/vB, so a long run ends at 20, 20, 20). No case assumes either.
 */
export async function reviewRates(review: Locator): Promise<FeeRates> {
  const group = review.getByRole('group', { name: 'Network fee' });
  const rate = async (label: string) => {
    const text = (await group.getByRole('button', { name: new RegExp(`^${label}`) }).textContent()) ?? '';
    const value = Number(/(\d+) sat\/vB/.exec(text)?.[1]);
    expect(Number.isInteger(value) && value > 0, `${label}: ${text}`).toBe(true);
    return value;
  };
  return { fast: await rate('Fast'), normal: await rate('Normal'), slow: await rate('Slow') };
}

/** wallet-api's highest custom rate for these rates: five times Fast, at least 10 and at most 1000 sat/vB. */
export function customMax(rates: FeeRates): number {
  return Math.min(1000, Math.max(10, 5 * rates.fast));
}

/**
 * wallet-api's current Slow rate, read where its sync service stores the node's estimates (`btc_fee_estimate`), by its
 * rule (fee-estimates.ts: the estimate for 144 blocks, rounded up, never above Normal and Fast); 1 sat/vB, its fallback,
 * while there are none. For a case that must size a coin before any screen shows a rate.
 */
export async function slowRate(): Promise<number> {
  const [row] = await walletDb<{ estimates: Record<string, number> | null }>(
    `SELECT estimates FROM btc_fee_estimate WHERE blockchain = $1`,
    [REGTEST],
    ENV,
  );
  const estimates = Object.entries(row?.estimates ?? {})
    .map(([target, rate]) => [Number(target), rate] as const)
    .filter(([target, rate]) => Number.isInteger(target) && target > 0 && Number.isFinite(rate) && rate > 0)
    .sort((a, b) => a[0] - b[0]);
  if (estimates.length === 0) return 1;
  const pick = (target: number) => {
    const found = estimates.find(([candidate]) => candidate >= target) ?? estimates[estimates.length - 1];
    return Math.max(1, Math.ceil(found[1] - 0.05));
  };
  return Math.min(pick(1), pick(6), pick(144));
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
