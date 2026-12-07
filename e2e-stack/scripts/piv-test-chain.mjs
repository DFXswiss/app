#!/usr/bin/env node
// A fresh PIV attestation test chain for one run of the stack: a root and an attestation certificate (f9, named like
// Yubico's) with ECDSA P-256 keys, made in memory and never committed. scripts/up.sh passes the root certificate to the
// API, whose local environment (loc) alone trusts it, and the f9 certificate and key to the tests, whose stand-in
// helper signs the slot certificate of a stand-in key with it (specs/fixtures/hardware-key-attestation.ts).
//
// Prints three lines for an env file: E2E_PIV_TEST_ROOT_PEM (the root PEM on one line with \n, the form the API's
// LOC_TEST_PIV_ROOT_PEM takes), and E2E_PIV_TEST_F9_CERT and E2E_PIV_TEST_F9_KEY (base64 of their PEMs). Nothing is
// written to disk here; scripts/up.sh appends the lines to .env.generated.
// Node verifies certificates but does not write them, so this is a minimal X.509 v3 writer; the slot certificate in
// specs/fixtures/hardware-key-attestation.ts uses the same encoding.
import { generateKeyPairSync, sign } from 'node:crypto';

const ROOT_NAME = 'DFX e2e test PIV Attestation Root - never trusted outside loc';
const F9_NAME = 'Yubico PIV Attestation';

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

const name = (cn) => seq(der(0x31, seq(oid('2.5.4.3'), der(0x0c, Buffer.from(cn)))));
const utcTime = (date) => der(0x17, Buffer.from(date.toISOString().replace(/[-:T]/g, '').slice(2, 14) + 'Z'));

// basicConstraints CA:true, critical: both certificates issue the next one
const CA = seq(oid('2.5.29.19'), der(0x01, Buffer.from([0xff])), der(0x04, seq(der(0x01, Buffer.from([0xff])))));

function certificate({ serial, issuer, subject, subjectKey, issuerKey }) {
  const ecdsaSha256 = seq(oid('1.2.840.10045.4.3.2'));
  const now = Date.now();
  const tbs = seq(
    der(0xa0, der(0x02, Buffer.from([2]))),
    der(0x02, Buffer.from([serial])),
    ecdsaSha256,
    name(issuer),
    seq(utcTime(new Date(now - 24 * 3600_000)), utcTime(new Date(now + 30 * 24 * 3600_000))),
    name(subject),
    subjectKey.export({ type: 'spki', format: 'der' }),
    der(0xa3, seq(CA)),
  );
  const signature = sign('sha256', tbs, issuerKey);
  const body = seq(tbs, ecdsaSha256, der(0x03, Buffer.concat([Buffer.from([0]), signature])));
  return `-----BEGIN CERTIFICATE-----\n${(body.toString('base64').match(/.{1,64}/g) ?? []).join('\n')}\n-----END CERTIFICATE-----\n`;
}

const root = generateKeyPairSync('ec', { namedCurve: 'P-256' });
const f9 = generateKeyPairSync('ec', { namedCurve: 'P-256' });
const b64 = (text) => Buffer.from(text).toString('base64');

const rootPem = certificate({
  serial: 1,
  issuer: ROOT_NAME,
  subject: ROOT_NAME,
  subjectKey: root.publicKey,
  issuerKey: root.privateKey,
});
// the API's LOC_TEST_PIV_ROOT_PEM takes the PEM on one line with \n (DFXswiss/backend docs/hardware-key-login.md)
process.stdout.write(`E2E_PIV_TEST_ROOT_PEM=${rootPem.trim().replace(/\n/g, '\\n')}\n`);

const values = {
  E2E_PIV_TEST_F9_CERT: certificate({
    serial: 2,
    issuer: ROOT_NAME,
    subject: F9_NAME,
    subjectKey: f9.publicKey,
    issuerKey: root.privateKey,
  }),
  E2E_PIV_TEST_F9_KEY: f9.privateKey.export({ type: 'pkcs8', format: 'pem' }),
};
for (const [key, value] of Object.entries(values)) process.stdout.write(`${key}=${b64(value)}\n`);
