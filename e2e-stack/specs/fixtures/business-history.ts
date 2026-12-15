import { readFile } from 'fs/promises';
import { expect, test, type Download, type Locator, type Page } from '@playwright/test';
import { queryOne, queryRows } from './db';
import { testSwitch } from './feature-switches';
import { allowHostedNames, ensureLocalBuildPage, openWalletAt } from './hosted-wallet';
import {
  backToDesk,
  countPasskeySignIns,
  installPrfAuthenticator,
  openReceiveAddress,
  registerPasswordWallet,
  registerWallet,
  reloadUntilShown,
  walletPage,
  type VirtualPasskeyDevice,
} from './passkey-wallet';
import { blockCount, mineBlocks, payTo } from './regtest';
import { waitFor, waitForChainTip, walletAccountOfCredential, walletApiGet, walletDb } from './wallet-api';

/**
 * The merged business history of the passkey wallet in the harness (specs/passkey-business-history.spec.ts and
 * specs/passkey-business-history-cases.spec.ts). The cases run on the DEV build of the app on http://localhost:3003
 * against wallet-api in DEV (wallet-api-dev, wallet-sync-dev, wallet-db-dev, behind front-api-dev and wallet-link-dev),
 * the one pair that holds the link key pair of the run (compose.yml, scripts/up.sh). The switches they depend on: the
 * app switches `walletBusinessHistory`, `walletReload`, `walletTradePages`, `passwordWallet` and `walletBtcAmount`
 * (src/config/features/test.json, the set of the harness builds), the wallet-api features `dfxHistory`,
 * `businessReceipts`, `chainReceipts`, `opaqueHistoryIds`, `sessionReloadSecret` and `passwordWallet`
 * (src/config/environments/<env>.ts of DFXswiss/wallet-api) and the DFX API's switch `walletHistoryGrant` of the
 * history-grant routes (src/config/environments/<env>.ts of DFXswiss/backend). followBusinessHistory,
 * followOpaqueHistoryIds, followWalletReload, followTradePages, followPasswordWallet and followAppSwitch read the app
 * switches from the set and the wallet-api features from GET /v1/wallet/config, and each case follows what it finds.
 *
 * `walletHistoryGrant` is the exception: the cases that make the link (expectLinked, and the refusal case, which
 * needs the grant before wallet-api refuses it) need it on and do not follow it. The harness can neither read the
 * position the api service runs with nor run an API process with it off (as api-switch-off does for hardwareKeyLogin),
 * so a link case run against an API with the switch off fails at POST /v1/historyGrant instead of proving the off
 * position. The gap is tracked in DFXswiss/app#2107.
 *
 * These helpers drive the screens as a visitor does and read where the function left its outcome (wallet-api's
 * `dfx_link`, the DFX API's `history_grant`); they answer no request.
 */

/** The wallet-api of the DEV build. */
export const ENV = 'dev' as const;

/** wallet-api's opaque id of a history entry while its feature `opaqueHistoryIds` is on: h- and 22 base64url characters. */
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

/** The sentence the login shows when a passkey can hold no wallet (PASSKEY_PRF_UNSUPPORTED of passkey-host.ts). */
export const PRF_UNSUPPORTED = 'This passkey cannot hold a wallet on this device.';

/**
 * Follows the password account (a passkey without PRF), and never skips: the app switch `passwordWallet` of the harness
 * builds and wallet-api's feature `passwordWallet` of ENV (GET /v1/wallet/config), both recorded on the case. Returns
 * true while both are on: the case then creates a password account (newDevWallet with 'password'). Otherwise the case
 * proves here that no password account can be made, and returns false so the case ends there: while wallet-api's
 * feature is off its seed route answers 403 WalletFeatureDisabled; and with either one off a new wallet on a passkey
 * without PRF ends on the login's error «This passkey cannot hold a wallet on this device.» (connect-passkey.tsx: the
 * app registers without the password account, or wallet-api refuses it), with no password step and no desk.
 */
