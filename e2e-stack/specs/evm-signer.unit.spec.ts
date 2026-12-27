/**
 * Unit test of specs/fixtures/evm-signer.ts, the Ethereum key of the specs of a real environment. It needs no stack, no
 * browser and no network, so it runs in the project `coverage-gate` with the light checks.
 *
 * Covered: keccak-256 of the empty input, of a short text and of inputs at and around the block size of 136 bytes, as
 * ethers computes it; the address of a key and its EIP-55 form; the `personal_sign` signature of a text, of a 0x-hex
 * message, of an empty and of a non-ASCII text and of a message given as bytes, byte for byte as ethers'
 * Wallet.signMessage and recovered by ethers to the signer's address; the keys 1 and N - 1 at the ends of the group
 * order; a low s and both values of v; a fresh random key is inside the group order and signs as ethers does; a
 * malformed key or address is refused; the issued challenge is signed only when the page asks for exactly it, from the
 * API of the run, at the challenge path, for the signer's account, in a 200 that came without a redirect, and every
 * other request gets no signature; issuedChallengeOf reads the first address of a redirect chain and the final address
 * from the guard's header or the answer. Every line and branch of evm-signer.ts runs here; the branches RFC 6979 has
 * for a chance below 2^-127 the signer does not carry (see its nonce).
 */

import { test, expect } from '@playwright/test';
import { ethers } from 'ethers';
import { GUARD_FINAL_URL_HEADER } from './fixtures/guard-final-url';
import {
  CHALLENGE_PATH,
  type ChallengeAnswer,
  challengeMismatch,
  type ChallengeRequest,
  checksumAddress,
  evmSigner,
  type IssuedChallenge,
  issuedChallengeOf,
  keccak256,
  messageBytes,
  randomPrivateKey,
  type SignRequest,
  signIssuedChallenge,
} from './fixtures/evm-signer';

const KEYS = [
  '0x0000000000000000000000000000000000000000000000000000000000000001',
  '0x4c0883a69102937d6231471b5dbb6204fe5129617082792ae468d01a3f362318',
  'ac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80',
  '0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364140',
];

const MESSAGES = [
  '7d8a0a5f-1d2c-4b4e-9a53-6c2f0e0d6b11',
  'Hello, DFX',
  '',
  '0x48656c6c6f',
  '\u00e4\u00f6\u00fc \u20ac',
];

