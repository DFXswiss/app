import type { ApiException, WalletApiRefusal, WalletSubmitConfirmation } from '@dfx.swiss/core';
import { PASSKEY_ERROR_NOT_SENT, passkeyErrorText } from './passkey-error-text';
import { passkeyMessage } from './passkey-host';
import type { BitcoinSubmitFailure } from './wallet-client';

// BitcoinSend reports a failure after signing as a BitcoinSubmitError with the code `submit-unknown` (it may have
// been broadcast) or `submit-refused` (wallet-api refused it, nothing was broadcast). It keeps the prepared payment
// and the signed transaction; its contract is to retry with submit() of that payment, never with send().
export const PAYMENT_MAY_HAVE_BEEN_SENT = 'The payment may have been sent.';
export const PAYMENT_RESUBMIT_HINT = 'Try again submits this same payment again.';
export const PAYMENT_REFUSED = 'The payment was refused.';

export type SubmitFailureCode = BitcoinSubmitFailure['code'];
// wallet-api's refusal as the package reads it: the sentence for the user and whether the same request can succeed.
export type PaymentRefusal = Pick<WalletApiRefusal, 'userMessage' | 'retryable'>;

// The fields the package puts on wallet-api's refusal: `BitcoinSubmitError.refusal` (WalletApiRefusal) and the
// ApiException of a refused prepare or outcome request carry both, or neither (a code outside wallet-api's catalog).
function refusalFields(value: unknown): PaymentRefusal | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const { userMessage, retryable } = value as Partial<Pick<ApiException, 'userMessage' | 'retryable'>>;
  return typeof userMessage === 'string' && userMessage.trim() !== '' && typeof retryable === 'boolean'
    ? { userMessage, retryable }
    : undefined;
}

// The documented code of such a failure, read from the error itself.
export function submitFailureCode(error: unknown): SubmitFailureCode | undefined {
  const code = typeof error === 'object' && error !== null ? (error as { code?: unknown }).code : undefined;
  return code === 'submit-unknown' || code === 'submit-refused' ? code : undefined;
}

// The reason of a refused submit that came without wallet-api's sentence: BitcoinSend keeps wallet-api's ApiException
// as the cause. Its message only repeats wallet-api's code, so the reason is the text of that code (M-14), or nothing
// when the code has no text of its own.
export function refusalDetail(error: unknown): string | undefined {
  const cause = typeof error === 'object' && error !== null ? (error as { cause?: unknown }).cause : undefined;
  return cause === undefined ? undefined : passkeyErrorText(cause);
}

// wallet-api's refusal of a payment request, when it sent one: a BitcoinSubmitError carries it as `refusal`, a refused
// prepare or outcome request is wallet-api's answer itself.
export function paymentRefusal(error: unknown): PaymentRefusal | undefined {
  if (typeof error !== 'object' || error === null) return undefined;
  return refusalFields((error as { refusal?: unknown }).refusal) ?? refusalFields(error);
}

// The cause of a wallet payment that failed before signing, on the sell pages (/wallet/sell, /sell-info): wallet-api's
// sentence, else the text of the error's code (for example the device's refusals before the signature), else nothing,
// and the page shows its general failure.
export function paymentCause(error: unknown): string | undefined {
  return paymentRefusal(error)?.userMessage ?? passkeyErrorText(error);
}

// What the wallet shows for a failed payment request and whether it offers to send the same request again. wallet-api
// decides both where it sent them: the text is its `userMessage` and the retry its `retryable`. Without its sentence
// the text is the one of the error's code (M-14, passkeyMessage: the code table, the status texts, else the general
// sentence), never the code itself.
// - `submit-unknown`: the outcome is not known. The kept signed payment is submitted again (the package's protocol).
//   When wallet-api answered the last attempt (for example a retryable refusal that outlasted the attempts), its
//   sentence is shown, as the package asks ("Show `refusal.userMessage` when there is one").
// - `submit-refused`: wallet-api's stored answer for this payment.
// - anything else (a refused prepare, an error of this device): no signed payment exists, so there is nothing to
//   submit again; the caller starts over.
export interface PaymentFailure {
  text: string;
  retry: boolean;
}

// The text of a failed wallet-api request that is no payment (for example the account answer): wallet-api's sentence
// for the user, else the text of the error's code (M-14), never the code or a raw message.
export function walletAnswerText(error: unknown): string {
  return paymentRefusal(error)?.userMessage ?? passkeyMessage(error);
}

