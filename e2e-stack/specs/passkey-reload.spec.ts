/**
 * A page reload of the passkey wallet against the real wallet-api (switch `walletReload`, its value in
 * `src/config/features/`; CONTRIBUTING.md, "Reload of the passkey wallet"): a reload keeps the open wallet without a passkey sign-in while its
 * session is valid, a new tab while the first holds the wallet reopens nothing (one tab, M-07), the words of a wallet
 * whose seed comes from the passkey are kept only under the session's reload secret and a non-extractable key of the
 * browser, and signing out or a session wallet-api ended opens nothing. The device is a Chromium virtual authenticator
 * with the PRF extension. With the switch `walletOfflineView` on, the desk keeps its display copy beside
 * the reload entry, a reload while wallet-api cannot be reached (front-api's link to it switched off) shows that copy
 * read-only with "Last synchronized on", the next load once wallet-api answers opens the wallet, and signing out (also
 * from the offline view) removes the entry and the copy.
 *
 * The cases run on the isolated loc build of the app (compose.yml frontend-locdev: a local API, BitcoinRegtest, test.json) on
 * http://localhost:3005, whose relying party is `localhost`, against wallet-api of DEV's profile (wallet-api-locdev) behind front-api-locdev on http://localhost:3015 (compose.yml, "The isolated loc build on
 * DEV's wallet-api profile"). Each reload case of a PRF wallet follows the app switch `walletReload` of the switch set the
 * harness builds with (switchOn of fixtures/password-wallet.ts) and wallet-api's feature `sessionReloadSecret` as the
 * GET /v1/wallet/config of the wallet-api-locdev behind front-api-locdev names it (walletApiFeatureOn; its value is in
 * wallet-api's configuration), each recorded on the case (annotation `switch`). While both are on, the case runs the
 * reload; while one is off, it proves that a reload keeps nothing: no kept entry, wallet-api refuses the reload secret
 * itself while `sessionReloadSecret` is off (403 `WalletFeatureDisabled`), and a reload shows only the login form. The
 * two cases of the offline view also follow the app switch `walletOfflineView`, recorded the same way: while it is off
 * and the reload keeps the wallet, they prove that no display copy is kept and that a reload while wallet-api cannot be
 * reached shows no offline view, only the login form; they do not read the reload entry, which the reload keeps. The
 * first case checks only wallet-api's reload-secret route and so follows only `sessionReloadSecret`; the password
 * wallet case needs no reload secret and follows `passwordWallet` and `walletReload` (below). A run needs a
 * wallet-api that names the feature, with the route `POST /v1/wallet/session/reload-secret` (DFXswiss/wallet-api#130;
 * until it is merged, the `wallet_api` input of the Full-stack E2E workflow names it). The first case checks that
 * before any screen, in either position of the feature.
 *
 * The switch `walletPasskeyOnOpen` (its value in `src/config/features/`) makes every load that is not the reload of the
 * tab that held the wallet an opening that asks for the passkey (CONTRIBUTING.md, "Passkey on every opening"). The
 * cases run in the position the switch set of the build holds (no runtime switch-off), and a reload of the open tab is
 * no opening in either position (below).
 *
 * Owns no route: the /wallet routes are claimed by auth.spec.ts (registry/auth-account.ts).
 *
 * The idle limit of a reload (SEC-260, 15 minutes without activity of the user): the app alone removes a kept entry
 * whose last activity is 15 minutes old before it asks wallet-api anything (the page clock jumps ahead; a reload under
 * the same clock within the limit keeps the wallet first, so the Log in comes from the idle limit and not from an
 * opening of switch `walletPasskeyOnOpen`); wallet-api
 * alone refuses the reload of a session it found idle for 15 minutes, for a PRF wallet (no reload secret) and for a
 * password wallet kept with "Keep the wallet unlocked" (no seed), and the reload shows Log in without an alert; the
 * activity signal of a key within the limit keeps the wallet over a reload. Each case follows the switches it needs
 * (the app's `walletReload` and `passwordWallet` from the switch set of the build, wallet-api's `sessionReloadSecret`
 * and `passwordWallet` from its `GET /v1/wallet/config`) and never skips: while one is off it proves what the position
 * means instead (a reload keeps nothing, or, with the password wallet off on one side, that a passkey without PRF holds
 * no wallet, passwordWalletOn).
 *
 * A reload of the tab that holds the wallet is no opening in either position of the switch `walletPasskeyOnOpen`
 * (CONTRIBUTING.md, "Passkey on every opening"), and the second tab while the first holds the wallet shows the
 * other-tab view in either position; the steps that are an opening with the switch on run in both positions in
 * passkey-reload-pages.spec.ts and passkey-load-reload-pages.spec.ts. Playwright's clock alone empties the navigation
 * timing, which makes every load an opening while that switch is on (DFXswiss/app#2148), so the two cases that run the
 * clock install it with installClock of
 * fixtures/passkey-open.ts, which keeps the real navigation timing and performance timeline.
 *
 * A probable, unproven defect (DFXswiss/app#2154): a reload right after a sign-in, before the kept entry is stored, shows
 * the sign-in again. Three cases end a sign-in and reload without waiting for the kept entry, and stay unchanged so that
 * they do not hide it: "a session wallet-api ended ..." and "a PRF wallet whose session wallet-api found idle ..." end
 * with loginWallet and a reload at once, so their outcome depends on timing (the first passed in the full-stack run
 * 49751656980, the second failed there). "a reload keeps the open wallet ..." waits only for wallet-api's answer to the
 * reload secret before it reloads, and the app stores the kept entry after that answer (recordOf, then store.set in
 * keepTask of passkey-reload.ts), so its steps do not rule out the window of #2154; newWallet's way through the receive
 * page before it only makes that window unlikely. It failed in that run too, and its cause is not established, because
 * the error text of that run was never read.
 *
 * What the tests plant: in wallet-api in DEV the end of one wallet session (`wallet_session.expires_at`, as after its
 * 12 hours) and the time of its last use (`wallet_session.last_used_at`, as after 14 or 16 minutes without use).
 * Outcomes are checked on the screen first, then where they land: the browser's IndexedDB entry and wallet-api's
 * `wallet_session` row.
 *
 * Not covered here (docs/test-architecture.md): a copy of a real browser profile on disk (the test reads the entry
 * through the page), the end of the token's own `exp` (only the unit tests cover it), a reload while wallet-api hangs
 * without answering (the entry stays after RESTORE_CHECK_MS; the unit tests of passkey-reload.ts and connect-passkey.tsx
 * cover it), and the end of the entry by the start timer of a second tab (the unit tests cover it). The end of the
 * offline view when its entry becomes idle runs in passkey-offline-kept.spec.ts, and a password wallet's reload that opens the wallet and its
 * offline view (its reload needs no secret, and it gets the offline view only while "Keep the wallet unlocked" is kept
 * on this device) in passkey-offline-password.spec.ts; only its refused reload after the idle limit runs here.
 */

