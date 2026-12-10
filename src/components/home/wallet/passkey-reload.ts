import type { KeyRing, KeyValueStore } from '@dfx.swiss/wallet';
import { getOpenPasskey, subscribeOpenPasskey, type OpenPasskey } from './passkey-session';

// A page reload, or a new tab of the same browser, keeps the open wallet as long as its wallet-api session is valid
// (owner directive of 2026-12-10): no passkey prompt just for reloading.
//
// What this browser keeps, in the wallet's IndexedDB store (the store of wallet-client.ts), one entry per browser:
// - the wallet-api session token, the passkey id and the account id of the open session, and when the entry ends;
// - for a wallet whose seed comes from the passkey (PRF): its 12 words, encrypted with AES-256-GCM under a key made for
//   this session only. That key is a non-extractable CryptoKey: neither the app nor a script on the page can read its
//   bytes, it can only be used for decrypting on this origin;
// - for a password wallet: nothing of the seed. Its reload follows the password wallet's own rules (the data key the
//   device kept with "Keep the wallet unlocked", otherwise the password step), without a passkey prompt.
// Never stored: the words or the seed in plaintext, a private key, the password, the PRF output.
//
// The entry ends with the wallet-api session (at most RELOAD_MAX_MS after the sign-in), and it is removed by every lock
// of the wallet: "Use another passkey", the revoke, a DFX logout (lockOpenPasskey), a newer sign-in replaces it.
export const RELOAD_NAMESPACE = 'passkey-open-session';
export const RELOAD_ENTRY = 'current';
// wallet-api's session lifetime (WALLET_SESSION_TTL_SECONDS of wallet-api, 12 hours): no entry outlives it, also when
// the token carries no expiry of its own.
export const RELOAD_MAX_MS = 12 * 60 * 60 * 1000;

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

// What this module needs of the wallet client (wallet-client.ts).
export interface ReloadClient {
  bitcoinNetwork: OpenPasskey['bitcoinNetwork'];
  reloadStore(): KeyValueStore;
  keysFromWords(words: string): KeyRing;
  credentials(session: OpenPasskey): Promise<unknown>;
}

// The client is loaded on first use: the DFX logout of the main app locks the wallet (lockOpenPasskey) and must not
// pull the wallet package into its bundle.
async function loadClient(): Promise<ReloadClient> {
  const { createWalletClient } = await import('./wallet-client');
  return createWalletClient();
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

async function recordOf(session: OpenPasskey, now: number): Promise<ReloadRecord | undefined> {
  const expiresAt = Math.min(tokenExpiry(session.token) ?? Infinity, now + RELOAD_MAX_MS);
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

function enqueue(task: () => Promise<void>): Promise<void> {
  queue = queue.then(task).catch(() => undefined);
  return queue;
}

// Keeps `session` for the next load of this browser. A session that cannot be kept (no keys, no token time left, a
// store that fails) leaves no entry: the next load asks for the passkey, as before.
export function keepOpenPasskey(session: OpenPasskey): Promise<void> {
  keptToken = session.token;
  return enqueue(async () => {
    const store = (await loadClient()).reloadStore();
    const record = await recordOf(session, Date.now()).catch(() => undefined);
    if (record) await store.set(RELOAD_NAMESPACE, RELOAD_ENTRY, record);
    else await store.delete(RELOAD_NAMESPACE, RELOAD_ENTRY);
  });
}

// Removes the entry: the next load of this browser asks for the passkey.
export function forgetOpenPasskey(): Promise<void> {
  keptToken = undefined;
  return enqueue(async () => {
    await (await loadClient()).reloadStore().delete(RELOAD_NAMESPACE, RELOAD_ENTRY);
  });
}

// The session the last load of this browser kept, checked with wallet-api; undefined asks for the passkey. An entry that
// ended, does not open, or whose token wallet-api refuses (4xx) is removed. When wallet-api cannot be reached (network,
// 5xx), the entry stays for the next load and this load asks for the passkey. A password wallet comes back without keys
// (`password` unset): its password step or its device unlock follows.
export async function restoreOpenPasskey(): Promise<OpenPasskey | undefined> {
  await queue;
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
    await forgetOpenPasskey();
    return undefined;
  }
  const session: OpenPasskey = {
    token: value.token,
    credentialId: value.credentialId,
    accountId: value.accountId,
    bitcoinNetwork: client.bitcoinNetwork,
  };
  try {
    await client.credentials(session);
  } catch (error) {
    const status = (error as { statusCode?: unknown } | null)?.statusCode;
    if (typeof status === 'number' && status >= 400 && status < 500) await forgetOpenPasskey();
    return undefined;
  }
  if (value.password) {
    keptToken = session.token;
    return session;
  }
  try {
    const keys = client.keysFromWords(await unseal(value.seed as SealedWords));
    keptToken = session.token;
    return { ...session, keys };
  } catch {
    await forgetOpenPasskey();
    return undefined;
  }
}

// Follows the open session of this tab: a new session (with keys) is kept, a lock removes the entry. Installed once,
// when the wallet code loads; a session opens only through it.
let unsubscribe: (() => void) | undefined;

export function installReloadPersistence(): () => void {
  if (unsubscribe) return unsubscribe;
  const stop = subscribeOpenPasskey(() => {
    const open = getOpenPasskey();
    if (!open) {
      if (keptToken !== undefined) void forgetOpenPasskey();
      return;
    }
    if (open.token === keptToken || (!open.keys && !open.password)) return;
    void keepOpenPasskey(open);
  });
  unsubscribe = () => {
    stop();
    unsubscribe = undefined;
  };
  return unsubscribe;
}

installReloadPersistence();
