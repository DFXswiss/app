/**
 * The helpers that passkey-reload-pages.spec.ts and passkey-load-reload-pages.spec.ts share: the wallet of a case on the
 * build of the password pair (openWalletOf), the wallet pages a load can land on (PAGES), what an open wallet on a page
 * looks like (expectOpenOn), the kept reload entry (keptEntry), a transaction page (transactionPage), and a load of a
 * page as the switch `walletPasskeyOnOpen` in the run of the case says (loadOpen; the run is followed and recorded by
 * the case, followPasskeyOnOpen of fixtures/feature-switches.ts). The header of passkey-reload-pages.spec.ts describes
 * the switches, the builds and what the cases plant; the cases of a load and a reload of each page run in
 * passkey-load-reload-pages.spec.ts, a file of their own so that the two files can fall into different shards of the
 * full-stack run.
 */

import { expect, type BrowserContext, type Page, type TestInfo } from '@playwright/test';
import { allowHostedNames, ensureLocalBuildPage, openWalletAt } from './hosted-wallet';
import { expectAsksForPasskey, PASSWORD_KEPT, PRF, signInWithPasskey } from './passkey-open';
import {
  backToDesk,
  countPasskeySignIns,
  expectDesk,
  installPrfAuthenticator,
  bitcoinReceiveAddress,
  openReceiveAddress,
  registerWallet,
  reloadUntilShown,
  walletPage,
} from './passkey-wallet';
import {
  expectWalletApiRefuses,
  PASSWORD_ENV,
  passwordWalletOn,
  registerPasswordWallet,
  switchOn,
  UNLOCK_HEADING,
  walletApiFeatureOn,
} from './password-wallet';
import { blockCount, mineBlocks, payTo } from './regtest';
import { isOnPath } from './url-path';
import { waitFor, waitForChainTip, walletAccountOfCredential } from './wallet-api';

export const ENV = PASSWORD_ENV;

export type Kind = 'prf' | 'password kept' | 'password not kept';

/**
 * A new wallet of `kind` on the build of the password pair, open on the desk: its origin, account and receive address,
 * once the switches of the reload are followed. A password account follows the password wallet on both sides first
 * (passwordWalletOn). The reload follows the app switch walletReload and, for a PRF wallet, wallet-api's
 * sessionReloadSecret: while one is off, the wallet opens, the proof that a reload keeps nothing runs (no kept entry and
 * no marker while walletReload is off, wallet-api's refusal of the reload secret while sessionReloadSecret is off, and a
 * reload that shows the login) and the result is undefined, so the case ends there.
 */
export async function openWalletOf(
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
export const PAGES: { path: string; shows: (page: Page) => Promise<void> }[] = [
  { path: '/wallet', shows: (page) => expectDesk(page) },
  {
    path: '/wallet/receive',
    shows: async (page) => {
      await expect(await bitcoinReceiveAddress(walletPage(page, 'Receive'))).toBeVisible({ timeout: 30_000 });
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
export async function expectOpenOn(page: Page, path: string, shows: (page: Page) => Promise<void>): Promise<void> {
  await expect(page).toHaveURL((url) => isOnPath(url, path), { timeout: 30_000 });
  await shows(page);
  await expect(page.getByText('Log in with your passkey')).toHaveCount(0);
  await expect(page.getByRole('heading', { name: UNLOCK_HEADING })).toHaveCount(0);
  // Still on that page once it shows: the open wallet did not move to another page.
  expect(new URL(page.url()).pathname).toBe(path);
}

/**
 * A load of `path` in the open tab (page.goto, no reload) of a PRF or a kept password wallet, as the switch
 * walletPasskeyOnOpen in the run of the case says (`opening`, followed by the case): while it is on the load is an
 * opening (CONTRIBUTING.md, "Passkey on every opening"; passkey-opening.ts counts only a reload of the tab that held the
 * wallet), so the passkey sign-in shows and nothing opens before it, the kept entry goes and its session ends
 * (expectAsksForPasskey, run forward with the page clock the case installed), and the passkey ceremony opens the wallet
 * on that page without the password (signInWithPasskey, one ceremony). The sign-in stores the kept entry of its new
 * session only after the desk shows (keepTask of passkey-reload.ts), so the load waits for it, as openNewWallet of
 * fixtures/passkey-open.ts does: these cases are about the reload of each page, and a reload right after a sign-in stays
 * the subject of the unchanged cases of passkey-reload.spec.ts and of DFXswiss/app#2154. While the switch is off the
 * kept wallet opens on that page without a passkey prompt, as before the switch. The case counts its passkey sign-ins
 * itself.
 */
export async function loadOpen(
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
  await expect.poll(() => keptEntry(page), { timeout: 30_000 }).toBeDefined();
}

/** The reload entry the browser keeps (a value with a session token in the wallet's IndexedDB), or undefined. */
export async function keptEntry(page: Page): Promise<string | undefined> {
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

/** After a case that did not end as expected: the text of every page of its browser in the log, as the pages showed it. */
export async function logPagesAfterFailure(context: BrowserContext, testInfo: TestInfo): Promise<void> {
  if (testInfo.status === testInfo.expectedStatus) return;
  for (const [index, open] of context.pages().entries()) {
    const text = await open
      .locator('body')
      .innerText()
      .catch(() => '(closed)');
    console.log(`--- page ${index} ${open.url()}\n${text.slice(0, 1500)}`);
  }
}

/** A payment to the wallet, mined; the history row is opened and the transaction page's path returned. */
export async function transactionPage(page: Page, address: string): Promise<string> {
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
