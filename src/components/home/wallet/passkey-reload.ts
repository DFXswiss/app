import type { KeyRing, KeyValueStore } from '@dfx.swiss/wallet';
import { FeatureFlags } from '../../../config/feature-flags';
import {
  dropWalletDisplay,
  getWalletDisplay,
  isWalletDisplay,
  unreachableError,
  type WalletDisplay,
} from './passkey-offline';
import { getOpenPasskey, subscribeOpenPasskey, type OpenPasskey } from './passkey-session';

// A page reload, or a new tab of the same browser while no other tab holds the wallet (one open wallet per browser,
// M-07: the restore claims the tab first, connect-passkey.tsx), keeps the open wallet as long as its wallet-api session
// is valid (owner directive of 2026-12-10): no passkey prompt just for reloading. Switch `walletReload`: while it is off nothing
// is kept, no restore runs, and an entry an earlier build kept is removed at the start of the app.
//
// What this browser keeps, in the wallet's IndexedDB store (the store of wallet-client.ts), one entry per browser:
// - the wallet-api session token, the passkey id and the account id of the open session, and when the entry ends;
// - for a wallet whose seed comes from the passkey (PRF): its 12 words, encrypted twice with AES-256-GCM (owner decision
//   A of 2026-12-11): inside under the session's reload secret, which wallet-api hands out only while the session is
//   live (`POST wallet/session/reload-secret`, wallet-api switch `sessionReloadSecret`) and which this browser holds
//   in memory only, never on disk; outside under a non-extractable key of this browser made for this session. A copy
//   of the browser profile therefore opens nothing once the session has ended. A script on the page cannot export the
//   browser's key, but it can use it, and it can read the token: while the session is live such a script opens the
//   words as a reload does (CONTRIBUTING.md, "What remains"). Without the secret (wallet-api's switch off, wallet-api
//   unreachable) the words are not kept, and the next load asks for the passkey;
// - for a password wallet: nothing of the seed. Its reload follows the password wallet's own rules (the data key the
//   device kept with "Keep the wallet unlocked", otherwise the password step), without a passkey prompt. The data key
//   opens only the ciphertext wallet-api hands out (`GET wallet/seed`), which wallet-api refuses once the session was
//   idle for its limit (SEC-260); the screen then removes the entry (connect-passkey.tsx).
// Never stored: the words or the seed in plaintext, the reload secret, a private key, the password, the PRF output.
//
// The entry ends with the wallet-api session (at most RELOAD_MAX_MS after the sign-in: a timer of the open page and the
// next start of the app remove it), and every lock of the wallet removes it and ends its session on wallet-api, which
// erases its reload secret: "Use another passkey", the revoke, a DFX logout (lockOpenPasskey). A newer sign-in
// replaces it.
//
// Idle limit (SEC-260): the entry also ends after RELOAD_IDLE_MS without activity of the user (ACTIVITY_EVENTS on a
// visible page, what the idle lock of the open wallet counts), also when the page stayed open but hidden, or no page was
// open meanwhile (a closed, discarded or crashed tab). The page that holds the open wallet of the entry writes the time
// of the user's last activity to RELOAD_ACTIVE; every page with an open wallet session, with or without a kept entry and
// with `walletReload` on or off, sends wallet-api the activity signal (at the sign-in, then on activity). An open page by
// itself, a hidden page, a restore, timers, polling and the live stream write and send nothing. A restore, the start of the app and the
// offline view read it, and an entry idle for RELOAD_IDLE_MS (or without that time) is removed and its session ended,
// before wallet-api is asked anything. wallet-api enforces the same limit on the reload secret (its
// WALLET_SESSION_IDLE_SECONDS, counted from the sign-in and the activity signal only): when it refuses the secret, or the
// secret does not open the entry, the entry is removed and the session ended there too.
export const RELOAD_NAMESPACE = 'passkey-open-session';
export const RELOAD_ENTRY = 'current';
// wallet-api's session lifetime (WALLET_SESSION_TTL_SECONDS of wallet-api, 12 hours): no entry outlives it, also when
// the token carries no expiry of its own.
export const RELOAD_MAX_MS = 12 * 60 * 60 * 1000;
// When the kept entry ends, in localStorage: no secret, only a time. It lets the app's start and a DFX logout know
// without loading the wallet package whether this browser keeps an entry at all.
export const RELOAD_MARKER = 'dfx.wallet.reload.v1';
// The idle limit of the entry (SEC-260): the idle lock of the open wallet (WALLET_IDLE_MS of passkey-guard.ts, decision
// E-07) and wallet-api's idle limit of the reload secret (WALLET_SESSION_IDLE_SECONDS, 15 minutes). wallet-api does not
// send its limit, so the app keeps the same constant. Kept here, not imported, so the app's start does not load the
// wallet package.
export const RELOAD_IDLE_MS = 15 * 60_000;
// When the user was last active with the kept wallet, in localStorage: no secret, only a time, shared by every tab, so a
// reload or a new tab knows how long the wallet was idle. The sign-in writes it, and the page that holds the open wallet
// of the kept entry writes it on activity of the user (ACTIVITY_EVENTS while the page is visible). An open page alone
// writes nothing: the idle lock of the package never locks a hidden page, so a page left open must not keep the entry.
// A hidden, closed, discarded, frozen or crashed tab writes nothing, and the entry becomes idle RELOAD_IDLE_MS after the
// last activity.
export const RELOAD_ACTIVE = 'dfx.wallet.reload.active.v1';
// How often activity writes RELOAD_ACTIVE and sends wallet-api the activity signal at most; the idle time is measured to
// within this step, never longer than the activity (a write is the time of the activity itself).
export const RELOAD_ACTIVE_STEP_MS = 30_000;
// The user's activity, as the idle lock of the open wallet counts it (pointer, key, wheel, touch).
export const ACTIVITY_EVENTS = ['pointerdown', 'keydown', 'wheel', 'touchstart'] as const;
// How long a restore waits for each answer of wallet-api. The screen shows only a spinner meanwhile, and the HTTP client
// has no timeout of its own: a wallet-api that hangs would otherwise hide the login. Past this time the restore counts
// as "wallet-api cannot answer": the entry stays, the login shows.
export const RESTORE_CHECK_MS = 8000;
// The version of the entry. Version 1 (words under the browser's key only) never left a review branch; an entry of
// another version is removed.
export const RELOAD_VERSION = 2;
// The display copy of the offline view (passkey-offline.ts, switch `walletOfflineView`): one entry beside the reload
// entry, only while that entry exists, for its account only. Written after every successful sync of the session this
// page kept or restored, never merged; removed with the reload entry (every lock, the end of the entry, a refused or
// unreadable entry), by a newer session, and by sweepDisplay unless a valid reload entry of the same account exists and
// both switches are on (at the start of the app with a reload marker, otherwise when the wallet entry loads). A password
// wallet has the same copy while "Keep the wallet unlocked" is kept on this device (deviceUnlockKept), since a reload
// then opens it without its factor as it opens a PRF wallet; without it, a reload needs the password step, and no copy
// is kept or shown.
export const DISPLAY_NAMESPACE = 'wallet-display-cache';
export const DISPLAY_ENTRY = 'current';

