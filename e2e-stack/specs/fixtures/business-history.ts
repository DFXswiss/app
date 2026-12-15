import { readFile } from 'fs/promises';
import { expect, type Download, type Locator, type Page } from '@playwright/test';
import { queryOne, queryRows } from './db';
import { allowHostedNames, ensureLocalBuildPage, openWalletAt } from './hosted-wallet';
import {
  backToDesk,
  installPrfAuthenticator,
  openReceiveAddress,
  registerPasswordWallet,
  registerWallet,
  reloadUntilShown,
  walletPage,
  type VirtualPasskeyDevice,
} from './passkey-wallet';
import { blockCount, mineBlocks, payTo } from './regtest';
import { waitFor, waitForChainTip, walletAccountOfCredential, walletDb } from './wallet-api';

/**
 * The merged business history of the passkey wallet in the harness (specs/passkey-business-history.spec.ts and
 * specs/passkey-business-history-cases.spec.ts). The cases run on the DEV build of the app on http://localhost:3003
 * against wallet-api in DEV (wallet-api-dev, wallet-sync-dev, wallet-db-dev, behind front-api-dev and wallet-link-dev):
 * wallet-api's `dev` environment has the switches `dfxHistory`, `businessReceipts` and `chainReceipts` on
 * (src/config/environments/dev.ts of DFXswiss/wallet-api), its `loc` environment has them off, and only the DEV pair
 * holds the link key pair of the run (compose.yml, scripts/up.sh). The DFX API serves the history-grant routes with its
 * switch `walletHistoryGrant`, on in its `loc` environment (src/config/environments/loc.ts of DFXswiss/backend).
 *
 * These helpers drive the screens as a visitor does and read where the function left its outcome (wallet-api's
 * `dfx_link`, the DFX API's `history_grant`); they answer no request.
 */

/** The wallet-api of the DEV build. */
export const ENV = 'dev' as const;

/** wallet-api's opaque id of a history entry (its feature `opaqueHistoryIds`, on in DEV): h- and 22 base64url characters. */
export const HISTORY_ID = /^h-[A-Za-z0-9_-]{22}$/;

/** The hints about the link of the DFX account the history once showed; the app shows none in any link state. */
export const LINK_HINT = /DFX account is (not )?linked|link to your DFX account/i;

export const COINTRACKING_HEADER =
  'type,buyAmount,buyAsset,sellAmount,sellAsset,fee,feeAsset,exchange,tradeGroup,comment,date,txid,buyValueInEur,sellValueInEur';

/** The password of the password accounts of these cases (test-only). */
export const WALLET_PASSWORD = 'E2E business history password 7';

/** A PRF account, or a password account (a passkey without PRF; CONTRIBUTING.md, "Password wallets are equal"). */
export type AccountKind = 'prf' | 'password';

export type DevWallet = { device: VirtualPasskeyDevice; walletAccountId: string };

/** Opens the DEV build at /wallet on a device with a new authenticator, and creates a new wallet of `kind`. */
export async function newDevWallet(page: Page, name: string, kind: AccountKind = 'prf'): Promise<DevWallet> {
  await allowHostedNames(page);
  const device = await installPrfAuthenticator(page, { prf: kind === 'prf' });
  await openWalletAt(page, await ensureLocalBuildPage(ENV));
  return registerDevWallet(page, device, name, kind);
}

/** Creates a new wallet of `kind` on the open login form of the DEV build, with the passkey `device` makes. */
export async function registerDevWallet(
  page: Page,
  device: VirtualPasskeyDevice,
  name: string,
  kind: AccountKind = 'prf',
): Promise<DevWallet> {
  if (kind === 'prf') await registerWallet(page, name);
  else await registerPasswordWallet(page, name, WALLET_PASSWORD);
  const credentialId = await device.onlyCredentialId();
  const account = await waitFor(
    'wallet-api in DEV to store the passkey',
    () => walletAccountOfCredential(credentialId, ENV),
    (row) => row !== undefined,
  );
  return { device, walletAccountId: account!.wallet_account_id };
}

/** The history region of the desk. */
export function historyRegion(page: Page): Locator {
  return page.getByRole('region', { name: 'History' });
}

/**
 * Pays `sats` from the funding wallet to the receive address the wallet shows, mines the block and waits on the desk
 * until the merged history shows the payment as a settled «Received» row (the Bitcoin history would say «Received
 * Bitcoin»). Returns its txid and its row.
 */
