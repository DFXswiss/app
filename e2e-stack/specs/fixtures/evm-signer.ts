/**
 * An Ethereum key in the test process: its EIP-55 address and its `personal_sign` signature (EIP-191), the same bytes
 * ethers' `Wallet.signMessage` gives (deterministic k of RFC 6979, low s, v 27 or 28).
 *
 * For the specs of a real environment (dev, stg, prd), which may import no package but those of ALLOWED_PACKAGES in
 * test-environments.ts: keccak-256 and secp256k1 are written out here with BigInt and the HMAC of Node's `crypto`. It
 * reads and writes nothing, reaches no network and keeps no state; `evm-signer.unit.spec.ts` proves it against ethers.
 * It is no wallet for real funds: the arithmetic is not constant time.
 *
 * signIssuedChallenge signs for a spec only the company challenge the API of the run issued, for the signer's account,
 * in a 200 that came without any redirect, and refuses every other request before any signature exists. Besides crypto
 * it imports only the header name of guard-final-url.ts.
 */
import { createHmac, randomBytes } from 'crypto';
import { GUARD_FINAL_URL_HEADER } from './guard-final-url';

// ---------------------------------------------------------------------------------------------------------------------
// keccak-256 (the padding of Ethereum, 0x01, not that of SHA-3)
// ---------------------------------------------------------------------------------------------------------------------

const MASK_64 = (1n << 64n) - 1n;

const ROUND_CONSTANTS = [
  0x0000000000000001n,
  0x0000000000008082n,
  0x800000000000808an,
  0x8000000080008000n,
  0x000000000000808bn,
  0x0000000080000001n,
  0x8000000080008081n,
  0x8000000000008009n,
  0x000000000000008an,
  0x0000000000000088n,
  0x0000000080008009n,
  0x000000008000000an,
  0x000000008000808bn,
  0x800000000000008bn,
  0x8000000000008089n,
  0x8000000000008003n,
  0x8000000000008002n,
  0x8000000000000080n,
  0x000000000000800an,
  0x800000008000000an,
  0x8000000080008081n,
  0x8000000000008080n,
  0x0000000080000001n,
  0x8000000080008008n,
];

// The rotation of lane (x, y), at index x + 5 * y.
const ROTATIONS = [0, 1, 62, 28, 27, 36, 44, 6, 55, 20, 3, 10, 43, 25, 39, 41, 45, 15, 21, 8, 18, 2, 61, 56, 14].map(
  BigInt,
);

const RATE_BYTES = 136;

function rotate(lane: bigint, by: bigint): bigint {
  return by === 0n ? lane : ((lane << by) | (lane >> (64n - by))) & MASK_64;
}

function keccakF(state: bigint[]): void {
  const c = new Array<bigint>(5);
  const b = new Array<bigint>(25);
  for (const constant of ROUND_CONSTANTS) {
    for (let x = 0; x < 5; x++) c[x] = state[x] ^ state[x + 5] ^ state[x + 10] ^ state[x + 15] ^ state[x + 20];
    for (let x = 0; x < 5; x++) {
      const d = c[(x + 4) % 5] ^ rotate(c[(x + 1) % 5], 1n);
      for (let y = 0; y < 25; y += 5) state[x + y] ^= d;
    }
    for (let x = 0; x < 5; x++) {
      for (let y = 0; y < 5; y++) b[y + 5 * ((2 * x + 3 * y) % 5)] = rotate(state[x + 5 * y], ROTATIONS[x + 5 * y]);
    }
    for (let y = 0; y < 25; y += 5) {
      for (let x = 0; x < 5; x++) state[x + y] = b[x + y] ^ (~b[((x + 1) % 5) + y] & MASK_64 & b[((x + 2) % 5) + y]);
    }
    state[0] ^= constant;
  }
}