// wallet-api's refusals of the passkey confirmation at submit. Their sentence says that nothing was sent, which holds only
// when no earlier attempt of the payment was lost: after one, the package keeps the outcome unknown (`submit-unknown`,
// DFXswiss/packages#358), because that attempt may have been queued and used the confirmation up.
const CONFIRMATION_REFUSALS = new Set(['TransactionConfirmationRequired', 'TransactionConfirmationInvalid']);

// The code of wallet-api's refusal a submit failure (an object, submitFailureCode) carries.
function refusalCode(error: unknown): string | undefined {
  const code = (error as { refusal?: { code?: unknown } | null }).refusal?.code;
  return typeof code === 'string' ? code : undefined;
}

// What a retry needs of the BitcoinSend that kept the payment.
export interface KeptPaymentSender<P, S> {
  submit(
    prepared: P,
    signed: S,
    options: { outcomeUnknown?: boolean; confirmation?: WalletSubmitConfirmation },
  ): Promise<{ txid: string; alreadySubmitted?: boolean }>;
  outcome(prepareId: string): Promise<{ txid: string }>;
}

// The kept parts of a failed submit (BitcoinSubmitError).
export interface KeptSubmitFailure<P, S> {
  code: SubmitFailureCode;
  prepared: P;
  signed: S;
  refusal?: unknown;
  // The confirmation the payment was signed after: a passkey session's assertion or an e-mail session's signature.
  confirmation?: WalletSubmitConfirmation;
}

// wallet-api's answers of `outcome(prepareId)` that nothing was ever queued (DFXswiss/wallet-api#176, BitcoinSendService
// outcome): 409 PaymentNotSubmitted (it never received the signed transaction and has ended the prepared payment now),
// 410 PrepareExpired (it expired so) and 404 PrepareNotFound (no such payment, swept a day after it expired). Only
// wallet-api broadcasts, so nothing was sent, and none of them can turn into a sent payment later.
const NOT_SENT_OUTCOMES = new Set(['PaymentNotSubmitted', 'PrepareExpired', 'PrepareNotFound']);
// wallet-api's answers of `outcome(prepareId)` that the payment was queued and ended without paying anybody: 409
// PaymentCancelled (its cancelling replacement is in a block), 422 BroadcastRejected (the network refused it) and 502
// BroadcastFailed (no node took it within 24 hours). They are the stored state of the payment's one row, not of one
// attempt (wallet-api's BitcoinSendService.answer; its broadcaster counts a node that already has the transaction as
// broadcast), so they are final like the ones above: asking again gets the same answer.
const ENDED_OUTCOMES = new Set(['PaymentCancelled', 'BroadcastRejected', 'BroadcastFailed']);
// wallet-api's answer that the payment reached its recipient as its faster version, which is in a block (409
// PaymentSpedUp, with that version's txid as `replacedBy`): a paid payment, never a refusal of it.
const PAID_OUTCOME = 'PaymentSpedUp';

const TXID = /^[0-9a-fA-F]{64}$/;

// The txid under which a payment that was paid as its faster version stands in the chain: `replacedBy` of wallet-api's
// answer (on the answer itself, or on the refusal or the cause the package attaches), else the payment's own txid.
function paidTxid(answer: unknown, prepare: { txid?: unknown }): string {
  const parts = answer as {
    replacedBy?: unknown;
    refusal?: { replacedBy?: unknown };
    cause?: { replacedBy?: unknown };
  };
  const named = [parts, parts?.refusal, parts?.cause].find(
    (part) => typeof part?.replacedBy === 'string' && TXID.test(part.replacedBy),
  );
  return (named?.replacedBy as string | undefined) ?? (typeof prepare.txid === 'string' ? prepare.txid : '');
}

// The final refusal of a kept payment whose outcome names its end: `submit-refused` with wallet-api's refusal (its code,
// its sentence, never retryable) and the answer as its cause, as BitcoinSend reports a final refusal, so every page
// ends the payment. A wallet-api that sends no sentence gets the app's "The payment was not sent. Please start it
// again." for an outcome that nothing was sent, and the text of the answer's code for a payment that ended otherwise.
function endedFailure<P, S>(
  failure: KeptSubmitFailure<P, S>,
  answer: unknown,
  code: string,
): KeptSubmitFailure<P, S> & Error & { cause: unknown } {
  const userMessage =
    paymentRefusal(answer)?.userMessage ??
    (NOT_SENT_OUTCOMES.has(code) ? PASSKEY_ERROR_NOT_SENT : passkeyMessage(answer));
  return Object.assign(new Error(userMessage), {
    code: 'submit-refused' as const,
    prepared: failure.prepared,
    signed: failure.signed,
    refusal: { code, userMessage, retryable: false },
    cause: answer,
  });
}

