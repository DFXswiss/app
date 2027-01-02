import type { WalletBitcoinOutgoing } from '@dfx.swiss/core';
import type { ImportedWallets, KeyRing, PasswordWallet } from '@dfx.swiss/wallet';
import type { PasskeyBitcoinNetwork } from './passkey-bitcoin';
import { dropKnownWalletCurrency } from './passkey-price';
import { forgetTransactionConfirmationState } from './passkey-transaction-gate';
import type { WalletManagement } from './passkey-wallet-management';

// The open passkey lives in this tab's memory. It is not written to localStorage, sessionStorage or a cookie; keys,
// the further wallets and any in-flight payment disappear when the tab closes. Only passkey-reload.ts keeps a copy for
// the next load of this browser, in the wallet's IndexedDB store, for at most 12 hours: the session token and, for a
// PRF wallet, its words encrypted (see "Reload of the DFX Web Wallet" in CONTRIBUTING.md); /wallet restores it on mount.
export interface OpenPasskey {
  // wallet-api session token. It is never the DFX customer session; that one lives in the SDK session.
  token: string;
  // Base64url id of the passkey that opened the session, when wallet-api names it. wallet-api's
  // register/finish and authenticate/finish do not, so it is usually undefined.
  credentialId?: string;
  // wallet-api account of the session; the password wallet binds its ciphertext to it.
  accountId?: string;
  keys?: KeyRing;
  // The password wallet of an account whose passkey has no PRF (wallet-api seedProtection "password"). It holds the
  // unlocked data key only as a non-extractable CryptoKey in memory; lockOpenPasskey() drops it.
  password?: PasswordWallet;
  bitcoinNetwork: PasskeyBitcoinNetwork;
  // BIP-84 receive index wallet-api answered last (its receive scan), checked on this device.
  receiveIndex?: number;
  // wallet-api says every receive address it may scan is used, so the shown receive address is a reused one.
  receiveAddressReused?: boolean;
  // Imported seeds of this account (M-03 part B). Holds the slot key (the passkey's second PRF output, or the password
  // key of a password account) and opened key rings in memory only; a lock or sign-out wipes it. Without the second PRF
  // output of the passkey it is there but not `available`; a restored session, and a password session opened from the
  // device, have none until the factor is given again.
  imports?: ImportedWallets;
  // Base64url id of the passkey whose slot key `imports` holds; the revoke warning names the imports only it opens.
  slotCredentialId?: string;
  // Further wallets of the account (switch walletManagement), for a PRF and a password session alike. Holds the slot key
  // of the passkey or of the password in memory only; a lock or a sign-out wipes it, and a password change replaces it
  // with further wallets under the key of the new password. Absent while the switch is off.
  wallets?: WalletManagement;
  // The further wallets of a password session hold no password key: the session was opened with the key this device
  // kept (also when its password was changed since, which keeps no key in such a session). They add watch-only wallets;
  // names of keys and recovery words and adding one wait until the password is entered (the wallets sheet asks for it
  // and replaces `wallets`).
  walletsWithoutKey?: boolean;
  // An account of an e-mail address and a password, without a passkey (wallet-api feature emailPasswordLogin): it is a password
  // account, so `password` holds its wallet once it is open. `address` is the e-mail address typed into this tab, in
  // memory only; a session a reload reopened has none (the device keeps no address), wallet-api names it an e-mail account
  // by listing no passkey.
  email?: { address?: string };
}

export function sameSession(a: OpenPasskey | undefined, b: OpenPasskey): boolean {
  return Boolean(a && a.token === b.token && a.credentialId === b.credentialId);
}

declare global {
  interface Window {
    __dfxSetOpenPasskey?: (next: OpenPasskey | undefined) => void;
    __dfxGetOpenPasskey?: () => OpenPasskey | undefined;
    __dfxReserveDeskSend?: (session: OpenPasskey, operation: Promise<unknown>, progress: unknown) => boolean;
  }
}

let current: OpenPasskey | undefined;
const listeners = new Set<() => void>();

// Imported seeds that a password change replaced while a payment of theirs was still being sent (attachImports in
// passkey-imports-sheet.tsx): they stay with the imports that replaced them, so the lock, the sign-out and a dropped
// session wipe both at once, through wipeImports.
interface Wipeable {
  wipe(): void;
}
const replacedImports = new WeakMap<object, Set<Wipeable>>();

// Keeps `previous` with `next` until the returned release runs; the release wipes it (once its payment settled).
export function keepReplacedImports(next: object, previous: Wipeable): () => void {
  let replaced = replacedImports.get(next);
  if (!replaced) {
    replaced = new Set();
    replacedImports.set(next, replaced);
  }
  const own = replaced;
  own.add(previous);
  return () => {
    if (own.delete(previous)) wipeImports(previous);
  };
}

