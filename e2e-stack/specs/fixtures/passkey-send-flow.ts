import { expect, test, type Locator, type Page } from '@playwright/test';
import { testSwitch } from './feature-switches';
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
  walletApiGet,
  walletDb,
} from './wallet-api';

/**
 * The send flow of the passkey wallet on the DEV build (http://localhost:3003) against wallet-api in DEV, whose features
 * `fiatValues`, `customFeeRate`, `bitcoinCancel` and `passwordWallet` the cases need; their positions are those of its
 * GET /v1/wallet/config (walletApiFeatureOn), and those of the app's switches come from src/config/features/
 * (followAppSwitch). The helpers: a funded wallet of a PRF account or of a password account (a passkey without PRF), the review of a payment, and the rows wallet-api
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

/**
 * The position of an app switch for the running case, as the build of the run holds it (fixtures/feature-switches.ts),
 * recorded on the case as the annotation `switch` with `<name>=on|off`, the form the switch report of the harness reads.
 * A case of these specs asks here for every switch it depends on: it runs its function while the switch is on and
 * proves the feature unreachable while it is off; it never skips.
 */
export function followAppSwitch(name: string): boolean {
  const on = testSwitch(name);
  test.info().annotations.push({ type: 'switch', description: `${name}=${on ? 'on' : 'off'}` });
  return on;
}

/**
 * The position of a wallet-api feature of the wallet-api these cases use, as its GET /v1/wallet/config names it,
 * recorded like an app switch as `wallet-api:<name>=on|off`. A case follows it like an app switch: it runs its function
 * while the feature is on and proves from outside that the feature is unreachable while it is off.
 */
export async function walletApiFeatureOn(name: string): Promise<boolean> {
  const config = await walletApiGet('/v1/wallet/config', ENV);
  const value = (config.body as { features?: Record<string, unknown> } | undefined)?.features?.[name];
  expect(typeof value, `wallet-api ${ENV} names the feature ${name} in GET /v1/wallet/config`).toBe('boolean');
  test.info().annotations.push({ type: 'switch', description: `wallet-api:${name}=${value ? 'on' : 'off'}` });
  return value === true;
}

/** wallet-api of the DEV build itself, past front-api (fixtures/wallet-api.ts, the service `wallet-api-dev`). */
const WALLET_API_DEV = process.env.E2E_WALLET_API_DEV_URL ?? 'http://wallet-api-dev:3000';

/**
 * wallet-api refuses a route of a feature that is off with 403 `WalletFeatureDisabled` (its WalletFeatureGuard runs
 * before the session and the validation, so a request without a session gets that refusal). Asks wallet-api itself.
 */
export async function expectWalletFeatureDisabled(method: 'GET' | 'POST', path: string): Promise<void> {
  const response = await fetch(`${WALLET_API_DEV}${path}`, {
    method,
    headers: method === 'POST' ? { 'content-type': 'application/json' } : undefined,
    body: method === 'POST' ? '{}' : undefined,
  });
  let code: unknown;
  try {
    code = ((await response.json()) as { code?: unknown }).code;
  } catch {
    code = undefined;
  }
  expect({ status: response.status, code }, `${method} ${path} of wallet-api ${ENV}`).toEqual({
    status: 403,
    code: 'WalletFeatureDisabled',
  });
}

/** Every request of the page whose path starts with one of `prefixes`, for the proof that a feature asks for nothing. */
export function recordRequests(page: Page, prefixes: readonly string[]): string[] {
  const seen: string[] = [];
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (prefixes.some((prefix) => url.pathname.startsWith(prefix))) seen.push(`${request.method()} ${url.pathname}`);
  });
  return seen;
}

/**
 * Types `sats` on the amount step in the unit the switch `walletBtcAmount` gives it: BTC while it is on (the default
 * unit), sats while it is off (no unit chip, no BTC field). Returns the amount as review and result write it.
 */
export async function fillAmount(step: Locator, sats: number): Promise<string> {
  const chip = step.locator('button.passkey-amount-unit');
  if (followAppSwitch('walletBtcAmount')) {
    const btc = (sats / 100_000_000).toFixed(8).replace(/0+$/, '').replace(/\.$/, '');
    await step.getByLabel('Amount (BTC)', { exact: true }).fill(btc);
    return `${btc} BTC`;
  }
  await expect(chip).toHaveCount(0);
  await expect(step.getByLabel('Amount (BTC)', { exact: true })).toHaveCount(0);
  await step.getByLabel('Amount (sats)', { exact: true }).fill(String(sats));
  return `${sats} sats`;
}

