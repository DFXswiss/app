/**
 * Reload of the passkey wallet on every wallet page, for a PRF and a password account, against the real wallet-api
 * (switch `walletReload` of the app, wallet-api's `sessionReloadSecret`; CONTRIBUTING.md, "Reload of the passkey wallet"
 * and "Password wallets are equal to PRF wallets"). passkey-reload.spec.ts covers the reload of /wallet for a PRF
 * account, the kept entry, the offline copy beside it and a session that ended; this file adds the wallet pages, the
 * password account, the tabs, the lock and the outages.
 *
 * The cases run on the build of the password pair (fixtures/password-wallet.ts, PASSWORD_ENV) against its wallet-api
 * behind front-api. Each case follows the switches it depends on and records their positions (switchOn,
 * walletApiFeatureOn): the password wallet on both sides for a password account, walletReload and, for a PRF account,
 * wallet-api's sessionReloadSecret (openWalletOf), and where a case covers them walletPasskeyOnOpen (a load that is no
 * reload, below), pwaAppShell and walletOfflineView. While a
 * switch is on the case runs the reload; while it is off it proves that the reload keeps nothing or shows no offline
 * view, and ends. A PRF account uses the virtual authenticator with PRF, a password account the one without
 * (fixtures/password-wallet.ts), with or without "Keep the wallet unlocked on this device" as the case says.
 *
 * A load that is no reload of the tab that held the wallet (page.goto in the tab, a new tab) follows the switch
 * walletPasskeyOnOpen in the position the case runs (CONTRIBUTING.md, "Passkey on every opening"; passkey-opening.ts
 * counts only a reload), recorded on the case; no case pins it:
 * - a load of a wallet page: while the switch is on it is an opening, which asks for the passkey, removes the kept entry
 *   and ends its session, and the ceremony opens the wallet on that page (expectAsksForPasskey, signInWithPasskey of
 *   fixtures/passkey-open.ts); while it is off the load opens the kept wallet as before (loadOpen). A reload of that tab
 *   keeps the wallet in both positions;
 * - a reload of a password wallet not kept unlocked while wallet-api cannot be reached or the browser is offline: while
 *   the switch is on that restore gets no answer and shows no offline view, so it spends the reload proof, the entry goes
 *   (offline at the latest once the browser is back online), and the next load asks for the passkey before the password
 *   step (CONTRIBUTING.md, "Passkey on every opening": the reload proof, the limits of the browser, and the removal whose
 *   device part cannot run); while it is off the entry stays and the next reload asks for the password;
 * - a new tab after the last one closed (PW-RL-010): while the switch is on it is an opening that shows the passkey
 *   sign-in with the kept entry gone; while it is off it opens the kept wallet. The ceremony in a new tab with a copied
 *   passkey, the second tab and a reopened tab of a password wallet not kept unlocked with the switch on are the cases of
 *   passkey-open.spec.ts ("a closed and reopened tab asks for the passkey ...", "a new tab asks for the passkey ...", "a
 *   reopened tab asks for the passkey first, then its password step follows"). Not covered with the switch on: the same
 *   receive address after the passkey sign-in in a new tab.
 *
 * Every case records the position of walletPasskeyOnOpen in the switch set of the run (followSwitch). The cases whose
 * outcome it decides (a load of each wallet page, a new tab, a new tab past the idle limit, a reload while wallet-api
 * cannot be reached and while the browser is offline) run in both positions where a run can reach them
 * (passkeyOnOpenRuns of fixtures/feature-switches.ts): in the test switch set, whose build has the switch on, once in
 * that position and once with the runtime switch-off `window.__dfxWalletPasskeyOnOpenOff` (followPasskeyOnOpen, title
 * suffix "[walletPasskeyOnOpen switched off at runtime]", annotation `runtime-switch-off` `walletPasskeyOnOpen=off`);
 * in a set that holds the switch off, and in a build of prd.json, which reads no override, once in the position of the
 * set. The other cases load nothing after the wallet opened but reloads of the tab that held it, which are no opening in
 * either position (PW-RL-011 opens its pages inside the running app, and its last load follows the removal of the entry,
 * so the login shows in either position); they run once, in the position of the set. Playwright's clock alone empties
 * the navigation timing, which makes every load an opening, so a case that installs the clock before a reload uses
 * installClock of fixtures/page-clock.ts, which keeps the real navigation timing.
 *
 * Covered (scenario IDs of the passkey wallet catalogue, #1964): PW-RL-008 and PW-XI-001 (a reload of /wallet,
 * /wallet/receive, /wallet/receive/address, /wallet/send, /wallet/send/address, /wallet/buy, /wallet/sell and a
 * transaction page keeps the open wallet on the same page, without a passkey prompt; a new load of each follows
 * walletPasskeyOnOpen: the passkey sign-in and then that page, or the kept wallet on that page; PRF and password),
 * PW-RL-004 (password kept: no password), PW-RL-005 (password not kept: the password step, then the same page),
 * PW-RL-010 (a new tab after the last one closed: the passkey sign-in with the kept entry gone while walletPasskeyOnOpen
 * is on, the kept wallet while it is off; more than 15 minutes later it opens nothing without the passkey and the entry
 * goes, for a PRF and a kept password wallet, which proves the idle limit's own removal only while walletPasskeyOnOpen
 * is off, since while it is on every new tab is an opening; wallet-api's refusal of an idle session, PW-RL-002, runs in
 * passkey-reload.spec.ts), PW-RL-011 on the loc pair as its positions allow (a DFX logout on another page of the app,
 * reached inside the running app, removes the entry and ends its session), the second tab (other-tab view), PW-RL-003
 * and PW-RL-006 for a password account (a session wallet-api ended: the login, the entry gone), PW-RL-009 (the idle lock
 * removes the entry: a reload shows the login), a reload with wallet-api unreachable (password kept: the copy read-only,
 * as passkey-reload.spec.ts shows it for a PRF account; password not kept: the login, no copy; the wallet opens once wallet-api answers), a reload while the
 * browser is offline under the app-shell worker (password kept: the copy read-only, and back online the wallet opens
 * without a reload; password not kept: the login, no copy; offline-start.spec.ts covers the PRF account), a reload
 * while a payment is being entered (nothing is sent; the open wallet shows the send page again), and twenty reloads of a
 * kept password wallet within the hour (no password step, no seed read wallet-api refuses; DFXswiss/app#2088).
 *
 * DFXswiss/app#2088 (a kept password wallet read its seed twice per load) is fixed by DFXswiss/app#2136, and
 * DFXswiss/app#2085 (a reload while the browser is offline showed the login instead of the kept copy) by
 * DFXswiss/app#2084: the case of twenty reloads and the case "password kept: a reload while the browser is offline"
 * expect the fixed behaviour, not a known red case.
 *
 * Owns no route: the /wallet routes are claimed by auth.spec.ts (registry/auth-account.ts).
 *
 * What the tests plant: in wallet-api the end of one wallet session (`wallet_session.expires_at`, as after its 12
 * hours), as passkey-reload.spec.ts does; a payment from the funding wallet and the blocks the tests mine. The cases past
 * the idle limit move the clock of a new tab 20 minutes ahead instead of waiting.
 *
 * The case of PW-RL-011 runs on the loc app and its wallet-api (http://localhost:3001), whose DFX sign-in works in the
 * harness with every API image; the DEV build of the password pair signs in to DFX only through api-dev-login once the
 * harness's API image has DFXswiss/backend#6964 (compose.yml). Every other case runs on the password pair.
 *
 * Not covered here:
 * - a reload while wallet-api answers slower than RESTORE_CHECK_MS (PW-RL-007): wallet-link of the harness can only cut
 *   the link, not slow it; the unit tests of passkey-reload.ts and connect-passkey.tsx cover it meanwhile
 *   (DFXswiss/app#2108);
 * - PW-RL-011 for a password account, and on the password pair: the signer of a hosted build signs only its own
 *   environment's login text (DFXswiss/app#2091); the STG build cannot sign in to DFX in the harness, and the DEV build
 *   only through api-dev-login once the harness's API image has DFXswiss/backend#6964 (compose.yml); the case is not
 *   written yet (DFXswiss/app#2108);
 * - the wallet's own buy and sell pages after the DFX sign-in (walletTradePages on: the form; off: the hand-off to /buy
 *   and /sell), for the same reason (DFXswiss/app#2108); tradePageShows proves the page before the sign-in.
 */

