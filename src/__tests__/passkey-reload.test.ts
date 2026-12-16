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
const mockLogout = jest.fn();
// wallet-api's activity signal of a session (`POST wallet/session/activity`), by token.
const mockActivity = jest.fn();
// wallet-api's reload secret of a session (`POST wallet/session/reload-secret`), by token.
const mockReloadSecret = jest.fn();
// Until when a password account stays unlocked on this device ("Keep the wallet unlocked"), by token and account.
const mockDeviceUnlockUntil = jest.fn();
let mockClientFails = false;
// A plain counter: how often the device part of the wallet client was loaded.
let mockDeviceLoads = 0;
// Plain counters: how often the wallet client was built.
let mockClientLoads = 0;

jest.mock('../components/home/wallet/wallet-client', () => ({
  reloadDevice: () => {
    mockDeviceLoads += 1;
    return {
      store: mockStore,
      logout: (token: string) => mockLogout(token),
      activity: (token: string) => mockActivity(token),
      reloadSecret: (token: string) => mockReloadSecret(token),
      deviceUnlockUntil: (token: string, accountId: string) => mockDeviceUnlockUntil(token, accountId),
    };
  },
  createWalletClient: () => {
    mockClientLoads += 1;
    if (mockClientFails) throw new Error('client');
    return {
      bitcoinNetwork: 'regtest',
      reloadStore: () => mockStore,
      keysFromWords: (words: string) => mockKeysFromWords(words),
      credentials: (session: unknown) => mockCredentials(session),
      reloadSecret: (session: { token: string }) => mockReloadSecret(session.token),
    };
  },
}));

import { FeatureFlags } from '../config/feature-flags';
import {
  ACTIVITY_EVENTS,
  DISPLAY_ENTRY,
  DISPLAY_NAMESPACE,
  RELOAD_ACTIVE,
  RELOAD_ACTIVE_STEP_MS,
  RELOAD_ENTRY,
  RELOAD_IDLE_MS,
  RELOAD_MARKER,
  RELOAD_MAX_MS,
  RELOAD_NAMESPACE,
  RELOAD_VERSION,
  RESTORE_CHECK_MS,
  forgetOpenPasskey,
  forgetRestoredEntry,
  installReloadPersistence,
  keepOpenPasskey,
  keepWalletDisplay,
  reloadRemovals,
  restoreOpenPasskey,
  restoreWalletDisplay,
  restoreWasUnreachable,
  sweepDisplay,
  tokenExpiry,
} from '../components/home/wallet/passkey-reload';
import {
  DISPLAY_VERSION,
  getWalletDisplay,
  showWalletDisplay,
  type WalletDisplay,
} from '../components/home/wallet/passkey-offline';
import { setOpenPasskey, updateOpenPasskey, type OpenPasskey } from '../components/home/wallet/passkey-session';
import { WALLET_IDLE_MS } from '../components/home/wallet/passkey-guard';

const WORDS = 'abandon ability able about above absent absorb abstract absurd abuse access accident';
const ENTRY = `${RELOAD_NAMESPACE}/${RELOAD_ENTRY}`;
// wallet-api's reload secret of the test session: 32 bytes, base64url without padding.
const SECRET_BYTES = Buffer.alloc(32, 7);
const SECRET = SECRET_BYTES.toString('base64url');
const OTHER_SECRET = Buffer.alloc(32, 9).toString('base64url');

type SealedRecord = {
  v: number;
  token: string;
  seed: { key: CryptoKey; iv: Uint8Array; innerIv: Uint8Array; data: ArrayBuffer };
};

