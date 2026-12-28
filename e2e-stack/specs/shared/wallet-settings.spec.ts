/**
 * The settings of the run's open DFX Web Wallet (fixture `runWallet`, fixtures/environment.ts), against the
 * environment's own services: the sheet with its groups, the display currency, Expert mode, the glass effect, and the
 * entries of Help - Reload data, the passkey status and a diagnostic.
 *
 * What the tests store, each restored where it is a setting (owner order of 2026-12-28, dev only; docs/test-environments.md,
 * "The DFX Web Wallet on dev"):
 * - the display currency: another currency, then the one before (POST /v1/wallet/settings, twice), each answered with a
 *   2xx naming the chosen currency, so the one before is the stored one at the end. The app shows a choice before
 *   wallet-api answers, so the screen alone proves no save. Where the switch walletDataCentral is off (the currency
 *   stays in the browser) or wallet-api answers WalletFeatureDisabled, the test is skipped with that reason. To learn
 *   the second before any choice, the test first reloads the page (switch walletReload; no passkey, no sign-in) and
 *   takes the answer to the desk's read of the settings (GET /v1/wallet/settings);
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

import type { Locator, Page, Request, Response } from '@playwright/test';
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

/** How long a save of the display currency may take to be answered. */
const SAVE_MS = 15_000;

/** The code wallet-api answers while its switch walletSettings is off (src/components/home/wallet/passkey-portfolio.ts). */
const SETTINGS_OFF = 'WalletFeatureDisabled';

/** The answer to the next save of the wallet's settings (POST /v1/wallet/settings), or null when none came in time. */
function nextSettingsSave(page: Page): Promise<Response | null> {
  return page
    .waitForResponse(
      (response) =>
        response.request().method() === 'POST' && new URL(response.url()).pathname.endsWith('/v1/wallet/settings'),
      { timeout: SAVE_MS },
    )
    .catch(() => null);
}

/** The body of an answer of wallet-api's settings route, or null where it has none in JSON. */
async function settingsBody(answer: Response): Promise<{ code?: unknown; error?: unknown; currency?: unknown } | null> {
  return (await answer.json().catch(() => null)) as { code?: unknown; error?: unknown; currency?: unknown } | null;
}

/** Whether wallet-api answered that it stores no settings (its switch walletSettings off: 403 SETTINGS_OFF). */
async function settingsOff(answer: Response): Promise<boolean> {
  const body = await settingsBody(answer);
  return body !== null && (body.code === SETTINGS_OFF || body.error === SETTINGS_OFF);
}

/**
 * Reloads the page of the run's wallet and returns the answer to the desk's read of the settings
 * (GET /v1/wallet/settings, once per session), or null where none came in time. The desk reads them only when its
 * session opens, and where wallet-api refuses that read with SETTINGS_OFF the app sends no save of the currency
 * afterwards (passkey-desk.tsx, settingsOff): only a new read tells. The reload (switch walletReload) opens the wallet
 * again with the secret it stored at wallet-api, without the passkey: the test checks that it sent no sign-in and that
 * the desk is back.
 */
async function reloadReadingSettings(page: Page): Promise<Response | null> {
  const signIns: string[] = [];
  const watchSignIn = (request: Request): void => {
    const pathname = new URL(request.url()).pathname;
    if (/\/wallet\/authenticate\/(begin|finish)$/.test(pathname)) signIns.push(`${request.method()} ${pathname}`);
  };
  const read = page
    .waitForResponse(
      (response) =>
        response.request().method() === 'GET' && new URL(response.url()).pathname.endsWith('/v1/wallet/settings'),
      { timeout: 60_000 },
    )
    .catch(() => null);
  page.on('request', watchSignIn);
  try {
    await page.reload();
    await expect(page.getByRole('button', { name: 'Settings' })).toBeVisible({ timeout: 60_000 });
  } finally {
    page.off('request', watchSignIn);
  }
  expect(signIns, 'the reload signed in again instead of keeping the wallet open').toEqual([]);
  return read;
}

/**
 * Checks the answer to a save of the display currency: a 2xx whose stored currency is `currency`. The app shows a
 * choice at once, before wallet-api answers (passkey-desk.tsx, chooseCurrency), so only the answer proves the save.
 * Returns false where wallet-api says that it stores no settings (SETTINGS_OFF), true where it stored the currency.
 */
async function currencySaved(answer: Response | null, currency: string): Promise<boolean> {
  if (answer === null) {
    throw new Error(
      `The app sent no POST /v1/wallet/settings for ${currency}, or it was not answered within ${SAVE_MS} ms: wallet-api stored nothing.`,
    );
  }
  if (await settingsOff(answer)) return false;
  const body = await settingsBody(answer);
  expect(answer.ok(), `POST /v1/wallet/settings for ${currency} answered ${answer.status()}`).toBe(true);
  expect(body?.currency, `the currency wallet-api stored for ${currency}`).toBe(currency);
  return true;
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
      test.skip(
        !featureSwitch('walletDataCentral'),
        'walletDataCentral is off in this environment: the display currency is kept in this browser, wallet-api stores none',
      );
      const { page } = runWallet;
      // Whether wallet-api refused the settings read of the session: then the app saves no choice. Without the switch
      // walletReload a reload would lock the wallet: the test goes on, and a missing save fails it below.
      if (featureSwitch('walletReload')) {
        const read = await reloadReadingSettings(page);
        expect(read, 'the desk read no settings (GET /v1/wallet/settings) after the reload').not.toBeNull();
        if (read !== null && (await settingsOff(read))) {
          test.skip(true, `this environment's wallet-api answers ${SETTINGS_OFF}: it stores no display currency`);
        }
      }
      const sheet = await openSettings(page);
      const currencies = sheet.getByRole('group', { name: 'Currency' });
      const before = (await currencies.locator('button[aria-pressed="true"]').innerText()).trim();
      const other = before === 'EUR' ? 'CHF' : 'EUR';

      const otherButton = currencies.getByRole('button', { name: other, exact: true });
      const beforeButton = currencies.getByRole('button', { name: before, exact: true });
      let answer = nextSettingsSave(page);
      await otherButton.click();
      const stored = await currencySaved(await answer, other);
      // Shown at once; the answer above proved the save.
      await expect(otherButton).toHaveAttribute('aria-pressed', 'true');
      if (!stored) {
        // Shown in this tab only: back to the currency before, then the reason.
        await beforeButton.click();
        await expect(beforeButton).toHaveAttribute('aria-pressed', 'true');
        await closeSettings(page, sheet);
        test.skip(true, `this environment's wallet-api answers ${SETTINGS_OFF}: it stores no display currency`);
      }

      // Back to the currency before, so the wallet keeps its setting.
      answer = nextSettingsSave(page);
      await beforeButton.click();
      expect(
        await currencySaved(await answer, before),
        'wallet-api stored the first change, then refused the second',
      ).toBe(true);
      await expect(beforeButton).toHaveAttribute('aria-pressed', 'true');
      await expect(otherButton).toHaveAttribute('aria-pressed', 'false');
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
