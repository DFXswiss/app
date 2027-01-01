import type { PasskeyBitcoinNetwork } from './passkey-bitcoin';
import type { KeptSubmitFailure } from './passkey-submit';
import type { SendInput, SendReview } from './passkey-transfer';
import {
  passwordDeviceStore,
  type BitcoinAccountKeys,
  type BitcoinPsbtSigner,
  type DeviceSend,
  type PreparedBitcoinAccountSend,
} from './wallet-client';

// The one payment of a device account whose submit has started and whose answer is not known. Its signed transaction is
// written to the device before the submit goes out and stays until wallet-api's answer says what became of it: while it
// stands, Send of that account shows this payment and no form, also after Back, a lock, a closed tab or a reload, and
// only this same transaction can be submitted again. A second payment prepared meanwhile could spend other coins and pay
// the recipient twice. CONTRIBUTING.md, "The device never stores wallet data", item 4, names the record.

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
}

const NAMESPACE = 'hardware-kept-payment';

// One step after the other, in the order they were asked for: a removal never overtakes the write before it, and a read
// sees both.
let last: Promise<unknown> = Promise.resolve();
function inOrder<T>(step: () => Promise<T>): Promise<T> {
  const next = last.then(step);
  last = next.catch(() => undefined);
  return next;
}

const read = (walletId: string) => passwordDeviceStore().get<KeptPayment>(NAMESPACE, walletId);

/** The payment of this wallet whose outcome is not known. Rejects when the device cannot tell: then none may start. */
export function keptPayment(walletId: string): Promise<KeptPayment | undefined> {
  return inOrder(() => read(walletId));
}

/** A new payment of an account whose last one is not resolved, in the words of wallet-api's own refusal. */
export function unresolvedPaymentError(): Error {
  return Object.assign(new Error('PaymentUnresolved'), { code: 'PaymentUnresolved' });
}

/** Writes the payment before its submit. It never takes the place of another one, for example of another tab. */
export function keepPayment(
  walletId: string,
  prepared: PreparedBitcoinAccountSend,
  signed: SignedTransaction,
  confirmation: Confirmation,
  shown: Pick<KeptPayment, 'input' | 'review'>,
): Promise<void> {
  const { prepareId, expiresAt, psbt, txid } = prepared.prepare;
  const payment: KeptPayment = {
    prepared: { blockchain: prepared.blockchain, prepare: { prepareId, expiresAt, psbt, txid } },
    signed: { hex: signed.hex, txid: signed.txid },
    ...(confirmation ? { confirmation } : {}),
    ...shown,
  };
  return inOrder(async () => {
    const before = await read(walletId);
    if (before && before.signed.txid !== signed.txid) throw unresolvedPaymentError();
    await passwordDeviceStore()
      .set(NAMESPACE, walletId, payment)
      .catch((cause: unknown) => {
        // wallet-api's code of a payment whose signed transaction never arrived: it was not sent.
        throw Object.assign(new Error('PaymentNotSubmitted', { cause }), { code: 'PaymentNotSubmitted' });
      });
  });
}

/**
 * Removes the record once the outcome of its payment is known: `txids` are the transactions that are resolved, and a
 * record of any other one stays. Without them the account itself is gone. A removal that fails leaves the record: Send
 * then offers the same payment again, which wallet-api answers with its outcome.
 */
export function forgetPayment(walletId: string, txids?: readonly string[]): Promise<void> {
  return inOrder(async () => {
    if (txids) {
      const before = await read(walletId);
      if (!before || !txids.includes(before.signed.txid)) return;
    }
    await passwordDeviceStore().delete(NAMESPACE, walletId);
  }).catch(() => undefined);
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
