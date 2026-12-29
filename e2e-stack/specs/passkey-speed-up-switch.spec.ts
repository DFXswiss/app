/**
 * wallet-api's switch `bitcoinSpeedUp` and the guard of the review against everything but the click, against the real
 * wallet-api (DFXswiss/wallet-api#172). The app has no switch of its own: it follows `features.bitcoinSpeedUp` of
 * wallet-api's `GET /v1/wallet/config` (CONTRIBUTING.md, "A feature switch exists only once"), and so do these cases:
 * each reads that answer of the wallet-api it runs against, records it and checks the position it finds. The password
 * cases follow the password wallet of their wallet-api as well.
 *
 * - On (the isolated loc build of DEV's profile and `wallet-api-locdev`, whose `bitcoinSpeedUp` is on): no link, query parameter,
 *   history state or stored value opens the review or prepares a speed-up; only the click on Speed up does, and no key
 *   of localStorage or sessionStorage names a speed-up afterwards. If that wallet-api answers off, the case checks the
 *   off position instead.
 * - Off (STG's profile: the isolated loc build of STG's profile, `frontend-locstg` against `wallet-api-locstg`, whose
 *   switches are those of `wallet-api-stg`, where `bitcoinSpeedUp` is off in wallet-api `develop`, with BitcoinRegtest
 *   and its own sync service, as passkey-transaction-confirmation.spec.ts uses it; the STG build itself runs Bitcoin
 *   mainnet, which no chain of the sandbox serves). The pages of the
 *   incoming payment follow wallet-api's `dfxHistory` in STG's profile with the app switch `walletBusinessHistory` (both
 *   on: the merged history), and its `opaqueHistoryIds` with the app switch `walletOpaqueTxIds` (both on: opaque links).
 *   A real unconfirmed outgoing payment: its history row reads «Sent, waiting for confirmation», never «Speeding up…»,
 *   and opens its Bitcoin page (the hand-off of a payment wallet-api still sends), which shows its transaction ID and
 *   nothing of a speed-up, also after a reload with a history state and stored values that name one and after a link
 *   with such parameters. A real unconfirmed incoming one: with the merged history its pending entry opens that
 *   history's own page («Received», the txid under «Chain transactions»), because with the switch off nothing is handed
 *   to the Bitcoin page, and without it the Bitcoin page; its txid route shows the Bitcoin page («Received Bitcoin»,
 *   that transaction ID), or with opaque links the wallet home in its place. None of these pages shows Speed up, a reason, a state, a pair of transactions, a review or the incoming hint, nothing of a speed-up is
 *   stored, and no request goes to wallet-api's speed-up routes (`.../outgoing/:txid/speed-up`,
 *   `.../incoming/:txid/speed-up`). It skips, saying so, when that wallet-api has the switch on.
 *   It is declared only for the test switch set: STG's profile offers one network, BitcoinRegtest, which a build of
 *   another set refuses on Receive and Send as a hosted build does (CONTRIBUTING.md, "The switch set of a run").
 *
 * An absent switch, a config not read yet and a failed read are tested by Jest (src/__tests__/passkey-speed-up.test.tsx,
 * passkey-speed-up-state.test.ts, passkey-outgoing.test.tsx, passkey-desk.test.tsx; docs/test-architecture.md,
 * "Speed up"). Each case runs for a PRF wallet and for a password wallet. Setup: fixtures/speed-up.ts.
 *
 * Owns no route: the /wallet routes are claimed by auth.spec.ts (registry/auth-account.ts).
 */