import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { allowHostedNames, ensureLocalBuildPage, HOSTED_RESOLVER_ARGS, openWalletAt } from './fixtures/hosted-wallet';
import { installClock } from './fixtures/passkey-open';
import {
  backToDesk,
  countPasskeySignIns,
  expectDesk,
  installPrfAuthenticator,
  loginWallet,
  openReceiveAddress,
  registerPasswordWallet,
  registerWallet,
  signOutWallet,
} from './fixtures/passkey-wallet';
import { expectWalletApiRefuses, passwordWalletOn, switchOn, walletApiFeatureOn } from './fixtures/password-wallet';
import { setWalletApiReachable, waitFor, walletAccountOfCredential, walletDb } from './fixtures/wallet-api';

// The browser resolves the hosted names to tls-edge (HOSTED_RESOLVER_ARGS); the isolated loc build calls its local API.
test.use({ launchOptions: { args: [...HOSTED_RESOLVER_ARGS] } });

/** The wallet-api of DEV's profile behind the isolated loc build, which these cases run against and whose `sessionReloadSecret` they follow. */
const ENV = 'locdev';

/** That wallet-api itself, past front-api-dev (compose.yml), as walletApiFeatureOn reads it. */
const WALLET_API_DEV_URL = process.env.E2E_WALLET_API_DEV_URL ?? 'http://wallet-api-dev:3000';

const RELOAD_SECRET_ROUTE = '/v1/wallet/session/reload-secret';

type KeptEntry = {
  keys: string[];
  seedKeys: string[];
  extractable: unknown;
  algorithm: unknown;
  text: string;
};

