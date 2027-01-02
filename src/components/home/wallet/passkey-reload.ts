import type { KeyRing, KeyValueStore } from '@dfx.swiss/wallet';
import { FeatureFlags } from '../../../config/feature-flags';
import {
  dropWalletDisplay,
  getWalletDisplay,
  isWalletDisplay,
  unreachableError,
  type WalletDisplay,
} from './passkey-offline';
import {
  clearOpenTabMark,
  forgetReloadedEntry,
  markOpenTab,
  passkeyOnOpen,
  reloadedEntry,
  walletHeldByATab,
} from './passkey-opening';
import { getOpenPasskey, subscribeOpenPasskey, type OpenPasskey } from './passkey-session';

// A page reload, or (switch walletPasskeyOnOpen off) a new tab of the same browser while no other tab holds the wallet
// (one open wallet per browser, M-07: the restore claims the tab first, connect-passkey.tsx), keeps the open wallet as long as its wallet-api session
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
// Switch `walletPasskeyOnOpen` (owner order of 2026-12-15): every opening of the app or the website asks for the passkey,
// also a new tab, a reopened tab or browser, the installed app, a link into the wallet and a return through the
// back/forward cache. Only the reload of the tab that held the wallet opens the entry, and only that tab's entry
// (passkey-opening.ts decides it once per load). An opening removes the entry and ends its session at the start of the
// app, unless a tab of this browser holds the wallet now (its Web Lock): that tab's entry stays for it and opens nothing
// here. It goes with its session at the restore of this tab once that tab gave the wallet up, when a sign-in in this tab
// (Use here after that tab was closed) replaces it (keepOpenPasskey), at the next opening, with a lock or when it ends.
// A page that goes into the back/forward cache removes the entry it kept and ends its session.
//
// While walletPasskeyOnOpen is on, every path that removes the stored entry or ends a session (forgetOpenPasskey,
// forgetEntryAt, forgetAtOpening, removeAgain, keepOpenPasskey, endReloadOfDocument, markOnPageHide, the restore's
// removals, the held sign-outs, endLater) keeps the invariants A and B, and every path that opens an entry or its display
// copy keeps C:
// - A, which entry: a path removes the stored entry only when it is the entry that path identified (by its token, or by
//   the end it saw) or this page's own, and it reads the marker again after the store: a marker in the future that this
//   page did not set means another tab keeps an entry now, and the store is left alone. Where it cannot tell (the marker
//   cannot be read, or the end it saw is no time in the future), it removes an entry it did not identify only while no
//   tab holds the wallet's Web Lock (mayRemove, removeQueued). One named exception: an entry that reached its idle end
//   (SEC-260) is removed by whichever page sees it, also another tab's, identified by the marker its timer read, while
//   the stored end and the marker read after the store are still that end and the entry is still idle (removeAt); no
//   session ends there, so B is untouched.
// - B, whose session: this page's own session (the one it kept or restored, the entry of its reload that its offline
//   view holds, or the entry of its reload whose restore reached wallet-api and was refused or does not open,
//   forgetRestored) may end at once; any other session ends only REPLACED_SESSION_DELAY_MS later, and not at all while it is the stored
//   entry when that delay is over (endLater): a tab keeps it and holds the wallet, maybe in a payment. That no tab holds
//   the wallet's Web Lock is no proof that no payment runs: a tab whose lock Use here took keeps paying without it.
// - C, what a reload opens: a reload opens only the entry this tab itself wrote, identified by its end in the store, the
//   marker and the tab mark together (restoreOpenPasskey, restoreWalletDisplay). A keep that left the store alone or
//   failed gives up its marker (keepOpenPasskey); it keeps its token and its end (`keptEnd`), but every reader of the
//   end compares it with the marker, so its `pagehide` writes no mark and its activity no time for an entry it did not
//   write; any other stored entry at a reload is an opening. A lock without a token right after this page's own lock
//   (lockOpenPasskey) leaves a marker in the future, which is not this page's (forget).
// - The time of activity (RELOAD_ACTIVE) exists only together with a marker: every path that clears the marker clears
//   the time in the same step, unless a marker in the future of another kept entry remains after it, or the store holds
//   another tab's entry (a keep that gave its marker up): the time is then that entry's, which that tab wrote. A removal
//   that finds no entry at all clears both the same way.
//   setMarker and clearMarker are the only writes of the marker, and clearMarker applies this rule, so no path clears the
//   marker alone.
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

// The one place that writes the reload marker.
function setMarker(expiresAt: number): void {
  try {
    window.localStorage.setItem(RELOAD_MARKER, String(expiresAt));
  } catch {
    void 0;
  }
}

// The one place that removes the reload marker (passkey-reload-marker.test.ts keeps it the only one). The rule of the time of activity
// (header): the time exists only together with a marker, so while walletPasskeyOnOpen is on the time goes in the same
// step (`time` 'rule'), as it does with `time` 'with' whatever the switch says. 'keep' leaves the time: the store holds
// another tab's entry, and the time is that entry's (a keep that left the store alone). With the switch off, 'rule'
// leaves the time as develop does (its own paths remove it with the entry).
function clearMarker(time: 'rule' | 'with' | 'keep' = 'rule'): void {
  try {
    window.localStorage.removeItem(RELOAD_MARKER);
  } catch {
    void 0;
  }
  if (time === 'with' || (time === 'rule' && passkeyOnOpen())) writeActive(undefined);
}

