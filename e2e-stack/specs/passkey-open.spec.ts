/**
 * Every opening of the app or the website asks for the passkey (switch `walletPasskeyOnOpen`, on in test.json; owner
 * order of 2026-12-15, CONTRIBUTING.md "Reload of the passkey wallet"), against the real wallet-api: a closed and
 * reopened tab, a new tab, a closed and reopened browser with its profile and its restored tab, the installed app
 * started again, a link into the wallet and a return through Back from another site each show the passkey sign-in and
 * open nothing before it; the entry a reload would open is gone from the browser and its session is ended on
 * wallet-api: a session that is not the opening page's own only once REPLACED_SESSION_DELAY_MS (two minutes) passed
 * (Invariant B, CONTRIBUTING.md "Passkey on every opening"), which each case runs forward with Playwright's clock,
 * installed once per browser context with the real navigation timing kept (installClock: the clock alone hides every
 * reload from the app); a session the page kept itself ends at once. A reload of the open tab keeps the wallet as `walletReload` does, the idle lock after 15 minutes is
 * unchanged, and with the switch off (the runtime switch-off `window.__dfxWalletPasskeyOnOpenOff`, which only a build of
 * the test switch set reads) a reopened tab opens the kept wallet without the passkey as before.
 *
 * An opening while wallet-api cannot be reached (front-api answers 503 for it, and the installed app started offline
 * from the app-shell worker) shows the sign-in only, never the offline view with "Last synchronized on", and the kept
 * entry and its display copy are gone from IndexedDB at once. wallet-api cannot get the sign-out then, so its session
 * stays live; the page holds the token in memory only and sends the sign-out again at the browser's online event and at
 * the next sign-in on the page, which the cases check in wallet-api's `wallet_session` rows. A page closed before either
 * leaves the session until it ends on wallet-api (CONTRIBUTING.md, "Passkey on every opening").
 *
 * A reload whose restore still waits for wallet-api's token check (held by the page's route) when the visitor leaves for
 * another site and comes back with Back shows the sign-in only, whether the page came back from the back/forward cache
 * or was loaded again; the entry is gone and its session ended.
 *
 * The reload proof holds for one restore of the document: a reload whose token check the page's route answers with 500
 * shows the sign-in, the entry is gone and its session revoked, and the wallet screen mounted again after leaving
 * /wallet inside the app (history.pushState, no page load) shows the sign-in again without a passkey ceremony.
 *
 * A tab that held the wallet and is closed while a new tab shows "Your wallet is open in another tab." leaves its entry
 * and its live session; Use here in the new tab is a passkey sign-in, whose session replaces that entry and ends the
 * closed tab's session once the longest payment hold of a tab is over (REPLACED_SESSION_DELAY_MS, run forward with the
 * page clock), so exactly one session stays live.
 *
 * The switches come from the test switch set the harness builds with (fixtures/feature-switches.ts): every case needs
 * `walletPasskeyOnOpen` and `walletReload` on, the offline start `pwaAppShell`, and the display copy is checked where
 * `walletOfflineView` is on.
 *
 * Each case runs for a wallet whose seed comes from the passkey (PRF) and for a password wallet (a passkey without
 * PRF) kept unlocked on this device ("Keep the wallet unlocked on this device"): the kept data key must not open the
 * wallet without the passkey ceremony; after the ceremony it opens it without the password, as after any passkey
 * sign-in of a password account. One case runs a password wallet that is not kept unlocked: after the ceremony its
 * password step follows.
 *
 * An e-mail account (wallet-api feature `emailPasswordLogin`, DFXswiss/app#2065; owner decision of 2026-12-15) has no
 * passkey: kept unlocked on this device, a reload of its open tab keeps the wallet, and a closed and reopened tab shows
 * the start screen with "Use e-mail and password", opens nothing before the e-mail login with the password and asks for
 * no passkey; the entry is gone from IndexedDB and its session is ended on wallet-api. No authenticator is installed for
 * it, as in passkey-email.spec.ts, so nothing could answer a passkey ceremony.
 *
 * The cases run on the DEV build of the app (scripts/build.sh dev, test.json) on http://localhost:3003 against wallet-api
 * in DEV behind front-api-dev (compose.yml, "The hosted relying parties"): only wallet-api's `dev` environment hands out
 * the reload secret (`sessionReloadSecret`) a reload of a PRF wallet needs, and has `passwordWallet` on.
 *
 * The device is a Chromium virtual authenticator (fixtures/passkey-wallet.ts). Its passkey lives in one page; a case
 * that goes on in another page or browser copies the passkey into that page's authenticator, as a synced passkey would
 * be there, and for a PRF wallet every page reports one fixed PRF result (as passkey-wallet-lock.spec.ts does), because
 * the virtual authenticator cannot export the secret its PRF output comes from.
 *
 * Owns no route: the /wallet routes are claimed by auth.spec.ts (registry/auth-account.ts).
 *
 * What the tests plant: the sessionStorage mark of a tab (`dfx.wallet.reload.tab.v1`, a time on the performance
 * timeline and the end of the kept entry) in a reopened tab and in the restored tab of a reopened browser, naming the
 * kept entry and timed at the very start of that document's navigation (inside the tolerance of the proof, so only the
 * navigation itself makes the load an opening), as a browser that restores the tab may restore its sessionStorage (not measured for any browser; the rule that
 * the stricter behaviour wins makes such a load an opening unless all three conditions of a reload hold). Outcomes are checked on the screen first, then in the
 * browser's IndexedDB and in wallet-api's `wallet_session` rows.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium, devices, type BrowserContext, type Page } from '@playwright/test';
import { expect, isolateContextFromExternalHosts, test } from './fixtures';
import { allowHostedNames, ensureLocalBuildPage, HOSTED_RESOLVER_ARGS, openWalletAt } from './fixtures/hosted-wallet';
import {
  countPasskeySignIns,
  expectDesk,
  installPrfAuthenticator,
  registerPasswordWallet,
  registerWallet,
  type StoredPasskey,
  walletPage,
} from './fixtures/passkey-wallet';
import { testSwitch } from './fixtures/feature-switches';
import {
  setWalletApiReachable,
  waitFor,
  walletAccountOfCredential,
  walletApiGet,
  walletDb,
} from './fixtures/wallet-api';

// The DEV build calls dev.api.dfx.swiss, which only this browser resolves, to tls-edge.
test.use({ launchOptions: { args: [...HOSTED_RESOLVER_ARGS] } });

/**
 * The switches these cases depend on, as the test switch set the harness builds with holds them
 * (fixtures/feature-switches.ts): every case needs `walletPasskeyOnOpen` and `walletReload` on (the switch-off case
 * switches the first off itself, at runtime); whether a display copy of the offline view is kept follows
 * `walletOfflineView`.
 */
