/**
 * The values in the display currency on «Check the payment» are bound to the sats the device verified (SEC-277),
 * against the real wallet-api (switch `walletFiatValues` of the app; wallet-api's feature `fiatValues`). wallet-api
 * sends the value of the amount and of the fee with the prepared payment (`fiat` of the prepare answer); the device
 * shows them only while both are the value of the verified sats at one price, within the rounding to 2 decimals
 * (passkey-fiat-value.ts, withPrepareFiat). The real wallet-api computes both from its one stored price, so its values
 * pass and show; the case checks on the screen that the shown values are the verified sats at one price. Once with a
 * PRF passkey and once with a passkey without PRF, a password account (CONTRIBUTING.md, "Password wallets are equal to
 * PRF wallets"): the check needs no key and no login state, so both accounts get it alike.
 *
 * The cases follow the switch set of the run (fixtures/feature-switches.ts): while `walletFiatValues` is off the
 * review shows no value and the page asks the value route nothing; the password case follows `passwordWallet` and,
 * while it is off, proves that a passkey without PRF holds no wallet; the amount is typed in the unit
 * `walletBtcAmount` offers (fillSendAmount).
 *
 * Not covered here: values of wallet-api that disagree with the sats. The real wallet-api never sends them, and
 * answering for it in the browser would replace this service's API (CONTRIBUTING.md, "Real tests"); that refusal is
 * covered by the unit tests of withPrepareFiat and of the send panel.
 *
 * The cases run on the isolated loc build and wallet-api pair featureLocPair() picks from the switch set of the run (fixtures/hosted-
 * wallet.ts; compose.yml, "The isolated loc build on DEV's wallet-api profile"), as passkey-fiat-values.spec.ts does, and read the position of
 * wallet-api's feature `fiatValues` in the pair at runtime (walletApiFeatures()). They are a file of their own so that
 * they do not touch the cancel and fiat value
 * specs of other open pull requests.
 *
 * Owns no route: the /wallet routes are claimed by auth.spec.ts (registry/auth-account.ts).
 *
 * What the tests plant: a payment from the funding wallet of the regtest chain to the wallet's receive address, and the
 * block that confirms it. The price comes from the sync service's job price-quotes (the price mock); nothing is planted
 * for it.
 */

import type { Locator } from '@playwright/test';
import { expect, test } from './fixtures';
import { followSwitch, followWalletApiFeature } from './fixtures/feature-switches';
import { expectPasswordAccountRefused, recordPasswordAnswers } from './fixtures/further-wallets';
import {
  allowHostedNames,
  ensureLocalBuildPage,
  featureLocPair,
  HOSTED_RESOLVER_ARGS,
  openWalletAt,
} from './fixtures/hosted-wallet';
import {
  backToDesk,
  fillSendAmount,
  installPrfAuthenticator,
  openReceiveAddress,
  openSendAmount,
  registerPasswordWallet,
  registerWallet,
} from './fixtures/passkey-wallet';
import { blockCount, mineBlocks, payTo, receiverAddress } from './fixtures/regtest';
import { expectWalletApiSideOff, recordRequests } from './fixtures/switch-off';
import {
  setWalletApiReachable,
  waitFor,
  waitForAccountSynced,
  waitForChainTip,
  waitForSyncJobSuccess,
  walletAccountOfCredential,
  walletApiFeatures,
  walletApiGet,
} from './fixtures/wallet-api';

test.use({ launchOptions: { args: [...HOSTED_RESOLVER_ARGS] } });

/**
 * The build and wallet-api pair of these cases: featureLocPair() (fixtures/hosted-wallet.ts) picks it from the switch set
 * of the run, and the cases read the position of wallet-api's feature `fiatValues` in that pair at runtime
 * (walletApiFeatures()), never from a copy.
 */
const ENV = featureLocPair();
const AMOUNT_SATS = 15_000;
const PASSWORD = 'correct horse battery staple 42';

