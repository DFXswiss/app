/**
 * "Open your wallet outside DFX" (measure M-04, switch `walletExit`, its value in `src/config/features/`; scenario IDs
 * PW-EX-002, PW-EX-003 and PW-EX-004 of the passkey wallet catalogue, #1964). passkey-wallet.spec.ts opens the data of
 * the sheet of a PRF wallet as a watch-only wallet in Bitcoin Core (PW-EX-001); this file covers the guide link,
 * closing the sheet and the sheet of a password wallet.
 *
 * Covered:
 * - PW-EX-002: the guide link opens the exit guide on docs.dfx.swiss in a new tab without access to the wallet's tab
 *   (no opener), and the sheet stays open in the wallet's tab;
 * - PW-EX-003: on a phone (390 pixels) and a desktop (1280 pixels) the sheet closes with Escape, with its one Close
 *   button at the top left and with a tap on the shade beside it, and the wallet stays open;
 * - PW-EX-004 (its only case): a password wallet (a passkey without PRF) shows the same data as a PRF wallet: its
 *   first address is the receive address and the address wallet-api registered, and Bitcoin Core opens the same wallet
 *   watch-only from the descriptor. It runs on the build and wallet-api pair of the password wallet, featureLocPair() of
 *   the switch set of the run (fixtures/password-wallet.ts, PASSWORD_ENV: the isolated loc build on DEV's profile on http://localhost:3005 against wallet-api-locdev behind
 *   front-api-locdev for the set test, the one on STG's profile on http://localhost:3006 against wallet-api-locstg
 *   behind front-api-locstg for the set prd; compose.yml, "The isolated loc build on DEV's wallet-api profile"); every wallet-api of the harness reads the same regtest
 *   chain.
 *
 * Every case follows the switch `walletExit` in the switch set of the run (followSwitch of fixtures/feature-switches.ts),
 * and the password case first the password wallet on both sides (the app switch and wallet-api's feature
 * `passwordWallet`, passwordWalletOn of fixtures/password-wallet.ts): while one is off it proves that the settings offer
 * no way to the sheet, or that a passkey without PRF holds no wallet; it never skips.
 *
 * Owns no route: the /wallet routes are claimed by auth.spec.ts (registry/auth-account.ts).
 *
 * What the tests plant: the exit guide's page on docs.dfx.swiss, answered in the browser context with a page of the
 * test (the harness has no route to the internet); the payment from the funding wallet of the regtest chain to the
 * first address of the sheet (fixtures/regtest.ts), and a watch-only wallet in Bitcoin Core, unloaded afterwards.
 */

