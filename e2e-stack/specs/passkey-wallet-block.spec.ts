/**
 * Blocking the passkey of the passkey wallet against the real wallet-api (measure M-05 "protect the last
 * passkey"). The stack is the one of passkey-wallet.spec.ts: the real frontend, wallet-api with its own Postgres
 * and a Chromium virtual authenticator with the PRF extension, so every block is a real WebAuthn ceremony that
 * wallet-api verifies.
 *
 * Owns no route: the /wallet routes are claimed by auth.spec.ts (registry/auth-account.ts).
 *
 * The frontend is built with the feature configuration loc, where the app's switch `lastPasskeyWarning` is on.
 * wallet-api runs with ENVIRONMENT=loc, where its feature `lastPasskeyConfirmation` is off until it is released
 * (wallet-api README, "Features"; loc follows Production). So this file checks what holds with the switch off:
 * - the last active passkey: the block sheet warns and its words button opens the recovery words (the ticked
 *   confirmation does not survive it); the block then sends `confirmLast: true` and revokes the passkey;
 * - an app that shows no warning (a request without `confirmLast`) still blocks the last passkey, so wallet-api can be
 *   deployed before the app;
 * - two active passkeys: no warning, the block goes without `confirmLast`, and only the signing passkey is revoked.
 * The refusal with 409 LastCredential and the sheet asking again are covered by the app's unit tests and the
 * handbook spec; the pull request that switches the feature on in loc changes the second case here to expect 409.
 *
 * What the tests plant:
 * - The request without `confirmLast` is the app's own request with the field removed (page.route).
 * - The second passkey of the account is a row in wallet-api's `passkey_credential` table. There is no way to add
 *   a second passkey yet (open decision E-27); the row never signs anything, it only counts as active.
 */

import { expect, test } from './fixtures';
import { installPrfAuthenticator, openWallet, registerWallet } from './fixtures/passkey-wallet';
import { setPriceMockMode, setWalletApiReachable, walletAccountOfCredential, walletDb } from './fixtures/wallet-api';

const ONLY_ONE =
  'This is your only passkey. After this, nothing opens this wallet in the DFX app. You can then reach your Bitcoin only with your 12 recovery words in another app.';
const REVOKE_FINISH = '**/v1/wallet/revoke/finish';

type RevokeFinishBody = { challengeId?: string; confirmLast?: unknown };

async function activeCredentials(walletAccountId: string): Promise<string[]> {
  const rows = await walletDb<{ credential_id: string }>(
    `SELECT credential_id FROM passkey_credential WHERE wallet_account_id = $1 AND revoked_at IS NULL ORDER BY credential_id`,
    [walletAccountId],
  );
  return rows.map((row) => row.credential_id);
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

    await page.getByRole('button', { name: 'Settings' }).click();
    await page.getByRole('button', { name: 'Block passkey' }).click();
    const warning = page.getByTestId('passkey-revoke-last');
    await expect(warning).toContainText(ONLY_ONE, { timeout: 30_000 });
    await expect(warning.getByRole('button', { name: 'Show recovery words now' })).toBeEnabled();

    // The words button opens the recovery words of this wallet; the confirmation ticked before it does not survive.
    await page.getByLabel('I understand that this cannot be undone.').check();
    await warning.getByRole('button', { name: 'Show recovery words now' }).click();
    const warnings = page.getByTestId('passkey-recovery-warnings').getByRole('checkbox');
    await expect(warnings).toHaveCount(6, { timeout: 30_000 });
    for (const box of await warnings.all()) await box.check();
    await page.getByRole('button', { name: 'Show recovery phrase' }).click();
    await expect(page.getByTestId('passkey-recovery-words').getByRole('listitem')).toHaveCount(12, { timeout: 30_000 });
    expect((await walletAccountOfCredential(credentialId))?.revoked_at).toBeNull();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('passkey-recovery-words')).toHaveCount(0);

    await page.getByRole('button', { name: 'Settings' }).click();
    await page.getByRole('button', { name: 'Block passkey' }).click();
    await expect(warning).toContainText(ONLY_ONE, { timeout: 30_000 });
    await expect(page.getByLabel('I understand that this cannot be undone.')).not.toBeChecked();

    const finish = page.waitForRequest(REVOKE_FINISH);
    await page.getByLabel('I understand that this cannot be undone.').check();
    await page.getByRole('button', { name: 'Block', exact: true }).click();
    expect(((await finish).postDataJSON() as RevokeFinishBody).confirmLast).toBe(true);
    await expect(page.getByText('The passkey wallet was revoked.', { exact: true })).toBeVisible({ timeout: 30_000 });
    expect((await walletAccountOfCredential(credentialId))?.revoked_at).not.toBeNull();
  });

  test('a block without the confirmation still revokes the last passkey while the feature is off', async ({ page }) => {
    test.setTimeout(180_000);
    const device = await installPrfAuthenticator(page);
    await openWallet(page);
    await registerWallet(page, 'E2E old client wallet');
    const credentialId = await device.onlyCredentialId();

    // The finish reaches wallet-api without confirmLast, as from an app that shows no warning.
    const answers: number[] = [];
    await page.route(REVOKE_FINISH, async (route) => {
      const { confirmLast: _dropped, ...rest } = route.request().postDataJSON() as RevokeFinishBody;
      const response = await route.fetch({ postData: JSON.stringify(rest) });
      answers.push(response.status());
      await route.fulfill({ response });
    });

    await page.getByRole('button', { name: 'Settings' }).click();
    await page.getByRole('button', { name: 'Block passkey' }).click();
    await page.getByLabel('I understand that this cannot be undone.').check();
    await page.getByRole('button', { name: 'Block', exact: true }).click();
    await expect(page.getByText('The passkey wallet was revoked.', { exact: true })).toBeVisible({ timeout: 30_000 });
    expect(answers).toEqual([200]);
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
    await page.getByRole('button', { name: 'Check passkey status' }).click();
    await expect(page.getByText('Passkeys on this account: 2.')).toBeVisible({ timeout: 30_000 });

    const finish = page.waitForRequest(REVOKE_FINISH);
    await page.getByRole('button', { name: 'Block passkey' }).click();
    await expect(page.getByText('This passkey will no longer open the wallet. This cannot be undone.')).toBeVisible({
      timeout: 30_000,
    });
    await expect(page.getByTestId('passkey-revoke-last')).toHaveCount(0);
    await page.getByLabel('I understand that this cannot be undone.').check();
    await page.getByRole('button', { name: 'Block', exact: true }).click();

    expect(((await finish).postDataJSON() as RevokeFinishBody).confirmLast).toBeUndefined();
    await expect(page.getByText('The passkey wallet was revoked.', { exact: true })).toBeVisible({ timeout: 30_000 });
    expect((await walletAccountOfCredential(credentialId))?.revoked_at).not.toBeNull();
    expect(await activeCredentials(account!.wallet_account_id)).toEqual([other]);
  });
});
