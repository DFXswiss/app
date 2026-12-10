// The open passkey wallet across a page reload (passkey-reload.ts): what this browser keeps, what it never keeps, and
// when the kept session opens again. WebCrypto is Node's own (real AES-GCM, real non-extractable keys); the device store
// is an in-memory store with the shape of the package's KeyValueStore; wallet-api answers through `mockCredentials`.
import { webcrypto } from 'crypto';
import { TextDecoder, TextEncoder } from 'util';

Object.defineProperty(globalThis, 'crypto', { value: webcrypto, configurable: true });
Object.assign(globalThis, { TextEncoder, TextDecoder });

const mockStoreData = new Map<string, unknown>();
const mockStore = { get: jest.fn(), set: jest.fn(), delete: jest.fn() };

// The app's Jest setup resets mock implementations before every test; each test starts with a working store.
function resetStore(): void {
  mockStore.get.mockImplementation(async (namespace: string, key: string) => mockStoreData.get(`${namespace}/${key}`));
  mockStore.set.mockImplementation(async (namespace: string, key: string, value: unknown) => {
    mockStoreData.set(`${namespace}/${key}`, value);
  });
  mockStore.delete.mockImplementation(async (namespace: string, key: string) => {
    mockStoreData.delete(`${namespace}/${key}`);
  });
}
const mockCredentials = jest.fn();
const mockKeysFromWords = jest.fn();
let mockClientFails = false;

jest.mock('../components/home/wallet/wallet-client', () => ({
  createWalletClient: () => {
    if (mockClientFails) throw new Error('client');
    return {
      bitcoinNetwork: 'regtest',
      reloadStore: () => mockStore,
      keysFromWords: (words: string) => mockKeysFromWords(words),
      credentials: (session: unknown) => mockCredentials(session),
    };
  },
}));

import {
  RELOAD_ENTRY,
  RELOAD_MAX_MS,
  RELOAD_NAMESPACE,
  forgetOpenPasskey,
  installReloadPersistence,
  keepOpenPasskey,
  restoreOpenPasskey,
  tokenExpiry,
} from '../components/home/wallet/passkey-reload';
import { setOpenPasskey, updateOpenPasskey, type OpenPasskey } from '../components/home/wallet/passkey-session';

const WORDS = 'abandon ability able about above absent absorb abstract absurd abuse access accident';
const ENTRY = `${RELOAD_NAMESPACE}/${RELOAD_ENTRY}`;

