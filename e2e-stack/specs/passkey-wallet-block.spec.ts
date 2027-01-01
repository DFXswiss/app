/**
 * Blocking the passkey of the passkey wallet against the real wallet-api (measure M-05 "protect the last
 * passkey"). The stack is the one of passkey-wallet.spec.ts: the real frontend, wallet-api with its own Postgres
 * and a Chromium virtual authenticator with the PRF extension, so every block is a real WebAuthn ceremony that
 * wallet-api verifies.
 *
 * Owns no route: the /wallet routes are claimed by auth.spec.ts (registry/auth-account.ts).
 *
 * The frontend is built with the test switch set test.json; the spec needs the app's switch `lastPasskeyWarning`
 * on (src/config/features/test.json). wallet-api runs with ENVIRONMENT=loc and needs its feature
 * `lastPasskeyConfirmation` on (its value is in wallet-api's configuration of loc, README "Features"): it refuses a block of the last active passkey without `confirmLast: true` with 409 LastCredential, and
 * its credential list marks that passkey with `lastActive: true`. The app decides nothing itself: it warns from
 * `lastActive` and asks again on the 409. This file checks:
 * - the last active passkey: wallet-api marks it, the block sheet warns and its words button opens the recovery
 *   words (the ticked confirmation does not survive it); the block then sends `confirmLast: true` and revokes it;
 * - a block of the last passkey without `confirmLast`: wallet-api refuses it with 409 and the passkey stays active;
 *   the sheet shows the warning and an empty confirmation, and the confirmed block revokes the passkey;
 * - two active passkeys: no warning, the block goes without `confirmLast`, and only the signing passkey is revoked;
 * - the other passkey is revoked after the sheet opened without the warning: wallet-api refuses the block with 409,
 *   the sheet asks again, and the confirmed block revokes the last passkey.
 *
 * What the tests plant:
 * - The request without `confirmLast` is the app's own request with the field removed (page.route); wallet-api answers
 *   it, nothing is mocked.
 * - The second passkey of the account is a row in wallet-api's `passkey_credential` table, and its revocation is an
 *   update of that row. There is no way to add a second passkey yet (open decision E-27); the row never signs
 *   anything, it only counts as active.
 */

import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import {
  blockButton,
  blockStep,
  confirmWordsPoints,
  glassOn,
  installPrfAuthenticator,
  openSettingsGroup,
  openWallet,
  registerWallet,
  showWordsButton,
  shownWords,
  wordsStep,
} from './fixtures/passkey-wallet';
import { setPriceMockMode, setWalletApiReachable, walletAccountOfCredential, walletDb } from './fixtures/wallet-api';
import { NO_RECORDING } from './fixtures/no-recording';

// Recovery words or keys are on the page: a failure keeps no recording of it.
test.use(NO_RECORDING);

const ONLY_ONE =
  'This is your only passkey. After this, nothing opens this wallet in the DFX app. You can then reach your Bitcoin only with your 12 recovery words in another app.';
const NOW_ONLY_ONE = 'This is now your only passkey. Read the warning and confirm again.';
const CONFIRM = 'I understand that this cannot be undone.';
const REVOKE_FINISH = '**/v1/wallet/revoke/finish';
const CREDENTIALS = '/v1/wallet/credentials';

type RevokeFinishBody = { challengeId?: string; confirmLast?: unknown };
type CredentialRow = { id: string; revokedAt: string | null; lastActive: boolean };

async function activeCredentials(walletAccountId: string): Promise<string[]> {
  const rows = await walletDb<{ credential_id: string }>(
    `SELECT credential_id FROM passkey_credential WHERE wallet_account_id = $1 AND revoked_at IS NULL ORDER BY credential_id`,
    [walletAccountId],
  );
  return rows.map((row) => row.credential_id);
}

// Opens the block sheet and returns wallet-api's credential list that the sheet asked for.
async function openBlockSheet(page: Page): Promise<CredentialRow[]> {
  const list = page.waitForResponse((response) => new URL(response.url()).pathname.endsWith(CREDENTIALS));
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('button', { name: 'Danger zone' }).click();
  await page.getByRole('button', { name: 'Block passkey' }).click();
  const response = await list;
  expect(response.status()).toBe(200);
  return (await response.json()) as CredentialRow[];
}

// Every finish of this page reaches wallet-api; the first one without confirmLast. Returns wallet-api's statuses.
async function dropConfirmationOnce(page: Page): Promise<{ statuses: number[]; sent: unknown[] }> {
  const statuses: number[] = [];
  const sent: unknown[] = [];
  await page.route(REVOKE_FINISH, async (route) => {
    const body = route.request().postDataJSON() as RevokeFinishBody;
    const { confirmLast, ...rest } = body;
    const forward = statuses.length === 0 ? rest : body;
    sent.push(statuses.length === 0 ? undefined : confirmLast);
    const response = await route.fetch({ postData: JSON.stringify(forward) });
    statuses.push(response.status());
    await route.fulfill({ response });
  });
  return { statuses, sent };
}

