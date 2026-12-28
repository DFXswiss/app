/**
 * The security boundary of the password wallet, through the real code path: this app's wallet client with the real
 * `@dfx.swiss/wallet` and `@dfx.swiss/core` (Argon2id, AES-GCM, the envelope, the HTTP client), and an in-memory
 * wallet-api behind `fetch` that records every request. Nothing of the password wallet is mocked except the memory-hard
 * work of Argon2id itself: one test derives with the real function at the package's own cost (64 MiB, 3 passes), the
 * others with a fast stand-in of the same shape (deterministic, bound to the password and the salt). The real function
 * runs in a worker thread, outside Jest's sandbox: Jest evaluates every module inside a `vm` context, where each lookup
 * of a global such as `Math` goes through the context's global object, and the package's Argon2id looks up `Math.imul`
 * about a hundred million times per derivation. In the sandbox one derivation took 16 s instead of 1.5 s, and the three
 * of this test 147-156 s under the load of the full CI run, beyond its timeout (issue #1867). The tests prove
 * that wallet-api never receives the personal password, the recovery words, the seed or an extended private key: not
 * when the wallet is set up, unlocked, opened from this device or its password changed, and not when an unlock fails.
 */
import { webcrypto } from 'crypto';
import { dirname } from 'path';
import { TextDecoder, TextEncoder } from 'util';
import { Worker } from 'worker_threads';
import type { OpenPasskey } from '../components/home/wallet/passkey-session';

// The package's Argon2id (`argon2idAsync` of the @noble/hashes the wallet package itself loads, which may be a copy of
// its own below its folder): the real one while `realArgon2id` is set, otherwise SHA-256 of password, a separator and
// salt (32 bytes, as the real one gives with dkLen 32). Registered before the client is loaded (below). `realRuns`
// records the options of every derivation the real function ran.
const mockKdf = {
  realArgon2id: false,
  calls: 0,
  realRuns: [] as Record<string, unknown>[],
};
const walletDir = dirname(require.resolve('@dfx.swiss/wallet/package.json'));
const walletArgon2 = require.resolve('@noble/hashes/argon2', { paths: [walletDir] });
const walletSha2 = require.resolve('@noble/hashes/sha2', { paths: [walletDir] });

// The worker's script: Node itself loads the same file of the package's Argon2id (no Jest sandbox, no transform) and
// derives once. Every option the package passes is a number, so all of them reach the worker as they are.
const ARGON2ID_WORKER = `
const { parentPort, workerData } = require('worker_threads');
const { file, password, salt, options } = workerData;
require(file)
  .argon2idAsync(password, salt, options)
  .then((key) => parentPort.postMessage({ key }), (error) => parentPort.postMessage({ error: String(error) }));
`;

/** The package's real `argon2idAsync`, run in a worker thread outside Jest's sandbox (see the head of this file). */
function argon2idOutsideSandbox(
  password: Uint8Array,
  salt: Uint8Array,
  options: Record<string, unknown>,
): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(ARGON2ID_WORKER, {
      eval: true,
      workerData: { file: walletArgon2, password: Uint8Array.from(password), salt: Uint8Array.from(salt), options },
    });
    worker.once('message', (answer: { key?: Uint8Array; error?: string }) => {
      if (answer.key) resolve(Uint8Array.from(answer.key));
      else reject(new Error(`Argon2id worker: ${answer.error}`));
    });
    worker.once('error', reject);
    worker.once('exit', (code) => reject(new Error(`Argon2id worker ended with ${code} before it answered`)));
  });
}

jest.doMock(walletArgon2, () => {
  const actual = jest.requireActual(walletArgon2);
  const { sha256 } = jest.requireActual(walletSha2);
  return {
    ...actual,
    argon2idAsync: async (password: Uint8Array, salt: Uint8Array, options: Record<string, unknown>) => {
      mockKdf.calls += 1;
      if (mockKdf.realArgon2id) {
        mockKdf.realRuns.push({ ...options });
        return argon2idOutsideSandbox(password, salt, options);
      }
      const joined = new Uint8Array(password.length + 1 + salt.length);
      joined.set(password, 0);
      joined.set(salt, password.length + 1);
      return sha256(joined);
    },
  };
});

