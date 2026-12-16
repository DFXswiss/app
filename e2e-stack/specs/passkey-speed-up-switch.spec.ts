/**
 * wallet-api's switch `bitcoinSpeedUp` and the guard of the review against everything but the click, against the real
 * wallet-api (DFXswiss/wallet-api#172). The app has no switch of its own: it follows `features.bitcoinSpeedUp` of
 * wallet-api's `GET /v1/wallet/config` (CONTRIBUTING.md, "A feature switch exists only once"), and so does this case:
 * it reads that answer of the harness's wallet-api in DEV and checks the position it finds.
 *
 * - Off: the transaction page of a waiting payment shows no Speed up and sends no request to wallet-api's speed-up
 *   routes (`.../outgoing/:txid/speed-up`, `.../incoming/:txid/speed-up`).
 * - On: no link, query parameter, history state or stored value opens the review or prepares a speed-up; only the
 *   click on Speed up does, and nothing of it is stored on the device.
 *
 * The harness runs wallet-api in DEV with `bitcoinSpeedUp` on, so a run of the harness as committed checks the on
 * position; the off position runs against a wallet-api built with the switch off, and the off position with an absent
 * switch, a config not read and a failed read is tested by Jest only (src/__tests__/passkey-speed-up.test.tsx,
 * passkey-speed-up-state.test.ts, passkey-outgoing.test.tsx, passkey-desk.test.tsx; docs/test-architecture.md,
 * "Speed up"). Each case runs for a PRF wallet and for a password wallet. Setup: fixtures/speed-up.ts.
 *
 * Owns no route: the /wallet routes are claimed by auth.spec.ts (registry/auth-account.ts).
 */

import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { HOSTED_RESOLVER_ARGS } from './fixtures/hosted-wallet';
import { ensureConfirmedCoins } from './fixtures/mempool';
import { receiverAddress } from './fixtures/regtest';
import {
  createWallet,
  ENV,
  fundConfirmed,
  kindName,
  livePrepares,
  openOutgoing,
  openSpeedUpReview,
  reopenOutgoing,
  sendAtRate,
  signInAfterOpening,
  TEXT,
  WALLET_KINDS,
} from './fixtures/speed-up';
import { setWalletApiReachable, walletApiGet } from './fixtures/wallet-api';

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

/** `features.bitcoinSpeedUp` of the harness's wallet-api in DEV, as the app reads it; absent counts as off. */
async function speedUpOffered(): Promise<boolean> {
  const { status, body } = await walletApiGet('/v1/wallet/config', ENV);
  expect(status).toBe(200);
  return (body as { features?: { bitcoinSpeedUp?: unknown } }).features?.bitcoinSpeedUp === true;
}

test.describe("Passkey wallet: wallet-api's switch bitcoinSpeedUp and the guard of the review", () => {
  test.beforeEach(async () => {
    await setWalletApiReachable(true, ENV);
  });

  for (const kind of WALLET_KINDS) {
    test(`${kindName(kind)} wallet: wallet-api's switch decides; links and stored values never open the review`, async ({
      page,
    }) => {
      test.setTimeout(480_000);
      const on = await speedUpOffered();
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

      // Only the click prepares; the device stores nothing of it (the values planted above are the only ones).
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
  }
});