// The words under the session's reload secret (`innerIv`), and that ciphertext under the browser's key (`key`, `iv`).
interface SealedWords {
  key: CryptoKey;
  iv: Uint8Array<ArrayBuffer>;
  innerIv: Uint8Array<ArrayBuffer>;
  data: ArrayBuffer;
}

interface ReloadRecord {
  v: typeof RELOAD_VERSION;
  token: string;
  credentialId?: string;
  accountId?: string;
  expiresAt: number;
  seed?: SealedWords;
  password?: true;
}

// The answer of `POST wallet/session/reload-secret`: 32 bytes in base64url without padding.
export interface ReloadSecret {
  secret: string;
}

// What a restore needs of the wallet client (wallet-client.ts).
export interface ReloadClient {
  bitcoinNetwork: OpenPasskey['bitcoinNetwork'];
  reloadStore(): KeyValueStore;
  keysFromWords(words: string): KeyRing;
  credentials(session: OpenPasskey): Promise<unknown>;
  reloadSecret(session: OpenPasskey): Promise<ReloadSecret>;
}

// What writing and removing need: the device store, the sign-out of a token, the activity signal of a session
// (`POST wallet/session/activity`), the reload secret of a session and until when a password account stays unlocked on
// this device, without building the wallet client.
export interface ReloadDevice {
  store: KeyValueStore;
  logout(token: string): Promise<unknown>;
  activity(token: string): Promise<unknown>;
  reloadSecret(token: string): Promise<ReloadSecret>;
  deviceUnlockUntil(token: string, accountId: string): Promise<Date | undefined>;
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

// The time of the user's last activity while an entry is kept; undefined when none is written or it cannot be read,
// which counts as idle.
function readActive(): number | undefined {
  try {
    const value = window.localStorage.getItem(RELOAD_ACTIVE);
    const at = value === null ? NaN : Number(value);
    return Number.isFinite(at) ? at : undefined;
  } catch {
    return undefined;
  }
}

function writeActive(at: number | undefined): void {
  try {
    if (at === undefined) window.localStorage.removeItem(RELOAD_ACTIVE);
    else window.localStorage.setItem(RELOAD_ACTIVE, String(at));
  } catch {
    void 0;
  }
}

// When the kept entry becomes idle: RELOAD_IDLE_MS after the last activity, now when there is none.
function idleEnd(now: number): number {
  const active = readActive();
  return active === undefined ? now : active + RELOAD_IDLE_MS;
}

function idle(now: number): boolean {
  return !(idleEnd(now) > now);
}

// The activity signal of the open wallet session of this page (`POST wallet/session/activity`, SEC-260): wallet-api
// counts only the sign-in and this signal as use, and once a session signalled, its idle limit also ends the password
// seed. So every open session signals, whatever `walletReload` says and whether or not an entry is kept: once when a
// sign-in opens it (the sign-in is activity), then on activity of the user at most once per RELOAD_ACTIVE_STEP_MS. A
// restore sends none (a reload is no activity). Best effort: a wallet-api without the route (404) or unreachable
// changes nothing here.
let signalled: { token: string; at: number } | undefined;
// The token of the session this page saw open last, so a change of the same session (receive index) is no new opening.
let openedToken: string | undefined;

function sendSignal(token: string, now: number): void {
  signalled = { token, at: now };
  void loadDevice()
    .then((device) => device.activity(token))
    .catch(() => undefined);
}

// A session that opened on this page: a sign-in signals at once; a restored one (this page restored it, so it is the
// kept token already) does not.
function noteOpened(): void {
  const open = getOpenPasskey();
  if (!open) {
    openedToken = undefined;
    return;
  }
  if (open.token === openedToken) return;
  openedToken = open.token;
  if (open.token !== keptToken) sendSignal(open.token, Date.now());
}

// Activity of the user on this page (ACTIVITY_EVENTS), only while the page is visible: the signal of the open session,
// and, for the entry this page kept or restored while it has its marker and is not idle yet, the time of this activity
// (at most once per RELOAD_ACTIVE_STEP_MS, by the time written last, which every tab shares). A hidden page writes and
// sends nothing. An entry that is idle already is not revived: wallet-api ended its secret, and the next restore
// removes it.
function noteActivity(): void {
  if (document.hidden) return;
  const now = Date.now();
  const open = getOpenPasskey();
  if (open) {
    // A time ahead of now (a clock that was set back) signals at once.
    const since = signalled?.token === open.token ? now - signalled.at : RELOAD_ACTIVE_STEP_MS;
    if (since < 0 || since >= RELOAD_ACTIVE_STEP_MS) sendSignal(open.token, now);
  }
  if (keptToken === undefined || readMarker() === undefined || idle(now)) return;
  // Not idle, so a time is written. A time ahead of now is replaced at once.
  const since = now - (readActive() as number);
  if (since >= 0 && since < RELOAD_ACTIVE_STEP_MS) return;
  writeActive(now);
}

// Removes the display copy; a missing one is no error.
async function deleteDisplay(store: KeyValueStore): Promise<void> {
  await store.delete(DISPLAY_NAMESPACE, DISPLAY_ENTRY);
}

// Whether "Keep the wallet unlocked" of a password account is kept on this device: then a reload opens the wallet
// without the password, as the kept words open a PRF wallet, and its display copy is kept and shown like a PRF wallet's.
// Read from the device only (the package's device unlock entry of the account), no request; a store that fails, or an
// account without id, counts as not kept.
async function deviceUnlockKept(device: ReloadDevice, token: string, accountId: string | undefined): Promise<boolean> {
  if (accountId === undefined) return false;
  return (await device.deviceUnlockUntil(token, accountId).catch(() => undefined)) !== undefined;
}

const RELOAD_SECRET_PATTERN = /^[A-Za-z0-9_-]{43}$/;

// The session's reload secret as a non-extractable AES-GCM key of this page, in memory only; its bytes are wiped once
// imported. A secret of another form throws (it counts as "wallet-api cannot answer").
async function secretKey({ secret }: ReloadSecret): Promise<CryptoKey> {
  if (typeof secret !== 'string' || !RELOAD_SECRET_PATTERN.test(secret)) throw new Error('invalid reload secret');
  const binary = atob(secret.replace(/-/g, '+').replace(/_/g, '/'));
  const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
  try {
    return await crypto.subtle.importKey('raw', bytes, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
  } finally {
    bytes.fill(0);
  }
}

// The words under the session's key first, then under a new non-extractable key of this browser.
async function seal(words: string, inner: CryptoKey): Promise<SealedWords> {
  const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const innerIv = crypto.getRandomValues(new Uint8Array(12));
  const plain = new TextEncoder().encode(words);
  try {
    const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: innerIv }, inner, plain));
    try {
      return { key, iv, innerIv, data: await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, sealed) };
    } finally {
      sealed.fill(0);
    }
  } finally {
    plain.fill(0);
  }
}

