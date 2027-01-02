/**
 * Staff hardware-key login (YubiKey): the staff sign-in screen (/hardware-key), the page for a further YubiKey
 * (/hardware-key/add), the gate in front of the staff areas and the admin page of the staff keys (/admin/hardware-keys),
 * against the real API and database.
 *
 * The local signing helper is an external program on the staff Mac; fixtures/hardware-key.ts stands in for it with a
 * real Ed25519 key whose SSHSIG signatures the API verifies. When the helper answers, the gate proves the session by
 * itself: no button, no touch. A key of that helper is planted in hardware_key as the starting state where a case needs
 * one; a registration case gives the stand-in an attestation of this run's PIV test chain. Each case uses its own
 * wallet.
 *
 * The WebAuthn fallback (helper not reachable) needs a secure context in the browser: on this stack's app host
 * (http://frontend.e2e.test, plain http on a host other than localhost) the browser offers no WebAuthn. The WebAuthn
 * cases therefore open the page through the loopback forwarder (PASSKEY_PAGE_ORIGIN, http://localhost:3001), a secure
 * context. The API takes WebAuthn from the first entry of SERVICES_URL, where that is https or localhost, and from the
 * staff dashboard; the api service keeps http://frontend.e2e.test there for the links of all other specs, so it takes
 * WebAuthn from the dashboard only, and the WebAuthn ceremonies run against api-webauthn, a second process of the same
 * API on the same database whose origin is http://localhost:3001
 * (RP ID localhost) and which trusts the root of this run's FIDO test chain (compose.yml, scripts/fido-test-chain.mjs).
 * fixtures/hardware-key-webauthn.ts sends the page's API requests there and stands in for the YubiKey only: it answers
 * navigator.credentials with a packed attestation of that chain and with assertions of the credential's own key. Real
 * ceremonies run through the gate, the API and the database: adding the first key with a touch, signing in with a touch
 * whose prompt starts by itself, without a click and without an add button (the stored counter grows), a page in the
 * background whose confirmation waits without a button and starts once the page is visible and focused, a further
 * YubiKey on /hardware-key/add for a proven session (menu) and for a pending one (the link of the wrong-key screen), a
 * credential that is not the account's (wrong-key screen), a cancelled prompt that starts nothing by itself and "Try
 * again" for a sign-in, a first registration and /hardware-key/add, /hardware-key/add with the registered YubiKey
 * (already registered), a stored registration whose answer the page never receives (connection problem, then "Try
 * again" and the touch), and the renewal by touch of a tab that comes back to the front. A case that wants the waiting
 * screen of the confirmation sets the page's visibility and focus itself (controlPageFront). The
 * helper path of /hardware-key/add adds a new YubiKey for a pending session and signs in with it. A key set up
 * for the helper only is no dead end while the helper is down: in a browser without WebAuthn (the plain http app host)
 * the gate stays on its explanation until the helper answers and then signs in by itself; with the api service behind
 * the page, which refuses a registration from this page's origin (HardwareKeyClientDataInvalid), nothing is stored and
 * the page opened again signs in through the helper. The registration of the account's own Pending key that the API refuses
 * (HardwareKeyMismatch) inside the sign-in ends on its own screen, and "Try again" runs the helper path again. On the
 * helper path, a revoked YubiKey that stays plugged in ends on the wrong-key screen without a write, and a genuine new
 * YubiKey of an account without an active key signs in by itself; for an account with a key, a YubiKey of another
 * account and another genuine YubiKey end on the wrong-key screen without a registration (owner decision 2026-12-12),
 * also for an account whose keys are WebAuthn credentials only, which then adds the helper's YubiKey on
 * /hardware-key/add. A blocked staff user gets the blocked screen, and a signature the API refuses gets
 * its own screen.
 *
 * /hardware-key/approve (the approval of a YubiKey registered on the dashboard) proves the session and then follows the
 * signal keySelfApproval of this run's API, recorded on each case (api:keySelfApproval). Where the API offers the
 * approval, four cases against api-approval register a YubiKey as the dashboard does
 * (fixtures/hardware-key-dashboard.ts) and approve it on the page: with two touches after a helper that cannot sign the
 * approval, with one touch in a session proven in the browser (this key is registered while the page is open and appears
 * without a reload), through a helper that signs it, and so again after "Check again", which reads the list once, clears
 * the choice and approves nothing. The key is then approved by its owner, off the list and signs
 * in. Where the API does not offer it, these four skip. The unproven role
 * token of api-switch-off is led to the staff sign-in and back, or told that nothing is offered.
 *
 * A pending session goes from every page to the staff sign-in by itself - from the home page, from /buy and from
 * /account - and the staff sign-in opens the page it wanted after the proof, or the staff home from the home page; no
 * page asks the API for another token with the pending one (POST /v1/user/change), which looped on DEV before
 * (describe 'pending session').
 *
 * For every covered role (Admin, SuperAdmin, Compliance, Support, RealUnit, Marketing), an account without any YubiKey
 * starts on the home page with the pending token, is led to the staff sign-in by itself, adds its first YubiKey through
 * the helper or, without the helper, with one touch, lands on the first page of its role and keeps the proven session
 * after a reload; a customer on the same stack is never sent there (describe 'first YubiKey of every staff role').
 *
 * Which position of the API's hardwareKeyLogin switch runs where: the api service runs the backend's loc file, where
 * the switch is on, so every case above and the menu and admin cases run with it on; the login there gives a pending
 * account token. The switch-off cases (describe 'API switch hardwareKeyLogin off') run against api-switch-off, a third
 * process of the same API on the same database with LOC_HARDWARE_KEY_LOGIN=off (compose.yml): the staff login there
 * gives the role token itself (fixtures/hardware-key-switch-off.ts logs in there and sends the page's API requests
 * there). With the switch off, a staff screen without proofFor opens without the gate;
 * the staff sign-in (proofFor: every role of the hardware-key login) registers a first key through the helper and
 * proves the role token, and the admin page (proofFor: Admin) proves it, because the API's key administration refuses
 * a session without the proof. Two of them reach those gates by a client-side navigation from the open sitemap (its
 * links "Hardware keys" and "Staff sign-in"): the gate of the new route proves before the key list or the staff home
 * shows.
 *
 * The API switch hardwareKeyAdminApproval (a key counts only after an admin of another account approved it, or, for a
 * key registered on the dashboard, its owner) is off in every API process above but api-approval (env/api.env,
 * LOC_HARDWARE_KEY_ADMIN_APPROVAL=off), so the cases above register keys and sign in with them at once. The exceptions
 * are the four cases on api-approval in which the owner approves a key registered on the dashboard: the approval is
 * required there, and that key signs in only after it. An Active key the harness plants is approved by default
 * (approvedAt set, no admin of the run gave it; fixtures/hardware-key-proof.ts), so it counts in both positions of the
 * switch; a case that needs a planted Active key without approval plants it so (approved false); keys planted Pending,
 * Revoked or Rejected carry none.
 * describe 'approval by an admin' covers the switch: an admin approves the waiting key of another account on the admin
 * page and is refused for a key of the own account; the admin page names a key another admin approved meanwhile
 * (HardwareKeyStatusConflict), shows its general text for a refusal without its own text, asks to sign out and in again
 * with a YubiKey that counts when the admin's own key no longer counts at the decision (HardwareKeyProofRequired), and
 * approves a waiting browser (WebAuthn) key after the confirmation of its registration; against api-approval, the one
 * process without the override LOC_HARDWARE_KEY_ADMIN_APPROVAL=off, so it runs the switch as backend
 * src/config/environments/loc.ts sets it (compose.yml, fixtures/hardware-key-approval.ts), a key without approval
 * waits on the helper path and signs in once another admin approved it, a YubiKey added in the browser is stored
 * without a token, waits and signs in with a touch after the approval (also with an outdated helper, whose wait looks
 * again without the helper and shows
 * the touch by itself after the approval, also when status reads of that wait get no answer: by itself the wait stays,
 * on "Check again" the connection problem looks again without the helper; "Check again" after the helper was quit whose
 * status read gets no answer shows the connection problem and, after the approval, the touch without the hint; an
 * outdated helper's step whose login options get no answer shows the connection problem with the hint and sends no
 * hardware-key request and no request to the helper by itself until "Try again"), a status read of the wait and, on
 * /hardware-key/add, the status read after a helper registration that answer only after the sign-in ran out leave
 * "Please sign in again", the first YubiKey added through the helper waits without a login, /hardware-key/add
 * says that the new YubiKey waits (through the helper, and in the browser, which answers without a token) and says
 * neither that it counts nor that it waits when the status read after the helper registration fails, the wait after a
 * signed sign-in of that new YubiKey ends by itself with its approval (sign-in) and with its revocation (wrong-key
 * screen), and with mixed keys the path in use decides: a waiting helper key next to an approved WebAuthn key waits
 * instead of the wrong-key screen while a YubiKey that is no key of that account gets the wrong-key screen with the
 * page for a further key and a revoked helper key of that account gets it without that page, the own Pending helper
 * key of that account gets it with that page, which activates it, a helper key of the account that another admin
 * approves between the refused challenge and the keys signs in with one signature, a revoked helper key of an account
 * without an active helper key gets the wrong-key screen without that page, the touch of a waiting WebAuthn credential
 * next to an approved one (which the browser ends like a cancelled prompt) gets the cancelled screen with "Try again",
 * the link to the page for a further key and the sentence that a recently added YubiKey opens the staff area only after
 * an approval, without the waiting screen, and "Try again" signs in with it once another admin approved it, while a
 * cancelled touch of an account with an approved WebAuthn credential only gets the plain cancelled screen with "Try
 * again" and that link, without that sentence, and a new browser credential next to an approved helper key waits and is not offered for a second registration; without the
 * helper, an account whose only key is revoked is offered the registration at once (no connection problem) and its new
 * YubiKey waits; with the switch off, a key without approval signs in at once. No case but the four above skips. See
 * docs/test-architecture.md.
 *
 * The app's switch internalPages, in the position of the set of the run: while it is off, the sign-in cases run and land
 * on the account page in place of the staff home, and a case that needs a staff page proves that page closed
 * (fixtures/staff-pages.ts).
 */

import type { Page, Route } from '@playwright/test';
import {
  apiGet,
  authToken,
  expect,
  gotoWithSession,
  normPath,
  openScreen,
  queryOne,
  queryRows,
  test,
} from './fixtures';
import { cleanupCreatedData, createUser } from './fixtures/factories';
import { followSelfApproval, followSwitch } from './fixtures/follow-switch';
import {
  createFakeHardwareKey,
  FakeHelperState,
  loginStaff,
  plantHardwareKey,
  proveAnyStaffSession,
  serveFakeHelper,
  tokenClaims,
} from './fixtures/hardware-key';
import {
  approvalApiUrl,
  approvalStatus,
  approveAtApi,
  revokeAtApi,
  useApprovalApi,
} from './fixtures/hardware-key-approval';
import { testChainAttestation } from './fixtures/hardware-key-attestation';
import { DASHBOARD_ORIGIN, registerOnDashboard, signInOnDashboard } from './fixtures/hardware-key-dashboard';
import {
  controlPageFront,
  FakeYubiKey,
  plantWebAuthnKey,
  serveFakeWebAuthn,
  setPageFront,
  useWebAuthnApi,
  webAuthnApiUrl,
} from './fixtures/hardware-key-webauthn';
import { loginStaffSwitchOff, switchOffStatus, useSwitchOffApi } from './fixtures/hardware-key-switch-off';
import { staffPagesOn } from './fixtures/staff-pages';
import type { HardwareKeyStaffWallet } from './fixtures/test-data';
import { ensurePasskeyPage, PASSKEY_PAGE_ORIGIN } from './passkey-virtual-authenticator';

/** The switch rootLoginRedirect in the switch set of the run, followed and recorded for the running case. */
function rootLoginRedirect(): boolean {
  return followSwitch('rootLoginRedirect');
}

// the WebAuthn cases need a secure context: the staff sign-in through the loopback forwarder (see the header)
const SECURE_SIGN_IN = `${PASSKEY_PAGE_ORIGIN}/hardware-key?lang=en`;
// the page for a further YubiKey, likewise in a secure context
const SECURE_ADD = `${PASSKEY_PAGE_ORIGIN}/hardware-key/add?lang=en`;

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

/**
 * Where the staff sign-in lands after the proof: `home`, or the account page while the switch internalPages is off and
 * the staff page `home` is no page of the app. The root is no staff page.
 */
function staffLanding(home: string): string {
  return followSwitch('internalPages') || home === '/' ? home : '/account';
}

/**
 * The compliance dashboard is on screen, with no screen of the gate left over it. While the switch internalPages is off,
 * the staff sign-in opens the account page in its place, which has no gate.
 */
async function expectComplianceDashboard(page: Page): Promise<void> {
  if (staffLanding('/compliance') === '/account') {
    await waitForPath(page, '/account', 'the account page opens after the proof');
    await expect(page.locator(GATE_SCREEN)).toHaveCount(0);
    return;
  }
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
  return (await loginCount(keyId)) > 0;
}

async function loginCount(keyId: number): Promise<number> {
  const row = await queryOne<{ n: string }>('SELECT count(*) AS n FROM hardware_key_login WHERE "hardwareKeyId" = $1', [
    keyId,
  ]);
  return Number(row?.n ?? 0);
}

/** The login rows of the account, on any of its keys. */
async function accountLoginCount(account: number): Promise<number> {
  const row = await queryOne<{ n: string }>('SELECT count(*) AS n FROM hardware_key_login WHERE "userDataId" = $1', [
    account,
  ]);
  return Number(row?.n ?? 0);
}

/**
 * The page still holds the pending token of that login: the user the API named in it (`hardwareKeyUser`, the user's
 * id, not the account's), the account the login returned and no proven key.
 */
async function expectPendingToken(page: Page, pendingJwt: string, account: number): Promise<void> {
  const pending = tokenClaims(pendingJwt);
  expect(pending.hardwareKeyUser).toEqual(expect.any(Number));
  const claims = tokenClaims((await authToken(page)) as string);
  expect(claims.role).toBe(pending.role);
  expect(claims.hardwareKeyUser).toBe(pending.hardwareKeyUser);
  expect(claims.account).toBe(account);
  expect(claims.hardwareKey).toBeUndefined();
}

/** The rows of this YubiKey (fingerprint), on any account. */
async function rowsOfKey(fingerprint: string): Promise<{ id: number; userDataId: number; status: string }[]> {
  return queryRows<{ id: number; userDataId: number; status: string }>(
    'SELECT id, "userDataId" AS "userDataId", status FROM hardware_key WHERE fingerprint = $1 ORDER BY id',
    [fingerprint],
  );
}

const WRONG_KEY_HEADING = 'This is not your registered YubiKey';
const WRONG_KEY_HELPER_TEXT = 'The YubiKey plugged in is not the one registered for your account.';

/** The answer of the next helper registration (POST auth/hardwareKey) of this page. */
function nextRegistration(page: Page) {
  return page.waitForResponse(
    (r) => new URL(r.url()).pathname.endsWith('/auth/hardwareKey') && r.request().method() === 'POST',
  );
}

/** The status changes of the key's Registered events, oldest first. */
async function registeredEvents(keyId: number): Promise<{ previousStatus: string | null; nextStatus: string }[]> {
  return queryRows<{ previousStatus: string | null; nextStatus: string }>(
    `SELECT "previousStatus", "nextStatus" FROM hardware_key_event
     WHERE "hardwareKeyId" = $1 AND action = 'Registered' ORDER BY id`,
    [keyId],
  );
}

interface StoredWebAuthnKey {
  id: number;
  status: string;
  method: string;
  fingerprint: string;
  signCount: string;
}

/** The WebAuthn credential of the account with this credential id, as the API stored it. */
async function webAuthnKeyOf(account: number, key: FakeYubiKey): Promise<StoredWebAuthnKey | undefined> {
  return queryOne<StoredWebAuthnKey>(
    `SELECT id, status, method, fingerprint, "signCount" FROM hardware_key WHERE "userDataId" = $1 AND "credentialId" = $2`,
    [account, key.id],
  );
}

/**
 * A staff session without the helper, whose page talks to the API process with the WebAuthn origin and whose YubiKey is
 * the stand-in: the WebAuthn fallback of the gate with real ceremonies.
 */
async function staffWithWebAuthn(page: Page, walletIndex: HardwareKeyStaffWallet, plugged = new FakeYubiKey()) {
  const session = await loginStaff(walletIndex);
  await serveFakeHelper(page, { key: createFakeHardwareKey(), mode: 'down' });
  const webAuthn = await serveFakeWebAuthn(page, plugged);
  await useWebAuthnApi(page);
  await ensurePasskeyPage();
  return { ...session, webAuthn };
}

/**
 * A staff session on a computer whose helper answers but cannot register a YubiKey (it does not sign in the registration
 * namespace), with the
 * stand-in YubiKey for the WebAuthn path and the API process with the WebAuthn origin. helper is the state of the
 * stand-in helper: a case quits it with mode 'down'.
 */
async function staffWithOutdatedHelper(
  page: Page,
  walletIndex: HardwareKeyStaffWallet,
  mode: 'outdated' | 'refuse-enrollment',
) {
  const session = await loginStaff(walletIndex);
  const refused: string[] = [];
  const helper: FakeHelperState = { key: createFakeHardwareKey(), mode };
  const signed = await serveFakeHelper(page, helper, refused);
  const webAuthn = await serveFakeWebAuthn(page, new FakeYubiKey());
  await useWebAuthnApi(page);
  await ensurePasskeyPage();
  return { ...session, signed, refused, webAuthn, helper };
}

const HELPER_OUTDATED_HINT =
  'Your DFX YubiKey app is outdated and cannot register your YubiKey, so this step uses your browser. Set up the DFX YubiKey app again on this computer with setup-yubikey-ssh.sh --person.';

test.describe.configure({ mode: 'serial' });

