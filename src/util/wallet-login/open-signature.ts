import { storageGetJson, storageRemove, storageSetJson } from '../safe-storage';
import { InjectedWallet } from './injected-wallets';
import { newAttemptId } from './wallet-login-attempt';

// A signature request stays open in the wallet's own window when the page is reloaded, but the reloaded page knows
// nothing of it, and a wallet queues a second signature request next to it instead of refusing it (#2225, test 6B). So
// the browser wallet screen notes in this tab, per wallet, while a signature request of this page load is open. After
// a reload the screen asks the visitor to close that request before it sends a new one to the same wallet.
//
// A note holds the random id of the page load and the time, under the wallet's reverse DNS id (or its family): no
// address, no message, no signature. The notes live in sessionStorage, the one store that outlives a reload of this tab
// and nothing else; a note goes once its request is answered, once the visitor decided to go on, or after
// OPEN_SIGNATURE_MAX_AGE.

const KEY = 'dfx.walletLogin.openSignatures';

// After this long a note no longer counts: a request that old was most likely closed in the wallet meanwhile.
export const OPEN_SIGNATURE_MAX_AGE = 10 * 60_000;

// The id of this page load. A note of this load is the request the screen itself still waits for (a retry after a
// timeout already says to confirm or reject it); only a note of an earlier load is unknown to the page.
const PAGE_LOAD = newAttemptId();

interface OpenSignature {
  load: string;
  at: number;
}

type WalletIdentity = Pick<InjectedWallet, 'rdns' | 'family'>;

function identity(wallet: WalletIdentity): string {
  return wallet.rdns ?? wallet.family;
}

function isNote(value: unknown): value is OpenSignature {
  const note = value as Partial<OpenSignature> | null;
  return typeof note?.load === 'string' && typeof note.at === 'number' && Number.isFinite(note.at);
}

// The notes that are still due, by wallet; anything else in the store is dropped.
function readAll(now: number): Record<string, OpenSignature> {
  const stored = storageGetJson<unknown>('sessionStorage', KEY);
  const notes: Record<string, OpenSignature> = {};
  if (typeof stored !== 'object' || stored === null || Array.isArray(stored)) return notes;

  for (const [wallet, note] of Object.entries(stored)) {
    if (isNote(note) && now - note.at < OPEN_SIGNATURE_MAX_AGE) notes[wallet] = { load: note.load, at: note.at };
  }
  return notes;
}

function writeAll(notes: Record<string, OpenSignature>): void {
  if (Object.keys(notes).length) storageSetJson('sessionStorage', KEY, notes);
  else storageRemove('sessionStorage', KEY);
}

/**
 * Notes that a signature request goes to `wallet` now, and returns the function that notes its answer: it removes this
 * note, never a newer one.
 */
export function noteOpenSignature(wallet: WalletIdentity, now = Date.now(), load = PAGE_LOAD): () => void {
  const name = identity(wallet);
  const note: OpenSignature = { load, at: now };
  writeAll({ ...readAll(now), [name]: note });

  return () => {
    const notes = readAll(Date.now());
    const current = notes[name];
    if (current?.load !== note.load || current.at !== note.at) return;
    delete notes[name];
    writeAll(notes);
  };
}

/** Whether `wallet` may still hold a signature request that an earlier load of this page sent and never saw answered. */
export function hasStaleSignature(wallet: WalletIdentity, now = Date.now(), load = PAGE_LOAD): boolean {
  const note = readAll(now)[identity(wallet)];
  return !!note && note.load !== load && now >= note.at;
}

/** Forgets the note of `wallet`: the visitor closed its request or chose to go on. */
export function forgetOpenSignature(wallet: WalletIdentity, now = Date.now()): void {
  const notes = readAll(now);
  delete notes[identity(wallet)];
  writeAll(notes);
}
