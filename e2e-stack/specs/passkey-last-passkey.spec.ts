/**
 * The warning before the last passkey is blocked leads to the recovery words of this wallet (measure M-05, switch
 * `lastPasskeyWarning`, its value in `src/config/features/`; wallet-api's switch `lastPasskeyConfirmation`; scenario
 * IDs PW-LP-005 and PW-LP-006 of the passkey wallet catalogue, #1964). passkey-wallet-block.spec.ts covers the warning,
 * the refusal without the confirmation and a second passkey; this file covers where the warning's button leads.
 *
 * Covered:
 * - PW-LP-005 (PRF wallet, the loc build against the harness's wallet-api): the warning's "Show recovery words now"
 *   opens the words sheet, which asks for the passkey; the 12 words it shows are those of this wallet (the first
 *   receive address derived from them is the one the app registered with wallet-api, and the one Receive shows where
 *   the build serves the regtest chain, only with the test switch set), nothing is blocked on the way, and the passkey
 *   stays active;
 * - PW-LP-006 (its only case; password wallet, a passkey without PRF): the warning names no PRF, and the same way
 *   leads to a words sheet that asks for the password of the wallet instead of the passkey; a wrong password shows "This
 *   password is not correct." and no word, the right one shows this wallet's words; the block then sends the
 *   confirmation and wallet-api revokes the passkey. It runs on the isolated loc build
 *   on http://localhost:3005 against wallet-api-locdev behind front-api-locdev (compose.yml, "The hosted relying
 *   parties").
 *
 * Both cases follow the app switch `lastPasskeyWarning` (fixtures/switch-positions.ts) and wallet-api's feature
 * `lastPasskeyConfirmation` of the wallet-api they run against, as its GET /v1/wallet/config names it
 * (walletApiFeatureOn of fixtures/password-wallet.ts); the password case first follows the password wallet on both sides
 * (passwordWalletOn), and while it is off proves that a passkey without PRF holds no wallet. wallet-api marks the only
 * active passkey of an account as `lastActive` in its credential list in every position of `lastPasskeyConfirmation`
 * (passkey.service.ts of wallet-api), and the app warns from that mark alone; the feature decides only whether
 * `POST /v1/wallet/revoke/finish` refuses the last passkey without `confirmLast: true` (409 `LastCredential`). So:
 * - the app switch on: the warning and its way to the words show, in either position of the feature, and the case runs
 *   as above (the app's block sends `confirmLast: true`, which wallet-api takes in either position);
 * - the app switch off, the feature on (CONTRIBUTING.md, the bullet `lastPasskeyWarning`): the sheet shows no warning,
 *   no way to the words and asks for no credential list; a block from it is refused with 409 `LastCredential` and blocks
 *   nothing, the sheet then shows the warning with the button to the recovery words and asks again, and the confirmed
 *   block sends `confirmLast: true` and revokes the passkey (expectRefusalThenWarning);
 * - both off: the same sheet without the warning, and a block from it, sent without `confirmLast`, is not refused:
 *   wallet-api revokes the passkey (expectBlockWithoutWarning).
 *
 * Owns no route: the /wallet routes are claimed by auth.spec.ts (registry/auth-account.ts).
 *
 * What the tests plant: nothing. The address the words open is computed in the test from the words
 * (fixtures/bip84.ts), without the app.
 */