// Opens a kept entry the way only a live session can: the browser's key, then the session's secret.
async function openWith(record: SealedRecord, secret: Buffer): Promise<string> {
  const sealed = await webcrypto.subtle.decrypt(
    { name: 'AES-GCM', iv: record.seed.iv },
    record.seed.key as never,
    record.seed.data,
  );
  const inner = await webcrypto.subtle.importKey('raw', secret, 'AES-GCM', false, ['decrypt']);
  const plain = await webcrypto.subtle.decrypt({ name: 'AES-GCM', iv: record.seed.innerIv }, inner, sealed);
  return new TextDecoder().decode(plain);
}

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
    window.localStorage.clear();
    jest.clearAllMocks();
    resetStore();
    mockClientFails = false;
    mockDeviceLoads = 0;
    mockClientLoads = 0;
    FeatureFlags.walletReload = true;
    FeatureFlags.walletOfflineView = true;
    mockReloadSecret.mockResolvedValue({ secret: SECRET });
    mockDeviceUnlockUntil.mockResolvedValue(undefined);
    mockCredentials.mockResolvedValue([]);
    mockKeysFromWords.mockImplementation(() => ring());
    mockLogout.mockResolvedValue(undefined);
    mockActivity.mockResolvedValue(undefined);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  afterAll(async () => {
    await forgetOpenPasskey();
    installReloadPersistence()();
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
    it('keeps the words of a PRF wallet only under the session secret and a non-extractable key of the browser', async () => {
      const session = prfSession();
      await keepOpenPasskey(session);

      expect(mockReloadSecret).toHaveBeenCalledWith(session.token);
      const record = stored() as SealedRecord & {
        credentialId: string;
        accountId: string;
        expiresAt: number;
        password?: unknown;
      };
      expect(RELOAD_VERSION).toBe(2);
      expect(record).toMatchObject({ v: 2, token: session.token, credentialId: 'cred', accountId: 'account-1' });
      expect(record.password).toBeUndefined();
      expect(Object.keys(record).sort()).toEqual(['accountId', 'credentialId', 'expiresAt', 'seed', 'token', 'v']);
      expect(Object.keys(record.seed).sort()).toEqual(['data', 'innerIv', 'iv', 'key']);
      // The browser's key cannot be read: not extractable, only for AES-GCM decrypt and encrypt.
      expect(record.seed.key.extractable).toBe(false);
      expect(record.seed.key.algorithm).toMatchObject({ name: 'AES-GCM', length: 256 });
      await expect(webcrypto.subtle.exportKey('raw', record.seed.key as never)).rejects.toThrow();
      expect(record.seed.iv).toHaveLength(12);
      expect(record.seed.innerIv).toHaveLength(12);
      // The secret is not kept: neither its text nor its bytes are anywhere in the entry or in localStorage.
      expect(JSON.stringify({ ...record, seed: undefined })).not.toContain(SECRET);
      expect(Buffer.from(record.seed.data).includes(SECRET_BYTES)).toBe(false);
      expect(JSON.stringify({ ...window.localStorage })).not.toContain(SECRET);
      // Two layers of AES-GCM: the words plus two tags.
      expect(record.seed.data.byteLength).toBe(WORDS.length + 32);
      expect(JSON.stringify({ ...record, seed: undefined })).not.toContain('abandon');
      // A copy of the browser profile holds the browser's key, but it opens only the inner ciphertext, not the words.
      const outer = await webcrypto.subtle.decrypt(
        { name: 'AES-GCM', iv: record.seed.iv },
        record.seed.key as never,
        record.seed.data,
      );
      expect(Buffer.from(outer).toString('utf8')).not.toContain('abandon');
      expect(outer.byteLength).toBe(WORDS.length + 16);
      // Only together with the session's secret do the words come out; another secret opens nothing.
      expect(await openWith(record, SECRET_BYTES)).toBe(WORDS);
      await expect(openWith(record, Buffer.from(OTHER_SECRET, 'base64url'))).rejects.toThrow();
    });

    it.each([
      ['wallet-api switched it off', () => Promise.reject(Object.assign(new Error('off'), { statusCode: 403 }))],
      ['the session is refused', () => Promise.reject(Object.assign(new Error('gone'), { statusCode: 401 }))],
      ['wallet-api is unreachable', () => Promise.reject(new Error('offline'))],
      ['the secret is too short', () => Promise.resolve({ secret: 'c2hvcnQ' })],
      ['the secret is no text', () => Promise.resolve({ secret: 42 })],
      ['the answer has no secret', () => Promise.resolve({})],
    ])('keeps no words when there is no reload secret (%s), and removes the entry before', async (_name, answer) => {
      await keepOpenPasskey(prfSession());
      mockReloadSecret.mockImplementation(answer);
      await keepOpenPasskey(prfSession());
      expect(stored()).toBeUndefined();
      expect(window.localStorage.getItem(RELOAD_MARKER)).toBeNull();
    });

    it('keeps no words when wallet-api does not hand out the secret in time, and a removal is not held up', async () => {
      mockReloadSecret.mockReturnValue(new Promise(() => undefined));
      const realSetTimeout = global.setTimeout;
      jest
        .spyOn(global, 'setTimeout')
        .mockImplementation(((handler: () => void, ms?: number) =>
          realSetTimeout(handler, ms === RESTORE_CHECK_MS ? 0 : ms)) as typeof setTimeout);
      await keepOpenPasskey(prfSession());
      expect(stored()).toBeUndefined();
      await expect(forgetOpenPasskey()).resolves.toBeUndefined();
    });

    it('asks for no secret for a password wallet', async () => {
      await keepOpenPasskey({
        ...prfSession(),
        password: { lock: jest.fn() } as unknown as NonNullable<OpenPasskey['password']>,
      });
      expect(mockReloadSecret).not.toHaveBeenCalled();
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
      expect(stored()).toMatchObject({ v: 2, token: session.token, password: true });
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
    it('removes the entry and ends its session on wallet-api, after a write that was still running', async () => {
      const session = prfSession();
      const kept = keepOpenPasskey(session);
      const forgotten = forgetOpenPasskey();
      await Promise.all([kept, forgotten]);
      // The write that was still running writes nothing of the signed-out session.
      expect(mockStore.set).not.toHaveBeenCalled();
      expect(stored()).toBeUndefined();
      expect(window.localStorage.getItem(RELOAD_MARKER)).toBeNull();
      expect(mockLogout).toHaveBeenCalledWith(session.token);
    });

    // A reload right after "Use another passkey": the page may end before the queued removal runs. The marker goes at
    // once, so the next load does not open what was kept.
    it('clears the marker at once on a sign-out, before the queued removal runs', async () => {
      const session = prfSession();
      await keepOpenPasskey(session);
      let secretAnswer: (value: unknown) => void = () => undefined;
      mockReloadSecret.mockReturnValue(new Promise((resolve) => (secretAnswer = resolve)));
      const next = prfSession(jwt({ exp: Date.now() / 1000 + 3600, n: 'next' }));
      void keepOpenPasskey(next);
      expect(window.localStorage.getItem(RELOAD_MARKER)).not.toBeNull();
      const forgotten = forgetOpenPasskey(next.token);
      expect(window.localStorage.getItem(RELOAD_MARKER)).toBeNull();
      secretAnswer({ secret: SECRET });
      await forgotten;
      expect(stored()?.token).not.toBe(next.token);
    });

    it('removes what a write that was running during the sign-out wrote, and sets no marker for it', async () => {
      const session = prfSession();
      let written: () => void = () => undefined;
      mockStore.set.mockImplementationOnce(async (namespace: string, key: string, value: unknown) => {
        await new Promise<void>((resolve) => (written = resolve));
        mockStoreData.set(`${namespace}/${key}`, value);
      });
      const kept = keepOpenPasskey(session);
      await settle(() => mockStore.set.mock.calls.length > 0);
      const forgotten = forgetOpenPasskey(session.token);
      written();
      // Right after the write, before the queued removal ran (a page that ends here leaves nothing to open).
      await kept;
      expect(stored()).toBeUndefined();
      expect(window.localStorage.getItem(RELOAD_MARKER)).toBeNull();
      await forgotten;
      expect(mockLogout).toHaveBeenCalledWith(session.token);
    });

    // Another session signs in and out before its entry was written: the entry of the session kept before stays, with
    // its marker, so it is not taken for signed out and ended.
    it('gives the entry kept before its marker back when a newer session ends before its own entry was written', async () => {
      const first = prfSession(jwt({ exp: Date.now() / 1000 + 3600, n: 'first' }));
      await keepOpenPasskey(first);
      const firstEnd = window.localStorage.getItem(RELOAD_MARKER);
      let secretAnswer: (value: unknown) => void = () => undefined;
      mockReloadSecret.mockReturnValue(new Promise((resolve) => (secretAnswer = resolve)));
      const second = prfSession(jwt({ exp: Date.now() / 1000 + 600, n: 'second' }));
      void keepOpenPasskey(second);
      const forgotten = forgetOpenPasskey(second.token);
      expect(window.localStorage.getItem(RELOAD_MARKER)).toBeNull();
      secretAnswer({ secret: SECRET });
      await forgotten;
      expect(stored()?.token).toBe(first.token);
      expect(window.localStorage.getItem(RELOAD_MARKER)).toBe(firstEnd);
      expect(mockLogout.mock.calls).toEqual([[second.token]]);
    });

    it('leaves the marker of a newer entry of another tab when it ends its own session', async () => {
      const own = prfSession(jwt({ exp: Date.now() / 1000 + 60, n: 'own' }));
      await keepOpenPasskey(own);
      // Another tab keeps a newer session: its entry replaces this one, and its end becomes the marker.
      const newer = jwt({ exp: Date.now() / 1000 + 3600, n: 'other' });
      mockStoreData.set(ENTRY, { ...(stored() as object), token: newer, expiresAt: Date.now() + 3_600_000 });
      window.localStorage.setItem(RELOAD_MARKER, String(Date.now() + 3_600_000));
      await forgetOpenPasskey(own.token);
      expect(window.localStorage.getItem(RELOAD_MARKER)).not.toBeNull();
      expect(stored()?.token).toBe(newer);
      expect(mockLogout).toHaveBeenCalledWith(own.token);
      expect(mockLogout).not.toHaveBeenCalledWith(newer);
    });

    it('keeps the marker of the entry end in localStorage while an entry is kept, and nothing secret there', async () => {
      const now = 1_800_000_000_000;
      jest.spyOn(Date, 'now').mockReturnValue(now);
      await keepOpenPasskey(prfSession(jwt({ exp: now / 1000 + 600 })));
      expect(window.localStorage.getItem(RELOAD_MARKER)).toBe(String(now + 600_000));
      // Beside it only the time of the last activity (SEC-260), no secret either.
      expect(window.localStorage.getItem(RELOAD_ACTIVE)).toBe(String(now));
      expect(Object.keys(window.localStorage).sort()).toEqual([RELOAD_ACTIVE, RELOAD_MARKER].sort());
      await keepOpenPasskey({ token: 'locked', bitcoinNetwork: 'regtest' });
      expect(window.localStorage.getItem(RELOAD_MARKER)).toBeNull();
      expect(window.localStorage.getItem(RELOAD_ACTIVE)).toBeNull();
    });

    it('loads nothing of the wallet when this browser keeps no entry (a DFX logout of a non-wallet user)', async () => {
      await forgetOpenPasskey();
      expect(mockDeviceLoads).toBe(0);
      expect(mockStore.delete).not.toHaveBeenCalled();
      expect(mockLogout).not.toHaveBeenCalled();
    });

    it('removes only the entry of its own session, and ends its own session in any case', async () => {
      const own = prfSession(jwt({ exp: Date.now() / 1000 + 60, n: 1 }));
      const newer = prfSession(jwt({ exp: Date.now() / 1000 + 60, n: 2 }));
      await keepOpenPasskey(own);
      await keepOpenPasskey(newer);
      await forgetOpenPasskey(own.token);
      expect(stored()?.token).toBe(newer.token);
      expect(mockLogout).toHaveBeenCalledWith(own.token);
      await forgetOpenPasskey(newer.token);
      expect(stored()).toBeUndefined();
    });

    // A wallet-api that hangs: the sign-out request never answers, and the HTTP client has no timeout. The queue does
    // not wait for it, so the next restore and the next keep go on at once.
    it('does not hold the queue for a sign-out that wallet-api never answers', async () => {
      const own = prfSession();
      await keepOpenPasskey(own);
      mockLogout.mockReturnValue(new Promise(() => undefined));
      await forgetOpenPasskey(own.token);
      expect(mockLogout).toHaveBeenCalledWith(own.token);
      expect(stored()).toBeUndefined();

      const next = prfSession(jwt({ exp: Date.now() / 1000 + 3600, n: 'next' }));
      await keepOpenPasskey(next);
      expect(stored()?.token).toBe(next.token);
      expect((await restoreOpenPasskey())?.token).toBe(next.token);
    });

    it('removes the entry also when its session cannot be ended or the entry cannot be read', async () => {
      await keepOpenPasskey(prfSession());
      mockLogout.mockRejectedValue(new Error('offline'));
      await forgetOpenPasskey();
      expect(stored()).toBeUndefined();

      // An entry that cannot be read is removed as well, and the session this page kept is still ended.
      const unread = prfSession(jwt({ exp: Date.now() / 1000 + 3600, n: 'unread' }));
      await keepOpenPasskey(unread);
      mockStore.get.mockRejectedValueOnce(new Error('blocked'));
      mockLogout.mockClear();
      await forgetOpenPasskey();
      expect(stored()).toBeUndefined();
      expect(mockLogout.mock.calls).toEqual([[unread.token]]);
    });

    // The screen compares the count across the password part of a restore (connect-passkey.tsx).
    it('counts every removal, also one of a browser that keeps no entry, and no write', async () => {
      const before = reloadRemovals();
      await forgetOpenPasskey();
      expect(reloadRemovals()).toBe(before + 1);
      await keepOpenPasskey(prfSession());
      expect(reloadRemovals()).toBe(before + 1);
      await forgetOpenPasskey('another-token');
      expect(reloadRemovals()).toBe(before + 2);
    });

    // Two tabs: this one kept session A, another kept a newer session B in the same store. A's end removes nothing of B.
    it('leaves a newer entry of another tab alone when its own entry ends, and ends only its own session', async () => {
      const own = prfSession(jwt({ exp: Date.now() / 1000 + 0.2, n: 'a' }));
      await keepOpenPasskey(own);
      const newer = jwt({ exp: Date.now() / 1000 + 3600, n: 'b' });
      mockStoreData.set(ENTRY, { ...(stored() as object), token: newer, expiresAt: Date.now() + 3_600_000 });
      window.localStorage.setItem(RELOAD_MARKER, String(Date.now() + 3_600_000));
      await settle(() => mockLogout.mock.calls.length > 0);
      expect(mockLogout).toHaveBeenCalledWith(own.token);
      expect(mockLogout).not.toHaveBeenCalledWith(newer);
      expect(stored()?.token).toBe(newer);
      expect(window.localStorage.getItem(RELOAD_MARKER)).not.toBeNull();
    });

    // A marker far ahead (a device clock that was set back): the timer waits at most RELOAD_MAX_MS, never a delay a
    // browser would run at once (over about 24.8 days) and so fire and wait again without pause.
    it('waits at most RELOAD_MAX_MS for an end far ahead, and does not fire again and again', async () => {
      installReloadPersistence()();
      await keepOpenPasskey(prfSession());
      window.localStorage.setItem(RELOAD_MARKER, String(Date.now() + 30 * 24 * 3_600_000));
      // The time of activity is far ahead as well (the same clock), so the idle end does not come first.
      window.localStorage.setItem(RELOAD_ACTIVE, String(Date.now() + 30 * 24 * 3_600_000));
      const waits: number[] = [];
      const realSetTimeout = global.setTimeout;
      jest.spyOn(global, 'setTimeout').mockImplementation(((handler: () => void, ms?: number) => {
        waits.push(ms ?? 0);
        return realSetTimeout(handler, ms);
      }) as typeof setTimeout);
      installReloadPersistence();
      await settle();
      const timers = waits.filter((ms) => ms > 1000);
      expect(timers).toHaveLength(1);
      expect(timers[0]).toBe(RELOAD_MAX_MS);
      expect(stored()).toBeDefined();
      installReloadPersistence()();
      installReloadPersistence();
    });

    it('waits for the later end at the start of the app when another tab kept a newer entry meanwhile', async () => {
      installReloadPersistence()();
      await keepOpenPasskey(prfSession());
      window.localStorage.setItem(RELOAD_MARKER, String(Date.now() + 100));
      installReloadPersistence();
      window.localStorage.setItem(RELOAD_MARKER, String(Date.now() + 3_600_000));
      await settle();
      await settle();
      expect(stored()).toBeDefined();
      expect(mockLogout).not.toHaveBeenCalled();
      // When the later end has passed as well, the entry goes.
      window.localStorage.setItem(RELOAD_MARKER, String(Date.now() - 1));
      installReloadPersistence()();
      installReloadPersistence();
      await settle(() => stored() === undefined);
      expect(stored()).toBeUndefined();
    });

    it('removes the entry when it ends while the page stays open', async () => {
      await keepOpenPasskey(prfSession(jwt({ exp: Date.now() / 1000 + 0.2 })));
      expect(stored()).toBeDefined();
      await settle(() => stored() === undefined);
      expect(stored()).toBeUndefined();
      expect(window.localStorage.getItem(RELOAD_MARKER)).toBeNull();
    });
  });

  describe('restoreOpenPasskey', () => {
    // The further wallets (switch walletManagement) need the passkey's slot key, which stays in memory only: neither it
    // nor the wallets are kept, so the restored session has none and the desk hides "Manage wallets".
    it('keeps nothing of the further wallets and opens the kept wallet without them', async () => {
      const wallets = { wipe: jest.fn(), slotKey: 'secret-slot-key' } as unknown as NonNullable<OpenPasskey['wallets']>;
      await keepOpenPasskey({ ...prfSession(), wallets });
      expect(Object.keys(stored() ?? {}).sort()).toEqual(
        ['accountId', 'credentialId', 'expiresAt', 'seed', 'token', 'v'].sort(),
      );
      mockKeysFromWords.mockReturnValue(ring());

      const restored = await restoreOpenPasskey();

      expect(restored).toBeDefined();
      expect(restored).not.toHaveProperty('wallets');
      expect(wallets.wipe).not.toHaveBeenCalled();
    });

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
      // A password wallet of a passkey: wallet-api lists that passkey.
      mockCredentials.mockResolvedValue([{ credentialId: 'cred' }]);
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

    // wallet-api feature emailPasswordLogin: an e-mail account is a password account without a passkey. The entry keeps no
    // mark of it; wallet-api listing no passkey for the session names it, so its screens name no passkey.
    describe('an e-mail account', () => {
      const passwordSession = (): OpenPasskey => ({
        ...prfSession(),
        credentialId: undefined,
        email: { address: 'person@example.com' },
        password: { lock: jest.fn() } as unknown as NonNullable<OpenPasskey['password']>,
      });

      it('comes back as an e-mail account without its address', async () => {
        await keepOpenPasskey(passwordSession());
        expect(JSON.stringify(stored())).not.toContain('person@example.com');
        const restored = await restoreOpenPasskey();
        expect(restored?.email).toEqual({});
        expect(restored?.keys).toBeUndefined();
      });

      // wallet-api lists revoked passkeys too (with `revokedAt`): an account whose passkeys were all blocked is no e-mail
      // account.
      it('takes an account whose passkeys were all revoked for a passkey account', async () => {
        mockCredentials.mockResolvedValue([{ id: 'cred', revokedAt: '2026-12-15T09:00:00.000Z', lastActive: false }]);
        await keepOpenPasskey(passwordSession());
        expect((await restoreOpenPasskey())?.email).toBeUndefined();
      });

      it('takes an answer that is no list for a passkey account', async () => {
        mockCredentials.mockResolvedValue(undefined);
        await keepOpenPasskey(passwordSession());
        expect((await restoreOpenPasskey())?.email).toBeUndefined();
      });
    });

    // What a page that ended right after a sign-out leaves behind: the entry, without its marker.
    it('removes an entry without its marker and ends its session, without opening it', async () => {
      const session = prfSession();
      await keepOpenPasskey(session);
      window.localStorage.removeItem(RELOAD_MARKER);
      expect(await restoreOpenPasskey()).toBeUndefined();
      expect(stored()).toBeUndefined();
      expect(mockLogout).toHaveBeenCalledWith(session.token);
      expect(mockCredentials).not.toHaveBeenCalled();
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
      ['another version', { v: 1, token: 't', expiresAt: Infinity, password: true }],
      ['no token', { v: 2, token: 7, expiresAt: Infinity, password: true }],
      ['an empty token', { v: 2, token: '', expiresAt: Infinity, password: true }],
      ['no end', { v: 2, token: 't', expiresAt: '9', password: true }],
      ['no seed', { v: 2, token: 't', expiresAt: Infinity }],
      [
        'a seed without key',
        {
          v: 2,
          token: 't',
          expiresAt: Infinity,
          seed: { iv: new Uint8Array(12), innerIv: new Uint8Array(12), data: new ArrayBuffer(4) },
        },
      ],
      [
        'a seed without iv',
        {
          v: 2,
          token: 't',
          expiresAt: Infinity,
          seed: { key: { algorithm: {} }, iv: [1], innerIv: new Uint8Array(12), data: new ArrayBuffer(4) },
        },
      ],
      [
        'a seed without inner iv (a version 1 seed)',
        {
          v: 2,
          token: 't',
          expiresAt: Infinity,
          seed: { key: { algorithm: {} }, iv: new Uint8Array(12), data: new ArrayBuffer(4) },
        },
      ],
      [
        'a seed without data',
        {
          v: 2,
          token: 't',
          expiresAt: Infinity,
          seed: { key: { algorithm: {} }, iv: new Uint8Array(12), innerIv: new Uint8Array(12) },
        },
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
      ['a rate limit', Object.assign(new Error('slow down'), { statusCode: 429 })],
      ['a timeout', Object.assign(new Error('timeout'), { statusCode: 408 })],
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

    // A wallet-api that hangs: the HTTP client has no timeout, so the restore ends its wait itself and the login shows;
    // the entry stays for the next load.
    it('gives up on a wallet-api that does not answer, keeps the entry and opens nothing', async () => {
      await keepOpenPasskey(prfSession());
      mockCredentials.mockReturnValue(new Promise(() => undefined));
      const realSetTimeout = global.setTimeout;
      const waits: number[] = [];
      jest.spyOn(global, 'setTimeout').mockImplementation(((handler: () => void, ms?: number) => {
        waits.push(ms ?? 0);
        return realSetTimeout(handler, ms === RESTORE_CHECK_MS ? 0 : ms);
      }) as typeof setTimeout);

      expect(await restoreOpenPasskey()).toBeUndefined();

      expect(waits).toContain(RESTORE_CHECK_MS);
      expect(stored()).toBeDefined();
      expect(mockKeysFromWords).not.toHaveBeenCalled();
    });

    it('waits up to eight seconds for the check and ends the wait once wallet-api answered', async () => {
      expect(RESTORE_CHECK_MS).toBe(8000);
      await keepOpenPasskey(prfSession());
      const realSetTimeout = global.setTimeout;
      const checks: unknown[] = [];
      jest.spyOn(global, 'setTimeout').mockImplementation(((handler: () => void, ms?: number) => {
        const timer = realSetTimeout(handler, ms);
        if (ms === RESTORE_CHECK_MS) checks.push(timer);
        return timer;
      }) as typeof setTimeout);
      const clear = jest.spyOn(global, 'clearTimeout');

      expect(await restoreOpenPasskey()).toBeDefined();

      // One wait for the token check and one for the reload secret, each ended once wallet-api answered.
      expect(checks).toHaveLength(2);
      expect(clear).toHaveBeenCalledWith(checks[0]);
      expect(clear).toHaveBeenCalledWith(checks[1]);
    });

    it('asks wallet-api for the secret of the kept session only after the token check', async () => {
      const session = prfSession();
      await keepOpenPasskey(session);
      mockReloadSecret.mockClear();
      await restoreOpenPasskey();
      expect(mockReloadSecret).toHaveBeenCalledWith(session.token);
      expect(mockCredentials.mock.invocationCallOrder[0]).toBeLessThan(mockReloadSecret.mock.invocationCallOrder[0]);
    });

    it.each([401, 403, 404])(
      'removes the entry when wallet-api refuses the secret (%i): the session ended or the switch is off',
      async (status) => {
        await keepOpenPasskey(prfSession());
        mockReloadSecret.mockRejectedValue(Object.assign(new Error('refused'), { statusCode: status }));
        expect(await restoreOpenPasskey()).toBeUndefined();
        expect(stored()).toBeUndefined();
        expect(mockKeysFromWords).not.toHaveBeenCalled();
      },
    );

    it.each([
      ['the network', new Error('offline')],
      ['a server error', Object.assign(new Error('down'), { statusCode: 503 })],
      ['a rate limit', Object.assign(new Error('slow down'), { statusCode: 429 })],
    ])('keeps the entry when wallet-api cannot hand out the secret (%s)', async (_name, error) => {
      await keepOpenPasskey(prfSession());
      mockReloadSecret.mockRejectedValue(error);
      expect(await restoreOpenPasskey()).toBeUndefined();
      expect(stored()).toBeDefined();
      expect(mockKeysFromWords).not.toHaveBeenCalled();
    });

    it('keeps the entry when wallet-api answers a secret of another form', async () => {
      await keepOpenPasskey(prfSession());
      mockReloadSecret.mockResolvedValue({ secret: `${SECRET}=` });
      expect(await restoreOpenPasskey()).toBeUndefined();
      expect(stored()).toBeDefined();
    });

    it('keeps the entry when wallet-api does not hand out the secret in time', async () => {
      await keepOpenPasskey(prfSession());
      mockReloadSecret.mockReturnValue(new Promise(() => undefined));
      const realSetTimeout = global.setTimeout;
      jest
        .spyOn(global, 'setTimeout')
        .mockImplementation(((handler: () => void, ms?: number) =>
          realSetTimeout(handler, ms === RESTORE_CHECK_MS ? 0 : ms)) as typeof setTimeout);
      expect(await restoreOpenPasskey()).toBeUndefined();
      expect(stored()).toBeDefined();
    });

    // wallet-api hands out the secret of the session, so another secret means the entry is not of this session.
    it('removes an entry that the secret wallet-api hands out does not open', async () => {
      await keepOpenPasskey(prfSession());
      mockReloadSecret.mockResolvedValue({ secret: OTHER_SECRET });
      expect(await restoreOpenPasskey()).toBeUndefined();
      expect(stored()).toBeUndefined();
      expect(mockKeysFromWords).not.toHaveBeenCalled();
    });

    it('opens nothing when a lock comes while wallet-api hands out the secret', async () => {
      await keepOpenPasskey(prfSession());
      let answer: (value: unknown) => void = () => undefined;
      mockReloadSecret.mockReturnValue(new Promise((resolve) => (answer = resolve)));
      const restoring = restoreOpenPasskey();
      await settle(() => mockReloadSecret.mock.calls.length > 1);
      void forgetOpenPasskey();
      answer({ secret: SECRET });
      expect(await restoring).toBeUndefined();
      expect(mockKeysFromWords).not.toHaveBeenCalled();
    });

    it('asks for no secret when it opens a kept password wallet', async () => {
      await keepOpenPasskey({
        ...prfSession(),
        password: { lock: jest.fn() } as unknown as NonNullable<OpenPasskey['password']>,
      });
      expect(await restoreOpenPasskey()).toBeDefined();
      expect(mockReloadSecret).not.toHaveBeenCalled();
    });

    it('restores nothing and loads nothing of the wallet while the switch walletReload is off', async () => {
      await keepOpenPasskey(prfSession());
      FeatureFlags.walletReload = false;
      expect(await restoreOpenPasskey()).toBeUndefined();
      expect(mockClientLoads).toBe(0);
      expect(mockCredentials).not.toHaveBeenCalled();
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

    // A DFX logout (lockOpenPasskey) while wallet-api checks the kept token: the logout wins.
    it('opens nothing when a lock comes while wallet-api checks the token', async () => {
      await keepOpenPasskey(prfSession());
      let answer: (value: unknown) => void = () => undefined;
      mockCredentials.mockReturnValue(new Promise((resolve) => (answer = resolve)));
      const restoring = restoreOpenPasskey();
      await settle(() => mockCredentials.mock.calls.length > 0);
      void forgetOpenPasskey();
      answer([]);
      expect(await restoring).toBeUndefined();
      expect(mockKeysFromWords).not.toHaveBeenCalled();
      await settle(() => stored() === undefined);
      expect(stored()).toBeUndefined();
    });

    it('opens no password wallet when a lock comes while wallet-api checks the token', async () => {
      await keepOpenPasskey({
        ...prfSession(),
        password: { lock: jest.fn() } as unknown as NonNullable<OpenPasskey['password']>,
      });
      let answer: (value: unknown) => void = () => undefined;
      mockCredentials.mockReturnValue(new Promise((resolve) => (answer = resolve)));
      const restoring = restoreOpenPasskey();
      await settle(() => mockCredentials.mock.calls.length > 0);
      void forgetOpenPasskey();
      answer([]);
      expect(await restoring).toBeUndefined();
    });

    it('wipes the keys when a lock comes while they are derived', async () => {
      await keepOpenPasskey(prfSession());
      const keys = ring();
      mockKeysFromWords.mockImplementation(() => {
        void forgetOpenPasskey();
        return keys;
      });
      expect(await restoreOpenPasskey()).toBeUndefined();
      expect(keys.wipe).toHaveBeenCalledTimes(1);
    });

    it('removes the restored entry when it ends while the page stays open', async () => {
      await keepOpenPasskey(prfSession(jwt({ exp: Date.now() / 1000 + 0.4 })));
      expect(await restoreOpenPasskey()).toBeDefined();
      await settle(() => stored() === undefined);
      expect(stored()).toBeUndefined();
    });

    it('removes the restored entry of a password wallet when it ends', async () => {
      await keepOpenPasskey({
        ...prfSession(jwt({ exp: Date.now() / 1000 + 0.4 })),
        password: { lock: jest.fn() } as unknown as NonNullable<OpenPasskey['password']>,
      });
      expect(await restoreOpenPasskey()).toBeDefined();
      await settle(() => stored() === undefined);
      expect(stored()).toBeUndefined();
    });
  });

  describe('at the start of the app', () => {
    it('removes an entry that ended, without ending a session', async () => {
      installReloadPersistence()();
      await keepOpenPasskey(prfSession());
      window.localStorage.setItem(RELOAD_MARKER, String(Date.now() - 1));
      mockLogout.mockClear();
      installReloadPersistence();
      await settle(() => stored() === undefined);
      expect(stored()).toBeUndefined();
      expect(window.localStorage.getItem(RELOAD_MARKER)).toBeNull();
      expect(mockLogout).not.toHaveBeenCalled();
    });

    it('removes an entry whose marker cannot be read', async () => {
      installReloadPersistence()();
      await keepOpenPasskey(prfSession());
      window.localStorage.setItem(RELOAD_MARKER, 'garbage');
      installReloadPersistence();
      await settle(() => stored() === undefined);
      expect(stored()).toBeUndefined();
    });

    it('keeps a valid entry until it ends', async () => {
      installReloadPersistence()();
      await keepOpenPasskey(prfSession());
      window.localStorage.setItem(RELOAD_MARKER, String(Date.now() + 300));
      installReloadPersistence();
      await settle();
      expect(stored()).toBeDefined();
      await settle(() => stored() === undefined);
      expect(stored()).toBeUndefined();
    });

    it('removes an entry and ends its session at the start while the switch walletReload is off', async () => {
      installReloadPersistence()();
      const session = prfSession();
      await keepOpenPasskey(session);
      FeatureFlags.walletReload = false;
      installReloadPersistence();
      await settle(() => stored() === undefined);
      expect(stored()).toBeUndefined();
      expect(window.localStorage.getItem(RELOAD_MARKER)).toBeNull();
      expect(mockLogout).toHaveBeenCalledWith(session.token);
    });

    it('keeps nothing while the switch walletReload is off, and loads only for the sign-in signal', async () => {
      installReloadPersistence()();
      FeatureFlags.walletReload = false;
      const off = installReloadPersistence();
      expect(installReloadPersistence()).toBe(off);
      const session = prfSession();
      setOpenPasskey(session);
      await settle(() => mockActivity.mock.calls.length > 0);
      await settle();
      expect(mockStore.set).not.toHaveBeenCalled();
      expect(window.localStorage.getItem(RELOAD_MARKER)).toBeNull();
      // The only load is the one of wallet-api's activity signal of the sign-in.
      expect(mockDeviceLoads).toBe(1);
      expect(mockActivity.mock.calls).toEqual([[session.token]]);
      setOpenPasskey(undefined);
      off();
      FeatureFlags.walletReload = true;
      installReloadPersistence();
    });

    it('does nothing without a marker', async () => {
      installReloadPersistence()();
      installReloadPersistence();
      await settle();
      expect(mockDeviceLoads).toBe(0);
    });

    it('works without localStorage', async () => {
      const getItem = jest.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
        throw new Error('denied');
      });
      const setItem = jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
        throw new Error('denied');
      });
      await keepOpenPasskey(prfSession());
      expect(stored()).toBeDefined();
      // Without a readable marker a removal still removes the entry.
      await forgetOpenPasskey();
      expect(stored()).toBeUndefined();
      getItem.mockRestore();
      setItem.mockRestore();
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

  // SEC-260: a kept entry ends after RELOAD_IDLE_MS while no page holds its wallet open, also when the tab was closed;
  // wallet-api's refusal of the secret ends the session in the app as well.
  describe('idle limit', () => {
    const active = () => window.localStorage.getItem(RELOAD_ACTIVE);
    // One activity of the user on the page, as the browser dispatches it (the listener captures on the window).
    const act = (name: (typeof ACTIVITY_EVENTS)[number] = 'pointerdown') =>
      document.body.dispatchEvent(new Event(name, { bubbles: true }));
    // Lets the signal's dynamic loads run; a real timer, since some tests fix Date.now.
    const flush = () => new Promise((resolve) => setTimeout(resolve, 20));
    const hidden = (value: boolean) => jest.spyOn(document, 'hidden', 'get').mockReturnValue(value);
    // A sign-in opens `session` on this page: its entry is kept and its sign-in signal sent; the mock then starts empty.
    const openKept = async (session: OpenPasskey) => {
      setOpenPasskey(session);
      await settle(() => stored() !== undefined && mockActivity.mock.calls.length > 0);
      await flush();
      mockActivity.mockClear();
    };

    it('is the idle lock of the open wallet, 15 minutes', () => {
      expect(RELOAD_IDLE_MS).toBe(WALLET_IDLE_MS);
      expect(RELOAD_IDLE_MS).toBe(15 * 60_000);
      expect(RELOAD_ACTIVE_STEP_MS * 10).toBeLessThanOrEqual(RELOAD_IDLE_MS);
    });

    it('starts the idle time at the sign-in and removes it with the entry; nothing secret in it', async () => {
      const now = 1_800_000_000_000;
      jest.spyOn(Date, 'now').mockReturnValue(now);
      const session = prfSession(jwt({ exp: now / 1000 + 3600 }));
      await keepOpenPasskey(session);
      expect(active()).toBe(String(now));
      await forgetOpenPasskey();
      expect(active()).toBeNull();
    });

    it('opens an entry within the limit and removes one at the limit with its session, before asking wallet-api', async () => {
      const now = 1_800_000_000_000;
      const clock = jest.spyOn(Date, 'now').mockReturnValue(now);
      const session = prfSession(jwt({ exp: now / 1000 + 3600 }));
      await keepOpenPasskey(session);
      clock.mockReturnValue(now + RELOAD_IDLE_MS - 1);
      expect(await restoreOpenPasskey()).toBeDefined();
      // A restore is no activity (a browser restores tabs by itself): the limit still counts from the sign-in.
      expect(active()).toBe(String(now));

      await forgetOpenPasskey();
      clock.mockReturnValue(now);
      await keepOpenPasskey(session);
      mockCredentials.mockClear();
      mockReloadSecret.mockClear();
      mockLogout.mockClear();
      clock.mockReturnValue(now + RELOAD_IDLE_MS);
      expect(await restoreOpenPasskey()).toBeUndefined();
      expect(stored()).toBeUndefined();
      expect(window.localStorage.getItem(RELOAD_MARKER)).toBeNull();
      expect(active()).toBeNull();
      expect(mockLogout).toHaveBeenCalledWith(session.token);
      expect(mockCredentials).not.toHaveBeenCalled();
      expect(mockReloadSecret).not.toHaveBeenCalled();
    });

    it('removes a password entry at the limit as well', async () => {
      const now = 1_800_000_000_000;
      const clock = jest.spyOn(Date, 'now').mockReturnValue(now);
      await keepOpenPasskey({
        ...prfSession(jwt({ exp: now / 1000 + 3600 })),
        password: { lock: jest.fn() } as unknown as NonNullable<OpenPasskey['password']>,
      });
      clock.mockReturnValue(now + RELOAD_IDLE_MS);
      expect(await restoreOpenPasskey()).toBeUndefined();
      expect(stored()).toBeUndefined();
      expect(mockCredentials).not.toHaveBeenCalled();
    });

    it('counts an entry without a time of activity (an earlier build) or with an unreadable one as idle', async () => {
      const session = prfSession();
      await keepOpenPasskey(session);
      window.localStorage.removeItem(RELOAD_ACTIVE);
      expect(await restoreOpenPasskey()).toBeUndefined();
      expect(stored()).toBeUndefined();
      expect(mockLogout).toHaveBeenCalledWith(session.token);

      await keepOpenPasskey(prfSession());
      window.localStorage.setItem(RELOAD_ACTIVE, 'garbage');
      expect(await restoreOpenPasskey()).toBeUndefined();
      expect(stored()).toBeUndefined();
    });

    it('counts a time of activity that cannot be read as idle', async () => {
      await keepOpenPasskey(prfSession());
      const getItem = Storage.prototype.getItem;
      jest.spyOn(Storage.prototype, 'getItem').mockImplementation(function (this: Storage, key: string) {
        if (key === RELOAD_ACTIVE) throw new Error('denied');
        return getItem.call(this, key);
      });
      expect(await restoreOpenPasskey()).toBeUndefined();
      expect(stored()).toBeUndefined();
    });

    it.each([401, 403])(
      'ends the session when wallet-api refuses the secret (%i), e.g. after its idle limit',
      async (status) => {
        const session = prfSession();
        await keepOpenPasskey(session);
        mockReloadSecret.mockRejectedValue(Object.assign(new Error('refused'), { statusCode: status }));
        expect(await restoreOpenPasskey()).toBeUndefined();
        expect(stored()).toBeUndefined();
        expect(window.localStorage.getItem(RELOAD_MARKER)).toBeNull();
        await settle(() => mockLogout.mock.calls.length > 0);
        expect(mockLogout).toHaveBeenCalledWith(session.token);
      },
    );

    it('ends the session when the secret wallet-api hands out does not open the entry', async () => {
      const session = prfSession();
      await keepOpenPasskey(session);
      mockReloadSecret.mockResolvedValue({ secret: OTHER_SECRET });
      expect(await restoreOpenPasskey()).toBeUndefined();
      expect(stored()).toBeUndefined();
      await settle(() => mockLogout.mock.calls.length > 0);
      expect(mockLogout).toHaveBeenCalledWith(session.token);
    });

    it('writes nothing while a wallet is merely open: no timer keeps the entry active', async () => {
      installReloadPersistence()();
      const intervals = jest.spyOn(global, 'setInterval');
      installReloadPersistence();
      const now = 1_800_000_000_000;
      const clock = jest.spyOn(Date, 'now').mockReturnValue(now);
      const session = prfSession(jwt({ exp: now / 1000 + 3600 }));
      setOpenPasskey(session);
      await settle(() => stored() !== undefined);
      expect(intervals.mock.calls.filter(([, ms]) => ms === RELOAD_ACTIVE_STEP_MS)).toEqual([]);
      // The page stays open without activity: the entry is idle 15 minutes after the sign-in.
      clock.mockReturnValue(now + RELOAD_IDLE_MS);
      expect(active()).toBe(String(now));
      expect(await restoreOpenPasskey()).toBeUndefined();
      expect(stored()).toBeUndefined();
      // Only the sign-in signalled wallet-api; the open page by itself sent nothing.
      expect(mockActivity).toHaveBeenCalledTimes(1);
      expect(mockActivity).toHaveBeenCalledWith(session.token);
    });

    it.each(ACTIVITY_EVENTS)(
      'writes the time of activity (%s) of the visible page that holds the entry and signals wallet-api',
      async (name) => {
        installReloadPersistence()();
        installReloadPersistence();
        const now = 1_800_000_000_000;
        const clock = jest.spyOn(Date, 'now').mockReturnValue(now);
        const session = prfSession(jwt({ exp: now / 1000 + 3600 }));
        await openKept(session);
        clock.mockReturnValue(now + RELOAD_ACTIVE_STEP_MS);
        act(name);
        expect(active()).toBe(String(now + RELOAD_ACTIVE_STEP_MS));
        await settle(() => mockActivity.mock.calls.length > 0);
        expect(mockActivity).toHaveBeenCalledTimes(1);
        expect(mockActivity).toHaveBeenCalledWith(session.token);
      },
    );

    it('writes and signals at most once per step, and extends the entry with every step of activity', async () => {
      installReloadPersistence()();
      installReloadPersistence();
      const now = 1_800_000_000_000;
      const clock = jest.spyOn(Date, 'now').mockReturnValue(now);
      const session = prfSession(jwt({ exp: now / 1000 + 3 * 3600 }));
      await openKept(session);
      // Within the step of the sign-in: nothing.
      clock.mockReturnValue(now + RELOAD_ACTIVE_STEP_MS - 1);
      act('keydown');
      await flush();
      expect(active()).toBe(String(now));
      expect(mockActivity).not.toHaveBeenCalled();
      // One hour of activity every 10 seconds: one write and one signal per step.
      let at = now;
      for (let t = 10_000; t <= 3_600_000; t += 10_000) {
        clock.mockReturnValue(now + t);
        act('wheel');
        if (now + t - at >= RELOAD_ACTIVE_STEP_MS) at = now + t;
        expect(active()).toBe(String(at));
      }
      await flush();
      expect(mockActivity).toHaveBeenCalledTimes(3_600_000 / RELOAD_ACTIVE_STEP_MS);
      // An hour after the sign-in the entry is not idle and opens.
      clock.mockReturnValue(now + 3_600_000 + RELOAD_IDLE_MS - 1);
      expect(await restoreOpenPasskey()).toBeDefined();
    });

    it('writes and signals nothing while the page is hidden, so a tab hidden for hours ends the entry', async () => {
      installReloadPersistence()();
      installReloadPersistence();
      const now = 1_800_000_000_000;
      const clock = jest.spyOn(Date, 'now').mockReturnValue(now);
      const session = prfSession(jwt({ exp: now / 1000 + 6 * 3600 }));
      await openKept(session);
      hidden(true);
      for (let t = RELOAD_ACTIVE_STEP_MS; t <= 3 * 3_600_000; t += RELOAD_ACTIVE_STEP_MS) {
        clock.mockReturnValue(now + t);
        act();
      }
      await flush();
      expect(active()).toBe(String(now));
      expect(mockActivity).not.toHaveBeenCalled();
      // The browser crashes or closes; the next load hours later asks for the passkey.
      hidden(false);
      expect(await restoreOpenPasskey()).toBeUndefined();
      expect(stored()).toBeUndefined();
      expect(mockLogout).toHaveBeenCalledWith(session.token);
      expect(mockCredentials).not.toHaveBeenCalled();
    });

    it('counts a crash after activity at T from T: the entry opens until T + 15 minutes and is removed at it', async () => {
      installReloadPersistence()();
      installReloadPersistence();
      const now = 1_800_000_000_000;
      const clock = jest.spyOn(Date, 'now').mockReturnValue(now);
      const session = prfSession(jwt({ exp: now / 1000 + 3 * 3600 }));
      await keepOpenPasskey(session);
      const t = now + 40 * 60_000;
      clock.mockReturnValue(now + 10 * 60_000);
      act();
      clock.mockReturnValue(now + 20 * 60_000);
      act();
      clock.mockReturnValue(now + 30 * 60_000);
      act();
      clock.mockReturnValue(t);
      act('touchstart');
      expect(active()).toBe(String(t));
      // The page crashes at T: nothing runs any more. A reload just before T + 15 minutes opens the wallet.
      clock.mockReturnValue(t + RELOAD_IDLE_MS - 1);
      expect(await restoreOpenPasskey()).toBeDefined();
      // The restore was no activity: at T + 15 minutes the entry is idle and goes with its session.
      clock.mockReturnValue(t + RELOAD_IDLE_MS);
      mockLogout.mockClear();
      expect(await restoreOpenPasskey()).toBeUndefined();
      expect(stored()).toBeUndefined();
      expect(active()).toBeNull();
      expect(mockLogout).toHaveBeenCalledWith(session.token);
    });

    it('never revives an idle entry, writes nothing without a kept entry or marker, and replaces a time ahead', async () => {
      installReloadPersistence()();
      installReloadPersistence();
      const now = 1_800_000_000_000;
      const clock = jest.spyOn(Date, 'now').mockReturnValue(now);
      const session = prfSession(jwt({ exp: now / 1000 + 3 * 3600 }));
      await keepOpenPasskey(session);
      // A time ahead of now (a clock that was set back) is replaced by the first activity.
      window.localStorage.setItem(RELOAD_ACTIVE, String(now + 3_600_000));
      act();
      expect(active()).toBe(String(now));
      // Activity after the limit does not make the entry live again (wallet-api has erased its secret).
      clock.mockReturnValue(now + RELOAD_IDLE_MS);
      act();
      expect(active()).toBe(String(now));
      // Without the marker (signed out in another tab) nothing is written.
      window.localStorage.setItem(RELOAD_ACTIVE, String(now + RELOAD_IDLE_MS - RELOAD_ACTIVE_STEP_MS));
      window.localStorage.removeItem(RELOAD_MARKER);
      act();
      expect(active()).toBe(String(now + RELOAD_IDLE_MS - RELOAD_ACTIVE_STEP_MS));
      // A page that holds no kept entry (another tab holds it, or none) writes nothing.
      await forgetOpenPasskey();
      window.localStorage.setItem(RELOAD_MARKER, String(now + 3_600_000));
      window.localStorage.setItem(RELOAD_ACTIVE, String(now));
      clock.mockReturnValue(now + RELOAD_ACTIVE_STEP_MS);
      act();
      expect(active()).toBe(String(now));
      // No wallet session is open on this page: no signal either.
      await flush();
      expect(mockActivity).not.toHaveBeenCalled();
    });

    it('signals for every open session also while walletReload is off, and keeps no time of activity', async () => {
      installReloadPersistence()();
      FeatureFlags.walletReload = false;
      installReloadPersistence();
      try {
        const now = 1_800_000_000_000;
        const clock = jest.spyOn(Date, 'now').mockReturnValue(now);
        const session = prfSession(jwt({ exp: now / 1000 + 3600 }));
        setOpenPasskey(session);
        // The sign-in signals at once; a change of the same session is no new opening.
        await settle(() => mockActivity.mock.calls.length > 0);
        setOpenPasskey({ ...session });
        clock.mockReturnValue(now + RELOAD_ACTIVE_STEP_MS);
        act('keydown');
        await settle(() => mockActivity.mock.calls.length > 1);
        await flush();
        expect(mockActivity.mock.calls).toEqual([[session.token], [session.token]]);
        // Hidden: nothing.
        hidden(true);
        clock.mockReturnValue(now + 2 * RELOAD_ACTIVE_STEP_MS);
        act();
        await flush();
        expect(mockActivity).toHaveBeenCalledTimes(2);
        expect(active()).toBeNull();
        expect(stored()).toBeUndefined();
      } finally {
        setOpenPasskey(undefined);
        installReloadPersistence()();
        FeatureFlags.walletReload = true;
        installReloadPersistence();
      }
    });

    it('signals for an open session whose entry could not be written, and on a clock set back', async () => {
      installReloadPersistence()();
      installReloadPersistence();
      const now = 1_800_000_000_000;
      const clock = jest.spyOn(Date, 'now').mockReturnValue(now);
      mockStore.set.mockRejectedValue(new Error('quota'));
      const session = prfSession(jwt({ exp: now / 1000 + 3600 }));
      setOpenPasskey(session);
      await settle(() => mockActivity.mock.calls.length > 0);
      await flush();
      expect(stored()).toBeUndefined();
      expect(mockActivity.mock.calls).toEqual([[session.token]]);
      // Within the step of the sign-in signal: nothing.
      clock.mockReturnValue(now + RELOAD_ACTIVE_STEP_MS - 1);
      act();
      await flush();
      expect(mockActivity).toHaveBeenCalledTimes(1);
      clock.mockReturnValue(now + RELOAD_ACTIVE_STEP_MS);
      act();
      // A clock set back signals at once.
      clock.mockReturnValue(now - 60_000);
      act();
      await settle(() => mockActivity.mock.calls.length > 2);
      await flush();
      expect(mockActivity.mock.calls).toEqual([[session.token], [session.token], [session.token]]);
      expect(stored()).toBeUndefined();
      setOpenPasskey(undefined);
    });

    it('sends no signal when a restore opens the kept session, only on the activity after it', async () => {
      installReloadPersistence()();
      installReloadPersistence();
      const now = 1_800_000_000_000;
      const clock = jest.spyOn(Date, 'now').mockReturnValue(now);
      // A token no other test signalled on this page, so the first signal of it is the one after the restore.
      await keepOpenPasskey(prfSession(jwt({ exp: now / 1000 + 4 * 3600 })));
      clock.mockReturnValue(now + 60_000);
      const restored = await restoreOpenPasskey();
      expect(restored).toBeDefined();
      setOpenPasskey(restored);
      await flush();
      expect(mockActivity).not.toHaveBeenCalled();
      act();
      await settle(() => mockActivity.mock.calls.length > 0);
      expect(mockActivity).toHaveBeenCalledWith(restored?.token);
      setOpenPasskey(undefined);
    });

    it('ignores a refused or failed activity signal (a wallet-api without the route answers 404)', async () => {
      installReloadPersistence()();
      installReloadPersistence();
      const now = 1_800_000_000_000;
      const clock = jest.spyOn(Date, 'now').mockReturnValue(now);
      const session = prfSession(jwt({ exp: now / 1000 + 3600 }));
      mockActivity.mockRejectedValue(Object.assign(new Error('not found'), { statusCode: 404 }));
      await openKept(session);
      clock.mockReturnValue(now + RELOAD_ACTIVE_STEP_MS);
      act();
      await settle(() => mockActivity.mock.calls.length > 0);
      await flush();
      expect(active()).toBe(String(now + RELOAD_ACTIVE_STEP_MS));
      expect(stored()).toBeDefined();
      expect(window.localStorage.getItem(RELOAD_MARKER)).not.toBeNull();
    });

    it('stops listening when the persistence is uninstalled', async () => {
      installReloadPersistence()();
      const now = 1_800_000_000_000;
      const clock = jest.spyOn(Date, 'now').mockReturnValue(now);
      await keepOpenPasskey(prfSession(jwt({ exp: now / 1000 + 3600 })));
      clock.mockReturnValue(now + RELOAD_ACTIVE_STEP_MS);
      act();
      expect(active()).toBe(String(now));
      installReloadPersistence();
    });

    it('removes an idle entry at the start of the app without ending its session', async () => {
      installReloadPersistence()();
      const session = prfSession();
      await keepOpenPasskey(session);
      window.localStorage.setItem(RELOAD_ACTIVE, String(Date.now() - RELOAD_IDLE_MS));
      mockLogout.mockClear();
      installReloadPersistence();
      await settle(() => stored() === undefined);
      expect(stored()).toBeUndefined();
      expect(window.localStorage.getItem(RELOAD_MARKER)).toBeNull();
      expect(window.localStorage.getItem(RELOAD_ACTIVE)).toBeNull();
      await flush();
      // The tab that holds the open wallet may have a user who is back (the stored time lags by up to one step).
      expect(mockLogout).not.toHaveBeenCalled();
    });

    it('removes the entry at the start of the app once it becomes idle, without ending its session', async () => {
      installReloadPersistence()();
      const session = prfSession();
      await keepOpenPasskey(session);
      // 300 ms left of the idle time.
      window.localStorage.setItem(RELOAD_ACTIVE, String(Date.now() - RELOAD_IDLE_MS + 300));
      mockLogout.mockClear();
      installReloadPersistence();
      await settle();
      expect(stored()).toBeDefined();
      await settle(() => stored() === undefined);
      expect(stored()).toBeUndefined();
      await flush();
      expect(mockLogout).not.toHaveBeenCalled();
    });

    it('leaves the session of the other tab live after a pause of 14:30 to 15:00 there, and its entry ends at the idle end', async () => {
      // Tab A holds the open wallet: its user was last active at `last`, but the stored time is the one written a step
      // earlier (`written`), because tab A writes at most once per step. Tab B is this page, started meanwhile: its
      // timer fires at the stored idle end, which is 14:30 to 15:00 after the user's real last activity.
      installReloadPersistence()();
      const session = prfSession();
      await keepOpenPasskey(session);
      const now = Date.now();
      const written = now - RELOAD_IDLE_MS + 300;
      const last = written + RELOAD_ACTIVE_STEP_MS - 1;
      window.localStorage.setItem(RELOAD_ACTIVE, String(written));
      mockLogout.mockClear();
      // This page starts as tab B: its start reads only the marker and the shared time.
      installReloadPersistence();
      await settle(() => stored() === undefined);
      const pause = Date.now() - last;
      expect(pause).toBeGreaterThanOrEqual(RELOAD_IDLE_MS - RELOAD_ACTIVE_STEP_MS);
      expect(pause).toBeLessThan(RELOAD_IDLE_MS);
      // The entry is gone at the stored idle end (no reload opens it past the limit) ...
      expect(stored()).toBeUndefined();
      expect(window.localStorage.getItem(RELOAD_MARKER)).toBeNull();
      // ... and tab A's session was not ended: its user, back after less than 15 minutes, keeps a live wallet.
      await flush();
      expect(mockLogout).not.toHaveBeenCalled();
    });

    it('ends the session at the start of the app when the marker ended before the idle end', async () => {
      installReloadPersistence()();
      const session = prfSession();
      await keepOpenPasskey(session);
      // The marker ends in 300 ms, the idle time much later: the end of the entry is the end of its session.
      window.localStorage.setItem(RELOAD_MARKER, String(Date.now() + 300));
      window.localStorage.setItem(RELOAD_ACTIVE, String(Date.now()));
      mockLogout.mockClear();
      installReloadPersistence();
      await settle(() => stored() === undefined);
      expect(stored()).toBeUndefined();
      await settle(() => mockLogout.mock.calls.length > 0);
      expect(mockLogout).toHaveBeenCalledWith(session.token);
    });

    it('runs the removal of a missing marker, as before, when the marker went before the idle end', async () => {
      installReloadPersistence()();
      const session = prfSession();
      await keepOpenPasskey(session);
      window.localStorage.setItem(RELOAD_ACTIVE, String(Date.now() - RELOAD_IDLE_MS + 100));
      installReloadPersistence();
      window.localStorage.removeItem(RELOAD_MARKER);
      mockLogout.mockClear();
      await settle(() => mockLogout.mock.calls.length > 0);
      // Without a marker the timer waits no longer: the session this page kept is ended, and nothing is waited for.
      expect(mockLogout).toHaveBeenCalledWith(session.token);
    });

    it('keeps the entry at the start of the app while the user is active in another tab', async () => {
      installReloadPersistence()();
      await keepOpenPasskey(prfSession());
      window.localStorage.setItem(RELOAD_ACTIVE, String(Date.now() - RELOAD_IDLE_MS + 300));
      installReloadPersistence();
      // Activity in the other tab moves the idle end before the timer of this page fires.
      window.localStorage.setItem(RELOAD_ACTIVE, String(Date.now()));
      await settle();
      await settle();
      expect(stored()).toBeDefined();
    });

    it('shows no display copy of an idle entry in the offline view', async () => {
      const session = prfSession();
      await keepOpenPasskey(session);
      const display: WalletDisplay = {
        v: DISPLAY_VERSION,
        accountId: 'account-1',
        syncedAt: 1_000,
        currency: 'CHF',
        network: 'regtest',
        total: 1,
      };
      await keepWalletDisplay(session, display);
      window.localStorage.setItem(RELOAD_ACTIVE, String(Date.now() - RELOAD_IDLE_MS));
      expect(await restoreWalletDisplay()).toBeUndefined();
      window.localStorage.setItem(RELOAD_ACTIVE, String(Date.now()));
      expect(await restoreWalletDisplay()).toBeDefined();
    });
  });

  // The display copy of the offline view (switch walletOfflineView): one entry beside the reload entry, for its account
  // only, replaced on every sync and removed with the reload entry.
  describe('display copy', () => {
    const DISPLAY = `${DISPLAY_NAMESPACE}/${DISPLAY_ENTRY}`;

    function copy(accountId = 'account-1', syncedAt = 1_000): WalletDisplay {
      return { v: DISPLAY_VERSION, accountId, syncedAt, currency: 'CHF', network: 'regtest', total: 12.5 };
    }

    function storedDisplay(): WalletDisplay | undefined {
      return mockStoreData.get(DISPLAY) as WalletDisplay | undefined;
    }

    async function keptSession(): Promise<OpenPasskey> {
      const session = prfSession();
      await keepOpenPasskey(session);
      return session;
    }

    async function keptPasswordSession(patch: Partial<OpenPasskey> = {}): Promise<OpenPasskey> {
      const session: OpenPasskey = {
        token: jwt({ exp: Math.floor(Date.now() / 1000) + 600 }),
        accountId: 'account-1',
        bitcoinNetwork: 'regtest',
        keys: ring(),
        password: { lock: jest.fn() } as unknown as NonNullable<OpenPasskey['password']>,
        ...patch,
      };
      await keepOpenPasskey(session);
      expect(stored()?.password).toBe(true);
      return session;
    }

    describe('of a password wallet', () => {
      it('is kept beside its entry like a PRF wallet while its device unlock is kept', async () => {
        const session = await keptPasswordSession();
        mockDeviceUnlockUntil.mockResolvedValue(new Date(Date.now() + 60_000));
        await keepWalletDisplay(session, copy());
        expect(storedDisplay()).toEqual(copy());
        expect(mockDeviceUnlockUntil).toHaveBeenCalledWith(session.token, 'account-1');
        // Replaced on the next sync, never merged; no word, key or token in it.
        await keepWalletDisplay(session, copy('account-1', 2_000));
        expect(storedDisplay()).toEqual(copy('account-1', 2_000));
        expect(JSON.stringify(storedDisplay())).not.toContain(session.token);
        // It goes with the entry on every lock, as a PRF wallet's.
        await forgetOpenPasskey(session.token);
        expect(stored()).toBeUndefined();
        expect(storedDisplay()).toBeUndefined();
      });

      it('is not kept while its device unlock is not kept, and a copy written before goes', async () => {
        const session = await keptPasswordSession();
        await keepWalletDisplay(session, copy());
        expect(storedDisplay()).toBeUndefined();
        expect(mockStore.set).toHaveBeenCalledTimes(1);

        // Kept while the device unlock is on; switched off ("Keep the wallet unlocked" off, or it ended), the next sync
        // removes it.
        mockDeviceUnlockUntil.mockResolvedValue(new Date(Date.now() + 60_000));
        await keepWalletDisplay(session, copy());
        expect(storedDisplay()).toEqual(copy());
        mockDeviceUnlockUntil.mockResolvedValue(undefined);
        await keepWalletDisplay(session, copy('account-1', 2_000));
        expect(storedDisplay()).toBeUndefined();

        // A device store that fails counts as not kept.
        mockDeviceUnlockUntil.mockRejectedValue(new Error('store'));
        await keepWalletDisplay(session, copy());
        expect(storedDisplay()).toBeUndefined();
        // The entry itself stays.
        expect(stored()?.token).toBe(session.token);
      });

      it('is not kept for a password session without its account', async () => {
        const session = await keptPasswordSession({ accountId: undefined });
        mockDeviceUnlockUntil.mockResolvedValue(new Date(Date.now() + 60_000));
        await keepWalletDisplay(session, { ...copy(), accountId: undefined as unknown as string });
        expect(storedDisplay()).toBeUndefined();
        expect(mockDeviceUnlockUntil).not.toHaveBeenCalled();
      });

      it('stays in the sweep only while its device unlock is kept', async () => {
        await keptPasswordSession();
        mockStoreData.set(DISPLAY, copy());
        mockDeviceUnlockUntil.mockResolvedValue(new Date(Date.now() + 60_000));
        await sweepDisplay();
        expect(storedDisplay()).toEqual(copy());
        mockDeviceUnlockUntil.mockResolvedValue(undefined);
        await sweepDisplay();
        expect(storedDisplay()).toBeUndefined();
      });
    });

    it('keeps the copy of the kept session beside its entry and replaces it on the next sync, never merged', async () => {
      const session = await keptSession();
      await keepWalletDisplay(session, { ...copy(), history: { list: 'bitcoin', rows: [], truncated: true } });
      expect(storedDisplay()).toMatchObject({ accountId: 'account-1', syncedAt: 1_000 });
      await keepWalletDisplay(session, copy('account-1', 2_000));
      expect(storedDisplay()).toEqual(copy('account-1', 2_000));
      // Nothing of the session is in the copy.
      expect(JSON.stringify(storedDisplay())).not.toContain(session.token);
    });

    it('keeps nothing while a switch is off, for a session this page did not keep, or of another account', async () => {
      const session = await keptSession();
      FeatureFlags.walletOfflineView = false;
      await keepWalletDisplay(session, copy());
      FeatureFlags.walletOfflineView = true;
      FeatureFlags.walletReload = false;
      await keepWalletDisplay(session, copy());
      FeatureFlags.walletReload = true;
      await keepWalletDisplay(prfSession(jwt({ exp: Date.now() / 1000 + 60 })), copy());
      await keepWalletDisplay(session, copy('account-2'));
      expect(storedDisplay()).toBeUndefined();
    });

    it('keeps nothing when the reload entry could not be kept', async () => {
      mockReloadSecret.mockRejectedValue(new Error('offline'));
      const session = await keptSession();
      expect(stored()).toBeUndefined();
      await keepWalletDisplay(session, copy());
      expect(storedDisplay()).toBeUndefined();
    });

    it('does not write the copy of a session signed out meanwhile, and removes one written during the sign-out', async () => {
      const session = await keptSession();
      const queued = keepWalletDisplay(session, copy());
      const signedOut = forgetOpenPasskey();
      await Promise.all([queued, signedOut]);
      expect(storedDisplay()).toBeUndefined();

      const next = await keptSession();
      mockStore.set.mockImplementationOnce(async (namespace: string, key: string, value: unknown) => {
        mockStoreData.set(`${namespace}/${key}`, value);
        void forgetOpenPasskey();
      });
      await keepWalletDisplay(next, copy());
      await forgetOpenPasskey();
      expect(storedDisplay()).toBeUndefined();
    });

    it('is removed by every lock, with the copy in memory', async () => {
      const session = await keptSession();
      await keepWalletDisplay(session, copy());
      showWalletDisplay({ token: session.token, display: copy() });
      await forgetOpenPasskey();
      expect(storedDisplay()).toBeUndefined();
      expect(getWalletDisplay()).toBeUndefined();
    });

    it('is removed when a newer session is kept (account switch)', async () => {
      const session = await keptSession();
      await keepWalletDisplay(session, copy());
      await keepOpenPasskey({ ...prfSession(jwt({ exp: Date.now() / 1000 + 90 })), accountId: 'account-2' });
      expect(storedDisplay()).toBeUndefined();
    });

    it('stays with another tab entry of its account and goes with one of another account', async () => {
      const session = await keptSession();
      await keepWalletDisplay(session, copy());
      // Another tab kept a newer session of the same account meanwhile: this page's sign-out leaves its entry and copy.
      mockStoreData.set(ENTRY, { ...stored(), token: 'other-tab' });
      await forgetOpenPasskey(session.token);
      expect(storedDisplay()).toBeDefined();
      // Of another account: the copy goes.
      mockStoreData.set(ENTRY, { ...stored(), accountId: 'account-2' });
      await forgetOpenPasskey('ended-elsewhere');
      expect(storedDisplay()).toBeUndefined();
      // No entry left at all: a copy goes as well.
      mockStoreData.delete(ENTRY);
      mockStoreData.set(DISPLAY, copy());
      await forgetOpenPasskey('ended-elsewhere');
      expect(storedDisplay()).toBeUndefined();
    });

    it('is removed with an entry that ended or that wallet-api refuses', async () => {
      const session = await keptSession();
      await keepWalletDisplay(session, copy());
      mockCredentials.mockRejectedValue({ statusCode: 401 });
      expect(await restoreOpenPasskey()).toBeUndefined();
      expect(restoreWasUnreachable()).toBe(false);
      expect(storedDisplay()).toBeUndefined();
    });

    it('is removed when the entry ends while the page is open', async () => {
      const session = prfSession(jwt({ exp: (Date.now() + 1_000) / 1000 }));
      await keepOpenPasskey(session);
      await keepWalletDisplay(session, copy());
      expect(storedDisplay()).toBeDefined();
      await settle(() => storedDisplay() === undefined);
      expect(storedDisplay()).toBeUndefined();
    });

    it('is removed at the start while the switch walletOfflineView is off; the reload entry stays', async () => {
      installReloadPersistence()();
      const session = await keptSession();
      await keepWalletDisplay(session, copy());
      FeatureFlags.walletOfflineView = false;
      installReloadPersistence();
      await settle(() => storedDisplay() === undefined);
      expect(storedDisplay()).toBeUndefined();
      expect(stored()).toBeDefined();
    });

    it('is removed with the entry at the start while the switch walletReload is off', async () => {
      installReloadPersistence()();
      const session = await keptSession();
      await keepWalletDisplay(session, copy());
      FeatureFlags.walletReload = false;
      installReloadPersistence();
      await settle(() => storedDisplay() === undefined);
      expect(storedDisplay()).toBeUndefined();
      installReloadPersistence()();
      FeatureFlags.walletReload = true;
      installReloadPersistence();
    });

    it('keeps no mark of its own in localStorage', async () => {
      const session = await keptSession();
      const before = JSON.stringify({ ...window.localStorage });
      await keepWalletDisplay(session, copy());
      expect(JSON.stringify({ ...window.localStorage })).toBe(before);
    });

    it('keeps at the start the copy of a valid reload entry of its account', async () => {
      installReloadPersistence()();
      const session = await keptSession();
      await keepWalletDisplay(session, copy());
      installReloadPersistence();
      await sweepDisplay();
      expect(storedDisplay()).toEqual(copy());
    });

    it('loads nothing at the start without a marker; the sweep of the wallet entry removes a copy left behind', async () => {
      installReloadPersistence()();
      const session = await keptSession();
      await keepWalletDisplay(session, copy());
      // The sign-out cleared the reload marker at once; the page ended before the queued removal ran.
      window.localStorage.removeItem(RELOAD_MARKER);
      mockDeviceLoads = 0;
      installReloadPersistence();
      await settle();
      expect(mockDeviceLoads).toBe(0);
      expect(storedDisplay()).toBeDefined();
      // The wallet entry loads (connect-passkey.tsx sweeps before a restore could read the copy).
      await sweepDisplay();
      expect(storedDisplay()).toBeUndefined();
      // The reload entry without its marker is left to the next restore, which ends its session.
      expect(stored()).toBeDefined();
    });

    it('sweeps at the start where a reload marker exists', async () => {
      installReloadPersistence()();
      await keptSession();
      mockStoreData.set(DISPLAY, copy('account-2'));
      installReloadPersistence();
      await settle(() => storedDisplay() === undefined);
      expect(storedDisplay()).toBeUndefined();
    });

    it('removes at the start a copy whose reload entry is gone, ended, unreadable or of another account', async () => {
      await keptSession();
      const entry = stored() as Record<string, unknown>;
      mockStoreData.set(DISPLAY, copy());
      mockStoreData.delete(ENTRY);
      await sweepDisplay();
      expect(storedDisplay()).toBeUndefined();

      for (const left of [{ ...entry, expiresAt: Date.now() - 1 }, { v: 0 }, { ...entry, accountId: 'account-2' }]) {
        mockStoreData.set(ENTRY, left);
        mockStoreData.set(DISPLAY, copy());
        await sweepDisplay();
        expect(storedDisplay()).toBeUndefined();
      }

      mockStoreData.set(ENTRY, entry);
      mockStoreData.set(DISPLAY, copy());
      window.localStorage.setItem(RELOAD_MARKER, String(Date.now() - 1));
      await sweepDisplay();
      expect(storedDisplay()).toBeUndefined();
    });

    it('removes a copy left without its reload entry in the sweep while the switch walletReload is off', async () => {
      installReloadPersistence()();
      const session = await keptSession();
      await keepWalletDisplay(session, copy());
      window.localStorage.removeItem(RELOAD_MARKER);
      FeatureFlags.walletReload = false;
      installReloadPersistence();
      await sweepDisplay();
      expect(storedDisplay()).toBeUndefined();
      installReloadPersistence()();
      FeatureFlags.walletReload = true;
      installReloadPersistence();
    });

    it('removes at the start a copy that cannot be read, beside a valid entry of its account', async () => {
      const session = await keptSession();
      await keepWalletDisplay(session, copy());
      // The reload entry reads; the copy does not.
      mockStore.get
        .mockImplementationOnce(async (namespace: string, key: string) => mockStoreData.get(`${namespace}/${key}`))
        .mockRejectedValueOnce(new Error('store'));
      await sweepDisplay();
      expect(storedDisplay()).toBeUndefined();
      expect(stored()).toBeDefined();
    });

    it('removes at the start a copy of version 1 beside a valid reload entry of its account', async () => {
      await keptSession();
      mockStoreData.set(DISPLAY, { ...copy(), v: 1, history: { rows: [], truncated: false } });
      await sweepDisplay();
      expect(storedDisplay()).toBeUndefined();
    });

    it('removes at the start a copy whose reload entry cannot be read', async () => {
      await keptSession();
      mockStoreData.set(DISPLAY, copy());
      mockStore.get.mockRejectedValueOnce(new Error('store'));
      await sweepDisplay();
      expect(storedDisplay()).toBeUndefined();
    });

    // Another tab of this browser signs out, locks or signs in: the reload marker changes there, and the offline view of
    // a kept wallet in this tab ends, since the entry it was read from is gone or replaced.
    it('ends the offline view of a kept wallet when the reload marker changes in another tab', () => {
      const changed = (key: string | null) => window.dispatchEvent(new StorageEvent('storage', { key }));
      installReloadPersistence()();
      installReloadPersistence();
      showWalletDisplay({ entry: 'entry-token', end: 1, display: copy() });
      changed('dfx.srv.language');
      expect(getWalletDisplay()).toBeDefined();
      changed(RELOAD_MARKER);
      expect(getWalletDisplay()).toBeUndefined();
      // localStorage.clear() in another tab names no key.
      showWalletDisplay({ entry: 'entry-token', end: 1, display: copy() });
      changed(null);
      expect(getWalletDisplay()).toBeUndefined();
      // The copy of a session open in this tab stays: its own lock and the tab claim end it.
      setOpenPasskey({ token: 'open-token', bitcoinNetwork: 'regtest' });
      showWalletDisplay({ token: 'open-token', display: copy() });
      changed(RELOAD_MARKER);
      expect(getWalletDisplay()?.token).toBe('open-token');
      // Uninstalled, the persistence follows no other tab.
      installReloadPersistence()();
      setOpenPasskey(undefined);
      showWalletDisplay({ entry: 'entry-token', end: 1, display: copy() });
      changed(RELOAD_MARKER);
      expect(getWalletDisplay()).toBeDefined();
      installReloadPersistence();
    });

    // The lock of the offline view of a kept wallet (lockOfflineView) with the entry and the end restoreWalletDisplay read.
    describe('forgetRestoredEntry', () => {
      // The state of a page that loaded with a kept entry and its copy and opened nothing (the offline view): the entry,
      // the copy and the marker are there, and this page kept no session itself.
      async function restoredState(): Promise<{ session: OpenPasskey; end: number }> {
        const session = await keptSession();
        await keepWalletDisplay(session, copy());
        const entry = stored() as Record<string, unknown> & { expiresAt: number };
        const marker = window.localStorage.getItem(RELOAD_MARKER) as string;
        await forgetOpenPasskey();
        mockStoreData.set(ENTRY, entry);
        mockStoreData.set(DISPLAY, copy());
        window.localStorage.setItem(RELOAD_MARKER, marker);
        mockLogout.mockClear();
        return { session, end: entry.expiresAt };
      }

      it('clears the marker at once, so a reload right after opens nothing, also when the queued removal fails', async () => {
        const { session, end } = await restoredState();
        // The queued removal fails: the entry stays in the store.
        mockStore.delete.mockRejectedValueOnce(new Error('store'));
        const removal = forgetRestoredEntry(session.token, end);
        // At once, before the queue runs.
        expect(window.localStorage.getItem(RELOAD_MARKER)).toBeNull();
        await removal;
        expect(stored()).toBeDefined();
        // The next load does not open an entry without its marker; it removes it and ends its session.
        expect(await restoreOpenPasskey()).toBeUndefined();
        expect(stored()).toBeUndefined();
        expect(storedDisplay()).toBeUndefined();
        expect(mockLogout).toHaveBeenCalledWith(session.token);
      });

      it('removes the entry and its copy and ends its session', async () => {
        const { session, end } = await restoredState();
        await forgetRestoredEntry(session.token, end);
        expect(stored()).toBeUndefined();
        expect(storedDisplay()).toBeUndefined();
        expect(mockLogout).toHaveBeenCalledWith(session.token);
      });

      it("leaves the marker another tab set meanwhile, and that tab's entry", async () => {
        const { session, end } = await restoredState();
        // Another tab signed in: its entry and its marker replaced this one.
        const other = { ...(stored() as Record<string, unknown>), token: 'other-tab', expiresAt: end + 1000 };
        mockStoreData.set(ENTRY, other);
        window.localStorage.setItem(RELOAD_MARKER, String(end + 1000));
        await forgetRestoredEntry(session.token, end);
        expect(window.localStorage.getItem(RELOAD_MARKER)).toBe(String(end + 1000));
        expect(stored()?.token).toBe('other-tab');
      });
    });

    describe('restoreWalletDisplay', () => {
      it('reads the copy of the kept entry after wallet-api could not be reached', async () => {
        const session = await keptSession();
        await keepWalletDisplay(session, copy());
        mockCredentials.mockRejectedValue(new TypeError('Failed to fetch'));
        expect(await restoreOpenPasskey()).toBeUndefined();
        expect(restoreWasUnreachable()).toBe(true);
        // With the token of the entry it was read from, so its lock removes only that entry.
        expect(await restoreWalletDisplay()).toEqual({
          display: copy(),
          entry: session.token,
          end: stored()?.expiresAt,
        });
        // The entry and its copy stay for the next load.
        expect(stored()).toBeDefined();
      });

      // A password wallet equals a PRF wallet: with "Keep the wallet unlocked" kept, a reload opens it without its factor,
      // so its copy is kept and shown the same way. Only without the device unlock (a reload needs the password step)
      // does nothing show.
      it('reads the copy of a password wallet whose device unlock is kept, after wallet-api could not be reached', async () => {
        const session = await keptPasswordSession();
        mockDeviceUnlockUntil.mockResolvedValue(new Date(Date.now() + 60_000));
        await keepWalletDisplay(session, copy());
        expect(storedDisplay()).toEqual(copy());
        mockCredentials.mockRejectedValue(new TypeError('Failed to fetch'));
        expect(await restoreOpenPasskey()).toBeUndefined();
        expect(restoreWasUnreachable()).toBe(true);
        mockDeviceUnlockUntil.mockClear();
        expect(await restoreWalletDisplay()).toEqual({
          display: copy(),
          entry: session.token,
          end: stored()?.expiresAt,
        });
        // Read on the device for the entry's account, no request.
        expect(mockDeviceUnlockUntil).toHaveBeenCalledWith(session.token, 'account-1');
        expect(mockCredentials).toHaveBeenCalledTimes(1);
      });

      it('reads no copy of a password wallet whose device unlock is not kept, whatever the switch passwordWallet', async () => {
        await keptPasswordSession();
        // A copy that is there anyway (written while the device unlock was kept) is not read.
        mockStoreData.set(DISPLAY, copy());
        const passwordWallet = FeatureFlags.passwordWallet;
        for (const on of [true, false]) {
          FeatureFlags.passwordWallet = on;
          expect(await restoreWalletDisplay()).toBeUndefined();
        }
        FeatureFlags.passwordWallet = passwordWallet;
        // A device store that fails counts as not kept.
        mockDeviceUnlockUntil.mockRejectedValue(new Error('store'));
        expect(await restoreWalletDisplay()).toBeUndefined();
        // An entry without its account has no device unlock to read.
        mockDeviceUnlockUntil.mockResolvedValue(new Date(Date.now() + 60_000));
        mockDeviceUnlockUntil.mockClear();
        mockStoreData.set(ENTRY, { ...(stored() as Record<string, unknown>), accountId: undefined });
        mockStoreData.set(DISPLAY, { ...copy(), accountId: undefined });
        expect(await restoreWalletDisplay()).toBeUndefined();
        expect(mockDeviceUnlockUntil).not.toHaveBeenCalled();
      });

      it('counts a reload secret wallet-api could not answer as unreachable, and a restore that opens as not', async () => {
        await keptSession();
        mockReloadSecret.mockRejectedValue({ statusCode: 503 });
        expect(await restoreOpenPasskey()).toBeUndefined();
        expect(restoreWasUnreachable()).toBe(true);
        mockReloadSecret.mockResolvedValue({ secret: SECRET });
        expect(await restoreOpenPasskey()).toBeDefined();
        expect(restoreWasUnreachable()).toBe(false);
      });

      // The same test as the desk's (unreachableError): an answer of wallet-api that only says "not now" keeps the entry
      // but shows the sign-in, not the offline view.
      it.each([
        ['a server error', { statusCode: 500 }, false],
        ['a rate limit', { statusCode: 429 }, false],
        ['an unknown failure', new Error('unknown'), false],
        ['a gateway without answer', { statusCode: 502 }, true],
        ['a timeout', { statusCode: 408 }, true],
        ['the network', new TypeError('Load failed'), true],
        // As the wallet client gives it: DfxHttpClient wraps the browser's error into status 0 (an offline reload).
        ['the network through the wallet client', { statusCode: 0, message: 'Network error: Failed to fetch' }, true],
      ])('counts the token check failing with %s as unreachable like the desk', async (_name, error, unreachable) => {
        await keptSession();
        mockCredentials.mockRejectedValue(error);
        expect(await restoreOpenPasskey()).toBeUndefined();
        expect(stored()).toBeDefined();
        expect(restoreWasUnreachable()).toBe(unreachable);
      });

      it('counts a wallet-api that does not answer in time as unreachable', async () => {
        await keptSession();
        mockCredentials.mockReturnValue(new Promise(() => undefined));
        const realSetTimeout = global.setTimeout;
        jest
          .spyOn(global, 'setTimeout')
          .mockImplementation(((handler: () => void, ms?: number) =>
            realSetTimeout(handler, ms === RESTORE_CHECK_MS ? 0 : ms)) as typeof setTimeout);
        expect(await restoreOpenPasskey()).toBeUndefined();
        expect(stored()).toBeDefined();
        expect(restoreWasUnreachable()).toBe(true);
      });

      it('reads nothing while a switch is off, without a valid marker, entry or copy of its account', async () => {
        const session = await keptSession();
        await keepWalletDisplay(session, copy());
        FeatureFlags.walletOfflineView = false;
        expect(await restoreWalletDisplay()).toBeUndefined();
        FeatureFlags.walletOfflineView = true;
        FeatureFlags.walletReload = false;
        expect(await restoreWalletDisplay()).toBeUndefined();
        FeatureFlags.walletReload = true;
        expect(await restoreWalletDisplay()).toEqual({
          display: copy(),
          entry: session.token,
          end: stored()?.expiresAt,
        });

        const marker = window.localStorage.getItem(RELOAD_MARKER) as string;
        window.localStorage.setItem(RELOAD_MARKER, String(Date.now() - 1));
        expect(await restoreWalletDisplay()).toBeUndefined();
        window.localStorage.removeItem(RELOAD_MARKER);
        expect(await restoreWalletDisplay()).toBeUndefined();
        window.localStorage.setItem(RELOAD_MARKER, marker);

        mockStoreData.set(DISPLAY, copy('account-2'));
        expect(await restoreWalletDisplay()).toBeUndefined();
        mockStoreData.set(DISPLAY, { ...copy(), v: 0 });
        expect(await restoreWalletDisplay()).toBeUndefined();
        // A copy of version 1 (its history without the name of its list) is not shown.
        mockStoreData.set(DISPLAY, { ...copy(), v: 1, history: { rows: [], truncated: false } });
        expect(await restoreWalletDisplay()).toBeUndefined();

        const entry = stored() as Record<string, unknown>;
        mockStoreData.set(DISPLAY, copy());
        mockStoreData.set(ENTRY, { ...entry, expiresAt: Date.now() - 1 });
        expect(await restoreWalletDisplay()).toBeUndefined();
        mockStoreData.set(ENTRY, { v: 0 });
        expect(await restoreWalletDisplay()).toBeUndefined();
        mockStoreData.set(ENTRY, entry);
        mockStore.get.mockRejectedValueOnce(new Error('store'));
        expect(await restoreWalletDisplay()).toBeUndefined();
      });
    });
  });
});
