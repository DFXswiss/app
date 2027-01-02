import type { PasskeyBitcoinNetwork } from './passkey-bitcoin';
import type { SubmittedPayment } from './passkey-outgoing';
import type { KeptSubmitFailure } from './passkey-submit';
import type { SendInput, SendReview } from './passkey-transfer';
import {
  passwordDeviceStore,
  type BitcoinAccountKeys,
  type BitcoinPsbtSigner,
  type DeviceSend,
  type PreparedBitcoinAccountSend,
} from './wallet-client';

// The payments of a device account whose submit has started and whose end the chain has not shown. The signed transaction
// is written to the device before the submit goes out. It goes when a block holds the payment or what replaced it, when
// wallet-api says that it never took it, and with the account; not because it was sent or the network refused it, as
// both can still turn. While one of them is not known to be on the network, Send of that account shows this payment and
// no form, also after Back, a lock, a closed tab or a reload, and only this same transaction can be submitted again. A
// second payment prepared meanwhile could spend other coins and pay the recipient twice. A payment needs the record in
// IndexedDB: a browser without it can send none. CONTRIBUTING.md, "The device never stores wallet data", item 4, names
// the record.
//
// Several tabs can hold the same payment. Each view that submits it enters itself in the record (`views`) before its
// submit, in the transaction that proves the record is there, and leaves it only when nothing it submitted can have
// arrived. So a refusal one view got never removes the payment another one may have sent, and a payment whose record is
// gone is not submitted from a view that still shows it. Only a removal this view made itself (`leavePayment`) says that
// nothing was sent: a record that is gone may have been removed because a block holds the payment. A view that cannot tell
// puts such a payment back (`holdPayment`), which keeps the next one off until wallet-api or the account says how it ended.

export type SignedTransaction = Parameters<DeviceSend['sender']['submit']>[1];
type Confirmation = KeptSubmitFailure<unknown, unknown>['confirmation'];

/** What the record holds: what a repeated submit needs, and what the screen shows of the payment. No key, no token. */
export interface KeptPayment {
  prepared: {
    blockchain: PreparedBitcoinAccountSend['blockchain'];
    prepare: Pick<PreparedBitcoinAccountSend['prepare'], 'prepareId' | 'expiresAt' | 'psbt' | 'txid'>;
  };
  signed: Pick<SignedTransaction, 'hex' | 'txid'>;
  // The confirmation the payment was signed after: it holds for this payment only.
  confirmation?: Confirmation;
  input: SendInput;
  review: SendReview;
  // The views whose submit of it may have arrived (newView): random names, which say nothing of the wallet.
  views: readonly string[];
  // Put back after it was gone (holdPayment): it is never submitted again, only its outcome is asked.
  outcomeOnly?: true;
}

/** The record of a payment is gone, or was put back only for its outcome: it is over, or never was submitted. */
export const PAYMENT_RECORD_GONE = 'payment-record-gone';
/** The device has no record of payments, or cannot change it. */
export const PAYMENT_RECORD_UNAVAILABLE = 'payment-record-unavailable';

const coded = (code: string, options?: ErrorOptions) => Object.assign(new Error(code, options), { code });

/** The name of a send view in the record, for as long as it is mounted. It only tells views apart. */
export const newView = () => Math.random().toString(36).slice(2);

const NAMESPACE = 'hardware-kept-payment';

// The store of the package (`passwordDeviceStore`), as its IndexedDbKeyValueStore makes it: this database, one object
// store, the key `[namespace, key]`.
const DATABASE = 'dfx-wallet';
const OBJECT_STORE = 'kv';

type Change = (kept: readonly KeptPayment[]) => readonly KeptPayment[];

// One step after the other, in the order this tab asked for them: a removal never overtakes the write before it, and a
// read sees both.
let last: Promise<unknown> = Promise.resolve();
function inOrder<T>(step: () => Promise<T>): Promise<T> {
  const next = last.then(step);
  last = next.catch(() => undefined);
  return next;
}

// The package's store would keep its data in this tab's memory then, which no reload and no other tab can read.
function needDatabase(): void {
  if (typeof indexedDB === 'undefined') throw coded(PAYMENT_RECORD_UNAVAILABLE);
}

// The payments this tab has to put back and could not write yet, by wallet. The next change writes them as well, and no
// payment is read before they are written.
const owed = new Map<string, readonly KeptPayment[]>();

// The views whose submit of a payment this tab wrote to the record and has not removed again.
const entered = new Set<string>();
const entry = (view: string, prepareId: string) => `${view} ${prepareId}`;

const idOf = (kept: KeptPayment) => kept.prepared.prepare.prepareId;

async function read(walletId: string): Promise<KeptPayment[]> {
  needDatabase();
  if (owed.has(walletId)) await update(walletId, (kept) => kept);
  return (await passwordDeviceStore().get<KeptPayment[]>(NAMESPACE, walletId)) ?? [];
}

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    // Without a version: the one the package gave it, or the package's first one where it has made none yet.
    const request = indexedDB.open(DATABASE);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(OBJECT_STORE)) request.result.createObjectStore(OBJECT_STORE);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