// The real envelope needs WebCrypto (non-extractable AES-GCM keys) and the text codecs, which jsdom leaves out.
Object.defineProperty(globalThis, 'crypto', { value: webcrypto, configurable: true });
Object.assign(globalThis, { TextEncoder, TextDecoder });
// jsdom has no structuredClone, which the package's in-memory device store (the store of a browser without IndexedDB,
// as here) uses for its copies. Browsers clone a CryptoKey; here the entry is kept as it is.
if (typeof globalThis.structuredClone !== 'function') {
  Object.defineProperty(globalThis, 'structuredClone', { value: <T>(value: T): T => value, configurable: true });
}

const ACCOUNT = '00000000-0000-4000-8000-0000000000b7';
const TOKEN = 'wallet-session-token';
const PASSWORD = 'Ünïcode pässword 42';
const NEW_PASSWORD = 'another long password 7';
const CREDENTIAL_ID = 'AQIDBAUGBwg';

interface Recorded {
  method: string;
  url: string;
  headers: Record<string, string>;
  body: string;
}

function base64Url(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** Every encoding of `text` a careless client could send: as is, NFKC and NFKD, and its UTF-8 in hex and base64. */
function encodings(text: string): string[] {
  const forms = new Set([text, text.normalize('NFKC'), text.normalize('NFKD')]);
  const out: string[] = [];
  for (const form of forms) {
    const bytes = new TextEncoder().encode(form);
    out.push(form, Buffer.from(bytes).toString('hex'), Buffer.from(bytes).toString('base64'), base64Url(bytes));
    out.push(JSON.stringify(form).slice(1, -1));
  }
  return out;
}

/** The plaintext secrets of one wallet that must never reach wallet-api. */
interface Secrets {
  passwords: string[];
  mnemonic?: string;
  seedHex?: string;
}

const EXTENDED_PRIVATE_KEY = /[xtuvyzXTUVYZ]prv[1-9A-HJ-NP-Za-km-z]{100,}/;

/** The places in the recorded traffic where one of the secrets shows; empty when there is none. */
function leaks(requests: Recorded[], secrets: Secrets): string[] {
  const needles: string[] = [];
  for (const password of secrets.passwords) needles.push(...encodings(password));
  if (secrets.mnemonic) {
    const words = secrets.mnemonic.split(' ');
    needles.push(...encodings(secrets.mnemonic));
    // Any two words in a row, in the order of the phrase, as a client would write part of it.
    for (let i = 0; i + 1 < words.length; i += 1) needles.push(`${words[i]} ${words[i + 1]}`);
  }
  if (secrets.seedHex) needles.push(secrets.seedHex, Buffer.from(secrets.seedHex, 'hex').toString('base64'));
  const found: string[] = [];
  requests.forEach((request, index) => {
    const text = `${request.method} ${request.url}\n${JSON.stringify(request.headers)}\n${request.body}`;
    for (const needle of needles) if (needle && text.includes(needle)) found.push(`request ${index}: ${needle}`);
    if (EXTENDED_PRIVATE_KEY.test(text)) found.push(`request ${index}: extended private key`);
  });
  return found;
}

/** wallet-api as far as the password wallet uses it, in memory, with every request recorded. */
class FakeWalletApi {
  readonly requests: Recorded[] = [];
  seed: Record<string, unknown> | null = null;
  addresses: { chain: string; address: string }[] = [];

  async fetch(input: unknown, init: { method?: string; headers?: Record<string, string>; body?: unknown } = {}) {
    const url = String(input);
    const method = init.method ?? 'GET';
    // Only text bodies can be searched: a body of bytes, a Blob or FormData fails the test instead of passing unseen.
    if (init.body !== undefined && init.body !== null && typeof init.body !== 'string') {
      throw new Error(`FakeWalletApi: a request body that is not text (${method} ${url})`);
    }
    const body = typeof init.body === 'string' ? init.body : '';
    this.requests.push({ method, url, headers: { ...(init.headers ?? {}) }, body });
    const route = `${method} ${new URL(url, 'http://localhost').pathname.replace(/^.*\/v1\//, '')}`;
    const json = body ? JSON.parse(body) : undefined;
    const reply = (status: number, value: unknown) =>
      ({
        ok: status < 400,
        status,
        statusText: String(status),
        json: async () => value,
        text: async () => JSON.stringify(value),
        headers: new Map(),
      }) as unknown as Response;

    if (route !== 'GET wallet/config' && init.headers?.Authorization !== `Bearer ${TOKEN}`) {
      return reply(401, { statusCode: 401, message: 'Unauthorized' });
    }
    switch (route) {
      case 'GET wallet/config':
        return reply(200, {
          networks: {
            Bitcoin: true,
            BitcoinMutinynet: true,
            BitcoinTestnet4: true,
            BitcoinRegtest: true,
            Spark: true,
            Lightning: true,
            Ethereum: true,
            Waystone: true,
          },
          families: { bitcoin: true, evm: false, spark: false },
        });
      case 'GET wallet/addresses':
        return reply(200, this.addresses);
      case 'PUT wallet/addresses':
        this.addresses.push({ chain: json.chain, address: json.address });
        return reply(200, { chain: json.chain, address: json.address });
      case 'GET wallet/seed':
        return reply(200, { seedProtection: 'password', walletSeed: this.seed });
      case 'POST wallet/seed': {
        if (this.seed) return reply(409, { statusCode: 409, message: 'exists', code: 'WalletSeedExists' });
        const createdAt = '2026-12-08T10:00:00.000Z';
        this.seed = {
          id: json.id,
          createdAt,
          updatedAt: createdAt,
          payload: json.payload,
          slots: json.slots.map((slot: Record<string, unknown>) => ({ ...slot, credentialId: null, createdAt })),
        };
        return reply(201, this.seed);
      }
      // The password change re-wraps every secret with a passphrase slot: this account has no imported seed.
      case 'GET wallet/imported-seeds':
        return reply(200, { items: [] });
      // Wallet management is off, as in staging and production.
      case 'GET wallet/wallets':
        return reply(403, { statusCode: 403, message: 'off', code: 'WalletFeatureDisabled' });
      case 'POST wallet/seed/password/begin':
        return reply(200, {
          challengeId: 'challenge-1',
          challenge: base64Url(new Uint8Array(32).fill(7)),
          rpId: 'localhost',
          allowCredentials: [{ id: CREDENTIAL_ID, type: 'public-key' }],
        });
      case 'POST wallet/seed/password': {
        const seed = this.seed as { id: string; slots: Record<string, unknown>[] };
        const next = (json.slots as { secretId: string; slot: Record<string, unknown> }[]).find(
          (entry) => entry.secretId === seed.id,
        );
        const createdAt = '2026-12-08T11:00:00.000Z';
        if (next) seed.slots = [{ ...next.slot, credentialId: null, createdAt }];
        // wallet-api answers with the stored slots (PasswordChangeResultDto).
        return reply(200, {
          slots: (json.slots as { secretId: string; slot: Record<string, unknown> }[]).map(({ secretId, slot }) => ({
            secretId,
            slot: { ...slot, credentialId: null, createdAt },
          })),
        });
      }
      default:
        return reply(404, { statusCode: 404, message: `no route ${route}` });
    }
  }
}

// The modules load after the globals above exist: the package reads WebCrypto when it runs.
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { createWalletClient, PASSWORD_DEVICE_UNLOCK_DAYS } = require('../components/home/wallet/wallet-client');
// eslint-disable-next-line @typescript-eslint/no-var-requires
const wallet = require('@dfx.swiss/wallet');

// The BIP-39 seed of the words, so the leak check also looks for it; a missing module fails the test.
function seedHexOf(mnemonic: string): string {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { mnemonicToSeedSync } = require('@scure/bip39');
  const seed = Buffer.from(mnemonicToSeedSync(mnemonic)).toString('hex');
  expect(seed).toMatch(/^[0-9a-f]{128}$/);
  return seed;
}

describe('password wallet: wallet-api never receives the password, the words or the seed', () => {
  let api: FakeWalletApi;
  const session = (): OpenPasskey => ({ token: TOKEN, accountId: ACCOUNT, bitcoinNetwork: 'regtest' });

  beforeEach(() => {
    mockKdf.realArgon2id = false;
    mockKdf.calls = 0;
    mockKdf.realRuns = [];
    api = new FakeWalletApi();
    Object.defineProperty(globalThis, 'fetch', {
      value: (input: unknown, init?: Record<string, unknown>) => api.fetch(input, init as never),
      configurable: true,
      writable: true,
    });
  });

  it('stays unlocked on this device for the longest time the package allows', () => {
    expect(PASSWORD_DEVICE_UNLOCK_DAYS).toBe(wallet.DEVICE_UNLOCK_MAX_DAYS);
  });

  it('sets up, unlocks and reopens from this device without any plaintext secret on the wire', async () => {
    // This test derives with the real memory-hard Argon2id.
    mockKdf.realArgon2id = true;
    const client = createWalletClient();
    await expect(client.seedState(session())).resolves.toEqual({ seedProtection: 'password', walletSeed: null });

    const created: OpenPasskey = await client.createPasswordWallet(session(), PASSWORD, true);
    const mnemonic: string = (created.keys as unknown as { mnemonic(): string }).mnemonic();
    expect(mnemonic.split(' ')).toHaveLength(12);
    const secrets: Secrets = { passwords: [PASSWORD], mnemonic, seedHex: seedHexOf(mnemonic) };

    // What wallet-api stores is the envelope only: the payload and one passphrase slot with its KDF parameters.
    const stored = api.requests.find((request) => request.method === 'POST' && request.url.endsWith('/wallet/seed'));
    const storedBody = JSON.parse(stored?.body ?? '{}');
    expect(Object.keys(storedBody).sort()).toEqual(['id', 'payload', 'slots']);
    expect(storedBody.slots).toHaveLength(1);
    expect(storedBody.slots[0]).toMatchObject({
      kind: 'passphrase',
      kdf: expect.objectContaining({ name: 'argon2id', version: 19, memoryKiB: 65536, iterations: 3, parallelism: 1 }),
    });
    // Only public addresses of that seed were registered.
    expect(api.addresses.length).toBeGreaterThan(0);
    expect(api.addresses[0].address).toMatch(/^bcrt1q/);

    created.keys?.wipe();
    created.password?.lock();

    const unlocked: OpenPasskey = await client.unlockWithPassword(session(), PASSWORD, true);
    expect((unlocked.keys as unknown as { mnemonic(): string }).mnemonic()).toBe(mnemonic);
    unlocked.keys?.wipe();
    unlocked.password?.lock();

    // After the passkey sign-in, the data key kept on this device opens the wallet without the password.
    const before = api.requests.length;
    const fromDevice: OpenPasskey | undefined = await client.unlockFromDevice(session());
    expect((fromDevice?.keys as unknown as { mnemonic(): string }).mnemonic()).toBe(mnemonic);
    expect(api.requests.slice(before).every((request) => request.method !== 'POST')).toBe(true);
    await expect(client.deviceUnlockUntil(fromDevice as OpenPasskey)).resolves.toBeInstanceOf(Date);

    // The recovery words of a password wallet open with the password on this device; wallet-api only gives the
    // ciphertext again.
    const wordsFrom = api.requests.length;
    await expect(client.passwordWords(session(), PASSWORD)).resolves.toEqual(mnemonic.split(' '));
    expect(api.requests.slice(wordsFrom).map((request) => request.method)).toEqual(['GET']);

    expect(api.requests.length).toBeGreaterThan(5);
    expect(leaks(api.requests, secrets)).toEqual([]);
    // Set-up, unlock and the words each derived the password key with the package's real Argon2id, at the cost the slot
    // records (RFC 9106's 64 MiB, 3 passes, 1 lane).
    expect(mockKdf.calls).toBe(3);
    const productionCost = expect.objectContaining({ t: 3, m: 65536, p: 1, dkLen: 32 });
    expect(mockKdf.realRuns).toEqual([productionCost, productionCost, productionCost]);
  }, 60000);

  it('derives outside the sandbox exactly what the package derives inside it', async () => {
    // A small cost, so the sandbox's own run stays quick: the worker gives the bytes of the very function the package
    // loads, and a wrong password or salt gives other bytes.
    const options = { t: 2, m: 256, p: 1, dkLen: 32, version: 0x13 };
    const password = new TextEncoder().encode(PASSWORD);
    const salt = new Uint8Array(16).fill(9);
    const inside: Uint8Array = await jest.requireActual(walletArgon2).argon2idAsync(password, salt, options);
    const outside = await argon2idOutsideSandbox(password, salt, options);
    expect(Buffer.from(outside).toString('hex')).toBe(Buffer.from(inside).toString('hex'));
    const otherSalt = await argon2idOutsideSandbox(password, new Uint8Array(16).fill(8), options);
    expect(Buffer.from(otherSalt).toString('hex')).not.toBe(Buffer.from(inside).toString('hex'));
    const otherPassword = await argon2idOutsideSandbox(new TextEncoder().encode(NEW_PASSWORD), salt, options);
    expect(Buffer.from(otherPassword).toString('hex')).not.toBe(Buffer.from(inside).toString('hex'));
    await expect(argon2idOutsideSandbox(password, salt, { ...options, t: 0 })).rejects.toThrow('Argon2id worker');
  });

  it('sends nothing but reads when the password is wrong, and nothing that names the password', async () => {
    const client = createWalletClient();
    const created: OpenPasskey = await client.createPasswordWallet(session(), PASSWORD, false);
    const mnemonic: string = (created.keys as unknown as { mnemonic(): string }).mnemonic();
    created.keys?.wipe();
    created.password?.lock();

    const before = api.requests.length;
    const wrong = 'not the password 0';
    await expect(client.unlockWithPassword(session(), wrong, true)).rejects.toMatchObject({
      code: 'encrypted-secret-unreadable',
      reason: 'slot-auth-failed',
    });
    const attempt = api.requests.slice(before);
    expect(attempt.map((request) => request.method)).toEqual(['GET']);
    expect(leaks(api.requests, { passwords: [PASSWORD, wrong], mnemonic })).toEqual([]);

    // Without the tick nothing stays on this device: the next sign-in asks for the password again.
    await expect(client.unlockFromDevice(session())).resolves.toBeUndefined();
    expect(mockKdf.calls).toBe(2);
  }, 30000);

  it('changes the password with the passkey step-up and sends neither the old nor the new one', async () => {
    // The platform authenticator of the step-up: the package reads navigator.credentials when the client is built.
    const encoder = new TextEncoder();
    // The bytes of CREDENTIAL_ID, made in the test's own realm (a Node Buffer's ArrayBuffer is not one of jsdom's).
    const rawId = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]);
    Object.defineProperty(navigator, 'credentials', {
      configurable: true,
      value: {
        // The package takes navigator.credentials only with both functions; this test only signs the step-up.
        create: async () => null,
        get: jest.fn(async () => ({
          id: CREDENTIAL_ID,
          rawId: rawId.buffer,
          type: 'public-key',
          authenticatorAttachment: 'platform',
          response: {
            clientDataJSON: encoder.encode(JSON.stringify({ type: 'webauthn.get' })).buffer,
            authenticatorData: new Uint8Array(37).buffer,
            signature: new Uint8Array(64).buffer,
            userHandle: null,
          },
          getClientExtensionResults: () => ({}),
        })),
      },
    });

    const client = createWalletClient();
    const created: OpenPasskey = await client.createPasswordWallet(session(), PASSWORD, true);
    const mnemonic: string = (created.keys as unknown as { mnemonic(): string }).mnemonic();

    await client.changePassword(created, PASSWORD, NEW_PASSWORD);
    const change = api.requests.find((request) => request.url.endsWith('/wallet/seed/password'));
    expect(JSON.parse(change?.body ?? '{}')).toEqual(
      expect.objectContaining({ slots: [expect.objectContaining({ secretId: expect.any(String) })] }),
    );
    created.keys?.wipe();
    created.password?.lock();

    // The new password opens the wallet, the old one no longer does.
    const reopened: OpenPasskey = await client.unlockWithPassword(session(), NEW_PASSWORD, false);
    expect((reopened.keys as unknown as { mnemonic(): string }).mnemonic()).toBe(mnemonic);
    await expect(client.unlockWithPassword(session(), PASSWORD, false)).rejects.toMatchObject({
      reason: 'slot-auth-failed',
    });

    expect(
      leaks(api.requests, { passwords: [PASSWORD, NEW_PASSWORD], mnemonic, seedHex: seedHexOf(mnemonic) }),
    ).toEqual([]);
    expect(mockKdf.calls).toBeGreaterThan(0);
  }, 30000);

  it('would see a plaintext secret in any part of a request (check of the check)', () => {
    const mnemonic = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
    const request = (body: string, url = 'https://api.example/v1/wallet/seed'): Recorded => ({
      method: 'POST',
      url,
      headers: {},
      body,
    });
    const secrets: Secrets = { passwords: [PASSWORD], mnemonic, seedHex: 'ab'.repeat(64) };

    expect(leaks([request(JSON.stringify({ password: PASSWORD }))], secrets)).not.toEqual([]);
    expect(leaks([request(JSON.stringify({ p: PASSWORD.normalize('NFKD') }))], secrets)).not.toEqual([]);
    expect(leaks([request(Buffer.from(PASSWORD).toString('base64'))], secrets)).not.toEqual([]);
    expect(leaks([request('', `https://api.example/v1/wallet/seed?p=${PASSWORD}`)], secrets)).not.toEqual([]);
    expect(leaks([request(JSON.stringify({ words: mnemonic }))], secrets)).not.toEqual([]);
    expect(leaks([request(JSON.stringify({ part: 'abandon about' }))], secrets)).not.toEqual([]);
    expect(leaks([request(JSON.stringify({ seed: 'ab'.repeat(64) }))], secrets)).not.toEqual([]);
    expect(
      leaks([request(JSON.stringify({ key: `tprv8ZgxMBicQKsPd${'1'.repeat(95)}` }))], { passwords: [] }),
    ).not.toEqual([]);
    expect(leaks([request(JSON.stringify({ address: 'bcrt1qxyz' }))], secrets)).toEqual([]);
  });

  it('refuses a request body it could not search instead of recording it as empty (check of the recorder)', async () => {
    const url = 'https://api.example/v1/wallet/seed';
    const headers = { Authorization: `Bearer ${TOKEN}` };
    for (const body of [new TextEncoder().encode(PASSWORD), new Blob([PASSWORD]), new FormData()]) {
      await expect(api.fetch(url, { method: 'POST', headers, body })).rejects.toThrow('not text');
    }
    expect(api.requests).toEqual([]);
    await api.fetch(url, { method: 'GET', headers });
    expect(api.requests).toEqual([{ method: 'GET', url, headers, body: '' }]);
  });
});