/**
 * Switch `walletBtcAmount` off: the amount step has no unit chip and no BTC field, only the amount in sats. Opens the
 * amount step and proves it. The cases of the switch call it in its off position and end there.
 */
export async function expectNoBtcAmount(page: Page, destination: string): Promise<void> {
  const step = await openSendAmount(page, destination);
  await expect(step.getByLabel('Amount (sats)', { exact: true })).toBeVisible();
  await expect(step.getByLabel('Amount (BTC)', { exact: true })).toHaveCount(0);
  await expect(step.locator('button.passkey-amount-unit')).toHaveCount(0);
}

/**
 * For a case of a password account (a passkey without PRF), the switch `passwordWallet` of the app and the feature
 * `passwordWallet` of wallet-api: while both are on the case goes on (true). While either is off a passkey without PRF
 * holds no wallet. The app's switch off: the registration ends with the app's refusal and no password step. Only
 * wallet-api's feature off: wallet-api refuses the registration with seedProtection 'password' (POST
 * /v1/wallet/register/finish, 403 WalletFeatureDisabled) and no wallet is created. Where wallet-api's feature is off its
 * seed route refuses as well (GET /v1/wallet/seed, 403 WalletFeatureDisabled). Returns false then (the case ends).
 */
export async function passwordWalletOn(page: Page, name: string): Promise<boolean> {
  const appOn = followAppSwitch('passwordWallet');
  const apiOn = await walletApiFeatureOn('passwordWallet');
  if (appOn && apiOn) return true;
  if (!apiOn) await expectWalletFeatureDisabled('GET', '/v1/wallet/seed');
  await allowHostedNames(page);
  await installPrfAuthenticator(page, { prf: false });
  await openWalletAt(page, await ensureLocalBuildPage(ENV));
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(page.getByText('Do you already have a DFX wallet?')).toBeVisible({ timeout: 30_000 });
  await page.getByRole('button', { name: 'Create a new wallet' }).click();
  await page.getByLabel('Wallet name').fill(name);
  const refusal = page.getByRole('alert');
  const passwordStep = page.getByRole('heading', { name: 'Set your wallet password' });
  if (!appOn) {
    // The app's own refusal: a passkey without PRF holds no wallet, and there is no password step.
    await page.getByRole('button', { name: 'Create wallet' }).click();
    await expect(refusal).toHaveText('This passkey cannot hold a wallet on this device.', { timeout: 30_000 });
    await expect(passwordStep).toHaveCount(0);
    return false;
  }
  // Only wallet-api's feature off: the app registers the passkey with seedProtection 'password' (POST
  // /v1/wallet/register/finish), which wallet-api refuses with 403 WalletFeatureDisabled; the app never asks the seed
  // route here. Whether the password is asked before that refusal is the app's order; the case answers it if asked.
  const finish = page.waitForResponse(
    (response) =>
      response.request().method() === 'POST' && new URL(response.url()).pathname.endsWith('/v1/wallet/register/finish'),
    { timeout: 90_000 },
  );
  await page.getByRole('button', { name: 'Create wallet' }).click();
  await expect(passwordStep.or(refusal)).toBeVisible({ timeout: 30_000 });
  if (await passwordStep.isVisible()) {
    await page.getByLabel('Password', { exact: true }).fill(WALLET_PASSWORD);
    await page.getByLabel('Confirm password').fill(WALLET_PASSWORD);
    await page.getByRole('button', { name: 'Set password' }).click();
  }
  const answer = await finish;
  let code: unknown;
  try {
    code = ((await answer.json()) as { code?: unknown }).code;
  } catch {
    code = undefined;
  }
  expect({ status: answer.status(), code }, 'POST /v1/wallet/register/finish').toEqual({
    status: 403,
    code: 'WalletFeatureDisabled',
  });
  // No wallet: the app shows the refusal and never reaches the desk.
  await expect(refusal).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole('button', { name: 'Settings' })).toHaveCount(0);
  return false;
}

