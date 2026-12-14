#!/usr/bin/env node
// A fresh FIDO attestation test chain for one run of the stack, the WebAuthn counterpart of piv-test-chain.mjs: a root
// and an attestation certificate directly below it, shaped like a YubiKey's FIDO attestation certificate (subject C=SE,
// O=Yubico AB, OU=Authenticator Attestation, the AAGUID extension of a YubiKey 5), with ECDSA P-256 keys, made in memory
// and never committed. scripts/up.sh passes the root to the API process with the WebAuthn origin (api-webauthn in
// compose.yml), whose local environment (loc) alone trusts it (backend loc-test-fido-trust.ts), and the attestation
// certificate and its key to the tests, whose stand-in YubiKey signs the packed attestation of a new credential with it
// (specs/fixtures/hardware-key-webauthn.ts). x5c then holds the attestation certificate alone: the loc test root is its
// only pinned issuer.
//
// Prints three lines for an env file: E2E_WEBAUTHN_TEST_ROOT_PEM (the root PEM on one line with \n, the form the API's
// LOC_TEST_WEBAUTHN_ROOT_PEM takes), and E2E_WEBAUTHN_TEST_LEAF_CERT and E2E_WEBAUTHN_TEST_LEAF_KEY (base64 of their
// PEMs). Nothing is written to disk here; scripts/up.sh appends the lines to .env.generated.
// Node verifies certificates but does not write them, so this is a minimal X.509 v3 writer like piv-test-chain.mjs.
import { generateKeyPairSync, sign } from 'node:crypto';

const ROOT_NAME = 'DFX e2e test FIDO Attestation Root - never trusted outside loc';
const LEAF_NAME = 'Yubico U2F EE Serial 1234567890';
// AAGUID of the YubiKey 5 series (NFC); the authenticator data of the stand-in names the same
// (specs/fixtures/hardware-key-webauthn.ts)
const YUBIKEY_AAGUID_HEX = 'ee882879721c491397753dfcce97072a';

function der(tag, content) {
  const length =
    content.length < 0x80
      ? Buffer.from([content.length])
      : content.length < 0x100
        ? Buffer.from([0x81, content.length])
        : Buffer.from([0x82, content.length >> 8, content.length & 0xff]);
  return Buffer.concat([Buffer.from([tag]), length, content]);
}

const seq = (...parts) => der(0x30, Buffer.concat(parts));

function oid(value) {
  const [a, b, ...rest] = value.split('.').map(Number);
  const bytes = [a * 40 + b];
  for (const part of rest) {
    const chunk = [part & 0x7f];
    for (let v = part >> 7; v > 0; v >>= 7) chunk.unshift((v & 0x7f) | 0x80);
    bytes.push(...chunk);
  }
  return der(0x06, Buffer.from(bytes));
}

// attributes before the CN, each in its own RDN, as Yubico writes them
const name = (cn, attributes = []) =>
  seq(...[...attributes, ['2.5.4.3', cn]].map(([id, value]) => der(0x31, seq(oid(id), der(0x0c, Buffer.from(value))))));
const utcTime = (date) => der(0x17, Buffer.from(date.toISOString().replace(/[-:T]/g, '').slice(2, 14) + 'Z'));

// basicConstraints CA:true, critical: the root issues the attestation certificate
const CA = seq(oid('2.5.29.19'), der(0x01, Buffer.from([0xff])), der(0x04, seq(der(0x01, Buffer.from([0xff])))));
// id-fido-gen-ce-aaguid: an OCTET STRING of the 16 AAGUID bytes inside the extension value, not critical
const AAGUID = seq(oid('1.3.6.1.4.1.45724.1.1.4'), der(0x04, der(0x04, Buffer.from(YUBIKEY_AAGUID_HEX, 'hex'))));

function certificate({ serial, issuer, subject, subjectAttributes, subjectKey, issuerKey, extensions }) {
  const ecdsaSha256 = seq(oid('1.2.840.10045.4.3.2'));
  const now = Date.now();
  const tbs = seq(
    der(0xa0, der(0x02, Buffer.from([2]))),
    der(0x02, Buffer.from([serial])),
    ecdsaSha256,
    name(issuer),
    seq(utcTime(new Date(now - 24 * 3600_000)), utcTime(new Date(now + 30 * 24 * 3600_000))),
    name(subject, subjectAttributes),
    subjectKey.export({ type: 'spki', format: 'der' }),
    der(0xa3, seq(...extensions)),
  );
  const signature = sign('sha256', tbs, issuerKey);
  const body = seq(tbs, ecdsaSha256, der(0x03, Buffer.concat([Buffer.from([0]), signature])));
  return `-----BEGIN CERTIFICATE-----\n${(body.toString('base64').match(/.{1,64}/g) ?? []).join('\n')}\n-----END CERTIFICATE-----\n`;
}

const root = generateKeyPairSync('ec', { namedCurve: 'P-256' });
const leaf = generateKeyPairSync('ec', { namedCurve: 'P-256' });
const b64 = (text) => Buffer.from(text).toString('base64');

const rootPem = certificate({
  serial: 1,
  issuer: ROOT_NAME,
  subject: ROOT_NAME,
  subjectKey: root.publicKey,
  issuerKey: root.privateKey,
  extensions: [CA],
});
// the API's LOC_TEST_WEBAUTHN_ROOT_PEM takes the PEM on one line with \n (DFXswiss/backend docs/hardware-key-login.md)
process.stdout.write(`E2E_WEBAUTHN_TEST_ROOT_PEM=${rootPem.trim().replace(/\n/g, '\\n')}\n`);

const values = {
  // no basicConstraints: the attestation certificate is no CA
  E2E_WEBAUTHN_TEST_LEAF_CERT: certificate({
    serial: 2,
    issuer: ROOT_NAME,
    subject: LEAF_NAME,
    subjectAttributes: [
      ['2.5.4.6', 'SE'],
      ['2.5.4.10', 'Yubico AB'],
      ['2.5.4.11', 'Authenticator Attestation'],
    ],
    subjectKey: leaf.publicKey,
    issuerKey: root.privateKey,
    extensions: [AAGUID],
  }),
  E2E_WEBAUTHN_TEST_LEAF_KEY: leaf.privateKey.export({ type: 'pkcs8', format: 'pem' }),
};
for (const [key, value] of Object.entries(values)) process.stdout.write(`${key}=${b64(value)}\n`);
