/**
 * The amount of a payment of the passkey wallet in BTC or sats against the real wallet-api (switch `walletBtcAmount` of
 * the app, followed in the switch set of the run): the visitor types the amount in BTC (the default) or in sats and
 * switches between them; wallet-api always receives whole sats, and «Check the payment» and «Payment sent» show the
 * amount in the unit chosen. The glass design (switch walletGlassDesign) offers BTC and the display currency instead of
 * sats; its cases switch to CHF and back, which keeps the sats of the typed BTC.
 * The text is read on its digits only: '.' is always a decimal separator, ',' only where the app language or a language
 * of the browser writes it so, and at most 8 decimals; anything else is no amount. An amount below the dust limit of the
 * recipient is refused at the amount field in the unit typed; whether the balance pays the amount and the fee is
 * wallet-api's answer, in its words. Send everything pays the whole balance less the fee, and a new prepare frees the
 * coins of the one before (wallet-api#135, wallet-api#94). With walletFiatAmount the unit chip also offers
 * the display currencies; the way back to BTC keeps the sats (their own case: passkey-fiat-values.spec.ts).
 *
 * The cases run on the isolated loc build of the app (compose.yml frontend-locdev: a local API, BitcoinRegtest) on
 * http://localhost:3005 against wallet-api of DEV's profile (wallet-api-locdev) behind front-api-locdev (compose.yml,
 * "The isolated loc build on DEV's wallet-api profile"), with a PRF passkey of the Chromium virtual authenticator and, where
 * named, a passkey without PRF (a password account). The browser's language is en-US (test.use below), so in English
 * only '.' separates decimals.
 *
 * Owns no route: the /wallet routes are claimed by auth.spec.ts (registry/auth-account.ts).
 *
 * What the tests plant: a payment from the funding wallet of the regtest chain to the wallet's receive address, and the
 * block that confirms it (fixtures/passkey-send-flow.ts). Outcomes are checked on the screen first, then where they
 * land: wallet-api's prepared payments (`bitcoin_prepared_payment`), its outbox (`btc_outgoing_transaction`) and the
 * chain.
 */

import type { Locator, Page, Response } from '@playwright/test';
import { expect, test } from './fixtures';
import { HOSTED_RESOLVER_ARGS } from './fixtures/hosted-wallet';
import {
  broadcastPayments,
  confirmAndSend,
  ENGLISH_REVIEW,
  ENV,
  expectNoBtcAmount,
  fiatOf,
  followAppSwitch,
  fundedWallet,
  GERMAN_REVIEW,
  outbox,
  passwordWalletOn,
  preparedPayments,
  preparedReview,
  reviewFeeSats,
  switchAmountUnit,
} from './fixtures/passkey-send-flow';
import {
  backToAmount,
  chooseDeskAction,
  glassOn,
  openSendAmount,
  SEND_RECIPIENT_LABEL,
  sendAmountStep,
  sendContinue,
  sendRecipientLabel,
} from './fixtures/passkey-wallet';
import { bitcoinRpc, mempoolTxids, receivedSats, receiverAddress } from './fixtures/regtest';
import { setWalletApiReachable, waitFor, waitForAccountSynced, walletApiConfig } from './fixtures/wallet-api';

/** The German labels of Send's manual recipient field (src/translations/languages/de.json). */
const GERMAN_RECIPIENT_LABEL: Readonly<Record<string, string>> = {
  [SEND_RECIPIENT_LABEL.bitcoin]: 'Bitcoin-Adresse',
  [SEND_RECIPIENT_LABEL.any]: 'Adresse oder Rechnung',
};

/** The visitor's way to another unit and back to BTC: sats, or CHF in the glass design, which offers no sats. */
function otherUnit(): string {
  return glassOn() ? 'Amount (CHF)' : 'Amount (sats)';
}

/** The note of the amount field below the dust limit. */
function dustNote(step: Locator): Locator {
  return step.getByTestId(glassOn() ? 'passkey-send-amount-note' : 'passkey-send-dust');
}

/** wallet-api's answer to the page's next prepare (start it before the tap that prepares). */
function prepareAnswer(page: Page): Promise<Response> {
  return page.waitForResponse(
    (response) =>
      response.request().method() === 'POST' &&
      /\/v1\/wallet\/bitcoin\/[^/]+\/prepare$/.test(new URL(response.url()).pathname),
    { timeout: 60_000 },
  );
}

