/**
 * Shared steps of the speed-up cases (wallet-api's switch `bitcoinSpeedUp`, which the app follows, DFXswiss/wallet-api#172): a funded wallet of either kind on the isolated loc build, a payment of it that waits at a low fee
 * rate, the transaction page and the review of Speed up as a visitor opens them, and wallet-api's outbox with the
 * columns of a speed-up (`replacement_kind`, `parent_txid`).
 *
 * The cases run on the isolated loc build of the app (compose.yml frontend-locdev: a local API, BitcoinRegtest,
 * test.json) on http://localhost:3005 against wallet-api of DEV's profile (wallet-api-locdev) behind front-api-locdev
 * (compose.yml, "The isolated loc build on DEV's wallet-api profile"), the wallet-api of the harness with
 * `bitcoinSpeedUp`, `bitcoinCancel`, `customFeeRate` and `passwordWallet` on (DEV's switches). The DEV build itself runs
 * Bitcoin mainnet, as deployed, which no chain of the sandbox serves (e2e-stack/README.md, "No hosted Regtest"). Each case runs for a PRF wallet and for a password
 * wallet (CONTRIBUTING.md, "Password wallets are equal to PRF wallets"). Nothing of these steps reaches the network: the
 * chain is the regtest chain of the harness (fixtures/regtest.ts, fixtures/mempool.ts).
 */

import { expect, type Locator, type Page, type Response } from '@playwright/test';
import { allowHostedNames, ensureLocalBuildPage, openWalletAt } from './hosted-wallet';
import {
  backToDesk,
  expectDesk,
  glassOn,
  installPrfAuthenticator,
  openReceiveAddress,
  openSendAmount,
  openHistory,
  openSettingsGroup,
  registerPasswordWallet,
  registerWallet,
  reviewFeeSats,
  sendContinue,
} from './passkey-wallet';
import { blockCount, mineBlocks, payTo } from './regtest';
import {
  REGTEST,
  waitFor,
  waitForAccountSynced,
  waitForChainTip,
  walletAccountOfCredential,
  walletApiGet,
  walletDb,
} from './wallet-api';

/** The wallet-api of DEV's profile behind the isolated loc build, and that build's page (ensureLocalBuildPage). */
export const ENV = 'locdev';
export const PASSWORD = 'speed horse battery 7';
/** The price mock's BTC price in CHF (images/price-mock). */
export const CHF_PER_BTC = 72_514.31;

export type WalletKind = 'prf' | 'password';
export const WALLET_KINDS: readonly WalletKind[] = ['prf', 'password'];
export const kindName = (kind: WalletKind): string => (kind === 'prf' ? 'PRF' : 'password');

// The texts of the app the cases read (src/components/home/wallet/passkey-speed-up*.ts, passkey-error-text.ts). The
// full-stack harness compiles on its own, so they are repeated here; a changed text fails the case that reads it.
export const TEXT = {
  speedUp: 'Speed up',
  keep: 'Keep as it is',
  cancelPayment: 'Cancel payment',
  hint: 'An unconfirmed incoming amount does not have to be sped up to be used. The wallet can usually send it on while it is unconfirmed, and Send shows whether that is possible right now.',
  sent: 'The speed-up was sent. Its status is shown on this page.',
  mayBeSent: 'The speed-up may have been sent. Try again submits this same speed-up again.',
  notSent: 'The speed-up was not sent. Nothing changed for this transaction.',
  syncing: 'The data is being updated. Please try again in a minute.',
  offline: 'You are offline. Sending, receiving and changes need a connection.',
  speedingUp: 'Speeding up…',
  pending: 'A faster version of this payment is being sent. It waits for confirmation.',
  spedUp: 'This payment was confirmed with the higher network fee.',
  confirmedFirst: 'This payment was confirmed before its faster version. It was confirmed without the speed-up.',
  confirmedWithout: 'Confirmed, without the speed-up',
  refused: 'The Bitcoin network refused the faster transaction. The original one is still waiting for confirmation.',
  childPending: 'A transaction that speeds up this payment is being sent. It waits for confirmation.',
  childConfirmed: 'This payment was confirmed together with the transaction that sped it up.',
  // The refusals that depend on the rate: the review keeps the rate field and names the rate asked.
  noFunds: (rate: string) =>
    `At ${rate} sat/vB this payment cannot be sped up: it sent everything, and the wallet has no further confirmed coins worth more than their own network fee at this rate.`,
  insufficient: (rate: string) =>
    `At ${rate} sat/vB the higher network fee cannot be paid from the confirmed coins of this wallet. A lower fee rate, still above the current one, may be payable.`,
  tooSmallNote: (rate: string) =>
    `At ${rate} sat/vB too little of this incoming amount would remain after the network fee. A lower fee rate, still above the rate it pays already, may speed it up.`,
  ancestry:
    'Not everything about this transaction or the unconfirmed transactions it depends on is known yet, so it cannot be sped up now. Please try again later.',
  // FeeRateTooLow: the rate asked and wallet-api's `min`, which the field then holds for the visitor to apply.
  nextRate: (requested: string, rate: string) =>
    `At ${requested} sat/vB this speed-up is not possible. The next fee rate to try is ${rate} sat/vB.`,
  // The wait refusals the review shows above the kept rate field (passkey-error-text.ts): the sync (AccountSyncPending,
  // ChainSyncStale, FeeEstimatesStale) and the spend lock (SpendLockBusy).
  busy: 'Another payment of this wallet is being prepared. Please try again in a moment.',
  applyHint: 'Apply the fee rate to update the payment.',
  testValue: 'Test value at the Bitcoin price',
  confirmed: 'This transaction is already confirmed. It does not need to be sped up.',
  // The page's end of a review whose speed-up the newest account answer no longer offers (SPEED_UP_NOT_OFFERED_NOW).
  notOfferedNow: 'This transaction cannot be sped up right now. Nothing was sent.',
  senderReplaced:
    'This transaction was replaced, or is being replaced, by another transaction, or the Bitcoin network dropped it. It cannot be sped up.',
  alreadySpent: 'The amount of this transaction is already used by another payment, so it cannot be sped up now.',
  spentOnward: 'Another payment already spends part of this transaction, so it cannot be sped up now.',
  ratePaidNote: (rate: string) =>
    `At ${rate} sat/vB this transaction cannot be sped up. Only a higher fee rate can speed it up.`,
  chain: 'This transaction depends on too many unconfirmed transactions. Please wait for a confirmation and try again.',
  rateRange: (min: string, max: string) => `Enter a fee rate from ${min} to ${max} sat/vB.`,
  highFeeConfirm: 'I have checked the network fee and want to pay it.',
} as const;

