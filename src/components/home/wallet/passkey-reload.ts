import type { KeyRing, KeyValueStore } from '@dfx.swiss/wallet';
import { getOpenPasskey, subscribeOpenPasskey, type OpenPasskey } from './passkey-session';

// A page reload, or a new tab of the same browser, keeps the open wallet as long as its wallet-api session is valid
// (owner directive of 2026-12-10): no passkey prompt just for reloading.
//
// What this browser keeps, in the wallet's IndexedDB store (the store of wallet-client.ts), one entry per browser:
// - the wallet-api session token, the passkey id and the account id of the open session, and when the entry ends;
// - for a wallet whose seed comes from the passkey (PRF): its 12 words, encrypted with AES-256-GCM under a key made for
//   this session only. That key is a non-extractable CryptoKey: neither the app nor a script on the page can read its
//   bytes, it can only be used for decrypting on this origin. It does not stop a copy of the browser profile: see
//   "What remains" under "Reload of the passkey wallet" in CONTRIBUTING.md;
// - for a password wallet: nothing of the seed. Its reload follows the password wallet's own rules (the data key the
//   device kept with "Keep the wallet unlocked", otherwise the password step), without a passkey prompt.
// Never stored: the words or the seed in plaintext, a private key, the password, the PRF output.
//
// The entry ends with the wallet-api session (at most RELOAD_MAX_MS after the sign-in: a timer of the open page and the
// next start of the app remove it), and every lock of the wallet removes it and ends its session on wallet-api: "Use
// another passkey", the revoke, a DFX logout (lockOpenPasskey). A newer sign-in replaces it.
export const RELOAD_NAMESPACE = 'passkey-open-session';
export const RELOAD_ENTRY = 'current';
// wallet-api's session lifetime (WALLET_SESSION_TTL_SECONDS of wallet-api, 12 hours): no entry outlives it, also when
// the token carries no expiry of its own.
export const RELOAD_MAX_MS = 12 * 60 * 60 * 1000;
// When the kept entry ends, in localStorage: no secret, only a time. It lets the app's start and a DFX logout know
// without loading the wallet package whether this browser keeps an entry at all.
export const RELOAD_MARKER = 'dfx.wallet.reload.v1';
// How long a restore waits for wallet-api's check of the kept token. The screen shows only a spinner meanwhile, and
// the HTTP client has no timeout of its own: a wallet-api that hangs would otherwise hide the login and its emergency
// way to the words. Past this time the restore counts as "wallet-api cannot answer": the entry stays, the login shows.
export const RESTORE_CHECK_MS = 8000;

interface SealedWords {
  key: CryptoKey;
  iv: Uint8Array;
  data: ArrayBuffer;
}

interface ReloadRecord {
  v: 1;
  token: string;
  credentialId?: string;
  accountId?: string;
  expiresAt: number;
  seed?: SealedWords;
  password?: true;
}

// What a restore needs of the wallet client (wallet-client.ts).
export interface ReloadClient {
  bitcoinNetwork: OpenPasskey['bitcoinNetwork'];
  reloadStore(): KeyValueStore;
  keysFromWords(words: string): KeyRing;
  credentials(session: OpenPasskey): Promise<unknown>;
}

// What writing and removing need: the device store and the sign-out of a token, without building the wallet client.
export interface ReloadDevice {
  store: KeyValueStore;
  logout(token: string): Promise<unknown>;
}

// Both are loaded on first use, so the main app's bundle does not carry the wallet package.
async function loadClient(): Promise<ReloadClient> {
  const { createWalletClient } = await import('./wallet-client');
  return createWalletClient();
}

async function loadDevice(): Promise<ReloadDevice> {
  const { reloadDevice } = await import('./wallet-client');
  return reloadDevice();
}

// When the wallet-api token ends: the `exp` of its JWT payload, undefined when the token has none.
export function tokenExpiry(token: string): number | undefined {
  try {
    const payload = JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))) as { exp?: unknown };
    return typeof payload.exp === 'number' ? payload.exp * 1000 : undefined;
  } catch {
    return undefined;
  }
}

function readMarker(): number | undefined {
  try {
    const value = window.localStorage.getItem(RELOAD_MARKER);
    return value === null ? undefined : Number(value);
  } catch {
    // Unreadable: an entry may exist, and it counts as ended, so a removal or the start of the app removes it.
    return 0;
  }
}

