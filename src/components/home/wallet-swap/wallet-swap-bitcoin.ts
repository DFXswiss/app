import type { WalletBitcoinOutgoing } from '@dfx.swiss/core';
import { PASSKEY_ERROR_NOT_SENT, PASSKEY_ERROR_PAYMENT_MISMATCH, passkeyErrorCode } from '../wallet/passkey-error-text';
import { passkeyDismissed } from '../wallet/passkey-host';
import { resubmitSellPayment, sendPasskeyPayment } from '../wallet/passkey-payment';
import {
  dropKeptSwapPayment,
  getOpenPasskey,
  keepSwapPayment,
  keptSwapPayment,
  type OpenPasskey,
} from '../wallet/passkey-session';
import { readPasskeyPayment } from '../wallet/passkey-spendable';
import { spedUp } from '../wallet/passkey-speed-up-state';
import { paymentCause, paymentFailure, submitFailureCode } from '../wallet/passkey-submit';
import { createWalletApi } from '../wallet/wallet-client';
import {
  checkBeforeSigning,
  depositOf,
  isOrderExpired,
  paymentSwap,
  SwapOrderExpiredError,
} from './wallet-swap-deposit';
import type { KeptSwap, SwapOrder, SwapPair, SwapPaymentStatus, SwapPayResult } from './wallet-swap-types';

// The payment of a swap from the wallet's Bitcoin, on the payment way of the wallet's sale (passkey-payment.ts):
// wallet-api prepares and submits, the device checks and signs. The deposit is a payment like any other for wallet-api;
// the swap's entry of the history comes from wallet-api's merged history.

const MISMATCH: SwapPayResult = { kind: 'failed', text: PASSKEY_ERROR_PAYMENT_MISMATCH };

// The person closed the passkey prompt or the password sheet: nothing was signed.
const DECLINED_CODES: readonly string[] = ['confirmation-cancelled', 'passkey-declined'];
function declined(error: unknown): boolean {
  return passkeyDismissed(error) || DECLINED_CODES.includes(passkeyErrorCode(error) ?? '');
}

// wallet-api's code of a refused submit, on its refusal (BitcoinSubmitError.refusal) or on the answer kept as the cause.
type Coded = { code?: unknown } | null;
function refusedWith(error: unknown): string | undefined {
  const { refusal, cause } = (error ?? {}) as { refusal?: Coded; cause?: Coded };
  const code = refusal?.code ?? cause?.code;
  return typeof code === 'string' ? code : undefined;
}

// wallet-api's words that a payment ended without paying anybody, which stay true whatever was lost before: it never
// received the signed transaction (PaymentNotSubmitted, PrepareExpired and PrepareNotFound, the outcomes passkey-submit.ts
// reads), or the payment was cancelled and its cancelling replacement is in a block (PaymentCancelled).
const ENDED_UNPAID: readonly string[] = [
  'PaymentNotSubmitted',
  'PrepareExpired',
  'PrepareNotFound',
  'PaymentCancelled',
];
// wallet-api's word that a payment reached its destination as its faster version, which is in a block.
const PAID_AS_FASTER_VERSION = 'PaymentSpedUp';

// The txid of a kept signed payment: the one of wallet-api's prepare, which the signed transaction has (wallet-api
// takes no other) and under which wallet-api lists the payment in the account.
function keptTxid(failure: unknown): string | undefined {
  const txid = (failure as { prepared?: { prepare?: { txid?: unknown } } } | null | undefined)?.prepared?.prepare?.txid;
  return typeof txid === 'string' && txid !== '' ? txid : undefined;
}

// The id of a followed payment without a txid: wallet-api lists no payment under it, so its state stays unknown.
const NO_TXID = '';

// A signed payment whose submit failed.
// - wallet-api allows it again, or its outcome is not known: it is kept and only submitted again.
// - A final refusal of a payment no answer was ever lost for: wallet-api's stored answer, nothing was sent, it is over.
// - A final refusal after a lost answer: the lost attempt may have queued the payment, so the refusal of a later one
//   does not say that nothing reaches DFX (the node refuses a transaction it already has a version of; a speed-up of
//   the queued payment is in a block). Only wallet-api's word that it ended unpaid ends it (ENDED_UNPAID). Its word that
//   the faster version paid is a sent payment. Everything else keeps the payment and follows it by its txid
//   (`followed`): it is never submitted again and its order is not paid a second time while its end is not known.
function submitFailed(
  session: OpenPasskey | undefined,
  swap: Pick<KeptSwap, 'pair' | 'order'> & Partial<Pick<KeptSwap, 'lost' | 'failure'>>,
  error: unknown,
): SwapPayResult {
  const { text, retry } = paymentFailure(error);
  const lost = swap.lost === true || submitFailureCode(error) === 'submit-unknown';
  const { pair, order } = swap;
  if (!session) {
    // No open wallet keeps anything. After a lost answer the outcome is unknown, which the page says as such.
    if (lost) throw error;
    return { kind: 'failed', text };
  }
  if (retry) {
    const kept: KeptSwap = { pair, order, text, failure: error, ...(lost && { lost }) };
    keepSwapPayment(session, kept);
    return { kind: 'kept', kept };
  }
  const code = refusedWith(error);
  // Without a txid (no prepare of wallet-api lacks one) the payment is followed all the same, under NO_TXID: Try again
  // would get the same final answer for ever and hold the page, and the result page can be left.
  const follow = keptTxid(error) ?? keptTxid(swap.failure) ?? NO_TXID;
  if (code === PAID_AS_FASTER_VERSION) {
    dropKeptSwapPayment(session);
    return { kind: 'sent', paymentId: follow };
  }
  if (!lost || (code !== undefined && ENDED_UNPAID.includes(code))) {
    dropKeptSwapPayment(session);
    return { kind: 'failed', text };
  }
  const kept = { pair, order, text, failure: swap.failure ?? error, lost, follow };
  keepSwapPayment(session, kept);
  return { kind: 'followed', kept };
}

