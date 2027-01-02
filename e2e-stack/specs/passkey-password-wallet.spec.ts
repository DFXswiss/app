/**
 * The password wallet on its own against the real wallet-api (switch `passwordWallet` of the app and of wallet-api;
 * CONTRIBUTING.md, "Password wallets are equal to PRF wallets"): the real frontend, wallet-api with its own Postgres
 * and sync service, and the regtest chain. The device is the Chromium virtual authenticator WITHOUT the PRF extension
 * (fixtures/password-wallet.ts), so the app registers a password account and the personal password opens its seed on
 * the device. Nothing of wallet management or imported seeds is needed; of their routes only a password change reads
 * (expectNoRequestOfExcludedFeatures of fixtures/password-wallet.ts). The cases follow the switches of the
 * switch set of the run (fixtures/password-wallet.ts, switchOn) and check that a password account gets exactly the
 * settings and requests those switches allow, so they pass with walletManagement, walletSeedImport, hardwareWallets and
 * ultra in either position.
 *
 * The cases run on the build of the password pair (fixtures/password-wallet.ts, PASSWORD_ENV) against its wallet-api
 * behind front-api. Each case of a password account follows the password wallet on both sides first (passwordWalletOn:
 * the app switch passwordWallet and wallet-api's feature of the same name): while both are on it runs its function,
 * while one is off it proves that a passkey without PRF holds no wallet and ends there.
 *
 * Covered (scenario IDs of the passkey wallet catalogue, #1964): PW-BR-002 and PW-PW-001 (create a password wallet with a passkey without
 * PRF; wallet-api keeps the seed under the password, one passphrase slot and no plaintext), PW-PW-002 and the mismatch
 * (refused on the device, nothing stored), PW-PW-011 (a cancelled passkey dialog stores nothing, a new try works),
 * PW-PW-012 (Back, the way back of the set step and of the unlock step: nothing opens, the locked session ends on wallet-api; the
 * next sign-in goes on where it stopped), PW-PW-003 and PW-PW-004 (unlock with the password; a wrong and an empty one
 * are refused), PW-PW-005 (wallet-api's seed budget: the 429 is said in the password's words), PW-PW-006 ("Keep the
 * wallet unlocked on this device": no password at the next sign-in, the settings show until when, "Ask for the password
 * on this device" ends it, and it ends by itself after its 7 days), PW-PW-007 (change the password: a wrong current one
 * is refused, the change runs the passkey step-up, the new password opens the wallet and the old one no more),
 * PW-PW-010 (the recovery words ask for the password and are the seed of the wallet's addresses), PW-LK-005 (Sign out,
 * the idle lock after 15 minutes and Use here lock a password wallet as a PRF wallet; the password opens it again),
 * a second passkey on the account and the same passkey on another device (which opens the wallet with the password, not
 * with the device unlock of the first), and PW-CE-003 (the error card of a failed login creates a password wallet).
 *
 * Owns no route: the /wallet routes are claimed by auth.spec.ts (registry/auth-account.ts).
 *
 * What the tests plant: the second passkey of the account is a row in wallet-api's `passkey_credential` table (there is
 * no way to add one yet, open decision E-27; passkey-wallet-block.spec.ts does the same). Everything else runs through
 * the screens; outcomes are checked on the screen first, then in wallet-api's tables and the browser's storage.
 *
 * PW-PW-013 (the app with its switch on against a wallet-api with `passwordWallet` off) runs on the loc app
 * (http://localhost:3001) against the wallet-api of the loc app, a second pair whose positions the case reads (the app
 * switch from the switch set, wallet-api's feature from its GET /v1/wallet/config) and follows: where one is off, a
 * passkey without PRF is refused at the registration with the sentence of such a passkey and wallet-api keeps no account
 * of it; where both are on, the same registration reaches the password step. Its login variant ("This passkey did not
 * unlock the wallet") needs a password account in a wallet-api that has the feature off, which no wallet-api of the
 * harness can hold; the unit tests of connect-passkey.tsx cover it meanwhile (DFXswiss/app#2108).
 */