function writeMarker(expiresAt: number | undefined): void {
  try {
    if (expiresAt === undefined) window.localStorage.removeItem(RELOAD_MARKER);
    else window.localStorage.setItem(RELOAD_MARKER, String(expiresAt));
  } catch {
    void 0;
  }
}

async function seal(words: string): Promise<SealedWords> {
  const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const plain = new TextEncoder().encode(words);
  try {
    return { key, iv, data: await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plain) };
  } finally {
    plain.fill(0);
  }
}

async function unseal(seed: SealedWords): Promise<string> {
  const plain = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: seed.iv }, seed.key, seed.data));
  try {
    return new TextDecoder().decode(plain);
  } finally {
    plain.fill(0);
  }
}

function entryEnd(session: OpenPasskey, now: number): number {
  return Math.min(tokenExpiry(session.token) ?? Infinity, now + RELOAD_MAX_MS);
}

async function recordOf(session: OpenPasskey, now: number): Promise<ReloadRecord | undefined> {
  const expiresAt = entryEnd(session, now);
  if (expiresAt <= now) return undefined;
  const base: ReloadRecord = {
    v: 1,
    token: session.token,
    credentialId: session.credentialId,
    accountId: session.accountId,
    expiresAt,
  };
  if (session.password) return { ...base, password: true };
  if (!session.keys) return undefined;
  return { ...base, seed: await seal(session.keys.mnemonic()) };
}

function isRecord(value: unknown): value is ReloadRecord {
  const record = value as Partial<ReloadRecord> | undefined;
  if (!record || record.v !== 1 || typeof record.token !== 'string' || !record.token) return false;
  if (typeof record.expiresAt !== 'number') return false;
  if (record.password === true) return true;
  // Structural checks: what IndexedDB hands back is a copy, and a check by class would depend on its realm.
  const seed = record.seed as Partial<SealedWords> | undefined;
  return Boolean(
    seed &&
    typeof seed.key?.algorithm === 'object' &&
    ArrayBuffer.isView(seed.iv) &&
    typeof (seed.data as ArrayBuffer | undefined)?.byteLength === 'number',
  );
}

// Writes and removals run one after another in the order the session changed, so a removal is never overtaken by
// the write of the session it ends.
let queue: Promise<void> = Promise.resolve();
// The token whose entry this page wrote or restored last; a change of the same session (receive index) writes nothing.
let keptToken: string | undefined;
// Counts the removals: a restore that a lock overtook while it waited opens nothing.
let removals = 0;
let endTimer: ReturnType<typeof setTimeout> | undefined;

// How many removals this page asked for so far. The screen compares it across the password part of a restore (seed
// state, device unlock), which runs after restoreOpenPasskey returned: a lock meanwhile ends that restore as well.
export function reloadRemovals(): number {
  return removals;
}

function enqueue(task: () => Promise<void>): Promise<void> {
  queue = queue.then(task).catch(() => undefined);
  return queue;
}

// Removes the entry when it ends, while this page stays open.
function removeAt(expiresAt: number): void {
  clearTimeout(endTimer);
  endTimer = setTimeout(() => void forgetOpenPasskey(), Math.max(0, expiresAt - Date.now()));
}

// Keeps `session` for the next load of this browser. A session that cannot be kept (no keys, no token time left, a
// store that fails) leaves no entry: the next load asks for the passkey, as before.
export function keepOpenPasskey(session: OpenPasskey): Promise<void> {
  keptToken = session.token;
  // The marker is set at once, so a removal asked for while the write still runs knows there is an entry to remove.
  writeMarker(entryEnd(session, Date.now()));
  return enqueue(async () => {
    const { store } = await loadDevice();
    const record = await recordOf(session, Date.now()).catch(() => undefined);
    if (record) {
      await store.set(RELOAD_NAMESPACE, RELOAD_ENTRY, record);
      writeMarker(record.expiresAt);
      removeAt(record.expiresAt);
    } else {
      await store.delete(RELOAD_NAMESPACE, RELOAD_ENTRY);
      writeMarker(undefined);
    }
  });
}

