import { expect, imagesLoaded, Page, Route, test } from './visual/fixtures';

/**
 * Handbook baselines: the hardware-key gate in front of the staff areas and the admin page of the staff YubiKeys.
 *
 * Routes: /compliance (as the example of a staff area behind the gate), /sitemap (renewal over an open screen),
 * /admin/hardware-keys. The API runs stage 2 (level Approved) unless a scenario names stage 1 (level Registered).
 *
 * Every API answer and the local signing helper (http://127.0.0.1:48217) are SYNTHETIC: the spec answers them with
 * page.route(...) only to bring each screen into the state it photographs. It proves nothing about the API; the real
 * test of the functions is e2e-stack/specs/hardware-key.spec.ts.
 */

const STAFF_ACCOUNT = 9001;
const FINGERPRINT = 'SHA256:q3H7Vb2kTq9N0yJm4sXcW1zLr8Pf6EaGd5UuKo2iBhY';
const OTHER_FINGERPRINT = 'SHA256:Zx9Lm2Qp7Rt4Vw1Ny6Bc3Df8Gh5Jk0Ls2Ae4Io6Uy8T';
const HELPER = 'http://127.0.0.1:48217';

type KeyState = 'None' | 'Pending' | 'Active' | 'Rejected' | 'Revoked';

interface Scenario {
  level?: 'Off' | 'Registered' | 'Approved'; // level of the API's hardware-key login (default Approved, stage 2)
  keyState?: KeyState;
  helper?: 'down' | 'no-key' | 'other-key' | 'slow-status' | 'slow-attestation' | 'deny-sign';
  challenge?: number; // HTTP status of the login challenge
  enroll?: number; // HTTP status of the registration
  keyList?: number; // HTTP status of the admin key list
  approve?: number; // HTTP status of the approval
  approveCode?: string; // code of a refused approval
  challengeCode?: string; // code of a refused login challenge
  enrollCode?: string; // code of a refused registration
  verifyCode?: string; // code of a refused verification (HTTP 401)
}

