/**
 * The helpers that passkey-open.spec.ts and passkey-open-bfcache.spec.ts share: the cases of "Passkey on every opening"
 * (switch `walletPasskeyOnOpen`). The back/forward cache cases run in a file of their own because Playwright takes
 * `channel` and `launchOptions` only at the top level of a file or in the configuration (a `test.use` with them inside
 * a describe group stops the loading of the file). The header of passkey-open.spec.ts describes the device, the clock
 * and what the cases plant.
 *
 * Both files run on the isolated loc build and wallet-api pair featureLocPair() picks from the switch set of the run (hosted-wallet.ts),
 * and every case follows the switches it depends on (openingOn): it never skips, and while one is off it proves the
 * off position that switch defines and ends.
 */

import { expect, type BrowserContext, type Page } from '@playwright/test';
import { isolateContextFromExternalHosts } from './index';
import { followSwitch, followWalletApiFeature } from './feature-switches';
import { allowHostedNames, ensureLocalBuildPage, featureLocPair, openWalletAt } from './hosted-wallet';
import { installClock } from './page-clock';
import {
  countPasskeySignIns,
  expectDesk,
  installPrfAuthenticator,
  SIGN_IN,
  registerPasswordWallet,
  registerWallet,
  type StoredPasskey,
} from './passkey-wallet';
import { passwordWalletOn } from './password-wallet';
import { waitFor, walletAccountOfCredential, walletApiFeatures, walletDb } from './wallet-api';

/**
 * The build and wallet-api pair of these cases (hosted-wallet.ts, featureLocPair): with the switch set `test` the isolated
 * loc build on DEV's profile; with the switch set `prd` the one on STG's profile, whose wallet-api runs the switches of
 * Production.
 */
export const ENV = featureLocPair();
export const RELOAD_MARKER = 'dfx.wallet.reload.v1';
export const PASSWORD = 'E2E open password 1';

export type Kind = { name: string; prf: boolean; keepUnlocked?: boolean };
export const PRF: Kind = { name: 'a PRF wallet', prf: true };
export const PASSWORD_KEPT: Kind = { name: 'a password wallet kept unlocked', prf: false, keepUnlocked: true };
export const PASSWORD_NOT_KEPT: Kind = { name: 'a password wallet not kept unlocked', prf: false, keepUnlocked: false };

/**
 * One PRF result for every ceremony of this page, as a synced passkey answers on every device (see the header). The
 * signatures stay the authenticator's own and wallet-api verifies them.
 */
async function reportSyncedPrf(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const prf = new Uint8Array(32);
    for (let index = 0; index < prf.length; index += 1) prf[index] = (index * 13 + 7) & 255;
    const credentials = navigator.credentials;
    const withSyncedPrf = (credential: Credential | null): Credential | null => {
      const publicKey = credential as PublicKeyCredential | null;
      if (!publicKey || typeof publicKey.getClientExtensionResults !== 'function') return credential;
      const nativeResults = publicKey.getClientExtensionResults.bind(publicKey);
      publicKey.getClientExtensionResults = (() => {
        const results = nativeResults() as { prf?: Record<string, unknown> };
        return { ...results, prf: { ...(results.prf ?? {}), enabled: true, results: { first: new Uint8Array(prf) } } };
      }) as PublicKeyCredential['getClientExtensionResults'];
      return credential;
    };
    const nativeCreate = credentials.create.bind(credentials);
    const nativeGet = credentials.get.bind(credentials);
    credentials.create = (async (options?: CredentialCreationOptions) =>
      withSyncedPrf(await nativeCreate(options))) as CredentialsContainer['create'];
    credentials.get = (async (options?: CredentialRequestOptions) =>
      withSyncedPrf(await nativeGet(options))) as CredentialsContainer['get'];
  });
}

/** A virtual-authenticator passkey in the form `WebAuthn.addCredential` takes (credential id in base64). */
function asAddable(passkey: StoredPasskey): StoredPasskey {
  const base64 = passkey.credentialId.replace(/-/g, '+').replace(/_/g, '/');
  return { ...passkey, credentialId: base64 + '='.repeat((4 - (base64.length % 4)) % 4) };
}

/**
 * The device of `page` for `kind`, with `passkey` on it when given (a synced passkey of the first page). The page clock
 * of its context (page-clock.ts, installClock) lets a case run the delay of Invariant B forward (endedLater).
 */
export async function deviceOn(page: Page, kind: Kind, passkey?: StoredPasskey): Promise<() => Promise<StoredPasskey>> {
  await installClock(page.context());
  await allowHostedNames(page);
  const device = await installPrfAuthenticator(page, { prf: kind.prf });
  if (kind.prf) await reportSyncedPrf(page);
  if (passkey) await device.addPasskey(asAddable(passkey));
  return async () => (await device.passkeys())[0];
}

/** A new page of `context` with the passkey of the first page on its device, before its first load. */
export async function nextPage(context: BrowserContext, kind: Kind, passkey: StoredPasskey): Promise<Page> {
  const next = await context.newPage();
  await isolateContextFromExternalHosts(context);
  await deviceOn(next, kind, passkey);
  return next;
}