test.describe('Passkey wallet: blocking the last passkey (M-05)', () => {
  test.beforeEach(async () => {
    await setWalletApiReachable(true);
    await setPriceMockMode('ok');
  });

  test('the sheet warns before the last passkey is blocked and blocks it with the confirmation', async ({ page }) => {
    test.setTimeout(180_000);
    const device = await installPrfAuthenticator(page);
    await openWallet(page);
    await registerWallet(page, 'E2E last passkey wallet');
    const credentialId = await device.onlyCredentialId();
    expect((await walletAccountOfCredential(credentialId))?.revoked_at).toBeNull();

    const rows = await openBlockSheet(page);
    expect(rows.map((row) => [row.id, row.revokedAt, row.lastActive])).toEqual([[credentialId, null, true]]);
    const warning = page.getByTestId('passkey-revoke-last');
    await expect(warning).toContainText(ONLY_ONE, { timeout: 30_000 });
    await expect(warning.getByRole('button', { name: 'Show recovery words now' })).toBeEnabled();

    // The words button opens the recovery words of this wallet; the confirmation ticked before it does not survive.
    await page.getByLabel(CONFIRM).check();
    await warning.getByRole('button', { name: 'Show recovery words now' }).click();
    const words = wordsStep(page);
    await expect(words).toBeVisible({ timeout: 30_000 });
    await confirmWordsPoints(words);
    await showWordsButton(words).click();
    await shownWords(words);
    expect((await walletAccountOfCredential(credentialId))?.revoked_at).toBeNull();
    // Back of the words leads to the block page in the glass design; without it Escape closes the words over the desk.
    if (glassOn()) await words.getByRole('button', { name: 'Back', exact: true }).click();
    else await page.keyboard.press('Escape');
    await expect(page.getByTestId('passkey-recovery-words')).toHaveCount(0);

    if (glassOn()) await expect(blockStep(page)).toBeVisible();
    else await openBlockSheet(page);
    await expect(warning).toContainText(ONLY_ONE, { timeout: 30_000 });
    await expect(page.getByLabel(CONFIRM)).not.toBeChecked();

    const finish = page.waitForRequest(REVOKE_FINISH);
    await page.getByLabel(CONFIRM).check();
    await blockButton(blockStep(page)).click();
    expect(((await finish).postDataJSON() as RevokeFinishBody).confirmLast).toBe(true);
    await expect(page.getByText('The DFX Web Wallet was revoked.', { exact: true })).toBeVisible({ timeout: 30_000 });
    expect((await walletAccountOfCredential(credentialId))?.revoked_at).not.toBeNull();
  });

  test('wallet-api refuses the last passkey without the confirmation and the sheet asks again', async ({ page }) => {
    test.setTimeout(180_000);
    const device = await installPrfAuthenticator(page);
    await openWallet(page);
    await registerWallet(page, 'E2E refused block wallet');
    const credentialId = await device.onlyCredentialId();

    // The first finish reaches wallet-api without confirmLast, as from an app that shows no warning.
    const finishes = await dropConfirmationOnce(page);
    await openBlockSheet(page);
    await page.getByLabel(CONFIRM).check();
    await blockButton(blockStep(page)).click();

    const dialog = blockStep(page);
    await expect(dialog.getByRole('alert')).toHaveText(NOW_ONLY_ONE, { timeout: 30_000 });
    expect(finishes.statuses).toEqual([409]);
    expect((await walletAccountOfCredential(credentialId))?.revoked_at).toBeNull();
    await expect(dialog.getByTestId('passkey-revoke-last')).toContainText(ONLY_ONE);
    await expect(dialog.getByLabel(CONFIRM)).not.toBeChecked();
    await expect(blockButton(dialog)).toBeDisabled();

    await dialog.getByLabel(CONFIRM).check();
    await blockButton(dialog).click();
    await expect(page.getByText('The DFX Web Wallet was revoked.', { exact: true })).toBeVisible({ timeout: 30_000 });
    expect(finishes.statuses).toEqual([409, 200]);
    expect(finishes.sent).toEqual([undefined, true]);
    expect((await walletAccountOfCredential(credentialId))?.revoked_at).not.toBeNull();
  });

  test('with a second active passkey the block needs no confirmation and keeps the other passkey', async ({ page }) => {
    test.setTimeout(180_000);
    const device = await installPrfAuthenticator(page);
    await openWallet(page);
    await registerWallet(page, 'E2E second passkey wallet');
    const credentialId = await device.onlyCredentialId();
    const account = await walletAccountOfCredential(credentialId);
    const other = `e2e-second-${Date.now()}`;
    await walletDb(
      `INSERT INTO passkey_credential (wallet_account_id, credential_id, public_key, user_handle)
       SELECT wallet_account_id, $2, public_key, user_handle FROM passkey_credential WHERE credential_id = $1`,
      [credentialId, other],
    );

    await page.getByRole('button', { name: 'Settings' }).click();
    await openSettingsGroup(page, 'Help');
    await page.getByRole('button', { name: 'Check passkey status' }).click();
    await expect(page.getByText('Passkeys on this account: 2.')).toBeVisible({ timeout: 30_000 });

    const finish = page.waitForRequest(REVOKE_FINISH);
    const list = page.waitForResponse((response) => new URL(response.url()).pathname.endsWith(CREDENTIALS));
    await page.getByRole('button', { name: 'Danger zone' }).click();
    await page.getByRole('button', { name: 'Block passkey' }).click();
    const rows = (await (await list).json()) as CredentialRow[];
    expect(rows.map((row) => row.lastActive)).toEqual([false, false]);
    await expect(page.getByText('This passkey will no longer open the wallet. This cannot be undone.')).toBeVisible({
      timeout: 30_000,
    });
    await expect(page.getByTestId('passkey-revoke-last')).toHaveCount(0);
    await page.getByLabel(CONFIRM).check();
    await blockButton(blockStep(page)).click();

    expect(((await finish).postDataJSON() as RevokeFinishBody).confirmLast).toBeUndefined();
    await expect(page.getByText('The DFX Web Wallet was revoked.', { exact: true })).toBeVisible({ timeout: 30_000 });
    expect((await walletAccountOfCredential(credentialId))?.revoked_at).not.toBeNull();
    expect(await activeCredentials(account!.wallet_account_id)).toEqual([other]);
  });

  test('the other passkey is revoked after the sheet opened: wallet-api refuses, the sheet asks again', async ({
    page,
  }) => {
    test.setTimeout(180_000);
    const device = await installPrfAuthenticator(page);
    await openWallet(page);
    await registerWallet(page, 'E2E raced block wallet');
    const credentialId = await device.onlyCredentialId();
    const account = await walletAccountOfCredential(credentialId);
    const other = `e2e-raced-${Date.now()}`;
    await walletDb(
      `INSERT INTO passkey_credential (wallet_account_id, credential_id, public_key, user_handle)
       SELECT wallet_account_id, $2, public_key, user_handle FROM passkey_credential WHERE credential_id = $1`,
      [credentialId, other],
    );

    const statuses: number[] = [];
    const sent: unknown[] = [];
    await page.route(REVOKE_FINISH, async (route) => {
      sent.push((route.request().postDataJSON() as RevokeFinishBody).confirmLast);
      const response = await route.fetch();
      statuses.push(response.status());
      await route.fulfill({ response });
    });

    const rows = await openBlockSheet(page);
    expect(rows.map((row) => row.lastActive)).toEqual([false, false]);
    await expect(page.getByText('This passkey will no longer open the wallet. This cannot be undone.')).toBeVisible({
      timeout: 30_000,
    });
    await expect(page.getByTestId('passkey-revoke-last')).toHaveCount(0);

    // The other passkey is blocked elsewhere while the sheet is open: this one is now the last active passkey.
    await walletDb(`UPDATE passkey_credential SET revoked_at = now() WHERE credential_id = $1`, [other]);
    await page.getByLabel(CONFIRM).check();
    await blockButton(blockStep(page)).click();

    const dialog = blockStep(page);
    await expect(dialog.getByRole('alert')).toHaveText(NOW_ONLY_ONE, { timeout: 30_000 });
    expect(statuses).toEqual([409]);
    expect(sent).toEqual([undefined]);
    expect(await activeCredentials(account!.wallet_account_id)).toEqual([credentialId]);
    await expect(dialog.getByTestId('passkey-revoke-last')).toContainText(ONLY_ONE);
    await expect(dialog.getByLabel(CONFIRM)).not.toBeChecked();

    await dialog.getByLabel(CONFIRM).check();
    await blockButton(dialog).click();
    await expect(page.getByText('The DFX Web Wallet was revoked.', { exact: true })).toBeVisible({ timeout: 30_000 });
    expect(statuses).toEqual([409, 200]);
    expect(sent).toEqual([undefined, true]);
    expect(await activeCredentials(account!.wallet_account_id)).toEqual([]);
  });
});
