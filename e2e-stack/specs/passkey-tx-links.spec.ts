/**
 * Opaque transaction links of the passkey wallet against the real wallet-api (app switch `walletOpaqueTxIds`; wallet-api
 * feature `opaqueHistoryIds`, DFXswiss/wallet-api#146; both positions read at runtime). While both are on, a
 * transaction opens as /wallet/tx/<historyId>, wallet-api's opaque id of its history entry, never with its txid, and an
 * old /wallet/tx/<txid> link opens no transaction page but the wallet home (the merged history answers
 * HistoryEntryNotFound for it, and the Bitcoin page does not look it up).
 *
 * The cases run on the isolated loc build and wallet-api pair featureLocPair() picks from the switch set of the run (its wallet-api,
 * sync service and database behind its front-api and wallet link), not on the loc app. The first case reads the
 * position of `opaqueHistoryIds` in the pair's wallet-api and in the loc app's at runtime before any screen, and fails
 * when either names no such feature. The cases follow the app switches of the switch set of the run
 * (fixtures/feature-switches.ts, fixtures/history-form.ts) and assert no position of their own. A row of the merged
 * history opens under wallet-api's id of the entry: h-… while `opaqueHistoryIds` is on, c-<network id>-<txid> while it
 * is off, whatever `walletOpaqueTxIds` says. A row of the Bitcoin history opens under h-… only while
 * `walletOpaqueTxIds` and `opaqueHistoryIds` are both on, else under its txid. The old txid link runs while both are on.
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
import { followWalletApiFeature } from './fixtures/feature-switches';
import { historyForm, historyRowUrl } from './fixtures/history-form';
import {
  allowHostedNames,
  ensureLocalBuildPage,
  featureLocPair,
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

// The browser resolves the hosted names to tls-edge (HOSTED_RESOLVER_ARGS); the isolated loc build of the pair calls its
// local API.
test.use({ launchOptions: { args: [...HOSTED_RESOLVER_ARGS] } });

/**
 * The build and wallet-api pair of these cases: featureLocPair() (fixtures/hosted-wallet.ts) picks it from the switch set
 * of the run, and the cases read the position of wallet-api's feature `opaqueHistoryIds` in that pair at runtime
 * (walletApiFeatures()), never from a copy.
 */
const ENV = featureLocPair();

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
    // The page the history opens and its address follow the switches (fixtures/history-form.ts): the merged entry while
    // the app switch walletBusinessHistory and the pair's wallet-api feature dfxHistory are on, the Bitcoin page while
    // either is off. A merged row opens under wallet-api's id of the entry (h-… with opaqueHistoryIds, else
    // c-<network id>-<txid>), whatever walletOpaqueTxIds says; a Bitcoin row under h-… only while walletOpaqueTxIds and
    // opaqueHistoryIds are both on, else under the txid.
    const form = await historyForm(ENV);
    const merged = form.merged;
    // Without the merged history, wallet-api refuses its routes where its feature is off (403 WalletFeatureDisabled).
    if (!merged) await expectWalletApiSideOff('walletBusinessHistory', ENV);
    const title = form.received;
    // Whether the row's own page opens under an opaque id, and whether the app's opaque links are on (the old txid
    // link below is their proof).
    const rowOpaque = merged ? form.apiOpaque : form.opaque;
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

    // The page names the txid, from wallet-api's answer, for the visitor to copy: the merged entry under «Chain
    // transactions», the Bitcoin page among its facts.
    const shownTxid = () =>
      merged
        ? page.getByRole('region', { name: 'Chain transactions' }).getByText(txid, { exact: true })
        : page.getByText(txid, { exact: true });

    // The row opens its page under the address of its form.
    await received.click();
    await expect(page.getByRole('heading', { level: 1, name: title, exact: true })).toBeVisible({
      timeout: 30_000,
    });
    await expect(page).toHaveURL(historyRowUrl(form, txid));
    await expect(shownTxid()).toBeVisible();
    // Not opaque, the address above names the txid (Bitcoin page) or wallet-api's c-<network id>-<txid> (merged entry).
    if (!rowOpaque) return;

    // Opaque: wallet-api's opaque id; the txid is in no URL.
    const historyId = lastSegment(page);
    expect(historyId).toMatch(HISTORY_ID);
    expect(page.url()).not.toContain(txid);

    // Where wallet-api keeps it: the opaque id of this account's entry of that chain transaction.
    const [stored] = await walletDb<{ id: string; entry_key: string }>(
      `SELECT id, entry_key FROM wallet_history_id WHERE wallet_account_id = $1 AND id = $2`,
      [account!.wallet_account_id, historyId],
      ENV,
    );
    expect(stored?.entry_key).toMatch(new RegExp(`^c-.+-${txid}$`));
    // The old txid link below proves the app's opaque links (walletOpaqueTxIds with opaqueHistoryIds); with the app
    // switch off only the merged rows are opaque, and the case ends here.
    if (!form.opaque) return;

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