// Wipes imported seeds with every set they replaced that is still held.
export function wipeImports(imports: Wipeable | undefined): void {
  if (!imports) return;
  imports.wipe();
  const replaced = replacedImports.get(imports);
  if (!replaced) return;
  replacedImports.delete(imports);
  for (const previous of replaced) wipeImports(previous);
  replaced.clear();
}

export function getOpenPasskey(): OpenPasskey | undefined {
  return current;
}

export function setOpenPasskey(next: OpenPasskey | undefined): void {
  const previous = current;
  current = next;
  // The state of wallet-api's transactionPasskeyConfirmation the tab kept for a session ends with it (sign-out, lock,
  // another sign-in): a later session with a reused token reads the config again, and the kept states do not grow.
  // So does the display currency known for it.
  if (previous && previous.token !== next?.token) {
    forgetTransactionConfirmationState(previous.token);
    dropKnownWalletCurrency();
  }
  // A finished outcome belongs to the session that produced it. An in-flight send keeps its lock
  // until that send releases it, so a new login cannot paint or replace the payment.
  const dropOutcome = Boolean(deskSend?.kind === 'desk' && !deskSend.operation && !sameSession(next, deskSend.session));
  if (dropOutcome) deskSend = undefined;
  // What the tab knows of the swap payments of a session ends with it as well: a later session asks wallet-api again.
  if (knownSwaps && !sameSession(next, knownSwaps.session)) knownSwaps = undefined;
  // So does the signed payment of a swap it kept: a later session, also one with the same token and passkey, finds its
  // payment again in wallet-api's list (restoreBitcoinSwap) and never submits what a session before it signed.
  if (keptSwap && !sameSession(next, keptSwap.session)) keptSwap = undefined;
  // The outcome a sale put aside belongs to its session as well.
  if (behindSale && !sameSession(next, behindSale.session)) behindSale = undefined;
  // So do the rows of the payments it submitted.
  if (previous && !sameSession(next, previous)) submittedRows.clear();
  listeners.forEach((listener) => listener());
  if (dropOutcome) publishDeskSend();
}

// Applies a change only while the same session is still open, so a late answer never lands on a newer login. Answers
// whether it was applied, so a caller can drop what it brought (a key) when it was not.
export function updateOpenPasskey(
  session: OpenPasskey,
  patch: Partial<
    Pick<OpenPasskey, 'receiveIndex' | 'receiveAddressReused' | 'imports' | 'wallets' | 'walletsWithoutKey'>
  >,
): boolean {
  if (!current || !sameSession(current, session)) return false;
  setOpenPasskey({ ...current, ...patch });
  return true;
}

