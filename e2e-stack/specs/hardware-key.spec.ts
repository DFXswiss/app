/**
 * Staff hardware-key login (YubiKey): the staff sign-in screen (/hardware-key), the gate in front of the staff
 * areas and the admin page of the staff keys (/admin/hardware-keys), against the real API and database.
 *
 * The local signing helper is an external program on the staff Mac; fixtures/hardware-key.ts stands in for it with a
 * real Ed25519 key whose SSHSIG signatures the API verifies. A key of that helper is planted in hardware_key as the
 * starting state, because the helper cannot produce a Yubico attestation.
 *
 * The API decides whether a session needs the proof (GET /v1/auth/hardwareKey/status). The cases of the guided proof
 * and of the admin actions need an API that serves the hardware-key routes and requires the proof; against an API
 * without that they are skipped with that reason. See the reality declaration in docs/test-architecture.md.
 */

import type { Page } from '@playwright/test';
import {
  apiGet,
  decodeJwtPayload,
  expect,
  gotoWithSession,
  loginAs,
  normPath,
  openScreen,
  queryOne,
  test,
} from './fixtures';
import { cleanupCreatedData, createUser } from './fixtures/factories';
import { createFakeHardwareKey, plantHardwareKey, serveFakeHelper } from './fixtures/hardware-key';

async function proofRequired(jwt: string): Promise<boolean> {
  let status = 0;
  const answer = await apiGet<{ required?: boolean }>('auth/hardwareKey/status', {
    jwt,
    expectOk: false,
    onStatus: (s) => (status = s),
  }).catch(() => undefined);
  return status === 200 && answer?.required === true;
}

function accountOf(jwt: string): number {
  const account = decodeJwtPayload(jwt).account;
  if (!account) throw new Error('the session has no account');
  return account;
}

async function waitForPath(page: Page, expected: string, message: string): Promise<void> {
  await expect.poll(() => normPath(new URL(page.url()).pathname), { message, timeout: 15000 }).toBe(expected);
}

/** Runs the guided proof in the browser: confirm, then the fake helper signs and the API verifies. */
async function proveWithHardwareKey(page: Page): Promise<void> {
  await expect(page.getByRole('heading', { name: 'Confirm with your YubiKey' })).toBeVisible();
  await page.getByRole('button', { name: 'Confirm with YubiKey' }).click();
  await expect(page.getByRole('heading', { name: 'Confirm with your YubiKey' })).toHaveCount(0, { timeout: 15000 });
}

