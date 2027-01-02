import type { WalletBitcoinOutgoing } from '@dfx.swiss/core';
import { PASSKEY_ERROR_NOT_SENT, PASSKEY_ERROR_PAYMENT_MISMATCH, passkeyErrorCode } from '../wallet/passkey-error-text';
import { passkeyDismissed } from '../wallet/passkey-host';
import { PASSKEY_PAYMENT_IN_FLIGHT, resubmitSellPayment, sendPasskeyPayment } from '../wallet/passkey-payment';
import {
  getOpenPasskey,
  keepSwapPayment,
  noteSwapPaymentSent,
  sameSession,
  swapPaymentSent,
  type OpenPasskey,
} from '../wallet/passkey-session';
import { loadPasskeyPayment, readPasskeySwapPayments } from '../wallet/passkey-spendable';
import { spedUp } from '../wallet/passkey-speed-up-state';
import {
  PAYMENT_MAY_HAVE_BEEN_SENT,
  paymentCause,
  paymentFailure,
  sentNotFinal,
  submitFailureCode,
} from '../wallet/passkey-submit';
import { createWalletApi, createWalletClient } from '../wallet/wallet-client';
import {
  assetIdOf,
  checkBeforeSigning,
  depositOf,
  isOrderExpired,
  paymentSwap,
  SwapOrderExpiredError,
} from './wallet-swap-deposit';
import { heldSwapPayment, releaseSwapPayment, watchSwapSession } from './wallet-swap-guard';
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
// - the payment was cancelled and its cancelling replacement is in a block (PaymentCancelled).
const ENDED_UNPAID: readonly string[] = [
  'PaymentNotSubmitted',
  'PrepareExpired',
  'PrepareNotFound',
  'PaymentCancelled',
];
// wallet-api's word that a payment reached its destination as its faster version, which is in a block.
const PAID_AS_FASTER_VERSION = 'PaymentSpedUp';
// wallet-api's words that the network did not accept the last attempt to send a payment it had taken (its rows
// `rejected` and `failed`). That never proves that no node has the transaction: it can still be confirmed
// (passkey-submit.ts, PAYMENT_NOT_FINAL). So the payment is neither done nor unsent, and its order is not paid a second time. The payment
// way itself answers a submit so refused as sent and keeps the payment's row (checkedSubmit); here the codes only
// reach the question for a stored outcome (outcomeOf).
const NOT_FINAL: readonly string[] = ['BroadcastRejected', 'BroadcastFailed'];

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

// The payment went out and this tab knows it: it is kept no longer, and the tab remembers its txid for the session, so
// that wallet-api's list of the swap payments on their way (restoreBitcoinSwap) does not hand it back as one the tab
// does not know.
// A payment whose session is not the open one any more (`stillOpen`, watchSwapSession) leaves nothing in the session
// that is open by then, also not in one opened again with the same token and passkey: that one asks wallet-api's list.
function sentAs(
  session: OpenPasskey | undefined,
  paymentId: string,
  stillOpen: () => boolean = () => true,
): SwapPayResult {
  if (stillOpen()) {
    releaseOwnPayment(session, paymentId);
    noteSwapPaymentSent(session, paymentId);
  }
  return { kind: 'sent', paymentId };
}

// Ends what the session keeps for a payment that ended. A payment found again in wallet-api's list meanwhile (the page
// asked while this one ran) is another payment unless it is followed under the txid of this one: it stays kept, and
// the page shows it when it opens next.
function releaseOwnPayment(session: OpenPasskey | undefined, paymentId?: string): void {
  const held = heldSwapPayment(session);
  if (held && held.follow !== undefined && held.follow !== paymentId) return;
  releaseSwapPayment(session);
}