export type Opened = { origin: string; accountId: string; passkey: StoredPasskey; end: string };

/** A new wallet of `kind`, open on `page`, with its reload entry kept. */
export async function openNewWallet(page: Page, kind: Kind, name: string): Promise<Opened> {
  const passkeyOf = await deviceOn(page, kind);
  const origin = await ensureLocalBuildPage(ENV);
  await openWalletAt(page, origin);
  if (kind.prf) await registerWallet(page, name);
  else await registerPasswordWallet(page, name, PASSWORD, kind.keepUnlocked);
  const passkey = await passkeyOf();
  const account = await waitFor(
    `the wallet-api of the pair (${ENV}) to store the passkey`,
    () => walletAccountOfCredential(passkey.credentialId, ENV),
    (row) => row !== undefined,
  );
  const accountId = account!.wallet_account_id;
  // The browser keeps the entry a reload opens, and wallet-api has the live session of this tab.
  await expect.poll(() => keptToken(page), { timeout: 30_000 }).toBeDefined();
  expect(await liveSessions(accountId)).toBe(1);
  const end = (await page.evaluate((key) => window.localStorage.getItem(key), RELOAD_MARKER)) as string;
  expect(end).toMatch(/^\d+$/);
  return { origin, accountId, passkey, end };
}

/** The token of the entry the browser keeps for a reload (the wallet's IndexedDB), read through `page`. */
export async function keptToken(page: Page): Promise<string | undefined> {
  return page.evaluate(
    () =>
      new Promise<string | undefined>((resolve, reject) => {
        const open = indexedDB.open('dfx-wallet');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          if (db.objectStoreNames.length === 0) return resolve(undefined);
          const all = db.transaction(db.objectStoreNames[0], 'readonly').objectStore(db.objectStoreNames[0]).getAll();
          all.onerror = () => reject(all.error);
          all.onsuccess = () => {
            const found = (all.result as unknown[])
              .map((row) => (row as { value?: unknown }).value ?? row)
              .find((value) => typeof (value as { token?: unknown })?.token === 'string') as
              { token: string } | undefined;
            db.close();
            resolve(found?.token);
          };
        };
      }),
  );
}

/** The live wallet-api sessions of the account. */
export async function liveSessions(accountId: string): Promise<number> {
  const [row] = await walletDb<{ live: string }>(
    `SELECT count(*)::text AS live FROM wallet_session
     WHERE wallet_account_id = $1 AND revoked_at IS NULL AND expires_at > now()`,
    [accountId],
    ENV,
  );
  return Number(row.live);
}

/**
 * The switches the cases depend on, followed and recorded on the case (no skip): the app switches walletPasskeyOnOpen
 * and walletReload in the switch set of the run (feature-switches.ts); for a PRF wallet wallet-api's
 * `sessionReloadSecret` of the pair, which its reload needs (a password wallet kept unlocked reloads with its kept data
 * key); for a password wallet the password wallet of the app and of wallet-api (passwordWalletOn). Every position is
 * recorded before the first proof (no short circuit). Returns true while all are on, and the case runs its function.
 * Otherwise it proves on `page` the position it found and returns false, and the case ends there:
 * - the password wallet off: passwordWalletOn proves that a passkey without PRF holds no wallet;
 * - walletReload or the reload secret off: a reload of the open tab shows the sign-in, nothing opens by itself
 *   (expectNoReload);
 * - walletPasskeyOnOpen off (unless `passkeyOnOpen` is 'ignore', for the case of that position): a reopened tab opens
 *   the kept entry without the passkey, as before the switch: the desk, or for a password wallet not kept unlocked its
 *   password step and then the desk (expectReopenedTabKeeps).
 */
export async function openingOn(
  page: Page,
  kind: Kind,
  { passkeyOnOpen = 'follow' }: { passkeyOnOpen?: 'follow' | 'ignore' } = {},
): Promise<boolean> {
  const opening = passkeyOnOpen === 'follow' ? followSwitch('walletPasskeyOnOpen') : true;
  const reload = followSwitch('walletReload');
  const secret = kind.prf ? followWalletApiFeature(await walletApiFeatures(ENV), 'sessionReloadSecret') : true;
  if (!kind.prf && !(await passwordWalletOn(page))) return false;
  if (!reload || !secret) {
    await expectNoReload(page, kind);
    return false;
  }
  if (!opening) {
    await expectReopenedTabKeeps(page, kind);
    return false;
  }
  return true;
}

/**
 * walletReload or, for a PRF wallet, wallet-api's reload secret off: the browser keeps nothing a reload could open, so a
 * reload of the open tab shows the sign-in with the passkey, and no wallet opens by itself.
 */
