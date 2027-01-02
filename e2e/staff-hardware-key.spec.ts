import { expect, imagesLoaded, Page, Route, test } from './visual/fixtures';
import { withStaffCapabilities } from './helpers/staff-capabilities';

/**
 * Handbook baselines: the hardware-key gate in front of the staff areas and the admin page of the staff YubiKeys.
 *
 * Routes: /compliance (as the example of a staff area behind the gate), /sitemap (renewal over an open screen),
 * /hardware-key/add (a further YubiKey), /hardware-key/approve (the approval of a YubiKey registered on the dashboard),
 * /admin/hardware-keys.
 *
 * Every API answer, the local signing helper (http://127.0.0.1:48217) and the WebAuthn answers of the browser are
 * SYNTHETIC: the spec answers them with page.route(...) and a stub of navigator.credentials only to bring each screen
 * into the state it photographs. It proves nothing about the API; the real test of the functions is
 * e2e-stack/specs/hardware-key.spec.ts.
 */

const STAFF_ACCOUNT = 9001;
const STAFF_MAIL = 'staff@example.com';
const FINGERPRINT = 'SHA256:q3H7Vb2kTq9N0yJm4sXcW1zLr8Pf6EaGd5UuKo2iBhY';
const OTHER_FINGERPRINT = 'SHA256:Zx9Lm2Qp7Rt4Vw1Ny6Bc3Df8Gh5Jk0Ls2Ae4Io6Uy8T';
// the WebAuthn credential a registration in the browser stores
const NEW_CREDENTIAL_FINGERPRINT = 'SHA256:Nw5Rb8Kt1Qz4Xm7Lc0Vp3Hd6Jf9Gs2Ay5Eu8Io1Tq4W';
// the account's approved WebAuthn credential next to one that waits (credentialWaits)
const APPROVED_CREDENTIAL_FINGERPRINT = 'SHA256:syntheticApprovedCredential';
// the account's active key while the helper holds its own Pending key (the login answers HardwareKeyPending)
const ACTIVE_KEY_FINGERPRINT = 'SHA256:Ak2Lp7Qm4Rv9Tx1Wz6Bn3Cd8Fg5Hj0Ks4Eu7Io2Ty9P';
const HELPER = 'http://127.0.0.1:48217';

type KeyState = 'None' | 'Pending' | 'Active' | 'Rejected' | 'Revoked';
type Path = 'Piv' | 'WebAuthn';

