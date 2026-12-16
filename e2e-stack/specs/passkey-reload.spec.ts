/**
 * A page reload of the passkey wallet against the real wallet-api (switch `walletReload` in the switch set of the run;
 * CONTRIBUTING.md, "Reload of the passkey wallet"): a reload keeps the open wallet without a passkey sign-in while its
 * session is valid, a new tab while the first holds the wallet reopens nothing (one tab, M-07), the words of a wallet
 * whose seed comes from the passkey are kept only under the session's reload secret and a non-extractable key of the
 * browser, and signing out or a session wallet-api ended opens nothing. The device is a Chromium virtual authenticator
 * with the PRF extension. With the switch `walletOfflineView` on, the desk keeps its display copy beside
 * the reload entry, a reload while wallet-api cannot be reached (front-api's link to it switched off) shows that copy
 * read-only with "Last synchronized on", the next load once wallet-api answers opens the wallet, and signing out (also
 * from the offline view) removes the entry and the copy.
 *
 * The cases run on the build and wallet-api pair featurePair() picks from the switch set of the run (fixtures/hosted-
 * wallet.ts; its build on http://localhost, whose relying party is `localhost`; compose.yml, "The hosted relying
 * parties"), not on the loc app. They need wallet-api's feature `sessionReloadSecret` (the route
 * `POST /v1/wallet/session/reload-secret`, DFXswiss/wallet-api#130), whose position in the pair the first case reads at
 * runtime (GET /v1/wallet/config) before any screen; where it is off, that case proves that wallet-api refuses the route
 * (403 `WalletFeatureDisabled`). What the loc app keeps on a reload follows the loc app's wallet-api in the same way
 * (passkey-wallet.spec.ts).
 *
 * Owns no route: the /wallet routes are claimed by auth.spec.ts (registry/auth-account.ts).
 *
 * The idle limit of a reload (SEC-260, 15 minutes without activity of the user): the app alone removes a kept entry
 * whose last activity is 15 minutes old before it asks wallet-api anything (the page clock jumps ahead, installed with
 * the real navigation timing kept, fixtures/page-clock.ts, so the reload stays a reload under `walletPasskeyOnOpen`; a
 * reload within the limit first keeps the wallet under the same clock); wallet-api alone refuses the reload of a
 * session it found idle for 15 minutes, for a PRF wallet (no reload secret) and for a password wallet kept with "Keep
 * the wallet unlocked" (no seed), and the reload shows Log in without an alert; the activity signal of a key within the
 * limit keeps the wallet over a reload. Each case follows the switches it needs (the app's `walletReload` and
 * `passwordWallet` in the switch set of the run, the pair's wallet-api features `sessionReloadSecret` and
 * `passwordWallet` read at runtime from its `GET /v1/wallet/config`); while one is off the case proves that position
 * and ends there: newWallet for walletReload and sessionReloadSecret, newPasswordWallet for the password wallet's
 * walletReload and passwordWallet of the app and of wallet-api. No case is skipped.
 *
 * A reload of the tab that holds the wallet is no opening in either position of the switch `walletPasskeyOnOpen`
 * (CONTRIBUTING.md, "Passkey on every opening"), and the second tab while the first holds the wallet shows the other-tab
 * view. Every case that loads the app (all but the first, which only asks wallet-api) records the switch's position in
 * the switch set of the run (followSwitch) and runs in both positions where a run can reach them (passkeyOnOpenRuns of
 * fixtures/feature-switches.ts): while the test switch set holds the switch on, once in that position and once with the
 * runtime switch-off `window.__dfxWalletPasskeyOnOpenOff`, the position of a build whose switch set holds it off
 * (followPasskeyOnOpen, title suffix "[walletPasskeyOnOpen switched off at runtime]", annotation `runtime-switch-off`
 * `walletPasskeyOnOpen=off`); in a set that holds the switch off, and in a build of prd.json, which reads no override,
 * once in the position of the set. Playwright's clock alone empties the navigation timing, which makes every load an
 * opening (DFXswiss/app#2148), so the cases that need the clock install it with installClock of fixtures/page-clock.ts,
 * which keeps the real navigation timing and performance timeline. The loads that are an opening while the switch is on
 * (a load of each wallet page, a new tab) are the cases of passkey-reload-pages.spec.ts and
 * passkey-load-reload-pages.spec.ts.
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
 * What the tests plant: in the pair's wallet-api the end of one wallet session (`wallet_session.expires_at`, as after its
 * 12 hours) and the time of its last use (`wallet_session.last_used_at`, as after 14 or 16 minutes without use).
 * Outcomes are checked on the screen first, then where they land: the browser's IndexedDB entry and wallet-api's
 * `wallet_session` row.
 *
 * Not covered here (docs/test-architecture.md): a copy of a real browser profile on disk (the test reads the entry
 * through the page), the end of the token's own `exp` (only the unit tests cover it), a reload while wallet-api hangs
 * without answering (the entry stays after RESTORE_CHECK_MS; the unit tests of passkey-reload.ts and connect-passkey.tsx
 * cover it), and the end of the entry by the start timer of a second tab (the unit tests cover it). The end of the
 * offline view when its entry becomes idle runs in passkey-offline-kept.spec.ts, and a password wallet's reload that
 * opens the wallet and its offline view (its reload needs no secret, and it gets the offline view only while "Keep the
 * wallet unlocked" is kept on this device) in passkey-offline-password.spec.ts; only its refused reload after the idle
 * limit runs here.
 */

