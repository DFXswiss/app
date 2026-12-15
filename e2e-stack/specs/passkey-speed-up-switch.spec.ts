/**
 * The switch `walletBitcoinSpeedUp` and the guard of the review against everything but the click, against the real
 * wallet-api (DFXswiss/wallet-api#172). The harness builds every app with the test switch set (test.json,
 * fixtures/feature-switches.ts): the case follows the position it finds there.
 *
 * - Off: the transaction page of a waiting payment shows no Speed up and sends no request to wallet-api's speed-up
 *   routes (`.../outgoing/:txid/speed-up`, `.../incoming/:txid/speed-up`), whatever wallet-api says.
 * - On: no link, query parameter, history state or stored value opens the review or prepares a speed-up; only the
 *   click on Speed up does, and nothing of it is stored on the device.
 *
 * The other position of the app is tested by Jest in both positions (src/__tests__/passkey-speed-up.test.tsx,
 * passkey-speed-up-state.test.ts, passkey-outgoing.test.tsx, passkey-desk.test.tsx, passkey-tx-breakdown.test.ts),
 * because no build of the harness switches it (docs/test-architecture.md, "Speed up"). Each case runs for a PRF wallet
 * and for a password wallet. Setup: fixtures/speed-up.ts.
 *
 * Owns no route: the /wallet routes are claimed by auth.spec.ts (registry/auth-account.ts).
 */

import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { testSwitch } from './fixtures/feature-switches';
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
  TEXT,
  WALLET_KINDS,
} from './fixtures/speed-up';
import { setWalletApiReachable } from './fixtures/wallet-api';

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

test.describe('Passkey wallet: the switch walletBitcoinSpeedUp and the guard of the review', () => {
  test.beforeEach(async () => {
    await setWalletApiReachable(true, ENV);
  });

  for (const kind of WALLET_KINDS) {
    test(`${kindName(kind)} wallet: the position of the test switch set decides; links and stored values never open the review`, async ({
      page,
    }) => {
      test.setTimeout(480_000);
      const on = testSwitch('walletBitcoinSpeedUp');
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
      await page.reload();
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible({ timeout: 60_000 });
      await page.goto(`${url.origin}${url.pathname}?speedUp=1&review=1&feeRate=99#speed-up`);
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible({ timeout: 60_000 });
      await page.waitForTimeout(3_000);
      await expect(page.getByTestId('passkey-speed-up')).toHaveCount(0);
      expect(speedUpRequests()).toBe(0);
      expect(await livePrepares(accountId, txid)).toBe(0);

      // Only the click prepares; the device stores nothing of it (the values planted above are the only ones).
      await page.evaluate(() => {
        localStorage.removeItem('speedUp');
        sessionStorage.removeItem('speedUp');
      });
      await page.getByRole('button', { name: 'Back', exact: true }).click();
      await openOutgoing(page);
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