// Try again of a kept signed payment, as the package asks (BitcoinSend.submit, DFXswiss/packages#358): after a lost
// answer whose retry found the passkey confirmation refused, the lost attempt may have been queued, so wallet-api is
// asked for the payment's outcome (`outcome(prepareId)`) instead of a second submit. Queued, broadcast or confirmed: the
// payment was sent, and it is answered like an accepted repeat. The outcome's answers that nothing was ever queued
// (NOT_SENT_OUTCOMES): the payment is over; a final refusal of it is thrown (`submit-refused`, endedFailure), which
// every page shows with wallet-api's sentence and without Try again: the person starts over. The outcome's answers that
// the payment was queued and ended unpaid (ENDED_OUTCOMES: cancelled, refused by the network, never taken by a node)
// are thrown the same way, with wallet-api's code on the refusal; the old failure is never thrown again for them, or
// Try again would ask for ever. Only an outcome that cannot be read (no answer, or an answer that names no end of the
// payment) keeps the failure as it was: the payment may have been sent, and Try again asks again. Every other failure
// submits the same signed payment again with its confirmation.
// A payment that was paid as its faster version (PAID_OUTCOME, from the outcome or from the submit itself) is answered
// like an accepted repeat, under the txid of that version: the recipient has the money, so no page may take it for a
// refusal and offer the order for a second payment.
export async function retryKeptPayment<P extends { prepare: { prepareId: string; txid?: unknown } }, S>(
  sender: KeptPaymentSender<P, S>,
  failure: KeptSubmitFailure<P, S>,
): Promise<{ txid: string; alreadySubmitted?: boolean }> {
  const { prepare } = failure.prepared;
  if (failure.code === 'submit-unknown' && CONFIRMATION_REFUSALS.has(refusalCode(failure) ?? '')) {
    let answer: { txid: string };
    try {
      answer = await sender.outcome(prepare.prepareId);
    } catch (error) {
      const code = (error as { code?: unknown } | null)?.code;
      if (code === PAID_OUTCOME) return { txid: paidTxid(error, prepare), alreadySubmitted: true };
      if (typeof code === 'string' && (NOT_SENT_OUTCOMES.has(code) || ENDED_OUTCOMES.has(code))) {
        throw endedFailure(failure, error, code);
      }
      throw failure;
    }
    return { txid: answer.txid, alreadySubmitted: true };
  }
  try {
    return await sender.submit(failure.prepared, failure.signed, {
      outcomeUnknown: failure.code === 'submit-unknown',
      ...(failure.confirmation ? { confirmation: failure.confirmation } : {}),
    });
  } catch (error) {
    if (submitFailureCode(error) === 'submit-refused' && paidCode(error) === PAID_OUTCOME) {
      return { txid: paidTxid(error, prepare), alreadySubmitted: true };
    }
    throw error;
  }
}

// wallet-api's code of a refused submit, on its refusal or on the answer the package keeps as the cause.
function paidCode(error: unknown): string | undefined {
  const { refusal, cause } = error as { refusal?: { code?: unknown } | null; cause?: { code?: unknown } | null };
  const code = refusal?.code ?? cause?.code;
  return typeof code === 'string' ? code : undefined;
}

export function paymentFailure(error: unknown): PaymentFailure {
  const code = submitFailureCode(error);
  const refusal = paymentRefusal(error);
  if (code === 'submit-unknown') {
    const sentence = CONFIRMATION_REFUSALS.has(refusalCode(error) ?? '') ? undefined : refusal?.userMessage;
    return { text: sentence ?? PAYMENT_MAY_HAVE_BEEN_SENT, retry: true };
  }
  if (refusal) return { text: refusal.userMessage, retry: code === 'submit-refused' && refusal.retryable };
  if (code === 'submit-refused') return { text: PAYMENT_REFUSED, retry: false };
  return { text: passkeyMessage(error), retry: false };
}
