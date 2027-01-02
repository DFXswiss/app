// The open passkey wallet across a page reload (passkey-reload.ts): what this browser keeps, what it never keeps, and
// when the kept session opens again. WebCrypto is Node's own (real AES-GCM, real non-extractable keys); the device store
// is an in-memory store with the shape of the package's KeyValueStore; wallet-api answers through `mockCredentials`.
//
// The cases wait for real time (settle below), about 2 minutes one after another. So each function at the end of this
// file is run by a test file of its own, and Jest runs those side by side: src/__tests__/passkey-reload.test.ts
// (openPasskeyCases, displayCopyCases), passkey-reload-password.test.ts and passkey-reload-prf.test.ts (onOpenCases)
// and passkey-reload-idle.test.ts (idleLimitCases).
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
let mockDeviceFails = false;
// A plain counter: how often the device part of the wallet client was loaded.
let mockDeviceLoads = 0;
// Plain counters: how often the wallet client was built.
let mockClientLoads = 0;

jest.mock('../components/home/wallet/wallet-client', () => ({
  reloadDevice: () => {
    mockDeviceLoads += 1;
    if (mockDeviceFails) throw new Error('device');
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

// Switch walletPasskeyOnOpen and what passkey-opening.ts (tested on its own) answers for this load: the switch is off
// unless a case switches it on (the Jest setup resets mock implementations before every test, so `passkeyOnOpen`
// answers undefined, which is off), the end of the entry this load reloads, and whether a tab holds the wallet's lock.
jest.mock('../components/home/wallet/passkey-opening', () => ({
  passkeyOnOpen: jest.fn(),
  reloadedEntry: jest.fn(),
  walletHeldByATab: jest.fn(),
  markOpenTab: jest.fn(),
  clearOpenTabMark: jest.fn(),
  forgetReloadedEntry: jest.fn(),
}));

import * as opening from '../components/home/wallet/passkey-opening';
import { FeatureFlags } from '../config/feature-flags';
import {
  ACTIVITY_EVENTS,
  DISPLAY_ENTRY,
  DISPLAY_NAMESPACE,
  LOCK_RECHECKS,
  LOCK_RECHECK_MS,
  RELOAD_ACTIVE,
  RELOAD_ACTIVE_STEP_MS,
  RELOAD_ENTRY,
  RELOAD_ENTRY_LOCK,
  RELOAD_IDLE_MS,
  RELOAD_MARKER,
  RELOAD_MAX_MS,
  RELOAD_NAMESPACE,
  RELOAD_VERSION,
  REPLACED_SESSION_DELAY_MS,
  RESTORE_CHECK_MS,
  endReloadOfDocument,
  forgetOpenPasskey,
  forgetRestoredEntry,
  installReloadPersistence,
  keepOpenPasskey,
  forgetWalletDisplay,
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

// Seals words as keepOpenPasskey does: under the session's reload secret, then under a new non-extractable key.
async function sealWords(words: string, secret: Buffer): Promise<SealedRecord['seed']> {
  const inner = await webcrypto.subtle.importKey('raw', secret, 'AES-GCM', false, ['encrypt']);
  const innerIv = webcrypto.getRandomValues(new Uint8Array(12));
  const sealedWords = await webcrypto.subtle.encrypt(
    { name: 'AES-GCM', iv: innerIv },
    inner,
    new TextEncoder().encode(words),
  );
  const key = await webcrypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  const iv = webcrypto.getRandomValues(new Uint8Array(12));
  const data = await webcrypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, sealedWords);
  return { key: key as unknown as CryptoKey, iv, innerIv, data };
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

// A store or wallet-api answer a case holds and releases itself. The queue of passkey-reload.ts waits for it, so an
// answer that a failed assertion left held would block every later case: each one is released after its case at the
// latest (`atEnd`, in afterEach), so such a case fails alone, within the normal timeout.
const pendingAnswers: (() => void)[] = [];
function pending<T = unknown>(
  capture: (resolve: (value: T) => void, reject: (error: unknown) => void) => void,
  atEnd: (resolve: (value: T) => void, reject: (error: unknown) => void) => void,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    capture(resolve, reject);
    pendingAnswers.push(() => atEnd(resolve, reject));
  });
}

// Every function below starts with this: each case begins with an empty store and working answers.
function eachCaseStartsClean(): void {
  beforeEach(async () => {
    resetStore();
    setOpenPasskey(undefined);
    await forgetOpenPasskey();
    mockStoreData.clear();
    window.localStorage.clear();
    jest.clearAllMocks();
    resetStore();
    mockClientFails = false;
    mockDeviceFails = false;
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
    // The queue goes on with the released answers; the next case's beforeEach waits for it before it resets the store.
    for (const release of pendingAnswers.splice(0)) release();
    jest.restoreAllMocks();
  });

  afterAll(async () => {
    await forgetOpenPasskey();
    installReloadPersistence()();
  });
}

// The persistence listens from the first case on, as it does in the app and after openPasskeyCases.
function persistenceInstalled(): void {
  beforeAll(() => {
    installReloadPersistence();
  });
}

// Without the switch walletPasskeyOnOpen: what is kept, removed and opened again.
export function openPasskeyCases(): void {
  eachCaseStartsClean();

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
      mockReloadSecret.mockReturnValue(
        pending(
          (resolve) => (secretAnswer = resolve),
          (resolve) => resolve({ secret: SECRET }),
        ),
      );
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
      mockReloadSecret.mockReturnValue(
        pending(
          (resolve) => (secretAnswer = resolve),
          (resolve) => resolve({ secret: SECRET }),
        ),
      );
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
      mockReloadSecret.mockReturnValue(
        pending(
          (resolve) => (answer = resolve),
          (resolve) => resolve({ secret: SECRET }),
        ),
      );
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
      mockCredentials.mockReturnValue(
        pending(
          (resolve) => (answer = resolve),
          (resolve) => resolve([]),
        ),
      );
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
      mockCredentials.mockReturnValue(
        pending(
          (resolve) => (answer = resolve),
          (resolve) => resolve([]),
        ),
      );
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
}

// Switch walletPasskeyOnOpen (owner order of 2026-12-15): every opening asks for the passkey; only the reload of the
// tab that held the entry opens it. passkey-opening.ts decides what the load is; here it answers what each case needs.
// Every case runs twice: `plant` leaves the entry of a password wallet in one run and the entry of a PRF wallet (its
// words sealed under the test session's reload secret) in the other, so each removal and opening that reads a planted
// entry runs for both kinds.
export function onOpenCases(kind: 'password' | 'PRF'): void {
  eachCaseStartsClean();
  persistenceInstalled();

  describe(`switch walletPasskeyOnOpen, planted entries of a ${kind} wallet`, () => {
    const onOpen = opening as jest.Mocked<typeof opening>;
    const hide = (persisted: boolean) => window.dispatchEvent(Object.assign(new Event('pagehide'), { persisted }));
    const shownCopy = { v: DISPLAY_VERSION, accountId: 'account-1', syncedAt: 1, currency: 'chf', network: 'regtest' };

    // The words of a PRF entry, sealed anew for each case (beforeEach) as keepOpenPasskey seals them.
    let sealed: SealedRecord['seed'] | undefined;

    // What a closed tab left behind: a valid entry of the run's kind with its marker.
    function plant(token: string, end = Date.now() + 3_600_000, entryKind: typeof kind = kind): number {
      const kept = entryKind === 'PRF' ? { seed: sealed } : { password: true };
      mockStoreData.set(ENTRY, { v: RELOAD_VERSION, token, accountId: 'account-1', expiresAt: end, ...kept });
      window.localStorage.setItem(RELOAD_MARKER, String(end));
      // The user was active just now (SEC-260): the entry is not idle.
      window.localStorage.setItem(RELOAD_ACTIVE, String(Date.now()));
      return end;
    }

    // A new start of the app with the switch on.
    function start(): void {
      installReloadPersistence()();
      installReloadPersistence();
    }

    // The delayed end of a replaced session (REPLACED_SESSION_DELAY_MS): its timer is captured, so a case sees the state
    // before the delay ends and then lets it end. Every other timer runs as usual.
    function holdReplacedEnd(): { pending: () => number; end: () => void } {
      // A capture taken before (beforeEach) gives way to this one.
      if (jest.isMockFunction(global.setTimeout)) (global.setTimeout as unknown as jest.SpyInstance).mockRestore();
      const realSetTimeout = global.setTimeout;
      const ends: (() => void)[] = [];
      jest.spyOn(global, 'setTimeout').mockImplementation(((handler: () => void, ms?: number) => {
        if (ms !== REPLACED_SESSION_DELAY_MS) return realSetTimeout(handler, ms);
        ends.push(handler);
        return 0 as unknown as ReturnType<typeof setTimeout>;
      }) as typeof setTimeout);
      return { pending: () => ends.length, end: () => ends.splice(0).forEach((handler) => handler()) };
    }

    // Invariant B: every delayed end of a case is captured (a case that needs its own handle takes over the capture).
    let delay: ReturnType<typeof holdReplacedEnd>;

    // Invariant B: a session that is not this page's own does not end at once (`atOnce`: the sessions of this page that
    // do); its end waits for the delay, and then it ends.
    async function endsOnlyLater(atOnce: string[] = []): Promise<void> {
      await settle(() => delay.pending() > 0);
      expect(delay.pending()).toBeGreaterThan(0);
      expect(mockLogout.mock.calls.map(([token]) => token)).toEqual(atOnce);
      delay.end();
    }

    beforeEach(async () => {
      sealed = kind === 'PRF' ? await sealWords(WORDS, SECRET_BYTES) : undefined;
      onOpen.passkeyOnOpen.mockReturnValue(true);
      onOpen.reloadedEntry.mockReturnValue(undefined);
      onOpen.walletHeldByATab.mockResolvedValue(false);
      delay = holdReplacedEnd();
    });

    afterEach(() => {
      onOpen.passkeyOnOpen.mockReturnValue(false);
      start();
    });

    it('an opening removes the entry a closed tab left, with its display copy, and ends its session', async () => {
      plant('closed-tab');
      mockStoreData.set(`${DISPLAY_NAMESPACE}/${DISPLAY_ENTRY}`, shownCopy);
      start();
      await settle(() => stored() === undefined);
      await endsOnlyLater();
      await settle(() => mockLogout.mock.calls.length > 0);
      expect(stored()).toBeUndefined();
      expect(mockStoreData.get(`${DISPLAY_NAMESPACE}/${DISPLAY_ENTRY}`)).toBeUndefined();
      expect(window.localStorage.getItem(RELOAD_MARKER)).toBeNull();
      expect(mockLogout).toHaveBeenCalledWith('closed-tab');
      expect(onOpen.walletHeldByATab).toHaveBeenCalled();
    });

    it('an opening while another tab holds the wallet leaves that tab its entry and ends no session', async () => {
      onOpen.walletHeldByATab.mockResolvedValue(true);
      plant('open-in-other-tab');
      start();
      await settle();
      expect(stored()?.token).toBe('open-in-other-tab');
      expect(window.localStorage.getItem(RELOAD_MARKER)).not.toBeNull();
      expect(mockLogout).not.toHaveBeenCalled();
    });

    it('an opening ends no session this page opened while it asked for the lock', async () => {
      let answer: (held: boolean) => void = () => undefined;
      onOpen.walletHeldByATab.mockReturnValue(new Promise<boolean>((resolve) => (answer = resolve)));
      plant('closed-tab');
      start();
      const session = prfSession();
      await keepOpenPasskey(session);
      answer(false);
      await settle();
      expect(stored()?.token).toBe(session.token);
      expect(mockLogout).not.toHaveBeenCalledWith(session.token);
    });

    it('the reload of the tab that held the entry keeps it at the start, as walletReload does', async () => {
      const end = plant('kept');
      onOpen.reloadedEntry.mockReturnValue(end);
      start();
      await settle();
      expect(stored()?.token).toBe('kept');
      expect(mockLogout).not.toHaveBeenCalled();
      expect(onOpen.walletHeldByATab).not.toHaveBeenCalled();
    });

    it('a restore at an opening opens nothing, removes the entry, ends its session and asks wallet-api nothing', async () => {
      const session = prfSession();
      await keepOpenPasskey(session);
      expect(await restoreOpenPasskey()).toBeUndefined();
      expect(stored()).toBeUndefined();
      expect(window.localStorage.getItem(RELOAD_MARKER)).toBeNull();
      expect(mockLogout).toHaveBeenCalledWith(session.token);
      expect(mockCredentials).not.toHaveBeenCalled();
      expect(mockReloadSecret).toHaveBeenCalledTimes(1);
      expect(mockKeysFromWords).not.toHaveBeenCalled();
    });

    it('a restore at an opening removes only the entry whose marker it saw, as the start does', async () => {
      const end = plant('closed-tab');
      mockStoreData.set(ENTRY, { ...stored(), token: 'other-entry', expiresAt: end + 5 });
      expect(await restoreOpenPasskey()).toBeUndefined();
      await settle();
      expect(stored()?.token).toBe('other-entry');
      expect(window.localStorage.getItem(RELOAD_MARKER)).toBeNull();
      expect(mockLogout).not.toHaveBeenCalled();
      expect(mockCredentials).not.toHaveBeenCalled();
    });

    it('the reload of the tab that held the entry opens it without the passkey, also on the next reload', async () => {
      const session = prfSession();
      await keepOpenPasskey(session);
      const end = Number(window.localStorage.getItem(RELOAD_MARKER));
      onOpen.reloadedEntry.mockReturnValue(end);
      const keys = ring();
      mockKeysFromWords.mockReturnValue(keys);
      expect(await restoreOpenPasskey()).toMatchObject({ token: session.token, keys });
      expect(await restoreOpenPasskey()).toMatchObject({ token: session.token });
      expect(mockLogout).not.toHaveBeenCalled();
    });

    it('the reload of a tab that held another entry opens nothing of the entry kept since', async () => {
      const session = prfSession();
      await keepOpenPasskey(session);
      onOpen.reloadedEntry.mockReturnValue(Number(window.localStorage.getItem(RELOAD_MARKER)) + 1);
      expect(await restoreOpenPasskey()).toBeUndefined();
      expect(stored()).toBeUndefined();
      expect(mockLogout).toHaveBeenCalledWith(session.token);
      expect(mockCredentials).not.toHaveBeenCalled();
    });

    it('a password wallet opens nothing at an opening either, and its reload opens it locked as before', async () => {
      // A password wallet of a passkey: wallet-api lists that passkey (an empty list names an e-mail account, below).
      mockCredentials.mockResolvedValue([{ credentialId: 'cred' }]);
      const password = { lock: jest.fn() } as unknown as NonNullable<OpenPasskey['password']>;
      const session: OpenPasskey = { ...prfSession(), password };
      await keepOpenPasskey(session);
      const end = Number(window.localStorage.getItem(RELOAD_MARKER));
      onOpen.reloadedEntry.mockReturnValue(end);
      expect(await restoreOpenPasskey()).toEqual({
        token: session.token,
        credentialId: 'cred',
        accountId: 'account-1',
        bitcoinNetwork: 'regtest',
      });

      onOpen.reloadedEntry.mockReturnValue(undefined);
      expect(await restoreOpenPasskey()).toBeUndefined();
      expect(stored()).toBeUndefined();
      expect(mockLogout).toHaveBeenCalledWith(session.token);
    });

    // An e-mail account (DFXswiss/app#2065; owner decision of 2026-12-15) has no passkey: an opening removes its entry
    // like any other, so it falls to the sign-in and its password; the reload of its tab reopens it locked, with `email`.
    function emailSession(): OpenPasskey {
      return {
        ...prfSession(),
        credentialId: undefined,
        password: { lock: jest.fn() } as unknown as NonNullable<OpenPasskey['password']>,
        email: { address: 'person@example.com' },
      };
    }

    it('an opening removes the entry of an e-mail session and ends its session, and its restore opens nothing', async () => {
      const session = emailSession();
      await keepOpenPasskey(session);
      expect(await restoreOpenPasskey()).toBeUndefined();
      expect(stored()).toBeUndefined();
      expect(window.localStorage.getItem(RELOAD_MARKER)).toBeNull();
      expect(mockLogout).toHaveBeenCalledWith(session.token);
      // No token check ran: an opening reads nothing of the entry, also not what kind of account it is.
      expect(mockCredentials).not.toHaveBeenCalled();
    });

    it('the reload of the tab that held an e-mail session reopens it locked, with `email` and no address', async () => {
      const session = emailSession();
      await keepOpenPasskey(session);
      onOpen.reloadedEntry.mockReturnValue(Number(window.localStorage.getItem(RELOAD_MARKER)));
      const restored = await restoreOpenPasskey();
      expect(restored).toMatchObject({ token: session.token, accountId: 'account-1', email: {} });
      expect(restored?.keys).toBeUndefined();
      expect(restored?.email).toEqual({});
      expect(mockLogout).not.toHaveBeenCalled();
    });

    // Invariant A in keepOpenPasskey: a sign-out during the write removes only this session's own entry, read again.
    describe('a sign-out while the own entry is written', () => {
      function holdWrite(after: () => void = () => undefined): { written: () => void } {
        const hold = { written: () => undefined as void };
        mockStore.set.mockImplementationOnce(async (namespace: string, key: string, value: unknown) => {
          await new Promise<void>((resolve) => (hold.written = resolve));
          mockStoreData.set(`${namespace}/${key}`, value);
          after();
        });
        return hold;
      }

      it('removes what it wrote', async () => {
        const session = prfSession();
        const hold = holdWrite();
        const kept = keepOpenPasskey(session);
        await settle(() => mockStore.set.mock.calls.length > 0);
        const forgotten = forgetOpenPasskey(session.token);
        hold.written();
        await kept;
        expect(stored()).toBeUndefined();
        await forgotten;
        expect(mockLogout.mock.calls).toEqual([[session.token]]);
      });

      it('leaves an entry another tab wrote right after it', async () => {
        const session = prfSession();
        const hold = holdWrite(() => plant('other-tab-after-write'));
        const kept = keepOpenPasskey(session);
        await settle(() => mockStore.set.mock.calls.length > 0);
        const forgotten = forgetOpenPasskey(session.token);
        hold.written();
        await kept;
        await forgotten;
        expect(stored()?.token).toBe('other-tab-after-write');
        expect(mockLogout.mock.calls).toEqual([[session.token]]);
      });
    });

    // Invariant B: the offline view of this tab's reload holds that entry, so its lock ends the session at once.
    it("the lock of the offline view of this tab's reload ends that session at once", async () => {
      const end = plant('offline-view');
      onOpen.reloadedEntry.mockReturnValue(end);
      await forgetRestoredEntry('offline-view', end);
      await settle(() => mockLogout.mock.calls.length > 0);
      expect(stored()).toBeUndefined();
      expect(mockLogout.mock.calls).toEqual([['offline-view']]);
      expect(delay.pending()).toBe(0);
    });

    // Invariant A: an entry that is no record names no token; the restore holds the wallet's Web Lock, so it goes.
    it('the restore of the reload removes an entry that is no record and ends nothing', async () => {
      const end = plant('replaced-below');
      mockStoreData.set(ENTRY, { v: 1, token: 42 });
      onOpen.reloadedEntry.mockReturnValue(end);
      expect(await restoreOpenPasskey()).toBeUndefined();
      expect(stored()).toBeUndefined();
      expect(onOpen.walletHeldByATab).not.toHaveBeenCalled();
      expect(delay.pending()).toBe(0);
      expect(mockLogout).not.toHaveBeenCalled();
    });

    // A restore whose removal of a refused entry cannot load the device part: it is held and runs again once online,
    // and it ends no session (wallet-api refused it).
    it('runs the removal of a refused entry again once online and ends nothing', async () => {
      const end = plant('refused-offline');
      onOpen.reloadedEntry.mockReturnValue(end);
      mockCredentials.mockImplementationOnce(async () => {
        mockDeviceFails = true;
        throw Object.assign(new Error('Unauthorized'), { statusCode: 401 });
      });
      expect(await restoreOpenPasskey()).toBeUndefined();
      expect(stored()?.token).toBe('refused-offline');
      mockDeviceFails = false;
      window.dispatchEvent(new Event('online'));
      await settle(() => stored() === undefined);
      await settle();
      expect(delay.pending()).toBe(0);
      expect(mockLogout).not.toHaveBeenCalled();
    });

    // Invariant A in the restore: an entry wallet-api refused goes only while it is still the entry the restore read.
    it('a refused entry of the reload is removed; one another tab kept during the check stays', async () => {
      const end = plant('refused-reload');
      onOpen.reloadedEntry.mockReturnValue(end);
      const unauthorized = Object.assign(new Error('Unauthorized'), { statusCode: 401 });
      mockCredentials.mockRejectedValueOnce(unauthorized);
      expect(await restoreOpenPasskey()).toBeUndefined();
      expect(stored()).toBeUndefined();

      const again = plant('refused-again');
      onOpen.reloadedEntry.mockReturnValue(again);
      mockCredentials.mockImplementationOnce(async () => {
        plant('other-tab-during-check', Date.now() + 7_200_000);
        throw unauthorized;
      });
      expect(await restoreOpenPasskey()).toBeUndefined();
      expect(stored()?.token).toBe('other-tab-during-check');
      await settle();
      expect(delay.pending()).toBe(0);
      expect(mockLogout).not.toHaveBeenCalled();
    });

    // Review 2 on dfa12e69, defect 1 (Invariant C): the marker and the reload proof name an end the stored entry does not
    // have; the reload opens nothing, the entry goes (its session after the delay) and the sign-in shows.
    it('a reload whose marker and proof name another end than the stored entry opens nothing and removes it', async () => {
      const x = plant('closed-tab');
      window.localStorage.setItem(RELOAD_MARKER, String(x + 777));
      onOpen.reloadedEntry.mockReturnValue(x + 777);
      expect(await restoreOpenPasskey()).toBeUndefined();
      expect(mockCredentials).not.toHaveBeenCalled();
      expect(stored()).toBeUndefined();
      expect(window.localStorage.getItem(RELOAD_MARKER)).toBeNull();
      await endsOnlyLater();
      await settle(() => mockLogout.mock.calls.length > 0);
      expect(mockLogout.mock.calls).toEqual([['closed-tab']]);
    });

    // Invariant C with Invariant A: another tab signs in while the restore reads the store; its marker stays, and so does
    // the entry the restore read, since a tab keeps an entry now.
    it("a reload with another end leaves another tab's marker set while the store was read", async () => {
      const x = plant('closed-tab');
      window.localStorage.setItem(RELOAD_MARKER, String(x + 777));
      onOpen.reloadedEntry.mockReturnValue(x + 777);
      const other = String(Date.now() + 7_200_000);
      mockStore.get.mockImplementationOnce(async (namespace: string, key: string) => {
        window.localStorage.setItem(RELOAD_MARKER, other);
        return mockStoreData.get(`${namespace}/${key}`);
      });
      expect(await restoreOpenPasskey()).toBeUndefined();
      expect(mockCredentials).not.toHaveBeenCalled();
      await settle();
      expect(window.localStorage.getItem(RELOAD_MARKER)).toBe(other);
      expect(stored()?.token).toBe('closed-tab');
      expect(mockLogout).not.toHaveBeenCalled();
    });

    // Review 2 on 3543ceb8, defect 1: a removal of the reload's entry leaves no time of activity (SEC-260) and no marker
    // of it on the device, with the switch on as with it off.
    describe('the device after the restore removed the entry of the reload', () => {
      const active = () => window.localStorage.getItem(RELOAD_ACTIVE);

      // What the page before the reload left: a PRF entry of a session this page did not keep, its marker, a time of
      // activity `idleFor` ago, and the proof that this load is the reload of its tab.
      async function leftByReload(idleFor = 0): Promise<{ token: string; end: number }> {
        const session = prfSession();
        await keepOpenPasskey(session);
        const record = stored();
        const end = Number(window.localStorage.getItem(RELOAD_MARKER));
        await forgetOpenPasskey(session.token);
        await settle(() => stored() === undefined);
        mockStoreData.set(ENTRY, record);
        window.localStorage.setItem(RELOAD_MARKER, String(end));
        window.localStorage.setItem(RELOAD_ACTIVE, String(Date.now() - idleFor));
        onOpen.reloadedEntry.mockReturnValue(end);
        mockLogout.mockClear();
        return { token: session.token, end };
      }

      function expectNothingLeft(): void {
        expect(stored()).toBeUndefined();
        expect(window.localStorage.getItem(RELOAD_MARKER)).toBeNull();
        expect(active()).toBeNull();
      }

      for (const switchOn of [true, false]) {
        describe(`with the switch ${switchOn ? 'on' : 'off'}`, () => {
          beforeEach(() => onOpen.passkeyOnOpen.mockReturnValue(switchOn));

          it('an idle entry', async () => {
            await leftByReload(RELOAD_IDLE_MS);
            expect(await restoreOpenPasskey()).toBeUndefined();
            await settle(() => stored() === undefined);
            expectNothingLeft();
          });

          // The restore holds the wallet's Web Lock and reached wallet-api for the entry of this tab's reload: its session is
          // this page's own and is signed out at once, not after the delay of Invariant B, which a page closed before it
          // never sends (passkey-reload.spec.ts, the PRF wallet wallet-api found idle).
          async function endedAtOnce(token: string): Promise<void> {
            await settle(() => mockLogout.mock.calls.length > 0);
            expect(mockLogout.mock.calls).toEqual([[token]]);
            expect(delay.pending()).toBe(0);
          }

          it('a reload secret wallet-api refuses', async () => {
            const { token } = await leftByReload();
            mockReloadSecret.mockRejectedValue(Object.assign(new Error('Unauthorized'), { statusCode: 401 }));
            expect(await restoreOpenPasskey()).toBeUndefined();
            await settle(() => stored() === undefined);
            expectNothingLeft();
            await endedAtOnce(token);
          });

          it('a reload secret that does not open the entry', async () => {
            const { token } = await leftByReload();
            mockReloadSecret.mockResolvedValue({ secret: OTHER_SECRET });
            expect(await restoreOpenPasskey()).toBeUndefined();
            await settle(() => stored() === undefined);
            expectNothingLeft();
            await endedAtOnce(token);
          });
        });
      }

      // The marker is the reload proof's, the idle entry has another end: the marker names no entry kept elsewhere.
      it('an idle entry whose end is not the one the proof names (switch on)', async () => {
        const end = plant('idle-other-end');
        window.localStorage.setItem(RELOAD_MARKER, String(end + 777));
        window.localStorage.setItem(RELOAD_ACTIVE, String(Date.now() - RELOAD_IDLE_MS));
        onOpen.reloadedEntry.mockReturnValue(end + 777);
        expect(await restoreOpenPasskey()).toBeUndefined();
        await settle(() => stored() === undefined);
        expectNothingLeft();
      });

      // A marker that is no time in the future names no entry that is still kept: a past one of another end and a
      // garbled one go with the time of activity; a future one of another end (the session this page keeps) stays.
      describe('a removal while the marker names another end (switch on)', () => {
        const entryOf = (token: string, end: number) => ({
          v: RELOAD_VERSION,
          token,
          accountId: 'account-1',
          expiresAt: end,
          password: true,
        });

        it.each([
          ['a past time', () => String(Date.now() - 60_000)],
          ['a value that is no number', () => 'garbage'],
        ])('%s: the marker and the time of activity go', async (_form, marker) => {
          mockStoreData.set(ENTRY, entryOf('removed-entry', Date.now() + 3_600_000));
          window.localStorage.setItem(RELOAD_MARKER, marker());
          window.localStorage.setItem(RELOAD_ACTIVE, String(Date.now()));
          await forgetOpenPasskey('removed-entry');
          await settle(() => stored() === undefined);
          expect(stored()).toBeUndefined();
          expect(window.localStorage.getItem(RELOAD_MARKER)).toBeNull();
          expect(active()).toBeNull();
        });

        it('a future time of another end: the marker and the time of activity stay', async () => {
          await keepOpenPasskey(prfSession());
          const own = window.localStorage.getItem(RELOAD_MARKER);
          mockStoreData.set(ENTRY, entryOf('removed-entry', Number(own) + 5));
          const time = String(Date.now() - 1_000);
          window.localStorage.setItem(RELOAD_ACTIVE, time);
          await forgetOpenPasskey('removed-entry');
          await settle(() => stored() === undefined);
          expect(stored()).toBeUndefined();
          expect(window.localStorage.getItem(RELOAD_MARKER)).toBe(own);
          expect(active()).toBe(time);
        });
      });

      it('the retry of a removal whose device part failed (switch on)', async () => {
        const { end } = await leftByReload();
        mockReloadSecret.mockImplementationOnce(async () => {
          mockDeviceFails = true;
          throw Object.assign(new Error('Unauthorized'), { statusCode: 401 });
        });
        expect(await restoreOpenPasskey()).toBeUndefined();
        expect(stored()).toBeDefined();
        mockDeviceFails = false;
        // The page goes on; the entry is not idle, so its start follows it, and the browser is back online.
        start();
        expect(window.localStorage.getItem(RELOAD_MARKER)).toBe(String(end));
        window.dispatchEvent(new Event('online'));
        await settle(() => stored() === undefined);
        await settle();
        expectNothingLeft();
      });

      it('leaves the time of activity of an entry another tab keeps when it removes another entry', async () => {
        const { token } = await leftByReload();
        // Another tab signed in meanwhile: its marker; the removal of the reload's entry by token leaves its time.
        const other = String(Date.now() + 7_200_000);
        mockStore.get.mockImplementationOnce(async (namespace: string, key: string) => {
          window.localStorage.setItem(RELOAD_MARKER, other);
          return mockStoreData.get(`${namespace}/${key}`);
        });
        const now = active();
        await forgetOpenPasskey(token);
        await settle();
        expect(window.localStorage.getItem(RELOAD_MARKER)).toBe(other);
        expect(active()).toBe(now);
      });

      // Review 2 on e5172808: the time of activity exists only together with a marker; every path that clears the
      // marker clears the time in the same step, also where no entry is removed.
      describe('the time of activity goes with every clear of the marker (switch on)', () => {
        const marker = () => window.localStorage.getItem(RELOAD_MARKER);

        // A marker and a time of activity without an entry (the store lost it, or another tab removed it).
        function markerWithoutEntry(): number {
          const end = Date.now() + 3_600_000;
          window.localStorage.setItem(RELOAD_MARKER, String(end));
          window.localStorage.setItem(RELOAD_ACTIVE, String(Date.now()));
          return end;
        }

        it('an opening that finds a marker and a time without an entry', async () => {
          markerWithoutEntry();
          start();
          await settle(() => marker() === null);
          await settle();
          expectNothingLeft();
          expect(mockLogout).not.toHaveBeenCalled();
        });

        it.each([
          ['without a restore', false],
          ['after a restore that found nothing', true],
        ])('a proven reload in the same state, %s, then the end of the reload', async (_case, restore) => {
          onOpen.reloadedEntry.mockReturnValue(markerWithoutEntry());
          start();
          await settle();
          if (restore) expect(await restoreOpenPasskey()).toBeUndefined();
          await endReloadOfDocument(true);
          await settle();
          expectNothingLeft();
        });

        it('a sign-in whose store write fails', async () => {
          mockStore.set.mockRejectedValue(new Error('quota'));
          await keepOpenPasskey(prfSession());
          expect(mockStore.set).toHaveBeenCalled();
          expectNothingLeft();
        });

        it('a sign-in whose store write fails after the lock of the page', async () => {
          let fail: (error: Error) => void = () => undefined;
          mockStore.set.mockImplementationOnce(() =>
            pending(
              (_resolve, reject) => (fail = reject),
              (_resolve, reject) => reject(new Error('released')),
            ),
          );
          const kept = keepOpenPasskey(prfSession()).catch(() => undefined);
          await settle(() => mockStore.set.mock.calls.length > 0);
          const locked = forgetOpenPasskey();
          // The lock clears the marker at once, and the time with it. Read before the write fails, asserted after it,
          // so a failed assertion never leaves the queue of the module waiting for the write.
          const atLock = [marker(), active()];
          fail(new Error('quota'));
          await kept;
          await locked;
          await settle();
          expect(atLock).toEqual([null, null]);
          expectNothingLeft();
        });

        it('a lock before the own entry was written clears the time at once', async () => {
          let answer: (value: unknown) => void = () => undefined;
          mockReloadSecret.mockReturnValue(
            pending(
              (resolve) => (answer = resolve),
              (resolve) => resolve({ secret: SECRET }),
            ),
          );
          const session = prfSession();
          const kept = keepOpenPasskey(session);
          const atSignIn = active();
          const locked = forgetOpenPasskey();
          // Read while the write still waits, asserted after it, so the queue never stays blocked.
          const atLock = [marker(), active()];
          answer({ secret: SECRET });
          await kept;
          await locked;
          await settle();
          expect(atSignIn).not.toBeNull();
          expect(atLock).toEqual([null, null]);
          expectNothingLeft();
          expect(mockLogout).toHaveBeenCalledWith(session.token);
        });

        it('the retry of a failed removal that finds no entry any more', async () => {
          const { end } = await leftByReload();
          mockReloadSecret.mockImplementationOnce(async () => {
            mockDeviceFails = true;
            throw Object.assign(new Error('Unauthorized'), { statusCode: 401 });
          });
          expect(await restoreOpenPasskey()).toBeUndefined();
          mockDeviceFails = false;
          start();
          expect(marker()).toBe(String(end));
          // Meanwhile the entry is gone (another removal of this browser): the retry finds none.
          mockStoreData.delete(ENTRY);
          window.dispatchEvent(new Event('online'));
          await settle(() => marker() === null);
          await settle();
          expectNothingLeft();
        });

        // A removal of another session (no marker cleared at once) that finds no entry: a marker that names no kept entry
        // (a past one, or the reload proof's) goes with the time.
        it.each([
          ['a past marker', () => Date.now() - 60_000, false],
          ["the reload proof's marker", () => Date.now() + 3_600_000, true],
        ])('a removal of a session whose entry is gone, with %s', async (_form, end, proof) => {
          const at = end();
          window.localStorage.setItem(RELOAD_MARKER, String(at));
          window.localStorage.setItem(RELOAD_ACTIVE, String(Date.now()));
          if (proof) onOpen.reloadedEntry.mockReturnValue(at);
          await forgetOpenPasskey('gone-session');
          await settle();
          expectNothingLeft();
        });

        // Each path that clears the marker before its queued removal, while the device part fails: the marker and the
        // time go at once (the entry stays for the retry), and once online nothing is left.
        it.each([
          [
            'the lock of the offline view of the reload (forgetRestoredEntry)',
            async () => {
              const end = plant('offline-view');
              onOpen.reloadedEntry.mockReturnValue(end);
              mockDeviceFails = true;
              await forgetRestoredEntry('offline-view', end).catch(() => undefined);
            },
          ],
          [
            'the end of the reload in this document (forgetEntryAt)',
            async () => {
              const end = plant('reloaded');
              onOpen.reloadedEntry.mockReturnValue(end);
              start();
              await settle();
              mockDeviceFails = true;
              await endReloadOfDocument(true).catch(() => undefined);
            },
          ],
          [
            'the restore of an entry whose end the proof does not name (Invariant C)',
            async () => {
              const end = plant('other-end');
              window.localStorage.setItem(RELOAD_MARKER, String(end + 777));
              onOpen.reloadedEntry.mockReturnValue(end + 777);
              mockDeviceFails = true;
              expect(await restoreOpenPasskey()).toBeUndefined();
            },
          ],
          [
            "a lock of this page's own session (forgetOpenPasskey)",
            async () => {
              await keepOpenPasskey(prfSession());
              mockDeviceFails = true;
              await forgetOpenPasskey().catch(() => undefined);
            },
          ],
        ])('%s, while the device part fails', async (_path, clear) => {
          await clear();
          await settle();
          const atOnce = [marker(), active(), stored() === undefined];
          mockDeviceFails = false;
          start();
          window.dispatchEvent(new Event('online'));
          await settle(() => stored() === undefined);
          await settle();
          expect(atOnce).toEqual([null, null, false]);
          expectNothingLeft();
        });

        // The controls: what is another tab's stays when this page clears its own.
        it("a lock of this page's session leaves another tab's entry, marker and time", async () => {
          const session = prfSession();
          await keepOpenPasskey(session);
          const end = plant('other-tab');
          const time = String(Date.now() - 1_000);
          window.localStorage.setItem(RELOAD_ACTIVE, time);
          await forgetOpenPasskey(session.token);
          await settle();
          expect(stored()?.token).toBe('other-tab');
          expect(marker()).toBe(String(end));
          expect(active()).toBe(time);
        });

        it("a sign-in that leaves another tab's entry alone gives up its marker and leaves that entry's time", async () => {
          plant('other-tab');
          // The sign-in's first read fails, so the entry it finds before its write is one it did not read: another tab's.
          mockStore.get.mockRejectedValueOnce(new Error('busy'));
          await keepOpenPasskey(prfSession());
          expect(stored()?.token).toBe('other-tab');
          expect(marker()).toBeNull();
          expect(active()).not.toBeNull();
          expect(mockLogout).not.toHaveBeenCalled();
        });

        it('a sign-in whose keep fails while the store cannot be read clears its marker and the time', async () => {
          plant('other-tab');
          // The first read fails, the second answers another tab's entry, the read of the give-up fails again: this
          // page cannot tell that the entry is stored, and the time goes with the marker (the entry then counts as idle).
          mockStore.get
            .mockRejectedValueOnce(new Error('busy'))
            .mockImplementationOnce(async (namespace: string, key: string) => mockStoreData.get(`${namespace}/${key}`))
            .mockRejectedValueOnce(new Error('busy'));
          await keepOpenPasskey(prfSession());
          expect(stored()?.token).toBe('other-tab');
          expect(marker()).toBeNull();
          expect(active()).toBeNull();
        });

        it('a removal that finds no entry keeps the marker and the time of the sign-in this page still writes', async () => {
          let answer: (value: unknown) => void = () => undefined;
          mockReloadSecret.mockReturnValue(
            pending(
              (resolve) => (answer = resolve),
              (resolve) => resolve({ secret: SECRET }),
            ),
          );
          const session = prfSession();
          // A removal of another session queued before this page's keep runs: it finds no entry.
          const removed = forgetOpenPasskey('other-session');
          const kept = keepOpenPasskey(session);
          await removed;
          const afterRemoval = [marker(), active()];
          answer({ secret: SECRET });
          await kept;
          expect(afterRemoval).not.toContain(null);
          expect(stored()?.token).toBe(session.token);
          expect(marker()).toBe(String(stored()?.expiresAt));
        });

        // Two sessions can end at the same time; the marker then equals the end of the removed entry, but it is the
        // marker of the sign-in. The reload secret is held, so the state is read after the removal and before the write.
        it('a removal of an entry with the same end keeps the marker and the time of the sign-in this page still writes', async () => {
          let answer: (value: unknown) => void = () => undefined;
          mockReloadSecret.mockReturnValue(
            pending(
              (resolve) => (answer = resolve),
              (resolve) => resolve({ secret: SECRET }),
            ),
          );
          const exp = Math.floor(Date.now() / 1000) + 3600;
          plant('closed-tab', exp * 1000);
          const session = prfSession(jwt({ exp }));
          const removed = forgetOpenPasskey('closed-tab');
          const kept = keepOpenPasskey(session);
          const atSignIn = [marker(), active()];
          await removed;
          const afterRemoval = [stored(), marker(), active()];
          answer({ secret: SECRET });
          await kept;
          expect(atSignIn).toEqual([String(exp * 1000), expect.any(String)]);
          expect(afterRemoval).toEqual([undefined, ...atSignIn]);
          expect(stored()?.token).toBe(session.token);
          expect([marker(), active()]).toEqual(atSignIn);
          // The lock of that session still leaves nothing.
          await forgetOpenPasskey(session.token);
          expectNothingLeft();
        });

        // lockOpenPasskey: the subscription locks this page's session by its token (which clears keptToken), then the
        // lock without a token follows in the same task. Another tab's marker in the future stays with its entry and time.
        it("the lock of the page leaves another tab's marker in the future, its entry and its time", async () => {
          start();
          const session = prfSession();
          setOpenPasskey(session);
          await settle(() => stored()?.token === session.token);
          const end = plant('other-tab');
          const time = String(Date.now() - 1_000);
          window.localStorage.setItem(RELOAD_ACTIVE, time);
          setOpenPasskey(undefined);
          await forgetOpenPasskey();
          await settle();
          delay.end();
          await settle();
          expect(stored()?.token).toBe('other-tab');
          expect(marker()).toBe(String(end));
          expect(active()).toBe(time);
          expect(mockLogout.mock.calls).toEqual([[session.token]]);
        });

        // Review 2 on 3a631c3b, defect 1: a page that goes into the back/forward cache runs two `pagehide` listeners,
        // markOnPageHide (it locks the session this page holds by its token) and the lock of passkey-guard.ts
        // (lockOpenPasskey: the session goes, then a lock without a token). The browser runs a microtask checkpoint
        // between two listeners of one event, and a page may lock without a token much later (a DFX logout). As long as
        // the page holds no session since its own lock, another tab's marker in the future, its entry and its time stay,
        // and that tab's session is not ended.
        it.each([
          ['a microtask checkpoint', () => Promise.resolve()],
          ['a later task', () => settle()],
        ])(
          "the back/forward cache leaves another tab's marker, entry, time and session, with %s between the listeners",
          async (_between, between) => {
            start();
            const session = prfSession();
            setOpenPasskey(session);
            await settle(() => stored()?.token === session.token);
            // Another tab signed in with Use here meanwhile: its marker, entry and time.
            const end = plant('other-tab');
            const time = String(Date.now() - 1_000);
            window.localStorage.setItem(RELOAD_ACTIVE, time);
            hide(true);
            await between();
            // The listener of passkey-guard.ts: lockOpenPasskey.
            setOpenPasskey(undefined);
            await forgetOpenPasskey();
            await settle();
            delay.end();
            await settle();
            expect(stored()?.token).toBe('other-tab');
            expect(marker()).toBe(String(end));
            expect(active()).toBe(time);
            expect(mockLogout.mock.calls).toEqual([[session.token]]);
          },
        );

        it('a page that holds a session again after its lock removes by a lock without a token as before', async () => {
          start();
          const first = prfSession();
          setOpenPasskey(first);
          await settle(() => stored()?.token === first.token);
          setOpenPasskey(undefined);
          await forgetOpenPasskey();
          await settle(() => stored() === undefined);
          // A new sign-in on this page: it holds a session again, and its lock without a token is a lock of that one.
          const second = prfSession(jwt({ exp: Math.floor(Date.now() / 1000) + 7200 }));
          await keepOpenPasskey(second);
          await forgetOpenPasskey();
          await settle();
          expectNothingLeft();
          expect(mockLogout).toHaveBeenCalledWith(second.token);
        });

        // Uninstalling the persistence ends the state of a page that locked its own session: after a new install the
        // page counts as one that never held a session, and its lock without a token removes the entry whose marker it
        // saw, as such a page does (a DFX logout). Once for each branch of installReloadPersistence.
        it('after the persistence was uninstalled, a lock without a token is the lock of a page that never held a session', async () => {
          start();
          const session = prfSession();
          setOpenPasskey(session);
          await settle(() => stored()?.token === session.token);
          // The subscription locks the session by its token: the page holds none since.
          setOpenPasskey(undefined);
          await forgetOpenPasskey();
          await settle(() => stored() === undefined);
          start();
          plant('other-tab');
          await forgetOpenPasskey();
          await settle(() => stored() === undefined);
          expect(stored()).toBeUndefined();
          expect(marker()).toBeNull();
        });

        it('after the persistence with walletReload off was uninstalled, the same holds', async () => {
          installReloadPersistence()();
          FeatureFlags.walletReload = false;
          installReloadPersistence();
          const session = prfSession();
          await keepOpenPasskey(session);
          await forgetOpenPasskey(session.token);
          await settle(() => stored() === undefined);
          // The uninstall of the branch with walletReload off, then an install with it on.
          installReloadPersistence()();
          FeatureFlags.walletReload = true;
          installReloadPersistence();
          plant('other-tab');
          await forgetOpenPasskey();
          await settle(() => stored() === undefined);
          expect(stored()).toBeUndefined();
          expect(marker()).toBeNull();
        });

        it('the lock of the page with its own entry leaves nothing', async () => {
          start();
          const session = prfSession();
          setOpenPasskey(session);
          await settle(() => stored()?.token === session.token);
          setOpenPasskey(undefined);
          await forgetOpenPasskey();
          await settle();
          expectNothingLeft();
          expect(mockLogout.mock.calls).toEqual([[session.token]]);
        });

        // The guard of that lock holds only while the switch is on: with it off, the same order removes another tab's
        // entry and clears its marker in the future, as develop does.
        it("with the switch off, the lock of the page removes another tab's entry and its marker, as before", async () => {
          onOpen.passkeyOnOpen.mockReturnValue(false);
          start();
          const session = prfSession();
          setOpenPasskey(session);
          await settle(() => stored()?.token === session.token);
          plant('other-tab');
          setOpenPasskey(undefined);
          await forgetOpenPasskey();
          await settle(() => stored() === undefined);
          expect(stored()).toBeUndefined();
          expect(marker()).toBeNull();
        });

        // Only a lock of this page's own session by its token makes the lock without a token that follows it the page's:
        // after a lock of another token the lock without a token ends this page's session and clears its marker.
        it('a lock of another token, then a lock without a token in the same task, behaves as before the guard', async () => {
          const session = prfSession();
          await keepOpenPasskey(session);
          const other = forgetOpenPasskey('other-session');
          const own = forgetOpenPasskey();
          expect(marker()).toBeNull();
          await other;
          await own;
          await settle();
          expectNothingLeft();
          expect(mockLogout).toHaveBeenCalledWith(session.token);
        });

        // The guard spares only a marker in the future: a past marker of another entry after the page's own lock still
        // goes, with its entry (no tab holds the wallet's Web Lock), as before the guard.
        it('the lock of the page still removes a past marker of another entry and that entry', async () => {
          start();
          const session = prfSession();
          setOpenPasskey(session);
          await settle(() => stored()?.token === session.token);
          plant('ended-entry', Date.now() - 60_000);
          setOpenPasskey(undefined);
          await forgetOpenPasskey();
          await settle(() => stored() === undefined);
          expectNothingLeft();
        });

        // The switch off behaves as develop: a lock clears the marker at once and leaves the time to its queued removal,
        // which here fails, so the time stays as it does on develop.
        it('with the switch off, a lock whose device part fails clears the marker and leaves the time as before', async () => {
          onOpen.passkeyOnOpen.mockReturnValue(false);
          await keepOpenPasskey(prfSession());
          mockDeviceFails = true;
          await forgetOpenPasskey().catch(() => undefined);
          await settle();
          mockDeviceFails = false;
          expect(marker()).toBeNull();
          expect(active()).not.toBeNull();
        });

        // The switch off behaves as develop: a failed write leaves the marker and the time of the sign-in.
        it('with the switch off, a sign-in whose store write fails leaves its marker and time as before', async () => {
          onOpen.passkeyOnOpen.mockReturnValue(false);
          mockStore.set.mockRejectedValue(new Error('quota'));
          await keepOpenPasskey(prfSession());
          expect(mockStore.set).toHaveBeenCalled();
          expect(marker()).not.toBeNull();
          expect(active()).not.toBeNull();
        });
      });
    });

    // Invariant C for the offline copy: only the copy of the entry whose end the marker and the proof both name.
    it('shows the offline copy only of the entry whose end the marker and the reload proof both name', async () => {
      const x = plant('copied');
      const display: WalletDisplay = {
        v: DISPLAY_VERSION,
        accountId: 'account-1',
        syncedAt: 1_000,
        currency: 'CHF',
        network: 'regtest',
        total: 1,
      };
      mockStoreData.set(`${DISPLAY_NAMESPACE}/${DISPLAY_ENTRY}`, display);
      mockDeviceUnlockUntil.mockResolvedValue(new Date(Date.now() + 60_000));
      const shown = async (marker: number, proof: number) => {
        window.localStorage.setItem(RELOAD_MARKER, String(marker));
        onOpen.reloadedEntry.mockReturnValue(proof);
        return restoreWalletDisplay();
      };
      expect(await shown(x, x)).toEqual({ display, entry: 'copied', end: x });
      expect(await shown(x + 777, x + 777)).toBeUndefined();
      expect(await shown(x, x + 777)).toBeUndefined();
      expect(await shown(x + 777, x)).toBeUndefined();
    });

    it('an entry without its marker is still removed and never opened', async () => {
      const session = prfSession();
      await keepOpenPasskey(session);
      window.localStorage.removeItem(RELOAD_MARKER);
      expect(await restoreOpenPasskey()).toBeUndefined();
      expect(stored()).toBeUndefined();
      expect(mockLogout).toHaveBeenCalledWith(session.token);
      expect(mockCredentials).not.toHaveBeenCalled();
    });

    // A sign-in here and its sign-out before its entry was written: the entry it was about to replace gets no marker
    // back (it would outlive an opening that is still loading), it goes, and its session ends after the payment delay.
    describe('a sign-out before the own entry was written', () => {
      const copy = () => mockStoreData.get(`${DISPLAY_NAMESPACE}/${DISPLAY_ENTRY}`);

      // Keeps a session whose reload secret is held, signs it out at once, then lets the secret answer; `meanwhile` runs
      // while the secret is held (after the keep removed the display copy before it).
      async function signInAndOut(meanwhile: () => void = () => undefined): Promise<OpenPasskey> {
        let secretAnswer: (value: unknown) => void = () => undefined;
        mockReloadSecret.mockReturnValue(
          pending(
            (resolve) => (secretAnswer = resolve),
            (resolve) => resolve({ secret: SECRET }),
          ),
        );
        const session = prfSession();
        void keepOpenPasskey(session);
        const forgotten = forgetOpenPasskey(session.token);
        expect(window.localStorage.getItem(RELOAD_MARKER)).toBeNull();
        await settle(() => mockReloadSecret.mock.calls.length > 0);
        meanwhile();
        secretAnswer({ secret: SECRET });
        await forgotten;
        return session;
      }

      it('removes the entry it was to replace, without its marker, and ends that session after the delay', async () => {
        plant('closed-tab');
        const delay = holdReplacedEnd();
        // A display copy written meanwhile (the closed tab's account) goes with the entry.
        const session = await signInAndOut(() => mockStoreData.set(`${DISPLAY_NAMESPACE}/${DISPLAY_ENTRY}`, shownCopy));
        expect(stored()).toBeUndefined();
        expect(copy()).toBeUndefined();
        expect(window.localStorage.getItem(RELOAD_MARKER)).toBeNull();
        expect(mockLogout.mock.calls).toEqual([[session.token]]);
        expect(delay.pending()).toBe(1);
        delay.end();
        await settle(() => mockLogout.mock.calls.length > 1);
        expect(mockLogout.mock.calls).toEqual([[session.token], ['closed-tab']]);
      });

      it('ends nothing later when no entry was kept before', async () => {
        const delay = holdReplacedEnd();
        const session = await signInAndOut();
        await settle();
        expect(stored()).toBeUndefined();
        expect(delay.pending()).toBe(0);
        expect(mockLogout.mock.calls).toEqual([[session.token]]);
      });

      // Review 1 on b258ce3c, defect 1: tab P signs in and its keep waits for the reload secret; tab Q takes the wallet
      // (Use here), P locks at once, and Q writes its marker and entry before P's queued keep and lock run. Q's entry,
      // its display copy and its session stay, also after the delay; P's own session ends at once.
      it('leaves the entry and session another tab kept while its keep and lock were queued, also after the delay', async () => {
        plant('closed-tab');
        const delay = holdReplacedEnd();
        const qCopy = { ...shownCopy, accountId: 'account-1' };
        let q = 0;
        const session = await signInAndOut(() => {
          q = plant('tab-q');
          mockStoreData.set(`${DISPLAY_NAMESPACE}/${DISPLAY_ENTRY}`, qCopy);
        });
        await settle();
        expect(stored()?.token).toBe('tab-q');
        expect(copy()).toEqual(qCopy);
        expect(window.localStorage.getItem(RELOAD_MARKER)).toBe(String(q));
        expect(mockLogout.mock.calls).toEqual([[session.token]]);
        // The delayed end of the entry the sign-in had read ('closed-tab') is skipped for no one but itself.
        delay.end();
        await settle();
        expect(mockLogout.mock.calls.map(([token]) => token)).not.toContain('tab-q');
        expect(stored()?.token).toBe('tab-q');
      });

      it('leaves an entry another tab kept after this sign-in, with its marker', async () => {
        const session = prfSession();
        await keepOpenPasskey(session);
        const end = plant('other-tab');
        const delay = holdReplacedEnd();
        await forgetOpenPasskey(session.token);
        expect(stored()?.token).toBe('other-tab');
        expect(window.localStorage.getItem(RELOAD_MARKER)).toBe(String(end));
        expect(delay.pending()).toBe(0);
        expect(mockLogout.mock.calls).toEqual([[session.token]]);
      });
    });

    // Tab A held the wallet; tab B opened ("open in another tab"), A was closed, and Use here in B is a passkey sign-in,
    // not a restore: the new session replaces A's entry, and A's session ends.
    describe('a sign-in that replaces the entry of another session', () => {
      async function openedBesideAHoldingTab(token: string): Promise<void> {
        plant(token);
        onOpen.walletHeldByATab.mockResolvedValue(true);
        start();
        await settle();
        expect(stored()?.token).toBe(token);
        expect(mockLogout).not.toHaveBeenCalled();
      }

      afterEach(async () => {
        setOpenPasskey(undefined);
        await settle();
      });

      it('keeps the replaced session while its tab may still pay, then ends it, never its own', async () => {
        await openedBesideAHoldingTab('closed-tab-a');
        const delay = holdReplacedEnd();
        const session = prfSession();
        setOpenPasskey(session);
        await settle(() => stored()?.token === session.token && delay.pending() > 0);
        // A payment of the tab that held it (holdWalletLock) may still run: its session stays live.
        expect(stored()?.token).toBe(session.token);
        expect(mockLogout).not.toHaveBeenCalled();
        delay.end();
        await settle(() => mockLogout.mock.calls.length > 0);
        expect(mockLogout.mock.calls).toEqual([['closed-tab-a']]);
      });

      it("ends the replaced session of a password wallet's sign-in after the delay", async () => {
        await openedBesideAHoldingTab('closed-tab-a');
        const delay = holdReplacedEnd();
        const password = { lock: jest.fn() } as unknown as NonNullable<OpenPasskey['password']>;
        const session: OpenPasskey = { ...prfSession(), keys: undefined, password };
        setOpenPasskey(session);
        await settle(() => stored()?.token === session.token && delay.pending() > 0);
        expect(mockLogout).not.toHaveBeenCalled();
        delay.end();
        await settle(() => mockLogout.mock.calls.length > 0);
        expect(mockLogout.mock.calls).toEqual([['closed-tab-a']]);
      });

      it('ends it also when the new session cannot be kept and the entry is only removed', async () => {
        await openedBesideAHoldingTab('closed-tab-a');
        const delay = holdReplacedEnd();
        mockReloadSecret.mockRejectedValue(Object.assign(new Error('Forbidden'), { statusCode: 403 }));
        setOpenPasskey(prfSession());
        await settle(() => stored() === undefined && delay.pending() > 0);
        expect(mockLogout).not.toHaveBeenCalled();
        delay.end();
        await settle(() => mockLogout.mock.calls.length > 0);
        expect(mockLogout.mock.calls).toEqual([['closed-tab-a']]);
      });

      // Invariant A: the sign-in could not read the entry before, so it cannot tell it from one another tab kept since: the
      // store is left alone, and the new session keeps no entry.
      it('leaves an entry it could not read first, ends nothing, and keeps no entry for the new session', async () => {
        await openedBesideAHoldingTab('unreadable');
        mockStore.get.mockRejectedValueOnce(new Error('read'));
        const session = prfSession();
        await keepOpenPasskey(session);
        expect(stored()?.token).toBe('unreadable');
        expect(mockLogout).not.toHaveBeenCalled();
        expect(delay.pending()).toBe(0);
      });

      // Review 2 on dfa12e69, defect 1 (Invariant C): a keep that leaves the store alone or fails claims no entry, so its
      // pagehide writes no mark and a reload of this tab opens nothing of the closed tab's entry.
      describe('a keep that claims no entry', () => {
        async function keepThenReload(fail: () => void): Promise<{ session: OpenPasskey; claimed: number }> {
          await openedBesideAHoldingTab('closed-tab-a');
          fail();
          const session = prfSession();
          const keeping = keepOpenPasskey(session);
          const claimed = Number(window.localStorage.getItem(RELOAD_MARKER));
          await keeping;
          return { session, claimed };
        }

        async function expectNothingOpens(claimed: number): Promise<void> {
          // This page's marker is gone, the closed tab's entry stays, and pagehide writes no mark.
          expect(window.localStorage.getItem(RELOAD_MARKER)).toBeNull();
          expect(stored()?.token).toBe('closed-tab-a');
          hide(false);
          expect(onOpen.markOpenTab).not.toHaveBeenCalled();
          expect(onOpen.clearOpenTabMark).toHaveBeenCalled();
          // Even a reload proof for the end this page had claimed opens nothing of it.
          onOpen.reloadedEntry.mockReturnValue(claimed);
          expect(await restoreOpenPasskey()).toBeUndefined();
          expect(mockCredentials).not.toHaveBeenCalled();
          expect(stored()).toBeUndefined();
        }

        it('when its first store read fails', async () => {
          const { claimed } = await keepThenReload(() => mockStore.get.mockRejectedValueOnce(new Error('read')));
          await expectNothingOpens(claimed);
        });

        it('when its second store read throws', async () => {
          const { claimed } = await keepThenReload(() =>
            mockStore.get
              .mockImplementationOnce(async (namespace: string, key: string) =>
                mockStoreData.get(`${namespace}/${key}`),
              )
              .mockRejectedValueOnce(new Error('read')),
          );
          await expectNothingOpens(claimed);
        });

        it('still ends its own open session at once when it locks', async () => {
          const { session } = await keepThenReload(() => mockStore.get.mockRejectedValueOnce(new Error('read')));
          setOpenPasskey(session);
          setOpenPasskey(undefined);
          await settle(() => mockLogout.mock.calls.length > 0);
          expect(mockLogout.mock.calls).toEqual([[session.token]]);
          expect(stored()?.token).toBe('closed-tab-a');
        });
      });

      // Remark (2) of Review 1 on 97a6b659: a page whose keep left another tab's entry in the store writes no time of
      // activity for it, so that entry's idle time is not extended by this page's user.
      it("writes no time of activity for another tab's entry its keep left in the store", async () => {
        await openedBesideAHoldingTab('closed-tab-a');
        let secretAnswer: (value: unknown) => void = () => undefined;
        mockReloadSecret.mockReturnValue(
          pending(
            (resolve) => (secretAnswer = resolve),
            (resolve) => resolve({ secret: SECRET }),
          ),
        );
        const session = prfSession();
        setOpenPasskey(session);
        await settle(() => mockReloadSecret.mock.calls.length > 0);
        plant('tab-q');
        secretAnswer({ secret: SECRET });
        await settle(() => mockStore.get.mock.calls.length > 2);
        await settle();
        expect(stored()?.token).toBe('tab-q');
        const earlier = String(Date.now() - 60_000);
        window.localStorage.setItem(RELOAD_ACTIVE, earlier);
        document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
        expect(window.localStorage.getItem(RELOAD_ACTIVE)).toBe(earlier);
      });

      // Remark (a) of Review 2 on dfa12e69: a lock without a token in a page that keeps its own session leaves another
      // tab's marker.
      it("a lock without a token leaves another tab's marker while this page keeps its own session", async () => {
        const session = prfSession();
        await keepOpenPasskey(session);
        const other = String(Date.now() + 7_200_000);
        window.localStorage.setItem(RELOAD_MARKER, other);
        await forgetOpenPasskey();
        expect(window.localStorage.getItem(RELOAD_MARKER)).toBe(other);
        expect(mockLogout.mock.calls).toEqual([[session.token]]);
      });

      // Remark (b) of Review 2 on dfa12e69: with a session of its own, a lock without a token names only that session,
      // never the entry whose marker it saw (another tab's, whose marker went meanwhile).
      it("a lock without a token in a page with its own session leaves another tab's entry", async () => {
        await openedBesideAHoldingTab('closed-tab-a');
        let secretAnswer: (value: unknown) => void = () => undefined;
        mockReloadSecret.mockReturnValue(
          pending(
            (resolve) => (secretAnswer = resolve),
            (resolve) => resolve({ secret: SECRET }),
          ),
        );
        const session = prfSession();
        const keeping = keepOpenPasskey(session);
        await settle(() => mockReloadSecret.mock.calls.length > 0);
        // Another tab keeps its entry meanwhile; this page's keep leaves the store alone.
        plant('tab-q');
        secretAnswer({ secret: SECRET });
        await keeping;
        const removing = forgetOpenPasskey();
        // Tab Q signs out: its marker goes, its own removal has not run yet.
        window.localStorage.removeItem(RELOAD_MARKER);
        await removing;
        await settle();
        expect(stored()?.token).toBe('tab-q');
        expect(delay.pending()).toBe(0);
        expect(mockLogout.mock.calls).toEqual([[session.token]]);
      });

      it('writes nothing over an entry when another tab set its marker while the reload secret was fetched', async () => {
        await openedBesideAHoldingTab('closed-tab-a');
        let secretAnswer: (value: unknown) => void = () => undefined;
        mockReloadSecret.mockReturnValue(
          pending(
            (resolve) => (secretAnswer = resolve),
            (resolve) => resolve({ secret: SECRET }),
          ),
        );
        const keeping = keepOpenPasskey(prfSession());
        await settle(() => mockReloadSecret.mock.calls.length > 0);
        // The other tab's sign-in set its marker; its entry follows.
        const other = String(Date.now() + 7_200_000);
        window.localStorage.setItem(RELOAD_MARKER, other);
        secretAnswer({ secret: SECRET });
        await keeping;
        expect(stored()?.token).toBe('closed-tab-a');
        expect(window.localStorage.getItem(RELOAD_MARKER)).toBe(other);
        expect(delay.pending()).toBe(0);
      });

      it('leaves an entry another tab kept while the reload secret was fetched, and its marker', async () => {
        await openedBesideAHoldingTab('closed-tab-a');
        let secretAnswer: (value: unknown) => void = () => undefined;
        mockReloadSecret.mockReturnValue(
          pending(
            (resolve) => (secretAnswer = resolve),
            (resolve) => resolve({ secret: SECRET }),
          ),
        );
        const session = prfSession();
        const keeping = keepOpenPasskey(session);
        await settle(() => mockReloadSecret.mock.calls.length > 0);
        const end = plant('other-tab-meanwhile');
        secretAnswer({ secret: SECRET });
        await keeping;
        expect(stored()?.token).toBe('other-tab-meanwhile');
        expect(window.localStorage.getItem(RELOAD_MARKER)).toBe(String(end));
        expect(delay.pending()).toBe(0);
        expect(mockLogout).not.toHaveBeenCalled();
      });

      it('ends nothing when the stored entry is of the same session', async () => {
        const session = prfSession();
        await openedBesideAHoldingTab(session.token);
        await keepOpenPasskey(session);
        expect(stored()?.token).toBe(session.token);
        expect(mockLogout).not.toHaveBeenCalled();
      });

      it('ends nothing while the switch is off: the entry is replaced as before', async () => {
        await openedBesideAHoldingTab('closed-tab-a');
        onOpen.passkeyOnOpen.mockReturnValue(false);
        mockStore.get.mockClear();
        const session = prfSession();
        await keepOpenPasskey(session);
        expect(stored()?.token).toBe(session.token);
        expect(mockLogout).not.toHaveBeenCalled();
        expect(mockStore.get).not.toHaveBeenCalled();
      });
    });

    // An opening whose device part fails (the installed app opened offline before its worker kept the wallet's files):
    // the marker goes at once, the entry and its copy stay; the removal runs again at `online` and at a sign-in here.
    describe('a removal whose device part failed', () => {
      const online = () => window.dispatchEvent(new Event('online'));
      const copy = () => mockStoreData.get(`${DISPLAY_NAMESPACE}/${DISPLAY_ENTRY}`);

      // An opening of the app while the device part cannot be loaded; resolves once its removal failed.
      async function openingWithoutDevice(token?: string, end?: number): Promise<void> {
        if (token === undefined) window.localStorage.setItem(RELOAD_MARKER, String(Date.now() + 3_600_000));
        else plant(token, end);
        mockStoreData.set(`${DISPLAY_NAMESPACE}/${DISPLAY_ENTRY}`, shownCopy);
        mockDeviceFails = true;
        const loads = mockDeviceLoads;
        start();
        await settle(() => mockDeviceLoads > loads);
        await settle();
        expect(window.localStorage.getItem(RELOAD_MARKER)).toBeNull();
        expect(stored()?.token).toBe(token);
        expect(copy()).toEqual(shownCopy);
        expect(mockLogout).not.toHaveBeenCalled();
      }

      afterEach(async () => {
        mockDeviceFails = false;
        setOpenPasskey(undefined);
        online();
        await settle();
      });

      it('removes the entry and its copy and ends its session once the browser is online', async () => {
        await openingWithoutDevice('offline-app');
        mockDeviceFails = false;
        online();
        await settle(() => stored() === undefined);
        await endsOnlyLater();
        await settle(() => mockLogout.mock.calls.length > 0);
        expect(copy()).toBeUndefined();
        expect(mockLogout.mock.calls).toEqual([['offline-app']]);
        expect(window.localStorage.getItem(RELOAD_MARKER)).toBeNull();

        // Done: nothing runs again.
        mockLogout.mockClear();
        const loads = mockDeviceLoads;
        online();
        await settle();
        expect(mockDeviceLoads).toBe(loads);
        expect(mockLogout).not.toHaveBeenCalled();
      });

      it('keeps trying while the device part still fails', async () => {
        await openingWithoutDevice('still-offline');
        const loads = mockDeviceLoads;
        online();
        await settle(() => mockDeviceLoads > loads);
        await settle();
        expect(stored()?.token).toBe('still-offline');
        mockDeviceFails = false;
        online();
        await settle(() => stored() === undefined);
        await endsOnlyLater();
        await settle(() => mockLogout.mock.calls.length > 0);
        expect(mockLogout.mock.calls).toEqual([['still-offline']]);
      });

      // Review 2 on 3543ceb8, defect 1: the retry removes the entry the failed removal named; the marker and the time of
      // activity are those of the sign-in that triggered it, and they stay.
      it('keeps the marker and the time of activity of the sign-in that triggered the retry', async () => {
        await openingWithoutDevice('before-sign-in');
        mockDeviceFails = false;
        const session = prfSession();
        setOpenPasskey(session);
        await settle(() => stored()?.token === session.token);
        await settle();
        expect(window.localStorage.getItem(RELOAD_ACTIVE)).not.toBeNull();
        expect(window.localStorage.getItem(RELOAD_MARKER)).toBe(String(stored()?.expiresAt));
      });

      // The case above met this only when both ends fell on the same millisecond. Here they are equal, and the held reload
      // secret stops the sign-in's own write after the retry ran: the marker and the time stay without being written again.
      it('keeps the marker and the time of activity of that sign-in also when the removed entry has the same end', async () => {
        const exp = Math.floor(Date.now() / 1000) + 3600;
        await openingWithoutDevice('same-end', exp * 1000);
        mockDeviceFails = false;
        let answer: (value: unknown) => void = () => undefined;
        mockReloadSecret.mockReturnValue(
          pending(
            (resolve) => (answer = resolve),
            (resolve) => resolve({ secret: SECRET }),
          ),
        );
        const kept = () => [window.localStorage.getItem(RELOAD_MARKER), window.localStorage.getItem(RELOAD_ACTIVE)];
        const session = prfSession(jwt({ exp }));
        setOpenPasskey(session);
        // The sign-in writes both at once, before the retry runs in the queue.
        const atSignIn = kept();
        await settle(() => mockReloadSecret.mock.calls.length > 0);
        const afterRetry = [stored(), ...kept()];
        answer({ secret: SECRET });
        await settle(() => stored()?.token === session.token);
        expect(atSignIn).toEqual([String(exp * 1000), expect.any(String)]);
        expect(afterRetry).toEqual([undefined, ...atSignIn]);
        expect(stored()?.token).toBe(session.token);
        expect(kept()).toEqual(atSignIn);
      });

      it('a session that opens on this page replaces the entry and ends its session after the delay, as any sign-in', async () => {
        await openingWithoutDevice('before-sign-in');
        mockDeviceFails = false;
        const delay = holdReplacedEnd();
        const session = prfSession();
        setOpenPasskey(session);
        await settle(() => stored()?.token === session.token && delay.pending() > 0);
        await settle();
        // The retry left the store to the sign-in: nothing ended at once.
        expect(mockLogout).not.toHaveBeenCalled();
        expect(copy()).toBeUndefined();
        expect(window.localStorage.getItem(RELOAD_MARKER)).not.toBeNull();
        delay.end();
        await settle(() => mockLogout.mock.calls.length > 0);
        expect(mockLogout.mock.calls).toEqual([['before-sign-in']]);
        expect(stored()?.token).toBe(session.token);
        // The failed removal is done: the next online runs nothing again.
        const loads = mockDeviceLoads;
        online();
        await settle();
        expect(mockDeviceLoads).toBe(loads);
      });

      // Review 2 on a9949e97, defect 1: the retry runs in the queue before this page's sign-in is kept, but after it set
      // its marker; an entry another tab kept since the failed removal (a tab that may still be in a payment) must not
      // be removed and ended at once, only replaced by the sign-in and ended REPLACED_SESSION_DELAY_MS later.
      it('a sign-in here after another tab kept its entry ends that session only after the delay', async () => {
        await openingWithoutDevice('failed-removal');
        mockDeviceFails = false;
        plant('other-tab-paying');
        const delay = holdReplacedEnd();
        const session = prfSession();
        setOpenPasskey(session);
        await settle(() => stored()?.token === session.token && delay.pending() > 0);
        await settle();
        expect(mockLogout).not.toHaveBeenCalled();
        expect(delay.pending()).toBe(1);
        delay.end();
        await settle(() => mockLogout.mock.calls.length > 0);
        expect(mockLogout.mock.calls).toEqual([['other-tab-paying']]);
        expect(stored()?.token).toBe(session.token);
      });

      describe('with a localStorage that cannot be read (every marker reads 0)', () => {
        let denied: jest.SpyInstance[] = [];
        const deny = () => {
          throw new Error('denied');
        };

        // An opening whose device part fails while localStorage cannot be read; the entry stays.
        async function unreadableOpeningWithoutDevice(token: string): Promise<void> {
          plant(token);
          mockStoreData.set(`${DISPLAY_NAMESPACE}/${DISPLAY_ENTRY}`, shownCopy);
          denied = (['getItem', 'setItem', 'removeItem'] as const).map((name) =>
            jest.spyOn(Storage.prototype, name).mockImplementation(deny),
          );
          mockDeviceFails = true;
          const loads = mockDeviceLoads;
          start();
          await settle(() => mockDeviceLoads > loads);
          await settle();
          expect(stored()?.token).toBe(token);
          mockDeviceFails = false;
        }

        afterEach(() => {
          denied.forEach((spy) => spy.mockRestore());
          denied = [];
          window.localStorage.removeItem(RELOAD_MARKER);
        });

        it('with no tab holding the wallet: removes the entry once online, its session ends only after the delay', async () => {
          await unreadableOpeningWithoutDevice('unreadable-offline');
          online();
          await settle(() => stored() === undefined);
          expect(copy()).toBeUndefined();
          await endsOnlyLater();
          await settle(() => mockLogout.mock.calls.length > 0);
          expect(mockLogout.mock.calls).toEqual([['unreadable-offline']]);
        });

        // Review 1 on b258ce3c, defect 2: the marker cannot tell whether another tab keeps the entry; that tab holds the
        // wallet's Web Lock (it signed in and may be in a payment): the retry leaves its entry and ends nothing.
        it('while a tab holds the wallet: leaves the entry and ends nothing, also after the delay', async () => {
          await unreadableOpeningWithoutDevice('unreadable-failed');
          mockStoreData.set(ENTRY, { ...stored(), token: 'other-tab-paying' });
          onOpen.walletHeldByATab.mockResolvedValue(true);
          online();
          await settle(() => onOpen.walletHeldByATab.mock.calls.length > 1);
          await settle();
          expect(stored()?.token).toBe('other-tab-paying');
          expect(delay.pending()).toBe(0);
          expect(mockLogout).not.toHaveBeenCalled();
        });

        // Invariant A: the retry cannot tell entries apart here, but the entry of the session this page keeps is its own.
        it('never removes the entry of the session this page keeps', async () => {
          await unreadableOpeningWithoutDevice('before-keep');
          const session = prfSession();
          await keepOpenPasskey(session);
          expect(stored()?.token).toBe(session.token);
          online();
          await settle(() => mockDeviceLoads > 0 && mockStore.get.mock.calls.length > 2);
          await settle();
          expect(stored()?.token).toBe(session.token);
          expect(mockLogout).not.toHaveBeenCalled();
          await forgetOpenPasskey(session.token);
        });

        it('ends nothing when the delay is over while that token is the stored entry again', async () => {
          await unreadableOpeningWithoutDevice('stored-again');
          const entry = stored();
          online();
          await settle(() => stored() === undefined && delay.pending() > 0);
          // A tab keeps that session's entry again by the end of the delay.
          mockStoreData.set(ENTRY, entry);
          delay.end();
          await settle();
          expect(mockLogout).not.toHaveBeenCalled();
        });

        it('leaves the store to a sign-in here, which ends the entry it replaces only after the delay', async () => {
          await unreadableOpeningWithoutDevice('unreadable-failed');
          mockStoreData.set(ENTRY, { ...stored(), token: 'other-tab-paying' });
          const delay = holdReplacedEnd();
          const session = prfSession();
          setOpenPasskey(session);
          await settle(() => stored()?.token === session.token && delay.pending() > 0);
          await settle();
          expect(mockLogout).not.toHaveBeenCalled();
          delay.end();
          await settle(() => mockLogout.mock.calls.length > 0);
          expect(mockLogout.mock.calls).toEqual([['other-tab-paying']]);
          setOpenPasskey(undefined);
          await settle();
        });
      });

      it('leaves the session this page kept since', async () => {
        await openingWithoutDevice('replaced-here');
        mockDeviceFails = false;
        const delay = holdReplacedEnd();
        const session = prfSession();
        await keepOpenPasskey(session);
        // The keep replaced the entry and ends its session after the delay (switch on).
        expect(mockLogout).not.toHaveBeenCalled();
        delay.end();
        await settle(() => mockLogout.mock.calls.length > 0);
        expect(mockLogout.mock.calls).toEqual([['replaced-here']]);
        mockLogout.mockClear();
        online();
        await settle();
        expect(stored()?.token).toBe(session.token);
        expect(mockLogout).not.toHaveBeenCalled();
        await forgetOpenPasskey(session.token);
      });

      it('leaves an entry another tab kept since', async () => {
        await openingWithoutDevice('replaced-elsewhere');
        mockDeviceFails = false;
        // Another tab kept its session (and ended the one it replaced there).
        plant('other-tab');
        online();
        await settle();
        expect(stored()?.token).toBe('other-tab');
        expect(copy()).toEqual(shownCopy);
        expect(mockLogout).not.toHaveBeenCalled();
      });

      it('leaves an entry another tab kept while the retry read the store', async () => {
        await openingWithoutDevice('read-then-replaced');
        mockDeviceFails = false;
        // The retry reads the old entry; meanwhile another tab finishes its sign-in and keeps its own.
        mockStore.get.mockImplementationOnce(async (namespace: string, key: string) => {
          const before = mockStoreData.get(`${namespace}/${key}`);
          plant('other-tab-meanwhile');
          return before;
        });
        online();
        await settle(() => mockStore.get.mock.calls.length > 0);
        await settle();
        expect(stored()?.token).toBe('other-tab-meanwhile');
        expect(copy()).toEqual(shownCopy);
        expect(mockLogout).not.toHaveBeenCalled();
      });

      it('ends the session of a lock whose own entry was never written, once the device part loads', async () => {
        start();
        mockDeviceFails = true;
        const session = prfSession();
        await keepOpenPasskey(session);
        // The lock (a DFX logout) while the device part still fails: nothing could be written or removed.
        await forgetOpenPasskey();
        expect(stored()).toBeUndefined();
        expect(mockLogout).not.toHaveBeenCalled();
        mockDeviceFails = false;
        online();
        await settle(() => mockLogout.mock.calls.length > 0);
        await settle();
        expect(mockLogout.mock.calls).toEqual([[session.token]]);
      });

      // Invariants A and B: the token is the entry a tab keeps (its marker is in the future and this page did not set it).
      it('a failed removal of a token another tab keeps leaves that entry and never ends it while it is stored', async () => {
        plant('kept-elsewhere');
        onOpen.walletHeldByATab.mockResolvedValue(true);
        start();
        await settle();
        mockDeviceFails = true;
        await forgetOpenPasskey('kept-elsewhere');
        mockDeviceFails = false;
        online();
        await settle(() => delay.pending() > 0);
        await settle();
        expect(stored()?.token).toBe('kept-elsewhere');
        expect(mockLogout).not.toHaveBeenCalled();
        delay.end();
        await settle();
        expect(mockLogout).not.toHaveBeenCalled();
      });

      it('ends the session a removal of one token was asked for, once the device part loads', async () => {
        // Another tab holds the wallet at this start, so its entry stays; it signs out (its marker goes, the entry stays
        // because its own removal did not run); then this page removes that one session.
        plant('asked-for');
        onOpen.walletHeldByATab.mockResolvedValue(true);
        start();
        await settle();
        expect(stored()?.token).toBe('asked-for');
        window.localStorage.removeItem(RELOAD_MARKER);
        mockDeviceFails = true;
        await forgetOpenPasskey('asked-for');
        expect(mockLogout).not.toHaveBeenCalled();
        mockDeviceFails = false;
        online();
        await settle(() => stored() === undefined);
        // Not this page's own session: it ends only after the delay, once.
        await endsOnlyLater();
        await settle(() => mockLogout.mock.calls.length > 0);
        await settle();
        expect(mockLogout.mock.calls).toEqual([['asked-for']]);
      });

      it('removes a copy left without an entry, and ends no session', async () => {
        await openingWithoutDevice();
        mockDeviceFails = false;
        online();
        await settle(() => copy() === undefined);
        expect(mockLogout).not.toHaveBeenCalled();
      });

      it('runs nothing again while the switch is off', async () => {
        onOpen.passkeyOnOpen.mockReturnValue(false);
        plant('off');
        mockDeviceFails = true;
        start();
        const loads = mockDeviceLoads;
        await forgetOpenPasskey();
        expect(mockDeviceLoads).toBeGreaterThan(loads);
        expect(window.localStorage.getItem(RELOAD_MARKER)).toBeNull();
        mockDeviceFails = false;
        onOpen.passkeyOnOpen.mockReturnValue(true);
        start();
        online();
        await settle();
        expect(stored()?.token).toBe('off');
        expect(mockLogout).not.toHaveBeenCalled();
      });
    });

    // An opening while wallet-api cannot be reached: the entry goes at once, and the sign-out wallet-api did not take is
    // held in this page's memory and sent again once the browser is online or a session opens here.
    describe('a sign-out wallet-api did not take', () => {
      const online = () => window.dispatchEvent(new Event('online'));
      const offline = () => new TypeError('Failed to fetch');
      const calls = () => mockLogout.mock.calls.map(([token]) => token as string);

      // An opening of the app whose sign-out of `token` fails with `error`; resolves once it was sent.
      async function openingWithout(token: string, error: unknown): Promise<void> {
        plant(token);
        mockStoreData.set(`${DISPLAY_NAMESPACE}/${DISPLAY_ENTRY}`, shownCopy);
        mockLogout.mockRejectedValue(error);
        start();
        await settle(() => stored() === undefined);
        // Not this page's own session: its sign-out is sent once the delay is over.
        await endsOnlyLater();
        await settle(() => calls().includes(token));
        await settle();
        mockLogout.mockReset();
        mockLogout.mockResolvedValue(undefined);
      }

      // Nothing stays held for the next case: the browser is online, and wallet-api takes every sign-out.
      afterEach(async () => {
        mockDeviceFails = false;
        mockLogout.mockResolvedValue(undefined);
        online();
        await settle();
      });

      it('removes the entry and its copy at once and sends the sign-out again when the browser is online', async () => {
        await openingWithout('offline-start', offline());
        expect(stored()).toBeUndefined();
        expect(mockStoreData.get(`${DISPLAY_NAMESPACE}/${DISPLAY_ENTRY}`)).toBeUndefined();
        expect(window.localStorage.getItem(RELOAD_MARKER)).toBeNull();

        // Still offline: the retry fails as well, and the token stays held.
        mockLogout.mockRejectedValue(offline());
        online();
        await settle(() => calls().length > 0);
        await settle();
        expect(calls()).toEqual(['offline-start']);

        mockLogout.mockReset();
        mockLogout.mockResolvedValue(undefined);
        online();
        await settle(() => calls().length > 0);
        expect(calls()).toEqual(['offline-start']);

        // Taken: nothing is sent again.
        mockLogout.mockClear();
        online();
        await settle();
        expect(mockLogout).not.toHaveBeenCalled();
      });

      it('sends it again when a session opens on this page, never the sign-out of that session', async () => {
        await openingWithout('unreachable', Object.assign(new Error('wallet-api unavailable'), { statusCode: 503 }));
        const session = prfSession();
        setOpenPasskey(session);
        await settle(() => calls().includes('unreachable'));
        expect(calls()).toEqual(['unreachable']);
        await settle(() => stored()?.token === session.token);
        setOpenPasskey(undefined);
        await settle(() => calls().includes(session.token));
        mockLogout.mockClear();
        online();
        await settle();
        expect(mockLogout).not.toHaveBeenCalled();
      });

      it('never sends the sign-out of the session open on this page', async () => {
        await openingWithout('same-token', offline());
        setOpenPasskey({ ...prfSession('same-token'), keys: undefined });
        online();
        await settle();
        expect(mockLogout).not.toHaveBeenCalled();
        setOpenPasskey(undefined);
      });

      // Invariant B: a held sign-out is not sent again while its token is the stored entry (a tab keeps it).
      it('does not send it again while its token is the stored entry, and sends it once it is not', async () => {
        await openingWithout('stored-again', offline());
        plant('stored-again');
        online();
        await settle();
        expect(mockLogout).not.toHaveBeenCalled();
        mockStoreData.delete(ENTRY);
        online();
        await settle(() => calls().length > 0);
        expect(calls()).toEqual(['stored-again']);
      });

      it('holds the delayed end when the device part fails as the delay ends, and sends it once online', async () => {
        plant('delayed-offline');
        start();
        await settle(() => stored() === undefined && delay.pending() > 0);
        mockDeviceFails = true;
        delay.end();
        await settle();
        expect(mockLogout).not.toHaveBeenCalled();
        mockDeviceFails = false;
        online();
        await settle(() => calls().length > 0);
        expect(calls()).toEqual(['delayed-offline']);
      });

      it('does not send again a sign-out wallet-api refused: that session is no longer live', async () => {
        await openingWithout('refused', Object.assign(new Error('Unauthorized'), { statusCode: 401 }));
        online();
        await settle();
        expect(mockLogout).not.toHaveBeenCalled();
      });

      it('keeps the token held while the device part cannot be loaded', async () => {
        await openingWithout('no-device', offline());
        mockDeviceFails = true;
        online();
        await settle();
        expect(mockLogout).not.toHaveBeenCalled();
        mockDeviceFails = false;
        online();
        await settle(() => calls().length > 0);
        expect(calls()).toEqual(['no-device']);
      });

      // The waits started, with RESTORE_CHECK_MS and the delay of Invariant B cut to nothing: a sign-out without an answer
      // ends its wait at once.
      function quickWaits(): unknown[] {
        // The capture of the delayed ends (beforeEach) gives way to this one.
        if (jest.isMockFunction(global.setTimeout)) (global.setTimeout as unknown as jest.SpyInstance).mockRestore();
        const realSetTimeout = global.setTimeout;
        const waits: unknown[] = [];
        jest.spyOn(global, 'setTimeout').mockImplementation(((handler: () => void, ms?: number) => {
          waits.push(ms);
          return realSetTimeout(handler, ms === RESTORE_CHECK_MS || ms === REPLACED_SESSION_DELAY_MS ? 0 : ms);
        }) as typeof setTimeout);
        return waits;
      }

      it('holds a sign-out that gets no answer within RESTORE_CHECK_MS and sends it again when the browser is online', async () => {
        const waits = quickWaits();
        plant('hanging');
        mockLogout.mockImplementation(() => new Promise<void>(() => undefined));
        start();
        await settle(() => stored() === undefined && calls().includes('hanging'));
        await settle();
        expect(waits).toContain(RESTORE_CHECK_MS);
        mockLogout.mockReset();
        mockLogout.mockResolvedValue(undefined);

        online();
        await settle(() => calls().length > 0);
        expect(calls()).toEqual(['hanging']);

        // Taken: nothing is sent again.
        mockLogout.mockClear();
        online();
        await settle();
        expect(mockLogout).not.toHaveBeenCalled();
      });

      it('a late answer of a sign-out that timed out holds nothing again and leaves a newer session alone', async () => {
        quickWaits();
        let answerLate: (error: unknown) => void = () => undefined;
        plant('late');
        mockLogout.mockImplementation(
          () =>
            new Promise<void>((_resolve, reject) => {
              answerLate = reject;
            }),
        );
        start();
        await settle(() => stored() === undefined && calls().includes('late'));
        await settle();
        mockLogout.mockReset();
        mockLogout.mockResolvedValue(undefined);

        // A session opens on this page: the held sign-out goes again and is taken.
        const session = prfSession();
        setOpenPasskey(session);
        await settle(() => calls().includes('late') && stored()?.token === session.token);
        await settle();
        mockLogout.mockClear();

        // The first attempt answers only now, as not taken: nothing is held again, the newer session stays.
        answerLate(offline());
        await settle();
        online();
        await settle();
        expect(mockLogout).not.toHaveBeenCalled();
        expect(stored()?.token).toBe(session.token);
        setOpenPasskey(undefined);
        await settle(() => calls().includes(session.token));
      });

      it('does not bound the sign-out while the switch is off, as before', async () => {
        const waits = quickWaits();
        onOpen.passkeyOnOpen.mockReturnValue(false);
        plant('off-hanging');
        start();
        mockLogout.mockImplementation(() => new Promise<void>(() => undefined));
        await forgetOpenPasskey();
        await settle(() => calls().includes('off-hanging'));
        await settle();
        expect(waits).not.toContain(RESTORE_CHECK_MS);
        mockLogout.mockReset();
        mockLogout.mockResolvedValue(undefined);
        onOpen.passkeyOnOpen.mockReturnValue(true);
        start();
        online();
        await settle();
        expect(mockLogout).not.toHaveBeenCalled();
      });

      it('holds nothing while the switch is off, and a start with it off sends nothing again', async () => {
        // Off: a sign-out that fails is not held, also for a later start with the switch on.
        onOpen.passkeyOnOpen.mockReturnValue(false);
        plant('off');
        start();
        mockLogout.mockRejectedValue(offline());
        await forgetOpenPasskey();
        await settle(() => calls().includes('off'));
        await settle();
        mockLogout.mockReset();
        mockLogout.mockResolvedValue(undefined);
        onOpen.passkeyOnOpen.mockReturnValue(true);
        start();
        online();
        await settle();
        expect(mockLogout).not.toHaveBeenCalled();

        // Held while on; a start with the switch off listens to nothing and sends nothing again.
        await openingWithout('held', offline());
        onOpen.passkeyOnOpen.mockReturnValue(false);
        start();
        online();
        setOpenPasskey({ ...prfSession(), keys: undefined });
        await settle();
        expect(mockLogout).not.toHaveBeenCalled();
        setOpenPasskey(undefined);
        onOpen.passkeyOnOpen.mockReturnValue(true);
        start();
      });
    });

    describe('at pagehide', () => {
      it('the tab that holds the kept entry writes its mark with the end of that entry', async () => {
        start();
        await keepOpenPasskey(prfSession());
        hide(false);
        expect(onOpen.markOpenTab).toHaveBeenCalledWith(Number(window.localStorage.getItem(RELOAD_MARKER)));
        expect(onOpen.clearOpenTabMark).not.toHaveBeenCalled();
      });

      it('the offline view of a kept entry writes the mark of that entry', () => {
        start();
        const end = plant('kept');
        showWalletDisplay({ entry: 'kept', end, display: shownCopy as WalletDisplay });
        hide(false);
        expect(onOpen.markOpenTab).toHaveBeenCalledWith(end);
      });

      it('a tab that holds no entry, or whose entry another tab replaced, removes its mark', async () => {
        start();
        hide(false);
        expect(onOpen.clearOpenTabMark).toHaveBeenCalledTimes(1);
        await keepOpenPasskey(prfSession());
        window.localStorage.setItem(RELOAD_MARKER, String(Date.now() + 7_200_000));
        hide(false);
        expect(onOpen.clearOpenTabMark).toHaveBeenCalledTimes(2);
        expect(onOpen.markOpenTab).not.toHaveBeenCalled();
      });

      it('a page that goes into the back/forward cache counts as an opening and removes the entry it kept', async () => {
        start();
        const session = prfSession();
        await keepOpenPasskey(session);
        hide(true);
        expect(onOpen.clearOpenTabMark).toHaveBeenCalled();
        expect(onOpen.forgetReloadedEntry).toHaveBeenCalled();
        expect(onOpen.markOpenTab).not.toHaveBeenCalled();
        await settle(() => stored() === undefined);
        expect(stored()).toBeUndefined();
        expect(mockLogout).toHaveBeenCalledWith(session.token);
      });

      it('a page that kept nothing ends no session when it goes into the back/forward cache', async () => {
        plant('other-tab');
        onOpen.walletHeldByATab.mockResolvedValue(true);
        start();
        const removals = reloadRemovals();
        hide(true);
        // A removal is counted all the same, so a restore of this page that may still run opens nothing.
        expect(reloadRemovals()).toBe(removals + 1);
        await settle();
        expect(stored()?.token).toBe('other-tab');
        expect(mockLogout).not.toHaveBeenCalled();
      });
    });

    // The reload of the tab that held the wallet restores its entry; the restore waits for wallet-api (up to
    // 2 × RESTORE_CHECK_MS). A page that goes into the back/forward cache meanwhile comes back as an opening: the restore
    // opens nothing, the entry goes and its session ends, whatever step the restore was in.
    describe('a restore that still runs when the page goes into the back/forward cache', () => {
      // An answer of wallet-api the case holds; one a failed assertion left held fails after the case (pending).
      function waiting<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
        let resolve: (value: T) => void = () => undefined;
        const promise = pending<T>(
          (next) => (resolve = next),
          (_next, fail) => fail(new Error('released')),
        );
        return { promise, resolve };
      }

      // What the page before the reload left: the entry with its marker, kept by another document (this page has not
      // kept or restored it: `keptToken` is unset), and the proof that this load is the reload of its tab.
      async function leftByReload(kind: 'PRF' | 'password'): Promise<string> {
        let token: string;
        let end: number;
        if (kind === 'password') {
          token = 'reloaded-password';
          end = plant(token, undefined, 'password');
        } else {
          const session = prfSession();
          await keepOpenPasskey(session);
          const record = stored();
          end = Number(window.localStorage.getItem(RELOAD_MARKER));
          await forgetOpenPasskey(session.token);
          await settle(() => stored() === undefined);
          mockStoreData.set(ENTRY, record);
          window.localStorage.setItem(RELOAD_MARKER, String(end));
          window.localStorage.setItem(RELOAD_ACTIVE, String(Date.now()));
          token = session.token;
        }
        jest.clearAllMocks();
        onOpen.passkeyOnOpen.mockReturnValue(true);
        onOpen.reloadedEntry.mockReturnValue(end);
        start();
        await settle();
        expect(stored()?.token).toBe(token);
        expect(mockLogout).not.toHaveBeenCalled();
        return token;
      }

      // `restored`: this page restored the session (its own, ended at once); otherwise it is the session of the entry the
      // reload left, not this page's own, and it ends only after the delay (Invariant B).
      async function endedAfterTheReturn(token: string, restored = false): Promise<void> {
        await settle(() => stored() === undefined);
        if (!restored) await endsOnlyLater();
        await settle(() => mockLogout.mock.calls.length > 0);
        expect(stored()).toBeUndefined();
        expect(window.localStorage.getItem(RELOAD_MARKER)).toBeNull();
        expect(mockLogout).toHaveBeenCalledWith(token);
        expect(mockKeysFromWords).not.toHaveBeenCalled();
      }

      it.each(['PRF', 'password'] as const)('a %s wallet: during the token check', async (kind) => {
        const token = await leftByReload(kind);
        const check = waiting<unknown>();
        mockCredentials.mockReturnValue(check.promise);
        const restoring = restoreOpenPasskey();
        await settle(() => mockCredentials.mock.calls.length > 0);
        const removals = reloadRemovals();
        hide(true);
        expect(reloadRemovals()).toBeGreaterThan(removals);
        // Back from the cache: wallet-api answers only now.
        check.resolve([]);
        expect(await restoring).toBeUndefined();
        await endedAfterTheReturn(token);
      });

      it('a PRF wallet: during the reload secret', async () => {
        const token = await leftByReload('PRF');
        const secret = waiting<unknown>();
        mockReloadSecret.mockReturnValue(secret.promise);
        const restoring = restoreOpenPasskey();
        await settle(() => mockReloadSecret.mock.calls.length > 0);
        hide(true);
        secret.resolve({ secret: SECRET });
        expect(await restoring).toBeUndefined();
        await endedAfterTheReturn(token);
      });

      it('a PRF wallet: while wallet-api does not answer, no offline view either', async () => {
        const token = await leftByReload('PRF');
        mockStoreData.set(`${DISPLAY_NAMESPACE}/${DISPLAY_ENTRY}`, shownCopy);
        const check = waiting<unknown>();
        mockCredentials.mockReturnValue(check.promise);
        const restoring = restoreOpenPasskey();
        await settle(() => mockCredentials.mock.calls.length > 0);
        hide(true);
        check.resolve(Promise.reject(new TypeError('Failed to fetch')));
        expect(await restoring).toBeUndefined();
        await endedAfterTheReturn(token);
        expect(await restoreWalletDisplay()).toBeUndefined();
      });

      // The password part of a password wallet (seed state, device unlock) runs after restoreOpenPasskey returned: the
      // session counts as restored by this page then, and the screen compares reloadRemovals() (connect-passkey.tsx).
      it('a password wallet: during its password part (seed state and device unlock)', async () => {
        const token = await leftByReload('password');
        const restored = await restoreOpenPasskey();
        expect(restored?.token).toBe(token);
        const removals = reloadRemovals();
        hide(true);
        expect(reloadRemovals()).toBeGreaterThan(removals);
        await endedAfterTheReturn(token, true);
      });

      it('an entry another tab kept since stays, and the restore opens nothing all the same', async () => {
        await leftByReload('password');
        const check = waiting<unknown>();
        mockCredentials.mockReturnValue(check.promise);
        const restoring = restoreOpenPasskey();
        await settle(() => mockCredentials.mock.calls.length > 0);
        // Another tab signed in meanwhile: its entry has another end.
        const other = plant('other-tab', Date.now() + 7_200_000);
        const removals = reloadRemovals();
        hide(true);
        expect(reloadRemovals()).toBe(removals + 1);
        check.resolve([]);
        expect(await restoring).toBeUndefined();
        await settle();
        expect(stored()?.token).toBe('other-tab');
        expect(window.localStorage.getItem(RELOAD_MARKER)).toBe(String(other));
        expect(mockLogout).not.toHaveBeenCalled();
      });
    });

    // The opening reads the store only after the device part loaded, which can take a while: a tab that signs in
    // meanwhile keeps its entry and its session, and its sign-in ends the session of the closed tab's entry.
    describe('an opening while a tab signs in', () => {
      // A case that fails before it releases its read must not hold the queue of the cases after it.
      let held: { release: () => void } | undefined;
      afterEach(() => {
        held?.release();
        held = undefined;
      });

      function holdFirstStoreRead(): { release: () => void } {
        const record = mockStoreData.get(ENTRY);
        const hold = { release: () => undefined as void };
        mockStore.get.mockImplementationOnce(() =>
          pending(
            (resolve) => (hold.release = () => resolve(record)),
            (resolve) => resolve(record),
          ),
        );
        held = hold;
        return hold;
      }

      it('leaves the entry and the session of a sign-in another tab finished while it read the store', async () => {
        plant('closed-tab');
        const hold = holdFirstStoreRead();
        start();
        await settle(() => mockStore.get.mock.calls.length > 0);
        // The marker the opening saw goes at once.
        expect(window.localStorage.getItem(RELOAD_MARKER)).toBeNull();
        // Another tab signs in now: its marker, then its entry.
        const newer = Date.now() + 7_200_000;
        window.localStorage.setItem(RELOAD_MARKER, String(newer));
        mockStoreData.set(ENTRY, { v: RELOAD_VERSION, token: 'new-tab', accountId: 'account-1', expiresAt: newer });
        hold.release();
        await settle();
        expect(stored()?.token).toBe('new-tab');
        expect(window.localStorage.getItem(RELOAD_MARKER)).toBe(String(newer));
        expect(mockLogout).not.toHaveBeenCalled();
      });

      it('the sign-in that replaces the closed tab’s entry ends that session after the delay', async () => {
        plant('closed-tab');
        const hold = holdFirstStoreRead();
        start();
        await settle(() => mockStore.get.mock.calls.length > 0);
        // The opening reads the store (and is held there) before the sign-in, or the sign-in would wait for the held read.
        expect(mockStore.get).toHaveBeenCalled();
        const delay = holdReplacedEnd();
        const session = prfSession();
        const keeping = keepOpenPasskey(session);
        hold.release();
        await keeping;
        expect(stored()?.token).toBe(session.token);
        expect(mockLogout).not.toHaveBeenCalled();
        delay.end();
        await settle(() => mockLogout.mock.calls.length > 0);
        expect(mockLogout).toHaveBeenCalledWith('closed-tab');
        expect(mockLogout).not.toHaveBeenCalledWith(session.token);
      });

      it('removes no entry whose end is not the one it saw', async () => {
        const end = plant('closed-tab');
        mockStoreData.set(ENTRY, { ...stored(), token: 'other-entry', expiresAt: end + 5 });
        start();
        await settle(() => window.localStorage.getItem(RELOAD_MARKER) === null);
        await settle();
        expect(stored()?.token).toBe('other-entry');
        expect(mockLogout).not.toHaveBeenCalled();
      });
    });

    // The restore of this document's reload ended and the page holds nothing of the entry (connect-passkey.tsx): the
    // reload proof is spent, and with `ran` the entry of the reload goes with its session, as at an opening.
    describe('the end of a reload in this document', () => {
      async function reloaded(token = 'reloaded'): Promise<number> {
        const end = plant(token);
        onOpen.reloadedEntry.mockReturnValue(end);
        start();
        await settle();
        return end;
      }

      it('spends the proof, removes the entry of the reload and ends its session', async () => {
        await reloaded();
        await endReloadOfDocument(true);
        // The entry of the reload, which this page did not restore: its session ends after the delay.
        await endsOnlyLater();
        await settle(() => mockLogout.mock.calls.length > 0);
        expect(onOpen.forgetReloadedEntry).toHaveBeenCalledTimes(1);
        expect(stored()).toBeUndefined();
        expect(window.localStorage.getItem(RELOAD_MARKER)).toBeNull();
        expect(mockLogout).toHaveBeenCalledWith('reloaded');
      });

      it('ends the session this page restored for that entry once', async () => {
        await reloaded('restored');
        expect((await restoreOpenPasskey())?.token).toBe('restored');
        await endReloadOfDocument(true);
        await settle(() => mockLogout.mock.calls.length > 0);
        await settle();
        expect(stored()).toBeUndefined();
        expect(mockLogout.mock.calls).toEqual([['restored']]);
      });

      it('ends the session this page restored also when its entry is no longer in the store', async () => {
        await reloaded('restored');
        expect((await restoreOpenPasskey())?.token).toBe('restored');
        mockStoreData.delete(ENTRY);
        await endReloadOfDocument(true);
        await settle(() => mockLogout.mock.calls.length > 0);
        expect(mockLogout).toHaveBeenCalledWith('restored');
        expect(window.localStorage.getItem(RELOAD_MARKER)).toBeNull();
      });

      it('only spends the proof when the restore did not ask for the entry (another tab held the wallet)', async () => {
        await reloaded();
        await endReloadOfDocument(false);
        await settle();
        expect(onOpen.forgetReloadedEntry).toHaveBeenCalledTimes(1);
        expect(stored()?.token).toBe('reloaded');
        expect(mockLogout).not.toHaveBeenCalled();
      });

      it('leaves an entry kept or removed since, and a load that was no reload', async () => {
        const end = await reloaded();
        window.localStorage.setItem(RELOAD_MARKER, String(end + 1));
        await endReloadOfDocument(true);
        onOpen.reloadedEntry.mockReturnValue(undefined);
        await endReloadOfDocument(true);
        await settle();
        expect(stored()?.token).toBe('reloaded');
        expect(mockLogout).not.toHaveBeenCalled();
      });

      it('holds the restored session when the device part fails, and ends it once the browser is online', async () => {
        await reloaded('restored');
        expect((await restoreOpenPasskey())?.token).toBe('restored');
        // The store no longer names the session: only the page's own memory can end it.
        mockStoreData.delete(ENTRY);
        mockDeviceFails = true;
        await endReloadOfDocument(true).catch(() => undefined);
        await settle();
        expect(mockLogout).not.toHaveBeenCalled();
        mockDeviceFails = false;
        window.dispatchEvent(new Event('online'));
        await settle(() => mockLogout.mock.calls.length > 0);
        expect(mockLogout).toHaveBeenCalledWith('restored');
      });
    });

    // Review 1 on 97a6b659 (SEC-260 with the switch on): tab A holds the open wallet and stays hidden, so it writes no
    // activity; this page starts while A holds the Web Lock and follows A's entry to its idle end, where the entry goes
    // (the idle exception of Invariant A) and no session ends (Invariant B).
    describe("another tab's entry at its idle end", () => {
      // A's entry with one second left of its idle time; this page starts while A holds the lock (the start's own store
      // reads, the sweep of the display copy, are done before the case hooks the next read).
      async function startBesideIdleTab(): Promise<number> {
        const end = plant('tab-a-hidden');
        window.localStorage.setItem(RELOAD_ACTIVE, String(Date.now() - RELOAD_IDLE_MS + 1_000));
        onOpen.walletHeldByATab.mockResolvedValue(true);
        start();
        await settle(() => onOpen.walletHeldByATab.mock.calls.length > LOCK_RECHECKS);
        await settle();
        expect(stored()?.token).toBe('tab-a-hidden');
        return end;
      }

      it('goes at its idle end with its marker and time of activity, and no session ends', async () => {
        await startBesideIdleTab();
        await settle(() => stored() === undefined);
        expect(stored()).toBeUndefined();
        expect(window.localStorage.getItem(RELOAD_MARKER)).toBeNull();
        expect(window.localStorage.getItem(RELOAD_ACTIVE)).toBeNull();
        await settle();
        expect(delay.pending()).toBe(0);
        expect(mockLogout).not.toHaveBeenCalled();
      });

      it('stays when activity moved its idle end while the store was read', async () => {
        const end = await startBesideIdleTab();
        mockStore.get.mockImplementationOnce(async (namespace: string, key: string) => {
          window.localStorage.setItem(RELOAD_ACTIVE, String(Date.now()));
          return mockStoreData.get(`${namespace}/${key}`);
        });
        await settle(() => false);
        expect(stored()?.token).toBe('tab-a-hidden');
        expect(window.localStorage.getItem(RELOAD_MARKER)).toBe(String(end));
        expect(mockLogout).not.toHaveBeenCalled();
      });

      it('leaves a stored entry of another end than the marker its timer read', async () => {
        const end = await startBesideIdleTab();
        mockStore.get.mockImplementationOnce(async (namespace: string, key: string) => {
          // Another entry is stored by now; the marker and the idle time are still those of the timer.
          mockStoreData.set(ENTRY, { ...stored(), token: 'other-end', expiresAt: end + 5 });
          return mockStoreData.get(`${namespace}/${key}`);
        });
        await settle(() => false);
        expect(stored()?.token).toBe('other-end');
        expect(mockLogout).not.toHaveBeenCalled();
      });

      // The exception holds only for the idle removal of removeAt: a lock without a token names the entry by the marker
      // it saw as well, but another tab's marker set again meanwhile leaves that entry, idle or not.
      it('is no exception for a removal that is not the idle one', async () => {
        const end = plant('tab-q-idle');
        window.localStorage.setItem(RELOAD_ACTIVE, String(Date.now() - RELOAD_IDLE_MS - 1));
        mockStore.get.mockImplementationOnce(async (namespace: string, key: string) => {
          window.localStorage.setItem(RELOAD_MARKER, String(end));
          return mockStoreData.get(`${namespace}/${key}`);
        });
        await forgetOpenPasskey();
        await settle();
        expect(stored()?.token).toBe('tab-q-idle');
        expect(window.localStorage.getItem(RELOAD_MARKER)).toBe(String(end));
      });

      it('stays when the marker changed while the store was read', async () => {
        await startBesideIdleTab();
        const newer = String(Date.now() + 7_200_000);
        mockStore.get.mockImplementationOnce(async (namespace: string, key: string) => {
          window.localStorage.setItem(RELOAD_MARKER, newer);
          return mockStoreData.get(`${namespace}/${key}`);
        });
        await settle(() => false);
        expect(stored()?.token).toBe('tab-a-hidden');
        expect(window.localStorage.getItem(RELOAD_MARKER)).toBe(newer);
        expect(mockLogout).not.toHaveBeenCalled();
      });
    });

    // The Web Lock of a document that was just closed may still be reported as held for a moment.
    describe('a lock that lingers at an opening', () => {
      it('is asked for again, and the entry goes once the lock is free', async () => {
        onOpen.walletHeldByATab.mockResolvedValueOnce(true).mockResolvedValueOnce(true).mockResolvedValue(false);
        plant('closed-tab');
        start();
        await settle(() => stored() === undefined);
        await endsOnlyLater();
        await settle(() => mockLogout.mock.calls.length > 0);
        expect(stored()).toBeUndefined();
        expect(mockLogout).toHaveBeenCalledWith('closed-tab');
        expect(onOpen.walletHeldByATab).toHaveBeenCalledTimes(3);
      });

      it('a lock held through every check leaves the entry to its tab', async () => {
        onOpen.walletHeldByATab.mockResolvedValue(true);
        plant('open-in-other-tab');
        start();
        await settle(() => onOpen.walletHeldByATab.mock.calls.length > LOCK_RECHECKS);
        await settle();
        expect(onOpen.walletHeldByATab).toHaveBeenCalledTimes(LOCK_RECHECKS + 1);
        expect(stored()?.token).toBe('open-in-other-tab');
        expect(mockLogout).not.toHaveBeenCalled();
      });

      // Invariant A: a lock held through every check leaves the entry to its tab also when its marker is no time in the
      // future: nothing tells that entry from the one the tab keeps.
      it('a lock held through every check leaves an entry whose end passed as well', async () => {
        onOpen.walletHeldByATab.mockResolvedValue(true);
        plant('held-ended');
        const ended = String(Date.now() - 1);
        window.localStorage.setItem(RELOAD_MARKER, ended);
        start();
        await settle(() => onOpen.walletHeldByATab.mock.calls.length > LOCK_RECHECKS);
        await settle();
        expect(stored()?.token).toBe('held-ended');
        // This page follows nothing of that tab's entry: no timer for an end that passed, so its marker stays as well.
        expect(window.localStorage.getItem(RELOAD_MARKER)).toBe(ended);
        expect(mockLogout).not.toHaveBeenCalled();
      });

      it('a marker that changes during the wait ends it and leaves the store alone', async () => {
        onOpen.walletHeldByATab.mockResolvedValueOnce(true).mockResolvedValue(false);
        const end = plant('closed-tab');
        start();
        // A sign-in in a tab replaced the entry meanwhile.
        window.localStorage.setItem(RELOAD_MARKER, String(end + 1));
        await settle(() => false);
        expect(onOpen.walletHeldByATab).toHaveBeenCalledTimes(1);
        expect(stored()?.token).toBe('closed-tab');
        expect(mockLogout).not.toHaveBeenCalled();
      });

      it('waits LOCK_RECHECK_MS between the checks', () => {
        expect(LOCK_RECHECK_MS).toBeGreaterThan(0);
        expect(LOCK_RECHECKS * LOCK_RECHECK_MS).toBeLessThan(1000);
      });
    });

    // Review 2 on a9949e97, defect 2: a marker that cannot be read (0) or is no number (NaN) names no end, so an opening
    // removes the stored entry whatever its end and ends its session, at the start and in the restore, as the start
    // does with the switch off.
    describe('a reload marker that is no time in the future', () => {
      const copy = () => mockStoreData.get(`${DISPLAY_NAMESPACE}/${DISPLAY_ENTRY}`);
      let denied: jest.SpyInstance[] = [];

      // localStorage readable again for the next case.
      function allowStorage(): void {
        denied.forEach((spy) => spy.mockRestore());
        denied = [];
      }

      afterEach(allowStorage);

      // The marker of `form`: 'garbled' (a value that is no number) or 'unreadable' (localStorage throws).
      function plantWith(form: 'garbled' | 'unreadable', token: string): void {
        plant(token);
        mockStoreData.set(`${DISPLAY_NAMESPACE}/${DISPLAY_ENTRY}`, shownCopy);
        if (form === 'garbled') {
          window.localStorage.setItem(RELOAD_MARKER, 'garbage');
          return;
        }
        const deny = () => {
          throw new Error('denied');
        };
        denied = (['getItem', 'setItem', 'removeItem'] as const).map((name) =>
          jest.spyOn(Storage.prototype, name).mockImplementation(deny),
        );
      }

      // The marker as the next start finds it: gone (a garbled one), or still there for a storage that cannot be read.
      function expectMarkerGone(form: 'garbled' | 'unreadable'): void {
        allowStorage();
        if (form === 'garbled') expect(window.localStorage.getItem(RELOAD_MARKER)).toBeNull();
        window.localStorage.removeItem(RELOAD_MARKER);
      }

      for (const form of ['garbled', 'unreadable'] as const) {
        it(`${form}: an opening removes the entry and its copy at the start and ends its session`, async () => {
          plantWith(form, `start-${form}`);
          start();
          await settle(() => stored() === undefined);
          await endsOnlyLater();
          await settle(() => mockLogout.mock.calls.length > 0);
          expect(stored()).toBeUndefined();
          expect(copy()).toBeUndefined();
          expect(mockLogout.mock.calls).toEqual([[`start-${form}`]]);
          expectMarkerGone(form);
        });

        it(`${form}: the restore of an opening removes the entry, ends its session and opens nothing`, async () => {
          plantWith(form, `restore-${form}`);
          // The restore holds the wallet's Web Lock itself: no other tab holds it, whatever the query answers.
          onOpen.walletHeldByATab.mockResolvedValue(true);
          expect(await restoreOpenPasskey()).toBeUndefined();
          await endsOnlyLater();
          await settle(() => mockLogout.mock.calls.length > 0);
          expect(stored()).toBeUndefined();
          expect(copy()).toBeUndefined();
          expect(mockLogout.mock.calls).toEqual([[`restore-${form}`]]);
          expect(mockCredentials).not.toHaveBeenCalled();
          expectMarkerGone(form);
        });

        // Review 1 on b258ce3c (Invariant A): the removal cannot tell the entry it saw from one another tab keeps; while
        // a tab holds the wallet's Web Lock when the store was read, the entry stays and nothing ends.
        it(`${form}: an opening leaves an entry it cannot identify while a tab holds the wallet`, async () => {
          plantWith(form, `held-${form}`);
          // Free at the start's checks, held when the queued step reads the store (a tab signed in meanwhile).
          onOpen.walletHeldByATab.mockResolvedValueOnce(false).mockResolvedValue(true);
          start();
          await settle(() => onOpen.walletHeldByATab.mock.calls.length > 1);
          await settle();
          expect(stored()?.token).toBe(`held-${form}`);
          expect(delay.pending()).toBe(0);
          expect(mockLogout).not.toHaveBeenCalled();
          allowStorage();
        });
      }

      it('an end that passed removes the entry whatever its end', async () => {
        plant('ended', Date.now() + 3_600_000);
        window.localStorage.setItem(RELOAD_MARKER, String(Date.now() - 1));
        start();
        await settle(() => stored() === undefined);
        await endsOnlyLater();
        await settle(() => mockLogout.mock.calls.length > 0);
        expect(mockLogout.mock.calls).toEqual([['ended']]);
        expect(window.localStorage.getItem(RELOAD_MARKER)).toBeNull();
      });

      it('a sign-in another tab finished while the store was read keeps its entry and its session', async () => {
        plantWith('garbled', 'garbled-before');
        const newer = Date.now() + 7_200_000;
        mockStore.get.mockImplementationOnce(async () => {
          window.localStorage.setItem(RELOAD_MARKER, String(newer));
          mockStoreData.set(ENTRY, { v: RELOAD_VERSION, token: 'new-tab', accountId: 'account-1', expiresAt: newer });
          return mockStoreData.get(ENTRY);
        });
        start();
        await settle(() => mockStore.get.mock.calls.length > 0);
        await settle();
        expect(stored()?.token).toBe('new-tab');
        expect(window.localStorage.getItem(RELOAD_MARKER)).toBe(String(newer));
        expect(mockLogout).not.toHaveBeenCalled();
      });

      it('a lock that lingers is asked for again for a marker that is no number', async () => {
        onOpen.walletHeldByATab.mockResolvedValueOnce(true).mockResolvedValue(false);
        plantWith('garbled', 'lingering');
        start();
        await settle(() => stored() === undefined);
        await endsOnlyLater();
        await settle(() => mockLogout.mock.calls.length > 0);
        // Twice at the start (held, then free), once more when the queued step cannot tell the entry (Invariant A).
        expect(onOpen.walletHeldByATab).toHaveBeenCalledTimes(3);
        expect(mockLogout.mock.calls).toEqual([['lingering']]);
      });

      it('without an entry nothing fails and nothing runs again', async () => {
        window.localStorage.setItem(RELOAD_MARKER, 'garbage');
        start();
        await settle(() => window.localStorage.getItem(RELOAD_MARKER) === null);
        await settle();
        const loads = mockDeviceLoads;
        window.dispatchEvent(new Event('online'));
        await settle();
        expect(mockDeviceLoads).toBe(loads);
        expect(mockLogout).not.toHaveBeenCalled();
      });
    });

    // A sign-in writes its marker and its time of activity at once and its entry only in the queue. Work of an earlier
    // session that is still in the queue then finds both and must leave them: the keep that follows writes only the
    // marker again, and an entry without its time counts as idle.
    describe('a sign-in while work of an earlier session is still in the queue', () => {
      const marker = () => window.localStorage.getItem(RELOAD_MARKER);
      const active = () => window.localStorage.getItem(RELOAD_ACTIVE);
      // A sign-in of the run's kind: a password wallet asks for no reload secret, so no case waits for one.
      const signedIn = (n: string, as: typeof kind = kind): OpenPasskey => {
        const session = prfSession(jwt({ exp: Math.floor(Date.now() / 1000) + 1800, n }));
        if (as === 'PRF') return session;
        return { ...session, password: { lock: jest.fn() } as unknown as NonNullable<OpenPasskey['password']> };
      };

      // Holds one answer of the store: `reached` once the page asks for it, `release` lets it go on.
      function hold(): { wait: () => Promise<void>; reached: () => boolean; release: () => void } {
        let release: () => void = () => undefined;
        let isReached = false;
        const held = pending<void>(
          (resolve) => (release = resolve),
          (resolve) => resolve(),
        );
        const wait = () => {
          isReached = true;
          return held;
        };
        return { wait, reached: () => isReached, release: () => release() };
      }

      // Holds the removal of `name` from the store.
      function holdDelete(name: string): ReturnType<typeof hold> {
        const held = hold();
        mockStore.delete.mockImplementation(async (namespace: string, key: string) => {
          if (`${namespace}/${key}` === name) await held.wait();
          mockStoreData.delete(`${namespace}/${key}`);
        });
        return held;
      }

      // Holds the write of the entry of `session`: its keep reached it, so the work before it is done.
      function holdEntryOf(session: OpenPasskey): ReturnType<typeof hold> {
        const held = hold();
        mockStore.set.mockImplementation(async (namespace: string, key: string, value: unknown) => {
          if ((value as { token?: unknown }).token === session.token) await held.wait();
          mockStoreData.set(`${namespace}/${key}`, value);
        });
        return held;
      }

      // wallet-api gives no reload secret for `session`, so its keep removes the stored entry and writes none.
      const refuseSecretOf = (session: OpenPasskey) =>
        mockReloadSecret.mockImplementation((token: string) =>
          token === session.token ? Promise.reject(new Error('offline')) : Promise.resolve({ secret: SECRET }),
        );

      // What a sign-in in another tab writes at once, as this page sees it: the marker and the time of activity.
      function otherTabSignsIn(end: number): [string, string] {
        const time = String(Date.now() + 1);
        window.localStorage.setItem(RELOAD_MARKER, String(end));
        window.localStorage.setItem(RELOAD_ACTIVE, time);
        return [String(end), time];
      }

      // The display copy of the account of every planted entry.
      const DISPLAY = `${DISPLAY_NAMESPACE}/${DISPLAY_ENTRY}`;
      function plantDisplay(): void {
        const display: WalletDisplay = {
          v: DISPLAY_VERSION,
          accountId: 'account-1',
          syncedAt: 1_000,
          currency: 'CHF',
          network: 'regtest',
          total: 1,
        };
        mockStoreData.set(DISPLAY, display);
      }

      // The marker and the time of `session` stay after the earlier work, and its entry is then kept with both.
      async function keepsBoth(
        session: OpenPasskey,
        kept: Promise<void>,
        write: ReturnType<typeof hold>,
      ): Promise<void> {
        const [end, time] = [marker(), active()];
        expect(end).not.toBeNull();
        expect(time).not.toBeNull();
        await settle(write.reached);
        expect(write.reached()).toBe(true);
        expect(stored()).toBeUndefined();
        expect([marker(), active()]).toEqual([end, time]);
        write.release();
        await kept;
        expect(stored()?.token).toBe(session.token);
        expect(stored()?.password).toBe(session.password ? true : undefined);
        expect([marker(), active()]).toEqual([String(stored()?.expiresAt), time]);
      }

      // Each case leaves an entry and answers how its removal is asked for; the sign-in follows in the same step, so the
      // removal has not run yet.
      it.each<[string, () => Promise<() => void>]>([
        [
          'the lock of the session before, by its token',
          async () => {
            const before = signedIn('before');
            await keepOpenPasskey(before);
            return () => void forgetOpenPasskey(before.token);
          },
        ],
        [
          'the lock of the session before, without a token',
          async () => {
            await keepOpenPasskey(signedIn('before'));
            return () => void forgetOpenPasskey();
          },
        ],
        [
          'the removal of an entry this page did not keep',
          async () => {
            plant('closed-tab');
            return () => void forgetOpenPasskey('closed-tab');
          },
        ],
        [
          'the removal of an ended entry at the start',
          async () => {
            plant('ended', Date.now() - 1000);
            return start;
          },
        ],
      ])('with the switch off, %s leaves its marker and its time of activity', async (_name, leaveEntry) => {
        onOpen.passkeyOnOpen.mockReturnValue(false);
        const remove = await leaveEntry();
        const session = signedIn('after');
        const write = holdEntryOf(session);
        expect(stored()).toBeDefined();
        remove();
        await keepsBoth(session, keepOpenPasskey(session), write);
      });

      it.each([false, true])(
        'a keep without a reload secret that removes the entry leaves its marker and its time (switch on: %s)',
        async (switchOn) => {
          onOpen.passkeyOnOpen.mockReturnValue(switchOn);
          const session = signedIn('after');
          const write = holdEntryOf(session);
          const before = signedIn('before', 'PRF');
          refuseSecretOf(before);
          const removal = holdDelete(ENTRY);
          void keepOpenPasskey(before);
          await settle(removal.reached);
          expect(removal.reached()).toBe(true);
          const kept = keepOpenPasskey(session);
          removal.release();
          await keepsBoth(session, kept, write);
        },
      );

      it.each([false, true])(
        'a keep without a reload secret leaves the marker and the time another tab set meanwhile (switch on: %s)',
        async (switchOn) => {
          onOpen.passkeyOnOpen.mockReturnValue(switchOn);
          const before = signedIn('before', 'PRF');
          refuseSecretOf(before);
          const removal = holdDelete(ENTRY);
          const kept = keepOpenPasskey(before);
          await settle(removal.reached);
          expect(removal.reached()).toBe(true);
          const other = otherTabSignsIn(Date.now() + 1_900_000);
          removal.release();
          await kept;
          expect([marker(), active()]).toEqual(other);
        },
      );

      // The entry is gone and its display copy is being removed when the other tab signs in, with the same end as the
      // session that was locked here: this page cleared its own marker at the lock, so the one it finds is the other's.
      it.each([false, true])(
        'the lock leaves the marker and the time another tab set meanwhile, also with the same end (switch on: %s)',
        async (switchOn) => {
          onOpen.passkeyOnOpen.mockReturnValue(switchOn);
          const session = signedIn('locked');
          await keepOpenPasskey(session);
          const end = Number(marker());
          const removal = holdDelete(`${DISPLAY_NAMESPACE}/${DISPLAY_ENTRY}`);
          const locked = forgetOpenPasskey(session.token);
          expect([marker(), stored()?.token]).toEqual([null, session.token]);
          await settle(removal.reached);
          expect(removal.reached()).toBe(true);
          expect(stored()).toBeUndefined();
          const other = otherTabSignsIn(end);
          removal.release();
          await locked;
          expect([marker(), active()]).toEqual(other);
        },
      );

      it('with the switch off, the removal of an ended entry leaves the marker and the time another tab set', async () => {
        onOpen.passkeyOnOpen.mockReturnValue(false);
        plant('ended', Date.now() - 1000);
        const removal = holdDelete(`${DISPLAY_NAMESPACE}/${DISPLAY_ENTRY}`);
        start();
        await settle(removal.reached);
        expect(removal.reached()).toBe(true);
        const other = otherTabSignsIn(Date.now() + 1_900_000);
        removal.release();
        await sweepDisplay();
        expect(stored()).toBeUndefined();
        expect([marker(), active()]).toEqual(other);
      });

      // A payment delays the lock of this page (passkey-guard.ts): the other tab signed in before the lock is asked for,
      // and its entry is not written yet.
      it.each([false, true])(
        'a late lock leaves the marker and the time another tab set before it (switch on: %s)',
        async (switchOn) => {
          onOpen.passkeyOnOpen.mockReturnValue(switchOn);
          const session = signedIn('locked');
          await keepOpenPasskey(session);
          const other = otherTabSignsIn(Date.now() + 1_900_000);
          await forgetOpenPasskey(session.token);
          expect([marker(), active()]).toEqual(other);
          expect(mockLogout.mock.calls).toEqual([[session.token]]);
        },
      );

      // The marker of the other tab then names the end of the entry that was locked here: that entry still goes.
      it('with the switch off, a lock without a token removes its entry also when another tab signs in with the same end', async () => {
        onOpen.passkeyOnOpen.mockReturnValue(false);
        const session = signedIn('locked');
        await keepOpenPasskey(session);
        const end = Number(marker());
        const locked = forgetOpenPasskey();
        const other = otherTabSignsIn(end);
        await locked;
        expect(stored()).toBeUndefined();
        expect([marker(), active()]).toEqual(other);
        expect(mockLogout.mock.calls).toEqual([[session.token]]);
      });

      // The other tab signs in and writes its entry after the removal was asked for and before it runs: the work before
      // it in the queue is held. Its entry, its marker, its time of activity and its session stay.
      it.each<[string, () => Promise<() => void>, () => string[]]>([
        [
          'the removal of an ended entry at the start',
          async () => {
            plant('ended', Date.now() - 1000);
            return start;
          },
          () => [],
        ],
        [
          'the lock without a token',
          async () => {
            await keepOpenPasskey(signedIn('locked'));
            return () => void forgetOpenPasskey();
          },
          () => [String(stored()?.token)],
        ],
      ])(
        'with the switch off, %s leaves the entry another tab wrote before it runs',
        async (_name, leaveEntry, ends) => {
          onOpen.passkeyOnOpen.mockReturnValue(false);
          const remove = await leaveEntry();
          const ended = ends();
          const before = hold();
          mockStore.get.mockImplementationOnce(async () => {
            await before.wait();
            return undefined;
          });
          // Reads the store once and is held there, so what follows waits in the queue.
          const swept = sweepDisplay();
          await settle(before.reached);
          expect(before.reached()).toBe(true);
          remove();
          const end = plant('other-tab', Date.now() + 1_900_000);
          const other = [marker(), active()];
          before.release();
          await swept;
          // The queue runs in order: once this one is done, so is the removal.
          await sweepDisplay();
          expect(stored()).toMatchObject({ token: 'other-tab', expiresAt: end });
          expect([marker(), active()]).toEqual(other);
          expect(mockLogout.mock.calls.map(([token]) => token)).toEqual(ended);
        },
      );

      // The other tab signs in while the restore waits for wallet-api, so its marker is there before the removal is
      // asked for.
      it.each([false, true])(
        'with the switch off, a refused restore leaves what another tab set while it waited (its entry written: %s)',
        async (isWritten) => {
          onOpen.passkeyOnOpen.mockReturnValue(false);
          plant('refused');
          plantDisplay();
          let other: (string | null)[] = [];
          mockCredentials.mockImplementationOnce(async () => {
            const end = Date.now() + 1_900_000;
            if (isWritten) plant('other-tab', end);
            else otherTabSignsIn(end);
            other = [marker(), active()];
            throw Object.assign(new Error('refused'), { statusCode: 401 });
          });
          expect(await restoreOpenPasskey()).toBeUndefined();
          expect(other).toHaveLength(2);
          // The refused entry goes also while the other tab has not written its own yet: if that tab never does, nothing
          // can give the refused entry its marker back.
          expect(stored()?.token).toBe(isWritten ? 'other-tab' : undefined);
          // The display copy of a refused entry goes at once; one of the other tab's account stays with its entry.
          expect(mockStoreData.has(DISPLAY)).toBe(isWritten);
          expect([marker(), active()]).toEqual(other);
          expect(mockLogout).not.toHaveBeenCalled();
        },
      );

      it('with the switch off, a refused restore beside a newer sign-in of another tab removes the entry also when the store cannot be read', async () => {
        onOpen.passkeyOnOpen.mockReturnValue(false);
        plant('refused');
        plantDisplay();
        let other: (string | null)[] = [];
        mockCredentials.mockImplementationOnce(async () => {
          other = otherTabSignsIn(Date.now() + 1_900_000);
          mockStore.get.mockRejectedValueOnce(new Error('blocked'));
          throw Object.assign(new Error('refused'), { statusCode: 401 });
        });
        expect(await restoreOpenPasskey()).toBeUndefined();
        expect(stored()).toBeUndefined();
        expect(mockStoreData.has(DISPLAY)).toBe(false);
        expect([marker(), active()]).toEqual(other);
      });

      it('with the switch off, a keep without a reload secret leaves the entry another tab wrote meanwhile', async () => {
        onOpen.passkeyOnOpen.mockReturnValue(false);
        const end = Date.now() + 1_900_000;
        mockReloadSecret.mockImplementationOnce(async () => {
          plant('other-tab', end);
          throw new Error('offline');
        });
        await keepOpenPasskey(signedIn('before', 'PRF'));
        expect(stored()).toMatchObject({ token: 'other-tab', expiresAt: end });
        expect(marker()).toBe(String(end));
        expect(active()).not.toBeNull();
      });

      it('with the switch off, a sign-in locked during its write leaves the entry another tab wrote right after it', async () => {
        onOpen.passkeyOnOpen.mockReturnValue(false);
        const session = signedIn('before');
        const write = hold();
        const end = Date.now() + 1_900_000;
        mockStore.set.mockImplementationOnce(async () => {
          await write.wait();
          plant('other-tab', end);
        });
        const kept = keepOpenPasskey(session);
        await settle(write.reached);
        expect(write.reached()).toBe(true);
        const locked = forgetOpenPasskey(session.token);
        write.release();
        await kept;
        await locked;
        expect(stored()).toMatchObject({ token: 'other-tab', expiresAt: end });
        expect(marker()).toBe(String(end));
        expect(mockLogout.mock.calls).toEqual([[session.token]]);
      });

      it('with the switch off, a sign-in locked during its write removes what it wrote also when the store cannot be read', async () => {
        onOpen.passkeyOnOpen.mockReturnValue(false);
        const session = signedIn('before');
        const write = holdEntryOf(session);
        const kept = keepOpenPasskey(session);
        await settle(write.reached);
        expect(write.reached()).toBe(true);
        const locked = forgetOpenPasskey(session.token);
        // The read right after the write, and the one of the lock that follows.
        mockStore.get.mockRejectedValueOnce(new Error('blocked')).mockRejectedValueOnce(new Error('blocked'));
        write.release();
        await kept;
        await locked;
        expect(stored()).toBeUndefined();
      });

      // A payment holds the lock of this page off while wallet-api is asked for its reload secret, and another tab signs
      // in meanwhile: the later sign-in keeps the entry.
      it.each([false, true])(
        'with the switch off, a keep whose secret comes late leaves the sign-in of another tab (its entry written: %s)',
        async (isWritten) => {
          onOpen.passkeyOnOpen.mockReturnValue(false);
          plant('earlier');
          const end = Date.now() + 1_900_000;
          let other: (string | null)[] = [];
          mockReloadSecret.mockImplementationOnce(async () => {
            if (isWritten) plant('other-tab', end);
            else otherTabSignsIn(end);
            other = [marker(), active()];
            return { secret: SECRET };
          });
          const session = signedIn('before', 'PRF');
          await keepOpenPasskey(session);
          expect(other).toHaveLength(2);
          expect(stored()?.token).toBe(isWritten ? 'other-tab' : undefined);
          expect([marker(), active()]).toEqual(other);
          await forgetOpenPasskey(session.token);
          expect(stored()?.token).toBe(isWritten ? 'other-tab' : undefined);
          expect([marker(), active()]).toEqual(other);
          expect(mockLogout.mock.calls).toEqual([[session.token]]);
        },
      );

      // A lock in another tab clears the marker while the keep removes the entry: the time of activity goes as well.
      it('with the switch off, a keep without a reload secret clears the time when its marker went meanwhile', async () => {
        onOpen.passkeyOnOpen.mockReturnValue(false);
        const before = signedIn('before', 'PRF');
        refuseSecretOf(before);
        const removal = holdDelete(ENTRY);
        const kept = keepOpenPasskey(before);
        await settle(removal.reached);
        expect(removal.reached()).toBe(true);
        window.localStorage.removeItem(RELOAD_MARKER);
        removal.release();
        await kept;
        expect([marker(), active()]).toEqual([null, null]);
      });

      it('with the switch off, a keep without a reload secret clears the time when its session is locked meanwhile', async () => {
        onOpen.passkeyOnOpen.mockReturnValue(false);
        const before = signedIn('before', 'PRF');
        refuseSecretOf(before);
        const removal = holdDelete(ENTRY);
        const kept = keepOpenPasskey(before);
        await settle(removal.reached);
        expect(removal.reached()).toBe(true);
        const locked = forgetOpenPasskey(before.token);
        removal.release();
        await kept;
        await locked;
        expect([marker(), active()]).toEqual([null, null]);
        expect(mockLogout.mock.calls).toEqual([[before.token]]);
      });

      // The other tab signed in meanwhile and was locked before it wrote its entry: the earlier entry got its marker back,
      // and its own time of activity where that tab knew it (forget). That is no later sign-in.
      function earlierGetsItsMarkerBack(end: number, time?: string): void {
        window.localStorage.setItem(RELOAD_MARKER, String(end));
        if (time === undefined) window.localStorage.removeItem(RELOAD_ACTIVE);
        else window.localStorage.setItem(RELOAD_ACTIVE, time);
      }

      it('with the switch off, a keep without a reload secret removes an earlier entry that got its marker back', async () => {
        onOpen.passkeyOnOpen.mockReturnValue(false);
        const end = plant('earlier');
        mockReloadSecret.mockImplementationOnce(async () => {
          earlierGetsItsMarkerBack(end);
          throw new Error('offline');
        });
        await keepOpenPasskey(signedIn('before', 'PRF'));
        expect(stored()).toBeUndefined();
        expect([marker(), active()]).toEqual([null, null]);
      });

      it.each([false, true])(
        'a sign-in of another tab during the write keeps its marker and its time (switch on: %s)',
        async (switchOn) => {
          onOpen.passkeyOnOpen.mockReturnValue(switchOn);
          const session = signedIn('before');
          const write = holdEntryOf(session);
          const kept = keepOpenPasskey(session);
          await settle(write.reached);
          expect(write.reached()).toBe(true);
          const other = otherTabSignsIn(Date.now() + 1_900_000);
          write.release();
          await kept;
          expect([marker(), active()]).toEqual(other);
          // With the switch on that tab writes over no entry it did not read, so this one is gone.
          expect(stored()?.token).toBe(switchOn ? undefined : session.token);
        },
      );

      // That tab got no lock in time and wrote its entry without it, before this page goes on.
      it('with the switch on, a sign-in of another tab during the write keeps the entry it wrote over this one', async () => {
        onOpen.passkeyOnOpen.mockReturnValue(true);
        const session = signedIn('before');
        const write = hold();
        const end = Date.now() + 1_900_000;
        mockStore.set.mockImplementationOnce(async () => {
          await write.wait();
          plant('other-tab', end);
        });
        const kept = keepOpenPasskey(session);
        await settle(write.reached);
        expect(write.reached()).toBe(true);
        write.release();
        await kept;
        expect(stored()).toMatchObject({ token: 'other-tab', expiresAt: end });
        expect(marker()).toBe(String(end));
        expect(active()).not.toBeNull();
      });

      // A restore left by an unmount goes on, and wallet-api accepts its entry only after this page signed in anew.
      it.each<[string, boolean]>([
        ['its token', false],
        ['its token', true],
        ...(kind === 'PRF'
          ? ([
              ['its reload secret', false],
              ['its reload secret', true],
            ] as [string, boolean][])
          : []),
      ])(
        'a restore that waits for %s opens nothing once this page signed in anew, so a lock still removes the new entry (switch on: %s)',
        async (waitsFor, switchOn) => {
          onOpen.passkeyOnOpen.mockReturnValue(switchOn);
          onOpen.reloadedEntry.mockReturnValue(plant('before'));
          const session = signedIn('after');
          if (waitsFor === 'its token') {
            mockCredentials.mockImplementationOnce(async () => {
              await keepOpenPasskey(session);
              return [];
            });
          } else {
            mockReloadSecret.mockImplementationOnce(async () => {
              await keepOpenPasskey(session);
              return { secret: SECRET };
            });
          }
          expect(await restoreOpenPasskey()).toBeUndefined();
          expect(stored()?.token).toBe(session.token);
          expect(marker()).toBe(String(stored()?.expiresAt));
          await forgetOpenPasskey();
          expect(stored()).toBeUndefined();
          expect(marker()).toBeNull();
          expect(mockLogout.mock.calls).toEqual([[session.token]]);
        },
      );

      // A third tab signed in and was locked: the marker is gone, and the time that stands there is that tab's. An entry
      // with that time would pass for a later sign-in than it is.
      it('with the switch off, a sign-in whose marker went during the write gets its own time with it', async () => {
        onOpen.passkeyOnOpen.mockReturnValue(false);
        const session = signedIn('before');
        const write = holdEntryOf(session);
        const kept = keepOpenPasskey(session);
        const time = active();
        await settle(write.reached);
        expect(write.reached()).toBe(true);
        otherTabSignsIn(Date.now() + 1_900_000);
        window.localStorage.removeItem(RELOAD_MARKER);
        write.release();
        await kept;
        expect(time).not.toBeNull();
        expect([marker(), active()]).toEqual([String(stored()?.expiresAt), time]);
      });

      // Switch on: the lock comes after the secret was asked for and before the write, so the earlier entry is still
      // stored. It goes with this removal, and its session ends later (Invariant B).
      it('with the switch on, a sign-in locked while it reads the store again removes the earlier entry and ends its session later', async () => {
        onOpen.passkeyOnOpen.mockReturnValue(true);
        plant('earlier');
        const read = hold();
        mockStore.get
          .mockImplementationOnce(async () => stored())
          .mockImplementationOnce(async () => {
            const entry = stored();
            await read.wait();
            return entry;
          });
        const session = signedIn('before');
        const kept = keepOpenPasskey(session);
        await settle(read.reached);
        expect(read.reached()).toBe(true);
        const locked = forgetOpenPasskey(session.token);
        read.release();
        await kept;
        await locked;
        expect(mockStore.set).not.toHaveBeenCalled();
        expect(stored()).toBeUndefined();
        expect(delay.pending()).toBe(1);
        await endsOnlyLater([session.token]);
        await settle(() => mockLogout.mock.calls.length > 1);
        expect(mockLogout.mock.calls).toEqual([[session.token], ['earlier']]);
      });

      // The Web Locks of a browser, as far as the entry needs them: one holder of a name at a time, in the order asked.
      describe('with Web Locks', () => {
        type Options = { signal?: AbortSignal };
        type Locks = { request: <T>(name: string, options: Options, task: () => Promise<T>) => Promise<T> };
        let locks: Locks;
        beforeEach(() => {
          const last = new Map<string, Promise<unknown>>();
          locks = {
            request: (name, _options, task) => {
              const run = (last.get(name) ?? Promise.resolve()).then(task);
              last.set(
                name,
                run.catch(() => undefined),
              );
              return run;
            },
          };
          Object.defineProperty(navigator, 'locks', { value: locks, configurable: true });
        });
        afterEach(() => {
          delete (navigator as { locks?: unknown }).locks;
        });

        // The other tab asks for the lock to write right after the store answered with the refused entry.
        it('with the switch off, a refused restore leaves the entry another tab writes while the removal runs', async () => {
          onOpen.passkeyOnOpen.mockReturnValue(false);
          plant('refused');
          const end = Date.now() + 1_900_000;
          let written: Promise<unknown> | undefined;
          mockCredentials.mockImplementationOnce(async () => {
            otherTabSignsIn(end);
            mockStore.get.mockImplementationOnce(async () => {
              const read = stored();
              written = locks.request(RELOAD_ENTRY_LOCK, {}, async () => plant('other-tab', end));
              // Without the lock the write would land now.
              await settle();
              return read;
            });
            throw Object.assign(new Error('refused'), { statusCode: 401 });
          });
          expect(await restoreOpenPasskey()).toBeUndefined();
          expect(written).toBeDefined();
          await written;
          expect(stored()).toMatchObject({ token: 'other-tab', expiresAt: end });
          expect(marker()).toBe(String(end));
          expect(active()).not.toBeNull();
        });

        it.each([false, true])(
          'a sign-in writes its entry only once the removal of another tab gave the lock back (switch on: %s)',
          async (switchOn) => {
            onOpen.passkeyOnOpen.mockReturnValue(switchOn);
            const removal = hold();
            const removed = locks.request(RELOAD_ENTRY_LOCK, {}, removal.wait);
            await settle(removal.reached);
            const session = signedIn('after');
            const kept = keepOpenPasskey(session);
            await settle();
            expect(mockStore.set).not.toHaveBeenCalled();
            removal.release();
            await removed;
            await kept;
            expect(stored()?.token).toBe(session.token);
          },
        );

        it('with the switch off, a lock ends its session and removes its entry also when the browser refuses the Web Lock', async () => {
          onOpen.passkeyOnOpen.mockReturnValue(false);
          locks.request = () => Promise.reject(new Error('refused'));
          const session = signedIn('locked');
          await keepOpenPasskey(session);
          expect(stored()?.token).toBe(session.token);
          await forgetOpenPasskey(session.token);
          expect(stored()).toBeUndefined();
          expect(mockLogout.mock.calls).toEqual([[session.token]]);
        });

        // The other tab never gives the lock back: only the end of the wait ends the request.
        it('with the switch off, a lock ends its session at once and removes its entry while another tab never gives the Web Lock back', async () => {
          onOpen.passkeyOnOpen.mockReturnValue(false);
          plant('locked');
          let isAborted = false;
          locks.request = (_name, { signal }) =>
            new Promise((_resolve, reject) =>
              signal?.addEventListener('abort', () => {
                isAborted = true;
                reject(new Error('aborted'));
              }),
            );
          const locked = forgetOpenPasskey('locked');
          await settle(() => mockLogout.mock.calls.length > 0);
          expect(mockLogout.mock.calls).toEqual([['locked']]);
          expect(isAborted).toBe(false);
          await locked;
          expect(isAborted).toBe(true);
          expect(stored()).toBeUndefined();
        });

        it('a write that fails under the Web Lock is not tried again without it', async () => {
          onOpen.passkeyOnOpen.mockReturnValue(false);
          mockStore.set.mockRejectedValue(new Error('full'));
          await keepOpenPasskey(signedIn('before'));
          expect(mockStore.set).toHaveBeenCalledTimes(1);
          expect(stored()).toBeUndefined();
        });

        // Another tab holds the lock: `reached` once this page waits for it as well.
        function otherTabHolds(): { waits: () => boolean; release: () => void; done: Promise<void> } {
          const held = hold();
          const done = locks.request(RELOAD_ENTRY_LOCK, {}, held.wait);
          const request = jest.spyOn(locks, 'request');
          return { waits: () => request.mock.calls.length > 0, release: held.release, done };
        }

        // SEC-260: the sign-in of the other tab is locked before it wrote its entry, and gives the refused entry its
        // marker and its time back while the removal here waits for the lock.
        it('with the switch off, a refused entry goes also when its marker comes back before the removal runs', async () => {
          onOpen.passkeyOnOpen.mockReturnValue(false);
          const refusedEnd = plant('refused');
          plantDisplay();
          let other: ReturnType<typeof otherTabHolds> | undefined;
          mockCredentials.mockImplementationOnce(async () => {
            otherTabSignsIn(Date.now() + 1_900_000);
            other = otherTabHolds();
            throw Object.assign(new Error('refused'), { statusCode: 401 });
          });
          const restored = restoreOpenPasskey();
          await settle(() => other?.waits() === true);
          expect(other?.waits()).toBe(true);
          otherTabSignsIn(refusedEnd);
          other?.release();
          expect(await restored).toBeUndefined();
          expect(stored()).toBeUndefined();
          expect(mockStoreData.has(DISPLAY)).toBe(false);
          expect([marker(), active()]).toEqual([null, null]);
        });

        it('with the switch off, an entry that reached its idle end goes also when its marker comes back before the removal runs', async () => {
          onOpen.passkeyOnOpen.mockReturnValue(false);
          const idleEnd = plant('idle');
          window.localStorage.setItem(RELOAD_ACTIVE, String(Date.now() - RELOAD_IDLE_MS - 1000));
          const before = hold();
          mockStore.get.mockImplementationOnce(async () => {
            await before.wait();
            return undefined;
          });
          const swept = sweepDisplay();
          await settle(before.reached);
          const removals = reloadRemovals();
          start();
          await settle(() => reloadRemovals() > removals);
          expect(reloadRemovals()).toBeGreaterThan(removals);
          otherTabSignsIn(Date.now() + 1_900_000);
          const other = otherTabHolds();
          before.release();
          await settle(other.waits);
          expect(other.waits()).toBe(true);
          otherTabSignsIn(idleEnd);
          other.release();
          await swept;
          await sweepDisplay();
          expect(stored()).toBeUndefined();
          expect([marker(), active()]).toEqual([null, null]);
        });

        it.each([false, true])(
          'a sign-in locked while another tab writes leaves the entry of that tab (switch on: %s)',
          async (switchOn) => {
            onOpen.passkeyOnOpen.mockReturnValue(switchOn);
            const other = otherTabHolds();
            const session = signedIn('before');
            const kept = keepOpenPasskey(session);
            await settle(other.waits);
            expect(other.waits()).toBe(true);
            const locked = forgetOpenPasskey(session.token);
            const end = plant('other-tab', Date.now() + 1_900_000);
            other.release();
            await kept;
            await locked;
            expect(mockStore.set).not.toHaveBeenCalled();
            expect(stored()).toMatchObject({ token: 'other-tab', expiresAt: end });
            expect(marker()).toBe(String(end));
            expect(active()).not.toBeNull();
          },
        );

        it('with the switch on, a sign-in locked while it waits for another tab removes the earlier entry and ends its session later', async () => {
          onOpen.passkeyOnOpen.mockReturnValue(true);
          plant('earlier');
          const other = otherTabHolds();
          const session = signedIn('before');
          const kept = keepOpenPasskey(session);
          await settle(other.waits);
          expect(other.waits()).toBe(true);
          const locked = forgetOpenPasskey(session.token);
          other.release();
          await kept;
          await locked;
          expect(mockStore.set).not.toHaveBeenCalled();
          expect(stored()).toBeUndefined();
          expect(delay.pending()).toBe(1);
          await endsOnlyLater([session.token]);
          await settle(() => mockLogout.mock.calls.length > 1);
          expect(mockLogout.mock.calls).toEqual([[session.token], ['earlier']]);
        });

        // The other tab wrote its entry after this page read the store, and removes it again for the sign-in of this page.
        it('with the switch on, a sign-in writes its entry after another tab removed the one it had just written', async () => {
          onOpen.passkeyOnOpen.mockReturnValue(true);
          plant('earlier');
          const other = otherTabHolds();
          mockStore.get.mockImplementationOnce(async () => {
            const read = stored();
            mockStoreData.set(ENTRY, { ...read, token: 'written-meanwhile' });
            return read;
          });
          const session = signedIn('after');
          const kept = keepOpenPasskey(session);
          await settle(other.waits);
          expect(other.waits()).toBe(true);
          expect(stored()?.token).toBe('written-meanwhile');
          mockStoreData.delete(ENTRY);
          other.release();
          await kept;
          expect(stored()?.token).toBe(session.token);
          expect(marker()).toBe(String(stored()?.expiresAt));
        });

        it.each([
          ['its own time', true],
          ['no time', false],
        ])(
          'with the switch off, a sign-in writes its entry over an earlier one that got its marker back with %s',
          async (_name, hasTime) => {
            onOpen.passkeyOnOpen.mockReturnValue(false);
            const end = plant('earlier');
            const earlierTime = String(Date.now() - 1000);
            const other = otherTabHolds();
            const session = signedIn('before');
            const kept = keepOpenPasskey(session);
            const time = active();
            await settle(other.waits);
            expect(other.waits()).toBe(true);
            earlierGetsItsMarkerBack(end, hasTime ? earlierTime : undefined);
            other.release();
            await kept;
            expect(stored()?.token).toBe(session.token);
            expect(marker()).toBe(String(stored()?.expiresAt));
            expect(time).not.toBeNull();
            expect(active()).toBe(time);
          },
        );

        // No other sign-in came, so no marker stands: the session that was locked is never written, not even for a moment.
        it.each([false, true])(
          'a sign-in locked while it waits for another tab writes nothing (switch on: %s)',
          async (switchOn) => {
            onOpen.passkeyOnOpen.mockReturnValue(switchOn);
            const other = otherTabHolds();
            const session = signedIn('before');
            const kept = keepOpenPasskey(session);
            await settle(other.waits);
            expect(other.waits()).toBe(true);
            const locked = forgetOpenPasskey(session.token);
            other.release();
            await kept;
            await locked;
            expect(mockStore.set).not.toHaveBeenCalled();
            expect(stored()).toBeUndefined();
            expect(marker()).toBeNull();
            // With the switch off a lock that finds no entry leaves the time, as before (clearMarker): it opens nothing.
            expect(active() === null).toBe(switchOn);
            expect(mockLogout.mock.calls).toEqual([[session.token]]);
          },
        );

        it.each([false, true])(
          'a sign-in that waits while another tab signs in and writes leaves the entry of that tab (switch on: %s)',
          async (switchOn) => {
            onOpen.passkeyOnOpen.mockReturnValue(switchOn);
            const other = otherTabHolds();
            const kept = keepOpenPasskey(signedIn('before'));
            await settle(other.waits);
            expect(other.waits()).toBe(true);
            const end = plant('other-tab', Date.now() + 1_900_000);
            other.release();
            await kept;
            expect(mockStore.set).not.toHaveBeenCalled();
            expect(stored()).toMatchObject({ token: 'other-tab', expiresAt: end });
            expect(marker()).toBe(String(end));
            expect(active()).not.toBeNull();
          },
        );

        // The other tab asks for the lock to write right after the lock here read its own entry.
        it('with the switch off, a lock leaves the entry another tab writes while it runs', async () => {
          onOpen.passkeyOnOpen.mockReturnValue(false);
          const session = signedIn('locked');
          await keepOpenPasskey(session);
          const end = Date.now() + 1_900_000;
          otherTabSignsIn(end);
          let written: Promise<unknown> | undefined;
          mockStore.get.mockImplementationOnce(async () => {
            const read = stored();
            written = locks.request(RELOAD_ENTRY_LOCK, {}, async () => plant('other-tab', end));
            // Without the lock the write would land now.
            await settle();
            return read;
          });
          await forgetOpenPasskey(session.token);
          expect(written).toBeDefined();
          await written;
          expect(stored()).toMatchObject({ token: 'other-tab', expiresAt: end });
          expect(marker()).toBe(String(end));
          expect(mockLogout.mock.calls).toEqual([[session.token]]);
        });
      });

      // A read before the removal would let the write of another tab land between the two.
      it('with the switch off, a refused entry without a newer sign-in goes without another read of the store', async () => {
        onOpen.passkeyOnOpen.mockReturnValue(false);
        plant('refused');
        mockCredentials.mockImplementationOnce(async () => {
          mockStore.get.mockClear();
          throw Object.assign(new Error('refused'), { statusCode: 401 });
        });
        expect(await restoreOpenPasskey()).toBeUndefined();
        expect(mockStore.get).not.toHaveBeenCalled();
        expect(stored()).toBeUndefined();
        expect([marker(), active()]).toEqual([null, null]);
      });

      // The restore was left by an unmount, and wallet-api refuses its entry only after this page signed in anew.
      it.each([false, true])(
        'a refused restore leaves a newer sign-in of this page its own, so a lock still removes its entry (switch on: %s)',
        async (switchOn) => {
          onOpen.passkeyOnOpen.mockReturnValue(switchOn);
          onOpen.reloadedEntry.mockReturnValue(plant('refused'));
          const session = signedIn('after');
          mockCredentials.mockImplementationOnce(async () => {
            await keepOpenPasskey(session);
            throw Object.assign(new Error('refused'), { statusCode: 401 });
          });
          expect(await restoreOpenPasskey()).toBeUndefined();
          expect(stored()?.token).toBe(session.token);
          expect(marker()).toBe(String(stored()?.expiresAt));
          await forgetOpenPasskey();
          expect(stored()).toBeUndefined();
          expect(marker()).toBeNull();
          expect(mockLogout.mock.calls).toEqual([[session.token]]);
        },
      );

      // The stored entry ended or is malformed, and this page signs in while the restore reads it.
      it.each([
        ['an ended entry', false],
        ['an ended entry', true],
        ['a malformed entry', false],
        ['a malformed entry', true],
      ])(
        'a restore that reads %s leaves a sign-in of this page during that read (switch on: %s)',
        async (name, switchOn) => {
          onOpen.passkeyOnOpen.mockReturnValue(switchOn);
          onOpen.reloadedEntry.mockReturnValue(plant('before', Date.now() - 1000));
          if (name === 'a malformed entry') mockStoreData.set(ENTRY, { v: RELOAD_VERSION });
          const session = signedIn('after');
          mockStore.get.mockImplementationOnce(async () => {
            const read = stored();
            await keepOpenPasskey(session);
            return read;
          });
          expect(await restoreOpenPasskey()).toBeUndefined();
          expect(stored()?.token).toBe(session.token);
          expect(marker()).toBe(String(stored()?.expiresAt));
          await forgetOpenPasskey();
          expect(stored()).toBeUndefined();
          expect(marker()).toBeNull();
          expect(mockLogout.mock.calls).toEqual([[session.token]]);
        },
      );

      it.each([false, true])(
        'with the switch off, a restore that reads a malformed entry leaves the sign-in of another tab during that read (a marker before: %s)',
        async (hasMarker) => {
          onOpen.passkeyOnOpen.mockReturnValue(false);
          plant('malformed');
          if (!hasMarker) window.localStorage.removeItem(RELOAD_MARKER);
          mockStoreData.set(ENTRY, { v: RELOAD_VERSION });
          const end = Date.now() + 1_900_000;
          mockStore.get.mockImplementationOnce(async () => {
            const read = stored();
            plant('other-tab', end);
            return read;
          });
          expect(await restoreOpenPasskey()).toBeUndefined();
          expect(stored()).toMatchObject({ token: 'other-tab', expiresAt: end });
          expect(marker()).toBe(String(end));
          expect(active()).not.toBeNull();
        },
      );

      // SEC-260: another tab signs in before the removal of an idle entry runs, and never writes its entry. The idle entry
      // goes all the same, and the marker and the time of that sign-in never open one.
      it('with the switch off, an idle entry never opens with the marker and the time of a sign-in that wrote no entry', async () => {
        onOpen.passkeyOnOpen.mockReturnValue(false);
        plant('idle');
        window.localStorage.setItem(RELOAD_ACTIVE, String(Date.now() - RELOAD_IDLE_MS - 1000));
        const before = hold();
        mockStore.get.mockImplementationOnce(async () => {
          await before.wait();
          return undefined;
        });
        // Reads the store once and is held there, so the removal waits in the queue.
        const swept = sweepDisplay();
        await settle(before.reached);
        expect(before.reached()).toBe(true);
        const removals = reloadRemovals();
        start();
        await settle(() => reloadRemovals() > removals);
        expect(reloadRemovals()).toBeGreaterThan(removals);
        const end = Date.now() + 1_900_000;
        const other = otherTabSignsIn(end);
        before.release();
        await swept;
        await sweepDisplay();
        expect([marker(), active()]).toEqual(other);
        expect(stored()).toBeUndefined();
        // Without a page that removed it, the idle entry is still stored: it does not open either.
        plant('idle', end + 777);
        otherTabSignsIn(end);
        expect(await restoreOpenPasskey()).toBeUndefined();
        expect(mockCredentials).not.toHaveBeenCalled();
        // The entry of that sign-in, once written, is asked for as usual.
        plant('other-tab', end);
        mockCredentials.mockRejectedValueOnce(Object.assign(new Error('offline'), { statusCode: 0 }));
        await restoreOpenPasskey();
        expect(mockCredentials).toHaveBeenCalledTimes(1);
      });

      // A sign-in of this page is locked before it wrote its entry: the entry before it gets its marker back with its own
      // time of activity, not with the one of that sign-in (SEC-260).
      it.each([
        ['an idle entry idle', RELOAD_IDLE_MS + 1000, 0],
        ['an entry in use open', 1000, 1],
      ])(
        'with the switch off, the lock of a sign-in that wrote no entry of an earlier session leaves %s',
        async (_name, idleFor, asked) => {
          onOpen.passkeyOnOpen.mockReturnValue(false);
          const end = plant('before');
          const time = String(Date.now() - idleFor);
          window.localStorage.setItem(RELOAD_ACTIVE, time);
          const removal = holdDelete(DISPLAY);
          const session = signedIn('after');
          void keepOpenPasskey(session);
          await settle(removal.reached);
          expect(removal.reached()).toBe(true);
          const locked = forgetOpenPasskey(session.token);
          removal.release();
          await locked;
          expect(stored()?.token).toBe('before');
          expect([marker(), active()]).toEqual([String(end), time]);
          mockCredentials.mockRejectedValueOnce(Object.assign(new Error('offline'), { statusCode: 0 }));
          expect(await restoreOpenPasskey()).toBeUndefined();
          expect(mockCredentials).toHaveBeenCalledTimes(asked);
        },
      );

      it('with the switch off, an entry of an earlier session whose time is not known counts as idle after such a lock', async () => {
        onOpen.passkeyOnOpen.mockReturnValue(false);
        const end = plant('before');
        window.localStorage.setItem(RELOAD_MARKER, String(end + 777));
        const removal = holdDelete(DISPLAY);
        const session = signedIn('after');
        void keepOpenPasskey(session);
        await settle(removal.reached);
        expect(removal.reached()).toBe(true);
        const locked = forgetOpenPasskey(session.token);
        removal.release();
        await locked;
        expect([marker(), active()]).toEqual([String(end), null]);
      });

      it('with the switch off, such a lock leaves the marker and the time another tab set meanwhile', async () => {
        onOpen.passkeyOnOpen.mockReturnValue(false);
        plant('before');
        const removal = holdDelete(DISPLAY);
        const session = signedIn('after');
        void keepOpenPasskey(session);
        await settle(removal.reached);
        expect(removal.reached()).toBe(true);
        const locked = forgetOpenPasskey(session.token);
        const other = otherTabSignsIn(Date.now() + 1_900_000);
        removal.release();
        await locked;
        expect([marker(), active()]).toEqual(other);
      });

      it('with the switch off, an entry whose marker names an end that passed is removed and never opened', async () => {
        onOpen.passkeyOnOpen.mockReturnValue(false);
        plant('earlier');
        window.localStorage.setItem(RELOAD_MARKER, String(Date.now() - 1000));
        expect(await restoreOpenPasskey()).toBeUndefined();
        expect(mockCredentials).not.toHaveBeenCalled();
        expect(stored()).toBeUndefined();
        expect(mockLogout.mock.calls).toEqual([['earlier']]);
      });

      it('with the switch off, the display copy shows only for the entry the marker names', async () => {
        onOpen.passkeyOnOpen.mockReturnValue(false);
        const end = plant('copied');
        plantDisplay();
        mockDeviceUnlockUntil.mockResolvedValue(new Date(Date.now() + 60_000));
        expect(await restoreWalletDisplay()).toMatchObject({ entry: 'copied', end });
        otherTabSignsIn(end + 777);
        expect(await restoreWalletDisplay()).toBeUndefined();
      });

      it('with the switch off, a lock by the token of an entry this page did not keep leaves the marker of another tab', async () => {
        onOpen.passkeyOnOpen.mockReturnValue(false);
        plant('not-kept-here');
        const other = otherTabSignsIn(Date.now() + 1_900_000);
        await forgetOpenPasskey('not-kept-here');
        expect(stored()).toBeUndefined();
        expect([marker(), active()]).toEqual(other);
        expect(mockLogout.mock.calls).toEqual([['not-kept-here']]);
      });

      // A keep whose store write failed gives its marker up (Invariant C) after it read the store once more. That read is
      // held here, and a sign-in comes meanwhile.
      describe('while a keep whose write failed reads the store again', () => {
        async function failedKeep(
          session: OpenPasskey,
        ): Promise<{ kept: Promise<void>; read: ReturnType<typeof hold> }> {
          const read = hold();
          let hasFailed = false;
          mockStore.set.mockImplementation(async () => {
            hasFailed = true;
            throw new Error('quota');
          });
          mockStore.get.mockImplementation(async (namespace: string, key: string) => {
            if (hasFailed && !read.reached()) await read.wait();
            return mockStoreData.get(`${namespace}/${key}`);
          });
          const kept = keepOpenPasskey(session);
          await settle(read.reached);
          expect(read.reached()).toBe(true);
          return { kept, read };
        }

        it('a lock and a sign-in on this page keep the marker and the time of that sign-in', async () => {
          const before = signedIn('before');
          const { read } = await failedKeep(before);
          void forgetOpenPasskey(before.token);
          const session = signedIn('after');
          const write = holdEntryOf(session);
          const kept = keepOpenPasskey(session);
          read.release();
          await keepsBoth(session, kept, write);
        });

        it('a sign-in in another tab keeps its marker and its time', async () => {
          const { kept, read } = await failedKeep(signedIn('before'));
          const other = otherTabSignsIn(Date.now() + 1_900_000);
          read.release();
          await kept;
          expect([marker(), active()]).toEqual(other);
        });

        it('without a sign-in the marker and the time go', async () => {
          const { kept, read } = await failedKeep(signedIn('before'));
          read.release();
          await kept;
          expect([marker(), active()]).toEqual([null, null]);
        });
      });
    });

    describe('while it is off', () => {
      beforeEach(() => {
        onOpen.passkeyOnOpen.mockReturnValue(false);
      });

      it('a start keeps the entry and asks nothing about the load', async () => {
        plant('kept');
        start();
        await settle();
        expect(stored()?.token).toBe('kept');
        expect(onOpen.reloadedEntry).not.toHaveBeenCalled();
        expect(onOpen.walletHeldByATab).not.toHaveBeenCalled();
      });

      it('any load opens the kept wallet as walletReload does, and pagehide writes no mark', async () => {
        start();
        const session = prfSession();
        await keepOpenPasskey(session);
        expect(await restoreOpenPasskey()).toMatchObject({ token: session.token });
        hide(false);
        hide(true);
        expect(onOpen.markOpenTab).not.toHaveBeenCalled();
        expect(onOpen.clearOpenTabMark).not.toHaveBeenCalled();
        expect(onOpen.forgetReloadedEntry).not.toHaveBeenCalled();
        expect(stored()).toBeDefined();
      });
    });
  });
}

// SEC-260: a kept entry ends after RELOAD_IDLE_MS while no page holds its wallet open, also when the tab was closed;
// wallet-api's refusal of the secret ends the session in the app as well.
// Develop's idle-limit cases run with the switch walletPasskeyOnOpen off and on. With it on, every load is the reload
// of the tab that held the entry (its proof names the marker), no tab holds the lock, and a session that is not this
// page's own ends after the delay of Invariant B, which a case runs forward (endedNowOrLater).
export function idleLimitCases(): void {
  eachCaseStartsClean();
  persistenceInstalled();

  describe.each([false, true])('idle limit (walletPasskeyOnOpen %s)', (switchOn) => {
    const onOpen = opening as jest.Mocked<typeof opening>;
    // The delayed ends of Invariant B, captured while the switch is on.
    let delayed: (() => void)[] = [];

    beforeEach(() => {
      onOpen.passkeyOnOpen.mockReturnValue(switchOn);
      onOpen.walletHeldByATab.mockResolvedValue(false);
      onOpen.reloadedEntry.mockImplementation(() => {
        const marker = window.localStorage.getItem(RELOAD_MARKER);
        return switchOn && marker !== null ? Number(marker) : undefined;
      });
      delayed = [];
      if (!switchOn) return;
      const realSetTimeout = global.setTimeout;
      jest.spyOn(global, 'setTimeout').mockImplementation(((handler: () => void, ms?: number) => {
        if (ms !== REPLACED_SESSION_DELAY_MS) return realSetTimeout(handler, ms);
        delayed.push(handler);
        return 0 as unknown as ReturnType<typeof setTimeout>;
      }) as typeof setTimeout);
    });

    afterEach(() => {
      onOpen.passkeyOnOpen.mockReturnValue(false);
      onOpen.reloadedEntry.mockReset();
      installReloadPersistence()();
      installReloadPersistence();
    });

    // The session of `token` ended: at once, or (switch on, not this page's own) once the delay of Invariant B is over.
    async function endedNowOrLater(token: string): Promise<void> {
      const sent = () => mockLogout.mock.calls.some(([each]) => each === token);
      await settle(() => sent() || delayed.length > 0);
      delayed.splice(0).forEach((handler) => handler());
      await settle(sent);
      expect(mockLogout).toHaveBeenCalledWith(token);
    }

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
      await endedNowOrLater(session.token);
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
      await endedNowOrLater(session.token);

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
        await endedNowOrLater(session.token);
      },
    );

    it('ends the session when the secret wallet-api hands out does not open the entry', async () => {
      const session = prfSession();
      await keepOpenPasskey(session);
      mockReloadSecret.mockResolvedValue({ secret: OTHER_SECRET });
      expect(await restoreOpenPasskey()).toBeUndefined();
      expect(stored()).toBeUndefined();
      await endedNowOrLater(session.token);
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
      await endedNowOrLater(session.token);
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
      await endedNowOrLater(session.token);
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

    // The offline view sends nothing (CONTRIBUTING.md, walletOfflineView): passkey-offline.spec.ts counts every request
    // below /v1/wallet/ while the browser is offline, also after clicks on the desk.
    it('sends no signal on activity while the browser is offline; the next activity online sends it', async () => {
      installReloadPersistence()();
      installReloadPersistence();
      const now = 1_800_000_000_000;
      const clock = jest.spyOn(Date, 'now').mockReturnValue(now);
      // A token no other test signalled on this page.
      const session = prfSession(jwt({ exp: now / 1000 + 2 * 3600 + 17 }));
      setOpenPasskey(session);
      await settle(() => mockActivity.mock.calls.length > 0);
      await flush();
      expect(mockActivity.mock.calls).toEqual([[session.token]]);

      const offline = jest.spyOn(Navigator.prototype, 'onLine', 'get').mockReturnValue(false);
      try {
        clock.mockReturnValue(now + RELOAD_ACTIVE_STEP_MS);
        act();
        clock.mockReturnValue(now + 2 * RELOAD_ACTIVE_STEP_MS);
        act();
        await flush();
        expect(mockActivity).toHaveBeenCalledTimes(1);
      } finally {
        offline.mockRestore();
      }

      act();
      await settle(() => mockActivity.mock.calls.length > 1);
      await flush();
      expect(mockActivity.mock.calls).toEqual([[session.token], [session.token]]);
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
      await endedNowOrLater(session.token);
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
      await endedNowOrLater(session.token);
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
}

// The display copy of the offline view (switch walletOfflineView): one entry beside the reload entry, for its account
// only, replaced on every sync and removed with the reload entry.
export function displayCopyCases(): void {
  eachCaseStartsClean();
  persistenceInstalled();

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

    it('is removed beside the entry and in memory by forgetWalletDisplay, and only that session touches the device', async () => {
      const session = await keptSession();
      await keepWalletDisplay(session, copy());
      showWalletDisplay({ token: session.token, display: copy() });
      expect(storedDisplay()).toEqual(copy());
      // Another session than the kept one removes only the copy in memory.
      await forgetWalletDisplay({ ...session, token: 'other-token' });
      expect(getWalletDisplay()).toBeUndefined();
      expect(storedDisplay()).toEqual(copy());
      // With the switch walletOfflineView off nothing of the device is touched; the copy in memory still goes.
      const offline = FeatureFlags.walletOfflineView;
      FeatureFlags.walletOfflineView = false;
      try {
        await forgetWalletDisplay(session);
        expect(storedDisplay()).toEqual(copy());
      } finally {
        FeatureFlags.walletOfflineView = offline;
      }
      await forgetWalletDisplay(session);
      expect(storedDisplay()).toBeUndefined();
      // The entry of the session stays: only its copy goes.
      expect(stored()).toBeDefined();
    });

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
}