async function unseal(seed: SealedWords, inner: CryptoKey): Promise<string> {
  const sealed = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: seed.iv }, seed.key, seed.data));
  try {
    const plain = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: seed.innerIv }, inner, sealed));
    try {
      return new TextDecoder().decode(plain);
    } finally {
      plain.fill(0);
    }
  } finally {
    sealed.fill(0);
  }
}

function entryEnd(session: OpenPasskey, now: number): number {
  return Math.min(tokenExpiry(session.token) ?? Infinity, now + RELOAD_MAX_MS);
}

// The entry of `session`. The words of a PRF wallet need the session's reload secret from wallet-api; without it
// (switch off, refused, unreachable, no answer within RESTORE_CHECK_MS) this throws and nothing is kept.
async function recordOf(session: OpenPasskey, now: number, device: ReloadDevice): Promise<ReloadRecord | undefined> {
  const expiresAt = entryEnd(session, now);
  if (expiresAt <= now) return undefined;
  const base: ReloadRecord = {
    v: RELOAD_VERSION,
    token: session.token,
    credentialId: session.credentialId,
    accountId: session.accountId,
    expiresAt,
  };
  if (session.password) return { ...base, password: true };
  if (!session.keys) return undefined;
  const words = session.keys.mnemonic();
  const inner = await secretKey(await answerWithin(device.reloadSecret(session.token), RESTORE_CHECK_MS));
  return { ...base, seed: await seal(words, inner) };
}