export async function payBitcoinSwap(pair: SwapPair, order: SwapOrder): Promise<SwapPayResult> {
  const deposit = depositOf(order, 'bitcoin');
  if (!deposit) return MISMATCH;
  if (isOrderExpired(order, Date.now())) return { kind: 'expired' };
  const session = getOpenPasskey();
  // One signed payment at a time: while the open wallet keeps one (to submit it again, or to follow it), nothing new
  // is prepared or signed, whoever asks. The page shows the kept one instead.
  const held = keptSwapPayment(session) as KeptSwap | undefined;
  if (held) {
    return held.follow === undefined
      ? { kind: 'kept', kept: held }
      : { kind: 'followed', kept: { ...held, follow: held.follow } };
  }
  // The device's own refusal, kept beside the error of the payment, which may reach this page wrapped by the package.
  let refusal: SwapPayResult | undefined;
  try {
    const paymentId = await sendPasskeyPayment(
      deposit.destination,
      order.amount,
      (blockchain) => createWalletApi().bitcoinFees(blockchain, session?.token),
      undefined,
      (read) => {
        try {
          checkBeforeSigning(order, {
            method: 'bitcoin',
            destination: read.destination,
            sats: Number(read.amount),
          });
        } catch (error) {
          refusal = error instanceof SwapOrderExpiredError ? { kind: 'expired' } : MISMATCH;
          throw error;
        }
      },
      paymentSwap(pair, order),
      // The check above runs before the passkey prompt or the password sheet, which the person can leave open for any
      // time. This one runs after it, directly before the signature (BitcoinSend's `beforeSign`): an order that ran out
      // meanwhile is not signed, and the package releases the prepared payment.
      () => {
        if (!isOrderExpired(order, Date.now())) return true;
        refusal = { kind: 'expired' };
        return false;
      },
    );
    return { kind: 'sent', paymentId };
  } catch (error) {
    if (refusal) return refusal;
    if (submitFailureCode(error)) return submitFailed(session, { pair, order }, error);
    if (declined(error)) return { kind: 'cancelled' };
    // Every other failure happened before the signature: nothing was sent (BitcoinSend's contract).
    return { kind: 'failed', text: paymentCause(error) ?? PASSKEY_ERROR_NOT_SENT };
  }
}

// Submits exactly the kept signed payment again, never a new one. Without an answer about it (another payment holds the
// wallet, the wallet closed) it stays kept. A payment that is followed is not submitted any more.
export async function resubmitBitcoinSwap(kept: KeptSwap): Promise<SwapPayResult> {
  if (kept.follow !== undefined) return { kind: 'followed', kept: { ...kept, follow: kept.follow } };
  const session = getOpenPasskey();
  try {
    const paymentId = await resubmitSellPayment(kept.failure);
    dropKeptSwapPayment(session);
    return { kind: 'sent', paymentId };
  } catch (error) {
    if (!submitFailureCode(error)) return { kind: 'kept', kept };
    return submitFailed(session, kept, error);
  }
}

// wallet-api's state of the payment to DFX, for the result page. Only an explicit cancellation reads "did not go out":
// that sentence invites a second swap, so it needs wallet-api's word that nothing reaches DFX.
// - `replaced` names two ends, a cancellation and a faster version in a block (wallet-api's bitcoinSpeedUp), which
//   pays DFX. wallet-api names the faster version (`currentTxid`) only while that feature is on, but it names the
//   cancellation of a payment whatever the feature says. So a replaced payment whose cancellation is not completed
//   (none, refused, or the payment won against it) was replaced by its faster version: DFX is paid, also where
//   `currentTxid` is left out. Only a cancellation that still waits for its block leaves open which of the two it is,
//   and the next event of the payment decides it.
// - `rejected` and `failed` are the answer to one broadcast of this version, not the end of the payment: the node also
//   refuses a version whose other version it already has or has in a block. They read as unknown; the wallet's history
//   names what becomes of the payment.
function statusOf(row: WalletBitcoinOutgoing): SwapPaymentStatus {
  if (row.cancellation?.state === 'cancelled') return 'notSent';
  if (row.status === 'confirmed') return 'confirmed';
  if (row.status === 'replaced') {
    return spedUp(row) || row.cancellation?.state !== 'pending' ? 'confirmed' : 'unknown';
  }
  if (row.status === 'rejected' || row.status === 'failed') return 'unknown';
  // On its way, also while a faster version or a cancellation waits for its block.
  return 'sent';
}

// Undefined: wallet-api answered and lists no such payment (or no wallet is open). A read wallet-api did not answer
// rejects instead: it says nothing about the payment, and the result page repeats it.
export async function bitcoinSwapStatus(paymentId: string): Promise<SwapPaymentStatus | undefined> {
  if (paymentId === NO_TXID) return undefined;
  const row = await readPasskeyPayment(paymentId);
  if (row === undefined) return undefined;
  const status = statusOf(row);
  // The end of a followed payment, in the chain (itself or its faster version) or cancelled: it is kept no longer, and
  // the page is free again.
  if (status === 'confirmed' || status === 'notSent') {
    const session = getOpenPasskey();
    if ((keptSwapPayment(session) as KeptSwap | undefined)?.follow === paymentId) dropKeptSwapPayment(session);
  }
  return status;
}