export type FeeRates = { fast: number; normal: number };

/**
 * The rates of Fast and Normal as «Check the payment» shows them, which it offers in both positions of walletUltraFee
 * (on: Fast is preselected, there is no Slow, and Ultra shows only while wallet-api sends its next-block rate; off:
 * Normal is preselected, and Slow is offered too). They are wallet-api's: its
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
 * wallet-api's bounds of a custom rate as the open Custom field names them ("0.1 to 15 sat/vB"), before anything is
 * typed; rates are in steps of 0.1 sat/vB from 0.1. wallet-api derives the bounds from its rates and its features
 * (for example nextBlockFee); the cases read them from the screen instead of assuming a rule.
 */
export async function customBounds(review: Locator): Promise<{ min: number; max: number; text: string }> {
  const hint = review.getByText(/^\d+(?:\.\d)? to \d+(?:\.\d)? sat\/vB$/);
  await expect(hint, 'wallet-api names the bounds of a custom fee rate').toBeVisible({ timeout: 10_000 });
  const text = ((await hint.textContent()) ?? '').trim();
  const [min, max] = (text.match(/\d+(?:\.\d)?/g) ?? []).map(Number);
  expect(Number.isFinite(min) && Number.isFinite(max) && max > min, `bounds ${text}`).toBe(true);
  return { min, max, text };
}

/**
 * Taps the unit chip of the amount step until the amount field is the one labelled `label` (for example
 * 'Amount (BTC)', 'Amount (sats)', 'Betrag (BTC)'). With walletFiatAmount (and walletFiatValues) the chip goes BTC,
 * sats, then the display currencies wallet-api has a price for, then BTC again; without it BTC and sats only. A switch
 * keeps the sats the text names.
 */
