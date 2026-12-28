/**
 * The security and export entries of the run's open DFX Web Wallet (fixture `runWallet`, fixtures/environment.ts),
 * against the environment's own services: the recovery phrase, the data to open the wallet outside DFX, Block passkey
 * up to its confirmation, the imported wallets, the further wallets, the hardware wallets and DFX Ultra.
 *
 * Every test starts and ends on the desk and stores nothing:
 * - the recovery phrase comes from a fresh passkey ceremony on the device; wallet-api is not asked. The words of the
 *   run's wallet show on the screen and are only counted (a new wallet that holds nothing and is used by this run only);
 * - Block passkey is irreversible, so its sheet is opened, its confirmation box ticked and the sheet cancelled; Block
 *   itself is never pressed;
 * - the imported wallets, the further wallets and the hardware wallets are opened and left; nothing is added (adding
 *   one stores recovery words, keys or addresses at wallet-api, and a hardware wallet needs a device);
 * - DFX Ultra is walked through its explanation and the choice of a setup; its activation is not available yet.
 * The further wallets need wallet-api's wallet management (the desk shows Manage wallets only then); the hardware
 * wallets page shows its devices or, where wallet-api refuses the wallet list, its notice; both are read from what the
 * wallet shows, never assumed. A test whose app switch is off is skipped with the reason.
 *
 * Not covered: the voluntary check of the recovery words, the CoinTracking exports (only with a merged history that has
 * entries), Block passkey itself, adding an imported, watch-only or private-key wallet, connecting a hardware wallet
 * and activating DFX Ultra (docs/test-environments.md, "The DFX Web Wallet on dev").
 *
 * A shared test (docs/test-environments.md, "Shared and ci-only spec files"); its line of
 * e2e-stack/test-environments.json says where it runs. Owns no route: /wallet/hardware and /wallet/ultra belong to the
 * ci-only specs. What the tests plant: nothing.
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
async function openGroup(sheet: Locator, group: 'Security' | 'Export' | 'Danger zone'): Promise<void> {
  const toggle = sheet.getByRole('button', { name: group, exact: true });
  if ((await toggle.count()) === 0) return;
  if ((await toggle.getAttribute('aria-expanded')) !== 'true') await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
}

/** Closes the sheet shown with Escape, the way back of a sheet: the desk again. */
async function closeSheet(page: Page, sheet: Locator): Promise<void> {
  // The sheet's own Close where it has one (the imported wallets keep their sheet on Escape), else Escape.
  const close = sheet.getByRole('button', { name: 'Close', exact: true }).last();
  if (await close.isVisible()) await close.click();
  else await page.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Settings' })).toBeVisible({ timeout: 30_000 });
}

