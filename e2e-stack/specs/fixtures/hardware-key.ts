/**
 * Stand-in for the local signing helper on the staff Mac (an external program, so it is mocked like a provider):
 * a real Ed25519 key in memory that answers the helper's loopback routes in the browser and signs real SSHSIG
 * signatures (PROTOCOL.sshsig) the API verifies. It cannot produce a Yubico attestation, so a key of this helper is
 * planted in the database as the starting state instead of being registered.
 */
import type { Page, Route } from '@playwright/test';
import { createHash, generateKeyPairSync, KeyObject, sign } from 'crypto';
import { signatureLogin, testWallet } from './auth';
import { queryOne, withDb } from './db';

export interface StaffSession {
  jwt: string;
  account: number;
}

/**
 * Like loginAs, for a staff role whose login may end in a pending account token: while the API requires the
 * hardware-key proof, the first factor of a staff account gives role Account with `hardwareKeyUser`. Each case uses
 * its own wallet (index), because an account holds at most one pending and one active key.
 */
export async function loginStaff(role: 'Admin' | 'Compliance' | 'Support', walletIndex: number): Promise<StaffSession> {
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

  const claims = JSON.parse(Buffer.from(jwt.split('.')[1], 'base64url').toString()) as {
    role?: string;
    account?: number;
    hardwareKeyUser?: number;
  };
  if (claims.role !== role && !(claims.role === 'Account' && claims.hardwareKeyUser != null)) {
    throw new Error(`loginStaff: the token has role "${claims.role}", neither ${role} nor a pending token`);
  }
  if (typeof claims.account !== 'number') throw new Error('loginStaff: the token has no account');
  return { jwt, account: claims.account };
}

const HELPER = 'http://127.0.0.1:48217';

function sshString(value: Buffer | string): Buffer {
  const data = Buffer.isBuffer(value) ? value : Buffer.from(value);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  return Buffer.concat([length, data]);
}

export interface FakeHardwareKey {
  publicKey: string; // ssh-ed25519 line
  fingerprint: string; // SHA256:… as ssh-keygen -lf prints it
  sign(message: string, namespace: string): string; // armored SSHSIG
}

export function createFakeHardwareKey(): FakeHardwareKey {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const raw = Buffer.from(publicKey.export({ format: 'jwk' }).x as string, 'base64url');
  const blob = Buffer.concat([sshString('ssh-ed25519'), sshString(raw)]);
  const fingerprint = `SHA256:${createHash('sha256').update(blob).digest('base64').replace(/=+$/, '')}`;

  return {
    publicKey: `ssh-ed25519 ${blob.toString('base64')}`,
    fingerprint,
    sign: (message, namespace) => sshSignature(privateKey as KeyObject, blob, message, namespace),
  };
}

function sshSignature(privateKey: KeyObject, publicBlob: Buffer, message: string, namespace: string): string {
  const hash = createHash('sha512').update(message).digest();
  const signed = Buffer.concat([
    Buffer.from('SSHSIG'),
    sshString(namespace),
    sshString(''),
    sshString('sha512'),
    sshString(hash),
  ]);
  const signature = Buffer.concat([sshString('ssh-ed25519'), sshString(sign(null, signed, privateKey))]);
  const version = Buffer.alloc(4);
  version.writeUInt32BE(1);
  const body = Buffer.concat([
    Buffer.from('SSHSIG'),
    version,
    sshString(publicBlob),
    sshString(namespace),
    sshString(''),
    sshString('sha512'),
    sshString(signature),
  ]).toString('base64');
  const lines = body.match(/.{1,70}/g) ?? [];
  return ['-----BEGIN SSH SIGNATURE-----', ...lines, '-----END SSH SIGNATURE-----'].join('\n');
}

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

/**
 * Plants a key of the account as the starting state of a case (columns of the backend's hardware_key table). The
 * attestation columns hold placeholders: the attestation is checked at registration, which this row skips.
 */
export async function plantHardwareKey(
  userDataId: number,
  key: FakeHardwareKey,
  status: 'Pending' | 'Active',
): Promise<number> {
  const row = await queryOne<{ id: number }>(
    `INSERT INTO hardware_key ("userDataId", fingerprint, "publicKey", firmware, serial, attestation, "attestationIntermediate", status)
     VALUES ($1, $2, $3, '5.7.4', 31000001, 'e2e placeholder', 'e2e placeholder', $4) RETURNING id`,
    [userDataId, key.fingerprint, key.publicKey, status],
  );
  if (!row) throw new Error('planting the hardware key returned no row');
  return row.id;
}