import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import {
  followPasskeyOnOpen,
  followSwitch,
  followWalletApiFeature,
  passkeyOnOpenRuns,
  passkeyOnOpenRunTitle,
} from './fixtures/feature-switches';
import {
  allowHostedNames,
  ensureLocalBuildPage,
  featurePair,
  HOSTED_RESOLVER_ARGS,
  openWalletAt,
} from './fixtures/hosted-wallet';
import { installClock } from './fixtures/page-clock';
import { expectPasswordAccountRefused, recordPasswordAnswers } from './fixtures/further-wallets';
import { expectWalletApiSideOff, recordRequests, WALLET_API_FEATURES_OF } from './fixtures/switch-off';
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
import {
  setWalletApiReachable,
  waitFor,
  walletAccountOfCredential,
  walletApiAsk,
  walletApiFeatures,
  walletApiGet,
  walletDb,
} from './fixtures/wallet-api';

// The build of the pair calls its API host (dev.api.dfx.swiss or stg.api.dfx.swiss), which only this browser resolves,
// to tls-edge.
test.use({ launchOptions: { args: [...HOSTED_RESOLVER_ARGS] } });

/**
 * The build and wallet-api pair of these cases: featurePair() (fixtures/hosted-wallet.ts) picks it from the switch set
 * of the run, and the cases read the position of wallet-api's feature `sessionReloadSecret` in that pair at runtime
 * (GET /v1/wallet/config, as walletApiFeatures() does), never from a copy.
 */
const ENV = featurePair();

/** The runs of walletPasskeyOnOpen of every case that loads the app (see the header). */
const ON_OPEN_RUNS = passkeyOnOpenRuns();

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

/**
 * Registers a new PRF wallet on the build of ENV and returns its origin, its account and its receive address. `on` is
 * true while the switch walletReload in the set of the run (fixtures/feature-switches.ts) and the pair's wallet-api
 * feature sessionReloadSecret (read at runtime) are on. While the switch is off this proves before it returns that a
 * reload keeps nothing: the app asks wallet-api for no reload secret, the browser keeps no entry and no display copy, a
 * reload shows the login form, and wallet-api refuses the secret where its own feature is off. While only wallet-api's
 * feature is off, it proves that wallet-api refuses the secret the app asks for and that a reload shows the login form.
 * A case goes on with the function only while `on` is true.
 */