export async function receivePayment(page: Page, sats: number): Promise<{ txid: string; row: Locator }> {
  const address = await openReceiveAddress(page);
  await backToDesk(page, 'Receive');
  const txid = await payTo(address, sats);
  await mineBlocks(1);
  await waitForChainTip(await blockCount(), 60_000, ENV);
  const history = historyRegion(page);
  const row = history
    .getByRole('button')
    .filter({ hasText: 'Received' })
    .filter({ hasText: `+${btc(sats)}` });
  await reloadUntilShown(page, row.filter({ hasNotText: /Pending|Processing|Unconfirmed/ }), 180_000);
  await expect(history.getByText('Received Bitcoin')).toHaveCount(0);
  return { txid, row };
}

/** `sats` as the BTC amount the history shows (0.001 for 100 000 sats). */
export function btc(sats: number): string {
  return (sats / 1e8).toFixed(8).replace(/0+$/, '').replace(/\.$/, '');
}

/**
 * Opens the history entry `row` and waits for its page titled `title`, under wallet-api's opaque id; with `txid`, also
 * for that chain transaction under «Chain transactions». Returns the entry's id.
 */
export async function openEntry(page: Page, row: Locator, title: string, txid?: string): Promise<string> {
  await row.click();
  await expect(page.getByRole('heading', { level: 1, name: title, exact: true })).toBeVisible({ timeout: 30_000 });
  await expect(page).toHaveURL(/\/wallet\/tx\/h-/);
  const id = entryIdOfUrl(page);
  expect(id).toMatch(HISTORY_ID);
  if (txid) {
    await expect(
      page.getByRole('region', { name: 'Chain transactions' }).getByText(txid, { exact: true }),
    ).toBeVisible();
  }
  return id;
}

/** The entry id of the address bar on an entry page. */
export function entryIdOfUrl(page: Page): string {
  const path = new URL(page.url()).pathname.replace(/\/$/, '');
  return decodeURIComponent(path.slice(path.lastIndexOf('/') + 1));
}

/**
 * Opens `path` inside the running app as the browser history does (a link the visitor kept): the router follows the new
 * URL without a page load, so the open wallet stays open.
 */
export async function openInApp(page: Page, path: string): Promise<void> {
  await page.evaluate((target) => {
    window.history.pushState(null, '', target);
    window.dispatchEvent(new PopStateEvent('popstate'));
  }, path);
}

/** Clicks the button `name` (in `scope`, default the page) and returns the file the browser downloaded, with its content. */
export async function download(
  page: Page,
  name: string,
  scope: Page | Locator = page,
): Promise<{ file: Download; content: Buffer }> {
  const started = page.waitForEvent('download', { timeout: 60_000 });
  await scope.getByRole('button', { name, exact: true }).click();
  const file = await started;
  expect(await file.failure()).toBeNull();
  return { file, content: await readFile((await file.path()) as string) };
}

/** Downloads the receipt of the open entry page and checks that it is a PDF. */
export async function downloadReceipt(page: Page): Promise<Buffer> {
  const receipt = await download(page, 'Download receipt (PDF)');
  expect(receipt.file.suggestedFilename()).toMatch(/\.pdf$/);
  expect(receipt.content.subarray(0, 5).toString('latin1')).toBe('%PDF-');
  await expect(page.getByRole('alert')).toHaveCount(0);
  return receipt.content;
}

/** One answer of the link calls the page received: the DFX API's history grant and wallet-api's DFX link. */
export type LinkCall = { method: string; path: string; status: number; body: unknown };

const LINK_PATH = /^\/v1\/(historyGrant(\/\d+)?|wallet\/dfx-link)$/;

/**
 * Records, in order, the answers the page receives to the calls of the link: `POST /v1/historyGrant` and
 * `DELETE /v1/historyGrant/:id` of the DFX API, `GET` and `PUT /v1/wallet/dfx-link` of wallet-api.
 */
export function recordLinkCalls(page: Page): LinkCall[] {
  const calls: LinkCall[] = [];
  page.on('response', (response) => {
    const url = new URL(response.url());
    const method = response.request().method();
    if (method === 'OPTIONS' || !LINK_PATH.test(url.pathname)) return;
    const status = response.status();
    void response
      .json()
      .catch(() => undefined)
      .then((body) => calls.push({ method, path: url.pathname, status, body }));
  });
  return calls;
}

/** The recorded calls of `method` to a path that matches `path`. */
export function callsOf(calls: LinkCall[], method: string, path: RegExp): LinkCall[] {
  return calls.filter((call) => call.method === method && path.test(call.path));
}

export const GRANT_POST = /^\/v1\/historyGrant$/;
export const GRANT_DELETE = /^\/v1\/historyGrant\/\d+$/;
export const DFX_LINK = /^\/v1\/wallet\/dfx-link$/;

