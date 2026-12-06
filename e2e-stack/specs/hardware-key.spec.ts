/**
 * Staff hardware-key login (YubiKey): the staff sign-in screen (/hardware-key), the gate in front of the staff
 * areas and the admin page of the staff keys (/admin/hardware-keys), against the real API and database.
 *
 * The local signing helper is an external program on the staff Mac; fixtures/hardware-key.ts stands in for it with a
 * real Ed25519 key whose SSHSIG signatures the API verifies. A key of that helper is planted in hardware_key as the
 * starting state, because the helper cannot produce a Yubico attestation. Each case uses its own wallet: an account
 * holds at most one pending and one active key.
 *
 * The staff sign-in and the admin page ask for the proof in every position of the API's hardwareKeyLogin switch (the
 * API's key administration refuses a session without it). The gate of the other staff areas asks only while the API
 * requires the proof: its case skips while the switch is off, and the pass-through case skips while it is on (the
 * paired stack runs with it on). See docs/test-architecture.md.
 */

import type { Page } from '@playwright/test';
import { apiGet, expect, gotoWithSession, normPath, openScreen, queryOne, test } from './fixtures';
import { cleanupCreatedData, createUser } from './fixtures/factories';
import { createFakeHardwareKey, loginStaff, plantHardwareKey, serveFakeHelper } from './fixtures/hardware-key';
import type { HardwareKeyStaffWallet } from './fixtures/test-data';

async function proofRequired(jwt: string): Promise<boolean> {
  let status = 0;
  const answer = await apiGet<{ required?: boolean }>('auth/hardwareKey/status', {
    jwt,
    expectOk: false,
    onStatus: (s) => (status = s),
  }).catch(() => undefined);
  return status === 200 && answer?.required === true;
}

async function waitForPath(page: Page, expected: string, message: string): Promise<void> {
  await expect.poll(() => normPath(new URL(page.url()).pathname), { message, timeout: 15000 }).toBe(expected);
}

/** A staff session with an approved key in the stand-in helper of this page. */
async function staffWithKey(page: Page, walletIndex: HardwareKeyStaffWallet) {
  const session = await loginStaff(walletIndex);
  const key = createFakeHardwareKey();
  const keyId = await plantHardwareKey(session.account, key, 'Active');
  const signed = await serveFakeHelper(page, key);
  return { ...session, keyId, signed };
}

/** Runs the guided proof in the browser: confirm, then the stand-in helper signs and the API verifies. */
async function proveWithHardwareKey(page: Page): Promise<void> {
  await expect(page.getByRole('heading', { name: 'Confirm with your YubiKey' })).toBeVisible();
  await page.getByRole('button', { name: 'Confirm with YubiKey' }).click();
  await expect(page.getByRole('heading', { name: 'Confirm with your YubiKey' })).toHaveCount(0, { timeout: 15000 });
}

async function keyStatus(id: number): Promise<string | undefined> {
  return (await queryOne<{ status: string }>('SELECT status FROM hardware_key WHERE id = $1', [id]))?.status;
}

async function loginRecorded(keyId: number): Promise<boolean> {
  return (await queryOne('SELECT id FROM hardware_key_login WHERE "hardwareKeyId" = $1', [keyId])) != null;
}

test.describe.configure({ mode: 'serial' });