test.describe('DFX Web Wallet: security and export', () => {
  test(
    'the recovery phrase shows its 12 words after every warning is confirmed',
    {
      annotation: [
        { type: 'topic-group', description: 'Wallet / Security' },
        { type: 'topic-label', description: 'Recovery phrase shows its 12 words' },
      ],
    },
    async ({ runWallet }) => {
      const { page } = runWallet;
      const settings = await openSettings(page);
      await openGroup(settings, 'Export');
      await settings.getByRole('button', { name: 'Export recovery phrase' }).click();
      const sheet = page.getByRole('dialog', { name: 'Export recovery phrase' });
      const show = sheet.getByRole('button', { name: 'Show recovery phrase' });
      const warnings = sheet.getByTestId('passkey-recovery-warnings').getByRole('checkbox');
      await expect(warnings).toHaveCount(6);
      await expect(show).toBeDisabled();
      for (const box of await warnings.all()) await box.check();
      await expect(show).toBeEnabled();
      // The passkey confirms the export on the device; the words are counted, never read out. They are hidden again
      // right after the count, also when it fails, so no later step and no screenshot of a failure shows them.
      await show.click();
      try {
        await expect(sheet.getByTestId('passkey-recovery-words').getByRole('listitem')).toHaveCount(12, {
          timeout: 30_000,
        });
      } finally {
        const done = sheet.getByRole('button', { name: 'Done', exact: true });
        if (await done.isVisible()) await done.click();
        else await page.keyboard.press('Escape');
      }
      await expect(sheet).toHaveCount(0);
      // Done closes the words; the settings behind them close with Escape.
      if (await page.getByRole('dialog', { name: 'Settings' }).isVisible()) {
        await closeSheet(page, page.getByRole('dialog', { name: 'Settings' }));
      }
      await expect(page.getByRole('button', { name: 'Settings' })).toBeVisible();
    },
  );

  test(
    'the wallet data for other apps names the standard wallet and its public keys',
    {
      annotation: [
        { type: 'topic-group', description: 'Wallet / Security' },
        { type: 'topic-label', description: 'Wallet data for other apps is shown' },
      ],
    },
    async ({ runWallet }) => {
      test.skip(!featureSwitch('walletExit'), 'walletExit is off in this environment: no way out of DFX');
      const { page } = runWallet;
      const settings = await openSettings(page);
      await openGroup(settings, 'Export');
      await settings.getByRole('button', { name: /^Open your wallet outside DFX/ }).click();
      const sheet = page.getByRole('dialog', { name: 'Open your wallet outside DFX' });
      await expect(sheet.getByRole('link', { name: 'Read the step-by-step guide' })).toHaveAttribute(
        'href',
        /^https:\/\/docs\.dfx\.swiss\//,
      );
      await expect(sheet.getByTestId('passkey-exit-restore')).toContainText('Native SegWit (BIP84)');
      // The account key: xpub on Bitcoin mainnet (dev), tpub on the stack's regtest (ci).
      await expect(sheet.getByTestId('passkey-exit-xpub')).toHaveText(/^\s*[xt]pub/);
      await expect(sheet.getByTestId('passkey-exit-qr')).toBeVisible();
      await closeSheet(page, sheet);
    },
  );

  test(
    'Block passkey asks for a confirmation first and is cancelled without blocking',
    {
      annotation: [
        { type: 'topic-group', description: 'Wallet / Security' },
        { type: 'topic-label', description: 'Block passkey asks first and can be cancelled' },
      ],
    },
    async ({ runWallet }) => {
      const { page } = runWallet;
      const settings = await openSettings(page);
      await openGroup(settings, 'Danger zone');
      await settings.getByRole('button', { name: 'Block passkey' }).click();
      const sheet = page.getByRole('dialog', { name: 'Block passkey' });
      const warning = 'This passkey will no longer open the wallet. This cannot be undone.';
      await expect(sheet.getByText(warning)).toBeVisible();
      // The run's wallet has one passkey: with the switch lastPasskeyWarning the sheet says what remains afterwards.
      if (featureSwitch('lastPasskeyWarning')) await expect(sheet.getByTestId('passkey-revoke-last')).toBeVisible();
      const block = sheet.getByRole('button', { name: 'Block', exact: true });
      await expect(block).toBeDisabled();
      await sheet.getByLabel('I understand that this cannot be undone.').check();
      // Block waits for the check of the imported wallets; it is never pressed.
      await expect(block).toBeEnabled({ timeout: 30_000 });
      await sheet.getByRole('button', { name: 'Cancel', exact: true }).click();
      await expect(sheet).toHaveCount(0);
      await expect(page.getByRole('button', { name: 'Settings' })).toBeVisible({ timeout: 30_000 });
    },
  );

  test(
    'the imported wallets open with the way to add an existing wallet',
    {
      annotation: [
        { type: 'topic-group', description: 'Wallet / Security' },
        { type: 'topic-label', description: 'Imported wallets list opens' },
      ],
    },
    async ({ runWallet }) => {
      test.skip(!featureSwitch('walletSeedImport'), 'walletSeedImport is off in this environment: no imported wallets');
      const { page } = runWallet;
      const settings = await openSettings(page);
      await openGroup(settings, 'Security');
      await settings.getByRole('button', { name: /^Imported wallets/ }).click();
      const sheet = page.getByRole('dialog', { name: 'Imported wallets' });
      // The way to add one, or the sentence of a passkey that cannot open imported wallets.
      const add = sheet.getByRole('button', { name: 'Add existing wallet' });
      const cannot = sheet.getByText('This passkey cannot open imported wallets.');
      await expect(add.or(cannot).first()).toBeVisible({ timeout: 30_000 });
      await closeSheet(page, sheet);
    },
  );

  test(
    'the further wallets list the wallets of the account with the way to add one',
    {
      annotation: [
        { type: 'topic-group', description: 'Wallet / Security' },
        { type: 'topic-label', description: 'Further wallets list opens' },
      ],
    },
    async ({ runWallet }) => {
      test.skip(!featureSwitch('walletManagement'), 'walletManagement is off in this environment: no further wallets');
      const { page } = runWallet;
      const settings = await openSettings(page);
      const manage = settings.getByRole('button', { name: /^Manage wallets/ });
      if ((await manage.count()) === 0) {
        await closeSheet(page, settings);
        test.skip(true, "this environment's wallet-api offers no wallet management for this wallet");
      }
      await manage.click();
      const sheet = page.getByRole('dialog', { name: 'Wallets' });
      await expect(sheet.getByRole('list', { name: 'Wallets' })).toBeVisible({ timeout: 30_000 });
      await expect(sheet.getByRole('button', { name: 'Add wallet', exact: true })).toBeEnabled();
      await closeSheet(page, sheet);
    },
  );

  test(
    'the hardware wallets page offers Ledger, Trezor and BitBox02 and leads back to the desk',
    {
      annotation: [
        { type: 'topic-group', description: 'Wallet / Security' },
        { type: 'topic-label', description: 'Hardware wallets page offers the devices' },
      ],
    },
    async ({ runWallet }) => {
      test.skip(!featureSwitch('hardwareWallets'), 'hardwareWallets is off in this environment: no hardware wallets');
      const { page } = runWallet;
      const settings = await openSettings(page);
      await openGroup(settings, 'Security');
      await settings.getByRole('button', { name: /^Hardware wallets/ }).click();
      await expect(page).toHaveURL(/\/wallet\/hardware(\?|$)/);
      await expect(page.getByRole('heading', { level: 1, name: 'Hardware wallets' })).toBeVisible({ timeout: 30_000 });
      // The devices where wallet-api answers the wallet list, its notice where it refuses it.
      const devices = page.getByRole('group', { name: 'Devices' });
      const refused = page.getByText('Your hardware wallet accounts could not be loaded. Try again later.');
      await expect(devices.or(refused).first()).toBeVisible({ timeout: 30_000 });
      if (await devices.isVisible()) {
        for (const device of ['Ledger', 'Trezor', 'BitBox02']) {
          await expect(devices.getByRole('button', { name: device, exact: true })).toBeVisible();
        }
      }
      await expect(page.getByText('Open your wallet first to add a hardware wallet.')).toHaveCount(0);
      await page.getByRole('button', { name: 'Back' }).first().click();
      await expect(page.getByRole('button', { name: 'Settings' })).toBeVisible({ timeout: 30_000 });
    },
  );

  test(
    'DFX Ultra explains its three keys and offers two setups, and Back returns to the desk',
    {
      annotation: [
        { type: 'topic-group', description: 'Wallet / Security' },
        { type: 'topic-label', description: 'DFX Ultra explains its setups' },
      ],
    },
    async ({ runWallet }) => {
      test.skip(!featureSwitch('ultra'), 'ultra is off in this environment: no DFX Ultra');
      const { page } = runWallet;
      const settings = await openSettings(page);
      await openGroup(settings, 'Security');
      await settings.getByRole('button', { name: 'DFX Ultra' }).click();
      await expect(page).toHaveURL(/\/wallet\/ultra(\?|$)/);
      const ultra = page.getByRole('region', { name: 'DFX Ultra' });
      const intro = ultra.getByTestId('passkey-ultra-intro');
      await expect(intro.getByRole('heading', { name: 'A separate high-security wallet' })).toBeVisible({
        timeout: 30_000,
      });
      await expect(intro.getByRole('list', { name: 'The three keys' }).getByRole('listitem')).toHaveCount(3);

      await ultra.getByRole('button', { name: 'Choose your setup' }).click();
      const setups = ultra.getByRole('group', { name: 'Choose your setup' }).getByRole('button');
      await expect(setups).toHaveCount(2);
      await expect(setups.nth(0)).toContainText('Recommended');
      await expect(ultra.getByRole('button', { name: 'Continue', exact: true })).toBeDisabled();

      // Back walks to the explanation and from there to the desk.
      await ultra.getByRole('button', { name: 'Back' }).click();
      await expect(intro).toBeVisible();
      await ultra.getByRole('button', { name: 'Back' }).click();
      await expect(page.getByRole('button', { name: 'Settings' })).toBeVisible({ timeout: 30_000 });
    },
  );
});
