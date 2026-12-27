/**
 * Every opening of the app or the website asks for the passkey (switch `walletPasskeyOnOpen`, followed in the switch set
 * of the run; owner
 * order of 2026-12-15, CONTRIBUTING.md "Reload of the DFX Web Wallet"), against the real wallet-api: a closed and
 * reopened tab, a new tab, a closed and reopened browser with its profile and its restored tab, the installed app
 * started again, a link into the wallet and a return through Back from another site each show the passkey sign-in and
 * open nothing before it; the entry a reload would open is gone from the browser and its session is ended on
 * wallet-api: a session that is not the opening page's own only once REPLACED_SESSION_DELAY_MS (two minutes) passed
 * (Invariant B, CONTRIBUTING.md "Passkey on every opening"), which each case runs forward with Playwright's clock,
 * installed once per browser context with the real navigation timing kept (installClock: the clock alone hides every
 * reload from the app); a session the page kept itself ends at once. A reload of the open tab keeps the wallet as `walletReload` does, the idle lock after 15 minutes is
 * unchanged, and with the switch off (the position of a set that holds it off, or, in the test switch set, the runtime
 * switch-off `window.__dfxWalletPasskeyOnOpenOff`, which only a development build and a build of that set read) a
 * reopened tab opens the kept
 * wallet without the passkey as before (a password wallet not kept unlocked with its password step first).
 *
 * An opening while wallet-api cannot be reached (front-api answers 503 for it, and the installed app started offline
 * from the app-shell worker) shows the sign-in only (the error card of the
 * prompt /wallet opens by itself, whose Back leads to the choice), never the offline view with "Last synchronized on", and the kept
 * entry and its display copy are gone from IndexedDB at once. wallet-api cannot get the sign-out then, so its session
 * stays live; the page holds the token in memory only and sends the sign-out again at the browser's online event and at
 * the next sign-in on the page, which the cases check in wallet-api's `wallet_session` rows. A page closed before either
 * leaves the session until it ends on wallet-api (CONTRIBUTING.md, "Passkey on every opening").
 *
 * A reload whose restore still waits for wallet-api's token check (held by the page's route) when the visitor leaves for
 * another site and comes back with Back shows the sign-in only, whether the page came back from the back/forward cache
 * or was loaded again; the entry is gone and its session ended. That case and the one that requires the back/forward
 * cache run in passkey-open-bfcache.spec.ts, with the full Chromium build and the cache allowed (Playwright takes
 * `channel` and `launchOptions` only at the top level of a file); the helpers both files share are in
 * fixtures/passkey-open.ts.
 *
 * The reload proof holds for one restore of the document: a reload whose token check the page's route answers with 500
 * shows the sign-in, the entry is gone and its session revoked, and the wallet screen mounted again after leaving
 * /wallet inside the app (history.pushState, no page load) shows the sign-in again. In all of these the device refuses
 * the prompt /wallet opens by itself (fixtures/passkey-wallet.ts, installPrfAuthenticator), so only a click opens a wallet.
 *
 * A tab that held the wallet and is closed while a new tab shows "Your wallet is open in another tab." leaves its entry
 * and its live session; Use here in the new tab is a passkey sign-in, whose session replaces that entry and ends the
 * closed tab's session once the longest payment hold of a tab is over (REPLACED_SESSION_DELAY_MS, run forward with the
 * page clock), so exactly one session stays live.
 *
 * Every case follows the switches it depends on and never skips (openingOn): the app switches `walletPasskeyOnOpen` and
 * `walletReload` of the switch set of the run, wallet-api's `sessionReloadSecret` of the pair for a PRF wallet, and the
 * password wallet of the app and of wallet-api for a password wallet; while one is off the case proves that position
 * and ends. The offline start follows `pwaAppShell`, and the display copy is checked where `walletOfflineView` is on.
 * Each position is recorded on the case for the switch report.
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
 * the passkey only by the prompt /wallet opens by itself, which the page refuses here; the entry is gone from IndexedDB and its session is ended on wallet-api. No authenticator is installed for
 * it, as in passkey-email.spec.ts, so nothing could answer a passkey ceremony. Its case follows the switches of the
 * e-mail account (the app's `passwordWallet` and the pair's wallet-api feature `emailPasswordLogin`, emailLoginOn of
 * fixtures/email-login.ts), `walletReload` and `walletPasskeyOnOpen` (emailOpeningOn): while the e-mail account is off
 * it proves that the login form offers none and, where wallet-api reports the feature off, that wallet-api refuses its
 * e-mail routes with 403 WalletFeatureDisabled; while `walletReload` is off, that a reload of the open tab keeps
 * nothing; while `walletPasskeyOnOpen` is off, that the reopened tab opens the kept wallet without the e-mail login.
 * wallet-api reports `emailPasswordLogin` as its effective state, on only while the two secrets of the e-mail login are
 * set as well (compose.yml gives them to `wallet-api-dev`); a wallet-api switched on without them answers 503
 * EmailLoginNotConfigured, which fails the case as a misconfiguration of the harness, never counts as off.
 *
 * The cases run on the isolated loc build and wallet-api pair featureLocPair() picks from the switch set of the run (fixtures/hosted-
 * wallet.ts; compose.yml, "The isolated loc build on DEV's wallet-api profile"), not on the loc app; the positions of that wallet-api's features
 * are read at runtime from its GET /v1/wallet/config, never assumed per environment.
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
import { chromium, devices, type Page } from '@playwright/test';
import { expect, isolateContextFromExternalHosts, test } from './fixtures';
import { emailLoginOn, USE_EMAIL } from './fixtures/email-login';
import { appSwitch, followPasskeyOnOpen, followSwitch, runSwitchSet } from './fixtures/feature-switches';
import { allowHostedNames, ensureLocalBuildPage, HOSTED_RESOLVER_ARGS } from './fixtures/hosted-wallet';
import { installClock } from './fixtures/page-clock';
import {
  deviceOn,
  endedLater,
  ENV,
  expectAsksForPasskey,
  expectReopenedTabKeeps,
  keptToken,
  liveSessions,
  nextPage,
  openingOn,
  openNewWallet,
  PASSWORD,
  PASSWORD_KEPT,
  PASSWORD_NOT_KEPT,
  PRF,
  RELOAD_MARKER,
  signInWithPasskey,
} from './fixtures/passkey-open';
import { countPasskeySignIns, expectDesk, expectSignInUnreachable, walletPage } from './fixtures/passkey-wallet';
import { setWalletApiReachable, walletDb } from './fixtures/wallet-api';
import { refusePromptBeforeClick } from './passkey-virtual-authenticator';

// The browser resolves the hosted names to tls-edge (HOSTED_RESOLVER_ARGS); the isolated loc build of the pair calls its
// local API.
test.use({ launchOptions: { args: [...HOSTED_RESOLVER_ARGS] } });

const RELOAD_TAB_MARK = 'dfx.wallet.reload.tab.v1';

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
 * An opening of /wallet while wallet-api cannot be reached: the prompt it asks for by itself ends on the error card, whose
 * Back leads to the sign-in, and nothing else shows, no offline view with "Last synchronized on" and no wallet; the entry a reload would open and its display copy are
 * gone from the browser's IndexedDB, and the reload marker with them. wallet-api did not get the sign-out, so the
 * session is still live there.
 */