test.describe('evm-signer', () => {
  test('keccak-256 is that of ethers, also at the block size', () => {
    for (const length of [0, 1, 31, 32, 135, 136, 137, 271, 272, 273, 1000]) {
      const data = Uint8Array.from({ length }, (_, i) => (i * 7 + length) & 0xff);
      expect(Buffer.from(keccak256(data)).toString('hex'), `length ${length}`).toBe(
        ethers.utils.keccak256(data).slice(2),
      );
    }
    expect(Buffer.from(keccak256(new Uint8Array())).toString('hex')).toBe(
      'c5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470',
    );
  });

  test('the address of a key is that of ethers, EIP-55 checksummed', () => {
    for (const key of KEYS) {
      expect(evmSigner(key).address, key).toBe(new ethers.Wallet(key.startsWith('0x') ? key : `0x${key}`).address);
    }
    expect(checksumAddress('0x52908400098527886e0f7030069857d2e4169ee7')).toBe(
      '0x52908400098527886E0F7030069857D2E4169EE7',
    );
    expect(() => checksumAddress('0x1234')).toThrow('An address is 20 bytes in hex');
  });

  test('the personal_sign signature is byte for byte that of ethers and recovers to the address', async () => {
    for (const key of KEYS) {
      const signer = evmSigner(key);
      const wallet = new ethers.Wallet(key.startsWith('0x') ? key : `0x${key}`);
      for (const message of MESSAGES) {
        const signature = signer.signMessage(message);
        const bytes = messageBytes(message);
        expect(signature, `${key} ${message}`).toBe(await wallet.signMessage(bytes));
        expect(ethers.utils.verifyMessage(bytes, signature)).toBe(signer.address);
      }
    }
  });

  test('a message given as bytes is signed as those bytes, as ethers does', async () => {
    const signer = evmSigner(KEYS[1]);
    const wallet = new ethers.Wallet(KEYS[1]);
    for (const bytes of [
      new Uint8Array(),
      Uint8Array.of(0, 1, 2, 255),
      Uint8Array.from(Buffer.from('Hello', 'utf8')),
    ]) {
      expect(messageBytes(bytes)).toBe(bytes);
      const signature = signer.signMessage(bytes);
      expect(signature, Buffer.from(bytes).toString('hex')).toBe(await wallet.signMessage(bytes));
      expect(ethers.utils.verifyMessage(bytes, signature)).toBe(signer.address);
    }
    // the same bytes as text in 0x-hex give the same signature
    expect(signer.signMessage(Uint8Array.from(Buffer.from('Hello', 'utf8')))).toBe(signer.signMessage('0x48656c6c6f'));
  });

  test('every signature has a low s, and v takes both values', async () => {
    const vs = new Set<number>();
    const signer = evmSigner(KEYS[1]);
    const wallet = new ethers.Wallet(KEYS[1]);
    for (let i = 0; i < 24; i++) {
      const message = `challenge ${i}`;
      const signature = signer.signMessage(message);
      expect(signature).toBe(await wallet.signMessage(message));
      const { v, s } = ethers.utils.splitSignature(signature);
      expect(BigInt(s) <= BigInt('0x7fffffffffffffffffffffffffffffff5d576e7357a4501ddfe92f46681b20a0')).toBe(true);
      vs.add(v);
    }
    expect([...vs].sort()).toEqual([27, 28]);
  });

  test('a fresh random key signs as ethers does', async () => {
    const key = randomPrivateKey();
    expect(key).toMatch(/^0x[0-9a-f]{64}$/);
    expect(randomPrivateKey()).not.toBe(key);
    const wallet = new ethers.Wallet(key);
    expect(evmSigner(key).address).toBe(wallet.address);
    expect(evmSigner(key).signMessage('fresh')).toBe(await wallet.signMessage('fresh'));
  });

  test('the issued challenge is signed only when the page asks for exactly it, from the API, for the signer', () => {
    const signer = evmSigner(KEYS[1]);
    const other = evmSigner(KEYS[2]).address;
    const apiUrl = 'https://dev.api.dfx.swiss';
    const challengeUrl = `${apiUrl}${CHALLENGE_PATH}?address=${signer.address}`;
    const issued: IssuedChallenge = {
      apiUrl: `${apiUrl}/`,
      challengeUrl,
      finalUrl: challengeUrl,
      status: 200,
      challenge: 'Sign this challenge: 7d8a0a5f',
    };
    // a challenge asked and answered directly at another address
    const at = (url: string): IssuedChallenge => ({ ...issued, challengeUrl: url, finalUrl: url });
    const asked: SignRequest = { message: issued.challenge, address: signer.address };

    // exactly the issued challenge: signed, also when the page sends it as 0x-hex or names the account in lower case
    expect(challengeMismatch(signer.address, issued, asked)).toBeUndefined();
    expect(signIssuedChallenge(signer, issued, asked)).toBe(signer.signMessage(issued.challenge));
    const hexMessage = `0x${Buffer.from(issued.challenge, 'utf8').toString('hex')}`;
    expect(signIssuedChallenge(signer, issued, { message: hexMessage, address: signer.address.toLowerCase() })).toBe(
      signer.signMessage(issued.challenge),
    );

    // every difference: no signature, and the reason names it
    const refusals: [IssuedChallenge, SignRequest, string][] = [
      [{ ...issued, status: 302 }, asked, 'answered 302, not 200'],
      [{ ...issued, status: 500 }, asked, 'answered 500, not 200'],
      [
        { ...issued, finalUrl: `https://evil.example${CHALLENGE_PATH}?address=${signer.address}` },
        asked,
        `through a redirect to https://evil.example${CHALLENGE_PATH}`,
      ],
      [
        { ...issued, finalUrl: `${apiUrl}${CHALLENGE_PATH}?address=${other}` },
        asked,
        `through a redirect to ${apiUrl}${CHALLENGE_PATH}?address=${other}`,
      ],
      [at(`https://evil.example${CHALLENGE_PATH}?address=${signer.address}`), asked, 'not from the API'],
      [at(`${apiUrl}/v1/auth/other?address=${signer.address}`), asked, `not from ${CHALLENGE_PATH}`],
      [at(`${apiUrl}${CHALLENGE_PATH}?address=${other}`), asked, `issued for ${other}`],
      [at(`${apiUrl}${CHALLENGE_PATH}`), asked, 'issued for null'],
      [issued, { ...asked, address: other }, `the account ${other}`],
      [issued, { ...asked, message: 'a message the page chose' }, 'another message'],
      [issued, { ...asked, message: `${issued.challenge} ` }, 'another message'],
    ];
    for (const [challenge, request, reason] of refusals) {
      expect(challengeMismatch(signer.address, challenge, request), reason).toContain(reason);
      expect(() => signIssuedChallenge(signer, challenge, request), reason).toThrow(`No signature: `);
    }
  });

  test('issuedChallengeOf names the first address asked and the address that actually answered', () => {
    const apiUrl = 'https://dev.api.dfx.swiss/';
    const asked = `https://dev.api.dfx.swiss${CHALLENGE_PATH}?address=0xabc`;
    const elsewhere = `https://dev.api.dfx.swiss${CHALLENGE_PATH}?address=0xdef`;
    const request = (url: string, redirectedFrom: ChallengeRequest | null = null): ChallengeRequest => ({
      url: () => url,
      redirectedFrom: () => redirectedFrom,
    });
    const answer = (
      url: string,
      status: number,
      headers: Record<string, string>,
      of: ChallengeRequest,
    ): ChallengeAnswer => ({ url: () => url, status: () => status, headers: () => headers, request: () => of });

    // a direct 200: asked and answered at the same address
    expect(issuedChallengeOf(apiUrl, answer(asked, 200, {}, request(asked)), 'c')).toEqual({
      apiUrl,
      challengeUrl: asked,
      finalUrl: asked,
      status: 200,
      challenge: 'c',
    });
    // the guard followed a redirect: the browser sees the first address, the header names the final one
    const guarded = issuedChallengeOf(
      apiUrl,
      answer(asked, 200, { [GUARD_FINAL_URL_HEADER]: elsewhere }, request(asked)),
      'c',
    );
    expect(guarded).toMatchObject({ challengeUrl: asked, finalUrl: elsewhere });
    expect(challengeMismatch('0xabc', guarded, { message: 'c', address: '0xabc' })).toContain('through a redirect');
    // the browser followed two redirects itself: the chain leads back to the first address
    const chain = request(elsewhere, request(`${asked}&hop=1`, request(asked)));
    expect(issuedChallengeOf(apiUrl, answer(elsewhere, 200, {}, chain), 'c')).toMatchObject({
      challengeUrl: asked,
      finalUrl: elsewhere,
    });
    // the redirect itself: its status refuses it
    expect(issuedChallengeOf(apiUrl, answer(asked, 302, {}, request(asked)), 'c').status).toBe(302);
  });

  test('a malformed key is refused', () => {
    expect(() => evmSigner('0x1234')).toThrow('A private key is 32 bytes in hex');
    expect(() => evmSigner(`0x${'0'.repeat(64)}`)).toThrow('outside the group order');
    expect(() => evmSigner('0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141')).toThrow(
      'outside the group order',
    );
  });
});