// Reads the payments and writes what `change` makes of them in one transaction of the store, which the browser runs
// alone over every tab: what another tab wrote before it is read, and what another tab writes comes after it. The
// package's store has no such step, its `get` and `set` are a transaction each. When `change` throws, nothing is
// written and the error is passed on.
async function update(walletId: string, change: Change): Promise<void> {
  needDatabase();
  const database = await openDatabase();
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction(OBJECT_STORE, 'readwrite');
      const store = transaction.objectStore(OBJECT_STORE);
      const key = [NAMESPACE, walletId];
      let refusal: { error: unknown } | undefined;
      const request = store.get(key) as IDBRequest<KeptPayment[] | undefined>;
      request.onsuccess = () => {
        try {
          const stored = request.result ?? [];
          const missing = (owed.get(walletId) ?? []).filter((kept) => !stored.some(isPayment(idOf(kept))));
          const after = change(missing.length > 0 ? [...stored, ...missing] : stored);
          if (after === stored) return;
          if (after.length > 0) store.put(after, key);
          else store.delete(key);
        } catch (error) {
          refusal = { error };
          transaction.abort();
        }
      };
      transaction.oncomplete = () => resolve();
      transaction.onabort = () => reject(refusal ? refusal.error : transaction.error);
    });
    owed.delete(walletId);
  } finally {
    database.close();
  }
}

/** What tells this payment from every other one. */
export function submittedPayment({ prepared, signed }: KeptPayment): SubmittedPayment {
  return { prepareId: prepared.prepare.prepareId, txid: signed.txid };
}

const isPayment = (prepareId: string) => (kept: KeptPayment) => idOf(kept) === prepareId;

/** The kept payments of this wallet, oldest first. Rejects when the device cannot tell, also without IndexedDB: then none may start. */
export function keptPayments(walletId: string): Promise<KeptPayment[]> {
  return inOrder(() => read(walletId));
}

/** A new payment of an account whose last one is not resolved, in the words of wallet-api's own refusal. */
export function unresolvedPaymentError(): Error {
  return coded('PaymentUnresolved');
}

// The views of a payment with this one among them, once.
const joined = (view: string, views: readonly string[] = []) => [...views.filter((other) => other !== view), view];

// The payment as the record holds it, without what else the package knows of it.
function recordOf(
  prepared: PreparedBitcoinAccountSend,
  signed: SignedTransaction,
  confirmation: Confirmation,
  shown: Pick<KeptPayment, 'input' | 'review'>,
): Omit<KeptPayment, 'views'> {
  const { prepareId, expiresAt, psbt, txid } = prepared.prepare;
  return {
    prepared: { blockchain: prepared.blockchain, prepare: { prepareId, expiresAt, psbt, txid } },
    signed: { hex: signed.hex, txid: signed.txid },
    ...(confirmation ? { confirmation } : {}),
    ...shown,
  };
}

/**
 * Writes the payment before its submit by `view`, beside those the network has (`landed`). While another one is not
 * known to be there, for example of another tab, it is refused. A submit of the same payment again writes it once and
 * keeps the other views of it; one that was put back only for its outcome rejects with PAYMENT_RECORD_GONE.
 */
export function keepPayment(
  walletId: string,
  view: string,
  prepared: PreparedBitcoinAccountSend,
  signed: SignedTransaction,
  confirmation: Confirmation,
  shown: Pick<KeptPayment, 'input' | 'review'>,
  landed: (kept: KeptPayment) => boolean,
): Promise<void> {
  const { prepareId } = prepared.prepare;
  const payment = recordOf(prepared, signed, confirmation, shown);
  return inOrder(async () => {
    await update(walletId, (kept) => {
      const others = kept.filter((other) => !isPayment(prepareId)(other));
      const own = kept.find(isPayment(prepareId));
      if (own?.outcomeOnly) throw coded(PAYMENT_RECORD_GONE);
      if (!others.every(landed)) throw unresolvedPaymentError();
      return [...others, { ...payment, views: joined(view, own?.views) }];
    });
    entered.add(entry(view, prepareId));
  }).catch((cause: unknown) => {
    const code = (cause as { code?: unknown } | null)?.code;
    if (code === 'PaymentUnresolved' || code === PAYMENT_RECORD_GONE) throw cause;
    // wallet-api's code of a payment whose signed transaction never arrived: it was not sent.
    throw coded('PaymentNotSubmitted', { cause });
  });
}

/**
 * Enters `view` in the record of a payment that may have been sent, before it submits it again. Rejects with
 * PAYMENT_RECORD_GONE when the device keeps the payment no more or only for its outcome, and with
 * PAYMENT_RECORD_UNAVAILABLE when it cannot tell: then it is not submitted.
 */
