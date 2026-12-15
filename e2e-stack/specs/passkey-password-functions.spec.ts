/**
 * Every function of the passkey wallet run by a password account against the real wallet-api (CONTRIBUTING.md,
 * "Password wallets are equal to PRF wallets": every function works for a password account as for a PRF account). The
 * device is the Chromium virtual authenticator WITHOUT the PRF extension (fixtures/password-wallet.ts); the account keeps
 * "Keep the wallet unlocked on this device" as the app proposes, unless a case says otherwise. Each case is the
 * password twin of the PRF case named by its scenario ID of the passkey wallet catalogue (#1964) and asserts the same outcome.
 *
 * The cases run on the build of the password pair (fixtures/password-wallet.ts, PASSWORD_ENV) against its wallet-api
 * behind front-api. Each case follows the switches it depends on and records their positions (fixtures/password-wallet.ts,
 * switchOn and walletApiFeatureOn): first the password wallet on both sides (passwordWalletOn), then the switch of the
 * function it covers. While a switch is on the case runs the function; while it is off the case proves the function
 * unreachable (no control, no screen, no request; wallet-api's refusal where its own feature is off) and ends, or, for
 * a part of a case, goes on without that part. Wallet management, imported seeds, hardware wallets and DFX Ultra are
 * checked in either position, with no request of a feature that is off.
 *
 * Covered: PW-PW-008 and PW-PF-003 (receive: unconfirmed, then confirmed, the transaction page, the total, the asset
 * list and the chart from the portfolio, another currency), PW-PW-009 with BTC and sats, the values in CHF and a custom
 * fee rate (prepared by wallet-api, signed on the device, broadcast by the sync service, confirmed), PW-CA-009 (Cancel
 * payment on the payment's page, opened from its history row: replaced in the mempool, then cancelled for good),
 * PW-EX-004 (the data of "Open your wallet outside DFX", under Settings › Export, open the same wallet watch-only in
 * Bitcoin Core), PW-LP-006 (the last-passkey warning under Settings › Danger zone, its way to the recovery words with the
 * password, and the confirmed block), PW-OF-007 (the offline view of a password wallet, with
 * and without "Keep the wallet unlocked": a copy on the device only while it is kept).
 *
 * Not covered here, and why: PW-TR-006 (the wallet's own buy and sell pages) and PW-IN-007 / PW-XI-006 (a new wallet
 * through an invitation link) need the DFX sign-in of the wallet, and the DFX sign-in of the STG and DEV builds cannot
 * succeed in the harness: the API runs its `loc` environment and hands out the `loc` login text, while their signer
 * (LoginAutoSigner of @dfx.swiss/wallet) signs only the `stg` or `dev` login text and refuses before `POST /v1/auth`. The
 * PRF cases of both run on the loc app (passkey-wallet.spec.ts); their password twins need a password account on the loc
 * app's pair, whose positions those cases would then follow, or an API process with the `dev` login text behind
 * front-api-dev. Tracked in DFXswiss/app#2091 (PW-IN-007) and DFXswiss/app#2108 (PW-TR-006, PW-XI-006).
 *
 * Owns no route: the /wallet routes are claimed by auth.spec.ts (registry/auth-account.ts).
 *
 * What the tests plant: a payment from the funding wallet of the regtest chain to the address the wallet shows and the
 * blocks the tests mine. Outcomes are checked on the screen first, then in wallet-api's tables and the chain.
 */