async function newWallet(
  page: Page,
  name: string,
): Promise<{ origin: string; accountId: string; address: string; on: boolean }> {
  await allowHostedNames(page);
  const device = await installPrfAuthenticator(page);
  const secrets = recordReloadSecrets(page);
  const origin = await ensureLocalBuildPage(ENV);
  await openWalletAt(page, origin);
  await registerWallet(page, name);
  const credentialId = await device.onlyCredentialId();
  const account = await waitFor(
    `wallet-api ${ENV} to store the passkey`,
    () => walletAccountOfCredential(credentialId, ENV),
    (row) => row !== undefined,
  );
  const address = await openReceiveAddress(page);
  await backToDesk(page, 'Receive');
  const app = followSwitch('walletReload');
  const secret = followWalletApiFeature(await walletApiFeatures(ENV), 'sessionReloadSecret');
  if (!app) {
    expect(secrets, 'reload secrets the page asked for').toEqual([]);
    expect(await keptEntry(page)).toBeUndefined();
    expect(await keptDisplay(page)).toBeUndefined();
    expect(await page.evaluate(() => window.localStorage.getItem('dfx.wallet.reload.v1'))).toBeNull();
    const signIns = countPasskeySignIns(page);
    await page.reload();
    await expect(page.getByText('Log in with your passkey')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole('button', { name: 'Settings' })).toHaveCount(0);
    expect(await keptEntry(page)).toBeUndefined();
    expect(signIns()).toBe(0);
    expect(secrets).toEqual([]);
    await expectWalletApiSideOff('walletReload', ENV);
  } else if (!secret) {
    // The app keeps the wallet for a reload, the pair's wallet-api has its feature sessionReloadSecret off: it refuses
    // the secret (403), so the words of the PRF wallet are kept nowhere and a reload shows the login form.
    await expect.poll(() => secrets.map((answer) => answer.status), { timeout: 30_000 }).toContain(403);
    expect(secrets.filter((answer) => answer.status === 200)).toEqual([]);
    expect(await keptDisplay(page)).toBeUndefined();
    expect(await keptEntry(page)).toBeUndefined();
    const signIns = countPasskeySignIns(page);
    await page.reload();
    await expect(page.getByText('Log in with your passkey')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole('button', { name: 'Settings' })).toHaveCount(0);
    expect(await keptEntry(page)).toBeUndefined();
    expect(signIns()).toBe(0);
    await expectWalletApiSideOff('walletReload', ENV);
  }
  return { origin, accountId: account!.wallet_account_id, address, on: app && secret };
}

/**
 * The switch walletOfflineView with walletReload on: while it is off the desk keeps no display copy beside the reload
 * entry, and a reload while wallet-api cannot be reached shows no offline view. `offlineView` is the switch's position,
 * recorded by the case before newWallet (followSwitch), so it is recorded also while walletReload is off. Returns
 * whether the case goes on.
 */
async function offlineViewOn(page: Page, offlineView: boolean): Promise<boolean> {
  if (offlineView) return true;
  // A settled state first: the kept entry is written and the desk's data loaded (the total shows), after which the switch
  // on would write the display copy; the copy stays absent over a few seconds.
  await waitForKeptEntry(page);
  await expect(page.getByRole('button', { name: /^Total balance/ })).toBeVisible({ timeout: 60_000 });
  for (let check = 0; check < 5; check += 1) {
    expect(await keptDisplay(page), 'no display copy beside the reload entry').toBeUndefined();
    await page.waitForTimeout(1_000);
  }
  await setWalletApiReachable(false, ENV);
  try {
    await page.reload();
    // Settled: the restore could not reach wallet-api and, without an offline view, the login form shows (after
    // RESTORE_CHECK_MS at most) and the loading circle is gone; only then the absence of the offline view counts.
    await expect(page.getByText('Log in with your passkey')).toBeVisible({ timeout: 60_000 });
    await expect(page.getByText('Loading ...')).toHaveCount(0);
    await expect(page.getByTestId('passkey-offline')).toHaveCount(0);
    await expect(page.getByText(/^Last synchronized on/)).toHaveCount(0);
    expect(await keptDisplay(page)).toBeUndefined();
  } finally {
    await setWalletApiReachable(true, ENV);
  }
  return false;
}

/** The idle limit of a reload, the app's RELOAD_IDLE_MS and wallet-api's WALLET_SESSION_IDLE_SECONDS: 15 minutes. */
const IDLE_MS = 15 * 60_000;

/** The localStorage key of the time of the user's last activity the app writes while it keeps an entry. */
const RELOAD_ACTIVE = 'dfx.wallet.reload.active.v1';

/** The password of the password wallets of these cases. */
const PASSWORD = 'E2E reload password 7f3k';

