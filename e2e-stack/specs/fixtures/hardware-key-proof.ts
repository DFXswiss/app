/**
 * Hardware-key keys and proofs for the full-stack harness. The local signing helper on the staff Mac is an external
 * program; these keys stand in for its YubiKey: real Ed25519 keys whose SSHSIG signatures (PROTOCOL.sshsig) the API
 * verifies. They cannot produce a Yubico attestation, so a key is planted in hardware_key as starting state instead
 * of being registered.
 */
import {
  createHash,
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  KeyObject,
  randomBytes,
  sign,
} from 'crypto';
import { apiPost } from './api-client';
import { queryOne } from './db';

export interface FakeHardwareKey {
  publicKey: string; // ssh-ed25519 line
  fingerprint: string; // SHA256:… as ssh-keygen -lf prints it
  sign(message: string, namespace: string): string; // armored SSHSIG
  publicKeyObject: KeyObject; // the subject key of an attestation certificate
}

function sshString(value: Buffer | string): Buffer {
  const data = Buffer.isBuffer(value) ? value : Buffer.from(value);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  return Buffer.concat([length, data]);
}

function fakeKey(privateKey: KeyObject, publicKey: KeyObject): FakeHardwareKey {
  const raw = Buffer.from(publicKey.export({ format: 'jwk' }).x as string, 'base64url');
  const blob = Buffer.concat([sshString('ssh-ed25519'), sshString(raw)]);
  return {
    publicKey: `ssh-ed25519 ${blob.toString('base64')}`,
    fingerprint: `SHA256:${createHash('sha256').update(blob).digest('base64').replace(/=+$/, '')}`,
    sign: (message, namespace) => sshSignature(privateKey, blob, message, namespace),
    publicKeyObject: publicKey,
  };
}

/** A new random key (one case, one key). */
export function createFakeHardwareKey(): FakeHardwareKey {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  return fakeKey(privateKey, publicKey);
}

/** The same key for the same name in every worker and run (Ed25519 private key from a fixed seed). */
export function deterministicHardwareKey(name: string): FakeHardwareKey {
  const seed = createHash('sha256').update(`e2e hardware key ${name}`).digest();
  const pkcs8 = Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), seed]);
  const privateKey = createPrivateKey({ key: pkcs8, format: 'der', type: 'pkcs8' });
  return fakeKey(privateKey, createPublicKey(privateKey));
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

/** A WebAuthn credential ID as the backend stores it (base64url, at most 512 characters). */
export function createFakeCredentialId(): string {
  return randomBytes(32).toString('base64url');
}

/**
 * Plants a key of the account as the starting state of a case (columns of the backend's hardware_key table). The
 * attestation columns hold placeholders: the attestation is checked at registration, which this row skips.
 *
 * Without webAuthn the row is a PIV key of the helper (method PivSshSignature, firmware and serial set). With webAuthn
 * it is a WebAuthn credential as migration AddHardwareKeyWebAuthn1797060000000 stores one: method 'WebAuthn',
 * "credentialId" (varchar 512), "signCount" (bigint) 0, firmware and serial NULL (a FIDO attestation names neither),
 * "aaguid" NULL. Nothing verifies its public key in a case that never completes a ceremony.
 */
export async function plantHardwareKey(
  userDataId: number,
  key: FakeHardwareKey,
  status: 'Pending' | 'Active' | 'Rejected' | 'Revoked',
  webAuthn?: { credentialId: string },
): Promise<number> {
  const row = webAuthn
    ? await queryOne<{ id: number }>(
        `INSERT INTO hardware_key ("userDataId", fingerprint, "publicKey", method, "credentialId", "signCount", aaguid, firmware, serial, attestation, "attestationIntermediate", status)
         VALUES ($1, $2, $3, 'WebAuthn', $4, 0, NULL, NULL, NULL, 'e2e placeholder', 'e2e placeholder', $5) RETURNING id`,
        [userDataId, key.fingerprint, key.publicKey, webAuthn.credentialId, status],
      )
    : await queryOne<{ id: number }>(
        `INSERT INTO hardware_key ("userDataId", fingerprint, "publicKey", firmware, serial, attestation, "attestationIntermediate", status)
         VALUES ($1, $2, $3, '5.7.4', 31000001, 'e2e placeholder', 'e2e placeholder', $4) RETURNING id`,
        [userDataId, key.fingerprint, key.publicKey, status],
      );
  if (!row) throw new Error('planting the hardware key returned no row');
  return row.id;
}

interface Claims {
  role?: string;
  account?: number;
  hardwareKeyUser?: number;
  exp?: number;
}

export function tokenClaims(jwt: string): Claims {
  return JSON.parse(Buffer.from(jwt.split('.')[1], 'base64url').toString()) as Claims;
}

/**
 * The starting session of a staff case that is not about the hardware-key login: while the API requires the proof,
 * the first factor of a staff account gives a pending account token, and this turns it into the proven role token
 * through the API's own challenge and verification, signed by the account's deterministic key (planted once, Active;
 * every worker and every later login of the account computes the same key). Any other token comes back unchanged.
 */
export async function proveStaffSession(jwt: string): Promise<string> {
  const claims = tokenClaims(jwt);
  if (claims.hardwareKeyUser == null || claims.account == null) return jwt;
  return proveSession(jwt, claims.account);
}

/**
 * A proven session of a staff token in every position of the API's switch (also a role token while the switch is
 * off): the starting state of a case whose actor is another staff member, for example the admin who approves a key
 * through the API's key administration, which refuses every session without a proof.
 */
export async function proveAnyStaffSession(jwt: string): Promise<string> {
  const account = tokenClaims(jwt).account;
  if (account == null) throw new Error('proveAnyStaffSession: the token has no account');
  return proveSession(jwt, account);
}

async function proveSession(jwt: string, account: number): Promise<string> {
  const key = deterministicHardwareKey(`account-${account}`);
  await queryOne(
    `INSERT INTO hardware_key ("userDataId", fingerprint, "publicKey", firmware, serial, attestation, "attestationIntermediate", status)
     SELECT $1, $2, $3, '5.7.4', 31000002, 'e2e placeholder', 'e2e placeholder', 'Active'
     WHERE NOT EXISTS (SELECT 1 FROM hardware_key WHERE "userDataId" = $1 AND status = 'Active')
     ON CONFLICT DO NOTHING`,
    [account, key.fingerprint, key.publicKey],
  );

  const challenge = await apiPost<{ challenge: string; message: string; namespace: string }>(
    'auth/hardwareKey/challenge',
    undefined,
    { jwt },
  );
  const { accessToken } = await apiPost<{ accessToken: string }>(
    'auth/hardwareKey/verify',
    { challenge: challenge.challenge, signature: key.sign(challenge.message, challenge.namespace) },
    { jwt },
  );
  return accessToken;
}
