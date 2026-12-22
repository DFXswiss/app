/**
 * An unconfirmed incoming amount is sent on without a speed-up, against the real wallet-api: the passkey wallet
 * receives a payment at a low fee rate that stays unconfirmed, and its owner sends most of it on at once. wallet-api
 * spends the unconfirmed output (the app asks with `includeUnconfirmed`, #2016) and adds to the fee what the parent
 * lacks for the chosen rate (`packageFee`, child pays for parent, DFXswiss/wallet-api#169); the device accepts that
 * bounded part (`@dfx.swiss/wallet` with DFXswiss/packages#346). The node then holds parent and child, and the two
 * together pay the chosen rate, so a miner takes both. Once a block holds them, the history lists both payments and
 * the balance is what is left. Each case runs for a PRF wallet and for a password wallet (CONTRIBUTING.md, "Password
 * wallets are equal to PRF wallets"), which signs with the key of its password instead of the passkey's PRF output.
 *
 * The cases run on the isolated loc build of the app (compose.yml frontend-locdev: a local API, BitcoinRegtest,
 * test.json) on http://localhost:3005 against wallet-api of DEV's profile (wallet-api-locdev) behind front-api-locdev
 * (compose.yml, "The isolated loc build on DEV's wallet-api profile"), as passkey-custom-fee.spec.ts does: the rate is chosen with Custom (app switch `walletCustomFee`, wallet-api's
 * `customFeeRate`, on in its `dev` and `stg` environments and their loc-only profiles, off in plain `loc`), and the password wallet needs wallet-api's
 * `passwordWallet`, on in all three.
 * wallet-api runs at the head of the chosen branch or its override (CONTRIBUTING.md, "Tests on demand"); it needs
 * DFXswiss/wallet-api#169, which is on its develop.
 *
 * Owns no route: the /wallet routes are claimed by auth.spec.ts (registry/auth-account.ts).
 *
 * What the test plants: an incoming payment from the funding wallet of the regtest chain at 1 sat/vB that is not mined
 * (fixtures/mempool.ts), and the block it mines at the end. Outcomes are checked on the screen first, then where they
 * land: wallet-api's outbox (`btc_outgoing_transaction`) and the node's mempool and chain.
 *
 * Not every unconfirmed incoming amount can be sent on: wallet-api leaves an output out of every send while an
 * unconfirmed ancestor's own parents are unknown to its sync service (`withoutUnknownAncestry`), until it confirms, and
 * refuses a chain beyond its ancestor bounds. The speed-up review therefore shows its hint that the amount can be sent
 * on only once a child of the payment was prepared (passkey-speed-up.tsx, SPEED_UP_INCOMING_HINT).
 *
 * Not covered here: a chain beyond wallet-api's bound of 24 unconfirmed ancestors (422 `TooManyUnconfirmedAncestors`),
 * which passkey-speed-up-incoming.spec.ts covers for the speed-up of an incoming payment, and the sender replacing the
 * incoming payment, which that spec covers while the review is open (before any child is sent). No full-stack case
 * covers a parent whose fee wallet-api cannot read (it then counts 0 for it) or the sender replacing the incoming
 * payment after the child was sent.
 */

import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { allowHostedNames, ensureLocalBuildPage, HOSTED_RESOLVER_ARGS, openWalletAt } from './fixtures/hosted-wallet';
import {
  childOfUnconfirmedParent,
  ensureConfirmedCoins,
  inMempool,
  mempoolEntry,
  ownRate,
  payAtRate,
} from './fixtures/mempool';
import {
  backToDesk,
  expectDesk,
  installPrfAuthenticator,
  openReceiveAddress,
  openSendAmount,
  registerPasswordWallet,
  registerWallet,
  reloadUntilShown,
} from './fixtures/passkey-wallet';
import { mempoolTxids, mineBlocks, receivedSats, receiverAddress } from './fixtures/regtest';
import {
  outgoingTransactions,
  setWalletApiReachable,
  waitFor,
  waitForAccountSynced,
  walletAccountOfCredential,
} from './fixtures/wallet-api';

// The hosted names resolve to tls-edge in this browser only, as in every case of the harness that opens a build page.
test.use({ launchOptions: { args: [...HOSTED_RESOLVER_ARGS] } });

/**
 * The wallet-api of DEV's profile behind the isolated loc build, as passkey-custom-fee.spec.ts uses it: `customFeeRate`
 * and `passwordWallet` on.
 */
const ENV = 'locdev';
const PASSWORD = 'forward horse battery 7';