function isRecord(value: unknown): value is ReloadRecord {
  const record = value as Partial<ReloadRecord> | undefined;
  if (!record || record.v !== RELOAD_VERSION || typeof record.token !== 'string' || !record.token) return false;
  if (typeof record.expiresAt !== 'number') return false;
  if (record.password === true) return true;
  // Structural checks: what IndexedDB hands back is a copy, and a check by class would depend on its realm.
  const seed = record.seed as Partial<SealedWords> | undefined;
  return Boolean(
    seed &&
    typeof seed.key?.algorithm === 'object' &&
    ArrayBuffer.isView(seed.iv) &&
    ArrayBuffer.isView(seed.innerIv) &&
    typeof (seed.data as ArrayBuffer | undefined)?.byteLength === 'number',
  );
}

// Writes and removals run one after another in the order the session changed, so a removal is never overtaken by
// the write of the session it ends.
let queue: Promise<void> = Promise.resolve();
// The token whose entry this page wrote or restored last; a change of the same session (receive index) writes nothing.
let keptToken: string | undefined;
// The marker value this page wrote for `keptToken`: a sign-out clears the marker at once only while it is still this
// page's, so a newer entry another tab kept meanwhile keeps its marker.
let keptEnd: number | undefined;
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

// Removes the entry when it ends, while this page stays open. With `token` (a session this page kept or restored) only
// the entry of that session is removed and only that session ended: another tab may have kept a newer one meanwhile.
// Without it (the start of the app, which knows only the marker) the marker and the time of activity are read again
// when the timer fires: a later end means another tab kept a newer entry or the user was active meanwhile, and the timer
// waits for that end instead; an entry that ended goes, and its session is ended. An entry that became idle while its
// marker is still valid goes without ending its session: the stored time of activity lags the user's last activity by
// up to RELOAD_ACTIVE_STEP_MS, so the tab that holds the open wallet may have a user who is back; ending the session
// from here would leave that tab with a wallet whose session is dead. The entry is gone at the idle end all the same,
// wallet-api ends the reload secret by its own idle limit, and that tab's own idle lock ends the session.
function removeAt(expiresAt: number, token?: string): void {
  clearTimeout(endTimer);
  endTimer = setTimeout(
    () => {
      if (token !== undefined) {
        void forgetOpenPasskey(token);
        return;
      }
      const now = Date.now();
      const due = keptDue(now);
      if (due !== undefined && due > now) removeAt(due);
      else if (due !== undefined && (readMarker() as number) > now) void dropEntry();
      else void forgetOpenPasskey();
    },
    // At most RELOAD_MAX_MS: a browser runs a longer delay than about 24.8 days at once, so an end that far ahead (a
    // clock that was set back) would make this timer fire and wait again without pause; capped, it checks again later.
    Math.min(Math.max(0, expiresAt - Date.now()), RELOAD_MAX_MS),
  );
}