/** What the browser keeps for a reload, read through the page: the entry with a token in the wallet's IndexedDB. */
async function keptEntry(page: Page): Promise<KeptEntry | undefined> {
  return page.evaluate(
    () =>
      new Promise<KeptEntry | undefined>((resolve, reject) => {
        const open = indexedDB.open('dfx-wallet');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          if (db.objectStoreNames.length === 0) return resolve(undefined);
          const store = db.transaction(db.objectStoreNames[0], 'readonly').objectStore(db.objectStoreNames[0]);
          const all = store.getAll();
          all.onerror = () => reject(all.error);
          all.onsuccess = () => {
            const found = (all.result as unknown[])
              .map((row) => (row as { value?: unknown }).value ?? row)
              .find((value) => typeof (value as { token?: unknown })?.token === 'string') as
              { seed?: { key: CryptoKey; [key: string]: unknown }; [key: string]: unknown } | undefined;
            if (!found) return resolve(undefined);
            resolve({
              keys: Object.keys(found).sort(),
              seedKeys: Object.keys(found.seed ?? {}).sort(),
              extractable: found.seed?.key.extractable,
              algorithm: (found.seed?.key.algorithm as { name?: string } | undefined)?.name,
              text: JSON.stringify(found, (_key, value) =>
                ArrayBuffer.isView(value) || value instanceof ArrayBuffer
                  ? Array.from(new Uint8Array(value as ArrayBuffer))
                  : value,
              ),
            });
          };
        };
      }),
  );
}

/**
 * The display copy of the offline view (switch `walletOfflineView`) the browser keeps beside the reload entry, read
 * through the page: the entry with `syncedAt` and `accountId` in the wallet's IndexedDB, with its keys and text.
 */
async function keptDisplay(page: Page): Promise<{ keys: string[]; text: string } | undefined> {
  return page.evaluate(
    () =>
      new Promise<{ keys: string[]; text: string } | undefined>((resolve, reject) => {
        const open = indexedDB.open('dfx-wallet');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          if (db.objectStoreNames.length === 0) return resolve(undefined);
          const store = db.transaction(db.objectStoreNames[0], 'readonly').objectStore(db.objectStoreNames[0]);
          const all = store.getAll();
          all.onerror = () => reject(all.error);
          all.onsuccess = () => {
            const found = (all.result as unknown[])
              .map((row) => ((row as { value?: unknown }).value ?? row) as Record<string, unknown> | undefined)
              .find((value) => typeof value?.syncedAt === 'number' && typeof value?.accountId === 'string');
            resolve(found && { keys: Object.keys(found).sort(), text: JSON.stringify(found) });
          };
        };
      }),
  );
}

/** Records the reload secrets wallet-api hands to the page, with their status. */
function recordReloadSecrets(page: Page): { status: number; secret?: string }[] {
  const answers: { status: number; secret?: string }[] = [];
  page.on('response', async (response) => {
    if (!new URL(response.url()).pathname.endsWith('/v1/wallet/session/reload-secret')) return;
    const body = (await response.json().catch(() => undefined)) as { secret?: string } | undefined;
    answers.push({ status: response.status(), secret: body?.secret });
  });
  return answers;
}

/** Registers a new PRF wallet on the isolated loc build and returns its origin, its account and its receive address. */
async function newWallet(page: Page, name: string): Promise<{ origin: string; accountId: string; address: string }> {
  await allowHostedNames(page);
  const device = await installPrfAuthenticator(page);
  const origin = await ensureLocalBuildPage(ENV);
  await openWalletAt(page, origin);
  await registerWallet(page, name);
  const credentialId = await device.onlyCredentialId();
  const account = await waitFor(
    'wallet-api in DEV to store the passkey',
    () => walletAccountOfCredential(credentialId, ENV),
    (row) => row !== undefined,
  );
  const address = await openReceiveAddress(page);
  await backToDesk(page, 'Receive');
  return { origin, accountId: account!.wallet_account_id, address };
}

/** The idle limit of a reload, the app's RELOAD_IDLE_MS and wallet-api's WALLET_SESSION_IDLE_SECONDS: 15 minutes. */
const IDLE_MS = 15 * 60_000;

/** The localStorage key of the time of the user's last activity the app writes while it keeps an entry. */
const RELOAD_ACTIVE = 'dfx.wallet.reload.active.v1';

/**
 * A reload that keeps nothing of the open wallet, for one of the app switch `walletReload` (`reload`) and wallet-api's
 * feature `sessionReloadSecret` (`secret`, which a PRF wallet needs) off: the page keeps no entry (and, with
 * `walletReload` off, no marker), wallet-api refuses the reload secret itself while its feature is off (403
 * `WalletFeatureDisabled`), and a reload shows only the login form, without a passkey sign-in. Ends the case.
 */
async function expectReloadKeepsNothing(page: Page, reload: boolean, secret: boolean): Promise<void> {
  expect(await keptEntry(page)).toBeUndefined();
  if (!reload) expect(await page.evaluate(() => window.localStorage.getItem('dfx.wallet.reload.v1'))).toBeNull();
  if (!secret) await expectWalletApiRefuses('POST', RELOAD_SECRET_ROUTE);
  const signIns = countPasskeySignIns(page);
  await page.reload();
  await expect(page.getByText('Log in with your passkey')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole('button', { name: 'Settings' })).toHaveCount(0);
  expect(await keptEntry(page)).toBeUndefined();
  expect(signIns()).toBe(0);
}