/** The incoming payment, its rate, and what the owner sends on. */
const INCOMING_SATS = 200_000;
const PARENT_RATE = 1;
const FORWARD_SATS = 150_000;
/** The price mock's BTC price in CHF (images/price-mock). */
const CHF_PER_BTC = 72_514.31;

type WalletKind = 'prf' | 'password';

/** The total balance button for `sats`, as the desk shows it in CHF at the price mock's price. */
function totalBalance(page: Page, sats: number) {
  const chf = (sats * CHF_PER_BTC) / 100_000_000;
  // The desk shows the integer and the cents apart; accept the cents rounded either way.
  const shown = [Math.floor(chf * 100), Math.round(chf * 100)].map(
    (cents) => `${Math.floor(cents / 100)} \\.${String(cents % 100).padStart(2, '0')}`,
  );
  return page.getByRole('button', { name: new RegExp(`^Total balance (${[...new Set(shown)].join('|')}) CHF`) });
}

/** Creates a wallet of `kind` on the isolated loc build and returns its wallet-api account. */
async function createWallet(page: Page, kind: WalletKind, name: string): Promise<string> {
  await allowHostedNames(page);
  const device = await installPrfAuthenticator(page, { prf: kind === 'prf' });
  await openWalletAt(page, await ensureLocalBuildPage(ENV));
  if (kind === 'prf') {
    await registerWallet(page, name);
  } else {
    // A passkey without PRF: the app asks for a password; the wallet stays unlocked on this device, so the reloads
    // below find the desk again without the password.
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

test.describe('Passkey wallet: an unconfirmed incoming amount is sent on without a speed-up', () => {
  test.beforeEach(async () => {
    await setWalletApiReachable(true, ENV);
  });

  for (const kind of ['prf', 'password'] as const) {
    test(`${kind === 'prf' ? 'PRF' : 'password'} wallet: the child spends the unconfirmed output and the two pay the chosen rate, then both confirm`, async ({
      page,
    }) => {
      test.setTimeout(480_000);
      // A confirmed coin of the funding wallet for the incoming payment, made before anything is left unconfirmed.
      await ensureConfirmedCoins(1, 1_000_000);
      const accountId = await createWallet(page, kind, `E2E forward ${kind}`);

      // The incoming payment: 1 sat/vB, signalling BIP-125, not mined.
      const address = await openReceiveAddress(page);
      await backToDesk(page, 'Receive');
      const parent = await payAtRate(address, INCOMING_SATS, { feeRate: PARENT_RATE });
      expect(Math.round(await ownRate(parent))).toBe(PARENT_RATE);
      // The balance counts the unconfirmed amount; the desk shows it once the sync service has read the mempool.
      await reloadUntilShown(page, totalBalance(page, INCOMING_SATS), 180_000);
      await waitForAccountSynced(accountId, 90_000, ENV);
      expect(await inMempool(parent), 'the incoming payment is still unconfirmed').toBe(true);

      // The owner sends most of it on at once: amount, then Custom with a rate above the parent's.
      const destination = await receiverAddress();
      const amount = await openSendAmount(page, destination, ENV);
      // test.json has walletBtcAmount on: the amount step opens in BTC.
      await amount.getByLabel('Amount (BTC)').fill('0.0015');
      await amount.getByRole('button', { name: 'Continue', exact: true }).click();
      await expect(page.getByRole('heading', { level: 1, name: 'Check the payment' })).toBeVisible({ timeout: 30_000 });
      const review = page.getByTestId('passkey-send-review');
      const confirm = review.getByRole('button', { name: 'Confirm and send' });
      const prepareError = page.getByTestId('passkey-send-review-error');
      // Until the sync service has read the addresses Send asked about, prepare answers 409 AccountSyncPending; the
      // visitor waits and tries again (as passkey-custom-fee.spec.ts does).
      for (let attempt = 0; ; attempt += 1) {
        await expect(confirm.or(prepareError)).toBeVisible({ timeout: 30_000 });
        if (await confirm.isVisible()) break;
        await expect(prepareError).toContainText('still being synchronised');
        expect(attempt, 'prepare still refused after the account was synced').toBeLessThan(5);
        await waitForAccountSynced(accountId, 90_000, ENV);
        await page.getByRole('button', { name: 'Try again' }).click();
      }

      await review.getByRole('button', { name: 'Custom', exact: true }).click();
      // wallet-api's bounds start at the relay minimum of 0.1 (as passkey-custom-fee.spec.ts reads them).
      const bounds = review.getByText(/^\d+(?:\.\d)? to \d+(?:\.\d)? sat\/vB$/);
      await expect(bounds, "wallet-api of DEV's profile names the bounds of a custom fee rate").toBeVisible({
        timeout: 10_000,
      });
      const [, max] = ((await bounds.textContent()) ?? '').match(/\d+(?:\.\d)?/g)!.map(Number);
      // wallet-api's maximum is at least 10 sat/vB; 6 is well above the parent's rate.
      const rate = Math.min(6, max);
      expect(rate).toBeGreaterThan(PARENT_RATE);
      await review.getByLabel('Fee rate (sat/vB)').fill(String(rate));
      await review.getByRole('button', { name: 'Apply' }).click();
      await expect(review.getByRole('button', { name: /Custom/ })).toContainText(`${rate} sat/vB`, { timeout: 30_000 });
      await expect(confirm).toBeEnabled();
      const feeRow = review.locator('dl > div').filter({ has: page.locator('dt', { hasText: 'Network fee' }) });
      // With walletFiatValues (test.json; wallet-api of DEV's profile has fiatValues on) the row adds wallet-api's value of the fee
      // after the sats, "≈ CHF 0.10" (as passkey-custom-fee.spec.ts reads it).
      const shownFee = Number(
        /^(\d+) sats(?:≈ (?:CHF|€|\$) \d+\.\d{2})?$/.exec(
          ((await feeRow.locator('dd').textContent()) ?? '').trim(),
        )?.[1],
      );
      expect(Number.isInteger(shownFee) && shownFee > 0, `network fee ${shownFee}`).toBe(true);
      await confirm.click();
      const done = page.getByTestId('passkey-send-done');
      await expect(done.getByRole('status')).toHaveText('Payment sent', { timeout: 60_000 });

      // wallet-api's outbox holds the payment with the fee shown, and the sync service broadcast it.
      const [sent] = await waitFor(
        'the payment to be broadcast',
        () => outgoingTransactions(accountId, ENV),
        (rows) => rows[0]?.status === 'broadcast',
      );
      expect(sent).toMatchObject({ amount: String(FORWARD_SATS), destination, fee: String(shownFee) });

      // The node holds parent and child: the child spends the unconfirmed output, and the two together pay at least the
      // chosen rate (wallet-api prices on the largest signatures, so a little above it), which the child alone pays more
      // than: it carries what the parent lacks.
      const pkg = await childOfUnconfirmedParent(sent.txid, parent);
      expect(pkg.child.fee).toBe(shownFee);
      expect(pkg.packageRate, `package rate ${pkg.packageRate}`).toBeGreaterThanOrEqual(rate);
      expect(pkg.packageRate, `package rate ${pkg.packageRate}`).toBeLessThan(rate + 1);
      expect(pkg.chunkRate, `chunk rate ${pkg.chunkRate}`).toBeGreaterThanOrEqual(rate);
      expect(pkg.child.fee / pkg.child.vsize).toBeGreaterThan(rate);
      expect(pkg.parent.fee / pkg.parent.vsize).toBeLessThan(rate);
      expect((await mempoolEntry(parent)).spentBy).toContain(sent.txid);
      await done.getByRole('button', { name: 'Done' }).click();
      await expectDesk(page);

      // A block holds both. The payment is confirmed in wallet-api, the receiver has the amount, and the desk lists
      // the incoming and the outgoing payment, both confirmed, with what is left as the balance.
      await mineBlocks(1);
      await waitFor(
        'the payment to be confirmed',
        () => outgoingTransactions(accountId, ENV),
        (rows) => rows[0]?.status === 'confirmed',
      );
      const mempool = await mempoolTxids();
      expect(mempool).not.toContain(parent);
      expect(mempool).not.toContain(sent.txid);
      expect(await receivedSats(destination, 1)).toBe(FORWARD_SATS);

      const history = page.getByRole('region', { name: 'History' });
      const settled = (title: string) =>
        history
          .getByRole('button')
          .filter({ hasText: title })
          .filter({ hasNotText: /Unconfirmed|Pending/ });
      await reloadUntilShown(page, settled('Sent'), 180_000);
      await expect(settled('Received')).toBeVisible({ timeout: 30_000 });
      // No payment of wallet-api's outbox is left as a row of its own.
      await expect(
        history
          .getByRole('button')
          .filter({ hasText: /Being sent|Sent, waiting for confirmation|Speeding up…|Cancelling…/ }),
      ).toHaveCount(0);
      await reloadUntilShown(page, totalBalance(page, INCOMING_SATS - FORWARD_SATS - shownFee), 120_000);
    });
  }
});