test.describe('Staff hardware-key login', () => {
  test.afterAll(async () => {
    await cleanupCreatedData();
  });

  test('/hardware-key sends a customer back to the home page', async ({ page }) => {
    const customer = await createUser({ tag: 'hwkey-customer', language: 'EN' });

    await gotoWithSession(page, '/hardware-key', customer.jwt);

    await waitForPath(page, '/', 'a customer has no staff area to open');
  });

  test('/hardware-key leads a staff member through the proof to the staff area', async ({ page }) => {
    const staff = await staffWithKey(page, 80);

    await gotoWithSession(page, '/hardware-key', staff.jwt);
    await proveWithHardwareKey(page);

    await waitForPath(page, '/compliance', 'the staff sign-in opens the compliance dashboard after the proof');
    expect(staff.signed).toEqual(['login@api.dfx.swiss']);
    await expect.poll(() => loginRecorded(staff.keyId)).toBe(true);
  });

  test('the gate of a staff area signs in with the approved key while the API requires the proof', async ({ page }) => {
    const staff = await staffWithKey(page, 81);
    test.skip(!(await proofRequired(staff.jwt)), 'the API of this stack does not require the hardware-key proof');

    await gotoWithSession(page, '/compliance', staff.jwt);
    await proveWithHardwareKey(page);

    await waitForPath(page, '/compliance', 'the compliance dashboard opens after the proof');
    await expect.poll(() => loginRecorded(staff.keyId)).toBe(true);
  });

  test('a staff area opens without the gate while the API does not require the proof', async ({ page }) => {
    const { jwt } = await loginStaff(88);
    test.skip(await proofRequired(jwt), 'the API of this stack requires the proof; the case above covers it');

    await openScreen(page, '/support/dashboard', jwt);

    await expect(page.getByRole('heading', { name: 'Your support overview' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Confirm with YubiKey' })).toHaveCount(0);
  });

  test('/admin/hardware-keys is denied to a non-admin role', async ({ page }) => {
    const staff = await staffWithKey(page, 89);
    const required = await proofRequired(staff.jwt);

    await gotoWithSession(page, '/admin/hardware-keys', staff.jwt);
    // while the API requires the proof, the gate asks first; the page's role check follows the proof
    if (required) await proveWithHardwareKey(page);

    await waitForPath(page, '/', 'only Admin may open the hardware-key administration');
  });

  test.describe('admin page', () => {
    async function openAsProvenAdmin(page: Page, walletIndex: HardwareKeyStaffWallet): Promise<void> {
      const admin = await staffWithKey(page, walletIndex);

      await gotoWithSession(page, '/admin/hardware-keys', admin.jwt);
      await proveWithHardwareKey(page);
      await expect(page.getByRole('heading', { name: 'Waiting for approval' })).toBeVisible();
    }

    async function plantStaffKey(
      walletIndex: HardwareKeyStaffWallet,
      status: 'Pending' | 'Active',
    ): Promise<{ id: number; fingerprint: string }> {
      const { account } = await loginStaff(walletIndex);
      const key = createFakeHardwareKey();
      return { id: await plantHardwareKey(account, key, status), fingerprint: key.fingerprint };
    }

    function rowOf(page: Page, list: string, fingerprint: string) {
      return page.getByRole('region', { name: list }).getByRole('row').filter({ hasText: fingerprint });
    }

    test('approves a pending key after the confirmation', async ({ page }) => {
      const pending = await plantStaffKey(83, 'Pending');
      await openAsProvenAdmin(page, 82);

      await rowOf(page, 'Waiting for approval', pending.fingerprint).getByRole('button', { name: 'Approve' }).click();
      const dialog = page.getByRole('dialog', { name: 'Approve this YubiKey?' });
      await expect(dialog).toContainText(pending.fingerprint);
      await dialog.getByRole('button', { name: 'Approve' }).click();

      await expect.poll(() => keyStatus(pending.id)).toBe('Active');
      await expect(rowOf(page, 'Active keys', pending.fingerprint)).toHaveCount(1);
    });

    test('rejects a pending key after the confirmation', async ({ page }) => {
      const pending = await plantStaffKey(85, 'Pending');
      await openAsProvenAdmin(page, 84);

      await rowOf(page, 'Waiting for approval', pending.fingerprint).getByRole('button', { name: 'Reject' }).click();
      await page.getByRole('dialog', { name: 'Reject this YubiKey?' }).getByRole('button', { name: 'Reject' }).click();

      await expect.poll(() => keyStatus(pending.id)).toBe('Rejected');
      await expect(rowOf(page, 'Waiting for approval', pending.fingerprint)).toHaveCount(0);
    });

    test('revokes an active key after the confirmation', async ({ page }) => {
      const active = await plantStaffKey(87, 'Active');
      await openAsProvenAdmin(page, 86);

      await rowOf(page, 'Active keys', active.fingerprint).getByRole('button', { name: 'Revoke' }).click();
      await page.getByRole('dialog', { name: 'Revoke this YubiKey?' }).getByRole('button', { name: 'Revoke' }).click();

      await expect.poll(() => keyStatus(active.id)).toBe('Revoked');
      await expect(rowOf(page, 'Active keys', active.fingerprint)).toHaveCount(0);
    });
  });
});
