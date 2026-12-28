/**
 * The settings of the run's open DFX Web Wallet (fixture `runWallet`, fixtures/environment.ts), against the
 * environment's own services: the sheet with its groups, the display currency, Expert mode, the glass effect, and the
 * entries of Help - Reload data, the passkey status and a diagnostic.
 *
 * What the tests store, each restored where it is a setting (owner order of 2026-12-28, dev only; docs/test-environments.md,
 * "The DFX Web Wallet on dev"):
 * - the display currency: another currency, then the one before (POST /v1/wallet/settings, twice), each save waited for
 *   so the one before is the stored one at the end;
 * - Expert mode: on, then off again (POST /v1/wallet/settings, twice; each choice shows only once wallet-api stored it).
 *   Where wallet-api cannot store it (the line "Expert mode cannot be saved for this wallet yet") the test is skipped
 *   with that reason, read from the screen;
 * - a diagnostic of the device's passkey support (POST /v1/wallet/diagnostics), one row at wallet-api per run, for the
 *   run's own wallet.
 * The glass effect is a choice of this browser only (local storage): off and on again.
 *
 * Not covered: the language (with the wallet signed in to DFX the choice is stored on the DFX account with PUT /v2/user,
 * the route that also changes mail and phone, which no list takes), the choice of Testnet in Expert mode (it opens the
 * wallet's account on another network), Use another passkey (it ends the wallet in this browser; the sign-out of
 * wallet-unlock.spec.ts covers the same way back in), and Change password (only a password wallet has it; the run's
 * wallet is a PRF wallet).
 *
 * A shared test (docs/test-environments.md, "Shared and ci-only spec files"); its line of
 * e2e-stack/test-environments.json says where it runs. Owns no route. What the tests plant: nothing.
 */

import type { Locator, Page } from '@playwright/test';
import { expect, featureSwitch, test } from '../fixtures/environment';

/** Opens Settings from the desk; returns the sheet. */
async function openSettings(page: Page): Promise<Locator> {
  await page.getByRole('button', { name: 'Settings' }).click();
  const sheet = page.getByRole('dialog', { name: 'Settings' });
  await expect(sheet).toBeVisible({ timeout: 30_000 });
  return sheet;
}

/** Opens a group of the sheet that opens in place; an open group (switch walletSettingsGroups off) stays as it is. */
async function openGroup(sheet: Locator, group: 'Export' | 'Help' | 'Danger zone'): Promise<void> {
  const toggle = sheet.getByRole('button', { name: group, exact: true });
  if ((await toggle.count()) === 0) return;
  if ((await toggle.getAttribute('aria-expanded')) !== 'true') await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
}

/** Closes the sheet with Escape, the way back of a sheet: the desk again. */
async function closeSettings(page: Page, sheet: Locator): Promise<void> {
  await page.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Settings' })).toBeVisible();
}

/** Waits for the answer to the next save of the wallet's settings; a wallet-api without the route answers none. */
function settingsSaved(page: Page): Promise<unknown> {
  return page
    .waitForResponse(
      (response) =>
        response.request().method() === 'POST' && new URL(response.url()).pathname.endsWith('/v1/wallet/settings'),
      { timeout: 15_000 },
    )
    .catch(() => undefined);
}