// When the entry this browser keeps ends by the marker or becomes idle, whichever comes first; undefined without a
// marker.
function keptDue(now: number): number | undefined {
  const end = readMarker();
  return end === undefined ? undefined : Math.min(end, idleEnd(now));
}

// Keeps `session` for the next load of this browser. A session that cannot be kept (no keys, no token time left, no
// reload secret for the words, a store that fails) leaves no entry: the next load asks for the passkey, as before.
export function keepOpenPasskey(session: OpenPasskey): Promise<void> {
  keptToken = session.token;
  // The marker is set at once, so a removal asked for while the write still runs knows there is an entry to remove.
  keptEnd = entryEnd(session, Date.now());
  writeMarker(keptEnd);
  // A sign-in is activity: the idle limit of the new entry starts now.
  writeActive(Date.now());
  return enqueue(async () => {
    const device = await loadDevice();
    const { store } = device;
    // A new session starts without the display copy of the one before (another account, or the same one signed in
    // again): it gets its own after its first sync, never a merge.
    await deleteDisplay(store);
    const record = await recordOf(session, Date.now(), device).catch(() => undefined);
    // A sign-out (or a newer session) came while the secret was fetched: nothing of this session is written, so a page
    // that ends before the queued removal runs leaves no entry behind.
    if (keptToken !== session.token) return;
    if (record) {
      await store.set(RELOAD_NAMESPACE, RELOAD_ENTRY, record);
      // A sign-out during the write: what was just written goes again, and no marker or timer is set for it.
      if (keptToken !== session.token) {
        await store.delete(RELOAD_NAMESPACE, RELOAD_ENTRY);
        return;
      }
      keptEnd = record.expiresAt;
      writeMarker(record.expiresAt);
      removeAt(record.expiresAt, session.token);
    } else {
      await store.delete(RELOAD_NAMESPACE, RELOAD_ENTRY);
      writeMarker(undefined);
      writeActive(undefined);
    }
  });
}

// Removes the entry and ends its session on wallet-api (best effort): the next load of this browser asks for the
// passkey, and a copy of the entry made before opens nothing either. With `token`, only an entry of that session is
// removed (another tab may have kept a newer one), and that session is ended in any case. Without a marker this browser
// keeps no entry, and the wallet package is not loaded. The marker of this page's own entry is cleared at once, not in
// the queue: a page that ends right after a sign-out (a reload) may never run the queued removal, and the next load
// does not open an entry without its marker (restoreOpenPasskey).
export function forgetOpenPasskey(token?: string): Promise<void> {
  removals += 1;
  const marker = readMarker();
  const own = token === undefined || token === keptToken;
  // The session this page kept: a lock ends it on wallet-api also when its write had not reached the store yet.
  const ownToken = token === undefined ? keptToken : undefined;
  const cleared = token === undefined || (own && marker === keptEnd);
  if (cleared) writeMarker(undefined);
  if (own) {
    keptToken = undefined;
    keptEnd = undefined;
  }
  clearTimeout(endTimer);
  if (own) dropWalletDisplay();
  // Without a marker this browser keeps no entry; a display copy left without one goes at the next start of the app
  // (sweepDisplay).
  if (marker === undefined && token === undefined && ownToken === undefined) return queue;
  return enqueue(async () => {
    const device = await loadDevice();
    const stored = (await device.store.get(RELOAD_NAMESPACE, RELOAD_ENTRY).catch(() => undefined)) as
      { token?: unknown; expiresAt?: unknown; accountId?: unknown } | undefined;
    const storedToken = typeof stored?.token === 'string' ? stored.token : undefined;
    if (token === undefined || storedToken === token) {
      await device.store.delete(RELOAD_NAMESPACE, RELOAD_ENTRY);
      await deleteDisplay(device.store);
      writeMarker(undefined);
      writeActive(undefined);
    } else {
      if (cleared && storedToken !== undefined && typeof stored?.expiresAt === 'number') {
        // The marker cleared above belonged to this page's session, but the store still holds another session's entry
        // (this session's write never reached it): that entry gets its marker back, so it is not taken for signed out.
        writeMarker(stored.expiresAt);
      }
      // Another tab's entry stays, and with it only a display copy of its account.
      await dropDisplayUnlessOf(device.store, storedToken === undefined ? undefined : stored?.accountId);
    }
    // The sign-out on wallet-api is sent, not awaited: the HTTP client has no timeout, and a wallet-api that hangs must
    // not hold the queue, which the next restore and the next keep wait for. The entry is gone already.
    const ended = new Set([token ?? storedToken, ownToken].filter((t): t is string => t !== undefined));
    for (const each of ended) void device.logout(each).catch(() => undefined);
  });
}