import type { Locator, Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { extendedKeyBody } from './fixtures/bip84';
import { allowHostedNames, ensureLocalBuildPage, HOSTED_RESOLVER_ARGS, openWalletAt } from './fixtures/hosted-wallet';
import {
  backToDesk,
  expectDesk,
  expectNoSettingsEntry,
  installPrfAuthenticator,
  openReceiveAddress,
  openSettingsGroup,
  openWallet,
  registerPasswordWallet,
  registerWallet,
} from './fixtures/passkey-wallet';
import { bitcoinRpc, mineBlocks, payTo } from './fixtures/regtest';
import { followSwitch } from './fixtures/feature-switches';
import { PASSWORD_ENV, passwordWalletOn } from './fixtures/password-wallet';
import {
  registeredAddresses,
  setPriceMockMode,
  setWalletApiReachable,
  waitFor,
  walletAccountOfCredential,
} from './fixtures/wallet-api';

// The password case runs on the isolated loc build of the pair, which calls its local API; the browser still resolves the
// hosted names.
test.use({ launchOptions: { args: [...HOSTED_RESOLVER_ARGS] } });

const SHEET = 'Open your wallet outside DFX';
const GUIDE = 'https://docs.dfx.swiss/en/wallet-exit.html';

/**
 * Settings › Export › Open your wallet outside DFX; returns the sheet. Export starts closed on every opening of the
 * sheet, whatever the position of the switch `walletSettingsGroups` (openSettingsGroup opens it).
 */
async function openExitSheet(page: Page): Promise<Locator> {
  await page.getByRole('button', { name: 'Settings' }).click();
  await openSettingsGroup(page, 'Export');
  await page.getByRole('button', { name: new RegExp(SHEET) }).click();
  const sheet = page.getByRole('dialog', { name: SHEET });
  await expect(sheet).toBeVisible();
  return sheet;
}

/**
 * The switch `walletExit` off: Settings, every group open (expectNoSettingsEntry of fixtures/passkey-wallet.ts), shows
 * the other entries of Export (Export recovery phrase) but not the row "Open your wallet outside DFX" (CONTRIBUTING.md,
 * "The DFX feature configuration model", the bullet `walletExit`; passkey-settings-sheet.tsx), and the wallet stays open.
 */
async function expectNoExit(page: Page): Promise<void> {
  await expectNoSettingsEntry(page, [new RegExp(SHEET)]);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expectDesk(page);
}

/** The sheet is gone, no other sheet opened in its place, and the wallet is still open. */
async function expectClosed(page: Page, sheet: Locator): Promise<void> {
  await expect(sheet).toBeHidden();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expectDesk(page);
}

test.describe('Passkey wallet: Open your wallet outside DFX (M-04)', () => {
  test.beforeEach(async () => {
    await setWalletApiReachable(true);
    await setWalletApiReachable(true, PASSWORD_ENV);
    await setPriceMockMode('ok');
  });

  test('the guide link opens the exit guide on docs.dfx.swiss in a new tab without access to the wallet', async ({
    page,
    context,
  }) => {
    test.setTimeout(180_000);
    // The guide's page, answered in this browser: the harness has no route to docs.dfx.swiss.
    await context.route(GUIDE, (route) =>
      route.fulfill({ status: 200, contentType: 'text/html', body: '<title>Wallet exit guide</title><h1>Guide</h1>' }),
    );
    await installPrfAuthenticator(page);
    await openWallet(page);
    await registerWallet(page, 'E2E exit guide wallet');
    if (!followSwitch('walletExit')) return expectNoExit(page);
    const sheet = await openExitSheet(page);
    const link = sheet.getByRole('link', { name: 'Read the step-by-step guide' });
    await expect(link).toHaveAttribute('href', GUIDE);

    const opened = context.waitForEvent('page');
    await link.click();
    const guide = await opened;
    await guide.waitForLoadState();
    expect(guide.url()).toBe(GUIDE);
    await expect(guide.getByRole('heading', { name: 'Guide' })).toBeVisible();
    // The guide's tab cannot reach the wallet's tab.
    expect(await guide.evaluate(() => window.opener)).toBeNull();
    await guide.close();

    // The wallet's tab keeps the sheet open.
    expect(new URL(page.url()).pathname).toBe('/wallet');
    await expect(sheet).toBeVisible();
  });

  for (const [device, viewport] of [
    ['a phone', { width: 390, height: 844 }],
    ['a desktop', { width: 1280, height: 800 }],
  ] as const) {
    test(`on ${device} the sheet closes with Escape, its Close at the top and a tap beside it, and the wallet stays open`, async ({
      page,
    }) => {
      test.setTimeout(180_000);
      await page.setViewportSize(viewport);
      await installPrfAuthenticator(page);
      await openWallet(page);
      await registerWallet(page, `E2E exit close wallet ${viewport.width}`);
      if (!followSwitch('walletExit')) return expectNoExit(page);

      let sheet = await openExitSheet(page);
      await page.keyboard.press('Escape');
      await expectClosed(page, sheet);

      sheet = await openExitSheet(page);
      // The one Close of the sheet is at the top left (navigation rule: no close-only button at the bottom).
      const close = sheet.getByRole('button', { name: 'Close', exact: true });
      await expect(close).toHaveCount(1);
      const [closeBox, sheetBox] = [await close.boundingBox(), await sheet.boundingBox()];
      expect(closeBox!.y - sheetBox!.y).toBeLessThan(80);
      expect(closeBox!.x - sheetBox!.x).toBeLessThan(80);
      await close.click();
      await expectClosed(page, sheet);

      sheet = await openExitSheet(page);
      // A tap on the shade beside the sheet (the top left corner of the page is always outside it).
      await page.mouse.click(4, 4);
      await expectClosed(page, sheet);
      expect(new URL(page.url()).pathname).toBe('/wallet');
    });
  }

  test('a password wallet shows the same data, and Bitcoin Core opens the same wallet watch-only from it', async ({
    page,
  }) => {
    test.setTimeout(300_000);
    // The password wallet on both sides (the app switch and wallet-api's feature passwordWallet): while one is off,
    // passwordWalletOn proves that a passkey without PRF holds no wallet, and the case ends there.
    if (!(await passwordWalletOn(page, 'E2E exit password wallet'))) return;
    const exit = followSwitch('walletExit');
    await allowHostedNames(page);
    const device = await installPrfAuthenticator(page, { prf: false });
    const origin = await ensureLocalBuildPage(PASSWORD_ENV);
    await openWalletAt(page, origin);
    await registerPasswordWallet(page, 'E2E exit password wallet', 'correct horse battery exit');
    if (!exit) return expectNoExit(page);
    const credentialId = await device.onlyCredentialId();
    const account = await waitFor(
      `wallet-api ${PASSWORD_ENV} to store the passkey`,
      () => walletAccountOfCredential(credentialId, PASSWORD_ENV),
      (row) => row !== undefined,
    );
    const receiveAddress = await openReceiveAddress(page);
    await backToDesk(page, 'Receive');

    const sheet = await openExitSheet(page);
    await expect(sheet.getByRole('link', { name: 'Read the step-by-step guide' })).toHaveAttribute('href', GUIDE);
    const restore = sheet.getByTestId('passkey-exit-restore');
    await expect(restore).toContainText('Native SegWit (BIP84)');
    await expect(restore).toContainText("m/84'/1'/0'");
    const shown = async (testId: string) => ((await sheet.getByTestId(testId).innerText()) ?? '').replace(/\s+/g, '');
    const firstAddress = await shown('passkey-exit-address');
    const multipath = await shown('passkey-exit-multipath');
    const accountKey = await shown('passkey-exit-xpub');
    const segwitKey = await shown('passkey-exit-zpub');

    // The first address is the receive address of the desk and the address its wallet-api registered.
    expect(firstAddress).toBe(receiveAddress);
    expect((await registeredAddresses(account!.wallet_account_id, PASSWORD_ENV)).bitcoin).toBe(firstAddress);
    expect(accountKey).toMatch(/^tpub/);
    expect(segwitKey).toMatch(/^vpub/);
    expect(extendedKeyBody(segwitKey)).toBe(extendedKeyBody(accountKey));
    expect(multipath).toMatch(new RegExp(`^wpkh\\(\\[[0-9a-f]{8}/84h/1h/0h\\]${accountKey}/<0;1>/\\*\\)#[a-z0-9]{8}$`));

    // Bitcoin Core derives the same first address from the descriptor, and a watch-only wallet with it sees a payment
    // to the DFX wallet and holds no key to spend it.
    const info = await bitcoinRpc<{ isrange: boolean; hasprivatekeys: boolean }>('getdescriptorinfo', [multipath]);
    expect(info).toMatchObject({ isrange: true, hasprivatekeys: false });
    const [receiveChain] = await bitcoinRpc<string[][]>('deriveaddresses', [multipath, [0, 0]]);
    expect(receiveChain[0]).toBe(firstAddress);
    const watchName = `e2e-watch-password-${Date.now()}`;
    await bitcoinRpc('createwallet', [watchName, true, true, '', false, true]);
    try {
      const imported = await bitcoinRpc<{ success: boolean }[]>(
        'importdescriptors',
        [[{ desc: multipath, timestamp: 'now', active: false, range: [0, 20] }]],
        watchName,
      );
      expect(imported.every((result) => result.success)).toBe(true);
      await payTo(firstAddress, 25_000);
      await mineBlocks(1);
      await expect
        .poll(
          async () => (await bitcoinRpc<{ mine: { trusted: number } }>('getbalances', [], watchName)).mine.trusted,
          { timeout: 60_000 },
        )
        .toBe(0.00025);
      const watchInfo = await bitcoinRpc<{ private_keys_enabled: boolean }>('getwalletinfo', [], watchName);
      expect(watchInfo.private_keys_enabled).toBe(false);
    } finally {
      await bitcoinRpc('unloadwallet', [watchName]);
    }
  });
});