function requireSwitches(): void {
  expect(testSwitch('walletPasskeyOnOpen'), 'test.json sets walletPasskeyOnOpen on').toBe(true);
  expect(testSwitch('walletReload'), 'test.json sets walletReload on').toBe(true);
}
const OFFLINE_VIEW = testSwitch('walletOfflineView');

const ENV = 'dev';
const RELOAD_MARKER = 'dfx.wallet.reload.v1';
const RELOAD_TAB_MARK = 'dfx.wallet.reload.tab.v1';
const LOGIN = 'Log in with your passkey';
const PASSWORD = 'E2E open password 1';

type Kind = { name: string; prf: boolean; keepUnlocked?: boolean };
const PRF: Kind = { name: 'a PRF wallet', prf: true };
const PASSWORD_KEPT: Kind = { name: 'a password wallet kept unlocked', prf: false, keepUnlocked: true };
const PASSWORD_NOT_KEPT: Kind = { name: 'a password wallet not kept unlocked', prf: false, keepUnlocked: false };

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
async function installClock(context: BrowserContext): Promise<void> {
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
async function deviceOn(page: Page, kind: Kind, passkey?: StoredPasskey): Promise<() => Promise<StoredPasskey>> {
  await installClock(page.context());
  await allowHostedNames(page);
  const device = await installPrfAuthenticator(page, { prf: kind.prf });
  if (kind.prf) await reportSyncedPrf(page);
  if (passkey) await device.addPasskey(asAddable(passkey));
  return async () => (await device.passkeys())[0];
}

type Opened = { origin: string; accountId: string; passkey: StoredPasskey; end: string };

/** A new wallet of `kind`, open on `page`, with its reload entry kept. */
async function openNewWallet(page: Page, kind: Kind, name: string): Promise<Opened> {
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
async function keptToken(page: Page): Promise<string | undefined> {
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

/** The display copies of the offline view the browser keeps in IndexedDB (an entry with `syncedAt` and `accountId`). */
async function keptDisplayCopies(page: Page): Promise<number> {
  return page.evaluate(
    () =>
      new Promise<number>((resolve, reject) => {
        const open = indexedDB.open('dfx-wallet');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const names = Array.from(db.objectStoreNames);
          if (names.length === 0) {
            db.close();
            return resolve(0);
          }
          const transaction = db.transaction(names, 'readonly');
          let count = 0;
          let pending = names.length;
          for (const name of names) {
            const all = transaction.objectStore(name).getAll();
            all.onerror = () => reject(all.error);
            all.onsuccess = () => {
              for (const row of all.result as unknown[]) {
                const value = ((row as { value?: unknown })?.value ?? row) as Record<string, unknown> | undefined;
                if (typeof value?.syncedAt === 'number' && typeof value?.accountId === 'string') count += 1;
              }
              pending -= 1;
              if (pending === 0) {
                db.close();
                resolve(count);
              }
            };
          }
        };
      }),
  );
}

/** The live wallet-api sessions of the account. */
async function liveSessions(accountId: string): Promise<number> {
  const [row] = await walletDb<{ live: string }>(
    `SELECT count(*)::text AS live FROM wallet_session
     WHERE wallet_account_id = $1 AND revoked_at IS NULL AND expires_at > now()`,
    [accountId],
    ENV,
  );
  return Number(row.live);
}

/** The wallet-api sessions of the account that were signed out (revoked). */
async function revokedSessions(accountId: string): Promise<number> {
  const [row] = await walletDb<{ revoked: string }>(
    `SELECT count(*)::text AS revoked FROM wallet_session WHERE wallet_account_id = $1 AND revoked_at IS NOT NULL`,
    [accountId],
    ENV,
  );
  return Number(row.revoked);
}

/**
 * An opening while wallet-api cannot be reached: the sign-in shows and nothing else, no offline view with "Last
 * synchronized on", no wallet and no passkey ceremony by itself; the entry a reload would open and its display copy are
 * gone from the browser's IndexedDB, and the reload marker with them. wallet-api did not get the sign-out, so the
 * session is still live there.
 */
async function expectSignInOnly(page: Page, accountId: string, signIns: () => number): Promise<void> {
  await expect(page.getByText(LOGIN)).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId('passkey-offline')).toHaveCount(0);
  await expect(page.getByText(/^Last synchronized on .+/)).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Settings' })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Unlock your wallet' })).toHaveCount(0);
  await expect.poll(() => keptToken(page), { timeout: 30_000 }).toBeUndefined();
  await expect.poll(() => keptDisplayCopies(page), { timeout: 30_000 }).toBe(0);
  expect(await page.evaluate((key) => window.localStorage.getItem(key), RELOAD_MARKER)).toBeNull();
  expect(await liveSessions(accountId)).toBe(1);
  expect(signIns()).toBe(0);
}