interface Scenario {
  keyState?: KeyState;
  paths?: Path[]; // the paths of the active keys (default: Piv)
  helper?: 'down' | 'no-key' | 'other-key' | 'slow-status' | 'slow-attestation' | 'deny-sign' | 'outdated';
  // the browser's answer to navigator.credentials (second-pending: the first prompt is touched, the next one waits)
  webAuthn?: 'ok' | 'pending' | 'second-pending' | 'cancel' | 'missing';
  challenge?: number; // HTTP status of the login challenge
  enroll?: number; // HTTP status of the registration through the helper
  webAuthnRegister?: number; // HTTP status of the WebAuthn registration
  keyList?: number; // HTTP status of the admin key list
  approve?: number; // HTTP status of the approval
  challengeCode?: string; // code of a refused login challenge
  enrollCode?: string; // code of a refused registration
  verifyCode?: string; // code of a refused verification (HTTP 401)
  verifyStatus?: number; // HTTP status of a refused verification
  // code of a refused WebAuthn verification (status 403) when it differs from the helper's (default: verifyCode)
  webAuthnVerifyCode?: string;
  approvalWaiting?: boolean; // the API's approval switch is on and no active key is approved (status nextStep Approval)
  // the API's approval switch is on: the WebAuthn registration stores the key and answers without a token, and the
  // status names the wait from then on
  registerWaitsForApproval?: boolean;
  // the API's approval switch is on, and the own keys (GET auth/hardwareKey) list an approved WebAuthn credential and
  // one that waits for an admin (the status names the WebAuthn path of the approved one)
  credentialWaits?: boolean;
  // code of refused WebAuthn login options (status 403), e.g. HardwareKeyNotRegistered: no WebAuthn credential of the
  // account counts or waits
  webAuthnOptionsCode?: string;
  approveCode?: string; // code of a refused approval
  statusRead?: number; // HTTP status of a refused status read (GET auth/hardwareKey/status)
  // the page is visible but has no focus: the YubiKey prompt of the confirmation, which starts by itself only on a page
  // in front, waits, and the waiting screen stays for the screenshot
  inBackground?: boolean;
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

// The role of the session that asks, from its token.
function roleOf(authorization: string | undefined): string | undefined {
  const payload = authorization?.replace(/^Bearer /, '').split('.')[1];
  return payload ? (JSON.parse(Buffer.from(payload, 'base64url').toString()) as { role?: string }).role : undefined;
}

// The RealUnit staff capabilities the API returns on every UserV2 answer (DFXswiss/backend #7029,
// src/shared/auth/realunit-staff-capabilities.ts), for the role of the session that asks. The DFX internal staff roles
// Admin and Compliance satisfy the RealUnit entry role, and the staff sessions of these cases are active and hold the
// staff KYC clearance, so the API grants them all four; a pending (Account) or customer (User) session gets none.
function realUnitCapabilities(role: string | undefined): Record<string, unknown> {
  const granted = role === 'Admin' || role === 'Compliance';
  return {
    realUnitStaffDashboard: { available: granted },
    realUnitQuotes: { available: granted },
    canConfirmRealUnitPayment: granted,
    canGrantRealUnitManualPrize: granted,
  };
}

async function fulfillJson(route: Route, body: unknown, status = 200): Promise<void> {
  await route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
}

// The API sends approved on every key; approvedAt and approvedBy only for a key an admin approved (it leaves them out
// while they are null)
const staffKeys = {
  Pending: [
    {
      id: 11,
      userDataId: 4101,
      name: 'Test Compliance',
      mail: 'compliance@example.com',
      fingerprint: FINGERPRINT,
      publicKey: 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAISyntheticPendingKey',
      serial: 31234567,
      firmware: '5.7.1',
      status: 'Pending',
      path: 'Piv',
      created: '2026-12-06T08:15:00.000Z',
      approved: false,
    },
  ],
  Active: [
    {
      id: 7,
      userDataId: 4102,
      name: 'Test Support',
      mail: 'support@example.com',
      fingerprint: OTHER_FINGERPRINT,
      publicKey: 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAISyntheticActiveKey',
      serial: 31234001,
      firmware: '5.7.2',
      status: 'Active',
      path: 'Piv',
      created: '2026-11-20T09:00:00.000Z',
      lastUsed: '2026-12-06T07:45:00.000Z',
      approved: true,
      approvedAt: '2026-11-20T10:30:00.000Z',
      approvedBy: 4001,
    },
  ],
};

// an active key that no admin approved yet, next to the approved one
const WAITING_KEY = {
  id: 9,
  userDataId: 4104,
  name: 'Test Marketing',
  mail: 'marketing@example.com',
  fingerprint: 'SHA256:Mk3Pq8Ls1Vt6Xw0Zb4Nc7Fg2Hj5Rd9Ae1Iu3Oy6Ty8E',
  publicKey: 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAISyntheticWaitingKey',
  serial: 31234002,
  firmware: '5.7.2',
  status: 'Active',
  path: 'Piv',
  created: '2026-12-06T09:20:00.000Z',
  approved: false,
};

// The keys a registration answers (the API's HardwareKeyDto: no account, no person). A new key is Active and approved
// by no admin, whatever the position of the API's approval switch: the helper's YubiKey (PIV), and the credential of a
// registration in the browser (WebAuthn: no serial, no firmware)
const REGISTERED_PIV_KEY = {
  id: 23,
  status: 'Active',
  path: 'Piv',
  fingerprint: FINGERPRINT,
  publicKey: 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAISyntheticKey',
  serial: 31234567,
  firmware: '5.7.1',
  created: '2026-12-06T09:20:00.000Z',
  approved: false,
};
const REGISTERED_CREDENTIAL = {
  id: 24,
  status: 'Active',
  path: 'WebAuthn',
  fingerprint: NEW_CREDENTIAL_FINGERPRINT,
  publicKey: 'webauthn-es256 MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAESyntheticNewCredential',
  created: '2026-12-06T09:20:00.000Z',
  approved: false,
};

// the answers of the admin key list per status (a WebAuthn key has no serial and no firmware)
type KeyLists = Record<'Pending' | 'Active', Record<string, unknown>[]>;

// The browser's WebAuthn as the scenario needs it: a stub of navigator.credentials, installed before the page runs
async function installSyntheticWebAuthn(page: Page, mode: Scenario['webAuthn']): Promise<void> {
  await page.addInitScript((answer) => {
    if (answer === 'missing') {
      Object.defineProperty(window, 'PublicKeyCredential', { configurable: true, value: undefined });
      return;
    }
    const buffer = () => new Uint8Array([1, 2, 3]).buffer;
    let prompts = 0;
    const reply = () => {
      prompts++;
      if (answer === 'pending' || (answer === 'second-pending' && prompts > 1)) return new Promise(() => undefined);
      if (answer === 'cancel') return Promise.reject(new DOMException('cancelled', 'NotAllowedError'));
      return Promise.resolve({
        rawId: buffer(),
        response: {
          clientDataJSON: buffer(),
          attestationObject: buffer(),
          authenticatorData: buffer(),
          signature: buffer(),
        },
      });
    };
    Object.defineProperty(navigator, 'credentials', { configurable: true, value: { create: reply, get: reply } });
  }, mode ?? 'ok');
}

// The fingerprint the status names, as the API does: the account's first active key, else its pending key, else its
// newest key. That is the helper's YubiKey, except where the helper holds the account's own Pending key next to active
// keys (the login answers HardwareKeyPending) or the keys of the account list an approved credential (credentialWaits).
function statusFingerprintOf(scenario: Scenario, keyState: KeyState): string | undefined {
  if (keyState === 'None') return undefined;
  if (scenario.credentialWaits) return APPROVED_CREDENTIAL_FINGERPRINT;
  if (keyState === 'Active' && scenario.verifyCode === 'HardwareKeyPending') return ACTIVE_KEY_FINGERPRINT;
  return FINGERPRINT;
}

async function installSyntheticApi(page: Page, scenario: Scenario, keys: KeyLists = staffKeys): Promise<void> {
  let keyState = scenario.keyState ?? 'Active';
  let fingerprint = statusFingerprintOf(scenario, keyState);
  // the paths of the keys that count before any registration of the run
  const paths = keyState === 'Active' ? (scenario.paths ?? ['Piv']) : [];

  await installSyntheticWebAuthn(page, scenario.webAuthn);
  if (scenario.inBackground) {
    await page.addInitScript(() => {
      Document.prototype.hasFocus = () => false;
    });
  }
  let waitsForApproval = scenario.approvalWaiting === true;

  await page.route('**/v1/**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    const method = request.method();

    if (method === 'GET' && path === '/v1/auth/hardwareKey/status') {
      if (scenario.statusRead) {
        const body = { statusCode: scenario.statusRead, message: 'synthetic' };
        return fulfillJson(route, body, scenario.statusRead);
      }
      return fulfillJson(route, {
        required: true,
        keyState,
        fingerprint,
        proven: false,
        // as the API gives it: nextStep Approval lists no path, since no key of the account counts yet
        paths: waitsForApproval ? [] : paths,
        approvalRequired:
          scenario.approvalWaiting === true ||
          scenario.registerWaitsForApproval === true ||
          scenario.credentialWaits === true,
        nextStep: waitsForApproval ? 'Approval' : paths.length ? 'Login' : 'Register',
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
    if (method === 'POST' && path === '/v1/auth/hardwareKey/webAuthn/verify' && scenario.webAuthnVerifyCode) {
      const body = { statusCode: 403, message: 'synthetic', code: scenario.webAuthnVerifyCode };
      return fulfillJson(route, body, 403);
    }
    const verifyPaths = ['/v1/auth/hardwareKey/verify', '/v1/auth/hardwareKey/webAuthn/verify'];
    if (method === 'POST' && verifyPaths.includes(path)) {
      if (scenario.verifyCode) {
        const status = scenario.verifyStatus ?? 401;
        return fulfillJson(route, { statusCode: status, message: 'synthetic', code: scenario.verifyCode }, status);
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
      return fulfillJson(route, REGISTERED_PIV_KEY);
    }
    if (method === 'POST' && path === '/v1/auth/hardwareKey/webAuthn/registration/options') {
      return fulfillJson(route, {
        challenge: 'AQID',
        rp: { id: 'localhost', name: 'DFX' },
        user: { id: 'BAUG', name: `DFX staff ${STAFF_ACCOUNT}`, displayName: `DFX staff ${STAFF_ACCOUNT}` },
        pubKeyCredParams: [
          { type: 'public-key', alg: -8 },
          { type: 'public-key', alg: -7 },
        ],
        timeout: 60000,
        attestation: 'direct',
        authenticatorSelection: { authenticatorAttachment: 'cross-platform', userVerification: 'discouraged' },
        excludeCredentials: [],
      });
    }
    if (method === 'POST' && path === '/v1/auth/hardwareKey/webAuthn/registration') {
      if (scenario.webAuthnRegister && scenario.webAuthnRegister !== 201) {
        const body = { statusCode: scenario.webAuthnRegister, message: 'synthetic', code: scenario.enrollCode };
        return fulfillJson(route, body, scenario.webAuthnRegister);
      }
      if (scenario.registerWaitsForApproval) {
        // as the API: the new credential is Active and waits for an admin. An account without an active key names it
        // from now on; the account waits (nextStep Approval) only while no other key of it counts, else its keys that
        // count stay (nextStep Login with their paths)
        if (keyState !== 'Active') {
          keyState = 'Active';
          fingerprint = NEW_CREDENTIAL_FINGERPRINT;
        }
        if (!paths.length) waitsForApproval = true;
        return fulfillJson(route, { key: REGISTERED_CREDENTIAL });
      }
      // the API's approval switch is off: the credential signs in at once, approved by no admin, with its last use
      const lastUsed = '2026-12-06T09:20:01.000Z';
      return fulfillJson(route, {
        key: { ...REGISTERED_CREDENTIAL, lastUsed },
        accessToken: provenAdminToken(12 * 3600),
      });
    }
    if (method === 'POST' && path === '/v1/auth/hardwareKey/webAuthn/challenge') {
      if (scenario.webAuthnOptionsCode) {
        const body = { statusCode: 403, message: 'synthetic', code: scenario.webAuthnOptionsCode };
        return fulfillJson(route, body, 403);
      }
      return fulfillJson(route, {
        challenge: 'CgsM',
        rpId: 'localhost',
        allowCredentials: [{ type: 'public-key', id: 'BwgJ' }],
        userVerification: 'discouraged',
        timeout: 60000,
      });
    }
    if (method === 'GET' && path === '/v1/auth/hardwareKey' && scenario.credentialWaits) {
      const credential = { status: 'Active', path: 'WebAuthn', created: '2026-12-06T09:20:00.000Z' };
      return fulfillJson(route, [
        {
          ...credential,
          id: 21,
          fingerprint: APPROVED_CREDENTIAL_FINGERPRINT,
          approved: true,
          approvedAt: '2026-12-06T10:00:00.000Z',
          approvedBy: 4001,
        },
        { ...credential, id: 22, fingerprint: 'SHA256:syntheticWaitingCredential', approved: false },
      ]);
    }
    // status Approval: the YubiKey of the helper is the account's own key, active and not approved yet
    if (method === 'GET' && path === '/v1/auth/hardwareKey' && scenario.approvalWaiting) {
      return fulfillJson(route, [
        {
          id: 23,
          status: 'Active',
          path: 'Piv',
          fingerprint: FINGERPRINT,
          created: '2026-12-06T09:20:00.000Z',
          approved: false,
        },
      ]);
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

    return fulfillJson(route, { statusCode: 404, message: 'Not part of this synthetic test' }, 404);
  });

  await page.route('**/v2/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (route.request().method() === 'GET' && path === '/v2/user') {
      // the staff capabilities of the role (none for a pending or customer session) next to the RealUnit ones
      const role = roleOf(route.request().headers()['authorization']);
      return fulfillJson(
        route,
        withStaffCapabilities(
          {
            id: STAFF_ACCOUNT,
            accountId: STAFF_ACCOUNT,
            mail: STAFF_MAIL,
            activeAddress: { address: '0x0000000000000000000000000000000000000001' },
            addresses: [],
            kyc: { level: 50, status: 'Completed' },
            language: { id: 1, name: 'German', symbol: 'DE' },
            capabilities: realUnitCapabilities(role),
          },
          role,
        ),
      );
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
        // a current helper lists the namespaces it signs in and its contract version; an outdated one lists neither
        ...(scenario.helper === 'outdated'
          ? {}
          : { namespaces: ['login@api.dfx.swiss', 'enrollment@api.dfx.swiss'], contractVersion: 1 }),
      });
    }
    if (path === '/sign' && scenario.helper === 'deny-sign') return fulfillJson(route, { error: 'refused' }, 403);
    if (path === '/sign' && scenario.helper === 'outdated') {
      const { namespace } = route.request().postDataJSON() as { namespace: string };
      if (namespace !== 'login@api.dfx.swiss') {
        return fulfillJson(route, { error: 'namespace_refused', message: 'namespace not allowed' }, 400);
      }
    }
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

// opens a staff area behind the gate; the gate starts by itself and lands on the screen the heading names
async function openGate(page: Page, scenario: Scenario, heading: string): Promise<void> {
  await installSyntheticApi(page, scenario);
  await page.goto(`/compliance?session=${pendingToken()}`);
  await expect(page.getByRole('heading', { name: heading })).toBeVisible();
}

async function shot(page: Page, name: string): Promise<void> {
  // The header logo arrives after the first paint; a gate run took shot 01 without it.
  await imagesLoaded(page);
  await expect(page).toHaveScreenshot(name, { fullPage: true });
}

const CONFIRM = 'Mit deinem YubiKey bestätigen';
const WEBAUTHN: Scenario = { helper: 'down', paths: ['WebAuthn'] };
// the confirmation of a page without focus: its YubiKey prompt waits until the page is in front
const WEBAUTHN_WAITING: Scenario = { ...WEBAUTHN, inBackground: true };
const TOUCH = 'Berühre deinen YubiKey';
const CANCELLED = 'Die Bestätigung wurde abgebrochen';

// the YubiKey prompt of the confirmation starts by itself: no screen of the gate has a button for it, and the
// confirmation screen (its test id names the step) has no button at all
async function expectNoConfirmButton(page: Page): Promise<void> {
  await expect(page.getByRole('button', { name: 'Mit YubiKey bestätigen' })).toHaveCount(0);
  await expect(page.getByTestId('hardware-key-gate-confirm').getByRole('button')).toHaveCount(0);
}

test.describe('Staff hardware-key gate', () => {
  test.use({ timezoneId: 'Europe/Zurich', locale: 'de-CH' });

  test('01 without the DFX YubiKey app, the gate waits for the page in front and starts the touch by itself', async ({
    page,
  }) => {
    await openGate(page, WEBAUTHN_WAITING, CONFIRM);
    await expect(page.getByRole('heading', { name: CONFIRM })).toBeFocused();
    await expect(page.getByTestId('hardware-key-gate-confirm')).toContainText(
      'Die YubiKey-Abfrage deines Browsers startet, sobald diese Seite im Vordergrund ist.',
    );
    // the confirmation only, without a button: a further YubiKey is added on /hardware-key/add
    await expectNoConfirmButton(page);
    await expect(page.getByRole('button', { name: 'Diesen YubiKey hinzufügen' })).toHaveCount(0);
    await shot(page, 'hardware-key-01-confirm.png');
  });

  // adding a key is always free: a key set up for the DFX YubiKey app only is no dead end, this browser adds the
  // YubiKey with one touch
  test('02 the YubiKey is set up for the DFX YubiKey app only: this browser adds it', async ({ page }) => {
    await openGate(page, { helper: 'down' }, 'Deinen YubiKey hinzufügen');
    const text = page.getByText('Dein YubiKey ist für diesen Browser noch nicht hinzugefügt.', { exact: false });
    await expect(text).toBeVisible();
    await shot(page, 'hardware-key-02-register-browser.png');
  });

  test('03 no YubiKey plugged in', async ({ page }) => {
    await openGate(page, { helper: 'no-key' }, 'Stecke deinen YubiKey ein');
    await shot(page, 'hardware-key-03-key-missing.png');
  });

  test('04 no key registered: add this YubiKey with one touch', async ({ page }) => {
    await openGate(page, { keyState: 'None', helper: 'down' }, 'Deinen YubiKey hinzufügen');
    await expect(page.getByRole('button', { name: 'Diesen YubiKey hinzufügen' })).toBeVisible();
    await shot(page, 'hardware-key-04-register.png');
  });

  test('05 the browser waits for the touch, started without a click', async ({ page }) => {
    await openGate(page, { ...WEBAUTHN, webAuthn: 'pending' }, TOUCH);
    await expectNoConfirmButton(page);
    await shot(page, 'hardware-key-05-touch.png');
  });

  test('06 the touch was cancelled', async ({ page }) => {
    await openGate(page, { ...WEBAUTHN, webAuthn: 'cancel' }, CANCELLED);
    await expect(
      page.getByText('Der YubiKey wurde nicht rechtzeitig berührt, das Fenster des Browsers wurde geschlossen', {
        exact: false,
      }),
    ).toBeVisible();
    await expect(page.getByRole('button', { name: 'Erneut versuchen' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Weiteren YubiKey hinzufügen' })).toBeVisible();
    await expectNoConfirmButton(page);
    await shot(page, 'hardware-key-06-cancelled.png');
  });

  test('07 a security key that is no genuine YubiKey', async ({ page }) => {
    await openGate(
      page,
      { keyState: 'None', helper: 'down', webAuthnRegister: 400, enrollCode: 'HardwareKeyAttestationInvalid' },
      'Deinen YubiKey hinzufügen',
    );
    await page.getByRole('button', { name: 'Diesen YubiKey hinzufügen' }).click();
    await expect(page.getByRole('heading', { name: 'Das ist kein echter YubiKey' })).toBeVisible();
    await shot(page, 'hardware-key-07-not-yubikey.png');
  });

  test('08 neither the DFX YubiKey app nor the browser can confirm', async ({ page }) => {
    await openGate(page, { helper: 'down', webAuthn: 'missing' }, 'Dieser Browser kann deinen YubiKey nicht verwenden');
    await shot(page, 'hardware-key-08-unsupported.png');
  });

  test('09 another YubiKey than the registered one is plugged in', async ({ page }) => {
    await openGate(
      page,
      // a YubiKey that is no key of this account: the sign-in adds none, it names the page for a further YubiKey
      { helper: 'other-key', verifyCode: 'HardwareKeyNotRegistered', verifyStatus: 403 },
      'Das ist nicht dein registrierter YubiKey',
    );
    await expect(page.getByRole('button', { name: 'Erneut versuchen' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Weiteren YubiKey hinzufügen' })).toBeVisible();
    await shot(page, 'hardware-key-09-wrong-key.png');
  });

  test('10 the sign-in ran out', async ({ page }) => {
    await openGate(page, { challenge: 401 }, 'Bitte melde dich erneut an');
    await expect(page.getByRole('button', { name: 'Erneut anmelden' })).toBeVisible();
    await shot(page, 'hardware-key-10-session-expired.png');
  });

  test('11 network or API error', async ({ page }) => {
    await openGate(page, { challenge: 500 }, 'Verbindungsproblem');
    await shot(page, 'hardware-key-11-error.png');
  });

  test('12 the registration through the DFX YubiKey app was refused', async ({ page }) => {
    await openGate(
      page,
      { keyState: 'None', enroll: 400, enrollCode: 'HardwareKeyMismatch' },
      'Der YubiKey konnte nicht registriert werden',
    );
    await shot(page, 'hardware-key-12-registration-error.png');
  });

  test('14 the check runs by itself, without a click', async ({ page }) => {
    await openGate(page, { helper: 'slow-status' }, 'Dein YubiKey wird geprüft');
    await shot(page, 'hardware-key-14-working.png');
  });

  test('16 the menu of a staff account that still needs its YubiKey leads to the staff sign-in', async ({ page }) => {
    await openGate(page, WEBAUTHN_WAITING, CONFIRM);
    await page.getByRole('button', { name: 'Menü öffnen' }).click();
    await expect(page.getByText('Mitarbeiter-Anmeldung', { exact: true }).last()).toBeVisible();
    await shot(page, 'hardware-key-16-menu-staff-sign-in.png');
  });

  test('18 the account may not use the staff area', async ({ page }) => {
    await openGate(
      page,
      { challenge: 403, challengeCode: 'HardwareKeyUserInactive' },
      'Der Mitarbeiterbereich ist für dein Konto nicht verfügbar',
    );
    await shot(page, 'hardware-key-18-blocked.png');
  });

  test('19 the API refuses the signature', async ({ page }) => {
    await openGate(
      page,
      { verifyCode: 'HardwareKeySignatureInvalid' },
      'Die Anmeldung mit deinem YubiKey hat nicht geklappt',
    );
    await shot(page, 'hardware-key-19-signature-refused.png');
  });

  test('20 the DFX YubiKey app refuses to sign', async ({ page }) => {
    await openGate(page, { helper: 'deny-sign' }, 'Die DFX-YubiKey-App hat die Anfrage abgelehnt');
    await shot(page, 'hardware-key-20-helper-denied.png');
  });

  test('21 the touched YubiKey is not a key of the account (WebAuthn)', async ({ page }) => {
    await openGate(
      page,
      { ...WEBAUTHN, verifyCode: 'HardwareKeyNotRegistered', verifyStatus: 403 },
      'Das ist nicht dein registrierter YubiKey',
    );
    await expect(page.getByText('Der YubiKey, den du berührt hast,', { exact: false })).toBeVisible();
    // no button adds a key on the sign-in: the screen names the page for a further YubiKey
    await expect(page.getByRole('button', { name: 'Diesen YubiKey hinzufügen' })).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'Weiteren YubiKey hinzufügen' })).toBeVisible();
    await shot(page, 'hardware-key-21-webauthn-wrong-key.png');
  });

  test('22 the touch of a registration was cancelled: "Try again" adds the YubiKey', async ({ page }) => {
    await openGate(page, { keyState: 'None', helper: 'down', webAuthn: 'cancel' }, 'Deinen YubiKey hinzufügen');
    await page.getByRole('button', { name: 'Diesen YubiKey hinzufügen' }).click();
    await expect(page.getByRole('heading', { name: CANCELLED })).toBeVisible();
    // the cancelled registration keeps its own text
    await expect(page.getByText('der Browser hat sein Fenster nicht geöffnet', { exact: false })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Diesen YubiKey hinzufügen' })).toHaveCount(0);
    await shot(page, 'hardware-key-22-cancelled-registration.png');
  });

  // the already-registered screen exists in the WebAuthn fallback only: on the helper path a YubiKey registered
  // already leads to the wrong-key screen (09)
  test('23 the touched YubiKey is registered already (WebAuthn)', async ({ page }) => {
    await openGate(
      page,
      { keyState: 'None', helper: 'down', webAuthnRegister: 409, enrollCode: 'HardwareKeyAlreadyRegistered' },
      'Deinen YubiKey hinzufügen',
    );
    await page.getByRole('button', { name: 'Diesen YubiKey hinzufügen' }).click();
    await expect(page.getByRole('heading', { name: 'Dieser YubiKey ist bereits registriert' })).toBeVisible();
    await expect(page.getByText('Wenn dieser YubiKey dein registrierter ist,', { exact: false })).toBeVisible();
    await shot(page, 'hardware-key-23-already-registered-webauthn.png');
  });

  // a revoked YubiKey cannot be added on /hardware-key/add either: the wrong-key screen does not name that page
  test('24 a revoked YubiKey is plugged in', async ({ page }) => {
    await openGate(
      page,
      { helper: 'other-key', verifyCode: 'HardwareKeyRevoked', verifyStatus: 403 },
      'Das ist nicht dein registrierter YubiKey',
    );
    await expect(page.getByRole('button', { name: 'Erneut versuchen' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Weiteren YubiKey hinzufügen' })).toHaveCount(0);
    await shot(page, 'hardware-key-24-wrong-key-revoked.png');
  });

  // an outdated DFX YubiKey app (its status lists no registration namespace, and it refuses that namespace with
  // namespace_refused) cannot register the first YubiKey: this step takes the touch in the browser, and the screen asks
  // to set the app up again
  test('25 the DFX YubiKey app is outdated: the registration uses the browser', async ({ page }) => {
    await openGate(page, { keyState: 'None', helper: 'outdated' }, 'Deinen YubiKey hinzufügen');
    await expect(page.getByTestId('hardware-key-helper-outdated')).toContainText('setup-yubikey-ssh.sh --person');
    await expect(page.getByRole('button', { name: 'Diesen YubiKey hinzufügen' })).toBeVisible();
    await shot(page, 'hardware-key-25-helper-outdated.png');
  });

  // the same outdated app in a browser without YubiKey support: the text names both ways out and waits for "Check
  // again"; the hint that the step uses the browser stays away
  test('26 the DFX YubiKey app is outdated and the browser cannot use the YubiKey', async ({ page }) => {
    await openGate(
      page,
      { keyState: 'None', helper: 'outdated', webAuthn: 'missing' },
      'Dieser Browser kann deinen YubiKey nicht verwenden',
    );
    await expect(page.getByText('Weder dieser Browser noch die DFX-YubiKey-App')).toContainText(
      'setup-yubikey-ssh.sh --person',
    );
    await expect(page.getByTestId('hardware-key-helper-outdated')).toHaveCount(0);
    await shot(page, 'hardware-key-26-helper-outdated-unsupported.png');
  });

  // the account's own Pending YubiKey in an outdated app, next to an active WebAuthn key: the login answers
  // HardwareKeyPending, the app cannot register the YubiKey, and the account confirms with a touch, with the hint
  const OUTDATED_PENDING: Scenario = {
    helper: 'outdated',
    paths: ['Piv', 'WebAuthn'],
    verifyCode: 'HardwareKeyPending',
    verifyStatus: 403,
  };
  const HINT = 'hardware-key-helper-outdated';

  test('27 the DFX YubiKey app is outdated: the account confirms with a touch', async ({ page }) => {
    // a page without focus keeps the waiting screen of the confirmation for the screenshot
    await openGate(page, { ...OUTDATED_PENDING, inBackground: true }, CONFIRM);
    await expect(page.getByTestId(HINT)).toContainText('setup-yubikey-ssh.sh --person');
    await expectNoConfirmButton(page);
    await shot(page, 'hardware-key-27-helper-outdated-confirm.png');
  });

  test('28 the DFX YubiKey app is outdated: the touch was cancelled', async ({ page }) => {
    await openGate(page, { ...OUTDATED_PENDING, webAuthn: 'cancel' }, CANCELLED);
    await expect(page.getByTestId(HINT)).toBeVisible();
    await shot(page, 'hardware-key-28-helper-outdated-cancelled.png');
  });

  // the helper login answers HardwareKeyPending (so the fallback happens), the touch HardwareKeyNotRegistered: the
  // wrong-key screen names the page for a further YubiKey, with the hint
  test('29 the DFX YubiKey app is outdated: the touched YubiKey is not a key of the account', async ({ page }) => {
    await openGate(
      page,
      { ...OUTDATED_PENDING, webAuthnVerifyCode: 'HardwareKeyNotRegistered' },
      'Das ist nicht dein registrierter YubiKey',
    );
    await expect(page.getByRole('link', { name: 'Weiteren YubiKey hinzufügen' })).toBeVisible();
    await expect(page.getByTestId(HINT)).toBeVisible();
    await shot(page, 'hardware-key-29-helper-outdated-wrong-key.png');
  });

  test('30 the DFX YubiKey app is outdated: the registration in the browser has a connection problem', async ({
    page,
  }) => {
    await openGate(page, { keyState: 'None', helper: 'outdated', webAuthnRegister: 500 }, 'Deinen YubiKey hinzufügen');
    await page.getByRole('button', { name: 'Diesen YubiKey hinzufügen' }).click();
    await expect(page.getByRole('heading', { name: 'Verbindungsproblem' })).toBeVisible();
    await expect(page.getByTestId(HINT)).toBeVisible();
    await shot(page, 'hardware-key-30-helper-outdated-error.png');
  });

  // only while the API's approval switch is on: no key of the account is approved yet, the page waits for an admin
  const WAITS = 'Dein YubiKey wartet auf die Freigabe durch einen Admin';

  test('31 the YubiKey waits for the approval of an admin', async ({ page }) => {
    await openGate(page, { approvalWaiting: true }, WAITS);
    await expect(page.getByRole('button', { name: 'Erneut prüfen' })).toBeVisible();
    await shot(page, 'hardware-key-31-approval-pending.png');
  });

  test('32 the first YubiKey added in the browser waits for the approval of an admin', async ({ page }) => {
    await openGate(
      page,
      { keyState: 'None', helper: 'down', registerWaitsForApproval: true },
      'Deinen YubiKey hinzufügen',
    );
    await page.getByRole('button', { name: 'Diesen YubiKey hinzufügen' }).click();
    await expect(page.getByRole('heading', { name: WAITS })).toBeVisible();
    await shot(page, 'hardware-key-32-approval-pending-webauthn.png');
  });

  // the API's login options list only the approved credentials, so the browser ends the touch of a waiting one like a
  // cancelled prompt: the cancelled screen keeps "Try again" and the page for a further YubiKey, and adds one sentence
  // that says conditionally that a recently added YubiKey waits for an admin
  test('33 the touch was cancelled while a credential of the account waits for the approval', async ({ page }) => {
    await openGate(page, { ...WEBAUTHN, webAuthn: 'cancel', credentialWaits: true }, CANCELLED);
    await expect(page.getByTestId('hardware-key-credential-waits')).toHaveText(
      'Hast du einen kürzlich hinzugefügten YubiKey verwendet, öffnet er den Mitarbeiterbereich erst, wenn ein DFX-Administrator ihn freigegeben hat.',
    );
    await expect(page.getByRole('link', { name: 'Weiteren YubiKey hinzufügen' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Erneut versuchen' })).toBeVisible();
    await expect(page.getByRole('heading', { name: WAITS })).toHaveCount(0);
    await shot(page, 'hardware-key-33-cancelled-credential-waits.png');
  });

  // while the API's approval switch is on, the YubiKey added in the browser waits for an admin: the registration screen
  // says so instead of a sign-in right after
  test('34 the registration in the browser while the approval of an admin is required', async ({ page }) => {
    await openGate(
      page,
      { keyState: 'None', helper: 'down', registerWaitsForApproval: true },
      'Deinen YubiKey hinzufügen',
    );
    await expect(
      page.getByText(
        'Dein Konto hat noch keinen YubiKey. Stecke deinen YubiKey ein, drücke die Schaltfläche und berühre den YubiKey, wenn er blinkt. Er öffnet den Mitarbeiterbereich erst, wenn ein DFX-Administrator ihn freigegeben hat.',
        { exact: true },
      ),
    ).toBeVisible();
    await expect(page.getByText('Danach bist du sofort angemeldet.', { exact: false })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Diesen YubiKey hinzufügen' })).toBeVisible();
    await shot(page, 'hardware-key-34-register-approval-required.png');
  });

  // the same while the account already has a key (on the helper path) and adds its YubiKey for this browser: the
  // registration screen says that the YubiKey is added to the account and waits for an admin, instead of a sign-in
  // right after
  test('35 the account has a key: the registration in the browser while the approval of an admin is required', async ({
    page,
  }) => {
    await openGate(
      page,
      { helper: 'down', registerWaitsForApproval: true, webAuthnOptionsCode: 'HardwareKeyNotRegistered' },
      'Deinen YubiKey hinzufügen',
    );
    await expect(
      page.getByText(
        'Dein YubiKey ist für diesen Browser noch nicht hinzugefügt. Stecke deinen YubiKey ein, drücke die Schaltfläche und berühre den YubiKey, wenn er blinkt. Er wird deinem Konto hinzugefügt und öffnet den Mitarbeiterbereich erst, wenn ein DFX-Administrator ihn freigegeben hat.',
        { exact: true },
      ),
    ).toBeVisible();
    await expect(page.getByText('Danach bist du sofort angemeldet.', { exact: false })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Diesen YubiKey hinzufügen' })).toBeVisible();
    await shot(page, 'hardware-key-35-register-approval-required-further-key.png');
  });

  // a page without focus keeps the waiting screen of the renewal for the screenshot; in front its prompt starts by itself
  test('13 the proof runs out soon: the confirmation returns over the open screen', async ({ page }) => {
    await installSyntheticApi(page, WEBAUTHN_WAITING);
    await page.goto(`/sitemap?session=${provenAdminToken(9 * 60)}`);
    await expect(page.getByRole('heading', { name: CONFIRM })).toBeVisible();
    await expect(page.getByTestId('hardware-key-renewal')).toHaveText(
      'Deine YubiKey-Bestätigung läuft bald ab. Deine Seite bleibt, wie sie ist.',
    );
    await expectNoConfirmButton(page);
    await shot(page, 'hardware-key-13-renewal.png');
  });

  // a page in front starts the prompt of the renewal by itself: the touch screen keeps the renewal's sentence while the
  // browser waits for the touch (the prompt stays pending for the screenshot)
  test('36 the proof runs out soon: the browser waits for the touch over the open screen', async ({ page }) => {
    await installSyntheticApi(page, { ...WEBAUTHN, webAuthn: 'pending' });
    await page.goto(`/sitemap?session=${provenAdminToken(9 * 60)}`);
    await expect(page.getByRole('heading', { name: TOUCH })).toBeVisible();
    await expect(page.getByTestId('hardware-key-renewal')).toHaveText(
      'Deine YubiKey-Bestätigung läuft bald ab. Deine Seite bleibt, wie sie ist.',
    );
    await expectNoConfirmButton(page);
    await shot(page, 'hardware-key-36-renewal-touch.png');
  });
});

// /hardware-key/add: a further YubiKey (a replacement after a lost one, a second key), with the pending session
test.describe('Page for a further YubiKey', () => {
  test.use({ timezoneId: 'Europe/Zurich', locale: 'de-CH' });

  const START = 'Weiteren YubiKey hinzufügen';
  const ADD = 'Diesen YubiKey hinzufügen';

  // The card's own heading (h2): in the start state the page title of the layout (h1) has the same text, so a heading
  // matched by name alone resolves to both once the layout has set its title.
  const cardHeading = (page: Page, name: string) => page.getByRole('heading', { level: 2, name });

  async function openAdd(page: Page, scenario: Scenario, heading: string, token = pendingToken()): Promise<void> {
    await installSyntheticApi(page, scenario);
    await page.goto(`/hardware-key/add?session=${token}`);
    await expect(cardHeading(page, heading)).toBeVisible();
  }

  async function addAndExpect(page: Page, scenario: Scenario, heading: string): Promise<void> {
    await openAdd(page, scenario, START);
    await page.getByRole('button', { name: ADD }).click();
    await expect(cardHeading(page, heading)).toBeVisible();
  }

  test('01 with the DFX YubiKey app: the click adds the plugged-in YubiKey', async ({ page }) => {
    await openAdd(page, {}, START);
    await expect(page.getByText('Die DFX-YubiKey-App fügt ihn hinzu', { exact: false })).toBeVisible();
    await shot(page, 'hardware-key-add-01-start-helper.png');
  });

  test('02 without the DFX YubiKey app: the click and one touch add the YubiKey', async ({ page }) => {
    await openAdd(page, { helper: 'down' }, START);
    await expect(page.getByText('berühre den YubiKey, wenn er blinkt', { exact: false })).toBeVisible();
    await shot(page, 'hardware-key-add-02-start-browser.png');
  });

  test('03 no YubiKey plugged in', async ({ page }) => {
    await openAdd(page, { helper: 'no-key' }, 'Stecke den neuen YubiKey ein');
    await shot(page, 'hardware-key-add-03-key-missing.png');
  });

  test('04 the DFX YubiKey app adds the YubiKey', async ({ page }) => {
    await addAndExpect(page, { helper: 'slow-attestation' }, 'Dein YubiKey wird hinzugefügt');
    await shot(page, 'hardware-key-add-04-working.png');
  });

  test('05 the browser waits for the touch', async ({ page }) => {
    await addAndExpect(page, { helper: 'down', webAuthn: 'pending' }, 'Berühre deinen YubiKey');
    await shot(page, 'hardware-key-add-05-touch.png');
  });

  test('06 added through the DFX YubiKey app', async ({ page }) => {
    await addAndExpect(page, {}, 'Dein YubiKey ist hinzugefügt');
    await expect(page.getByText('Melde dich damit in der Mitarbeiter-Anmeldung an.', { exact: false })).toBeVisible();
    await shot(page, 'hardware-key-add-06-added-helper.png');
  });

  test('07 added in the browser, signed in at once', async ({ page }) => {
    await addAndExpect(page, { helper: 'down' }, 'Dein YubiKey ist hinzugefügt');
    await expect(page.getByText('Du bist damit angemeldet.', { exact: false })).toBeVisible();
    await shot(page, 'hardware-key-add-07-added-browser.png');
  });

  test('08 the touch was cancelled', async ({ page }) => {
    await addAndExpect(page, { helper: 'down', webAuthn: 'cancel' }, 'Die Bestätigung wurde abgebrochen');
    await shot(page, 'hardware-key-add-08-cancelled.png');
  });

  test('09 neither the DFX YubiKey app nor the browser can add the YubiKey', async ({ page }) => {
    await openAdd(page, { helper: 'down', webAuthn: 'missing' }, 'Dieser Browser kann deinen YubiKey nicht verwenden');
    await shot(page, 'hardware-key-add-09-unsupported.png');
  });

  test('10 the YubiKey is registered already', async ({ page }) => {
    await addAndExpect(
      page,
      { enroll: 409, enrollCode: 'HardwareKeyAlreadyRegistered' },
      'Dieser YubiKey ist bereits registriert',
    );
    await expect(page.getByRole('button', { name: 'Zur Mitarbeiter-Anmeldung' })).toBeVisible();
    await shot(page, 'hardware-key-add-10-already-registered.png');
  });

  test('11 a security key that is no genuine YubiKey', async ({ page }) => {
    await addAndExpect(
      page,
      { helper: 'down', webAuthnRegister: 400, enrollCode: 'HardwareKeyAttestationInvalid' },
      'Das ist kein echter YubiKey',
    );
    await shot(page, 'hardware-key-add-11-not-yubikey.png');
  });

  test('12 DFX refuses the YubiKey and says why', async ({ page }) => {
    await addAndExpect(
      page,
      { enroll: 400, enrollCode: 'HardwareKeyMismatch' },
      'Der YubiKey konnte nicht hinzugefügt werden',
    );
    await expect(page.getByText('synthetic', { exact: true })).toBeVisible();
    await shot(page, 'hardware-key-add-12-refused.png');
  });

  test('13 network or API error', async ({ page }) => {
    await addAndExpect(page, { enroll: 500 }, 'Verbindungsproblem');
    await shot(page, 'hardware-key-add-13-error.png');
  });

  test('14 the DFX YubiKey app refuses to sign', async ({ page }) => {
    await addAndExpect(page, { helper: 'deny-sign' }, 'Die DFX-YubiKey-App hat die Anfrage abgelehnt');
    await shot(page, 'hardware-key-add-14-helper-denied.png');
  });

  test('15 the account may not use the staff area', async ({ page }) => {
    await addAndExpect(
      page,
      { enroll: 403, enrollCode: 'HardwareKeyUserInactive' },
      'Der Mitarbeiterbereich ist für dein Konto nicht verfügbar',
    );
    await shot(page, 'hardware-key-add-15-blocked.png');
  });

  test('16 the sign-in ran out', async ({ page }) => {
    await addAndExpect(page, { enroll: 401 }, 'Bitte melde dich erneut an');
    await shot(page, 'hardware-key-add-16-session-expired.png');
  });

  test('17 a customer account', async ({ page }) => {
    const customer = jwt({ role: 'User', exp: inSeconds(600) });
    await openAdd(page, {}, 'Diese Seite ist für Mitarbeiterkonten', customer);
    await shot(page, 'hardware-key-add-17-not-staff.png');
  });

  test('18 the menu of a staff account names the page', async ({ page }) => {
    await openAdd(page, {}, START);
    await page.getByRole('button', { name: 'Menü öffnen' }).click();
    await expect(page.getByText(START, { exact: true }).last()).toBeVisible();
    await shot(page, 'hardware-key-add-18-menu.png');
  });

  // an outdated DFX YubiKey app cannot register the YubiKey: after the click the page offers the touch in the browser
  // and asks to set the app up again
  test('19 the DFX YubiKey app is outdated: the click offers the browser', async ({ page }) => {
    await addAndExpect(page, { helper: 'outdated' }, START);
    await expect(page.getByTestId('hardware-key-helper-outdated')).toContainText('setup-yubikey-ssh.sh --person');
    await expect(page.getByText('berühre den YubiKey, wenn er blinkt', { exact: false })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Die DFX-YubiKey-App hat die Anfrage abgelehnt' })).toHaveCount(0);
    await shot(page, 'hardware-key-add-19-helper-outdated.png');
  });

  // the same outdated app in a browser without YubiKey support: the text names both ways out, without the hint
  test('20 the DFX YubiKey app is outdated and the browser cannot use the YubiKey', async ({ page }) => {
    await addAndExpect(
      page,
      { helper: 'outdated', webAuthn: 'missing' },
      'Dieser Browser kann deinen YubiKey nicht verwenden',
    );
    await expect(page.getByText('Weder dieser Browser noch die DFX-YubiKey-App')).toContainText(
      'setup-yubikey-ssh.sh --person',
    );
    await expect(page.getByTestId('hardware-key-helper-outdated')).toHaveCount(0);
    await shot(page, 'hardware-key-add-20-helper-outdated-unsupported.png');
  });

  // after the fallback of an outdated app: the click starts the touch, whose screens keep the hint
  async function addInBrowserAfterOutdated(page: Page, scenario: Scenario, heading: string): Promise<void> {
    await addAndExpect(page, { ...scenario, helper: 'outdated' }, START);
    await expect(page.getByTestId('hardware-key-helper-outdated')).toBeVisible();
    await page.getByRole('button', { name: ADD }).click();
    await expect(page.getByRole('heading', { name: heading })).toBeVisible();
    await expect(page.getByTestId('hardware-key-helper-outdated')).toBeVisible();
  }

  test('21 the DFX YubiKey app is outdated: the touch was cancelled', async ({ page }) => {
    await addInBrowserAfterOutdated(page, { webAuthn: 'cancel' }, 'Die Bestätigung wurde abgebrochen');
    await shot(page, 'hardware-key-add-21-helper-outdated-cancelled.png');
  });

  test('22 the DFX YubiKey app is outdated: the registration in the browser has a connection problem', async ({
    page,
  }) => {
    await addInBrowserAfterOutdated(page, { webAuthnRegister: 500 }, 'Verbindungsproblem');
    await shot(page, 'hardware-key-add-22-helper-outdated-error.png');
  });

  // only while the API's approval switch is on: the browser registration stores the YubiKey and signs nothing in
  test('23 added in the browser, waiting for the approval of an admin', async ({ page }) => {
    await addAndExpect(page, { helper: 'down', registerWaitsForApproval: true }, 'Dein YubiKey ist hinzugefügt');
    await expect(page.getByText('Er wartet auf die Freigabe durch einen Admin', { exact: false })).toBeVisible();
    await shot(page, 'hardware-key-add-23-added-approval-pending.png');
  });

  // the status read after the registration through the DFX YubiKey app gets no answer: the page cannot tell whether the
  // new YubiKey counts at once or waits for an admin, and says only that it is added
  test('24 added through the DFX YubiKey app, the status gets no answer', async ({ page }) => {
    await addAndExpect(page, { statusRead: 500 }, 'Dein YubiKey ist hinzugefügt');
    await expect(
      page.getByText(
        'Der neue YubiKey ist jetzt ein Schlüssel deines Kontos. Melde dich damit in der Mitarbeiter-Anmeldung an.',
        { exact: true },
      ),
    ).toBeVisible();
    await expect(page.getByText('gilt sofort', { exact: false })).toHaveCount(0);
    await expect(page.getByText('Er wartet auf die Freigabe durch einen Admin', { exact: false })).toHaveCount(0);
    await shot(page, 'hardware-key-add-24-added-status-unknown.png');
  });
});

test.describe('Approval of a YubiKey registered on the dashboard', () => {
  test.use({ timezoneId: 'Europe/Zurich', locale: 'de-CH' });

  const CHOOSE = 'Vergleiche die Codes';
  const APPROVE = 'Diesen YubiKey freigeben';
  const FIRST_KEY = { id: 31, comparisonCode: 'K7QM-2XRP', created: '2026-12-06T09:20:00.000Z' };
  const SECOND_KEY = { id: 32, comparisonCode: 'B4TN-9WLC', created: '2026-12-05T14:45:00.000Z' };

  interface ApprovalScenario extends Scenario {
    offered?: boolean; // the API's signal keySelfApproval (default: true)
    waiting?: (typeof FIRST_KEY)[]; // default: one key
    provenBy?: Path; // the key of the session (default: WebAuthn, which confirms with one touch)
    refusal?: { status: number; code?: string }; // the refused confirmation
    listRefusal?: { status: number; code: string }; // the refused list of the waiting keys
    unproven?: boolean; // the API asks for no proof, and the session has none
    unanswered?: 'list' | 'confirmation'; // this request gets no answer, so its busy screen stays
    // the list the open connection sends once this promise resolves (default: the connection stays silent)
    change?: Promise<(typeof FIRST_KEY)[]>;
  }

  // opens the page, with a proven session by default; every approval route answers synthetically
  async function openApproval(page: Page, scenario: ApprovalScenario = {}): Promise<void> {
    const proven = !scenario.unproven;
    const token = proven ? provenAdminToken(12 * 3600) : jwt({ role: 'Admin', exp: inSeconds(12 * 3600) });
    await installSyntheticApi(page, scenario);
    const base = '/v1/auth/hardwareKey';
    // registered later, so it answers before the routes above; what it does not know goes on to them
    await page.route(`**${base}**`, (route) => handle(route));
    await page.route(`**${base}/**`, (route) => handle(route));
    await page.goto(`/hardware-key/approve?session=${token}`);

    async function handle(route: Route): Promise<void> {
      const path = new URL(route.request().url()).pathname;
      if (path === `${base}/status`) {
        return fulfillJson(route, {
          required: proven,
          keyState: 'Active',
          fingerprint: FINGERPRINT,
          proven,
          paths: scenario.paths ?? ['Piv', 'WebAuthn'],
          approvalRequired: true,
          keySelfApproval: scenario.offered ?? true,
          nextStep: proven ? 'Done' : 'Login',
        });
      }
      if (path === base) return fulfillJson(route, [{ id: 1, path: scenario.provenBy ?? 'WebAuthn' }]);
      if (path === `${base}/selfApproval`) {
        if (scenario.unanswered === 'list') return new Promise<void>(() => undefined);
        const { listRefusal } = scenario;
        if (listRefusal)
          return fulfillJson(route, { ...listRefusal, statusCode: listRefusal.status }, listRefusal.status);
        return fulfillJson(route, scenario.waiting ?? [FIRST_KEY]);
      }
      if (path === `${base}/selfApproval/wait`) {
        const list = await (scenario.change ?? new Promise<never>(() => undefined));
        return route.fulfill({ contentType: 'text/event-stream', body: `data: ${JSON.stringify(list)}\n\n` });
      }
      if (path === `${base}/selfApproval/webAuthn/challenge`) {
        return fulfillJson(route, {
          challenge: 'CgsM',
          rpId: 'localhost',
          allowCredentials: [{ type: 'public-key', id: 'BwgJ' }],
          userVerification: 'discouraged',
          timeout: 60000,
        });
      }
      if (path === `${base}/webAuthn/verify`) {
        // the sign-in in the browser: a session proven by the WebAuthn key, never the same token as before
        const accessToken = jwt({ role: 'Admin', hardwareKey: 2, exp: inSeconds(12 * 3600) });
        return fulfillJson(route, { accessToken });
      }
      if (path === `${base}/selfApproval/webAuthn/verify`) {
        if (scenario.unanswered === 'confirmation') return new Promise<void>(() => undefined);
        const { refusal } = scenario;
        if (refusal) return fulfillJson(route, { ...refusal, statusCode: refusal.status }, refusal.status);
        return fulfillJson(route, { ...REGISTERED_CREDENTIAL, id: FIRST_KEY.id, approved: true });
      }
      return route.fallback();
    }
  }

  async function confirmFirst(page: Page, scenario: ApprovalScenario, heading: string): Promise<void> {
    await openApproval(page, scenario);
    await page.getByRole('radio', { name: new RegExp(FIRST_KEY.comparisonCode) }).check();
    await page.getByRole('button', { name: APPROVE }).click();
    await expect(page.getByRole('heading', { name: heading })).toBeVisible();
  }

  /** The list with the signed-in account, whose e-mail address comes with an answer of its own, and the reload. */
  async function expectChoice(page: Page): Promise<void> {
    await expect(page.getByRole('heading', { name: CHOOSE })).toBeVisible();
    await expect(page.getByText(STAFF_MAIL, { exact: true })).toBeVisible();
    await expect(page.getByText(`DFX-Konto ${STAFF_ACCOUNT}`, { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Erneut prüfen' })).toBeEnabled();
  }

  test('01 one key waits, nothing is chosen yet', async ({ page }) => {
    await openApproval(page);
    await expectChoice(page);
    await expect(page.getByRole('radio')).not.toBeChecked();
    await expect(page.getByRole('button', { name: APPROVE })).toBeDisabled();
    await shot(page, 'hardware-key-approve-01-one-key.png');
  });

  test('02 several keys wait, one is chosen', async ({ page }) => {
    await openApproval(page, { waiting: [FIRST_KEY, SECOND_KEY] });
    await page.getByRole('radio', { name: new RegExp(SECOND_KEY.comparisonCode) }).check();
    await expect(page.getByRole('button', { name: APPROVE })).toBeEnabled();
    await expectChoice(page);
    await shot(page, 'hardware-key-approve-02-several-keys.png');
  });

  test('03 nothing waits', async ({ page }) => {
    await openApproval(page, { waiting: [] });
    await expect(page.getByRole('heading', { name: 'Keine Registrierung wartet auf dich' })).toBeVisible();
    await shot(page, 'hardware-key-approve-03-none.png');
  });

  test('04 the API does not offer the approval', async ({ page }) => {
    await openApproval(page, { offered: false });
    await expect(page.getByRole('heading', { name: 'Das ist im Moment nicht verfügbar' })).toBeVisible();
    await shot(page, 'hardware-key-approve-04-not-offered.png');
  });

  test('05 the browser waits for the touch', async ({ page }) => {
    await confirmFirst(page, { webAuthn: 'pending' }, TOUCH);
    await shot(page, 'hardware-key-approve-05-touch.png');
  });

  test('06 the touch was cancelled', async ({ page }) => {
    await confirmFirst(page, { webAuthn: 'cancel' }, CANCELLED);
    await shot(page, 'hardware-key-approve-06-cancelled.png');
  });

  test('07 approved', async ({ page }) => {
    await confirmFirst(page, {}, 'Dein YubiKey ist freigegeben');
    await shot(page, 'hardware-key-approve-07-approved.png');
  });

  const REFUSALS: [string, string, NonNullable<ApprovalScenario['refusal']>, string][] = [
    ['08', 'wrong-key', { status: 403, code: 'HardwareKeyNotRegistered' }, 'Das ist nicht dein registrierter YubiKey'],
    [
      '09',
      'already-approved',
      { status: 409, code: 'HardwareKeyStatusConflict' },
      'Dieser YubiKey ist bereits freigegeben',
    ],
    ['10', 'gone', { status: 404, code: 'HardwareKeyNotFound' }, 'Diese Registrierung gibt es nicht mehr'],
    [
      '11',
      'not-allowed',
      { status: 403, code: 'HardwareKeySelfApprovalNotAllowed' },
      'Ein DFX-Administrator muss diesen YubiKey freigeben',
    ],
    ['12', 'sign-in-again', { status: 403, code: 'HardwareKeyProofRequired' }, 'Bitte melde dich erneut an'],
    ['13', 'error', { status: 500 }, 'Dieser Schritt konnte nicht abgeschlossen werden'],
  ];
  for (const [number, name, refusal, heading] of REFUSALS) {
    test(`${number} the confirmation is refused: ${name}`, async ({ page }) => {
      await confirmFirst(page, { refusal }, heading);
      await shot(page, `hardware-key-approve-${number}-${name}.png`);
    });
  }

  test('14 the DFX YubiKey app cannot confirm: the touches in the browser', async ({ page }) => {
    await confirmFirst(page, { provenBy: 'Piv', helper: 'down' }, 'In deinem Browser bestätigen');
    await shot(page, 'hardware-key-approve-14-browser.png');
  });

  test('15 this device cannot confirm the approval yet', async ({ page }) => {
    const heading = 'Dieses Gerät kann die Freigabe noch nicht bestätigen';
    await confirmFirst(page, { provenBy: 'Piv', helper: 'down', paths: ['Piv'] }, heading);
    await shot(page, 'hardware-key-approve-15-cannot-confirm.png');
  });

  test('16 the menu names the page while the API offers the approval', async ({ page }) => {
    await openApproval(page);
    await expectChoice(page);
    await page.getByRole('button', { name: 'Menü öffnen' }).click();
    // inside the menu: the title of the page has the same words
    const menu = page.locator('#dfx-navigation-menu');
    await expect(menu.getByText('Deinen YubiKey für das Dashboard freigeben', { exact: true })).toBeVisible();
    await shot(page, 'hardware-key-approve-16-menu.png');
  });

  test('17 the YubiKey of the session cannot approve another one', async ({ page }) => {
    await openApproval(page, { listRefusal: { status: 403, code: 'HardwareKeyApprovalPending' } });
    const heading = 'Der YubiKey, mit dem du angemeldet bist, kann keinen anderen freigeben';
    await expect(page.getByRole('heading', { name: heading })).toBeVisible();
    await shot(page, 'hardware-key-approve-17-key-refused.png');
  });

  test('18 a session without a proof signs in with the YubiKey first', async ({ page }) => {
    await openApproval(page, { unproven: true });
    await expect(page.getByRole('heading', { name: 'Bestätige zuerst, wer du bist' })).toBeVisible();
    await shot(page, 'hardware-key-approve-18-prove.png');
  });

  test('19 the chosen key waits no more: the open connection drops it, and the choice is cleared', async ({ page }) => {
    let send: (list: (typeof FIRST_KEY)[]) => void = () => undefined;
    const change = new Promise<(typeof FIRST_KEY)[]>((resolve) => (send = resolve));
    await openApproval(page, { waiting: [FIRST_KEY, SECOND_KEY], change });
    await page.getByRole('radio', { name: new RegExp(FIRST_KEY.comparisonCode) }).check();

    send([SECOND_KEY]);

    await expect(page.getByText('Der YubiKey, den du gewählt hast, wartet nicht mehr auf die Freigabe.')).toBeVisible();
    await expect(page.getByRole('radio')).toHaveCount(1);
    await expect(page.getByRole('radio')).not.toBeChecked();
    await expectChoice(page);
    await shot(page, 'hardware-key-approve-19-choice-left.png');
  });

  test('20 the chosen key waits no more, and no other one waits', async ({ page }) => {
    let send: (list: (typeof FIRST_KEY)[]) => void = () => undefined;
    const change = new Promise<(typeof FIRST_KEY)[]>((resolve) => (send = resolve));
    await openApproval(page, { change });
    await page.getByRole('radio', { name: new RegExp(FIRST_KEY.comparisonCode) }).check();

    send([]);

    await expect(page.getByRole('heading', { name: 'Keine Registrierung wartet auf dich' })).toBeVisible();
    await expect(page.getByText('Der YubiKey, den du gewählt hast, wartet nicht mehr auf die Freigabe.')).toBeVisible();
    await shot(page, 'hardware-key-approve-20-choice-left-none.png');
  });

  test('21 the page loads the list', async ({ page }) => {
    // only the page itself asks for the list, so this is no longer the loading of the app
    const listRequest = page.waitForRequest((request) => request.url().endsWith('/auth/hardwareKey/selfApproval'));
    await openApproval(page, { unanswered: 'list' });
    await listRequest;
    await expect(page.getByRole('status', { name: 'Laden' })).toBeVisible();
    await shot(page, 'hardware-key-approve-21-loading.png');
  });

  test('22 the confirmation is checked', async ({ page }) => {
    await confirmFirst(page, { unanswered: 'confirmation' }, 'Dein YubiKey wird geprüft');
    await shot(page, 'hardware-key-approve-22-working.png');
  });

  // the DFX YubiKey app cannot confirm, so the page offers the two touches in the browser
  const IN_BROWSER: ApprovalScenario = { provenBy: 'Piv', helper: 'down' };
  async function confirmInBrowser(page: Page, scenario: ApprovalScenario): Promise<void> {
    await confirmFirst(page, { ...IN_BROWSER, ...scenario }, 'In deinem Browser bestätigen');
    await page.getByRole('button', { name: 'Mit zwei Berührungen bestätigen' }).click();
  }

  test('23 the browser waits for the first of two touches', async ({ page }) => {
    await confirmInBrowser(page, { webAuthn: 'pending' });
    await expect(page.getByText('Erste von zwei Berührungen', { exact: false })).toBeVisible();
    await shot(page, 'hardware-key-approve-23-first-touch.png');
  });

  test('24 the browser waits for the second of two touches', async ({ page }) => {
    await confirmInBrowser(page, { webAuthn: 'second-pending' });
    await expect(page.getByText('Zweite Berührung, mit demselben YubiKey', { exact: false })).toBeVisible();
    await shot(page, 'hardware-key-approve-24-second-touch.png');
  });

  test('25 the sign-in changed in another tab', async ({ page }) => {
    await confirmFirst(page, IN_BROWSER, 'In deinem Browser bestätigen');
    // what the sign-out of another tab leaves behind
    await page.evaluate(() => localStorage.removeItem('dfx.authenticationToken'));
    await page.getByRole('button', { name: 'Mit zwei Berührungen bestätigen' }).click();
    const heading = 'Deine Anmeldung hat sich in einem anderen Tab geändert';
    await expect(page.getByRole('heading', { name: heading })).toBeVisible();
    await shot(page, 'hardware-key-approve-25-session-changed.png');
  });
});

test.describe('Admin page of the staff YubiKeys', () => {
  test.use({ timezoneId: 'Europe/Zurich', locale: 'de-CH' });

  async function openAdmin(page: Page, keys: KeyLists = staffKeys, scenario: Scenario = {}): Promise<void> {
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
    await expect(page.getByText('Diesen Schlüssel sperren?')).toBeVisible();
    await shot(page, 'hardware-keys-admin-04-revoke.png');
  });

  test('05 no keys', async ({ page }) => {
    await openAdmin(page, { Pending: [], Active: [] });
    await expect(page.getByText('Kein YubiKey wartet auf Freigabe.')).toBeVisible();
    await shot(page, 'hardware-keys-admin-05-empty.png');
  });

  test('09 an active WebAuthn key next to a helper key', async ({ page }) => {
    // a WebAuthn credential carries no serial and no firmware; it was used, approved by an admin of another account
    const webAuthnKey = {
      id: 8,
      userDataId: 4103,
      name: 'Test RealUnit',
      mail: 'realunit@example.com',
      fingerprint: 'SHA256:Wb4Kx8Nq2Lr6Tz0Vy3Pc7Hd1Jm5Fs9Ag2Eo4Iu6Ry8Q',
      publicKey: 'webauthn-es256 MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAESyntheticWebAuthnKey',
      status: 'Active',
      path: 'WebAuthn',
      created: '2026-12-05T10:30:00.000Z',
      lastUsed: '2026-12-06T08:05:00.000Z',
      approved: true,
      approvedAt: '2026-12-05T11:00:00.000Z',
      approvedBy: 4001,
    };
    await openAdmin(page, { Pending: [], Active: [...staffKeys.Active, webAuthnKey] });
    await expect(page.getByText('Browser (WebAuthn)')).toBeVisible();
    await shot(page, 'hardware-keys-admin-09-webauthn.png');
  });

  const WITH_WAITING: KeyLists = { Pending: [], Active: [...staffKeys.Active, WAITING_KEY] };
  const approveWaiting = async (page: Page) => {
    await page
      .getByRole('row', { name: /Test Marketing/ })
      .getByRole('button', { name: 'Freigeben', exact: true })
      .click();
    await expect(page.getByText('Diesen YubiKey freigeben?')).toBeVisible();
  };

  test('10 an active key waits for the approval of an admin', async ({ page }) => {
    await openAdmin(page, WITH_WAITING);
    await expect(page.getByRole('cell', { name: 'Noch nicht freigegeben' })).toBeVisible();
    await expect(page.getByText('von #4001')).toBeVisible();
    await shot(page, 'hardware-keys-admin-10-approval-waiting.png');
  });

  test('11 approval of an active key', async ({ page }) => {
    await openAdmin(page, WITH_WAITING);
    await approveWaiting(page);
    await shot(page, 'hardware-keys-admin-11-approve-active.png');
  });

  test('12 an admin cannot approve a key of their own account', async ({ page }) => {
    await openAdmin(page, WITH_WAITING, { approve: 403, approveCode: 'HardwareKeySelfApproval' });
    await approveWaiting(page);
    await page.getByRole('dialog').getByRole('button', { name: 'Freigeben', exact: true }).click();
    await expect(page.getByRole('alert')).toContainText('Du kannst keinen YubiKey deines eigenen Kontos freigeben.');
    await shot(page, 'hardware-keys-admin-12-self-approval.png');
  });

  // the YubiKey that proved the session no longer counts: a reload keeps the proven token, so only a new sign-in helps
  test('13 the approval needs a new sign-in with a YubiKey that counts', async ({ page }) => {
    await openAdmin(page, WITH_WAITING, { approve: 403, approveCode: 'HardwareKeyProofRequired' });
    await approveWaiting(page);
    await page.getByRole('dialog').getByRole('button', { name: 'Freigeben', exact: true }).click();
    await expect(page.getByRole('alert')).toContainText(
      'Deine Anmeldung gilt für diese Änderung nicht mehr: Dein YubiKey öffnet den Mitarbeiterbereich nicht mehr. Melde dich ab, melde dich mit einem gültigen YubiKey erneut an und versuche es noch einmal.',
    );
    await expect(page.getByRole('alert')).not.toContainText('Lade die Seite neu');
    await shot(page, 'hardware-keys-admin-13-proof-required.png');
  });

  // an active WebAuthn key has no code that ssh-keygen shows: the dialog asks for the confirmation of the registration
  test('15 approval of an active WebAuthn key', async ({ page }) => {
    const waitingWebAuthn = {
      id: 10,
      userDataId: 4105,
      name: 'Test Browser',
      mail: 'browser@example.com',
      fingerprint: 'SHA256:Wa7Bq2Mz5Kx9Lp3Nr6Tv1Yc8Fh4Jd0Gs2Ei5Ou7Qw9R',
      publicKey: 'webauthn-es256 MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAESyntheticWaitingWebAuthnKey',
      status: 'Active',
      path: 'WebAuthn',
      created: '2026-12-06T10:05:00.000Z',
      approved: false,
    };
    await openAdmin(page, { Pending: [], Active: [...staffKeys.Active, waitingWebAuthn] });
    await page
      .getByRole('row', { name: /Test Browser/ })
      .getByRole('button', { name: 'Freigeben', exact: true })
      .click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toContainText('persönlich oder am Telefon bestätigt');
    await expect(dialog).toContainText('06.12.2026');
    await shot(page, 'hardware-keys-admin-15-approve-webauthn.png');
  });

  test('14 the key changed meanwhile', async ({ page }) => {
    await openAdmin(page, WITH_WAITING, { approve: 409, approveCode: 'HardwareKeyStatusConflict' });
    await approveWaiting(page);
    await page.getByRole('dialog').getByRole('button', { name: 'Freigeben', exact: true }).click();
    await expect(page.getByRole('alert')).toContainText('Der YubiKey ist nicht mehr in einem Zustand');
    await shot(page, 'hardware-keys-admin-14-status-conflict.png');
  });
});
