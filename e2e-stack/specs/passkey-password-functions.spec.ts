/**
 * Every function of the passkey wallet run by a password account against the real wallet-api (CONTRIBUTING.md,
 * "Password wallets are equal to PRF wallets": every function works for a password account as for a PRF account). The
 * device is the Chromium virtual authenticator WITHOUT the PRF extension (fixtures/password-wallet.ts); the account keeps
 * "Keep the wallet unlocked on this device" as the app proposes, unless a case says otherwise. Each case is the
 * password twin of the PRF case named by its scenario ID of the passkey wallet catalogue (#1964) and asserts the same outcome.
 *
 * The cases run on the build of the password pair (fixtures/password-wallet.ts, PASSWORD_ENV) against its wallet-api
 * behind front-api. The receive case is the exception: its subject is the total, which needs an account without
 * a Spark holding (one would leave the regtest coin out of the total), so it runs on the loc app's pair and follows the
 * spark family of that pair's wallet-api (`walletFamilies.spark` in src/config/environments/<environment>.ts of
 * DFXswiss/wallet-api): it skips with the reason while that family is on. It is declared only for the test switch set, because a build of
 * another set refuses the regtest chain of the loc app as a hosted build does (CONTRIBUTING.md, "The switch set of a
 * run"). Each case follows the switches it depends on and records their positions (fixtures/password-wallet.ts,
 * switchOn and walletApiFeatureOn): first the password wallet on both sides (passwordWalletOn), then the switch of the
 * function it covers. While a switch is on the case runs the function; while it is off the case proves the function
 * unreachable (no control, no screen, no request; wallet-api's refusal where its own feature is off) and ends, or, for
 * a part of a case, goes on without that part. Wallet management, imported seeds, hardware wallets and DFX Ultra are
 * checked in either position, with no request of a feature that is off.
 *
 * Covered: PW-PW-008 and PW-PF-003 (receive: in the glass design with an asked amount, whose payment the open page shows;
 * unconfirmed, then confirmed, the transaction page, the total, the asset
 * list and the chart from the portfolio, another currency), PW-PW-009 with BTC and sats, the values in CHF and a custom
 * fee rate (prepared by wallet-api, signed on the device, broadcast by the sync service, confirmed), PW-CA-009 (Cancel
 * payment on the payment's page, opened from its history row: replaced in the mempool, then cancelled for good).
 *
 * Run in their own files on the same password pair, one case per scenario ID: PW-EX-004 (the data of "Open your wallet
 * outside DFX" open the same wallet watch-only in Bitcoin Core) in passkey-exit.spec.ts, PW-LP-006 (the last-passkey
 * warning, its way to the recovery words with the password, and the block) in passkey-last-passkey.spec.ts, and
 * PW-OF-007 (the offline view of a password wallet, with and without "Keep the wallet unlocked") in
 * passkey-offline-password.spec.ts.
 *
 * Run elsewhere, on the loc app's pair: the password twins that need the DFX sign-in of the wallet run on the loc build
 * against the wallet-api of the loc build, following the password wallet on both sides of that build (passwordWalletOn
 * with target `loc`): PW-XI-006 and PW-IN-007 (a new password wallet through an invitation link, the same scenario) in
 * passkey-invitation.spec.ts, and PW-TR-006 (the wallet's own buy and sell pages) in passkey-wallet.spec.ts, next to
 * their PRF cases. The signer of a build (LoginAutoSigner of @dfx.swiss/wallet) signs only the login text of the build's
 * environment and refuses any other before `POST /v1/auth`; the loc build signs the `loc` text of the harness's `api`.
 * The password pair runs the isolated loc build (compose.yml frontend-locdev), whose front-api-locdev reaches the
 * harness's `api` and its `loc` login text, as the loc build does.
 *
 * Owns no route: the /wallet routes are claimed by auth.spec.ts (registry/auth-account.ts).
 *
 * What the tests plant: a payment from the funding wallet of the regtest chain to the address the wallet shows and the
 * blocks the tests mine. Outcomes are checked on the screen first, then in wallet-api's tables and the chain.
 */