import type { Browser, Page } from '@playwright/test';
import { expect, isolateFromExternalHosts, test } from './fixtures';
import { regtestReceiveAddress } from './fixtures/bip84';
import { allowHostedNames, ceremonyAnswers, HOSTED_RESOLVER_ARGS, recordCeremonies } from './fixtures/hosted-wallet';
import {
  backToDesk,
  blockButton,
  blockStep,
  chooseDeskAction,
  confirmWordsPoints,
  countPasskeySignIns,
  expectDesk,
  glassOn,
  installPrfAuthenticator,
  leaveSettingsStep,
  mnemonicOf,
  openBankPurchase,
  openReceiveAddress,
  openWallet,
  showChoice,
  shownWords,
  showWordsButton,
  SIGN_IN,
  walletPage,
  wordsStep,
  type StoredPasskey,
  wordsEntry,
} from './fixtures/passkey-wallet';
import {
  accountOfDevice,
  deviceUnlockRows,
  EMPTY,
  expectNoPasswordWallet,
  expectNoRequestOfExcludedFeatures,
  expectPasswordSettings,
  KEEP_UNLOCKED,
  leavePasswordStep,
  LOC_WALLET_API_URL,
  loginWithPassword,
  MISMATCH,
  NEW_PASSWORD,
  openPasswordDevice,
  openSettingsEntry,
  openSettingsSection,
  PASSWORD,
  PASSWORD_ENV,
  passwordStep,
  passwordWalletOn,
  RATE_LIMITED,
  recordSeedAnswers,
  recordWalletRequests,
  registerPasswordWallet,
  sessionsOf,
  SET_HEADING,
  setKeepUnlocked,
  signOut,
  startPasswordRegistration,
  storedSeed,
  submitNewPassword,
  submitPassword,
  switchOn,
  TOO_SHORT,
  UNLOCK_HEADING,
  waitForLiveSessions,
  walletApiFeatureOn,
  WRONG_PASSWORD,
} from './fixtures/password-wallet';
import { deskAfterReload, walletBuyCases, walletBuyFlowOn } from './fixtures/wallet-buy';
import { setPriceMockMode, setWalletApiReachable, walletAccountOfCredential, walletDb } from './fixtures/wallet-api';
import { NO_RECORDING } from './fixtures/no-recording';
import { WALLET_NAME } from './fixtures/wallet-texts';
import { spendAmountInput } from './fixtures/buy-form';

// The STG and DEV builds call stg.api.dfx.swiss and dev.api.dfx.swiss, which only this browser resolves, to tls-edge.
test.use({ launchOptions: { args: [...HOSTED_RESOLVER_ARGS] } });
test.use(NO_RECORDING);

/** The words of the open wallet through Settings › Export › Export recovery phrase, with the password it asks for. */
async function wordsWithPassword(page: Page, password: string): Promise<string | undefined> {
  await openSettingsEntry(page, 'Export', wordsEntry());
  const step = wordsStep(page);
  await confirmWordsPoints(step);
  await expect(
    step.getByText('Next, enter the password of this wallet. The words then appear on this screen.'),
  ).toBeVisible();
  // The points alone do not show the words: the password is missing.
  await expect(showWordsButton(step)).toBeDisabled();
  await page.locator('#passkey-words-password').fill(password);
  await showWordsButton(step).click();
  const shown = glassOn()
    ? step.getByRole('button', { name: 'Tap to show' })
    : step.getByTestId('passkey-recovery-words').getByRole('listitem').first();
  const wrong = step.getByText(WRONG_PASSWORD);
  await expect(shown.or(wrong)).toBeVisible({ timeout: 60_000 });
  if (await wrong.isVisible()) return undefined;
  return mnemonicOf(await shownWords(step));
}

/** A virtual-authenticator passkey in the form `WebAuthn.addCredential` takes (credential id in base64). */
function asAddable(passkey: StoredPasskey): StoredPasskey {
  const base64 = passkey.credentialId.replace(/-/g, '+').replace(/_/g, '/');
  return { ...passkey, credentialId: base64 + '='.repeat((4 - (base64.length % 4)) % 4) };
}

/** A second browser profile (another device) on the isolated loc build, with a copy of the passkey (a synced passkey). */
async function otherDevice(browser: Browser, passkey: StoredPasskey): Promise<Page> {
  const context = await browser.newContext();
  const other = await context.newPage();
  await isolateFromExternalHosts(other);
  await allowHostedNames(other);
  const device = await installPrfAuthenticator(other, { prf: false });
  await device.addPasskey(asAddable(passkey));
  return other;
}

/**
 * The bank purchase from the open Receive page (openBankPurchase) while the wallet's own two steps are off: with walletTradePages the wallet's
 * page holds the app's buy form, without it the button hands off to the app's own page. Neither shows a step of its own.
 */
async function expectBuyWithoutOwnSteps(page: Page): Promise<void> {
  await openBankPurchase(page);
  if (switchOn('walletTradePages')) {
    await expect(page).toHaveURL(/\/wallet\/buy(\?|$)/, { timeout: 60_000 });
    await expect(walletPage(page, 'Buy').getByRole('heading', { name: 'You spend' })).toBeVisible({ timeout: 60_000 });
  } else {
    await expect.poll(() => new URL(page.url()).pathname, { timeout: 60_000 }).toBe('/buy');
    await expect(spendAmountInput(page)).toBeVisible({ timeout: 60_000 });
  }
  await expect(page.getByTestId('wallet-buy-form')).toHaveCount(0);
  await expect(page.getByTestId('wallet-buy-primary')).toHaveCount(0);
}