/**
 * A new PRF wallet on the isolated loc build (newWallet), once the reload is followed: the app switch `walletReload` (switchOn)
 * and wallet-api's feature `sessionReloadSecret` (walletApiFeatureOn), both recorded on the case. While both are on it
 * returns the wallet and the case runs the reload; while one is off the wallet opens, expectReloadKeepsNothing proves
 * that a reload keeps nothing, and the result is undefined, so the case ends there.
 */
async function reloadWallet(
  page: Page,
  name: string,
): Promise<{ origin: string; accountId: string; address: string } | undefined> {
  const reload = switchOn('walletReload');
  const secret = await walletApiFeatureOn('sessionReloadSecret');
  const wallet = await newWallet(page, name);
  if (reload && secret) return wallet;
  await expectReloadKeepsNothing(page, reload, secret);
  return undefined;
}

/**
 * The app switch `walletOfflineView` off while the reload keeps the wallet: the page keeps no display copy, and a reload
 * while wallet-api cannot be reached shows no offline view, only the login form. Ends the case.
 */
async function expectNoOfflineView(page: Page): Promise<void> {
  expect(await keptDisplay(page)).toBeUndefined();
  await setWalletApiReachable(false, ENV);
  try {
    await page.reload();
    await expect(page.getByText('Log in with your passkey')).toBeVisible({ timeout: 60_000 });
    await expect(page.getByTestId('passkey-offline')).toHaveCount(0);
    await expect(page.getByText(/^Last synchronized on .+/)).toHaveCount(0);
    expect(await keptDisplay(page)).toBeUndefined();
  } finally {
    await setWalletApiReachable(true, ENV);
  }
}

/** Registers a new password wallet kept unlocked on this device ("Keep the wallet unlocked") on the isolated loc build. */
async function newPasswordWallet(page: Page, name: string): Promise<{ accountId: string }> {
  await allowHostedNames(page);
  const device = await installPrfAuthenticator(page, { prf: false });
  const origin = await ensureLocalBuildPage(ENV);
  await openWalletAt(page, origin);
  await registerPasswordWallet(page, name, 'E2E reload password 7f3k', true);
  const credentialId = await device.onlyCredentialId();
  const account = await waitFor(
    'wallet-api in DEV to store the passkey',
    () => walletAccountOfCredential(credentialId, ENV),
    (row) => row !== undefined,
  );
  return { accountId: account!.wallet_account_id };
}

type SessionUse = { signalled: boolean; ended: boolean; secret: boolean; revoked: boolean; usedAgo: number };

/**
 * The newest wallet session of an account on wallet-api in DEV (by `issued_at`), also one that is ended: its activity
 * signal, idle end, secret, end (`revoked_at`, set by the sign-out a refused reload sends) and last use. Undefined
 * while the account has none yet, so `expect.poll` asks again.
 */
async function sessionUse(accountId: string): Promise<SessionUse | undefined> {
  const [row] = await walletDb<{
    signalled: boolean;
    ended: boolean;
    secret: boolean;
    revoked: boolean;
    used_ago: string;
  }>(
    `SELECT signalled_at IS NOT NULL AS signalled, reload_ended_at IS NOT NULL AS ended,
            reload_secret IS NOT NULL AS secret, revoked_at IS NOT NULL AS revoked,
            floor(extract(epoch FROM now() - last_used_at))::text AS used_ago
     FROM wallet_session WHERE wallet_account_id = $1 ORDER BY issued_at DESC LIMIT 1`,
    [accountId],
    ENV,
  );
  if (!row) return undefined;
  return {
    signalled: row.signalled,
    ended: row.ended,
    secret: row.secret,
    revoked: row.revoked,
    usedAgo: Number(row.used_ago),
  };
}

/** Waits for the activity signal of the sign-in to reach wallet-api: the session counts as one whose client signals. */
async function waitForSignal(accountId: string): Promise<void> {
  await expect.poll(async () => (await sessionUse(accountId))?.signalled, { timeout: 30_000 }).toBe(true);
}

/** Waits for the kept entry the sign-in writes (its write runs after the desk shows). */
async function waitForKeptEntry(page: Page): Promise<void> {
  await expect.poll(async () => (await keptEntry(page)) !== undefined, { timeout: 30_000 }).toBe(true);
}

/** Sets the last use of the account's live session on wallet-api `minutes` back, as after that time without use. */
async function lastUseMinutesAgo(accountId: string, minutes: number): Promise<void> {
  await walletDb(
    `UPDATE wallet_session SET last_used_at = now() - make_interval(mins => $2)
     WHERE wallet_account_id = $1 AND revoked_at IS NULL`,
    [accountId, minutes],
    ENV,
  );
}