/** Plants the sessionStorage mark a restored tab brings back (see the header), once, in the first document of `page`. */
async function restoreTabMark(page: Page, end: string): Promise<void> {
  await page.addInitScript(
    ([key, kept]) => {
      if (window.sessionStorage.getItem('e2e.restored') !== null) return;
      window.sessionStorage.setItem('e2e.restored', '1');
      // The real time origin: where installClock ran, its context scripts run before this script of the page.
      window.sessionStorage.setItem(key, `${performance.timeOrigin.toFixed(3)}:${kept}`);
    },
    [RELOAD_TAB_MARK, end],
  );
}

/**
 * The opening asked for the passkey: the sign-in shows, no wallet opened and no passkey ceremony ran by itself, the
 * entry a reload would open is gone from the browser, and wallet-api ended its session.
 */
async function expectAsksForPasskey(
  page: Page,
  accountId: string,
  signIns: () => number,
  // `later`: the session of the closed tab's entry, ended after the delay of Invariant B (endedLater); `own`: the page
  // kept that session itself and ended it at once; `ended`: the session was ended by an earlier step of the case.
  { session = 'later' }: { session?: 'later' | 'own' | 'ended' } = {},
): Promise<void> {
  await expect(page.getByText(LOGIN)).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole('button', { name: 'Settings' })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Unlock your wallet' })).toHaveCount(0);
  await expect.poll(() => keptToken(page), { timeout: 30_000 }).toBeUndefined();
  if (session === 'later') await endedLater(page, accountId);
  else await expect.poll(() => liveSessions(accountId), { timeout: 30_000 }).toBe(0);
  expect(signIns()).toBe(0);
}

/**
 * Invariant B (CONTRIBUTING.md, "Passkey on every opening"): the session of an entry this page did not keep or restore
 * (the closed tab's) is not ended at once; the page ends it REPLACED_SESSION_DELAY_MS (two minutes) later, run forward
 * with the page clock, unless a tab keeps it by then.
 */
