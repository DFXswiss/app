/**
 * Blocking the passkey of the passkey wallet against the real wallet-api (measure M-05 "protect the last
 * passkey"). The stack is the one of passkey-wallet.spec.ts: the real frontend, wallet-api with its own Postgres
 * and a Chromium virtual authenticator with the PRF extension, so every block is a real WebAuthn ceremony that
 * wallet-api verifies.
 *
 * Owns no route: the /wallet routes are claimed by auth.spec.ts (registry/auth-account.ts).
 *
 * The frontend is built with the switch set of the run; the cases follow the app's switch `lastPasskeyWarning` and
 * wallet-api's feature `lastPasskeyConfirmation` of the loc app's wallet-api, whose position they read at runtime (GET
 * /v1/wallet/config). While that feature is on, wallet-api refuses a block of the last active passkey without
 * `confirmLast: true` with 409 LastCredential, and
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
import { followSwitch, followWalletApiFeature } from './fixtures/feature-switches';
import { installPrfAuthenticator, openSettingsGroup, openWallet, registerWallet } from './fixtures/passkey-wallet';
import { recordRequests } from './fixtures/switch-off';
import {
  setPriceMockMode,
  setWalletApiReachable,
  walletAccountOfCredential,
  walletApiFeatures,
  walletDb,
} from './fixtures/wallet-api';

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

/**
 * The two switches of M-05 (fixtures/feature-switches.ts): the app's lastPasskeyWarning and wallet-api's
 * lastPasskeyConfirmation, as the wallet-api of the loc app really runs it (GET /v1/wallet/config).
 */
async function m05Switches(): Promise<{ warning: boolean; confirmation: boolean }> {
  const warning = followSwitch('lastPasskeyWarning');
  const confirmation = followWalletApiFeature(await walletApiFeatures(), 'lastPasskeyConfirmation');
  return { warning, confirmation };
}

/**
 * The switch lastPasskeyWarning off: the block sheet opens as the one without M-05: no warning, no button to the
 * recovery words and no request for the credential list; the block sends no confirmLast. Blocks the passkey: while
 * wallet-api's lastPasskeyConfirmation is off it revokes the last passkey at once; while it is on it refuses it with 409
 * LastCredential, the sheet then warns and asks again, and the confirmed block sends confirmLast and revokes it.
 */
