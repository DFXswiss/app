/**
 * The offline view of a password wallet (switches `walletOfflineView`, `walletReload` and `passwordWallet`, their values
 * in `src/config/features/`; scenario ID PW-OF-007 of the passkey wallet catalogue, #1964; CONTRIBUTING.md, "Password
 * wallets are equal to PRF wallets"): a password wallet keeps and shows its display copy like a PRF wallet while "Keep
 * the wallet unlocked on this device" is kept; without it nothing is written to the device and no copy shows after a
 * reload, while the open wallet still shows its last state from memory when the browser goes offline.
 *
 * The device is the Chromium virtual authenticator without PRF (fixtures/passkey-wallet.ts, `prf: false`), so the app
 * opens the wallet as a password account. The cases run on the DEV build of the app (test.json) on
 * http://localhost:3003 against wallet-api behind front-api-dev (compose.yml, "The hosted relying parties"), because
 * they need wallet-api's feature `passwordWallet` (its value is in wallet-api's configuration). The reload entry of a
 * password wallet keeps nothing of the seed and needs no reload secret (passkey-reload.ts), so wallet-api's
 * `sessionReloadSecret` does not decide these cases.
 *
 * Covered:
 * - kept: the copy lies beside the reload entry; a reload while wallet-api cannot be reached shows it read-only; once
 *   wallet-api answers a reload opens the wallet without the password; Sign out removes the copy;
 * - not kept: no copy is written, also after Reload data; offline (the browser) the open wallet shows its last state
 *   from memory; a reload while wallet-api cannot be reached shows no copy; once it answers a reload asks for the
 *   password, and the password opens the wallet.
 *
 * Both cases follow the password wallet on both sides (the app switch and wallet-api's feature `passwordWallet`,
 * passwordWalletOn of fixtures/password-wallet.ts) and the switches `walletOfflineView` and `walletReload` of the switch
 * set the harness builds with (fixtures/switch-positions.ts): while one is off they prove that a passkey without PRF
 * holds no wallet, that no offline view shows, or that nothing is kept for a reload and a reload asks for the passkey
 * without a password step.
 *
 * Owns no route: the /wallet routes are claimed by auth.spec.ts (registry/auth-account.ts).
 *
 * What the tests plant: the outage of front-api-dev's link to its wallet-api (fixtures/wallet-api.ts). Outcomes are
 * checked on the screen first, then in the browser's storage (fixtures/wallet-device.ts).
 */

import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { allowHostedNames, ensureLocalBuildPage, HOSTED_RESOLVER_ARGS, openWalletAt } from './fixtures/hosted-wallet';
import {
  expectDesk,
  installPrfAuthenticator,
  openSettingsGroup,
  registerPasswordWallet,
} from './fixtures/passkey-wallet';
import { passwordWalletOn } from './fixtures/password-wallet';
import { expectNoOfflineView, followAppSwitch } from './fixtures/switch-positions';
import { keptDisplayCopy, keptReloadEntry, reloadMarker } from './fixtures/wallet-device';
import { setWalletApiReachable } from './fixtures/wallet-api';

// The DEV build calls dev.api.dfx.swiss, which only this browser resolves, to tls-edge.
test.use({ launchOptions: { args: [...HOSTED_RESOLVER_ARGS] } });

const ENV = 'dev';
const PASSWORD = 'correct horse battery offline';
const OFFLINE_LINE = /^Last synchronized on .+/;

/**
 * Registers a new password wallet on the DEV build, keeping it unlocked on this device or not. Follows the password
 * wallet on both sides first (passwordWalletOn of fixtures/password-wallet.ts: the app switch `passwordWallet` and
 * wallet-api's feature of the same name): while one is off, that helper proves on the page that a passkey without PRF
 * holds no wallet, and this returns false.
 */
async function passwordWallet(page: Page, name: string, keepUnlocked: boolean): Promise<boolean> {
  if (!(await passwordWalletOn(page, name))) return false;
  await allowHostedNames(page);
  await installPrfAuthenticator(page, { prf: false });
  const origin = await ensureLocalBuildPage(ENV);
  await openWalletAt(page, origin);
  await registerPasswordWallet(page, name, PASSWORD, keepUnlocked);
  return true;
}

/** Settings › Help › Reload data, and waits until the desk loaded from wallet-api again. */
async function reloadData(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Settings' }).click();
  await openSettingsGroup(page, 'Help');
  await page.getByRole('button', { name: 'Reload data' }).click();
  await expect(page.getByText('Data reloaded.')).toBeVisible({ timeout: 30_000 });
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Reload data' })).toHaveCount(0);
}