async function endedLater(page: Page, accountId: string): Promise<void> {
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
async function signInWithPasskey(
  page: Page,
  kind: Kind,
  signIns: () => number,
  expectOpen: (page: Page) => Promise<void> = expectDesk,
): Promise<void> {
  await page.getByRole('button', { name: 'Log in' }).click();
  if (!kind.prf && !kind.keepUnlocked) {
    await expect(page.getByRole('heading', { name: 'Unlock your wallet' })).toBeVisible({ timeout: 30_000 });
    await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
    await page.getByRole('button', { name: 'Unlock' }).click();
  }
  await expectOpen(page);
  await expect(page.getByText(LOGIN)).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Unlock your wallet' })).toHaveCount(0);
  expect(signIns()).toBe(1);
}

/** The Receive page of the open wallet, where a link into it leads. */
async function receiveShows(page: Page): Promise<void> {
  await expect(walletPage(page, 'Receive').getByRole('heading', { level: 1, name: 'Receive' })).toBeVisible({
    timeout: 30_000,
  });
}

/**
 * Opens `path` inside the running app as a link of the app does: the router follows the new URL without a page load, so
 * the document (and its reload proof) stays the same.
 */
async function openInApp(page: Page, path: string): Promise<void> {
  await page.evaluate((target) => {
    window.history.pushState(null, '', target);
    window.dispatchEvent(new PopStateEvent('popstate'));
  }, path);
}

/** A new page of `context` with the passkey of the first page on its device, before its first load. */
async function nextPage(context: BrowserContext, kind: Kind, passkey: StoredPasskey): Promise<Page> {
  const next = await context.newPage();
  await isolateContextFromExternalHosts(context);
  await deviceOn(next, kind, passkey);
  return next;
}

for (const kind of [PRF, PASSWORD_KEPT]) {
  test.describe(`Passkey on every opening, ${kind.name}`, () => {
    test.beforeAll(requireSwitches);

    test.beforeEach(async () => {
      await setWalletApiReachable(true, ENV);
    });

    test.afterEach(async ({ context }) => {
      await context.setOffline(false);
      await setWalletApiReachable(true, ENV);
    });

    test('a reload of the open tab keeps the wallet without the passkey', async ({ page }) => {
      test.setTimeout(240_000);
      const { accountId } = await openNewWallet(page, kind, 'E2E open reload');
      const signIns = countPasskeySignIns(page);
      await page.reload();
      await expectDesk(page);
      await page.reload();
      await expectDesk(page);
      expect(signIns()).toBe(0);
      expect(await keptToken(page)).toBeDefined();
      expect(await liveSessions(accountId)).toBe(1);
    });

    // The reload proof holds for one restore of the document: a restore whose token check wallet-api answers with 500
    // (held by the page's route) shows the sign-in, removes the entry of the reload and ends its session; the wallet
    // screen mounted again in the same document after an in-app navigation is an opening.
    test('a reload whose token check fails spends the reload proof: the sign-in, also after an in-app return', async ({
      page,
    }) => {
      test.setTimeout(240_000);
      const { accountId } = await openNewWallet(page, kind, 'E2E open reload 500');
      const revoked = await revokedSessions(accountId);
      await page.route('**/v1/wallet/credentials', (route) =>
        route.request().method() === 'GET'
          ? route.fulfill({
              status: 500,
              contentType: 'application/json',
              body: JSON.stringify({ statusCode: 500, message: 'Internal Server Error' }),
            })
          : route.continue(),
      );
      const signIns = countPasskeySignIns(page);
      await page.reload();
      await expectAsksForPasskey(page, accountId, signIns);
      await expect(page.getByTestId('passkey-offline')).toHaveCount(0);
      await expect.poll(() => revokedSessions(accountId), { timeout: 30_000 }).toBe(revoked + 1);
      expect(await page.evaluate((key) => window.localStorage.getItem(key), RELOAD_MARKER)).toBeNull();

      // Out of the wallet and back inside the app, no page load, with wallet-api answering again: still the sign-in.
      await page.unroute('**/v1/wallet/credentials');
      await openInApp(page, '/');
      await expect(page).not.toHaveURL(/\/wallet(\/|\?|$)/, { timeout: 30_000 });
      await openInApp(page, '/wallet?lang=en');
      await expect(page).toHaveURL(/\/wallet\?lang=en$/, { timeout: 30_000 });
      // The session was ended above; this restore is an opening and finds nothing to open or end.
      await expectAsksForPasskey(page, accountId, signIns, { session: 'ended' });
      expect(signIns()).toBe(0);
      expect(await revokedSessions(accountId)).toBe(revoked + 1);
    });

    test('a closed and reopened tab asks for the passkey, also with its sessionStorage restored', async ({
      page,
      context,
    }) => {
      test.setTimeout(240_000);
      const { origin, accountId, passkey, end } = await openNewWallet(page, kind, 'E2E open reopened tab');
      await page.close();

      const reopened = await nextPage(context, kind, passkey);
      await restoreTabMark(reopened, end);
      const signIns = countPasskeySignIns(reopened);
      await reopened.goto(`${origin}/wallet?lang=en`);
      await expectAsksForPasskey(reopened, accountId, signIns);
      await signInWithPasskey(reopened, kind, signIns);
    });

    test('a new tab asks for the passkey: while the wallet is open elsewhere through Use here, after it closed at once', async ({
      page,
      context,
    }) => {
      test.setTimeout(300_000);
      const { origin, accountId, passkey } = await openNewWallet(page, kind, 'E2E open new tab');

      // While the first tab holds the wallet (one open wallet per browser, M-07), the new tab opens nothing of it and
      // offers Use here, which is a passkey sign-in; the first tab's entry and session stay for that tab meanwhile.
      const second = await nextPage(context, kind, passkey);
      const secondSignIns = countPasskeySignIns(second);
      await second.goto(`${origin}/wallet?lang=en`);
      await expect(second.getByText('Your wallet is open in another tab.', { exact: true })).toBeVisible({
        timeout: 30_000,
      });
      await expect(second.getByRole('button', { name: 'Settings' })).toHaveCount(0);
      expect(secondSignIns()).toBe(0);
      expect(await liveSessions(accountId)).toBe(1);
      await second.getByRole('button', { name: 'Use here' }).click();
      await expectDesk(second);
      expect(secondSignIns()).toBe(1);
      await expect(page.getByText('Your wallet was opened in another tab.', { exact: true })).toBeVisible({
        timeout: 30_000,
      });

      // Once that tab is closed, a new tab asks for the passkey and ends the session the closed tab left.
      await second.close();
      await page.close();
      const third = await nextPage(context, kind, passkey);
      const thirdSignIns = countPasskeySignIns(third);
      await third.goto(`${origin}/wallet?lang=en`);
      await expectAsksForPasskey(third, accountId, thirdSignIns);
      await signInWithPasskey(third, kind, thirdSignIns);
    });

    test('a new tab whose holding tab closes before Use here ends that tab’s session: exactly one live session', async ({
      page,
      context,
    }) => {
      test.setTimeout(300_000);
      const { origin, accountId, passkey } = await openNewWallet(page, kind, 'E2E open closed before use here');

      // Its page clock (deviceOn) runs the delay before the replaced session ends (REPLACED_SESSION_DELAY_MS) forward.
      const second = await nextPage(context, kind, passkey);
      const secondSignIns = countPasskeySignIns(second);
      await second.goto(`${origin}/wallet?lang=en`);
      await expect(second.getByText('Your wallet is open in another tab.', { exact: true })).toBeVisible({
        timeout: 30_000,
      });
      // The first tab is closed while the second shows this; a close is no lock, so its session stays live meanwhile.
      await page.close();
      expect(await liveSessions(accountId)).toBe(1);
      const revoked = await revokedSessions(accountId);

      // Use here is a passkey sign-in, not a restore: its session replaces the closed tab's entry, and the closed tab's
      // session ends once a payment that tab might still have held is over (REPLACED_SESSION_DELAY_MS): live until then.
      await second.getByRole('button', { name: 'Use here' }).click();
      await expectDesk(second);
      expect(secondSignIns()).toBe(1);
      await expect.poll(() => keptToken(second), { timeout: 30_000 }).toBeDefined();
      expect(await liveSessions(accountId)).toBe(2);
      expect(await revokedSessions(accountId)).toBe(revoked);
      await second.clock.runFor('02:01');
      await expect.poll(() => revokedSessions(accountId), { timeout: 30_000 }).toBe(revoked + 1);
      await expect.poll(() => liveSessions(accountId), { timeout: 30_000 }).toBe(1);
      expect(await keptToken(second)).toBeDefined();
    });

    test('a closed and reopened browser with its profile and its restored tab asks for the passkey', async () => {
      test.setTimeout(300_000);
      const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'e2e-open-profile-'));
      const { defaultBrowserType: _type, ...desktop } = devices['Desktop Chrome'];
      const launch = () => chromium.launchPersistentContext(profile, { ...desktop, args: [...HOSTED_RESOLVER_ARGS] });
      try {
        let browser = await launch();
        await isolateContextFromExternalHosts(browser);
        const first = browser.pages()[0] ?? (await browser.newPage());
        const { origin, accountId, passkey, end } = await openNewWallet(first, kind, 'E2E open reopened browser');
        await browser.close();

        // The same profile again: the IndexedDB entry, its non-extractable key, the reload marker and the device unlock
        // of a password wallet are all on disk; the restored tab brings its sessionStorage back.
        browser = await launch();
        await isolateContextFromExternalHosts(browser);
        const restored = browser.pages()[0] ?? (await browser.newPage());
        await deviceOn(restored, kind, passkey);
        await restoreTabMark(restored, end);
        const signIns = countPasskeySignIns(restored);
        await restored.goto(`${origin}/wallet?lang=en`);
        await expectAsksForPasskey(restored, accountId, signIns);
        await signInWithPasskey(restored, kind, signIns);
        await browser.close();
      } finally {
        fs.rmSync(profile, { recursive: true, force: true });
      }
    });

    test('the installed app started again asks for the passkey', async ({ page, context }) => {
      test.setTimeout(240_000);
      const { origin, accountId, passkey } = await openNewWallet(page, kind, 'E2E open installed app');
      // The installed app (also swiped away on a phone) starts at the start URL of its manifest in a new window.
      const manifest = (await (await page.request.get(`${origin}/wallet-manifest.json`)).json()) as {
        start_url: string;
        display: string;
      };
      expect(manifest).toMatchObject({ start_url: '/wallet', display: 'standalone' });
      await page.close();

      const app = await nextPage(context, kind, passkey);
      const signIns = countPasskeySignIns(app);
      await app.goto(`${origin}${manifest.start_url}?lang=en`);
      await expectAsksForPasskey(app, accountId, signIns);
      await signInWithPasskey(app, kind, signIns);
    });

    test('a link into the wallet asks for the passkey, in the same tab and in a new one', async ({ page, context }) => {
      test.setTimeout(300_000);
      const { origin, accountId, passkey } = await openNewWallet(page, kind, 'E2E open link');
      const signIns = countPasskeySignIns(page);

      // The same tab follows a link into the wallet (another page of the app, typed or from a mail): a new load.
      await page.goto(`${origin}/wallet/receive?lang=en`);
      await expectAsksForPasskey(page, accountId, signIns);
      await signInWithPasskey(page, kind, signIns, receiveShows);

      // A link opened in a new tab after this tab was closed.
      await page.close();
      const linked = await nextPage(context, kind, passkey);
      const linkedSignIns = countPasskeySignIns(linked);
      await linked.goto(`${origin}/wallet/receive?lang=en`);
      await expectAsksForPasskey(linked, accountId, linkedSignIns);
      await signInWithPasskey(linked, kind, linkedSignIns, receiveShows);
    });

    test('a return through Back from another site asks for the passkey', async ({ page }) => {
      test.setTimeout(240_000);
      // Records, in each document of the app, whether it came back from the back/forward cache.
      await page.addInitScript(() => {
        window.addEventListener('pageshow', (event) => {
          (window as unknown as { __e2eFromCache?: boolean }).__e2eFromCache = event.persisted;
        });
      });
      const { accountId } = await openNewWallet(page, kind, 'E2E open back');
      const signIns = countPasskeySignIns(page);
      // Another site (answered empty by the page fixture: the sandbox has no internet), then Back.
      await page.goto('https://example.org/');
      await page.goBack({ waitUntil: 'commit' });
      await expectAsksForPasskey(page, accountId, signIns);
      // Whether the browser restored the page from its back/forward cache or loaded it again, it is an opening.
      const fromCache = await page.evaluate(() => (window as unknown as { __e2eFromCache?: boolean }).__e2eFromCache);
      test.info().annotations.push({ type: 'back/forward cache', description: String(fromCache ?? false) });
      await signInWithPasskey(page, kind, signIns);
    });

    // wallet-api cannot be reached (front-api answers 503, the browser is online) when a closed tab is opened again. The
    // opening removes the entry and its copy in the browser at once; the sign-out of the session cannot reach wallet-api,
    // so the page holds the token in its memory and sends the sign-out again once a sign-in shows that wallet-api answers.
    test('an opening while wallet-api cannot be reached shows the sign-in only; the sign-out follows once wallet-api answers', async ({
      page,
      context,
    }) => {
      test.setTimeout(300_000);
      const { origin, accountId, passkey } = await openNewWallet(page, kind, 'E2E open unreachable');
      if (OFFLINE_VIEW) await expect.poll(() => keptDisplayCopies(page), { timeout: 30_000 }).toBe(1);
      await page.close();

      await setWalletApiReachable(false, ENV);
      const reopened = await nextPage(context, kind, passkey);
      const signIns = countPasskeySignIns(reopened);
      await reopened.goto(`${origin}/wallet?lang=en`);
      await expectSignInOnly(reopened, accountId, signIns);
      const revoked = await revokedSessions(accountId);

      await setWalletApiReachable(true, ENV);
      await signInWithPasskey(reopened, kind, signIns);
      // Invariant B: the closed tab's session ends once the delay is over (run forward), now that wallet-api answers.
      expect(await revokedSessions(accountId)).toBe(revoked);
      await reopened.clock.runFor('02:01');
      // The session the closed tab left is signed out now; only the new one is live.
      await expect.poll(() => revokedSessions(accountId), { timeout: 30_000 }).toBe(revoked + 1);
      await expect.poll(() => liveSessions(accountId), { timeout: 30_000 }).toBe(1);
    });

    // The installed app opened without a network: the app-shell worker (switch pwaAppShell) starts the app from its cache,
    // and wallet-api cannot be reached. Back online, the page sends the sign-out it held at the browser's online event,
    // before any sign-in.
    test('the installed app opened offline shows the sign-in only; back online the sign-out follows', async ({
      page,
      context,
    }) => {
      test.setTimeout(300_000);
      expect(testSwitch('pwaAppShell'), 'test.json sets pwaAppShell on').toBe(true);
      const { origin, accountId, passkey } = await openNewWallet(page, kind, 'E2E open offline app');
      if (OFFLINE_VIEW) await expect.poll(() => keptDisplayCopies(page), { timeout: 30_000 }).toBe(1);
      // The first load registered the worker; a reload of the open tab (which keeps the wallet) runs under it, so the
      // worker keeps the files of the wallet's screens for an offline start.
      await expect
        .poll(() => page.evaluate(async () => (await navigator.serviceWorker.ready).active?.state ?? null), {
          timeout: 30_000,
        })
        .toBe('activated');
      await page.reload();
      await expectDesk(page);
      expect(await page.evaluate(() => navigator.serviceWorker.controller !== null)).toBe(true);
      await page.close();

      await context.setOffline(true);
      const app = await nextPage(context, kind, passkey);
      const signIns = countPasskeySignIns(app);
      await app.goto(`${origin}/wallet?lang=en`);
      await expectSignInOnly(app, accountId, signIns);
      const revoked = await revokedSessions(accountId);
      // Invariant B: the closed tab's session ends only after the delay; still offline, that sign-out fails and is held.
      await app.waitForTimeout(1_000);
      await app.clock.runFor('02:01');
      await app.waitForTimeout(1_000);
      expect(await liveSessions(accountId)).toBe(1);

      await context.setOffline(false);
      await expect.poll(() => liveSessions(accountId), { timeout: 30_000 }).toBe(0);
      expect(await revokedSessions(accountId)).toBe(revoked + 1);
      await signInWithPasskey(app, kind, signIns);
    });

    // Decision E-07, unchanged by the switch: 15 minutes without activity lock the open wallet; the page clock runs the
    // idle check forward. Unlock is a passkey sign-in.
    test('the idle lock after 15 minutes is unchanged', async ({ page }) => {
      test.setTimeout(240_000);
      // The page clock is installed with the device (deviceOn).
      const { accountId } = await openNewWallet(page, kind, 'E2E open idle');
      const signIns = countPasskeySignIns(page);
      await page.clock.runFor('14:00');
      await page.keyboard.press('Shift');
      await page.clock.runFor('14:00');
      await expectDesk(page);
      await page.clock.runFor('16:00');
      await expect(
        page.getByText('Your wallet was locked after 15 minutes without activity.', { exact: true }),
      ).toBeVisible({ timeout: 30_000 });
      await expect.poll(() => liveSessions(accountId), { timeout: 30_000 }).toBe(0);
      await expect.poll(() => keptToken(page), { timeout: 30_000 }).toBeUndefined();
      await page.getByRole('button', { name: 'Unlock' }).click();
      await expectDesk(page);
      expect(signIns()).toBe(1);
    });

    test('with the switch off a reopened tab opens the kept wallet without the passkey, as before', async ({
      page,
      context,
    }) => {
      test.setTimeout(240_000);
      // The case switches the feature off itself for every page of this browser, before the first load.
      await context.addInitScript(() => {
        (window as unknown as { __dfxWalletPasskeyOnOpenOff?: boolean }).__dfxWalletPasskeyOnOpenOff = true;
      });
      const { origin, accountId, passkey } = await openNewWallet(page, kind, 'E2E open switch off');
      const token = await keptToken(page);
      await page.close();

      const reopened = await nextPage(context, kind, passkey);
      const signIns = countPasskeySignIns(reopened);
      await reopened.goto(`${origin}/wallet?lang=en`);
      await expectDesk(reopened);
      expect(signIns()).toBe(0);
      expect(await keptToken(reopened)).toBe(token);
      expect(await liveSessions(accountId)).toBe(1);
    });
  });
}

