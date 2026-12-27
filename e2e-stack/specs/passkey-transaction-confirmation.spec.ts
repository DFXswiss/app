/**
 * The passkey confirmation of every transaction of the passkey wallet, against the real wallet-api (wallet-api's feature
 * `transactionPasskeyConfirmation`, the only switch: the app has none of its own and follows `features` of
 * GET /v1/wallet/config; the owner's order of 2026-12-15). After the final review the page asks wallet-api for a challenge bound to the prepared
 * payment (`POST /v1/wallet/bitcoin/:blockchain/prepare/:prepareId/confirm/begin`), the passkey confirms it, and only
 * then the device signs; wallet-api queues the payment only with that confirmation. Every case runs for a wallet whose
 * passkey has PRF and for a password wallet (a passkey without PRF), which confirms with its passkey alone and is never
 * asked for its password while it is open.
 *
 * The cases run on the isolated loc build and wallet-api pair featureLocPair() picks from the switch set of the run (fixtures/hosted-
 * wallet.ts; compose.yml, "The isolated loc build on DEV's wallet-api profile"), not on the loc app; the case that
 * follows wallet-api's feature runs in both switch sets on the pair of STG's profile as well. Every case follows the switches it
 * depends on and never skips (confirmationOn): wallet-api's `transactionPasskeyConfirmation` of the pair, read from its
 * GET /v1/wallet/config; for a password wallet the password wallet of the app and of wallet-api; for a cancellation the
 * app switch `walletBitcoinCancel` and wallet-api's `bitcoinCancel`; for a sale the app switch `walletTradePages`. Each
 * position is recorded on the case for the switch report. While one is off the case proves that position and ends:
 * with `transactionPasskeyConfirmation` off the app changes nothing (a payment goes out with no begin, no ceremony and
 * no confirmation), and the other positions as confirmationOn says. A one-line switch change in wallet-api never needs a
 * change here.
 *
 * A ceremony is cancelled with the virtual authenticator's user verification off (the browser refuses it, as a person who
 * closes the passkey prompt), and it fails on wallet-api's side with the authenticator's answer that clears the
 * user-verified flag (wallet-api refuses an assertion without user verification). The submits that try to send without a
 * valid confirmation are the page's own submit requests, changed on their way (the confirmation left out, replaced by
 * another payment's, another account's, or made stale in wallet-api's database). A submit whose answer is lost is sent
 * from the test process to the pair's API (the local API of the isolated loc build, reachable from the test process as
 * it is; `pageApiFetch` of fixtures/hosted-wallet.ts), and the page's request is aborted. A cancellation starts
 * from the payment's row of the History, as a person opens it (there is no list of outgoing payments;
 * DFXswiss/app#2143).
 *
 * Owns no route: the /wallet routes are claimed by auth.spec.ts (registry/auth-account.ts).
 *
 * What the tests plant: a payment from the funding wallet of the regtest chain to the wallet's receive address and the
 * blocks the tests mine; for the sale, what passkey-wallet.spec.ts plants for it (a BitcoinRegtest deposit of the DFX
 * API, KYC level 50, personal data, a mail address, a limit and an IBAN of the account the wallet's own sign-in
 * opened); for the stale confirmation, the expiry of the challenge in wallet-api's database. Outcomes are checked on the
 * screen first, then
 * where they land: wallet-api's outbox (`btc_outgoing_transaction`), its prepared payments (`bitcoin_prepared_payment`),
 * its challenges (`passkey_challenge`) and the chain.
 *
 * The two positions of `transactionPasskeyConfirmation`: on, every case runs its function; off, every case proves that
 * the app sends what it sent before this feature (a signed submit without `confirmation`, no begin, no ceremony), and
 * the last case of each kind proves the position the pair has, either one. A submit without a confirmation against wallet-api on is
 * refused and nothing is queued (the case "refuses a submit without a confirmation" sends exactly that body). The state
 * the app could not load yet or cannot load (it confirms nothing then) is covered by the unit tests
 * (src/__tests__/wallet-client.test.ts, src/__tests__/passkey-transaction-gate.test.ts). Not covered here: a speed-up,
 * which does not exist in the app yet.
 */

import type { Browser, Locator, Page, Request, Route } from '@playwright/test';
import { expect, test, testEmail, trackRow, waitForRow } from './fixtures';
import { queryRows } from './fixtures/db';
import { cleanupCreatedData, createBankAccount, ensurePersonalDataComplete } from './fixtures/factories';
import { followSwitch, followWalletApiFeature } from './fixtures/feature-switches';
import {
  allowHostedNames,
  ensureLocalBuildPage,
  featureLocPair,
  HOSTED_RESOLVER_ARGS,
  type LocPair,
  pageApiFetch,
  openWalletAt,
} from './fixtures/hosted-wallet';
import { passwordWalletOn } from './fixtures/password-wallet';
import {
  backToDesk,
  expectDesk,
  fillSendAmount,
  installPrfAuthenticator,
  openReceiveAddress,
  openSendAmount,
  registerPasswordWallet,
  registerWallet,
  reloadUntilShown,
  walletPage,
  type VirtualPasskeyDevice,
} from './fixtures/passkey-wallet';
import { blockCount, mempoolTxids, mineBlocks, payTo, receivedSats, receiverAddress } from './fixtures/regtest';
import { expectWalletFeatureDisabled, WALLET_API_FEATURES_OF } from './fixtures/switch-off';
import { TEST_IBAN } from './fixtures/test-data';
import { reviewSale, walletSellFlowOn } from './fixtures/wallet-sell';
import {
  countPaymentConfirmations,
  isSubmit,
  setWalletApiReachable,
  waitFor,
  waitForAccountSynced,
  waitForChainTip,
  walletAccountOfCredential,
  walletApiFeatures,
  walletDb,
  whileSubmitUnreachable,
} from './fixtures/wallet-api';