/** The heading of the review of an outgoing payment, an incoming one or a sale: a page's title in the glass design. */
export function reviewTitle(of: 'outgoing' | 'incoming' | 'sale'): string {
  if (glassOn()) {
    return { outgoing: 'Speed up payment', incoming: 'Speed up incoming payment', sale: 'Speed up sale' }[of];
  }
  return {
    outgoing: 'Speed up this payment?',
    incoming: 'Speed up this incoming payment?',
    sale: 'Speed up this sale?',
  }[of];
}

/**
 * A locator pattern for a sentence of TEXT that names rates, at any rate: built from the sentence itself (one source
 * for sentence and locator), each rate a number with at most one decimal of 0.1 sat/vB.
 */
export function atAnyRate(sentence: (...rates: string[]) => string): RegExp {
  const marks = Array.from({ length: sentence.length }, (_, index) => `\u0000${index}\u0000`);
  const escaped = sentence(...marks).replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
  return new RegExp(`^${marks.reduce((text, mark) => text.split(mark).join('\\d+(?:\\.\\d)?'), escaped)}$`);
}

/** A locator pattern for exactly one of `texts` (each taken literally). */
export function oneOf(...texts: string[]): RegExp {
  return new RegExp(`^(?:${texts.map((text) => text.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')).join('|')})$`);
}

/** wallet-api of DEV's profile has the speed-up on: its config names the feature. */
export async function speedUpFeatureOn(): Promise<boolean> {
  const config = await walletApiGet('/v1/wallet/config', ENV);
  return (config.body as { features?: Record<string, boolean> }).features?.bitcoinSpeedUp === true;
}

/**
 * Why a case of the position on does not run: wallet-api of DEV's profile has the switch off here. Every spec that tests
 * the position on reads the switch in its beforeEach and skips with this reason (REVIEW.md, "A test that pins the
 * shipped value of a real switch is a defect"); the position off is tested where it is off.
 */
export const SWITCH_OFF_HERE =
  "wallet-api of DEV's profile has bitcoinSpeedUp off: the cases of the position on have no wallet-api here, and passkey-speed-up-switch.spec.ts tests the position off";

/**
 * wallet-api allows 10 prepares per account and minute (`PREPARE_REQUESTS_PER_WINDOW`, a sliding window shared by
 * `prepare`, the speed-up of an outgoing or incoming transaction and the cancellation); one more answers 429
 * PrepareRateLimited, and the review ends with «Too many attempts in a short time». A case that sends, refuses a rate,
 * reviews again and confirms can reach it within a minute, so the page's prepares are counted here and the steps that
 * prepare wait, as a visitor would, until the window has room.
 */
const PREPARE_PATH =
  /\/v1\/wallet\/bitcoin\/[^/]+\/(prepare|(outgoing|incoming)\/[^/]+\/speed-up|outgoing\/[^/]+\/cancel)$/;
const PREPARES_PER_WINDOW = 10;
const PREPARE_WINDOW_MS = 60_000;
const prepareTimes = new WeakMap<Page, number[]>();

function trackPrepares(page: Page): void {
  if (prepareTimes.has(page)) return;
  const times: number[] = [];
  prepareTimes.set(page, times);
  page.on('request', (request) => {
    if (request.method() === 'POST' && PREPARE_PATH.test(new URL(request.url()).pathname)) times.push(Date.now());
  });
}

/** Waits until wallet-api's prepare window of the page's account has room for `needed` more prepares. */
export async function paceForPrepares(page: Page, needed = 2): Promise<void> {
  const times = prepareTimes.get(page);
  if (!times) return;
  for (;;) {
    const now = Date.now();
    const recent = times.filter((time) => now - time < PREPARE_WINDOW_MS);
    if (recent.length + needed <= PREPARES_PER_WINDOW) return;
    await page.waitForTimeout(PREPARE_WINDOW_MS - (now - recent[0]) + 1_000);
  }
}

/** Creates a wallet of `kind` on the isolated loc build and returns its wallet-api account. */
export async function createWallet(page: Page, kind: WalletKind, name: string): Promise<string> {
  trackPrepares(page);
  await allowHostedNames(page);
  const device = await installPrfAuthenticator(page, { prf: kind === 'prf' });
  await openWalletAt(page, await ensureLocalBuildPage(ENV));
  if (kind === 'prf') {
    await registerWallet(page, name);
  } else {
    // A passkey without PRF: the app asks for a password; the wallet stays unlocked on this device, so the reloads of
    // the cases find the desk again without the password.
    await registerPasswordWallet(page, name, PASSWORD, true);
  }
  const credentialId = await device.onlyCredentialId();
  const account = await waitFor(
    "wallet-api of DEV's profile to store the passkey",
    () => walletAccountOfCredential(credentialId, ENV),
    (row) => row !== undefined,
  );
  return account!.wallet_account_id;
}

