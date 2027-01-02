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
 * - DFX Ultra is walked through its explanation and the choice of a setup; its activation is not available yet, and a
 *   wallet of own keys is neither set up nor added here.
 * The further wallets need wallet-api's feature walletManagement (its GET /v1/wallet/config; off in the test stack's
 * `loc` wallet-api, where the test checks the sheet's notice instead of a list and is then skipped with that reason;
 * on, a missing 'Manage wallets' in Settings or a refused list fails it); the hardware
 * wallets page shows its devices or, where wallet-api refuses the wallet list, its notice; both are read from what the
 * wallet shows, never assumed. DFX Ultra offers the setups with own keys only where wallet-api's feature ultra is on and
 * its account view, which the page reads, answers `ownKeys`; elsewhere they must be absent. A test whose app switch is off is skipped with the reason.
 *
 * The voluntary check of the recovery words (Check my words) runs in the page alone and sends nothing; the test answers
 * one position wrong, then every asked position right, with the words held in memory only and never named.
 *
 * Not covered: the CoinTracking exports (only with a merged history that has
 * entries), Block passkey itself, adding an imported, watch-only or private-key wallet, connecting a hardware wallet
 * and activating DFX Ultra (docs/test-environments.md, "The DFX Web Wallet on dev").
 *
 * A shared test (docs/test-environments.md, "Shared and ci-only spec files"); its line of
 * e2e-stack/test-environments.json says where it runs. Owns no route: /wallet/hardware and /wallet/ultra belong to the
 * ci-only specs. What the tests plant: nothing.
 */

import type { Locator, Page } from '@playwright/test';
import { expect, featureSwitch, test, walletApiFeature } from '../fixtures/environment';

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

/**
 * The step an entry of the settings opened, named by its heading: a page of its own in the glass design (switch
 * walletGlassDesign, `glass`), a dialog over the settings without it (`sheet`).
 */
function settingsStep(page: Page, glass: string, sheet: string): Locator {
  return featureSwitch('walletGlassDesign')
    ? page.getByRole('region', { name: glass, exact: true })
    : page.getByRole('dialog', { name: sheet, exact: true });
}

/** After a page the settings opened was left: the glass design opens the settings again, which are closed; the desk. */
async function backOnDesk(page: Page): Promise<void> {
  if (featureSwitch('walletGlassDesign')) {
    const settings = page.getByRole('dialog', { name: 'Settings' });
    await expect(settings).toBeVisible({ timeout: 30_000 });
    await page.keyboard.press('Escape');
    await expect(settings).toHaveCount(0);
  }
  await expect(page.getByRole('button', { name: 'Settings' })).toBeVisible({ timeout: 30_000 });
}

/** Leaves such a step (settingsStep) without an action: Back of the page in the glass design, else closeSheet. */
async function leaveStep(page: Page, step: Locator): Promise<void> {
  if (!featureSwitch('walletGlassDesign')) return closeSheet(page, step);
  await step.getByRole('button', { name: 'Back', exact: true }).first().click();
  await expect(step).toHaveCount(0);
  await backOnDesk(page);
}

/**
 * Settings › Export › Export recovery phrase: confirms every point (five in the glass design, six without it), without
 * which the words cannot be asked for, and shows the words; in the glass design they lie under a cover until it is tapped.
 * Returns the step, whose 12 words the caller counts.
 */
async function openWords(page: Page): Promise<Locator> {
  const glass = featureSwitch('walletGlassDesign');
  const settings = await openSettings(page);
  await openGroup(settings, 'Export');
  await settings.getByRole('button', { name: glass ? /^Recovery words/ : 'Export recovery phrase' }).click();
  const step = settingsStep(page, 'Recovery words', 'Export recovery phrase');
  const show = step.getByRole('button', { name: glass ? 'Show words' : 'Show recovery phrase', exact: true });
  const warnings = step.getByTestId('passkey-recovery-warnings').getByRole('checkbox');
  await expect(warnings).toHaveCount(glass ? 5 : 6);
  for (const box of await warnings.all()) {
    await expect(show).toBeDisabled();
    await box.check();
  }
  await expect(show).toBeEnabled();
  // The passkey confirms the export on the device; wallet-api is not asked.
  await show.click();
  return step;
}