/** A reload that opens nothing: Log in shows without an alert, the desk does not, and the kept entry is gone. */
async function expectReloadAsksForPasskey(page: Page): Promise<void> {
  await expect(page.getByText('Log in with your passkey')).toBeVisible({ timeout: 60_000 });
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Settings' })).toHaveCount(0);
  await expect.poll(async () => (await keptEntry(page)) === undefined, { timeout: 30_000 }).toBe(true);
}

test.describe('Passkey wallet reload with wallet-api', () => {
  test.beforeEach(async () => {
    await setWalletApiReachable(true, ENV);
  });

  test('wallet-api in DEV names sessionReloadSecret and follows it on the reload-secret route', async () => {
    // GET /v1/wallet/config names every feature of wallet-api; a wallet-api without the route (before
    // DFXswiss/wallet-api#130) names no such feature, and walletApiFeatureOn fails on it.
    const secret = await walletApiFeatureOn('sessionReloadSecret');
    if (!secret) return expectWalletApiRefuses('POST', RELOAD_SECRET_ROUTE);
    // On: the route exists and its feature guard, which runs before the session check, lets the request through; the
    // request carries no session, so wallet-api refuses it for that, not with 404 or WalletFeatureDisabled.
    const response = await fetch(`${WALLET_API_DEV_URL}${RELOAD_SECRET_ROUTE}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    });
    const body = (await response.json().catch(() => ({}))) as { code?: unknown };
    expect(response.status, `POST ${RELOAD_SECRET_ROUTE} of wallet-api in DEV without a session`).not.toBe(404);
    expect(response.ok).toBe(false);
    expect(body.code).not.toBe('WalletFeatureDisabled');
  });

  test('a reload keeps the open wallet without a passkey sign-in, a new tab while it is open shows the other-tab view; signing out ends that', async ({
    page,
  }) => {
    test.setTimeout(240_000);
    const secrets = recordReloadSecrets(page);
    const wallet = await reloadWallet(page, 'E2E reload wallet');
    if (!wallet) return;
    const { origin, accountId, address } = wallet;

    // The sign-in asked wallet-api for the session's reload secret to keep the words under it.
    await expect.poll(() => secrets.length, { timeout: 30_000 }).toBeGreaterThan(0);
    expect(secrets[0].status).toBe(200);
    const secret = secrets[0].secret as string;
    expect(secret).toMatch(/^[A-Za-z0-9_-]{43}$/);

    // The reload opens the same wallet again, with no passkey sign-in and its keys: the same receive address.
    const signIns = countPasskeySignIns(page);
    await page.reload();
    await expectDesk(page);
    expect(await openReceiveAddress(page)).toBe(address);
    await backToDesk(page, 'Receive');
    expect(signIns()).toBe(0);

    // One open wallet per browser (M-07): while this tab holds the wallet, a new tab of the same browser reopens
    // nothing of the kept session; it offers Use here, which would sign in with the passkey.
    const tab = await page.context().newPage();
    await allowHostedNames(tab);
    const tabSignIns = countPasskeySignIns(tab);
    await tab.goto(`${origin}/wallet?lang=en`);
    await expect(tab.getByText('Your wallet is open in another tab.', { exact: true })).toBeVisible({
      timeout: 30_000,
    });
    await expect(tab.getByRole('button', { name: 'Settings' })).toHaveCount(0);
    expect(tabSignIns()).toBe(0);

    // The other-tab card has its way back at the top left (CONTRIBUTING.md, "Navigation: the way back"): it returns
    // to the login card of this tab in place, with no passkey sign-in and no claim of the tab; the first tab keeps
    // the wallet.
    const back = tab.getByTestId('passkey-flow-back').getByRole('button', { name: 'Back' });
    await expect(back).toBeVisible();
    await back.click();
    await expect(tab.getByText('Log in with your passkey')).toBeVisible({ timeout: 30_000 });
    // The login card's one control at the top left is "Back to DFX", the step out of the wallet, as in
    // e2e/wallet-entry.spec.ts; the Back of the other-tab card is gone.
    const loginBack = tab.getByTestId('passkey-flow-back');
    await expect(loginBack.getByRole('button')).toHaveCount(1);
    await expect(loginBack.getByRole('button', { name: 'Back to DFX', exact: true })).toBeVisible();
    await expect(tab.getByRole('button', { name: 'Settings' })).toHaveCount(0);
    expect(tabSignIns()).toBe(0);
    await tab.close();
    await expectDesk(page);

    // What the browser keeps holds the words only encrypted, under a key no script can read and the session's secret,
    // which it does not keep; wallet-api holds the secret for the live session only.
    const kept = await keptEntry(page);
    expect(kept).toMatchObject({
      keys: ['accountId', 'credentialId', 'expiresAt', 'seed', 'token', 'v'],
      seedKeys: ['data', 'innerIv', 'iv', 'key'],
      extractable: false,
      algorithm: 'AES-GCM',
    });
    expect(kept!.text).not.toMatch(/\b(?:[a-z]{3,8} ){11}[a-z]{3,8}\b/);
    expect(kept!.text).not.toContain(secret);
    const storage = await page.evaluate(() => JSON.stringify({ ...window.localStorage, ...window.sessionStorage }));
    expect(storage).not.toContain(secret);
    const [live] = await walletDb<{ secrets: string }>(
      `SELECT count(*)::text AS secrets FROM wallet_session
       WHERE wallet_account_id = $1 AND reload_secret IS NOT NULL AND revoked_at IS NULL`,
      [accountId],
      ENV,
    );
    expect(live.secrets).toBe('1');

    // "Use another passkey" ends it for every later load as well, and wallet-api erases the secret with the session.
    await signOutWallet(page);
    await page.reload();
    await expect(page.getByText('Log in with your passkey')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole('button', { name: 'Settings' })).toHaveCount(0);
    expect(await keptEntry(page)).toBeUndefined();
    await expect
      .poll(
        async () =>
          (
            await walletDb<{ secrets: string }>(
              `SELECT count(*)::text AS secrets FROM wallet_session
               WHERE wallet_account_id = $1 AND reload_secret IS NOT NULL`,
              [accountId],
              ENV,
            )
          )[0].secrets,
        { timeout: 30_000 },
      )
      .toBe('0');
    await loginWallet(page);
    expect(await openReceiveAddress(page)).toBe(address);
  });

  // Switch walletOfflineView on: the desk keeps what it showed beside the reload entry, and a reload while
  // wallet-api cannot be reached shows that state read-only with the time of its sync.
  test('the display copy lies beside the reload entry; a reload while wallet-api cannot be reached shows it read-only, and once it can the wallet opens again', async ({
    page,
  }) => {
    test.setTimeout(300_000);
    const offlineView = switchOn('walletOfflineView');
    const wallet = await reloadWallet(page, 'E2E offline wallet');
    if (!wallet) return;
    if (!offlineView) return expectNoOfflineView(page);
    const { address } = wallet;
    expect(await page.evaluate(() => window.localStorage.getItem('dfx.wallet.reload.v1'))).not.toBeNull();

    // The copy holds what the desk showed and nothing of the session: no token, no words, no address.
    await expect.poll(async () => (await keptDisplay(page))?.keys, { timeout: 30_000 }).toBeDefined();
    const copy = (await keptDisplay(page))!;
    expect(copy.keys).toEqual(expect.arrayContaining(['accountId', 'currency', 'network', 'syncedAt', 'v']));
    expect(copy.text).not.toContain(address);
    expect(copy.text).not.toMatch(/\b(?:[a-z]{3,8} ){11}[a-z]{3,8}\b/);
    const entry = JSON.parse((await keptEntry(page))!.text) as { token: string; accountId: string };
    expect(copy.text).not.toContain(entry.token);
    expect(copy.text).toContain(entry.accountId);

    // wallet-api cannot be reached: the reload shows the last synced state with its line, and nothing can be sent.
    await setWalletApiReachable(false, ENV);
    try {
      await page.reload();
      const notice = page.getByTestId('passkey-offline');
      await expect(notice).toBeVisible({ timeout: 60_000 });
      await expect(notice.getByText(/^Last synchronized on .+/)).toBeVisible();
      await page.getByRole('button', { name: 'Send', exact: true }).click();
      expect(new URL(page.url()).pathname).toBe('/wallet');
      await expect(notice).toBeFocused();
      // The entry and its copy stay for the next load.
      expect(await keptEntry(page)).toBeDefined();
      expect(await keptDisplay(page)).toBeDefined();
    } finally {
      await setWalletApiReachable(true, ENV);
    }

    // wallet-api answers again: the next load opens the wallet, without the line.
    await page.reload();
    await expectDesk(page);
    await expect(page.getByTestId('passkey-offline')).toHaveCount(0);
    expect(await openReceiveAddress(page)).toBe(address);
    await backToDesk(page, 'Receive');

    // Signing out removes the entry and its copy.
    await signOutWallet(page);
    expect(await keptEntry(page)).toBeUndefined();
    expect(await keptDisplay(page)).toBeUndefined();
  });

  test('Sign out of the offline view removes the reload entry and its copy, and the passkey opens the wallet again', async ({
    page,
  }) => {
    test.setTimeout(300_000);
    const offlineView = switchOn('walletOfflineView');
    if (!(await reloadWallet(page, 'E2E offline sign-out wallet'))) return;
    if (!offlineView) return expectNoOfflineView(page);
    await expect.poll(async () => (await keptDisplay(page)) !== undefined, { timeout: 30_000 }).toBe(true);

    await setWalletApiReachable(false, ENV);
    try {
      await page.reload();
      const notice = page.getByTestId('passkey-offline');
      await expect(notice).toBeVisible({ timeout: 60_000 });
      await notice.getByRole('button', { name: 'Sign out' }).click();
      await expect(page.getByText('Log in with your passkey')).toBeVisible({ timeout: 30_000 });
      await expect(page.getByTestId('passkey-offline')).toHaveCount(0);
      await expect.poll(async () => (await keptEntry(page)) === undefined, { timeout: 30_000 }).toBe(true);
      expect(await keptDisplay(page)).toBeUndefined();
    } finally {
      await setWalletApiReachable(true, ENV);
    }

    // A reload shows the login form, not the offline view, and the passkey opens the wallet.
    await page.reload();
    await expect(page.getByText('Log in with your passkey')).toBeVisible({ timeout: 30_000 });
    await loginWallet(page);
  });

  test('a session wallet-api ended is not opened by a reload: the login form shows, and the passkey opens the wallet', async ({
    page,
  }) => {
    test.setTimeout(240_000);
    const wallet = await reloadWallet(page, 'E2E ended session wallet');
    if (!wallet) return;
    const { accountId } = wallet;
    expect(await keptEntry(page)).toBeDefined();

    // The starting state of the case: wallet-api's clock has passed the end of the session (its 12 hours).
    await walletDb(`UPDATE wallet_session SET expires_at = now() WHERE wallet_account_id = $1`, [accountId], ENV);
    await page.reload();
    await expect(page.getByText('Log in with your passkey')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole('alert')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Settings' })).toHaveCount(0);

    // The refused session is gone: a second reload does not try it again, and the passkey opens a new one.
    expect(await keptEntry(page)).toBeUndefined();
    await page.reload();
    await expect(page.getByText('Log in with your passkey')).toBeVisible({ timeout: 30_000 });
    await loginWallet(page);
    await page.reload();
    await expectDesk(page);
  });

  // SEC-260, the app alone: the entry ends 15 minutes after the last activity the app wrote, before wallet-api is asked.
  test('a kept wallet reloaded 15 minutes after the last activity shows Log in, and the kept entry is gone', async ({
    page,
  }) => {
    test.setTimeout(300_000);
    // The clock with the real navigation timing kept (installClock, DFXswiss/app#2148): the clock alone hides every
    // reload from the app, which takes it for an opening while the switch walletPasskeyOnOpen is on. With the timing
    // kept, a reload of this tab stays a reload in either position of that switch, which is recorded on the case.
    switchOn('walletPasskeyOnOpen');
    await installClock(page.context());
    const secrets = recordReloadSecrets(page);
    if (!(await reloadWallet(page, 'E2E idle reload wallet'))) return;
    await waitForKeptEntry(page);

    // Within the limit, under the same clock, a reload of this tab keeps the wallet without a passkey sign-in. So the
    // Log in below comes from the idle limit alone, not from an opening.
    const signIns = countPasskeySignIns(page);
    await page.reload();
    await expectDesk(page);
    expect(signIns()).toBe(0);
    await waitForKeptEntry(page);
    const last = Number(await page.evaluate((key) => window.localStorage.getItem(key), RELOAD_ACTIVE));
    expect(last).toBeGreaterThan(0);

    // No activity for 15 minutes: the clock is paused (no timer runs, so the open wallet's own idle lock does not lock
    // it first) and set to 15 minutes and a second after the last activity, then the page is reloaded.
    const now = await page.evaluate(() => Date.now());
    await page.clock.pauseAt(now + 1_000);
    await page.clock.setSystemTime(last + IDLE_MS + 1_000);
    const asked = secrets.length;
    await page.reload({ waitUntil: 'commit' });
    await page.clock.resume();
    await expectReloadAsksForPasskey(page);
    // The app removed the entry itself: it did not ask wallet-api for the reload secret again. Whether the session is
    // signed out too depends on which runs first after the load, the restore (which ends it) or the start timer of the
    // idle entry (which only removes it, passkey-reload.ts removeAt), so the row's end is not checked here.
    expect(secrets.length).toBe(asked);
  });

  // SEC-260, wallet-api alone: the app's own time of activity is fresh, wallet-api's last use of the session is 16
  // minutes old, so wallet-api refuses the reload secret and the reload opens nothing.
  test('a PRF wallet whose session wallet-api found idle for 15 minutes is not opened by a reload: Log in shows without an alert', async ({
    page,
  }) => {
    test.setTimeout(240_000);
    const wallet = await reloadWallet(page, 'E2E idle session wallet');
    if (!wallet) return;
    const { accountId } = wallet;
    await waitForKeptEntry(page);
    await waitForSignal(accountId);

    await lastUseMinutesAgo(accountId, 16);
    await page.reload();
    await expectReloadAsksForPasskey(page);
    // wallet-api ended the reload of that session for good (no secret, the reload marked ended), and the app signed
    // the refused session out (revoked).
    await expect
      .poll(async () => sessionUse(accountId), { timeout: 30_000 })
      .toMatchObject({ secret: false, ended: true, revoked: true });

    // The passkey opens a new session, which a reload keeps again.
    await loginWallet(page);
    await page.reload();
    await expectDesk(page);
  });

  // SEC-260, wallet-api alone, for a password wallet kept with "Keep the wallet unlocked": the device keeps the data key,
  // and wallet-api refuses the seed (GET /v1/wallet/seed, 401) of a session it found idle.
  test('a password wallet kept unlocked whose session wallet-api found idle for 15 minutes is not opened by a reload: Log in shows without an alert', async ({
    page,
  }) => {
    test.setTimeout(240_000);
    // The password wallet on both sides first: while it is off on one, a passkey without PRF holds no wallet
    // (passwordWalletOn proves that) and the case ends. A password wallet's reload needs no reload secret, so only the
    // app switch walletReload is followed besides it.
    if (!(await passwordWalletOn(page, 'E2E idle password switched off'))) return;
    const reload = switchOn('walletReload');
    const seeds: number[] = [];
    page.on('response', (response) => {
      if (new URL(response.url()).pathname.endsWith('/v1/wallet/seed')) seeds.push(response.status());
    });
    const { accountId } = await newPasswordWallet(page, 'E2E idle password wallet');
    if (!reload) return expectReloadKeepsNothing(page, reload, true);
    await waitForKeptEntry(page);
    await waitForSignal(accountId);

    await lastUseMinutesAgo(accountId, 16);
    seeds.length = 0;
    await page.reload();
    await expectReloadAsksForPasskey(page);
    expect(seeds).toContain(401);
    // A password session has no reload secret; wallet-api marked its reload ended, and the app signed it out.
    await expect
      .poll(async () => sessionUse(accountId), { timeout: 30_000 })
      .toMatchObject({ secret: false, ended: true, revoked: true });
  });

  // SEC-260: the activity signal of a key on the visible page counts as use, so a session within the limit keeps the
  // wallet over a reload, also 16 minutes after its sign-in.
  test('activity within the limit keeps the wallet across a reload', async ({ page }) => {
    test.setTimeout(240_000);
    // The clock with the real navigation timing kept (installClock, DFXswiss/app#2148): the clock alone hides the reload
    // from the app, which takes it for an opening while the switch walletPasskeyOnOpen is on. With the timing kept, the
    // reload of this tab keeps the wallet in either position of that switch, which is recorded on the case.
    switchOn('walletPasskeyOnOpen');
    await installClock(page.context());
    const wallet = await reloadWallet(page, 'E2E active reload wallet');
    if (!wallet) return;
    const { accountId, address } = wallet;
    // The kept entry of the sign-in is stored after the desk shows; this case is about the activity, not about a reload
    // right after the sign-in (DFXswiss/app#2154), so it waits for the entry as the case of the 15 minutes does.
    await waitForKeptEntry(page);
    await waitForSignal(accountId);

    // 14 minutes without use on wallet-api; then a key, more than the app's 30-second step after the sign-in's signal.
    await lastUseMinutesAgo(accountId, 14);
    await page.clock.fastForward('00:31');
    await page.keyboard.press('Shift');
    await expect
      .poll(async () => (await sessionUse(accountId))?.usedAgo ?? Infinity, { timeout: 30_000 })
      .toBeLessThan(60);

    // Two more minutes: 16 minutes after the first use, 2 after the activity.
    await walletDb(
      `UPDATE wallet_session SET last_used_at = last_used_at - interval '2 minutes'
       WHERE wallet_account_id = $1 AND revoked_at IS NULL`,
      [accountId],
      ENV,
    );
    const signIns = countPasskeySignIns(page);
    await page.reload();
    await expectDesk(page);
    expect(await openReceiveAddress(page)).toBe(address);
    expect(signIns()).toBe(0);
    expect(await sessionUse(accountId)).toMatchObject({ secret: true, ended: false, revoked: false });
  });
});