/**
 * Every opening of the app asks for the passkey (switch walletPasskeyOnOpen, DFXswiss/app#2033): a link into the wallet
 * that loads the page shows the passkey sign-in first, and the device's authenticator answers it. The password wallet of
 * these cases is kept unlocked on this device, so no password follows; one that is not kept shows its password step.
 */
export async function signInAfterOpening(page: Page): Promise<void> {
  const logIn = page.getByRole('button', { name: 'Log in' });
  // The sign-in page shows its heading before its button: only another page's heading means the wallet is open, or the
  // desk, which has no such heading, by its Settings.
  const opened = page
    .getByRole('heading', { level: 1 })
    .filter({ hasNotText: 'Connect your wallet' })
    .or(page.getByRole('button', { name: 'Settings' }));
  await expect(logIn.or(opened).first()).toBeVisible({ timeout: 60_000 });
  if (!(await logIn.isVisible())) return;
  await logIn.click();
  const unlock = page.getByRole('heading', { name: 'Unlock your wallet' });
  await expect(unlock.or(opened).first()).toBeVisible({ timeout: 60_000 });
  if (await unlock.isVisible()) {
    await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
    await page.getByRole('button', { name: 'Unlock' }).click();
  }
}

/** The receive address of the open wallet (Receive, then back to the desk). */
export async function receiveAddress(page: Page): Promise<string> {
  const address = await openReceiveAddress(page);
  await backToDesk(page, 'Receive');
  return address;
}

/**
 * Pays each amount of `coins` to the wallet in its own transaction and mines one block, so the wallet holds that many
 * confirmed coins; waits until wallet-api's sync service has read them. Returns the receive address.
 */
export async function fundConfirmed(page: Page, accountId: string, coins: readonly number[]): Promise<string> {
  const address = await receiveAddress(page);
  for (const sats of coins) await payTo(address, sats);
  await mineBlocks(1);
  await waitForChainTip(await blockCount(), 60_000, ENV);
  await waitForAccountSynced(accountId, 90_000, ENV);
  return address;
}

export type OutboxRow = {
  txid: string;
  status: 'queued' | 'broadcast' | 'rejected' | 'failed' | 'confirmed' | 'replaced';
  replaces_txid: string | null;
  replacement_kind: 'cancel' | 'speedUp' | null;
  parent_txid: string | null;
  amount: string;
  fee: string;
  destination: string;
};

/**
 * Waits until wallet-api's chain view stores `txid` in one of `statuses` (`btc_transaction.status`: mempool,
 * confirmed, dropped; `missing` for no row), after the chain tip it read is the node's: the state the next request of
 * the account is answered from. The guard before a click whose answer depends on the chain (ParentConfirmed,
 * ParentReplaced, a confirmed coin a speed-up may add).
 */
export async function waitForStored(
  txid: string,
  statuses: readonly ('mempool' | 'confirmed' | 'dropped' | 'missing')[],
): Promise<void> {
  await waitForChainTip(await blockCount(), 60_000, ENV);
  await waitFor(
    `wallet-api of DEV's profile to store ${txid} as ${statuses.join(' or ')}`,
    async () => {
      const rows = await walletDb<{ status: string }>(
        `SELECT status FROM btc_transaction WHERE blockchain = 'BitcoinRegtest' AND txid = $1`,
        [txid],
        ENV,
      );
      return rows[0]?.status ?? 'missing';
    },
    (status) => (statuses as readonly string[]).includes(status),
    90_000,
  );
}

/** wallet-api's outbox of an account, oldest first, with the columns of a speed-up. */
export function outbox(accountId: string): Promise<OutboxRow[]> {
  return walletDb<OutboxRow>(
    `SELECT txid, status, replaces_txid, replacement_kind, parent_txid, amount::text, fee::text, destination
       FROM btc_outgoing_transaction WHERE wallet_account_id = $1 ORDER BY created_at`,
    [accountId],
    ENV,
  );
}

/** The live (not expired) prepared payments of an account that replace `txid` or pay for the parent `txid`. */
export async function livePrepares(accountId: string, txid: string): Promise<number> {
  const rows = await walletDb<{ live: string }>(
    `SELECT count(*)::text AS live FROM bitcoin_prepared_payment
      WHERE wallet_account_id = $1 AND (replaces_txid = $2 OR parent_txid = $2) AND expires_at > now()`,
    [accountId, txid],
    ENV,
  );
  return Number(rows[0]?.live ?? '0');
}

/** Waits for the outbox to hold a row that `match` accepts and returns it. */
export async function outboxRow(
  accountId: string,
  what: string,
  match: (row: OutboxRow) => boolean,
): Promise<OutboxRow> {
  const rows = await waitFor(
    what,
    () => outbox(accountId),
    (found) => found.some(match),
  );
  return rows.find(match)!;
}

/**
 * Sends a payment from the open wallet on the isolated loc build at the custom rate `rate` sat/vB and returns its txid once the
 * sync service broadcast it: `btc` an amount in BTC, or `everything` for Send everything. The send review shows the fee;
 * it is returned as well.
 */