const heldResult = (held: KeptSwap): SwapPayResult =>
  held.follow === undefined
    ? { kind: 'kept', kept: held }
    : { kind: 'followed', kept: { ...held, follow: held.follow } };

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
  stillOpen: () => boolean,
): SwapPayResult {
  const { text, retry } = paymentFailure(error);
  const lost = swap.lost === true || submitFailureCode(error) === 'submit-unknown';
  const { pair, order } = swap;
  if (!session || !stillOpen()) {
    // No open wallet keeps anything, and neither does a wallet whose session ended while the payment was submitted,
    // also when a session with the same token and passkey is open again by now (watchSwapSession): its next session
    // finds the payment in wallet-api's list. After a lost answer the outcome is unknown, which the page says as such.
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
    return sentAs(session, follow, stillOpen);
  }
  // The network did not accept the last attempt (NOT_FINAL): the payment can still be confirmed, so it is followed
  // whatever was lost before, and never ended as unsent.
  const open = code !== undefined && NOT_FINAL.includes(code);
  if (!open && (!lost || (code !== undefined && ENDED_UNPAID.includes(code)))) {
    releaseOwnPayment(session);
    return { kind: 'failed', text };
  }
  const kept = { pair, order, text, failure: swap.failure ?? error, lost: true, follow };
  keepSwapPayment(session, kept);
  return { kind: 'followed', kept };
}