test.describe('Offline view of a password wallet', () => {
  test.beforeEach(async () => {
    await setWalletApiReachable(true, ENV);
  });

  test.afterEach(async ({ context }) => {
    await context.setOffline(false);
    await setWalletApiReachable(true, ENV);
  });

  test('kept unlocked on this device: the copy is kept, a reload while wallet-api cannot be reached shows it read-only', async ({
    page,
  }) => {
    test.setTimeout(300_000);
    const reload = followAppSwitch('walletReload');
    const offline = followAppSwitch('walletOfflineView');
    if (!(await passwordWallet(page, 'E2E offline password kept', true))) return;
    if (!offline) return expectNoOfflineView(page, () => keptDisplayCopy(page));
    // Switch walletReload off: nothing is kept for a reload (no reload entry, no marker, no copy), and a
    // reload asks for the passkey without a password step.
    if (!reload) {
      expect(await keptReloadEntry(page)).toBeUndefined();
      expect(await reloadMarker(page)).toBeNull();
      expect(await keptDisplayCopy(page)).toBeUndefined();
      await page.reload();
      await expect(page.getByText('Log in with your passkey')).toBeVisible({ timeout: 60_000 });
      await expect(page.getByRole('heading', { name: 'Unlock your wallet' })).toHaveCount(0);
      await expect(page.getByTestId('passkey-offline')).toHaveCount(0);
      expect(await keptReloadEntry(page)).toBeUndefined();
      expect(await reloadMarker(page)).toBeNull();
      return;
    }
    await expect.poll(async () => (await keptDisplayCopy(page)) !== undefined, { timeout: 30_000 }).toBe(true);
    const copy = (await keptDisplayCopy(page))!;
    expect(copy.keys).toEqual(expect.arrayContaining(['accountId', 'currency', 'network', 'syncedAt', 'v']));
    expect(copy.text).not.toContain(PASSWORD);

    await setWalletApiReachable(false, ENV);
    await page.reload();
    const notice = page.getByTestId('passkey-offline');
    await expect(notice).toBeVisible({ timeout: 60_000 });
    await expect(notice.getByText(OFFLINE_LINE)).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Unlock your wallet' })).toHaveCount(0);
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    expect(new URL(page.url()).pathname).toBe('/wallet');
    await expect(notice).toBeFocused();

    // wallet-api answers again: the device unlock opens the wallet without the password.
    await setWalletApiReachable(true, ENV);
    await page.reload();
    await expectDesk(page);
    await expect(notice).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'Unlock your wallet' })).toHaveCount(0);

    // Sign out removes the copy.
    await page.getByRole('button', { name: 'Settings' }).click();
    await page.getByRole('button', { name: 'Sign out' }).click();
    await expect(page.getByText('You signed out of your wallet.', { exact: true })).toBeVisible({ timeout: 30_000 });
    await expect.poll(async () => (await keptDisplayCopy(page)) === undefined, { timeout: 30_000 }).toBe(true);
  });

  test('not kept on this device: no copy is written, the open wallet shows its last state offline, a reload shows none', async ({
    page,
    context,
  }) => {
    test.setTimeout(300_000);
    const offline = followAppSwitch('walletOfflineView');
    if (!(await passwordWallet(page, 'E2E offline password not kept', false))) return;
    if (!offline) return expectNoOfflineView(page, () => keptDisplayCopy(page));
    await reloadData(page);
    expect(await keptDisplayCopy(page)).toBeUndefined();

    // The open wallet keeps its last state in memory: offline it shows read-only.
    await context.setOffline(true);
    const notice = page.getByTestId('passkey-offline');
    await expect(notice).toBeVisible({ timeout: 30_000 });
    await expect(notice.getByText(OFFLINE_LINE)).toBeVisible();
    expect(await keptDisplayCopy(page)).toBeUndefined();
    await context.setOffline(false);
    await expect(notice).toHaveCount(0, { timeout: 30_000 });
    await expectDesk(page);
    expect(await keptDisplayCopy(page)).toBeUndefined();

    // A reload while wallet-api cannot be reached has no copy to show.
    await setWalletApiReachable(false, ENV);
    await page.reload();
    await expect(
      page.getByText('Log in with your passkey').or(page.getByRole('heading', { name: 'Unlock your wallet' })),
    ).toBeVisible({ timeout: 60_000 });
    await expect(notice).toHaveCount(0);
    await expect(page.getByText(OFFLINE_LINE)).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Settings' })).toHaveCount(0);

    // wallet-api answers again. Only a build that restores the session of a reload (switch walletReload) gets back to
    // this wallet without the passkey; it asks for the password, which opens the wallet.
    await setWalletApiReachable(true, ENV);
    await page.reload();
    if (!followAppSwitch('walletReload')) {
      // Switch walletReload off: nothing is kept for a reload (no reload entry, no marker) and nothing of the session is
      // restored, the reload asks for the passkey and shows no password step.
      await expect(page.getByText('Log in with your passkey')).toBeVisible({ timeout: 60_000 });
      await expect(page.getByRole('heading', { name: 'Unlock your wallet' })).toHaveCount(0);
      await expect(page.getByRole('button', { name: 'Settings' })).toHaveCount(0);
      expect(await keptReloadEntry(page)).toBeUndefined();
      expect(await reloadMarker(page)).toBeNull();
      return;
    }
    await expect(page.getByRole('heading', { name: 'Unlock your wallet' })).toBeVisible({ timeout: 60_000 });
    await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
    // The unlock step offers "Keep the wallet unlocked on this device" again, ticked; this visitor still does not keep it.
    await page.getByRole('checkbox').uncheck();
    await page.getByRole('button', { name: 'Unlock' }).click();
    await expectDesk(page);
    await expect(notice).toHaveCount(0);
    expect(await keptDisplayCopy(page)).toBeUndefined();
  });
});