// Removes the display copy unless it belongs to `accountId`, the account of a reload entry that stays.
async function dropDisplayUnlessOf(store: KeyValueStore, accountId: unknown): Promise<void> {
  const display = await store.get(DISPLAY_NAMESPACE, DISPLAY_ENTRY).catch(() => undefined);
  if (accountId === undefined || !isWalletDisplay(display) || display.accountId !== accountId) {
    await deleteDisplay(store);
  }
}

// Removes the entry without ending a session: it ended already, or it never opened.
function dropEntry(): Promise<void> {
  removals += 1;
  keptToken = undefined;
  keptEnd = undefined;
  dropWalletDisplay();
  return enqueue(async () => {
    const { store } = await loadDevice();
    await store.delete(RELOAD_NAMESPACE, RELOAD_ENTRY);
    await deleteDisplay(store);
    writeMarker(undefined);
    writeActive(undefined);
  });
}

// Keeps the display copy of `session` beside its reload entry, replacing the one before. Only for the session this page
// kept or restored while its entry exists, and only while both `walletReload` and `walletOfflineView` are on; a lock
// while it is written removes what was written. A password wallet keeps it like a PRF wallet while its device unlock is
// kept; without it (never kept, switched off, ended) a reload needs the password step: nothing is written, and a copy
// written before goes. The copy in memory of its open desk stays in either case, as for a PRF wallet.
export function keepWalletDisplay(session: OpenPasskey, display: WalletDisplay): Promise<void> {
  if (!FeatureFlags.walletReload || !FeatureFlags.walletOfflineView) return queue;
  if (session.token !== keptToken || display.accountId !== session.accountId) return queue;
  return enqueue(async () => {
    if (keptToken !== session.token || readMarker() === undefined) return;
    const device = await loadDevice();
    const { store } = device;
    if (session.password && !(await deviceUnlockKept(device, session.token, session.accountId))) {
      await deleteDisplay(store);
      return;
    }
    await store.set(DISPLAY_NAMESPACE, DISPLAY_ENTRY, display);
    if (keptToken !== session.token) await deleteDisplay(store);
  });
}

// Whether the last restore ended because wallet-api could not be reached, as the desk counts it (`unreachableError`:
// the network, 408, 502, 503, 504, no answer within RESTORE_CHECK_MS): the entry stayed, and the offline view may show
// its display copy. Another answer that keeps the entry (500, 429) shows the sign-in as before.
let restoreUnreachable = false;

export function restoreWasUnreachable(): boolean {
  return restoreUnreachable;
}

// The display copy of the kept entry, for the offline view while wallet-api cannot be reached, with the token of the
// entry it was read from (`entry`, so its lock removes only that entry): only while the entry exists, has its marker and
// has not ended, and only when the copy is of the entry's account. A password wallet gets it like a PRF wallet while
// "Keep the wallet unlocked" is kept on this device, since the next restore then opens it without the password; without
// it the wallet opens only with its password step, so its copy would show what a locked wallet must not, and none shows.
export async function restoreWalletDisplay(): Promise<
  { display: WalletDisplay; entry: string; end: number } | undefined
> {
  if (!FeatureFlags.walletReload || !FeatureFlags.walletOfflineView) return undefined;
  await queue;
  const end = readMarker();
  if (end === undefined || !(end > Date.now()) || idle(Date.now())) return undefined;
  try {
    const device = await loadDevice();
    const { store } = device;
    const entry = await store.get(RELOAD_NAMESPACE, RELOAD_ENTRY);
    if (!isRecord(entry) || entry.expiresAt <= Date.now()) return undefined;
    if (entry.password && !(await deviceUnlockKept(device, entry.token, entry.accountId))) return undefined;
    const display = await store.get(DISPLAY_NAMESPACE, DISPLAY_ENTRY);
    return isWalletDisplay(display) && display.accountId === entry.accountId
      ? { display, entry: entry.token, end: entry.expiresAt }
      : undefined;
  } catch {
    return undefined;
  }
}

