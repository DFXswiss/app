/**
 * The helpers that passkey-open.spec.ts and passkey-open-bfcache.spec.ts share: the cases of "Passkey on every opening"
 * (switch `walletPasskeyOnOpen`). The back/forward cache cases run in a file of their own because Playwright takes
 * `channel` and `launchOptions` only at the top level of a file or in the configuration (a `test.use` with them inside
 * a describe group stops the loading of the file). The header of passkey-open.spec.ts describes the device, the clock
 * and what the cases plant.
 */

import type { BrowserContext, Page } from '@playwright/test';
import { expect, test } from './index';
import { allowHostedNames, ensureLocalBuildPage, openWalletAt } from './hosted-wallet';
import {
  expectDesk,
  installPrfAuthenticator,
  SIGN_IN,
  registerPasswordWallet,
  registerWallet,
  type StoredPasskey,
} from './passkey-wallet';
import { passwordWalletOn } from './password-wallet';
import { runSwitchSet, testSwitch } from './feature-switches';
import { followSwitch } from './follow-switch';
import { setWalletApiReachable, waitFor, walletAccountOfCredential, walletDb } from './wallet-api';

/**
 * The cases need a kept wallet, so they follow `walletReload` where they are declared. While the switch set of the run has
 * it off, this declares one case in place of all others of the group and returns true: the browser keeps nothing, and a
 * reload of the open tab shows the sign-in.
 */
export function declareWithoutReload(kind: Kind): boolean {
  if (testSwitch('walletReload')) return false;
  test('with walletReload off a reload of the open tab keeps nothing and shows the sign-in', async ({ page }) => {
    test.setTimeout(240_000);
    followSwitch('walletReload');
    await setWalletApiReachable(true, ENV);
    if (!kind.prf && !(await passwordWalletOn(page))) return;
    await deviceOn(page, kind);
    await openWalletAt(page, await ensureLocalBuildPage(ENV));
    if (kind.prf) await registerWallet(page, 'E2E open no reload');
    else await registerPasswordWallet(page, 'E2E open no reload', PASSWORD, kind.keepUnlocked);
    await expectDesk(page);
    expect(await keptToken(page)).toBeUndefined();
    await page.reload();
    await expect(page.getByText(SIGN_IN)).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole('button', { name: 'Settings' })).toHaveCount(0);
  });
  return true;
}

/** The position of the switch `walletPasskeyOnOpen` a case runs in. */
export type OnOpen = 'on' | 'off';

/**
 * The positions of `walletPasskeyOnOpen` a run can reach: the one of its switch set first and, with the switch on in a
 * build of the test switch set, also off by the runtime switch-off (setOnOpen). Call it where the cases are declared: a
 * position the run cannot reach declares no case, so none has to skip.
 */
export function onOpenPositions(): readonly OnOpen[] {
  if (!testSwitch('walletPasskeyOnOpen')) return ['off'];
  return runSwitchSet() === 'test' ? ['on', 'off'] : ['on'];
}

/**
 * Puts every page of `context` into the position of `walletPasskeyOnOpen`, before its first load, and records the
 * position of the switch set on the case, with that of `walletReload`. Where the set has the switch on, the position off
 * is the runtime switch-off `window.__dfxWalletPasskeyOnOpenOff` (passkey-opening.ts), recorded beside it as the
 * annotation `runtime-switch-off`; only a development build and a build of the test switch set read it, so the app runs as a build with the switch off.
 */
export async function setOnOpen(context: BrowserContext, onOpen: OnOpen): Promise<void> {
  expect(onOpenPositions(), 'the positions of walletPasskeyOnOpen this run can reach').toContain(onOpen);
  followSwitch('walletReload');
  const isOn = followSwitch('walletPasskeyOnOpen');
  if (onOpen === 'on' || !isOn) return;
  await context.addInitScript(() => {
    (window as unknown as { __dfxWalletPasskeyOnOpenOff?: boolean }).__dfxWalletPasskeyOnOpenOff = true;
  });
  test.info().annotations.push({ type: 'runtime-switch-off', description: 'walletPasskeyOnOpen=off' });
}