// Removes the entry and ends its session on wallet-api (best effort): the next load of this browser asks for the
// passkey, and a copy of the entry made before opens nothing either. With `token`, only an entry of that session is
// removed (another tab may have kept a newer one), and that session is ended in any case. Without a marker this browser
// keeps no entry, and the wallet package is not loaded.
export function forgetOpenPasskey(token?: string): Promise<void> {
  removals += 1;
  if (token === undefined || token === keptToken) keptToken = undefined;
  clearTimeout(endTimer);
  if (readMarker() === undefined && token === undefined) return queue;
  return enqueue(async () => {
    const device = await loadDevice();
    const stored = (await device.store.get(RELOAD_NAMESPACE, RELOAD_ENTRY).catch(() => undefined)) as
      { token?: unknown } | undefined;
    const storedToken = typeof stored?.token === 'string' ? stored.token : undefined;
    if (token === undefined || storedToken === token) {
      await device.store.delete(RELOAD_NAMESPACE, RELOAD_ENTRY);
      writeMarker(undefined);
    }
    const ended = token ?? storedToken;
    if (ended) await device.logout(ended).catch(() => undefined);
  });
}

// Removes the entry without ending a session: it ended already, or it never opened.
function dropEntry(): Promise<void> {
  removals += 1;
  keptToken = undefined;
  return enqueue(async () => {
    await (await loadDevice()).store.delete(RELOAD_NAMESPACE, RELOAD_ENTRY);
    writeMarker(undefined);
  });
}

// wallet-api refuses the token: 4xx, except a rate limit (429) or a timeout (408), which only say "not now".
function refused(error: unknown): boolean {
  const status = (error as { statusCode?: unknown } | null)?.statusCode;
  return typeof status === 'number' && status >= 400 && status < 500 && status !== 408 && status !== 429;
}

// `answer`, or a rejection without a status (wallet-api cannot answer) once `ms` passed without one.
function answerWithin<T>(answer: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error('wallet-api did not answer in time')), ms);
  });
  return Promise.race([answer, late]).finally(() => clearTimeout(timer));
}

// The session the last load of this browser kept, checked with wallet-api; undefined asks for the passkey. An entry that
// ended, does not open, or whose token wallet-api refuses is removed. When wallet-api cannot answer (network, 5xx, 408,
// 429, no answer within RESTORE_CHECK_MS), the entry stays for the next load and this load asks for the passkey. A password wallet comes back without keys
// (`password` unset): its password step or its device unlock follows. A lock while the restore runs wins: it opens
// nothing.
export async function restoreOpenPasskey(): Promise<OpenPasskey | undefined> {
  await queue;
  const started = removals;
  let client: ReloadClient;
  let value: unknown;
  try {
    client = await loadClient();
    value = await client.reloadStore().get(RELOAD_NAMESPACE, RELOAD_ENTRY);
  } catch {
    return undefined;
  }
  if (value === undefined) return undefined;
  if (!isRecord(value) || value.expiresAt <= Date.now()) {
    await dropEntry();
    return undefined;
  }
  const session: OpenPasskey = {
    token: value.token,
    credentialId: value.credentialId,
    accountId: value.accountId,
    bitcoinNetwork: client.bitcoinNetwork,
  };
  try {
    await answerWithin(client.credentials(session), RESTORE_CHECK_MS);
  } catch (error) {
    if (refused(error)) await dropEntry();
    return undefined;
  }
  if (removals !== started) return undefined;
  if (value.password) {
    keptToken = session.token;
    removeAt(value.expiresAt);
    return session;
  }
  let keys: KeyRing;
  try {
    keys = client.keysFromWords(await unseal(value.seed as SealedWords));
  } catch {
    await dropEntry();
    return undefined;
  }
  if (removals !== started) {
    keys.wipe();
    return undefined;
  }
  keptToken = session.token;
  removeAt(value.expiresAt);
  return { ...session, keys };
}

// Follows the open session of this tab: a new session (with keys) is kept, a lock removes its entry and ends it on
// wallet-api. Installed once, when the wallet code loads; a session opens only through it. At the start of the app an
// entry that ended is removed, and one that is still valid is removed when it ends.
let unsubscribe: (() => void) | undefined;

export function installReloadPersistence(): () => void {
  if (unsubscribe) return unsubscribe;
  const stop = subscribeOpenPasskey(() => {
    const open = getOpenPasskey();
    if (!open) {
      if (keptToken !== undefined) void forgetOpenPasskey(keptToken);
      return;
    }
    if (open.token === keptToken || (!open.keys && !open.password)) return;
    void keepOpenPasskey(open);
  });
  const end = readMarker();
  if (end !== undefined) {
    if (!(end > Date.now())) void dropEntry();
    else removeAt(end);
  }
  unsubscribe = () => {
    stop();
    clearTimeout(endTimer);
    unsubscribe = undefined;
  };
  return unsubscribe;
}

installReloadPersistence();