export async function sendAtRate(
  page: Page,
  accountId: string,
  destination: string,
  options: { btc?: string; everything?: boolean; rate: number },
): Promise<{ txid: string; fee: number }> {
  // The review prepares at the suggested rate, again at the custom rate, and once more for the confirmation.
  await paceForPrepares(page, 4);
  const amount = await openSendAmount(page, destination, ENV);
  if (options.everything) {
    await amount.getByRole('button', { name: 'Send everything' }).click();
  } else {
    // test.json has walletBtcAmount on: the amount step opens in BTC.
    await amount.getByLabel('Amount (BTC)').fill(options.btc ?? '0.0005');
  }
  await sendContinue(amount).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Check the payment' })).toBeVisible({ timeout: 30_000 });
  const review = page.getByTestId('passkey-send-review');
  const confirm = review.getByRole('button', { name: 'Confirm and send' });
  const prepareError = page.getByTestId('passkey-send-review-error');
  // Until the sync service has read the addresses Send asked about, prepare answers 409 AccountSyncPending; the visitor
  // waits and tries again (as passkey-custom-fee.spec.ts does).
  for (let attempt = 0; ; attempt += 1) {
    await expect(confirm.or(prepareError)).toBeVisible({ timeout: 30_000 });
    if (await confirm.isVisible()) break;
    await expect(prepareError).toContainText('still being synchronised');
    expect(attempt, 'prepare still refused after the account was synced').toBeLessThan(5);
    await waitForAccountSynced(accountId, 90_000, ENV);
    // Try again prepares anew, and the custom rate and the confirmation still follow.
    await paceForPrepares(page, 3);
    await page.getByRole('button', { name: 'Try again' }).click();
  }
  await review.getByRole('button', { name: 'Custom', exact: true }).click();
  await review.getByLabel('Fee rate (sat/vB)').fill(String(options.rate));
  await review.getByRole('button', { name: 'Apply' }).click();
  await expect(review.getByRole('button', { name: /Custom/ })).toContainText(`${options.rate} sat/vB`, {
    timeout: 30_000,
  });
  await expect(confirm).toBeEnabled();
  // With walletFiatValues (test.json; wallet-api of DEV's profile has fiatValues on) the row adds wallet-api's value of the fee
  // after it, "≈ CHF 0.10" (as passkey-custom-fee.spec.ts reads it).
  const fee = await reviewFeeSats(review, { exact: true });
  const known = new Set((await outbox(accountId)).map((row) => row.txid));
  await confirm.click();
  const done = page.getByTestId('passkey-send-done');
  await expect(done.getByRole('status')).toHaveText('Payment sent', { timeout: 60_000 });
  const sent = await outboxRow(
    accountId,
    'the payment to be broadcast',
    (row) => !known.has(row.txid) && row.status === 'broadcast',
  );
  expect(Number(sent.fee)).toBe(fee);
  await done.getByRole('button', { name: 'Done' }).click();
  await expectDesk(page);
  return { txid: sent.txid, fee };
}

/**
 * The history row of a payment wallet-api still sends, by the status wallet-api names under its date (the Bitcoin
 * history's unconfirmed row, the merged history's pending entry, or the payment's own row while the history does not
 * hold it yet). There is no list of outgoing payments of its own.
 */
export function paymentRow(
  page: Page,
  status: string | RegExp = /Being sent|Sent, waiting for confirmation|Speeding up…|Cancelling…/,
): Locator {
  return page.getByRole('region', { name: 'History' }).getByRole('button').filter({ hasText: status });
}

/**
 * From a transaction page (it has Back) to the desk and back through the payment's history row, which reads
 * wallet-api's answer again; the account holds one payment.
 */
export async function reopenOutgoing(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await expectDesk(page);
  const row = paymentRow(page);
  // The history may hold more entries than the desk's preview: expanded as the visitor does.
  await expect(async () => {
    expect(await expandHistoryUntil(page, row)).toBe(true);
  }).toPass({ timeout: 30_000 });
  await row.first().click();
}

/**
 * Expands the desk's history as a visitor does until `row` is in it: in the glass design (switch walletGlassDesign) it is
 * one line that unfolds (openHistory), without it the desk shows five entries with «Show more». Then it shows the loaded
 * page (wallet-api's pages hold HISTORY_PAGE_SIZE, 20, entries) and scrolling to its end loads the next one
 * (passkey-wallet-history.tsx). Returns whether the row is shown; false once the whole history is shown without it.
 */
export async function expandHistoryUntil(page: Page, row: Locator): Promise<boolean> {
  const history = page.getByRole('region', { name: 'History' });
  await openHistory(page);
  const more = history.getByRole('button', { name: 'Show more', exact: true });
  const loading = page.getByLabel('Loading more transactions');
  for (let step = 0; step < 50; step += 1) {
    if (await row.first().isVisible()) return true;
    if (await more.isVisible()) {
      await more.click();
      continue;
    }
    // The line that folds the history of the glass design is no entry.
    const entries = history.getByRole('button').filter({ hasNotText: /^History$/ });
    const before = await entries.count();
    if (before === 0) return false;
    await entries.last().scrollIntoViewIfNeeded();
    await expect(loading).toHaveCount(0, { timeout: 30_000 });
    // The marker at the end of an expanded history loads the next page; without one, the history is complete.
    await page.waitForTimeout(1_000);
    await expect(loading).toHaveCount(0, { timeout: 30_000 });
    if ((await entries.count()) === before) return row.first().isVisible();
  }
  return row.first().isVisible();
}

/**
 * Reloads the desk's data (Settings › Help › Reload data, as reloadUntilShown) and expands the history until `row`
 * shows, within `timeoutMs`; a history longer than the desk's preview hides the row behind its button otherwise.
 */