test.describe('Password wallet on its own (passkey without PRF)', () => {
  test.beforeEach(async () => {
    await setWalletApiReachable(true, PASSWORD_ENV);
    await setPriceMockMode('ok');
  });

  test.afterEach(async ({ context }, testInfo) => {
    if (testInfo.status === testInfo.expectedStatus) return;
    // The headings alone: the text of a page here can hold the recovery words.
    for (const [index, open] of context.pages().entries()) {
      const headings = await open
        .getByRole('heading')
        .allInnerTexts()
        .catch(() => ['(closed)']);
      console.log(`--- page ${index} ${open.url()}\n${headings.join('\n')}`);
    }
  });

  test('a passkey without PRF creates a password wallet: the rules, a mismatch, a cancelled dialog and Back store nothing; the password then opens it and wallet-api keeps the seed under it', async ({
    page,
  }) => {
    test.setTimeout(300_000);
    if (!(await passwordWalletOn(page))) return;
    const requests = recordWalletRequests(page);
    const { device } = await openPasswordDevice(page);

    // The visitor cancels the browser's passkey dialog: no passkey, no account, back to the welcome step.
    await showChoice(page);
    await page.getByRole('button', { name: 'Create a new wallet' }).click();
    await page.getByLabel(WALLET_NAME).fill('E2E password wallet');
    await device.setUserVerified(false);
    await page.getByRole('button', { name: 'Create wallet' }).click();
    await expect(page.getByRole('heading', { name: /^Welcome to (DFX|your DFX Web Wallet)$/ })).toBeVisible({
      timeout: 30_000,
    });
    await expect(page.getByLabel(WALLET_NAME)).toHaveValue('E2E password wallet');
    expect(await device.passkeys()).toEqual([]);
    expect(requests.filter((request) => request.endsWith('/register/finish'))).toEqual([]);

    // A new try: the passkey without PRF registers a password account and the set step asks for the password.
    await device.setUserVerified(true);
    await page.getByRole('button', { name: 'Create wallet' }).click();
    await expect(page.getByRole('heading', { name: SET_HEADING })).toBeVisible({ timeout: 30_000 });
    const accountId = await accountOfDevice(device);
    const step = passwordStep(page, 'set');
    await expect(step.getByText('At least 10 characters.')).toBeVisible();
    await expect(page.getByLabel(KEEP_UNLOCKED)).toBeChecked();

    // Too short, then two passwords that differ: refused on the device, nothing goes to wallet-api.
    await submitNewPassword(page, 'too short');
    await expect(step.getByText(TOO_SHORT)).toBeVisible();
    await submitNewPassword(page, PASSWORD, `${PASSWORD} 2`);
    await expect(step.getByText(MISMATCH)).toBeVisible();
    expect(requests.filter((request) => request === 'POST /v1/wallet/seed')).toEqual([]);
    expect((await storedSeed(accountId)).seeds).toEqual([]);

    // Back leaves the step: nothing opens, and the locked session ends on wallet-api.
    await leavePasswordStep(page);
    await expect(page.getByText(SIGN_IN)).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole('button', { name: 'Settings' })).toHaveCount(0);
    await waitForLiveSessions(accountId, 0);
    expect((await storedSeed(accountId)).seeds).toEqual([]);

    // The next sign-in with this passkey goes on at the set step: the account has no seed yet.
    await page.getByRole('button', { name: 'Log in' }).click();
    await expect(page.getByRole('heading', { name: SET_HEADING })).toBeVisible({ timeout: 30_000 });
    await setKeepUnlocked(page, false);
    await submitNewPassword(page, PASSWORD);
    await expectDesk(page);
    const address = await openReceiveAddress(page);
    await backToDesk(page, 'Receive');

    // wallet-api keeps the seed under the password: one ciphertext with one passphrase slot that names no passkey, and
    // no word of it in plaintext.
    const seed = await storedSeed(accountId);
    expect(seed.protection).toBe('password');
    expect(seed.seeds).toHaveLength(1);
    expect(seed.seeds[0].slots).toEqual([{ kind: 'passphrase', credential_id: null }]);
    const words = await wordsWithPassword(page, PASSWORD);
    expect(words).toBeDefined();
    expect(regtestReceiveAddress(words!, 0)).toBe(address);
    const bytes = seed.seeds[0].ciphertext.toString('latin1');
    const readable = words!.split(' ').filter((word) => word.length >= 4 && bytes.includes(word)).length;
    expect(readable, 'words the ciphertext holds as plaintext').toBe(0);
    await page.getByRole('button', { name: 'Done' }).click();
    await page.keyboard.press('Escape');

    // The settings of the password account: the factor, and the further features exactly as the build switches them.
    await expectPasswordSettings(page);
    expectNoRequestOfExcludedFeatures(requests);
    // Nothing of the device unlock was kept: "Keep the wallet unlocked" was cleared. The store holds no device unlock
    // row, and the password sheet, once it shows, says nothing of an unlock on this device.
    expect(await deviceUnlockRows(page), 'device unlock rows in the IndexedDB store dfx-wallet').toEqual([]);
    await openSettingsEntry(page, 'Security', 'Change password');
    const sheet = page.getByRole('dialog', { name: 'Change password' });
    await expect(sheet.getByTestId('passkey-password-change')).toBeVisible();
    await expect(sheet.getByTestId('passkey-password-device')).toHaveCount(0);
  });

  test('unlock with the password: a wrong and an empty one are refused, Back opens nothing, the right one opens the same wallet', async ({
    page,
  }) => {
    test.setTimeout(300_000);
    if (!(await passwordWalletOn(page))) return;
    const { accountId } = await registerPasswordWallet(page, 'E2E password unlock', { keepUnlocked: false });
    const address = await openReceiveAddress(page);
    await backToDesk(page, 'Receive');
    await signOut(page);
    await waitForLiveSessions(accountId, 0);

    const signIns = countPasskeySignIns(page);
    await page.getByRole('button', { name: 'Log in' }).click();
    await expect(page.getByRole('heading', { name: UNLOCK_HEADING })).toBeVisible({ timeout: 30_000 });
    expect(signIns()).toBe(1);
    const step = passwordStep(page, 'unlock');
    await step.getByRole('button', { name: 'Unlock' }).click();
    await expect(step.getByText(EMPTY)).toBeVisible();
    await submitPassword(page, 'not the password 0');
    await expect(step.getByText(WRONG_PASSWORD)).toBeVisible({ timeout: 60_000 });
    await expect(step.getByLabel('Password', { exact: true })).toHaveValue('');
    await expect(page.getByRole('button', { name: 'Settings' })).toHaveCount(0);

    // Back: nothing opens, the session of the sign-in ends on wallet-api.
    await leavePasswordStep(page);
    await expect(page.getByText(SIGN_IN)).toBeVisible({ timeout: 30_000 });
    await waitForLiveSessions(accountId, 0);

    await loginWithPassword(page, PASSWORD);
    expect(await openReceiveAddress(page)).toBe(address);
    await waitForLiveSessions(accountId, 1);
  });

  test("wallet-api's seed budget: past 30 reads in an hour the unlock step says to wait, in the password's words", async ({
    page,
  }) => {
    test.setTimeout(900_000);
    if (!(await passwordWalletOn(page))) return;
    // Every read of this account counts, the one of the password's setup included.
    const answers = recordSeedAnswers(page);
    const { accountId } = await registerPasswordWallet(page, 'E2E password budget', { keepUnlocked: false });
    await signOut(page);
    await waitForLiveSessions(accountId, 0);
    await page.getByRole('button', { name: 'Log in' }).click();
    await expect(page.getByRole('heading', { name: UNLOCK_HEADING })).toBeVisible({ timeout: 30_000 });
    const step = passwordStep(page, 'unlock');

    // Each try reads the wrapped seed once (GET /v1/wallet/seed); the wrong password fails on the device.
    for (let attempt = 1; ; attempt += 1) {
      const read = page.waitForResponse(
        (response) =>
          new URL(response.url()).pathname.endsWith('/v1/wallet/seed') && response.request().method() === 'GET',
      );
      await submitPassword(page, `wrong password ${attempt}`);
      const answer = await read;
      await expect(step.getByRole('status')).toHaveCount(0, { timeout: 60_000 });
      if (answer.status() === 429) {
        await expect(step.getByText(RATE_LIMITED)).toBeVisible();
        await expect(step.getByText(WRONG_PASSWORD)).toHaveCount(0);
        break;
      }
      expect(answer.status()).toBe(200);
      await expect(step.getByText(WRONG_PASSWORD)).toBeVisible();
      expect(attempt, 'wallet-api still reads the seed after 30 reads in the hour').toBeLessThan(31);
    }
    // 30 reads of the account were answered in the hour (the setup, the sign-in's seed state and the tries), and the
    // next one was refused.
    const reads = answers.filter((answer) => answer.method === 'GET');
    expect(reads.slice(0, -1).map((answer) => answer.status)).toEqual(Array(30).fill(200));
    expect(reads.at(-1)?.status).toBe(429);
    // Even the right password waits for the budget now.
    await submitPassword(page, PASSWORD);
    await expect(step.getByText(RATE_LIMITED)).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole('button', { name: 'Settings' })).toHaveCount(0);
  });

  // A password account buys like a PRF account (CONTRIBUTING.md, "Password wallets are equal to PRF wallets"): the
  // wallet's bank purchase with the same cases (walletBuyCases of fixtures/wallet-buy.ts, the PRF session in
  // passkey-wallet.spec.ts); the reload after the account was made ready opens it with the password. While the wallet's
  // own two steps are off (walletBuyFlowOn), Bank purchase opens the app's buy form for this account instead.
  test("the wallet buy with a password session: verification, currencies, fees, QR codes and the confirmation, or the app's form while walletBuyFlow is off", async ({
    page,
  }) => {
    test.setTimeout(420_000);
    const ownSteps = walletBuyFlowOn();
    if (!(await passwordWalletOn(page))) return;
    await registerPasswordWallet(page, 'E2E password buy', { keepUnlocked: false });
    const address = await openReceiveAddress(page);
    if (!ownSteps) {
      await expectBuyWithoutOwnSteps(page);
      return;
    }
    await backToDesk(page, 'Receive');
    await walletBuyCases(page, {
      address,
      openReceive: () => chooseDeskAction(page, 'Receive'),
      // After the reload the page shows the passkey login, or at once the password step (switch walletReload on and
      // the wallet not kept unlocked); both lead through the password (as passkey-wallet.spec.ts does).
      reopen: async () => {
        await page.reload();
        const login = page.getByText('Log in with your passkey');
        const unlock = page.getByRole('heading', { name: UNLOCK_HEADING });
        await expect(login.or(unlock)).toBeVisible({ timeout: 30_000 });
        if (await login.isVisible()) await page.getByRole('button', { name: 'Log in' }).click();
        await expect(unlock).toBeVisible({ timeout: 30_000 });
        await submitPassword(page, PASSWORD);
        // The wallet opens again on the page it stood on (Receive after the buy page's Back), then the desk.
        await deskAfterReload(page);
      },
    });
  });

  test('Keep the wallet unlocked on this device: no password at the next sign-in, the settings say until when, Ask for the password ends it, and it ends after its 7 days', async ({
    page,
  }) => {
    test.setTimeout(300_000);
    await page.clock.install();
    if (!(await passwordWalletOn(page))) return;
    const { accountId } = await registerPasswordWallet(page, 'E2E password device', { keepUnlocked: true });
    const address = await openReceiveAddress(page);
    await backToDesk(page, 'Receive');

    // Signed out and in again: the passkey alone opens the wallet on this device, without the password step.
    await signOut(page);
    await page.getByRole('button', { name: 'Log in' }).click();
    await expectDesk(page);
    await expect(page.getByRole('heading', { name: UNLOCK_HEADING })).toHaveCount(0);
    expect(await openReceiveAddress(page)).toBe(address);
    await backToDesk(page, 'Receive');

    // The password sheet says until when, 7 days after the password was entered.
    await openSettingsEntry(page, 'Security', 'Change password');
    const sheet = page.getByRole('dialog', { name: 'Change password' });
    const until = sheet.getByTestId('passkey-password-device');
    await expect(until).toContainText('Unlocked on this device until');
    const expected = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toLocaleString('en', { dateStyle: 'medium' });
    await expect(until).toContainText(expected);

    // "Ask for the password on this device" ends it at once: the next sign-in asks for the password.
    await until.getByRole('button', { name: 'Ask for the password on this device' }).click();
    await expect(sheet.getByText('This device now asks for the password at the next sign-in.')).toBeVisible();
    await expect(until).toHaveCount(0);
    await sheet.getByRole('button', { name: 'Close' }).last().click();
    await signOut(page);
    await page.getByRole('button', { name: 'Log in' }).click();
    await expect(page.getByRole('heading', { name: UNLOCK_HEADING })).toBeVisible({ timeout: 30_000 });

    // The password with the box ticked keeps it again; the device clock passes its 7 days: the password step returns.
    await setKeepUnlocked(page, true);
    await submitPassword(page, PASSWORD);
    await expectDesk(page);
    await signOut(page);
    await page.clock.setSystemTime(new Date(Date.now() + 7 * 24 * 60 * 60 * 1000 + 60 * 60 * 1000));
    await page.getByRole('button', { name: 'Log in' }).click();
    await expect(page.getByRole('heading', { name: UNLOCK_HEADING })).toBeVisible({ timeout: 30_000 });
    await waitForLiveSessions(accountId, 1);
  });

  test('change the password: a wrong current one is refused, the change runs the passkey step-up, the new password opens the wallet and the old one no more', async ({
    page,
  }) => {
    test.setTimeout(300_000);
    if (!(await passwordWalletOn(page))) return;
    const requests = recordWalletRequests(page);
    const { device, accountId } = await registerPasswordWallet(page, 'E2E password change', { keepUnlocked: false });
    const address = await openReceiveAddress(page);
    await backToDesk(page, 'Receive');
    const seedBefore = await storedSeed(accountId);

    await openSettingsEntry(page, 'Security', 'Change password');
    const sheet = page.getByRole('dialog', { name: 'Change password' });
    await expect(sheet.getByText('Your browser then asks for your passkey to confirm the change.')).toBeVisible();

    // A new password that is too short or does not match is refused on the device.
    await sheet.getByLabel('Current password').fill(PASSWORD);
    await sheet.getByLabel('New password').fill('too short');
    await sheet.getByLabel('Confirm password').fill('too short');
    await sheet.getByRole('button', { name: 'Change password' }).click();
    await expect(sheet.getByText(TOO_SHORT)).toBeVisible();
    // Up to here nothing of an excluded feature was asked for; from here on the change itself reads the account's slots.
    expectNoRequestOfExcludedFeatures(requests);
    const before = requests.length;

    // A wrong current password is refused by the device's own check of the seed; the passkey is not asked.
    const signCount = (await device.passkeys())[0].signCount;
    await sheet.getByLabel('Current password').fill('not the password 0');
    await sheet.getByLabel('New password').fill(NEW_PASSWORD);
    await sheet.getByLabel('Confirm password').fill(NEW_PASSWORD);
    await sheet.getByRole('button', { name: 'Change password' }).click();
    await expect(sheet.getByText(WRONG_PASSWORD)).toBeVisible({ timeout: 60_000 });
    expect(requests.filter((request) => request === 'POST /v1/wallet/seed/password')).toEqual([]);

    // The right one: the passkey confirms the change (step-up), wallet-api re-wraps the slot.
    await sheet.getByLabel('Current password').fill(PASSWORD);
    await sheet.getByLabel('New password').fill(NEW_PASSWORD);
    await sheet.getByLabel('Confirm password').fill(NEW_PASSWORD);
    await sheet.getByRole('button', { name: 'Change password' }).click();
    await expect(sheet.getByText('The password was changed.')).toBeVisible({ timeout: 60_000 });
    expect(requests).toContain('POST /v1/wallet/seed/password/begin');
    expect(requests).toContain('POST /v1/wallet/seed/password');
    expect((await device.passkeys())[0].signCount).toBeGreaterThan(signCount);
    const after = await storedSeed(accountId);
    expect(after.seeds).toHaveLength(1);
    expect(after.seeds[0].id).toBe(seedBefore.seeds[0].id);
    expect(after.seeds[0].slots).toEqual([{ kind: 'passphrase', credential_id: null }]);
    await sheet.getByRole('button', { name: 'Close' }).last().click();
    await expect(sheet).toBeHidden();
    // A password change reads the imported seeds whatever walletSeedImport says, and the wallet list while wallet-api's
    // own walletManagement is on (CONTRIBUTING.md; DFXswiss/app#2115); it sends nothing else of either feature.
    expectNoRequestOfExcludedFeatures(requests.slice(before), {
      walletManagement: await walletApiFeatureOn('walletManagement'),
    });

    // The old password opens it no more, the new one opens the same wallet.
    await signOut(page);
    await page.getByRole('button', { name: 'Log in' }).click();
    await expect(page.getByRole('heading', { name: UNLOCK_HEADING })).toBeVisible({ timeout: 30_000 });
    await submitPassword(page, PASSWORD);
    await expect(passwordStep(page, 'unlock').getByText(WRONG_PASSWORD)).toBeVisible({ timeout: 60_000 });
    await submitPassword(page, NEW_PASSWORD);
    await expectDesk(page);
    expect(await openReceiveAddress(page)).toBe(address);
  });

  test('the recovery words ask for the password, refuse a wrong one and are the seed of the shown address', async ({
    page,
  }) => {
    test.setTimeout(240_000);
    if (!(await passwordWalletOn(page))) return;
    await registerPasswordWallet(page, 'E2E password words', { keepUnlocked: true });
    const address = await openReceiveAddress(page);
    await backToDesk(page, 'Receive');
    // Signed in again with the device unlock, which keeps no password key: the words still ask for the password.
    await signOut(page);
    await page.getByRole('button', { name: 'Log in' }).click();
    await expectDesk(page);

    const refused = (await wordsWithPassword(page, 'not the password 0')) === undefined;
    expect(refused, 'a wrong password shows no words').toBe(true);
    await leaveSettingsStep(page, wordsStep(page));
    const words = await wordsWithPassword(page, PASSWORD);
    expect(words).toBeDefined();
    expect(regtestReceiveAddress(words!, 0)).toBe(address);
  });

  test('Sign out, the idle lock after 15 minutes and Use here lock a password wallet as a PRF wallet, and the password opens it again', async ({
    page,
    context,
  }) => {
    test.setTimeout(360_000);
    await page.clock.install();
    if (!(await passwordWalletOn(page))) return;
    const { device, accountId } = await registerPasswordWallet(page, 'E2E password lock', { keepUnlocked: false });
    await waitForLiveSessions(accountId, 1);

    // Sign out ends the session on wallet-api.
    await signOut(page);
    await waitForLiveSessions(accountId, 0);
    await loginWithPassword(page);
    await waitForLiveSessions(accountId, 1);

    // 15 minutes without activity lock the wallet and end its session; Unlock asks for the password again.
    await page.clock.runFor('14:00');
    await page.keyboard.press('Shift');
    await page.clock.runFor('14:00');
    await expectDesk(page);
    await page.clock.runFor('16:00');
    await expect(
      page.getByText('Your wallet was locked after 15 minutes without activity.', { exact: true }),
    ).toBeVisible({ timeout: 30_000 });
    await waitForLiveSessions(accountId, 0);
    await page.getByRole('button', { name: 'Unlock' }).click();
    await expect(page.getByRole('heading', { name: UNLOCK_HEADING })).toBeVisible({ timeout: 30_000 });
    await submitPassword(page, PASSWORD);
    await expectDesk(page);
    await waitForLiveSessions(accountId, 1);

    // A second tab of this browser with the same passkey: the other-tab view, then Use here (with the password there)
    // locks the first tab and ends its session.
    const [passkey] = await device.passkeys();
    const second = await context.newPage();
    await allowHostedNames(second);
    const secondDevice = await installPrfAuthenticator(second, { prf: false });
    await secondDevice.addPasskey(asAddable(passkey));
    await second.goto(`${new URL(page.url()).origin}/wallet?lang=en`);
    await expect(second.getByText('Your wallet is open in another tab.', { exact: true })).toBeVisible({
      timeout: 30_000,
    });
    await second.getByRole('button', { name: 'Use here' }).click();
    await expect(second.getByRole('heading', { name: UNLOCK_HEADING })).toBeVisible({ timeout: 30_000 });
    await submitPassword(second, PASSWORD);
    await expectDesk(second);
    await page.bringToFront();
    await expect(page.getByText('Your wallet was opened in another tab.', { exact: true })).toBeVisible({
      timeout: 30_000,
    });
    await waitFor2(accountId);
    await second.close();
  });

  test('the same passkey on another device opens the password wallet with the password; a second passkey on the account is kept when this one is blocked', async ({
    page,
    browser,
  }) => {
    test.setTimeout(300_000);
    if (!(await passwordWalletOn(page))) return;
    const { device, accountId } = await registerPasswordWallet(page, 'E2E password devices', { keepUnlocked: true });
    const address = await openReceiveAddress(page);
    await backToDesk(page, 'Receive');
    const [passkey] = await device.passkeys();

    // Another device with the synced passkey: its own sign-in, no device unlock there, so the password step shows.
    const other = await otherDevice(browser, passkey);
    try {
      await other.goto(`${new URL(page.url()).origin}/wallet?lang=en`);
      await expect(other.getByText(SIGN_IN)).toBeVisible({ timeout: 30_000 });
      await loginWithPassword(other, PASSWORD);
      expect(await openReceiveAddress(other)).toBe(address);
    } finally {
      await other.context().close();
    }

    // A second passkey of the account (a row of wallet-api, as no screen adds one yet): the status counts both, and
    // blocking this passkey needs no last-passkey confirmation and keeps the other.
    const second = `e2e-second-${Date.now()}`;
    await walletDb(
      `INSERT INTO passkey_credential (wallet_account_id, credential_id, public_key, user_handle)
       SELECT wallet_account_id, $2, public_key, user_handle FROM passkey_credential WHERE credential_id = $1`,
      [passkey.credentialId, second],
      PASSWORD_ENV,
    );
    await openSettingsEntry(page, 'Help', 'Check passkey status');
    await expect(page.getByText('Passkeys on this account: 2.')).toBeVisible({ timeout: 30_000 });
    await openSettingsSection(page, 'Danger zone');
    await page.getByRole('dialog', { name: 'Settings' }).getByRole('button', { name: 'Block passkey' }).click();
    await expect(page.getByText('This passkey will no longer open the wallet. This cannot be undone.')).toBeVisible({
      timeout: 30_000,
    });
    await expect(page.getByTestId('passkey-revoke-last')).toHaveCount(0);
    await page.getByLabel('I understand that this cannot be undone.').check();
    await blockButton(blockStep(page)).click();
    await expect(page.getByText('The DFX Web Wallet was revoked.', { exact: true })).toBeVisible({ timeout: 30_000 });
    const active = await walletDb<{ credential_id: string }>(
      `SELECT credential_id FROM passkey_credential WHERE wallet_account_id = $1 AND revoked_at IS NULL`,
      [accountId],
      PASSWORD_ENV,
    );
    expect(active.map((row) => row.credential_id)).toEqual([second]);
  });

  test('the loc app follows the password wallet of its wallet-api: a passkey without PRF gets the password step where both sides have it on, and is refused at the registration with no account kept where one is off', async ({
    page,
  }) => {
    test.setTimeout(180_000);
    // The app switch passwordWallet and the feature of the loc app's wallet-api (its GET /v1/wallet/config), followed.
    const appOn = switchOn('passwordWallet');
    const walletApiOn = await walletApiFeatureOn('passwordWallet', LOC_WALLET_API_URL);
    const device = await installPrfAuthenticator(page, { prf: false });
    const answers = recordCeremonies(page);
    await openWallet(page);
    if (appOn && walletApiOn) {
      // Both on: the same registration reaches the password step, and wallet-api keeps the account of the passkey.
      await startPasswordRegistration(page, 'E2E password loc app');
      expect(await walletAccountOfCredential(await device.onlyCredentialId(), 'loc')).toBeDefined();
      return;
    }
    // One off: refused, and the database of the loc app's wallet-api holds no account of the passkey.
    const requests = await expectNoPasswordWallet(
      page,
      device,
      'E2E password switched off',
      walletApiOn,
      'loc',
      LOC_WALLET_API_URL,
    );
    if (!appOn) {
      // The app switch off: the app refuses the passkey without PRF itself, before the registration is finished, so
      // wallet-api is never asked to keep it.
      expect(requests.filter((request) => request.endsWith('/v1/wallet/register/finish'))).toEqual([]);
    } else {
      // The app switch on, wallet-api's feature off: wallet-api refused the registration with its feature's own code.
      const [finish] = await ceremonyAnswers(answers, 'register/finish');
      expect(finish.status).toBe(403);
      expect((finish.body as { code?: string }).code).toBe('WalletFeatureDisabled');
    }
  });

  test('the error card of a failed login creates a password wallet once wallet-api is back, as the switch walletCreateOnError says', async ({
    page,
  }) => {
    test.setTimeout(240_000);
    if (!(await passwordWalletOn(page))) return;
    // walletCreateOnError: "Create a new wallet" under "Try again" on the error card of a failed login.
    const createOnError = switchOn('walletCreateOnError');
    const { device } = await openPasswordDevice(page);
    const create = page.getByRole('button', { name: 'Create a new wallet' });
    const tryAgain = page.getByRole('button', { name: 'Try again' });
    await setWalletApiReachable(false, PASSWORD_ENV);
    try {
      await page.getByRole('button', { name: 'Log in' }).click();
      await expect(tryAgain).toBeVisible({ timeout: 60_000 });
      if (!createOnError) {
        // Off: the card shows only Try again, and nothing on it opens the welcome step.
        await expect(create).toHaveCount(0);
        await expect(page.getByRole('heading', { name: /^Welcome to (DFX|your DFX Web Wallet)$/ })).toHaveCount(0);
        expect(await device.passkeys()).toEqual([]);
        return;
      }
      await expect(create).toBeVisible();
    } finally {
      await setWalletApiReachable(true, PASSWORD_ENV);
    }
    await create.click();
    await expect(page.getByRole('heading', { name: /^Welcome to (DFX|your DFX Web Wallet)$/ })).toBeVisible();
    await page.getByLabel(WALLET_NAME).fill('E2E password error card');
    await page.getByRole('button', { name: 'Create wallet' }).click();
    await expect(page.getByRole('heading', { name: SET_HEADING })).toBeVisible({ timeout: 30_000 });
    await submitNewPassword(page, PASSWORD);
    await expectDesk(page);
    const accountId = await accountOfDevice(device);
    expect((await storedSeed(accountId)).protection).toBe('password');
    expect((await sessionsOf(accountId)).filter((row) => row.revoked_at === null)).toHaveLength(1);
  });
});

/** The first tab's session is ended and the second tab's is live. */
async function waitFor2(accountId: string): Promise<void> {
  await expect
    .poll(
      async () => {
        const rows = await sessionsOf(accountId);
        return rows.length > 1 && rows.at(-2)?.revoked_at !== null && rows.at(-1)?.revoked_at === null;
      },
      { timeout: 30_000 },
    )
    .toBe(true);
}