async function expectSignInOnly(page: Page, accountId: string, signIns: () => number): Promise<void> {
  await expectSignInUnreachable(page);
  await expect(page.getByTestId('passkey-offline')).toHaveCount(0);
  await expect(page.getByText(/^Last synchronized on .+/)).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Settings' })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Unlock your wallet' })).toHaveCount(0);
  await expect.poll(() => keptToken(page), { timeout: 30_000 }).toBeUndefined();
  await expect.poll(() => keptDisplayCopies(page), { timeout: 30_000 }).toBe(0);
  expect(await page.evaluate((key) => window.localStorage.getItem(key), RELOAD_MARKER)).toBeNull();
  expect(await liveSessions(accountId)).toBe(1);
  expect(signIns()).toBe(1);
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

for (const kind of [PRF, PASSWORD_KEPT]) {
  test.describe(`Passkey on every opening, ${kind.name}`, () => {
    test.beforeEach(async () => {
      await setWalletApiReachable(true, ENV);
    });

    test.afterEach(async ({ context }) => {
      await context.setOffline(false);
      await setWalletApiReachable(true, ENV);
    });

    test('a reload of the open tab keeps the wallet without the passkey', async ({ page }) => {
      test.setTimeout(240_000);
      if (!(await openingOn(page, kind))) return;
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
      if (!(await openingOn(page, kind))) return;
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
      await expectAsksForPasskey(page, accountId, signIns, { session: 'ended', asked: 2 });
      expect(await revokedSessions(accountId)).toBe(revoked + 1);
    });

    test('a closed and reopened tab asks for the passkey, also with its sessionStorage restored', async ({
      page,
      context,
    }) => {
      test.setTimeout(240_000);
      if (!(await openingOn(page, kind))) return;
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
      if (!(await openingOn(page, kind))) return;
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
      if (!(await openingOn(page, kind))) return;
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
        if (!(await openingOn(first, kind))) {
          await browser.close();
          return;
        }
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
      if (!(await openingOn(page, kind))) return;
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
      if (!(await openingOn(page, kind))) return;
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
      if (!(await openingOn(page, kind))) return;
      const { accountId } = await openNewWallet(page, kind, 'E2E open back');
      const signIns = countPasskeySignIns(page);
      // Another site (answered empty by the page fixture: the sandbox has no internet), then Back.
      await page.goto('https://example.org/');
      await page.goBack({ waitUntil: 'commit' });
      // Whether the browser restored the page from its back/forward cache or loaded it again, it is an opening. Only a
      // load is a new opening of /wallet with a prompt of its own; the page of the cache was locked as it left.
      const cached = () => page.evaluate(() => (window as unknown as { __e2eFromCache?: boolean }).__e2eFromCache);
      await expect.poll(cached, { timeout: 30_000 }).toBeDefined();
      const fromCache = await cached();
      await expectAsksForPasskey(page, accountId, signIns, { asked: fromCache ? 0 : 1 });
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
      if (!(await openingOn(page, kind))) return;
      // The display copy of the offline view follows the switch walletOfflineView in the set of the run.
      const offlineView = followSwitch('walletOfflineView');
      const { origin, accountId, passkey } = await openNewWallet(page, kind, 'E2E open unreachable');
      if (offlineView) await expect.poll(() => keptDisplayCopies(page), { timeout: 30_000 }).toBe(1);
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
      if (!(await openingOn(page, kind))) return;
      const offlineView = followSwitch('walletOfflineView');
      const appShell = followSwitch('pwaAppShell');
      const { origin, accountId, passkey } = await openNewWallet(page, kind, 'E2E open offline app');
      if (!appShell) {
        // The switch pwaAppShell off in the set of the run: the page registers no worker, so the installed app has no
        // offline start to open; the case ends with that proof.
        await page.waitForTimeout(3_000);
        expect(await page.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).length)).toBe(0);
        expect(await page.evaluate(() => navigator.serviceWorker.controller)).toBeNull();
        return;
      }
      if (offlineView) await expect.poll(() => keptDisplayCopies(page), { timeout: 30_000 }).toBe(1);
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
      if (!(await openingOn(page, kind))) return;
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

    // The position off of walletPasskeyOnOpen, defined only where a run can reach it (a case that is not defined is not
    // skipped either): a set that holds the switch off, or the test switch set with it on, whose build reads the runtime
    // switch-off `window.__dfxWalletPasskeyOnOpenOff` (passkey-opening.ts); a build of prd.json with the switch on reads
    // no override, and its position on is every other case of this describe.
    if (!appSwitch('walletPasskeyOnOpen') || runSwitchSet() === 'test') {
      test('with the switch off a reopened tab opens the kept wallet without the passkey, as before', async ({
        page,
        context,
      }) => {
        test.setTimeout(240_000);
        // Recorded in the position of the set; while the set has it on (the test switch set), the case switches it off
        // itself for every page of this browser, before the first load, and records that (followPasskeyOnOpen).
        await followPasskeyOnOpen(context, appSwitch('walletPasskeyOnOpen') ? 'runtime off' : 'set');
        // The other switches of the case, followed as in every case (walletPasskeyOnOpen is the position this case is).
        if (!(await openingOn(page, kind, { passkeyOnOpen: 'ignore' }))) return;
        await expectReopenedTabKeeps(page, kind);
      });
    }
  });
}

