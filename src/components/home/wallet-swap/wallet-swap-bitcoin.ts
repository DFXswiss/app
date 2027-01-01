import type { WalletBitcoinOutgoing } from '@dfx.swiss/core';
import { PASSKEY_ERROR_NOT_SENT, PASSKEY_ERROR_PAYMENT_MISMATCH, passkeyErrorCode } from '../wallet/passkey-error-text';
import { passkeyDismissed } from '../wallet/passkey-host';
import { resubmitSellPayment, sendPasskeyPayment } from '../wallet/passkey-payment';
import { getOpenPasskey, keepSwapPayment, type OpenPasskey } from '../wallet/passkey-session';
import { readPasskeyPayment } from '../wallet/passkey-spendable';
import { spedUp } from '../wallet/passkey-speed-up-state';
import { paymentCause, paymentFailure, submitFailureCode } from '../wallet/passkey-submit';
import { createWalletApi, createWalletClient } from '../wallet/wallet-client';
import {
  checkBeforeSigning,
  depositOf,
  isOrderExpired,
  paymentSwap,
  SwapOrderExpiredError,
} from './wallet-swap-deposit';
import { guardSwapPayment, heldSwapPayment, releaseSwapPayment } from './wallet-swap-guard';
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

// wallet-api's words that a payment ended without paying anybody, which stay true whatever was lost before:
// - it never received the signed transaction (PaymentNotSubmitted, PrepareExpired and PrepareNotFound, the outcomes
//   passkey-submit.ts reads);
// - the payment was cancelled and its cancelling replacement is in a block (PaymentCancelled);
// - the network refused the payment (BroadcastRejected) or no node took it within 24 hours (BroadcastFailed). These
//   two are the stored state of the payment's one row at wallet-api, not the answer to one attempt: every submit of the
//   prepared payment, also one after a lost answer or one the package repeated itself, is answered from that row
//   (wallet-api's BitcoinSendService.answer), and its broadcaster counts a node that already has the transaction as
//   broadcast, never as refused (bitcoin-broadcaster.ts, ALREADY_KNOWN). wallet-api's sentence for both says that
//   nothing left the wallet.
const ENDED_UNPAID: readonly string[] = [
  'PaymentNotSubmitted',
  'PrepareExpired',
  'PrepareNotFound',
  'PaymentCancelled',
  'BroadcastRejected',
  'BroadcastFailed',
];
// wallet-api's word that a payment reached its destination as its faster version, which is in a block.
const PAID_AS_FASTER_VERSION = 'PaymentSpedUp';

// wallet-api's ids of a kept signed payment: the ones of its prepare. The signed transaction has that txid (wallet-api
// takes no other), and wallet-api lists the payment in the account under it.
function keptPrepare(failure: unknown): { prepareId?: string; txid?: string } {
  const { prepareId, txid } =
    (failure as { prepared?: { prepare?: { prepareId?: unknown; txid?: unknown } } } | null | undefined)?.prepared
      ?.prepare ?? {};
  return {
    ...(typeof prepareId === 'string' && prepareId !== '' && { prepareId }),
    ...(typeof txid === 'string' && txid !== '' && { txid }),
  };
}
const keptTxid = (failure: unknown): string | undefined => keptPrepare(failure).txid;

// The id of a followed payment without a txid: wallet-api lists no payment under it, so its state stays unknown.
const NO_TXID = '';