// The token of the reload entry in `store`, undefined when there is none or it cannot be read.
async function storedToken(store: KeyValueStore): Promise<string | undefined> {
  const stored = (await store.get(RELOAD_NAMESPACE, RELOAD_ENTRY).catch(() => undefined)) as
    { token?: unknown } | undefined;
  return typeof stored?.token === 'string' ? stored.token : undefined;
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
// sends nothing. While the browser is offline the signal is not sent (the offline view sends nothing, CONTRIBUTING.md
// `walletOfflineView`); the time of the activity is still written, and the next activity online signals. An entry that
// is idle already is not revived: wallet-api ended its secret, and the next restore removes it.
function noteActivity(): void {
  if (document.hidden) return;
  const now = Date.now();
  const open = getOpenPasskey();
  if (open && navigator.onLine !== false) {
    // A time ahead of now (a clock that was set back) signals at once.
    const since = signalled?.token === open.token ? now - signalled.at : RELOAD_ACTIVE_STEP_MS;
    if (since < 0 || since >= RELOAD_ACTIVE_STEP_MS) sendSignal(open.token, now);
  }
  if (keptToken === undefined || readMarker() === undefined || idle(now)) return;
  // Switch walletPasskeyOnOpen: only for the entry this page kept or restored (its marker is this page's end); a page whose
  // keep left another tab's entry in the store writes nothing, so it does not extend that entry's idle time.
  if (passkeyOnOpen() && readMarker() !== keptEnd) return;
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
// The marker and the time of activity the last sign-in of this page found and wrote over: what the entry of that marker
// gets back when the sign-in ends before its own entry is written (forget).
let beforeSignIn: { end?: number; active?: number } = {};
// Counts the removals: a restore that a lock overtook while it waited opens nothing.
let removals = 0;
// This page locked the session it held (forget by that session's token) and holds none since: a state, not a timer. It
// ends only when this page holds a session again (holdSession: a sign-in it keeps or a session it restores) or the
// persistence of this page is uninstalled. While it lasts, a lock without a token is still a lock of this page, which
// holds nothing it could identify as its own: it leaves a marker in the future (forget). Review 2 on 3a631c3b: a flag
// reset by a microtask did not survive the microtask checkpoint the browser runs between two listeners of one
// `pagehide` (markOnPageHide, then the lock of passkey-guard.ts).
let lockedOwnSession = false;

// This page holds the session `token` now (it kept or restored it).
function holdSession(token: string): void {
  keptToken = token;
  lockedOwnSession = false;
}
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
      // The entry reached its idle end while its marker is valid: it goes, identified by the marker read here (the
      // idle exception of Invariant A, also for another tab's entry), and no session ends.
      else if (due !== undefined && (readMarker() as number) > now) {
        const end = readMarker() as number;
        void dropEntry({ end, idle: true }, end);
      } else void forgetOpenPasskey();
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
// Switch walletPasskeyOnOpen: the entry of another session that this one replaces (a tab that held the wallet and was
// closed while this tab showed "open in another tab", then Use here here) has its session ended, but only
// REPLACED_SESSION_DELAY_MS later (endLater): the tab that held the wallet may still be open and in a payment
// that holds every lock off (holdWalletLock, passkey-guard.ts) for up to MAX_LOCK_DELAY_MS, and it ends its own session
// at its deferred lock. A browser without Web Locks counts no tab as holding the wallet: the opening already removed such
// an entry, and one found here is ended as well after the same delay, also while a tab may still use it. While the switch
// is off it is replaced as before.
export function keepOpenPasskey(session: OpenPasskey): Promise<void> {
  holdSession(session.token);
  beforeSignIn = { end: readMarker(), active: readActive() };
  // The marker is set at once, so a removal asked for while the write still runs knows there is an entry to remove.
  keptEnd = entryEnd(session, Date.now());
  setMarker(keptEnd);
  // A sign-in is activity: the idle limit of the new entry starts now.
  const signedInAt = Date.now();
  writeActive(signedInAt);
  const onOpen = passkeyOnOpen();
  if (!onOpen) {
    return enqueue(async () => {
      await keepTask(session, false, signedInAt);
    });
  }
  return enqueue(async () => {
    let kept = false;
    try {
      kept = await keepTask(session, true, signedInAt);
    } finally {
      // Invariant C: a keep that left the store alone or failed claims no entry. Its marker goes (while it is still this
      // page's), so its `pagehide` writes no mark, no reload of this tab opens whatever entry is stored, and its activity
      // writes no time for that entry (every reader of `keptEnd` compares it with the marker). Its token stays: the lock
      // of this page's open wallet still ends that session at once. The time of activity goes with the marker (the rule of
      // the header), unless the store holds another session's entry: that tab wrote the time for its own entry.
      if (!kept && markerIsOf(session.token)) {
        const another = await anotherEntryStored(session.token);
        // A lock and another sign-in, here or in another tab, may have come while the store was read: their marker stays.
        if (markerIsOf(session.token)) clearMarker(another ? 'keep' : 'rule');
      }
    }
  });
}

// Whether the marker is the one this page wrote for the session `token`, which it still keeps.
function markerIsOf(token: string): boolean {
  return keptToken === token && readMarker() === keptEnd;
}

// Whether the store holds an entry of a session other than `token`; a store that cannot be read holds none that this page
// knows of, so the time of activity goes (an entry without it counts as idle: the next opening asks for the passkey).
async function anotherEntryStored(token: string): Promise<boolean> {
  const stored = await loadDevice()
    .then(({ store }) => storedToken(store))
    .catch(() => undefined);
  return stored !== undefined && stored !== token;
}

// The Web Lock every tab of this browser holds for the short time it writes its entry and, while the switch
// walletPasskeyOnOpen is off, compares the stored entry and then removes it: the store cannot do the latter in one step.
export const RELOAD_ENTRY_LOCK = 'dfx-wallet-reload-entry';

// How long a tab waits for that lock. Whoever holds it needs a few steps of the store only.
export const RELOAD_LOCK_WAIT_MS = 2_000;

type LockRequest = <T>(name: string, options: { signal: AbortSignal }, task: () => Promise<T>) => Promise<T>;

// Runs `task` under that lock. Without Web Locks, when the browser refuses the lock, or when another tab does not give it
// back in time, the task runs without it: the queue of this page never waits for another tab for good.
async function withEntryLock<T>(task: () => Promise<T>): Promise<T> {
  const locks = (navigator as { locks?: { request: LockRequest } }).locks;
  if (!locks) return task();
  let isStarted = false;
  const wait = new AbortController();
  const timer = setTimeout(() => wait.abort(), RELOAD_LOCK_WAIT_MS);
  try {
    return await locks.request(RELOAD_ENTRY_LOCK, { signal: wait.signal }, () => {
      isStarted = true;
      clearTimeout(timer);
      return task();
    });
  } catch (error) {
    if (isStarted) throw error;
    return await task();
  } finally {
    clearTimeout(timer);
  }
}

// Switch walletPasskeyOnOpen off: whether another tab signed in after this page did at `signedInAt`, while this page keeps
// its session. A sign-in writes the current time with its marker. A marker in the future with an earlier time, or none, is
// the one an earlier entry got back when such a sign-in was locked before it wrote its own (forget): no sign-in.
function laterSignIn(signedInAt: number): boolean {
  return markerSetSince(keptEnd) && (readActive() ?? 0) >= signedInAt;
}

// The write of keepOpenPasskey, for the sign-in at `signedInAt`; true when it wrote this session's entry.
async function keepTask(session: OpenPasskey, onOpen: boolean, signedInAt: number): Promise<boolean> {
  const device = await loadDevice();
  const { store } = device;
  const replaced = onOpen ? await storedToken(store) : undefined;
  if (onOpen) replacing = { token: session.token, replaced };
  // A new session starts without the display copy of the one before (another account, or the same one signed in
  // again): it gets its own after its first sync, never a merge.
  await deleteDisplay(store);
  const record = await recordOf(session, Date.now(), device).catch(() => undefined);
  // A sign-out (or a newer session) came while the secret was fetched: nothing of this session is written, so a page
  // that ends before the queued removal runs leaves no entry behind.
  if (keptToken !== session.token) return false;
  // From the overwrite or the removal below on, and where another tab keeps an entry, a lock of this session no longer
  // names the entry its sign-in read. Until then it does: a lock that comes before leaves that entry to its own removal.
  const noLongerReplaces = () => {
    if (replacing?.token === session.token) replacing = undefined;
  };
  let isReplaced = false;
  if (onOpen) {
    // Invariant A: the store is read again, then the marker. An entry this sign-in did not read first (another tab kept
    // it meanwhile, or the first read failed), or a marker in the future that this page did not set, means another tab
    // keeps an entry now: the store is left alone, and this session keeps no entry (Invariant C, keepOpenPasskey).
    const current = await readEntry(store);
    if (keptToken !== session.token) return false;
    if (
      (current?.token !== undefined && current.token !== replaced && current.token !== session.token) ||
      anotherTabKeeps()
    ) {
      noLongerReplaces();
      return false;
    }
    isReplaced = replaced !== undefined && replaced !== session.token && current?.token === replaced;
  }
  // Invariant B: the entry overwritten or removed below ends later, unless a tab keeps it again by then.
  const replaces = () => {
    noLongerReplaces();
    if (isReplaced) endLater(replaced as string);
  };
  if (record) {
    // The entry and its marker in one step for the removal of another tab (dropEntry).
    return withEntryLock(async () => {
      // A sign-out, or a sign-in in another tab, came while the secret was fetched or another tab held the lock: nothing is
      // written over the entry that is there now. Switch off: an entry older than the sign-in of the other tab goes.
      if (keptToken !== session.token) return false;
      if (onOpen ? anotherTabKeeps() : laterSignIn(signedInAt)) {
        noLongerReplaces();
        if (!onOpen) await dropUnlessNamed(store);
        return false;
      }
      replaces();
      await store.set(RELOAD_NAMESPACE, RELOAD_ENTRY, record);
      // A sign-out during the write: what was just written goes again, and no marker or timer is set for it.
      if (keptToken !== session.token) {
        // Invariant A: only this session's own entry, read again; a store that cannot be read holds what was just written.
        const written = await readEntry(store).catch(() => record);
        if (written?.token === session.token) await store.delete(RELOAD_NAMESPACE, RELOAD_ENTRY);
        return false;
      }
      // Another tab signed in during the write: its marker stays, and it writes its entry next. Switch on: it writes over no
      // entry it did not read (Invariant A), so this one goes.
      if (onOpen ? anotherTabKeeps() : laterSignIn(signedInAt)) {
        if (onOpen) await store.delete(RELOAD_NAMESPACE, RELOAD_ENTRY);
        return false;
      }
      // The marker of this sign-in went with the lock of another tab meanwhile (forget), so the time that stands there is
      // not its own either: this entry gets its time with its marker.
      if (readMarker() !== keptEnd) writeActive(signedInAt);
      keptEnd = record.expiresAt;
      setMarker(record.expiresAt);
      removeAt(record.expiresAt, session.token);
      return true;
    });
  }
  replaces();
  if (laterSignIn(signedInAt)) await withEntryLock(() => dropUnlessNamed(store));
  else await store.delete(RELOAD_NAMESPACE, RELOAD_ENTRY);
  // A sign-in during the removal, here or in another tab, wrote its marker and its time already: they stay, its own keep
  // writes the entry. A lock of this session meanwhile cleared its marker at once, so one in the future is not its own. A
  // marker an earlier entry got back goes with that entry.
  const isNoSignIn = keptToken === session.token && !laterSignIn(signedInAt);
  if (isNoSignIn || !((readMarker() ?? 0) > Date.now())) clearMarker('with');
  return false;
}

// Whether the marker is that of a session this page keeps now. A sign-in writes its marker and its time of activity at
// once and its entry only in the queue, so a queued step that began for an earlier session finds them before the entry
// exists: clearing them would lose the time, since the keep that follows writes only the marker again. A lock of this
// page unsets `keptToken` before it queues its removal, so its own marker never counts here.
function newerSignInWaits(): boolean {
  const marker = readMarker();
  return keptToken !== undefined && marker !== undefined && marker === keptEnd && marker > Date.now();
}

// Switch walletPasskeyOnOpen off: clears the marker and the time of activity after a queued removal that read the marker
// `seen` when it was asked for (after it cleared its own). Both stay when a sign-in waits on this page, or when another
// marker in the future stands there now: another tab signed in meanwhile, and `keptToken` of this page does not know it.
function clearAfterQueuedRemoval(seen: number | undefined): void {
  if (!markerSetSince(seen) && !newerSignInWaits()) clearMarker('with');
}

// Whether a marker in the future stands there now that is not the one a queued removal knew (`seen`).
function markerSetSince(seen: number | undefined): boolean {
  const marker = readMarker();
  return (marker ?? 0) > Date.now() && !Object.is(marker, seen);
}

// Switch walletPasskeyOnOpen off: whether the stored entry that ends at `expiresAt` is the one another tab wrote since the
// removal was asked for: the marker set since names it, and it is no marker of a sign-in that waits on this page. The
// caller makes sure first that it is not the entry the removal was asked for, which can have the same end.
function entryKeptSince(expiresAt: unknown, seen: number | undefined): boolean {
  return markerSetSince(seen) && !newerSignInWaits() && Object.is(readMarker(), expiresAt);
}

// Removes the entry and ends its session on wallet-api (best effort): the next load of this browser asks for the
// passkey, and a copy of the entry made before opens nothing either. With `token`, only an entry of that session is
// removed (another tab may have kept a newer one), and that session is ended in any case. Without a marker this browser
// keeps no entry, and the wallet package is not loaded. The marker of this page's own entry is cleared at once, not in
// the queue: a page that ends right after a sign-out (a reload) may never run the queued removal, and the next load
// does not open an entry without its marker (restoreOpenPasskey).
export function forgetOpenPasskey(token?: string): Promise<void> {
  return forget(token, false);
}

// forgetOpenPasskey; with `held`, `token` is the session of the entry this page holds without having kept or restored it
// (the offline view of the entry of this tab's reload, forgetRestoredEntry): it counts as this page's own and ends at once.
function forget(token: string | undefined, held: boolean): Promise<void> {
  removals += 1;
  const marker = readMarker();
  // A lock without a token after this page locked the session it held, while it holds none since (lockOpenPasskey after
  // its subscription locked the session by its token, the back/forward cache lock of passkey-guard.ts after
  // markOnPageHide, a later DFX logout): while the switch is on, a marker in the future is then not this page's (its own
  // went with its session), so it stays with that entry and its time of activity, and no session ends (Invariants A and
  // B), also when this page's keep gave up. A marker that is no time in the future names no kept entry and goes as
  // before.
  if (token === undefined && lockedOwnSession && passkeyOnOpen() && (marker ?? 0) > Date.now()) return queue;
  if (token !== undefined && token === keptToken) lockedOwnSession = true;
  const own = token === undefined || token === keptToken;
  // The session this page kept: a lock ends it on wallet-api also when its write had not reached the store yet.
  const ownToken = token === undefined ? keptToken : undefined;
  // Switch walletPasskeyOnOpen: a page that keeps a session clears only its own marker, also on a lock without a token
  // (another tab's marker is that tab's, Invariant A). Without a session of its own, a lock without a token removes the
  // entry whose marker it saw, and that marker goes at once.
  const ownMarker = marker === keptEnd;
  const cleared = token === undefined ? !(passkeyOnOpen() && ownToken !== undefined) || ownMarker : own && ownMarker;
  if (cleared) clearMarker();
  if (own) {
    keptToken = undefined;
    keptEnd = undefined;
  }
  clearTimeout(endTimer);
  if (own) dropWalletDisplay();
  // Without a marker this browser keeps no entry; a display copy left without one goes at the next start of the app
  // (sweepDisplay).
  if (marker === undefined && token === undefined && ownToken === undefined) return queue;
  if (passkeyOnOpen()) {
    // Switch walletPasskeyOnOpen (Invariants A and B, header): the entry of `token`, or of the session this page kept, or
    // without either the entry whose marker this removal saw; this page's own session ends at once, any other later.
    const mine = token === undefined ? ownToken : own || held ? token : undefined;
    const targets: RemovalTarget[] =
      token !== undefined ? [{ token }] : ownToken !== undefined ? [] : [{ end: marker }];
    return removeQueued(targets, mine);
  }
  // The lock of this page's own session knows no marker any more: its own is cleared, so one that stands there is the one
  // another tab set before this lock was asked for (a payment can delay it, passkey-guard.ts), and it stays.
  const seen = own ? undefined : readMarker();
  return enqueue(async () => {
    const device = await loadDevice();
    const { store } = device;
    // The session this removal names, or this page's own, ends whatever the store or the lock below does. The sign-out on
    // wallet-api is sent, not awaited: the HTTP client has no timeout, and a wallet-api that hangs must not hold the
    // queue, which the next restore and the next keep wait for. wallet-api then refuses an entry of it that is still stored.
    const ended = token ?? ownToken;
    if (ended !== undefined) endSession(device, ended);
    // Under the lock of the entry: another tab writes its own before the read or after the removal, and a tab that
    // compares an entry with the marker (dropUnlessNamed) never sees the marker given back below halfway.
    const removed = await withEntryLock(async () => {
      const stored = await readEntry(store).catch(() => undefined);
      const storedToken = stored?.token;
      // Without a token the removal is for the entry of the session this page kept, or else for the one whose marker it
      // read at the request. An entry another tab wrote since is neither and stays.
      const isAskedFor = ownToken !== undefined ? storedToken === ownToken : Object.is(stored?.expiresAt, marker);
      const isOther = token === undefined && !isAskedFor && entryKeptSince(stored?.expiresAt, seen);
      if (!isOther && (token === undefined || storedToken === token)) {
        await store.delete(RELOAD_NAMESPACE, RELOAD_ENTRY);
        await deleteDisplay(store);
        // A marker that was there at the request goes only when it names the removed entry.
        clearAfterQueuedRemoval(Object.is(seen, stored?.expiresAt) ? seen : undefined);
      } else {
        if (cleared && !markerSetSince(seen) && storedToken !== undefined && typeof stored?.expiresAt === 'number') {
          // The marker cleared above belonged to this page's session, but the store still holds another session's entry
          // (this session's write never reached it): that entry gets its marker back, so it is not taken for signed out,
          // unless a newer sign-in set one. It gets its own time of activity back as well, never that of this session: an
          // entry that was idle stays idle (SEC-260), and one whose time is not known counts as idle.
          clearMarker('with');
          setMarker(stored.expiresAt);
          const { end, active } = beforeSignIn;
          if (end === stored.expiresAt && active !== undefined) writeActive(active);
        }
        // Another tab's entry stays, and with it only a display copy of its account.
        await dropDisplayUnlessOf(store, storedToken === undefined ? undefined : stored?.accountId);
      }
      // The session of an entry that stays goes on.
      return isOther ? undefined : storedToken;
    });
    // Without a token the session of the removed entry ends as well.
    if (token === undefined && removed !== undefined && removed !== ended) endSession(device, removed);
  });
}

// Switch walletPasskeyOnOpen: what a removal names. `token`: the entry of that session; `end`: the entry whose reload
// marker this removal saw at that value (a value that is no time in the future names no entry it can tell apart).
interface RemovalTarget {
  token?: string;
  end?: number;
  // The entry whose marker is `end` reached its idle end (SEC-260, removeAt): the one named exception of Invariant A.
  idle?: true;
}

// The entry as a removal reads it; a store that fails throws (the removal is then held for removeAgain).
interface StoredEntry {
  token?: string;
  expiresAt?: unknown;
  accountId?: unknown;
}

async function readEntry(store: KeyValueStore): Promise<StoredEntry | undefined> {
  const value = (await store.get(RELOAD_NAMESPACE, RELOAD_ENTRY)) as Record<string, unknown> | undefined;
  if (value === undefined) return undefined;
  return {
    token: typeof value.token === 'string' ? value.token : undefined,
    expiresAt: value.expiresAt,
    accountId: value.accountId,
  };
}

// Whether the reload marker cannot be read at all (localStorage throws; readMarker then answers 0).
function markerUnreadable(): boolean {
  try {
    window.localStorage.getItem(RELOAD_MARKER);
    return false;
  } catch {
    return true;
  }
}

// Invariant A: another tab keeps an entry now. Read after the store: the marker is a time in the future that this page
// did not set: not `keptEnd` (the marker of the session this page keeps), and not the end of the entry this document's
// reload proves to be this tab's (reloadedEntry, passkey-opening.ts).
function anotherTabKeeps(): boolean {
  const marker = readMarker();
  return marker !== undefined && marker > Date.now() && marker !== keptEnd && marker !== reloadedEntry();
}

// Invariant A, for the entry `stored` a removal read: it may go only when no other tab keeps an entry now, and only when
// it is this page's own (`own`), or the entry a target names (its token, or the end the removal saw). Where the removal
// cannot tell (the marker cannot be read, or the end it saw is no time in the future), an entry it did not identify goes
// only while no tab holds the wallet's Web Lock (`heldHere`: this tab holds it itself, so no other tab does).
async function mayRemove(
  stored: StoredEntry | undefined,
  targets: RemovalTarget[],
  own: string | undefined,
  heldHere: boolean,
): Promise<boolean> {
  if (stored === undefined) return false;
  // The one named exception of Invariant A: an entry that reached its idle end is removed by whichever page sees it
  // (SEC-260), also another tab's: the stored entry's end and the marker read after the store are still the end the
  // timer read, and the entry is still idle. No session ends here (dropEntry), so Invariant B is untouched.
  const reachedIdle = (target: RemovalTarget) =>
    target.idle === true && target.end === stored.expiresAt && Object.is(readMarker(), target.end) && idle(Date.now());
  if (targets.some(reachedIdle)) return true;
  // The session this page keeps now: a sign-in newer than the removal, since a lock unsets `keptToken` before it queues.
  if (stored.token !== undefined && stored.token === keptToken) return false;
  if (anotherTabKeeps()) return false;
  const { token, expiresAt } = stored;
  const named = (target: RemovalTarget) =>
    (target.token !== undefined && target.token === token) || (target.end !== undefined && target.end === expiresAt);
  if ((token !== undefined && token === own) || targets.some(named)) return true;
  // A target names no entry it can tell apart: an end that is no time in the future, or neither token nor end (an
  // entry that is no record).
  const vague = (target: RemovalTarget) =>
    target.end === undefined ? target.token === undefined : !(target.end > Date.now());
  const cannotTell = markerUnreadable() || targets.some(vague);
  return cannotTell && (heldHere || !(await walletHeldByATab()));
}

// The entry this page's sign-in read before it wrote its own (keepOpenPasskey): a lock of that session before its entry
// was written removes it as the entry that sign-in identified, and ends its session later.
let replacing: { token: string; replaced: string | undefined } | undefined;

// Switch walletPasskeyOnOpen: the queued removal of every path that removes the stored entry or ends a session
// (Invariants A and B in the header). It reads the store, then the marker, and removes the entry with its display copy
// only where mayRemove allows it. The session `own` of this page ends at once; every other session it names or removes
// ends later (endLater), and only if no tab keeps it by then. With `endSessions` false (an entry that ended, that
// wallet-api refused or that does not open) it ends nothing. A device part that fails is held for removeAgain.
function removeQueued(
  targets: RemovalTarget[],
  own: string | undefined,
  { heldHere = false, endSessions = true }: { heldHere?: boolean; endSessions?: boolean } = {},
): Promise<void> {
  return enqueue(async () => {
    const named = [...targets];
    if (own !== undefined && replacing?.token === own) {
      if (replacing.replaced !== undefined) named.push({ token: replacing.replaced });
      replacing = undefined;
    }
    let device: ReloadDevice;
    let removed: string | undefined;
    try {
      device = await loadDevice();
      const stored = await readEntry(device.store);
      const seen = readMarker();
      if (await mayRemove(stored, named, own, heldHere)) {
        await device.store.delete(RELOAD_NAMESPACE, RELOAD_ENTRY);
        await deleteDisplay(device.store);
        removed = stored?.token;
        clearAfterRemoval(stored?.expiresAt, seen);
      } else if (!anotherTabKeeps()) {
        // The entry that stays keeps only a display copy of its account.
        await dropDisplayUnlessOf(device.store, stored?.token === undefined ? undefined : stored.accountId);
        // No entry at all: a marker and a time of activity name nothing (unless the marker is of the session this page
        // is still writing, which clearAfterRemoval keeps as an entry kept elsewhere).
        if (stored === undefined) clearAfterRemoval(undefined, seen);
      }
    } catch (error) {
      retryTargets.push(...named, ...(own === undefined ? [] : [{ token: own }]));
      if (endSessions) {
        if (own !== undefined) unended.add(own);
        for (const { token } of named) if (token !== undefined && token !== own) endLater(token);
      }
      throw error;
    }
    if (!endSessions) return;
    if (own !== undefined) endSession(device, own);
    const others = new Set([removed, ...named.map(({ token }) => token)]);
    for (const each of others) if (each !== undefined && each !== own) endLater(each);
  });
}

// After a removal of the switch walletPasskeyOnOpen deleted the entry that ended at `removedEnd`, or found no entry at all
// (`removedEnd` undefined): the device keeps no
// time of the user's last activity for it (SEC-260) and no marker of it. Both go unless a marker in the future names
// another entry that is still kept, another tab's or the one this page keeps; the marker of this document's reload
// proof names the entry the reload left, which is no other tab's. The marker of the session this page keeps stays also
// when it is equal to `removedEnd`: two sessions can end at the same time (a token ends at a whole second), and a removal
// that was queued before the sign-in runs after it set its marker and its time. A lock of that session unsets `keptToken`
// before its removal is queued, so its own marker still goes. `seen` is the marker this removal read right after the
// store, before it removed anything: a marker in the future that was not there yet is the one another tab set while the
// removal ran, and it stays also when it is equal to `removedEnd`.
function clearAfterRemoval(removedEnd: unknown, seen: number | undefined): void {
  const marker = readMarker();
  if (newerSignInWaits()) return;
  const isNamed = Object.is(marker, seen) && (Object.is(marker, removedEnd) || marker === reloadedEntry());
  const keptElsewhere = (marker ?? 0) > Date.now() && !isNamed;
  if (keptElsewhere) return;
  clearMarker('with');
}

// Switch walletPasskeyOnOpen: the removals whose device part failed (the wallet's files could not be loaded, as when the
// installed app is opened offline before its worker kept them, or the store failed), with what each named. Their marker
// is gone already, so until the device part runs again the entry with its live token and its display copy stay in
// IndexedDB and the session stays live on wallet-api; nothing of them opens, because a restore refuses an entry without
// its marker. Held in this page's memory only; the device part runs again when the browser is back online and when a
// session opens on this page, without the shortcut of a missing marker. The sessions this page kept are held in `unended`
// and end at the same triggers; any other session it named ends later (endLater). A page that ends before either leaves
// the session live until it ends on wallet-api (at most RELOAD_MAX_MS after its sign-in), and the entry and its display
// copy in IndexedDB until a later load of the wallet removes them (restoreOpenPasskey removes an entry without its
// marker, keepOpenPasskey replaces it, the wallet entry's sweepDisplay removes the copy), however long that takes:
// without the marker no start of the app and no timer touches them, and a start without a marker loads nothing of the
// wallet. While the switch is off nothing is held, as before.
const retryTargets: RemovalTarget[] = [];

// Runs the failed removals again under the same invariants: never the entry of the session this page keeps, nothing
// while another tab keeps an entry, otherwise only the entry a failed removal named, or, where it cannot tell (an
// unreadable marker, an end that was no time in the future), an entry it did not name only while no tab holds the
// wallet's Web Lock. The session of a removed entry ends later (endLater), unless it is held already.
function removeAgain(): void {
  if (retryTargets.length === 0) return;
  const targets = retryTargets.splice(0);
  void enqueue(async () => {
    try {
      const device = await loadDevice();
      const stored = await readEntry(device.store);
      const seen = readMarker();
      if (stored?.token !== undefined && stored.token === keptToken) return;
      if (!(await mayRemove(stored, targets, undefined, false))) {
        if (stored === undefined && !anotherTabKeeps()) {
          await deleteDisplay(device.store);
          clearAfterRemoval(undefined, seen);
        }
        return;
      }
      await device.store.delete(RELOAD_NAMESPACE, RELOAD_ENTRY);
      await deleteDisplay(device.store);
      clearAfterRemoval(stored?.expiresAt, seen);
      // A token the failed removal named ends later already (removeQueued), one of this page's own is held in `unended`.
      const token = stored?.token;
      if (token !== undefined && !unended.has(token) && !targets.some((target) => target.token === token))
        endLater(token);
    } catch (error) {
      // Still failing: it runs again at the next trigger (only installed while the switch is on).
      retryTargets.push(...targets);
      throw error;
    }
  });
}

// Switch walletPasskeyOnOpen: the sessions whose sign-out wallet-api did not take (no answer within RESTORE_CHECK_MS, a
// network failure, a 5xx, 408 or 429; a refusal means the session is no longer live). The HTTP client has no timeout,
// so while the switch is on each sign-out counts as not taken once RESTORE_CHECK_MS passed without an answer; a late
// answer of that attempt changes nothing. A session that is not this page's own gets here only once its delay passed
// (endLater). The token is held here, in this page's memory only and never on the device, and the sign-out is sent
// again when the browser is back online and when a session opens on this page (its sign-in shows that wallet-api
// answers again), skipped while that token is the stored entry. A page that ends before either leaves the session until
// it ends on wallet-api (at most RELOAD_MAX_MS after its sign-in), with its token nowhere on the device. While the switch
// is off nothing is held and the sign-out is not bounded, as before.
const unended = new Set<string>();

function endSession(device: ReloadDevice, token: string): void {
  const sent = device.logout(token);
  (passkeyOnOpen() ? answerWithin(sent, RESTORE_CHECK_MS) : sent).then(
    () => unended.delete(token),
    (error: unknown) => {
      if (passkeyOnOpen() && !refused(error)) unended.add(token);
      else unended.delete(token);
    },
  );
}

// How long a session that is not this page's own waits before this page ends it: MAX_LOCK_DELAY_MS of passkey-guard.ts,
// the longest a payment of the tab that held that session holds its lock off (a unit test keeps the two equal). Not
// imported from there: passkey-guard.ts loads passkey-lock.ts, which loads this module.
export const REPLACED_SESSION_DELAY_MS = 2 * 60_000;

// Invariant B: ends a session that is not this page's own, REPLACED_SESSION_DELAY_MS later; the token waits in this
// page's memory only. When the delay is over, the store is read again: while that token is the stored entry, a tab keeps
// it (it holds the wallet), and nothing is sent. A tab that still holds that session ends it itself at its lock, which
// waits for its payment; the late sign-out then gets a refusal, which changes nothing. A device part that fails holds
// the token in `unended`. A page that is closed before the delay ends sends nothing: that session stays live on
// wallet-api until it ends there (at most RELOAD_MAX_MS after its sign-in), with its token nowhere on the device any more.
function endLater(token: string): void {
  setTimeout(() => {
    void enqueue(async () => {
      let device: ReloadDevice;
      let stored: StoredEntry | undefined;
      try {
        device = await loadDevice();
        stored = await readEntry(device.store);
      } catch {
        unended.add(token);
        return;
      }
      if (stored?.token !== token) endSession(device, token);
    });
  }, REPLACED_SESSION_DELAY_MS);
}

// Runs the failed removals again (removeAgain) and sends the sign-outs again that wallet-api did not take; never that of
// the session open on this page, nor of a token that is the stored entry now. At `online` and when a session opens on
// this page, while the switch is on.
function endUnendedSessions(): void {
  removeAgain();
  const open = getOpenPasskey()?.token;
  const tokens = [...unended].filter((token) => token !== open);
  if (tokens.length === 0) return;
  void enqueue(async () => {
    const device = await loadDevice();
    const stored = await readEntry(device.store);
    for (const token of tokens) if (token !== stored?.token) endSession(device, token);
  });
}

// Removes the display copy unless it belongs to `accountId`, the account of a reload entry that stays.
async function dropDisplayUnlessOf(store: KeyValueStore, accountId: unknown): Promise<void> {
  const display = await store.get(DISPLAY_NAMESPACE, DISPLAY_ENTRY).catch(() => undefined);
  if (accountId === undefined || !isWalletDisplay(display) || display.accountId !== accountId) {
    await deleteDisplay(store);
  }
}

// Removes the stored entry and its display copy while the marker of a newer sign-in stands, here or in another tab. Such a
// sign-in sets its marker before it writes its entry over the stored one: once the marker names the stored entry, that is
// its own and stays, with only a display copy of its account; any other goes, and the sign-in writes after this removal.
// The entry `target` names goes in any case: when that sign-in was locked before it wrote, the marker names the entry
// before it again (forget), and an entry wallet-api refused, one that ended or an idle one must not stay with it
// (SEC-260). The caller holds the lock of the entry (withEntryLock).
async function dropUnlessNamed(store: KeyValueStore, target?: RemovalTarget): Promise<void> {
  const stored = await readEntry(store).catch(() => undefined);
  const isTarget =
    target !== undefined &&
    (target.token !== undefined ? stored?.token === target.token : Object.is(stored?.expiresAt, target.end));
  if (stored !== undefined && !isTarget && Object.is(stored.expiresAt, readMarker())) {
    await dropDisplayUnlessOf(store, stored.accountId);
    return;
  }
  await store.delete(RELOAD_NAMESPACE, RELOAD_ENTRY);
  await deleteDisplay(store);
}

// Removes the entry without ending a session: it ended already, wallet-api refused it, or it never opened. Switch
// walletPasskeyOnOpen: only the entry `target` names, under Invariant A (removeQueued); `heldHere`: this tab holds the
// wallet's Web Lock (a restore). Switch off: `end` is the marker of the entry to remove; undefined: it has none.
function dropEntry(target: RemovalTarget, end: number | undefined, heldHere = false): Promise<void> {
  removals += 1;
  // This page can sign in anew while a restore reads the store or waits for wallet-api: the new session stays this
  // page's own, so its lock still finds its entry.
  const isOfOtherSession = keptToken !== undefined && target.idle === undefined && target.token !== keptToken;
  if (!isOfOtherSession) {
    keptToken = undefined;
    keptEnd = undefined;
  }
  dropWalletDisplay();
  if (passkeyOnOpen()) return removeQueued([target], undefined, { heldHere, endSessions: false });
  return enqueue(async () => {
    const { store } = await loadDevice();
    if (markerSetSince(end)) {
      await withEntryLock(() => dropUnlessNamed(store, target));
    } else {
      // Not read before: a sign-in that sets its marker from here on writes its entry after this removal.
      await store.delete(RELOAD_NAMESPACE, RELOAD_ENTRY);
      await deleteDisplay(store);
    }
    // The marker and the time of activity of a newer sign-in stay; a marker given back to the removed entry goes.
    clearAfterQueuedRemoval(end);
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

// Removes the display copy of `session`, in this tab's memory and beside its reload entry, where a sync found that the
// wallet shows nothing a copy holds: wallet-api offers no network of Mainnet, or only the other mode's (`networks` of
// GET /v1/wallet/config). An offline view opened later then shows no copy of an earlier state of networks that are no
// longer offered.
export function forgetWalletDisplay(session: OpenPasskey): Promise<void> {
  dropWalletDisplay();
  if (!FeatureFlags.walletReload || !FeatureFlags.walletOfflineView) return queue;
  if (session.token !== keptToken) return queue;
  return enqueue(async () => {
    const { store } = await loadDevice();
    await deleteDisplay(store);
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
    // Only the copy of the entry the marker names, as in restoreOpenPasskey.
    if (entry.expiresAt !== end) return undefined;
    // Invariant C: only the copy of the entry this tab's reload proves to be its own (its end, the marker, the tab mark).
    if (passkeyOnOpen() && entry.expiresAt !== reloadedEntry()) return undefined;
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
  if (readMarker() === end) clearMarker();
  // The entry of this tab's reload, which this page holds: its session counts as this page's own.
  return forget(token, true);
}

// restoreOpenPasskey after wallet-api answered for the entry: its reload secret refused, or one that does not open it.
// The restore runs after this tab claimed the wallet's Web Lock, and with the switch walletPasskeyOnOpen on it got here
// only for the entry of this tab's reload (Invariant C), so no other tab holds that session: it counts as this page's
// own and ends at once, like the entry of the offline view (forgetRestoredEntry), not after the delay of Invariant B,
// which would leave a session wallet-api refused live until it ends there when the page closes first (SEC-260).
function forgetRestored(token: string): Promise<void> {
  return forget(token, true);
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
// switch `walletReload` is off nothing is restored. While the switch `walletPasskeyOnOpen` is on, only the reload of the
// tab that held this entry opens it; any other load (an opening) removes it and ends its session, and asks for the
// passkey: the restore runs after this tab claimed the wallet, so no other tab holds it.
export async function restoreOpenPasskey(): Promise<OpenPasskey | undefined> {
  if (!FeatureFlags.walletReload) return undefined;
  restoreUnreachable = false;
  await queue;
  if (passkeyOnOpen()) {
    const end = readMarker();
    if (end !== undefined && end !== reloadedEntry()) {
      // As at the start (forgetAtOpening): only the entry whose marker this restore saw. The restore holds the wallet's
      // Web Lock (it claimed the tab first), so no other tab holds it.
      await forgetEntryAt(end, true);
      return undefined;
    }
  }
  const started = removals;
  const marker = readMarker();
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
    const read = value as { token?: unknown; expiresAt?: unknown } | null;
    await dropEntry(
      {
        token: typeof read?.token === 'string' ? read.token : undefined,
        end: typeof read?.expiresAt === 'number' ? read.expiresAt : undefined,
      },
      // The end of a malformed entry says nothing about its marker: it is the one that stood there before the store was
      // read, and one set since is that of a newer sign-in.
      isRecord(value) ? value.expiresAt : marker,
      true,
    );
    return undefined;
  }
  // An entry without its marker was signed out on a page that ended before the queued removal ran (a reload right after
  // "Use another passkey"): it is removed and its session ended, never opened.
  const named = readMarker();
  if (named === undefined) {
    await forgetOpenPasskey(value.token);
    return undefined;
  }
  // An entry idle for RELOAD_IDLE_MS (SEC-260): removed and its session ended, never opened, before wallet-api is asked.
  if (idle(Date.now())) {
    await forgetOpenPasskey(value.token);
    return undefined;
  }
  // Switch walletPasskeyOnOpen off: the marker and the time of activity belong to the entry whose end the marker names. An
  // entry with another end is an earlier one and is never opened: its own time is not known, and it can be idle
  // (SEC-260). While the marker is in the future a newer sign-in may still write over it, so it is left alone;
  // otherwise it goes like an entry without its marker.
  if (!passkeyOnOpen() && named !== value.expiresAt) {
    if (!(named > Date.now())) await forgetOpenPasskey(value.token);
    return undefined;
  }
  // Invariant C: a reload opens only the entry this tab wrote, the one whose end the marker and the tab mark name (the
  // marker was compared above). A stored entry with another end (one this page's keep left in the store, another tab's)
  // is an opening: removed under Invariants A and B, and its marker goes; the sign-in shows.
  if (passkeyOnOpen() && value.expiresAt !== reloadedEntry()) {
    if (Object.is(readMarker(), reloadedEntry())) clearMarker();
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
    if (refused(error)) await dropEntry({ token: session.token }, value.expiresAt, true);
    else restoreUnreachable = unreachableError(error);
    return undefined;
  }
  if (removals !== started) return undefined;
  // A restore is no activity (a browser restores tabs by itself): the entry keeps the time of the user's last activity.
  if (value.password) {
    holdSession(session.token);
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
    // limit, or the switch is off. The token may still be valid for other routes, so the session is ended as well, at
    // once (forgetRestored).
    if (refused(error)) await forgetRestored(session.token);
    else restoreUnreachable = unreachableError(error);
    return undefined;
  }
  if (removals !== started) return undefined;
  let keys: KeyRing;
  try {
    keys = client.keysFromWords(await unseal(value.seed as SealedWords, inner));
  } catch {
    // Another secret than the one of the entry (wallet-api made a new one), or a damaged entry: it goes with its session,
    // at once (forgetRestored).
    await forgetRestored(session.token);
    return undefined;
  }
  if (removals !== started) {
    keys.wipe();
    return undefined;
  }
  holdSession(session.token);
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

// The start of the app with a reload marker that ends at `end`: an entry that ended goes, one that is still valid is
// removed when it ends, and a display copy without a valid entry goes.
function followEnd(end: number): void {
  if (!(end > Date.now())) void dropEntry({ end }, end);
  // An entry that is idle already (SEC-260) has its idle end now: the timer fires at once and, its marker still
  // valid, removes the entry without ending its session (see removeAt).
  else removeAt(Math.min(end, idleEnd(Date.now())));
  void sweepDisplay();
}

// The start of the app at an opening (switch walletPasskeyOnOpen) with a reload marker that ends at `end`: the entry goes
// with its display copy and its session ends, so nothing of the wallet that was closed opens without the passkey. While
// a tab of this browser holds the wallet (its Web Lock), the entry is that tab's: it stays and is followed as at any
// other start, and it opens nothing in this tab (restoreOpenPasskey). A session this page opened meanwhile stays.
// The browser may still report the Web Lock of a document that was just closed as held for a moment: the lock is asked
// for again LOCK_RECHECKS times, LOCK_RECHECK_MS apart, before the entry is left to a tab, so a lock that lingers does not
// leave the entry and its live session until the next opening. A marker that changed meanwhile (a sign-in or a lock in a
// tab, also in this one) ends the wait and leaves the store alone: that tab decides about its own entry. Bounded: a tab
// that really holds the wallet keeps its lock, and the entry stays for it as before.
export const LOCK_RECHECKS = 3;
export const LOCK_RECHECK_MS = 50;

async function forgetAtOpening(end: number): Promise<void> {
  for (let check = 0; await walletHeldByATab(); check += 1) {
    if (check >= LOCK_RECHECKS) {
      // A tab holds the wallet: its entry stays and is followed to its end (Invariant A: an end that is no time in the
      // future names no entry, and while a tab holds the lock nothing is removed for it).
      if (end > Date.now()) removeAt(Math.min(end, idleEnd(Date.now())));
      void sweepDisplay();
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, LOCK_RECHECK_MS));
    // Object.is: a marker that is no number (NaN) is the same marker when read again.
    if (!Object.is(readMarker(), end)) return;
  }
  if (keptToken === undefined) await forgetEntryAt(end);
}

// Switch walletPasskeyOnOpen: removes the kept entry that ends at `end` (the one whose marker an opening saw) and ends its
// session, and nothing else. Its marker goes at once while it is still `end`, so a restore opens that entry no more, also
// when the queued step never runs. The queued step reads the store after loading the device part (which can take a
// while) and then the marker: when a marker is set again (another tab signed in meanwhile), that sign-in replaced the
// entry and ends its session later (keepOpenPasskey), so the store is left alone; otherwise only an entry whose end is
// `end` is removed, with its display copy (Invariant A, removeQueued), and its session ends REPLACED_SESSION_DELAY_MS
// later unless a tab keeps it by then (Invariant B). A marker that is no time in the future (an unreadable localStorage
// reads 0, a value that is no number NaN, or an end that passed) names no entry: then the stored entry goes whatever its
// end only while no tab holds the wallet's Web Lock (`heldHere`: this tab holds it, so no other tab does). The session
// this page kept for that entry (a restored session) is its own and ends at once. A device part that fails is run again
// later (removeAgain), as for forgetOpenPasskey.
function forgetEntryAt(end: number, heldHere = false): Promise<void> {
  removals += 1;
  const ownToken = keptEnd === end ? keptToken : undefined;
  if (ownToken !== undefined) {
    keptToken = undefined;
    keptEnd = undefined;
    clearTimeout(endTimer);
  }
  if (Object.is(readMarker(), end)) clearMarker();
  return removeQueued([{ end }], ownToken, { heldHere });
}

// Switch walletPasskeyOnOpen: the restore of this document's reload ended and the page holds nothing of the entry (no
// open wallet, no password step, no offline view): the cases where wallet-api did not answer or answered 5xx, 408 or 429
// and no display copy shows, Close or unmount while the restore ran, or the switch walletOfflineView off. The reload proof
// is spent, so any later restore of this document (the screen mounted again after an in-app navigation, the sign-in
// opened again) is an opening and asks for the passkey. With `ran` (the restore asked for the entry; not when another
// tab held the wallet, whose entry it is) the entry of this reload goes now with its session, as at an opening. Called
// only while the switch is on (connect-passkey.tsx); while it is off a later restore in the same document opens the
// entry as before.
export function endReloadOfDocument(ran: boolean): Promise<void> {
  const reloaded = reloadedEntry();
  forgetReloadedEntry();
  // forgetEntryAt leaves an entry kept since (another marker) alone.
  if (!ran || reloaded === undefined) return queue;
  return forgetEntryAt(reloaded);
}

// At `pagehide` (switch walletPasskeyOnOpen), for the next load of this tab. A tab that holds the kept entry (the session
// this page kept or restored, also in its password step, or the offline view of that entry) writes its mark, so that
// its reload opens that entry again (passkey-opening.ts); any other tab removes it. A page that goes into the
// back/forward cache comes back as an opening: its mark goes, this document no longer counts as a reload, and the
// entry this page kept goes with its session (passkey-guard.ts locks the open wallet and the offline view).
// A restore of this document that is still running (it waits for wallet-api, up to 2 × RESTORE_CHECK_MS) has passed its
// opening check already and has not set `keptToken` yet: the entry of this document's reload goes as well, and its
// session ends only REPLACED_SESSION_DELAY_MS later once the page runs again (Invariant B; a page the browser evicts from
// the cache sends nothing), and a removal is counted in every case, so that restore opens nothing when the page comes back from the cache
// (connect-passkey.tsx gives its tab claim back and shows neither the wallet nor the offline view).
function markOnPageHide(event: PageTransitionEvent): void {
  if (event.persisted) {
    const reloaded = reloadedEntry();
    clearOpenTabMark();
    forgetReloadedEntry();
    if (keptToken !== undefined) void forgetOpenPasskey(keptToken);
    else if (reloaded !== undefined && readMarker() === reloaded) void forgetEntryAt(reloaded);
    else removals += 1;
    return;
  }
  const end = keptToken !== undefined ? keptEnd : getWalletDisplay()?.end;
  if (end !== undefined && readMarker() === end) markOpenTab(end);
  else clearOpenTabMark();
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
      lockedOwnSession = false;
      unsubscribe = undefined;
    };
    return unsubscribe;
  }
  // Switch walletPasskeyOnOpen: the mark of this tab is taken now, before anything else could write it.
  const onOpen = passkeyOnOpen();
  const stop = subscribeOpenPasskey(() => {
    // Before the entry is kept: a sign-in signals, a restored session (the kept token already) does not.
    noteOpened();
    const open = getOpenPasskey();
    if (!open) {
      if (keptToken !== undefined) void forgetOpenPasskey(keptToken);
      return;
    }
    if (onOpen) endUnendedSessions();
    if (open.token === keptToken || (!open.keys && !open.password)) return;
    void keepOpenPasskey(open);
  });
  const end = readMarker();
  const opening = onOpen && end !== reloadedEntry();
  if (end !== undefined) {
    if (opening) void forgetAtOpening(end);
    else followEnd(end);
  }
  window.addEventListener('storage', followOtherTabs);
  if (onOpen) {
    window.addEventListener('pagehide', markOnPageHide);
    window.addEventListener('online', endUnendedSessions);
  }
  unsubscribe = () => {
    stop();
    unlisten();
    window.removeEventListener('storage', followOtherTabs);
    window.removeEventListener('pagehide', markOnPageHide);
    window.removeEventListener('online', endUnendedSessions);
    clearTimeout(endTimer);
    lockedOwnSession = false;
    unsubscribe = undefined;
  };
  return unsubscribe;
}

installReloadPersistence();