export function keccak256(data: Uint8Array): Uint8Array {
  const padded = new Uint8Array((Math.floor(data.length / RATE_BYTES) + 1) * RATE_BYTES);
  padded.set(data);
  padded[data.length] ^= 0x01;
  padded[padded.length - 1] ^= 0x80;
  const state = new Array<bigint>(25).fill(0n);
  for (let block = 0; block < padded.length; block += RATE_BYTES) {
    for (let lane = 0; lane < RATE_BYTES / 8; lane++) {
      let value = 0n;
      for (let i = 7; i >= 0; i--) value = (value << 8n) | BigInt(padded[block + lane * 8 + i]);
      state[lane] ^= value;
    }
    keccakF(state);
  }
  const out = new Uint8Array(32);
  for (let i = 0; i < 32; i++) out[i] = Number((state[i >> 3] >> BigInt(8 * (i & 7))) & 0xffn);
  return out;
}

// ---------------------------------------------------------------------------------------------------------------------
// secp256k1
// ---------------------------------------------------------------------------------------------------------------------

const P = 0xfffffffffffffffffffffffffffffffffffffffffffffffffffffffefffffc2fn;
const N = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;
const G: Point = {
  x: 0x79be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798n,
  y: 0x483ada7726a3c4655da4fbfc0e1108a8fd17b448a68554199c47d08ffb10d4b8n,
};

interface Point {
  x: bigint;
  y: bigint;
}

function mod(value: bigint, modulus: bigint): bigint {
  const rest = value % modulus;
  return rest < 0n ? rest + modulus : rest;
}

function modPow(base: bigint, exponent: bigint, modulus: bigint): bigint {
  let result = 1n;
  let factor = mod(base, modulus);
  for (let e = exponent; e > 0n; e >>= 1n) {
    if (e & 1n) result = (result * factor) % modulus;
    factor = (factor * factor) % modulus;
  }
  return result;
}

function inverse(value: bigint, modulus: bigint): bigint {
  return modPow(value, modulus - 2n, modulus);
}

/**
 * The sum of two points, the point itself doubled when both are equal. The point at infinity never occurs: multiply
 * adds only kG + G or doubles kG for 1 <= k < N - 1, and no point of secp256k1 has y = 0.
 */
function add(a: Point, b: Point): Point {
  const slope =
    a.x === b.x ? mod(3n * a.x * a.x * inverse(2n * a.y, P), P) : mod((b.y - a.y) * inverse(mod(b.x - a.x, P), P), P);
  const x = mod(slope * slope - a.x - b.x, P);
  return { x, y: mod(slope * (a.x - x) - a.y, P) };
}

/** scalar times point, double and add from the highest bit, for 1 <= scalar < N (both callers check or draw it so). */
function multiply(scalar: bigint, point: Point): Point {
  let result = point;
  for (const bit of scalar.toString(2).slice(1)) {
    result = add(result, result);
    if (bit === '1') result = add(result, point);
  }
  return result;
}

// ---------------------------------------------------------------------------------------------------------------------
// Bytes
// ---------------------------------------------------------------------------------------------------------------------

function toBytes(value: bigint): Uint8Array {
  return Uint8Array.from(Buffer.from(value.toString(16).padStart(64, '0'), 'hex'));
}

/** The number of a non-empty byte string, big-endian (every caller hands 32 bytes). */
function toBigInt(bytes: Uint8Array): bigint {
  return BigInt(`0x${Buffer.from(bytes).toString('hex')}`);
}

function hex(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('hex');
}

function concat(...parts: Uint8Array[]): Uint8Array {
  return Uint8Array.from(Buffer.concat(parts.map((part) => Buffer.from(part))));
}

/** The bytes a `personal_sign` request names: a 0x-prefixed hex string as its bytes, any other text as UTF-8. */
export function messageBytes(message: string | Uint8Array): Uint8Array {
  if (typeof message !== 'string') return message;
  if (/^0x([0-9a-fA-F]{2})*$/.test(message)) return Uint8Array.from(Buffer.from(message.slice(2), 'hex'));
  return Uint8Array.from(Buffer.from(message, 'utf8'));
}

// ---------------------------------------------------------------------------------------------------------------------
// The key
// ---------------------------------------------------------------------------------------------------------------------

/** The EIP-55 form of a 20-byte address. */
export function checksumAddress(address: string): string {
  const lower = address.toLowerCase().replace(/^0x/, '');
  if (!/^[0-9a-f]{40}$/.test(lower)) throw new Error('An address is 20 bytes in hex');
  const hash = hex(keccak256(Uint8Array.from(Buffer.from(lower, 'ascii'))));
  let out = '0x';
  for (let i = 0; i < 40; i++)
    out += parseInt(hash.charAt(i), 16) >= 8 ? lower.charAt(i).toUpperCase() : lower.charAt(i);
  return out;
}