/** The items of the 12 words of the step openWords opened: in the glass design they show only after a tap on their cover. */
async function shownWords(step: Locator): Promise<Locator> {
  const items = step.getByTestId('passkey-recovery-words').getByRole('listitem');
  if (featureSwitch('walletGlassDesign')) {
    const cover = step.getByRole('button', { name: 'Tap to show' });
    await expect(cover).toBeVisible({ timeout: 30_000 });
    await expect(items).toHaveCount(0);
    await cover.click();
  }
  await expect(items).toHaveCount(12, { timeout: 30_000 });
  return items;
}

/**
 * Hides the words again: Done, and where it does not show (yet) the way back of the step. Then the settings behind it, or
 * in the glass design the settings that open again, are closed: the desk.
 */
async function leaveWords(page: Page, step: Locator): Promise<void> {
  const done = step.getByRole('button', { name: 'Done', exact: true });
  if (await done.isVisible()) await done.click();
  else if (featureSwitch('walletGlassDesign')) {
    await step.getByRole('button', { name: 'Back', exact: true }).first().click();
  } else await page.keyboard.press('Escape');
  await expect(step).toHaveCount(0);
  if (featureSwitch('walletGlassDesign')) return backOnDesk(page);
  const settings = page.getByRole('dialog', { name: 'Settings' });
  if (await settings.isVisible()) await closeSheet(page, settings);
  await expect(page.getByRole('button', { name: 'Settings' })).toBeVisible();
}

/**
 * Closes the sheet shown with its own Close where it has one (the imported wallets keep their sheet on Escape), else
 * with Escape, the way back of a sheet: the desk again.
 */
async function closeSheet(page: Page, sheet: Locator): Promise<void> {
  const close = sheet.getByRole('button', { name: 'Close', exact: true }).last();
  if (await close.isVisible()) await close.click();
  else await page.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Settings' })).toBeVisible({ timeout: 30_000 });
}

/**
 * Clicks the choice at place `at` of the word check by its place in the page. Every choice is a recovery word, and an
 * action on a locator that resolves to one element writes that element with its text into Playwright's log of the
 * step, which a failure carries into the run's log; this click resolves no element in the test's process, and its only
 * failure is the fixed text below.
 */