export async function followPasswordWallet(page: Page): Promise<boolean> {
  const appOn = followAppSwitch('passwordWallet');
  const apiOn = await walletApiFeature('passwordWallet');
  if (appOn && apiOn) return true;
  if (!apiOn) await expectFeatureRefused('/v1/wallet/seed', 'passwordWallet');
  await allowHostedNames(page);
  await installPrfAuthenticator(page, { prf: false });
  await openWalletAt(page, await ensureLocalBuildPage(ENV));
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(page.getByText('Do you already have a DFX wallet?')).toBeVisible({ timeout: 30_000 });
  await page.getByRole('button', { name: 'Create a new wallet' }).click();
  await page.getByLabel('Wallet name').fill('E2E business password wallet off');
  await page.getByRole('button', { name: 'Create wallet' }).click();
  await expect(page.getByText(PRF_UNSUPPORTED, { exact: true })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole('heading', { name: 'Set your wallet password' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Settings' })).toHaveCount(0);
  return false;
}

/** The app switch of the merged business history. */
export const BUSINESS_HISTORY_SWITCH = 'walletBusinessHistory';

/**
 * The wallet-api features behind the merged history: `dfxHistory` (the history, its entries and the DFX link),
 * `businessReceipts` (the receipt of an entry and the CoinTracking export) and `chainReceipts` (the receipt of a chain
 * entry, which the receipt of an entry renders for a send, receive or self entry), each with the GET routes its
 * WalletFeatureGuard refuses with 403 `WalletFeatureDisabled` while it is off. The guard runs before the session, so a
 * request without one gets that refusal.
 */
export const HISTORY_FEATURE_ROUTES = {
  dfxHistory: ['/v1/wallet/history', '/v1/wallet/dfx-link'],
  businessReceipts: ['/v1/wallet/history/export/cointracking', `/v1/wallet/history/h-${'A'.repeat(22)}/receipt`],
  chainReceipts: [`/v1/wallet/bitcoin/BitcoinRegtest/transactions/${'0'.repeat(64)}/receipt`],
} as const;
export type HistoryFeature = keyof typeof HISTORY_FEATURE_ROUTES;

/** The features a case of the history needs: every case dfxHistory; the receipts and the export more. */
export const HISTORY = ['dfxHistory'] as const satisfies readonly HistoryFeature[];
export const CHAIN_RECEIPT = [
  'dfxHistory',
  'businessReceipts',
  'chainReceipts',
] as const satisfies readonly HistoryFeature[];
export const BUSINESS_RECEIPT = ['dfxHistory', 'businessReceipts'] as const satisfies readonly HistoryFeature[];

/** Records the position of a switch on the running case (annotation `switch`, `<name>=on|off`). */
function recordPosition(name: string, on: boolean): void {
  test.info().annotations.push({ type: 'switch', description: `${name}=${on ? 'on' : 'off'}` });
}

/** Reads the app switch `name` of the harness builds (fixtures/feature-switches.ts), records it on the case, returns it. */
export function followAppSwitch(name: string): boolean {
  const on = testSwitch(name);
  recordPosition(name, on);
  return on;
}

/**
 * Records on the case a part of the function its switch positions leave without an automated case (annotation `gap`),
 * with the reason and the issue that tracks it.
 */
export function recordGap(description: string): void {
  test.info().annotations.push({ type: 'gap', description });
}

/** The position of the wallet-api feature `name` that wallet-api of ENV runs with, from GET /v1/wallet/config. */
async function walletApiFeature(name: string): Promise<boolean> {
  const config = await walletApiGet('/v1/wallet/config', ENV);
  expect(config.status, `GET /v1/wallet/config of wallet-api ${ENV}`).toBe(200);
  const value = (config.body as { features?: Record<string, unknown> }).features?.[name];
  if (typeof value !== 'boolean') throw new Error(`wallet-api ${ENV} names no feature ${name}`);
  recordPosition(`wallet-api:${name}`, value);
  return value;
}

/** wallet-api answers `route` (GET, without a session) with 403 WalletFeatureDisabled, as for a feature that is off. */
async function expectFeatureRefused(route: string, feature: string): Promise<void> {
  const answer = await walletApiGet(route, ENV);
  expect(
    { status: answer.status, code: (answer.body as { code?: unknown } | undefined)?.code },
    `GET ${route} of wallet-api ${ENV} while ${feature} is off`,
  ).toEqual({ status: 403, code: 'WalletFeatureDisabled' });
}

/**
 * Follows the switch set the case depends on, and never skips: the app switch walletBusinessHistory of the harness
 * builds (fixtures/feature-switches.ts) and the wallet-api `features` the case needs, as wallet-api of ENV answers them
 * in GET /v1/wallet/config. Each position is recorded on the case. Returns true while all are on: the case then runs
 * the function. Otherwise the case proves here that the function is unreachable and returns false, so the case ends
 * there: every wallet-api feature that is off refuses its routes with 403 `WalletFeatureDisabled`, and while the app
 * switch is off the wallet shows its Bitcoin history and asks wallet-api for no merged history (expectHistoryOff).
 */
export async function followBusinessHistory(page: Page, features: readonly HistoryFeature[]): Promise<boolean> {
  const appOn = testSwitch(BUSINESS_HISTORY_SWITCH);
  recordPosition(BUSINESS_HISTORY_SWITCH, appOn);
  const config = await walletApiGet('/v1/wallet/config', ENV);
  expect(config.status, `GET /v1/wallet/config of wallet-api ${ENV}`).toBe(200);
  const running = (config.body as { features?: Record<string, unknown> }).features ?? {};
  const off: HistoryFeature[] = [];
  for (const feature of features) {
    const value = running[feature];
    if (typeof value !== 'boolean') throw new Error(`wallet-api ${ENV} names no feature ${feature}`);
    recordPosition(`wallet-api:${feature}`, value);
    if (!value) off.push(feature);
  }
  if (appOn && off.length === 0) return true;
  for (const feature of off) {
    for (const route of HISTORY_FEATURE_ROUTES[feature]) await expectFeatureRefused(route, feature);
  }
  if (!appOn) await expectHistoryOff(page);
  return false;
}

/**
 * The off position of walletBusinessHistory: a paid wallet on the DEV build shows its Bitcoin history («Received
 * Bitcoin», whose row opens the Bitcoin page with the txid), no hint about the link, no export and no receipt, and the
 * page asks wallet-api for no merged history, entry, receipt, export or DFX link.
 */
async function expectHistoryOff(page: Page): Promise<void> {
  const requests: string[] = [];
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (['/v1/wallet/history', '/v1/wallet/dfx-link'].some((prefix) => url.pathname.startsWith(prefix))) {
      requests.push(`${request.method()} ${url.pathname}`);
    }
  });
  await newDevWallet(page, 'E2E Bitcoin history wallet');
  const address = await openReceiveAddress(page);
  await backToDesk(page, 'Receive');
  const txid = await payTo(address, 100_000);
  await mineBlocks(1);
  await waitForChainTip(await blockCount(), 60_000, ENV);
  const received = historyRegion(page)
    .getByRole('button')
    .filter({ hasText: 'Received Bitcoin' })
    .filter({ hasText: `+${btc(100_000)}` });
  await reloadUntilShown(page, received.filter({ hasNotText: /Pending|Processing|Unconfirmed/ }), 180_000);
  await expect(page.getByText(LINK_HINT)).toHaveCount(0);
  await expect(page.getByRole('button', { name: /\(CSV\)$/ })).toHaveCount(0);
  await received.click();
  await expect(page).toHaveURL(/\/wallet\/tx\//);
  await expect(page.getByRole('heading', { level: 1, name: 'Received Bitcoin' })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText(txid, { exact: true })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Chain transactions' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Download receipt (PDF)', exact: true })).toHaveCount(0);
  expect(requests, 'requests for the merged history').toEqual([]);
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
 * Follows wallet-api's feature `opaqueHistoryIds`, which decides the form of a merged history entry's id: the position
 * wallet-api of ENV runs with, from `features` of its GET /v1/wallet/config (a wallet-api that names no such feature runs
 * without it), recorded on the case as `wallet-api:opaqueHistoryIds=on|off`. A row of the merged history always opens
 * /wallet/tx/<entry id> with the id wallet-api answers (businessRow and openHistoryRow of the app); the app switch
 * `walletOpaqueTxIds` shapes only the Bitcoin history and wallet-api's payment rows, so it does not decide this form.
 */
export async function followOpaqueHistoryIds(): Promise<boolean> {
  const config = await walletApiGet('/v1/wallet/config', ENV);
  expect(config.status, `GET /v1/wallet/config of wallet-api ${ENV}`).toBe(200);
  const value = (config.body as { features?: Record<string, unknown> }).features?.opaqueHistoryIds ?? false;
  if (typeof value !== 'boolean') throw new Error(`wallet-api ${ENV} answers opaqueHistoryIds with no boolean`);
  recordPosition('wallet-api:opaqueHistoryIds', value);
  return value;
}

/** The id of a chain transaction's entry while `opaqueHistoryIds` is off: c-<network>-<txid>, carrying the txid. */
export function chainEntryId(txid: string): RegExp {
  return new RegExp(`^c-[A-Za-z0-9]+-${txid}$`);
}

/**
 * Follows whether a page reload keeps the open wallet: the app switch `walletReload` of the harness builds
 * (fixtures/feature-switches.ts) and wallet-api's feature `sessionReloadSecret`, from `features` of GET /v1/wallet/config
 * of wallet-api in ENV (a wallet-api that names no such feature runs without it). Both positions are recorded on the case
 * (`walletReload=on|off`, `wallet-api:sessionReloadSecret=on|off`). Returns true while both are on.
 */
export async function followWalletReload(): Promise<boolean> {
  const appOn = testSwitch('walletReload');
  recordPosition('walletReload', appOn);
  const config = await walletApiGet('/v1/wallet/config', ENV);
  expect(config.status, `GET /v1/wallet/config of wallet-api ${ENV}`).toBe(200);
  const value = (config.body as { features?: Record<string, unknown> }).features?.sessionReloadSecret ?? false;
  if (typeof value !== 'boolean') throw new Error(`wallet-api ${ENV} answers sessionReloadSecret with no boolean`);
  recordPosition('wallet-api:sessionReloadSecret', value);
  return appOn && value;
}

/**
 * Reloads the page as a visitor does and waits until `reopened` holds, following the reload of the open wallet
 * (followWalletReload): while it keeps the wallet, the page opens again with no passkey sign-in; otherwise the login form
 * shows and «Log in» signs in with the passkey once. A kept wallet also needs activity of the user within the idle limit
 * of a reload (SEC-260, 15 minutes, passkey-reload.ts); the cases reload a few minutes after their sign-in and clicks,
 * well within it.
 */
export async function reloadOpenWallet(page: Page, reopened: () => Promise<void>): Promise<void> {
  const kept = await followWalletReload();
  const signIns = countPasskeySignIns(page);
  await page.reload();
  if (!kept) {
    await expect(page.getByText('Log in with your passkey')).toBeVisible({ timeout: 30_000 });
    // The reload itself asked for no passkey; only «Log in» does.
    expect(signIns(), 'passkey sign-ins before «Log in»').toBe(0);
    await page.getByRole('button', { name: 'Log in' }).click();
  }
  await reopened();
  if (kept) expect(signIns(), 'passkey sign-ins of a reload that keeps the wallet').toBe(0);
  else expect(signIns(), 'passkey sign-ins of the login after the reload').toBeGreaterThan(0);
}

/** A GET of one history entry at wallet-api (GET /v1/wallet/history/:id), not its receipt and not the export. */
function isEntryRead(method: string, pathname: string): boolean {
  return method === 'GET' && /^\/v1\/wallet\/history\/[^/]+$/.test(pathname);
}

/**
 * Opens the history entry `row` and waits for its page titled `title`, under the entry id wallet-api answers
 * (followOpaqueHistoryIds): its opaque id (h- and 22 base64url characters) exactly while `opaqueHistoryIds` is on;
 * otherwise its other id, for a chain transaction c-<network>-<txid> (chainEntryId), never the bare txid. The page reads
 * exactly that entry from wallet-api. With `txid`, also waits for that chain transaction under «Chain transactions».
 * Returns the entry's id.
 */
export async function openEntry(page: Page, row: Locator, title: string, txid?: string): Promise<string> {
  const opaque = await followOpaqueHistoryIds();
  const read = page.waitForResponse(
    (response) => isEntryRead(response.request().method(), new URL(response.url()).pathname),
    { timeout: 30_000 },
  );
  await row.click();
  const answer = await read;
  await expect(page.getByRole('heading', { level: 1, name: title, exact: true })).toBeVisible({ timeout: 30_000 });
  await expect(page).toHaveURL(/\/wallet\/tx\/[^/?#]+/);
  const id = entryIdOfUrl(page);
  expect(answer.status(), `GET /v1/wallet/history/${id}`).toBe(200);
  const readPath = new URL(answer.url()).pathname;
  expect(decodeURIComponent(readPath.slice(readPath.lastIndexOf('/') + 1))).toBe(id);
  if (opaque) {
    expect(id).toMatch(HISTORY_ID);
    if (txid) expect(page.url()).not.toContain(txid);
  } else {
    expect(id).not.toMatch(HISTORY_ID);
    if (txid) expect(id, 'the entry id of a chain transaction without opaque history ids').toMatch(chainEntryId(txid));
  }
  if (txid) {
    await expect(
      page.getByRole('region', { name: 'Chain transactions' }).getByText(txid, { exact: true }),
    ).toBeVisible();
  }
  return id;
}

/**
 * The value of the fact `label` on an entry page: the <dd> next to the <dt> that reads exactly `label` (EntryFacts of
 * passkey-business-detail.tsx). A label and a value can read the same (the time row «Completed» next to the status
 * «Completed»), so a case reads a fact by its label, never a bare text.
 */
export function entryFact(page: Page, label: string): Locator {
  const exact = new RegExp(`^${label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`);
  return page.locator('dt').filter({ hasText: exact }).locator('xpath=following-sibling::dd[1]');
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

/** One request of the link the page sent, recorded when it leaves the page. */
export type LinkRequest = { method: string; path: string };

/**
 * Records, in order, every request of the link the page sends (the same routes as recordLinkCalls), at the moment it
 * leaves the page, before any answer. The counts of what the page did not send are checked on these
 * (expectLinkRequests), because an answer is recorded only after its body was read and may arrive later.
 */
export function recordLinkRequests(page: Page): LinkRequest[] {
  const requests: LinkRequest[] = [];
  page.on('request', (request) => {
    const url = new URL(request.url());
    const method = request.method();
    if (method === 'OPTIONS' || !LINK_PATH.test(url.pathname)) return;
    requests.push({ method, path: url.pathname });
  });
  return requests;
}

/**
 * Checks how many requests of the link the page sent: `POST /v1/historyGrant`, `PUT /v1/wallet/dfx-link` and
 * `DELETE /v1/historyGrant/:id`. Call it only after a point the app reaches once its link step is over, such as
 * leaveBuyAfterLink, so that a request the page sends too late is counted too.
 */
export function expectLinkRequests(
  requests: LinkRequest[],
  expected: { grantPost: number; linkPut: number; grantDelete: number },
): void {
  const count = (method: string, path: RegExp) =>
    requests.filter((request) => request.method === method && path.test(request.path)).length;
  expect(
    {
      grantPost: count('POST', GRANT_POST),
      linkPut: count('PUT', DFX_LINK),
      grantDelete: count('DELETE', GRANT_DELETE),
    },
    `requests of the link: ${JSON.stringify(requests)}`,
  ).toEqual(expected);
}

/**
 * Leaves the buy page to the desk (leaveBuy) and waits for the desk's next load of the merged history
 * (GET /v1/wallet/history). The link step runs at the DFX login on the buy page; once the visitor left that page and
 * the desk loaded its history, the step is over, and expectLinkRequests counts all it sent.
 */
export async function leaveBuyAfterLink(page: Page): Promise<void> {
  const loaded = page.waitForResponse(
    (response) => response.request().method() === 'GET' && new URL(response.url()).pathname === '/v1/wallet/history',
    { timeout: 60_000 },
  );
  await leaveBuy(page);
  expect((await loaded).status(), 'GET /v1/wallet/history after leaving the buy page').toBe(200);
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

/** The app switch of the wallet's own trade pages (/wallet/buy, /wallet/sell). */
export const TRADE_PAGES_SWITCH = 'walletTradePages';

/**
 * Follows the app switch `walletTradePages` of the harness builds, recorded on the case: while on, the DFX login of a
 * buy opens the wallet's own buy page /wallet/buy; while off, the same login (with the same link step) hands off to the
 * app's earlier buy page /buy (openDfx of passkey-desk.tsx). Returns the position.
 */
export function followTradePages(): boolean {
  return followAppSwitch(TRADE_PAGES_SWITCH);
}

/** The app's earlier buy page /buy, which the desk hands off to while `walletTradePages` is off. */
const LEGACY_BUY_URL = /^https?:\/\/[^/]+\/buy(\?|#|$)/;

/**
 * Waits for the buy page the DFX login of a buy opened, as `ownPages` (followTradePages) selects it: the wallet's own
 * buy page /wallet/buy with its heading, or the hand-off to /buy without the wallet's buy page.
 */
export async function expectBuyOpen(page: Page, ownPages: boolean, timeoutMs = 60_000): Promise<void> {
  if (ownPages) {
    await expect(page).toHaveURL(/\/wallet\/buy(\?|$)/, { timeout: timeoutMs });
    await expect(walletPage(page, 'Buy').getByRole('heading', { level: 1, name: 'Buy' })).toBeVisible();
    return;
  }
  await expect(page).toHaveURL(LEGACY_BUY_URL, { timeout: timeoutMs });
  await expect(walletPage(page, 'Buy')).toHaveCount(0);
}

/**
 * The DFX sign-in of a buy, as a visitor starts it: Receive › Bank purchase signs in to the DFX API with the wallet key
 * and opens the buy page `walletTradePages` selects (followTradePages, expectBuyOpen). Leaves the page open and returns
 * whether it is the wallet's own buy page.
 */
export async function openBuy(page: Page): Promise<boolean> {
  const ownPages = followTradePages();
  await page.getByRole('button', { name: 'Receive', exact: true }).click();
  await walletPage(page, 'Receive').getByRole('button', { name: 'Bank purchase' }).click({ timeout: 30_000 });
  await expectBuyOpen(page, ownPages);
  return ownPages;
}

/**
 * Leaves the buy page back to the Receive page and from there to the desk: the wallet's own buy page through its Back
 * control; the hand-off to /buy, which the Receive tile pushed, through the browser's Back.
 */
export async function leaveBuy(page: Page): Promise<void> {
  if (testSwitch(TRADE_PAGES_SWITCH)) await walletPage(page, 'Buy').getByRole('button', { name: 'Back' }).click();
  else await page.goBack();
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
 * revoked. Returns the grant's id. What the page must not send (a second grant, a second link, a revocation) is checked
 * by expectLinkRequests once the link step is over. Needs the DFX API's switch `walletHistoryGrant` on, which it does
 * not follow (see the module comment, DFXswiss/app#2107).
 */
export async function expectLinked(calls: LinkCall[], walletAccountId: string): Promise<number> {
  const [saved] = await waitForCalls(calls, 'PUT', DFX_LINK);
  expect(saved.status, `PUT /v1/wallet/dfx-link: ${JSON.stringify(saved.body)}`).toBe(200);
  expect(saved.body).toMatchObject({ state: 'active' });
  const [read] = await waitForCalls(calls, 'GET', DFX_LINK);
  expect(read.body).toMatchObject({ state: 'none' });
  const [post] = await waitForCalls(calls, 'POST', GRANT_POST);
  expect(post.status).toBe(201);
  const grantId = (post.body as { id?: unknown }).id;
  expect(typeof grantId).toBe('number');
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
