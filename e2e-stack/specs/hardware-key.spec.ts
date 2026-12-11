/**
 * Staff hardware-key login (YubiKey), stage 1: the staff sign-in screen (/hardware-key), the gate in front of the staff
 * areas and the admin page of the staff keys (/admin/hardware-keys), against the real API and database.
 *
 * The local signing helper is an external program on the staff Mac; fixtures/hardware-key.ts stands in for it with a
 * real Ed25519 key whose SSHSIG signatures the API verifies. When the helper answers, the gate proves the session by
 * itself: no button, no touch. A key of that helper is planted in hardware_key as the starting state where a case needs
 * one; a registration case gives the stand-in an attestation of this run's test chain. Each case uses its own wallet.
 *
 * The WebAuthn fallback (helper not reachable) needs a secure context in the browser: on this stack's app host
 * (http://frontend.e2e.test, plain http on a host other than localhost) the browser offers no WebAuthn, and the gate
 * would stop at its browser check before asking the API. The WebAuthn cases therefore open the page through the
 * loopback forwarder (PASSKEY_PAGE_ORIGIN, http://localhost:3001), a secure context. The API takes its WebAuthn origin
 * from SERVICES_URL (http://frontend.e2e.test), which is neither https nor localhost, so it has none and answers its
 * WebAuthn routes with HardwareKeyWebAuthnUnavailable (503); these cases check that the gate then ends on an
 * explanation, not a dead end. No WebAuthn ceremony runs here: it is covered by the API's flow spec (virtual
 * authenticator) and the app's unit tests.
 *
 * The staff sign-in and the admin page ask for the proof in every position of the API's hardwareKeyLogin switch (the
 * API's key administration refuses a session without it). The gate of the other staff areas asks only while the API
 * requires the proof: its case skips while the switch is off, and the pass-through case skips while it is on (the
 * full stack runs with it on). See docs/test-architecture.md.
 */

import type { Page } from '@playwright/test';
import { apiGet, expect, gotoWithSession, normPath, openScreen, queryOne, test } from './fixtures';
import { cleanupCreatedData, createUser } from './fixtures/factories';
import {
  createFakeCredentialId,
  createFakeHardwareKey,
  FakeHelperState,
  loginStaff,
  plantHardwareKey,
  serveFakeHelper,
  tokenClaims,
} from './fixtures/hardware-key';
import { testChainAttestation } from './fixtures/hardware-key-attestation';
import type { HardwareKeyStaffWallet } from './fixtures/test-data';
import { ensurePasskeyPage, PASSKEY_PAGE_ORIGIN } from './passkey-virtual-authenticator';

// the WebAuthn cases need a secure context: the staff sign-in through the loopback forwarder (see the header)
const SECURE_SIGN_IN = `${PASSKEY_PAGE_ORIGIN}/hardware-key?lang=en`;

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

async function waitForPath(page: Page, expected: string, message: string): Promise<void> {
  await expect.poll(() => normPath(new URL(page.url()).pathname), { message, timeout: 15000 }).toBe(expected);
}

/** A staff session with an active key in the stand-in helper of this page. */
async function staffWithKey(page: Page, walletIndex: HardwareKeyStaffWallet) {
  const session = await loginStaff(walletIndex);
  const key = createFakeHardwareKey();
  const keyId = await plantHardwareKey(session.account, key, 'Active');
  const signed = await serveFakeHelper(page, key);
  return { ...session, keyId, signed };
}

