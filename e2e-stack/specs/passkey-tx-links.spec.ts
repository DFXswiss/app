/**
 * Opaque transaction links of the passkey wallet against the real wallet-api (app switch `walletOpaqueTxIds`; wallet-api
 * feature `opaqueHistoryIds`, DFXswiss/wallet-api#146; both positions read at runtime). While both are on, a
 * transaction opens as /wallet/tx/<historyId>, wallet-api's opaque id of its history entry, never with its txid, and an
 * old /wallet/tx/<txid> link opens no transaction page but the wallet home (the merged history answers
 * HistoryEntryNotFound for it, and the Bitcoin page does not look it up).
 *
 * The cases run on the build and wallet-api pair featurePair() picks from the switch set of the run (its wallet-api,
 * sync service and database behind its front-api and wallet link), not on the loc app. The first case reads the
 * position of `opaqueHistoryIds` in the pair's wallet-api and in the loc app's at runtime before any screen, and fails
 * when either names no such feature. The cases follow the app switches of the switch set of the run
 * (fixtures/feature-switches.ts) and assert no position of their own: while `walletOpaqueTxIds` and wallet-api's
 * `opaqueHistoryIds` are on the link case proves the opaque links, otherwise it proves the txid links.
 *
 * While `walletBusinessHistory` is on, the desk shows wallet-api's merged history (the pair's wallet-api serves it with
 * its feature `dfxHistory`), whose rows open the merged entry page (a received payment titled «Received», its txid under
 * «Chain transactions»); while it is off, the Bitcoin history, whose rows open the Bitcoin page («Received Bitcoin»).
 * The case expects the one the build has. A tap on the history row of a payment wallet-api still sends opens the
 * Bitcoin page under its opaque id (passkey-cancel.spec.ts).
 *
 * What the tests plant: nothing in wallet-api. The starting state is a payment from the funding wallet of the regtest
 * chain to the address the wallet shows, and the block the test mines. Outcomes are checked on the screen and in the
 * address bar first, then in wallet-api's table of opaque ids (`wallet_history_id`).
 *
 * Owns no route: the /wallet routes are claimed by auth.spec.ts (registry/auth-account.ts).
 *
 * Not covered here (limits of the harness, covered by the unit tests only):
 * - the history this build does not show (merged or Bitcoin) under opaque links (passkey-wallet-history, passkey-desk);
 * - a row without a historyId (an answer of a wallet-api without the feature while the app's switch is on and the
 *   config says it is on cannot be produced by the harness); the unit tests show such a row without a page link.
 */

import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { followSwitch, followWalletApiFeature } from './fixtures/feature-switches';
import {
  allowHostedNames,
  ensureLocalBuildPage,
  featurePair,
  HOSTED_RESOLVER_ARGS,
  openWalletAt,
} from './fixtures/hosted-wallet';
import {
  backToDesk,
  expectDesk,
  installPrfAuthenticator,
  openReceiveAddress,
  registerWallet,
  reloadUntilShown,
} from './fixtures/passkey-wallet';
import { blockCount, mineBlocks, payTo } from './fixtures/regtest';
import { expectWalletApiSideOff } from './fixtures/switch-off';
import {
  waitFor,
  waitForChainTip,
  walletAccountOfCredential,
  walletApiFeatures,
  walletDb,
} from './fixtures/wallet-api';

// The build of the pair calls its API host (dev.api.dfx.swiss or stg.api.dfx.swiss), which only this browser resolves,
// to tls-edge.
test.use({ launchOptions: { args: [...HOSTED_RESOLVER_ARGS] } });

/**
 * The build and wallet-api pair of these cases: featurePair() (fixtures/hosted-wallet.ts) picks it from the switch set
 * of the run, and the cases read the position of wallet-api's feature `opaqueHistoryIds` in that pair at runtime
 * (walletApiFeatures()), never from a copy.
 */
const ENV = featurePair();

/** wallet-api's opaque id of a history entry: h- and 22 base64url characters. */
const HISTORY_ID = /^h-[A-Za-z0-9_-]{22}$/;

/** The last path segment of the page's URL, decoded. */
function lastSegment(page: Page): string {
  const path = new URL(page.url()).pathname.replace(/\/$/, '');
  return decodeURIComponent(path.slice(path.lastIndexOf('/') + 1));
}

/**
 * Opens `path` inside the running app as the browser history does (a link the visitor kept, or Back to an entry an
 * older build wrote): the router follows the new URL without a page load, so the open wallet stays open.
 */
async function openInApp(page: Page, path: string): Promise<void> {
  await page.evaluate((target) => {
    window.history.pushState(null, '', target);
    window.dispatchEvent(new PopStateEvent('popstate'));
  }, path);
}