async function choose(options: Locator, at: number): Promise<void> {
  const clicked = await options.evaluateAll((buttons, place) => {
    const button = buttons.at(place);
    if (!(button instanceof HTMLButtonElement) || button.disabled) return false;
    button.click();
    return true;
  }, at);
  if (!clicked) throw new Error('A choice of the word check could not be clicked (no enabled button at its place).');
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
      const step = await openWords(page);
      // The words are counted, never read out. They are hidden again right after the count, also when it fails, so no
      // later step and no screenshot of a failure shows them.
      try {
        await shownWords(step);
      } finally {
        await leaveWords(page, step);
      }
    },
  );

  test(
    'Check my words asks words of the recovery phrase and says when every answer is right',
    {
      annotation: [
        { type: 'topic-group', description: 'Wallet / Security' },
        { type: 'topic-label', description: 'Check my words confirms the written words' },
      ],
    },
    async ({ runWallet }) => {
      const { page } = runWallet;
      const sheet = await openWords(page);
      // The check runs in the page alone (passkey-words-sheet.tsx: pickRecoveryChallenge, recoveryWordOptions and
      // checkRecoveryWord of @dfx.swiss/wallet; "nothing is stored or sent"). The words are read into memory only to
      // answer: no assertion, message, annotation or locator names a word, no action resolves a choice in the test's
      // process (choose clicks it by its place in the page), and the sheet is closed in every case, so no later step
      // shows them.
      try {
        const items = await shownWords(sheet);
        // Each item is its number, then its word.
        const words = (await items.allInnerTexts()).map((text) => text.trim().split(/\s+/).pop() ?? '');
        expect(
          words.every((word) => /^[a-z]+$/.test(word)),
          'every item ends with a word of the list',
        ).toBe(true);
        await sheet.getByRole('button', { name: 'Check my words', exact: true }).click();
        await expect(sheet.getByRole('heading', { name: 'Check your words' })).toBeVisible();

        const asked = sheet.getByTestId('passkey-recovery-check');
        const feedback = sheet.getByTestId('passkey-recovery-check-feedback');
        const passed = sheet.getByTestId('passkey-recovery-check-passed');
        let first = true;
        for (let round = 0; round < 12 && (await asked.count()) > 0; round += 1) {
          const question = (await asked.locator('legend').innerText()).trim();
          const legend = question.match(/(\d+)/);
          expect(legend, 'the check names the position it asks').not.toBeNull();
          const right = words.at(Number(legend?.at(1)) - 1);
          const options = asked.getByRole('button');
          const texts = (await options.allInnerTexts()).map((text) => text.trim());
          const rightAt = right === undefined ? -1 : texts.indexOf(right);
          expect(rightAt, 'the word at the asked position is one of the choices').toBeGreaterThanOrEqual(0);
          if (first) {
            // One wrong answer first: the check says so and asks the same position again.
            const wrongAt = texts.findIndex((text) => text !== right);
            expect(wrongAt, 'the choices hold a wrong word').toBeGreaterThanOrEqual(0);
            await choose(options, wrongAt);
            await expect(feedback).toHaveText('That is not right. Look at your paper again.');
            first = false;
          }
          await choose(options, rightAt);
          // The next position (another question) or the end, before the next round reads the question.
          await expect(passed.or(asked.locator('legend').filter({ hasNotText: question })).first()).toBeVisible();
        }
        // Every position answered: one answer was wrong at first, so the end says that not all were right at once.
        await expect(passed).toHaveText(
          'You found every word, but not all at the first try. Correct those words on your paper.',
        );
      } finally {
        await leaveWords(page, sheet);
      }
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
      const glass = featureSwitch('walletGlassDesign');
      await settings
        .getByRole('button', { name: glass ? /^Open in another app/ : /^Open your wallet outside DFX/ })
        .click();
      const sheet = settingsStep(page, 'Open in another app', 'Open your wallet outside DFX');
      await expect(
        sheet.getByRole('link', { name: glass ? 'Open the guide' : 'Read the step-by-step guide' }),
      ).toHaveAttribute('href', /^https:\/\/docs\.dfx\.swiss\//);
      // The page of the glass design holds the data in two folds, which start closed.
      if (glass) {
        for (const fold of [/^Technical details/, /^Only view the balance/]) {
          await sheet.getByRole('button', { name: fold }).click();
        }
      }
      await expect(sheet.getByTestId('passkey-exit-restore')).toContainText('Native SegWit (BIP84)');
      // The account key: xpub on Bitcoin mainnet (dev), tpub on the stack's regtest (ci).
      await expect(sheet.getByTestId('passkey-exit-xpub')).toHaveText(/^\s*[xt]pub/);
      // The sheet shows the QR code of the descriptor at once, the page with a tap.
      if (glass) await sheet.getByRole('button', { name: 'Show QR code: Descriptor', exact: true }).click();
      await expect(sheet.getByTestId('passkey-exit-qr')).toBeVisible();
      await leaveStep(page, sheet);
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
      const sheet = settingsStep(page, 'Block passkey', 'Block passkey');
      const warning = 'This passkey will no longer open the wallet. This cannot be undone.';
      await expect(sheet.getByText(warning)).toBeVisible();
      // The run's wallet has one passkey: with the switch lastPasskeyWarning the sheet says what remains afterwards.
      if (featureSwitch('lastPasskeyWarning')) await expect(sheet.getByTestId('passkey-revoke-last')).toBeVisible();
      const block = sheet.getByRole('button', {
        name: featureSwitch('walletGlassDesign') ? 'Block passkey' : 'Block',
        exact: true,
      });
      await expect(block).toBeDisabled();
      await sheet.getByLabel('I understand that this cannot be undone.').check();
      // Block waits for the check of the imported wallets; it is never pressed.
      await expect(block).toBeEnabled({ timeout: 30_000 });
      await sheet.getByRole('button', { name: 'Cancel', exact: true }).click();
      await expect(sheet).toHaveCount(0);
      await backOnDesk(page);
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
      // The run's wallet is a PRF wallet opened with its passkey in this page: it holds the key of its imported wallets
      // (the passkey's second PRF output), so the sheet must offer to add one (passkey-imports-sheet.tsx). A session a
      // reload restored holds no such key and says so: that is no state of wallet-api, and the test is skipped with it.
      const add = sheet.getByRole('button', { name: 'Add existing wallet' });
      const signInAgain = sheet.getByText('Sign in with your passkey again to open your imported wallets.');
      const cannot = sheet.getByText('This passkey cannot open imported wallets.');
      await expect(add.or(signInAgain).or(cannot).first()).toBeVisible({ timeout: 30_000 });
      if (await signInAgain.isVisible()) {
        await closeSheet(page, sheet);
        test.skip(
          true,
          "the run's wallet was reloaded before this test, and a reloaded session holds no key of imported wallets",
        );
      }
      await expect(cannot, "the run's wallet is a PRF wallet: its passkey opens imported wallets").toHaveCount(0);
      // Enabled once the list of the imported wallets was read; a refused read shows its alert.
      await expect(add).toBeEnabled({ timeout: 30_000 });
      await expect(sheet.getByRole('alert')).toHaveCount(0);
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
    async ({ runWallet, request }) => {
      test.skip(!featureSwitch('walletManagement'), 'walletManagement is off in this environment: no further wallets');
      const managed = await walletApiFeature(request, 'walletManagement');
      const { page } = runWallet;
      const settings = await openSettings(page);
      const manage = settings.getByRole('button', { name: /^Manage wallets/ });
      if ((await manage.count()) === 0) {
        await closeSheet(page, settings);
        // With wallet-api's feature on, Settings must offer the entry: a missing one fails instead of hiding the tile.
        expect(managed, "wallet-api has walletManagement on, but Settings offer no 'Manage wallets'").toBe(false);
        test.skip(true, "this environment's wallet-api offers no wallet management for this wallet");
      }
      await manage.click();
      const sheet = settingsStep(page, 'Wallets', 'Wallets');
      // The sheet shows the list once wallet-api answered GET /v1/wallet/wallets; for the run's wallet it holds the
      // wallet of its passkey. A refused read shows an alert with Try again and no list (passkey-wallets-sheet.tsx).
      const list = sheet.getByRole('list', { name: 'Wallets' });
      const refused = sheet.getByRole('alert');
      await expect(list.or(refused).first()).toBeVisible({ timeout: 30_000 });
      if (!managed) {
        // wallet-api refuses the list with 403 WalletFeatureDisabled while its feature walletManagement is off (the test
        // stack's `loc` wallet-api), and the sheet says so: the designed behaviour, checked, then the reason.
        await expect(refused).toHaveText('Further wallets are not available yet.');
        await expect(list).toHaveCount(0);
        await leaveStep(page, sheet);
        test.skip(true, "this environment's wallet-api has walletManagement off: it lists no further wallets");
      }
      if (await refused.isVisible()) {
        throw new Error(`The wallet list (GET /v1/wallet/wallets) was refused: ${(await refused.innerText()).trim()}`);
      }
      await expect(list.getByRole('listitem')).not.toHaveCount(0);
      await expect(sheet.getByRole('button', { name: 'Add wallet', exact: true })).toBeEnabled();
      await leaveStep(page, sheet);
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
      // The page reads the device accounts of the open wallet (GET /v1/wallet/wallets?kind=xpub, passkey-hardware-page.tsx,
      // load); a refused read shows only a notice beside the devices, so the answer itself is checked.
      const accounts = page
        .waitForResponse(
          (response) => {
            const url = new URL(response.url());
            return (
              response.request().method() === 'GET' &&
              url.pathname.endsWith('/wallet/wallets') &&
              url.searchParams.get('kind') === 'xpub'
            );
          },
          { timeout: 30_000 },
        )
        .catch(() => null);
      await settings.getByRole('button', { name: /^Hardware wallets/ }).click();
      await expect(page).toHaveURL(/\/wallet\/hardware(\?|$)/);
      await expect(page.getByRole('heading', { level: 1, name: 'Hardware wallets' })).toBeVisible({ timeout: 30_000 });
      await expect(page.getByText('Open your wallet first to add a hardware wallet.')).toHaveCount(0);
      // The installed wallet client without the calls of hardware wallets says so (HARDWARE_BACKEND_MISSING).
      const missing = page.getByText('Hardware wallets are not available in this version of the wallet yet.');
      if (await missing.isVisible()) {
        await page.getByRole('button', { name: 'Back' }).first().click();
        await backOnDesk(page);
        test.skip(true, "this version's wallet client has no calls for hardware wallets");
      }
      const devices = page.getByRole('group', { name: 'Devices' });
      for (const device of ['Ledger', 'Trezor', 'BitBox02']) {
        await expect(devices.getByRole('button', { name: device, exact: true })).toBeVisible();
      }
      const answer = await accounts;
      if (answer === null)
        throw new Error('The page read no device accounts (GET /v1/wallet/wallets?kind=xpub) within 30 s.');
      const body = (await answer.json().catch(() => null)) as { code?: unknown; error?: unknown } | null;
      if (body !== null && (body.code === 'WalletFeatureDisabled' || body.error === 'WalletFeatureDisabled')) {
        await page.getByRole('button', { name: 'Back' }).first().click();
        await backOnDesk(page);
        test.skip(
          true,
          "this environment's wallet-api answers WalletFeatureDisabled: it keeps no hardware wallet accounts",
        );
      }
      expect(answer.ok(), `GET /v1/wallet/wallets?kind=xpub answered ${answer.status()}`).toBe(true);
      await expect(page.getByText('Your hardware wallet accounts could not be loaded. Try again later.')).toHaveCount(
        0,
      );
      await page.getByRole('button', { name: 'Back' }).first().click();
      await backOnDesk(page);
    },
  );

  test(
    'DFX Ultra explains its three keys and offers its setups, and Back returns to the desk',
    {
      annotation: [
        { type: 'topic-group', description: 'Wallet / Security' },
        { type: 'topic-label', description: 'DFX Ultra explains its setups' },
      ],
    },
    async ({ runWallet, request }) => {
      test.skip(!featureSwitch('ultra'), 'ultra is off in this environment: no DFX Ultra');
      const { page } = runWallet;
      const settings = await openSettings(page);
      await openGroup(settings, 'Security');
      // The page asks for the wallets of own keys where wallet-api has the feature (POST /v1/wallet/ultra/<chain>/account).
      const view = (await walletApiFeature(request, 'ultra'))
        ? page
            .waitForResponse((response) => /\/wallet\/ultra\/\w+\/account$/.test(new URL(response.url()).pathname), {
              timeout: 30_000,
            })
            .catch(() => null)
        : undefined;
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
      await expect(setups.nth(0)).toContainText('Recommended');
      const answer = await view;
      if (answer === null) throw new Error('The page read no wallets of own keys (POST …/account) within 30 s.');
      // An older wallet-api answers 404 or no `ownKeys`: the page is then the page without them, and shows no error.
      const ownKeys = answer?.ok() === true && ((await answer.json()) as { ownKeys?: boolean }).ownKeys === true;
      // Two setups with a key of DFX, and three of own keys: the run's wallet opened with its passkey, so it can be one
      // of the three keys as well.
      await expect(setups).toHaveCount(ownKeys ? 5 : 2);
      await expect(ultra.getByRole('heading', { name: 'Your own keys only' })).toHaveCount(ownKeys ? 1 : 0);
      await expect(ultra.getByRole('alert')).toHaveCount(0);
      await expect(ultra.getByRole('button', { name: 'Continue', exact: true })).toBeDisabled();

      // Back walks to the explanation and from there to the desk.
      await ultra.getByRole('button', { name: 'Back' }).click();
      await expect(intro).toBeVisible();
      await ultra.getByRole('button', { name: 'Back' }).click();
      await backOnDesk(page);
    },
  );
});