export const ENV = 'locdev';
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

/** The contexts whose clock is installed (once per context: Playwright's clock belongs to the context). */
const clocked = new WeakSet<BrowserContext>();

/**
 * Playwright's clock for every page of `context`, so a case can run the delay of Invariant B forward (endedLater); time
 * flows as usual otherwise. Playwright 1.56.0 replaces `performance` when the clock is installed, and its
 * `getEntriesByType('navigation')` answers an empty list, so `passkey-opening.ts` would take every load for an opening
 * (probed in the work VM, docs/test-architecture.md). The tab mark is a time on the real performance timeline, which
 * the clock replaces as well (after `runFor` its fake time is minutes ahead). A context script before the clock keeps
 * each document's real navigation entries, real time origin and real `performance.now`, and one after it answers them
 * again; the clock's own timers and `Date` stay fake (probed: a reload keeps its mark inside the navigation, also after
 * `runFor('02:01')`, and a two-minute timer still runs forward). No source file of the app under `src/` but
 * passkey-opening.ts reads the time origin or `performance.now`. Installed once per context: a second install would come after that answer.
 */
export async function installClock(context: BrowserContext): Promise<void> {
  if (clocked.has(context)) return;
  clocked.add(context);
  await context.addInitScript(() => {
    const entries = performance.getEntriesByType('navigation').map((entry) => entry.toJSON() as unknown);
    Object.defineProperty(window, '__e2eNavigation', { value: entries, configurable: true });
    const real = { origin: performance.timeOrigin, now: performance.now.bind(performance) };
    Object.defineProperty(window, '__e2eTimeline', { value: real, configurable: true });
  });
  await context.clock.install();
  await context.addInitScript(() => {
    const kept = window as unknown as {
      __e2eNavigation?: unknown[];
      __e2eTimeline?: { origin: number; now: () => number };
    };
    const saved = kept.__e2eNavigation ?? [];
    const original = performance.getEntriesByType?.bind(performance);
    performance.getEntriesByType = ((type: string) =>
      type === 'navigation' ? saved : original ? original(type) : []) as Performance['getEntriesByType'];
    const real = kept.__e2eTimeline;
    if (real) {
      Object.defineProperty(performance, 'timeOrigin', { get: () => real.origin, configurable: true });
      performance.now = real.now;
    }
  });
}

/** The device of `page` for `kind`, with `passkey` on it when given (a synced passkey of the first page). */
export async function deviceOn(page: Page, kind: Kind, passkey?: StoredPasskey): Promise<() => Promise<StoredPasskey>> {
  await installClock(page.context());
  await allowHostedNames(page);
  const device = await installPrfAuthenticator(page, { prf: kind.prf });
  if (kind.prf) await reportSyncedPrf(page);
  if (passkey) await device.addPasskey(asAddable(passkey));
  return async () => (await device.passkeys())[0];
}

export type Opened = { origin: string; accountId: string; passkey: StoredPasskey; end: string };

/**
 * A new wallet of `kind`, open on `page`, with its reload entry kept, which needs `walletReload` on (declareWithoutReload);
 * its position is recorded. A password wallet follows the password wallet of the app and of wallet-api: while one is off,
 * passwordWalletOn proves that a passkey without PRF holds no wallet, this answers undefined, and the case ends there.
 */
export async function openNewWallet(page: Page, kind: Kind, name: string): Promise<Opened | undefined> {
  followSwitch('walletReload');
  if (!kind.prf && !(await passwordWalletOn(page))) return undefined;
  const passkeyOf = await deviceOn(page, kind);
  const origin = await ensureLocalBuildPage(ENV);
  await openWalletAt(page, origin);
  if (kind.prf) await registerWallet(page, name);
  else await registerPasswordWallet(page, name, PASSWORD, kind.keepUnlocked);
  const passkey = await passkeyOf();
  const account = await waitFor(
    'wallet-api in DEV to store the passkey',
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