// The lock of the offline view of a kept wallet (lockOfflineView): its reload marker goes at once, not in the queue,
// while it is still the marker of that entry (`end`), so a reload right after it opens nothing, also when the queued
// removal never runs (restoreOpenPasskey does not open an entry without its marker); a marker another tab set meanwhile
// stays. Then that entry, its copy and its session go, as for any lock of one session.
export function forgetRestoredEntry(token: string, end: number): Promise<void> {
  if (readMarker() === end) writeMarker(undefined);
  return forgetOpenPasskey(token);
}

// A change of the reload marker in another tab of this browser (a sign-out or lock there removes it, a sign-in there
// replaces it) ends the offline view of a kept wallet in this tab: the entry it was read from is gone or replaced.
function followOtherTabs(event: StorageEvent): void {
  if (event.key !== RELOAD_MARKER && event.key !== null) return;
  if (getWalletDisplay()?.entry !== undefined) dropWalletDisplay();
}

// wallet-api refuses the token: 4xx, except a rate limit (429) or a timeout (408), which only say "not now".
function refused(error: unknown): boolean {
  const status = (error as { statusCode?: unknown } | null)?.statusCode;
  return typeof status === 'number' && status >= 400 && status < 500 && status !== 408 && status !== 429;
}

// `answer`, or a rejection without a status (wallet-api cannot answer, a `TimeoutError`) once `ms` passed without one.
function answerWithin<T>(answer: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(
      () => reject(Object.assign(new Error('wallet-api did not answer in time'), { name: 'TimeoutError' })),
      ms,
    );
  });
  return Promise.race([answer, late]).finally(() => clearTimeout(timer));
}

// The session the last load of this browser kept, checked with wallet-api; undefined asks for the passkey. An entry that
// ended, does not open, or whose token wallet-api refuses is removed. When wallet-api cannot answer (network, 5xx, 408,
// 429, no answer within RESTORE_CHECK_MS), the entry stays for the next load and this load asks for the passkey. A
// password wallet comes back without keys (`password` unset): its password step or its device unlock follows. The words
// of a PRF wallet open only with the session's reload secret, which wallet-api hands out only while the session is
// live: a refusal removes the entry, no answer keeps it. A lock while the restore runs wins: it opens nothing. While the
// switch `walletReload` is off nothing is restored.
export async function restoreOpenPasskey(): Promise<OpenPasskey | undefined> {
  if (!FeatureFlags.walletReload) return undefined;
  restoreUnreachable = false;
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
  // An entry without its marker was signed out on a page that ended before the queued removal ran (a reload right after
  // "Use another passkey"): it is removed and its session ended, never opened.
  if (readMarker() === undefined) {
    await forgetOpenPasskey(value.token);
    return undefined;
  }
  // An entry idle for RELOAD_IDLE_MS (SEC-260): removed and its session ended, never opened, before wallet-api is asked.
  if (idle(Date.now())) {
    await forgetOpenPasskey(value.token);
    return undefined;
  }
  const session: OpenPasskey = {
    token: value.token,
    credentialId: value.credentialId,
    accountId: value.accountId,
    bitcoinNetwork: client.bitcoinNetwork,
  };
  let passkeys: unknown;
  try {
    passkeys = await answerWithin(client.credentials(session), RESTORE_CHECK_MS);
  } catch (error) {
    if (refused(error)) await dropEntry();
    else restoreUnreachable = unreachableError(error);
    return undefined;
  }
  if (removals !== started) return undefined;
  // A restore is no activity (a browser restores tabs by itself): the entry keeps the time of the user's last activity.
  if (value.password) {
    keptToken = session.token;
    keptEnd = value.expiresAt;
    removeAt(value.expiresAt, session.token);
    // An e-mail account (wallet-api feature emailPasswordLogin) is a password account without a passkey: wallet-api lists
    // none for it, while it lists every passkey of a passkey account, revoked ones too (with `revokedAt`). The entry keeps
    // no mark of it and no address; the token check says it, so its screens name no passkey.
    const emailAccount = Array.isArray(passkeys) && passkeys.length === 0;
    return emailAccount ? { ...session, email: {} } : session;
  }
  let inner: CryptoKey;
  try {
    inner = await secretKey(await answerWithin(client.reloadSecret(session), RESTORE_CHECK_MS));
  } catch (error) {
    // wallet-api accepted the token but refuses the secret: the session ended, its secret passed wallet-api's idle
    // limit, or the switch is off. The token may still be valid for other routes, so the session is ended as well.
    if (refused(error)) await forgetOpenPasskey(session.token);
    else restoreUnreachable = unreachableError(error);
    return undefined;
  }
  if (removals !== started) return undefined;
  let keys: KeyRing;
  try {
    keys = client.keysFromWords(await unseal(value.seed as SealedWords, inner));
  } catch {
    // Another secret than the one of the entry (wallet-api made a new one), or a damaged entry: it goes with its session.
    await forgetOpenPasskey(session.token);
    return undefined;
  }
  if (removals !== started) {
    keys.wipe();
    return undefined;
  }
  keptToken = session.token;
  keptEnd = value.expiresAt;
  removeAt(value.expiresAt, session.token);
  return { ...session, keys };
}