export async function showHistoryRow(page: Page, row: Locator, timeoutMs = 90_000): Promise<void> {
  const started = Date.now();
  for (;;) {
    await page.getByRole('button', { name: 'Settings' }).click();
    await openSettingsGroup(page, 'Help');
    await page.getByRole('button', { name: 'Reload data' }).click();
    await expect(page.getByText('Data reloaded.')).toBeVisible({ timeout: 30_000 });
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog', { name: 'Settings' })).toHaveCount(0);
    if (await expandHistoryUntil(page, row)) return;
    if (Date.now() - started > timeoutMs) {
      await expect(row.first(), `still not shown after reloading for ${timeoutMs} ms`).toBeVisible({ timeout: 1 });
    }
    // A reload asks wallet-api for the balance history, which it allows 10 times a minute per account.
    await page.waitForTimeout(6_000);
  }
}

/** Opens the page of the waiting payment from its history row, as the visitor does. */
export async function openOutgoing(page: Page): Promise<void> {
  const row = paymentRow(page, /waiting for confirmation/);
  await showHistoryRow(page, row);
  await row.first().click();
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible({ timeout: 30_000 });
}

/** The pending history row of an unconfirmed incoming payment, of the one that shows `amount` (BTC) when given. */
export function incomingRow(page: Page, amount?: string): Locator {
  const rows = page
    .getByRole('region', { name: 'History' })
    .getByRole('button')
    .filter({ hasText: 'Received' })
    .filter({ hasText: /Unconfirmed|Pending/ });
  return amount === undefined ? rows : rows.filter({ hasText: amount });
}

/** Opens the page of the unconfirmed incoming payment from the history of the desk (its pending row). */
export async function openIncoming(page: Page): Promise<void> {
  const row = incomingRow(page);
  await showHistoryRow(page, row, 180_000);
  await row.first().click();
  await expect(page.getByRole('heading', { level: 1, name: 'Received Bitcoin' })).toBeVisible({ timeout: 30_000 });
}

/** From the transaction page back to the desk and to the incoming payment's page again (wallet-api's answer anew). */
export async function reopenIncoming(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await expectDesk(page);
  await openIncoming(page);
}

/**
 * Clicks Speed up on the open transaction page once wallet-api offers it (reopening the page reads its answer again)
 * and waits for the review's figures. `reopen` opens the page again.
 */
export async function openSpeedUpReview(page: Page, reopen: (page: Page) => Promise<void>): Promise<Locator> {
  const button = page.getByRole('button', { name: TEXT.speedUp, exact: true });
  await expect(async () => {
    try {
      await expect(button).toBeVisible({ timeout: 10_000 });
    } catch (error) {
      await reopen(page);
      throw error;
    }
  }).toPass({ timeout: 120_000 });
  const review = page.getByTestId('passkey-speed-up');
  // The rate field shows once a prepare answered: with its figures, without them when wallet-api answers
  // ParentFeeSufficient, or with a refusal that depends on the rate (a `role="status"` note above the field). A refusal that ends
  // the review shows the page's `passkey-speed-up-end` instead, which clickSpeedUp waits for as well.
  await clickSpeedUp(page, rateFieldOrFold(review));
  return review;
}

/** Glass design: the fold of the review that holds the rate field; open by itself while a rate waits to be applied. */
function rateFold(review: Locator): Locator {
  return review.getByRole('button', { name: 'Adjust the fee', exact: true });
}

/** The rate field of the review, or the fold it is in: the review offers another rate. */
export function rateFieldOrFold(review: Locator): Locator {
  const field = review.getByLabel('Fee rate (sat/vB)');
  return glassOn() ? field.or(rateFold(review)).first() : field;
}

/** The rate field of the review, as the visitor reaches it: in the glass design «Adjust the fee» unfolds it first. */
export async function rateField(review: Locator): Promise<Locator> {
  const field = review.getByLabel('Fee rate (sat/vB)');
  await expect(rateFieldOrFold(review)).toBeVisible({ timeout: 30_000 });
  if (!glassOn()) return field;
  await expect(async () => {
    if (!(await field.isVisible())) await rateFold(review).click({ timeout: 2_000 });
    await expect(field).toBeVisible({ timeout: 1_000 });
  }).toPass({ timeout: 30_000 });
  return field;
}

/** The speed-up prepares wallet-api answered 409 AccountSyncPending on `page` (counted from the first click on). */
const syncAnswers = new WeakMap<Page, number>();

function countSyncAnswers(page: Page): void {
  if (syncAnswers.has(page)) return;
  syncAnswers.set(page, 0);
  page.on('response', (response) => {
    if (response.request().method() !== 'POST' || response.status() !== 409) return;
    if (!/\/(outgoing|incoming)\/[^/]+\/speed-up$/.test(new URL(response.url()).pathname)) return;
    void response
      .json()
      .then((body: { code?: string }) => {
        if (body.code === 'AccountSyncPending') syncAnswers.set(page, (syncAnswers.get(page) ?? 0) + 1);
      })
      .catch(() => undefined);
  });
}

/** How often wallet-api asked the review of `page` to wait for the sync of the account (AccountSyncPending). */
export function speedUpSyncWaits(page: Page): number {
  return syncAnswers.get(page) ?? 0;
}

/** A prepare of a speed-up (the outgoing or the incoming route), as the review sends it. */
const SPEED_UP_PREPARE = /\/v1\/wallet\/bitcoin\/[^/]+\/(outgoing|incoming)\/[^/]+\/speed-up$/;
/**
 * How often the visitor applies again while wallet-api asks to wait: the bound of Send's preparedReview
 * (passkey-send-flow.ts). Before each try the case waits for the cause itself (waitForSyncedForPrepare), so the bound
 * counts refusals after their cause was gone, not time: a slow sync service fails there, with its own timeout and name.
 */
const WAIT_TRIES = 5;