import type { Locator, Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { extendedKeyBody } from './fixtures/bip84';
import { HOSTED_RESOLVER_ARGS } from './fixtures/hosted-wallet';
import { backToDesk, expectDesk, openReceiveAddress, reloadUntilShown, walletPage } from './fixtures/passkey-wallet';
import {
  expectNoRequestOfExcludedFeatures,
  expectPasswordSettings,
  expectWalletApiRefuses,
  openBlockPasskey,
  openSettingsEntry,
  openSettingsSection,
  PASSWORD,
  PASSWORD_ENV,
  passwordWalletOn,
  recordWalletRequests,
  registerPasswordWallet,
  switchOn,
  walletApiFeatureOn,
  WRONG_PASSWORD,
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
  walletDb,
} from './fixtures/wallet-api';

// The STG and DEV builds call stg.api.dfx.swiss and dev.api.dfx.swiss, which only this browser resolves, to tls-edge.
test.use({ launchOptions: { args: [...HOSTED_RESOLVER_ARGS] } });

const ENV = PASSWORD_ENV;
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

/** Opens Send, enters the destination by hand and returns the amount step. */
async function openSendAmount(page: Page, destination: string): Promise<Locator> {
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await walletPage(page, 'Send').getByRole('button', { name: 'Enter', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Enter address' });
  await dialog.getByRole('textbox', { name: 'Bitcoin address' }).fill(destination);
  await dialog.getByRole('button', { name: 'Continue', exact: true }).click();
  const amount = page.getByTestId('passkey-send-amount');
  await expect(amount).toBeVisible();
  return amount;
}

/** Sends 15 000 sats to a receiver outside the wallet and waits until it is broadcast; returns its txid. */
async function sendUnconfirmed(page: Page, accountId: string): Promise<string> {
  const amount = await openSendAmount(page, await receiverAddress());
  if (switchOn('walletBtcAmount')) await amount.getByRole('button', { name: 'BTC, switch to sats' }).click();
  await amount.getByLabel('Amount (sats)').fill('15000');
  await amount.getByRole('button', { name: 'Continue', exact: true }).click();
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
 * The portfolio of the desk, followed (CONTRIBUTING.md, `walletPortfolio`): `portfolio` while the app switch
 * walletPortfolio and wallet-api's portfolioHistory are on (the total from the portfolio and its chart; otherwise the
 * earlier balance chart), `assetList` while the app switch and wallet-api's assetList are on (otherwise no asset list).
 * The wallet-api features are read only while the app switch is on, since the app asks for neither otherwise.
 */
async function portfolioSwitches(): Promise<{ portfolio: boolean; assetList: boolean }> {
  if (!switchOn('walletPortfolio')) return { portfolio: false, assetList: false };
  return {
    portfolio: await walletApiFeatureOn('portfolioHistory'),
    assetList: await walletApiFeatureOn('assetList'),
  };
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

  test('receive: a payment shows unconfirmed, then confirmed, with its page, the total, the portfolio and another currency', async ({
    page,
  }) => {
    test.setTimeout(600_000);
    if (!(await passwordWalletOn(page))) return;
    const requests = recordWalletRequests(page);
    // The portfolio follows the app switch walletPortfolio and, while it is on, wallet-api's portfolioHistory (the
    // total and its chart) and assetList (the asset list).
    const { portfolio, assetList } = await portfolioSwitches();
    const { accountId } = await registerPasswordWallet(page, 'E2E password receive');
    const address = await openReceiveAddress(page);
    await backToDesk(page, 'Receive');
    // wallet-api registered the address the desk shows for this account.
    await expect
      .poll(async () => (await registeredAddresses(accountId, ENV)).bitcoin, { timeout: 30_000 })
      .toBe(address);

    await payTo(address, 100_000);
    const received = history(page)
      .getByRole('button')
      .filter({ hasText: /Received/ })
      .filter({ hasText: '+0.001' });
    await reloadUntilShown(page, received.filter({ hasText: NOT_CONFIRMED }), 180_000);

    await mineBlocks(1);
    await waitForChainTip(await blockCount(), 60_000, ENV);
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
      await waitForSyncJobSuccess('portfolio', undefined, ENV);
      await expect(page.getByRole('img', { name: /^Total balance over 1W: from .+ to CHF 72\.51\.$/ })).toBeVisible({
        timeout: 30_000,
      });
      await expect(balanceChart).toHaveCount(0);
    } else {
      // No portfolio (the app switch off, or wallet-api's portfolioHistory off): the total and the earlier balance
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
    if (!switchOn('walletPortfolio')) {
      // The app switch off: no request for the portfolio or the asset registry.
      expect(
        requests.filter((request) => /\/v1\/wallet\/(portfolio|assets)(\/|$)/.test(request.replace(/^\w+ /, ''))),
      ).toEqual([]);
    }

    // Another currency: the setting takes EUR, and with the portfolio wallet-api values the same balance in EUR
    // (77 810.20 EUR/BTC).
    await page.getByRole('button', { name: 'Settings' }).click();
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
    // Every switch and feature is recorded in every position (no short circuit).
    const btc = switchOn('walletBtcAmount');
    const appFiat = switchOn('walletFiatValues');
    const apiFiat = await walletApiFeatureOn('fiatValues');
    const fiat = appFiat && apiFiat;
    const fiatAmount = switchOn('walletFiatAmount');
    // Custom follows the app switch walletCustomFee; its hint with the bounds follows wallet-api's customFeeRate.
    const custom = switchOn('walletCustomFee');
    const apiBounds = await walletApiFeatureOn('customFeeRate');
    const customBounds = custom && apiBounds;
    const shownAmount = btc ? '0.00015 BTC' : '15000 sats';
    const { portfolio } = await portfolioSwitches();
    const { accountId } = await fundedPasswordWallet(page, 'E2E password send', 200_000);
    await reloadUntilShown(
      page,
      page.getByRole('button', { name: portfolio ? /^Total balance 145 \.03 CHF/ : /^Total balance / }),
      180_000,
    );
    if (fiat) await waitForSyncJobSuccess('price-quotes', 120_000, ENV);

    const destination = await receiverAddress();
    const amount = await openSendAmount(page, destination);
    const amountFiat = amount.getByTestId('passkey-amount-fiat');
    if (btc) {
      // The amount in BTC, the unit button to sats and back.
      await expect(amount.getByText('Available 0.002 BTC', { exact: true })).toBeVisible();
      await amount.getByLabel('Amount (BTC)').fill('0.00015');
      await amount.getByRole('button', { name: 'BTC, switch to sats' }).click();
      await expect(amount.getByLabel('Amount (sats)')).toHaveValue('15000');
      // walletFiatAmount (only with the values): the chip offers CHF, EUR and USD before BTC again.
      const back =
        fiat && fiatAmount
          ? ['sats, switch to CHF', 'CHF, switch to EUR', 'EUR, switch to USD', 'USD, switch to BTC']
          : ['sats, switch to BTC'];
      for (const name of back) await amount.getByRole('button', { name }).click();
      await expect(amount.getByLabel('Amount (BTC)')).toHaveValue('0.00015');
    } else {
      // walletBtcAmount off: the amount is typed in sats, with no BTC field and no unit button.
      await expect(amount.getByText('Available 200000 sats', { exact: true })).toBeVisible();
      await expect(amount.getByLabel('Amount (BTC)')).toHaveCount(0);
      await expect(amount.getByRole('button', { name: /, switch to / })).toHaveCount(0);
      await amount.getByLabel('Amount (sats)').fill('15000');
    }
    if (fiat) await expect(amountFiat).toContainText(`CHF ${CHF_15000}`, { timeout: 30_000 });
    else await expect(amountFiat).toHaveCount(0);
    await amount.getByRole('button', { name: 'Continue', exact: true }).click();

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
    const feeRow = review.locator('dl > div').filter({ has: page.locator('dt', { hasText: 'Network fee' }) });
    const fee = Number(/(\d+) sats/.exec((await feeRow.locator('dd').textContent()) ?? '')?.[1]);
    expect(Number.isInteger(fee) && fee > 0, `network fee ${fee}`).toBe(true);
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

  test('the data of "Open your wallet outside DFX" open the same wallet watch-only in Bitcoin Core', async ({
    page,
  }) => {
    test.setTimeout(300_000);
    if (!(await passwordWalletOn(page))) return;
    const exitOn = switchOn('walletExit');
    const { accountId } = await registerPasswordWallet(page, 'E2E password exit');
    if (!exitOn) {
      // walletExit off: the Export group of Settings holds the recovery phrase and no way out of DFX; nothing opens the
      // sheet.
      await page.getByRole('button', { name: 'Settings' }).click();
      const settings = page.getByRole('dialog', { name: 'Settings' });
      await openSettingsSection(page, 'Export');
      await expect(settings.getByRole('button', { name: 'Export recovery phrase' })).toBeVisible();
      await expect(settings.getByRole('button', { name: /Open your wallet outside DFX/ })).toHaveCount(0);
      await page.keyboard.press('Escape');
      await expect(page.getByRole('dialog', { name: 'Open your wallet outside DFX' })).toHaveCount(0);
      return;
    }
    const receiveAddress = await openReceiveAddress(page);
    await backToDesk(page, 'Receive');

    await openSettingsEntry(page, 'Export', /Open your wallet outside DFX/);
    const sheet = page.getByRole('dialog', { name: 'Open your wallet outside DFX' });
    const shown = async (testId: string) => ((await sheet.getByTestId(testId).innerText()) ?? '').replace(/\s+/g, '');
    const firstAddress = await shown('passkey-exit-address');
    const multipath = await shown('passkey-exit-multipath');
    const accountKey = await shown('passkey-exit-xpub');
    const segwitKey = await shown('passkey-exit-zpub');
    expect(firstAddress).toBe(receiveAddress);
    expect((await registeredAddresses(accountId, ENV)).bitcoin).toBe(firstAddress);
    expect(extendedKeyBody(segwitKey)).toBe(extendedKeyBody(accountKey));
    expect(multipath).toMatch(new RegExp(`^wpkh\\(\\[[0-9a-f]{8}/84h/1h/0h\\]${accountKey}/<0;1>/\\*\\)#[a-z0-9]{8}$`));

    const [receiveChain] = await bitcoinRpc<string[][]>('deriveaddresses', [multipath, [0, 0]]);
    expect(receiveChain[0]).toBe(firstAddress);
    const watchName = `e2e-watch-password-${Date.now()}`;
    await bitcoinRpc('createwallet', [watchName, true, true, '', false, true]);
    try {
      const imported = await bitcoinRpc<{ success: boolean }[]>(
        'importdescriptors',
        [[{ desc: multipath, timestamp: 'now', active: false, range: [0, 20] }]],
        watchName,
      );
      expect(imported.every((result) => result.success)).toBe(true);
      await payTo(firstAddress, 25_000);
      await mineBlocks(1);
      await expect
        .poll(
          async () => (await bitcoinRpc<{ mine: { trusted: number } }>('getbalances', [], watchName)).mine.trusted,
          { timeout: 60_000 },
        )
        .toBe(0.00025);
    } finally {
      await bitcoinRpc('unloadwallet', [watchName]);
    }
  });

  test('the last-passkey warning names no PRF, its way to the recovery words asks for the password, and the confirmed block revokes the passkey', async ({
    page,
  }) => {
    test.setTimeout(300_000);
    if (!(await passwordWalletOn(page))) return;
    const warningOn = switchOn('lastPasskeyWarning');
    const { device, accountId } = await registerPasswordWallet(page, 'E2E password last passkey');
    const credentialId = await device.onlyCredentialId();

    await openBlockPasskey(page);
    const warning = page.getByTestId('passkey-revoke-last');
    if (!warningOn) {
      // lastPasskeyWarning off: the block sheet opens as the one without the warning, with no way to the recovery words
      // from it and no word of PRF.
      await expect(page.getByText('This passkey will no longer open the wallet. This cannot be undone.')).toBeVisible({
        timeout: 30_000,
      });
      await expect(warning).toHaveCount(0);
      await expect(page.getByRole('button', { name: 'Show recovery words now' })).toHaveCount(0);
      await expect(page.getByRole('dialog', { name: 'Block passkey' })).not.toContainText(/PRF/);
      return;
    }
    await expect(warning).toContainText('This is your only passkey.', { timeout: 30_000 });
    const dialog = page.getByRole('dialog', { name: 'Block passkey' });
    await expect(dialog).not.toContainText(/PRF/);

    // The words open with the password of this account.
    await warning.getByRole('button', { name: 'Show recovery words now' }).click();
    const warnings = page.getByTestId('passkey-recovery-warnings').getByRole('checkbox');
    await expect(warnings).toHaveCount(6, { timeout: 30_000 });
    for (const box of await warnings.all()) await box.check();
    await page.locator('#passkey-words-password').fill('not the password 0');
    await page.getByRole('button', { name: 'Show recovery phrase' }).click();
    await expect(page.getByText(WRONG_PASSWORD)).toBeVisible({ timeout: 60_000 });
    await page.locator('#passkey-words-password').fill(PASSWORD);
    await page.getByRole('button', { name: 'Show recovery phrase' }).click();
    await expect(page.getByTestId('passkey-recovery-words').getByRole('listitem')).toHaveCount(12, { timeout: 60_000 });
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('passkey-recovery-words')).toHaveCount(0);

    // The confirmed block revokes the last passkey.
    const finish = page.waitForRequest('**/v1/wallet/revoke/finish');
    await openBlockPasskey(page);
    await expect(warning).toContainText('This is your only passkey.', { timeout: 30_000 });
    await page.getByLabel('I understand that this cannot be undone.').check();
    await page.getByRole('button', { name: 'Block', exact: true }).click();
    expect(((await finish).postDataJSON() as { confirmLast?: unknown }).confirmLast).toBe(true);
    await expect(page.getByText('The passkey wallet was revoked.', { exact: true })).toBeVisible({ timeout: 30_000 });
    const [row] = await walletDb<{ revoked_at: Date | null }>(
      `SELECT revoked_at FROM passkey_credential WHERE credential_id = $1`,
      [credentialId],
      ENV,
    );
    expect(row.revoked_at).not.toBeNull();
    expect(accountId).toBeTruthy();
  });

  for (const keepUnlocked of [true, false]) {
    test(`offline the last state shows read-only and back online the desk loads again; a copy on the device only ${
      keepUnlocked ? 'while the wallet is kept unlocked' : 'never without Keep the wallet unlocked'
    }`, async ({ page, context }) => {
      test.setTimeout(240_000);
      if (!(await passwordWalletOn(page))) return;
      // walletOfflineView shows the offline view; its copy on the device lies beside the reload entry (walletReload).
      const offlineView = switchOn('walletOfflineView');
      const reload = switchOn('walletReload');
      await registerPasswordWallet(page, `E2E password offline ${keepUnlocked ? 'kept' : 'not kept'}`, {
        keepUnlocked,
      });
      await expect(page.getByRole('button', { name: /^Total balance/ })).toBeVisible();
      const copies = () =>
        page.evaluate(
          () =>
            new Promise<number>((resolve, reject) => {
              const open = indexedDB.open('dfx-wallet');
              open.onerror = () => reject(open.error);
              open.onsuccess = () => {
                const db = open.result;
                const names = Array.from(db.objectStoreNames);
                if (names.length === 0) return resolve(0);
                let count = 0;
                let pending = names.length;
                for (const name of names) {
                  const all = db.transaction(name, 'readonly').objectStore(name).getAll();
                  all.onerror = () => reject(all.error);
                  all.onsuccess = () => {
                    for (const item of all.result as unknown[]) {
                      const value = ((item as { value?: unknown })?.value ?? item) as
                        Record<string, unknown> | undefined;
                      if (typeof value?.syncedAt === 'number' && typeof value?.accountId === 'string') count += 1;
                    }
                    pending -= 1;
                    if (pending === 0) resolve(count);
                  };
                }
              };
            }),
        );
      if (!offlineView) {
        // walletOfflineView off: no copy on the device, and when the connection drops no offline view shows.
        expect(await copies()).toBe(0);
        await context.setOffline(true);
        await expect.poll(() => page.evaluate(() => navigator.onLine)).toBe(false);
        await page.waitForTimeout(2_000);
        await expect(page.getByTestId('passkey-offline')).toHaveCount(0);
        await expect(page.getByText(/^Last synchronized on/)).toHaveCount(0);
        expect(await copies()).toBe(0);
        return;
      }
      if (keepUnlocked && reload) await expect.poll(copies, { timeout: 30_000 }).toBe(1);
      else expect(await copies()).toBe(0);

      let sent = 0;
      page.on('request', (request) => {
        if (new URL(request.url()).pathname.includes('/v1/wallet/')) sent += 1;
      });
      await context.setOffline(true);
      const notice = page.getByTestId('passkey-offline');
      await expect(notice).toBeVisible({ timeout: 30_000 });
      await expect(notice.getByText(/^Last synchronized on .+/)).toBeVisible();
      await page.getByRole('button', { name: 'Send', exact: true }).click();
      expect(new URL(page.url()).pathname).toBe('/wallet');
      expect(sent).toBe(0);

      await context.setOffline(false);
      await expect(notice).toHaveCount(0, { timeout: 30_000 });
      await expectDesk(page);
      if (!keepUnlocked || !reload) expect(await copies()).toBe(0);
    });
  }
});