export function subscribeOpenPasskey(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

// The sessions wallet-api must still answer for after the wallet closed: a payment on an EVM network whose outcome is
// unknown is asked for with the session's token (passkey-evm-payment.ts). The sign-out of the session on wallet-api
// (wallet-client.ts) waits for `until`, which always ends; the wallet of this tab closes at once.
const heldEnds = new Map<string, Promise<void>>();

export function holdSessionEnd(token: string, until: Promise<void>): void {
  const held = until.finally(() => {
    if (heldEnds.get(token) === held) heldEnds.delete(token);
  });
  heldEnds.set(token, held);
}

/** Runs `end`, the sign-out of the session of `token` on wallet-api: at once, or when nothing holds it any more. */
export function whenSessionMayEnd<T>(token: string, end: () => Promise<T>): Promise<T> {
  const held = heldEnds.get(token);
  return held ? held.then(end) : end();
}

// One payment for this tab, beside the open passkey. Not written to web storage.
// `operation` is the lock, taken only after the user confirms and only while that session is still open.
// A desk payment keeps its accepted outcome so the desk can show it again after a remount. A DFX sell
// payment keeps no desk progress and disappears when it settles; the desk outcome it found in the slot comes back then
// (`behindSale`), so a signed payment that may have been sent keeps its Try again.
export interface DeskSendRecord {
  kind: 'desk';
  session: OpenPasskey;
  operation?: Promise<unknown>;
  progress?: unknown;
}

export interface SellPaymentRecord {
  kind: 'sell';
  session: OpenPasskey;
  operation: Promise<unknown>;
  progress?: never;
}

// A payment on an EVM network (passkey-evm-payment.ts, which keeps its outcome): it holds the same slot, so no Bitcoin
// payment, lock, revoke or sign-in overlaps its submission.
export interface EvmPaymentRecord {
  kind: 'evm';
  session: OpenPasskey;
  operation: Promise<unknown>;
  progress?: never;
}

export type PasskeyPaymentRecord = DeskSendRecord | SellPaymentRecord | EvmPaymentRecord;

let deskSend: PasskeyPaymentRecord | undefined;
// The finished desk outcome a running sale put aside.
let behindSale: DeskSendRecord | undefined;
// A revoke uses this instead of the desk busy ref: that ref also covers a bank sign-in, which may still
// overlap a confirmation. This flag stays set across a desk unmount until the revoke finishes.
let deskRevocation = false;
const deskSendListeners = new Set<() => void>();

function publishDeskSend(): void {
  deskSendListeners.forEach((listener) => listener());
}

export function subscribeDeskSend(listener: () => void): () => void {
  deskSendListeners.add(listener);
  return () => {
    deskSendListeners.delete(listener);
  };
}

export function getDeskSend(): PasskeyPaymentRecord | undefined {
  return deskSend;
}

function reservePayment(record: PasskeyPaymentRecord): boolean {
  const { session } = record;
  if (deskRevocation || !sameSession(current, session) || deskSend?.operation) return false;
  // Without an operation the slot holds nothing or a finished desk outcome of this session.
  behindSale = record.kind === 'sell' ? (deskSend as DeskSendRecord | undefined) : undefined;
  deskSend = record;
  publishDeskSend();
  return true;
}

// Reserves only when `session` is still the open one, no revoke holds the tab, and no payment already holds the
// slot. A second confirmation must not replace the first promise.
export function reserveDeskSend(session: OpenPasskey, operation: Promise<unknown>, progress: unknown): boolean {
  return reservePayment({ kind: 'desk', session, operation, progress });
}

export function reserveSellPayment(session: OpenPasskey, operation: Promise<unknown>): boolean {
  return reservePayment({ kind: 'sell', session, operation });
}

export function reserveEvmPayment(session: OpenPasskey, operation: Promise<unknown>): boolean {
  return reservePayment({ kind: 'evm', session, operation });
}

// The reserved promise is the only caller that may release the slot.
// A session that is no longer open does not receive this outcome.
export function settleDeskSend(session: OpenPasskey, operation: Promise<unknown>, progress: unknown): void {
  if (deskSend?.kind !== 'desk' || deskSend.operation !== operation || !sameSession(deskSend.session, session)) return;
  deskSend = sameSession(current, session) ? { kind: 'desk', session, progress } : undefined;
  publishDeskSend();
}

export function settleSellPayment(session: OpenPasskey, operation: Promise<unknown>): void {
  if (deskSend?.kind !== 'sell' || deskSend.operation !== operation || !sameSession(deskSend.session, session)) return;
  deskSend = behindSale;
  behindSale = undefined;
  publishDeskSend();
}

// A payment on an EVM network puts no desk outcome aside (reservePayment): its end leaves the slot empty.
export function settleEvmPayment(session: OpenPasskey, operation: Promise<unknown>): void {
  if (deskSend?.kind !== 'evm' || deskSend.operation !== operation || !sameSession(deskSend.session, session)) return;
  deskSend = undefined;
  publishDeskSend();
}

// The desk outcome of this session that a running sale put aside; undefined while no sale runs.
export function deskOutcomeBehindSale(session: OpenPasskey | undefined): unknown {
  return behindSale && sameSession(session, behindSale.session) ? behindSale.progress : undefined;
}

// Drops a finished outcome for this session, also one a running sale put aside. An in-flight send, or another session's
// record, stays.
export function clearDeskSendProgress(session: OpenPasskey | undefined): void {
  if (behindSale && sameSession(session, behindSale.session)) {
    behindSale = undefined;
    publishDeskSend();
  }
  if (!session || deskSend?.kind !== 'desk' || deskSend.operation || !sameSession(deskSend.session, session)) return;
  deskSend = undefined;
  publishDeskSend();
}

// A sell payment of this tab that failed after signing (submit-unknown or submit-refused), kept for the open session
// it was signed in until it is submitted again: the sell screen stores it here, so leaving the page (browser history,
// a session change that unmounts the form) and coming back restores it instead of offering a second payment. Like the
// keys it lives in tab memory only. The record is opaque here; sell.screen.tsx owns its shape.
let keptSell: { session: OpenPasskey; kept: unknown } | undefined;

export function keepSellPayment(session: OpenPasskey, kept: unknown): void {
  keptSell = { session, kept };
}

export function keptSellPayment(session: OpenPasskey | undefined): unknown {
  return session && keptSell && sameSession(keptSell.session, session) ? keptSell.kept : undefined;
}

export function dropKeptSellPayment(session: OpenPasskey | undefined): void {
  if (session && keptSell && sameSession(keptSell.session, session)) keptSell = undefined;
}

// The same for a payment of a swap through DFX (/wallet/swap); wallet-swap-bitcoin.ts owns its shape. It is memory of
// the open session: it ends with it (setOpenPasskey), and the late answer of a session that ended keeps nothing.
let keptSwap: { session: OpenPasskey; kept: unknown } | undefined;

export function keepSwapPayment(session: OpenPasskey, kept: unknown): void {
  if (sameSession(current, session)) keptSwap = { session, kept };
}

export function keptSwapPayment(session: OpenPasskey | undefined): unknown {
  return session && keptSwap && sameSession(keptSwap.session, session) ? keptSwap.kept : undefined;
}

export function dropKeptSwapPayment(session: OpenPasskey | undefined): void {
  if (session && keptSwap && sameSession(keptSwap.session, session)) keptSwap = undefined;
}

// What this tab knows of the swap payments of the open session that are on their way, in tab memory only and until the
// session ends (setOpenPasskey): the payments it saw go out itself (`sent`, by their txid). Every other payment of a
// swap is one the tab does not know - the tab was loaded again, or another tab sent it - and wallet-api's list names
// it, which is read before every payment (wallet-swap-bitcoin.ts): nothing about a payment is stored on the device.
let knownSwaps: { session: OpenPasskey; sent: Set<string> } | undefined;

function knownSwapsOf(session: OpenPasskey): { sent: Set<string> } {
  if (!knownSwaps || !sameSession(knownSwaps.session, session)) {
    knownSwaps = { session, sent: new Set() };
  }
  return knownSwaps;
}

// Notes only for the open session: a late answer of a session that ended leaves nothing behind.
export function noteSwapPaymentSent(session: OpenPasskey | undefined, txid: string): void {
  if (session && sameSession(current, session)) knownSwapsOf(session).sent.add(txid);
}

export function swapPaymentSent(session: OpenPasskey | undefined, txid: string): boolean {
  return Boolean(session && knownSwaps && sameSession(knownSwaps.session, session) && knownSwaps.sent.has(txid));
}

// wallet-api's last known rows of the payments the open session submitted, by transaction ID: the one a submit read
// after a refusal (checkedSubmit of passkey-submit.ts) and each one a page read later. The page that shows a payment as
// sent starts from its row (useSubmittedPayment of passkey-payment-status.ts), so a next read without the payment, or
// none, never turns a known refusal into a payment on its way. Like the keys they live in tab memory only.
const submittedRows = new Map<string, WalletBitcoinOutgoing>();

// Only while `session`, which the row was read for, is still the open one.
export function keepSubmittedPayment(session: OpenPasskey | undefined, row: WalletBitcoinOutgoing): void {
  if (session && sameSession(current, session)) submittedRows.set(row.txid, row);
}

export function submittedPayment(txid: string | undefined): WalletBitcoinOutgoing | undefined {
  return txid === undefined ? undefined : submittedRows.get(txid);
}

export function dropSubmittedPayment(txid: string): void {
  submittedRows.delete(txid);
}

// Holds the tab for one revoke. A second revoke, or an in-flight payment, returns false and does not
// call `action`. The flag drops in `finally`, including when `action` throws.
export async function withDeskRevocation(action: () => Promise<void>): Promise<boolean> {
  if (deskRevocation || deskSend?.operation) return false;
  deskRevocation = true;
  try {
    await action();
    return true;
  } finally {
    deskRevocation = false;
  }
}

// The wallet-entry handbook shot sets an unlocked session through this hook; the imports shot of a restored session
// reads the open session and sets it again without what a reload does not keep (e2e/passkey-imports.spec.ts). The
// /wallet/new shot of a payment that is still being sent reserves the desk's slot as a confirmed payment does
// (e2e/passkey-new-entry.spec.ts; the desk's handbook send callback does not reserve it).
export function installHandbookSessionHook(target: Window | undefined, env: string | undefined): void {
  if (env === 'production' || target === undefined) return;
  // NODE_ENV is inlined. A production bundle drops the assignment and the property name.
  if (process.env.NODE_ENV === 'production') return;
  target.__dfxSetOpenPasskey = setOpenPasskey;
  target.__dfxGetOpenPasskey = getOpenPasskey;
  target.__dfxReserveDeskSend = reserveDeskSend;
}

installHandbookSessionHook(window, process.env.NODE_ENV);