/**
 * Waits for what wallet-api's sync sentence asks to wait for: every address requested on the regtest chain read by the
 * sync service since its request (409 AccountSyncPending; the query of waitForAccountSynced, without the account, which
 * this step does not know: playwright.config.ts runs one worker, so every pending request is this case's) and wallet-api's
 * chain tip at the node's height (409 ChainSyncStale). FeeEstimatesStale shows the same sentence; its cause has no
 * reading here, so it is tried again after these two.
 */
async function waitForSyncedForPrepare(): Promise<void> {
  await waitFor(
    `the sync service of wallet-api ${ENV} to read every requested address`,
    async () => {
      const rows = await walletDb<{ pending: number }>(
        `SELECT count(*)::int AS pending
           FROM btc_address_request r
           LEFT JOIN btc_watched_address w ON w.blockchain = r.blockchain AND w.address = r.address
          WHERE r.blockchain = $1
            AND (w.synced_at IS NULL OR w.synced_at < r.first_requested_at)`,
        [REGTEST],
        ENV,
      );
      return rows[0]?.pending ?? -1;
    },
    (pending) => pending === 0,
    90_000,
  );
  await waitForChainTip(await blockCount(), 90_000, ENV);
}

/**
 * Clicks Speed up on the transaction page once and waits until `shown` is visible. The prepare sends the account's
 * addresses, and wallet-api starts watching an address on that request: until its sync service read them it answers
 * 409 AccountSyncPending, retryable. The review asks nothing again by itself (passkey-speed-up.tsx): it shows
 * wallet-api's sentence (TEXT.syncing, or TEXT.busy for the spend lock) above the kept rate field. Then, and only then,
 * the visitor applies again: after the sync service read what the sentence waits for, at most WAIT_TRIES times. A
 * FeeRateTooLow at the suggested rate is no wait: the field holds wallet-api's `min` with TEXT.nextRate naming both
 * rates, and the visitor applies that rate once, as a visitor would; wallet-api naming a next rate again fails. Any
 * other sentence of the review that is not `shown` fails with that sentence. The step ends with `shown` or with the
 * page's end of the review, which is never a wait sentence.
 */
export async function clickSpeedUp(page: Page, shown: Locator): Promise<void> {
  countSyncAnswers(page);
  const button = page.getByRole('button', { name: TEXT.speedUp, exact: true });
  const review = page.getByTestId('passkey-speed-up');
  const end = page.getByTestId('passkey-speed-up-end');
  const syncNote = review.getByText(TEXT.syncing, { exact: true });
  const busyNote = review.getByText(TEXT.busy, { exact: true });
  const nextRateNote = review.getByText(atAnyRate(TEXT.nextRate));
  const field = review.getByLabel('Fee rate (sat/vB)');
  const prepared = () => nextSpeedUpPrepare(page);
  const apply = async () => {
    await paceForPrepares(page, 1);
    const next = prepared();
    await review.getByRole('button', { name: 'Apply' }).click();
    await next;
  };
  await paceForPrepares(page, 1);
  const first = prepared();
  await button.click();
  await first;
  let waits = 0;
  let namedRate: string | undefined;
  for (;;) {
    // `first()`: the rate field and a sentence above it may both be shown at once. Anything else fails with the
    // review's own text (another refusal, or nothing at all).
    try {
      await expect(shown.or(end).or(syncNote).or(busyNote).or(nextRateNote).first()).toBeVisible({ timeout: 45_000 });
    } catch (error) {
      const said = (await review.count()) > 0 ? await review.innerText() : '(no review)';
      throw new Error(`the speed-up review shows neither the expected step nor a wait: ${said}\n${String(error)}`);
    }
    if (await end.isVisible()) {
      expect(await end.textContent()).not.toBe(TEXT.syncing);
      expect(await end.textContent()).not.toBe(TEXT.busy);
      return;
    }
    const sync = await syncNote.isVisible();
    if (sync || (await busyNote.isVisible())) {
      expect(waits, `wallet-api still asks to wait after its cause was read: ${await review.innerText()}`).toBeLessThan(
        WAIT_TRIES,
      );
      waits += 1;
      if (sync) await waitForSyncedForPrepare();
      await apply();
      continue;
    }
    if (await nextRateNote.isVisible()) {
      const rate = await field.inputValue();
      expect(namedRate, `wallet-api named a next rate again: ${await review.innerText()}`).toBeUndefined();
      // The field holds exactly the rate the sentence names.
      await expect(nextRateNote).toHaveText(new RegExp(` ${rate.replace('.', '\\.')} sat/vB\\.$`));
      namedRate = rate;
      await apply();
      continue;
    }
    // Neither a wait nor a named rate, and the end is not shown: what `shown` stands for is visible.
    return;
  }
}

/** The value of a row of the review (`dt` label, `dd` value). */
export function reviewValue(review: Locator, label: string): Locator {
  return review
    .locator('dl > div')
    .filter({ has: review.page().locator('dt', { hasText: label }) })
    .locator('dd');
}

/** The label of the row with the new rate, there only while a speed-up is prepared (the figures of the review). */
export function newRateLabel(review: Locator): Locator {
  return review.getByText(glassOn() ? 'Fee rate' : 'New fee rate', { exact: true });
}

/**
 * The new rate and the rate paid now as the review shows them ("2.1 sat/vB"): in rows of their own, in the glass design
 * in one row, «Fee rate», the rate paid now below the new one ("previously 1 sat/vB").
 */