// A signed payment whose submit failed.
// - wallet-api allows it again, or its outcome is not known: it is kept and only submitted again.
// - A final refusal of a payment no answer was ever lost for: wallet-api's stored answer, nothing was sent, it is over.
// - A final refusal after a lost answer: the lost attempt may have queued the payment, so a refusal that speaks of the
//   later attempt alone (a confirmation that is used up, for example) does not say that nothing reaches DFX. Only
//   wallet-api's word that the payment ended unpaid ends it (ENDED_UNPAID). Its word that the faster version paid is a
//   sent payment. Everything else keeps the payment and follows it by its ids (`followed`): it is never submitted
//   again and its order is not paid a second time while its end is not known.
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
    releaseSwapPayment(session);
    return { kind: 'sent', paymentId: follow };
  }
  if (!lost || (code !== undefined && ENDED_UNPAID.includes(code))) {
    releaseSwapPayment(session);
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
  // is prepared or signed, whoever asks. The page shows the kept one instead. A payment a reload of the tab left
  // behind counts as well (heldSwapPayment): it is found again by wallet-api's ids of it.
  const held = heldSwapPayment(session);
  if (held) {
    return held.follow === undefined
      ? { kind: 'kept', kept: held }
      : { kind: 'followed', kept: { ...held, follow: held.follow } };
  }
  // The device's own refusal, kept beside the error of the payment, which may reach this page wrapped by the package.
  let refusal: SwapPayResult | undefined;
  // wallet-api's ids of the prepared payment, for the guard that outlasts a reload of the tab (wallet-swap-guard.ts).
  let prepare: { prepareId?: string; txid?: string } = {};
  try {
    const paymentId = await sendPasskeyPayment(
      deposit.destination,
      order.amount,
      (blockchain) => createWalletApi().bitcoinFees(blockchain, session?.token),
      undefined,
      (read, prepared) => {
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
        prepare = keptPrepare({ prepared });
      },
      paymentSwap(pair, order),
      // The check above runs before the passkey prompt or the password sheet, which the person can leave open for any
      // time. This one runs after it, directly before the signature (BitcoinSend's `beforeSign`): an order that ran out
      // meanwhile is not signed, and the package releases the prepared payment. From here on the payment may reach
      // wallet-api whatever becomes of this tab, so what names it is kept across a reload until its end is known.
      () => {
        if (isOrderExpired(order, Date.now())) {
          refusal = { kind: 'expired' };
          return false;
        }
        const { prepareId, txid } = prepare;
        if (session && prepareId && txid) guardSwapPayment(session, { prepareId, txid }, pair, order);
        return true;
      },
    );
    releaseSwapPayment(session);
    return { kind: 'sent', paymentId };
  } catch (error) {
    if (submitFailureCode(error)) return submitFailed(session, { pair, order }, error);
    // Every other failure happened before the signature went to wallet-api: nothing was sent (BitcoinSend's contract).
    releaseSwapPayment(session);
    if (refusal) return refusal;
    if (declined(error)) return { kind: 'cancelled' };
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
    releaseSwapPayment(session);
    return { kind: 'sent', paymentId };
  } catch (error) {
    if (!submitFailureCode(error)) return { kind: 'kept', kept };
    return submitFailed(session, kept, error);
  }
}

// wallet-api's state of the payment to DFX, for the result page. "Did not go out" invites a second swap, so it needs
// wallet-api's word that nothing reaches DFX.
// - A completed cancellation, and the rows `rejected` (the network refused the payment) and `failed` (no node took it
//   within 24 hours): the payment ended unpaid (ENDED_UNPAID above says why these two are the state of the payment and
//   not of one attempt). Should the chain show such a payment after all, wallet-api's chain sync makes its row
//   `confirmed` and sends the event, and the page reads it again.
// - `replaced` names two ends, a cancellation and a faster version in a block (wallet-api's bitcoinSpeedUp), which
//   pays DFX. wallet-api names the faster version (`currentTxid`) only while that feature is on, but it names the
//   cancellation of a payment whatever the feature says. So a replaced payment whose cancellation is not completed
//   (none, refused, or the payment won against it) was replaced by its faster version: DFX is paid, also where
//   `currentTxid` is left out. Only a cancellation that still waits for its block leaves open which of the two it is,
//   and the next event of the payment decides it.
function statusOf(row: WalletBitcoinOutgoing): SwapPaymentStatus {
  if (row.cancellation?.state === 'cancelled') return 'notSent';
  if (row.status === 'confirmed') return 'confirmed';
  if (row.status === 'replaced') {
    return spedUp(row) || row.cancellation?.state !== 'pending' ? 'confirmed' : 'unknown';
  }
  if (row.status === 'rejected' || row.status === 'failed') return 'notSent';
  // On its way, also while a faster version or a cancellation waits for its block.
  return 'sent';
}

