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
// gone is not submitted from a view that still shows it.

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
}

/** The record of a payment is gone: it is over, or never was submitted. */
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

async function read(walletId: string): Promise<KeptPayment[]> {
  needDatabase();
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
          const before = request.result ?? [];
          const after = change(before);
          if (after === before) return;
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
  } finally {
    database.close();
  }
}

/** What tells this payment from every other one. */
export function submittedPayment({ prepared, signed }: KeptPayment): SubmittedPayment {
  return { prepareId: prepared.prepare.prepareId, txid: signed.txid };
}

const isPayment = (prepareId: string) => (kept: KeptPayment) => kept.prepared.prepare.prepareId === prepareId;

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

/**
 * Writes the payment before its submit by `view`, beside those the network has (`landed`). While another one is not
 * known to be there, for example of another tab, it is refused. A submit of the same payment again writes it once and
 * keeps the other views of it.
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
  const { prepareId, expiresAt, psbt, txid } = prepared.prepare;
  const payment: Omit<KeptPayment, 'views'> = {
    prepared: { blockchain: prepared.blockchain, prepare: { prepareId, expiresAt, psbt, txid } },
    signed: { hex: signed.hex, txid: signed.txid },
    ...(confirmation ? { confirmation } : {}),
    ...shown,
  };
  return inOrder(() =>
    update(walletId, (kept) => {
      const others = kept.filter((entry) => !isPayment(prepareId)(entry));
      if (!others.every(landed)) throw unresolvedPaymentError();
      return [...others, { ...payment, views: joined(view, kept.find(isPayment(prepareId))?.views) }];
    }),
  ).catch((cause: unknown) => {
    if ((cause as { code?: unknown } | null)?.code === 'PaymentUnresolved') throw cause;
    // wallet-api's code of a payment whose signed transaction never arrived: it was not sent.
    throw coded('PaymentNotSubmitted', { cause });
  });
}

/**
 * Enters `view` in the record of a payment that may have been sent, before it submits it again. Rejects with
 * PAYMENT_RECORD_GONE when the device keeps the payment no more, and with PAYMENT_RECORD_UNAVAILABLE when it cannot tell:
 * then it is not submitted.
 */
export function claimPayment(walletId: string, view: string, prepareId: string): Promise<void> {
  return inOrder(() =>
    update(walletId, (kept) => {
      if (!kept.some(isPayment(prepareId))) throw coded(PAYMENT_RECORD_GONE);
      return kept.map((entry) =>
        isPayment(prepareId)(entry) ? { ...entry, views: joined(view, entry.views) } : entry,
      );
    }),
  ).catch((cause: unknown) => {
    if ((cause as { code?: unknown } | null)?.code === PAYMENT_RECORD_GONE) throw cause;
    throw coded(PAYMENT_RECORD_UNAVAILABLE, { cause });
  });
}

/**
 * Nothing `view` submitted of this payment can have arrived: the record goes, unless another view may have sent it.
 * Answers whether it stays for that reason. A removal that fails leaves the record, as in `forgetPayments`.
 */
export async function leavePayment(walletId: string, view: string, prepareId: string): Promise<boolean> {
  let stays = false;
  await inOrder(() =>
    update(walletId, (kept) =>
      kept.flatMap((entry) => {
        if (!isPayment(prepareId)(entry)) return [entry];
        const views = entry.views.filter((other) => other !== view);
        stays = views.length > 0;
        return stays ? [{ ...entry, views }] : [];
      }),
    ),
  ).catch(() => undefined);
  return stays;
}

/**
 * Removes the payments that are over (`over`), and leaves every other one. Without `over` the account itself is gone. A
 * removal that fails leaves the record: Send then offers the same payment again, which wallet-api answers with its
 * outcome.
 */
export function forgetPayments(walletId: string, over: (kept: KeptPayment) => boolean = () => true): Promise<void> {
  return inOrder(() =>
    update(walletId, (kept) => {
      const left = kept.filter((entry) => !over(entry));
      return left.length === kept.length ? kept : left;
    }),
  ).catch(() => undefined);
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