export function claimPayment(walletId: string, view: string, prepareId: string): Promise<void> {
  return inOrder(async () => {
    await update(walletId, (kept) => {
      const own = kept.find(isPayment(prepareId));
      if (!own || own.outcomeOnly) throw coded(PAYMENT_RECORD_GONE);
      return kept.map((other) => (other === own ? { ...own, views: joined(view, own.views) } : other));
    });
    entered.add(entry(view, prepareId));
  }).catch((cause: unknown) => {
    if ((cause as { code?: unknown } | null)?.code === PAYMENT_RECORD_GONE) throw cause;
    throw coded(PAYMENT_RECORD_UNAVAILABLE, { cause });
  });
}

/**
 * What the record says of a payment once a view leaves it. `unsent`: nothing of the payment can have been sent, as this
 * view was the last one in the record and removed it, or never wrote it. `held`: another view may have sent it. `unknown`:
 * the record is gone, does not name this view or cannot be changed, which says nothing of the payment.
 */
export type Leaving = 'unsent' | 'held' | 'unknown';

/** Nothing `view` submitted of this payment can have arrived: the record goes, unless another view may have sent it. */
export function leavePayment(walletId: string, view: string, prepareId: string): Promise<Leaving> {
  return inOrder(async () => {
    if (!entered.has(entry(view, prepareId))) return 'unsent';
    let leaving: Leaving = 'unknown';
    await update(walletId, (kept) => {
      const own = kept.find(isPayment(prepareId));
      const before = own?.views ?? [];
      const views = before.filter((other) => other !== view);
      if (views.length > 0) leaving = 'held';
      else if (before.length > 0) leaving = 'unsent';
      if (!own || views.length === before.length) return kept;
      return kept.flatMap((other) => (other !== own ? [other] : views.length > 0 ? [{ ...own, views }] : []));
    });
    // The removal is written: a later answer finds no record and nothing that was sent.
    if ((leaving as Leaving) === 'unsent') entered.delete(entry(view, prepareId));
    return leaving;
  }).catch((): Leaving => 'unknown');
}

/**
 * Puts a payment this view cannot call unsent back where its record is gone, without a view and only for its outcome: it
 * keeps the next payment off and is not submitted again. A record that is there stays as it is. While the device cannot
 * write it, this tab remembers it and reads no payments.
 */
export function holdPayment(
  walletId: string,
  prepared: PreparedBitcoinAccountSend,
  signed: SignedTransaction,
  confirmation: Confirmation,
  shown: Pick<KeptPayment, 'input' | 'review'>,
): Promise<void> {
  const payment: KeptPayment = { ...recordOf(prepared, signed, confirmation, shown), views: [], outcomeOnly: true };
  return inOrder(() => {
    const others = (owed.get(walletId) ?? []).filter((kept) => !isPayment(idOf(payment))(kept));
    owed.set(walletId, [...others, payment]);
    return update(walletId, (kept) => kept);
  }).catch(() => undefined);
}

/**
 * Removes the payments that are over (`over`), and leaves every other one. Without `over` the account itself is gone. A
 * removal that fails leaves the record: Send then offers the same payment again, which wallet-api answers with its
 * outcome.
 */
export function forgetPayments(walletId: string, over: (kept: KeptPayment) => boolean = () => true): Promise<void> {
  return inOrder(() => {
    const open = (owed.get(walletId) ?? []).filter((kept) => !over(kept));
    if (open.length > 0) owed.set(walletId, open);
    else owed.delete(walletId);
    return update(walletId, (kept) => {
      const left = kept.filter((payment) => !over(payment));
      return left.length === kept.length ? kept : left;
    });
  }).catch(() => undefined);
}

/** Removes this one payment, which is over for every view of it. */
export function forgetPayment(walletId: string, prepareId: string): Promise<void> {
  return forgetPayments(walletId, isPayment(prepareId));
}

/** The record as the failure that left it: the outcome is not known, and the same payment can be submitted again. */
export function keptFailure({
  prepared,
  signed,
  confirmation,
}: KeptPayment): KeptSubmitFailure<PreparedBitcoinAccountSend, SignedTransaction> {
  return {
    code: 'submit-unknown',
    // A submit reads nothing else of a prepared payment.
    prepared: prepared as PreparedBitcoinAccountSend,
    signed: signed as SignedTransaction,
    ...(confirmation ? { confirmation } : {}),
  };
}

/**
 * The account and the signer of a send that only submits a kept payment again: the public account key of the listed
 * wallet, and no device. Undefined for a wallet whose descriptor names no account key with its origin.
 */
export function resubmitDevice(
  descriptor: string | null,
  bitcoinNetwork: PasskeyBitcoinNetwork,
): { account: BitcoinAccountKeys; signer: BitcoinPsbtSigner } | undefined {
  const [, fingerprint, path, xpub] =
    /^wpkh\(\[([0-9a-f]{8})((?:\/\d+[h'])+)\]([0-9A-Za-z]+)\//i.exec(descriptor ?? '') ?? [];
  if (!xpub) return undefined;
  const info = { path: `m${path.replace(/h/gi, "'")}`, xpub, fingerprint };
  return {
    account: { bitcoinNetwork, bitcoinAccount: () => info } as unknown as BitcoinAccountKeys,
    signer: {
      signPsbt: () => Promise.reject(Object.assign(new Error('no signature'), { code: 'sign-check-refused' })),
    },
  };
}