export async function shownRates(review: Locator): Promise<{ next: string; current: string }> {
  if (!glassOn()) {
    return {
      next: ((await reviewValue(review, 'New fee rate').textContent({ timeout: 1_000 })) ?? '').trim(),
      current: ((await reviewValue(review, 'Current fee rate').textContent({ timeout: 1_000 })) ?? '').trim(),
    };
  }
  const text = (await reviewValue(review, 'Fee rate').textContent({ timeout: 1_000 })) ?? '';
  const [next, current] = text.split('previously').map((part) => part.trim());
  return { next, current: current ?? '' };
}

/**
 * The review of a payment names what the device checked: exactly the recipient `destination`, the amount `sats` and, with
 * `value`, the amount's value in the display currency: rows of the review, in the glass design the head of its page.
 */
export async function expectReviewedPayment(
  review: Locator,
  destination: string,
  sats?: number,
  value?: RegExp,
): Promise<void> {
  const sum = review.getByTestId('passkey-review-sum');
  const recipient = glassOn() ? sum.locator('.font-mono') : reviewValue(review, 'Recipient');
  await expect
    .poll(async () => ((await recipient.textContent()) ?? '').replace(/\s/g, ''), { timeout: 30_000 })
    .toBe(destination);
  if (sats === undefined) return;
  const amount = glassOn() ? sum.locator('p').first() : reviewValue(review, 'Amount');
  expect(satsOfShown(await amount.textContent())).toBe(sats);
  if (value === undefined) return;
  await expect(glassOn() ? sum.locator('p').nth(1) : amount.locator('span')).toContainText(value);
}

/** The review names no recipient, and nowhere `address` (also not in groups of four). */
export async function expectNoReviewedRecipient(review: Locator, address?: string): Promise<void> {
  await expect(review.getByText(/^Recipient/)).toHaveCount(0);
  if (address === undefined) return;
  expect(((await review.textContent()) ?? '').replace(/\s/g, '')).not.toContain(address);
}

/** The transaction page names `address` as its recipient (in groups of four in the glass design). */
export async function expectPageRecipient(page: Page, address: string): Promise<void> {
  const recipient = page.getByTestId('passkey-tx-recipient');
  await expect
    .poll(async () => ((await recipient.textContent()) ?? '').replace(/\s/g, ''), { timeout: 30_000 })
    .toContain(address);
}

/** Whole sats of a BTC amount the app shows ("0.0004 BTC"). */
export function satsOfShown(text: string | null): number {
  const match = /(-?\d+(?:\.\d+)?) BTC/.exec(text ?? '');
  if (!match) throw new Error(`no BTC amount in ${JSON.stringify(text)}`);
  return Math.round(Number(match[1]) * 100_000_000);
}

/** The fee rate the review shows in a row ("2 sat/vB" or "2.1 sat/vB"). */
export function rateOfShown(text: string | null): number {
  const match = /(\d+(?:[.,]\d+)?) sat\/vB/.exec(text ?? '');
  if (!match) throw new Error(`no fee rate in ${JSON.stringify(text)}`);
  return Number(match[1].replace(',', '.'));
}

/**
 * The bounds under the rate field of the review: wallet-api's `feeRateLimits` of the prepare, in DEV's profile (its feature
 * `nextBlockFee` on) the wide bounds "0.1 to 1000 sat/vB" (wallet-api src/bitcoin/fee-estimates.ts,
 * `customFeeRateLimits`). The replacement's floor is no bound of the field: wallet-api names it in `FeeRateTooLow`.
 */
export async function reviewBounds(review: Locator): Promise<{ min: number; max: number; text: [string, string] }> {
  await rateField(review);
  const bounds = review.getByText(/^\d+(?:[.,]\d+)? to \d+(?:[.,]\d+)? sat\/vB$/);
  await expect(bounds).toBeVisible({ timeout: 10_000 });
  const [min, max] = ((await bounds.textContent()) ?? '').match(/\d+(?:[.,]\d+)?/g)!;
  return { min: Number(min.replace(',', '.')), max: Number(max.replace(',', '.')), text: [min, max] };
}

/**
 * The rates of a speed-up's prepare as wallet-api answers them (wallet-api src/bitcoin/dto/bitcoin-speed-up.dto.ts):
 * `currentFeeRate` the rate paid now, `feeRate` the new rate (of a payment its own rate rounded up, of a child the
 * package rate rounded down), `packageFeeRate` only on the answer of a payment, its package rate rounded down to 0.1.
 */
export interface SpeedUpPrepareAnswer {
  currentFeeRate: number;
  feeRate: number;
  packageFeeRate?: number;
}

/**
 * The page's next prepare of a speed-up (the outgoing or the incoming route, POST). Call it before the click that sends
 * the prepare, and hand the promise to expectPreparedAt.
 */
export function nextSpeedUpPrepare(page: Page): Promise<Response> {
  return page.waitForResponse(
    (response) => response.request().method() === 'POST' && SPEED_UP_PREPARE.test(new URL(response.url()).pathname),
    { timeout: 45_000 },
  );
}

/**
 * A rate as the review writes it in English (passkey-transfer.tsx `feeRateText`, then "{{rate}} sat/vB"): a multiple of
 * 0.1 with one decimal only when it has one ("2", "2.1"), a finer rate with its own digits.
 */
export function shownRateText(rate: number): string {
  const steps = Math.round(rate * 10);
  const onGrid = Number.isFinite(rate) && Math.abs(rate * 10 - steps) < 1e-6;
  const text = onGrid ? `${Math.floor(steps / 10)}${steps % 10 === 0 ? '' : `.${steps % 10}`}` : String(rate);
  return `${text} sat/vB`;
}

/**
 * The rate the review shows as «New fee rate» for `answer` (passkey-speed-up.tsx `newFeeRate`): `packageFeeRate` when it
 * is a positive finite number, else `feeRate`.
 */