import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { runSwitchSet } from './fixtures/feature-switches';
import { followSwitch, followWalletApiFeature } from './fixtures/follow-switch';
import { allowHostedNames, ensureLocalBuildPage, HOSTED_RESOLVER_ARGS, openWalletAt } from './fixtures/hosted-wallet';
import { ensureConfirmedCoins, inMempool, keepOutOfBlocks, payAtRate } from './fixtures/mempool';
import {
  expectDesk,
  installPrfAuthenticator,
  openSendAmount,
  registerPasswordWallet,
  registerWallet,
  reloadUntilShown,
} from './fixtures/passkey-wallet';
import { passwordWalletOn } from './fixtures/password-wallet';
import { mineBlocks, payTo, receiverAddress } from './fixtures/regtest';
import {
  createWallet,
  ENV,
  fact,
  fundConfirmed,
  incomingRow,
  kindName,
  livePrepares,
  openOutgoing,
  openSpeedUpReview,
  PASSWORD,
  paymentRow,
  receiveAddress,
  reopenOutgoing,
  sendAtRate,
  showHistoryRow,
  signInAfterOpening,
  TEXT,
  WALLET_KINDS,
} from './fixtures/speed-up';
import { setWalletApiReachable, walletApiConfig, walletApiFeatures } from './fixtures/wallet-api';

test.use({ launchOptions: { args: [...HOSTED_RESOLVER_ARGS] } });

/** Counts the requests the page sends to wallet-api's speed-up routes from now on. */
function countSpeedUpRequests(page: Page): () => number {
  let count = 0;
  page.on('request', (request) => {
    if (/\/wallet\/bitcoin\/[^/]+\/(outgoing|incoming)\/[^/]+\/speed-up$/.test(new URL(request.url()).pathname)) {
      count += 1;
    }
  });
  return () => count;
}

/** The features of STG's profile: those of the wallet-api behind the isolated loc build of that profile. */
async function stgFeatures(): Promise<Record<string, unknown>> {
  return ((await walletApiConfig('locstg')) as { features?: Record<string, unknown> }).features ?? {};
}

const SPEED_UP_TEST_IDS = [
  'passkey-speed-up',
  'passkey-speed-up-reason',
  'passkey-speed-up-state',
  'passkey-speed-up-txs',
  'passkey-speed-up-end',
  'passkey-speed-up-hint',
];

/**
 * The open page, which has read its answer, shows nothing of a speed-up, also a moment later: no Speed up, no reason, no
 * state, no pair of transactions, no review, no hint of the incoming review, no «Speeding up…»; and no request has gone
 * to the speed-up routes.
 */
async function expectNothingOfSpeedUp(page: Page, requests: () => number): Promise<void> {
  await page.waitForTimeout(3_000);
  await expect(page.getByRole('button', { name: TEXT.speedUp, exact: true })).toHaveCount(0);
  for (const id of SPEED_UP_TEST_IDS) await expect(page.getByTestId(id)).toHaveCount(0);
  await expect(page.getByText(TEXT.speedingUp, { exact: true })).toHaveCount(0);
  await expect(page.getByText(TEXT.hint, { exact: true })).toHaveCount(0);
  expect(requests()).toBe(0);
}

/**
 * The open Bitcoin page (passkey-tx-detail.tsx) has read wallet-api's answer, its transaction ID `txid` shows, and it
 * shows nothing of a speed-up (expectNothingOfSpeedUp).
 */
async function expectNoSpeedUp(page: Page, requests: () => number, txid?: string): Promise<void> {
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible({ timeout: 60_000 });
  await expect(fact(page, 'Transaction ID')).toContainText(txid ?? /[0-9a-f]{64}/, { timeout: 60_000 });
  await expectNothingOfSpeedUp(page, requests);
}

/** Declares a case that pays on STG's profile where the build serves its regtest chain (the header); elsewhere none. */
const it: (title: string, body: Parameters<typeof test>[2]) => void =
  runSwitchSet() === 'test' ? test : () => undefined;