import type { Locator, Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { runSwitchSet } from './fixtures/feature-switches';
import { HOSTED_RESOLVER_ARGS } from './fixtures/hosted-wallet';
import { fillSats, fundedCoinRow, switchAmountUnit, unitButton } from './fixtures/passkey-send-flow';
import {
  askForAmount,
  backToDesk,
  expectDesk,
  expectEmptyWalletLoaded,
  expectIncomingAfterFocus,
  glassOn,
  installPrfAuthenticator,
  openHistory,
  openReceiveAddress,
  openSendAmount,
  openSettingsGroup,
  openWallet,
  reloadUntilShown,
  reviewFeeSats,
  sendContinue,
} from './fixtures/passkey-wallet';
import {
  accountOfDevice,
  expectNoRequestOfExcludedFeatures,
  expectPasswordSettings,
  expectWalletApiRefuses,
  KEEP_UNLOCKED,
  LOC_WALLET_API_URL,
  PASSWORD,
  PASSWORD_ENV,
  passwordWalletOn,
  recordWalletRequests,
  registerPasswordWallet,
  setKeepUnlocked,
  startPasswordRegistration,
  submitNewPassword,
  switchOn,
  walletApiFeatureOn,
} from './fixtures/password-wallet';
import {
  bitcoinRpc,
  blockCount,
  mempoolTxids,
  mineBlocks,
  payTo,
  receivedSats,
  receiverAddress,
} from './fixtures/regtest';
import {
  outgoingTransactions,
  registeredAddresses,
  setPriceMockMode,
  setWalletApiReachable,
  waitFor,
  waitForAccountSynced,
  waitForChainTip,
  waitForSyncJobSuccess,
  walletApiGet,
  walletDb,
  type WalletApiEnv,
} from './fixtures/wallet-api';

// The STG and DEV builds call stg.api.dfx.swiss and dev.api.dfx.swiss, which only this browser resolves, to tls-edge.
test.use({ launchOptions: { args: [...HOSTED_RESOLVER_ARGS] } });

const ENV = PASSWORD_ENV;
/** The loc pair of the receive case: the loc app and the wallet-api of the loc build. */
const LOC_ENV = 'loc' satisfies WalletApiEnv;
/** 15 000 sats at the price mock's 72 514.31 CHF/BTC, rounded as wallet-api rounds. */
const CHF_15000 = '10.88';
/** A history row that has not reached a block yet: the Bitcoin history says Unconfirmed, the merged one Pending. */
const NOT_CONFIRMED = /Unconfirmed|Pending|Processing/;

/** A password wallet on the build of the password pair that received `sats` in a mined block, synced; its account and address. */
async function fundedPasswordWallet(
  page: Page,
  name: string,
  sats: number,
  keepUnlocked = true,
): Promise<{ accountId: string; address: string; origin: string }> {
  const { accountId, origin } = await registerPasswordWallet(page, name, { keepUnlocked });
  const address = await openReceiveAddress(page);
  await backToDesk(page, 'Receive');
  await payTo(address, sats);
  await mineBlocks(1);
  await waitForChainTip(await blockCount(), 60_000, ENV);
  await waitForAccountSynced(accountId, 90_000, ENV);
  return { accountId, address, origin };
}

/**
 * Check the payment, with wallet-api's prepare. Until the sync service has read the addresses Send asked about, prepare
 * answers 409 AccountSyncPending ("still being synchronised") with Try again; the visitor waits and tries again, and so
 * does the test, a bounded number of times (as passkey-cancel.spec.ts does). Returns the review and its confirm button.
 */
async function preparedReview(page: Page, accountId: string): Promise<{ review: Locator; confirm: Locator }> {
  const review = page.getByTestId('passkey-send-review');
  await expect(page.getByRole('heading', { level: 1, name: 'Check the payment' })).toBeVisible({ timeout: 30_000 });
  const confirm = review.getByRole('button', { name: 'Confirm and send' });
  const prepareError = page.getByTestId('passkey-send-review-error');
  for (let attempt = 0; ; attempt += 1) {
    await expect(confirm.or(prepareError)).toBeVisible({ timeout: 30_000 });
    if (await confirm.isVisible()) break;
    await expect(prepareError).toContainText('still being synchronised');
    expect(attempt, 'prepare still refused after the account was synced').toBeLessThan(5);
    await waitForAccountSynced(accountId, 90_000, ENV);
    await page.getByRole('button', { name: 'Try again' }).click();
  }
  return { review, confirm };
}

/** Sends 15 000 sats to a receiver outside the wallet and waits until it is broadcast; returns its txid. */
async function sendUnconfirmed(page: Page, accountId: string): Promise<string> {
  const amount = await openSendAmount(page, await receiverAddress(), ENV);
  await fillSats(amount, 15_000);
  await sendContinue(amount).click();
  const { confirm } = await preparedReview(page, accountId);
  await confirm.click();
  const done = page.getByTestId('passkey-send-done');
  await expect(done.getByRole('status')).toHaveText('Payment sent', { timeout: 60_000 });
  const [sent] = await waitFor(
    'the payment to be broadcast',
    () => outgoingTransactions(accountId, ENV),
    (rows) => rows[0]?.status === 'broadcast',
  );
  await done.getByRole('button', { name: 'Done' }).click();
  await expectDesk(page);
  return sent.txid;
}

/**
 * The portfolio of the desk, followed: it has no app switch, only wallet-api's portfolioHistory (its config). `portfolio`
 * while portfolioHistory is on (the total from the portfolio and its chart; otherwise the earlier balance chart),
 * `assetList` while portfolioHistory and wallet-api's assetList are on (otherwise no asset list). assetList is read only
 * while portfolioHistory is on, since the app asks for the asset registry only then.
 */
async function portfolioSwitches(url?: string): Promise<{ portfolio: boolean; assetList: boolean }> {
  if (!(await walletApiFeatureOn('portfolioHistory', url))) return { portfolio: false, assetList: false };
  return { portfolio: true, assetList: await walletApiFeatureOn('assetList', url) };
}

/** The history region of the desk. */
function history(page: Page): Locator {
  return page.getByRole('region', { name: 'History' });
}

/**
 * The history row of a payment wallet-api still sends, by the status it names (there is no list of outgoing payments
 * of its own; passkey-cancel.spec.ts).
 */
function paymentRow(
  page: Page,
  status: string | RegExp = /Being sent|Sent, waiting for confirmation|Cancelling…/,
): Locator {
  return history(page).getByRole('button').filter({ hasText: status });
}

/** From the payment's page back to the home screen and in again through its history row: wallet-api's answer anew. */
async function reopenPayment(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await expectDesk(page);
  await openHistory(page);
  const row = paymentRow(page).first();
  await expect(row).toBeVisible({ timeout: 30_000 });
  await row.click();
}

/**
 * The review of Cancel payment, opened as a visitor does: the home screen offers no Cancel payment; the payment's
 * history row opens its page, which offers it once wallet-api says the payment can be cancelled (until then the
 * visitor opens the payment again).
 */
async function openCancelReview(page: Page): Promise<Locator> {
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

/** Declares a case that is paid on the loc app's regtest chain where the build serves it; elsewhere none. */
const it: (title: string, body: Parameters<typeof test>[2]) => void =
  runSwitchSet() === 'test' ? test : () => undefined;

test.describe('Every wallet function with a password account', () => {
  test.beforeEach(async () => {
    await setWalletApiReachable(true, ENV);
    await setPriceMockMode('ok');
  });

  test.afterEach(async ({ context }, testInfo) => {
    await context.setOffline(false);
    if (testInfo.status === testInfo.expectedStatus) return;
    for (const [index, open] of context.pages().entries()) {
      const text = await open
        .locator('body')
        .innerText()
        .catch(() => '(closed)');
      console.log(`--- page ${index} ${open.url()}\n${text.slice(0, 1500)}`);
    }
  });

  it('receive: a payment shows unconfirmed, then confirmed, with its page, the total, the portfolio and another currency', async ({
    page,
  }) => {
    test.setTimeout(600_000);
    // This case runs on the loc pair (LOC_ENV), not on the password pair. Where the spark family is on, the desk opens
    // the account's Spark wallet. Once it is stored, that wallet is a real holding of the portfolio
    // (DFXswiss/wallet-api#218), and the total leaves the regtest coin out (passkey-portfolio.spec.ts proves that case).
    // So the case follows the spark family of the loc pair's wallet-api, records it and skips while it is on; while it
    // is off an account has no Spark holding there, and the total is the coin's test value.
    const config = await walletApiGet('/v1/wallet/config', LOC_ENV);
    expect(config.status).toBe(200);
    const spark = (config.body as { families?: Record<string, unknown> }).families?.spark;
    expect(typeof spark, `wallet-api ${LOC_ENV} names the family spark in GET /v1/wallet/config`).toBe('boolean');
    test.info().annotations.push({ type: 'switch', description: `wallet-api:families.spark=${spark ? 'on' : 'off'}` });
    test.skip(
      spark === true,
      `wallet-api in ${LOC_ENV} has families.spark on: a Spark holding leaves the regtest coin out of the total`,
    );
    if (!(await passwordWalletOn(page, 'E2E password switched off', 'loc'))) return;
    const requests = recordWalletRequests(page);
    // The portfolio follows wallet-api's portfolioHistory (the total and its chart) and, while it is on, assetList
    // (the asset list).
    const { portfolio, assetList } = await portfolioSwitches(LOC_WALLET_API_URL);
    const device = await installPrfAuthenticator(page, { prf: false });
    await openWallet(page);
    // The steps of registerPasswordWallet, on the loc app: "Keep the wallet unlocked on this device" is proposed and kept.
    await startPasswordRegistration(page, 'E2E password receive');
    await expect(page.getByLabel(KEEP_UNLOCKED)).toBeChecked();
    await setKeepUnlocked(page, true);
    await submitNewPassword(page, PASSWORD);
    await expectDesk(page);
    const accountId = await accountOfDevice(device, LOC_ENV);
    const glass = switchOn('walletGlassDesign');
    if (glass) await expectEmptyWalletLoaded(page);
    const address = await openReceiveAddress(page);
    if (!glass) await backToDesk(page, 'Receive');
    // wallet-api registered the address the desk shows for this account.
    await expect
      .poll(async () => (await registeredAddresses(accountId, LOC_ENV)).bitcoin, { timeout: 30_000 })
      .toBe(address);

    // In the glass design the visitor asks for the amount, and the open Receive page shows the payment with the note.
    if (glass) await askForAmount(page, '0.001', 'Password run');
    await payTo(address, 100_000);
    if (glass) {
      await expectIncomingAfterFocus(page, 'Payment on its way');
      await expect(page.getByTestId('passkey-send-done-amount')).toHaveText('+0.001 BTC');
      await expect(page.getByTestId('passkey-send-done')).toContainText('Password run');
      await page.getByRole('button', { name: 'Done', exact: true }).click();
      await expectDesk(page);
    }
    const received = history(page)
      .getByRole('button')
      .filter({ hasText: /Received/ })
      .filter({ hasText: '+0.001' });
    await reloadUntilShown(page, received.filter({ hasText: NOT_CONFIRMED }), 180_000);

    await mineBlocks(1);
    await waitForChainTip(await blockCount(), 60_000, LOC_ENV);
    await reloadUntilShown(page, received.filter({ hasNotText: NOT_CONFIRMED }), 180_000);
    const assets = page.getByRole('region', { name: 'Your assets' });
    const portfolioChart = page.getByRole('img', { name: /^Total balance over / });
    const balanceChart = page.getByRole('img', { name: /^Balance over / });
    const assetRow = assets.getByTestId('passkey-asset-row').filter({ hasText: '0.001 BTC' });
    if (portfolio) {
      // 100 000 sats at 72 514.31 CHF/BTC, marked as the test value of a regtest coin. With the portfolio the desk
      // values the total from wallet-api's portfolio, which its sync service computes for confirmed coins.
      await reloadUntilShown(
        page,
        page.getByRole('button', { name: /^Total balance 72 \.51 CHF Test value at the Bitcoin price$/ }),
        180_000,
      );
      // The chart of the portfolio ends at the total; the earlier balance chart is gone.
      await waitForSyncJobSuccess('portfolio', undefined, LOC_ENV);
      await expect(page.getByRole('img', { name: /^Total balance over 1W: from .+ to CHF 72\.51\.$/ })).toBeVisible({
        timeout: 30_000,
      });
      await expect(balanceChart).toHaveCount(0);
    } else {
      // No portfolio (wallet-api's portfolioHistory off): the total and the earlier balance
      // chart show, without the chart of the portfolio.
      await reloadUntilShown(page, page.getByRole('button', { name: /^Total balance / }), 180_000);
      await reloadUntilShown(page, balanceChart, 180_000);
      await expect(portfolioChart).toHaveCount(0);
    }
    if (assetList) {
      // The asset list (wallet-api's assetList) with the asset, valued while the portfolio is there.
      await reloadUntilShown(page, portfolio ? assetRow.filter({ hasText: /CHF\s?72\.51/ }) : assetRow, 180_000);
    } else {
      await expect(assets).toHaveCount(0);
    }
    if (!portfolio) {
      // wallet-api's portfolioHistory off: no request for the portfolio or the asset registry.
      expect(
        requests.filter((request) => /\/v1\/wallet\/(portfolio|assets)(\/|$)/.test(request.replace(/^\w+ /, ''))),
      ).toEqual([]);
    }

    // Another currency: the setting takes EUR, and with the portfolio wallet-api values the same balance in EUR
    // (77 810.20 EUR/BTC).
    await page.getByRole('button', { name: 'Settings' }).click();
    await openSettingsGroup(page, 'Display');
    const eur = page.getByRole('group', { name: 'Currency' }).getByRole('button', { name: 'EUR', exact: true });
    await eur.click();
    await expect(eur).toHaveAttribute('aria-pressed', 'true');
    await page.keyboard.press('Escape');
    if (portfolio) {
      await expect(page.getByRole('button', { name: /^Total balance 77 \.81 €/ })).toBeVisible({ timeout: 30_000 });
    }

    // The page of the payment, opened from the history, says it is confirmed.
    await received.first().click();
    await expect(page).toHaveURL(/\/wallet\/tx\//);
    await expect(page.getByRole('heading', { level: 1, name: /^Received/ })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText(/^(Confirmed|Completed)/).first()).toBeVisible({ timeout: 30_000 });
    await page.getByRole('button', { name: 'Back', exact: true }).click();
    await expectDesk(page);

    await expectPasswordSettings(page);
    expectNoRequestOfExcludedFeatures(requests);
  });

  test('send: typed in BTC and sats, valued in CHF, at a custom fee rate; prepared by wallet-api, signed on the device, broadcast and confirmed', async ({
    page,
  }) => {
    test.setTimeout(600_000);
    if (!(await passwordWalletOn(page))) return;
    const requests = recordWalletRequests(page);
    // The switches of the function, followed: the amount in BTC (walletBtcAmount), its values in a currency
    // (walletFiatValues, with wallet-api's fiatValues), the currencies on the unit chip (walletFiatAmount) and a custom fee
    // rate (walletCustomFee, with wallet-api's customFeeRate for its bounds).
    const btc = switchOn('walletBtcAmount');
    const fiat = switchOn('walletFiatValues') && (await walletApiFeatureOn('fiatValues'));
    // Custom follows the app switch walletCustomFee; its hint with the bounds follows wallet-api's customFeeRate.
    const custom = switchOn('walletCustomFee');
    const customBounds = custom && (await walletApiFeatureOn('customFeeRate'));
    const shownAmount = btc ? '0.00015 BTC' : '15000 sats';
    const { portfolio, assetList } = await portfolioSwitches();
    const { accountId } = await fundedPasswordWallet(page, 'E2E password send', 200_000);
    // With the portfolio the coin's row shows the 200 000 sats and their value (fundedCoinRow: the total of DEV's
    // profile counts the account's Spark wallet, not the regtest coin).
    await reloadUntilShown(
      page,
      portfolio && assetList ? fundedCoinRow(page, 200_000) : page.getByRole('button', { name: /^Total balance / }),
      180_000,
    );
    if (fiat) await waitForSyncJobSuccess('price-quotes', 120_000, ENV);

    const destination = await receiverAddress();
    const amount = await openSendAmount(page, destination, ENV);
    const amountFiat = amount.getByTestId('passkey-amount-fiat');
    if (btc) {
      // The amount in BTC, the unit button to sats and back, in the glass design to CHF and back.
      await expect(amount.getByText('Available 0.002 BTC', { exact: true })).toBeVisible();
      await amount.getByLabel('Amount (BTC)').fill('0.00015');
      const fiatAmount = fiat && switchOn('walletFiatAmount');
      if (!glassOn()) {
        await amount.getByRole('button', { name: 'BTC, switch to sats' }).click();
        await expect(amount.getByLabel('Amount (sats)')).toHaveValue('15000');
        // walletFiatAmount (only with the values): the chip offers CHF, EUR and USD before BTC again.
        const back = fiatAmount
          ? ['sats, switch to CHF', 'CHF, switch to EUR', 'EUR, switch to USD', 'USD, switch to BTC']
          : ['sats, switch to BTC'];
        for (const name of back) await amount.getByRole('button', { name }).click();
      } else if (fiatAmount) {
        await expect(await switchAmountUnit(amount, 'Amount (CHF)')).toHaveValue(CHF_15000);
        await switchAmountUnit(amount, 'Amount (BTC)');
      } else {
        await expect(unitButton(amount, 'CHF')).toHaveCount(0);
      }
      await expect(amount.getByLabel('Amount (BTC)')).toHaveValue('0.00015');
    } else {
      // walletBtcAmount off: the amount is typed in sats, with no BTC field and no unit button.
      await expect(amount.getByText('Available 200000 sats', { exact: true })).toBeVisible();
      await expect(amount.getByLabel('Amount (BTC)')).toHaveCount(0);
      await expect(amount.getByRole('button', { name: /, switch to / })).toHaveCount(0);
      await expect(unitButton(amount, 'BTC')).toHaveCount(0);
      await amount.getByLabel('Amount (sats)').fill('15000');
    }
    if (fiat) await expect(amountFiat).toContainText(`CHF ${CHF_15000}`, { timeout: 30_000 });
    else await expect(amountFiat).toHaveCount(0);
    await sendContinue(amount).click();

    const { review, confirm } = await preparedReview(page, accountId);
    await expect(review.getByText(shownAmount, { exact: true })).toBeVisible();
    if (fiat) await expect(review.getByTestId('passkey-review-fiat')).toContainText(`CHF ${CHF_15000}`);
    else await expect(review.getByTestId('passkey-review-fiat')).toHaveCount(0);

    let rate: number | undefined;
    if (custom) {
      // A custom rate that none of the choices has: Apply prepares the payment at that rate. wallet-api's rates are
      // sat/vB in steps of 0.1 (DFXswiss/wallet-api#168); the choices other than Custom are followed as
      // passkey-custom-fee.spec.ts follows them (walletUltraFee).
      const options = review.getByRole('group', { name: 'Network fee' }).getByRole('button');
      const rates = (await options.allTextContents())
        .filter((text) => !/^Custom/.test(text))
        .map((text) => Number(/(\d+(?:\.\d)?) sat\/vB/.exec(text)?.[1]));
      expect(rates.length > 0 && rates.every((value) => value >= 0.1), `rates ${rates.join(', ')}`).toBe(true);
      await review.getByRole('button', { name: 'Custom', exact: true }).click();
      await expect(review.getByLabel('Fee rate (sat/vB)')).toBeVisible();
      const bounds = review.getByText(/^\d+(?:\.\d)? to \d+(?:\.\d)? sat\/vB$/);
      let min = 1;
      let max = 1000;
      if (customBounds) {
        // wallet-api's customFeeRate on: the hint shows its bounds, and the rate is taken inside them.
        await expect(bounds).toBeVisible({ timeout: 10_000 });
        [min, max] = ((await bounds.textContent()) ?? '').match(/\d+(?:\.\d)?/g)!.map(Number);
      } else {
        // wallet-api's customFeeRate off (CONTRIBUTING.md, walletCustomFee): Custom shows no hint, and wallet-api takes
        // any rate from 1 to 1000.
        await expect(bounds).toHaveCount(0);
      }
      rate = Array.from({ length: Math.floor(max) }, (_, index) => index + 1).find(
        (candidate) => candidate > 1 && candidate >= min && !rates.includes(candidate),
      );
      expect(rate, `a rate from ${min} to ${max} other than ${rates.join(', ')}`).toBeDefined();
      await review.getByLabel('Fee rate (sat/vB)').fill(String(rate));
      await review.getByRole('button', { name: 'Apply' }).click();
      await expect(review.getByRole('button', { name: /Custom/ })).toContainText(`${rate} sat/vB`, { timeout: 30_000 });
    } else {
      // walletCustomFee off: the fee choice has no Custom option and no field; the payment goes at the preselected rate.
      await expect(review.getByRole('button', { name: 'Custom', exact: true })).toHaveCount(0);
      await expect(review.getByLabel('Fee rate (sat/vB)')).toHaveCount(0);
    }
    await expect(confirm).toBeEnabled();
    const fee = await reviewFeeSats(review);
    await confirm.click();

    // Payment sent: the amount, its value; the key on the device signed what wallet-api prepared.
    const done = page.getByTestId('passkey-send-done');
    await expect(done.getByRole('status')).toHaveText('Payment sent', { timeout: 60_000 });
    await expect(done.getByText(shownAmount, { exact: true })).toBeVisible();
    if (fiat) await expect(done.getByTestId('passkey-send-done-fiat')).toContainText(`CHF ${CHF_15000}`);
    else await expect(done.getByTestId('passkey-send-done-fiat')).toHaveCount(0);
    // walletFiatValues off: the page asked wallet-api for no value.
    if (!switchOn('walletFiatValues')) {
      expect(requests.filter((request) => request.includes('/v1/wallet/prices/btc/value'))).toEqual([]);
    }
    const [sent] = await waitFor(
      'the payment to be broadcast',
      () => outgoingTransactions(accountId, ENV),
      (rows) => rows[0]?.status === 'broadcast',
    );
    expect(sent).toMatchObject({ amount: '15000', destination, fee: String(fee) });
    expect(await mempoolTxids()).toContain(sent.txid);
    const entry = await bitcoinRpc<{ vsize: number; fees: { base: number } }>('getmempoolentry', [sent.txid]);
    expect(Math.round(entry.fees.base * 100_000_000)).toBe(fee);
    if (rate !== undefined) expect(fee / entry.vsize).toBeGreaterThanOrEqual(rate);

    // The history names the payment's state (there is no list of outgoing payments of its own); a block confirms it,
    // and the receiver has exactly the sats.
    await done.getByRole('button', { name: 'Done' }).click();
    await expectDesk(page);
    await reloadUntilShown(page, paymentRow(page, 'Sent, waiting for confirmation'));
    await expect(page.getByTestId('passkey-outgoing')).toHaveCount(0);
    await mineBlocks(1);
    await waitFor(
      'the payment to be confirmed',
      () => outgoingTransactions(accountId, ENV),
      (rows) => rows[0]?.status === 'confirmed',
    );
    expect(await receivedSats(destination, 1)).toBe(15_000);
    // Confirmed, the payment's row names no sending state any more (as the PRF case in passkey-wallet.spec.ts).
    const confirmed = history(page)
      .getByRole('button')
      .filter({ hasText: /^Sent/ })
      .filter({ hasNotText: NOT_CONFIRMED })
      .filter({ hasNotText: 'Sent, waiting for confirmation' });
    await reloadUntilShown(page, confirmed, 180_000);
    await expect(paymentRow(page, 'Sent, waiting for confirmation')).toHaveCount(0);
    expectNoRequestOfExcludedFeatures(requests);
  });

  test('cancel a payment on its page: replaced in the mempool, then cancelled for good', async ({ page }) => {
    test.setTimeout(480_000);
    if (!(await passwordWalletOn(page))) return;
    const cancelRoute = '/v1/wallet/bitcoin/BitcoinRegtest/outgoing/';
    const requests = recordWalletRequests(page);
    const appOn = switchOn('walletBitcoinCancel');
    const walletApiOn = await walletApiFeatureOn('bitcoinCancel');
    const { accountId } = await fundedPasswordWallet(page, 'E2E password cancel', 200_000);
    const txid = await sendUnconfirmed(page, accountId);

    if (!appOn || !walletApiOn) {
      // Cancel payment off on one side (the app switch walletBitcoinCancel, wallet-api's bitcoinCancel): the home screen
      // and the payment's page offer none, no request goes to the cancel route, and wallet-api refuses that route where
      // its own feature is off.
      const row = paymentRow(page, 'Sent, waiting for confirmation');
      await reloadUntilShown(page, row);
      await expect(page.getByRole('button', { name: 'Cancel payment' })).toHaveCount(0);
      await row.click();
      await expect(page.getByRole('heading', { level: 1, name: /^Sent/ })).toBeVisible({ timeout: 30_000 });
      await expect(page.getByRole('button', { name: 'Cancel payment' })).toHaveCount(0);
      expect(requests.filter((request) => request.includes(cancelRoute) && request.endsWith('/cancel'))).toEqual([]);
      if (!walletApiOn) await expectWalletApiRefuses('POST', `${cancelRoute}${'0'.repeat(64)}/cancel`);
      return;
    }

    // The payment's page, opened from its history row, offers Cancel payment; the home screen does not.
    const review = await openCancelReview(page);
    await review.getByRole('button', { name: 'Cancel payment' }).click();
    await expect(page.getByText('The cancellation was sent. Its status is shown on this page.')).toBeVisible({
      timeout: 60_000,
    });

    // The device signed the replacement wallet-api prepared; the node took it and evicted the payment.
    type Outbox = { txid: string; status: string; replaces_txid: string | null };
    const outbox = () =>
      walletDb<Outbox>(
        `SELECT txid, status, replaces_txid FROM btc_outgoing_transaction WHERE wallet_account_id = $1 ORDER BY created_at`,
        [accountId],
        ENV,
      );
    const [, replacement] = await waitFor(
      'the replacement to be broadcast',
      outbox,
      (rows) => rows[1]?.replaces_txid === txid && rows[1]?.status === 'broadcast',
    );
    const mempool = await mempoolTxids();
    expect(mempool).toContain(replacement.txid);
    expect(mempool).not.toContain(txid);
    // The visitor opens the payment again from the home screen until the sync service has seen the replacement.
    await expect(async () => {
      await reopenPayment(page);
      await expect(page.getByTestId('passkey-cancellation')).toContainText(
        'A cancellation of this payment is being sent. It waits for confirmation.',
        { timeout: 10_000 },
      );
    }).toPass({ timeout: 90_000 });
    const heading = page.getByRole('heading', { level: 1 });
    await expect(heading).toHaveText('Cancelling…');

    // A block holds the replacement: the page, still open, says the payment was cancelled.
    await mineBlocks(1);
    await waitFor(
      'the payment to be replaced',
      outbox,
      (rows) => rows[0]?.status === 'replaced' && rows[1]?.status === 'confirmed',
    );
    await expect(page.getByTestId('passkey-cancellation')).toContainText('This payment was cancelled.', {
      timeout: 90_000,
    });
    await expect(heading).toHaveText('Cancelled');
    await expect(page.getByRole('button', { name: 'Cancel payment' })).toHaveCount(0);

    // Back home, no history row names a sending state any more.
    await page.getByRole('button', { name: 'Back', exact: true }).click();
    await expectDesk(page);
    await expect(paymentRow(page)).toHaveCount(0, { timeout: 30_000 });
  });
});
