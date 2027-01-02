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
 *   stays in the browser) or wallet-api's feature walletSettings is off (its GET /v1/wallet/config, read before any
 *   choice; the test stack's `loc` wallet-api), the test is skipped with that reason; a save answered
 *   WalletFeatureDisabled all the same skips it too;
 * - Expert mode: on, then off again (POST /v1/wallet/settings, twice; each choice shows only once wallet-api stored it).
 *   The settings offer it only while the switch walletExpertMode is on and wallet-api offers a network of Testnet
 *   (`networks` of its GET /v1/wallet/config, read before the sheet opens); where it offers none, the test checks that
 *   the sheet has no such row and is skipped with that reason. Where wallet-api cannot store it (the line "Expert mode
 *   cannot be saved for this wallet yet") the test is skipped with that reason, read from the screen;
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

import type { Locator, Page, Response } from '@playwright/test';
import { expect, featureSwitch, test, walletApiFeature, walletApiOffersTestnet } from '../fixtures/environment';

/** Opens Settings from the desk; returns the sheet. */
async function openSettings(page: Page): Promise<Locator> {
  await page.getByRole('button', { name: 'Settings' }).click();
  const sheet = page.getByRole('dialog', { name: 'Settings' });
  await expect(sheet).toBeVisible({ timeout: 30_000 });
  return sheet;
}

/**
 * Opens a group of the sheet that opens in place; an open group (Display without the switch walletGlassDesign, Help with
 * walletSettingsGroups off) stays as it is.
 */
async function openGroup(sheet: Locator, group: 'Display' | 'Export' | 'Help' | 'Danger zone'): Promise<void> {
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
      await openGroup(sheet, 'Display');
      await expect(sheet.getByRole('group', { name: 'Currency' })).toBeVisible();
      const words = featureSwitch('walletGlassDesign') ? /^Recovery words/ : 'Export recovery phrase';
      // Export and the danger zone start closed on every opening.
      const exportGroup = sheet.getByRole('button', { name: 'Export', exact: true });
      await expect(exportGroup).toHaveAttribute('aria-expanded', 'false');
      await expect(sheet.getByRole('button', { name: 'Danger zone', exact: true })).toHaveAttribute(
        'aria-expanded',
        'false',
      );
      await expect(sheet.getByRole('button', { name: words })).toHaveCount(0);
      await exportGroup.click();
      await expect(sheet.getByRole('button', { name: words })).toBeVisible();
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
    async ({ runWallet, request }) => {
      test.skip(
        !featureSwitch('walletDataCentral'),
        'walletDataCentral is off in this environment: the display currency is kept in this browser, wallet-api stores none',
      );
      // While wallet-api's feature walletSettings is off it refuses the settings read of the session with SETTINGS_OFF,
      // and then the app saves no choice. With it on, a missing save fails the test below.
      test.skip(
        !(await walletApiFeature(request, 'walletSettings')),
        "this environment's wallet-api has walletSettings off: it stores no display currency",
      );
      const { page } = runWallet;
      const sheet = await openSettings(page);
      await openGroup(sheet, 'Display');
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
    async ({ runWallet, request }) => {
      test.skip(!featureSwitch('walletExpertMode'), 'walletExpertMode is off in this environment: no Expert mode');
      const { page } = runWallet;
      // The settings offer Expert mode only while wallet-api offers a network of Testnet: without one the sheet has no
      // such row, which is proven here before the test is skipped with that reason.
      if (!(await walletApiOffersTestnet(request))) {
        const plain = await openSettings(page);
        await expect(plain.getByTestId('passkey-settings-expert')).toHaveCount(0);
        await closeSettings(page, plain);
        test.skip(true, "this environment's wallet-api offers no network of Testnet: no Expert mode");
      }
      const sheet = await openSettings(page);
      const expert = sheet.getByTestId('passkey-settings-expert');
      await expect(expert).toHaveCount(1, { timeout: 30_000 });
      await expect(expert.getByText('Loading your network setting …')).toHaveCount(0, { timeout: 30_000 });
      if ((await expert.getByTestId('passkey-settings-expert-unavailable').count()) > 0) {
        await closeSettings(page, sheet);
        test.skip(true, "this environment's wallet-api cannot store Expert mode for this wallet");
      }
      // The glass design unfolds the choice below a row that says what applies.
      const glass = featureSwitch('walletGlassDesign');
      const row = expert.getByRole('button', { name: 'Expert mode' });
      if (glass) {
        await expect(row).toContainText('Off');
        await row.click();
      }
      const mode = expert.getByRole('group', { name: glass ? 'Additional features' : 'Expert mode' });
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
      if (glass) await expect(row).toContainText('On · Mainnet');

      // Off again, as the wallet was: the choice of network goes with it.
      await expect(off).toBeEnabled({ timeout: 30_000 });
      await off.click();
      await expect(off).toHaveAttribute('aria-pressed', 'true', { timeout: 30_000 });
      await expect(network).toHaveCount(0);
      if (glass) await expect(row).toContainText('Off');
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
      await openGroup(sheet, 'Display');
      const glass = sheet.getByRole('group', { name: 'Glass effect' });
      const off = glass.getByRole('button', { name: 'Off', exact: true });
      const on = glass.getByRole('button', { name: 'On', exact: true });
      await expect(on).toBeVisible();
      if (await on.isDisabled()) {
        await closeSettings(page, sheet);
        test.skip(true, 'this browser cannot show the glass effect, so its choice is disabled');
      }
      // The other choice, then the one the wallet had.
      const [before, other] = (await on.getAttribute('aria-pressed')) === 'true' ? [on, off] : [off, on];
      await expect(before).toHaveAttribute('aria-pressed', 'true');
      await other.click();
      await expect(other).toHaveAttribute('aria-pressed', 'true');
      await expect(before).toHaveAttribute('aria-pressed', 'false');
      await before.click();
      await expect(before).toHaveAttribute('aria-pressed', 'true');
      await expect(other).toHaveAttribute('aria-pressed', 'false');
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