test.use({ launchOptions: { args: [...HOSTED_RESOLVER_ARGS] } });

/**
 * The build and wallet-api pair of these cases (fixtures/hosted-wallet.ts, featureLocPair): with the switch set `test` the
 * isolated loc build on DEV's profile; with the switch set `prd` the one on STG's profile, whose wallet-api runs the
 * switches of Production.
 */
const ENV = featureLocPair();

/**
 * The pairs of the case that follows wallet-api's feature: the pair of the run and, in both switch sets, the one on
 * STG's profile, so a run with the set `test` also covers a wallet-api whose position differs from DEV's.
 */
const POSITION_ENVS: LocPair[] = ENV === 'locstg' ? [ENV] : [ENV, 'locstg'];
const PASSWORD = 'correct horse battery staple 42';

const CANCELLED = 'Not confirmed with your passkey. Nothing was sent.';
// wallet-api's own sentences of its refusals at submit (`userMessage`, DFXswiss/wallet-api#176), which the page shows.
const REFUSED = 'The confirmation of this payment is not valid. Nothing was sent.';
const REQUIRED = 'Please confirm this payment. Nothing was sent.';
// The cancel page's own sentence for a replacement wallet-api refused (passkey-cancel-payment.tsx, CANCEL_NOT_SENT).
const CANCEL_NOT_SENT = 'The cancellation was not sent. The payment is still waiting for confirmation.';

// CANCELLED_LAST: a cancelled ceremony (`setUserVerified(false)`) is the last ceremony of its case. After one ceremony
// the browser refused that way, Chromium's virtual authenticator refuses every later ceremony with NotAllowedError,
// also after `setUserVerified(true)` and a reload; a passkey moved to a fresh authenticator answers another PRF output.
// The next case runs in a new browser context with an authenticator of its own (e2e-stack/scripts/
// probe-virtual-authenticator.mjs; docs/test-architecture.md).

type Kind = 'prf' | 'password';
const KINDS: Kind[] = ['prf', 'password'];

/** A funded wallet on the build of the pair `env`, whose wallet-api decides the label of Send's recipient field. */
type Wallet = { page: Page; device: VirtualPasskeyDevice; accountId: string; address: string; env: LocPair };

type Outbox = { txid: string; status: string; replaces_txid: string | null; destination: string };

const outbox = (accountId: string) =>
  walletDb<Outbox>(
    `SELECT txid, status, replaces_txid, destination FROM btc_outgoing_transaction
     WHERE wallet_account_id = $1 ORDER BY created_at`,
    [accountId],
    ENV,
  );

/** Live prepared payments of the account: 0 once a payment that was not sent is released. */
const livePrepares = async (accountId: string) =>
  Number(
    (
      await walletDb<{ n: string }>(
        `SELECT count(*)::text AS n FROM bitcoin_prepared_payment
         WHERE wallet_account_id = $1 AND submitted_at IS NULL AND expires_at > now()`,
        [accountId],
        ENV,
      )
    )[0].n,
  );

/** Unused confirmation challenges of the account. */
const liveConfirmations = async (accountId: string) =>
  Number(
    (
      await walletDb<{ n: string }>(
        `SELECT count(*)::text AS n FROM passkey_challenge
         WHERE wallet_account_id = $1 AND purpose = 'confirm' AND expires_at > now()`,
        [accountId],
        ENV,
      )
    )[0].n,
  );

