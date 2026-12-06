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

export { createFakeHardwareKey, plantHardwareKey } from './hardware-key-proof';
export type { FakeHardwareKey } from './hardware-key-proof';

export interface StaffSession {
  jwt: string;
  account: number;
}

/**
 * Like loginAs, for a staff role whose login may end in a pending account token, kept pending: the case runs the
 * guided proof itself. Each case uses its own wallet (index), because an account holds at most one pending and one
 * active key.
 */
export async function loginStaff(walletIndex: HardwareKeyStaffWallet): Promise<StaffSession> {
  const role = HARDWARE_KEY_STAFF_WALLETS[walletIndex];
  const wallet = testWallet(walletIndex);
  await signatureLogin(wallet);
  await withDb(async (client) => {
    await client.query('UPDATE "user" SET role = $1 WHERE address = $2', [role, wallet.address]);
    await client.query(
      `UPDATE user_data SET "verifiedName" = $1 WHERE id = (SELECT "userDataId" FROM "user" WHERE address = $2)`,
      ['E2E Test Staff', wallet.address],
    );
  });
  const jwt = await signatureLogin(wallet);

  const claims = tokenClaims(jwt);
  if (claims.role !== role && !(claims.role === 'Account' && claims.hardwareKeyUser != null)) {
    throw new Error(`loginStaff: the token has role "${claims.role}", neither ${role} nor a pending token`);
  }
  if (typeof claims.account !== 'number') throw new Error('loginStaff: the token has no account');
  return { jwt, account: claims.account };
}

const HELPER = 'http://127.0.0.1:48217';

/** Answers the helper's loopback routes in this page with the given key. */
export async function serveFakeHelper(page: Page, key: FakeHardwareKey): Promise<string[]> {
  const signed: string[] = [];
  await page.route(`${HELPER}/**`, async (route: Route) => {
    const path = new URL(route.request().url()).pathname;
    const json = (body: unknown) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });

    if (path === '/status') {
      return json({ version: 'e2e', keyPresent: true, publicKey: key.publicKey, fingerprint: key.fingerprint });
    }
    if (path === '/sign' && route.request().method() === 'POST') {
      const { message, namespace } = route.request().postDataJSON() as { message: string; namespace: string };
      signed.push(namespace);
      return json({ signature: key.sign(message, namespace) });
    }
    return route.fulfill({ status: 404, body: '' });
  });
  return signed;
}