export function newRateOf(answer: SpeedUpPrepareAnswer): number {
  const pkg = answer.packageFeeRate;
  return typeof pkg === 'number' && Number.isFinite(pkg) && pkg > 0 ? pkg : answer.feeRate;
}

/**
 * Waits for the page's own prepare `prepare` (nextSpeedUpPrepare, registered before the click that sent it) and checks
 * the review against wallet-api's answer: the answer is a success (its body is named otherwise); the field shows `rate`
 * and the apply hint is gone; the new rate (shownRates) shows exactly the answer's new rate (newRateOf, written as the app writes
 * it) and the rate paid now exactly its `currentFeeRate`; the new rate is not below the requested one (wallet-api
 * reports the package rate rounded down to 0.1 since DFXswiss/wallet-api#204, which the requested rate on the 0.1 grid
 * bounds from below). An alert of the review fails the check: a rate the field refuses is checked where a case expects
 * it, never here. Returns the answer.
 */
export async function expectPreparedAt(
  review: Locator,
  rate: number,
  prepare: Promise<Response>,
): Promise<SpeedUpPrepareAnswer> {
  const response = await prepare;
  const body = await response.text();
  expect(response.ok(), `wallet-api refused the prepare at ${rate} sat/vB: ${response.status()} ${body}`).toBe(true);
  const answer = JSON.parse(body) as SpeedUpPrepareAnswer;
  expect(typeof answer.currentFeeRate, `currentFeeRate of the prepare: ${body}`).toBe('number');
  expect(typeof answer.feeRate, `feeRate of the prepare: ${body}`).toBe('number');
  const shown = newRateOf(answer);
  expect(shown, `the new rate of the prepare: ${body}`).toBeGreaterThanOrEqual(rate);
  await expect(async () => {
    expect(await shownRates(review)).toEqual({
      next: shownRateText(shown),
      current: shownRateText(answer.currentFeeRate),
    });
  }).toPass({ timeout: 30_000 });
  await rateField(review);
  await expect(async () => {
    await expect(review.getByLabel('Fee rate (sat/vB)')).toHaveValue(String(rate), { timeout: 1_000 });
    await expect(review.getByText(TEXT.applyHint, { exact: true })).toHaveCount(0, { timeout: 1_000 });
  }).toPass({ timeout: 30_000 });
  await expect(review.getByRole('alert')).toHaveCount(0);
  return answer;
}

/**
 * Types `rate` into the review, applies it and checks the page's own prepare against the review (expectPreparedAt; a
 * refusal of wallet-api at that rate and an alert of the field fail the step); ticks the high-fee box when the review
 * asks for it. Returns wallet-api's answer.
 */
export async function applyReviewRate(review: Locator, rate: number): Promise<SpeedUpPrepareAnswer> {
  await paceForPrepares(review.page());
  await (await rateField(review)).fill(String(rate));
  const prepare = nextSpeedUpPrepare(review.page());
  await review.getByRole('button', { name: 'Apply' }).click();
  const answer = await expectPreparedAt(review, rate, prepare);
  const highFee = review.getByLabel(TEXT.highFeeConfirm);
  if (await highFee.isVisible()) await highFee.check();
  return answer;
}

/**
 * Clicks the review's Speed up while the review may close by itself: the page's own refresh timer stops while the
 * review is open, but a read of the account started by a live event of wallet-api or by the live updates' fallback poll
 * (passkey-live.ts) may find the transaction no longer offered and end the review before the click lands. Returns
 * `clicked`, or `closed` when the click failed because the review is gone; any other failure of the click is thrown.
 */
export async function confirmUnlessClosed(review: Locator): Promise<'clicked' | 'closed'> {
  const confirm = review.getByRole('button', { name: TEXT.speedUp, exact: true });
  try {
    await confirm.click({ timeout: 10_000 });
    return 'clicked';
  } catch (error) {
    if ((await review.count()) === 0) return 'closed';
    throw error;
  }
}

/** Confirms the shown speed-up and waits for the page's note that it was sent. */
export async function confirmSpeedUp(page: Page, review: Locator): Promise<void> {
  // The confirmation's own prepare (the SDK's), and one more when its details differ from the shown ones or the device
  // refused it (speed-up-mismatch), before it signs.
  await paceForPrepares(page);
  await review.getByRole('button', { name: TEXT.speedUp, exact: true }).click();
  await expect(page.getByText(TEXT.sent)).toBeVisible({ timeout: 60_000 });
}

/**
 * Speeds the open page's payment up at `rate` and returns the replacement wallet-api broadcast (a speed-up of
 * `original`, never with more fee than the review showed).
 */
export async function speedUpAt(page: Page, accountId: string, original: string, rate: number): Promise<OutboxRow> {
  const review = await openSpeedUpReview(page, reopenOutgoing);
  await applyReviewRate(review, rate);
  const fee = satsOfShown(await reviewValue(review, 'New total network fee').textContent());
  const known = new Set((await outbox(accountId)).map((row) => row.txid));
  await confirmSpeedUp(page, review);
  const replacement = await outboxRow(
    accountId,
    'the speed-up to be broadcast',
    (row) => !known.has(row.txid) && row.status === 'broadcast',
  );
  expect(replacement).toMatchObject({ replaces_txid: original, replacement_kind: 'speedUp' });
  // The device never signs more than the review showed.
  expect(Number(replacement.fee)).toBeLessThanOrEqual(fee);
  return replacement;
}

/** The value of a fact of the transaction page (Status, Date, Network fee). */
export function fact(page: Page, label: string): Locator {
  return page.getByText(label, { exact: true }).first().locator('xpath=following-sibling::dd');
}