/** No password field shows: a password wallet is never asked for its password to confirm a transaction. */
async function expectNoPasswordPrompt(page: Page): Promise<void> {
  await expect(page.getByLabel('Password', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Unlock your wallet' })).toHaveCount(0);
}

/** A new wallet of `kind` on the build of the pair `env`, funded with 300 000 sats and synced. */
async function fundedWallet(page: Page, kind: Kind, name: string, env: LocPair = ENV): Promise<Wallet> {
  await allowHostedNames(page);
  const device = await installPrfAuthenticator(page, { prf: kind === 'prf' });
  await openWalletAt(page, await ensureLocalBuildPage(env));
  if (kind === 'prf') await registerWallet(page, name);
  // Kept unlocked on this device, so a reload (the sale) opens it with the passkey alone, as before this feature.
  else await registerPasswordWallet(page, name, PASSWORD, true);
  const address = await openReceiveAddress(page);
  await backToDesk(page, 'Receive');
  await payTo(address, 300_000);
  await mineBlocks(1);
  await waitForChainTip(await blockCount(), 60_000, env);
  const credentialId = await device.onlyCredentialId();
  const account = await waitFor(
    `the wallet-api of the pair (${env}) to store the passkey`,
    () => walletAccountOfCredential(credentialId, env),
    (row) => row !== undefined,
  );
  await waitForAccountSynced(account!.wallet_account_id, 90_000, env);
  return { page, device, accountId: account!.wallet_account_id, address, env };
}

/** Send, a destination and 15 000 sats, up to "Check the payment" with Confirm and send. */
async function reviewPayment(wallet: Wallet, destination: string): Promise<void> {
  const { page, env } = wallet;
  const amount = await openSendAmount(page, destination, env);
  // In the unit of the switch walletBtcAmount (followed in the switch set of the run).
  await fillSendAmount(amount, 15_000);
  await amount.getByRole('button', { name: 'Continue', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Check the payment' })).toBeVisible({ timeout: 30_000 });
  const confirm = page.getByTestId('passkey-send-review').getByRole('button', { name: 'Confirm and send' });
  const prepareError = page.getByTestId('passkey-send-review-error');
  for (let attempt = 0; ; attempt += 1) {
    await expect(confirm.or(prepareError)).toBeVisible({ timeout: 30_000 });
    if (await confirm.isVisible()) return;
    await expect(prepareError).toContainText('still being synchronised');
    expect(attempt, 'prepare still refused after the account was synced').toBeLessThan(5);
    await waitForAccountSynced(wallet.accountId, 90_000, env);
    await page.getByRole('button', { name: 'Try again' }).click();
  }
}

const confirmButton = (page: Page) =>
  page.getByTestId('passkey-send-review').getByRole('button', { name: 'Confirm and send' });

/**
 * From a payment that was not sent back to the desk, as a person goes back: Back of the review leads to the amount, the
 * page's Back there to the start of Send, and its Back to the desk.
 */
async function leaveFailedSend(page: Page): Promise<void> {
  await page.getByTestId('passkey-send-review').getByRole('button', { name: 'Back', exact: true }).click();
  await expect(page.getByTestId('passkey-send-amount')).toBeVisible({ timeout: 30_000 });
  await page.getByRole('button', { name: 'Back', exact: true }).first().click();
  await expect(walletPage(page, 'Send').getByRole('button', { name: 'Enter', exact: true })).toBeVisible({
    timeout: 30_000,
  });
  await backToDesk(page, 'Send');
}

/** A payment of 15 000 sats from the desk, sent and broadcast: the one a case then cancels. */
async function sentPayment(wallet: Wallet): Promise<Outbox> {
  await reviewPayment(wallet, await receiverAddress());
  await confirmButton(wallet.page).click();
  await expectSent(wallet.page);
  const [payment] = await waitFor(
    'the payment to be broadcast',
    () => outbox(wallet.accountId),
    (rows) => rows[0]?.status === 'broadcast',
  );
  return payment;
}

/**
 * The history row of a payment wallet-api still sends, by the status it names. There is no list of outgoing payments of
 * its own (passkey-cancel.spec.ts; DFXswiss/app#2143).
 */
function paymentRow(
  page: Page,
  status: string | RegExp = /Being sent|Sent, waiting for confirmation|Cancelling…/,
): Locator {
  return page.getByRole('region', { name: 'History' }).getByRole('button').filter({ hasText: status });
}

/** From the payment's page back to the desk and in again through its history row: wallet-api's answer anew. */
async function reopenPayment(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await expectDesk(page);
  const row = paymentRow(page).first();
  await expect(row).toBeVisible({ timeout: 30_000 });
  await row.click();
}

/**
 * The review of the sent payment's cancellation, opened as a person does: the desk offers no Cancel payment; the
 * payment's history row opens its transaction page, which offers it once wallet-api says the payment can be cancelled
 * (until then the person opens the payment again).
 */
async function openCancel(page: Page): Promise<Locator> {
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
  const review = page.getByTestId('passkey-cancel-payment');
  await expect(review.getByText('New network fee', { exact: true })).toBeVisible({ timeout: 30_000 });
  return review;
}

/** Closes the review of a cancellation and goes back to the desk. */
async function closeCancel(page: Page): Promise<void> {
  await page.getByTestId('passkey-cancel-payment').getByRole('button', { name: 'Close' }).click();
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await expectDesk(page);
}

/**
 * The wallet's sell page with a DFX account ready to trade and a deposit address, up to the one action that pays the
 * sale (saleReady, through makeTradeReady); answers that address.
 */
async function openSale(page: Page, wallet: Wallet): Promise<string> {
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await walletPage(page, 'Send').getByRole('button', { name: 'To bank', exact: true }).click();
  await expect(page).toHaveURL(/\/wallet\/sell(\?|$)/, { timeout: 60_000 });
  const deposit = await seedRegtestDeposit();
  // Ends with the reload of the sell page, up to the action that pays the sale (reloadSell).
  await makeTradeReady(page, wallet.address);
  return deposit;
}

/**
 * The sell page up to the person's one action that pays the sale. With the wallet's own sale (walletSellFlowOn of
 * fixtures/wallet-sell.ts: the switches walletTradePages and walletSellFlow of the test switch set, recorded on the
 * case) that is the review of the exact quote; while it is off, the app's sell form with its payment text.
 */
async function saleReady(page: Page): Promise<void> {
  if (walletSellFlowOn()) await reviewSale(page);
  else await expect(walletPage(page, 'Sell').getByTestId('wallet-sell-info')).toBeVisible({ timeout: 60_000 });
}

// The person's one action that pays the sale: "Sell now" of the review of the wallet's own sale, or the button of the
// app's sell form.
const completeSale = (page: Page) =>
  walletSellFlowOn()
    ? walletPage(page, 'Check the sale').getByRole('button', { name: 'Sell now' })
    : walletPage(page, 'Sell').getByRole('button', { name: 'Complete transaction in your wallet' });

/** The paid sale: the confirmation of the wallet's own sale, or the completion of the app's sell form. */
async function expectSold(page: Page): Promise<void> {
  if (walletSellFlowOn()) {
    await expect(page.getByTestId('wallet-sell-done')).toBeVisible({ timeout: 90_000 });
    await expect(page.getByText('Payout in preparation')).toBeVisible();
  } else {
    await expect(page.getByText(/Nice! You are all set!/)).toBeVisible({ timeout: 90_000 });
  }
}

/** A sent payment of the desk: Payment sent, then back to the desk. */
async function expectSent(page: Page): Promise<void> {
  const done = page.getByTestId('passkey-send-done');
  await expect(done.getByRole('status')).toHaveText('Payment sent', { timeout: 60_000 });
  await done.getByRole('button', { name: 'Done' }).click();
  await expectDesk(page);
}

/** The body of the page's next signed submit, changed by `change` on its way to wallet-api; answers what it sent. */
async function changeNextSubmit(
  page: Page,
  change: (body: Record<string, unknown>) => Promise<Record<string, unknown>> | Record<string, unknown>,
): Promise<{ sent: () => Record<string, unknown> | undefined }> {
  let sent: Record<string, unknown> | undefined;
  const handler = async (route: Route, request: Request) => {
    const body = request.postDataJSON() as Record<string, unknown>;
    if (sent !== undefined || typeof body?.transactionHex !== 'string') return route.continue();
    sent = await change(body);
    await page.unroute(isSubmit, handler);
    await route.continue({ postData: JSON.stringify(sent) });
  };
  await page.route(isSubmit, handler);
  return { sent: () => sent };
}

/** The confirmation of the page's next signed submit, which is stopped before it reaches wallet-api. */
async function captureConfirmation(page: Page): Promise<() => unknown> {
  let confirmation: unknown;
  await page.route(isSubmit, async (route, request) => {
    const body = request.postDataJSON() as { transactionHex?: string; confirmation?: unknown };
    if (typeof body?.transactionHex === 'string' && confirmation === undefined) confirmation = body.confirmation;
    await route.abort('failed');
  });
  return () => confirmation;
}

test.describe('Passkey wallet: every transaction is confirmed with the passkey', () => {
  test.beforeEach(async () => {
    await setWalletApiReachable(true, ENV);
  });

  test.afterAll(async () => {
    await cleanupCreatedData();
  });

  for (const kind of KINDS) {
    test(`${kind}: a payment is signed and sent only after one passkey confirmation of exactly this payment`, async ({
      page,
    }) => {
      test.setTimeout(360_000);
      if (!(await confirmationOn(page, kind))) return;
      const wallet = await fundedWallet(page, kind, `E2E confirm send ${kind}`);
      const confirmations = countPaymentConfirmations(page);
      const destination = await receiverAddress();
      await reviewPayment(wallet, destination);
      expect(confirmations()).toBe(0);
      const submitted = await changeNextSubmit(page, (body) => body);
      await confirmButton(page).click();
      await expectNoPasswordPrompt(page);
      await expectSent(page);
      expect(confirmations()).toBe(1);
      expect(submitted.sent()).toMatchObject({ confirmation: { challengeId: expect.any(String) } });
      const [row] = await waitFor(
        'the payment to be broadcast',
        () => outbox(wallet.accountId),
        (rows) => rows[0]?.status === 'broadcast',
      );
      expect(row.destination).toBe(destination);
      expect(await mempoolTxids()).toContain(row.txid);
      // The confirmation was used up with the payment.
      expect(await liveConfirmations(wallet.accountId)).toBe(0);
    });

    test(`${kind}: a cancelled or failed confirmation sends nothing, releases the payment and says so`, async ({
      page,
    }) => {
      test.setTimeout(420_000);
      if (!(await confirmationOn(page, kind))) return;
      const wallet = await fundedWallet(page, kind, `E2E confirm refused ${kind}`);
      const destination = await receiverAddress();

      // Failed on wallet-api's side: the passkey answers without user verification. wallet-api queues nothing, the
      // prepared payment is released and the page shows wallet-api's sentence.
      await reviewPayment(wallet, destination);
      await wallet.device.setBadUserVerification(true);
      await confirmButton(page).click();
      await expect(page.getByText(REFUSED)).toBeVisible({ timeout: 60_000 });
      await wallet.device.setBadUserVerification(false);
      await expect(page.getByRole('button', { name: 'Try again' })).toHaveCount(0);
      expect(await outbox(wallet.accountId)).toEqual([]);
      await waitFor(
        'the prepared payment to be released',
        () => livePrepares(wallet.accountId),
        (n) => n === 0,
      );

      // Cancelled: the person does not confirm with the passkey. Nothing is signed; the prepared payment is released.
      // The last ceremony of the case: after a refused one, Chromium's virtual authenticator refuses every later
      // ceremony (CANCELLED_LAST).
      await leaveFailedSend(page);
      await reviewPayment(wallet, destination);
      await wallet.device.setUserVerified(false);
      await confirmButton(page).click();
      await expect(page.getByText(CANCELLED)).toBeVisible({ timeout: 60_000 });
      await expectNoPasswordPrompt(page);
      expect(await outbox(wallet.accountId)).toEqual([]);
      await waitFor(
        'the prepared payment to be released',
        () => livePrepares(wallet.accountId),
        (n) => n === 0,
      );
    });

    test(`${kind}: wallet-api refuses a submit without a confirmation, with another payment's, a used or a stale one`, async ({
      page,
    }) => {
      test.setTimeout(480_000);
      if (!(await confirmationOn(page, kind))) return;
      const wallet = await fundedWallet(page, kind, `E2E confirm forged ${kind}`);
      const destination = await receiverAddress();

      // Without a confirmation: a script in the page that submits the signed payment without it.
      await reviewPayment(wallet, destination);
      await changeNextSubmit(page, ({ confirmation: _left, ...body }) => body);
      await confirmButton(page).click();
      await expect(page.getByText(REQUIRED)).toBeVisible({ timeout: 60_000 });
      expect(await outbox(wallet.accountId)).toEqual([]);

      // A first payment goes through; its confirmation is kept to be replayed.
      await leaveFailedSend(page);
      await reviewPayment(wallet, destination);
      const first = await changeNextSubmit(page, (body) => body);
      await confirmButton(page).click();
      await expectSent(page);
      const used = first.sent()?.confirmation;
      expect(used).toBeDefined();
      await waitFor(
        'the first payment',
        () => outbox(wallet.accountId),
        (rows) => rows.length === 1,
      );

      // Another payment with the first one's confirmation: used up, and bound to the other payment.
      await reviewPayment(wallet, destination);
      await changeNextSubmit(page, (body) => ({ ...body, confirmation: used }));
      await confirmButton(page).click();
      await expect(page.getByText(REFUSED)).toBeVisible({ timeout: 60_000 });
      expect(await outbox(wallet.accountId)).toHaveLength(1);

      // Its own confirmation, made stale in wallet-api's database before the submit arrives.
      await leaveFailedSend(page);
      await reviewPayment(wallet, destination);
      await changeNextSubmit(page, async (body) => {
        const { challengeId } = body.confirmation as { challengeId: string };
        await walletDb(
          `UPDATE passkey_challenge SET expires_at = now() - interval '1 second' WHERE id = $1`,
          [challengeId],
          ENV,
        );
        return body;
      });
      await confirmButton(page).click();
      await expect(page.getByText(REFUSED)).toBeVisible({ timeout: 60_000 });
      expect(await outbox(wallet.accountId)).toHaveLength(1);
    });

    test(`${kind}: a submit with the confirmation of another account is refused`, async ({ page, browser }) => {
      test.setTimeout(600_000);
      if (!(await confirmationOn(page, kind))) return;
      const wallet = await fundedWallet(page, kind, `E2E confirm account ${kind}`);
      const destination = await receiverAddress();
      const otherConfirmation = await confirmationOfAnotherAccount(browser, destination);

      await reviewPayment(wallet, destination);
      await changeNextSubmit(page, (body) => ({ ...body, confirmation: otherConfirmation }));
      await confirmButton(page).click();
      await expect(page.getByText(REFUSED)).toBeVisible({ timeout: 60_000 });
      expect(await outbox(wallet.accountId)).toEqual([]);
    });

    test(`${kind}: a payment whose submit got no answer is submitted again without a second confirmation`, async ({
      page,
    }) => {
      test.setTimeout(420_000);
      if (!(await confirmationOn(page, kind))) return;
      const wallet = await fundedWallet(page, kind, `E2E confirm retry ${kind}`);
      const confirmations = countPaymentConfirmations(page);
      const destination = await receiverAddress();

      // The submit never reaches wallet-api: Try again sends the same signed payment with the same confirmation.
      await reviewPayment(wallet, destination);
      await whileSubmitUnreachable(
        page,
        async () => {
          await confirmButton(page).click();
          await expect(page.getByTestId('passkey-send-confirmed-error')).toContainText(
            'The payment may have been sent.',
            {
              timeout: 90_000,
            },
          );
        },
        ENV,
      );
      await page.getByRole('button', { name: 'Try again' }).click();
      await expectSent(page);
      expect(confirmations()).toBe(1);

      // wallet-api queued the payment but its answer is lost: Try again gets wallet-api's answer of the queued payment;
      // the confirmation is used up already, and no second ceremony is asked. The submit goes from this process to the
      // build's API (pageApiFetch: the local API of the isolated loc build, or the front-api behind a hosted API name,
      // which only the browser resolves), and its answer never reaches the page.
      await reviewPayment(wallet, destination);
      let lost = true;
      const lostAnswers: number[] = [];
      const loseAnswers = async (route: Route, request: Request) => {
        if (!lost) return route.continue();
        const answer = await route.fetch(pageApiFetch(request));
        lostAnswers.push(answer.status());
        await route.abort('failed');
      };
      await page.route(isSubmit, loseAnswers);
      await confirmButton(page).click();
      await expect(page.getByTestId('passkey-send-confirmed-error')).toContainText('The payment may have been sent.', {
        timeout: 120_000,
      });
      lost = false;
      await page.unroute(isSubmit, loseAnswers);
      // wallet-api answered the first lost submit: it queued the payment.
      expect(lostAnswers[0], 'wallet-api answered the lost submit').toBeGreaterThanOrEqual(200);
      expect(lostAnswers[0]).toBeLessThan(300);
      await waitFor(
        'the payment whose answer was lost to be queued',
        () => outbox(wallet.accountId),
        (rows) => rows.length === 2,
      );
      expect(await liveConfirmations(wallet.accountId)).toBe(0);
      await page.getByRole('button', { name: 'Try again' }).click();
      await expectSent(page);
      expect(confirmations()).toBe(2);
      await expectNoPasswordPrompt(page);
      const rows = await waitFor(
        'both payments',
        () => outbox(wallet.accountId),
        (found) => found.length === 2 && found.every((row) => row.status === 'broadcast'),
      );
      expect(new Set(rows.map((row) => row.txid)).size).toBe(2);
    });

    test(`${kind}: cancelling a payment is confirmed with the passkey; a failed confirmation sends no replacement`, async ({
      page,
    }) => {
      test.setTimeout(480_000);
      if (!(await confirmationOn(page, kind, 'cancel'))) return;
      const wallet = await fundedWallet(page, kind, `E2E confirm cancel ${kind}`);
      const payment = await sentPayment(wallet);
      const confirmations = countPaymentConfirmations(page);

      // Failed on wallet-api's side: no replacement, released, and the cancel page says so in its own words.
      let review = await openCancel(page);
      await wallet.device.setBadUserVerification(true);
      await review.getByRole('button', { name: 'Cancel payment' }).click();
      await expect(review.getByRole('alert')).toHaveText(CANCEL_NOT_SENT, { timeout: 60_000 });
      await wallet.device.setBadUserVerification(false);
      expect((await outbox(wallet.accountId)).map((row) => row.txid)).toEqual([payment.txid]);
      await waitFor(
        'the prepared cancellation to be released',
        () => livePrepares(wallet.accountId),
        (n) => n === 0,
      );
      await closeCancel(page);

      // Confirmed: the replacement is sent.
      review = await openCancel(page);
      await review.getByRole('button', { name: 'Cancel payment' }).click();
      await expect(page.getByText('The cancellation was sent. Its status is shown on this page.')).toBeVisible({
        timeout: 60_000,
      });
      await expectNoPasswordPrompt(page);
      const rows = await waitFor(
        'the replacement to be broadcast',
        () => outbox(wallet.accountId),
        (found) => found.some((row) => row.replaces_txid === payment.txid && row.status === 'broadcast'),
      );
      expect(rows.filter((row) => row.replaces_txid === payment.txid)).toHaveLength(1);
      expect(confirmations()).toBe(2);
    });

    test(`${kind}: a cancelled confirmation of a cancellation sends no replacement`, async ({ page }) => {
      test.setTimeout(480_000);
      if (!(await confirmationOn(page, kind, 'cancel'))) return;
      const wallet = await fundedWallet(page, kind, `E2E confirm cancel cancelled ${kind}`);
      const payment = await sentPayment(wallet);

      // The person does not confirm: no replacement, the prepared one is released. The last ceremony of the case
      // (CANCELLED_LAST).
      const review = await openCancel(page);
      await wallet.device.setUserVerified(false);
      await review.getByRole('button', { name: 'Cancel payment' }).click();
      await expect(review.getByRole('alert')).toHaveText(CANCELLED, { timeout: 60_000 });
      expect((await outbox(wallet.accountId)).map((row) => row.txid)).toEqual([payment.txid]);
      await waitFor(
        'the prepared cancellation to be released',
        () => livePrepares(wallet.accountId),
        (n) => n === 0,
      );
    });

    test(`${kind}: a sale to DFX is confirmed with the passkey; a failed confirmation sends nothing`, async ({
      page,
    }) => {
      test.setTimeout(600_000);
      if (!(await confirmationOn(page, kind, 'sale'))) return;
      const wallet = await fundedWallet(page, kind, `E2E confirm sell ${kind}`);
      const confirmations = countPaymentConfirmations(page);
      const deposit = await openSale(page, wallet);

      // Failed on wallet-api's side: nothing goes to the deposit address, the payment is released, and the page shows
      // wallet-api's sentence.
      await wallet.device.setBadUserVerification(true);
      await completeSale(page).click();
      await expect(page.getByText(REFUSED)).toBeVisible({ timeout: 90_000 });
      await wallet.device.setBadUserVerification(false);
      expect(await outbox(wallet.accountId)).toEqual([]);
      await waitFor(
        'the prepared sale to be released',
        () => livePrepares(wallet.accountId),
        (n) => n === 0,
      );

      // Confirmed: the wallet pays the deposit address.
      await reloadSell(page);
      await completeSale(page).click();
      await expectSold(page);
      await expectNoPasswordPrompt(page);
      const [sent] = await waitFor(
        'the sale to be broadcast',
        () => outbox(wallet.accountId),
        (rows) => rows[0]?.status === 'broadcast',
      );
      expect(sent.destination).toBe(deposit);
      expect(await mempoolTxids()).toContain(sent.txid);
      await mineBlocks(1);
      await expect.poll(() => receivedSats(deposit, 1), { timeout: 60_000 }).toBeGreaterThan(0);
      expect(confirmations()).toBe(2);
    });

    test(`${kind}: a cancelled confirmation of a sale to DFX sends nothing`, async ({ page }) => {
      test.setTimeout(600_000);
      if (!(await confirmationOn(page, kind, 'sale'))) return;
      const wallet = await fundedWallet(page, kind, `E2E confirm sell cancelled ${kind}`);
      await openSale(page, wallet);

      // The person does not confirm: nothing goes to the deposit address, the payment is released. The last ceremony
      // of the case (CANCELLED_LAST).
      await wallet.device.setUserVerified(false);
      await completeSale(page).click();
      await expect(page.getByText(CANCELLED)).toBeVisible({ timeout: 90_000 });
      expect(await outbox(wallet.accountId)).toEqual([]);
      await waitFor(
        'the prepared sale to be released',
        () => livePrepares(wallet.accountId),
        (n) => n === 0,
      );
    });
  }

  for (const env of POSITION_ENVS) {
    const pair = env === ENV ? '' : ' (STG’s profile)';
    for (const kind of KINDS) {
      test(`${kind}: a payment follows wallet-api’s feature: one confirmation while on; while off nothing changes, no begin, no ceremony, no confirmation${pair}`, async ({
        page,
      }) => {
        test.setTimeout(420_000);
        await setWalletApiReachable(true, env);
        // The position the pair's wallet-api has, either one (no skip): confirmationOn proves the position off, the
        // rest of the case the position on.
        if (!(await confirmationOn(page, kind, undefined, env))) return;
        const wallet = await fundedWallet(page, kind, `E2E confirm position ${kind}`, env);
        const confirmations = countPaymentConfirmations(page);
        await reviewPayment(wallet, await receiverAddress());
        const submitted = await changeNextSubmit(page, (body) => body);
        await confirmButton(page).click();
        await expectSent(page);
        expect(confirmations()).toBe(1);
        expect(submitted.sent()).toMatchObject({ confirmation: { challengeId: expect.any(String) } });
        await expectNoPasswordPrompt(page);
      });
    }
  }
});

/**
 * The switches a case depends on, on the pair `env`, followed and recorded on the case (no skip). Returns true while all are on, and the
 * case runs its function. Otherwise it proves on `page` the position it found and returns false, and the case ends:
 * - a password wallet with the password wallet off in the app or in wallet-api: passwordWalletOn proves that a passkey
 *   without PRF holds no wallet;
 * - wallet-api's `transactionPasskeyConfirmation` off: a payment of a funded wallet goes out with no begin, no ceremony
 *   and no confirmation, also while the authenticator would refuse a ceremony (expectUnconfirmedPayment);
 * - `cancel`, the app switch walletBitcoinCancel off: the transaction page of a sent payment offers no Cancel payment;
 *   wallet-api's bitcoinCancel off: wallet-api refuses the cancel route with 403 `WalletFeatureDisabled`;
 * - `sale`, the app switch walletTradePages off: To bank hands off to the app's earlier /sell, and the wallet's own sell
 *   page shows no form.
 * Every position is recorded before the first proof (no short circuit), so the switch report sees each one.
 */
async function confirmationOn(page: Page, kind: Kind, needs?: 'cancel' | 'sale', env: LocPair = ENV): Promise<boolean> {
  const features = await walletApiFeatures(env);
  const confirmation = followWalletApiFeature(features, 'transactionPasskeyConfirmation');
  const cancelApp = needs === 'cancel' ? followSwitch('walletBitcoinCancel') : true;
  const cancelApi = needs === 'cancel' ? followWalletApiFeature(features, 'bitcoinCancel') : true;
  const tradePages = needs === 'sale' ? followSwitch('walletTradePages') : true;
  if (kind === 'password' && !(await passwordWalletOn(page, undefined, env))) return false;
  if (!confirmation) {
    await expectUnconfirmedPayment(page, kind, env);
    return false;
  }
  if (!cancelApi) {
    await expectWalletFeatureDisabled(WALLET_API_FEATURES_OF.walletBitcoinCancel.bitcoinCancel, env);
    return false;
  }
  if (!cancelApp) {
    const wallet = await fundedWallet(page, kind, `E2E confirm cancel off ${kind}`, env);
    await sentPayment(wallet);
    // The payment's history row opens its Bitcoin page (as passkey-cancel.spec.ts does), which offers no Cancel payment.
    const row = paymentRow(page, 'Sent, waiting for confirmation');
    await reloadUntilShown(page, row);
    await row.first().click();
    await expect(page.getByRole('heading', { level: 1, name: 'Sent Bitcoin', exact: true })).toBeVisible({
      timeout: 30_000,
    });
    await expect(page.getByRole('button', { name: 'Cancel payment' })).toHaveCount(0);
    return false;
  }
  if (!tradePages) {
    await fundedWallet(page, kind, `E2E confirm sale off ${kind}`, env);
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    await walletPage(page, 'Send').getByRole('button', { name: 'To bank', exact: true }).click();
    await expect.poll(() => new URL(page.url()).pathname, { timeout: 60_000 }).toBe('/sell');
    await expect(walletPage(page, 'Sell')).toHaveCount(0);
    return false;
  }
  return true;
}

/**
 * The position off of wallet-api's `transactionPasskeyConfirmation`: the app sends what it sent before this feature. The
 * authenticator would refuse a ceremony now; the payment goes out all the same, because none runs: no begin, no
 * confirmation in the submit, and no password prompt.
 */
async function expectUnconfirmedPayment(page: Page, kind: Kind, env: LocPair): Promise<void> {
  const wallet = await fundedWallet(page, kind, `E2E confirm off ${kind}`, env);
  const confirmations = countPaymentConfirmations(page);
  await reviewPayment(wallet, await receiverAddress());
  await wallet.device.setUserVerified(false);
  const submitted = await changeNextSubmit(page, (body) => body);
  await confirmButton(page).click();
  await expectSent(page);
  await wallet.device.setUserVerified(true);
  expect(confirmations()).toBe(0);
  expect(submitted.sent()).not.toHaveProperty('confirmation');
  await expectNoPasswordPrompt(page);
}

/**
 * The confirmation of a payment of another account: a second wallet in a browser context of its own reviews a payment,
 * confirms it with its own passkey, and its submit is stopped before it reaches wallet-api.
 */
async function confirmationOfAnotherAccount(browser: Browser, destination: string): Promise<unknown> {
  const context = await browser.newContext();
  const other = await context.newPage();
  try {
    const wallet = await fundedWallet(other, 'prf', 'E2E confirm other account');
    await reviewPayment(wallet, destination);
    const captured = await captureConfirmation(other);
    await confirmButton(other).click();
    await expect.poll(() => captured(), { timeout: 60_000 }).toBeDefined();
    return captured();
  } finally {
    await context.close();
  }
}

/** An unused BitcoinRegtest deposit of the DFX API (as passkey-wallet.spec.ts plants it for a sale). */
async function seedRegtestDeposit(): Promise<string> {
  await queryRows(
    `DELETE FROM deposit d WHERE d.blockchains = 'BitcoinRegtest'
     AND NOT EXISTS (SELECT 1 FROM deposit_route r WHERE r."depositId" = d.id)`,
  );
  const address = await receiverAddress();
  const [row] = await queryRows<{ id: number }>(
    `INSERT INTO deposit (address, blockchains, created, updated) VALUES ($1, 'BitcoinRegtest', NOW(), NOW()) RETURNING id`,
    [address],
  );
  trackRow('deposit', row.id);
  return address;
}

/**
 * The wallet's DFX account ready to sell (as passkey-wallet.spec.ts makes it with `sell`), then a reload and the passkey
 * sign-in. A sell quote needs every KYC data field of the account, the mail among them (the API's
 * `UserData.isDataComplete`; without it the quote answers KycDataRequired and the sell page offers "Enter user data");
 * a passkey wallet signs in by its address and has none, so the account gets one (addSellMail of passkey-wallet.spec.ts).
 */
async function makeTradeReady(page: Page, address: string): Promise<void> {
  const user = await waitForRow<{ id: number; userDataId: number }>(
    `SELECT id, "userDataId" AS "userDataId" FROM "user" WHERE address = $1`,
    [address],
    30000,
  );
  trackRow('user_data', user.userDataId);
  await queryRows(`UPDATE user_data SET "kycLevel" = 50, "depositLimit" = 1000000 WHERE id = $1`, [user.userDataId]);
  await ensurePersonalDataComplete(user.userDataId, {});
  await queryRows(`UPDATE user_data SET mail = $1 WHERE id = $2`, [testEmail('passkey-confirm-sell'), user.userDataId]);
  const jwt = await page.evaluate(() => window.localStorage.getItem('dfx.authenticationToken'));
  expect(jwt).toBeTruthy();
  await createBankAccount(jwt as string, { iban: TEST_IBAN, label: 'Wallet confirm BA' });
  await reloadSell(page);
}

/**
 * Reloads the wallet's sell page and waits for it up to the action that pays the sale (saleReady). Where the harness's
 * wallet-api has `sessionReloadSecret` on, the reload opens the wallet again by itself (CONTRIBUTING.md, "Reload of the
 * DFX Web Wallet"); where the page asks for the passkey instead, the person signs in with it.
 */
async function reloadSell(page: Page): Promise<void> {
  await page.reload();
  const login = page.getByRole('button', { name: 'Log in' });
  const form = walletPage(page, 'Sell').getByTestId(walletSellFlowOn() ? 'wallet-sell-form' : 'wallet-sell-info');
  await expect(login.or(form).first()).toBeVisible({ timeout: 60_000 });
  if (await login.isVisible()) await login.click();
  await expect(form).toBeVisible({ timeout: 60_000 });
  await saleReady(page);
}