export async function switchAmountUnit(step: Locator, label: string): Promise<Locator> {
  const field = step.getByLabel(label, { exact: true });
  // At most two taps back to BTC while the chip offers no display currency.
  const taps = followAppSwitch('walletFiatAmount') && followAppSwitch('walletFiatValues') ? 8 : 2;
  for (let tap = 0; tap < taps && (await field.count()) === 0; tap += 1) {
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
    // A password account needs the app's switch passwordWallet and wallet-api's feature of that name; every case of
    // one asks passwordWalletOn first and ends there while either is off.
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

/**
 * Opens Send to `destination`, types `sats` in the unit of the switch walletBtcAmount (fillAmount) and continues to the
 * prepared review.
 */
export async function reviewPayment(
  page: Page,
  accountId: string,
  destination: string,
  sats: number,
): Promise<Locator> {
  const step = await openSendAmount(page, destination);
  await fillAmount(step, sats);
  await step.getByRole('button', { name: 'Continue', exact: true }).click();
  return preparedReview(page, accountId);
}

/**
 * Switches the amount step to sats: with walletBtcAmount the chip «BTC, switch to sats»; without it the step is in sats
 * already and has no chip. Returns the sats field.
 */
export async function amountInSats(step: Locator): Promise<Locator> {
  if (followAppSwitch('walletBtcAmount')) {
    await step.getByRole('button', { name: 'BTC, switch to sats' }).click();
  } else {
    await expect(step.locator('button.passkey-amount-unit')).toHaveCount(0);
  }
  return step.getByLabel('Amount (sats)', { exact: true });
}

/**
 * The preselected fee choice of «Check the payment» and its rate: Fast with the switch walletUltraFee, Normal without
 * it (src/components/home/wallet/passkey-transfer.tsx).
 */
export function preselectedFee(rates: FeeRates): { label: 'Fast' | 'Normal'; rate: number } {
  return followAppSwitch('walletUltraFee')
    ? { label: 'Fast', rate: rates.fast }
    : { label: 'Normal', rate: rates.normal };
}

/**
 * Switch walletCustomFee off: «Check the payment» offers no Custom option and no field (the switch has no route of its
 * own; wallet-api's customFeeRate only adds the bounds to its fee answer). The cases of the switch prove it in its off
 * position and end there.
 */
export async function expectNoCustomFee(review: Locator): Promise<void> {
  await expect(review.getByRole('button', { name: 'Custom', exact: true })).toHaveCount(0);
  await expect(review.getByLabel('Fee rate (sat/vB)')).toHaveCount(0);
}

/**
 * The switch walletCustomFee and wallet-api's feature customFeeRate for a case on the prepared «Check the payment» of
 * `accountId`. Both on: the case goes on (true). The switch off: no Custom option and no field (expectNoCustomFee).
 * Only wallet-api's feature off: wallet-api answers as before the feature, without bounds of a custom rate. The open
 * Custom field names no bounds, and a rate (7 sat/vB, inside the app's own bounds) is prepared at that rate as before
 * the feature, with no `feeRateLimits` in the prepare answer. The case, whose function needs wallet-api's bounds, ends
 * there (false).
 */
export async function customFeeOn(review: Locator, accountId: string): Promise<boolean> {
  if (!followAppSwitch('walletCustomFee')) {
    await expectNoCustomFee(review);
    return false;
  }
  if (await walletApiFeatureOn('customFeeRate')) return true;
  const page = review.page();
  await review.getByRole('button', { name: 'Custom', exact: true }).click();
  const field = review.getByLabel('Fee rate (sat/vB)');
  await expect(field).toBeVisible();
  await expect(review.getByText(/^\d+(?:\.\d)? to \d+(?:\.\d)? sat\/vB$/)).toHaveCount(0);
  await expect(field).not.toHaveAttribute('aria-describedby', /.+/);
  await field.fill('7');
  const prepared = page.waitForResponse(
    (response) =>
      response.request().method() === 'POST' &&
      /\/v1\/wallet\/bitcoin\/[^/]+\/prepare$/.test(new URL(response.url()).pathname),
    { timeout: 60_000 },
  );
  await review.getByRole('button', { name: 'Apply' }).click();
  const answer = await prepared;
  // POST prepare answers 201 (wallet-api's @HttpCode(201)), passed through by front-api.
  expect(answer.status(), 'wallet-api prepares an explicit rate as before the feature').toBe(201);
  const body = (await answer.json()) as Record<string, unknown>;
  expect(body, 'the prepare answer carries no bounds of a custom rate').not.toHaveProperty('feeRateLimits');
  await expect(review.getByRole('button', { name: /^Custom/ })).toContainText('7 sat/vB', { timeout: 30_000 });
  await expect(page.getByTestId('passkey-send-review-error')).toHaveCount(0);
  await waitFor(
    'the payment to be prepared at 7 sat/vB',
    () => preparedPayments(accountId),
    (rows) => Number(rows.at(-1)?.fee_rate) === 7 && rows.at(-1)?.live === true,
  );
  return false;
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

/** The paths of wallet-api's outgoing payments of regtest coins, among them the cancel route. */
export const OUTGOING_ROUTES = ['/v1/wallet/bitcoin/BitcoinRegtest/outgoing/'];

/**
 * The switch walletBitcoinCancel and wallet-api's feature bitcoinCancel for a case of Cancel payment, after the wallet
 * sent an unconfirmed payment. Both on: the case goes on (true). Either off: the payment's history row opens its page
 * («Sent Bitcoin»), which offers no Cancel payment, and the page asked the cancel route for nothing (`requests`,
 * recordRequests of OUTGOING_ROUTES from the case's start); where wallet-api's feature is off its cancel route refuses
 * (403 WalletFeatureDisabled). The case ends there (false).
 */
export async function cancelOn(page: Page, requests: readonly string[]): Promise<boolean> {
  const appOn = followAppSwitch('walletBitcoinCancel');
  const apiOn = await walletApiFeatureOn('bitcoinCancel');
  if (appOn && apiOn) return true;
  if (!apiOn) await expectWalletFeatureDisabled('POST', `/v1/wallet/bitcoin/${REGTEST}/outgoing/${'0'.repeat(64)}/cancel`);
  const row = paymentRow(page, 'Sent, waiting for confirmation');
  await reloadUntilShown(page, row);
  await row.click();
  await expect(page.getByRole('heading', { level: 1, name: 'Sent Bitcoin', exact: true })).toBeVisible({
    timeout: 30_000,
  });
  await expect(page.getByRole('button', { name: 'Cancel payment' })).toHaveCount(0);
  expect(
    requests.filter((request) => request.endsWith('/cancel')),
    'requests to the cancel route',
  ).toEqual([]);
  return false;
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