export async function payBitcoinSwap(pair: SwapPair, order: SwapOrder): Promise<SwapPayResult> {
  const deposit = depositOf(order, 'bitcoin');
  // The payment names its order to wallet-api (paymentSwap), and only by that mark is it found again after a reload of
  // the tab (restoreBitcoinSwap). An order without a public id cannot be marked, so it is never paid.
  const swap = paymentSwap(pair, order);
  if (!deposit || !swap) return MISMATCH;
  if (isOrderExpired(order, Date.now())) return { kind: 'expired' };
  const session = getOpenPasskey();
  // The payment belongs to the session that is open now: every later step asks whether it still is (watchSwapSession).
  const stillOpen = watchSwapSession(session);
  // One signed payment at a time: while the open wallet keeps one (to submit it again, or to follow it), nothing new
  // is prepared or signed, whoever asks. The page shows the kept one instead. A payment on its way that this tab does
  // not know counts as well (the tab was loaded again, or the submit of a tab before it reached wallet-api only after
  // the page had read the list): wallet-api's list names it, and it is read before every payment, directly before
  // anything is prepared.
  // - Without its answer nothing is prepared.
  // - The answer belongs to the session that asked: when another session is open by then, nothing is prepared either,
  //   as its list was not read.
  // - A payment on its way to a target this pair does not name cannot be shown as the kept one here, and nothing is
  //   paid beside it: the payment ends with the sentence of a payment that is still being sent.
  let held = heldSwapPayment(session);
  if (!held && session) {
    let read: SwapPaymentsOnTheirWay | undefined;
    try {
      read = await swapPaymentsOnTheirWay(session, [pair]);
    } catch {
      return { kind: 'failed', text: PASSKEY_ERROR_NOT_SENT };
    }
    if (!read || !stillOpen()) return { kind: 'failed', text: PASSKEY_ERROR_NOT_SENT };
    if (!read.kept && read.other) return { kind: 'failed', text: PASSKEY_PAYMENT_IN_FLIGHT };
    held = read.kept;
  }
  if (held) return heldResult(held);
  // The device's own refusal, kept beside the error of the payment, which may reach this page wrapped by the package.
  let refusal: SwapPayResult | undefined;
  // The fees, the prepare and the confirmation take time, in which the wallet can be locked, signed out or opened
  // again, and in which the page can find a payment on its way in wallet-api's list (restoreBitcoinSwap) and keep it.
  // So the same two questions are asked again after the fees (before anything is prepared), before the confirmation
  // and directly before the signature: nothing is prepared or signed for a session that is not the open one any more,
  // also not with the keys of the session that is open by then, and nothing beside a payment the session keeps by
  // then, which the page shows instead.
  const goOn = (): boolean => {
    if (!stillOpen()) {
      refusal = { kind: 'failed', text: PASSKEY_ERROR_NOT_SENT };
      return false;
    }
    const found = heldSwapPayment(session);
    if (found) refusal = heldResult(found);
    return !found;
  };
  try {
    const paymentId = await sendPasskeyPayment(
      deposit.destination,
      order.amount,
      async (blockchain) => {
        const fees = await createWalletApi().bitcoinFees(blockchain, session?.token);
        if (!goOn()) throw new Error(PASSKEY_ERROR_NOT_SENT);
        return fees;
      },
      undefined,
      (read) => {
        if (!goOn()) throw new Error(PASSKEY_ERROR_NOT_SENT);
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
      swap,
      // The check above runs before the passkey prompt or the password sheet, which the person can leave open for any
      // time. This one runs after it, directly before the signature (BitcoinSend's `beforeSign`): an order that ran out
      // meanwhile is not signed, and the package releases the prepared payment. From here on the payment may reach
      // wallet-api whatever becomes of this tab; a tab loaded again finds it in wallet-api's list (restoreBitcoinSwap).
      () => {
        if (!goOn()) return false;
        if (isOrderExpired(order, Date.now())) {
          refusal = { kind: 'expired' };
          return false;
        }
        return true;
      },
    );
    return sentAs(session, paymentId, stillOpen);
  } catch (error) {
    if (submitFailureCode(error)) return submitFailed(session, { pair, order }, error, stillOpen);
    // Every other failure happened before the signature went to wallet-api: nothing was sent (BitcoinSend's contract).
    // This payment kept nothing (it started only because nothing was kept), so nothing is released: a payment the
    // page found in wallet-api's list meanwhile stays kept.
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
  const stillOpen = watchSwapSession(session);
  try {
    const paymentId = await resubmitSellPayment(kept.failure);
    return sentAs(session, paymentId, stillOpen);
  } catch (error) {
    if (!submitFailureCode(error)) return { kind: 'kept', kept };
    return submitFailed(session, kept, error, stillOpen);
  }
}

// wallet-api's state of the payment to DFX, for the result page. "Did not go out" invites a second swap, so it needs
// wallet-api's word that nothing reaches DFX.
// - A completed cancellation: the payment ended unpaid.
// - The rows `rejected` and `failed` do not say whether DFX is paid (NOT_FINAL above): the payment can still be
//   confirmed, and wallet-api's chain sync then makes its row `confirmed` and sends the event, and the page reads it
//   again. Until then the page promises nothing and offers no second payment for it.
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
  if (sentNotFinal(row)) return 'unknown';
  // On its way, also while a faster version or a cancellation waits for its block.
  return 'sent';
}

// A payment of a swap that is on its way and that this tab does not know: the tab was loaded again while a payment was
// signed, submitted or kept, and its memory is gone. Nothing about a payment is stored on the device; wallet-api's list
// of the account names every payment the wallet sent for a swap (`swap` on the row, with the order's public id, the
// target and the estimated amount), so the payment is found there, kept for the session and followed by its txid until
// wallet-api names its end. Meanwhile no second order is paid. It has no signed transaction any more: it is never
// submitted again.
// - A payment wallet-api never received has no row: nothing was sent, and nothing is kept.
// - A payment this tab saw go out itself (sentAs) is not handed back: the page said "Sent to DFX" for it already.
// - A payment whose target no pair of `pairs` names is left to the history: the page could not show it. It is on its
//   way all the same, so no payment is made beside it (payBitcoinSwap).
// - A payment wallet-api names `rejected` or `failed` is left to the history as well, which shows it as open and asks
//   not to pay again: its row stays so for good unless the chain shows it after all, and kept here it would hold the
//   page in every later session.
// Answers the payment the session keeps afterwards, also one it kept before. A read wallet-api did not answer rejects.
export async function restoreBitcoinSwap(pairs: readonly SwapPair[]): Promise<KeptSwap | undefined> {
  const session = getOpenPasskey();
  if (!session) return undefined;
  return heldSwapPayment(session) ?? (await swapPaymentsOnTheirWay(session, pairs))?.kept;
}

// What wallet-api's list says of the swap payments of `session` that are on their way and that this tab does not know:
// the first one a pair of `pairs` names, kept for the session from then on (`kept`, also a payment of this tab that
// was kept while the list was read), and whether one is on its way to a target no pair names (`other`).
interface SwapPaymentsOnTheirWay {
  kept?: KeptSwap;
  other: boolean;
}

// Undefined when `session` is not the open one any more once wallet-api answered: the answer belongs to the session
// that asked, and nothing is kept for another one.
async function swapPaymentsOnTheirWay(
  session: OpenPasskey,
  pairs: readonly SwapPair[],
): Promise<SwapPaymentsOnTheirWay | undefined> {
  const rows = (await readPasskeySwapPayments()) ?? [];
  if (!sameSession(getOpenPasskey(), session)) return undefined;
  // A payment of this tab may have been kept meanwhile.
  const kept = heldSwapPayment(session);
  if (kept) return { kept, other: false };
  let other = false;
  for (const row of rows) {
    const status = statusOf(row);
    if (!row.swap || swapPaymentSent(session, row.txid) || sentNotFinal(row)) continue;
    if (status !== 'sent' && status !== 'unknown') continue;
    const target = row.swap.targetAssetId;
    const pair = pairs.find((candidate) => candidate.payment === 'bitcoin' && assetIdOf(candidate.target) === target);
    if (!pair) {
      other = true;
      continue;
    }
    const restored: KeptSwap = {
      pair,
      order: restoredOrder(pair, row.amount, row.swap),
      text: PAYMENT_MAY_HAVE_BEEN_SENT,
      failure: undefined,
      lost: true,
      follow: row.txid,
      ...(row.prepareId && { prepareId: row.prepareId }),
    };
    keepSwapPayment(session, restored);
    return { kept: restored, other };
  }
  return { other };
}

// What the result page shows of the order of a payment found again: the amount sent (sats of wallet-api's row, in BTC)
// and the amount DFX estimated, as the payment named them to wallet-api. The order itself is not known any more and is
// never paid or shown for review again, so its other fields are not filled.
function restoredOrder(pair: SwapPair, sats: number, swap: { orderUid: string; targetAmount: string }): SwapOrder {
  return {
    uid: swap.orderUid,
    sourceAsset: { id: pair.source.dfxAssetId },
    targetAsset: { id: pair.target.dfxAssetId },
    amount: sats / 1e8,
    estimatedAmount: Number(swap.targetAmount),
    isValid: false,
  } as SwapOrder;
}

// wallet-api's stored outcome of a prepared payment (`outcome(prepareId)`, a submit without a signed transaction), for a
// followed payment the account answer does not list: `sent` once wallet-api has it, `notSent` with its word that it
// ended unpaid (a payment it never received is ended by this very question, which is right for a payment that is never
// submitted again), `confirmed` when it paid as its faster version, `unknown` when the network did not accept its last
// attempt (NOT_FINAL). Undefined without an id or an unlocked wallet; an answer that names no state rejects, like a
// read without an answer.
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
    if (typeof code === 'string' && NOT_FINAL.includes(code)) return 'unknown';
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
  const row = paymentId === NO_TXID ? undefined : await loadPasskeyPayment(paymentId);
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
// further click. `sent`: wallet-api has it on its way or in a block, or took it and names it `rejected` or `failed`
// (nothing is left to submit, and the result page shows its open outcome). `failed`: it ended unpaid. Undefined while
// wallet-api lists no such payment or names no end of it: it stays kept. A read without an answer rejects.
export async function bitcoinKeptOutcome(kept: KeptSwap): Promise<SwapPayResult | undefined> {
  const txid = keptTxid(kept.failure);
  if (kept.follow !== undefined || txid === undefined) return undefined;
  const row = await loadPasskeyPayment(txid);
  if (!row) return undefined;
  const status = statusOf(row);
  const session = getOpenPasskey();
  // Only while exactly this payment is still the kept one (a Try again may have settled it meanwhile).
  const held = heldSwapPayment(session);
  if (!held || held.follow !== undefined || keptTxid(held.failure) !== txid) return undefined;
  if (status === 'sent' || status === 'confirmed' || sentNotFinal(row)) return sentAs(session, txid);
  if (status === 'notSent') {
    releaseSwapPayment(session);
    return { kind: 'failed', text: PASSKEY_ERROR_NOT_SENT };
  }
  return undefined;
}