async function keyStatus(id: number): Promise<string | undefined> {
  return (await queryOne<{ status: string }>('SELECT status FROM hardware_key WHERE id = $1', [id]))?.status;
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

  test('/hardware-key opens the staff area of the role once the session needs no further proof', async ({ page }) => {
    const { jwt } = await loginAs('Compliance');
    test.skip(await proofRequired(jwt), 'the API of this stack requires the proof; the next cases cover that');

    await gotoWithSession(page, '/hardware-key', jwt);

    await waitForPath(page, '/compliance', 'a Compliance session opens the compliance dashboard');
  });

  test('a staff area opens for a staff session the API does not ask a proof of', async ({ page }) => {
    const { jwt } = await loginAs('Support');
    test.skip(await proofRequired(jwt), 'the API of this stack requires the proof; the next cases cover that');

    await openScreen(page, '/support/dashboard', jwt);

    await expect(page.getByRole('heading', { name: 'Your support overview' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Confirm with YubiKey' })).toHaveCount(0);
  });

  test('/admin/hardware-keys is denied to a non-admin role', async ({ page }) => {
    const { jwt } = await loginAs('Compliance');
    test.skip(await proofRequired(jwt), 'the API of this stack requires the proof; the next cases cover that');

    await gotoWithSession(page, '/admin/hardware-keys', jwt);

    await waitForPath(page, '/', 'only Admin may open the hardware-key administration');
  });

  test('the gate signs in a staff member with an approved key and opens the staff area', async ({ page }) => {
    const { jwt } = await loginAs('Compliance');
    test.skip(!(await proofRequired(jwt)), 'the API of this stack does not require the hardware-key proof');
    const key = createFakeHardwareKey();
    const keyId = await plantHardwareKey(accountOf(jwt), key, 'Active');
    const signed = await serveFakeHelper(page, key);

    await gotoWithSession(page, '/compliance', jwt);
    await proveWithHardwareKey(page);

    await waitForPath(page, '/compliance', 'the compliance dashboard opens after the proof');
    expect(signed).toEqual(['login@api.dfx.swiss']);
    await expect
      .poll(async () => (await queryOne('SELECT id FROM hardware_key_login WHERE "hardwareKeyId" = $1', [keyId]))?.id)
      .toBeDefined();
  });

  test('/hardware-key leads a staff member through the proof to the staff area', async ({ page }) => {
    const { jwt } = await loginAs('Compliance');
    test.skip(!(await proofRequired(jwt)), 'the API of this stack does not require the hardware-key proof');
    const key = createFakeHardwareKey();
    await plantHardwareKey(accountOf(jwt), key, 'Active');
    await serveFakeHelper(page, key);

    await gotoWithSession(page, '/hardware-key', jwt);
    await proveWithHardwareKey(page);

    await waitForPath(page, '/compliance', 'the staff sign-in opens the compliance dashboard after the proof');
  });

  test.describe('admin page', () => {
    async function openAsProvenAdmin(page: Page): Promise<string> {
      const { jwt } = await loginAs('Admin');
      test.skip(!(await proofRequired(jwt)), 'the API of this stack does not require the hardware-key proof');
      const key = createFakeHardwareKey();
      await plantHardwareKey(accountOf(jwt), key, 'Active');
      await serveFakeHelper(page, key);

      await gotoWithSession(page, '/admin/hardware-keys', jwt);
      await proveWithHardwareKey(page);
      await expect(page.getByRole('heading', { name: 'Waiting for approval' })).toBeVisible();
      return jwt;
    }

    async function plantStaffKey(status: 'Pending' | 'Active'): Promise<{ id: number; fingerprint: string }> {
      const { jwt } = await loginAs('Support');
      const key = createFakeHardwareKey();
      return { id: await plantHardwareKey(accountOf(jwt), key, status), fingerprint: key.fingerprint };
    }

    test('approves a pending key after the confirmation', async ({ page }) => {
      const pending = await plantStaffKey('Pending');
      await openAsProvenAdmin(page);

      const row = page
        .getByRole('region', { name: 'Waiting for approval' })
        .getByRole('row')
        .filter({ hasText: pending.fingerprint });
      await row.getByRole('button', { name: 'Approve' }).click();
      const dialog = page.getByRole('dialog', { name: 'Approve this YubiKey?' });
      await expect(dialog).toContainText(pending.fingerprint);
      await dialog.getByRole('button', { name: 'Approve' }).click();

      await expect.poll(() => keyStatus(pending.id)).toBe('Active');
      await expect(page.getByRole('region', { name: 'Active keys' })).toContainText(pending.fingerprint);
    });

    test('rejects a pending key after the confirmation', async ({ page }) => {
      const pending = await plantStaffKey('Pending');
      await openAsProvenAdmin(page);

      const row = page
        .getByRole('region', { name: 'Waiting for approval' })
        .getByRole('row')
        .filter({ hasText: pending.fingerprint });
      await row.getByRole('button', { name: 'Reject' }).click();
      await page.getByRole('dialog', { name: 'Reject this YubiKey?' }).getByRole('button', { name: 'Reject' }).click();

      await expect.poll(() => keyStatus(pending.id)).toBe('Rejected');
      await expect(page.getByRole('region', { name: 'Waiting for approval' })).not.toContainText(pending.fingerprint);
    });

    test('revokes an active key after the confirmation', async ({ page }) => {
      const active = await plantStaffKey('Active');
      await openAsProvenAdmin(page);

      const row = page
        .getByRole('region', { name: 'Active keys' })
        .getByRole('row')
        .filter({ hasText: active.fingerprint });
      await row.getByRole('button', { name: 'Revoke' }).click();
      await page.getByRole('dialog', { name: 'Revoke this YubiKey?' }).getByRole('button', { name: 'Revoke' }).click();

      await expect.poll(() => keyStatus(active.id)).toBe('Revoked');
      await expect(page.getByRole('region', { name: 'Active keys' })).not.toContainText(active.fingerprint);
    });
  });
});
