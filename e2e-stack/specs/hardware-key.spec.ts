/**
 * Staff hardware-key login (YubiKey): the staff sign-in screen (/hardware-key), the gate in front of the staff
 * areas and the admin page of the staff keys (/admin/hardware-keys), against the real API and database.
 *
 * The local signing helper is an external program on the staff Mac; fixtures/hardware-key.ts stands in for it with a
 * real Ed25519 key whose SSHSIG signatures the API verifies. A key of that helper is planted in hardware_key as the
 * starting state, because the helper cannot produce a Yubico attestation. Each case uses its own wallet: an account
 * holds at most one pending and one active key.
 *
 * The staff sign-in and the admin page ask for the proof at every level of the API's hardware-key login (the API's key
 * administration refuses a session without it). The gate of the other staff areas asks only while the API requires
 * the proof: its case skips while the level is off, and the pass-through case skips while it is not (the full stack
 * runs the loc level, stage 2: only an approved key proves). The cases tagged [stage 1] and [level off] run in the
 * level passes of full-stack-e2e.yml, which bring the stack up with the API's level lowered (E2E_HARDWARE_KEY_LEVEL,
 * the API's loc-only LOC_HARDWARE_KEY_LEVEL); there they fail unless the API reports that level, and in the shards
 * they skip (requireLevel). See docs/test-architecture.md.
 */

import type { Page } from '@playwright/test';
import { apiGet, expect, gotoWithSession, normPath, openScreen, queryOne, test } from './fixtures';
import { apiPost, apiPut } from './fixtures/api-client';
import { authToken } from './fixtures/auth';
import { cleanupCreatedData, createUser } from './fixtures/factories';
import {
  createFakeHardwareKey,
  FakeHelperState,
  loginStaff,
  plantHardwareKey,
  proveAnyStaffSession,
  serveFakeHelper,
  tokenClaims,
} from './fixtures/hardware-key';
import { testChainAttestation } from './fixtures/hardware-key-attestation';
import type { HardwareKeyStaffWallet } from './fixtures/test-data';

// the screen of the gate (one per state); the staff screen behind it is hardware-key-gate-content
const GATE_SCREEN = 'section[data-testid^="hardware-key-gate-"]';

async function proofRequired(jwt: string): Promise<boolean> {
  let status = 0;
  const answer = await apiGet<{ required?: boolean }>('auth/hardwareKey/status', {
    jwt,
    expectOk: false,
    onStatus: (s) => (status = s),
  }).catch(() => undefined);
  return status === 200 && answer?.required === true;
}

/** The level of the API's hardware-key login, from its status (Off, Registered or Approved). */
async function apiLevel(jwt: string): Promise<string | undefined> {
  return (await apiGet<{ level?: string }>('auth/hardwareKey/status', { jwt })).level;
}

/**
 * The guard of a case tagged for a lowered level. In a level pass of full-stack-e2e.yml (E2E_HARDWARE_KEY_LEVEL set)
 * the API must report that level, else the case fails: a pass whose API ignored the level would otherwise skip every
 * case and stay green. Elsewhere (the shards, at the loc level) the case skips unless the API runs that level.
 */