// A step that cannot happen fails within a minute instead of at the end of the case.
test.use({ launchOptions: { args: [...HOSTED_RESOLVER_ARGS] }, locale: 'en-US', actionTimeout: 60_000 });

test.describe('Passkey wallet: the amount in BTC or sats with wallet-api', () => {
  test.beforeEach(async () => {
    await setWalletApiReachable(true, ENV);
  });

  for (const kind of ['prf', 'password'] as const) {
    test(`${kind} account: BTC switched to sats and back reaches wallet-api as whole sats, and review and result keep the unit`, async ({
      page,
    }) => {
      test.setTimeout(480_000);
      if (kind === 'password' && !(await passwordWalletOn(page, `E2E amount unit ${kind}`))) return;
      const { accountId } = await fundedWallet(page, `E2E amount unit ${kind}`, kind);
      const destination = await receiverAddress();
      if (!followAppSwitch('walletBtcAmount')) return expectNoBtcAmount(page, destination);
      const step = await openSendAmount(page, destination, ENV);

      // The amount step opens in BTC with the balance in BTC.
      const btc = step.getByLabel('Amount (BTC)');
      await expect(btc).toHaveValue('');
      await expect(step.getByText('Available 0.002 BTC', { exact: true })).toBeVisible();
      await btc.fill('0.00012345');
      // The switch converts the digits exactly, both ways, and the balance follows the unit. Back to BTC the chip passes
      // the display currencies of walletFiatAmount while it is on and keeps the sats.
      const typed = glassOn() ? fiatOf(12_345) : '12345';
      await expect(await switchAmountUnit(step, otherUnit())).toHaveValue(typed);
      await expect(
        step.getByText(glassOn() ? /^Available ≈ CHF\s145\.02$/ : 'Available 200000 sats', { exact: true }),
      ).toBeVisible();
      await expect(await switchAmountUnit(step, 'Amount (BTC)')).toHaveValue('0.00012345');
      await switchAmountUnit(step, otherUnit());

      // In the other unit: wallet-api prepared exactly 12 345 sats, and the review shows sats where they were typed.
      await sendContinue(step).click();
      let review = await preparedReview(page, accountId);
      if (glassOn()) {
        await expect(review.getByTestId('passkey-review-amount')).toHaveText('0.00012345 BTC');
      } else {
        await expect(review.getByText('12345 sats', { exact: true })).toBeVisible();
        await expect(review.getByText('0.00012345 BTC', { exact: true })).toHaveCount(0);
      }
      const [first] = await preparedPayments(accountId);
      expect(first.amount).toBe('12345');

      // Back keeps the amount in its unit; in BTC the review shows BTC and the result too.
      await backToAmount(page, review);
      await expect(step.getByLabel(otherUnit())).toHaveValue(typed);
      await expect(await switchAmountUnit(step, 'Amount (BTC)')).toHaveValue('0.00012345');
      await sendContinue(step).click();
      review = await preparedReview(page, accountId);
      await expect(review.getByText('0.00012345 BTC', { exact: true })).toBeVisible();
      const fee = await reviewFeeSats(review);
      const done = await confirmAndSend(page, review);
      await expect(done.getByText('0.00012345 BTC', { exact: true })).toBeVisible();

      // wallet-api got whole sats: its outbox, the mempool and the receiver hold 12 345 sats.
      const [sent] = await broadcastPayments(accountId);
      expect(sent).toMatchObject({ amount: '12345', destination, fee: String(fee) });
      expect(await mempoolTxids()).toContain(sent.txid);
      expect(await receivedSats(destination, 0)).toBe(12_345);
    });
  }

  test('a text that is no BTC amount is refused, dust is refused at the field, the whole balance in wallet-api words', async ({
    page,
  }) => {
    test.setTimeout(480_000);
    const { accountId } = await fundedWallet(page, 'E2E amount edges');
    const destination = await receiverAddress();
    if (!followAppSwitch('walletBtcAmount')) return expectNoBtcAmount(page, destination);
    const step = await openSendAmount(page, destination, ENV);
    const field = step.getByLabel('Amount (BTC)');
    const proceed = sendContinue(step);

    // No amount in English: a comma (the browser is en-US), nine decimals, two separators, a sign, an exponent, letters.
    for (const text of ['0,0001', '0.000000001', '0.0.1', '-0.0001', '1e-4', 'abc', '.']) {
      await field.fill(text);
      await expect(proceed, `Continue for ${JSON.stringify(text)}`).toBeDisabled();
      // Switching the unit clears a text that names no amount instead of reading it as another one.
      await expect(await switchAmountUnit(step, otherUnit())).toHaveValue('');
      await expect(await switchAmountUnit(step, 'Amount (BTC)')).toHaveValue('');
    }
    // A leading separator and trailing zeros name the same amount: '.00015000' is 15 000 sats.
    await field.fill('.00015000');
    await expect(await switchAmountUnit(step, otherUnit())).toHaveValue(glassOn() ? fiatOf(15_000) : '15000');
    await expect(await switchAmountUnit(step, 'Amount (BTC)')).toHaveValue('0.00015');

    // 293 sats are below the dust limit of the P2WPKH destination (294 sats): refused at the amount field in BTC, and
    // nothing goes to wallet-api.
    await field.fill('0.00000293');
    await expect(dustNote(step)).toHaveText('This amount is too small to send. The minimum is 0.00000294 BTC.');
    await expect(field).toHaveAttribute('aria-invalid', 'true');
    await expect(proceed).toBeDisabled();
    expect(await preparedPayments(accountId)).toHaveLength(0);

    // 294 sats are the dust limit itself: the field takes them. (Whether wallet-api prepares them depends on its fee at
    // the preselected rate, which it refuses above the amount, FeeExceedsAmount; the case asserts no outcome of that.)
    const error = page.getByTestId('passkey-send-review-error');
    await field.fill('0.00000294');
    // The note of the glass design keeps its place without a text.
    if (glassOn()) await expect(dustNote(step)).toHaveText('');
    else await expect(dustNote(step)).toHaveCount(0);
    await expect(field).not.toHaveAttribute('aria-invalid', 'true');
    await expect(proceed).toBeEnabled();

    // The whole balance is not enough with the fee: wallet-api says so, without Try again. While the sync service has
    // not read an address Send asked about, prepare answers 409 AccountSyncPending first (with Try again): the case
    // waits until the account is synced and tries again, as preparedReview does.
    await field.fill('0.002');
    let answer = prepareAnswer(page);
    await proceed.click();
    for (let attempt = 0; ; attempt += 1) {
      const status = (await answer).status();
      await expect(error).toBeVisible({ timeout: 30_000 });
      if (status !== 409 || !(await error.textContent())?.includes(ENGLISH_REVIEW.syncing)) break;
      expect(attempt, 'prepare still refused as syncing after the account was synced').toBeLessThan(5);
      await waitForAccountSynced(accountId, 90_000, ENV);
      answer = prepareAnswer(page);
      await page.getByRole('button', { name: ENGLISH_REVIEW.tryAgain }).click();
    }
    await expect(error).toContainText('Your balance is not enough for this amount and the network fee.');
    await expect(page.getByRole('button', { name: 'Try again' })).toHaveCount(0);

    // Send everything pays the balance less the fee, shown in BTC.
    await backToAmount(page, page.getByTestId('passkey-send-review'));
    await step.getByRole('button', { name: 'Send everything' }).click();
    await expect(step.getByText('The network fee is taken from the amount.')).toBeVisible();
    await proceed.click();
    let review = await preparedReview(page, accountId);
    const fee = await reviewFeeSats(review);
    const whole = (200_000 - fee).toString().padStart(9, '0');
    const shown = `${whole.slice(0, -8)}.${whole.slice(-8)}`.replace(/0+$/, '');
    await expect(review.getByText(`${shown} BTC`, { exact: true })).toBeVisible();

    // wallet-api#135: Back and Send everything again prepares again; the first prepare no longer holds the coins.
    await backToAmount(page, review);
    await proceed.click();
    review = await preparedReview(page, accountId);
    const prepared = await preparedPayments(accountId);
    const [older, newest] = prepared.slice(-2);
    expect(older.live, 'the earlier prepare of the whole balance is released').toBe(false);
    expect(newest).toMatchObject({ live: true, submitted: false, amount: String(200_000 - fee) });
    expect(prepared.filter((row) => row.live)).toHaveLength(1);

    const done = await confirmAndSend(page, review);
    await expect(done.getByText(`${shown} BTC`, { exact: true })).toBeVisible();
    const [sent] = await broadcastPayments(accountId);
    expect(sent).toMatchObject({ amount: String(200_000 - fee), fee: String(fee), destination });
    // One output: the whole balance went, no change.
    const tx = await bitcoinRpc<{ vout: unknown[] }>('getrawtransaction', [sent.txid, true]);
    expect(tx.vout).toHaveLength(1);
    expect(await receivedSats(destination, 0)).toBe(200_000 - fee);
    await waitFor(
      'no prepared payment of the account to be live',
      () => preparedPayments(accountId),
      (rows) => rows.every((row) => !row.live || row.submitted),
    );
    expect((await outbox(accountId)).map((row) => row.txid)).toEqual([sent.txid]);
  });

  test('in German the comma separates decimals, and the amount shows with the German separator', async ({ page }) => {
    test.setTimeout(480_000);
    const { accountId } = await fundedWallet(page, 'E2E amount German');
    if (!followAppSwitch('walletBtcAmount')) return expectNoBtcAmount(page, await receiverAddress());
    // Settings › Display › Language: Deutsch. Display is no group that opens in place (walletSettingsGroups groups
    // Security, Export, Help and the danger zone only), so the choice is on the open sheet; the sheet's own texts turn
    // German once the language applies.
    await page.getByRole('button', { name: 'Settings' }).click();
    await page.getByRole('group', { name: 'Language' }).getByRole('button', { name: 'Deutsch' }).click();
    const sheet = page.getByRole('dialog', { name: 'Einstellungen' });
    await expect(sheet).toBeVisible({ timeout: 30_000 });
    const german = sheet.getByRole('group', { name: 'Sprache' }).getByRole('button', { name: 'Deutsch' });
    await expect(german).toHaveAttribute('aria-pressed', 'true');
    await page.keyboard.press('Escape');
    await expect(page.getByRole('button', { name: /^Senden( oder verkaufen)?$/ })).toBeVisible();

    const destination = await receiverAddress();
    await chooseDeskAction(page, 'Senden');
    // The field's label follows wallet-api's config as in English (sendRecipientLabel): a Bitcoin address, or an address
    // or an invoice while the wallet also pays over Lightning.
    const label = GERMAN_RECIPIENT_LABEL[sendRecipientLabel(await walletApiConfig(ENV))];
    await page.getByRole('button', { name: glassOn() ? 'Adresse eingeben' : 'Eingeben', exact: true }).click();
    const step = sendAmountStep(page);
    if (glassOn()) {
      // The form of the glass design takes a whole address over while it is typed.
      await step.getByRole('textbox', { name: label, exact: true }).fill(destination);
      await expect(step.getByTestId('passkey-send-recipient')).toHaveAttribute('aria-label', destination);
    } else {
      const dialog = page.getByRole('dialog', { name: 'Adresse eingeben' });
      await dialog.getByRole('textbox', { name: label, exact: true }).fill(destination);
      await dialog.getByRole('button', { name: 'Weiter', exact: true }).click();
    }
    const field = step.getByLabel('Betrag (BTC)');
    await expect(step.getByText('Verfügbar 0,002 BTC', { exact: true })).toBeVisible();
    const proceed = step.getByRole('button', { name: glassOn() ? 'Weiter zur Prüfung' : 'Weiter', exact: true });

    // Both separators name the same amount; the switch writes the German one back.
    for (const text of ['0,0001', '0.0001']) {
      await field.fill(text);
      const other = glassOn() ? 'Betrag (CHF)' : 'Betrag (Sats)';
      if (!glassOn()) await step.getByRole('button', { name: 'BTC, zu sats wechseln' }).click();
      else await switchAmountUnit(step, other);
      await expect(step.getByLabel(other)).toHaveValue(glassOn() ? fiatOf(10_000).replace('.', ',') : '10000');
      await expect(await switchAmountUnit(step, 'Betrag (BTC)')).toHaveValue('0,0001');
    }
    // Nine decimals stay no amount in German too.
    await field.fill('0,000000001');
    await expect(proceed).toBeDisabled();
    await field.fill('0,0001');
    await proceed.click();
    const review = await preparedReview(page, accountId, GERMAN_REVIEW);
    await expect(review.getByText('0,0001 BTC', { exact: true })).toBeVisible();
    await review.getByRole('button', { name: 'Bestätigen und senden' }).click();
    const done = page.getByTestId('passkey-send-done');
    await expect(done.getByRole('status')).toHaveText('Zahlung gesendet', { timeout: 60_000 });
    await expect(done.getByText('0,0001 BTC', { exact: true })).toBeVisible();
    const [sent] = await broadcastPayments(accountId);
    expect(sent).toMatchObject({ amount: '10000', destination });
  });
});