// The back/forward cache itself: Playwright starts Chromium with it switched off (--disable-back-forward-cache), so the
// Back case above loads the page again. Here the full Chromium build runs with the cache allowed, as a visitor's browser
// does, and the case checks that the page really came back from the cache (pageshow with `persisted`): the page locked
// the wallet when it went into the cache, so it shows the sign-in.
for (const kind of [PRF, PASSWORD_KEPT]) {
  test.describe(`Passkey on every opening, the back/forward cache, ${kind.name}`, () => {
    test.use({
      channel: 'chromium',
      launchOptions: { args: [...HOSTED_RESOLVER_ARGS], ignoreDefaultArgs: ['--disable-back-forward-cache'] },
    });

    test.beforeAll(requireSwitches);

    test.beforeEach(async () => {
      await setWalletApiReachable(true, ENV);
    });

    test('a page that comes back from the back/forward cache asks for the passkey', async ({ page }) => {
      test.setTimeout(240_000);
      await page.addInitScript(() => {
        window.addEventListener('pageshow', (event) => {
          (window as unknown as { __e2eFromCache?: boolean }).__e2eFromCache = event.persisted;
        });
      });
      const { accountId } = await openNewWallet(page, kind, 'E2E open bfcache');
      await page.evaluate(() => ((window as unknown as { __e2eDocument?: string }).__e2eDocument = 'before Back'));
      const signIns = countPasskeySignIns(page);
      await page.goto('https://example.org/');
      await page.goBack({ waitUntil: 'commit' });
      // The same document, restored from the cache.
      await expect
        .poll(() => page.evaluate(() => (window as unknown as { __e2eFromCache?: boolean }).__e2eFromCache))
        .toBe(true);
      expect(await page.evaluate(() => (window as unknown as { __e2eDocument?: string }).__e2eDocument)).toBe(
        'before Back',
      );
      // The page kept that session itself: it ends at once when the page goes into the cache.
      await expectAsksForPasskey(page, accountId, signIns, { session: 'own' });
      await signInWithPasskey(page, kind, signIns);
    });

    // The restore of a reload waits for wallet-api's token check (held here by the page's route until the visitor came
    // back). The visitor leaves for another site meanwhile and comes back with Back: whether the browser kept the page
    // in its cache (the restore then goes on in it) or loads it again, only the sign-in shows, never the wallet or the
    // offline view, and the entry and its session are gone. Chromium may keep no page with a request still out; the case
    // records which way the page came back.
    test('a reload whose restore still waits for wallet-api asks for the passkey after Back', async ({ page }) => {
      test.setTimeout(240_000);
      await page.addInitScript(() => {
        window.addEventListener('pageshow', (event) => {
          (window as unknown as { __e2eFromCache?: boolean }).__e2eFromCache = event.persisted;
        });
      });
      const { accountId } = await openNewWallet(page, kind, 'E2E open restore bfcache');
      const hold: { release?: () => Promise<void> } = {};
      await page.route('**/v1/wallet/credentials', async (route) => {
        if (hold.release !== undefined) return route.continue();
        hold.release = () => route.continue().catch(() => undefined);
      });
      await page.reload({ waitUntil: 'commit' });
      await expect.poll(() => hold.release !== undefined, { timeout: 30_000 }).toBe(true);
      const signIns = countPasskeySignIns(page);
      await page.goto('https://example.org/');
      await page.goBack({ waitUntil: 'commit' });
      // wallet-api answers the token check only now.
      await hold.release?.();
      await expectAsksForPasskey(page, accountId, signIns);
      await expect(page.getByTestId('passkey-offline')).toHaveCount(0);
      await expect(page.getByText(/^Last synchronized on .+/)).toHaveCount(0);
      const fromCache = await page.evaluate(() => (window as unknown as { __e2eFromCache?: boolean }).__e2eFromCache);
      test.info().annotations.push({ type: 'back/forward cache', description: String(fromCache ?? false) });
      await page.unroute('**/v1/wallet/credentials');
      await signInWithPasskey(page, kind, signIns);
    });
  });
}