async function expectNoReload(page: Page, kind: Kind): Promise<void> {
  await deviceOn(page, kind);
  await openWalletAt(page, await ensureLocalBuildPage(ENV));
  if (kind.prf) await registerWallet(page, 'E2E open no reload');
  else await registerPasswordWallet(page, 'E2E open no reload', PASSWORD, kind.keepUnlocked);
  await expectDesk(page);
  const signIns = countPasskeySignIns(page);
  await page.reload();
  await expect(page.getByText(SIGN_IN)).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole('button', { name: 'Settings' })).toHaveCount(0);
  // Only the prompt /wallet opens by itself, which the device refused.
  expect(signIns()).toBe(1);
}

/**
 * walletPasskeyOnOpen off: a closed and reopened tab opens the kept entry without the passkey, as before the switch; the
 * kept entry and its session stay. A PRF wallet and a password wallet kept unlocked show the desk at once; a password
 * wallet that is not kept unlocked never opens without its password, so the reopened tab shows its password step (no
 * passkey sign-in) and the password opens the wallet.
 */
export async function expectReopenedTabKeeps(page: Page, kind: Kind): Promise<void> {
  const context = page.context();
  const { origin, accountId, passkey } = await openNewWallet(page, kind, 'E2E open switch off');
  const token = await keptToken(page);
  await page.close();
  const reopened = await nextPage(context, kind, passkey);
  const signIns = countPasskeySignIns(reopened);
  await reopened.goto(`${origin}/wallet?lang=en`);
  if (!kind.prf && !kind.keepUnlocked) {
    await expect(reopened.getByRole('heading', { name: 'Unlock your wallet' })).toBeVisible({ timeout: 30_000 });
    await expect(reopened.getByText(SIGN_IN)).toHaveCount(0);
    await expect(reopened.getByRole('button', { name: 'Settings' })).toHaveCount(0);
    await reopened.getByLabel('Password', { exact: true }).fill(PASSWORD);
    await reopened.getByRole('button', { name: 'Unlock' }).click();
  }
  await expectDesk(reopened);
  expect(signIns()).toBe(0);
  expect(await keptToken(reopened)).toBe(token);
  expect(await liveSessions(accountId)).toBe(1);
}

/**
 * The opening asked for the passkey: the sign-in shows, no wallet opened, the entry a reload would open is gone from the
 * browser, and wallet-api ended its session. An opening of /wallet asked for one prompt by itself, which the device
 * refused (installPrfAuthenticator); every other page asked for none.
 */
export async function expectAsksForPasskey(
  page: Page,
  accountId: string,
  signIns: () => number,
  // `later`: the session of the closed tab's entry, ended after the delay of Invariant B (endedLater); `own`: the page
  // kept that session itself and ended it at once; `ended`: the session was ended by an earlier step of the case.
  // `asked`: the prompts asked for by itself since `signIns` counts, when not one per opening of /wallet.
  { session = 'later', asked }: { session?: 'later' | 'own' | 'ended'; asked?: number } = {},
): Promise<void> {
  await expect(page.getByText(SIGN_IN)).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole('button', { name: 'Settings' })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Unlock your wallet' })).toHaveCount(0);
  await expect.poll(() => keptToken(page), { timeout: 30_000 }).toBeUndefined();
  if (session === 'later') await endedLater(page, accountId);
  else await expect.poll(() => liveSessions(accountId), { timeout: 30_000 }).toBe(0);
  expect(signIns()).toBe(asked ?? (/^\/wallet\/?$/.test(new URL(page.url()).pathname) ? 1 : 0));
}

/**
 * Invariant B (CONTRIBUTING.md, "Passkey on every opening"): the session of an entry this page did not keep or restore
 * (the closed tab's) is not ended at once; the page ends it REPLACED_SESSION_DELAY_MS (two minutes) later, run forward
 * with the page clock, unless a tab keeps it by then.
 */
export async function endedLater(page: Page, accountId: string): Promise<void> {
  // The removal schedules the delayed end right after it removed the entry.
  await page.waitForTimeout(1_000);
  expect(await liveSessions(accountId)).toBe(1);
  await page.clock.runFor('02:01');
  await expect.poll(() => liveSessions(accountId), { timeout: 30_000 }).toBe(0);
}

/**
 * The passkey ceremony opens the wallet again. A password wallet kept unlocked opens with the kept data key, without its
 * password; one that is not kept shows its password step, and the password opens it.
 */
export async function signInWithPasskey(
  page: Page,
  kind: Kind,
  signIns: () => number,
  expectOpen: (page: Page) => Promise<void> = expectDesk,
): Promise<void> {
  const before = signIns();
  await page.getByRole('button', { name: 'Log in' }).click();
  if (!kind.prf && !kind.keepUnlocked) {
    await expect(page.getByRole('heading', { name: 'Unlock your wallet' })).toBeVisible({ timeout: 30_000 });
    await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
    await page.getByRole('button', { name: 'Unlock' }).click();
  }
  await expectOpen(page);
  await expect(page.getByText(SIGN_IN)).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Unlock your wallet' })).toHaveCount(0);
  expect(signIns()).toBe(before + 1);
}