function hmac(key: Uint8Array, ...data: Uint8Array[]): Uint8Array {
  const mac = createHmac('sha256', Buffer.from(key));
  for (const part of data) mac.update(Buffer.from(part));
  return Uint8Array.from(mac.digest());
}

/**
 * The deterministic nonce of RFC 6979 (HMAC-SHA256) for a 32-byte digest, as ethers (elliptic) takes it: its first
 * candidate. RFC 6979 draws again when that candidate lies outside [1, N) or gives r or s zero; each has a chance below
 * 2^-127 per signature, so this signer of a test does not carry the branches. In that case its signature would be
 * wrong and the API would refuse the sign-in; nothing else follows.
 */
function nonce(secret: bigint, digest: Uint8Array): bigint {
  const x = toBytes(secret);
  const h = toBytes(mod(toBigInt(digest), N));
  let v: Uint8Array = new Uint8Array(32).fill(1);
  let k: Uint8Array = new Uint8Array(32);
  k = hmac(k, v, Uint8Array.of(0), x, h);
  v = hmac(k, v);
  k = hmac(k, v, Uint8Array.of(1), x, h);
  v = hmac(k, v);
  return toBigInt(hmac(k, v));
}

function signDigest(secret: bigint, digest: Uint8Array): string {
  const k = nonce(secret, digest);
  const point = multiply(k, G);
  const r = mod(point.x, N);
  let s = mod(inverse(k, N) * (toBigInt(digest) + r * secret), N);
  // v names the parity of the point's y (the bit for x >= N, a chance below 2^-127, does not enter v)
  let parity = Number(point.y & 1n);
  // low s (EIP-2): the other s of the same signature, with the other parity of the point
  if (s > N >> 1n) {
    s = N - s;
    parity ^= 1;
  }
  return `0x${hex(toBytes(r))}${hex(toBytes(s))}${(27 + parity).toString(16)}`;
}

export interface EvmSigner {
  /** The address of the key, EIP-55 checksummed, as the app's wallet hook hands it to the API. */
  address: string;
  /** The `personal_sign` signature (EIP-191) of the message, 0x-prefixed r, s and v. */
  signMessage(message: string | Uint8Array): string;
}

