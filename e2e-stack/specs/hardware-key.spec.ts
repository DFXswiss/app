/**
 * Staff hardware-key login (YubiKey): the staff sign-in screen (/hardware-key), the gate in front of the staff
 * areas and the admin page of the staff keys (/admin/hardware-keys), against the real API and database.
 *
 * The API decides whether a session needs the proof (GET /v1/auth/hardwareKey/status). The cases that need the
 * hardware-key routes of the API (status, list, approve, reject) run only against an API that serves them; against
 * an API without them they are skipped with that reason, and the gate lets every session through (the API enforces
 * the roles itself). See the reality declaration in docs/test-architecture.md.
 */

import { apiGet, expect, gotoWithSession, loginAs, normPath, openScreen, queryOne, test } from './fixtures';
import { cleanupCreatedData, createUser } from './fixtures/factories';

interface StaffKey {
  id: number;
  fingerprint: string;
  status: string;
}

async function hardwareKeyRoutesServed(jwt: string): Promise<boolean> {
  let status = 0;
  await apiGet('auth/hardwareKey/status', { jwt, expectOk: false, onStatus: (s) => (status = s) });
  return status !== 404;
}

async function waitForPath(page: import('@playwright/test').Page, expected: string, message: string): Promise<void> {
  await expect.poll(() => normPath(new URL(page.url()).pathname), { message, timeout: 15000 }).toBe(expected);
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

    await gotoWithSession(page, '/hardware-key', jwt);

    await waitForPath(page, '/compliance', 'a Compliance session opens the compliance dashboard');
  });

  test('a staff area opens for a staff session the API does not ask a proof of', async ({ page }) => {
    const { jwt } = await loginAs('Support');

    await openScreen(page, '/support/dashboard', jwt);

    await expect(page.getByRole('heading', { name: 'Your support overview' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Confirm with YubiKey' })).toHaveCount(0);
  });

  test('/admin/hardware-keys is denied to a non-admin role', async ({ page }) => {
    const { jwt } = await loginAs('Compliance');

    await gotoWithSession(page, '/admin/hardware-keys', jwt);

    await waitForPath(page, '/', 'only Admin may open the hardware-key administration');
  });

  test('/admin/hardware-keys lists the keys of the API and approves a pending one', async ({ page }) => {
    const { jwt } = await loginAs('Admin');
    test.skip(!(await hardwareKeyRoutesServed(jwt)), 'the API of this stack does not serve the hardware-key routes');

    // starting state: a pending key of a staff account, as a self-registration leaves it
    const pending = await apiGet<StaffKey[]>('hardwareKey?status=Pending', { jwt });

    await openScreen(page, '/admin/hardware-keys', jwt);
    await expect(page.getByRole('heading', { name: 'Waiting for approval' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Active keys' })).toBeVisible();

    const key = pending[0];
    test.skip(!key, 'no pending key in this stack to approve');

    const row = page.getByRole('row').filter({ hasText: key.fingerprint });
    await row.getByRole('button', { name: 'Approve' }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toContainText(key.fingerprint);
    await dialog.getByRole('button', { name: 'Approve' }).click();

    await expect
      .poll(
        async () =>
          (await queryOne<{ status: string }>('SELECT status FROM hardware_key WHERE id = $1', [key.id]))?.status,
      )
      .toBe('Active');
    await expect(page.getByRole('region', { name: 'Active keys' })).toContainText(key.fingerprint);
  });
});