/** A new address per run: wallet-api keeps one account per address (as passkey-email.spec.ts). */
function newEmailAddress(): string {
  return `e2e-open-${Date.now()}-${Math.floor(Math.random() * 1e6)}@example.com`;
}

type OpenedEmail = { origin: string; accountId: string; address: string };

/**
 * A new e-mail wallet, kept unlocked on this device, open on `page` with its reload entry kept: /wallet of the DEV build,
 * "Use e-mail and password", then the create step (as passkey-email.spec.ts creates one). No authenticator: the page has
 * no passkey.
 */
async function openNewEmailWallet(page: Page): Promise<OpenedEmail> {
  await installClock(page.context());
  await allowHostedNames(page);
  const origin = await ensureLocalBuildPage(ENV);
  await page.goto(`${origin}/wallet?lang=en`);
  await page.getByRole('button', { name: 'Use e-mail and password' }).click({ timeout: 30_000 });
  await page.getByRole('button', { name: 'Create a new wallet' }).click();
  const address = newEmailAddress();
  await page.getByLabel('E-mail address').fill(address);
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await page.getByLabel('Confirm password').fill(PASSWORD);
  await page.getByLabel('Wallet name').fill('E2E open e-mail');
  await page.getByLabel('Keep the wallet unlocked on this device for 7 days.').check();
  const registered = page.waitForResponse((response) => response.url().endsWith('/v1/wallet/email/register'));
  await page.getByRole('button', { name: 'Create wallet' }).click();
  const answer = await registered;
  expect(answer.status()).toBeLessThan(300);
  const { accountId } = (await answer.json()) as { accountId: string };
  await expectDesk(page);
  // The browser keeps the entry a reload opens, and wallet-api has the live session of this tab.
  await expect.poll(() => keptToken(page), { timeout: 30_000 }).toBeDefined();
  expect(await liveSessions(accountId)).toBe(1);
  return { origin, accountId, address };
}