/** The signer of a private key given as 64 hex digits, with or without 0x. */
export function evmSigner(privateKey: string): EvmSigner {
  if (!/^(0x)?[0-9a-fA-F]{64}$/.test(privateKey.trim())) throw new Error('A private key is 32 bytes in hex');
  const secret = BigInt(`0x${privateKey.trim().replace(/^0x/, '')}`);
  if (secret <= 0n || secret >= N) throw new Error('The private key is outside the group order of secp256k1');
  const publicKey = multiply(secret, G);
  const address = checksumAddress(hex(keccak256(concat(toBytes(publicKey.x), toBytes(publicKey.y)))).slice(-40));
  return {
    address,
    signMessage: (message) => {
      const bytes = messageBytes(message);
      const prefix = Uint8Array.from(Buffer.from(`\x19Ethereum Signed Message:\n${bytes.length}`, 'utf8'));
      return signDigest(secret, keccak256(concat(prefix, bytes)));
    },
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// The company challenge
// ---------------------------------------------------------------------------------------------------------------------

/** The path of the company challenge of the DFX API (AuthController.getChallenge of DFXswiss/backend). */
export const CHALLENGE_PATH = '/v1/auth/challenge';

/**
 * The challenge the API issued: the API the run tests, the address the page asked, whether any redirect took part, the
 * address and status of the answer that carried the challenge, and its text.
 */
export interface IssuedChallenge {
  /** The API of the run (runEnvironment().apiUrl). */
  apiUrl: string;
  /** The address the page asked for the challenge (the first request, before any redirect). */
  challengeUrl: string;
  /**
   * Whether the answer went through at least one redirect, whoever followed it, also one that returned to challengeUrl.
   */
  redirected: boolean;
  /** The address that actually answered: challengeUrl itself, unless the request was redirected. */
  finalUrl: string;
  /** The HTTP status of the answer the challenge was read from. */
  status: number;
  /** The `challenge` of that answer. */
  challenge: string;
}

/** The part of a Playwright request that issuedChallengeOf reads. */
export interface ChallengeRequest {
  url(): string;
  redirectedFrom(): ChallengeRequest | null;
}

/** The part of a Playwright response that issuedChallengeOf reads. */
export interface ChallengeAnswer {
  url(): string;
  status(): number;
  headers(): Record<string, string>;
  request(): ChallengeRequest;
}

/**
 * The IssuedChallenge of the answer the page received: challengeUrl is the address of the first request of its
 * redirect chain, finalUrl the address that answered. Two records of a redirect count, each on its own, and neither can
 * hide the other:
 * - the browser's own: the request of the answer was redirected from another one (redirectedFrom), what a run without
 *   the guard (ci) shows when the browser followed a redirect itself, whatever header the answer carries;
 * - the guard's: GUARD_FINAL_URL_HEADER, which the guard of a real environment sets whenever it followed at least one
 *   redirect and handed the browser the final answer under the first address, also after a round trip to it.
 */
export function issuedChallengeOf(apiUrl: string, answer: ChallengeAnswer, challenge: string): IssuedChallenge {
  let first = answer.request();
  for (let before = first.redirectedFrom(); before !== null; before = before.redirectedFrom()) first = before;
  const browserRedirected = first !== answer.request();
  const guardFinalUrl = answer.headers()[GUARD_FINAL_URL_HEADER];
  return {
    apiUrl,
    challengeUrl: first.url(),
    redirected: browserRedirected || guardFinalUrl !== undefined,
    finalUrl: browserRedirected ? answer.url() : (guardFinalUrl ?? answer.url()),
    status: answer.status(),
    challenge,
  };
}

/** What the page asks the wallet to sign: the message and the account of its personal_sign request. */
export interface SignRequest {
  message: string;
  address: string;
}

/** Why the request may not be signed, or undefined when it asks for exactly the challenge the API issued. */
export function challengeMismatch(
  signerAddress: string,
  issued: IssuedChallenge,
  request: SignRequest,
): string | undefined {
  if (issued.status !== 200) return `the challenge answered ${issued.status}, not 200`;
  if (issued.redirected) {
    const how = `through a redirect (final address ${issued.finalUrl})`;
    return `the challenge was answered ${how}, not directly by ${issued.challengeUrl}`;
  }
  if (issued.finalUrl !== issued.challengeUrl)
    return `the challenge was answered by ${issued.finalUrl}, not by ${issued.challengeUrl}`;
  const from = new URL(issued.challengeUrl);
  const api = new URL(issued.apiUrl).origin;
  if (from.origin !== api) return `the challenge came from ${from.origin}, not from the API ${api}`;
  if (from.pathname !== CHALLENGE_PATH) return `the challenge came from ${from.pathname}, not from ${CHALLENGE_PATH}`;
  const challenged = from.searchParams.get('address');
  if (challenged !== signerAddress) return `the challenge was issued for ${challenged}, not for ${signerAddress}`;
  if (request.address.toLowerCase() !== signerAddress.toLowerCase())
    return `the page asks for the account ${request.address}, not for ${signerAddress}`;
  if (!Buffer.from(messageBytes(request.message)).equals(Buffer.from(issued.challenge, 'utf8')))
    return 'the page asks to sign another message than the challenge the API issued';
  return undefined;
}

/**
 * The signature of the challenge the API issued, given only when the page asks for exactly that challenge, from the
 * API the run tests, for the signer's account. Every other request gets no signature: the key signs nothing the page
 * chose.
 */
export function signIssuedChallenge(signer: EvmSigner, issued: IssuedChallenge, request: SignRequest): string {
  const mismatch = challengeMismatch(signer.address, issued, request);
  if (mismatch !== undefined) throw new Error(`No signature: ${mismatch}`);
  return signer.signMessage(request.message);
}

/** A fresh private key from 32 random bytes, folded into [1, N) (the bias is below 2^-127). */
export function randomPrivateKey(): string {
  return `0x${hex(toBytes(mod(toBigInt(Uint8Array.from(randomBytes(32))), N - 1n) + 1n))}`;
}