test.describe('Staff hardware-key login', () => {
  test.afterAll(async () => {
    await cleanupCreatedData();
  });

  test('/hardware-key sends a customer through the root according to rootLoginRedirect', async ({ page }) => {
    const customer = await createUser({ tag: 'hwkey-customer', language: 'EN' });

    await gotoWithSession(page, '/hardware-key', customer.jwt);

    if (rootLoginRedirect()) {
      await waitForPath(page, '/account', 'a customer has no staff area to open');
    } else {
      await waitForPath(page, '/', 'a customer has no staff area to open');
    }
  });

  // /hardware-key without a session (the login page, not the error page): shared/account-signed-out.spec.ts.

  test('/hardware-key proves a staff member through the helper by itself and opens the staff area', async ({
    page,
  }) => {
    const staff = await staffWithKey(page, 80);

    await gotoWithSession(page, '/hardware-key', staff.jwt);

    await waitForPath(page, staffLanding('/compliance'), 'the staff sign-in opens the staff home after the proof');
    expect(staff.signed).toEqual(['login@api.dfx.swiss']);
    await expect.poll(() => loginRecorded(staff.keyId)).toBe(true);
    await expect(page.getByTestId('hardware-key-gate-confirm')).toHaveCount(0);
  });

  test('the gate of a staff area signs in with the active key while the API requires the proof', async ({ page }) => {
    if (!(await staffPagesOn(page, 'Compliance', '/compliance'))) return;
    const staff = await staffWithKey(page, 81);
    // the api service runs the loc file, where the switch is on
    expect(await proofRequired(staff.jwt)).toBe(true);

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

    // the revoked YubiKey is genuine but registered already: the helper cannot add it again, and the wrong-key screen
    // re-checks by itself until another YubiKey answers
    test('a revoked YubiKey that stays plugged in ends on the wrong-key screen; a new one signs in by itself', async ({
      page,
    }) => {
      const staff = await staffWithHelper(page, 42, 'Revoked');
      staff.helper.attestation = testChainAttestation(staff.key, 31000000 + staff.account);
      const registration = nextRegistration(page);

      await gotoWithSession(page, '/hardware-key', staff.jwt);

      const answer = await registration;
      expect(answer.status()).toBe(409);
      expect(await answer.text()).toContain('HardwareKeyAlreadyRegistered');
      await expect(page.getByRole('heading', { name: WRONG_KEY_HEADING })).toBeVisible();
      await expect(page.getByText(WRONG_KEY_HELPER_TEXT, { exact: false })).toBeVisible();
      expect(staff.signed).toEqual(['enrollment@api.dfx.swiss']);
      // a revoked YubiKey cannot be added on /hardware-key/add either: the screen does not name that page
      await expect(page.getByRole('link', { name: 'Add a further YubiKey' })).toHaveCount(0);
      // no new row, the revoked row unchanged, no login row
      expect(await rowsOfKey(staff.key.fingerprint)).toEqual([
        { id: staff.keyId, userDataId: staff.account, status: 'Revoked' },
      ]);
      expect(await keyCount(staff.account)).toBe(1);
      expect(await accountLoginCount(staff.account)).toBe(0);
      await expect(page.getByTestId('hardware-key-gate-content')).toHaveCount(0);

      // the stand-in now holds a genuine new YubiKey: the re-check of the screen signs in, without a click
      const plugged = createFakeHardwareKey();
      staff.helper.attestation = testChainAttestation(plugged, 31000000 + staff.account);
      staff.helper.key = plugged;

      await expectComplianceDashboard(page);
      expect(staff.signed).toEqual(['enrollment@api.dfx.swiss', 'enrollment@api.dfx.swiss', 'login@api.dfx.swiss']);
      const added = await rowsOfKey(plugged.fingerprint);
      expect(added).toEqual([expect.objectContaining({ userDataId: staff.account, status: 'Active' })]);
      await expect.poll(() => loginCount(added[0].id)).toBe(1);
      expect(await keyStatus(staff.keyId)).toBe('Revoked');
      expect(await loginCount(staff.keyId)).toBe(0);
      expect(await keyCount(staff.account)).toBe(2);
    });

    // a genuine YubiKey of another staff account: the login does not know it on this account, and the sign-in of an
    // account with a key adds no YubiKey (owner decision 2026-12-12)
    test('a YubiKey active on another account ends on the wrong-key screen and writes nothing', async ({ page }) => {
      const owner = await loginStaff(44);
      const foreign = createFakeHardwareKey();
      const foreignId = await plantHardwareKey(owner.account, foreign, 'Active');
      const staff = await staffWithHelper(page, 43, 'Active');
      staff.helper.key = foreign;
      staff.helper.attestation = testChainAttestation(foreign, 31000000 + staff.account);
      const verified = page.waitForResponse((r) => new URL(r.url()).pathname.endsWith('/auth/hardwareKey/verify'));

      await gotoWithSession(page, '/hardware-key', staff.jwt);

      const answer = await verified;
      expect(answer.status()).toBe(403);
      expect(await answer.text()).toContain('HardwareKeyNotRegistered');
      await expect(page.getByRole('heading', { name: WRONG_KEY_HEADING })).toBeVisible();
      await expect(page.getByText(WRONG_KEY_HELPER_TEXT, { exact: false })).toBeVisible();
      await expect(page.getByRole('link', { name: 'Add a further YubiKey' })).toBeVisible();
      // the login with the foreign YubiKey (HardwareKeyNotRegistered) only, no registration
      expect(staff.signed).toEqual(['login@api.dfx.swiss']);
      // nothing written: no row for the account, no second row of that YubiKey, no login row on either account
      expect(await keyCount(staff.account)).toBe(1);
      expect(await rowsOfKey(foreign.fingerprint)).toEqual([
        { id: foreignId, userDataId: owner.account, status: 'Active' },
      ]);
      expect(await accountLoginCount(staff.account)).toBe(0);
      expect(await loginCount(foreignId)).toBe(0);
      await expect(page.getByTestId('hardware-key-gate-content')).toHaveCount(0);
    });

    // the user is blocked after the first factor; the API refuses the login challenge. The row is restored at the end,
    // so the next login of this wallet works
    test('a blocked staff user gets the blocked screen and no sign-in', async ({ page }) => {
      const staff = await staffWithHelper(page, 45, 'Active');
      const users = await queryRows<{ id: number; status: string }>(
        'SELECT id, status FROM "user" WHERE "userDataId" = $1',
        [staff.account],
      );
      await queryRows(`UPDATE "user" SET status = 'Blocked' WHERE "userDataId" = $1`, [staff.account]);
      try {
        const challenge = page.waitForResponse((r) =>
          new URL(r.url()).pathname.endsWith('/auth/hardwareKey/challenge'),
        );

        await gotoWithSession(page, '/hardware-key', staff.jwt);

        const answer = await challenge;
        expect(answer.status()).toBe(403);
        expect(await answer.text()).toContain('HardwareKeyUserInactive');
        const blocked = page.getByRole('heading', { name: 'The staff area is not available for your account' });
        await expect(blocked).toBeVisible();
        expect(staff.signed).toEqual([]);
        expect(await loginRecorded(staff.keyId)).toBe(false);
        await expect(page.getByTestId('hardware-key-gate-content')).toHaveCount(0);
      } finally {
        for (const user of users) {
          await queryRows('UPDATE "user" SET status = $2 WHERE id = $1', [user.id, user.status]);
        }
      }
    });

    // the registered key signs another text than the challenge: the API cannot verify it, and the gate does not answer
    // again by itself
    test('a signature the API refuses gets its own screen, and "Try again" with a correct one signs in', async ({
      page,
    }) => {
      const staff = await staffWithHelper(page, 46, 'Active');
      const registered = staff.key;
      staff.helper.key = {
        ...registered,
        sign: (message: string, namespace: string) => registered.sign(`${message}\nforged`, namespace),
      };
      await page.clock.install();
      const verified = page.waitForResponse((r) => new URL(r.url()).pathname.endsWith('/auth/hardwareKey/verify'));

      await gotoWithSession(page, '/hardware-key', staff.jwt);

      const answer = await verified;
      expect(answer.status()).toBe(401);
      expect(await answer.text()).toContain('HardwareKeySignatureInvalid');
      const refused = page.getByRole('heading', { name: 'The sign-in with your YubiKey did not go through' });
      await expect(refused).toBeVisible();
      expect(staff.signed).toEqual(['login@api.dfx.swiss']);

      // longer than the automatic retry of a connection problem (15 s): a refused signature is not sent again by itself
      await page.clock.fastForward(20_000);
      await expect(refused).toBeVisible();
      expect(staff.signed).toEqual(['login@api.dfx.swiss']);
      expect(await accountLoginCount(staff.account)).toBe(0);
      await expect(page.getByTestId('hardware-key-gate-content')).toHaveCount(0);

      staff.helper.key = registered;
      await page.getByRole('button', { name: 'Try again' }).click();

      await expectComplianceDashboard(page);
      expect(staff.signed).toEqual(['login@api.dfx.swiss', 'login@api.dfx.swiss']);
      await expect.poll(() => loginCount(staff.keyId)).toBe(1);
    });

    test('another plugged-in YubiKey is added next to a Pending key of the account, which stays Pending', async ({
      page,
    }) => {
      const staff = await staffWithHelper(page, 77, 'Pending');
      const plugged = createFakeHardwareKey();
      staff.helper.key = plugged;
      staff.helper.attestation = testChainAttestation(plugged, 31000000 + staff.account);

      await gotoWithSession(page, '/hardware-key', staff.jwt);

      await expectComplianceDashboard(page);
      // the Pending key stays open for its own registration or an admin decision
      expect(await keyStatus(staff.keyId)).toBe('Pending');
      const added = await queryOne<{ id: number; status: string }>(
        'SELECT id, status FROM hardware_key WHERE "userDataId" = $1 AND fingerprint = $2',
        [staff.account, plugged.fingerprint],
      );
      expect(added?.status).toBe('Active');
      expect(await keyCount(staff.account)).toBe(2);
      await expect.poll(() => loginRecorded(added?.id as number)).toBe(true);
    });

    // its own registration activates the Pending key: the gate registers it through the helper and signs in with it,
    // without an approval, whether the account has no other key or another active one
    for (const [walletIndex, otherKey, where] of [
      [62, false, 'as the only key'],
      [63, true, 'next to another active key'],
    ] as const) {
      test(`the account's own Pending YubiKey becomes Active and signs in, ${where}`, async ({ page }) => {
        const staff = await staffWithHelper(page, walletIndex, 'Pending');
        staff.helper.attestation = testChainAttestation(staff.key, 31000000 + staff.account);
        if (otherKey) await plantHardwareKey(staff.account, createFakeHardwareKey(), 'Active');

        await gotoWithSession(page, '/hardware-key', staff.jwt);

        await expectComplianceDashboard(page);
        // with another active key the login comes first and answers HardwareKeyPending; then the registration
        expect(staff.signed).toEqual(
          otherKey
            ? ['login@api.dfx.swiss', 'enrollment@api.dfx.swiss', 'login@api.dfx.swiss']
            : ['enrollment@api.dfx.swiss', 'login@api.dfx.swiss'],
        );
        // the same row, no second one for that YubiKey
        expect(await keyStatus(staff.keyId)).toBe('Active');
        expect(await keyCount(staff.account)).toBe(otherKey ? 2 : 1);
        expect(await registeredEvents(staff.keyId)).toEqual([{ previousStatus: 'Pending', nextStatus: 'Active' }]);
        await expect.poll(() => loginRecorded(staff.keyId)).toBe(true);
        await expect(page.getByRole('heading', { name: 'This is not your registered YubiKey' })).toHaveCount(0);
      });
    }

    // owner decision 2026-12-12: the sign-in of an account with a key never adds another plugged-in YubiKey, also a
    // genuine one; it names it and the page for a further YubiKey, and "Try again" with the registered one signs in
    test('another plugged-in YubiKey is not added on the sign-in, and the registered one signs in with "Try again"', async ({
      page,
    }) => {
      const staff = await staffWithHelper(page, 94, 'Active');
      const registered = staff.key;
      const plugged = createFakeHardwareKey();
      staff.helper.key = plugged;
      staff.helper.attestation = testChainAttestation(plugged, 31000000 + staff.account);
      const registrations: string[] = [];
      page.on('request', (r) => {
        const path = new URL(r.url()).pathname;
        if (
          path.includes('/auth/hardwareKey/enrollment') ||
          (path.endsWith('/auth/hardwareKey') && r.method() === 'POST')
        )
          registrations.push(path);
      });
      const verified = page.waitForResponse((r) => new URL(r.url()).pathname.endsWith('/auth/hardwareKey/verify'));

      await gotoWithSession(page, '/hardware-key', staff.jwt);

      const answer = await verified;
      expect(answer.status()).toBe(403);
      expect(await answer.text()).toContain('HardwareKeyNotRegistered');
      await expect(page.getByRole('heading', { name: WRONG_KEY_HEADING })).toBeVisible();
      await expect(page.getByText(WRONG_KEY_HELPER_TEXT, { exact: false })).toBeVisible();
      await expect(page.getByRole('link', { name: 'Add a further YubiKey' })).toBeVisible();
      await expect(page.getByRole('button', { name: 'Add this YubiKey' })).toHaveCount(0);
      // the login signature only: no enrollment, nothing written
      expect(staff.signed).toEqual(['login@api.dfx.swiss']);
      expect(registrations).toEqual([]);
      expect(await rowsOfKey(plugged.fingerprint)).toEqual([]);
      expect(await keyCount(staff.account)).toBe(1);
      expect(await accountLoginCount(staff.account)).toBe(0);

      staff.helper.key = registered;
      await page.getByRole('button', { name: 'Try again' }).click();

      await expectComplianceDashboard(page);
      await expect.poll(() => loginRecorded(staff.keyId)).toBe(true);
      expect(registrations).toEqual([]);
    });

    test('asks to plug in the YubiKey and continues by itself once it is there', async ({ page }) => {
      const staff = await staffWithHelper(page, 95, 'Active', 'no-key');

      await gotoWithSession(page, '/hardware-key', staff.jwt);
      await expect(page.getByRole('heading', { name: 'Plug in your YubiKey' })).toBeVisible({ timeout: 15000 });

      staff.helper.mode = 'ok';

      await expectComplianceDashboard(page);
      await expect.poll(() => loginRecorded(staff.keyId)).toBe(true);
    });

    // the page on the plain http app host, where the browser itself offers no WebAuthn: the explanation holds (also past
    // the re-check of the gate) until the helper answers, and no touch is offered in between
    test('a key set up for the helper only is no dead end, also when the browser has no WebAuthn', async ({ page }) => {
      const staff = await staffWithHelper(page, 96, 'Active', 'down');
      const webAuthnRequests: string[] = [];
      page.on('request', (r) => {
        const { pathname } = new URL(r.url());
        if (pathname.includes('/auth/hardwareKey/webAuthn/')) webAuthnRequests.push(`${r.method()} ${pathname}`);
      });
      await page.clock.install();

      await gotoWithSession(page, '/hardware-key', staff.jwt);
      const unsupported = page.getByRole('heading', { name: 'This browser cannot use your YubiKey' });
      await expect(unsupported).toBeVisible({ timeout: 15000 });
      // the real browser, no stand-in: outside a secure context it has no WebAuthn
      expect(await page.evaluate(() => typeof window.PublicKeyCredential)).toBe('undefined');

      // longer than the re-check of that screen (5 s): without the helper it stays, and no touch is offered
      await page.clock.fastForward(12_000);
      await expect(unsupported).toBeVisible();
      await expect(page.getByRole('button', { name: 'Add this YubiKey' })).toHaveCount(0);
      expect(staff.signed).toEqual([]);

      // the helper starts: the gate continues by itself
      staff.helper.mode = 'ok';
      await page.clock.fastForward(6_000);
      await expectComplianceDashboard(page);
      await expect.poll(() => loginRecorded(staff.keyId)).toBe(true);
      expect(staff.signed).toEqual(['login@api.dfx.swiss']);
      expect(webAuthnRequests).toEqual([]);
    });

    // the page talks to the api service, which takes WebAuthn from the origin of the staff dashboard only: it gives the
    // options of a registration and refuses the answer of this page's origin. Nothing is stored, the page says that it
    // did not go through, and the page opened again signs in through the helper once it runs
    test('a key set up for the helper only is no dead end, also when the API takes no WebAuthn from this page', async ({
      page,
    }) => {
      const staff = await staffWithHelper(page, 9446, 'Active', 'down');
      const webAuthn = await serveFakeWebAuthn(page);
      await ensurePasskeyPage();

      await gotoWithSession(page, SECURE_SIGN_IN, staff.jwt);
      await expect(page.getByRole('heading', { name: 'Add your YubiKey' })).toBeVisible({ timeout: 15000 });
      await expect(page.getByText('Your YubiKey is not added for this browser yet.', { exact: false })).toBeVisible();
      const options = page.waitForResponse((r) =>
        new URL(r.url()).pathname.endsWith('/auth/hardwareKey/webAuthn/registration/options'),
      );
      const registration = page.waitForResponse((r) =>
        new URL(r.url()).pathname.endsWith('/auth/hardwareKey/webAuthn/registration'),
      );
      await page.getByRole('button', { name: 'Add this YubiKey' }).click();

      // the first factor may add a key to an account that has one (no HardwareKeyProofRequired)
      expect((await options).status()).toBe(201);
      const refusal = await registration;
      expect(refusal.status()).toBe(401);
      // the code also stands for a wrong type or challenge: only the message names the origin as the reason
      expect(await refusal.json()).toEqual(
        expect.objectContaining({
          code: 'HardwareKeyClientDataInvalid',
          message: `Origin ${PASSKEY_PAGE_ORIGIN} is not ${DASHBOARD_ORIGIN}`,
        }),
      );
      await expect(
        page.getByRole('heading', { name: 'The sign-in with your YubiKey did not go through' }),
      ).toBeVisible();
      await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible();
      expect(webAuthn.requests).toEqual([
        expect.objectContaining({ rpId: 'localhost', origin: PASSKEY_PAGE_ORIGIN, credentialIds: [] }),
      ]);
      expect(await webAuthnKeyOf(staff.account, webAuthn.key)).toBeUndefined();
      expect(await keyCount(staff.account)).toBe(1);
      expect(await accountLoginCount(staff.account)).toBe(0);

      // the helper starts: the page opened again signs in through it, without a touch
      staff.helper.mode = 'ok';
      await page.reload();
      await expectComplianceDashboard(page);
      await expect.poll(() => loginRecorded(staff.keyId)).toBe(true);
      expect(staff.signed).toEqual(['login@api.dfx.swiss']);
      expect(webAuthn.asserted).toEqual([]);
    });

    test('without the helper, the first YubiKey is added with one touch and opens the staff area at once', async ({
      page,
    }) => {
      const staff = await staffWithWebAuthn(page, 70);

      await gotoWithSession(page, SECURE_SIGN_IN, staff.jwt);
      await expect(page.getByRole('heading', { name: 'Add your YubiKey' })).toBeVisible({ timeout: 15000 });
      await expect(page.getByText('Your account has no YubiKey yet.', { exact: false })).toBeVisible();
      const registration = page.waitForResponse((r) =>
        new URL(r.url()).pathname.endsWith('/auth/hardwareKey/webAuthn/registration'),
      );
      await page.getByRole('button', { name: 'Add this YubiKey' }).click();

      // the API checked the packed attestation against this run's FIDO test chain and stored the credential Active
      expect((await registration).ok()).toBe(true);
      await expectComplianceDashboard(page);
      expect(staff.webAuthn.created).toEqual([staff.webAuthn.key.id]);
      expect(staff.webAuthn.requests[0]).toEqual(
        expect.objectContaining({ rpId: 'localhost', origin: PASSKEY_PAGE_ORIGIN, credentialIds: [] }),
      );
      const stored = await webAuthnKeyOf(staff.account, staff.webAuthn.key);
      if (!stored) throw new Error('the registration stored no key');
      expect(stored.method).toBe('WebAuthn');
      expect(stored.status).toBe('Active');
      expect(stored.fingerprint).toBe(staff.webAuthn.key.fingerprint);
      expect(await keyCount(staff.account)).toBe(1);
      await expect.poll(() => loginRecorded(stored.id)).toBe(true);
      // one touch: the registration signed the session in, no assertion followed
      expect(staff.webAuthn.asserted).toEqual([]);
    });

    // A helper from before the namespace contract knows the login namespace only and lists no namespaces in its status
    // (or lists them and still refuses the registration namespace with 400 namespace_refused). The registration does not end on "The DFX YubiKey app refused the request":
    // it takes the WebAuthn path, reaches the staff area and asks to set the helper up again.
    for (const [mode, walletIndex, why] of [
      ['outdated', 34, 'its status names no namespaces'],
      ['refuse-enrollment', 33, 'it refuses the registration namespace with namespace_refused'],
    ] as const) {
      test(`an outdated helper (${why}): the first YubiKey is added with one touch, with the hint to set it up again`, async ({
        page,
      }) => {
        const staff = await staffWithOutdatedHelper(page, walletIndex, mode);

        await gotoWithSession(page, SECURE_SIGN_IN, staff.jwt);
        await expect(page.getByRole('heading', { name: 'Add your YubiKey' })).toBeVisible({ timeout: 15000 });
        await expect(page.getByTestId('hardware-key-helper-outdated')).toHaveText(HELPER_OUTDATED_HINT);
        await expect(page.getByRole('heading', { name: 'The DFX YubiKey app refused the request' })).toHaveCount(0);
        // a helper that names no namespaces is not asked at all; one that names them is asked once, in the registration
        // namespace only, and refuses: never a second try, never the login namespace for the registration challenge
        expect(staff.signed).toEqual([]);
        expect(staff.refused).toEqual(mode === 'outdated' ? [] : ['enrollment@api.dfx.swiss']);

        const registration = page.waitForResponse((r) =>
          new URL(r.url()).pathname.endsWith('/auth/hardwareKey/webAuthn/registration'),
        );
        await page.getByRole('button', { name: 'Add this YubiKey' }).click();

        expect((await registration).ok()).toBe(true);
        await expectComplianceDashboard(page);
        const stored = await webAuthnKeyOf(staff.account, staff.webAuthn.key);
        if (!stored) throw new Error('the registration stored no key');
        expect(stored.method).toBe('WebAuthn');
        expect(stored.status).toBe('Active');
        expect(await keyCount(staff.account)).toBe(1);
        await expect.poll(() => loginRecorded(stored.id)).toBe(true);
        expect(staff.signed).toEqual([]);
      });
    }

    test('an outdated helper still signs in by itself with a key of the account, without the hint', async ({
      page,
    }) => {
      const staff = await staffWithHelper(page, 32, 'Active', 'outdated');

      // with internalPages off the staff area is no page: the staff sign-in is where the helper signs in
      await gotoWithSession(page, followSwitch('internalPages') ? '/compliance' : '/hardware-key', staff.jwt);

      await expectComplianceDashboard(page);
      expect(staff.signed).toEqual(['login@api.dfx.swiss']);
      await expect.poll(() => loginRecorded(staff.keyId)).toBe(true);
      await expect(page.getByTestId('hardware-key-helper-outdated')).toHaveCount(0);
    });

    test('without the helper, a registered YubiKey signs in with a touch, without a click, and its stored counter grows', async ({
      page,
    }) => {
      const yubiKey = new FakeYubiKey();
      const staff = await staffWithWebAuthn(page, 92, yubiKey);
      const keyId = await plantWebAuthnKey(staff.account, yubiKey);
      const verified = page.waitForResponse((r) => r.url().includes('auth/hardwareKey/webAuthn/verify'));

      // the page is in front: the prompt starts by itself, no screen of the gate has a button for it
      await gotoWithSession(page, SECURE_SIGN_IN, staff.jwt);

      expect((await verified).ok()).toBe(true);
      await expectComplianceDashboard(page);
      expect(staff.webAuthn.asserted).toEqual([yubiKey.id]);
      expect(staff.webAuthn.requests[0].credentialIds).toEqual([yubiKey.id]);
      await expect.poll(() => loginRecorded(keyId)).toBe(true);
      // the counter of the touch (1) replaced the stored 0
      expect(yubiKey.signCount).toBe(1);
      expect(Number((await webAuthnKeyOf(staff.account, yubiKey))?.signCount)).toBe(1);
    });

    // owner decision 2026-12-12: the sign-in of an account with a registered key offers only the confirmation; a
    // further YubiKey is added on /hardware-key/add, which the menu names, also for a proven session
    test('without the helper, a proven session adds another YubiKey on the page the menu names', async ({ page }) => {
      const registered = new FakeYubiKey();
      const plugged = new FakeYubiKey();
      const staff = await staffWithWebAuthn(page, 90, registered);
      const registeredId = await plantWebAuthnKey(staff.account, registered);

      // the confirmation starts by itself and signs in; the sign-in registers nothing
      await gotoWithSession(page, SECURE_SIGN_IN, staff.jwt);
      await expectComplianceDashboard(page);
      await expect.poll(() => loginCount(registeredId)).toBe(1);
      expect(staff.webAuthn.created).toEqual([]);

      // the new YubiKey is plugged in; the proven session opens the page from the menu
      staff.webAuthn.key = plugged;
      await openMenuEntry(page, 'Add a further YubiKey');
      await waitForPath(page, '/hardware-key/add', 'the menu entry opens the page for a further YubiKey');
      // the start step of the page (its section exists only there, not while the page still loads)
      await expect(page.getByTestId('hardware-key-add-start')).toBeVisible({ timeout: 15000 });
      const registration = page.waitForResponse((r) =>
        new URL(r.url()).pathname.endsWith('/auth/hardwareKey/webAuthn/registration'),
      );
      await page.getByRole('button', { name: 'Add this YubiKey' }).click();

      expect((await registration).ok()).toBe(true);
      await expect(page.getByRole('heading', { name: 'Your YubiKey is added' })).toBeVisible();
      // the options excluded the credential of the account, which the plugged-in YubiKey does not hold
      expect(staff.webAuthn.requests[1].credentialIds).toEqual([registered.id]);
      expect(staff.webAuthn.created).toEqual([plugged.id]);
      const added = await webAuthnKeyOf(staff.account, plugged);
      if (!added) throw new Error('the registration stored no key');
      expect(added.status).toBe('Active');
      expect(added.method).toBe('WebAuthn');
      // audited: the registration signed in with the new key
      await expect.poll(() => loginRecorded(added.id)).toBe(true);
      expect(tokenClaims((await authToken(page)) as string)).toEqual(
        expect.objectContaining({ role: 'Compliance', hardwareKey: added.id }),
      );
      // the registered key stays as it was
      expect(await keyCount(staff.account)).toBe(2);
      expect(await keyStatus(registeredId)).toBe('Active');

      await page.getByRole('button', { name: 'Continue' }).click();
      await expectComplianceDashboard(page);
    });

    test("without the helper, a YubiKey that is not the account's ends on the wrong-key screen", async ({ page }) => {
      const registered = new FakeYubiKey();
      const foreign = new FakeYubiKey();
      const staff = await staffWithWebAuthn(page, 91, foreign);
      const registeredId = await plantWebAuthnKey(staff.account, registered);
      const verified = page.waitForResponse((r) => r.url().includes('auth/hardwareKey/webAuthn/verify'));

      // the prompt starts by itself and the foreign YubiKey answers it
      await gotoWithSession(page, SECURE_SIGN_IN, staff.jwt);

      // the API knows no such credential of the account
      const answer = await verified;
      expect(answer.status()).toBe(403);
      expect(await answer.text()).toContain('HardwareKeyNotRegistered');
      await expect(page.getByRole('heading', { name: 'This is not your registered YubiKey' })).toBeVisible();
      await expect(
        page.getByText('The YubiKey you touched is not registered for your account.', { exact: false }),
      ).toBeVisible();
      // no button adds the YubiKey here: the screen names the page for a further YubiKey
      await expect(page.getByRole('button', { name: 'Add this YubiKey' })).toHaveCount(0);
      await expect(page.getByRole('link', { name: 'Add a further YubiKey' })).toBeVisible();
      expect(staff.webAuthn.asserted).toEqual([foreign.id]);
      expect(await webAuthnKeyOf(staff.account, foreign)).toBeUndefined();
      expect(await loginRecorded(registeredId)).toBe(false);
      expect(Number((await webAuthnKeyOf(staff.account, registered))?.signCount)).toBe(0);
      await expect(page.getByTestId('hardware-key-gate-content')).toHaveCount(0);
    });

    // a person who lost the YubiKey: the pending session of the first factor follows the link of the wrong-key screen
    // and adds the touched YubiKey on /hardware-key/add, which signs in with it
    test('without the helper, a pending session adds the touched YubiKey on the page the wrong-key screen names', async ({
      page,
    }) => {
      const registered = new FakeYubiKey();
      const foreign = new FakeYubiKey();
      const staff = await staffWithWebAuthn(page, 66, foreign);
      const registeredId = await plantWebAuthnKey(staff.account, registered);
      expect(tokenClaims(staff.jwt).hardwareKeyUser).toEqual(expect.any(Number));

      await gotoWithSession(page, SECURE_SIGN_IN, staff.jwt);
      await expect(page.getByRole('heading', { name: 'This is not your registered YubiKey' })).toBeVisible({
        timeout: 15000,
      });
      await page.getByRole('link', { name: 'Add a further YubiKey' }).click();

      await waitForPath(page, '/hardware-key/add', 'the link opens the page for a further YubiKey');
      await page.getByRole('button', { name: 'Add this YubiKey' }).click({ timeout: 15000 });
      await expect(page.getByRole('heading', { name: 'Your YubiKey is added' })).toBeVisible();
      expect(staff.webAuthn.created).toEqual([foreign.id]);
      const added = await webAuthnKeyOf(staff.account, foreign);
      if (!added) throw new Error('the registration stored no key');
      expect(added.method).toBe('WebAuthn');
      expect(added.status).toBe('Active');
      await expect.poll(() => loginRecorded(added.id)).toBe(true);
      expect(await keyCount(staff.account)).toBe(2);
      expect(await keyStatus(registeredId)).toBe('Active');
      expect(await loginRecorded(registeredId)).toBe(false);

      await page.getByRole('button', { name: 'Continue' }).click();
      await expectComplianceDashboard(page);
    });

    // the prompt that started by itself is cancelled (also the answer of a browser that opens no prompt without a click):
    // nothing starts again by itself, and the click on "Try again" starts the touch
    test('without the helper, a cancelled touch is asked again with "Try again" and signs in', async ({ page }) => {
      const yubiKey = new FakeYubiKey();
      const staff = await staffWithWebAuthn(page, 64, yubiKey);
      const keyId = await plantWebAuthnKey(staff.account, yubiKey);
      staff.webAuthn.mode = 'cancel';

      await gotoWithSession(page, SECURE_SIGN_IN, staff.jwt);
      await expect(page.getByRole('heading', { name: 'The confirmation was cancelled' })).toBeVisible({
        timeout: 15000,
      });
      await expect(
        page.getByText(
          'The YubiKey was not touched in time, the window of the browser was closed, or the browser did not open its window. Try again.',
        ),
      ).toBeVisible();
      // "Try again" only: the screen names the page for a further YubiKey and adds none itself
      await expect(page.getByRole('button', { name: 'Add this YubiKey' })).toHaveCount(0);
      await expect(page.getByRole('link', { name: 'Add a further YubiKey' })).toBeVisible();
      expect(staff.webAuthn.asserted).toEqual([]);
      expect(await loginRecorded(keyId)).toBe(false);
      // the one prompt of the arrival; the screen stays and asks for no other one by itself
      await expect(page.getByRole('heading', { name: 'The confirmation was cancelled' })).toBeVisible();
      expect(staff.webAuthn.requests).toHaveLength(1);

      staff.webAuthn.mode = 'touch';
      await page.getByRole('button', { name: 'Try again' }).click();

      await expectComplianceDashboard(page);
      expect(staff.webAuthn.asserted).toEqual([yubiKey.id]);
      expect(staff.webAuthn.requests).toHaveLength(2);
      await expect.poll(() => loginCount(keyId)).toBe(1);
    });

    // a page in the background (another tab, or a window without the focus) waits without a button and starts the prompt
    // once it is visible and focused
    test('without the helper, a page in the background waits and starts the touch once it is in front', async ({
      page,
    }) => {
      const yubiKey = new FakeYubiKey();
      const staff = await staffWithWebAuthn(page, 9439, yubiKey);
      const keyId = await plantWebAuthnKey(staff.account, yubiKey);
      await controlPageFront(page);

      await gotoWithSession(page, SECURE_SIGN_IN, staff.jwt);
      await expect(page.getByRole('heading', { name: 'Confirm with your YubiKey' })).toBeVisible({ timeout: 15000 });
      await expect(
        page.getByText(
          'Plug in your YubiKey: the YubiKey prompt of your browser starts as soon as this page is in front. If nothing happens, click into this page.',
        ),
      ).toBeVisible();
      await expect(page.getByTestId('hardware-key-gate-confirm').getByRole('button')).toHaveCount(0);
      expect(staff.webAuthn.requests).toEqual([]);

      // visible, but the window has no focus: still waiting
      await setPageFront(page, { visible: true, focused: false });
      await expect(page.getByTestId('hardware-key-gate-confirm')).toBeVisible();
      expect(staff.webAuthn.requests).toEqual([]);

      const verified = page.waitForResponse((r) => r.url().includes('auth/hardwareKey/webAuthn/verify'));
      await setPageFront(page, { visible: true, focused: true });
      expect((await verified).ok()).toBe(true);
      await expectComplianceDashboard(page);
      expect(staff.webAuthn.asserted).toEqual([yubiKey.id]);
      await expect.poll(() => loginCount(keyId)).toBe(1);
    });

    test('without the helper, a cancelled first registration is added with "Try again" and signs in', async ({
      page,
    }) => {
      const staff = await staffWithWebAuthn(page, 65);
      staff.webAuthn.mode = 'cancel';

      await gotoWithSession(page, SECURE_SIGN_IN, staff.jwt);
      await page.getByRole('button', { name: 'Add this YubiKey' }).click({ timeout: 15000 });
      await expect(page.getByRole('heading', { name: 'The confirmation was cancelled' })).toBeVisible();
      expect(staff.webAuthn.created).toEqual([]);
      expect(await keyCount(staff.account)).toBe(0);

      staff.webAuthn.mode = 'touch';
      await page.getByRole('button', { name: 'Try again' }).click();

      await expectComplianceDashboard(page);
      expect(staff.webAuthn.created).toEqual([staff.webAuthn.key.id]);
      const added = await webAuthnKeyOf(staff.account, staff.webAuthn.key);
      if (!added) throw new Error('the registration stored no key');
      expect(added.method).toBe('WebAuthn');
      expect(added.status).toBe('Active');
      expect(await keyCount(staff.account)).toBe(1);
      await expect.poll(() => loginRecorded(added.id)).toBe(true);
    });

    // the YubiKey holds the excluded credential of the account: no new row, and the page leads to the sign-in
    test('without the helper, /hardware-key/add with the registered YubiKey says it is registered already', async ({
      page,
    }) => {
      const yubiKey = new FakeYubiKey();
      const staff = await staffWithWebAuthn(page, 68, yubiKey);
      const keyId = await plantWebAuthnKey(staff.account, yubiKey);

      await gotoWithSession(page, SECURE_ADD, staff.jwt);
      await page.getByRole('button', { name: 'Add this YubiKey' }).click({ timeout: 15000 });

      await expect(page.getByRole('heading', { name: 'This YubiKey is already registered' })).toBeVisible();
      expect(staff.webAuthn.requests[0].credentialIds).toEqual([yubiKey.id]);
      expect(staff.webAuthn.created).toEqual([]);
      expect(await keyCount(staff.account)).toBe(1);

      await page.getByRole('button', { name: 'To the staff sign-in' }).click();
      // the sign-in's prompt starts by itself
      await waitForPath(page, '/hardware-key', 'the page leads to the staff sign-in');

      await expectComplianceDashboard(page);
      expect(await keyCount(staff.account)).toBe(1);
      await expect.poll(() => loginCount(keyId)).toBe(1);
    });

    // the API stores the first key and signs the registration in, but its answer never reaches the page: a connection
    // problem, and "Try again" reads the status, which names the stored credential, so the confirmation follows. The page
    // is in the background, so the confirmation waits for it (its prompt would start by itself on a page in front)
    test('without the helper, a lost answer of a stored registration leads to the touch, which signs in', async ({
      page,
    }) => {
      const staff = await staffWithWebAuthn(page, 49);
      await controlPageFront(page);
      // no re-check by itself: "Try again" is the step under test, so the clock is paused once the page is open
      // (install() alone keeps it running in real time); the helper stand-in refuses at once and needs no timer
      await page.clock.install();
      let answered: boolean | undefined;
      await page.route(
        '**/v1/auth/hardwareKey/webAuthn/registration',
        async (route) => {
          // the real API (api-webauthn) handles the registration; only its answer is lost on the way to the page
          const answer = await route.fetch({ url: webAuthnApiUrl(route.request().url()) });
          answered = answer.ok();
          await route.abort('connectionreset');
        },
        { times: 1 },
      );

      await gotoWithSession(page, SECURE_SIGN_IN, staff.jwt);
      await page.clock.pauseAt(new Date(Date.now() + 1000));
      await page.getByRole('button', { name: 'Add this YubiKey' }).click({ timeout: 15000 });

      await expect(page.getByRole('heading', { name: 'Connection problem' })).toBeVisible();
      expect(answered).toBe(true);
      expect(staff.webAuthn.created).toEqual([staff.webAuthn.key.id]);
      // exactly one stored credential, Active, on the WebAuthn path
      const stored = await queryRows<{ id: number; method: string; status: string }>(
        'SELECT id, method, status FROM hardware_key WHERE "userDataId" = $1',
        [staff.account],
      );
      expect(stored).toEqual([expect.objectContaining({ method: 'WebAuthn', status: 'Active' })]);
      const keyId = stored[0].id;
      // the registration signed in already: its login row
      await expect.poll(() => loginCount(keyId)).toBe(1);
      await expect(page.getByTestId('hardware-key-gate-content')).toHaveCount(0);

      const status = page.waitForResponse((r) => new URL(r.url()).pathname.endsWith('/auth/hardwareKey/status'));
      await page.getByRole('button', { name: 'Try again' }).click();

      expect((await status).ok()).toBe(true);
      await expect(page.getByRole('heading', { name: 'Confirm with your YubiKey' })).toBeVisible();
      // "Try again" itself asked for no touch
      expect(staff.webAuthn.created).toEqual([staff.webAuthn.key.id]);
      expect(staff.webAuthn.asserted).toEqual([]);

      // "Try again" is proven above; from here the page runs in real time again. The paused clock also freezes React's
      // timers: after the touch the gate opens /compliance, a lazily loaded screen whose Suspense boundary reveals its
      // content only after a timer (React's fallback throttle), so with the clock still paused the dashboard never
      // shows (release run 50355202890, shard 7: the path was /compliance, "Database search" never appeared).
      await page.clock.resume();
      await setPageFront(page, { visible: true, focused: true });

      await expectComplianceDashboard(page);
      expect(staff.webAuthn.asserted).toEqual([staff.webAuthn.key.id]);
      expect(await keyCount(staff.account)).toBe(1);
      await expect.poll(() => loginCount(keyId)).toBe(2);
    });

    // a cancelled prompt on /hardware-key/add writes nothing; "Try again" is the touch again and adds the YubiKey
    test('without the helper, a cancelled touch on /hardware-key/add adds the YubiKey with "Try again"', async ({
      page,
    }) => {
      const registered = new FakeYubiKey();
      const plugged = new FakeYubiKey();
      const staff = await staffWithWebAuthn(page, 69, plugged);
      const registeredId = await plantWebAuthnKey(staff.account, registered);
      staff.webAuthn.mode = 'cancel';

      await gotoWithSession(page, SECURE_ADD, staff.jwt);
      await page.getByRole('button', { name: 'Add this YubiKey' }).click({ timeout: 15000 });
      await expect(page.getByRole('heading', { name: 'The confirmation was cancelled' })).toBeVisible();
      expect(staff.webAuthn.created).toEqual([]);
      expect(await keyCount(staff.account)).toBe(1);

      staff.webAuthn.mode = 'touch';
      await page.getByRole('button', { name: 'Try again' }).click();

      await expect(page.getByRole('heading', { name: 'Your YubiKey is added' })).toBeVisible();
      expect(staff.webAuthn.created).toEqual([plugged.id]);
      const added = await webAuthnKeyOf(staff.account, plugged);
      if (!added) throw new Error('the registration stored no key');
      expect(added.status).toBe('Active');
      await expect.poll(() => loginRecorded(added.id)).toBe(true);
      expect(await keyCount(staff.account)).toBe(2);
      expect(await keyStatus(registeredId)).toBe('Active');
    });

    // a person who lost the YubiKey, on a computer with the helper: the pending session opens /hardware-key/add by its
    // address, the click adds the slot 9a key of the new YubiKey, and the staff sign-in proves with it by itself
    test('/hardware-key/add adds a new YubiKey through the helper for a pending session and signs in with it', async ({
      page,
    }) => {
      const { jwt, account } = await loginStaff(76);
      expect(tokenClaims(jwt).hardwareKeyUser).toEqual(expect.any(Number));
      const lost = createFakeHardwareKey();
      const lostId = await plantHardwareKey(account, lost, 'Active');
      const key = createFakeHardwareKey();
      const helper: FakeHelperState = { key, mode: 'ok', attestation: testChainAttestation(key, 32000000 + account) };
      const signed = await serveFakeHelper(page, helper);

      await gotoWithSession(page, '/hardware-key/add', jwt);
      // the start step of the page (its section exists only there, not while the page still loads)
      await expect(page.getByTestId('hardware-key-add-start')).toBeVisible({ timeout: 15000 });
      // the click, not the page load, adds the key
      expect(signed).toEqual([]);
      const registration = nextRegistration(page);
      await page.getByRole('button', { name: 'Add this YubiKey' }).click();

      expect((await registration).ok()).toBe(true);
      await expect(page.getByRole('heading', { name: 'Your YubiKey is added' })).toBeVisible();
      expect(signed).toEqual(['enrollment@api.dfx.swiss']);
      const [stored] = await rowsOfKey(key.fingerprint);
      expect(stored).toEqual(expect.objectContaining({ userDataId: account, status: 'Active' }));
      // audited: one Registered event of the new key; the lost key stays until an admin revokes it
      expect(await registeredEvents(stored.id)).toEqual([expect.objectContaining({ nextStatus: 'Active' })]);
      expect(await keyStatus(lostId)).toBe('Active');

      await page.getByRole('button', { name: 'Continue' }).click();

      // an admin: the staff sign-in proves with the new key by itself and opens the admin home
      await waitForPath(page, staffLanding('/sitemap'), 'the staff sign-in opens the admin home after the proof');
      await expect(page.locator(GATE_SCREEN)).toHaveCount(0);
      expect(signed).toEqual(['enrollment@api.dfx.swiss', 'login@api.dfx.swiss']);
      await expect.poll(() => loginRecorded(stored.id)).toBe(true);
      expect(await loginRecorded(lostId)).toBe(false);
    });

    // /hardware-key/add on a computer whose helper cannot register (its status lists no registration namespace, or it
    // refuses that namespace with 400 namespace_refused): the click does not end on "The DFX YubiKey app refused the
    // request"; the helper signs nothing (asked once in the registration namespace at most), the page offers the touch in
    // the browser with the hint to set the helper up again, and the second click adds the YubiKey
    for (const [mode, walletIndex, why] of [
      ['outdated', 19, 'its status lists no namespaces'],
      ['refuse-enrollment', 18, 'it refuses the registration namespace with namespace_refused'],
    ] as const) {
      test(`/hardware-key/add with an outdated helper (${why}) adds the YubiKey in the browser, with the hint`, async ({
        page,
      }) => {
        const registered = new FakeYubiKey();
        const staff = await staffWithOutdatedHelper(page, walletIndex, mode);
        const registeredId = await plantWebAuthnKey(staff.account, registered);

        await gotoWithSession(page, SECURE_ADD, staff.jwt);
        // the start step of the page (its section exists only there, not while the page still loads)
        await expect(page.getByTestId('hardware-key-add-start')).toBeVisible({ timeout: 15000 });
        await expect(page.getByTestId('hardware-key-helper-outdated')).toHaveCount(0);
        await page.getByRole('button', { name: 'Add this YubiKey' }).click();

        await expect(page.getByTestId('hardware-key-helper-outdated')).toHaveText(HELPER_OUTDATED_HINT);
        await expect(page.getByRole('heading', { name: 'The DFX YubiKey app refused the request' })).toHaveCount(0);
        expect(staff.signed).toEqual([]);
        expect(staff.refused).toEqual(mode === 'outdated' ? [] : ['enrollment@api.dfx.swiss']);
        expect(staff.webAuthn.created).toEqual([]);

        const registration = page.waitForResponse((r) =>
          new URL(r.url()).pathname.endsWith('/auth/hardwareKey/webAuthn/registration'),
        );
        await page.getByRole('button', { name: 'Add this YubiKey' }).click();

        expect((await registration).ok()).toBe(true);
        await expect(page.getByRole('heading', { name: 'Your YubiKey is added' })).toBeVisible();
        expect(staff.webAuthn.created).toEqual([staff.webAuthn.key.id]);
        const added = await webAuthnKeyOf(staff.account, staff.webAuthn.key);
        if (!added) throw new Error('the registration stored no key');
        expect(added.status).toBe('Active');
        expect(await keyCount(staff.account)).toBe(2);
        expect(await keyStatus(registeredId)).toBe('Active');
        expect(staff.signed).toEqual([]);
        expect(staff.refused).toEqual(mode === 'outdated' ? [] : ['enrollment@api.dfx.swiss']);
      });
    }

    // the account's own Pending YubiKey plugged in, next to an active helper key, on a computer whose helper cannot
    // register: the login (login namespace) answers HardwareKeyPending, the helper is not asked to sign the registration
    // challenge, and this step takes the touch in the browser with the hint. The touch adds a WebAuthn key and signs in;
    // the Pending key stays Pending
    test('an outdated helper with the own Pending YubiKey: the browser adds a key with one touch, with the hint', async ({
      page,
    }) => {
      const staff = await staffWithHelper(page, 17, 'Pending', 'outdated');
      const activeId = await plantHardwareKey(staff.account, createFakeHardwareKey(), 'Active');
      const webAuthn = await serveFakeWebAuthn(page, new FakeYubiKey());
      await useWebAuthnApi(page);
      await ensurePasskeyPage();

      await gotoWithSession(page, SECURE_SIGN_IN, staff.jwt);
      await expect(page.getByRole('heading', { name: 'Add your YubiKey' })).toBeVisible({ timeout: 15000 });
      await expect(page.getByTestId('hardware-key-helper-outdated')).toHaveText(HELPER_OUTDATED_HINT);
      await expect(page.getByRole('heading', { name: 'The DFX YubiKey app refused the request' })).toHaveCount(0);
      // the login signature of the Pending YubiKey only: no signature of the registration challenge
      expect(staff.signed).toEqual(['login@api.dfx.swiss']);
      expect(webAuthn.created).toEqual([]);

      const registration = page.waitForResponse((r) =>
        new URL(r.url()).pathname.endsWith('/auth/hardwareKey/webAuthn/registration'),
      );
      await page.getByRole('button', { name: 'Add this YubiKey' }).click();

      expect((await registration).ok()).toBe(true);
      await expectComplianceDashboard(page);
      const stored = await webAuthnKeyOf(staff.account, webAuthn.key);
      if (!stored) throw new Error('the registration stored no key');
      expect(stored.method).toBe('WebAuthn');
      expect(stored.status).toBe('Active');
      await expect.poll(() => loginRecorded(stored.id)).toBe(true);
      // the Pending key stays open for its own registration or an admin decision; the active key is unchanged
      expect(await keyStatus(staff.keyId)).toBe('Pending');
      expect(await keyStatus(activeId)).toBe('Active');
      expect(await keyCount(staff.account)).toBe(3);
      expect(staff.signed).toEqual(['login@api.dfx.swiss']);
    });

    // owner decision 2026-12-12 (cross-path): an account whose keys are WebAuthn credentials only, on a computer with
    // the helper. The sign-in registers the helper's YubiKey no more; it names the page for a further YubiKey, which
    // adds it with the pending session, and the sign-in then proves through the helper
    test('an account with WebAuthn keys only: the helper sign-in registers nothing, /hardware-key/add adds the key', async ({
      page,
    }) => {
      const { jwt, account } = await loginStaff(35);
      expect(tokenClaims(jwt).hardwareKeyUser).toEqual(expect.any(Number));
      const browserKey = new FakeYubiKey();
      const browserKeyId = await plantWebAuthnKey(account, browserKey);
      const key = createFakeHardwareKey();
      const helper: FakeHelperState = { key, mode: 'ok', attestation: testChainAttestation(key, 33000000 + account) };
      const signed = await serveFakeHelper(page, helper);
      const registrations: string[] = [];
      page.on('request', (r) => {
        const path = new URL(r.url()).pathname;
        if (
          path.includes('/auth/hardwareKey/enrollment') ||
          (path.endsWith('/auth/hardwareKey') && r.method() === 'POST')
        )
          registrations.push(path);
      });

      await gotoWithSession(page, '/hardware-key', jwt);

      await expect(page.getByRole('heading', { name: WRONG_KEY_HEADING })).toBeVisible({ timeout: 15000 });
      await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible();
      await expect(page.getByRole('button', { name: 'Add this YubiKey' })).toHaveCount(0);
      // nothing signed, nothing registered, nothing written
      expect(signed).toEqual([]);
      expect(registrations).toEqual([]);
      expect(await keyCount(account)).toBe(1);
      expect(await accountLoginCount(account)).toBe(0);

      await page.getByRole('link', { name: 'Add a further YubiKey' }).click();
      await waitForPath(page, '/hardware-key/add', 'the link opens the page for a further YubiKey');
      const registration = nextRegistration(page);
      await page.getByRole('button', { name: 'Add this YubiKey' }).click({ timeout: 15000 });

      expect((await registration).ok()).toBe(true);
      await expect(page.getByRole('heading', { name: 'Your YubiKey is added' })).toBeVisible();
      expect(signed).toEqual(['enrollment@api.dfx.swiss']);
      const [stored] = await rowsOfKey(key.fingerprint);
      expect(stored).toEqual(expect.objectContaining({ userDataId: account, status: 'Active' }));
      expect(await registeredEvents(stored.id)).toEqual([expect.objectContaining({ nextStatus: 'Active' })]);

      await page.getByRole('button', { name: 'Continue' }).click();

      await expectComplianceDashboard(page);
      expect(signed).toEqual(['enrollment@api.dfx.swiss', 'login@api.dfx.swiss']);
      await expect.poll(() => loginRecorded(stored.id)).toBe(true);
      expect(await keyStatus(browserKeyId)).toBe('Active');
      expect(await keyCount(account)).toBe(2);
    });

    // The renewal of a tab in the background waits over the open page and starts its prompt once the tab is in front.
    // The case needs that wait as well: the page's clock runs ahead to the renewal, and a touch before it is set back to
    // the API's time would read the new proof as running out at once.
    test('without the helper, the proof is renewed with a touch over the open page, which stays', async ({ page }) => {
      const yubiKey = new FakeYubiKey();
      const staff = await staffWithWebAuthn(page, 67, yubiKey);
      const keyId = await plantWebAuthnKey(staff.account, yubiKey);
      await controlPageFront(page, { visible: true, focused: true });
      await page.clock.install();
      const verified = page.waitForResponse((r) => r.url().includes('auth/hardwareKey/webAuthn/verify') && r.ok());

      // the page is in front: the first prompt starts by itself
      await gotoWithSession(page, SECURE_SIGN_IN, staff.jwt);
      const { accessToken } = (await (await verified).json()) as { accessToken: string };
      await expectComplianceDashboard(page);
      await expect.poll(() => loginCount(keyId)).toBe(1);
      // the gate of a staff page renews the proof; with internalPages off there is none, and the case ends with the proof
      // that the staff page is closed
      if (!(await staffPagesOn(page, 'Compliance', '/compliance'))) return;
      // a mark in the page: a reload or a new navigation would drop it
      await page.evaluate(() => ((window as unknown as { e2eMark: string }).e2eMark = 'kept'));

      const exp = tokenClaims(accessToken).exp;
      if (exp == null) throw new Error('the proven token has no expiry');
      // the person works in another tab; to shortly before the end of the proof: the renewal waits over the page
      await setPageFront(page, { visible: false, focused: false });
      await page.clock.fastForward(exp * 1000 - Date.now() - 9 * 60_000);
      await expect(page.getByRole('heading', { name: 'Confirm with your YubiKey' })).toBeVisible();
      await expect(page.getByText('Your YubiKey confirmation runs out soon.', { exact: false })).toBeVisible();
      await expect(page.getByTestId('hardware-key-gate-confirm').getByRole('button')).toHaveCount(0);
      expect(staff.webAuthn.asserted).toEqual([yubiKey.id]);
      // back to the API's time: the new proof runs twelve hours from the API's clock
      await page.clock.setSystemTime(Date.now());
      const renewed = page.waitForResponse((r) => r.url().includes('auth/hardwareKey/webAuthn/verify') && r.ok());
      // the person comes back to the tab: the prompt starts by itself
      await setPageFront(page, { visible: true, focused: true });

      await renewed;
      await expectComplianceDashboard(page);
      await expect.poll(() => loginCount(keyId)).toBe(2);
      expect(staff.webAuthn.asserted).toEqual([yubiKey.id, yubiKey.id]);
      expect(await page.evaluate(() => (window as unknown as { e2eMark?: string }).e2eMark)).toBe('kept');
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

    // the only registration inside the sign-in of an account with a key is the one of the account's own Pending
    // YubiKey; its attestation names a third key, so the API refuses it with HardwareKeyMismatch: the
    // registration-error screen, and "Try again" runs the helper path again
    test('a registration of the own Pending YubiKey refused as a mismatch inside the sign-in has its own screen', async ({
      page,
    }) => {
      const staff = await staffWithHelper(page, 79, 'Pending');
      const registered = createFakeHardwareKey();
      const registeredId = await plantHardwareKey(staff.account, registered, 'Active');
      staff.helper.attestation = testChainAttestation(createFakeHardwareKey(), 31000000 + staff.account);
      const registration = page.waitForResponse(
        (r) => new URL(r.url()).pathname.endsWith('/auth/hardwareKey') && r.request().method() === 'POST',
      );

      await gotoWithSession(page, '/hardware-key', staff.jwt);

      const answer = await registration;
      expect(answer.status()).toBe(400);
      expect(await answer.text()).toContain('HardwareKeyMismatch');
      await expect(page.getByRole('heading', { name: 'The YubiKey could not be registered' })).toBeVisible();
      // the login of the Pending YubiKey (HardwareKeyPending), then the signature of its registration
      expect(staff.signed).toEqual(['login@api.dfx.swiss', 'enrollment@api.dfx.swiss']);
      expect(await keyCount(staff.account)).toBe(2);
      expect(await keyStatus(staff.keyId)).toBe('Pending');
      expect(await accountLoginCount(staff.account)).toBe(0);

      // "Try again" starts over on the helper path: with the registered YubiKey plugged in it signs in
      staff.helper.key = registered;
      await page.getByRole('button', { name: 'Try again' }).click();

      await expectComplianceDashboard(page);
      expect(staff.signed).toEqual(['login@api.dfx.swiss', 'enrollment@api.dfx.swiss', 'login@api.dfx.swiss']);
      await expect.poll(() => loginCount(registeredId)).toBe(1);
      // the Pending key stays open for its own registration or an admin decision
      expect(await keyStatus(staff.keyId)).toBe('Pending');
      expect(await keyCount(staff.account)).toBe(2);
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
      // the gate of a staff page renews the proof; with internalPages off there is none, and the case ends with the proof
      // that the staff page is closed
      if (!(await staffPagesOn(page, 'Compliance', '/compliance'))) return;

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

  // the switch-off position: the page talks to api-switch-off, whose login gives the role token itself
  test.describe('API switch hardwareKeyLogin off', () => {
    test('a staff area opens without the gate while the API does not require the proof', async ({ page }) => {
      if (!(await staffPagesOn(page, 'Support', '/support/dashboard'))) return;
      const { jwt, account } = await loginStaffSwitchOff(88);
      expect(tokenClaims(jwt)).toEqual(expect.objectContaining({ role: 'Support' }));
      expect(tokenClaims(jwt).hardwareKeyUser).toBeUndefined();
      expect(await switchOffStatus(jwt)).toEqual(expect.objectContaining({ required: false, proven: false }));
      await useSwitchOffApi(page);
      const challenges: string[] = [];
      page.on('request', (r) => {
        if (new URL(r.url()).pathname.includes('/auth/hardwareKey/challenge')) challenges.push(r.url());
      });
      const status = page.waitForResponse((r) => new URL(r.url()).pathname.endsWith('/auth/hardwareKey/status'));

      await openScreen(page, '/support/dashboard', jwt);

      // the gate asked the API, which requires no proof: the screen opens with the unproven role token
      expect(await (await status).json()).toEqual(expect.objectContaining({ required: false, proven: false }));
      await expect(page.getByRole('heading', { name: 'Your support overview' })).toBeVisible();
      await expect(page.locator(GATE_SCREEN)).toHaveCount(0);
      expect(challenges).toEqual([]);
      expect(await accountLoginCount(account)).toBe(0);
    });

    test('/hardware-key registers the first YubiKey through the helper and proves the role token', async ({ page }) => {
      const { jwt, account } = await loginStaffSwitchOff(47);
      expect(tokenClaims(jwt)).toEqual(expect.objectContaining({ role: 'Compliance' }));
      expect(tokenClaims(jwt).hardwareKeyUser).toBeUndefined();
      expect(await switchOffStatus(jwt)).toEqual(expect.objectContaining({ required: false, proven: false }));
      expect(await keyCount(account)).toBe(0);
      const key = createFakeHardwareKey();
      const helper: FakeHelperState = { key, mode: 'ok', attestation: testChainAttestation(key, 31000000 + account) };
      const signed = await serveFakeHelper(page, helper);
      await useSwitchOffApi(page);
      const verified = page.waitForResponse((r) => r.url().includes('auth/hardwareKey/verify') && r.ok());

      await gotoWithSession(page, '/hardware-key', jwt);

      // the staff sign-in asks for the proof although the API does not require it: registration, then the proof
      await expectComplianceDashboard(page);
      expect(signed).toEqual(['enrollment@api.dfx.swiss', 'login@api.dfx.swiss']);
      const stored = await queryOne<{ id: number; status: string; method: string }>(
        'SELECT id, status, method FROM hardware_key WHERE "userDataId" = $1 AND fingerprint = $2',
        [account, key.fingerprint],
      );
      if (!stored) throw new Error('the registration stored no key');
      expect(stored.status).toBe('Active');
      expect(stored.method).toBe('PivSshSignature');
      await expect.poll(() => loginRecorded(stored.id)).toBe(true);
      // the proof minted the role token with the proven key, and the page keeps it
      const { accessToken } = (await (await verified).json()) as { accessToken: string };
      expect(tokenClaims(accessToken)).toEqual(expect.objectContaining({ role: 'Compliance', hardwareKey: stored.id }));
      expect(await authToken(page)).toBe(accessToken);
    });

    test('/admin/hardware-keys makes an Admin prove the role token before the key administration', async ({ page }) => {
      if (!(await staffPagesOn(page, 'Admin', '/admin/hardware-keys'))) return;
      const { jwt, account } = await loginStaffSwitchOff(48);
      expect(tokenClaims(jwt)).toEqual(expect.objectContaining({ role: 'Admin' }));
      expect(tokenClaims(jwt).hardwareKeyUser).toBeUndefined();
      expect(await switchOffStatus(jwt)).toEqual(expect.objectContaining({ required: false, proven: false }));
      const key = createFakeHardwareKey();
      const keyId = await plantHardwareKey(account, key, 'Active');
      const signed = await serveFakeHelper(page, key);
      await useSwitchOffApi(page);
      const verified = page.waitForResponse((r) => r.url().includes('auth/hardwareKey/verify') && r.ok());

      await gotoWithSession(page, '/admin/hardware-keys', jwt);

      // the gate proves by itself through the helper, then the key administration lists the keys
      await provenByHelper(page);
      await expect(page.getByRole('heading', { name: 'Active keys' })).toBeVisible();
      await expect(
        page.getByRole('region', { name: 'Active keys' }).getByRole('row').filter({ hasText: key.fingerprint }),
      ).toHaveCount(1);
      expect(signed).toEqual(['login@api.dfx.swiss']);
      await expect.poll(() => loginCount(keyId)).toBe(1);
      const { accessToken } = (await (await verified).json()) as { accessToken: string };
      expect(tokenClaims(accessToken)).toEqual(expect.objectContaining({ role: 'Admin', hardwareKey: keyId }));
      expect(await authToken(page)).toBe(accessToken);
    });

    // A client-side navigation from the open gate of the sitemap (no proofFor) to a route whose gate has proofFor:
    // the gate of the new route proves the unproven role token instead of staying open.
    async function adminOnSitemap(page: Page, walletIndex: HardwareKeyStaffWallet) {
      const { jwt, account } = await loginStaffSwitchOff(walletIndex);
      expect(tokenClaims(jwt)).toEqual(expect.objectContaining({ role: 'Admin' }));
      expect(tokenClaims(jwt).hardwareKey).toBeUndefined();
      expect(await switchOffStatus(jwt)).toEqual(expect.objectContaining({ required: false, proven: false }));
      const key = createFakeHardwareKey();
      const keyId = await plantHardwareKey(account, key, 'Active');
      const signed = await serveFakeHelper(page, key);
      await useSwitchOffApi(page);
      // the order of the proof and of the key list, as the page receives them
      const events: string[] = [];
      page.on('response', (r) => {
        const path = new URL(r.url()).pathname;
        const answer = r.ok() ? 'ok' : r.status();
        if (path.endsWith('/auth/hardwareKey/verify')) events.push(`verify ${answer}`);
        else if (path.endsWith('/hardwareKey')) events.push(`list ${answer}`);
      });

      await openScreen(page, '/sitemap', jwt);
      // the sitemap opens with the unproven role token: its gate has no proofFor and the API requires no proof
      await expect(page.getByRole('link', { name: /^Hardware keys/ })).toBeVisible();
      expect(signed).toEqual([]);
      expect(await authToken(page)).toBe(jwt);
      return { key, keyId, signed, events };
    }

    test('the sitemap link "Hardware keys" proves the role token before the key list shows', async ({ page }) => {
      if (!(await staffPagesOn(page, 'Admin', '/sitemap', '/admin/hardware-keys'))) return;
      const admin = await adminOnSitemap(page, 38);

      await page.getByRole('link', { name: /^Hardware keys/ }).click();

      await waitForPath(page, '/admin/hardware-keys', 'the sitemap link opens the key administration');
      await provenByHelper(page);
      await expect(
        page.getByRole('region', { name: 'Active keys' }).getByRole('row').filter({ hasText: admin.key.fingerprint }),
      ).toHaveCount(1, { timeout: 15000 });
      await expect(page.getByText('The hardware keys could not be loaded.')).toHaveCount(0);
      expect(admin.signed).toEqual(['login@api.dfx.swiss']);
      await expect.poll(() => loginCount(admin.keyId)).toBe(1);
      // the proof came first, and every list request was answered with the proven token
      expect(admin.events[0]).toBe('verify ok');
      expect(admin.events.slice(1).length).toBeGreaterThan(0);
      expect(admin.events.slice(1).every((event) => event === 'list ok')).toBe(true);
      const token = (await authToken(page)) as string;
      expect(tokenClaims(token)).toEqual(expect.objectContaining({ role: 'Admin', hardwareKey: admin.keyId }));
    });

    test('the sitemap link "Staff sign-in" proves the role token before the staff home', async ({ page }) => {
      if (!(await staffPagesOn(page, 'Admin', '/sitemap'))) return;
      const admin = await adminOnSitemap(page, 39);
      const verified = page.waitForResponse((r) => r.url().includes('auth/hardwareKey/verify') && r.ok());

      await page.getByRole('link', { name: /^Staff sign-in/ }).click();

      // the staff sign-in proves first; only then it sends the Admin to the staff home, the sitemap
      const { accessToken } = (await (await verified).json()) as { accessToken: string };
      await waitForPath(page, '/sitemap', 'the staff sign-in opens the admin home after the proof');
      await expect(page.getByRole('link', { name: /^Hardware keys/ })).toBeVisible();
      await expect(page.locator(GATE_SCREEN)).toHaveCount(0);
      expect(admin.signed).toEqual(['login@api.dfx.swiss']);
      await expect.poll(() => loginCount(admin.keyId)).toBe(1);
      expect(tokenClaims(accessToken)).toEqual(expect.objectContaining({ role: 'Admin', hardwareKey: admin.keyId }));
      expect(await authToken(page)).toBe(accessToken);
    });
  });

  // DEV 2026-12-12: a staff account that signed in with a wallet got the pending token and looped between /buy and
  // /connect (POST /v1/user/change and GET /v1/buy/personalIban, dozens of times a minute) instead of reaching the proof.
  // Every page sends a pending session to the staff sign-in now, which opens the page it wanted after the proof.
  test.describe('pending session', () => {
    /** Records every POST /v1/user/change of the page that a pending token sent. */
    function pendingAddressSwitches(page: Page): string[] {
      const sent: string[] = [];
      page.on('request', (request) => {
        if (request.method() !== 'POST' || !new URL(request.url()).pathname.endsWith('/user/change')) return;
        const token = (request.headers()['authorization'] ?? '').replace(/^Bearer /, '');
        if (token && tokenClaims(token).hardwareKeyUser != null) sent.push(request.url());
      });
      return sent;
    }

    function visitedPaths(page: Page): string[] {
      const visited: string[] = [];
      page.on('framenavigated', (frame) => {
        if (frame === page.mainFrame()) visited.push(normPath(new URL(frame.url()).pathname));
      });
      return visited;
    }

    test('the home page leads a pending staff session to the proof by itself, then to the staff area', async ({
      page,
    }) => {
      const staff = await staffWithKey(page, 72);
      // the api service runs the loc file, where the switch is on: the login gives a pending account token
      expect(tokenClaims(staff.jwt).hardwareKeyUser).toEqual(expect.any(Number));
      const visited = visitedPaths(page);

      await gotoWithSession(page, '/', staff.jwt);

      await expectComplianceDashboard(page);
      expect(visited).toContain('/hardware-key');
      expect(staff.signed).toEqual(['login@api.dfx.swiss']);
    });

    test('/buy sends a pending admin session to the proof without asking for another token, and back to /buy', async ({
      page,
    }) => {
      const staff = await staffWithKey(page, 36);
      expect(tokenClaims(staff.jwt)).toEqual(expect.objectContaining({ role: 'Account' }));
      expect(tokenClaims(staff.jwt).hardwareKeyUser).toEqual(expect.any(Number));
      const switches = pendingAddressSwitches(page);
      const visited = visitedPaths(page);

      await gotoWithSession(page, '/buy', staff.jwt);

      await expect.poll(() => loginRecorded(staff.keyId), { timeout: 15000 }).toBe(true);
      await expect
        .poll(() => visited.slice(visited.indexOf('/hardware-key')), {
          message: 'the staff sign-in opens /buy, the page the session wanted, after the proof',
          timeout: 15000,
        })
        .toContain('/buy');
      // the loop asked for another token dozens of times a minute; a pending token asks for none
      await page.waitForTimeout(2000);
      expect(switches).toEqual([]);
      expect(visited.filter((path) => path === '/hardware-key')).toHaveLength(1);
    });

    test('the staff sign-in returns a pending session to the page it opened', async ({ page }) => {
      const staff = await staffWithKey(page, 37);
      const visited = visitedPaths(page);

      await gotoWithSession(page, '/account', staff.jwt);

      // /account is the first page as well: wait for the way through the staff sign-in, then for the way back
      await expect.poll(() => visited.includes('/hardware-key'), { timeout: 15000 }).toBe(true);
      await expect.poll(() => loginRecorded(staff.keyId), { timeout: 15000 }).toBe(true);
      await expect
        .poll(() => visited.slice(visited.indexOf('/hardware-key')), { timeout: 15000 })
        .toContain('/account');
      await waitForPath(page, '/account', 'the staff sign-in opens /account again after the proof');
      await expect(page.locator(GATE_SCREEN)).toHaveCount(0);
    });
  });

  // The joint rollout of the app and the backend switch hardwareKeyLogin: a staff account of every covered role that has
  // no YubiKey yet signs in with its wallet, gets the pending token, and the app alone leads it from the home page to
  // the staff sign-in, where it adds its first YubiKey (helper, or WebAuthn with one touch) and is in: on the staff page
  // of its role, also after a reload. A customer on the same stack is never sent there.
  test.describe('first YubiKey of every staff role', () => {
    // the first page of each role after the proof from the home page (STAFF_HOME in src/screens/hardware-key.screen.tsx;
    // SuperAdmin and the RealUnit role have none there and land on the RealUnit dashboard, which the e2e API grants both
    // in their capabilities of GET /v2/user; the landing of a role the API does not grant it is listed as unproven in
    // docs/test-architecture.md, because the e2e API keeps its deploy-time switch realUnitStaffRoleAccess on; Marketing
    // has none either and no staff screen the API opens to it, so it lands on the root)
    const ROLES: { role: string; helper: HardwareKeyStaffWallet; webAuthn: HardwareKeyStaffWallet; home: string }[] = [
      { role: 'Admin', helper: 20, webAuthn: 26, home: '/sitemap' },
      { role: 'SuperAdmin', helper: 21, webAuthn: 27, home: '/realunit' },
      { role: 'Compliance', helper: 22, webAuthn: 28, home: '/compliance' },
      { role: 'Support', helper: 23, webAuthn: 29, home: '/support/dashboard' },
      { role: 'RealUnit', helper: 24, webAuthn: 30, home: '/realunit' },
      // Marketing has no staff screen: the sign-in lands on the root (hardware-key.screen.tsx, staffHome). The page was
      // launched at the root with a query, so the root keeps the home screen; a reload is a bare root launch (reloadPath).
      { role: 'Marketing', helper: 25, webAuthn: 31, home: '/' },
    ];

    function visitedPaths(page: Page): string[] {
      const visited: string[] = [];
      page.on('framenavigated', (frame) => {
        if (frame === page.mainFrame()) visited.push(normPath(new URL(frame.url()).pathname));
      });
      return visited;
    }

    /** The session the page keeps is the proven role token of this role, and the API counts it as proven. */
    async function expectProvenSession(page: Page, role: string): Promise<void> {
      await expect
        .poll(
          async () => {
            const stored = await authToken(page);
            return stored ? tokenClaims(stored).hardwareKey : undefined;
          },
          { message: 'the page keeps the proven role token', timeout: 15000 },
        )
        .toEqual(expect.any(Number));
      const token = (await authToken(page)) ?? '';
      expect(tokenClaims(token).role).toBe(role);
      const status = await apiGet<{ proven: boolean; required: boolean }>('auth/hardwareKey/status', { jwt: token });
      expect(status).toEqual(expect.objectContaining({ proven: true, required: true }));
    }

    /**
     * Where a reload of the page at `path` lands: a staff page stays; the root without a query is a bare root launch,
     * which RootRoute (src/components/root-route.tsx) sends on to /account while rootLoginRedirect is on.
     */
    function reloadPath(page: Page, path: string): string {
      const url = new URL(page.url());
      return normPath(url.pathname) === '/' && url.search === '' && rootLoginRedirect() ? '/account' : path;
    }

    /**
     * After a reload the page stays where it is (or, at the bare root, goes on to /account: reloadPath), signed in with
     * the same proven session and without the gate.
     */
    async function expectReloadKeepsSession(page: Page, home: string, role: string): Promise<void> {
      const path = reloadPath(page, home);
      const before = await authToken(page);
      await page.reload();
      await page.waitForLoadState('domcontentloaded');
      await waitForPath(page, path, 'a reload keeps the staff page');
      await page.waitForTimeout(1500);
      await expect(page.locator(GATE_SCREEN)).toHaveCount(0);
      expect(normPath(new URL(page.url()).pathname)).toBe(path);
      expect(await authToken(page)).toBe(before);
      await expectProvenSession(page, role);
    }

    for (const { role, helper: walletIndex, home } of ROLES) {
      test(`${role} without a key: the home page leads to the helper, which adds the first YubiKey and signs in`, async ({
        page,
      }) => {
        const { jwt, account } = await loginStaff(walletIndex);
        expect(tokenClaims(jwt)).toEqual(
          expect.objectContaining({ role: 'Account', hardwareKeyUser: expect.any(Number) }),
        );
        expect(await keyCount(account)).toBe(0);
        const key = createFakeHardwareKey();
        const signed = await serveFakeHelper(page, {
          key,
          mode: 'ok',
          attestation: testChainAttestation(key, 32000000 + account),
        });
        const visited = visitedPaths(page);

        await gotoWithSession(page, '/', jwt);

        await expect.poll(() => visited.includes('/hardware-key'), { timeout: 15000 }).toBe(true);
        const landing = staffLanding(home);
        await waitForPath(page, landing, `the staff sign-in opens the first page of ${role} after the proof`);
        expect(signed).toEqual(['enrollment@api.dfx.swiss', 'login@api.dfx.swiss']);
        const stored = await queryOne<{ id: number; status: string; method: string }>(
          'SELECT id, status, method FROM hardware_key WHERE "userDataId" = $1 AND fingerprint = $2',
          [account, key.fingerprint],
        );
        if (!stored) throw new Error('the registration stored no key');
        expect(stored).toEqual(expect.objectContaining({ status: 'Active', method: 'PivSshSignature' }));
        await expect.poll(() => loginRecorded(stored.id)).toBe(true);
        await expect(page.locator(GATE_SCREEN)).toHaveCount(0);
        await expectProvenSession(page, role);

        await expectReloadKeepsSession(page, landing, role);
        // the reload proved nothing again: the session was still proven
        expect(signed).toEqual(['enrollment@api.dfx.swiss', 'login@api.dfx.swiss']);
      });
    }

    for (const { role, webAuthn: walletIndex, home } of ROLES) {
      test(`${role} without a key and without the helper: "Add this YubiKey" with one touch signs in`, async ({
        page,
      }) => {
        const staff = await staffWithWebAuthn(page, walletIndex);
        expect(tokenClaims(staff.jwt).hardwareKeyUser).toEqual(expect.any(Number));
        expect(await keyCount(staff.account)).toBe(0);
        const visited = visitedPaths(page);

        await gotoWithSession(page, `${PASSKEY_PAGE_ORIGIN}/?lang=en`, staff.jwt);

        await expect(page.getByRole('heading', { name: 'Add your YubiKey' })).toBeVisible({ timeout: 15000 });
        expect(visited).toContain('/hardware-key');
        await page.getByRole('button', { name: 'Add this YubiKey' }).click();

        const landing = staffLanding(home);
        await waitForPath(page, landing, `the staff sign-in opens the first page of ${role} after the touch`);
        const stored = await webAuthnKeyOf(staff.account, staff.webAuthn.key);
        if (!stored) throw new Error('the registration stored no key');
        expect(stored).toEqual(expect.objectContaining({ status: 'Active', method: 'WebAuthn' }));
        await expect.poll(() => loginRecorded(stored.id)).toBe(true);
        expect(staff.webAuthn.created).toEqual([staff.webAuthn.key.id]);
        await expect(page.locator(GATE_SCREEN)).toHaveCount(0);
        await expectProvenSession(page, role);

        await expectReloadKeepsSession(page, landing, role);
        // the reload asked for no touch: the session was still proven
        expect(staff.webAuthn.created).toHaveLength(1);
        expect(staff.webAuthn.asserted).toEqual([]);
      });
    }

    test('a customer on the same stack is never sent to the staff sign-in and keeps its token', async ({ page }) => {
      const customer = await createUser({ tag: 'hwkey-customer-rollout', language: 'EN' });
      expect(tokenClaims(customer.jwt).hardwareKeyUser).toBeUndefined();
      const visited = visitedPaths(page);

      await gotoWithSession(page, '/', customer.jwt);
      await page.waitForTimeout(2000);
      await page.reload();
      await page.waitForLoadState('domcontentloaded');
      await page.waitForTimeout(1500);

      expect(visited).not.toContain('/hardware-key');
      await expect(page.locator(GATE_SCREEN)).toHaveCount(0);
      expect(await authToken(page)).toBe(customer.jwt);
    });
  });

  test.describe('menu', () => {
    test('"Hardware keys" leads a proven admin to the key administration', async ({ page }) => {
      if (!(await staffPagesOn(page, 'Admin', '/admin/hardware-keys'))) {
        // the menu of the proven admin has no entry to the closed page; the one for a further YubiKey shows it is there
        await page.goto('/account');
        await page.getByRole('button', { name: 'Open menu' }).click();
        const menu = page.locator('#dfx-navigation-menu');
        await expect(menu.getByText('Add a further YubiKey', { exact: true })).toBeVisible();
        await expect(menu.getByText('Hardware keys', { exact: true })).toHaveCount(0);
        return;
      }
      const admin = await staffWithKey(page, 73);

      await gotoWithSession(page, '/hardware-key', admin.jwt);
      await waitForPath(page, '/sitemap', 'the staff sign-in opens the admin home after the proof');
      await openMenuEntry(page, 'Hardware keys');

      await waitForPath(page, '/admin/hardware-keys', 'the menu entry opens the key administration');
      await expect(page.getByRole('heading', { name: 'Active keys' })).toBeVisible();
      await expect(page.locator(GATE_SCREEN)).toHaveCount(0);
    });
  });

  // The page follows the API's signal keySelfApproval in the position this API answers: without the signal it says so and
  // calls none of the approval routes; with it, it lists the waiting keys of the account, here none
  test('/hardware-key/approve proves the session first, then follows the signal of the API', async ({ page }) => {
    const staff = await staffWithKey(page, 9440);
    const approvalRequests: string[] = [];
    page.on('request', (request) => {
      const { pathname } = new URL(request.url());
      if (request.method() !== 'OPTIONS' && pathname.includes('/auth/hardwareKey/selfApproval')) {
        approvalRequests.push(`${request.method()} ${pathname}`);
      }
    });

    await gotoWithSession(page, '/hardware-key/approve', staff.jwt);

    await provenByHelper(page);
    expect(staff.signed).toEqual(['login@api.dfx.swiss']);
    await waitForPath(page, '/hardware-key/approve', 'the page stays after the proof');
    const status = await apiGet<{ keySelfApproval?: unknown }>('auth/hardwareKey/status', {
      jwt: (await authToken(page)) as string,
    });
    if (followSelfApproval(status)) {
      await expect(page.getByRole('heading', { name: 'No registration waits for you' })).toBeVisible();
      // one read of the list, then the open connection that keeps it current
      await expect
        .poll(() => approvalRequests)
        .toEqual([
          expect.stringMatching(/^GET .*\/auth\/hardwareKey\/selfApproval$/),
          expect.stringMatching(/^GET .*\/auth\/hardwareKey\/selfApproval\/wait$/),
        ]);
    } else {
      await expect(page.getByRole('heading', { name: 'This is not available at the moment' })).toBeVisible();
      expect(approvalRequests).toEqual([]);
    }
  });

  // A key registered on the dashboard (fixtures/hardware-key-dashboard.ts) counts only after its owner approved it here.
  // Only an API that offers the approval can take one, so these cases skip on an API without it; the case above and the
  // one of the unproven session below run in both positions
  test.describe('approval of a YubiKey registered on the dashboard', () => {
    const SECURE_APPROVE = `${PASSKEY_PAGE_ORIGIN}/hardware-key/approve?lang=en`;

    /** Skips the case on an API that does not offer the approval, and records the position either way. */
    async function needSelfApproval(jwt: string): Promise<void> {
      const offered = followSelfApproval(await approvalStatus(jwt));
      test.skip(!offered, 'the API of this run does not offer the approval by the owner (keySelfApproval)');
    }

    /** Chooses the registration by the code the dashboard showed, beside the signed-in account, and starts the approval. */
    async function approveByCode(page: Page, account: number, comparisonCode: string): Promise<void> {
      await page.getByRole('radio', { name: new RegExp(comparisonCode) }).check({ timeout: 15000 });
      await expect(page.getByText(`DFX account ${account}`, { exact: true })).toBeVisible();
      await page.getByRole('button', { name: 'Approve this YubiKey' }).click();
    }

    interface StoredApproval {
      approvedAt: Date | null;
      approvedBy: number | null;
      approvalMethod: string | null;
    }

    /** The approval of the key as the API stored it. */
    async function storedApproval(id: number): Promise<StoredApproval> {
      const stored = await queryOne<StoredApproval>(
        'SELECT "approvedAt", "approvedBy", "approvalMethod" FROM hardware_key WHERE id = $1',
        [id],
      );
      if (!stored) throw new Error(`no hardware key ${id}`);
      return stored;
    }

    /** The result on the page and at the API: approved by its owner, off the list, and good for a sign-in. */
    async function expectApproved(page: Page, staff: { jwt: string; account: number }, id: number, key: FakeYubiKey) {
      await expect(page.getByRole('heading', { name: 'Your YubiKey is approved' })).toBeVisible({ timeout: 15000 });
      const stored = await storedApproval(id);
      expect(stored.approvedAt).not.toBeNull();
      expect(stored.approvedBy).toBe(staff.account);
      expect(stored.approvalMethod).toBe('Self');

      await page.reload();
      await expect(page.getByRole('heading', { name: 'No registration waits for you' })).toBeVisible({
        timeout: 15000,
      });

      const token = await signInOnDashboard(staff.jwt, key);
      expect(tokenClaims(token)).toEqual(expect.objectContaining({ role: 'Compliance', hardwareKey: id }));
    }

    test('a session proven by a helper that cannot sign the approval approves with two touches', async ({ page }) => {
      const staff = await staffWithKey(page, 9441);
      await needSelfApproval(staff.jwt);
      const own = new FakeYubiKey();
      const ownId = await plantWebAuthnKey(staff.account, own);
      const webAuthn = await serveFakeWebAuthn(page, own);
      await useApprovalApi(page);
      await ensurePasskeyPage();
      const dashboardKey = new FakeYubiKey();
      const { key, accessToken } = await registerOnDashboard(staff.jwt, dashboardKey);
      expect(accessToken).toBeUndefined();

      await gotoWithSession(page, SECURE_APPROVE, staff.jwt);
      await approveByCode(page, staff.account, key.comparisonCode);
      await page.getByRole('button', { name: 'Confirm with two touches' }).click();

      await expectApproved(page, staff, key.id, dashboardKey);
      expect(staff.signed).toEqual(['login@api.dfx.swiss']);
      expect(webAuthn.asserted).toEqual([own.id, own.id]);
      expect(tokenClaims((await authToken(page)) as string).hardwareKey).toBe(ownId);
    });

    test('a key registered while the page is open appears by itself, and a session proven in the browser approves it with one touch', async ({
      page,
    }) => {
      const staff = await loginStaff(9442);
      await needSelfApproval(staff.jwt);
      const own = new FakeYubiKey();
      await plantWebAuthnKey(staff.account, own);
      await serveFakeHelper(page, { key: createFakeHardwareKey(), mode: 'down' });
      const webAuthn = await serveFakeWebAuthn(page, own);
      await useApprovalApi(page);
      await ensurePasskeyPage();

      // the gate proves the session with the first touch, the approval takes one more
      const connected = page.waitForResponse((response) => response.url().endsWith('/selfApproval/wait'));
      await gotoWithSession(page, SECURE_APPROVE, staff.jwt);
      await expect(page.getByRole('heading', { name: 'No registration waits for you' })).toBeVisible({
        timeout: 15000,
      });
      expect((await connected).status()).toBe(200);
      let listReads = 0;
      page.on('request', (request) => {
        if (request.method() === 'GET' && request.url().endsWith('/auth/hardwareKey/selfApproval')) listReads++;
      });

      // the open connection brings the key: no reload, no click and no further read of the list
      const dashboardKey = new FakeYubiKey();
      const { key } = await registerOnDashboard(staff.jwt, dashboardKey);
      await expect(page.getByRole('radio', { name: new RegExp(key.comparisonCode) })).toBeVisible();
      expect(listReads).toBe(0);
      await approveByCode(page, staff.account, key.comparisonCode);

      await expectApproved(page, staff, key.id, dashboardKey);
      expect(webAuthn.asserted).toEqual([own.id, own.id]);
    });

    test('a helper that signs the approval approves without a touch', async ({ page }) => {
      const staff = await loginStaff(9443);
      await needSelfApproval(staff.jwt);
      const helperKey = createFakeHardwareKey();
      await plantHardwareKey(staff.account, helperKey, 'Active');
      const signed = await serveFakeHelper(page, {
        key: helperKey,
        mode: 'ok',
        namespaces: ['login@api.dfx.swiss', 'enrollment@api.dfx.swiss', 'approval@api.dfx.swiss'],
      });
      await useApprovalApi(page);
      const dashboardKey = new FakeYubiKey();
      const { key } = await registerOnDashboard(staff.jwt, dashboardKey);

      await gotoWithSession(page, '/hardware-key/approve', staff.jwt);
      await approveByCode(page, staff.account, key.comparisonCode);

      await expectApproved(page, staff, key.id, dashboardKey);
      expect(signed).toEqual(['login@api.dfx.swiss', 'approval@api.dfx.swiss']);
    });

    test('"Check again" reads the list once, clears the choice and approves nothing; the key chosen again is approved', async ({
      page,
    }) => {
      const staff = await loginStaff(9445);
      await needSelfApproval(staff.jwt);
      const helperKey = createFakeHardwareKey();
      await plantHardwareKey(staff.account, helperKey, 'Active');
      const signed = await serveFakeHelper(page, {
        key: helperKey,
        mode: 'ok',
        namespaces: ['login@api.dfx.swiss', 'enrollment@api.dfx.swiss', 'approval@api.dfx.swiss'],
      });
      await useApprovalApi(page);
      const dashboardKey = new FakeYubiKey();
      const { key } = await registerOnDashboard(staff.jwt, dashboardKey);
      const requests: string[] = [];
      page.on('request', (request) => {
        const { pathname } = new URL(request.url());
        if (request.method() !== 'OPTIONS' && pathname.includes('/auth/hardwareKey/selfApproval')) {
          requests.push(`${request.method()} ${pathname}`);
        }
      });
      // one read of the list, then the open connection that keeps it current
      const oneRead = ['GET /v1/auth/hardwareKey/selfApproval', 'GET /v1/auth/hardwareKey/selfApproval/wait'];

      await gotoWithSession(page, '/hardware-key/approve', staff.jwt);
      const choice = page.getByRole('radio', { name: new RegExp(key.comparisonCode) });
      const approve = page.getByRole('button', { name: 'Approve this YubiKey' });
      await choice.check({ timeout: 15000 });
      await expect(approve).toBeEnabled();
      await expect.poll(() => requests).toEqual(oneRead);

      requests.length = 0;
      await page.getByRole('button', { name: 'Check again' }).click();

      await expect.poll(() => requests).toEqual(oneRead);
      await expect(choice).toBeVisible();
      await expect(choice).not.toBeChecked();
      await expect(approve).toBeDisabled();
      expect(signed).toEqual(['login@api.dfx.swiss']);
      expect((await storedApproval(key.id)).approvedAt).toBeNull();
      // still the one read: nothing followed it while the page settled
      expect(requests).toEqual(oneRead);

      await approveByCode(page, staff.account, key.comparisonCode);

      await expect(page.getByRole('heading', { name: 'Your YubiKey is approved' })).toBeVisible({ timeout: 15000 });
      // everything since "Check again": no second read of the list came later, and the approval was asked for once
      expect(requests).toEqual([
        ...oneRead,
        'POST /v1/auth/hardwareKey/selfApproval/challenge',
        'POST /v1/auth/hardwareKey/selfApproval/verify',
      ]);
      await expectApproved(page, staff, key.id, dashboardKey);
      expect(signed).toEqual(['login@api.dfx.swiss', 'approval@api.dfx.swiss']);
    });
  });

  // api-switch-off asks no session for the proof, so the gate opens; the approval still takes a proven session only
  test('/hardware-key/approve leads an unproven session to the staff sign-in and back', async ({ page }) => {
    const { jwt, account } = await loginStaffSwitchOff(9444);
    const key = createFakeHardwareKey();
    const keyId = await plantHardwareKey(account, key, 'Active');
    const signed = await serveFakeHelper(page, key);
    await useSwitchOffApi(page);
    const status = await switchOffStatus(jwt);
    expect(status).toEqual(expect.objectContaining({ required: false, proven: false }));

    await gotoWithSession(page, '/hardware-key/approve', jwt);

    if (followSelfApproval(status)) {
      await page.getByRole('button', { name: 'Sign in with your YubiKey' }).click({ timeout: 15000 });
      await expect(page.getByRole('heading', { name: 'No registration waits for you' })).toBeVisible({
        timeout: 15000,
      });
      await waitForPath(page, '/hardware-key/approve', 'the staff sign-in leads back to the approval');
      expect(signed).toEqual(['login@api.dfx.swiss']);
      expect(tokenClaims((await authToken(page)) as string).hardwareKey).toBe(keyId);
    } else {
      await expect(page.getByRole('heading', { name: 'This is not available at the moment' })).toBeVisible({
        timeout: 15000,
      });
      expect(signed).toEqual([]);
    }
  });

  test('/admin/hardware-keys is denied to a non-admin role', async ({ page }) => {
    if (!(await staffPagesOn(page, 'Admin', '/admin/hardware-keys'))) return;
    const staff = await staffWithKey(page, 89);

    await gotoWithSession(page, '/admin/hardware-keys', staff.jwt);
    // while the API requires the proof, the gate proves first (by itself); the page's role check follows the proof

    if (rootLoginRedirect()) {
      await waitForPath(page, '/account', 'only Admin may open the hardware-key administration');
    } else {
      await waitForPath(page, '/', 'only Admin may open the hardware-key administration');
    }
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

    test('approves a Pending key after the confirmation', async ({ page }) => {
      if (!(await staffPagesOn(page, 'Admin', '/admin/hardware-keys'))) return;
      const pending = await plantStaffKey(83, 'Pending');
      await openAsProvenAdmin(page, 82);

      await rowOf(page, 'Waiting for approval', pending.fingerprint).getByRole('button', { name: 'Approve' }).click();
      const dialog = page.getByRole('dialog', { name: 'Approve this YubiKey?' });
      await expect(dialog).toContainText(pending.fingerprint);
      await dialog.getByRole('button', { name: 'Approve' }).click();

      await expect.poll(() => keyStatus(pending.id)).toBe('Active');
      await expect(rowOf(page, 'Active keys', pending.fingerprint)).toHaveCount(1);
    });

    test('rejects a Pending key after the confirmation', async ({ page }) => {
      if (!(await staffPagesOn(page, 'Admin', '/admin/hardware-keys'))) return;
      const pending = await plantStaffKey(85, 'Pending');
      await openAsProvenAdmin(page, 84);

      await rowOf(page, 'Waiting for approval', pending.fingerprint).getByRole('button', { name: 'Reject' }).click();
      await page.getByRole('dialog', { name: 'Reject this YubiKey?' }).getByRole('button', { name: 'Reject' }).click();

      await expect.poll(() => keyStatus(pending.id)).toBe('Rejected');
      await expect(rowOf(page, 'Waiting for approval', pending.fingerprint)).toHaveCount(0);
    });

    test('revokes an active key (a lost YubiKey) after the confirmation', async ({ page }) => {
      if (!(await staffPagesOn(page, 'Admin', '/admin/hardware-keys'))) return;
      const active = await plantStaffKey(87, 'Active');
      await openAsProvenAdmin(page, 86);

      await rowOf(page, 'Active keys', active.fingerprint).getByRole('button', { name: 'Revoke' }).click();
      await page.getByRole('dialog', { name: 'Revoke this key?' }).getByRole('button', { name: 'Revoke' }).click();

      await expect.poll(() => keyStatus(active.id)).toBe('Revoked');
      await expect(rowOf(page, 'Active keys', active.fingerprint)).toHaveCount(0);
    });
  });

  // The API switch hardwareKeyAdminApproval: a key counts for the proof only after an admin of another account approved
  // it. The admin page approves on the api service (the approval is stored in both positions of the switch); the wait and
  // the sign-in after the approval run against api-approval, the one process without the override
  // LOC_HARDWARE_KEY_ADMIN_APPROVAL=off, which runs the switch as backend src/config/environments/loc.ts sets it (see the
  // header).
  test.describe('approval by an admin', () => {
    const WAITS = 'Your YubiKey waits for approval by an admin';
    const CREDENTIAL_WAITS_HINT =
      'If you used a YubiKey you added recently, it opens the staff area only after a DFX administrator approved it.';

    async function approvalOf(id: number) {
      return queryOne<{ approvedAt: Date | null; approvedBy: number | null }>(
        'SELECT "approvedAt" AS "approvedAt", "approvedBy" AS "approvedBy" FROM hardware_key WHERE id = $1',
        [id],
      );
    }

    function activeRow(page: Page, fingerprint: string) {
      return page.getByRole('region', { name: 'Active keys' }).getByRole('row').filter({ hasText: fingerprint });
    }

    /** The proven session of another admin (9404), for the approval it gives while the staff member waits. */
    async function otherAdmin(): Promise<string> {
      const { jwt } = await loginStaff(9404);
      return proveAnyStaffSession(jwt);
    }

    /**
     * The approval of that admin at api-approval, sent again every 2 seconds for up to 60 seconds after any answer other
     * than 200 until one answers 200 (a safety net: api-approval looks an unknown proven key up on its first request),
     * then checked on the key.
     */
    async function approveAsOtherAdmin(keyId: number): Promise<void> {
      const adminJwt = await otherAdmin();
      await expect
        .poll(async () => (await approveAtApi(adminJwt, keyId)).status, { timeout: 60000, intervals: [2000] })
        .toBe(200);
      expect((await approvalOf(keyId))?.approvedAt).not.toBeNull();
    }

    /** The revocation by that admin at api-approval, sent again likewise until one answers 200, then checked. */
    async function revokeAsOtherAdmin(keyId: number): Promise<void> {
      const adminJwt = await otherAdmin();
      await expect
        .poll(async () => (await revokeAtApi(adminJwt, keyId)).status, { timeout: 60000, intervals: [2000] })
        .toBe(200);
      expect(await keyStatus(keyId)).toBe('Revoked');
    }

    test('the admin page approves the waiting key of another account and names who approved it', async ({ page }) => {
      if (!(await staffPagesOn(page, 'Admin', '/admin/hardware-keys'))) return;
      const { account } = await loginStaff(9400);
      const waiting = createFakeHardwareKey();
      const keyId = await plantHardwareKey(account, waiting, 'Active', false);
      const admin = await staffWithKey(page, 9401);

      await gotoWithSession(page, '/admin/hardware-keys', admin.jwt);
      await provenByHelper(page);
      const row = activeRow(page, waiting.fingerprint);
      await expect(row.getByText('Not approved yet')).toBeVisible({ timeout: 15000 });
      await row.getByRole('button', { name: 'Approve' }).click();
      const dialog = page.getByRole('dialog', { name: 'Approve this YubiKey?' });
      await expect(dialog).toContainText(waiting.fingerprint);
      await dialog.getByRole('button', { name: 'Approve' }).click();

      await expect.poll(async () => (await approvalOf(keyId))?.approvedBy).toBe(admin.account);
      expect((await approvalOf(keyId))?.approvedAt).not.toBeNull();
      expect(await keyStatus(keyId)).toBe('Active');
      const events = await queryRows<{ actorId: number }>(
        `SELECT "actorId" AS "actorId" FROM hardware_key_event WHERE "hardwareKeyId" = $1 AND action = 'Approved'`,
        [keyId],
      );
      expect(events).toEqual([{ actorId: admin.account }]);
      await expect(row.getByText('Approved', { exact: true })).toBeVisible();
      await expect(row.getByText(`by #${admin.account}`)).toBeVisible();
      await expect(row.getByRole('button', { name: 'Approve' })).toHaveCount(0);
      await expect(page.getByRole('alert')).toHaveCount(0);
    });

    test('the admin page refuses to approve a key of the admin’s own account and says so', async ({ page }) => {
      if (!(await staffPagesOn(page, 'Admin', '/admin/hardware-keys'))) return;
      const admin = await staffWithKey(page, 9402);
      const own = createFakeHardwareKey();
      const keyId = await plantHardwareKey(admin.account, own, 'Active', false);

      await gotoWithSession(page, '/admin/hardware-keys', admin.jwt);
      await provenByHelper(page);
      const row = activeRow(page, own.fingerprint);
      const refusal = page.waitForResponse(
        (r) => new URL(r.url()).pathname.endsWith(`/hardwareKey/${keyId}/approve`) && r.request().method() === 'PUT',
      );
      await row.getByRole('button', { name: 'Approve' }).click({ timeout: 15000 });
      await page
        .getByRole('dialog', { name: 'Approve this YubiKey?' })
        .getByRole('button', { name: 'Approve' })
        .click();

      const answer = await refusal;
      expect(answer.ok()).toBe(false);
      expect(((await answer.json()) as { code?: string }).code).toBe('HardwareKeySelfApproval');
      await expect(page.getByRole('alert')).toHaveText(
        'You cannot approve a YubiKey of your own account. Another administrator has to approve it.',
      );
      // no approval is stored on the key, the key stays Active and no Approved event is written
      const approval = await approvalOf(keyId);
      expect(approval?.approvedAt).toBeNull();
      expect(approval?.approvedBy).toBeNull();
      expect(await keyStatus(keyId)).toBe('Active');
      const events = await queryRows<{ actorId: number }>(
        `SELECT "actorId" AS "actorId" FROM hardware_key_event WHERE "hardwareKeyId" = $1 AND action = 'Approved'`,
        [keyId],
      );
      expect(events).toEqual([]);
      await expect(row.getByText('Not approved yet')).toBeVisible();
    });

    test('the admin page says so when another admin approved the waiting key meanwhile', async ({ page }) => {
      // the approval of the other admin is sent again for up to 60 seconds (approveAsOtherAdmin)
      test.setTimeout(150000);
      if (!(await staffPagesOn(page, 'Admin', '/admin/hardware-keys'))) return;
      const { account } = await loginStaff(9412);
      const waiting = createFakeHardwareKey();
      const keyId = await plantHardwareKey(account, waiting, 'Active', false);
      const admin = await staffWithKey(page, 9413);

      await gotoWithSession(page, '/admin/hardware-keys', admin.jwt);
      await provenByHelper(page);
      const row = activeRow(page, waiting.fingerprint);
      await expect(row.getByText('Not approved yet')).toBeVisible({ timeout: 15000 });

      // another admin approves the key while the page still lists it as waiting
      await approveAsOtherAdmin(keyId);
      const approvedBy = (await approvalOf(keyId))?.approvedBy;
      expect(approvedBy).not.toBe(admin.account);

      const refusal = page.waitForResponse(
        (r) => new URL(r.url()).pathname.endsWith(`/hardwareKey/${keyId}/approve`) && r.request().method() === 'PUT',
      );
      await row.getByRole('button', { name: 'Approve' }).click();
      await page
        .getByRole('dialog', { name: 'Approve this YubiKey?' })
        .getByRole('button', { name: 'Approve' })
        .click();

      const answer = await refusal;
      expect(answer.status()).toBe(409);
      expect(((await answer.json()) as { code?: string }).code).toBe('HardwareKeyStatusConflict');
      await expect(page.getByRole('alert')).toHaveText(
        'The YubiKey is no longer in a state for this change, for example another administrator approved or revoked it meanwhile. The lists show the current state.',
      );
      // the approval of the other admin stays, and the reloaded list shows it
      expect((await approvalOf(keyId))?.approvedBy).toBe(approvedBy);
      await expect(row.getByText('Approved', { exact: true })).toBeVisible({ timeout: 15000 });
      await expect(row.getByRole('button', { name: 'Approve' })).toHaveCount(0);
    });

    test('the admin page shows the general text for a refusal without its own text, and the lists stay usable', async ({
      page,
    }) => {
      if (!(await staffPagesOn(page, 'Admin', '/admin/hardware-keys'))) return;
      const { account } = await loginStaff(9416);
      const waiting = createFakeHardwareKey();
      const keyId = await plantHardwareKey(account, waiting, 'Active', false);
      const admin = await staffWithKey(page, 9417);

      await gotoWithSession(page, '/admin/hardware-keys', admin.jwt);
      await provenByHelper(page);
      const row = activeRow(page, waiting.fingerprint);
      await expect(row.getByText('Not approved yet')).toBeVisible({ timeout: 15000 });

      // the key is gone meanwhile (the page still lists it): the API refuses the approval with no code the page names.
      // Only hardware_key_event and hardware_key_login reference hardware_key; the planted key never signed in, so it has
      // no login row, and its events go first
      expect(await loginCount(keyId)).toBe(0);
      await queryRows('DELETE FROM hardware_key_event WHERE "hardwareKeyId" = $1', [keyId]);
      await queryRows('DELETE FROM hardware_key WHERE id = $1', [keyId]);

      const refusal = page.waitForResponse(
        (r) => new URL(r.url()).pathname.endsWith(`/hardwareKey/${keyId}/approve`) && r.request().method() === 'PUT',
      );
      await row.getByRole('button', { name: 'Approve' }).click();
      await page
        .getByRole('dialog', { name: 'Approve this YubiKey?' })
        .getByRole('button', { name: 'Approve' })
        .click();

      const answer = await refusal;
      expect(answer.ok()).toBe(false);
      const { code } = (await answer.json().catch(() => ({}))) as { code?: string };
      expect(['HardwareKeySelfApproval', 'HardwareKeyProofRequired', 'HardwareKeyStatusConflict']).not.toContain(code);
      await expect(page.getByRole('alert')).toHaveText(
        'The change could not be saved. The lists show the current state; please try again.',
      );
      // the reloaded lists no longer show the key and stay usable
      await expect(row).toHaveCount(0, { timeout: 15000 });
      await expect(page.getByRole('heading', { name: 'Active keys' })).toBeVisible();
      await expect(page.getByText('The hardware keys could not be loaded.')).toHaveCount(0);
    });

    // In the transaction of a decision the API reads the key that proves the admin's session from the database
    // (assertProven); its allowlist of proven keys still names that key until its next refresh (every 30 seconds). The
    // harness revokes the admin's key with SQL inside the route of the approval, right before the request goes on, so
    // the decision refuses it with HardwareKeyProofRequired. Should a refresh of the allowlist fall into that gap, the
    // API refuses the token itself before the decision (401) and drops the key from the allowlist; restoring the key
    // re-admits it only with the next full refresh (every 30 seconds) or a lookup; the API looks a missing key up
    // again only on a request whose token names that key, at most once per 5 seconds per key. So on a 401, and only
    // on a 401, the harness restores the key, waits past those 5 seconds, sends one status request with the page's
    // proven token (the one of the intercepted approval, whose hardwareKey claim names the key; the first-factor token
    // admin.jwt names none and would look nothing up) to the same API (it must answer 200 with proven true: its
    // lookup, or a refresh in between, re-admits the key), and then revokes the key and sends the approval again, at
    // most three times. The page only ever sees the last answer, which must be the refusal of the decision; every
    // earlier one must have been a 401.
    test('the admin page asks to sign in again with a YubiKey that counts when the proof of the admin no longer counts at the decision', async ({
      page,
    }) => {
      test.setTimeout(120000);
      if (!(await staffPagesOn(page, 'Admin', '/admin/hardware-keys'))) return;
      const { account } = await loginStaff(9423);
      const waiting = createFakeHardwareKey();
      const keyId = await plantHardwareKey(account, waiting, 'Active', false);
      const admin = await staffWithKey(page, 9424);

      await gotoWithSession(page, '/admin/hardware-keys', admin.jwt);
      await provenByHelper(page);
      const row = activeRow(page, waiting.fingerprint);
      await expect(row.getByText('Not approved yet')).toBeVisible({ timeout: 15000 });

      const answers: { status: number; code?: string }[] = [];
      // the answers of the status request after each 401 (its lookup, or a refresh in between, re-admits the key)
      const readmissions: { status: number; proven?: boolean }[] = [];
      await page.route(
        `**/v1/hardwareKey/${keyId}/approve`,
        async (route) => {
          for (let attempt = 1; ; attempt++) {
            await queryRows(`UPDATE hardware_key SET status = 'Revoked' WHERE id = $1`, [admin.keyId]);
            const answer = await route.fetch();
            const { code } = (await answer.json().catch(() => ({}))) as { code?: string };
            answers.push({ status: answer.status(), code });
            if (answer.status() !== 401 || attempt === 3) return route.fulfill({ response: answer });
            await queryRows(`UPDATE hardware_key SET status = 'Active' WHERE id = $1`, [admin.keyId]);
            await new Promise((resolve) => setTimeout(resolve, 6000));
            // the same API that refused the token, with the page's proven token of the intercepted request (only a
            // token whose hardwareKey claim names the missing key makes the API look that key up): its lookup, or a
            // refresh in between, re-admits it
            const status = await page.request.get(new URL('/v1/auth/hardwareKey/status', route.request().url()).href, {
              headers: { Authorization: route.request().headers()['authorization'] },
            });
            const { proven } = (await status.json().catch(() => ({}))) as { proven?: boolean };
            readmissions.push({ status: status.status(), proven });
          }
        },
        { times: 1 },
      );
      await row.getByRole('button', { name: 'Approve' }).click();
      await page
        .getByRole('dialog', { name: 'Approve this YubiKey?' })
        .getByRole('button', { name: 'Approve' })
        .click();

      await expect(page.getByRole('alert')).toHaveText(
        'Your sign-in no longer counts for this change: your YubiKey no longer opens the staff area. Sign out, sign in again with a YubiKey that counts and try again.',
        { timeout: 30000 },
      );
      expect(answers[answers.length - 1]).toEqual({ status: 403, code: 'HardwareKeyProofRequired' });
      // a retry only ever followed a 401, and each re-admission succeeded
      expect(answers.slice(0, -1).map(({ status }) => status)).toEqual(answers.slice(0, -1).map(() => 401));
      expect(readmissions).toEqual(answers.slice(0, -1).map(() => ({ status: 200, proven: true })));
      // no approval is stored on the key, the key stays Active and no Approved event is written
      expect((await approvalOf(keyId))?.approvedAt).toBeNull();
      expect(await keyStatus(keyId)).toBe('Active');
      const events = await queryRows<{ id: number }>(
        `SELECT id FROM hardware_key_event WHERE "hardwareKeyId" = $1 AND action = 'Approved'`,
        [keyId],
      );
      expect(events).toEqual([]);
    });

    test('the admin page approves a waiting browser (WebAuthn) key after the confirmation of its registration', async ({
      page,
    }) => {
      if (!(await staffPagesOn(page, 'Admin', '/admin/hardware-keys'))) return;
      const { account } = await loginStaff(9414);
      const credential = new FakeYubiKey();
      const keyId = await plantWebAuthnKey(account, credential, false);
      const admin = await staffWithKey(page, 9415);

      await gotoWithSession(page, '/admin/hardware-keys', admin.jwt);
      await provenByHelper(page);
      const row = activeRow(page, credential.fingerprint);
      await expect(row.getByText('Not approved yet')).toBeVisible({ timeout: 15000 });
      await expect(row.getByText('Browser (WebAuthn)')).toBeVisible();
      await row.getByRole('button', { name: 'Approve' }).click();

      // a browser key has no code that ssh-keygen shows: the dialog asks for the confirmation of the registration itself
      const dialog = page.getByRole('dialog', { name: 'Approve this YubiKey?' });
      await expect(dialog).toContainText('registered this YubiKey in their browser on');
      await expect(dialog).not.toContainText('ssh-keygen');
      await dialog.getByRole('button', { name: 'Approve' }).click();

      await expect.poll(async () => (await approvalOf(keyId))?.approvedBy).toBe(admin.account);
      expect(await keyStatus(keyId)).toBe('Active');
      await expect(row.getByText('Approved', { exact: true })).toBeVisible();
      await expect(row.getByText(`by #${admin.account}`)).toBeVisible();
      await expect(page.getByRole('alert')).toHaveCount(0);
    });

    test('with the switch on and without the helper, an account whose only key is revoked is offered the registration', async ({
      page,
    }) => {
      const staff = await loginStaff(9418);
      const revokedId = await plantHardwareKey(staff.account, createFakeHardwareKey(), 'Revoked');
      await serveFakeHelper(page, { key: createFakeHardwareKey(), mode: 'down' });
      const webAuthn = await serveFakeWebAuthn(page, new FakeYubiKey());
      await useApprovalApi(page);
      await ensurePasskeyPage();
      // no key counts: the status names the registration, and no path
      expect(await approvalStatus(staff.jwt)).toEqual(
        expect.objectContaining({ approvalRequired: true, nextStep: 'Register', paths: [] }),
      );
      const loginOptions: string[] = [];
      page.on('request', (r) => {
        // the login options of the WebAuthn path (createWebAuthnLoginOptions)
        if (new URL(r.url()).pathname.endsWith('/auth/hardwareKey/webAuthn/challenge')) loginOptions.push(r.url());
      });

      await gotoWithSession(page, SECURE_SIGN_IN, staff.jwt);

      // the registration at once, never the connection problem the refused login options of the revoked key would show
      await expect(page.getByRole('heading', { name: 'Add your YubiKey' })).toBeVisible({ timeout: 15000 });
      await expect(page.getByRole('heading', { name: 'Connection problem' })).toHaveCount(0);
      expect(loginOptions).toEqual([]);
      // the screen says that an administrator approves the new YubiKey; it promises no sign-in right after
      await expect(
        page.getByText(
          'Your account has no YubiKey yet. Plug in your YubiKey, press the button and touch the YubiKey when it blinks. It opens the staff area only after a DFX administrator approved it.',
          { exact: true },
        ),
      ).toBeVisible();
      await expect(page.getByText(/signed in right after/)).toHaveCount(0);

      await page.getByRole('button', { name: 'Add this YubiKey' }).click();
      // stored without approval: the page waits for an admin; the revoked key stays revoked
      await expect(page.getByRole('heading', { name: WAITS })).toBeVisible({ timeout: 15000 });
      const stored = await webAuthnKeyOf(staff.account, webAuthn.key);
      if (!stored) throw new Error('the registration stored no key');
      expect((await approvalOf(stored.id))?.approvedAt).toBeNull();
      expect(await keyStatus(revokedId)).toBe('Revoked');
      expect(await accountLoginCount(staff.account)).toBe(0);
    });

    test('with the switch on, a key without approval waits on the helper path and signs in once another admin approved it', async ({
      page,
    }) => {
      // the approval of the other admin is sent again for up to 60 seconds (approveAsOtherAdmin)
      test.setTimeout(150000);
      const staff = await loginStaff(9403);
      const key = createFakeHardwareKey();
      const keyId = await plantHardwareKey(staff.account, key, 'Active', false);
      const signed = await serveFakeHelper(page, key);
      await useApprovalApi(page);
      expect(await approvalStatus(staff.jwt)).toEqual(
        expect.objectContaining({ approvalRequired: true, nextStep: 'Approval', paths: [] }),
      );

      await gotoWithSession(page, '/hardware-key', staff.jwt);

      await expect(page.getByRole('heading', { name: WAITS })).toBeVisible({ timeout: 15000 });
      // nothing was signed and no login was recorded: no key of the account counts yet
      expect(signed).toEqual([]);
      expect(await loginCount(keyId)).toBe(0);
      await expectPendingToken(page, staff.jwt, staff.account);

      await approveAsOtherAdmin(keyId);
      await page.getByRole('button', { name: 'Check again' }).click();

      await expectComplianceDashboard(page);
      expect(signed).toEqual(['login@api.dfx.swiss']);
      await expect.poll(() => loginCount(keyId)).toBe(1);
      expect(tokenClaims((await authToken(page)) as string)).toEqual(
        expect.objectContaining({ role: 'Compliance', hardwareKey: keyId }),
      );
    });

    test('with the switch on, a YubiKey added in the browser waits without a token and signs in with a touch once approved', async ({
      page,
    }) => {
      // the approval of the other admin is sent again for up to 60 seconds (approveAsOtherAdmin)
      test.setTimeout(150000);
      const staff = await loginStaff(9405);
      await serveFakeHelper(page, { key: createFakeHardwareKey(), mode: 'down' });
      const webAuthn = await serveFakeWebAuthn(page, new FakeYubiKey());
      await useApprovalApi(page);
      await ensurePasskeyPage();

      await gotoWithSession(page, SECURE_SIGN_IN, staff.jwt);
      await expect(page.getByRole('heading', { name: 'Add your YubiKey' })).toBeVisible({ timeout: 15000 });
      const registration = page.waitForResponse((r) =>
        new URL(r.url()).pathname.endsWith('/auth/hardwareKey/webAuthn/registration'),
      );
      await page.getByRole('button', { name: 'Add this YubiKey' }).click();

      // the API stored the key and answered without a token: the page waits for the approval, the session stays pending
      const answer = await registration;
      expect(answer.ok()).toBe(true);
      const body = (await answer.json()) as { key?: { id: number }; accessToken?: string };
      expect(body.accessToken).toBeUndefined();
      await expect(page.getByRole('heading', { name: WAITS })).toBeVisible({ timeout: 15000 });
      const stored = await webAuthnKeyOf(staff.account, webAuthn.key);
      if (!stored) throw new Error('the registration stored no key');
      expect(stored.status).toBe('Active');
      expect((await approvalOf(stored.id))?.approvedAt).toBeNull();
      expect(await loginCount(stored.id)).toBe(0);
      await expectPendingToken(page, staff.jwt, staff.account);
      expect(webAuthn.asserted).toEqual([]);

      // after the approval the status read of "Check again" reaches the confirmation, whose prompt starts by itself
      await approveAsOtherAdmin(stored.id);
      await page.getByRole('button', { name: 'Check again' }).click();

      await expectComplianceDashboard(page);
      expect(webAuthn.asserted).toEqual([webAuthn.key.id]);
      await expect.poll(() => loginCount(stored.id)).toBe(1);
    });

    // an outdated helper (it refuses the registration namespace) on api-approval: the first YubiKey is added in the
    // browser and waits. The re-check by itself of that wait (every 15 seconds) leaves the helper out: it asks the helper
    // nothing, signs nothing, asks for no login or registration challenge and never shows "Checking your YubiKey"; once
    // another admin approved the key, the next re-check shows the touch of the browser, still with the hint, and the
    // touch signs in
    test('with the switch on and an outdated helper, the wait after the browser registration looks again without the helper and leads to the touch once another admin approved it', async ({
      page,
    }) => {
      // two re-checks of 15 seconds, the approval of the other admin (up to 60 seconds) and the re-check after it
      test.setTimeout(180000);
      const staff = await staffWithOutdatedHelper(page, 9432, 'refuse-enrollment');
      await useApprovalApi(page);
      // the window has no focus, so the confirmation after the approval waits and shows its screen
      await controlPageFront(page, { visible: true, focused: false });
      const helperRequests: string[] = [];
      const apiRequests: string[] = [];
      let statusReads = 0;
      page.on('request', (r) => {
        const url = new URL(r.url());
        if (url.host === '127.0.0.1:48217') helperRequests.push(`${r.method()} ${url.pathname}`);
        else if (url.pathname.includes('/auth/hardwareKey') && r.method() !== 'OPTIONS')
          apiRequests.push(`${r.method()} ${url.pathname}`);
      });
      page.on('response', (r) => {
        if (new URL(r.url()).pathname.endsWith('/auth/hardwareKey/status') && r.request().method() === 'GET')
          statusReads += 1;
      });

      await gotoWithSession(page, SECURE_SIGN_IN, staff.jwt);
      await expect(page.getByRole('heading', { name: 'Add your YubiKey' })).toBeVisible({ timeout: 15000 });
      await expect(page.getByTestId('hardware-key-helper-outdated')).toHaveText(HELPER_OUTDATED_HINT);
      expect(staff.refused).toEqual(['enrollment@api.dfx.swiss']);
      const registration = page.waitForResponse((r) =>
        new URL(r.url()).pathname.endsWith('/auth/hardwareKey/webAuthn/registration'),
      );
      await page.getByRole('button', { name: 'Add this YubiKey' }).click();

      const answer = await registration;
      expect(answer.ok()).toBe(true);
      expect(((await answer.json()) as { accessToken?: string }).accessToken).toBeUndefined();
      await expect(page.getByRole('heading', { name: WAITS })).toBeVisible({ timeout: 15000 });
      const stored = await webAuthnKeyOf(staff.account, staff.webAuthn.key);
      if (!stored) throw new Error('the registration stored no key');
      expect(stored.status).toBe('Active');
      expect((await approvalOf(stored.id))?.approvedAt).toBeNull();
      expect(await loginCount(stored.id)).toBe(0);

      // from here on: every screen of the gate the page shows, the requests to the helper and to the API
      await page.evaluate(() => {
        const seen: string[] = [];
        (window as unknown as { gateScreens: string[] }).gateScreens = seen;
        const note = () => {
          const screen = document.querySelector('section[data-testid^="hardware-key-gate-"]');
          const id = screen?.getAttribute('data-testid') ?? 'none';
          if (seen[seen.length - 1] !== id) seen.push(id);
        };
        note();
        new MutationObserver(note).observe(document.body, {
          subtree: true,
          childList: true,
          attributes: true,
          attributeFilter: ['data-testid'],
        });
      });
      const gateScreens = () => page.evaluate(() => (window as unknown as { gateScreens: string[] }).gateScreens);
      const helperMark = helperRequests.length;
      const apiMark = apiRequests.length;
      const statusMark = statusReads;
      const webAuthnMark = staff.webAuthn.requests.length;

      // two re-checks by itself pass: they read the status and send no other hardware-key request and no request to the
      // helper
      await expect
        .poll(() => statusReads - statusMark, { timeout: 40000, intervals: [1000] })
        .toBeGreaterThanOrEqual(2);
      await expect(page.getByRole('heading', { name: WAITS })).toBeVisible();
      expect(await gateScreens()).toEqual(['hardware-key-gate-approval-pending']);
      await expect(page.getByRole('heading', { name: 'Checking your YubiKey' })).toHaveCount(0);
      expect(helperRequests.slice(helperMark)).toEqual([]);
      expect(staff.signed).toEqual([]);
      expect(staff.refused).toEqual(['enrollment@api.dfx.swiss']);
      const sinceWait = apiRequests.slice(apiMark);
      expect(sinceWait.filter((r) => r.endsWith('/auth/hardwareKey/challenge'))).toEqual([]);
      expect(sinceWait.filter((r) => r.endsWith('/auth/hardwareKey/enrollment/challenge'))).toEqual([]);
      expect(sinceWait.filter((r) => r !== 'GET /v1/auth/hardwareKey/status')).toEqual([]);
      expect(staff.webAuthn.requests).toHaveLength(webAuthnMark);
      expect(await accountLoginCount(staff.account)).toBe(0);

      // another admin approves the key; the next re-check by itself shows the touch of the browser, with the hint
      await approveAsOtherAdmin(stored.id);
      await expect(page.getByRole('heading', { name: 'Confirm with your YubiKey' })).toBeVisible({ timeout: 35000 });
      await expect(page.getByTestId('hardware-key-helper-outdated')).toHaveText(HELPER_OUTDATED_HINT);
      expect(await gateScreens()).toEqual(['hardware-key-gate-approval-pending', 'hardware-key-gate-confirm']);
      expect(helperRequests.slice(helperMark)).toEqual([]);
      expect(staff.signed).toEqual([]);
      expect(staff.refused).toEqual(['enrollment@api.dfx.swiss']);
      expect(apiRequests.slice(apiMark).filter((r) => r.endsWith('/challenge'))).toEqual([]);
      expect(staff.webAuthn.asserted).toEqual([]);

      // the person clicks into the window: the prompt starts by itself
      await setPageFront(page, { visible: true, focused: true });

      await expectComplianceDashboard(page);
      expect(staff.webAuthn.asserted).toEqual([staff.webAuthn.key.id]);
      await expect.poll(() => loginCount(stored.id)).toBe(1);
      expect(await accountLoginCount(staff.account)).toBe(1);
      expect(staff.signed).toEqual([]);
      expect(tokenClaims((await authToken(page)) as string)).toEqual(
        expect.objectContaining({ role: 'Compliance', hardwareKey: stored.id }),
      );
    });

    // as above, but the person quits the outdated helper during the wait and presses "Check again": its status read
    // answers and the waiting screen stays. That check forgets the outdated helper: once another admin approved the key,
    // the touch of the browser names no outdated helper, and the touch signs in
    test('with the switch on and an outdated helper, "Check again" without the helper during the wait forgets the outdated helper: the touch after the approval shows no hint and signs in', async ({
      page,
    }) => {
      // the approval of the other admin (up to 60 seconds) and the re-check after it
      test.setTimeout(180000);
      const staff = await staffWithOutdatedHelper(page, 9433, 'refuse-enrollment');
      await useApprovalApi(page);
      // the window has no focus, so the confirmation after the approval waits and shows its screen
      await controlPageFront(page, { visible: true, focused: false });

      await gotoWithSession(page, SECURE_SIGN_IN, staff.jwt);
      await expect(page.getByRole('heading', { name: 'Add your YubiKey' })).toBeVisible({ timeout: 15000 });
      await expect(page.getByTestId('hardware-key-helper-outdated')).toHaveText(HELPER_OUTDATED_HINT);
      const registration = page.waitForResponse((r) =>
        new URL(r.url()).pathname.endsWith('/auth/hardwareKey/webAuthn/registration'),
      );
      await page.getByRole('button', { name: 'Add this YubiKey' }).click();

      const answer = await registration;
      expect(answer.ok()).toBe(true);
      expect(((await answer.json()) as { accessToken?: string }).accessToken).toBeUndefined();
      await expect(page.getByRole('heading', { name: WAITS })).toBeVisible({ timeout: 15000 });
      const stored = await webAuthnKeyOf(staff.account, staff.webAuthn.key);
      if (!stored) throw new Error('the registration stored no key');
      expect(stored.status).toBe('Active');
      expect((await approvalOf(stored.id))?.approvedAt).toBeNull();

      // the helper is quit; the status read of "Check again" answers, and the waiting screen stays
      staff.helper.mode = 'down';
      const statusRead = page.waitForResponse(
        (r) => new URL(r.url()).pathname.endsWith('/auth/hardwareKey/status') && r.request().method() === 'GET',
      );
      await page.getByRole('button', { name: 'Check again' }).click();
      expect((await statusRead).ok()).toBe(true);
      await expect(page.getByRole('heading', { name: WAITS })).toBeVisible();

      // another admin approves the key; the next re-check by itself shows the touch of the browser without the hint
      await approveAsOtherAdmin(stored.id);
      await expect(page.getByRole('heading', { name: 'Confirm with your YubiKey' })).toBeVisible({ timeout: 35000 });
      await expect(page.getByTestId('hardware-key-helper-outdated')).toHaveCount(0);
      expect(staff.webAuthn.asserted).toEqual([]);

      // the person clicks into the window: the prompt starts by itself
      await setPageFront(page, { visible: true, focused: true });

      await expectComplianceDashboard(page);
      expect(staff.webAuthn.asserted).toEqual([staff.webAuthn.key.id]);
      await expect.poll(() => loginCount(stored.id)).toBe(1);
      expect(staff.signed).toEqual([]);
      expect(staff.refused).toEqual(['enrollment@api.dfx.swiss']);
      expect(tokenClaims((await authToken(page)) as string)).toEqual(
        expect.objectContaining({ role: 'Compliance', hardwareKey: stored.id }),
      );
    });

    // the same wait of an outdated helper's step whose status reads get no answer (aborted on the way): a re-check by
    // itself without an answer keeps the wait and asks the helper nothing; "Check again" without an answer shows the
    // connection problem, which looks again by itself without the helper and returns to the wait; once another admin
    // approved the key, the next re-check by itself shows the touch of the browser, and the touch signs in
    test('with the switch on and an outdated helper, status reads of the wait without an answer keep the wait or show the connection problem, which looks again without the helper; the touch follows the approval', async ({
      page,
    }) => {
      // up to four re-checks of 15 seconds, the approval of the other admin (up to 60 seconds) and the re-check after it
      test.setTimeout(240000);
      const staff = await staffWithOutdatedHelper(page, 9434, 'refuse-enrollment');
      await useApprovalApi(page);
      // the window has no focus, so the confirmation after the approval waits and shows its screen
      await controlPageFront(page, { visible: true, focused: false });
      const helperRequests: string[] = [];
      const apiRequests: string[] = [];
      let statusReads = 0;
      page.on('request', (r) => {
        const url = new URL(r.url());
        if (url.host === '127.0.0.1:48217') helperRequests.push(`${r.method()} ${url.pathname}`);
        else if (url.pathname.includes('/auth/hardwareKey') && r.method() !== 'OPTIONS')
          apiRequests.push(`${r.method()} ${url.pathname}`);
      });
      page.on('response', (r) => {
        if (new URL(r.url()).pathname.endsWith('/auth/hardwareKey/status') && r.request().method() === 'GET')
          statusReads += 1;
      });
      // while abortNext is set, the next status read of the page is aborted on the way and never reaches the API
      let abortNext = false;
      let aborted = 0;
      await page.route('**/v1/auth/hardwareKey/status', async (route) => {
        if (!abortNext || route.request().method() !== 'GET') return route.fallback();
        abortNext = false;
        aborted += 1;
        await route.abort('connectionreset');
      });

      await gotoWithSession(page, SECURE_SIGN_IN, staff.jwt);
      await expect(page.getByRole('heading', { name: 'Add your YubiKey' })).toBeVisible({ timeout: 15000 });
      await expect(page.getByTestId('hardware-key-helper-outdated')).toHaveText(HELPER_OUTDATED_HINT);
      const registration = page.waitForResponse((r) =>
        new URL(r.url()).pathname.endsWith('/auth/hardwareKey/webAuthn/registration'),
      );
      await page.getByRole('button', { name: 'Add this YubiKey' }).click();

      const answer = await registration;
      expect(answer.ok()).toBe(true);
      expect(((await answer.json()) as { accessToken?: string }).accessToken).toBeUndefined();
      await expect(page.getByRole('heading', { name: WAITS })).toBeVisible({ timeout: 15000 });
      const stored = await webAuthnKeyOf(staff.account, staff.webAuthn.key);
      if (!stored) throw new Error('the registration stored no key');
      expect((await approvalOf(stored.id))?.approvedAt).toBeNull();

      // the next re-check by itself gets no answer: the wait stays, nothing of the helper is asked, no challenge
      const helperMark = helperRequests.length;
      const apiMark = apiRequests.length;
      abortNext = true;
      await expect.poll(() => aborted, { timeout: 20000, intervals: [500] }).toBe(1);
      const statusMark = statusReads;
      // the re-check after it reads the status again and still shows the wait
      await expect.poll(() => statusReads - statusMark, { timeout: 20000, intervals: [500] }).toBeGreaterThanOrEqual(1);
      await expect(page.getByRole('heading', { name: WAITS })).toBeVisible();
      await expect(page.getByRole('heading', { name: 'Connection problem' })).toHaveCount(0);
      expect(helperRequests.slice(helperMark)).toEqual([]);
      expect(apiRequests.slice(apiMark).filter((r) => r.endsWith('/challenge'))).toEqual([]);
      expect(staff.signed).toEqual([]);

      // "Check again" asks the helper and its status read gets no answer: the connection problem
      abortNext = true;
      await page.getByRole('button', { name: 'Check again' }).click();
      await expect(page.getByRole('heading', { name: 'Connection problem' })).toBeVisible({ timeout: 15000 });
      expect(aborted).toBe(2);
      const checkAgainProbes = helperRequests.length;
      expect(checkAgainProbes).toBeGreaterThan(helperMark);

      // the connection problem looks again by itself, without the helper, and the status still names the wait
      await expect(page.getByRole('heading', { name: WAITS })).toBeVisible({ timeout: 20000 });
      expect(helperRequests).toHaveLength(checkAgainProbes);
      expect(apiRequests.slice(apiMark).filter((r) => r.endsWith('/challenge'))).toEqual([]);
      expect(staff.signed).toEqual([]);
      expect(staff.refused).toEqual(['enrollment@api.dfx.swiss']);
      expect(await accountLoginCount(staff.account)).toBe(0);

      // another admin approves the key; the next re-check by itself shows the touch of the browser, and the touch signs in
      await approveAsOtherAdmin(stored.id);
      await expect(page.getByRole('heading', { name: 'Confirm with your YubiKey' })).toBeVisible({ timeout: 35000 });
      await expect(page.getByTestId('hardware-key-helper-outdated')).toHaveText(HELPER_OUTDATED_HINT);
      expect(helperRequests).toHaveLength(checkAgainProbes);
      expect(staff.webAuthn.asserted).toEqual([]);

      // the person clicks into the window: the prompt starts by itself
      await setPageFront(page, { visible: true, focused: true });

      await expectComplianceDashboard(page);
      expect(staff.webAuthn.asserted).toEqual([staff.webAuthn.key.id]);
      await expect.poll(() => loginCount(stored.id)).toBe(1);
      expect(staff.signed).toEqual([]);
      expect(staff.refused).toEqual(['enrollment@api.dfx.swiss']);
      expect(tokenClaims((await authToken(page)) as string)).toEqual(
        expect.objectContaining({ role: 'Compliance', hardwareKey: stored.id }),
      );
    });

    // as for 9433, the helper is quit during the wait of an outdated helper's step, but the status read of "Check again"
    // gets no answer (aborted on the way): the probe found no helper, so the connection problem names no outdated helper
    // even though the status read failed; once another admin approved the key, the touch of the browser names none either
    test('with the switch on and an outdated helper, "Check again" without the helper whose status read gets no answer shows the connection problem without the hint; the touch after the approval shows none and signs in', async ({
      page,
    }) => {
      // the connection problem's re-check (15 seconds), the approval of the other admin (up to 60 seconds) and the
      // re-check after it
      test.setTimeout(180000);
      const staff = await staffWithOutdatedHelper(page, 9437, 'refuse-enrollment');
      await useApprovalApi(page);
      // the window has no focus, so the confirmation after the approval waits and shows its screen
      await controlPageFront(page, { visible: true, focused: false });
      const helperRequests: string[] = [];
      page.on('request', (r) => {
        const url = new URL(r.url());
        if (url.host === '127.0.0.1:48217') helperRequests.push(`${r.method()} ${url.pathname}`);
      });
      // while abortNext is set, the next status read of the page is aborted on the way and never reaches the API
      let abortNext = false;
      let aborted = 0;
      await page.route('**/v1/auth/hardwareKey/status', async (route) => {
        if (!abortNext || route.request().method() !== 'GET') return route.fallback();
        abortNext = false;
        aborted += 1;
        await route.abort('connectionreset');
      });

      await gotoWithSession(page, SECURE_SIGN_IN, staff.jwt);
      await expect(page.getByRole('heading', { name: 'Add your YubiKey' })).toBeVisible({ timeout: 15000 });
      await expect(page.getByTestId('hardware-key-helper-outdated')).toHaveText(HELPER_OUTDATED_HINT);
      const registration = page.waitForResponse((r) =>
        new URL(r.url()).pathname.endsWith('/auth/hardwareKey/webAuthn/registration'),
      );
      await page.getByRole('button', { name: 'Add this YubiKey' }).click();

      const answer = await registration;
      expect(answer.ok()).toBe(true);
      expect(((await answer.json()) as { accessToken?: string }).accessToken).toBeUndefined();
      await expect(page.getByRole('heading', { name: WAITS })).toBeVisible({ timeout: 15000 });
      const stored = await webAuthnKeyOf(staff.account, staff.webAuthn.key);
      if (!stored) throw new Error('the registration stored no key');
      expect((await approvalOf(stored.id))?.approvedAt).toBeNull();

      // the helper is quit; "Check again" asks for it (no answer) and its status read is aborted: the connection problem,
      // without the hint to set the helper up again
      staff.helper.mode = 'down';
      const helperMark = helperRequests.length;
      abortNext = true;
      await page.getByRole('button', { name: 'Check again' }).click();
      await expect(page.getByRole('heading', { name: 'Connection problem' })).toBeVisible({ timeout: 15000 });
      expect(aborted).toBe(1);
      expect(helperRequests.length).toBeGreaterThan(helperMark);
      await expect(page.getByTestId('hardware-key-helper-outdated')).toHaveCount(0);

      // the connection problem looks again by itself, and the status still names the wait
      await expect(page.getByRole('heading', { name: WAITS })).toBeVisible({ timeout: 25000 });
      expect(aborted).toBe(1);
      expect(staff.signed).toEqual([]);
      expect(await accountLoginCount(staff.account)).toBe(0);

      // another admin approves the key; the next re-check by itself shows the touch of the browser without the hint
      await approveAsOtherAdmin(stored.id);
      await expect(page.getByRole('heading', { name: 'Confirm with your YubiKey' })).toBeVisible({ timeout: 35000 });
      await expect(page.getByTestId('hardware-key-helper-outdated')).toHaveCount(0);
      expect(staff.webAuthn.asserted).toEqual([]);

      // the person clicks into the window: the prompt starts by itself
      await setPageFront(page, { visible: true, focused: true });

      await expectComplianceDashboard(page);
      expect(staff.webAuthn.asserted).toEqual([staff.webAuthn.key.id]);
      await expect.poll(() => loginCount(stored.id)).toBe(1);
      expect(await accountLoginCount(staff.account)).toBe(1);
      expect(staff.signed).toEqual([]);
      expect(staff.refused).toEqual(['enrollment@api.dfx.swiss']);
      expect(tokenClaims((await authToken(page)) as string)).toEqual(
        expect.objectContaining({ role: 'Compliance', hardwareKey: stored.id }),
      );
    });

    // an approved PIV key of the account (not plugged in) and the account's own Pending PIV key in an outdated helper
    // (it lists both namespaces and refuses the registration namespace): the helper's sign-in is refused as Pending, its
    // registration is refused by the helper, and this step takes the WebAuthn path, whose login options get no answer
    // (aborted on the way). The connection problem names the outdated helper and waits for "Try again": across two
    // re-check intervals the page sends no hardware-key request and no request to the helper by itself (no status read,
    // no helper probe, no challenge); "Try again" runs the step once more and, with the login options answered, reaches
    // the registration in the browser with the hint
    test('with the switch on, an outdated helper whose step loses the login options shows the connection problem with the hint and sends no hardware-key request and no request to the helper by itself until "Try again"', async ({
      page,
    }) => {
      // two re-check intervals of 15 seconds
      test.setTimeout(120000);
      const staff = await loginStaff(9438);
      await plantHardwareKey(staff.account, createFakeHardwareKey(), 'Active');
      const pending = createFakeHardwareKey();
      const pendingId = await plantHardwareKey(staff.account, pending, 'Pending');
      const refused: string[] = [];
      const signed = await serveFakeHelper(page, { key: pending, mode: 'refuse-enrollment' }, refused);
      const webAuthn = await serveFakeWebAuthn(page, new FakeYubiKey());
      await useApprovalApi(page);
      await ensurePasskeyPage();
      // the approved PIV key counts: the status names the login on the helper path
      expect(await approvalStatus(staff.jwt)).toEqual(
        expect.objectContaining({ approvalRequired: true, nextStep: 'Login', paths: ['Piv'] }),
      );
      const helperRequests: string[] = [];
      const apiRequests: string[] = [];
      page.on('request', (r) => {
        const url = new URL(r.url());
        if (url.host === '127.0.0.1:48217') helperRequests.push(`${r.method()} ${url.pathname}`);
        else if (url.pathname.includes('/auth/hardwareKey') && r.method() !== 'OPTIONS')
          apiRequests.push(`${r.method()} ${url.pathname}`);
      });
      // the first request for the WebAuthn login options is aborted on the way and never reaches the API
      let optionsAborted = 0;
      await page.route('**/v1/auth/hardwareKey/webAuthn/challenge', async (route) => {
        if (optionsAborted > 0 || route.request().method() !== 'POST') return route.fallback();
        optionsAborted += 1;
        await route.abort('connectionreset');
      });
      const verification = page.waitForResponse(
        (r) => new URL(r.url()).pathname.endsWith('/auth/hardwareKey/verify') && r.request().method() === 'POST',
      );

      await gotoWithSession(page, SECURE_SIGN_IN, staff.jwt);

      // the signed sign-in of the Pending key is refused as Pending; its registration is refused by the helper
      const refusal = await verification;
      expect(refusal.ok()).toBe(false);
      expect(((await refusal.json()) as { code?: string }).code).toBe('HardwareKeyPending');
      await expect(page.getByRole('heading', { name: 'Connection problem' })).toBeVisible({ timeout: 15000 });
      await expect(page.getByTestId('hardware-key-helper-outdated')).toHaveText(HELPER_OUTDATED_HINT);
      expect(optionsAborted).toBe(1);
      expect(signed).toEqual(['login@api.dfx.swiss']);
      expect(refused).toEqual(['enrollment@api.dfx.swiss']);
      const count = (requests: string[], request: string) => requests.filter((r) => r === request).length;
      expect(count(apiRequests, 'POST /v1/auth/hardwareKey/challenge')).toBe(1);
      expect(count(apiRequests, 'POST /v1/auth/hardwareKey/verify')).toBe(1);
      expect(count(apiRequests, 'POST /v1/auth/hardwareKey/enrollment/challenge')).toBe(1);
      expect(count(apiRequests, 'POST /v1/auth/hardwareKey/webAuthn/challenge')).toBe(1);
      const helperMark = helperRequests.length;
      const apiMark = apiRequests.length;

      // two re-check intervals pass: the page sends no hardware-key request and no request to the helper by itself
      await page.waitForTimeout(32000);
      await expect(page.getByRole('heading', { name: 'Connection problem' })).toBeVisible();
      await expect(page.getByTestId('hardware-key-helper-outdated')).toHaveText(HELPER_OUTDATED_HINT);
      expect(helperRequests.slice(helperMark)).toEqual([]);
      expect(apiRequests.slice(apiMark)).toEqual([]);
      expect(signed).toEqual(['login@api.dfx.swiss']);
      expect(refused).toEqual(['enrollment@api.dfx.swiss']);
      expect(optionsAborted).toBe(1);

      // "Try again" runs the step once more; the login options answer now (no WebAuthn credential of the account): the
      // registration in the browser, still with the hint
      await page.getByRole('button', { name: 'Try again' }).click();
      await expect(page.getByRole('heading', { name: 'Add your YubiKey' })).toBeVisible({ timeout: 15000 });
      await expect(page.getByTestId('hardware-key-helper-outdated')).toHaveText(HELPER_OUTDATED_HINT);
      const sinceTry = apiRequests.slice(apiMark);
      expect(count(sinceTry, 'GET /v1/auth/hardwareKey/status')).toBe(1);
      expect(count(sinceTry, 'POST /v1/auth/hardwareKey/challenge')).toBe(1);
      expect(count(sinceTry, 'POST /v1/auth/hardwareKey/verify')).toBe(1);
      expect(count(sinceTry, 'POST /v1/auth/hardwareKey/enrollment/challenge')).toBe(1);
      expect(count(sinceTry, 'POST /v1/auth/hardwareKey/webAuthn/challenge')).toBe(1);
      expect(signed).toEqual(['login@api.dfx.swiss', 'login@api.dfx.swiss']);
      expect(refused).toEqual(['enrollment@api.dfx.swiss', 'enrollment@api.dfx.swiss']);
      expect(optionsAborted).toBe(1);
      expect(webAuthn.created).toEqual([]);
      expect(await keyStatus(pendingId)).toBe('Pending');
      expect(await accountLoginCount(staff.account)).toBe(0);
    });

    test('with the switch on, the first YubiKey added through the helper waits for the approval without a login', async ({
      page,
    }) => {
      const { jwt, account } = await loginStaff(9406);
      const key = createFakeHardwareKey();
      const helper: FakeHelperState = { key, mode: 'ok', attestation: testChainAttestation(key, 34000000 + account) };
      const signed = await serveFakeHelper(page, helper);
      await useApprovalApi(page);

      await gotoWithSession(page, '/hardware-key', jwt);

      await expect(page.getByRole('heading', { name: WAITS })).toBeVisible({ timeout: 15000 });
      // registered with the enrollment signature only, no login signature: the key waits for an admin
      expect(signed).toEqual(['enrollment@api.dfx.swiss']);
      const stored = await queryOne<{ id: number; status: string }>(
        'SELECT id, status FROM hardware_key WHERE "userDataId" = $1 AND fingerprint = $2',
        [account, key.fingerprint],
      );
      if (!stored) throw new Error('the registration stored no key');
      expect(stored.status).toBe('Active');
      expect((await approvalOf(stored.id))?.approvedAt).toBeNull();
      expect(await accountLoginCount(account)).toBe(0);
      await expect(page.getByRole('heading', { name: 'Connection problem' })).toHaveCount(0);
    });

    const ADDED_WAITS =
      'The new YubiKey is a key of your account now. It waits for approval by an admin and counts only after a DFX administrator approved it.';

    const ADDED_NEUTRAL = 'The new YubiKey is a key of your account now. Sign in with it on the staff sign-in.';
    const ADDED_COUNTS =
      'The new YubiKey is a key of your account now and counts at once. Sign in with it on the staff sign-in.';

    /**
     * /hardware-key/add through the helper adds a new YubiKey next to the approved one the person used so far (no longer
     * plugged in); "Continue" opens the staff sign-in, which signs once with the new YubiKey and shows the wait.
     */
    async function addedThroughHelperAndWaiting(page: Page, walletIndex: HardwareKeyStaffWallet) {
      const { jwt, account } = await loginStaff(walletIndex);
      // the YubiKey the person used so far: approved, but no longer plugged in
      await plantHardwareKey(account, createFakeHardwareKey(), 'Active');
      const key = createFakeHardwareKey();
      const helper: FakeHelperState = { key, mode: 'ok', attestation: testChainAttestation(key, 35000000 + account) };
      const signed = await serveFakeHelper(page, helper);
      await useApprovalApi(page);

      await gotoWithSession(page, '/hardware-key/add', jwt);
      await expect(page.getByTestId('hardware-key-add-start')).toBeVisible({ timeout: 15000 });
      const registration = nextRegistration(page);
      await page.getByRole('button', { name: 'Add this YubiKey' }).click();

      expect((await registration).ok()).toBe(true);
      await expect(page.getByRole('heading', { name: 'Your YubiKey is added' })).toBeVisible();
      await expect(page.getByText(ADDED_WAITS)).toBeVisible();
      expect(signed).toEqual(['enrollment@api.dfx.swiss']);
      const [stored] = await rowsOfKey(key.fingerprint);
      expect(stored).toEqual(expect.objectContaining({ userDataId: account, status: 'Active' }));
      expect((await approvalOf(stored.id))?.approvedAt).toBeNull();

      // the staff sign-in: the helper's YubiKey is the new one, which waits; the approved one is not plugged in
      await page.getByRole('button', { name: 'Continue' }).click();
      await expect(page.getByRole('heading', { name: WAITS })).toBeVisible({ timeout: 15000 });
      expect(await loginCount(stored.id)).toBe(0);
      await expectPendingToken(page, jwt, account);
      // one signed sign-in, then the wait
      await expect.poll(() => signed).toEqual(['enrollment@api.dfx.swiss', 'login@api.dfx.swiss']);
      return { jwt, account, stored, signed };
    }

    test('with the switch on, /hardware-key/add through the helper says the new YubiKey waits, and the sign-in waits for it', async ({
      page,
    }) => {
      const { stored, signed } = await addedThroughHelperAndWaiting(page, 9408);
      // the page looks again by itself (every 15 seconds) through the keys of the account and signs nothing more while
      // the new YubiKey is not approved
      const ownKeysRead = page.waitForResponse(
        (r) => new URL(r.url()).pathname.endsWith('/auth/hardwareKey') && r.request().method() === 'GET',
        { timeout: 20000 },
      );
      expect((await ownKeysRead).ok()).toBe(true);
      await page.waitForTimeout(2000);
      await expect(page.getByRole('heading', { name: WAITS })).toBeVisible();
      expect(signed).toEqual(['enrollment@api.dfx.swiss', 'login@api.dfx.swiss']);
      expect(await loginCount(stored.id)).toBe(0);
    });

    // the end of that wait without a click: once another admin approved the new YubiKey, the re-check (every 15 seconds)
    // signs in with it
    test('with the switch on, the wait after a signed sign-in of the new YubiKey signs in by itself once another admin approved it', async ({
      page,
    }) => {
      test.setTimeout(150000);
      const { stored, signed } = await addedThroughHelperAndWaiting(page, 9420);

      await approveAsOtherAdmin(stored.id);

      await expect(page.locator(GATE_SCREEN)).toHaveCount(0, { timeout: 35000 });
      await expectComplianceDashboard(page);
      expect(signed).toEqual(['enrollment@api.dfx.swiss', 'login@api.dfx.swiss', 'login@api.dfx.swiss']);
      await expect.poll(() => loginCount(stored.id)).toBe(1);
      expect(tokenClaims((await authToken(page)) as string)).toEqual(
        expect.objectContaining({ role: 'Compliance', hardwareKey: stored.id }),
      );
    });

    // a revocation of the waiting YubiKey ends the wait as well: the re-check signs again, and the wrong-key screen shows
    // without the page for a further key (an admin decided)
    test('with the switch on, the wait after a signed sign-in of the new YubiKey ends on the wrong-key screen once an admin revoked it', async ({
      page,
    }) => {
      test.setTimeout(150000);
      const { jwt, account, stored, signed } = await addedThroughHelperAndWaiting(page, 9421);

      await revokeAsOtherAdmin(stored.id);

      await expect(page.getByRole('heading', { name: WRONG_KEY_HEADING })).toBeVisible({ timeout: 35000 });
      await expect(page.getByRole('link', { name: 'Add a further YubiKey' })).toHaveCount(0);
      await expect(page.getByRole('heading', { name: WAITS })).toHaveCount(0);
      expect(signed).toEqual(['enrollment@api.dfx.swiss', 'login@api.dfx.swiss', 'login@api.dfx.swiss']);
      expect(await keyStatus(stored.id)).toBe('Revoked');
      expect(await accountLoginCount(account)).toBe(0);
      await expectPendingToken(page, jwt, account);
    });

    // the status read after a stored helper registration gets no answer: the page cannot tell whether the new YubiKey
    // counts at once or waits, and says neither
    test('with the switch on, /hardware-key/add through the helper says neither "counts at once" nor the wait when the status read fails', async ({
      page,
    }) => {
      const { jwt, account } = await loginStaff(9419);
      await plantHardwareKey(account, createFakeHardwareKey(), 'Active');
      const key = createFakeHardwareKey();
      const helper: FakeHelperState = { key, mode: 'ok', attestation: testChainAttestation(key, 36000000 + account) };
      const signed = await serveFakeHelper(page, helper);
      await useApprovalApi(page);
      // the real API (api-approval) stores the registration and its answer reaches the page; every status read of the
      // page after it is aborted on the way
      let registered = false;
      const aborted: string[] = [];
      await page.route('**/v1/auth/hardwareKey', async (route) => {
        if (route.request().method() !== 'POST') return route.fallback();
        const answer = await route.fetch({ url: approvalApiUrl(route.request().url()) });
        registered = answer.ok();
        await route.fulfill({ response: answer });
      });
      await page.route('**/v1/auth/hardwareKey/status', async (route) => {
        if (!registered) return route.fallback();
        aborted.push(route.request().url());
        await route.abort('connectionreset');
      });

      await gotoWithSession(page, '/hardware-key/add', jwt);
      await expect(page.getByTestId('hardware-key-add-start')).toBeVisible({ timeout: 15000 });
      await page.getByRole('button', { name: 'Add this YubiKey' }).click();

      await expect(page.getByRole('heading', { name: 'Your YubiKey is added' })).toBeVisible();
      await expect(page.getByText(ADDED_NEUTRAL, { exact: true })).toBeVisible();
      await expect(page.getByText(ADDED_COUNTS)).toHaveCount(0);
      await expect(page.getByText(ADDED_WAITS)).toHaveCount(0);
      expect(registered).toBe(true);
      expect(aborted).toHaveLength(1);
      expect(signed).toEqual(['enrollment@api.dfx.swiss']);
      const [stored] = await rowsOfKey(key.fingerprint);
      expect(stored).toEqual(expect.objectContaining({ userDataId: account, status: 'Active' }));
      expect((await approvalOf(stored.id))?.approvedAt).toBeNull();
      expect(await loginCount(stored.id)).toBe(0);
    });

    /** Releases a status read the page held: api-approval answers it now, and its answer reaches the page. */
    async function releaseHeld(route: Route): Promise<void> {
      const answer = await route.fetch({ url: approvalApiUrl(route.request().url()) });
      expect(answer.ok()).toBe(true);
      await route.fulfill({ response: answer });
    }

    // the status read of a re-check of the wait is held on the way while the browser's clock moves past the end of the
    // sign-in token: the gate asks to sign in again, and the held answer, released after that, moves nothing (no wait
    // again, no read of the keys, no signature)
    test('with the switch on, a status read of the wait that answers after the sign-in ran out leaves "Please sign in again"', async ({
      page,
    }) => {
      const staff = await loginStaff(9435);
      const exp = tokenClaims(staff.jwt).exp;
      if (exp == null) throw new Error('the staff token has no expiry');
      const key = createFakeHardwareKey();
      const keyId = await plantHardwareKey(staff.account, key, 'Active', false);
      const signed = await serveFakeHelper(page, key);
      await useApprovalApi(page);
      // while holding is set, the next status read of the page is held until the case releases it
      let holding = false;
      let held: Route | undefined;
      await page.route('**/v1/auth/hardwareKey/status', async (route) => {
        if (!holding || route.request().method() !== 'GET') return route.fallback();
        holding = false;
        held = route;
      });
      const apiRequests: string[] = [];
      page.on('request', (r) => {
        const url = new URL(r.url());
        if (url.pathname.includes('/auth/hardwareKey') && r.method() !== 'OPTIONS')
          apiRequests.push(`${r.method()} ${url.pathname}`);
      });
      await page.clock.install();

      await gotoWithSession(page, '/hardware-key', staff.jwt);
      await expect(page.getByRole('heading', { name: WAITS })).toBeVisible({ timeout: 15000 });
      expect(signed).toEqual([]);

      // the next re-check of the wait (every 15 seconds) reads the status: that read is held
      holding = true;
      await page.clock.fastForward(16_000);
      await expect.poll(() => held !== undefined, { timeout: 15000 }).toBe(true);

      // the browser's clock moves past the end of the sign-in token; the API's clock stays where it is
      await page.clock.fastForward(exp * 1000 - Date.now() + 60_000);
      await expect(page.getByRole('heading', { name: 'Please sign in again' })).toBeVisible();
      const mark = apiRequests.length;

      // the held status read answers now: the page stays where it is
      await releaseHeld(held as Route);
      await page.waitForTimeout(1000);
      await expect(page.getByRole('heading', { name: 'Please sign in again' })).toBeVisible();
      await expect(page.getByRole('heading', { name: WAITS })).toHaveCount(0);
      expect(apiRequests.slice(mark)).toEqual([]);
      expect(signed).toEqual([]);
      expect(await loginCount(keyId)).toBe(0);
      await expectPendingToken(page, staff.jwt, staff.account);
    });

    // /hardware-key/add: the status read after a stored helper registration is held on the way while the browser's clock
    // moves past the end of the sign-in token: the page asks to sign in again, and the held answer, released after that,
    // moves nothing (no "added")
    test('with the switch on, a status read after a helper registration on /hardware-key/add that answers after the sign-in ran out leaves "Please sign in again"', async ({
      page,
    }) => {
      const { jwt, account } = await loginStaff(9436);
      const exp = tokenClaims(jwt).exp;
      if (exp == null) throw new Error('the staff token has no expiry');
      await plantHardwareKey(account, createFakeHardwareKey(), 'Active');
      const key = createFakeHardwareKey();
      const helper: FakeHelperState = { key, mode: 'ok', attestation: testChainAttestation(key, 38000000 + account) };
      const signed = await serveFakeHelper(page, helper);
      await useApprovalApi(page);
      // the real API (api-approval) stores the registration and its answer reaches the page; the first status read of the
      // page after it is held until the case releases it
      let registered = false;
      let held: Route | undefined;
      await page.route('**/v1/auth/hardwareKey', async (route) => {
        if (route.request().method() !== 'POST') return route.fallback();
        const answer = await route.fetch({ url: approvalApiUrl(route.request().url()) });
        registered = answer.ok();
        await route.fulfill({ response: answer });
      });
      await page.route('**/v1/auth/hardwareKey/status', async (route) => {
        if (!registered || held || route.request().method() !== 'GET') return route.fallback();
        held = route;
      });
      await page.clock.install();

      await gotoWithSession(page, '/hardware-key/add', jwt);
      await expect(page.getByTestId('hardware-key-add-start')).toBeVisible({ timeout: 15000 });
      await page.getByRole('button', { name: 'Add this YubiKey' }).click();
      await expect.poll(() => held !== undefined, { timeout: 15000 }).toBe(true);
      expect(registered).toBe(true);
      await expect(page.getByRole('heading', { name: 'Adding your YubiKey' })).toBeVisible();

      // the browser's clock moves past the end of the sign-in token; the API's clock stays where it is
      await page.clock.fastForward(exp * 1000 - Date.now() + 60_000);
      await expect(page.getByRole('heading', { name: 'Please sign in again' })).toBeVisible();

      // the held status read answers now: the page stays where it is
      await releaseHeld(held as Route);
      await page.waitForTimeout(1000);
      await expect(page.getByRole('heading', { name: 'Please sign in again' })).toBeVisible();
      await expect(page.getByRole('heading', { name: 'Your YubiKey is added' })).toHaveCount(0);
      await expect(page.getByText(ADDED_WAITS)).toHaveCount(0);
      await expect(page.getByText(ADDED_NEUTRAL)).toHaveCount(0);
      await expect(page.getByText(ADDED_COUNTS)).toHaveCount(0);
      expect(signed).toEqual(['enrollment@api.dfx.swiss']);
      const [stored] = await rowsOfKey(key.fingerprint);
      expect(stored).toEqual(expect.objectContaining({ userDataId: account, status: 'Active' }));
      expect((await approvalOf(stored.id))?.approvedAt).toBeNull();
      expect(await loginCount(stored.id)).toBe(0);
    });

    test('with the switch on, /hardware-key/add in the browser stores the YubiKey without a token and says it waits', async ({
      page,
    }) => {
      const staff = await loginStaff(9409);
      await plantHardwareKey(staff.account, createFakeHardwareKey(), 'Active');
      await serveFakeHelper(page, { key: createFakeHardwareKey(), mode: 'down' });
      const webAuthn = await serveFakeWebAuthn(page, new FakeYubiKey());
      await useApprovalApi(page);
      await ensurePasskeyPage();

      await gotoWithSession(page, SECURE_ADD, staff.jwt);
      await expect(page.getByTestId('hardware-key-add-start')).toBeVisible({ timeout: 15000 });
      const registration = page.waitForResponse((r) =>
        new URL(r.url()).pathname.endsWith('/auth/hardwareKey/webAuthn/registration'),
      );
      await page.getByRole('button', { name: 'Add this YubiKey' }).click();

      const answer = await registration;
      expect(answer.ok()).toBe(true);
      expect(((await answer.json()) as { accessToken?: string }).accessToken).toBeUndefined();
      await expect(page.getByRole('heading', { name: 'Your YubiKey is added' })).toBeVisible();
      await expect(page.getByText(ADDED_WAITS)).toBeVisible();
      const stored = await webAuthnKeyOf(staff.account, webAuthn.key);
      if (!stored) throw new Error('the registration stored no key');
      expect(stored.status).toBe('Active');
      expect((await approvalOf(stored.id))?.approvedAt).toBeNull();
      expect(await loginCount(stored.id)).toBe(0);
      // the session stays the pending one: no token came
      expect(await authToken(page)).toBe(staff.jwt);
    });

    test('with the switch on, a waiting helper key next to an approved WebAuthn key waits instead of the wrong-key screen', async ({
      page,
    }) => {
      const staff = await loginStaff(9410);
      await plantWebAuthnKey(staff.account, new FakeYubiKey());
      const key = createFakeHardwareKey();
      const keyId = await plantHardwareKey(staff.account, key, 'Active', false);
      const signed = await serveFakeHelper(page, key);
      await useApprovalApi(page);
      // the status lists only the path with a key that counts
      expect(await approvalStatus(staff.jwt)).toEqual(
        expect.objectContaining({ approvalRequired: true, nextStep: 'Login', paths: ['WebAuthn'] }),
      );

      await gotoWithSession(page, '/hardware-key', staff.jwt);

      await expect(page.getByRole('heading', { name: WAITS })).toBeVisible({ timeout: 15000 });
      await expect(page.getByRole('heading', { name: WRONG_KEY_HEADING })).toHaveCount(0);
      expect(signed).toEqual([]);
      expect(await loginCount(keyId)).toBe(0);
    });

    // the same account keys, but the helper holds a YubiKey that is no key of the account: the login challenge of the
    // helper path still answers HardwareKeyApprovalPending (for the account's waiting key), and the page shows the
    // wrong-key screen instead of the wait
    test('with the switch on, a YubiKey that is no key of the account gets the wrong-key screen, also while a helper key of the account waits', async ({
      page,
    }) => {
      const staff = await loginStaff(9422);
      await plantWebAuthnKey(staff.account, new FakeYubiKey());
      const waiting = createFakeHardwareKey();
      const waitingId = await plantHardwareKey(staff.account, waiting, 'Active', false);
      const signed = await serveFakeHelper(page, createFakeHardwareKey());
      await useApprovalApi(page);
      expect(await approvalStatus(staff.jwt)).toEqual(
        expect.objectContaining({ approvalRequired: true, nextStep: 'Login', paths: ['WebAuthn'] }),
      );
      const challenge = page.waitForResponse(
        (r) => new URL(r.url()).pathname.endsWith('/auth/hardwareKey/challenge') && r.request().method() === 'POST',
      );

      await gotoWithSession(page, '/hardware-key', staff.jwt);

      const answer = await challenge;
      expect(answer.status()).toBe(403);
      expect(((await answer.json()) as { code?: string }).code).toBe('HardwareKeyApprovalPending');
      await expect(page.getByRole('heading', { name: WRONG_KEY_HEADING })).toBeVisible({ timeout: 15000 });
      const link = page.getByRole('link', { name: 'Add a further YubiKey' });
      await expect(link).toBeVisible();
      await expect(link).toHaveAttribute('href', '/hardware-key/add');
      await expect(page.getByRole('heading', { name: WAITS })).toHaveCount(0);
      expect(signed).toEqual([]);
      expect(await loginCount(waitingId)).toBe(0);
      expect(await accountLoginCount(staff.account)).toBe(0);
    });

    // status Approval (the account's only active key waits for an admin): a YubiKey in the helper that is no key of the
    // account gets the wrong-key screen with the link to /hardware-key/add, not the wait, and nothing is signed
    test('with the status Approval, a YubiKey that is no key of the account gets the wrong-key screen instead of the wait', async ({
      page,
    }) => {
      const staff = await loginStaff(9431);
      const waiting = createFakeHardwareKey();
      const waitingId = await plantHardwareKey(staff.account, waiting, 'Active', false);
      const signed = await serveFakeHelper(page, createFakeHardwareKey());
      await useApprovalApi(page);
      expect(await approvalStatus(staff.jwt)).toEqual(
        expect.objectContaining({ approvalRequired: true, nextStep: 'Approval', paths: [] }),
      );
      const challenges: string[] = [];
      page.on('request', (r) => {
        if (new URL(r.url()).pathname.endsWith('/auth/hardwareKey/challenge')) challenges.push(r.method());
      });

      await gotoWithSession(page, '/hardware-key', staff.jwt);

      await expect(page.getByRole('heading', { name: WRONG_KEY_HEADING })).toBeVisible({ timeout: 15000 });
      const link = page.getByRole('link', { name: 'Add a further YubiKey' });
      await expect(link).toBeVisible();
      await expect(link).toHaveAttribute('href', '/hardware-key/add');
      await expect(page.getByRole('heading', { name: WAITS })).toHaveCount(0);
      expect(signed).toEqual([]);
      expect(challenges).toEqual([]);
      expect(await loginCount(waitingId)).toBe(0);
      expect(await accountLoginCount(staff.account)).toBe(0);
      await expectPendingToken(page, staff.jwt, staff.account);
    });

    // the same account keys, but the helper holds a key of the account that an admin revoked: the login challenge still
    // answers HardwareKeyApprovalPending (for the waiting key). /hardware-key/add would refuse the revoked YubiKey as
    // registered, so the wrong-key screen names no link to it
    test('with the switch on, a revoked helper key of the account gets the wrong-key screen without the page for a further key, also while a helper key of the account waits', async ({
      page,
    }) => {
      const staff = await loginStaff(9425);
      await plantWebAuthnKey(staff.account, new FakeYubiKey());
      const waiting = createFakeHardwareKey();
      const waitingId = await plantHardwareKey(staff.account, waiting, 'Active', false);
      const revoked = createFakeHardwareKey();
      const revokedId = await plantHardwareKey(staff.account, revoked, 'Revoked');
      const signed = await serveFakeHelper(page, revoked);
      await useApprovalApi(page);
      expect(await approvalStatus(staff.jwt)).toEqual(
        expect.objectContaining({ approvalRequired: true, nextStep: 'Login', paths: ['WebAuthn'] }),
      );
      const challenge = page.waitForResponse(
        (r) => new URL(r.url()).pathname.endsWith('/auth/hardwareKey/challenge') && r.request().method() === 'POST',
      );

      await gotoWithSession(page, '/hardware-key', staff.jwt);

      const answer = await challenge;
      expect(answer.status()).toBe(403);
      expect(((await answer.json()) as { code?: string }).code).toBe('HardwareKeyApprovalPending');
      await expect(page.getByRole('heading', { name: WRONG_KEY_HEADING })).toBeVisible({ timeout: 15000 });
      await expect(page.getByRole('link', { name: 'Add a further YubiKey' })).toHaveCount(0);
      await expect(page.getByRole('heading', { name: WAITS })).toHaveCount(0);
      expect(signed).toEqual([]);
      expect(await keyStatus(revokedId)).toBe('Revoked');
      expect(await loginCount(revokedId)).toBe(0);
      expect(await loginCount(waitingId)).toBe(0);
      expect(await accountLoginCount(staff.account)).toBe(0);
    });

    // the same account keys, but the helper holds the account's own Pending key: the login challenge still answers
    // HardwareKeyApprovalPending (for the waiting key). The sign-in registers no key while no key of the account counts
    // on the helper path; the wrong-key screen names /hardware-key/add, which activates the Pending key, as the API
    // does for an own Pending key
    test('with the switch on, the own Pending helper key gets the wrong-key screen with the page for a further key, which activates it, also while a helper key of the account waits', async ({
      page,
    }) => {
      const staff = await loginStaff(9426);
      await plantWebAuthnKey(staff.account, new FakeYubiKey());
      const waitingId = await plantHardwareKey(staff.account, createFakeHardwareKey(), 'Active', false);
      const pending = createFakeHardwareKey();
      const pendingId = await plantHardwareKey(staff.account, pending, 'Pending');
      const helper: FakeHelperState = {
        key: pending,
        mode: 'ok',
        attestation: testChainAttestation(pending, 37000000 + staff.account),
      };
      const signed = await serveFakeHelper(page, helper);
      await useApprovalApi(page);
      expect(await approvalStatus(staff.jwt)).toEqual(
        expect.objectContaining({ approvalRequired: true, nextStep: 'Login', paths: ['WebAuthn'] }),
      );
      const challenge = page.waitForResponse(
        (r) => new URL(r.url()).pathname.endsWith('/auth/hardwareKey/challenge') && r.request().method() === 'POST',
      );

      await gotoWithSession(page, '/hardware-key', staff.jwt);

      const answer = await challenge;
      expect(answer.status()).toBe(403);
      expect(((await answer.json()) as { code?: string }).code).toBe('HardwareKeyApprovalPending');
      await expect(page.getByRole('heading', { name: WRONG_KEY_HEADING })).toBeVisible({ timeout: 15000 });
      const link = page.getByRole('link', { name: 'Add a further YubiKey' });
      await expect(link).toBeVisible();
      await expect(link).toHaveAttribute('href', '/hardware-key/add');
      await expect(page.getByRole('heading', { name: WAITS })).toHaveCount(0);
      expect(signed).toEqual([]);
      expect(await keyStatus(pendingId)).toBe('Pending');

      // the page for a further key registers the helper's YubiKey: the API activates the own Pending key (no new row)
      await link.click();
      await waitForPath(page, '/hardware-key/add', 'the link opens the page for a further YubiKey');
      await expect(page.getByTestId('hardware-key-add-start')).toBeVisible({ timeout: 15000 });
      const registration = nextRegistration(page);
      await page.getByRole('button', { name: 'Add this YubiKey' }).click();

      expect((await registration).ok()).toBe(true);
      await expect(page.getByRole('heading', { name: 'Your YubiKey is added' })).toBeVisible();
      await expect(page.getByText(ADDED_WAITS)).toBeVisible();
      expect(signed).toEqual(['enrollment@api.dfx.swiss']);
      expect(await keyStatus(pendingId)).toBe('Active');
      expect(await registeredEvents(pendingId)).toEqual([{ previousStatus: 'Pending', nextStatus: 'Active' }]);
      expect(await rowsOfKey(pending.fingerprint)).toEqual([
        expect.objectContaining({ id: pendingId, userDataId: staff.account, status: 'Active' }),
      ]);
      expect((await approvalOf(pendingId))?.approvedAt).toBeNull();
      expect(await loginCount(waitingId)).toBe(0);
      expect(await accountLoginCount(staff.account)).toBe(0);
    });

    // the helper holds the account's own key, active and not approved yet, next to an approved WebAuthn key: the login
    // challenge of the helper path answers HardwareKeyApprovalPending; another admin approves the key before that answer
    // reaches the page, and the page signs in with it
    test('with the switch on, a helper key of the account approved between the refused challenge and the keys signs in', async ({
      page,
    }) => {
      test.setTimeout(150000);
      const staff = await loginStaff(9427);
      await plantWebAuthnKey(staff.account, new FakeYubiKey());
      const key = createFakeHardwareKey();
      const keyId = await plantHardwareKey(staff.account, key, 'Active', false);
      const signed = await serveFakeHelper(page, key);
      await useApprovalApi(page);
      expect(await approvalStatus(staff.jwt)).toEqual(
        expect.objectContaining({ approvalRequired: true, nextStep: 'Login', paths: ['WebAuthn'] }),
      );
      // the first login challenge of the page: the real refusal of api-approval, then the approval, then the answer
      let refused: { status: number; code?: string } | undefined;
      await page.route(
        '**/v1/auth/hardwareKey/challenge',
        async (route) => {
          const answer = await route.fetch({ url: approvalApiUrl(route.request().url()) });
          const { code } = (await answer.json().catch(() => ({}))) as { code?: string };
          refused = { status: answer.status(), code };
          try {
            await approveAsOtherAdmin(keyId);
          } finally {
            await route.fulfill({ response: answer });
          }
        },
        { times: 1 },
      );

      await gotoWithSession(page, '/hardware-key', staff.jwt);

      await expectComplianceDashboard(page);
      expect(refused).toEqual({ status: 403, code: 'HardwareKeyApprovalPending' });
      expect((await approvalOf(keyId))?.approvedAt).not.toBeNull();
      expect(signed).toEqual(['login@api.dfx.swiss']);
      await expect.poll(() => loginCount(keyId)).toBe(1);
      expect(await accountLoginCount(staff.account)).toBe(1);
      expect(tokenClaims((await authToken(page)) as string)).toEqual(
        expect.objectContaining({ role: 'Compliance', hardwareKey: keyId }),
      );
    });

    // without the helper: an approved WebAuthn credential counts and the account added a further one that waits. The
    // login options list only the approved credential, so the browser ends the touch of the waiting one like a
    // cancelled prompt (NotAllowedError), never with an assertion. The cancelled screen keeps "Try again" and the page
    // for a further YubiKey and adds the conditional hint after one read of the keys of the account; once another admin
    // approved the waiting credential, "Try again" signs in with it
    test('on api-approval without the helper, a cancelled touch next to a waiting WebAuthn credential shows the hint, and "Try again" signs in once it is approved', async ({
      page,
    }) => {
      // the approval of the other admin is sent again for up to 60 seconds (approveAsOtherAdmin)
      test.setTimeout(150000);
      const staff = await loginStaff(9428);
      const approved = new FakeYubiKey();
      const approvedId = await plantWebAuthnKey(staff.account, approved);
      const waiting = new FakeYubiKey();
      const waitingId = await plantWebAuthnKey(staff.account, waiting, false);
      await serveFakeHelper(page, { key: createFakeHardwareKey(), mode: 'down' });
      // the browser holds the waiting credential and, as a browser does, offers no credential the options do not name
      const webAuthn = await serveFakeWebAuthn(page, waiting);
      webAuthn.honorAllowList = true;
      await useApprovalApi(page);
      await ensurePasskeyPage();
      expect(await approvalStatus(staff.jwt)).toEqual(
        expect.objectContaining({ approvalRequired: true, nextStep: 'Login', paths: ['WebAuthn'] }),
      );
      const ownKeyReads: string[] = [];
      page.on('request', (r) => {
        if (new URL(r.url()).pathname.endsWith('/auth/hardwareKey') && r.method() === 'GET') ownKeyReads.push(r.url());
      });

      // the prompt starts by itself
      await gotoWithSession(page, SECURE_SIGN_IN, staff.jwt);

      await expect(page.getByRole('heading', { name: 'The confirmation was cancelled' })).toBeVisible({
        timeout: 15000,
      });
      await expect(page.getByTestId('hardware-key-credential-waits')).toHaveText(CREDENTIAL_WAITS_HINT);
      await expect(page.getByRole('link', { name: 'Add a further YubiKey' })).toBeVisible();
      await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible();
      await expect(page.getByRole('heading', { name: WAITS })).toHaveCount(0);
      // the options named the approved credential only, and the browser gave no assertion
      expect(webAuthn.requests.map((r) => r.credentialIds)).toEqual([[approved.id]]);
      expect(webAuthn.asserted).toEqual([]);
      expect(ownKeyReads).toHaveLength(1);
      expect(await loginCount(approvedId)).toBe(0);
      expect(await loginCount(waitingId)).toBe(0);
      expect(await accountLoginCount(staff.account)).toBe(0);
      await expectPendingToken(page, staff.jwt, staff.account);

      // another admin approves the waiting credential; "Try again" touches it again, now named by the login options
      await approveAsOtherAdmin(waitingId);
      await page.getByRole('button', { name: 'Try again' }).click();

      await expectComplianceDashboard(page);
      expect(webAuthn.requests).toHaveLength(2);
      expect(webAuthn.requests[1].credentialIds).toEqual(expect.arrayContaining([approved.id, waiting.id]));
      expect(webAuthn.asserted).toEqual([waiting.id]);
      expect(ownKeyReads).toHaveLength(1);
      await expect.poll(() => loginCount(waitingId)).toBe(1);
      expect(await loginCount(approvedId)).toBe(0);
      expect(await accountLoginCount(staff.account)).toBe(1);
      expect(tokenClaims((await authToken(page)) as string)).toEqual(
        expect.objectContaining({ role: 'Compliance', hardwareKey: waitingId }),
      );
    });

    // without the helper: the account has an approved WebAuthn credential only, and the prompt is cancelled. The page
    // reads the keys of the account once, finds no credential that waits and shows the plain cancelled screen with the
    // page for a further YubiKey, without the hint
    test('on api-approval without the helper, a cancelled touch of an account without a waiting credential shows the plain cancelled screen', async ({
      page,
    }) => {
      const staff = await loginStaff(9430);
      const approved = new FakeYubiKey();
      const approvedId = await plantWebAuthnKey(staff.account, approved);
      await serveFakeHelper(page, { key: createFakeHardwareKey(), mode: 'down' });
      const webAuthn = await serveFakeWebAuthn(page, approved);
      webAuthn.mode = 'cancel';
      await useApprovalApi(page);
      await ensurePasskeyPage();
      expect(await approvalStatus(staff.jwt)).toEqual(
        expect.objectContaining({ approvalRequired: true, nextStep: 'Login', paths: ['WebAuthn'] }),
      );
      const ownKeyReads = page.waitForResponse(
        (r) => new URL(r.url()).pathname.endsWith('/auth/hardwareKey') && r.request().method() === 'GET',
      );
      let reads = 0;
      page.on('request', (r) => {
        if (new URL(r.url()).pathname.endsWith('/auth/hardwareKey') && r.method() === 'GET') reads++;
      });

      // the prompt starts by itself
      await gotoWithSession(page, SECURE_SIGN_IN, staff.jwt);

      await expect(page.getByRole('heading', { name: 'The confirmation was cancelled' })).toBeVisible({
        timeout: 15000,
      });
      // the one read of the keys of the account answers the approved credential only
      const answer = await ownKeyReads;
      expect(answer.status()).toBe(200);
      const keys = (await answer.json()) as { id: number; path: string; status: string; approved?: boolean }[];
      expect(keys).toEqual([
        expect.objectContaining({ id: approvedId, path: 'WebAuthn', status: 'Active', approved: true }),
      ]);
      await expect(page.getByRole('link', { name: 'Add a further YubiKey' })).toBeVisible();
      await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible();
      await expect(page.getByTestId('hardware-key-credential-waits')).toHaveCount(0);
      await expect(page.getByText(CREDENTIAL_WAITS_HINT)).toHaveCount(0);
      await expect(page.getByRole('heading', { name: WAITS })).toHaveCount(0);
      expect(reads).toBe(1);
      expect(webAuthn.requests.map((r) => r.credentialIds)).toEqual([[approved.id]]);
      expect(webAuthn.asserted).toEqual([]);
      expect(await accountLoginCount(staff.account)).toBe(0);
    });

    // no active key of the account on the helper path at all, next to an approved WebAuthn key: the login challenge
    // answers HardwareKeyNotRegistered for the helper path (the account has no active helper key). /hardware-key/add
    // would refuse the plugged-in revoked YubiKey as registered, so the wrong-key screen names no link to it
    test('with the switch on, a revoked helper key of an account without an active helper key gets the wrong-key screen without the page for a further key', async ({
      page,
    }) => {
      const staff = await loginStaff(9429);
      await plantWebAuthnKey(staff.account, new FakeYubiKey());
      const revoked = createFakeHardwareKey();
      const revokedId = await plantHardwareKey(staff.account, revoked, 'Revoked');
      const signed = await serveFakeHelper(page, revoked);
      await useApprovalApi(page);
      expect(await approvalStatus(staff.jwt)).toEqual(
        expect.objectContaining({ approvalRequired: true, nextStep: 'Login', paths: ['WebAuthn'] }),
      );
      const challenge = page.waitForResponse(
        (r) => new URL(r.url()).pathname.endsWith('/auth/hardwareKey/challenge') && r.request().method() === 'POST',
      );

      await gotoWithSession(page, '/hardware-key', staff.jwt);

      const answer = await challenge;
      expect(answer.status()).toBe(403);
      expect(((await answer.json()) as { code?: string }).code).toBe('HardwareKeyNotRegistered');
      await expect(page.getByRole('heading', { name: WRONG_KEY_HEADING })).toBeVisible({ timeout: 15000 });
      await expect(page.getByText(WRONG_KEY_HELPER_TEXT)).toBeVisible();
      await expect(page.getByRole('link', { name: 'Add a further YubiKey' })).toHaveCount(0);
      await expect(page.getByRole('heading', { name: WAITS })).toHaveCount(0);
      expect(signed).toEqual([]);
      expect(await keyStatus(revokedId)).toBe('Revoked');
      expect(await accountLoginCount(staff.account)).toBe(0);
    });

    test('with the switch on, a new browser credential next to an approved helper key waits and is not offered again', async ({
      page,
    }) => {
      const staff = await loginStaff(9411);
      await plantHardwareKey(staff.account, createFakeHardwareKey(), 'Active');
      await serveFakeHelper(page, { key: createFakeHardwareKey(), mode: 'down' });
      const webAuthn = await serveFakeWebAuthn(page, new FakeYubiKey());
      await useApprovalApi(page);
      await ensurePasskeyPage();

      await gotoWithSession(page, SECURE_SIGN_IN, staff.jwt);
      // no credential of the account in this browser: the registration, which says that an administrator approves the
      // new YubiKey and promises no sign-in right after
      await expect(page.getByRole('heading', { name: 'Add your YubiKey' })).toBeVisible({ timeout: 15000 });
      await expect(
        page.getByText(
          'Your YubiKey is not added for this browser yet. Plug in your YubiKey, press the button and touch the YubiKey when it blinks. It is added to your account and opens the staff area only after a DFX administrator approved it.',
          { exact: true },
        ),
      ).toBeVisible();
      await expect(page.getByText(/signed in right after/)).toHaveCount(0);
      await page.getByRole('button', { name: 'Add this YubiKey' }).click();

      await expect(page.getByRole('heading', { name: WAITS })).toBeVisible({ timeout: 15000 });
      const stored = await webAuthnKeyOf(staff.account, webAuthn.key);
      if (!stored) throw new Error('the registration stored no key');
      expect((await approvalOf(stored.id))?.approvedAt).toBeNull();
      // 17 seconds later (past one re-check interval of 15 seconds) the page still waits: never the registration of that
      // credential
      await page.waitForTimeout(17000);
      await expect(page.getByRole('heading', { name: WAITS })).toBeVisible();
      await expect(page.getByRole('button', { name: 'Add this YubiKey' })).toHaveCount(0);
      await expect(page.getByRole('heading', { name: 'This YubiKey is already registered' })).toHaveCount(0);
      expect(webAuthn.created).toEqual([webAuthn.key.id]);
      expect(await keyCount(staff.account)).toBe(2);
    });

    test('with the switch off, a key without approval signs in at once, as before', async ({ page }) => {
      const staff = await loginStaff(9407);
      const key = createFakeHardwareKey();
      const keyId = await plantHardwareKey(staff.account, key, 'Active', false);
      const signed = await serveFakeHelper(page, key);
      // the api service turns the switch off (env/api.env)
      const status = await apiGet<{ approvalRequired?: boolean; nextStep: string }>('auth/hardwareKey/status', {
        jwt: staff.jwt,
      });
      expect(status).toEqual(expect.objectContaining({ approvalRequired: false, nextStep: 'Login' }));

      // with internalPages off the staff area is no page: the staff sign-in is where the key signs in
      await gotoWithSession(page, followSwitch('internalPages') ? '/compliance' : '/hardware-key', staff.jwt);

      await expectComplianceDashboard(page);
      expect(signed).toEqual(['login@api.dfx.swiss']);
      await expect.poll(() => loginCount(keyId)).toBe(1);
      expect((await approvalOf(keyId))?.approvedAt).toBeNull();
      await expect(page.getByRole('heading', { name: WAITS })).toHaveCount(0);
    });
  });
});