async function blockWithoutWarning(page: Page, credentialId: string, confirmation: boolean): Promise<void> {
  const listed = recordRequests(page, [CREDENTIALS]);
  const statuses: number[] = [];
  const sent: unknown[] = [];
  await page.route(REVOKE_FINISH, async (route) => {
    sent.push((route.request().postDataJSON() as RevokeFinishBody).confirmLast);
    const response = await route.fetch();
    statuses.push(response.status());
    await route.fulfill({ response });
  });
  await page.getByRole('button', { name: 'Settings' }).click();
  await openSettingsGroup(page, 'Danger zone');
  await page.getByRole('button', { name: 'Block passkey' }).click();
  await expect(page.getByText('This passkey will no longer open the wallet. This cannot be undone.')).toBeVisible({
    timeout: 30_000,
  });
  await expect(page.getByTestId('passkey-revoke-last')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Show recovery words now' })).toHaveCount(0);
  await page.getByLabel(CONFIRM).check();
  await page.getByRole('button', { name: 'Block', exact: true }).click();
  if (confirmation) {
    const dialog = page.getByRole('dialog', { name: 'Block passkey' });
    await expect(dialog.getByRole('alert')).toHaveText(NOW_ONLY_ONE, { timeout: 30_000 });
    expect((await walletAccountOfCredential(credentialId))?.revoked_at).toBeNull();
    await dialog.getByLabel(CONFIRM).check();
    await dialog.getByRole('button', { name: 'Block', exact: true }).click();
  }
  await expect(page.getByText('The passkey wallet was revoked.', { exact: true })).toBeVisible({ timeout: 30_000 });
  expect(statuses).toEqual(confirmation ? [409, 200] : [200]);
  expect(sent).toEqual(confirmation ? [undefined, true] : [undefined]);
  expect(listed, 'requests for the credential list').toEqual([]);
  expect((await walletAccountOfCredential(credentialId))?.revoked_at).not.toBeNull();
}

test.describe('Passkey wallet: blocking the last passkey (M-05)', () => {
  test.beforeEach(async () => {
    await setWalletApiReachable(true);
    await setPriceMockMode('ok');
  });

  test('the sheet warns before the last passkey is blocked and blocks it with the confirmation', async ({ page }) => {
    test.setTimeout(180_000);
    const device = await installPrfAuthenticator(page);
    const { warning: warningOn, confirmation } = await m05Switches();
    await openWallet(page);
    await registerWallet(page, 'E2E last passkey wallet');
    const credentialId = await device.onlyCredentialId();
    expect((await walletAccountOfCredential(credentialId))?.revoked_at).toBeNull();
    if (!warningOn) {
      await blockWithoutWarning(page, credentialId, confirmation);
      return;
    }

    // wallet-api marks the last active passkey (lastActive) only while its lastPasskeyConfirmation is on.
    const statuses: number[] = [];
    if (!confirmation) {
      await page.route(REVOKE_FINISH, async (route) => {
        const response = await route.fetch();
        statuses.push(response.status());
        await route.fulfill({ response });
      });
    }
    const rows = await openBlockSheet(page);
    const warning = page.getByTestId('passkey-revoke-last');
    if (!confirmation) {
      // Off: no passkey is marked as the last active one, the sheet shows no warning, and the block revokes the last
      // passkey at once, without a refusal.
      expect(rows.map((row) => [row.id, row.revokedAt])).toEqual([[credentialId, null]]);
      expect(rows.some((row) => row.lastActive === true)).toBe(false);
      await expect(page.getByText('This passkey will no longer open the wallet. This cannot be undone.')).toBeVisible({
        timeout: 30_000,
      });
      await expect(warning).toHaveCount(0);
      await page.getByLabel(CONFIRM).check();
      await page.getByRole('button', { name: 'Block', exact: true }).click();
      await expect(page.getByText('The passkey wallet was revoked.', { exact: true })).toBeVisible({ timeout: 30_000 });
      expect(statuses).toEqual([200]);
      expect((await walletAccountOfCredential(credentialId))?.revoked_at).not.toBeNull();
      return;
    }
    expect(rows.map((row) => [row.id, row.revokedAt, row.lastActive])).toEqual([[credentialId, null, true]]);
    await expect(warning).toContainText(ONLY_ONE, { timeout: 30_000 });
    await expect(warning.getByRole('button', { name: 'Show recovery words now' })).toBeEnabled();

    // The words button opens the recovery words of this wallet; the confirmation ticked before it does not survive.
    await page.getByLabel(CONFIRM).check();
    await warning.getByRole('button', { name: 'Show recovery words now' }).click();
    const warnings = page.getByTestId('passkey-recovery-warnings').getByRole('checkbox');
    await expect(warnings).toHaveCount(6, { timeout: 30_000 });
    for (const box of await warnings.all()) await box.check();
    await page.getByRole('button', { name: 'Show recovery phrase' }).click();
    await expect(page.getByTestId('passkey-recovery-words').getByRole('listitem')).toHaveCount(12, { timeout: 30_000 });
    expect((await walletAccountOfCredential(credentialId))?.revoked_at).toBeNull();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('passkey-recovery-words')).toHaveCount(0);

    await openBlockSheet(page);
    await expect(warning).toContainText(ONLY_ONE, { timeout: 30_000 });
    await expect(page.getByLabel(CONFIRM)).not.toBeChecked();

    const finish = page.waitForRequest(REVOKE_FINISH);
    await page.getByLabel(CONFIRM).check();
    await page.getByRole('button', { name: 'Block', exact: true }).click();
    expect(((await finish).postDataJSON() as RevokeFinishBody).confirmLast).toBe(true);
    await expect(page.getByText('The passkey wallet was revoked.', { exact: true })).toBeVisible({ timeout: 30_000 });
    expect((await walletAccountOfCredential(credentialId))?.revoked_at).not.toBeNull();
  });

  test('wallet-api refuses the last passkey without the confirmation and the sheet asks again', async ({ page }) => {
    test.setTimeout(180_000);
    const device = await installPrfAuthenticator(page);
    await openWallet(page);
    await registerWallet(page, 'E2E refused block wallet');
    const credentialId = await device.onlyCredentialId();
    const { warning: warningOn, confirmation } = await m05Switches();
    if (!warningOn) {
      await blockWithoutWarning(page, credentialId, confirmation);
      return;
    }

    // The first finish reaches wallet-api without confirmLast, as from an app that shows no warning.
    const finishes = await dropConfirmationOnce(page);
    await openBlockSheet(page);
    await page.getByLabel(CONFIRM).check();
    await page.getByRole('button', { name: 'Block', exact: true }).click();
    if (!confirmation) {
      // wallet-api's lastPasskeyConfirmation off: it revokes the last passkey without the confirmation.
      await expect(page.getByText('The passkey wallet was revoked.', { exact: true })).toBeVisible({ timeout: 30_000 });
      expect(finishes.statuses).toEqual([200]);
      expect((await walletAccountOfCredential(credentialId))?.revoked_at).not.toBeNull();
      return;
    }

    const dialog = page.getByRole('dialog', { name: 'Block passkey' });
    await expect(dialog.getByRole('alert')).toHaveText(NOW_ONLY_ONE, { timeout: 30_000 });
    expect(finishes.statuses).toEqual([409]);
    expect((await walletAccountOfCredential(credentialId))?.revoked_at).toBeNull();
    await expect(dialog.getByTestId('passkey-revoke-last')).toContainText(ONLY_ONE);
    await expect(dialog.getByLabel(CONFIRM)).not.toBeChecked();
    await expect(dialog.getByRole('button', { name: 'Block', exact: true })).toBeDisabled();

    await dialog.getByLabel(CONFIRM).check();
    await dialog.getByRole('button', { name: 'Block', exact: true }).click();
    await expect(page.getByText('The passkey wallet was revoked.', { exact: true })).toBeVisible({ timeout: 30_000 });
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
    // The credential list is asked for only while the switch lastPasskeyWarning is on.
    const warningOn = followSwitch('lastPasskeyWarning');
    const listed = recordRequests(page, [CREDENTIALS]);
    const list = warningOn
      ? page.waitForResponse((response) => new URL(response.url()).pathname.endsWith(CREDENTIALS))
      : undefined;
    await page.getByRole('button', { name: 'Danger zone' }).click();
    await page.getByRole('button', { name: 'Block passkey' }).click();
    if (list) {
      const rows = (await (await list).json()) as CredentialRow[];
      expect(rows.map((row) => row.lastActive)).toEqual([false, false]);
    }
    await expect(page.getByText('This passkey will no longer open the wallet. This cannot be undone.')).toBeVisible({
      timeout: 30_000,
    });
    await expect(page.getByTestId('passkey-revoke-last')).toHaveCount(0);
    await page.getByLabel(CONFIRM).check();
    await page.getByRole('button', { name: 'Block', exact: true }).click();

    expect(((await finish).postDataJSON() as RevokeFinishBody).confirmLast).toBeUndefined();
    await expect(page.getByText('The passkey wallet was revoked.', { exact: true })).toBeVisible({ timeout: 30_000 });
    expect((await walletAccountOfCredential(credentialId))?.revoked_at).not.toBeNull();
    expect(await activeCredentials(account!.wallet_account_id)).toEqual([other]);
    if (!warningOn) expect(listed, 'requests for the credential list').toEqual([]);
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

    const { warning: warningOn, confirmation } = await m05Switches();
    if (!warningOn) {
      // Without the warning the sheet asks for no list; once the other passkey is revoked, this one is the last.
      await walletDb(`UPDATE passkey_credential SET revoked_at = now() WHERE credential_id = $1`, [other]);
      await blockWithoutWarning(page, credentialId, confirmation);
      expect(await activeCredentials(account!.wallet_account_id)).toEqual([]);
      return;
    }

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
    await page.getByRole('button', { name: 'Block', exact: true }).click();
    if (!confirmation) {
      // wallet-api's lastPasskeyConfirmation off: it revokes the now last passkey without asking again.
      await expect(page.getByText('The passkey wallet was revoked.', { exact: true })).toBeVisible({ timeout: 30_000 });
      expect(statuses).toEqual([200]);
      expect(await activeCredentials(account!.wallet_account_id)).toEqual([]);
      return;
    }

    const dialog = page.getByRole('dialog', { name: 'Block passkey' });
    await expect(dialog.getByRole('alert')).toHaveText(NOW_ONLY_ONE, { timeout: 30_000 });
    expect(statuses).toEqual([409]);
    expect(sent).toEqual([undefined]);
    expect(await activeCredentials(account!.wallet_account_id)).toEqual([credentialId]);
    await expect(dialog.getByTestId('passkey-revoke-last')).toContainText(ONLY_ONE);
    await expect(dialog.getByLabel(CONFIRM)).not.toBeChecked();

    await dialog.getByLabel(CONFIRM).check();
    await dialog.getByRole('button', { name: 'Block', exact: true }).click();
    await expect(page.getByText('The passkey wallet was revoked.', { exact: true })).toBeVisible({ timeout: 30_000 });
    expect(statuses).toEqual([409, 200]);
    expect(sent).toEqual([undefined, true]);
    expect(await activeCredentials(account!.wallet_account_id)).toEqual([]);
  });
});
