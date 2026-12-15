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
 * What the tests plant: in the pair's wallet-api the end of one wallet session (`wallet_session.expires_at`, as after its
 * 12 hours). Outcomes are checked on the screen first, then where they land: the browser's IndexedDB entry and
 * wallet-api's `wallet_session` row.
 *
 * Not covered here (docs/test-architecture.md): a copy of a real browser profile on disk (the test reads the entry
 * through the page), the end of the token's own `exp` (only the unit tests cover it), a reload while wallet-api hangs
 * without answering (the entry stays after RESTORE_CHECK_MS; the unit tests of passkey-reload.ts and connect-passkey.tsx
 * cover it), the idle lock of the offline view (the unit tests of passkey-guard.ts cover it), and a password wallet (its
 * reload needs no secret, and it gets the offline view only while "Keep the wallet unlocked" is kept on this device;
 * the unit tests cover it).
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
import { expectWalletApiSideOff } from './fixtures/switch-off';
import {
  backToDesk,
  countPasskeySignIns,
  expectDesk,
  installPrfAuthenticator,
  loginWallet,
  openReceiveAddress,
  registerWallet,
  signOutWallet,
} from './fixtures/passkey-wallet';
import {
  setWalletApiReachable,
  waitFor,
  walletAccountOfCredential,
  walletApiFeatures,
  walletApiGet,
  walletDb,
} from './fixtures/wallet-api';

// The DEV build calls dev.api.dfx.swiss, which only this browser resolves, to tls-edge.
test.use({ launchOptions: { args: [...HOSTED_RESOLVER_ARGS] } });

/**
 * The build and wallet-api pair of these cases: featurePair() (fixtures/hosted-wallet.ts) picks it from the switch set
 * of the run, and the cases read the position of wallet-api's feature `sessionReloadSecret` in that pair at runtime
 * (GET /v1/wallet/config, as walletApiFeatures() does), never from a copy.
 */
const ENV = featurePair();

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
    await page.reload();
    await expect(page.getByText('Log in with your passkey')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole('button', { name: 'Settings' })).toHaveCount(0);
    expect(secrets).toEqual([]);
    await expectWalletApiSideOff('walletReload', ENV);
  } else if (!secret) {
    // The app keeps the wallet for a reload, the pair's wallet-api has its feature sessionReloadSecret off: it refuses
    // the secret (403), so the words of the PRF wallet are kept nowhere and a reload shows the login form.
    await expect.poll(() => secrets.map((answer) => answer.status), { timeout: 30_000 }).toContain(403);
    expect(secrets.filter((answer) => answer.status === 200)).toEqual([]);
    expect(await keptDisplay(page)).toBeUndefined();
    await page.reload();
    await expect(page.getByText('Log in with your passkey')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole('button', { name: 'Settings' })).toHaveCount(0);
    await expectWalletApiSideOff('walletReload', ENV);
  }
  return { origin, accountId: account!.wallet_account_id, address, on: app && secret };
}

/**
 * The switch walletOfflineView with walletReload on: while it is off the desk keeps no display copy beside the reload
 * entry, and a reload while wallet-api cannot be reached shows no offline view. Returns whether the case goes on.
 */
async function offlineViewOn(page: Page): Promise<boolean> {
  if (followSwitch('walletOfflineView')) return true;
  expect(await keptEntry(page)).toBeDefined();
  expect(await keptDisplay(page)).toBeUndefined();
  await setWalletApiReachable(false, ENV);
  try {
    await page.reload();
    await expect(page.getByTestId('passkey-offline')).toHaveCount(0);
    await expect(page.getByText(/^Last synchronized on/)).toHaveCount(0);
    expect(await keptDisplay(page)).toBeUndefined();
  } finally {
    await setWalletApiReachable(true, ENV);
  }
  return false;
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
    if (!on) await expectWalletApiSideOff('walletReload', ENV);
  });

  test('a reload keeps the open wallet without a passkey sign-in, a new tab while it is open shows the other-tab view; signing out ends that', async ({
    page,
  }) => {
    test.setTimeout(240_000);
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
    await tab.close();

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
    const { address, on } = await newWallet(page, 'E2E offline wallet');
    if (!on || !(await offlineViewOn(page))) return;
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
    const { on } = await newWallet(page, 'E2E offline sign-out wallet');
    if (!on || !(await offlineViewOn(page))) return;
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
});