async function requireLevel(jwt: string, level: 'Registered' | 'Off', where: string): Promise<void> {
  const reported = await apiLevel(jwt);
  if (process.env.E2E_HARDWARE_KEY_LEVEL) {
    expect(process.env.E2E_HARDWARE_KEY_LEVEL, 'the pass runs the cases of its own level only').toBe(level);
    expect(reported, 'the level the API reports in this pass').toBe(level);
    return;
  }
  test.skip(reported !== level, `runs in the ${where} pass of full-stack-e2e.yml`);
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

/** The compliance dashboard is on screen, with no screen of the gate left over it. */
async function expectComplianceDashboard(page: Page): Promise<void> {
  await waitForPath(page, '/compliance', 'the compliance dashboard opens after the proof');
  await expect(page.getByText('Database search', { exact: true })).toBeVisible({ timeout: 15000 });
  await expect(page.locator(GATE_SCREEN)).toHaveCount(0);
}

/** A staff session whose stand-in helper the case changes while the page runs. */
async function staffWithHelper(
  page: Page,
  walletIndex: HardwareKeyStaffWallet,
  status: 'Pending' | 'Active' | 'Rejected' | 'Revoked',
  mode: FakeHelperState['mode'] = 'ok',
) {
  const session = await loginStaff(walletIndex);
  const key = createFakeHardwareKey();
  const keyId = await plantHardwareKey(session.account, key, status);
  const helper: FakeHelperState = { key, mode };
  const signed = await serveFakeHelper(page, helper);
  return { ...session, key, keyId, helper, signed };
}

/** Opens the staff sign-in (it asks for the proof in every position of the switch) and confirms once. */
async function confirmOnStaffSignIn(page: Page, jwt: string): Promise<void> {
  await gotoWithSession(page, '/hardware-key', jwt);
  await expect(page.getByRole('heading', { name: 'Confirm with your YubiKey' })).toBeVisible();
  await page.getByRole('button', { name: 'Confirm with YubiKey' }).click();
}

async function keyStatus(id: number): Promise<string | undefined> {
  return (await queryOne<{ status: string }>('SELECT status FROM hardware_key WHERE id = $1', [id]))?.status;
}

async function keyCount(account: number): Promise<number> {
  const row = await queryOne<{ n: string }>('SELECT count(*) AS n FROM hardware_key WHERE "userDataId" = $1', [
    account,
  ]);
  return Number(row?.n ?? 0);
}

async function openMenuEntry(page: Page, label: string): Promise<void> {
  await page.getByRole('button', { name: 'Open menu' }).click();
  await page.locator('#dfx-navigation-menu').getByText(label, { exact: true }).click();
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

  test('/hardware-key sends the RealUnit role to the home page after the proof, not to the dashboard', async ({
    page,
  }) => {
    const staff = await staffWithKey(page, 78);
    const visited: string[] = [];
    page.on('framenavigated', (frame) => {
      if (frame === page.mainFrame()) visited.push(normPath(new URL(frame.url()).pathname));
    });

    await gotoWithSession(page, '/hardware-key', staff.jwt);
    await proveWithHardwareKey(page);

    await waitForPath(page, '/', 'the RealUnit role has no staff area while the dashboard leaves it out');
    expect(staff.signed).toEqual(['login@api.dfx.swiss']);
    await page.waitForTimeout(1000);
    expect(normPath(new URL(page.url()).pathname)).toBe('/');
    // the guard of /realunit would send it home as well; the proof must not open the dashboard on the way
    expect(visited.filter((path) => path.startsWith('/realunit'))).toEqual([]);
  });

  test('the gate of a staff area signs in with the approved key while the API requires the proof', async ({ page }) => {
    const staff = await staffWithKey(page, 81);
    test.skip(!(await proofRequired(staff.jwt)), 'the API of this stack does not require the hardware-key proof');

    await gotoWithSession(page, '/compliance', staff.jwt);
    await proveWithHardwareKey(page);

    await expectComplianceDashboard(page);
    await expect.poll(() => loginRecorded(staff.keyId)).toBe(true);
  });

  test.describe('guided states', () => {
    test('waits for the approval and signs in by itself once an admin approved the key', async ({ page }) => {
      const staff = await staffWithHelper(page, 90, 'Pending');
      // the actor of the approval is another admin, with a proven session of their own
      const admin = await loginStaff(91);
      const adminJwt = await proveAnyStaffSession(admin.jwt);

      await confirmOnStaffSignIn(page, staff.jwt);
      await expect(page.getByRole('heading', { name: 'Waiting for approval' })).toBeVisible({ timeout: 15000 });
      await expect(page.locator(GATE_SCREEN)).toContainText(staff.key.fingerprint);

      await apiPut(`hardwareKey/${staff.keyId}/approve`, undefined, { jwt: adminJwt });

      // the waiting screen checks again by itself (every 10 s) and signs in without another click
      await waitForPath(page, '/compliance', 'the sign-in continues by itself after the approval');
      await expectComplianceDashboard(page);
      expect(staff.signed).toEqual(['login@api.dfx.swiss']);
      await expect.poll(() => loginRecorded(staff.keyId)).toBe(true);
    });

    test('a rejected key shows why and offers to register another YubiKey', async ({ page }) => {
      const staff = await staffWithHelper(page, 92, 'Rejected');

      await confirmOnStaffSignIn(page, staff.jwt);

      await expect(page.getByRole('heading', { name: 'Your YubiKey was not approved' })).toBeVisible({
        timeout: 15000,
      });
      await expect(page.locator(GATE_SCREEN)).toContainText(staff.key.fingerprint);
      await expect(page.getByRole('button', { name: 'Register another YubiKey' })).toBeVisible();
      expect(staff.signed).toEqual([]);
    });

    test('a revoked key shows that it is blocked and offers to register another YubiKey', async ({ page }) => {
      const staff = await staffWithHelper(page, 93, 'Revoked');

      await confirmOnStaffSignIn(page, staff.jwt);

      await expect(page.getByRole('heading', { name: 'Your YubiKey was blocked' })).toBeVisible({ timeout: 15000 });
      await expect(page.getByRole('button', { name: 'Register another YubiKey' })).toBeVisible();
      expect(staff.signed).toEqual([]);
    });

    test('another YubiKey is named, and the registered one signs in by itself once plugged in', async ({ page }) => {
      const staff = await staffWithHelper(page, 94, 'Active');
      const registered = staff.key;
      staff.helper.key = createFakeHardwareKey();

      await confirmOnStaffSignIn(page, staff.jwt);
      await expect(page.getByRole('heading', { name: 'This is not your registered YubiKey' })).toBeVisible({
        timeout: 15000,
      });
      await expect(page.locator(GATE_SCREEN)).toContainText(registered.fingerprint);
      expect(staff.signed).toEqual([]);

      staff.helper.key = registered;

      await expectComplianceDashboard(page);
      expect(staff.signed).toEqual(['login@api.dfx.swiss']);
    });

    test('asks to plug in the YubiKey and continues by itself once it is there', async ({ page }) => {
      const staff = await staffWithHelper(page, 95, 'Active', 'no-key');

      await confirmOnStaffSignIn(page, staff.jwt);
      await expect(page.getByRole('heading', { name: 'Plug in your YubiKey' })).toBeVisible({ timeout: 15000 });

      staff.helper.mode = 'ok';

      await expectComplianceDashboard(page);
      await expect.poll(() => loginRecorded(staff.keyId)).toBe(true);
    });

    test('names the missing DFX YubiKey app and continues by itself once it runs', async ({ page }) => {
      const staff = await staffWithHelper(page, 96, 'Active', 'down');

      await confirmOnStaffSignIn(page, staff.jwt);
      await expect(page.getByRole('heading', { name: 'The DFX YubiKey app is not running' })).toBeVisible({
        timeout: 15000,
      });

      staff.helper.mode = 'ok';

      await expectComplianceDashboard(page);
      await expect.poll(() => loginRecorded(staff.keyId)).toBe(true);
    });

    test('a status error of the DFX YubiKey app asks to plug in the YubiKey and continues by itself', async ({
      page,
    }) => {
      const staff = await staffWithHelper(page, 74, 'Active', 'status-error');

      await confirmOnStaffSignIn(page, staff.jwt);
      await expect(page.getByRole('heading', { name: 'Plug in your YubiKey' })).toBeVisible({ timeout: 15000 });

      staff.helper.mode = 'ok';

      await expectComplianceDashboard(page);
      await expect.poll(() => loginRecorded(staff.keyId)).toBe(true);
    });

    test('a signature the DFX YubiKey app refuses gets its own screen and is asked again only on request', async ({
      page,
    }) => {
      const staff = await staffWithHelper(page, 99, 'Active', 'deny-sign');
      await page.clock.install();

      await confirmOnStaffSignIn(page, staff.jwt);
      const refused = page.getByRole('heading', { name: 'The DFX YubiKey app refused the request' });
      await expect(refused).toBeVisible({ timeout: 15000 });
      expect(staff.helper.signRequests).toBe(1);

      // longer than the automatic retry of a connection problem (15 s): a refusal is not asked again by itself
      await page.clock.fastForward(20_000);
      await expect(refused).toBeVisible();
      expect(staff.helper.signRequests).toBe(1);
      expect(await loginRecorded(staff.keyId)).toBe(false);

      staff.helper.mode = 'ok';
      await page.getByRole('button', { name: 'Try again' }).click();

      await expectComplianceDashboard(page);
      expect(staff.signed).toEqual(['login@api.dfx.swiss']);
      await expect.poll(() => loginRecorded(staff.keyId)).toBe(true);
    });

    test('registers the plugged-in YubiKey, waits for the approval and signs in with it', async ({ page }) => {
      const { jwt, account } = await loginStaff(75);
      const key = createFakeHardwareKey();
      const serial = 31000000 + account;
      const helper: FakeHelperState = { key, mode: 'ok', attestation: testChainAttestation(key, serial) };
      const signed = await serveFakeHelper(page, helper);
      // the actor of the approval is another admin, with a proven session of their own
      const admin = await loginStaff(76);
      const adminJwt = await proveAnyStaffSession(admin.jwt);

      await confirmOnStaffSignIn(page, jwt);
      await expect(page.getByRole('heading', { name: 'Register this YubiKey' })).toBeVisible({ timeout: 15000 });
      await page.getByRole('button', { name: 'Register this YubiKey' }).click();

      // the API checked the attestation against this run's test chain and stored the key as Pending
      await expect(page.getByRole('heading', { name: 'Waiting for approval' })).toBeVisible({ timeout: 15000 });
      await expect(page.locator(GATE_SCREEN)).toContainText(key.fingerprint);
      const stored = await queryOne<{ id: number; status: string; serial: string }>(
        'SELECT id, status, serial FROM hardware_key WHERE "userDataId" = $1 AND fingerprint = $2',
        [account, key.fingerprint],
      );
      if (!stored) throw new Error('the registration stored no key');
      expect(stored.status).toBe('Pending');
      expect(Number(stored.serial)).toBe(serial);

      await apiPut(`hardwareKey/${stored.id}/approve`, undefined, { jwt: adminJwt });

      // the waiting screen checks again by itself and signs in with the approved key
      await expectComplianceDashboard(page);
      expect(signed).toEqual(['enrollment@api.dfx.swiss', 'login@api.dfx.swiss']);
      await expect.poll(() => loginRecorded(stored.id)).toBe(true);
    });

    test('"Register the plugged-in YubiKey instead" replaces the key waiting for approval', async ({ page }) => {
      const staff = await staffWithHelper(page, 77, 'Pending');
      const plugged = createFakeHardwareKey();
      staff.helper.key = plugged;
      staff.helper.attestation = testChainAttestation(plugged, 31000000 + staff.account);

      await confirmOnStaffSignIn(page, staff.jwt);
      await expect(page.getByRole('heading', { name: 'Waiting for approval' })).toBeVisible({ timeout: 15000 });
      await expect(page.locator(GATE_SCREEN)).toContainText(staff.key.fingerprint);
      await expect(page.getByText('The YubiKey plugged in is not the one waiting for approval.')).toBeVisible();
      await page.getByRole('button', { name: 'Register the plugged-in YubiKey instead' }).click();

      // the API stores the plugged-in key as Pending and revokes the one it replaces
      await expect(page.locator(GATE_SCREEN)).toContainText(plugged.fingerprint, { timeout: 15000 });
      await expect(page.getByRole('heading', { name: 'Waiting for approval' })).toBeVisible();
      await expect(page.getByText('The YubiKey plugged in is not the one waiting for approval.')).toHaveCount(0);
      const replacement = await queryOne<{ status: string }>(
        'SELECT status FROM hardware_key WHERE "userDataId" = $1 AND fingerprint = $2',
        [staff.account, plugged.fingerprint],
      );
      expect(replacement?.status).toBe('Pending');
      expect(await keyStatus(staff.keyId)).toBe('Revoked');
      expect(staff.signed).toEqual(['enrollment@api.dfx.swiss']);
    });

    test('a registration the API refuses shows why and writes no key', async ({ page }) => {
      const { jwt, account } = await loginStaff(70);
      const helper: FakeHelperState = { key: createFakeHardwareKey(), mode: 'ok' };
      const signed = await serveFakeHelper(page, helper);
      const registration = page.waitForResponse(
        (r) => new URL(r.url()).pathname.endsWith('/auth/hardwareKey') && r.request().method() === 'POST',
      );

      await confirmOnStaffSignIn(page, jwt);
      await expect(page.getByRole('heading', { name: 'Register this YubiKey' })).toBeVisible({ timeout: 15000 });
      await page.getByRole('button', { name: 'Register this YubiKey' }).click();

      // the API checks the enrollment challenge and its signature, then refuses the stand-in's attestation
      const answer = await registration;
      expect(answer.status()).toBe(400);
      expect(await answer.text()).toContain('HardwareKeyAttestationInvalid');
      await expect(page.getByRole('heading', { name: 'The YubiKey could not be registered' })).toBeVisible();
      expect(signed).toEqual(['enrollment@api.dfx.swiss']);
      expect(await keyCount(account)).toBe(0);
    });

    test('"Register another YubiKey" after a rejection runs the registration of the plugged-in key', async ({
      page,
    }) => {
      const staff = await staffWithHelper(page, 71, 'Rejected');
      staff.helper.key = createFakeHardwareKey();
      const registration = page.waitForResponse(
        (r) => new URL(r.url()).pathname.endsWith('/auth/hardwareKey') && r.request().method() === 'POST',
      );

      await confirmOnStaffSignIn(page, staff.jwt);
      await expect(page.getByRole('heading', { name: 'Your YubiKey was not approved' })).toBeVisible({
        timeout: 15000,
      });
      await page.getByRole('button', { name: 'Register another YubiKey' }).click();

      expect((await registration).status()).toBe(400);
      await expect(page.getByRole('heading', { name: 'The YubiKey could not be registered' })).toBeVisible();
      expect(staff.signed).toEqual(['enrollment@api.dfx.swiss']);
      expect(await keyCount(staff.account)).toBe(1);
      expect(await keyStatus(staff.keyId)).toBe('Rejected');
    });

    test('a sign-in that ran out leads to the login with "Sign in again"', async ({ page }) => {
      const staff = await staffWithHelper(page, 97, 'Active');
      const exp = tokenClaims(staff.jwt).exp;
      if (exp == null) throw new Error('the staff token has no expiry');
      await page.clock.install();

      await gotoWithSession(page, '/hardware-key', staff.jwt);
      await expect(page.getByRole('heading', { name: 'Confirm with your YubiKey' })).toBeVisible();
      // the browser's clock moves past the end of the sign-in token; the API's clock stays where it is
      await page.clock.fastForward(exp * 1000 - Date.now() + 60_000);

      await expect(page.getByRole('heading', { name: 'Please sign in again' })).toBeVisible();
      await page.getByRole('button', { name: 'Sign in again' }).click();

      await waitForPath(page, '/login', '"Sign in again" opens the login');
      expect(staff.signed).toEqual([]);
    });

    test('asks again shortly before the proof runs out, over the open page, and keeps it', async ({ page }) => {
      const staff = await staffWithHelper(page, 98, 'Active');
      await page.clock.install();
      const verified = page.waitForResponse((r) => r.url().includes('auth/hardwareKey/verify') && r.ok());

      await gotoWithSession(page, '/hardware-key', staff.jwt);
      await proveWithHardwareKey(page);
      const { accessToken } = (await (await verified).json()) as { accessToken: string };
      await expectComplianceDashboard(page);

      const exp = tokenClaims(accessToken).exp;
      if (exp == null) throw new Error('the proven token has no expiry');
      // nine minutes before the end of the proof: the renewal asks ten minutes before
      await page.clock.fastForward(exp * 1000 - Date.now() - 9 * 60_000);

      await expect(page.getByRole('heading', { name: 'Confirm with your YubiKey' })).toBeVisible();
      await expect(page.getByText('Your YubiKey confirmation runs out soon.', { exact: false })).toBeVisible();
      // the staff screen stays mounted behind the renewal, hidden
      await expect(page.getByText('Database search', { exact: true })).toBeHidden();
      await expect(page.getByTestId('hardware-key-gate-content')).toHaveCount(1);

      // back to the API's time before the renewal: the new proof runs twelve hours from the API's clock, and a browser
      // clock still ahead by almost that much would see the new proof as due for renewal at once
      await page.clock.setSystemTime(Date.now());
      await page.getByRole('button', { name: 'Confirm with YubiKey' }).click();

      await expectComplianceDashboard(page);
      expect(staff.signed).toEqual(['login@api.dfx.swiss', 'login@api.dfx.swiss']);
    });
  });

  // The cases of a lowered level of the API: the stage 1 and Off passes of full-stack-e2e.yml run them (--grep on the
  // tag in the title) against an API whose loc level LOC_HARDWARE_KEY_LEVEL lowered, and fail there unless the API
  // reports that level; in the shards they skip (requireLevel).
  test.describe('stage 1 of the API: a registered key works before its approval', () => {
    const skipUnlessStageOne = (jwt: string): Promise<void> => requireLevel(jwt, 'Registered', 'stage 1');

    test('[stage 1] a staff member without a key registers it on the staff sign-in and works with it at once', async ({
      page,
    }) => {
      const { jwt, account } = await loginStaff(68);
      await skipUnlessStageOne(jwt);
      const key = createFakeHardwareKey();
      const signed = await serveFakeHelper(page, { key, mode: 'ok', attestation: testChainAttestation(key, 31000068) });

      await confirmOnStaffSignIn(page, jwt);
      await expect(page.getByRole('heading', { name: 'Register this YubiKey' })).toBeVisible({ timeout: 15000 });
      await expect(page.locator(GATE_SCREEN)).toContainText('You can work with it at once');
      await page.getByRole('button', { name: 'Register this YubiKey' }).click();

      // no approval: the registered key signs in at once, and the open staff area says that it waits
      await expectComplianceDashboard(page);
      await expect(page.getByTestId('hardware-key-pending-notice')).toContainText(key.fingerprint);
      expect(signed).toEqual(['enrollment@api.dfx.swiss', 'login@api.dfx.swiss']);
      const stored = await queryOne<{ id: number; status: string }>(
        'SELECT id, status FROM hardware_key WHERE "userDataId" = $1 AND fingerprint = $2',
        [account, key.fingerprint],
      );
      expect(stored?.status).toBe('Pending');
      await expect.poll(() => loginRecorded(stored?.id as number)).toBe(true);
    });

    test('[stage 1] a key that waits for the approval opens the staff area, which says so also after a reload', async ({
      page,
    }) => {
      const staff = await staffWithHelper(page, 67, 'Pending');
      await skipUnlessStageOne(staff.jwt);

      await confirmOnStaffSignIn(page, staff.jwt);
      await expectComplianceDashboard(page);
      await expect(page.getByTestId('hardware-key-pending-notice')).toContainText(staff.key.fingerprint);
      await expect.poll(() => loginRecorded(staff.keyId)).toBe(true);

      await page.reload();
      await expect(page.getByTestId('hardware-key-pending-notice')).toBeVisible({ timeout: 15000 });
      expect(staff.signed).toEqual(['login@api.dfx.swiss']);
    });

    test('[stage 1] the next staff screen drops the notice once another admin approved the key', async ({ page }) => {
      const staff = await staffWithHelper(page, 65, 'Pending');
      await skipUnlessStageOne(staff.jwt);
      // the actor of the approval is an admin of another account, with a proven session of their own
      const admin = await loginStaff(69);
      const adminJwt = await proveAnyStaffSession(admin.jwt);

      await confirmOnStaffSignIn(page, staff.jwt);
      await expectComplianceDashboard(page);
      await expect(page.getByTestId('hardware-key-pending-notice')).toContainText(staff.key.fingerprint);

      await apiPut(`hardwareKey/${staff.keyId}/approve`, undefined, { jwt: adminJwt });
      expect(await keyStatus(staff.keyId)).toBe('Active');

      // the next staff screen of the same session, an in-app navigation without a reload: the gate asks the API again
      const statusRead = page.waitForResponse((r) => r.url().includes('auth/hardwareKey/status') && r.ok());
      await page.evaluate(() => {
        window.history.pushState({}, '', '/compliance/bank-tx/unassigned');
        window.dispatchEvent(new PopStateEvent('popstate'));
      });
      await waitForPath(page, '/compliance/bank-tx/unassigned', 'the in-app navigation opens the next staff screen');
      await statusRead;
      await expect(page.getByTestId('hardware-key-pending-notice')).toHaveCount(0, { timeout: 15000 });
      await expect(page.locator(GATE_SCREEN)).toHaveCount(0);
      // the same proven session: no second confirmation with the YubiKey
      expect(staff.signed).toEqual(['login@api.dfx.swiss']);
    });

    test('[stage 1] an admin whose own key waits opens the key administration but cannot decide', async ({ page }) => {
      const admin = await staffWithHelper(page, 62, 'Pending');
      await skipUnlessStageOne(admin.jwt);
      // a key of a staff member of another account, waiting for the approval
      const other = await createUser({ tag: 'hwkey-stage1-decide', role: 'Compliance' });
      const otherKey = createFakeHardwareKey();
      const otherKeyId = await plantHardwareKey(other.userDataId, otherKey, 'Pending');

      // the admin's own pending key proves the session at stage 1: the page opens, and says that the key waits
      await gotoWithSession(page, '/admin/hardware-keys', admin.jwt);
      await proveWithHardwareKey(page);
      await waitForPath(page, '/admin/hardware-keys', 'the key administration opens with the pending key');
      await expect(page.getByTestId('hardware-key-pending-notice')).toContainText(admin.key.fingerprint);
      const row = page
        .getByRole('region', { name: 'Waiting for approval' })
        .getByRole('row')
        .filter({ hasText: otherKey.fingerprint });
      await expect(row).toHaveCount(1);

      // the API refuses the decision of a pending proof (the key of another role is no bootstrap), and the page says why
      const decision = page.waitForResponse(
        (r) =>
          new URL(r.url()).pathname.endsWith(`/hardwareKey/${otherKeyId}/approve`) && r.request().method() === 'PUT',
      );
      await row.getByRole('button', { name: 'Approve' }).click();
      await page
        .getByRole('dialog', { name: 'Approve this YubiKey?' })
        .getByRole('button', { name: 'Approve' })
        .click();
      const answer = await decision;
      expect(answer.status()).toBe(403);
      expect(await answer.text()).toContain('HardwareKeyProofRequired');
      await expect(
        page.getByText(
          'Your own YubiKey is not approved yet. Only an administrator with an approved YubiKey can decide now.',
        ),
      ).toBeVisible();
      expect(await keyStatus(otherKeyId)).toBe('Pending');
      expect(admin.signed).toEqual(['login@api.dfx.swiss']);
    });

    test('[stage 1] the first factor alone does not replace a waiting key', async ({ page }) => {
      const staff = await staffWithHelper(page, 66, 'Pending');
      await skipUnlessStageOne(staff.jwt);

      let status = 0;
      const refusal = await apiPost<{ code?: string }>('auth/hardwareKey/enrollment/challenge', undefined, {
        jwt: staff.jwt,
        expectOk: false,
        onStatus: (s) => (status = s),
      });
      expect([status, refusal.code]).toEqual([403, 'HardwareKeyProofRequired']);
      expect(await keyStatus(staff.keyId)).toBe('Pending');
    });
  });

  test.describe('level off of the API', () => {
    test('[level off] the staff sign-in keeps a key waiting for the approval', async ({ page }) => {
      const staff = await staffWithHelper(page, 64, 'Pending');
      await requireLevel(staff.jwt, 'Off', 'Off');

      await confirmOnStaffSignIn(page, staff.jwt);
      await expect(page.getByRole('heading', { name: 'Waiting for approval' })).toBeVisible({ timeout: 15000 });
      await expect(page.locator(GATE_SCREEN)).toContainText(staff.key.fingerprint);
      expect(staff.signed).toEqual([]);
    });
  });

  test('[level off] a staff area opens without the gate while the API does not require the proof', async ({ page }) => {
    const { jwt } = await loginStaff(88);
    if (process.env.E2E_HARDWARE_KEY_LEVEL) await requireLevel(jwt, 'Off', 'Off');
    else test.skip(await proofRequired(jwt), 'the API of this stack requires the proof; the case above covers it');

    await openScreen(page, '/support/dashboard', jwt);

    await expect(page.getByRole('heading', { name: 'Your support overview' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Confirm with YubiKey' })).toHaveCount(0);
  });

  test.describe('menu', () => {
    test('"Staff sign-in" leads a pending staff session from the home page to the proof', async ({ page }) => {
      const staff = await staffWithKey(page, 72);
      test.skip(tokenClaims(staff.jwt).hardwareKeyUser == null, 'the login of this stack gives no pending token');

      await gotoWithSession(page, '/', staff.jwt);
      await openMenuEntry(page, 'Staff sign-in');

      await waitForPath(page, '/hardware-key', 'the menu entry opens the staff sign-in');
      await proveWithHardwareKey(page);
      await expectComplianceDashboard(page);
    });

    test('"Hardware keys" leads a proven admin to the key administration', async ({ page }) => {
      const admin = await staffWithKey(page, 73);

      await gotoWithSession(page, '/hardware-key', admin.jwt);
      await proveWithHardwareKey(page);
      await waitForPath(page, '/sitemap', 'the staff sign-in opens the admin home after the proof');
      await openMenuEntry(page, 'Hardware keys');

      await waitForPath(page, '/admin/hardware-keys', 'the menu entry opens the key administration');
      await expect(page.getByRole('heading', { name: 'Waiting for approval' })).toBeVisible();
      await expect(page.locator(GATE_SCREEN)).toHaveCount(0);
    });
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
    /** Opens the key administration with a proven admin session; returns the admin's account. */
    async function openAsProvenAdmin(page: Page, walletIndex: HardwareKeyStaffWallet): Promise<number> {
      const admin = await staffWithKey(page, walletIndex);

      await gotoWithSession(page, '/admin/hardware-keys', admin.jwt);
      await proveWithHardwareKey(page);
      await expect(page.getByRole('heading', { name: 'Waiting for approval' })).toBeVisible();
      return admin.account;
    }

    /** The account the API recorded as the approving admin of a key (hardware_key_event). */
    async function approverOf(keyId: number): Promise<number | undefined> {
      const row = await queryOne<{ actorId: number }>(
        `SELECT "actorId" FROM hardware_key_event WHERE "hardwareKeyId" = $1 AND action = 'Approved'`,
        [keyId],
      );
      return row?.actorId;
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

    test('approves a pending key after the confirmation and names the approving admin', async ({ page }) => {
      const pending = await plantStaffKey(83, 'Pending');
      const adminAccount = await openAsProvenAdmin(page, 82);

      await rowOf(page, 'Waiting for approval', pending.fingerprint).getByRole('button', { name: 'Approve' }).click();
      const dialog = page.getByRole('dialog', { name: 'Approve this YubiKey?' });
      await expect(dialog).toContainText(pending.fingerprint);
      await dialog.getByRole('button', { name: 'Approve' }).click();

      await expect.poll(() => keyStatus(pending.id)).toBe('Active');
      expect(await approverOf(pending.id)).toBe(adminAccount);
      const row = rowOf(page, 'Active keys', pending.fingerprint);
      await expect(row).toHaveCount(1);
      // the column "Approved by" names the admin (verified name of the staff accounts of this stack) with the time
      await expect(row.getByRole('cell').nth(6)).toContainText('E2E Test Staff');
    });

    test('never approves a key of the own account, neither on the page nor through the API', async ({ page }) => {
      const adminAccount = await openAsProvenAdmin(page, 79);
      const own = createFakeHardwareKey();
      const ownId = await plantHardwareKey(adminAccount, own, 'Pending');
      await page.reload();

      const row = rowOf(page, 'Waiting for approval', own.fingerprint);
      await expect(row).toContainText('Your own YubiKey: another administrator approves it.');
      await expect(row.getByRole('button', { name: 'Approve' })).toHaveCount(0);

      // the proven session of the page
      const proven = await authToken(page);
      expect(tokenClaims(proven as string).account).toBe(adminAccount);
      let status = 0;
      await apiPut(`hardwareKey/${ownId}/approve`, undefined, {
        jwt: proven as string,
        expectOk: false,
        onStatus: (s) => (status = s),
      }).catch(() => undefined);
      expect(status).toBe(403);
      expect(await keyStatus(ownId)).toBe('Pending');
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