import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { authToken } from './fixtures/auth';
import { followPasskeyOnOpen, passkeyOnOpenRuns, passkeyOnOpenRunTitle } from './fixtures/feature-switches';
import {
  allowHostedNames,
  controlledByWorker,
  ensureLocalBuildPage,
  HOSTED_RESOLVER_ARGS,
  openWalletAt,
} from './fixtures/hosted-wallet';
import { installClock } from './fixtures/page-clock';
import { expectAsksForPasskey, PASSWORD_KEPT, PRF, signInWithPasskey } from './fixtures/passkey-open';
import {
  backToDesk,
  countPasskeySignIns,
  expectDesk,
  installPrfAuthenticator,
  openReceiveAddress,
  openWallet,
  registerWallet,
  reloadUntilShown,
  walletPage,
} from './fixtures/passkey-wallet';
import {
  expectWalletApiRefuses,
  KEEP_UNLOCKED,
  LOC_WALLET_API_URL,
  PASSWORD,
  PASSWORD_ENV,
  passwordWalletOn,
  registerPasswordWallet,
  setKeepUnlocked,
  submitPassword,
  switchOn,
  UNLOCK_HEADING,
  walletApiFeatureOn,
  walletStore,
} from './fixtures/password-wallet';
import { blockCount, mineBlocks, payTo, receiverAddress } from './fixtures/regtest';
import {
  outgoingTransactions,
  setWalletApiReachable,
  waitFor,
  waitForChainTip,
  walletAccountOfCredential,
  walletDb,
} from './fixtures/wallet-api';
import { PASSKEY_PAGE_ORIGIN } from './passkey-virtual-authenticator';

// The STG and DEV builds call stg.api.dfx.swiss and dev.api.dfx.swiss, which only this browser resolves, to tls-edge.
test.use({ launchOptions: { args: [...HOSTED_RESOLVER_ARGS] } });

const ENV = PASSWORD_ENV;

/** The runs of walletPasskeyOnOpen of the cases whose outcome it decides (see the header). */
const ON_OPEN_RUNS = passkeyOnOpenRuns();

type Kind = 'prf' | 'password kept' | 'password not kept';

/**
 * A new wallet of `kind` on the build of the password pair, open on the desk: its origin, account and receive address,
 * once the switches of the reload are followed. A password account follows the password wallet on both sides first
 * (passwordWalletOn). The reload follows the app switch walletReload and, for a PRF wallet, wallet-api's
 * sessionReloadSecret: while one is off, the wallet opens, the proof that a reload keeps nothing runs (no kept entry and
 * no marker while walletReload is off, wallet-api's refusal of the reload secret while sessionReloadSecret is off, and a
 * reload that shows the login) and the result is undefined, so the case ends there.
 */
async function openWalletOf(
  page: Page,
  kind: Kind,
  name: string,
): Promise<{ origin: string; accountId: string; address: string } | undefined> {
  // walletReload is recorded in every position, also where the password wallet is off (no short circuit).
  const reload = switchOn('walletReload');
  if (kind !== 'prf' && !(await passwordWalletOn(page))) return undefined;
  const secret = kind === 'prf' ? await walletApiFeatureOn('sessionReloadSecret') : true;
  let origin: string;
  let accountId: string;
  if (kind === 'prf') {
    await allowHostedNames(page);
    const device = await installPrfAuthenticator(page);
    origin = await ensureLocalBuildPage(ENV);
    await openWalletAt(page, origin);
    await registerWallet(page, name);
    const credentialId = await device.onlyCredentialId();
    const account = await waitFor(
      `wallet-api (${ENV}) to store the passkey`,
      () => walletAccountOfCredential(credentialId, ENV),
      (row) => row !== undefined,
    );
    accountId = account!.wallet_account_id;
  } else {
    ({ origin, accountId } = await registerPasswordWallet(page, name, { keepUnlocked: kind === 'password kept' }));
  }
  const address = await openReceiveAddress(page);
  await backToDesk(page, 'Receive');
  if (reload && secret) return { origin, accountId, address };
  if (!reload) {
    // walletReload off: the page keeps no entry and no marker of it.
    expect(await keptEntry(page)).toBeUndefined();
    expect(await page.evaluate(() => window.localStorage.getItem('dfx.wallet.reload.v1'))).toBeNull();
  }
  // sessionReloadSecret off: wallet-api refuses the reload secret, so the words of a PRF wallet are not kept.
  if (!secret) await expectWalletApiRefuses('POST', '/v1/wallet/session/reload-secret');
  const signIns = countPasskeySignIns(page);
  await page.reload();
  await expect(page.getByText('Log in with your passkey')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole('button', { name: 'Settings' })).toHaveCount(0);
  expect(signIns()).toBe(0);
  return undefined;
}

