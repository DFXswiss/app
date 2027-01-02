/**
 * Stand-in for the local signing helper on the staff Mac (an external program, so it is mocked like a provider): it
 * answers the helper's loopback routes in the browser with a key of hardware-key-proof.ts, whose real SSHSIG
 * signatures the API verifies.
 */
import type { Page, Route } from '@playwright/test';
import { signatureLogin, testWallet } from './auth';
import { withDb } from './db';
import { FakeHardwareKey, tokenClaims } from './hardware-key-proof';
import { HARDWARE_KEY_STAFF_WALLETS, HardwareKeyStaffWallet } from './test-data';

export {
  createFakeHardwareKey,
  deterministicHardwareKey,
  plantHardwareKey,
  proveAnyStaffSession,
  tokenClaims,
} from './hardware-key-proof';
export type { FakeHardwareKey } from './hardware-key-proof';

export interface StaffSession {
  jwt: string;
  account: number;
}

/**
 * Like loginAs, for a staff role whose login may end in a pending account token, kept pending: the case runs the
 * guided proof itself. Each case uses its own wallet (index), because the keys of an account outlive a case: an
 * account adds any number of active keys (and holds at most one Pending key, which no registration writes), so each
 * case starts from the key state of its own account. `apiBase`: the API process that signs the login in (the
 * switch-off cases log in at api-switch-off, which gives the role token itself); by default the api service.
 */
export async function loginStaff(walletIndex: HardwareKeyStaffWallet, apiBase?: string): Promise<StaffSession> {
  const role = HARDWARE_KEY_STAFF_WALLETS[walletIndex];
  const wallet = testWallet(walletIndex);
  await signatureLogin(wallet, apiBase);
  await withDb(async (client) => {
    await client.query('UPDATE "user" SET role = $1 WHERE address = $2', [role, wallet.address]);
    await client.query(
      `UPDATE user_data SET "verifiedName" = $1 WHERE id = (SELECT "userDataId" FROM "user" WHERE address = $2)`,
      ['E2E Test Staff', wallet.address],
    );
  });
  const jwt = await signatureLogin(wallet, apiBase);

  const claims = tokenClaims(jwt);
  if (claims.role !== role && !(claims.role === 'Account' && claims.hardwareKeyUser != null)) {
    throw new Error(`loginStaff: the token has role "${claims.role}", neither ${role} nor a pending token`);
  }
  if (typeof claims.account !== 'number') throw new Error('loginStaff: the token has no account');
  return { jwt, account: claims.account };
}

const HELPER = 'http://127.0.0.1:48217';

/**
 * What the stand-in helper answers; a case may change it while the page runs (plug in another key, quit). The modes
 * follow the helper's answers: running with the key, not running, running without a key, refusing a signature (the
 * helper refuses a request of a foreign origin, a foreign namespace or a message off its allowlist with an error
 * status), failing its status route, and a helper from before the namespace contract ('outdated'): a current helper
 * lists the namespaces it signs in and its contract version in GET /status; the outdated one lists neither, signs in the
 * login namespace only and refuses every other one with 400 {"error": "namespace_refused"}. 'refuse-enrollment' lists
 * both namespaces in its status and still refuses every namespace but the login one when asked to sign.
 */
export interface FakeHelperState {
  key: FakeHardwareKey;
  mode: 'ok' | 'down' | 'no-key' | 'deny-sign' | 'status-error' | 'outdated' | 'refuse-enrollment';
  signRequests?: number; // every request to /sign, answered or refused
  // the PEMs /attestation answers; without them placeholders the API's attestation check refuses
  attestation?: { attestation: string; attestationIntermediate: string };
  // the namespaces /status lists in mode 'ok'; without them the two of HELPER_NAMESPACES
  namespaces?: string[];
}

const LOGIN_NAMESPACE = 'login@api.dfx.swiss';
// the namespaces of the API's challenges (login and registration) that a current helper lists in its status
const HELPER_NAMESPACES = [LOGIN_NAMESPACE, 'enrollment@api.dfx.swiss'] as const;

/**
 * Answers the helper's loopback routes in this page with the given key (or a state the case changes). Returns the
 * namespaces it signed in, in order; `refused` (optional) collects the namespaces the outdated helper refused.
 */
export async function serveFakeHelper(
  page: Page,
  keyOrState: FakeHardwareKey | FakeHelperState,
  refused: string[] = [],
): Promise<string[]> {
  const state: FakeHelperState = 'mode' in keyOrState ? keyOrState : { key: keyOrState, mode: 'ok' };
  const signed: string[] = [];
  await page.route(`${HELPER}/**`, async (route: Route) => {
    if (state.mode === 'down') return route.abort('connectionrefused');
    const path = new URL(route.request().url()).pathname;
    const json = (body: unknown) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
    const key = state.key;

    if (path === '/status' && state.mode === 'status-error') return route.fulfill({ status: 500, body: '' });
    if (path === '/status' && state.mode === 'no-key') return json({ version: 'e2e', keyPresent: false });
    if (path === '/status') {
      const status = { version: 'e2e', keyPresent: true, publicKey: key.publicKey, fingerprint: key.fingerprint };
      if (state.mode === 'outdated') return json(status);
      return json({ ...status, namespaces: state.namespaces ?? [...HELPER_NAMESPACES], contractVersion: 1 });
    }
    if (path === '/sign' && route.request().method() === 'POST') {
      state.signRequests = (state.signRequests ?? 0) + 1;
      if (state.mode === 'deny-sign') {
        return route.fulfill({ status: 403, contentType: 'application/json', body: '{"error":"refused"}' });
      }
      const { message, namespace } = route.request().postDataJSON() as { message: string; namespace: string };
      if ((state.mode === 'outdated' || state.mode === 'refuse-enrollment') && namespace !== LOGIN_NAMESPACE) {
        refused.push(namespace);
        const body = JSON.stringify({ error: 'namespace_refused', message: 'namespace not allowed' });
        return route.fulfill({ status: 400, contentType: 'application/json', body });
      }
      signed.push(namespace);
      return json({ signature: key.sign(message, namespace) });
    }
    // a stand-in key has no Yubico attestation: a case gives it one of the API's test chain, or placeholders answer
    if (path === '/attestation') {
      const pems = state.attestation ?? { attestation: PLACEHOLDER_PEM, attestationIntermediate: PLACEHOLDER_PEM };
      return json({ publicKey: key.publicKey, ...pems });
    }
    return route.fulfill({ status: 404, body: '' });
  });
  return signed;
}

const PLACEHOLDER_PEM = '-----BEGIN CERTIFICATE-----\nZTJlIHBsYWNlaG9sZGVy\n-----END CERTIFICATE-----';
