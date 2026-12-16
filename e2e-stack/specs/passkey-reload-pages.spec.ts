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
 * wallet-api's sessionReloadSecret (openWalletOf), and where a case covers them pwaAppShell and walletOfflineView. While a
 * switch is on the case runs the reload; while it is off it proves that the reload keeps nothing or shows no offline
 * view, and ends. A PRF account uses the virtual authenticator with PRF, a password account the one without
 * (fixtures/password-wallet.ts), with or without "Keep the wallet unlocked on this device" as the case says.
 *
 * The switch `walletPasskeyOnOpen` (on in test.json; CONTRIBUTING.md, "Passkey on every opening"): a reload of the tab
 * that holds the wallet is no opening, so every reload runs as the test switch set has the switch. Steps that are an
 * opening with the switch on run in both positions, the position off as a build with the switch off has it
 * (switchPasskeyOnOpenOff of fixtures/passkey-open.ts):
 * - a load of a wallet page: with the switch on it asks for the passkey, the entry goes and its session ends, and the
 *   ceremony opens the wallet on that page (expectAsksForPasskey, signInWithPasskey of fixtures/passkey-open.ts); with it
 *   off the load keeps the open wallet;
 * - a reload of a password wallet not kept unlocked while wallet-api cannot be reached or the browser is offline: with the
 *   switch on that restore gets no answer and shows no offline view, so it spends the reload proof, the entry goes (offline
 *   at the latest once the browser is back online), and the next load asks for the passkey before the password step
 *   (CONTRIBUTING.md, "Passkey on every opening": the reload proof, the limits of the browser, and the removal whose device
 *   part cannot run); with it off the entry stays and the next reload asks for the password.
 * The case of a new tab after the last one closed (PW-RL-010) runs with the switch off only: with it on, such a tab,
 * the second tab while one holds the wallet and a reopened tab of a password wallet not kept unlocked are the cases of
 * passkey-open.spec.ts ("a closed and reopened tab asks for the passkey ...", "a new tab asks for the passkey ...", "a
 * reopened tab asks for the passkey first, then its password step follows"), for a PRF wallet and a kept password wallet,
 * and its case of a link into the wallet checks the page a new tab lands on (/wallet/receive). Not covered with the switch
 * on: the same receive address after the passkey sign-in in a new tab, and the other-tab view for a password wallet not
 * kept unlocked. Playwright's clock alone empties the navigation timing, which makes every load an opening, so a case
 * that installs the clock before a reload uses installClock of fixtures/passkey-open.ts, which keeps the real navigation
 * timing.
 *
 * Covered (scenario IDs of the passkey wallet catalogue, #1964): PW-RL-008 and PW-XI-001 (a reload, and a new load, of /wallet,
 * /wallet/receive, /wallet/receive/address, /wallet/send, /wallet/send/address, /wallet/buy, /wallet/sell and a
 * transaction page keep the open wallet on the same page, without a passkey prompt; with walletPasskeyOnOpen on the
 * new load asks for the passkey first; PRF and password), PW-RL-004
 * (password kept: no password), PW-RL-005 (password not kept: the password step, then the same page), PW-RL-010 (a new
 * tab after the last one closed opens the kept wallet; more than 15 minutes later it opens nothing without the passkey
 * and the entry goes, for a PRF and a kept password wallet; wallet-api's refusal of an idle session, PW-RL-002, runs in
 * passkey-reload.spec.ts), PW-RL-011 on the loc pair as its positions allow (a DFX logout on another page
 * removes the entry and ends its session), the second tab (other-tab view), PW-RL-003
 * and PW-RL-006 for a password account (a session wallet-api ended: the login, the entry gone), PW-RL-009 (the idle lock
 * removes the entry: a reload shows the login), a reload with wallet-api unreachable (password kept: the copy read-only,
 * as passkey-reload.spec.ts shows it for a PRF account; password not kept: the login, no copy; the wallet opens once wallet-api answers), a reload while the
 * browser is offline under the app-shell worker (password kept: the copy read-only, and back online the wallet opens
 * without a reload; password not kept: the login, no copy; offline-start.spec.ts covers the PRF account), a reload
 * while a payment is being entered (nothing is sent; the open wallet shows the send page again), and twenty reloads of a
 * kept password wallet within the hour (no password step, no seed read wallet-api refuses; DFXswiss/app#2088).
 *
 * Known defects these cases show until they are fixed: DFXswiss/app#2085 (a reload while the browser is offline shows the login instead of the kept copy,
 * for PRF and password alike; the case "password kept: a reload while the browser is offline" stays red until then).
 *
 * The switch `walletPasskeyOnOpen` (on in test.json, off in stg and prd) makes every load that is not the reload of the
 * tab that held the wallet an opening that asks for the passkey (CONTRIBUTING.md, "Passkey on every opening"). The rule
 * these cases test (a load, a reload and a new tab keep the kept wallet) is the one of a build with the switch off, so
 * every case runs with its runtime switch-off (switchPasskeyOnOpenOff, fixtures/feature-switches.ts); the switch on runs
 * in passkey-open.spec.ts and passkey-open-bfcache.spec.ts.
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

import type { BrowserContext, Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { authToken } from './fixtures/auth';
import { switchPasskeyOnOpenOff } from './fixtures/feature-switches';
import {
  allowHostedNames,
  controlledByWorker,
  ensureLocalBuildPage,
  HOSTED_RESOLVER_ARGS,
  openWalletAt,
} from './fixtures/hosted-wallet';
import {
  expectAsksForPasskey,
  installClock,
  PASSWORD_KEPT,
  PRF,
  signInWithPasskey,
  switchPasskeyOnOpenOff,
} from './fixtures/passkey-open';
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
  if (kind !== 'prf' && !(await passwordWalletOn(page))) return undefined;
  const reload = switchOn('walletReload');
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

/** What a reload while the browser is offline shows, in the titles of its cases. */
const OFFLINE_KEPT = 'the kept copy read-only, and back online the wallet opens without a reload';
const OFFLINE_NOT_KEPT = 'the login and no copy, and back online the password opens the wallet';
const OFFLINE_NOT_KEPT_ON =
  'the login and no copy, the entry goes, and back online the passkey and the password open the wallet';

/** The position of the switch `walletPasskeyOnOpen` a case runs in (see the header). */
type OnOpen = 'on' | 'off';

/**
 * Sets up the position of `walletPasskeyOnOpen` for every page of the case, before the first load. On: the test switch
 * set must have it on. Off: the runtime switch-off, as a build with the switch off.
 */
async function setOnOpen(context: BrowserContext, onOpen: OnOpen): Promise<void> {
  if (onOpen === 'off') await switchPasskeyOnOpenOff(context);
  else expect(switchOn('walletPasskeyOnOpen'), 'test.json sets walletPasskeyOnOpen on').toBe(true);
}

/**
 * With `walletPasskeyOnOpen` on, a load of `path` is an opening (CONTRIBUTING.md, "Passkey on every opening"): the
 * passkey sign-in shows and nothing opens before it, the kept entry goes and its session ends (expectAsksForPasskey); the
 * passkey ceremony then opens the wallet on that page without the password (signInWithPasskey, one ceremony counted by
 * `signIns`, which the caller started before the load).
 */
async function openedWithPasskey(
  page: Page,
  kind: 'prf' | 'password kept',
  accountId: string,
  signIns: () => number,
  path: string,
  shows: (page: Page) => Promise<void>,
): Promise<void> {
  await expectAsksForPasskey(page, accountId, signIns);
  const device = kind === 'prf' ? PRF : PASSWORD_KEPT;
  await signInWithPasskey(page, device, signIns, (open) => expectOpenOn(open, path, shows));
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
  test.beforeEach(async ({ context }) => {
    await setWalletApiReachable(true, ENV);
    // The rule these cases test holds while walletPasskeyOnOpen is off (see the header).
    await switchPasskeyOnOpenOff(context);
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

  // The pages in two groups, each on a wallet of its own: wallet-api's documented budget answers at most 30 seed reads of
  // an account per hour, and a kept password wallet reads its seed once per load (DFXswiss/app#2088). Each group stays
  // well below that; the case after them proves twenty reloads of one wallet within the hour.
  // With walletPasskeyOnOpen on, each load of a page is an opening: it asks for the passkey and the ceremony opens the
  // wallet on that page; the reload after it keeps it without a passkey prompt. With it off, the load keeps it as well.
  for (const onOpen of ['on', 'off'] as const) {
    for (const kind of ['prf', 'password kept'] as const) {
      for (const group of [0, 1] as const) {
        const pages = group === 0 ? PAGES.slice(0, 4) : PAGES.slice(4);
        const paths = pages.map((item) => item.path).join(', ') + (group === 1 ? ' and a transaction page' : '');
        const outcome =
          onOpen === 'on'
            ? 'ask for the passkey at the load, then keep the open wallet on that page at the reload'
            : 'keep the open wallet on that page, without a passkey prompt';
        test(`${kind}, walletPasskeyOnOpen ${onOpen}: a load and a reload of ${paths} ${outcome}`, async ({
          page,
          context,
        }) => {
          test.setTimeout(600_000);
          await setOnOpen(context, onOpen);
          // On: Playwright's clock with the real navigation timing kept (installClock), so each opening can run the delay
          // after which it ends the session it removed (expectAsksForPasskey), and every reload stays a reload.
          if (onOpen === 'on') await installClock(context);
          await visitPages(page, kind, group, pages, onOpen);
        });
      }
    }
  }

  /** The body of the case above: the wallet of `kind`, then a load and a reload of each page of `pages`. */
  async function visitPages(
    page: Page,
    kind: 'prf' | 'password kept',
    group: 0 | 1,
    pages: typeof PAGES,
    onOpen: OnOpen,
  ): Promise<void> {
    const opened = await openWalletOf(page, kind, `E2E reload pages ${kind} ${group} ${onOpen}`);
    if (!opened) return;
    const { origin, accountId, address } = opened;
    let shownAddress = address;
    const visits = [...pages];
    if (group === 1) {
      const txPath = await transactionPage(page, address);
      visits.push({
        path: txPath,
        shows: async (open: Page) => {
          await expect(open.getByRole('heading', { level: 1, name: /^Received/ })).toBeVisible({ timeout: 30_000 });
        },
      });
      // The payment used the first receive address; the wallet now shows its next one.
      await page.getByRole('button', { name: 'Back', exact: true }).click();
      await expectDesk(page);
      shownAddress = await openReceiveAddress(page);
      expect(shownAddress).not.toBe(address);
      await backToDesk(page, 'Receive');
    }
    // Off: no passkey prompt at all. On: one ceremony per load (counted per load), none at a reload.
    const signIns = countPasskeySignIns(page);
    let ceremonies = 0;
    // A load of `path`: with the switch off the open wallet shows; with it on the passkey is asked and opens it there.
    const load = async (path: string, shows: (open: Page) => Promise<void>): Promise<void> => {
      const loadSignIns = countPasskeySignIns(page);
      await page.goto(`${origin}${path}`);
      if (onOpen === 'off') {
        await expectOpenOn(page, path, shows);
        return;
      }
      await openedWithPasskey(page, kind, accountId, loadSignIns, path, shows);
      ceremonies += 1;
    };
    for (const { path, shows } of visits) {
      await load(path, shows);
      const reloadSignIns = countPasskeySignIns(page);
      await page.reload();
      await expectOpenOn(page, path, shows);
      expect(reloadSignIns()).toBe(0);
    }
    // The receive address after all of it is the wallet's own: the keys came back with the restore and, with the switch
    // on, with each passkey sign-in.
    await load('/wallet', PAGES[0].shows);
    expect(signIns()).toBe(ceremonies);
    expect(await openReceiveAddress(page)).toBe(shownAddress);
  }

  // The intended behaviour behind the groups above (CONTRIBUTING.md, "Reload of the passkey wallet" and "Password wallets
  // are equal to PRF wallets"): a reload of a kept password wallet opens it without the password while its session is
  // valid, however often it reloads, as a PRF wallet does. Before DFXswiss/app#2088 was fixed a load read the seed twice,
  // wallet-api's seed budget answered 429 around the 15th load, and the password step showed.
  test('password kept: twenty reloads within the hour keep the open wallet without the password step (DFXswiss/app#2088)', async ({
    page,
  }) => {
    test.setTimeout(600_000);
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

  // With walletPasskeyOnOpen off only: with it on, a new tab is an opening, which passkey-open.spec.ts runs (see the
  // header).
  for (const kind of ['prf', 'password kept', 'password not kept'] as const) {
    test(`${kind}, walletPasskeyOnOpen off: a new tab after the last one closed opens the kept wallet; a second tab while it is open shows the other-tab view`, async ({
      page,
      context,
    }) => {
      test.setTimeout(300_000);
      await setOnOpen(context, 'off');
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

      // The tab closes; a new tab of the same browser opens the kept wallet (a password account without "Keep the
      // wallet unlocked" asks for its password there).
      await page.close();
      const next = await context.newPage();
      await allowHostedNames(next);
      const signIns = countPasskeySignIns(next);
      await next.goto(`${origin}/wallet/receive?lang=en`);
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

  // PW-RL-010 past the 15 minutes: the tab closed, and a new tab more than 15 minutes later. The idle limit of a reload
  // (SEC-260, CONTRIBUTING.md "Reload of the passkey wallet") holds for both factors: the app finds the last activity it
  // wrote older than 15 minutes and removes the kept entry before it asks wallet-api, so the login shows and nothing
  // opens without the passkey. The clock of the new tab is 20 minutes ahead instead of a real wait. wallet-api's own
  // refusal of an idle session (PW-RL-002 for a PRF wallet: no reload secret for the live session; for a password wallet
  // kept unlocked: no seed) runs in passkey-reload.spec.ts. With walletPasskeyOnOpen on, the new tab is an opening at any
  // time, so the same outcome shows whatever the idle limit; only the position off shows the idle limit itself.
  for (const onOpen of ['on', 'off'] as const) {
    for (const kind of ['prf', 'password kept'] as const) {
      test(`${kind}, walletPasskeyOnOpen ${onOpen}: a new tab more than 15 minutes after the last one closed opens nothing without the passkey; the kept entry goes`, async ({
        page,
        context,
      }) => {
        test.setTimeout(300_000);
        await setOnOpen(context, onOpen);
        await idleNewTab(page, context, kind);
      });
    }
  }

  /** The body of the case above. */
  async function idleNewTab(page: Page, context: BrowserContext, kind: 'prf' | 'password kept'): Promise<void> {
    const opened = await openWalletOf(page, kind, `E2E reload idle tab ${kind}`);
    if (!opened) return;
    const { origin } = opened;
    expect(await keptEntry(page)).toBeDefined();
    await page.close();
    await context.clock.install({ time: new Date(Date.now() + 20 * 60 * 1000) });
    const next = await context.newPage();
    await allowHostedNames(next);
    const signIns = countPasskeySignIns(next);
    await next.goto(`${origin}/wallet?lang=en`);
    await expect(next.getByText('Log in with your passkey')).toBeVisible({ timeout: 30_000 });
    await expect(next.getByRole('button', { name: 'Settings' })).toHaveCount(0);
    await expect(next.getByRole('heading', { name: UNLOCK_HEADING })).toHaveCount(0);
    await expect.poll(() => keptEntry(next), { timeout: 30_000 }).toBeUndefined();
    expect(signIns()).toBe(0);
  }

  // PW-RL-011: a DFX logout on another page removes the kept entry and ends its session in wallet-api, also on a page
  // that never opened the wallet. It needs a kept entry and a DFX session in one browser; the wallet's own DFX sign-in
  // was possible only on the loc app in this harness (a hosted build's signer refuses the loc API's login text,
  // DFXswiss/app#2091; the DEV build signs in through api-dev-login once the API image has DFXswiss/backend#6964), so
  // this case runs on the loc pair and follows its positions: the app switch walletReload and the
  // loc wallet-api's sessionReloadSecret, which a PRF wallet needs to be kept. While one is off it proves that the loc
  // pair keeps no entry and ends.
  test('PRF on the loc pair: a DFX logout on another page removes the kept entry and ends its wallet-api session, as the positions of that pair allow (PW-RL-011)', async ({
    page,
  }) => {
    test.setTimeout(300_000);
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
    // The wallet's own DFX sign-in, as a visitor starts it: its Bank purchase page signs in to DFX with the wallet's keys.
    await page.goto(`${PASSKEY_PAGE_ORIGIN}/wallet/buy?lang=en`);
    await expect.poll(() => authToken(page), { timeout: 60_000 }).toBeTruthy();
    // Another page of the app, and Logout of its menu.
    await page.goto(`${PASSKEY_PAGE_ORIGIN}/account?lang=en`);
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

  // A password wallet not kept unlocked runs in both positions of walletPasskeyOnOpen (see the header); a kept one with
  // the switch as the test switch set has it.
  for (const [kind, onOpen] of [
    ['password kept', 'on'],
    ['password not kept', 'on'],
    ['password not kept', 'off'],
  ] as const) {
    test(`${kind}, walletPasskeyOnOpen ${onOpen}: a reload while wallet-api cannot be reached shows ${
      kind === 'password kept' ? 'the kept copy read-only' : 'the login and no copy'
    }, and once it answers the wallet opens`, async ({ page, context }) => {
      test.setTimeout(300_000);
      await setOnOpen(context, onOpen);
      if (!(await openWalletOf(page, kind, `E2E reload outage ${kind} ${onOpen}`))) return;
      const offlineView = switchOn('walletOfflineView');
      // With the switch on, a restore that got no answer and shows no offline view spends the reload proof: its entry
      // goes, and the next load is an opening (CONTRIBUTING.md, "Passkey on every opening").
      const spent = onOpen === 'on' && (kind === 'password not kept' || !offlineView);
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

  // A reload while the browser itself is offline, under the app-shell worker (switch pwaAppShell): the app starts
  // (DFXswiss/app#1995), and the wallet shows what its factor allows. offline-start.spec.ts covers the PRF account. The
  // kept copy does not show yet, for PRF and password alike (DFXswiss/app#2085): "password kept" stays red until then.
  // A password wallet not kept unlocked runs in both positions of walletPasskeyOnOpen (see the header); a kept one with
  // the switch as the test switch set has it.
  for (const [kind, onOpen] of [
    ['password kept', 'on'],
    ['password not kept', 'on'],
    ['password not kept', 'off'],
  ] as const) {
    const outcome = kind === 'password kept' ? OFFLINE_KEPT : onOpen === 'on' ? OFFLINE_NOT_KEPT_ON : OFFLINE_NOT_KEPT;
    test(`${kind}, walletPasskeyOnOpen ${onOpen}: a reload while the browser is offline shows ${outcome}`, async ({
      page,
      context,
    }) => {
      test.setTimeout(300_000);
      await setOnOpen(context, onOpen);
      const opened = await openWalletOf(page, kind, `E2E reload offline ${kind} ${onOpen}`);
      if (!opened) return;
      const { origin } = opened;
      await expect(page.getByRole('button', { name: /^Total balance/ })).toBeVisible({ timeout: 30_000 });
      const shell = switchOn('pwaAppShell');
      const offlineView = switchOn('walletOfflineView');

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
      // With the switch on, the restore of a wallet not kept unlocked got no answer and shows no offline view: it spends
      // the reload proof and its entry goes, offline at the latest once the browser is back online (CONTRIBUTING.md,
      // "Passkey on every opening"). Otherwise the entry stays for the next load.
      const spent = onOpen === 'on' && kind === 'password not kept';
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

  for (const kind of ['prf', 'password kept'] as const) {
    test(`${kind}: a reload while a payment is being entered sends nothing and shows the send page of the open wallet again`, async ({
      page,
    }) => {
      test.setTimeout(300_000);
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