/** The wallet pages a load can land on, each with what shows when the open wallet is there. */
const PAGES: { path: string; shows: (page: Page) => Promise<void> }[] = [
  { path: '/wallet', shows: (page) => expectDesk(page) },
  {
    path: '/wallet/receive',
    shows: async (page) => {
      await expect(walletPage(page, 'Receive').getByTestId('passkey-receive-address')).toBeVisible({ timeout: 30_000 });
    },
  },
  {
    path: '/wallet/receive/address',
    shows: async (page) => {
      await expect(walletPage(page, 'Receive Bitcoin to my address')).toBeVisible({ timeout: 30_000 });
    },
  },
  {
    path: '/wallet/send',
    shows: async (page) => {
      await expect(walletPage(page, 'Send').getByRole('button', { name: 'Enter', exact: true })).toBeVisible({
        timeout: 30_000,
      });
    },
  },
  {
    path: '/wallet/send/address',
    shows: async (page) => {
      // The address page shows the send panel (named after its heading, Send, or after the page title).
      await expect(
        walletPage(page, 'Send Bitcoin to an address').or(walletPage(page, 'Send')).getByRole('button', {
          name: 'Enter',
          exact: true,
        }),
      ).toBeVisible({ timeout: 30_000 });
    },
  },
  { path: '/wallet/buy', shows: (page) => tradePageShows(page, 'Buy') },
  { path: '/wallet/sell', shows: (page) => tradePageShows(page, 'Sell') },
];

/**
 * The wallet's own buy or sell page with the open wallet (no "unlock the wallet" notice), as the switch
 * walletTradePages says (CONTRIBUTING.md, `walletTradePages`). Its DFX sign-in is not judged here. Against an API that
 * hands out the loc login text the DEV build cannot sign in (passkey-password-functions.spec.ts), so the page stays at
 * its sign-in in either position; with api-dev-login on an API image with DFXswiss/backend#6964 (compose.yml) the
 * sign-in can succeed. While the switch is off the page shows no form either way, and it hands off to the app's /buy or
 * /sell only after that sign-in; the case proves that no form and no trade screen of the wallet's own shows. The pages
 * after the sign-in, in either position, are tracked in DFXswiss/app#2108.
 */
async function tradePageShows(page: Page, title: 'Buy' | 'Sell'): Promise<void> {
  const region = walletPage(page, title);
  await expect(region.getByRole('heading', { level: 1, name: title })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('passkey-trade-locked')).toHaveCount(0);
  if (!switchOn('walletTradePages')) {
    // The page waits for its sign-in or says DFX could not be reached; it shows no form.
    await expect(page.getByTestId('passkey-trade-pending').or(page.getByTestId('passkey-trade-dfx'))).toBeVisible({
      timeout: 30_000,
    });
    await expect(region.locator('form')).toHaveCount(0);
  }
}

/** The page shows the open wallet: no login, no password step, and `shows` of the page. */
async function expectOpenOn(page: Page, path: string, shows: (page: Page) => Promise<void>): Promise<void> {
  await expect(page).toHaveURL(new RegExp(`${path.replace(/\//g, '\\/')}(\\?|$)`), { timeout: 30_000 });
  await shows(page);
  await expect(page.getByText('Log in with your passkey')).toHaveCount(0);
  await expect(page.getByRole('heading', { name: UNLOCK_HEADING })).toHaveCount(0);
  // Still on that page once it shows: the open wallet did not move to another page.
  expect(new URL(page.url()).pathname).toBe(path);
}

/**
 * A load of `path` in the open tab (page.goto, no reload) of a PRF or a kept password wallet, as the switch
 * walletPasskeyOnOpen in the run of the case says (`opening`, followed by the case): while it is on the load is an
 * opening (passkey-opening.ts counts only a reload of the tab that held the wallet), so the passkey sign-in shows and
 * nothing opens before it, the kept entry goes and its session ends (expectAsksForPasskey, run forward with the page
 * clock the case installed), and the passkey ceremony opens the wallet on that page without the password
 * (signInWithPasskey, one ceremony); while it is off the kept wallet opens on that page without a passkey prompt, as
 * before the switch. The case counts its passkey sign-ins itself.
 */
async function loadOpen(
  page: Page,
  url: string,
  path: string,
  shows: (page: Page) => Promise<void>,
  kind: 'prf' | 'password kept',
  opening: boolean,
  accountId: string,
): Promise<void> {
  const signIns = countPasskeySignIns(page);
  await page.goto(url);
  if (!opening) {
    await expectOpenOn(page, path, shows);
    expect(signIns()).toBe(0);
    return;
  }
  await expectAsksForPasskey(page, accountId, signIns);
  await signInWithPasskey(page, kind === 'prf' ? PRF : PASSWORD_KEPT, signIns, (open) =>
    expectOpenOn(open, path, shows),
  );
}

/**
 * Opens `path` inside the running app as a link of the app does: the router follows the new URL without a page load, so
 * the document stays the same and no opening happens (passkey-opening.ts decides only at a load).
 */
async function openInApp(page: Page, path: string): Promise<void> {
  await page.evaluate((target) => {
    window.history.pushState(null, '', target);
    window.dispatchEvent(new PopStateEvent('popstate'));
  }, path);
}

/** The reload entry the browser keeps (a value with a session token in the wallet's IndexedDB), or undefined. */
async function keptEntry(page: Page): Promise<string | undefined> {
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
            resolve(found?.token);
          };
        };
      }),
  );
}

/** A payment to the wallet, mined; the history row is opened and the transaction page's path returned. */
async function transactionPage(page: Page, address: string): Promise<string> {
  await payTo(address, 50_000);
  await mineBlocks(1);
  await waitForChainTip(await blockCount(), 60_000, ENV);
  const row = page
    .getByRole('region', { name: 'History' })
    .getByRole('button')
    .filter({ hasText: /Received/ });
  await reloadUntilShown(page, row.filter({ hasNotText: /Unconfirmed|Pending|Processing/ }), 180_000);
  await row.first().click();
  await expect(page).toHaveURL(/\/wallet\/tx\/.+/);
  await expect(page.getByRole('heading', { level: 1, name: /^Received/ })).toBeVisible({ timeout: 30_000 });
  return new URL(page.url()).pathname;
}