import type { Locator, Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { regtestReceiveAddress } from './fixtures/bip84';
import { runSwitchSet } from './fixtures/feature-switches';
import { allowHostedNames, ensureLocalBuildPage, HOSTED_RESOLVER_ARGS, openWalletAt } from './fixtures/hosted-wallet';
import {
  backToDesk,
  blockButton,
  blockStep,
  closeReopenedSettings,
  confirmWordsPoints,
  expectDesk,
  glassOn,
  installPrfAuthenticator,
  mnemonicOf,
  openReceiveAddress,
  openWallet,
  registerPasswordWallet,
  registerWallet,
  showWordsButton,
  shownWords,
  wordsStep,
} from './fixtures/passkey-wallet';
import { LOC_WALLET_API_URL, passwordWalletOn, walletApiFeatureOn, WRONG_PASSWORD } from './fixtures/password-wallet';
import { followAppSwitch } from './fixtures/switch-positions';
import {
  registeredAddresses,
  setPriceMockMode,
  setWalletApiReachable,
  waitFor,
  walletAccountOfCredential,
} from './fixtures/wallet-api';
import type { WalletApiEnv } from './fixtures/wallet-api';
import { NO_RECORDING } from './fixtures/no-recording';

// The password case run on the isolated loc build, which calls its local API; the browser still resolves the hosted names.
test.use({ launchOptions: { args: [...HOSTED_RESOLVER_ARGS] } });
test.use(NO_RECORDING);

const ONLY_ONE =
  'This is your only passkey. After this, nothing opens this wallet in the DFX app. You can then reach your Bitcoin only with your 12 recovery words in another app.';
const CONFIRM = 'I understand that this cannot be undone.';
const NOW_ONLY_ONE = 'This is now your only passkey. Read the warning and confirm again.';
const PASSKEY_HINT = 'Next, you confirm with your passkey. The words then appear on this screen.';
const PASSWORD_HINT = 'Next, enter the password of this wallet. The words then appear on this screen.';
const PASSWORD = 'correct horse battery last';
const REVOKE_FINISH = '**/v1/wallet/revoke/finish';
const CREDENTIALS = '/v1/wallet/credentials';

type CredentialRow = { id: string; revokedAt: string | null; lastActive: boolean };

/** Settings › Danger zone › Block passkey; returns wallet-api's credential list the sheet asked for. */
async function openBlockSheet(page: Page): Promise<CredentialRow[]> {
  const list = page.waitForResponse((response) => new URL(response.url()).pathname.endsWith(CREDENTIALS));
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('button', { name: 'Danger zone' }).click();
  await page.getByRole('button', { name: 'Block passkey' }).click();
  const response = await list;
  expect(response.status()).toBe(200);
  return (await response.json()) as CredentialRow[];
}

/**
 * The switch `lastPasskeyWarning` off: the block sheet opens as the one without M-05, with no warning, no way to the
 * words and no request for the credential list; the sheet is closed again with Cancel, and no block reaches
 * wallet-api.
 */
async function expectNoWarning(page: Page): Promise<void> {
  const listed: string[] = [];
  const blocks: string[] = [];
  page.on('request', (request) => {
    const path = new URL(request.url()).pathname;
    if (path.endsWith(CREDENTIALS)) listed.push(request.url());
    if (path.endsWith('/v1/wallet/revoke/finish')) blocks.push(request.url());
  });
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('button', { name: 'Danger zone' }).click();
  await page.getByRole('button', { name: 'Block passkey' }).click();
  const dialog = blockStep(page);
  await expect(dialog.getByText('This passkey will no longer open the wallet. This cannot be undone.')).toBeVisible({
    timeout: 30_000,
  });
  await expect(dialog.getByTestId('passkey-revoke-last')).toHaveCount(0);
  await expect(dialog.getByRole('button', { name: 'Show recovery words now' })).toHaveCount(0);
  // The sheet names no PRF, for a PRF wallet and for a password wallet alike.
  await expect(dialog).not.toContainText(/PRF/);
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toHaveCount(0);
  await closeReopenedSettings(page);
  expect(listed, 'requests for the credential list').toEqual([]);
  expect(blocks, 'blocks sent to wallet-api').toEqual([]);
}

/**
 * The switch `lastPasskeyWarning` off while wallet-api's feature `lastPasskeyConfirmation` is on (CONTRIBUTING.md, the
 * bullet `lastPasskeyWarning`): the sheet opens without the warning (expectNoWarning), and a block of the last passkey,
 * sent without `confirmLast`, is refused by wallet-api with 409 `LastCredential` and blocks nothing. The sheet then
 * shows the warning with the button to the recovery words, asks again (the confirmation unticked, Block disabled), and
 * the confirmed block sends `confirmLast: true`, so wallet-api revokes the passkey of `credentialId`.
 */
async function expectRefusalThenWarning(page: Page, credentialId: string, env: WalletApiEnv): Promise<void> {
  await expectNoWarning(page);
  const sent: unknown[] = [];
  const answers: Promise<{ status: number; code: unknown }>[] = [];
  page.on('request', (request) => {
    if (new URL(request.url()).pathname.endsWith('/v1/wallet/revoke/finish'))
      sent.push((request.postDataJSON() as { confirmLast?: unknown }).confirmLast);
  });
  page.on('response', (response) => {
    if (!new URL(response.url()).pathname.endsWith('/v1/wallet/revoke/finish')) return;
    answers.push(
      response
        .json()
        .catch(() => ({}))
        .then((body) => ({ status: response.status(), code: (body as { code?: unknown }).code })),
    );
  });
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('button', { name: 'Danger zone' }).click();
  await page.getByRole('button', { name: 'Block passkey' }).click();
  const dialog = blockStep(page);
  await dialog.getByLabel(CONFIRM).check();
  await blockButton(dialog).click();

  // wallet-api refuses the block without the confirmation, and nothing is blocked.
  await expect(dialog.getByRole('alert')).toHaveText(NOW_ONLY_ONE, { timeout: 30_000 });
  await expect.poll(() => answers.length).toBe(1);
  expect(await answers[0]).toEqual({ status: 409, code: 'LastCredential' });
  expect(sent).toHaveLength(1);
  expect(sent[0]).not.toBe(true);
  expect((await walletAccountOfCredential(credentialId, env))?.revoked_at).toBeNull();

  // The sheet now shows the warning with the way to the recovery words and asks again.
  const warning = dialog.getByTestId('passkey-revoke-last');
  await expect(warning).toContainText(ONLY_ONE);
  await expect(warning.getByRole('button', { name: 'Show recovery words now' })).toBeEnabled();
  await expect(dialog.getByLabel(CONFIRM)).not.toBeChecked();
  await expect(blockButton(dialog)).toBeDisabled();

  // The confirmed block sends the confirmation, and wallet-api revokes the passkey.
  await dialog.getByLabel(CONFIRM).check();
  await blockButton(dialog).click();
  await expect(page.getByText('The DFX Web Wallet was revoked.', { exact: true })).toBeVisible({ timeout: 30_000 });
  expect(sent).toHaveLength(2);
  expect(sent[1]).toBe(true);
  await expect.poll(() => answers.length).toBe(2);
  expect((await answers[1]).status).toBe(200);
  expect((await walletAccountOfCredential(credentialId, env))?.revoked_at).not.toBeNull();
}

/**
 * The switch `lastPasskeyWarning` off and wallet-api's feature `lastPasskeyConfirmation` off: the sheet opens without
 * the warning (expectNoWarning), and a block of the last passkey, sent without `confirmLast`, is not refused (the
 * feature gates only that refusal, passkey.service.ts of wallet-api): wallet-api answers 200 and revokes the passkey of
 * `credentialId`, without a 409 on the way.
 */
async function expectBlockWithoutWarning(page: Page, credentialId: string, env: WalletApiEnv): Promise<void> {
  await expectNoWarning(page);
  const sent: unknown[] = [];
  const statuses: number[] = [];
  page.on('request', (request) => {
    if (new URL(request.url()).pathname.endsWith('/v1/wallet/revoke/finish'))
      sent.push((request.postDataJSON() as { confirmLast?: unknown }).confirmLast);
  });
  page.on('response', (response) => {
    if (new URL(response.url()).pathname.endsWith('/v1/wallet/revoke/finish')) statuses.push(response.status());
  });
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('button', { name: 'Danger zone' }).click();
  await page.getByRole('button', { name: 'Block passkey' }).click();
  const dialog = blockStep(page);
  await dialog.getByLabel(CONFIRM).check();
  await blockButton(dialog).click();
  await expect(page.getByText('The DFX Web Wallet was revoked.', { exact: true })).toBeVisible({ timeout: 30_000 });
  expect(statuses).toEqual([200]);
  expect(sent).toHaveLength(1);
  expect(sent[0]).not.toBe(true);
  expect((await walletAccountOfCredential(credentialId, env))?.revoked_at).not.toBeNull();
}

/** The warning's button opens the step of the words; confirms every point of it. */
async function wordsFromWarning(page: Page): Promise<Locator> {
  const warning = page.getByTestId('passkey-revoke-last');
  await expect(warning).toContainText(ONLY_ONE, { timeout: 30_000 });
  await warning.getByRole('button', { name: 'Show recovery words now' }).click();
  const step = wordsStep(page);
  await expect(step).toBeVisible({ timeout: 30_000 });
  await confirmWordsPoints(step);
  return step;
}

/**
 * Done on the words the warning led to: in the glass design back to the block page, whose Cancel leads over the settings
 * to the desk, without it the desk.
 */
async function leaveWords(page: Page, step: Locator): Promise<void> {
  await step.getByRole('button', { name: 'Done' }).click();
  await expect(page.getByTestId('passkey-recovery-words')).toHaveCount(0);
  if (glassOn()) {
    await expect(blockStep(page).getByTestId('passkey-revoke-last')).toContainText(ONLY_ONE, { timeout: 30_000 });
    await blockStep(page).getByRole('button', { name: 'Cancel' }).click();
  }
  await expect(blockStep(page)).toHaveCount(0);
  await closeReopenedSettings(page);
}

/** The wallet-api account of the device's only passkey, once wallet-api stored it. */
async function accountOfDevice(credentialId: string, env: WalletApiEnv) {
  return waitFor(
    `wallet-api ${env} to store the passkey`,
    () => walletAccountOfCredential(credentialId, env),
    (row) => row !== undefined,
  );
}

test.describe('Passkey wallet: from the last-passkey warning to the recovery words (M-05)', () => {
  test.beforeEach(async () => {
    await setWalletApiReachable(true);
    await setWalletApiReachable(true, 'locdev');
    await setPriceMockMode('ok');
  });

  test("the warning's button opens this wallet's recovery words with the passkey, and nothing is blocked", async ({
    page,
  }) => {
    test.setTimeout(180_000);
    const warning = followAppSwitch('lastPasskeyWarning');
    // The feature of the wallet-api of the loc build, which this case runs against.
    const confirmation = await walletApiFeatureOn('lastPasskeyConfirmation', LOC_WALLET_API_URL);
    const device = await installPrfAuthenticator(page);
    await openWallet(page);
    await registerWallet(page, 'E2E last passkey words wallet');
    const credentialId = await device.onlyCredentialId();
    const account = await accountOfDevice(credentialId, 'loc');
    // The warning comes from wallet-api's mark of the last active passkey, which it sets in every position of
    // lastPasskeyConfirmation; that feature decides only whether a block without the confirmation is refused, which
    // matters only while the app shows no warning.
    if (!warning) {
      return confirmation
        ? expectRefusalThenWarning(page, credentialId, 'loc')
        : expectBlockWithoutWarning(page, credentialId, 'loc');
    }
    // The wallet's first receive address, as the app registered it with wallet-api. Receive shows the same one where the
    // build serves the chain of the session, regtest: only one of the test switch set (CONTRIBUTING.md, "The switch set
    // of a run").
    const { bitcoin: address } = await waitFor(
      'wallet-api loc to store the addresses of the account',
      () => registeredAddresses(account!.wallet_account_id),
      (addresses) => addresses.bitcoin !== undefined,
    );
    expect(address).toMatch(/^bcrt1q/);
    if (runSwitchSet() === 'test') {
      expect(await openReceiveAddress(page)).toBe(address);
      await backToDesk(page, 'Receive');
    }
    const finishes: string[] = [];
    page.on('request', (request) => {
      if (new URL(request.url()).pathname.endsWith('/v1/wallet/revoke/finish')) finishes.push(request.url());
    });

    const rows = await openBlockSheet(page);
    expect(rows.map((row) => [row.id, row.lastActive])).toEqual([[credentialId, true]]);
    const step = await wordsFromWarning(page);
    // The step asks for the passkey, not for a password. The page of the glass design names only a password that comes
    // first, so it says nothing of the passkey.
    if (glassOn()) await expect(step.getByText(PASSKEY_HINT)).toHaveCount(0);
    else await expect(step.getByText(PASSKEY_HINT)).toBeVisible();
    await expect(page.getByText(PASSWORD_HINT)).toHaveCount(0);
    await expect(page.getByLabel('Password', { exact: true })).toHaveCount(0);
    await showWordsButton(step).click();
    const words = await mnemonicOf(await shownWords(step));
    // The words open this wallet: their first receive address is the wallet's own.
    expect(regtestReceiveAddress(words, 0)).toBe(address);

    await leaveWords(page, step);
    await expectDesk(page);
    // Nothing was blocked on the way.
    expect(finishes).toEqual([]);
    expect((await walletAccountOfCredential(credentialId))?.revoked_at).toBeNull();
  });

  test('for a password wallet the way to the words asks for the password, not the passkey, and the block then revokes it', async ({
    page,
  }) => {
    test.setTimeout(300_000);
    // The password wallet on both sides (the app switch and wallet-api's feature passwordWallet): while one is off,
    // passwordWalletOn proves that a passkey without PRF holds no wallet, and the case ends there.
    if (!(await passwordWalletOn(page, 'E2E last passkey password wallet'))) return;
    const warning = followAppSwitch('lastPasskeyWarning');
    // The feature of the wallet-api-locdev behind front-api-locdev, which this case runs against.
    const confirmation = await walletApiFeatureOn('lastPasskeyConfirmation');
    await allowHostedNames(page);
    const device = await installPrfAuthenticator(page, { prf: false });
    const origin = await ensureLocalBuildPage('locdev');
    await openWalletAt(page, origin);
    await registerPasswordWallet(page, 'E2E last passkey password wallet', PASSWORD);
    const credentialId = await device.onlyCredentialId();
    await accountOfDevice(credentialId, 'locdev');
    if (!warning) {
      return confirmation
        ? expectRefusalThenWarning(page, credentialId, 'locdev')
        : expectBlockWithoutWarning(page, credentialId, 'locdev');
    }
    const address = await openReceiveAddress(page);
    await backToDesk(page, 'Receive');

    const rows = await openBlockSheet(page);
    expect(rows.map((row) => [row.id, row.lastActive])).toEqual([[credentialId, true]]);
    // The warning of a password wallet names no PRF.
    await expect(page.getByTestId('passkey-revoke-last')).toContainText(ONLY_ONE, { timeout: 30_000 });
    await expect(blockStep(page)).not.toContainText(/PRF/);
    const step = await wordsFromWarning(page);
    // The texts name the password of the wallet, never the passkey's confirmation.
    await expect(page.getByText(PASSWORD_HINT)).toBeVisible();
    await expect(page.getByText(PASSKEY_HINT)).toHaveCount(0);
    const reveal = showWordsButton(step);
    await expect(reveal).toBeDisabled();

    // A wrong password shows no word; the right one shows this wallet's words.
    await page.getByLabel('Password', { exact: true }).fill('not the password 1');
    await reveal.click();
    await expect(page.getByRole('alert')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText(WRONG_PASSWORD)).toBeVisible();
    await expect(page.getByTestId('passkey-recovery-words')).toHaveCount(0);
    await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
    await reveal.click();
    const words = await mnemonicOf(await shownWords(step));
    expect(regtestReceiveAddress(words, 0)).toBe(address);
    await leaveWords(page, step);
    expect((await walletAccountOfCredential(credentialId, 'locdev'))?.revoked_at).toBeNull();

    // The block of the last passkey of the password wallet sends the confirmation, and wallet-api revokes it.
    await openBlockSheet(page);
    await expect(page.getByTestId('passkey-revoke-last')).toContainText(ONLY_ONE, { timeout: 30_000 });
    const finish = page.waitForRequest(REVOKE_FINISH);
    await page.getByLabel(CONFIRM).check();
    await blockButton(blockStep(page)).click();
    expect(((await finish).postDataJSON() as { confirmLast?: unknown }).confirmLast).toBe(true);
    await expect(page.getByText('The DFX Web Wallet was revoked.', { exact: true })).toBeVisible({ timeout: 30_000 });
    expect((await walletAccountOfCredential(credentialId, 'locdev'))?.revoked_at).not.toBeNull();
  });
});