function base64url(value: unknown): string {
  return Buffer.from(JSON.stringify(value))
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

function jwt(payload: unknown): string {
  return `${base64url({ alg: 'HS256' })}.${base64url(payload)}.signature`;
}

function ring(words = WORDS) {
  return { mnemonic: jest.fn(() => words), wipe: jest.fn() } as unknown as NonNullable<OpenPasskey['keys']>;
}

function prfSession(token = jwt({ exp: Math.floor(Date.now() / 1000) + 3600 })): OpenPasskey {
  return { token, credentialId: 'cred', accountId: 'account-1', keys: ring(), bitcoinNetwork: 'regtest' };
}

function stored(): Record<string, unknown> | undefined {
  return mockStoreData.get(ENTRY) as Record<string, unknown> | undefined;
}

// The subscriber writes without being awaited; WebCrypto answers on Node's thread pool. Waits until `done` holds, or
// 2 seconds; without `done` (a check that nothing happens) it waits 200 ms.
async function settle(done?: () => boolean): Promise<void> {
  const end = Date.now() + (done ? 2000 : 200);
  while (!done?.() && Date.now() < end) await new Promise((resolve) => setTimeout(resolve, 5));
}

describe('passkey-reload', () => {
  beforeEach(async () => {
    resetStore();
    setOpenPasskey(undefined);
    await forgetOpenPasskey();
    mockStoreData.clear();
    jest.clearAllMocks();
    resetStore();
    mockClientFails = false;
    mockCredentials.mockResolvedValue([]);
    mockKeysFromWords.mockImplementation(() => ring());
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe('tokenExpiry', () => {
    it('reads the exp of the JWT payload, also with base64url characters', () => {
      expect(tokenExpiry(jwt({ exp: 1_800_000_000 }))).toBe(1_800_000_000_000);
      // '>>>' and '???' encode to '-' and '_' in base64url.
      expect(tokenExpiry(jwt({ exp: 1_800_000_001, pad: '>>>???' }))).toBe(1_800_000_001_000);
    });

    it('has none for a token without a numeric exp or that is no JWT', () => {
      expect(tokenExpiry(jwt({ exp: '1800000000' }))).toBeUndefined();
      expect(tokenExpiry(jwt({}))).toBeUndefined();
      expect(tokenExpiry('opaque-token')).toBeUndefined();
      expect(tokenExpiry('a.%%%.c')).toBeUndefined();
    });
  });

  describe('keepOpenPasskey', () => {
    it('keeps the token and the words of a PRF wallet only encrypted, under a non-extractable key', async () => {
      const session = prfSession();
      await keepOpenPasskey(session);

      const record = stored() as {
        v: number;
        token: string;
        credentialId: string;
        accountId: string;
        expiresAt: number;
        password?: unknown;
        seed: { key: CryptoKey; iv: Uint8Array; data: ArrayBuffer };
      };
      expect(record).toMatchObject({ v: 1, token: session.token, credentialId: 'cred', accountId: 'account-1' });
      expect(record.password).toBeUndefined();
      expect(Object.keys(record).sort()).toEqual(['accountId', 'credentialId', 'expiresAt', 'seed', 'token', 'v']);
      expect(Object.keys(record.seed).sort()).toEqual(['data', 'iv', 'key']);
      // The key cannot be read: not extractable, only for AES-GCM decrypt and encrypt.
      expect(record.seed.key.extractable).toBe(false);
      expect(record.seed.key.algorithm).toMatchObject({ name: 'AES-GCM', length: 256 });
      await expect(webcrypto.subtle.exportKey('raw', record.seed.key as never)).rejects.toThrow();
      expect(record.seed.iv).toHaveLength(12);
      // The ciphertext is not the words, and nothing else of the entry carries them.
      const cipher = Buffer.from(record.seed.data).toString('utf8');
      expect(cipher).not.toContain('abandon');
      expect(JSON.stringify({ ...record, seed: undefined })).not.toContain('abandon');
      expect(record.seed.data.byteLength).toBe(WORDS.length + 16);
      // The key opens it.
      const plain = await webcrypto.subtle.decrypt(
        { name: 'AES-GCM', iv: record.seed.iv },
        record.seed.key as never,
        record.seed.data,
      );
      expect(new TextDecoder().decode(plain)).toBe(WORDS);
    });

    it('wipes the plaintext bytes it encrypted', async () => {
      const encode = jest.spyOn(TextEncoder.prototype, 'encode');
      await keepOpenPasskey(prfSession());
      const plain = encode.mock.results[0].value as Uint8Array;
      expect(Array.from(plain).every((byte) => byte === 0)).toBe(true);
    });

    it('ends the entry with the token, at most RELOAD_MAX_MS after the sign-in', async () => {
      const now = 1_800_000_000_000;
      jest.spyOn(Date, 'now').mockReturnValue(now);
      await keepOpenPasskey(prfSession(jwt({ exp: now / 1000 + 600 })));
      expect(stored()?.expiresAt).toBe(now + 600_000);

      await keepOpenPasskey(prfSession(jwt({ exp: now / 1000 + 48 * 3600 })));
      expect(stored()?.expiresAt).toBe(now + RELOAD_MAX_MS);

      await keepOpenPasskey(prfSession('opaque-token'));
      expect(stored()?.expiresAt).toBe(now + RELOAD_MAX_MS);
      expect(RELOAD_MAX_MS).toBe(12 * 60 * 60 * 1000);
    });

    it('keeps nothing for a token that has ended', async () => {
      const now = 1_800_000_000_000;
      jest.spyOn(Date, 'now').mockReturnValue(now);
      await keepOpenPasskey(prfSession());
      await keepOpenPasskey(prfSession(jwt({ exp: now / 1000 })));
      expect(stored()).toBeUndefined();
    });

    it('keeps only the token of a password wallet, never its seed', async () => {
      const session: OpenPasskey = {
        ...prfSession(),
        password: { lock: jest.fn() } as unknown as NonNullable<OpenPasskey['password']>,
      };
      await keepOpenPasskey(session);
      expect(stored()).toMatchObject({ v: 1, token: session.token, password: true });
      expect(stored()?.seed).toBeUndefined();
      expect(session.keys?.mnemonic).not.toHaveBeenCalled();
    });

    it('keeps nothing for a session without keys, and removes the entry before it', async () => {
      await keepOpenPasskey(prfSession());
      await keepOpenPasskey({ token: 'token', bitcoinNetwork: 'regtest' });
      expect(stored()).toBeUndefined();
    });

    it('removes the entry when the words cannot be read', async () => {
      await keepOpenPasskey(prfSession());
      const broken = prfSession();
      (broken.keys as unknown as { mnemonic: jest.Mock }).mnemonic.mockImplementation(() => {
        throw new Error('wiped');
      });
      await keepOpenPasskey(broken);
      expect(stored()).toBeUndefined();
    });

    it('goes on after a store that fails', async () => {
      mockStore.set.mockRejectedValueOnce(new Error('quota'));
      await expect(keepOpenPasskey(prfSession())).resolves.toBeUndefined();
      await keepOpenPasskey(prfSession());
      expect(stored()).toBeDefined();
    });
  });

  describe('forgetOpenPasskey', () => {
    it('removes the entry, after a write that was still running', async () => {
      const kept = keepOpenPasskey(prfSession());
      const forgotten = forgetOpenPasskey();
      await Promise.all([kept, forgotten]);
      expect(mockStore.set).toHaveBeenCalledTimes(1);
      expect(stored()).toBeUndefined();
    });
  });

  describe('restoreOpenPasskey', () => {
    it('opens the kept PRF wallet with the keys of its words after wallet-api accepted the token', async () => {
      const session = prfSession();
      await keepOpenPasskey(session);
      const keys = ring();
      mockKeysFromWords.mockReturnValue(keys);

      const restored = await restoreOpenPasskey();

      expect(mockCredentials).toHaveBeenCalledWith({
        token: session.token,
        credentialId: 'cred',
        accountId: 'account-1',
        bitcoinNetwork: 'regtest',
      });
      expect(mockKeysFromWords).toHaveBeenCalledWith(WORDS);
      expect(restored).toEqual({
        token: session.token,
        credentialId: 'cred',
        accountId: 'account-1',
        bitcoinNetwork: 'regtest',
        keys,
      });
      expect(stored()).toBeDefined();
    });

    it('wipes the decrypted bytes', async () => {
      await keepOpenPasskey(prfSession());
      const decode = jest.spyOn(TextDecoder.prototype, 'decode');
      await restoreOpenPasskey();
      const plain = decode.mock.calls[0][0] as Uint8Array;
      expect(Array.from(plain).every((byte) => byte === 0)).toBe(true);
    });

    it('opens a kept password wallet locked, without keys', async () => {
      const session: OpenPasskey = {
        ...prfSession(),
        password: { lock: jest.fn() } as unknown as NonNullable<OpenPasskey['password']>,
      };
      await keepOpenPasskey(session);
      const restored = await restoreOpenPasskey();
      expect(restored).toEqual({
        token: session.token,
        credentialId: 'cred',
        accountId: 'account-1',
        bitcoinNetwork: 'regtest',
      });
      expect(mockKeysFromWords).not.toHaveBeenCalled();
    });

    it('opens nothing without an entry and asks wallet-api nothing', async () => {
      expect(await restoreOpenPasskey()).toBeUndefined();
      expect(mockCredentials).not.toHaveBeenCalled();
      expect(mockStore.delete).not.toHaveBeenCalled();
    });

    it('removes an entry that has ended without asking wallet-api', async () => {
      const now = 1_800_000_000_000;
      const clock = jest.spyOn(Date, 'now').mockReturnValue(now);
      await keepOpenPasskey(prfSession(jwt({ exp: now / 1000 + 60 })));
      clock.mockReturnValue(now + 60_000);
      expect(await restoreOpenPasskey()).toBeUndefined();
      expect(stored()).toBeUndefined();
      expect(mockCredentials).not.toHaveBeenCalled();
    });

    it.each([
      ['no object', 'text'],
      ['another version', { v: 2, token: 't', expiresAt: Infinity, password: true }],
      ['no token', { v: 1, token: 7, expiresAt: Infinity, password: true }],
      ['an empty token', { v: 1, token: '', expiresAt: Infinity, password: true }],
      ['no end', { v: 1, token: 't', expiresAt: '9', password: true }],
      ['no seed', { v: 1, token: 't', expiresAt: Infinity }],
      [
        'a seed without key',
        { v: 1, token: 't', expiresAt: Infinity, seed: { iv: new Uint8Array(12), data: new ArrayBuffer(4) } },
      ],
      [
        'a seed without iv',
        { v: 1, token: 't', expiresAt: Infinity, seed: { key: { algorithm: {} }, iv: [1], data: new ArrayBuffer(4) } },
      ],
      [
        'a seed without data',
        { v: 1, token: 't', expiresAt: Infinity, seed: { key: { algorithm: {} }, iv: new Uint8Array(12) } },
      ],
      ['null', null],
    ])('removes a malformed entry (%s) without asking wallet-api', async (_name, value) => {
      mockStoreData.set(ENTRY, value);
      expect(await restoreOpenPasskey()).toBeUndefined();
      expect(stored()).toBeUndefined();
      expect(mockCredentials).not.toHaveBeenCalled();
    });

    it.each([401, 403, 404, 400, 499])('removes the entry when wallet-api refuses the token (%i)', async (status) => {
      await keepOpenPasskey(prfSession());
      mockCredentials.mockRejectedValue(Object.assign(new Error('refused'), { statusCode: status }));
      expect(await restoreOpenPasskey()).toBeUndefined();
      expect(stored()).toBeUndefined();
      expect(mockKeysFromWords).not.toHaveBeenCalled();
    });

    it.each([
      ['the network', Object.assign(new Error('offline'), { statusCode: 0 })],
      ['a server error', Object.assign(new Error('down'), { statusCode: 500 })],
      ['a 399', Object.assign(new Error('odd'), { statusCode: 399 })],
      ['no status', new Error('unknown')],
      ['a status text', Object.assign(new Error('odd'), { statusCode: '401' })],
      ['null', null],
    ])('keeps the entry for the next load when wallet-api cannot answer (%s)', async (_name, error) => {
      await keepOpenPasskey(prfSession());
      mockCredentials.mockRejectedValue(error);
      expect(await restoreOpenPasskey()).toBeUndefined();
      expect(stored()).toBeDefined();
      expect(mockKeysFromWords).not.toHaveBeenCalled();
    });

    it('removes an entry whose ciphertext does not open', async () => {
      await keepOpenPasskey(prfSession());
      const record = stored() as { seed: { data: ArrayBuffer } };
      new Uint8Array(record.seed.data)[0] ^= 1;
      expect(await restoreOpenPasskey()).toBeUndefined();
      expect(stored()).toBeUndefined();
      expect(mockKeysFromWords).not.toHaveBeenCalled();
    });

    it('removes an entry whose words make no key ring', async () => {
      await keepOpenPasskey(prfSession());
      mockKeysFromWords.mockImplementation(() => {
        throw new Error('invalid mnemonic');
      });
      expect(await restoreOpenPasskey()).toBeUndefined();
      expect(stored()).toBeUndefined();
    });

    it('opens nothing when the store or the client fails', async () => {
      await keepOpenPasskey(prfSession());
      mockStore.get.mockRejectedValueOnce(new Error('blocked'));
      expect(await restoreOpenPasskey()).toBeUndefined();
      mockClientFails = true;
      expect(await restoreOpenPasskey()).toBeUndefined();
      mockClientFails = false;
      expect(stored()).toBeDefined();
    });

    it('waits for a write that is still running', async () => {
      const session = prfSession();
      void keepOpenPasskey(session);
      expect((await restoreOpenPasskey())?.token).toBe(session.token);
    });
  });

  describe('installReloadPersistence', () => {
    it('keeps a session that opens, once per token, and removes it when the wallet locks', async () => {
      const session = prfSession();
      setOpenPasskey(session);
      await settle(() => stored() !== undefined);
      expect(mockStore.set).toHaveBeenCalledTimes(1);
      expect(stored()?.token).toBe(session.token);

      updateOpenPasskey(session, { receiveIndex: 3 });
      await settle();
      expect(mockStore.set).toHaveBeenCalledTimes(1);

      setOpenPasskey(undefined);
      await settle(() => stored() === undefined);
      expect(stored()).toBeUndefined();
    });

    it('keeps a password wallet and a newer session; skips a session without keys', async () => {
      setOpenPasskey({ token: 'locked', bitcoinNetwork: 'regtest' });
      await settle();
      expect(mockStore.set).not.toHaveBeenCalled();

      setOpenPasskey({
        token: jwt({ exp: Date.now() / 1000 + 60 }),
        bitcoinNetwork: 'regtest',
        accountId: 'account-1',
        password: { lock: jest.fn() } as unknown as NonNullable<OpenPasskey['password']>,
      });
      await settle(() => stored() !== undefined);
      expect(stored()?.password).toBe(true);

      const next = prfSession();
      setOpenPasskey(next);
      await settle(() => stored()?.token === next.token);
      expect(stored()?.token).toBe(next.token);
      expect(stored()?.password).toBeUndefined();
    });

    it('does not touch the store when nothing was kept and no wallet is open', async () => {
      setOpenPasskey(undefined);
      await settle();
      expect(mockStore.delete).not.toHaveBeenCalled();
    });

    it('does not keep the session it restored again', async () => {
      await keepOpenPasskey(prfSession());
      const restored = (await restoreOpenPasskey()) as OpenPasskey;
      mockStore.set.mockClear();
      setOpenPasskey(restored);
      await settle();
      expect(mockStore.set).not.toHaveBeenCalled();
    });

    it('is installed once; after its removal a session is no longer kept', async () => {
      const first = installReloadPersistence();
      expect(installReloadPersistence()).toBe(first);
      first();
      setOpenPasskey(prfSession());
      await settle();
      expect(mockStore.set).not.toHaveBeenCalled();
      const again = installReloadPersistence();
      expect(again).not.toBe(first);
      setOpenPasskey(prfSession(jwt({ exp: Date.now() / 1000 + 120 })));
      await settle(() => stored() !== undefined);
      expect(mockStore.set).toHaveBeenCalledTimes(1);
    });
  });
});