/** A new address per run: wallet-api keeps one account per address (as passkey-email.spec.ts). */
function newEmailAddress(): string {
  return `e2e-open-${Date.now()}-${Math.floor(Math.random() * 1e6)}@example.com`;
}

type OpenedEmail = { origin: string; accountId: string; address: string };

/**
 * A new e-mail wallet, kept unlocked on this device, open on `page`: /wallet of the build of the pair, "Use e-mail and
 * password", then the create step (as passkey-email.spec.ts creates one). No authenticator: the page has no passkey.
 */
async function openNewEmailWallet(page: Page): Promise<OpenedEmail> {
  await installClock(page.context());
  await allowHostedNames(page);
  await refusePromptBeforeClick(page);
  const origin = await ensureLocalBuildPage(ENV);
  await page.goto(`${origin}/wallet?lang=en`);
  await page.getByRole('button', { name: USE_EMAIL }).click({ timeout: 30_000 });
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
  return { origin, accountId, address };
}

/**
 * The switches the e-mail case depends on, each recorded on the case before any of them ends it (no short circuit):
 * the e-mail account (emailLoginOn of fixtures/email-login.ts: the app's passwordWallet and the pair's wallet-api
 * emailPasswordLogin), walletReload and walletPasskeyOnOpen of the switch set of the run. Returns true while all are on,
 * and the case runs. Otherwise it proves on `page` the position it found and returns false, and the case ends there:
 * - the e-mail account off: emailLoginOn proves that the login form offers none and no e-mail route is asked;
 * - walletReload off: the open e-mail wallet keeps no entry in the browser, and a reload of its tab shows the start
 *   screen with "Use e-mail and password" and opens nothing;
 * - walletPasskeyOnOpen off: a closed and reopened tab opens the kept wallet without the e-mail login and without the
 *   password (kept unlocked), the kept entry and its session stay, and no passkey is asked.
 */