/** Starts the registration of a new wallet up to "Create wallet", as registerPasswordWallet does. */
async function startRegistration(page: Page, name: string): Promise<void> {
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(page.getByText('Do you already have a DFX wallet?')).toBeVisible({ timeout: 30_000 });
  await page.getByRole('button', { name: 'Create a new wallet' }).click();
  await page.getByLabel('Wallet name').fill(name);
  await page.getByRole('button', { name: 'Create wallet' }).click();
}

/**
 * Registers a new password wallet kept unlocked on this device ("Keep the wallet unlocked") on the build of ENV. `on`
 * is true while the app switches passwordWallet and walletReload in the set of the run and the pair's wallet-api
 * feature passwordWallet (read at runtime) are on; otherwise this proves the off position before it returns `on`
 * false, and a case goes on only while `on` is true:
 * - app passwordWallet off: a passkey without PRF holds no wallet; the registration ends on the old answer with no
 *   password step, the page asks wallet-api for no seed, and wallet-api refuses the seed where its own feature is off;
 * - wallet-api passwordWallet off: wallet-api refuses the password account (expectPasswordAccountRefused);
 * - walletReload off: the password wallet opens, the browser keeps no reload entry, and a reload shows the login form.
 */
async function newPasswordWallet(page: Page, name: string): Promise<{ accountId: string; on: boolean }> {
  await allowHostedNames(page);
  const device = await installPrfAuthenticator(page, { prf: false });
  const seeds = recordRequests(page, ['/v1/wallet/seed']);
  const passwordAnswers = recordPasswordAnswers(page);
  const origin = await ensureLocalBuildPage(ENV);
  await openWalletAt(page, origin);
  // All three recorded in every position, before any of them ends the case (no short circuit).
  const appPassword = followSwitch('passwordWallet');
  const apiPassword = followWalletApiFeature(await walletApiFeatures(ENV), 'passwordWallet');
  const reload = followSwitch('walletReload');
  if (!appPassword) {
    await startRegistration(page, name);
    await expect(page.getByRole('alert')).toHaveText('This passkey cannot hold a wallet on this device.', {
      timeout: 30_000,
    });
    await expect(page.getByRole('heading', { name: 'Set your wallet password' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Settings' })).toHaveCount(0);
    expect(seeds, 'requests to the seed route').toEqual([]);
    await expectWalletApiSideOff('passwordWallet', ENV);
    return { accountId: '', on: false };
  }
  if (!apiPassword) {
    await startRegistration(page, name);
    await expectPasswordAccountRefused(page, passwordAnswers, ENV, PASSWORD);
    return { accountId: '', on: false };
  }
  if (reload) {
    await registerPasswordWallet(page, name, PASSWORD, true);
  } else {
    // walletReload off: the wallet is kept unlocked where the password step offers it, and still nothing is kept
    // for a reload.
    await startRegistration(page, name);
    await expect(page.getByRole('heading', { name: 'Set your wallet password' })).toBeVisible({ timeout: 30_000 });
    await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
    await page.getByLabel('Confirm password').fill(PASSWORD);
    if ((await page.getByRole('checkbox').count()) > 0) await page.getByRole('checkbox').check();
    await page.getByRole('button', { name: 'Set password' }).click();
    await expectDesk(page);
  }
  const credentialId = await device.onlyCredentialId();
  const account = await waitFor(
    `wallet-api ${ENV} to store the passkey`,
    () => walletAccountOfCredential(credentialId, ENV),
    (row) => row !== undefined,
  );
  if (!reload) {
    expect(await keptEntry(page)).toBeUndefined();
    expect(await page.evaluate(() => window.localStorage.getItem('dfx.wallet.reload.v1'))).toBeNull();
    const signIns = countPasskeySignIns(page);
    await page.reload();
    await expect(page.getByText('Log in with your passkey')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole('button', { name: 'Settings' })).toHaveCount(0);
    expect(await keptEntry(page)).toBeUndefined();
    expect(signIns()).toBe(0);
  }
  return { accountId: account!.wallet_account_id, on: reload };
}

type SessionUse = { signalled: boolean; ended: boolean; secret: boolean; revoked: boolean; usedAgo: number };

/**
 * The newest wallet session of an account on the pair's wallet-api (by `issued_at`), also one that is ended: its activity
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

  test('wallet-api of the pair answers the reload secret in the position it runs', async () => {
    // GET /v1/wallet/config names every switch of wallet-api; a wallet-api without the route has no such switch.
    const config = await walletApiGet('/v1/wallet/config', ENV);
    const on = followWalletApiFeature(
      (config.body as { features: Record<string, boolean> }).features,
      'sessionReloadSecret',
    );
    if (!on) {
      await expectWalletApiSideOff('walletReload', ENV);
      return;
    }
    // The route checks its feature before the session (403 WalletFeatureDisabled when off), so without a session it
    // answers 401 SessionRequired only while the feature is on.
    const [route] = WALLET_API_FEATURES_OF.walletReload.sessionReloadSecret;
    expect(await walletApiAsk(route.method, route.path, ENV)).toEqual({ status: 401, code: 'SessionRequired' });
  });

  // Every case below loads the app and runs in each run of walletPasskeyOnOpen (ON_OPEN_RUNS, see the header).
  for (const run of ON_OPEN_RUNS) {
    test(`a reload keeps the open wallet without a passkey sign-in, a new tab while it is open shows the other-tab view; signing out ends that${passkeyOnOpenRunTitle(run)}`, async ({
      page,
      context,
    }) => {
      test.setTimeout(240_000);
      // A reload of this tab is no opening in either position; the new tab while it holds the wallet shows the
      // other-tab view in either position.
      await followPasskeyOnOpen(context, run);
      const secrets = recordReloadSecrets(page);
      const { origin, accountId, address, on } = await newWallet(page, 'E2E reload wallet');
      if (!on) return;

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
    test(`the display copy lies beside the reload entry; a reload while wallet-api cannot be reached shows it read-only, and once it can the wallet opens again${passkeyOnOpenRunTitle(run)}`, async ({
      page,
      context,
    }) => {
      test.setTimeout(300_000);
      // Recorded in every position, also while walletReload is off (no short circuit).
      await followPasskeyOnOpen(context, run);
      const offlineView = followSwitch('walletOfflineView');
      const { address, on } = await newWallet(page, 'E2E offline wallet');
      if (!on || !(await offlineViewOn(page, offlineView))) return;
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

    test(`Sign out of the offline view removes the reload entry and its copy, and the passkey opens the wallet again${passkeyOnOpenRunTitle(run)}`, async ({
      page,
      context,
    }) => {
      test.setTimeout(300_000);
      // Recorded in every position, also while walletReload is off (no short circuit).
      await followPasskeyOnOpen(context, run);
      const offlineView = followSwitch('walletOfflineView');
      const { on } = await newWallet(page, 'E2E offline sign-out wallet');
      if (!on || !(await offlineViewOn(page, offlineView))) return;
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

    test(`a session wallet-api ended is not opened by a reload: the login form shows, and the passkey opens the wallet${passkeyOnOpenRunTitle(run)}`, async ({
      page,
      context,
    }) => {
      test.setTimeout(240_000);
      await followPasskeyOnOpen(context, run);
      const { accountId, on } = await newWallet(page, 'E2E ended session wallet');
      if (!on) return;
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

    // SEC-260, the app alone: the entry ends 15 minutes after the last activity the app wrote, before wallet-api is
    // asked. The clock keeps the real navigation timing (installClock), so the reload is a reload of the tab that held
    // the wallet in either position of walletPasskeyOnOpen; a reload within the limit first proves that it keeps the
    // wallet under this clock, so the later Log in is the idle limit's, not an opening's.
    test(`a kept wallet reloaded 15 minutes after the last activity shows Log in, and the kept entry is gone${passkeyOnOpenRunTitle(run)}`, async ({
      page,
      context,
    }) => {
      test.setTimeout(240_000);
      // Recorded on the case: a reload is no opening in either position (passkey-opening.ts). The clock with the real
      // navigation timing kept: the reload stays the reload of this tab (DFXswiss/app#2148).
      await followPasskeyOnOpen(context, run);
      await installClock(page.context());
      const secrets = recordReloadSecrets(page);
      // Off (walletReload or the pair's sessionReloadSecret): newWallet proves that a reload keeps nothing.
      if (!(await newWallet(page, 'E2E idle reload wallet')).on) return;
      await waitForKeptEntry(page);
      // Within the limit the reload keeps the wallet without a passkey sign-in.
      const signIns = countPasskeySignIns(page);
      await page.reload();
      await expectDesk(page);
      expect(signIns()).toBe(0);
      await waitForKeptEntry(page);
      const last = Number(await page.evaluate((key) => window.localStorage.getItem(key), RELOAD_ACTIVE));
      expect(last).toBeGreaterThan(0);

      // No activity for 15 minutes: the clock is paused (no timer runs, so the open wallet's own idle lock does not
      // lock it first) and set to 15 minutes and a second after the last activity, then the page is reloaded.
      const now = await page.evaluate(() => Date.now());
      await page.clock.pauseAt(now + 1_000);
      await page.clock.setSystemTime(last + IDLE_MS + 1_000);
      const asked = secrets.length;
      await page.reload({ waitUntil: 'commit' });
      await page.clock.resume();
      await expectReloadAsksForPasskey(page);
      // The app removed the entry itself: it did not ask wallet-api for the reload secret again. Whether the session is
      // signed out too depends on which runs first after the load, the restore (which ends it) or the start timer of
      // the idle entry (which only removes it, passkey-reload.ts removeAt), so the row's end is not checked here.
      expect(secrets.length).toBe(asked);
    });

    // SEC-260, wallet-api alone: the app's own time of activity is fresh, wallet-api's last use of the session is 16
    // minutes old, so wallet-api refuses the reload secret and the reload opens nothing.
    test(`a PRF wallet whose session wallet-api found idle for 15 minutes is not opened by a reload: Log in shows without an alert${passkeyOnOpenRunTitle(run)}`, async ({
      page,
      context,
    }) => {
      test.setTimeout(240_000);
      await followPasskeyOnOpen(context, run);
      // Off (walletReload or the pair's sessionReloadSecret): newWallet proves that a reload keeps nothing.
      const { accountId, on } = await newWallet(page, 'E2E idle session wallet');
      if (!on) return;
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

    // SEC-260, wallet-api alone, for a password wallet kept with "Keep the wallet unlocked": the device keeps the data
    // key, and wallet-api refuses the seed (GET /v1/wallet/seed, 401) of a session it found idle.
    test(`a password wallet kept unlocked whose session wallet-api found idle for 15 minutes is not opened by a reload: Log in shows without an alert${passkeyOnOpenRunTitle(run)}`, async ({
      page,
      context,
    }) => {
      test.setTimeout(240_000);
      await followPasskeyOnOpen(context, run);
      const seeds: number[] = [];
      page.on('response', (response) => {
        if (new URL(response.url()).pathname.endsWith('/v1/wallet/seed')) seeds.push(response.status());
      });
      // Off (passwordWallet of the app or the pair's wallet-api, or walletReload): newPasswordWallet proves it.
      const { accountId, on } = await newPasswordWallet(page, 'E2E idle password wallet');
      if (!on) return;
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
    test(`activity within the limit keeps the wallet across a reload${passkeyOnOpenRunTitle(run)}`, async ({
      page,
      context,
    }) => {
      test.setTimeout(240_000);
      // Recorded on the case: a reload is no opening in either position (passkey-opening.ts); the clock keeps the real
      // navigation timing (installClock), without which every load would count as an opening while the switch is on
      // (DFXswiss/app#2148).
      await followPasskeyOnOpen(context, run);
      await installClock(page.context());
      // Off (walletReload or the pair's sessionReloadSecret): newWallet proves that a reload keeps nothing.
      const { accountId, address, on } = await newWallet(page, 'E2E active reload wallet');
      if (!on) return;
      // The kept entry of the sign-in is stored after the desk shows; this case is about the activity, not about a
      // reload right after the sign-in (DFXswiss/app#2154), so it waits for the entry as the case of the 15 minutes does.
      await waitForKeptEntry(page);
      await waitForSignal(accountId);

      // 14 minutes without use on wallet-api; then a key, more than the app's 30-second step after the sign-in's
      // signal.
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
  }
});