/** The CHF value a fiat line shows («≈ CHF 10.88»), in hundredths. */
async function chfCents(line: Locator): Promise<number> {
  const text = (await line.textContent()) ?? '';
  const match = /CHF\s*([\d’',]*\d)\.(\d{2})/.exec(text);
  expect(match, `a CHF value in «${text}»`).not.toBeNull();
  return Number(match![1].replace(/[’',]/g, '')) * 100 + Number(match![2]);
}

test.describe('Passkey wallet: the values of Check the payment are bound to the verified sats', () => {
  test.beforeEach(async () => {
    await setWalletApiReachable(true, ENV);
    // A fresh stack answers 503 PricesNotSynced until the sync service stored a price (403 where wallet-api has
    // fiatValues off: nothing to wait for).
    const probe = await walletApiGet(
      `/v1/wallet/prices/btc/value?sats=${AMOUNT_SATS}&currency=chf&blockchain=BitcoinRegtest`,
      ENV,
    );
    if (probe.status === 503) await waitForSyncJobSuccess('price-quotes', 120_000, ENV);
  });

  for (const kind of ['prf', 'password'] as const) {
    test(`the amount and the network fee show their CHF value at one price (${kind} account)`, async ({ page }) => {
      test.setTimeout(360_000);
      await allowHostedNames(page);
      const valueRequests = recordRequests(page, ['/v1/wallet/prices/btc/value']);
      const seedRequests = recordRequests(page, ['/v1/wallet/seed']);
      const passwordAnswers = recordPasswordAnswers(page);
      const device = await installPrfAuthenticator(page, { prf: kind === 'prf' });
      await openWalletAt(page, await ensureLocalBuildPage(ENV));
      if (kind === 'prf') {
        await registerWallet(page, 'E2E bound fiat values');
      } else if (!followSwitch('passwordWallet')) {
        // Switch passwordWallet off: a passkey without PRF holds no wallet. The registration ends on the old answer,
        // shows no password step, asks wallet-api for no password account, and wallet-api refuses the seed where its
        // own switch is off.
        await page.getByRole('button', { name: 'Log in' }).click();
        await expect(page.getByText('Do you already have a DFX Web Wallet?')).toBeVisible({ timeout: 30_000 });
        await page.getByRole('button', { name: 'Create a new wallet' }).click();
        await page.getByLabel('Wallet name').fill('E2E bound fiat values password');
        await page.getByRole('button', { name: 'Create wallet' }).click();
        await expect(page.getByRole('alert')).toHaveText('This passkey cannot hold a wallet on this device.', {
          timeout: 30_000,
        });
        await expect(page.getByRole('heading', { name: 'Set your wallet password' })).toHaveCount(0);
        expect(seedRequests, 'requests to the seed route').toEqual([]);
        await expectWalletApiSideOff('passwordWallet', ENV);
        return;
      } else if (!followWalletApiFeature(await walletApiFeatures(ENV), 'passwordWallet')) {
        // The app offers the password wallet, the pair's wallet-api has its feature passwordWallet off: no password
        // account.
        await page.getByRole('button', { name: 'Log in' }).click();
        await expect(page.getByText('Do you already have a DFX Web Wallet?')).toBeVisible({ timeout: 30_000 });
        await page.getByRole('button', { name: 'Create a new wallet' }).click();
        await page.getByLabel('Wallet name').fill('E2E bound fiat values password');
        await page.getByRole('button', { name: 'Create wallet' }).click();
        await expectPasswordAccountRefused(page, passwordAnswers, ENV, PASSWORD);
        return;
      } else {
        await registerPasswordWallet(page, 'E2E bound fiat values password', PASSWORD);
      }
      const account = await waitFor(
        `wallet-api ${ENV} to store the passkey`,
        async () => walletAccountOfCredential(await device.onlyCredentialId(), ENV),
        (row) => row !== undefined,
      );
      const accountId = account!.wallet_account_id;
      const address = await openReceiveAddress(page);
      await backToDesk(page, 'Receive');
      await payTo(address, 200_000);
      await mineBlocks(1);
      await waitForChainTip(await blockCount(), 60_000, ENV);
      await waitForAccountSynced(accountId, 90_000, ENV);

      const amount = await openSendAmount(page, await receiverAddress(), ENV);
      const shownAmount = await fillSendAmount(amount, AMOUNT_SATS);
      await amount.getByRole('button', { name: 'Continue', exact: true }).click();
      const review = page.getByTestId('passkey-send-review');
      await expect(page.getByRole('heading', { level: 1, name: 'Check the payment' })).toBeVisible({ timeout: 30_000 });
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

      // The verified sats of the review: the amount typed and the fee of the PSBT.
      await expect(review.getByText(shownAmount, { exact: true })).toBeVisible();
      const feeRow = review.locator('dl > div').filter({ has: page.locator('dt', { hasText: 'Network fee' }) });
      const feeSats = Number(/(\d+) sats/.exec((await feeRow.locator('dd').textContent()) ?? '')?.[1]);
      expect(Number.isInteger(feeSats) && feeSats > 0, `network fee ${feeSats}`).toBe(true);

      const amountLine = review.getByTestId('passkey-review-fiat');
      const feeLine = review.getByTestId('passkey-review-fee-fiat');
      // Switch walletFiatValues off: the review shows no value in the display currency, and the page asked the value
      // route nothing.
      if (!followSwitch('walletFiatValues')) {
        await expect(amountLine).toHaveCount(0);
        await expect(feeLine).toHaveCount(0);
        expect(valueRequests, 'requests to the value route').toEqual([]);
        return;
      }
      // wallet-api's feature fiatValues, read in the pair: while it is off the prepare answer carries no `fiat`, so the
      // review shows no value in the display currency either.
      if (!followWalletApiFeature(await walletApiFeatures(ENV), 'fiatValues')) {
        await expect(amountLine).toHaveCount(0);
        await expect(feeLine).toHaveCount(0);
        return;
      }

      // Both values show, and they are the verified sats at one price: the fee's value is the fee's share of the
      // amount's value, within the rounding of both to the cent.
      await expect(amountLine).toContainText('≈ CHF');
      await expect(feeLine).toContainText('≈ CHF');
      const amountCents = await chfCents(amountLine);
      const feeCents = await chfCents(feeLine);
      expect(amountCents).toBeGreaterThan(0);
      const implied = (feeSats * amountCents) / AMOUNT_SATS;
      expect(Math.abs(feeCents - implied)).toBeLessThanOrEqual(0.5 + (feeSats * 0.5) / AMOUNT_SATS);
    });
  }
});
