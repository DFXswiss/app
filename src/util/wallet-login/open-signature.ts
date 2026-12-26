import { storageGetJson, storageRemove, storageSetJson } from '../safe-storage';
import { InjectedWallet, WalletFamily } from './injected-wallets';
import { newAttemptId } from './wallet-login-attempt';

// A signature request stays open in the wallet's own window when the page is reloaded, but the reloaded page knows
// nothing of it, and a wallet queues a second signature request next to it instead of refusing it (#2225, test 6B). The
// same holds in this page load for a request the screen stopped waiting for (a cancel, a change of wallet, a closed
// screen). So the browser wallet screen notes in this tab, per wallet, while a signature request is open, and asks the
// visitor to close it before it sends a new one to the same wallet.
//
// A note holds the random id of the page load, the time and the wallet's family, under the wallet's reverse DNS id (or
// its family): no address, no message, no signature. The notes live in sessionStorage, the one store that outlives a
// reload of this tab and nothing else; a note goes once its request is answered, once the visitor decided to go on for
// that wallet, or after OPEN_SIGNATURE_MAX_AGE.

const KEY = 'dfx.walletLogin.openSignatures';

// After this long a note no longer counts: a request that old was most likely closed in the wallet meanwhile.
export const OPEN_SIGNATURE_MAX_AGE = 10 * 60_000;

// The id of this page load: tells a request of this load from one of a load before a reload.
const PAGE_LOAD = newAttemptId();

interface OpenSignature {
  load: string;
  at: number;
  family: string;
}

// The notes the visitor decided on in this page load, also when the store refused to remove them: a decision is never
// asked again, and a newer request to the same wallet is a new note.
const forgotten = new Set<string>();
// The notes that may belong to another wallet as well, decided on for one wallet only: by note and that wallet.
const decidedFor = new Set<string>();

function fingerprint(name: string, note: OpenSignature): string {
  return JSON.stringify([name, note.load, note.at]);
}

function decision(name: string, note: OpenSignature, wallet: WalletIdentity): string {
  return JSON.stringify([name, note.load, note.at, identity(wallet)]);
}

/** Where an open signature request of a wallet comes from: a load of the page before a reload, or this load. */
export type OpenSignatureOrigin = 'reload' | 'this-load';

type WalletIdentity = Pick<InjectedWallet, 'rdns' | 'family'>;

function identity(wallet: WalletIdentity): string {
  return wallet.rdns ?? wallet.family;
}

/**
 * Whether the note under `name` may belong to `wallet`. The same name always does. A wallet can also be found once by
 * its EIP-6963 announcement (named by its rdns) and, after a reload whose announcement came late, the legacy way
 * (named by its family), or the other way round: such a note belongs to it when it names the same known family. Two
 * different rdns are two wallets, and a wallet of no known family matches only its own name. Unlike the wallet list,
 * which never merges two entries on `isMetaMask` alone, this errs on the side of asking: a wrong match only asks the
 * visitor once more, a missed one sends a second signature request.
 */
function belongsTo(name: string, note: OpenSignature, wallet: WalletIdentity): boolean {
  if (name === identity(wallet)) return true;
  if (note.family !== wallet.family || wallet.family === WalletFamily.OTHER) return false;

  const noteHasRdns = name !== note.family;
  return noteHasRdns !== !!wallet.rdns;
}

/**
 * Whether the note under `name` is surely `wallet`'s own: its own name, or the other form of a family the wallet list
 * itself merges (injected-wallets.ts). A legacy provider that only sets `isMetaMask` may be another wallet next to the
 * announced MetaMask, so a decision for one of them never removes the other one's note.
 */
function isOwn(name: string, note: OpenSignature, wallet: WalletIdentity): boolean {
  if (name === identity(wallet)) return true;
  return wallet.family !== WalletFamily.METAMASK && belongsTo(name, note, wallet);
}

function isNote(value: unknown): value is OpenSignature {
  const note = value as Partial<OpenSignature> | null;
  return (
    typeof note?.load === 'string' &&
    typeof note.at === 'number' &&
    Number.isFinite(note.at) &&
    typeof note.family === 'string'
  );
}

// The notes that are still due, by wallet; anything else in the store is dropped.
function readAll(now: number): Record<string, OpenSignature> {
  const stored = storageGetJson<unknown>('sessionStorage', KEY);
  const notes: Record<string, OpenSignature> = {};
  if (typeof stored !== 'object' || stored === null || Array.isArray(stored)) return notes;

  for (const [wallet, note] of Object.entries(stored)) {
    if (!isNote(note) || now - note.at >= OPEN_SIGNATURE_MAX_AGE) continue;
    const due = { load: note.load, at: note.at, family: note.family };
    if (!forgotten.has(fingerprint(wallet, due))) notes[wallet] = due;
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
  const note: OpenSignature = { load, at: now, family: wallet.family };
  writeAll({ ...readAll(now), [name]: note });

  return () => {
    const notes = readAll(Date.now());
    const current = notes[name];
    if (current?.load !== note.load || current.at !== note.at) return;
    delete notes[name];
    writeAll(notes);
  };
}

/**
 * Whether `wallet` may still hold a signature request that was never seen answered, and where it comes from: a load of
 * the page before a reload (which wins when there are both), or this load.
 */
export function openSignatureOf(
  wallet: WalletIdentity,
  now = Date.now(),
  load = PAGE_LOAD,
): OpenSignatureOrigin | undefined {
  const notes = Object.entries(readAll(now)).filter(
    ([name, note]) => now >= note.at && belongsTo(name, note, wallet) && !decidedFor.has(decision(name, note, wallet)),
  );
  if (notes.some(([, note]) => note.load !== load)) return 'reload';
  return notes.length ? 'this-load' : undefined;
}

/**
 * Forgets the notes of `wallet`, and only of it: the visitor closed its request or chose to go on with it. A note that
 * may belong to another wallet as well stays for that wallet and no longer counts for this one.
 */
export function forgetOpenSignature(wallet: WalletIdentity, now = Date.now()): void {
  const notes = readAll(now);
  for (const [name, note] of Object.entries(notes)) {
    if (!belongsTo(name, note, wallet)) continue;
    if (isOwn(name, note, wallet)) {
      forgotten.add(fingerprint(name, note));
      delete notes[name];
    } else {
      decidedFor.add(decision(name, note, wallet));
    }
  }
  writeAll(notes);
}