/** The proof runs by itself through the stand-in helper: no screen of the gate stays. */
async function provenByHelper(page: Page): Promise<void> {
  await expect(page.getByTestId('hardware-key-gate-content')).toHaveCount(1, { timeout: 15000 });
  await expect(page.locator(GATE_SCREEN)).toHaveCount(0, { timeout: 15000 });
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

  test('/hardware-key proves a staff member through the helper by itself and opens the staff area', async ({
    page,
  }) => {
    const staff = await staffWithKey(page, 80);

    await gotoWithSession(page, '/hardware-key', staff.jwt);

    await waitForPath(page, '/compliance', 'the staff sign-in opens the compliance dashboard after the proof');
    expect(staff.signed).toEqual(['login@api.dfx.swiss']);
    await expect.poll(() => loginRecorded(staff.keyId)).toBe(true);
    await expect(page.getByRole('button', { name: 'Confirm with YubiKey' })).toHaveCount(0);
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

    await waitForPath(page, '/', 'the RealUnit role has no staff area while the dashboard leaves it out');
    expect(staff.signed).toEqual(['login@api.dfx.swiss']);
    await page.waitForTimeout(1000);
    expect(normPath(new URL(page.url()).pathname)).toBe('/');
    // the guard of /realunit would send it home as well; the proof must not open the dashboard on the way
    expect(visited.filter((path) => path.startsWith('/realunit'))).toEqual([]);
  });

  test('the gate of a staff area signs in with the active key while the API requires the proof', async ({ page }) => {
    const staff = await staffWithKey(page, 81);
    test.skip(!(await proofRequired(staff.jwt)), 'the API of this stack does not require the hardware-key proof');

    await gotoWithSession(page, '/compliance', staff.jwt);

    await expectComplianceDashboard(page);
    await expect.poll(() => loginRecorded(staff.keyId)).toBe(true);
  });

  test.describe('guided states', () => {
    test('adds the plugged-in YubiKey through the helper and signs in with it at once, without an approval', async ({
      page,
    }) => {
      const { jwt, account } = await loginStaff(75);
      const key = createFakeHardwareKey();
      const serial = 31000000 + account;
      const helper: FakeHelperState = { key, mode: 'ok', attestation: testChainAttestation(key, serial) };
      const signed = await serveFakeHelper(page, helper);

      await gotoWithSession(page, '/hardware-key', jwt);

      // the API checked the attestation against this run's test chain and stored the key Active
      await expectComplianceDashboard(page);
      expect(signed).toEqual(['enrollment@api.dfx.swiss', 'login@api.dfx.swiss']);
      const stored = await queryOne<{ id: number; status: string; serial: string; method: string }>(
        'SELECT id, status, serial, method FROM hardware_key WHERE "userDataId" = $1 AND fingerprint = $2',
        [account, key.fingerprint],
      );
      if (!stored) throw new Error('the registration stored no key');
      expect(stored.status).toBe('Active');
      expect(stored.method).toBe('PivSshSignature');
      expect(Number(stored.serial)).toBe(serial);
      await expect.poll(() => loginRecorded(stored.id)).toBe(true);
      await expect(page.getByText('Waiting for approval')).toHaveCount(0);
    });

    test('a revoked key: the person adds a new YubiKey through the helper as the first key again', async ({ page }) => {
      const staff = await staffWithHelper(page, 93, 'Revoked');
      const plugged = createFakeHardwareKey();
      staff.helper.key = plugged;
      staff.helper.attestation = testChainAttestation(plugged, 31000000 + staff.account);

      await gotoWithSession(page, '/hardware-key', staff.jwt);

      await expectComplianceDashboard(page);
      expect(staff.signed).toEqual(['enrollment@api.dfx.swiss', 'login@api.dfx.swiss']);
      expect(await keyStatus(staff.keyId)).toBe('Revoked');
      expect(await keyCount(staff.account)).toBe(2);
    });

    test('a key registered Pending before stage 1 is replaced by the plugged-in YubiKey, without an approval', async ({
      page,
    }) => {
      const staff = await staffWithHelper(page, 77, 'Pending');
      const plugged = createFakeHardwareKey();
      staff.helper.key = plugged;
      staff.helper.attestation = testChainAttestation(plugged, 31000000 + staff.account);

      await gotoWithSession(page, '/hardware-key', staff.jwt);

      await expectComplianceDashboard(page);
      expect(await keyStatus(staff.keyId)).toBe('Revoked');
      const replacement = await queryOne<{ status: string }>(
        'SELECT status FROM hardware_key WHERE "userDataId" = $1 AND fingerprint = $2',
        [staff.account, plugged.fingerprint],
      );
      expect(replacement?.status).toBe('Active');
    });

    // adding a key is always free (owner decision 2026-12-10): the helper adds an unknown YubiKey to the account; the
    // stand-in of this stack has no genuine attestation, so the API refuses it
    test('another YubiKey is added only when genuine, and the registered one signs in once plugged in', async ({
      page,
    }) => {
      const staff = await staffWithHelper(page, 94, 'Active');
      const registered = staff.key;
      staff.helper.key = createFakeHardwareKey();

      await gotoWithSession(page, '/hardware-key', staff.jwt);
      await expect(page.getByRole('heading', { name: 'This is not a genuine YubiKey' })).toBeVisible({
        timeout: 15000,
      });
      expect(await loginRecorded(staff.keyId)).toBe(false);

      staff.helper.key = registered;
      await page.getByRole('button', { name: 'Try again' }).click();

      await expectComplianceDashboard(page);
      await expect.poll(() => loginRecorded(staff.keyId)).toBe(true);
    });

    test('asks to plug in the YubiKey and continues by itself once it is there', async ({ page }) => {
      const staff = await staffWithHelper(page, 95, 'Active', 'no-key');

      await gotoWithSession(page, '/hardware-key', staff.jwt);
      await expect(page.getByRole('heading', { name: 'Plug in your YubiKey' })).toBeVisible({ timeout: 15000 });

      staff.helper.mode = 'ok';

      await expectComplianceDashboard(page);
      await expect.poll(() => loginRecorded(staff.keyId)).toBe(true);
    });

    test('a key set up for the helper only is no dead end: the browser offers to add the YubiKey', async ({ page }) => {
      const staff = await staffWithHelper(page, 96, 'Active', 'down');
      await ensurePasskeyPage();

      await gotoWithSession(page, SECURE_SIGN_IN, staff.jwt);
      await expect(page.getByRole('heading', { name: 'Add your YubiKey' })).toBeVisible({ timeout: 15000 });
      await expect(page.getByText('Your YubiKey is not added for this browser yet.', { exact: false })).toBeVisible();
      const options = page.waitForResponse((r) => r.url().includes('auth/hardwareKey/webAuthn/registration/options'));
      await page.getByRole('button', { name: 'Add this YubiKey' }).click();

      // the first factor may add a key to an account that has one (no HardwareKeyProofRequired); the API of this
      // stack has no WebAuthn origin (SERVICES_URL is plain http on a host other than localhost), so it answers
      // WebAuthnUnavailable
      expect((await options).status()).toBe(503);
      await expect(page.getByRole('heading', { name: 'This browser cannot use your YubiKey' })).toBeVisible();

      // the helper starts: the gate continues by itself
      staff.helper.mode = 'ok';
      await expectComplianceDashboard(page);
      await expect.poll(() => loginRecorded(staff.keyId)).toBe(true);
    });

    test('without the helper, an account without a key is offered the browser touch, not a dead end', async ({
      page,
    }) => {
      const { jwt, account } = await loginStaff(70);
      await serveFakeHelper(page, { key: createFakeHardwareKey(), mode: 'down' });
      await ensurePasskeyPage();

      await gotoWithSession(page, SECURE_SIGN_IN, jwt);
      await expect(page.getByRole('heading', { name: 'Add your YubiKey' })).toBeVisible({ timeout: 15000 });
      const options = page.waitForResponse((r) => r.url().includes('auth/hardwareKey/webAuthn/registration/options'));
      await page.getByRole('button', { name: 'Add this YubiKey' }).click();

      // the API of this stack has no WebAuthn origin (SERVICES_URL is plain http on a host other than localhost)
      expect((await options).status()).toBe(503);
      await expect(page.getByRole('heading', { name: 'This browser cannot use your YubiKey' })).toBeVisible();
      expect(await keyCount(account)).toBe(0);
    });

    // adding a further YubiKey is always free: the confirm screen of an account with a WebAuthn credential offers it
    test('without the helper, an account with a WebAuthn key may add another YubiKey from the confirm screen', async ({
      page,
    }) => {
      const { jwt, account } = await loginStaff(90);
      const webAuthnKeyId = await plantHardwareKey(account, createFakeHardwareKey(), 'Active', {
        credentialId: createFakeCredentialId(),
      });
      await serveFakeHelper(page, { key: createFakeHardwareKey(), mode: 'down' });
      await ensurePasskeyPage();

      await gotoWithSession(page, SECURE_SIGN_IN, jwt);
      await expect(page.getByRole('heading', { name: 'Confirm with your YubiKey' })).toBeVisible({ timeout: 15000 });
      await expect(page.getByRole('button', { name: 'Confirm with YubiKey' })).toBeVisible();
      const options = page.waitForResponse((r) => r.url().includes('auth/hardwareKey/webAuthn/registration/options'));
      await page.getByRole('button', { name: 'Add this YubiKey' }).click();

      // the first factor may add a key to an account that has one; the API of this stack has no WebAuthn origin
      // (SERVICES_URL is plain http on a host other than localhost), so it answers WebAuthnUnavailable
      expect((await options).status()).toBe(503);
      await expect(page.getByRole('heading', { name: 'This browser cannot use your YubiKey' })).toBeVisible();
      expect(await keyCount(account)).toBe(1);
      expect(await keyStatus(webAuthnKeyId)).toBe('Active');
      expect(await loginRecorded(webAuthnKeyId)).toBe(false);
    });

    test('a status error of the DFX YubiKey app asks to plug in the YubiKey and continues by itself', async ({
      page,
    }) => {
      const staff = await staffWithHelper(page, 74, 'Active', 'status-error');

      await gotoWithSession(page, '/hardware-key', staff.jwt);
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

      await gotoWithSession(page, '/hardware-key', staff.jwt);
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

    test('a registration the API refuses shows that the key is no genuine YubiKey and writes no key', async ({
      page,
    }) => {
      const { jwt, account } = await loginStaff(71);
      const helper: FakeHelperState = { key: createFakeHardwareKey(), mode: 'ok' };
      const signed = await serveFakeHelper(page, helper);
      const registration = page.waitForResponse(
        (r) => new URL(r.url()).pathname.endsWith('/auth/hardwareKey') && r.request().method() === 'POST',
      );

      await gotoWithSession(page, '/hardware-key', jwt);

      // the API checks the enrollment challenge and its signature, then refuses the stand-in's attestation
      const answer = await registration;
      expect(answer.status()).toBe(400);
      expect(await answer.text()).toContain('HardwareKeyAttestationInvalid');
      await expect(page.getByRole('heading', { name: 'This is not a genuine YubiKey' })).toBeVisible();
      expect(signed).toEqual(['enrollment@api.dfx.swiss']);
      expect(await keyCount(account)).toBe(0);
    });

    test('a sign-in that ran out leads to the login with "Sign in again"', async ({ page }) => {
      const staff = await staffWithHelper(page, 97, 'Active', 'down');
      const exp = tokenClaims(staff.jwt).exp;
      if (exp == null) throw new Error('the staff token has no expiry');
      await page.clock.install();
      await ensurePasskeyPage();

      await gotoWithSession(page, SECURE_SIGN_IN, staff.jwt);
      await expect(page.getByRole('heading', { name: 'Add your YubiKey' })).toBeVisible({ timeout: 15000 });
      // the browser's clock moves past the end of the sign-in token; the API's clock stays where it is
      await page.clock.fastForward(exp * 1000 - Date.now() + 60_000);

      await expect(page.getByRole('heading', { name: 'Please sign in again' })).toBeVisible();
      await page.getByRole('button', { name: 'Sign in again' }).click();

      await waitForPath(page, '/login', '"Sign in again" opens the login');
      expect(staff.signed).toEqual([]);
    });

    test('renews the proof through the helper by itself shortly before it runs out, and keeps the page', async ({
      page,
    }) => {
      const staff = await staffWithHelper(page, 98, 'Active');
      await page.clock.install();
      const verified = page.waitForResponse((r) => r.url().includes('auth/hardwareKey/verify') && r.ok());

      await gotoWithSession(page, '/hardware-key', staff.jwt);
      const { accessToken } = (await (await verified).json()) as { accessToken: string };
      await expectComplianceDashboard(page);

      const exp = tokenClaims(accessToken).exp;
      if (exp == null) throw new Error('the proven token has no expiry');
      const renewed = page.waitForResponse((r) => r.url().includes('auth/hardwareKey/verify') && r.ok());
      // back to the API's time right after the renewal fires: the new proof runs twelve hours from the API's clock
      await page.clock.fastForward(exp * 1000 - Date.now() - 9 * 60_000);
      await page.clock.setSystemTime(Date.now());

      await renewed;
      await expectComplianceDashboard(page);
      // the first proof and at least one renewal, all through the helper, none with a click
      expect(staff.signed.length).toBeGreaterThanOrEqual(2);
      expect(new Set(staff.signed)).toEqual(new Set(['login@api.dfx.swiss']));
    });
  });

  test('a staff area opens without the gate while the API does not require the proof', async ({ page }) => {
    const { jwt } = await loginStaff(88);
    test.skip(await proofRequired(jwt), 'the API of this stack requires the proof; the case above covers it');

    await openScreen(page, '/support/dashboard', jwt);

    await expect(page.getByRole('heading', { name: 'Your support overview' })).toBeVisible();
    await expect(page.locator(GATE_SCREEN)).toHaveCount(0);
  });

  test.describe('menu', () => {
    test('"Staff sign-in" leads a pending staff session from the home page to the proof', async ({ page }) => {
      const staff = await staffWithKey(page, 72);
      test.skip(tokenClaims(staff.jwt).hardwareKeyUser == null, 'the login of this stack gives no pending token');

      await gotoWithSession(page, '/', staff.jwt);
      await openMenuEntry(page, 'Staff sign-in');

      await waitForPath(page, '/compliance', 'the menu entry opens the staff sign-in, which proves by itself');
      await expectComplianceDashboard(page);
    });

    test('"Hardware keys" leads a proven admin to the key administration', async ({ page }) => {
      const admin = await staffWithKey(page, 73);

      await gotoWithSession(page, '/hardware-key', admin.jwt);
      await waitForPath(page, '/sitemap', 'the staff sign-in opens the admin home after the proof');
      await openMenuEntry(page, 'Hardware keys');

      await waitForPath(page, '/admin/hardware-keys', 'the menu entry opens the key administration');
      await expect(page.getByRole('heading', { name: 'Active keys' })).toBeVisible();
      await expect(page.locator(GATE_SCREEN)).toHaveCount(0);
    });
  });

  test('/admin/hardware-keys is denied to a non-admin role', async ({ page }) => {
    const staff = await staffWithKey(page, 89);

    await gotoWithSession(page, '/admin/hardware-keys', staff.jwt);
    // while the API requires the proof, the gate proves first (by itself); the page's role check follows the proof

    await waitForPath(page, '/', 'only Admin may open the hardware-key administration');
  });

  test.describe('admin page', () => {
    async function openAsProvenAdmin(page: Page, walletIndex: HardwareKeyStaffWallet): Promise<void> {
      const admin = await staffWithKey(page, walletIndex);

      await gotoWithSession(page, '/admin/hardware-keys', admin.jwt);
      await provenByHelper(page);
      await expect(page.getByRole('heading', { name: 'Active keys' })).toBeVisible();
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

    test('approves a key registered Pending before stage 1 after the confirmation', async ({ page }) => {
      const pending = await plantStaffKey(83, 'Pending');
      await openAsProvenAdmin(page, 82);

      await rowOf(page, 'Waiting for approval', pending.fingerprint).getByRole('button', { name: 'Approve' }).click();
      const dialog = page.getByRole('dialog', { name: 'Approve this YubiKey?' });
      await expect(dialog).toContainText(pending.fingerprint);
      await dialog.getByRole('button', { name: 'Approve' }).click();

      await expect.poll(() => keyStatus(pending.id)).toBe('Active');
      await expect(rowOf(page, 'Active keys', pending.fingerprint)).toHaveCount(1);
    });

    test('rejects a key registered Pending before stage 1 after the confirmation', async ({ page }) => {
      const pending = await plantStaffKey(85, 'Pending');
      await openAsProvenAdmin(page, 84);

      await rowOf(page, 'Waiting for approval', pending.fingerprint).getByRole('button', { name: 'Reject' }).click();
      await page.getByRole('dialog', { name: 'Reject this YubiKey?' }).getByRole('button', { name: 'Reject' }).click();

      await expect.poll(() => keyStatus(pending.id)).toBe('Rejected');
      await expect(rowOf(page, 'Waiting for approval', pending.fingerprint)).toHaveCount(0);
    });

    test('revokes an active key (a lost YubiKey) after the confirmation', async ({ page }) => {
      const active = await plantStaffKey(87, 'Active');
      await openAsProvenAdmin(page, 86);

      await rowOf(page, 'Active keys', active.fingerprint).getByRole('button', { name: 'Revoke' }).click();
      await page.getByRole('dialog', { name: 'Revoke this YubiKey?' }).getByRole('button', { name: 'Revoke' }).click();

      await expect.poll(() => keyStatus(active.id)).toBe('Revoked');
      await expect(rowOf(page, 'Active keys', active.fingerprint)).toHaveCount(0);
    });
  });
});
