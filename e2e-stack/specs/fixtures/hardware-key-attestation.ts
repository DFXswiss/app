/**
 * PIV attestation of a stand-in key for the full-stack harness. A YubiKey attests a key it generated with a slot
 * certificate signed by its attestation key (slot f9), whose certificate chains to a Yubico root. The stand-in key has
 * no YubiKey, so its slot certificate is signed with the f9 key of the test chain this run of the stack generated
 * (scripts/piv-test-chain.mjs, never committed): scripts/up.sh gave its root to the API, whose local environment (loc)
 * alone trusts it, and its f9 certificate and key to this container.
 *
 * Node verifies certificates but does not write them, so this is a minimal X.509 v3 writer shaped like a YubiKey slot
 * certificate (ECDSA P-256/SHA-256 issuer signature, Yubico extensions for firmware, serial, policy, form factor).
 */
import { createPrivateKey, KeyObject, sign, X509Certificate } from 'crypto';
import type { FakeHardwareKey } from './hardware-key-proof';

function fromEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set: start the stack with scripts/up.sh, which generates the test chain`);
  return Buffer.from(value, 'base64').toString();
}

/** The PEMs the stand-in helper answers at /attestation for this key: its slot certificate and the f9 certificate. */
export function testChainAttestation(
  key: FakeHardwareKey,
  serial: number,
): { attestation: string; attestationIntermediate: string } {
  const f9Certificate = fromEnv('E2E_PIV_TEST_F9_CERT');
  const f9PrivateKey = fromEnv('E2E_PIV_TEST_F9_KEY');
  return {
    attestation: slotCertificate(key.publicKeyObject, f9Certificate, f9PrivateKey, serial),
    attestationIntermediate: f9Certificate,
  };
}

function der(tag: number, content: Buffer): Buffer {
  const length =
    content.length < 0x80
      ? Buffer.from([content.length])
      : content.length < 0x100
        ? Buffer.from([0x81, content.length])
        : Buffer.from([0x82, content.length >> 8, content.length & 0xff]);
  return Buffer.concat([Buffer.from([tag]), length, content]);
}

const seq = (...parts: Buffer[]): Buffer => der(0x30, Buffer.concat(parts));

function oid(value: string): Buffer {
  const [a, b, ...rest] = value.split('.').map(Number);
  const bytes = [a * 40 + b];
  for (const part of rest) {
    const chunk = [part & 0x7f];
    for (let v = part >> 7; v > 0; v >>= 7) chunk.unshift((v & 0x7f) | 0x80);
    bytes.push(...chunk);
  }
  return der(0x06, Buffer.from(bytes));
}

function name(cn: string): Buffer {
  return seq(der(0x31, seq(oid('2.5.4.3'), der(0x0c, Buffer.from(cn)))));
}

function utcTime(date: Date): Buffer {
  return der(0x17, Buffer.from(date.toISOString().replace(/[-:T]/g, '').slice(2, 14) + 'Z'));
}

function pem(certificate: Buffer): string {
  const body = (certificate.toString('base64').match(/.{1,64}/g) ?? []).join('\n');
  return `-----BEGIN CERTIFICATE-----\n${body}\n-----END CERTIFICATE-----\n`;
}

const OID_YUBICO_FIRMWARE = '1.3.6.1.4.1.41482.3.3';
const OID_YUBICO_SERIAL = '1.3.6.1.4.1.41482.3.7';
const OID_YUBICO_POLICY = '1.3.6.1.4.1.41482.3.8';
const OID_YUBICO_FORM_FACTOR = '1.3.6.1.4.1.41482.3.9';

let serialCounter = 1;

/** The slot certificate of a stand-in key: subject key = the key, issuer = the f9 certificate, signed by its key. */
export function slotCertificate(subjectKey: KeyObject, f9Certificate: string, f9PrivateKey: string, serial: number) {
  const issuer = new X509Certificate(f9Certificate);
  const issuerName = /CN=([^\n,]+)/.exec(issuer.subject)?.[1];
  if (!issuerName) throw new Error('the f9 test certificate has no common name');

  const ecdsaSha256 = seq(oid('1.2.840.10045.4.3.2'));
  if (!Number.isInteger(serial) || serial < 1 || serial >= 2 ** 31) throw new Error('serial must be in 1..2^31-1');
  const serialBytes = Buffer.alloc(4);
  serialBytes.writeUInt32BE(serial);
  const extensions: [string, Buffer][] = [
    [OID_YUBICO_FIRMWARE, Buffer.from([5, 7, 4])],
    [OID_YUBICO_SERIAL, der(0x02, serialBytes)], // serial below 2^31: no sign byte needed
    [OID_YUBICO_POLICY, Buffer.from([0x02, 0x01])], // PIN policy, touch policy
    [OID_YUBICO_FORM_FACTOR, Buffer.from([0x01])],
  ];

  const tbs = seq(
    der(0xa0, der(0x02, Buffer.from([2]))),
    der(0x02, Buffer.from([serialCounter++ & 0x7f])),
    ecdsaSha256,
    name(issuerName),
    seq(utcTime(new Date('2026-01-01T00:00:00Z')), utcTime(new Date('2036-01-01T00:00:00Z'))),
    name('YubiKey PIV Attestation 9a'),
    subjectKey.export({ type: 'spki', format: 'der' }),
    der(0xa3, seq(...extensions.map(([id, value]) => seq(oid(id), der(0x04, value))))),
  );
  const signature = sign('sha256', tbs, createPrivateKey(f9PrivateKey));
  return pem(seq(tbs, ecdsaSha256, der(0x03, Buffer.concat([Buffer.from([0]), signature]))));
}