test.describe('Passkey wallet transaction links with wallet-api', () => {
  test('wallet-api of the pair runs opaqueHistoryIds in a position, the one of the loc app as it runs it', async () => {
    // GET /v1/wallet/config names every feature of wallet-api; followWalletApiFeature fails when it names no
    // opaqueHistoryIds (a wallet-api without the feature), so neither position is assumed.
    followWalletApiFeature(await walletApiFeatures(ENV), 'opaqueHistoryIds');
    followWalletApiFeature(await walletApiFeatures(), 'opaqueHistoryIds');
  });

  test('a received payment opens by its opaque history id, and its old txid link opens the wallet home', async ({
    page,
  }) => {
    // The page the history opens: the merged entry while the app switch walletBusinessHistory and the pair's wallet-api
    // feature dfxHistory (read here) are on, the Bitcoin page while either is off.
    const appMerged = followSwitch('walletBusinessHistory');
    const merged = followWalletApiFeature(await walletApiFeatures(ENV), 'dfxHistory') && appMerged;
    // Without the merged history, wallet-api refuses its routes where its feature is off (403 WalletFeatureDisabled).
    if (!merged) await expectWalletApiSideOff('walletBusinessHistory', ENV);
    const title = merged ? 'Received' : 'Received Bitcoin';
    // Opaque links while the app's walletOpaqueTxIds and wallet-api's opaqueHistoryIds are on; otherwise the payment
    // opens under its txid, which the case then proves (the off position of walletOpaqueTxIds).
    const appOpaque = followSwitch('walletOpaqueTxIds');
    const opaque = followWalletApiFeature(await walletApiFeatures(ENV), 'opaqueHistoryIds') && appOpaque;
    test.setTimeout(600_000);
    await allowHostedNames(page);
    const device = await installPrfAuthenticator(page);
    await openWalletAt(page, await ensureLocalBuildPage(ENV));
    await registerWallet(page, 'E2E transaction link wallet');
    const credentialId = await device.onlyCredentialId();
    const account = await waitFor(
      `wallet-api ${ENV} to store the passkey`,
      () => walletAccountOfCredential(credentialId, ENV),
      (row) => row !== undefined,
    );

    const address = await openReceiveAddress(page);
    await backToDesk(page, 'Receive');
    const txid = await payTo(address, 30_000);
    await mineBlocks(1);
    await waitForChainTip(await blockCount(), 60_000, ENV);

    // The merged history titles the row «Received», the Bitcoin history «Received Bitcoin».
    const history = page.getByRole('region', { name: 'History' });
    const received = history.getByRole('button').filter({ hasText: title }).filter({ hasText: '+0.0003' });
    await reloadUntilShown(page, received.filter({ hasNotText: /Pending|Processing|Unconfirmed/ }), 180_000);
    if (merged) await expect(history.getByText('Received Bitcoin')).toHaveCount(0);

    if (!opaque) {
      // Without opaque links the row opens the transaction under its txid, as before the switch.
      await received.click();
      await expect(page.getByRole('heading', { level: 1, name: title, exact: true })).toBeVisible({ timeout: 30_000 });
      expect(lastSegment(page)).toBe(txid);
      return;
    }

    // The page names the txid, from wallet-api's answer, for the visitor to copy: the merged entry under «Chain
    // transactions», the Bitcoin page among its facts.
    const shownTxid = () =>
      merged
        ? page.getByRole('region', { name: 'Chain transactions' }).getByText(txid, { exact: true })
        : page.getByText(txid, { exact: true });

    // The row opens its page under wallet-api's opaque id; the txid is in no URL.
    await received.click();
    await expect(page.getByRole('heading', { level: 1, name: title, exact: true })).toBeVisible({
      timeout: 30_000,
    });
    const historyId = lastSegment(page);
    expect(historyId).toMatch(HISTORY_ID);
    expect(page.url()).not.toContain(txid);
    await expect(shownTxid()).toBeVisible();

    // Where wallet-api keeps it: the opaque id of this account's entry of that chain transaction.
    const [stored] = await walletDb<{ id: string; entry_key: string }>(
      `SELECT id, entry_key FROM wallet_history_id WHERE wallet_account_id = $1 AND id = $2`,
      [account!.wallet_account_id, historyId],
      ENV,
    );
    expect(stored?.entry_key).toMatch(new RegExp(`^c-.+-${txid}$`));

    // An old link with the txid opens no transaction page: the merged history does not hold the txid
    // (HistoryEntryNotFound), the Bitcoin page does not look it up under opaque links, and the wallet home replaces it.
    await page.getByRole('button', { name: 'Back', exact: true }).click();
    await expectDesk(page);
    await openInApp(page, `/wallet/tx/${txid}`);
    await expect(page).toHaveURL(/\/wallet\/?(\?.*)?$/, { timeout: 30_000 });
    await expectDesk(page);
    await expect(page.getByRole('heading', { level: 1, name: /^Received( Bitcoin)?$/ })).toHaveCount(0);
    // The opaque link of the same entry still opens it.
    await openInApp(page, `/wallet/tx/${historyId}`);
    await expect(page.getByRole('heading', { level: 1, name: title, exact: true })).toBeVisible({
      timeout: 30_000,
    });
    await expect(shownTxid()).toBeVisible();
  });
});