test.describe('DFX Web Wallet: settings', () => {
  test(
    'Settings open with their groups, Export opens in place, and Escape closes them',
    {
      annotation: [
        { type: 'topic-group', description: 'Wallet / Settings' },
        { type: 'topic-label', description: 'Settings open with their groups' },
      ],
    },
    async ({ runWallet }) => {
      const { page } = runWallet;
      const sheet = await openSettings(page);
      await expect(sheet.getByText('Passkey on this device')).toBeVisible();
      await expect(sheet.getByText('Unlocked', { exact: true })).toBeVisible();
      await expect(sheet.getByRole('heading', { name: 'Display' })).toBeVisible();
      await expect(sheet.getByRole('group', { name: 'Currency' })).toBeVisible();
      // Export and the danger zone start closed on every opening.
      const exportGroup = sheet.getByRole('button', { name: 'Export', exact: true });
      await expect(exportGroup).toHaveAttribute('aria-expanded', 'false');
      await expect(sheet.getByRole('button', { name: 'Danger zone', exact: true })).toHaveAttribute(
        'aria-expanded',
        'false',
      );
      await expect(sheet.getByRole('button', { name: 'Export recovery phrase' })).toHaveCount(0);
      await exportGroup.click();
      await expect(sheet.getByRole('button', { name: 'Export recovery phrase' })).toBeVisible();
      await expect(sheet.getByRole('button', { name: 'Sign out' })).toBeVisible();
      await closeSettings(page, sheet);
    },
  );

  test(
    'the display currency changes to another one and back, each stored by wallet-api',
    {
      annotation: [
        { type: 'topic-group', description: 'Wallet / Settings' },
        { type: 'topic-label', description: 'Display currency changes and changes back' },
      ],
    },
    async ({ runWallet }) => {
      const { page } = runWallet;
      const sheet = await openSettings(page);
      const currencies = sheet.getByRole('group', { name: 'Currency' });
      const before = (await currencies.locator('button[aria-pressed="true"]').innerText()).trim();
      const other = before === 'EUR' ? 'CHF' : 'EUR';

      const otherButton = currencies.getByRole('button', { name: other, exact: true });
      const beforeButton = currencies.getByRole('button', { name: before, exact: true });
      let saved = settingsSaved(page);
      await otherButton.click();
      await expect(otherButton).toHaveAttribute('aria-pressed', 'true');
      await saved;

      // Back to the currency before, so the wallet keeps its setting.
      saved = settingsSaved(page);
      await beforeButton.click();
      await expect(beforeButton).toHaveAttribute('aria-pressed', 'true');
      await saved;
      await closeSettings(page, sheet);
    },
  );

  test(
    'Expert mode turns on with its choice of network and off again',
    {
      annotation: [
        { type: 'topic-group', description: 'Wallet / Settings' },
        { type: 'topic-label', description: 'Expert mode turns on and off again' },
      ],
    },
    async ({ runWallet }) => {
      test.skip(!featureSwitch('walletExpertMode'), 'walletExpertMode is off in this environment: no Expert mode');
      const { page } = runWallet;
      const sheet = await openSettings(page);
      const expert = sheet.getByTestId('passkey-settings-expert');
      await expect(expert.getByText('Loading your network setting …')).toHaveCount(0, { timeout: 30_000 });
      if ((await expert.getByTestId('passkey-settings-expert-unavailable').count()) > 0) {
        await closeSettings(page, sheet);
        test.skip(true, "this environment's wallet-api cannot store Expert mode for this wallet");
      }
      const mode = expert.getByRole('group', { name: 'Expert mode' });
      const off = mode.getByRole('button', { name: 'Off', exact: true });
      const on = mode.getByRole('button', { name: 'On', exact: true });
      // A new wallet starts without Expert mode.
      await expect(off).toHaveAttribute('aria-pressed', 'true');
      await expect(on).toBeEnabled();

      await on.click();
      const network = expert.getByRole('group', { name: 'Network' });
      await expect(on).toHaveAttribute('aria-pressed', 'true', { timeout: 30_000 });
      const mainnet = network.getByRole('button', { name: 'Mainnet', exact: true });
      await expect(mainnet).toHaveAttribute('aria-pressed', 'true');
      await expect(network.getByRole('button', { name: 'Testnet', exact: true })).toBeVisible();

      // Off again, as the wallet was: the choice of network goes with it.
      await expect(off).toBeEnabled({ timeout: 30_000 });
      await off.click();
      await expect(off).toHaveAttribute('aria-pressed', 'true', { timeout: 30_000 });
      await expect(network).toHaveCount(0);
      await closeSettings(page, sheet);
    },
  );

  test(
    'the glass effect turns off and on again',
    {
      annotation: [
        { type: 'topic-group', description: 'Wallet / Settings' },
        { type: 'topic-label', description: 'Glass effect turns off and on again' },
      ],
    },
    async ({ runWallet }) => {
      test.skip(!featureSwitch('walletGlassDesign'), 'walletGlassDesign is off in this environment: no glass effect');
      const { page } = runWallet;
      const sheet = await openSettings(page);
      const glass = sheet.getByRole('switch', { name: 'Glass effect' });
      await expect(glass).toBeVisible();
      if (await glass.isDisabled()) {
        await closeSettings(page, sheet);
        test.skip(true, 'this browser cannot show the glass effect, so its switch is disabled');
      }
      const before = await glass.getAttribute('aria-checked');
      const flipped = before === 'true' ? 'false' : 'true';
      await glass.click();
      await expect(glass).toHaveAttribute('aria-checked', flipped);
      await glass.click();
      await expect(glass).toHaveAttribute('aria-checked', before ?? 'false');
      await closeSettings(page, sheet);
    },
  );

  test(
    'Reload data loads the wallet again and says so',
    {
      annotation: [
        { type: 'topic-group', description: 'Wallet / Settings' },
        { type: 'topic-label', description: 'Reload data loads the wallet again' },
      ],
    },
    async ({ runWallet }) => {
      const { page } = runWallet;
      const sheet = await openSettings(page);
      await openGroup(sheet, 'Help');
      await sheet.getByRole('button', { name: 'Reload data', exact: true }).click();
      await expect(sheet.getByText('Data reloaded.')).toBeVisible({ timeout: 30_000 });
      await closeSettings(page, sheet);
    },
  );

  test(
    'the passkey status names the passkeys of the account from wallet-api',
    {
      annotation: [
        { type: 'topic-group', description: 'Wallet / Settings' },
        { type: 'topic-label', description: 'Passkey status names the passkeys' },
      ],
    },
    async ({ runWallet }) => {
      const { page } = runWallet;
      const sheet = await openSettings(page);
      await openGroup(sheet, 'Help');
      await sheet.getByRole('button', { name: 'Check passkey status', exact: true }).click();
      // The run's wallet was created with one passkey.
      await expect(sheet.getByText('Passkeys on this account: 1.')).toBeVisible({ timeout: 30_000 });
      await closeSettings(page, sheet);
    },
  );

  test(
    'a diagnostic of the passkey support is recorded at wallet-api',
    {
      annotation: [
        { type: 'topic-group', description: 'Wallet / Settings' },
        { type: 'topic-label', description: 'A diagnostic is recorded' },
      ],
    },
    async ({ runWallet }) => {
      const { page } = runWallet;
      const sheet = await openSettings(page);
      await openGroup(sheet, 'Help');
      await sheet.getByRole('button', { name: 'Record a diagnostic', exact: true }).click();
      await expect(sheet.getByText('Diagnostic recorded.')).toBeVisible({ timeout: 30_000 });
      await closeSettings(page, sheet);
    },
  );
});