// Follows the open session of this tab: a new session (with keys) is kept, a lock removes its entry and ends it on
// wallet-api. Installed once, when the wallet code loads; a session opens only through it. At the start of the app an
// entry that ended is removed, and one that is still valid is removed when it ends. While the switch `walletReload` is
// off it keeps nothing, and an entry an earlier build kept is removed and its session ended at the start.
let unsubscribe: (() => void) | undefined;

// Removes the display copy unless a valid reload entry of its account exists and both switches are on: a copy left
// without its entry (a page that ended right after a sign-out, before the queued removal ran; a build with a switch off)
// is not kept, nor the copy of a password wallet whose device unlock is no longer kept. It runs at the start of the app
// where a reload marker exists, and otherwise when the wallet entry loads (connect-passkey.tsx), before a restore could
// read the copy; a visitor who never opens the wallet loads nothing of it. Removing a key that is not there is harmless.
export function sweepDisplay(): Promise<void> {
  return enqueue(async () => {
    const device = await loadDevice();
    const entry = await device.store.get(RELOAD_NAMESPACE, RELOAD_ENTRY).catch(() => undefined);
    await dropDisplayUnlessOf(device.store, await keptAccountOf(device, entry, readMarker()));
  });
}

// The account of a valid reload entry whose display copy may stay, or undefined.
async function keptAccountOf(device: ReloadDevice, entry: unknown, end: number | undefined): Promise<unknown> {
  if (!FeatureFlags.walletReload || !FeatureFlags.walletOfflineView) return undefined;
  if (end === undefined || !(end > Date.now())) return undefined;
  if (!isRecord(entry) || entry.expiresAt <= Date.now()) return undefined;
  if (entry.password && !(await deviceUnlockKept(device, entry.token, entry.accountId))) return undefined;
  return entry.accountId;
}

export function installReloadPersistence(): () => void {
  if (unsubscribe) return unsubscribe;
  // The user's activity on this page (wallet-api's activity signal, and RELOAD_ACTIVE for a kept entry), with the
  // switch on or off; noteActivity ignores it while the page is hidden.
  const listen = { capture: true, passive: true } as const;
  for (const name of ACTIVITY_EVENTS) window.addEventListener(name, noteActivity, listen);
  const unlisten = (): void => {
    for (const name of ACTIVITY_EVENTS) window.removeEventListener(name, noteActivity, listen);
  };
  if (!FeatureFlags.walletReload) {
    // An entry an earlier build kept goes with its display copy, and that session ends.
    if (readMarker() !== undefined) void forgetOpenPasskey();
    const stopSignal = subscribeOpenPasskey(noteOpened);
    unsubscribe = () => {
      stopSignal();
      unlisten();
      unsubscribe = undefined;
    };
    return unsubscribe;
  }
  const stop = subscribeOpenPasskey(() => {
    // Before the entry is kept: a sign-in signals, a restored session (the kept token already) does not.
    noteOpened();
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
    // An entry that is idle already (SEC-260) has its idle end now: the timer fires at once and, its marker still
    // valid, removes the entry without ending its session (see removeAt).
    else removeAt(Math.min(end, idleEnd(Date.now())));
    void sweepDisplay();
  }
  window.addEventListener('storage', followOtherTabs);
  unsubscribe = () => {
    stop();
    unlisten();
    window.removeEventListener('storage', followOtherTabs);
    clearTimeout(endTimer);
    unsubscribe = undefined;
  };
  return unsubscribe;
}

installReloadPersistence();