test.describe("Passkey wallet: wallet-api's switch bitcoinSpeedUp and the guard of the review", () => {
  test.beforeEach(async () => {
    await setWalletApiReachable(true, ENV);
  });

  for (const kind of WALLET_KINDS) {
    test(`${kindName(kind)} wallet: wallet-api's switch decides; links and stored values never open the review`, async ({
      page,
    }) => {
      test.setTimeout(480_000);
      // While the password wallet is off on one side, passwordWalletOn proves that a passkey without PRF holds no
      // wallet, and the case ends there.
      if (kind === 'password' && !(await passwordWalletOn(page))) return;
      const on = followWalletApiFeature(await walletApiFeatures(ENV), 'bitcoinSpeedUp');
      await ensureConfirmedCoins(2, 1_000_000);
      const accountId = await createWallet(page, kind, `E2E speed-up switch ${kind}`);
      await fundConfirmed(page, accountId, [200_000]);
      const { txid } = await sendAtRate(page, accountId, await receiverAddress(), { btc: '0.0005', rate: 1 });
      const speedUpRequests = countSpeedUpRequests(page);
      await openOutgoing(page);
      // Cancel payment shows once wallet-api's answer is read: the page has decided what to offer.
      await expect(page.getByRole('button', { name: TEXT.cancelPayment })).toBeVisible({ timeout: 90_000 });

      if (!on) {
        await expect(page.getByRole('button', { name: TEXT.speedUp, exact: true })).toHaveCount(0);
        await expect(page.getByTestId('passkey-speed-up-reason')).toHaveCount(0);
        expect(speedUpRequests()).toBe(0);
        return;
      }

      // On: the page's own link with parameters and a history state that name a speed-up, and stored values that
      // look like one, open nothing and prepare nothing.
      const url = new URL(page.url());
      await page.evaluate((txidOfPayment) => {
        localStorage.setItem('speedUp', JSON.stringify({ txid: txidOfPayment, feeRate: 99 }));
        sessionStorage.setItem('speedUp', txidOfPayment);
        history.replaceState({ speedUp: txidOfPayment, review: true }, '', `${location.pathname}?speedUp=1&feeRate=99`);
      }, txid);
      // A reload keeps only the route: the hand-off to the payment's Bitcoin page is in memory, so the reloaded route is
      // the entry of the merged history. The visitor goes back and opens the payment's Bitcoin page again through its
      // history row, the page that offers Speed up: there, too, nothing opened the review or prepared anything.
      const reenter = async () => {
        await expect(page.getByRole('heading', { level: 1 })).toBeVisible({ timeout: 60_000 });
        await page.getByRole('button', { name: 'Back', exact: true }).click();
        await openOutgoing(page);
        await expect(page.getByRole('button', { name: TEXT.speedUp, exact: true })).toBeVisible({ timeout: 60_000 });
        await page.waitForTimeout(3_000);
        await expect(page.getByTestId('passkey-speed-up')).toHaveCount(0);
        expect(speedUpRequests()).toBe(0);
        expect(await livePrepares(accountId, txid)).toBe(0);
      };
      await page.reload();
      await reenter();
      // A link loads the page: an opening, which asks for the passkey first (walletPasskeyOnOpen, DFXswiss/app#2033).
      await page.goto(`${url.origin}${url.pathname}?speedUp=1&review=1&feeRate=99#speed-up`);
      await signInAfterOpening(page);
      await reenter();

      // Only the click prepares; after it no key of localStorage or sessionStorage names a speed-up (the keys planted
      // above, removed here, were the only ones).
      await page.evaluate(() => {
        localStorage.removeItem('speedUp');
        sessionStorage.removeItem('speedUp');
      });
      const review = await openSpeedUpReview(page, reopenOutgoing);
      expect(speedUpRequests()).toBeGreaterThan(0);
      const stored = await page.evaluate(() =>
        [...Object.keys(localStorage), ...Object.keys(sessionStorage)].filter((key) => /speed/i.test(key)),
      );
      expect(stored).toEqual([]);
      await review.getByRole('button', { name: TEXT.keep }).click();
      await expect(review).toHaveCount(0);
    });

    // The off position on the isolated loc build of STG's profile, against wallet-api `develop` with STG's switches
    // (`bitcoinSpeedUp` off there), BitcoinRegtest and its own sync service. The wallet is made, funded and pays as
    // passkey-transaction-confirmation.spec.ts does on this build (that wallet-api has no database helper here: the desk shows what its sync
    // service has read). No other case mines meanwhile (playwright.config.ts runs one worker, and each CI shard brings
    // up its own stack with its own node), and this case mines no block after the payment; the waiting transactions are
    // kept out of blocks all the same (keepOutOfBlocks), so the case does not rest on that.
    it(`${kindName(kind)} wallet: with wallet-api's switch off (STG's profile), waiting transactions offer nothing of a speed-up`, async ({
      page,
    }) => {
      test.setTimeout(600_000);
      const stg = await stgFeatures();
      test.skip(
        followWalletApiFeature(stg, 'bitcoinSpeedUp'),
        "wallet-api-locstg (STG's profile) has bitcoinSpeedUp on: the position off has no wallet-api here",
      );
      test.skip(
        kind === 'password' && !followWalletApiFeature(stg, 'passwordWallet'),
        "wallet-api-locstg (STG's profile) has passwordWallet off",
      );
      await ensureConfirmedCoins(3, 1_000_000);
      const speedUpRequests = countSpeedUpRequests(page);
      await allowHostedNames(page);
      await installPrfAuthenticator(page, { prf: kind === 'prf' });
      await openWalletAt(page, await ensureLocalBuildPage('locstg'));
      if (kind === 'prf') await registerWallet(page, `E2E speed-up off ${kind}`);
      // Kept unlocked on this device, so an opening asks the passkey alone (signInAfterOpening).
      else await registerPasswordWallet(page, `E2E speed-up off ${kind}`, PASSWORD, true);
      const address = await receiveAddress(page);
      await payTo(address, 300_000);
      await mineBlocks(1);
      await reloadUntilShown(page, page.getByRole('button', { name: /^Total balance/ }), 180_000);

      // A payment of 15 000 sats from the desk, as passkey-transaction-confirmation.spec.ts sends one on this build.
      const amount = await openSendAmount(page, await receiverAddress(), 'locstg');
      await amount.getByRole('button', { name: 'BTC, switch to sats' }).click();
      await amount.getByLabel('Amount (sats)').fill('15000');
      await amount.getByRole('button', { name: 'Continue', exact: true }).click();
      await expect(page.getByRole('heading', { level: 1, name: 'Check the payment' })).toBeVisible({ timeout: 30_000 });
      const confirm = page.getByTestId('passkey-send-review').getByRole('button', { name: 'Confirm and send' });
      const prepareError = page.getByTestId('passkey-send-review-error');
      for (let attempt = 0; ; attempt += 1) {
        await expect(confirm.or(prepareError)).toBeVisible({ timeout: 30_000 });
        if (await confirm.isVisible()) break;
        await expect(prepareError).toContainText('still being synchronised');
        expect(attempt, 'prepare still refused after waiting for the sync').toBeLessThan(5);
        await page.waitForTimeout(10_000);
        await page.getByRole('button', { name: 'Try again' }).click();
      }
      await confirm.click();
      const done = page.getByTestId('passkey-send-done');
      await expect(done.getByRole('status')).toHaveText('Payment sent', { timeout: 60_000 });
      await done.getByRole('button', { name: 'Done' }).click();
      await expectDesk(page);

      await openOutgoing(page);
      const txid = /[0-9a-f]{64}/.exec((await fact(page, 'Transaction ID').textContent()) ?? '')?.[0] ?? '';
      expect(txid).toMatch(/^[0-9a-f]{64}$/);
      const releasePayment = await keepOutOfBlocks(txid);
      // A real unconfirmed incoming payment: the funding wallet pays the wallet at 1 sat/vB.
      const parent = await payAtRate(address, 200_000, { feeRate: 1 });
      const releaseParent = await keepOutOfBlocks(parent);
      try {
        expect(await inMempool(txid)).toBe(true);
        // The payment's page and its row read as on develop: nothing of a speed-up, no request to its routes.
        await expectNoSpeedUp(page, speedUpRequests);

        // Links, a history state and stored values that name a speed-up open nothing and ask nothing.
        const url = new URL(page.url());
        await page.evaluate((txidOfPayment) => {
          localStorage.setItem('speedUp', JSON.stringify({ txid: txidOfPayment, feeRate: 99 }));
          sessionStorage.setItem('speedUp', txidOfPayment);
          history.replaceState(
            { speedUp: txidOfPayment, review: true },
            '',
            `${location.pathname}?speedUp=1&feeRate=99`,
          );
        }, txid);
        const reenter = async () => {
          await expect(page.getByRole('heading', { level: 1 })).toBeVisible({ timeout: 60_000 });
          await page.getByRole('button', { name: 'Back', exact: true }).click();
          await expectDesk(page);
          await expect(paymentRow(page, TEXT.speedingUp)).toHaveCount(0);
          await openOutgoing(page);
          await expectNoSpeedUp(page, speedUpRequests);
        };
        await page.reload();
        await signInAfterOpening(page);
        await reenter();
        await page.goto(`${url.origin}${url.pathname}?speedUp=1&review=1&feeRate=99#speed-up`);
        await signInAfterOpening(page);
        await reenter();
        await page.evaluate(() => {
          localStorage.removeItem('speedUp');
          sessionStorage.removeItem('speedUp');
        });

        // The incoming payment. With the merged history (the app switch walletBusinessHistory and wallet-api's dfxHistory)
        // and bitcoinSpeedUp off, its pending entry hands nothing to the Bitcoin page (pendingBitcoinRow,
        // passkey-desk.tsx openHistoryRow) and opens the merged history's own page of the entry
        // (passkey-business-detail.tsx): «Received», the parent under «Chain transactions». Without the merged history
        // the row opens the Bitcoin page.
        const businessHistory = followSwitch('walletBusinessHistory');
        const merged = followWalletApiFeature(stg, 'dfxHistory') && businessHistory;
        await page.getByRole('button', { name: 'Back', exact: true }).click();
        await expectDesk(page);
        const incoming = incomingRow(page);
        await showHistoryRow(page, incoming, 180_000);
        await incoming.first().click();
        if (merged) {
          await expect(page.getByRole('heading', { level: 1, name: 'Received', exact: true })).toBeVisible({
            timeout: 30_000,
          });
          await expect(
            page.getByRole('region', { name: 'Chain transactions' }).getByText(parent, { exact: true }),
          ).toBeVisible({ timeout: 30_000 });
          await expectNothingOfSpeedUp(page, speedUpRequests);
        } else {
          await expect(page.getByRole('heading', { level: 1, name: 'Received Bitcoin' })).toBeVisible({
            timeout: 30_000,
          });
          await expectNoSpeedUp(page, speedUpRequests, parent);
        }

        // Its txid route (connect-passkey.tsx). Without opaque links (the app switch walletOpaqueTxIds or wallet-api's
        // opaqueHistoryIds off) it shows the Bitcoin page of the incoming payment, also with the merged history, which
        // holds no such id (its chain entries are `c-<network>-<txid>`): there, too, nothing of a speed-up. With opaque
        // links the Bitcoin page does not look the txid up, and the wallet home replaces the old link.
        const opaqueSwitch = followSwitch('walletOpaqueTxIds');
        const opaque = followWalletApiFeature(stg, 'opaqueHistoryIds') && opaqueSwitch;
        await page.goto(`${url.origin}/wallet/tx/${parent}`);
        await signInAfterOpening(page);
        if (opaque) {
          await expect(page).toHaveURL(/\/wallet\/?(\?.*)?$/, { timeout: 60_000 });
          await expectDesk(page);
          await expect(page.getByRole('heading', { level: 1, name: /^Received( Bitcoin)?$/ })).toHaveCount(0);
          await expectNothingOfSpeedUp(page, speedUpRequests);
        } else {
          await expect(page.getByRole('heading', { level: 1, name: 'Received Bitcoin' })).toBeVisible({
            timeout: 60_000,
          });
          await expectNoSpeedUp(page, speedUpRequests, parent);
        }

        // No key of localStorage or sessionStorage names a speed-up.
        const stored = await page.evaluate(() =>
          [...Object.keys(localStorage), ...Object.keys(sessionStorage)].filter((key) => /speed/i.test(key)),
        );
        expect(stored).toEqual([]);
        expect(speedUpRequests()).toBe(0);
      } finally {
        await releasePayment();
        await releaseParent();
      }
    });
  }
});