test.describe('Passkey on every opening, an e-mail account kept unlocked', () => {
  test.beforeAll(requireSwitches);

  test.beforeEach(async () => {
    await setWalletApiReachable(true, ENV);
  });

  test('wallet-api in DEV offers the e-mail account', async () => {
    const config = await walletApiGet('/v1/wallet/config', ENV);
    expect((config.body as { features?: { emailPasswordLogin?: unknown } }).features?.emailPasswordLogin).toBe(true);
  });

  test('a reload keeps the open wallet; a closed and reopened tab asks for the e-mail login with the password', async ({
    page,
    context,
  }) => {
    test.setTimeout(300_000);
    const { origin, accountId, address } = await openNewEmailWallet(page);
    const signIns = countPasskeySignIns(page);

    // A reload of the open tab keeps the wallet: the kept data key opens it without the password.
    await page.reload();
    await expectDesk(page);
    await expect(page.getByRole('heading', { name: 'Unlock your wallet' })).toHaveCount(0);
    expect(signIns()).toBe(0);
    expect(await keptToken(page)).toBeDefined();
    expect(await liveSessions(accountId)).toBe(1);
    const end = (await page.evaluate((key) => window.localStorage.getItem(key), RELOAD_MARKER)) as string;
    expect(end).toMatch(/^\d+$/);
    await page.close();

    // The tab closed and opened again, with its sessionStorage restored: an opening.
    const reopened = await context.newPage();
    await isolateContextFromExternalHosts(context);
    await allowHostedNames(reopened);
    await restoreTabMark(reopened, end);
    const reopenedSignIns = countPasskeySignIns(reopened);
    await reopened.goto(`${origin}/wallet?lang=en`);
    const useEmail = reopened.getByRole('button', { name: 'Use e-mail and password' });
    await expect(useEmail).toBeVisible({ timeout: 30_000 });
    // Nothing opened: no wallet, no password step, and the kept data key alone opened nothing.
    await expect(reopened.getByRole('button', { name: 'Settings' })).toHaveCount(0);
    await expect(reopened.getByRole('heading', { name: 'Unlock your wallet' })).toHaveCount(0);
    // The entry is gone from IndexedDB, and wallet-api ends its session after the delay of Invariant B.
    await expect.poll(() => keptToken(reopened), { timeout: 30_000 }).toBeUndefined();
    expect(await reopened.evaluate((key) => window.localStorage.getItem(key), RELOAD_MARKER)).toBeNull();
    await endedLater(reopened, accountId);

    // The e-mail login with the password opens it; no passkey was asked at any point.
    await useEmail.click();
    await expect(reopened.getByRole('heading', { name: 'Log in with e-mail and password' })).toBeVisible();
    await reopened.getByLabel('E-mail address').fill(address);
    await reopened.getByLabel('Password', { exact: true }).fill(PASSWORD);
    await reopened.getByRole('button', { name: 'Log in', exact: true }).click();
    await expectDesk(reopened);
    expect(reopenedSignIns()).toBe(0);
    await expect.poll(() => liveSessions(accountId), { timeout: 30_000 }).toBe(1);
  });
});

test.describe(`Passkey on every opening, ${PASSWORD_NOT_KEPT.name}`, () => {
  test.beforeAll(requireSwitches);

  test.beforeEach(async () => {
    await setWalletApiReachable(true, ENV);
  });

  test('a reopened tab asks for the passkey first, then its password step follows', async ({ page, context }) => {
    test.setTimeout(240_000);
    const kind = PASSWORD_NOT_KEPT;
    const { origin, accountId, passkey, end } = await openNewWallet(page, kind, 'E2E open password step');
    await page.close();
    const reopened = await nextPage(context, kind, passkey);
    await restoreTabMark(reopened, end);
    const signIns = countPasskeySignIns(reopened);
    await reopened.goto(`${origin}/wallet?lang=en`);
    await expectAsksForPasskey(reopened, accountId, signIns);
    await signInWithPasskey(reopened, kind, signIns);
  });
});