test.describe('Passkey wallet reload on every page, PRF and password', () => {
  test.beforeEach(async () => {
    await setWalletApiReachable(true, ENV);
  });

  test.afterEach(async ({ context }, testInfo) => {
    await context.setOffline(false);
    if (testInfo.status === testInfo.expectedStatus) return;
    for (const [index, open] of context.pages().entries()) {
      const text = await open
        .locator('body')
        .innerText()
        .catch(() => '(closed)');
      console.log(`--- page ${index} ${open.url()}\n${text.slice(0, 1500)}`);
    }
  });

  // The pages in two groups, each on a wallet of its own: wallet-api's documented budget answers at most 30 seed reads
  // of an account per hour, and a kept password wallet reads its seed once per load (DFXswiss/app#2088). Each group
  // stays well below that; the case after them proves twenty reloads of one wallet within the hour.
  for (const run of ON_OPEN_RUNS) {
    for (const kind of ['prf', 'password kept'] as const) {
      for (const group of [0, 1] as const) {
        const pages = group === 0 ? PAGES.slice(0, 4) : PAGES.slice(4);
        test(`${kind}: a reload of ${pages.map((item) => item.path).join(', ')}${
          group === 1 ? ' and a transaction page' : ''
        } keeps the open wallet on that page without a passkey prompt; a load of it follows walletPasskeyOnOpen${passkeyOnOpenRunTitle(
          run,
        )}`, async ({ page, context }) => {
          test.setTimeout(600_000);
          // A load (no reload) asks for the passkey while walletPasskeyOnOpen is on, and opens the kept wallet while it
          // is off (loadOpen); a reload keeps the wallet in both positions. Recorded before any other switch.
          const opening = await followPasskeyOnOpen(context, run);
          // On: Playwright's clock with the real navigation timing kept (installClock), so each opening can run the
          // delay after which it ends the session it removed (expectAsksForPasskey), and every reload stays a reload.
          if (opening) await installClock(context);
          const opened = await openWalletOf(page, kind, `E2E reload pages ${kind} ${group}`);
          if (!opened) return;
          const { origin, accountId, address } = opened;
          let shownAddress = address;
          const visits = [...pages];
          if (group === 1) {
            const txPath = await transactionPage(page, address);
            visits.push({
              path: txPath,
              shows: async (open: Page) => {
                await expect(open.getByRole('heading', { level: 1, name: /^Received/ })).toBeVisible({
                  timeout: 30_000,
                });
              },
            });
            // The payment used the first receive address; the wallet now shows its next one.
            await page.getByRole('button', { name: 'Back', exact: true }).click();
            await expectDesk(page);
            shownAddress = await openReceiveAddress(page);
            expect(shownAddress).not.toBe(address);
            await backToDesk(page, 'Receive');
          }
          const signIns = countPasskeySignIns(page);
          for (const { path, shows } of visits) {
            await loadOpen(page, `${origin}${path}`, path, shows, kind, opening, accountId);
            const before = signIns();
            await page.reload();
            await expectOpenOn(page, path, shows);
            // The reload of the tab that holds the wallet keeps it without a passkey prompt, in both positions.
            expect(signIns()).toBe(before);
          }
          // One passkey sign-in per load while the switch is on, none while it is off.
          expect(signIns()).toBe(opening ? visits.length : 0);
          // The receive address after all of it is the wallet's own: the keys came back with the restore or the
          // sign-in.
          await loadOpen(page, `${origin}/wallet`, '/wallet', PAGES[0].shows, kind, opening, accountId);
          expect(signIns()).toBe(opening ? visits.length + 1 : 0);
          expect(await openReceiveAddress(page)).toBe(shownAddress);
        });
      }
    }
  }

  // The intended behaviour behind the groups above (CONTRIBUTING.md, "Reload of the passkey wallet" and "Password
  // wallets are equal to PRF wallets"): a reload of a kept password wallet opens it without the password while its
  // session is valid, however often it reloads, as a PRF wallet does. Before DFXswiss/app#2088 was fixed a load read
  // the seed twice, wallet-api's seed budget answered 429 around the 15th load, and the password step showed.
  test('password kept: twenty reloads within the hour keep the open wallet without the password step (DFXswiss/app#2088)', async ({
    page,
  }) => {
    test.setTimeout(600_000);
    // Recorded on the case: after the wallet opened it loads nothing but reloads of this tab, which are no opening in
    // either position of walletPasskeyOnOpen (passkey-opening.ts).
    switchOn('walletPasskeyOnOpen');
    const opened = await openWalletOf(page, 'password kept', 'E2E reload twenty times');
    if (!opened) return;
    const seedAnswers: number[] = [];
    page.on('response', (response) => {
      if (new URL(response.url()).pathname.endsWith('/v1/wallet/seed')) seedAnswers.push(response.status());
    });
    const signIns = countPasskeySignIns(page);
    for (let load = 1; load <= 20; load += 1) {
      await test.step(`reload ${load} of 20`, async () => {
        await page.reload();
        // The open wallet, no login and no password step (expectOpenOn).
        await expectOpenOn(page, '/wallet', PAGES[0].shows);
      });
    }
    expect(signIns()).toBe(0);
    expect(
      seedAnswers.filter((status) => status === 429),
      'seed reads wallet-api refused',
    ).toEqual([]);
  });

  test('password not kept: a reload asks for the password and then shows the same page, nothing of the seed is kept', async ({
    page,
  }) => {
    test.setTimeout(300_000);
    // Recorded on the case: the case loads nothing but reloads of this tab, which are no opening in either position of
    // walletPasskeyOnOpen (passkey-opening.ts).
    switchOn('walletPasskeyOnOpen');
    const opened = await openWalletOf(page, 'password not kept', 'E2E reload password step');
    if (!opened) return;
    const { address } = opened;
    // Within the open page (a load of its own would ask for the password, as the reload below does).
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    await expectOpenOn(page, '/wallet/send', PAGES[3].shows);
    // The entry holds the session, not the seed and no data key (CONTRIBUTING.md, "Reload of the passkey wallet": for a
    // password wallet nothing of its seed), and the device keeps no data key of the account without "Keep the wallet
    // unlocked".
    const token = await keptEntry(page);
    expect(token).toBeDefined();
    const store = await walletStore(page);
    const entry = store.find((row) => typeof row.fields.token === 'string');
    expect(entry, 'the reload entry in the IndexedDB store dfx-wallet').toBeDefined();
    expect(entry!.fields.password, 'the entry is the one of a password wallet').toBeTruthy();
    for (const name of ['seed', 'words', 'keys', 'dataKey', 'key', 'secret', 'iv', 'innerIv', 'data']) {
      expect(entry!.fields[name], `the reload entry holds no ${name}`).toBeUndefined();
    }
    expect(
      store.filter((row) => row.key.startsWith('password-device-unlock')).map((row) => row.key),
      'data keys of the device unlock',
    ).toEqual([]);
    const stored = await page.evaluate(() => JSON.stringify({ ...window.localStorage, ...window.sessionStorage }));
    expect(stored).not.toContain(PASSWORD);
    expect(JSON.stringify(store.map((row) => row.fields))).not.toContain(PASSWORD);

    const signIns = countPasskeySignIns(page);
    await page.reload();
    await expect(page.getByRole('heading', { name: UNLOCK_HEADING })).toBeVisible({ timeout: 30_000 });
    expect(signIns()).toBe(0);
    // The unlock step proposes "Keep the wallet unlocked on this device" ticked (connect-passkey.tsx, rememberDevice),
    // and the case leaves it so: from now on this device keeps the data key of the account.
    await expect(page.getByLabel(KEEP_UNLOCKED)).toBeChecked();
    await submitPassword(page, PASSWORD);
    await expectOpenOn(page, '/wallet/send', PAGES[3].shows);
    // The next load of this tab, a reload (no opening with walletPasskeyOnOpen on, CONTRIBUTING.md "Passkey on every
    // opening"), opens the kept entry with the data key the device now keeps: the same page, no password step and no
    // passkey ceremony (CONTRIBUTING.md, "Reload of the passkey wallet").
    const reloadSignIns = countPasskeySignIns(page);
    await page.reload();
    await expectOpenOn(page, '/wallet/send', PAGES[3].shows);
    expect(reloadSignIns()).toBe(0);
    expect(signIns()).toBe(0);
    await backToDesk(page, 'Send');
    expect(await openReceiveAddress(page)).toBe(address);
  });

  // A new tab follows walletPasskeyOnOpen: while it is on the new tab is an opening (its ceremony with a copied passkey
  // is passkey-open.spec.ts, see the header); while it is off it opens the kept wallet.
  for (const run of ON_OPEN_RUNS) {
    for (const kind of ['prf', 'password kept', 'password not kept'] as const) {
      test(`${kind}: a new tab after the last one closed follows walletPasskeyOnOpen (the passkey sign-in, or the kept wallet while it is off); a second tab while it is open shows the other-tab view${passkeyOnOpenRunTitle(run)}`, async ({
        page,
        context,
      }) => {
        test.setTimeout(300_000);
        // A new tab is an opening while walletPasskeyOnOpen is on, in either position no reload. Recorded first.
        const opening = await followPasskeyOnOpen(context, run);
        const opened = await openWalletOf(page, kind, `E2E reload tabs ${kind}`);
        if (!opened) return;
        const { origin, address } = opened;

        // A second tab while the first holds the wallet: nothing reopens there.
        const second = await context.newPage();
        await allowHostedNames(second);
        const secondSignIns = countPasskeySignIns(second);
        await second.goto(`${origin}/wallet?lang=en`);
        await expect(second.getByText('Your wallet is open in another tab.', { exact: true })).toBeVisible({
          timeout: 30_000,
        });
        await expect(second.getByRole('button', { name: 'Settings' })).toHaveCount(0);
        expect(secondSignIns()).toBe(0);
        await second.close();

        // The tab closes, and a new tab of the same browser loads the wallet.
        await page.close();
        const next = await context.newPage();
        await allowHostedNames(next);
        const signIns = countPasskeySignIns(next);
        await next.goto(`${origin}/wallet/receive?lang=en`);
        if (opening) {
          // walletPasskeyOnOpen on: the new tab is an opening. The passkey sign-in shows, nothing of the kept wallet
          // opens (no desk, no password step) and the kept entry is gone. The new tab's own authenticator holds no copy
          // of the passkey here; the ceremony in a new tab with a copied passkey, and the end of the closed tab's
          // session, are passkey-open.spec.ts ("a new tab asks for the passkey").
          await expect(next.getByText('Log in with your passkey')).toBeVisible({ timeout: 30_000 });
          await expect(next.getByRole('button', { name: 'Settings' })).toHaveCount(0);
          await expect(next.getByRole('heading', { name: UNLOCK_HEADING })).toHaveCount(0);
          await expect.poll(() => keptEntry(next), { timeout: 30_000 }).toBeUndefined();
          expect(signIns()).toBe(0);
          return;
        }
        // walletPasskeyOnOpen off: the new tab opens the kept wallet (a password account without "Keep the wallet
        // unlocked" asks for its password there).
        if (kind === 'password not kept') {
          await expect(next.getByRole('heading', { name: UNLOCK_HEADING })).toBeVisible({ timeout: 30_000 });
          await submitPassword(next, PASSWORD);
        }
        await expectOpenOn(next, '/wallet/receive', PAGES[1].shows);
        expect(signIns()).toBe(0);
        await expect(walletPage(next, 'Receive').getByTestId('passkey-receive-address')).toHaveAttribute(
          'aria-label',
          address,
          { timeout: 30_000 },
        );
      });
    }
  }

  // PW-RL-010 past the 15 minutes: the tab closed, and a new tab more than 15 minutes later. It follows
  // walletPasskeyOnOpen. While it is off, the idle limit of a reload (SEC-260, CONTRIBUTING.md "Reload of the passkey
  // wallet") holds for both factors: the app finds the last activity it wrote older than 15 minutes and removes the
  // kept entry before it asks wallet-api, so the login shows and nothing opens without the passkey, where the same new
  // tab within the limit opens the kept wallet (the case above). While it is on, every new tab is an opening, which
  // removes the entry within the limit as well: the case then proves the same outcome, and it is the opening's, not the
  // idle limit's. The clock of the new tab is 20 minutes ahead instead of a real wait, installed with the real
  // navigation timing kept (fixtures/page-clock.ts). wallet-api's own refusal of an idle session (PW-RL-002 for a PRF
  // wallet: no reload secret for the live session; for a password wallet kept unlocked: no seed) runs in
  // passkey-reload.spec.ts.
  for (const run of ON_OPEN_RUNS) {
    for (const kind of ['prf', 'password kept'] as const) {
      test(`${kind}: a new tab more than 15 minutes after the last one closed opens nothing without the passkey; the kept entry goes${passkeyOnOpenRunTitle(run)}`, async ({
        page,
        context,
      }) => {
        test.setTimeout(300_000);
        // Recorded first; the outcome below is the idle limit's only while it is off.
        await followPasskeyOnOpen(context, run);
        const opened = await openWalletOf(page, kind, `E2E reload idle tab ${kind}`);
        if (!opened) return;
        const { origin } = opened;
        expect(await keptEntry(page)).toBeDefined();
        await page.close();
        await installClock(context);
        await context.clock.setSystemTime(new Date(Date.now() + 20 * 60 * 1000));
        const next = await context.newPage();
        await allowHostedNames(next);
        const signIns = countPasskeySignIns(next);
        await next.goto(`${origin}/wallet?lang=en`);
        await expect(next.getByText('Log in with your passkey')).toBeVisible({ timeout: 30_000 });
        await expect(next.getByRole('button', { name: 'Settings' })).toHaveCount(0);
        await expect(next.getByRole('heading', { name: UNLOCK_HEADING })).toHaveCount(0);
        await expect.poll(() => keptEntry(next), { timeout: 30_000 }).toBeUndefined();
        expect(signIns()).toBe(0);
      });
    }
  }

  // PW-RL-011: a DFX logout on another page of the app (not a wallet page, reached inside the running app, so no load
  // and no opening of walletPasskeyOnOpen) removes the kept entry and ends its session in wallet-api. A logout on a
  // page loaded on its own is not run here: with walletPasskeyOnOpen on, that load is an opening and removes the entry
  // first. It needs a kept entry and a DFX session in one browser; the wallet's own DFX sign-in was possible only on
  // the loc app in this harness (a hosted build's signer refuses the loc API's login text, DFXswiss/app#2091; the DEV
  // build signs in through api-dev-login once the API image has DFXswiss/backend#6964), so this case runs on the loc
  // pair and follows its positions: the app switch walletReload and the loc wallet-api's sessionReloadSecret, which a
  // PRF wallet needs to be kept. While one is off it proves that the loc pair keeps no entry and ends.
  test('PRF on the loc pair: a DFX logout on another page removes the kept entry and ends its wallet-api session, as the positions of that pair allow (PW-RL-011)', async ({
    page,
  }) => {
    test.setTimeout(300_000);
    // Recorded on the case: it opens its pages inside the running app (no load, no opening), and its last load follows
    // the removal of the entry, so the login shows in either position of walletPasskeyOnOpen.
    switchOn('walletPasskeyOnOpen');
    const reload = switchOn('walletReload');
    const secret = await walletApiFeatureOn('sessionReloadSecret', LOC_WALLET_API_URL);
    const device = await installPrfAuthenticator(page);
    await openWallet(page);
    await registerWallet(page, 'E2E reload DFX logout');
    const credentialId = await device.onlyCredentialId();
    const account = await waitFor(
      'the wallet-api of the loc app to store the passkey',
      () => walletAccountOfCredential(credentialId, 'loc'),
      (row) => row !== undefined,
    );
    if (!reload || !secret) {
      // Nothing is kept on this pair: wallet-api refuses the reload secret where its feature is off, the page keeps no
      // entry, and a reload shows the login.
      if (!secret) await expectWalletApiRefuses('POST', '/v1/wallet/session/reload-secret', LOC_WALLET_API_URL);
      expect(await keptEntry(page)).toBeUndefined();
      await page.reload();
      await expect(page.getByText('Log in with your passkey')).toBeVisible({ timeout: 30_000 });
      return;
    }
    await expect.poll(() => keptEntry(page), { timeout: 30_000 }).toBeDefined();
    // The wallet's own DFX sign-in, as a visitor starts it: its Bank purchase page signs in to DFX with the wallet's
    // keys. Both pages are opened inside the running app (openInApp), as its links do: a load of either would be an
    // opening while walletPasskeyOnOpen is on (passkey-opening.ts), which removes the kept entry before the logout
    // could.
    await openInApp(page, '/wallet/buy?lang=en');
    await expect.poll(() => authToken(page), { timeout: 60_000 }).toBeTruthy();
    expect(await keptEntry(page)).toBeDefined();
    // Another page of the app, and Logout of its menu.
    await openInApp(page, '/account?lang=en');
    await expect(page).toHaveURL(/\/account\?lang=en$/, { timeout: 30_000 });
    await page.locator('div.absolute.right-4').click();
    await page.getByRole('button', { name: 'Logout' }).click();
    await expect.poll(() => authToken(page), { timeout: 15_000 }).toBeFalsy();
    await expect.poll(() => keptEntry(page), { timeout: 30_000 }).toBeUndefined();
    await waitFor(
      'the wallet-api session to end',
      () =>
        walletDb<{ live: number }>(
          `SELECT count(*)::int AS live FROM wallet_session WHERE wallet_account_id = $1 AND revoked_at IS NULL`,
          [account!.wallet_account_id],
          'loc',
        ),
      (rows) => rows[0].live === 0,
      30_000,
    );
    await page.goto(`${PASSKEY_PAGE_ORIGIN}/wallet?lang=en`);
    await expect(page.getByText('Log in with your passkey')).toBeVisible({ timeout: 30_000 });
  });

  test('password kept: a session wallet-api ended is not opened by a reload; the login shows, the entry is gone, and the passkey opens the wallet without the password', async ({
    page,
  }) => {
    test.setTimeout(240_000);
    // Recorded on the case: after the wallet opened it loads nothing but reloads of this tab, which are no opening in
    // either position of walletPasskeyOnOpen (passkey-opening.ts).
    switchOn('walletPasskeyOnOpen');
    const opened = await openWalletOf(page, 'password kept', 'E2E reload ended session');
    if (!opened) return;
    const { accountId } = opened;
    expect(await keptEntry(page)).toBeDefined();
    await walletDb(`UPDATE wallet_session SET expires_at = now() WHERE wallet_account_id = $1`, [accountId], ENV);
    await page.reload();
    await expect(page.getByText('Log in with your passkey')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole('button', { name: 'Settings' })).toHaveCount(0);
    expect(await keptEntry(page)).toBeUndefined();
    await page.getByRole('button', { name: 'Log in' }).click();
    await expectDesk(page);
  });

  for (const kind of ['prf', 'password kept'] as const) {
    test(`${kind}: the idle lock removes the kept entry, and a reload after it shows the login`, async ({ page }) => {
      test.setTimeout(240_000);
      // Recorded on the case: after the wallet opened it loads nothing but a reload of this tab, which is no opening in
      // either position of walletPasskeyOnOpen (passkey-opening.ts).
      switchOn('walletPasskeyOnOpen');
      // The clock with the real navigation timing kept: the reload below stays the reload of this tab, so the login it
      // shows comes from the idle lock, not from an opening.
      await installClock(page.context());
      const opened = await openWalletOf(page, kind, `E2E reload idle ${kind}`);
      if (!opened) return;
      const { accountId } = opened;
      expect(await keptEntry(page)).toBeDefined();
      await page.clock.runFor('16:00');
      await expect(
        page.getByText('Your wallet was locked after 15 minutes without activity.', { exact: true }),
      ).toBeVisible({ timeout: 30_000 });
      await expect.poll(() => keptEntry(page), { timeout: 30_000 }).toBeUndefined();
      await waitFor(
        'the session to end on wallet-api',
        () =>
          walletDb<{ live: number }>(
            `SELECT count(*)::int AS live FROM wallet_session WHERE wallet_account_id = $1 AND revoked_at IS NULL`,
            [accountId],
            ENV,
          ),
        (rows) => rows[0].live === 0,
        30_000,
      );
      const signIns = countPasskeySignIns(page);
      await page.reload();
      await expect(page.getByText('Log in with your passkey')).toBeVisible({ timeout: 30_000 });
      await expect(page.getByRole('button', { name: 'Settings' })).toHaveCount(0);
      expect(signIns()).toBe(0);
    });
  }

  // Each kind runs in each run of walletPasskeyOnOpen (ON_OPEN_RUNS, see the header): while it is on, a restore that
  // got no answer and shows no offline view spends the reload proof.
  for (const run of ON_OPEN_RUNS) {
    for (const kind of ['password kept', 'password not kept'] as const) {
      test(`${kind}: a reload while wallet-api cannot be reached shows ${
        kind === 'password kept' ? 'the kept copy read-only' : 'the login and no copy'
      }, and once it answers the wallet opens (the passkey first where walletPasskeyOnOpen spends the reload proof)${passkeyOnOpenRunTitle(run)}`, async ({
        page,
        context,
      }) => {
        test.setTimeout(300_000);
        // Recorded in every position, also where the wallet of `kind` cannot be kept (no short circuit).
        const offlineView = switchOn('walletOfflineView');
        const onOpen = await followPasskeyOnOpen(context, run);
        if (!(await openWalletOf(page, kind, `E2E reload outage ${kind}`))) return;
        // With walletPasskeyOnOpen on, a restore that got no answer and shows no offline view spends the reload proof:
        // its entry goes, and the next load is an opening (CONTRIBUTING.md, "Passkey on every opening"). While it is
        // off the entry stays.
        const spent = onOpen && (kind === 'password not kept' || !offlineView);
        await setWalletApiReachable(false, ENV);
        try {
          await page.reload();
          const notice = page.getByTestId('passkey-offline');
          if (!offlineView) {
            // walletOfflineView off: no copy and no offline view; the login shows while wallet-api cannot be reached.
            await expect(page.getByText('Log in with your passkey')).toBeVisible({ timeout: 60_000 });
            await expect(notice).toHaveCount(0);
            await expect(page.getByText(/^Last synchronized on/)).toHaveCount(0);
          } else if (kind === 'password kept') {
            await expect(notice).toBeVisible({ timeout: 60_000 });
            await expect(notice.getByText(/^Last synchronized on .+/)).toBeVisible();
            await page.getByRole('button', { name: 'Send', exact: true }).click();
            expect(new URL(page.url()).pathname).toBe('/wallet');
          } else {
            await expect(page.getByText('Log in with your passkey')).toBeVisible({ timeout: 60_000 });
            await expect(notice).toHaveCount(0);
          }
          // Off, or with the offline view shown: the entry stays for the next load. Spent: the entry is gone.
          if (spent) await expect.poll(() => keptEntry(page), { timeout: 30_000 }).toBeUndefined();
          else expect(await keptEntry(page)).toBeDefined();
        } finally {
          await setWalletApiReachable(true, ENV);
        }
        const signIns = countPasskeySignIns(page);
        await page.reload();
        if (spent) {
          // An opening: the passkey sign-in first, nothing opens before it; the ceremony then opens the wallet.
          await expect(page.getByText('Log in with your passkey')).toBeVisible({ timeout: 30_000 });
          await expect(page.getByRole('heading', { name: UNLOCK_HEADING })).toHaveCount(0);
          expect(signIns()).toBe(0);
          await page.getByRole('button', { name: 'Log in' }).click();
        }
        if (kind === 'password not kept') {
          await expect(page.getByRole('heading', { name: UNLOCK_HEADING })).toBeVisible({ timeout: 30_000 });
          await submitPassword(page, PASSWORD);
        }
        await expectDesk(page);
        await expect(page.getByTestId('passkey-offline')).toHaveCount(0);
        expect(signIns()).toBe(spent ? 1 : 0);
      });
    }
  }

  // A reload while the browser itself is offline, under the app-shell worker (switch pwaAppShell): the app starts
  // (DFXswiss/app#1995), and the wallet shows what its factor allows. offline-start.spec.ts covers the PRF account. The
  // kept copy shows since DFXswiss/app#2084 fixed DFXswiss/app#2085, for PRF and password alike. Each kind runs in
  // each run of walletPasskeyOnOpen (ON_OPEN_RUNS, see the header): while it is on, the restore of a wallet not kept
  // unlocked spends the reload proof.
  for (const run of ON_OPEN_RUNS) {
    for (const kind of ['password kept', 'password not kept'] as const) {
      test(`${kind}: a reload while the browser is offline shows ${
        kind === 'password kept'
          ? 'the kept copy read-only, and back online the wallet opens without a reload'
          : 'the login and no copy, and back online the password opens the wallet (the passkey first where walletPasskeyOnOpen spends the reload proof)'
      }${passkeyOnOpenRunTitle(run)}`, async ({ page, context }) => {
        test.setTimeout(300_000);
        // Recorded in every position, also where the wallet of `kind` cannot be kept (no short circuit).
        const shell = switchOn('pwaAppShell');
        const offlineView = switchOn('walletOfflineView');
        const onOpen = await followPasskeyOnOpen(context, run);
        const opened = await openWalletOf(page, kind, `E2E reload offline ${kind}`);
        if (!opened) return;
        const { origin } = opened;
        await expect(page.getByRole('button', { name: /^Total balance/ })).toBeVisible({ timeout: 30_000 });

        if (!shell) {
          // pwaAppShell off: the page registers no service worker, so nothing answers a reload while offline.
          await page.waitForTimeout(3_000);
          expect(await page.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).length)).toBe(0);
          await context.setOffline(true);
          try {
            const reloaded = await page.reload().then(
              () => 'loaded',
              () => 'failed',
            );
            expect(reloaded, 'an offline reload without the app-shell worker').toBe('failed');
          } finally {
            await context.setOffline(false);
          }
          return;
        }

        // The next load runs under the worker; the reload keeps the open wallet (walletReload).
        await controlledByWorker(page, origin);
        if (kind === 'password not kept') {
          // The unlock step proposes "Keep the wallet unlocked on this device"; this account keeps nothing.
          await expect(page.getByRole('heading', { name: UNLOCK_HEADING })).toBeVisible({ timeout: 30_000 });
          await setKeepUnlocked(page, false);
          await submitPassword(page, PASSWORD);
        }
        await expectDesk(page);

        await context.setOffline(true);
        await page.reload();
        const notice = page.getByTestId('passkey-offline');
        if (!offlineView) {
          // walletOfflineView off: the started app shows no offline view of a kept state, only the login.
          await expect(page.getByText('Log in with your passkey')).toBeVisible({ timeout: 60_000 });
          await expect(notice).toHaveCount(0);
          await expect(page.getByText(/^Last synchronized on/)).toHaveCount(0);
          await context.setOffline(false);
          return;
        }
        if (kind === 'password kept') {
          await expect(notice).toBeVisible({ timeout: 60_000 });
          await expect(notice.getByText(/^Last synchronized on .+/)).toBeVisible();
        } else {
          await expect(page.getByText('Log in with your passkey')).toBeVisible({ timeout: 60_000 });
          await expect(notice).toHaveCount(0);
        }
        await expect(page.getByText('Loading ...')).toHaveCount(0);
        // With the switch on, the restore of a wallet not kept unlocked got no answer and shows no offline view: it
        // spends the reload proof and its entry goes, offline at the latest once the browser is back online
        // (CONTRIBUTING.md, "Passkey on every opening"). Otherwise the entry stays for the next load.
        const spent = onOpen && kind === 'password not kept';
        if (!spent) expect(await keptEntry(page)).toBeDefined();

        await context.setOffline(false);
        if (kind === 'password kept') {
          // Back online without a reload: the restore runs again and the wallet opens from wallet-api.
          await expect(notice).toHaveCount(0, { timeout: 60_000 });
        } else {
          if (spent) await expect.poll(() => keptEntry(page), { timeout: 30_000 }).toBeUndefined();
          const signIns = countPasskeySignIns(page);
          await page.reload();
          if (spent) {
            // The tab held nothing of the entry, so this reload is an opening: the passkey sign-in first.
            await expect(page.getByText('Log in with your passkey')).toBeVisible({ timeout: 30_000 });
            await expect(page.getByRole('heading', { name: UNLOCK_HEADING })).toHaveCount(0);
            expect(signIns()).toBe(0);
            await page.getByRole('button', { name: 'Log in' }).click();
          }
          // Nothing of the device unlock was kept: the password is asked again.
          await expect(page.getByRole('heading', { name: UNLOCK_HEADING })).toBeVisible({ timeout: 30_000 });
          await setKeepUnlocked(page, false);
          await submitPassword(page, PASSWORD);
          await expectDesk(page);
          expect(signIns()).toBe(spent ? 1 : 0);
          return;
        }
        await expectDesk(page);
      });
    }
  }

  for (const kind of ['prf', 'password kept'] as const) {
    test(`${kind}: a reload while a payment is being entered sends nothing and shows the send page of the open wallet again`, async ({
      page,
    }) => {
      test.setTimeout(300_000);
      // Recorded on the case: after the wallet opened it loads nothing but a reload of this tab, which is no opening in
      // either position of walletPasskeyOnOpen (passkey-opening.ts).
      switchOn('walletPasskeyOnOpen');
      const opened = await openWalletOf(page, kind, `E2E reload send ${kind}`);
      if (!opened) return;
      const { origin, accountId } = opened;
      await page.getByRole('button', { name: 'Send', exact: true }).click();
      await walletPage(page, 'Send').getByRole('button', { name: 'Enter', exact: true }).click();
      const dialog = page.getByRole('dialog', { name: 'Enter address' });
      await dialog.getByRole('textbox', { name: 'Bitcoin address' }).fill(await receiverAddress());
      await dialog.getByRole('button', { name: 'Continue', exact: true }).click();
      const amount = page.getByTestId('passkey-send-amount');
      await expect(amount).toBeVisible();
      const unit = switchOn('walletBtcAmount') ? 'Amount (BTC)' : 'Amount (sats)';
      await amount.getByLabel(unit).fill(switchOn('walletBtcAmount') ? '0.0001' : '10000');
      const path = new URL(page.url()).pathname;
      expect(path.startsWith('/wallet/send')).toBe(true);

      const signIns = countPasskeySignIns(page);
      await page.reload();
      await expect(page).toHaveURL(new RegExp(`${origin}/wallet/send`));
      await expect(page.getByText('Log in with your passkey')).toHaveCount(0);
      await expect(walletPage(page, 'Send').or(walletPage(page, 'Send Bitcoin to an address'))).toBeVisible({
        timeout: 30_000,
      });
      expect(signIns()).toBe(0);
      expect(await outgoingTransactions(accountId, ENV)).toEqual([]);
    });
  }
});