function jwt(claims: Record<string, unknown>): string {
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${encode({ alg: 'none', typ: 'JWT' })}.${encode({
    account: STAFF_ACCOUNT,
    user: STAFF_ACCOUNT,
    ...claims,
  })}.synthetic`;
}

const inSeconds = (seconds: number) => Math.floor(Date.now() / 1000) + seconds;
const pendingToken = () => jwt({ role: 'Account', hardwareKeyUser: STAFF_ACCOUNT, exp: inSeconds(600) });
const provenAdminToken = (seconds: number) => jwt({ role: 'Admin', hardwareKey: 1, exp: inSeconds(seconds) });

async function fulfillJson(route: Route, body: unknown, status = 200): Promise<void> {
  await route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
}

const staffKeys = {
  Pending: [
    {
      id: 11,
      userDataId: 4101,
      name: 'Test Compliance',
      mail: 'compliance@example.com',
      fingerprint: FINGERPRINT,
      serial: 31234567,
      firmware: '5.7.1',
      status: 'Pending',
      created: '2026-12-06T08:15:00.000Z',
    },
  ],
  Active: [
    {
      id: 7,
      userDataId: 4102,
      name: 'Test Support',
      mail: 'support@example.com',
      fingerprint: OTHER_FINGERPRINT,
      serial: 31234001,
      firmware: '5.7.2',
      status: 'Active',
      created: '2026-11-20T09:00:00.000Z',
      lastUsed: '2026-12-06T07:45:00.000Z',
      approval: {
        userDataId: 4103,
        name: 'Test Admin',
        mail: 'admin@example.com',
        date: '2026-11-20T10:30:00.000Z',
      },
    },
  ],
};

// the lists with a pending key of the signed-in admin's own account
const ownPendingKeys = {
  ...staffKeys,
  Pending: [
    ...staffKeys.Pending,
    {
      ...staffKeys.Pending[0],
      id: 12,
      userDataId: STAFF_ACCOUNT,
      name: 'Test Admin',
      mail: 'admin@example.com',
      ownAccount: true,
    },
  ],
};

// whether the bearer token of a request carries a hardware-key proof
function isProven(authorization: string | undefined): boolean {
  const token = authorization?.replace(/^Bearer /, '');
  if (!token) return false;
  try {
    return JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString()).hardwareKey != null;
  } catch {
    return false;
  }
}

async function installSyntheticApi(page: Page, scenario: Scenario, keys = staffKeys): Promise<void> {
  let keyState = scenario.keyState ?? 'Active';
  const level = scenario.level ?? 'Approved';

  await page.route('**/v1/**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    const method = request.method();

    if (method === 'GET' && path === '/v1/auth/hardwareKey/status') {
      // at stage 1 a token proven with the pending key counts as proven
      const proven = isProven(request.headers()['authorization']) && (keyState === 'Active' || level === 'Registered');
      return fulfillJson(route, {
        level,
        required: level !== 'Off',
        keyState,
        fingerprint: keyState === 'None' ? undefined : FINGERPRINT,
        proven,
      });
    }
    if (method === 'POST' && path === '/v1/auth/hardwareKey/challenge') {
      if (scenario.challenge && scenario.challenge !== 201) {
        const body = { statusCode: scenario.challenge, message: 'synthetic', code: scenario.challengeCode };
        return fulfillJson(route, body, scenario.challenge);
      }
      return fulfillJson(route, {
        challenge: 'synthetic-challenge',
        message: 'synthetic message',
        namespace: 'login@api.dfx.swiss',
        expiry: new Date(Date.now() + 60_000).toISOString(),
      });
    }
    if (method === 'POST' && path === '/v1/auth/hardwareKey/verify') {
      if (scenario.verifyCode) {
        return fulfillJson(route, { statusCode: 401, message: 'synthetic', code: scenario.verifyCode }, 401);
      }
      return fulfillJson(route, { accessToken: provenAdminToken(12 * 3600) });
    }
    if (method === 'POST' && path === '/v1/auth/hardwareKey/enrollment/challenge') {
      return fulfillJson(route, {
        challenge: 'synthetic-enrollment',
        message: 'synthetic enrollment message',
        namespace: 'enrollment@api.dfx.swiss',
        expiry: new Date(Date.now() + 60_000).toISOString(),
      });
    }
    if (method === 'POST' && path === '/v1/auth/hardwareKey') {
      if (scenario.enroll && scenario.enroll !== 201) {
        const body = { statusCode: scenario.enroll, message: 'synthetic', code: scenario.enrollCode };
        return fulfillJson(route, body, scenario.enroll);
      }
      keyState = 'Pending';
      return fulfillJson(route, { ...staffKeys.Pending[0], userDataId: STAFF_ACCOUNT });
    }
    if (method === 'GET' && path === '/v1/hardwareKey') {
      if (scenario.keyList) return fulfillJson(route, { statusCode: scenario.keyList }, scenario.keyList);
      return fulfillJson(route, keys[url.searchParams.get('status') as 'Pending' | 'Active'] ?? []);
    }
    if (method === 'PUT' && /^\/v1\/hardwareKey\/\d+\/(approve|reject|revoke)$/.test(path)) {
      const status = scenario.approve ?? 200;
      const refusal = { statusCode: status, message: 'synthetic', code: scenario.approveCode };
      return fulfillJson(route, status === 200 ? {} : refusal, status);
    }
    if (
      method === 'GET' &&
      ['/v1/language', '/v1/fiat', '/v1/asset', '/v1/bankAccount', '/v1/country'].includes(path)
    ) {
      return fulfillJson(route, []);
    }
    if (method === 'GET' && path === '/v1/setting/infoBanner') return fulfillJson(route, null);
    // the start of the compliance dashboard, the staff area the gate opens after the proof: nothing waits
    if (
      method === 'GET' &&
      ['/v1/support/pending-reviews', '/v1/support/pending-transactions', '/v1/support/call-queues'].includes(path)
    ) {
      return fulfillJson(route, []);
    }

    return fulfillJson(route, { statusCode: 404, message: 'Not part of this synthetic test' }, 404);
  });

  await page.route('**/v2/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (route.request().method() === 'GET' && path === '/v2/user') {
      return fulfillJson(route, {
        id: STAFF_ACCOUNT,
        activeAddress: { address: '0x0000000000000000000000000000000000000001' },
        addresses: [],
        kyc: { level: 50, status: 'Completed' },
        language: { id: 1, name: 'German', symbol: 'DE' },
      });
    }
    return fulfillJson(route, { statusCode: 404, message: 'Not part of this synthetic test' }, 404);
  });

  await page.route(`${HELPER}/**`, async (route) => {
    if (scenario.helper === 'down') return route.abort('connectionrefused');
    const path = new URL(route.request().url()).pathname;
    // a helper that does not answer yet keeps the busy screen up for the screenshot
    if (scenario.helper === 'slow-status' && path === '/status') return new Promise<void>(() => undefined);
    if (scenario.helper === 'slow-attestation' && path === '/attestation') return new Promise<void>(() => undefined);
    if (path === '/status') {
      return fulfillJson(route, {
        version: '1.0.0',
        keyPresent: scenario.helper !== 'no-key',
        publicKey: scenario.helper === 'no-key' ? undefined : 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAISyntheticKey',
        fingerprint:
          scenario.helper === 'no-key' ? undefined : scenario.helper === 'other-key' ? OTHER_FINGERPRINT : FINGERPRINT,
      });
    }
    if (path === '/sign' && scenario.helper === 'deny-sign') return fulfillJson(route, { error: 'refused' }, 403);
    if (path === '/sign') return fulfillJson(route, { signature: '-----BEGIN SSH SIGNATURE-----\nsynthetic' });
    if (path === '/attestation') {
      return fulfillJson(route, {
        publicKey: 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAISyntheticKey',
        attestation: '-----BEGIN CERTIFICATE-----\nsynthetic',
        attestationIntermediate: '-----BEGIN CERTIFICATE-----\nsynthetic',
      });
    }
    return fulfillJson(route, {}, 404);
  });
}

async function openGate(page: Page, scenario: Scenario): Promise<void> {
  await installSyntheticApi(page, scenario);
  await page.goto(`/compliance?session=${pendingToken()}`);
  await expect(page.getByRole('heading', { name: 'Mit deinem YubiKey bestätigen' })).toBeVisible();
}

async function confirm(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Mit YubiKey bestätigen' }).click();
}

async function shot(page: Page, name: string): Promise<void> {
  // The header logo arrives after the first paint; a gate run took shot 01 without it.
  await imagesLoaded(page);
  await expect(page).toHaveScreenshot(name, { fullPage: true });
}

test.describe('Staff hardware-key gate', () => {
  test.use({ timezoneId: 'Europe/Zurich', locale: 'de-CH' });

  test('01 the gate asks for the YubiKey before the staff area opens', async ({ page }) => {
    await openGate(page, {});
    await expect(page.getByRole('heading', { name: 'Mit deinem YubiKey bestätigen' })).toBeFocused();
    await shot(page, 'hardware-key-01-confirm.png');
  });

  test('02 the DFX YubiKey app is not running', async ({ page }) => {
    await openGate(page, { helper: 'down' });
    await confirm(page);
    await expect(page.getByRole('heading', { name: 'Die DFX-YubiKey-App läuft nicht' })).toBeVisible();
    await shot(page, 'hardware-key-02-helper-missing.png');
  });

  test('03 no YubiKey plugged in', async ({ page }) => {
    await openGate(page, { helper: 'no-key' });
    await confirm(page);
    await expect(page.getByRole('heading', { name: 'Stecke deinen YubiKey ein' })).toBeVisible();
    await shot(page, 'hardware-key-03-key-missing.png');
  });

  test('04 no key registered: register this YubiKey', async ({ page }) => {
    await openGate(page, { keyState: 'None' });
    await confirm(page);
    await expect(page.getByRole('button', { name: 'Diesen YubiKey registrieren' })).toBeVisible();
    await shot(page, 'hardware-key-04-register.png');
  });

  test('05 waiting for approval with the code to read to the administrator', async ({ page }) => {
    await openGate(page, { keyState: 'Pending' });
    await confirm(page);
    await expect(page.getByRole('heading', { name: 'Warten auf Freigabe' })).toBeVisible();
    await expect(page.getByText(FINGERPRINT)).toBeVisible();
    await shot(page, 'hardware-key-05-pending.png');
  });

  test('06 waiting for approval while another YubiKey is plugged in', async ({ page }) => {
    await openGate(page, { keyState: 'Pending', helper: 'other-key' });
    await confirm(page);
    await expect(
      page.getByRole('button', { name: 'Stattdessen den eingesteckten YubiKey registrieren' }),
    ).toBeVisible();
    await shot(page, 'hardware-key-06-pending-other-key.png');
  });

  test('07 the key was rejected', async ({ page }) => {
    await openGate(page, { keyState: 'Rejected' });
    await confirm(page);
    await expect(page.getByRole('heading', { name: 'Dein YubiKey wurde nicht freigegeben' })).toBeVisible();
    await shot(page, 'hardware-key-07-rejected.png');
  });

  test('08 the key was revoked', async ({ page }) => {
    await openGate(page, { keyState: 'Revoked' });
    await confirm(page);
    await expect(page.getByRole('heading', { name: 'Dein YubiKey wurde gesperrt' })).toBeVisible();
    await shot(page, 'hardware-key-08-revoked.png');
  });

  test('09 another YubiKey than the registered one is plugged in', async ({ page }) => {
    await openGate(page, { helper: 'other-key' });
    await confirm(page);
    await expect(page.getByRole('heading', { name: 'Das ist nicht dein registrierter YubiKey' })).toBeVisible();
    await shot(page, 'hardware-key-09-wrong-key.png');
  });

  test('10 the sign-in ran out', async ({ page }) => {
    await openGate(page, { challenge: 401 });
    await confirm(page);
    await expect(page.getByRole('button', { name: 'Erneut anmelden' })).toBeVisible();
    await shot(page, 'hardware-key-10-session-expired.png');
  });

  test('11 network or API error', async ({ page }) => {
    await openGate(page, { challenge: 500 });
    await confirm(page);
    await expect(page.getByRole('heading', { name: 'Verbindungsproblem' })).toBeVisible();
    await shot(page, 'hardware-key-11-error.png');
  });

  test('12 the registration was refused', async ({ page }) => {
    await openGate(page, { keyState: 'None', enroll: 400 });
    await confirm(page);
    await page.getByRole('button', { name: 'Diesen YubiKey registrieren' }).click();
    await expect(page.getByRole('heading', { name: 'Der YubiKey konnte nicht registriert werden' })).toBeVisible();
    await shot(page, 'hardware-key-12-registration-error.png');
  });

  test('14 the check runs by itself after the confirmation', async ({ page }) => {
    await openGate(page, { helper: 'slow-status' });
    await confirm(page);
    await expect(page.getByRole('heading', { name: 'Dein YubiKey wird geprüft' })).toBeVisible();
    await shot(page, 'hardware-key-14-working.png');
  });

  test('15 the registration runs by itself after the click', async ({ page }) => {
    await openGate(page, { keyState: 'None', helper: 'slow-attestation' });
    await confirm(page);
    await page.getByRole('button', { name: 'Diesen YubiKey registrieren' }).click();
    await expect(page.getByRole('heading', { name: 'Dein YubiKey wird registriert' })).toBeVisible();
    await shot(page, 'hardware-key-15-registering.png');
  });

  test('16 the menu of a staff account that still needs its YubiKey leads to the staff sign-in', async ({ page }) => {
    await openGate(page, {});
    await page.getByRole('button', { name: 'Menü öffnen' }).click();
    await expect(page.getByText('Mitarbeiter-Anmeldung', { exact: true }).last()).toBeVisible();
    await shot(page, 'hardware-key-16-menu-staff-sign-in.png');
  });

  test('17 the YubiKey is registered already', async ({ page }) => {
    await openGate(page, { keyState: 'None', enroll: 409, enrollCode: 'HardwareKeyAlreadyRegistered' });
    await confirm(page);
    await page.getByRole('button', { name: 'Diesen YubiKey registrieren' }).click();
    await expect(page.getByRole('heading', { name: 'Dieser YubiKey ist bereits registriert' })).toBeVisible();
    await shot(page, 'hardware-key-17-already-registered.png');
  });

  test('18 the account may not use the staff area', async ({ page }) => {
    await openGate(page, { challenge: 403, challengeCode: 'HardwareKeyUserInactive' });
    await confirm(page);
    await expect(
      page.getByRole('heading', { name: 'Der Mitarbeiterbereich ist für dein Konto nicht verfügbar' }),
    ).toBeVisible();
    await shot(page, 'hardware-key-18-blocked.png');
  });

  test('19 the API refuses the signature', async ({ page }) => {
    await openGate(page, { verifyCode: 'HardwareKeySignatureInvalid' });
    await confirm(page);
    await expect(
      page.getByRole('heading', { name: 'Die Anmeldung mit deinem YubiKey hat nicht geklappt' }),
    ).toBeVisible();
    await shot(page, 'hardware-key-19-signature-refused.png');
  });

  test('20 the DFX YubiKey app refuses to sign', async ({ page }) => {
    await openGate(page, { helper: 'deny-sign' });
    await confirm(page);
    await expect(page.getByRole('heading', { name: 'Die DFX-YubiKey-App hat die Anfrage abgelehnt' })).toBeVisible();
    await shot(page, 'hardware-key-20-helper-denied.png');
  });

  // stage 1 of the API: a key that waits for the approval opens the staff area, which says that the approval is open
  test('21 stage 1: the registration of a new YubiKey', async ({ page }) => {
    await openGate(page, { level: 'Registered', keyState: 'None' });
    await confirm(page);
    await expect(page.getByText('Du kannst sofort damit arbeiten', { exact: false })).toBeVisible();
    await shot(page, 'hardware-key-21-stage-one-register.png');
  });

  test('22 stage 1: signed in with the YubiKey that waits for approval', async ({ page }) => {
    await openGate(page, { level: 'Registered', keyState: 'None' });
    await confirm(page);
    await page.getByRole('button', { name: 'Diesen YubiKey registrieren' }).click();
    await expect(page.getByTestId('hardware-key-pending-notice')).toBeVisible();
    await expect(page.getByText('Dein YubiKey wartet auf Freigabe')).toBeVisible();
    await expect(page.getByText(FINGERPRINT)).toBeVisible();
    // the dashboard behind the notice has loaded, without an error
    await expect(page.getByText('Datenbank-Suche', { exact: true })).toBeVisible();
    await page.waitForLoadState('networkidle');
    await expect(page.getByText('Irgendwas hat nicht funktioniert', { exact: false })).toHaveCount(0);
    await expect(page.getByText('Not part of this synthetic test')).toHaveCount(0);
    await shot(page, 'hardware-key-22-stage-one-pending-notice.png');
  });

  test('13 the proof runs out soon: the gate returns over the open screen', async ({ page }) => {
    await installSyntheticApi(page, {});
    await page.goto(`/sitemap?session=${provenAdminToken(9 * 60)}`);
    await expect(page.getByRole('heading', { name: 'Mit deinem YubiKey bestätigen' })).toBeVisible();
    await expect(page.getByText('Deine YubiKey-Bestätigung läuft bald ab.', { exact: false })).toBeVisible();
    await shot(page, 'hardware-key-13-renewal.png');
  });
});

test.describe('Admin page of the staff YubiKeys', () => {
  test.use({ timezoneId: 'Europe/Zurich', locale: 'de-CH' });

  async function openAdmin(page: Page, keys = staffKeys, scenario: Scenario = {}): Promise<void> {
    await installSyntheticApi(page, scenario, keys);
    await page.goto(`/admin/hardware-keys?session=${provenAdminToken(12 * 3600)}`);
    if (!scenario.keyList) await expect(page.getByRole('heading', { name: 'Warten auf Freigabe' })).toBeVisible();
  }

  test('06 the lists cannot be loaded', async ({ page }) => {
    await openAdmin(page, staffKeys, { keyList: 500 });
    await expect(page.getByText('Die Hardware-Schlüssel konnten nicht geladen werden.')).toBeVisible();
    await shot(page, 'hardware-keys-admin-06-load-failed.png');
  });

  test('07 a change cannot be saved', async ({ page }) => {
    await openAdmin(page, staffKeys, { approve: 500 });
    await page.getByRole('button', { name: 'Freigeben', exact: true }).first().click();
    await page.getByRole('dialog').getByRole('button', { name: 'Freigeben', exact: true }).click();
    await expect(page.getByRole('alert')).toBeVisible();
    await shot(page, 'hardware-keys-admin-07-save-failed.png');
  });

  test('08 the admin menu links the hardware keys', async ({ page }) => {
    await openAdmin(page);
    await page.getByRole('button', { name: 'Menü öffnen' }).click();
    await expect(page.getByText('Hardware-Schlüssel', { exact: true }).last()).toBeVisible();
    await shot(page, 'hardware-keys-admin-08-menu.png');
  });

  test('01 pending and active keys', async ({ page }) => {
    await openAdmin(page);
    await expect(page.getByText('Test Compliance')).toBeVisible();
    await shot(page, 'hardware-keys-admin-01-lists.png');
  });

  test('02 approval names the person and the code', async ({ page }) => {
    await openAdmin(page);
    await page.getByRole('button', { name: 'Freigeben', exact: true }).first().click();
    await expect(page.getByText('Diesen YubiKey freigeben?')).toBeVisible();
    await shot(page, 'hardware-keys-admin-02-approve.png');
  });

  test('03 rejection names the person and the code', async ({ page }) => {
    await openAdmin(page);
    await page.getByRole('button', { name: 'Ablehnen', exact: true }).first().click();
    await expect(page.getByText('Diesen YubiKey ablehnen?')).toBeVisible();
    await shot(page, 'hardware-keys-admin-03-reject.png');
  });

  test('04 revocation of an active key', async ({ page }) => {
    await openAdmin(page);
    await page.getByRole('button', { name: 'Sperren', exact: true }).first().click();
    await expect(page.getByText('Diesen YubiKey sperren?')).toBeVisible();
    await shot(page, 'hardware-keys-admin-04-revoke.png');
  });

  test('05 no keys', async ({ page }) => {
    await openAdmin(page, { Pending: [], Active: [] });
    await expect(page.getByText('Kein YubiKey wartet auf Freigabe.')).toBeVisible();
    await shot(page, 'hardware-keys-admin-05-empty.png');
  });

  test('09 the own YubiKey is approved by another administrator', async ({ page }) => {
    await openAdmin(page, ownPendingKeys);
    await expect(page.getByText('Dein eigener YubiKey: Ein anderer Administrator gibt ihn frei.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Freigeben', exact: true })).toHaveCount(1);
    await shot(page, 'hardware-keys-admin-09-own-key.png');
  });

  test('10 an administrator whose own YubiKey is not approved yet cannot decide', async ({ page }) => {
    await openAdmin(page, staffKeys, { approve: 403, approveCode: 'HardwareKeyProofRequired' });
    await page.getByRole('button', { name: 'Freigeben', exact: true }).first().click();
    await page.getByRole('dialog').getByRole('button', { name: 'Freigeben', exact: true }).click();
    await expect(page.getByRole('alert')).toContainText('Dein eigener YubiKey ist noch nicht freigegeben.');
    await shot(page, 'hardware-keys-admin-10-proof-required.png');
  });

  test('11 the API refuses the approval of the own YubiKey', async ({ page }) => {
    await openAdmin(page, staffKeys, { approve: 403, approveCode: 'HardwareKeySelfApproval' });
    await page.getByRole('button', { name: 'Freigeben', exact: true }).first().click();
    await page.getByRole('dialog').getByRole('button', { name: 'Freigeben', exact: true }).click();
    await expect(page.getByRole('alert')).toContainText('Du kannst deinen eigenen YubiKey nicht freigeben.');
    await shot(page, 'hardware-keys-admin-11-self-approval.png');
  });
});