async function emailOpeningOn(page: Page): Promise<boolean> {
  const opening = followSwitch('walletPasskeyOnOpen');
  const reload = followSwitch('walletReload');
  if (!(await emailLoginOn(page, ENV))) return false;
  if (!reload) {
    await openNewEmailWallet(page);
    expect(await keptToken(page)).toBeUndefined();
    const signIns = countPasskeySignIns(page);
    await page.reload();
    await expect(page.getByRole('button', { name: USE_EMAIL })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole('button', { name: 'Settings' })).toHaveCount(0);
    expect(await keptToken(page)).toBeUndefined();
    expect(signIns()).toBe(0);
    return false;
  }
  if (!opening) {
    const context = page.context();
    const { origin, accountId } = await openNewEmailWallet(page);
    await expect.poll(() => keptToken(page), { timeout: 30_000 }).toBeDefined();
    const token = await keptToken(page);
    await page.close();
    const reopened = await context.newPage();
    await isolateContextFromExternalHosts(context);
    await allowHostedNames(reopened);
    const signIns = countPasskeySignIns(reopened);
    await reopened.goto(`${origin}/wallet?lang=en`);
    await expectDesk(reopened);
    await expect(reopened.getByRole('heading', { name: 'Unlock your wallet' })).toHaveCount(0);
    expect(signIns()).toBe(0);
    expect(await keptToken(reopened)).toBe(token);
    expect(await liveSessions(accountId)).toBe(1);
    return false;
  }
  return true;
}

test.describe('Passkey on every opening, an e-mail account kept unlocked', () => {
  test.beforeEach(async () => {
    await setWalletApiReachable(true, ENV);
  });

  test('a reload keeps the open wallet; a closed and reopened tab asks for the e-mail login with the password', async ({
    page,
    context,
  }) => {
    test.setTimeout(300_000);
    if (!(await emailOpeningOn(page))) return;
    const { origin, accountId, address } = await openNewEmailWallet(page);
    // The browser keeps the entry a reload opens, and wallet-api has the live session of this tab.
    await expect.poll(() => keptToken(page), { timeout: 30_000 }).toBeDefined();
    expect(await liveSessions(accountId)).toBe(1);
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
    await refusePromptBeforeClick(reopened);
    await restoreTabMark(reopened, end);
    const reopenedSignIns = countPasskeySignIns(reopened);
    await reopened.goto(`${origin}/wallet?lang=en`);
    const useEmail = reopened.getByRole('button', { name: USE_EMAIL });
    await expect(useEmail).toBeVisible({ timeout: 30_000 });
    // Nothing opened: no wallet, no password step, and the kept data key alone opened nothing.
    await expect(reopened.getByRole('button', { name: 'Settings' })).toHaveCount(0);
    await expect(reopened.getByRole('heading', { name: 'Unlock your wallet' })).toHaveCount(0);
    // The entry is gone from IndexedDB, and wallet-api ends its session after the delay of Invariant B.
    await expect.poll(() => keptToken(reopened), { timeout: 30_000 }).toBeUndefined();
    expect(await reopened.evaluate((key) => window.localStorage.getItem(key), RELOAD_MARKER)).toBeNull();
    await endedLater(reopened, accountId);

    // The e-mail login with the password opens it; the passkey was asked for only by the opening itself (a new tab does
    // not know that this browser used an e-mail account).
    await useEmail.click();
    await expect(reopened.getByRole('heading', { name: 'Log in with e-mail and password' })).toBeVisible();
    await reopened.getByLabel('E-mail address').fill(address);
    await reopened.getByLabel('Password', { exact: true }).fill(PASSWORD);
    await reopened.getByRole('button', { name: 'Log in', exact: true }).click();
    await expectDesk(reopened);
    expect(reopenedSignIns()).toBe(1);
    await expect.poll(() => liveSessions(accountId), { timeout: 30_000 }).toBe(1);
  });
});

test.describe(`Passkey on every opening, ${PASSWORD_NOT_KEPT.name}`, () => {
  test.beforeEach(async () => {
    await setWalletApiReachable(true, ENV);
  });

  test('a reopened tab asks for the passkey first, then its password step follows', async ({ page, context }) => {
    test.setTimeout(240_000);
    const kind = PASSWORD_NOT_KEPT;
    if (!(await openingOn(page, kind))) return;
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