// wallet-api's stored outcome of a prepared payment (`outcome(prepareId)`, a submit without a signed transaction), for a
// followed payment the account answer does not list: `sent` once wallet-api has it, `notSent` with its word that it
// ended unpaid (a payment it never received is ended by this very question, which is right for a payment that is never
// submitted again), `confirmed` when it paid as its faster version. Undefined without an id or an unlocked wallet; an
// answer that names no end rejects, like a read without an answer.
async function outcomeOf(
  session: OpenPasskey | undefined,
  prepareId: string | undefined,
): Promise<SwapPaymentStatus | undefined> {
  if (!session?.keys || prepareId === undefined) return undefined;
  try {
    await createWalletClient().bitcoinSend(session, session.keys).outcome(prepareId);
    return 'sent';
  } catch (error) {
    const code = (error as Coded)?.code;
    if (code === PAID_AS_FASTER_VERSION) return 'confirmed';
    if (typeof code === 'string' && ENDED_UNPAID.includes(code)) return 'notSent';
    throw error;
  }
}

// Undefined: wallet-api answered and names no state of such a payment (or no wallet is open). A read wallet-api did not
// answer rejects instead: it says nothing about the payment, and the result page repeats it.
// A followed payment the account answer does not list (wallet-api may never have received it, or its list no longer
// reaches that far) is asked for by the id of its prepare, which wallet-api answers for every payment it prepared.
export async function bitcoinSwapStatus(paymentId: string): Promise<SwapPaymentStatus | undefined> {
  const session = getOpenPasskey();
  const held = heldSwapPayment(session);
  const followed = held?.follow === paymentId ? held : undefined;
  const row = paymentId === NO_TXID ? undefined : await readPasskeyPayment(paymentId);
  const status = row
    ? statusOf(row)
    : followed && (await outcomeOf(session, followed.prepareId ?? keptPrepare(followed.failure).prepareId));
  // The end of a followed payment, in the chain (itself or its faster version) or unpaid: it is kept no longer, and the
  // page is free again.
  if (followed && (status === 'confirmed' || status === 'notSent') && heldSwapPayment(session)?.follow === paymentId) {
    releaseSwapPayment(session);
  }
  return status || undefined;
}

// wallet-api's word about a kept payment that waits for Try again, read with every event of the open wallet: the
// payment may have been queued by the attempt whose answer was lost, and then it goes its way (or ends) without a
// further click. `sent`: wallet-api has it on its way or in a block. `failed`: it ended unpaid. Undefined while
// wallet-api lists no such payment or names no end of it: it stays kept. A read without an answer rejects.
export async function bitcoinKeptOutcome(kept: KeptSwap): Promise<SwapPayResult | undefined> {
  const txid = keptTxid(kept.failure);
  if (kept.follow !== undefined || txid === undefined) return undefined;
  const row = await readPasskeyPayment(txid);
  if (!row) return undefined;
  const status = statusOf(row);
  const session = getOpenPasskey();
  // Only while exactly this payment is still the kept one (a Try again may have settled it meanwhile).
  const held = heldSwapPayment(session);
  if (!held || held.follow !== undefined || keptTxid(held.failure) !== txid) return undefined;
  if (status === 'sent' || status === 'confirmed') {
    releaseSwapPayment(session);
    return { kind: 'sent', paymentId: txid };
  }
  if (status === 'notSent') {
    releaseSwapPayment(session);
    return { kind: 'failed', text: PASSKEY_ERROR_NOT_SENT };
  }
  return undefined;
}
