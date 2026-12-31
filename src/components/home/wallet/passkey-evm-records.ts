import type { WalletSubmitConfirmation } from '@dfx.swiss/core';
import {
  createDefaultKeyValueStore,
  type EvmPaymentReview,
  type KeyValueStore,
  type SignedEvmPayment,
} from '@dfx.swiss/wallet';
import type { OpenPasskey } from './passkey-session';

// What this device keeps of the payments on the EVM networks, for a reload and for another tab (README of
// @dfx.swiss/wallet, "EVM send flow": the package keeps no record of a payment, that is the duty of the app):
// - a confirmed payment until its outcome is known, so that nobody pays a second time by mistake;
// - which payments were cancelled, so that the app does not offer to speed such a payment up.
// The place, the content, the reason and the end are named in CONTRIBUTING.md, "The device never stores wallet data",
// item 4. No key, no seed and no password; the signed transaction can only pay what the user confirmed.

export type EvmSigned = SignedEvmPayment<WalletSubmitConfirmation>;
/** The part of the review that the state of the payment shows. */
export type EvmShown = Pick<EvmPaymentReview, 'network' | 'prepareId' | 'kind' | 'payment' | 'summary'>;

export interface EvmPaymentRecord {
  review: EvmShown;
  /** For a cancellation, the ids of the payment it stops. */
  cancels: readonly string[];
  /** There from the moment the submit ended without an answer; without it only wallet-api knows the outcome. */
  signed?: EvmSigned;
}

export const EVM_PAYMENTS = 'evm-payments';
export const EVM_CANCELLED = 'evm-cancelled';
/** How long the device knows of a cancellation. A payment that old has long been decided. */
export const EVM_CANCELLED_KEEP_MS = 30 * 24 * 60 * 60 * 1000;

let store: KeyValueStore | undefined;

function records(): KeyValueStore {
  store ??= createDefaultKeyValueStore();
  return store;
}

/**
 * Where the records of the open wallet's account stand. A session that names no account has no place of its own, and
 * records under a common one would mix those of different wallets: it keeps and finds none, and no payment starts.
 */
export function prefixOf(session: OpenPasskey): string {
  if (!session.accountId) throw Object.assign(new Error('The session names no account'), { code: 'SessionRequired' });
  return `${session.accountId}/`;
}

async function ownKeys(session: OpenPasskey, namespace: string): Promise<string[]> {
  const prefix = prefixOf(session);
  return (await records().keys(namespace)).filter((key) => key.startsWith(prefix));
}

/** Keeps a payment from the user's confirmation on, before anything is signed. */
export async function keepEvmRecord(session: OpenPasskey, record: EvmPaymentRecord): Promise<void> {
  const { network, prepareId, kind, payment, summary } = record.review;
  // Only what the state of the payment shows: no values in the display currency, no fees of the review.
  const review: EvmShown = { network, prepareId, kind, payment, summary };
  await records().set(EVM_PAYMENTS, prefixOf(session) + prepareId, { ...record, review });
}

/** Adds the signed payment of a submit without an answer. A record the sign-out removed meanwhile does not come back. */
export async function signEvmRecord(session: OpenPasskey, prepareId: string, signed: EvmSigned): Promise<void> {
  const key = prefixOf(session) + prepareId;
  const record = await records().get<EvmPaymentRecord>(EVM_PAYMENTS, key);
  if (record) await records().set(EVM_PAYMENTS, key, { ...record, signed });
}

export async function dropEvmRecord(session: OpenPasskey, prepareId: string): Promise<void> {
  await records().delete(EVM_PAYMENTS, prefixOf(session) + prepareId);
}

/**
 * The outcome of a payment is known: its record goes. `cancelled` are the payments a cancellation that was sent stops;
 * they are remembered only while the record is there, so nothing comes back after a sign-out.
 */
export async function settleEvmRecord(
  session: OpenPasskey,
  prepareId: string,
  cancelled: readonly string[],
): Promise<void> {
  const own = prefixOf(session);
  if ((await records().get(EVM_PAYMENTS, own + prepareId)) === undefined) return;
  for (const id of cancelled) await records().set(EVM_CANCELLED, own + id, Date.now());
  await dropEvmRecord(session, prepareId);
}

/** A payment of this account whose outcome this device does not know, from an earlier page or from another tab. */
export async function readEvmRecord(session: OpenPasskey): Promise<EvmPaymentRecord | undefined> {
  const [key] = await ownKeys(session, EVM_PAYMENTS);
  return key === undefined ? undefined : records().get<EvmPaymentRecord>(EVM_PAYMENTS, key);
}

/** The payments of this account that were cancelled on this device. */
export async function readEvmCancelled(session: OpenPasskey): Promise<string[]> {
  const known: string[] = [];
  for (const key of await ownKeys(session, EVM_CANCELLED)) {
    const at = await records().get<number>(EVM_CANCELLED, key);
    if (at !== undefined && Date.now() - at < EVM_CANCELLED_KEEP_MS) known.push(key.slice(prefixOf(session).length));
    else await records().delete(EVM_CANCELLED, key);
  }
  return known;
}

/** Removes everything kept here, of every account: at the sign-out, at "Use another passkey" and for a blocked passkey. */
export async function forgetEvmRecords(): Promise<void> {
  try {
    await Promise.all([EVM_PAYMENTS, EVM_CANCELLED].map((name) => records().clear(name)));
  } catch {
    // A browser that refuses the storage kept nothing here either.
  }
}