/** Waits until at least `count` recorded calls of `method` to `path` arrived, and returns them. */
export async function waitForCalls(
  calls: LinkCall[],
  method: string,
  path: RegExp,
  count = 1,
  timeoutMs = 60_000,
): Promise<LinkCall[]> {
  await expect
    .poll(() => callsOf(calls, method, path).length, {
      message: `at least ${count} answer(s) to ${method} ${path}`,
      timeout: timeoutMs,
    })
    .toBeGreaterThanOrEqual(count);
  return callsOf(calls, method, path);
}

/**
 * The DFX sign-in of a buy, as a visitor starts it: Receive › Bank purchase signs in to the DFX API with the wallet key
 * and opens the wallet's own buy page. Leaves the page open.
 */
export async function openBuy(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Receive', exact: true }).click();
  await walletPage(page, 'Receive').getByRole('button', { name: 'Bank purchase' }).click({ timeout: 30_000 });
  await expect(page).toHaveURL(/\/wallet\/buy(\?|$)/, { timeout: 60_000 });
  await expect(walletPage(page, 'Buy').getByRole('heading', { level: 1, name: 'Buy' })).toBeVisible();
}

/** Leaves the buy page through its Back control and the Receive page back to the desk. */
export async function leaveBuy(page: Page): Promise<void> {
  await walletPage(page, 'Buy').getByRole('button', { name: 'Back' }).click();
  await expect(page).toHaveURL(/\/wallet\/receive(\?|$)/, { timeout: 30_000 });
  await backToDesk(page, 'Receive');
}

/** wallet-api's link of the account, or undefined while it has none (state `none` of GET /v1/wallet/dfx-link). */
export async function dfxLinkRow(
  walletAccountId: string,
): Promise<{ state: string; last_sync_at: Date | null; last_error: string | null } | undefined> {
  const rows = await walletDb<{ state: string; last_sync_at: Date | null; last_error: string | null }>(
    `SELECT state, last_sync_at, last_error FROM dfx_link WHERE wallet_account_id = $1`,
    [walletAccountId],
    ENV,
  );
  return rows[0];
}

/** The history grant `id` of the DFX API: its account and whether it is revoked. */
export async function historyGrant(id: number): Promise<{ userDataId: number; revoked: Date | null } | undefined> {
  return queryOne<{ userDataId: number; revoked: Date | null }>(
    `SELECT "userDataId" AS "userDataId", revoked FROM history_grant WHERE id = $1`,
    [id],
  );
}

/** Every history grant of the DFX account `userDataId`, oldest first. */
export async function historyGrantsOfAccount(userDataId: number): Promise<{ id: number; revoked: Date | null }[]> {
  return queryRows<{ id: number; revoked: Date | null }>(
    `SELECT id, revoked FROM history_grant WHERE "userDataId" = $1 ORDER BY id`,
    [userDataId],
  );
}

/**
 * Waits for the link the DFX login of a buy makes: wallet-api answered `none` first, the DFX API issued the grant
 * (201), and wallet-api stored it (200 `active`); then wallet-api's link row is active and the grant at DFX is not
 * revoked. Returns the grant's id.
 */
export async function expectLinked(calls: LinkCall[], walletAccountId: string): Promise<number> {
  const [saved] = await waitForCalls(calls, 'PUT', DFX_LINK);
  expect(saved.status, `PUT /v1/wallet/dfx-link: ${JSON.stringify(saved.body)}`).toBe(200);
  expect(saved.body).toMatchObject({ state: 'active' });
  const [read] = callsOf(calls, 'GET', DFX_LINK);
  expect(read?.body).toMatchObject({ state: 'none' });
  const posts = callsOf(calls, 'POST', GRANT_POST);
  expect(posts).toHaveLength(1);
  expect(posts[0].status).toBe(201);
  const grantId = (posts[0].body as { id?: unknown }).id;
  expect(typeof grantId).toBe('number');
  expect(callsOf(calls, 'DELETE', GRANT_DELETE)).toHaveLength(0);
  expect((await dfxLinkRow(walletAccountId))?.state).toBe('active');
  expect((await historyGrant(grantId as number))?.revoked ?? null).toBeNull();
  return grantId as number;
}

/**
 * Waits until wallet-api's sync service in DEV read the linked DFX account with the stored credential: the link has a
 * last sync and no error. That read goes through front-api-dev to the DFX API with the credential the sync service
 * opened with its private key, so it proves the sealed credential works end to end.
 */
export async function waitForLinkSynced(walletAccountId: string, timeoutMs = 400_000): Promise<void> {
  await waitFor(
    'the sync service of wallet-api in DEV to read the linked DFX account',
    () => dfxLinkRow(walletAccountId),
    (row) => row?.state === 'active' && row.last_sync_at !== null && row.last_error === null,
    timeoutMs,
  );
}
