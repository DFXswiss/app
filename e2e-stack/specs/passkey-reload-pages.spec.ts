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
 * Covered (docs/passkey-wallet-scenarios.md): PW-RL-008 and PW-XI-001 (a reload, and a new load, of /wallet,
 * /wallet/receive, /wallet/receive/address, /wallet/send, /wallet/send/address, /wallet/buy, /wallet/sell and a
 * transaction page keep the open wallet on the same page, without a passkey prompt; PRF and password), PW-RL-004
 * (password kept: no password), PW-RL-005 (password not kept: the password step, then the same page), PW-RL-010 without
 * the 15 minutes (a new tab after the last one closed opens the kept wallet), the second tab (other-tab view), PW-RL-003
 * and PW-RL-006 for a password account (a session wallet-api ended: the login, the entry gone), PW-RL-009 (the idle lock
 * removes the entry: a reload shows the login), a reload with wallet-api unreachable (PRF and password kept: the copy
 * read-only; password not kept: the login, no copy; the wallet opens once wallet-api answers), a reload while the
 * browser is offline under the app-shell worker (password kept: the copy read-only, and back online the wallet opens
 * without a reload; password not kept: the login, no copy; offline-start.spec.ts covers the PRF account), a reload
 * while a payment is being entered (nothing is sent; the open wallet shows the send page again), and twenty reloads of a
 * kept password wallet within the hour (no password step; red until DFXswiss/app#2088 is fixed).
 *
 * Known defects these cases show until they are fixed: DFXswiss/app#2088 (the seed budget of a kept password wallet, see
 * the page groups) and DFXswiss/app#2085 (a reload while the browser is offline shows the login instead of the kept copy,
 * for PRF and password alike; the case "password kept: a reload while the browser is offline" stays red until then).
 *
 * Owns no route: the /wallet routes are claimed by auth.spec.ts (registry/auth-account.ts).
 *
 * What the tests plant: in wallet-api the end of one wallet session (`wallet_session.expires_at`, as after its 12
 * hours), as passkey-reload.spec.ts does; a payment from the funding wallet and the blocks the tests mine.
 *
 * Not covered here:
 * - a reload while wallet-api answers slower than RESTORE_CHECK_MS (PW-RL-007): wallet-link of the harness can only cut
 *   the link, not slow it; the unit tests of passkey-reload.ts and connect-passkey.tsx cover it meanwhile
 *   (DFXswiss/app#2108);
 * - a reload secret wallet-api refuses for a live session while its feature is on (PW-RL-002): passkey-wallet.spec.ts ›
 *   without a reload secret from wallet-api a reload asks for the passkey again;
 * - a DFX logout on another page (PW-RL-011): it needs a kept reload entry and a DFX session in one browser. The STG and
 *   DEV builds cannot sign in to DFX in the harness (their signer refuses the loc API's login text, DFXswiss/app#2091),
 *   and the loc app keeps no entry (its wallet-api refuses the reload secret and has no password wallet); tracked in
 *   DFXswiss/app#2108;
 * - the wallet's own buy and sell pages after the DFX sign-in (walletTradePages on: the form; off: the hand-off to /buy
 *   and /sell), for the same reason (DFXswiss/app#2108); tradePageShows proves the page before the sign-in.
 */

import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import {
  allowHostedNames,
  controlledByWorker,
  ensureLocalBuildPage,
  HOSTED_RESOLVER_ARGS,
  openWalletAt,
} from './fixtures/hosted-wallet';
import {
  backToDesk,
  countPasskeySignIns,
  expectDesk,
  installPrfAuthenticator,
  openReceiveAddress,
  registerWallet,
  reloadUntilShown,
  walletPage,
} from './fixtures/passkey-wallet';
import {
  expectWalletApiRefuses,
  PASSWORD,
  PASSWORD_ENV,
  passwordWalletOn,
  registerPasswordWallet,
  setKeepUnlocked,
  submitPassword,
  switchOn,
  UNLOCK_HEADING,
  walletApiFeatureOn,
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
 * walletTradePages says (CONTRIBUTING.md, `walletTradePages`). Its DFX sign-in is not judged here: the STG and DEV builds
 * cannot sign in to the harness's loc API (passkey-password-functions.spec.ts), so the page stays at its sign-in in
 * either position. While the switch is off the page shows no form either way, and it hands off to the app's /buy or
 * /sell only after that sign-in, which therefore does not come here; the case proves that no form and no trade screen
 * of the wallet's own shows. The pages after the sign-in, in either position, are tracked in DFXswiss/app#2108.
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
 * Every row of the wallet's IndexedDB store (database `dfx-wallet`): its key as text (`<namespace>/<name>`) and its
 * value's fields, with what a structured clone cannot carry out of the page (a `CryptoKey`, bytes) named by its type.
 */
async function walletStore(page: Page): Promise<{ key: string; fields: Record<string, unknown> }[]> {
  return page.evaluate(
    () =>
      new Promise<{ key: string; fields: Record<string, unknown> }[]>((resolve, reject) => {
        const open = indexedDB.open('dfx-wallet');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const names = Array.from(db.objectStoreNames);
          const rows: { key: string; fields: Record<string, unknown> }[] = [];
          if (names.length === 0) return resolve(rows);
          let pending = names.length;
          for (const name of names) {
            const store = db.transaction(name, 'readonly').objectStore(name);
            const request = store.openCursor();
            request.onerror = () => reject(request.error);
            request.onsuccess = () => {
              const cursor = request.result;
              if (!cursor) {
                pending -= 1;
                if (pending === 0) resolve(rows);
                return;
              }
              const raw = cursor.value as unknown;
              const value = ((raw as { value?: unknown })?.value ?? raw) as unknown;
              const fields: Record<string, unknown> = {};
              if (value !== null && typeof value === 'object') {
                for (const [field, item] of Object.entries(value as Record<string, unknown>)) {
                  fields[field] =
                    item instanceof CryptoKey
                      ? 'CryptoKey'
                      : item instanceof ArrayBuffer || ArrayBuffer.isView(item)
                        ? 'bytes'
                        : item !== null && typeof item === 'object'
                          ? 'object'
                          : item;
                }
              }
              const key = Array.isArray(cursor.key) ? cursor.key.join('/') : String(cursor.key);
              rows.push({ key, fields });
              cursor.continue();
            };
          }
        };
      }),
  );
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

  // The pages in two groups, each on a wallet of its own: a kept password wallet reads its seed twice per load, and
  // wallet-api's documented budget answers at most 30 seed reads of an account per hour, so the 15th load within the hour
  // shows the password step (DFXswiss/app#2088). Each group stays below that, so that these cases show the reload of
  // each page; the case after them asserts the intended behaviour and stays red until #2088 is fixed.
  for (const kind of ['prf', 'password kept'] as const) {
    for (const group of [0, 1] as const) {
      const pages = group === 0 ? PAGES.slice(0, 4) : PAGES.slice(4);
      test(`${kind}: a load and a reload of ${pages.map((item) => item.path).join(', ')}${
        group === 1 ? ' and a transaction page' : ''
      } keep the open wallet on that page, without a passkey prompt`, async ({ page }) => {
        test.setTimeout(600_000);
        const opened = await openWalletOf(page, kind, `E2E reload pages ${kind} ${group}`);
        if (!opened) return;
        const { origin, address } = opened;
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
        const signIns = countPasskeySignIns(page);
        for (const { path, shows } of visits) {
          await page.goto(`${origin}${path}`);
          await expectOpenOn(page, path, shows);
          await page.reload();
          await expectOpenOn(page, path, shows);
        }
        expect(signIns()).toBe(0);
        // The receive address after all of it is the wallet's own: the keys came back with the restore.
        await page.goto(`${origin}/wallet`);
        await expectDesk(page);
        expect(await openReceiveAddress(page)).toBe(shownAddress);
      });
    }
  }

  // The intended behaviour behind the groups above (CONTRIBUTING.md, "Reload of the passkey wallet" and "Password wallets
  // are equal to PRF wallets"): a reload of a kept password wallet opens it without the password while its session is
  // valid, however often it reloads, as a PRF wallet does. Red until DFXswiss/app#2088 is fixed: today wallet-api's seed
  // budget answers 429 around the 15th load, and the password step shows.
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
    const { origin, address } = opened;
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
    await submitPassword(page, PASSWORD);
    await expectOpenOn(page, '/wallet/send', PAGES[3].shows);
    await page.goto(`${origin}/wallet`);
    await expectDesk(page);
    expect(await openReceiveAddress(page)).toBe(address);
  });

  for (const kind of ['prf', 'password kept', 'password not kept'] as const) {
    test(`${kind}: a new tab after the last one closed opens the kept wallet; a second tab while it is open shows the other-tab view`, async ({
      page,
      context,
    }) => {
      test.setTimeout(300_000);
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
      await page.clock.install();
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

  for (const kind of ['password kept', 'password not kept'] as const) {
    test(`${kind}: a reload while wallet-api cannot be reached shows ${
      kind === 'password kept' ? 'the kept copy read-only' : 'the login and no copy'
    }, and once it answers the wallet opens`, async ({ page }) => {
      test.setTimeout(300_000);
      if (!(await openWalletOf(page, kind, `E2E reload outage ${kind}`))) return;
      const offlineView = switchOn('walletOfflineView');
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
        // The entry stays for the next load.
        expect(await keptEntry(page)).toBeDefined();
      } finally {
        await setWalletApiReachable(true, ENV);
      }
      await page.reload();
      if (kind === 'password not kept') {
        await expect(page.getByRole('heading', { name: UNLOCK_HEADING })).toBeVisible({ timeout: 30_000 });
        await submitPassword(page, PASSWORD);
      }
      await expectDesk(page);
      await expect(page.getByTestId('passkey-offline')).toHaveCount(0);
    });
  }

  // A reload while the browser itself is offline, under the app-shell worker (switch pwaAppShell): the app starts
  // (DFXswiss/app#1995), and the wallet shows what its factor allows. offline-start.spec.ts covers the PRF account. The
  // kept copy does not show yet, for PRF and password alike (DFXswiss/app#2085): "password kept" stays red until then.
  for (const kind of ['password kept', 'password not kept'] as const) {
    test(`${kind}: a reload while the browser is offline shows ${
      kind === 'password kept'
        ? 'the kept copy read-only, and back online the wallet opens without a reload'
        : 'the login and no copy, and back online the password opens the wallet'
    }`, async ({ page, context }) => {
      test.setTimeout(300_000);
      const opened = await openWalletOf(page, kind, `E2E reload offline ${kind}`);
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
      expect(await keptEntry(page)).toBeDefined();

      await context.setOffline(false);
      if (kind === 'password kept') {
        // Back online without a reload: the restore runs again and the wallet opens from wallet-api.
        await expect(notice).toHaveCount(0, { timeout: 60_000 });
      } else {
        // Nothing of the device unlock was kept: the reload asks for the password again.
        await page.reload();
        await expect(page.getByRole('heading', { name: UNLOCK_HEADING })).toBeVisible({ timeout: 30_000 });
        await setKeepUnlocked(page, false);
        await submitPassword(page, PASSWORD);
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
