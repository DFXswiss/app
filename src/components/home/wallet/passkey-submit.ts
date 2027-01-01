import type { ApiException, WalletApiRefusal, WalletSubmitConfirmation } from '@dfx.swiss/core';
import { PASSKEY_ERROR_NOT_SENT, PASSKEY_ERROR_PREPARE_ENDED, passkeyErrorText } from './passkey-error-text';
import { passkeyMessage } from './passkey-host';
import type { BitcoinSubmitFailure } from './wallet-client';

// BitcoinSend reports a failure after signing as a BitcoinSubmitError with the code `submit-unknown` (it may have
// been broadcast) or `submit-refused` (wallet-api refused it; not broadcast unless paymentAlreadyOut). It keeps the prepared payment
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

// The answers that a prepared payment can no longer be sent: wallet-api's 410 PrepareExpired (whatever ended it: a newer
// prepare, a newer version of the payment, a spent input, a fee that is too low, or the time limit of an older
// wallet-api) and 404 PrepareNotFound (it was cleaned up), and the same refusal of the package on this device.
const PREPARE_ENDED = new Set(['PrepareExpired', 'PrepareNotFound', 'prepare-expired']);

// On the review of a payment the app prepared again after such an answer. It is prepared again once; when the same
// happens to the payment prepared again, the failure is shown and the person decides.
export const PREPARED_AGAIN = 'This payment had to be prepared again. Nothing was sent. Check it and confirm again.';
// Beside it: what differs from the payment confirmed before.
export const FEE_CHANGED_NOTE = 'The network fee changed from {{from}} to {{to}}.';
export const AMOUNT_CHANGED_NOTE = 'The amount changed from {{from}} to {{to}}.';

// What ended the prepared payment, by wallet-api's `reason` beside its refusal (DFXswiss/wallet-api#430). The sentences
// hold for a payment, a cancellation, a speed-up and a sale. `released`, a reason this app does not know and an answer
// without one (an older wallet-api, or a wallet package that does not pass it on) add no sentence.
export const ENDED_SUPERSEDED_NOTE = 'A newer payment was prepared in this wallet, for example on another device.';
export const ENDED_INPUTS_SPENT_NOTE = 'Another payment already used the Bitcoin chosen for it.';
export const ENDED_FEE_TOO_LOW_NOTE = 'The Bitcoin network no longer accepts the previous network fee.';
const ENDED_NOTES = new Map<unknown, string>([
  ['superseded', ENDED_SUPERSEDED_NOTE],
  ['inputsSpent', ENDED_INPUTS_SPENT_NOTE],
  ['feeTooLow', ENDED_FEE_TOO_LOW_NOTE],
]);

// The reason on the refusal itself, on the refusal of a submit, or on the cause (the package's `prepare-expired`, a
// confirmation that failed).
function endReason(error: unknown): unknown {
  type Reasoned = { reason?: unknown } | null | undefined;
  const parts = error as (Reasoned & { refusal?: Reasoned; cause?: Reasoned }) | null | undefined;
  return [parts, parts?.refusal, parts?.cause].map((part) => part?.reason).find((reason) => typeof reason === 'string');
}

/** The sentence on what ended the prepared payment, for a payment of which prepareEnded or sendEnded is true. */
export function endedNote(error: unknown): string | undefined {
  return ENDED_NOTES.get(endReason(error));
}

// The code that ended a payment: the error's own, that of the refusal of a submit, or that of the cause of a
// confirmation that failed after the signature (`confirmation-failed`). None for an unknown outcome. The
// package's `prepare-expired` carries wallet-api's refusal (DFXswiss/packages#451), whose code decides then: the
// end of the quote of a payment request (410 `OpenCryptoPayExpired`) comes as `prepare-expired` too, and the same
// payment prepared again would only meet the ended quote. That payment is shown as failed and starts anew.
function endCode(error: unknown): unknown {
  const failure = submitFailureCode(error);
  if (failure === 'submit-unknown' || typeof error !== 'object' || error === null) return undefined;
  const own = (error as { code?: unknown }).code;
  const refused = refusalCode(error) ?? (error as { cause?: { code?: unknown } | null }).cause?.code;
  if (own === 'prepare-expired') return refused ?? own;
  return failure === 'submit-refused' || own === 'confirmation-failed' ? refused : own;
}

// Whether a payment failed only because its prepared payment can no longer be sent, so that nothing was sent and it can
// be prepared again: before the signature, or as wallet-api's final refusal of the submit (`submit-refused`). An unknown
// outcome (`submit-unknown`) is never that, whatever refusal it carries: that payment may be on its way, so it is asked
// for its outcome and never prepared again. The app reads no clock for this; only the answer decides.
export function prepareEnded(error: unknown): boolean {
  const code = endCode(error);
  return typeof code === 'string' && PREPARE_ENDED.has(code);
}

// The node's refusals at the submit (422 BroadcastRejected) that end the prepared payment: its fee is too low, or another
// transaction already spends its coins.
const REJECTED_ENDED = new Set<unknown>(['feeTooLow', 'inputsSpent']);

// The same for the first submit of a payment, where these refusals of the node also mean that nothing was sent. Never for
// Try again of a kept payment: wallet-api sends a payment that dropped out of the mempool again and gives the same answer
// when the node refuses it then, although the network had it before and may still confirm it. Preparing that one again
// could pay twice.
export function sendEnded(error: unknown): boolean {
  return prepareEnded(error) || (endCode(error) === 'BroadcastRejected' && REJECTED_ENDED.has(endReason(error)));
}

// wallet-api's answers that the transaction of a payment is or may be out already (DFXswiss/wallet-api#430): it was
// submitted (409 PrepareAlreadySubmitted, before the signature), it was sped up and the faster version is in a block (409
// PaymentSpedUp, at the submit), the prepare built exactly a transaction that was sent before (409 PaymentUnresolved
// with `reason` `alreadySent`), or the network had taken it and now refuses it, so that it may still be confirmed (422
// BroadcastRejected with `reason` `refusedAfterSent`). No page prepares such a payment again by itself, and a page of one
// order offers no second payment of it.
const ALREADY_OUT = new Set<unknown>(['PrepareAlreadySubmitted', 'PaymentSpedUp']);
const ALREADY_OUT_REASONS = new Map<unknown, string>([
  ['PaymentUnresolved', 'alreadySent'],
  ['BroadcastRejected', 'refusedAfterSent'],
]);

export function paymentAlreadyOut(error: unknown): boolean {
  const code = endCode(error);
  const reason = ALREADY_OUT_REASONS.get(code);
  return ALREADY_OUT.has(code) || (reason !== undefined && endReason(error) === reason);
}

// The same, or the payment was cancelled in a block (409 PaymentCancelled, its coins are back): the payment has an end
// of its own, so no page calls it refused.
export function paymentSettled(error: unknown): boolean {
  return paymentAlreadyOut(error) || endCode(error) === 'PaymentCancelled';
}

// wallet-api's sentence of a submit that stopped at 503 ChainSyncStale on every attempt. The package keeps that answer only
// as the cause of `submit-unknown`. wallet-api answers a payment it has queued before it looks at the chain data, so the
// sentence holds; the same signed payment is offered again as after any unknown outcome.
function staleChainSentence(error: unknown): string | undefined {
  const cause = (error as { cause?: { code?: unknown } | null }).cause;
  return cause?.code === 'ChainSyncStale' ? refusalFields(cause)?.userMessage : undefined;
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
// 410 PrepareExpired (it ended without a submit) and 404 PrepareNotFound (no such payment, cleaned up after it ended). Only
// wallet-api broadcasts, so nothing was sent, and none of them can turn into a sent payment later.
const NOT_SENT_OUTCOMES = new Set(['PaymentNotSubmitted', 'PrepareExpired', 'PrepareNotFound']);

// The final refusal of a kept payment whose outcome says nothing was sent: `submit-refused` with wallet-api's refusal
// (its sentence, never retryable) and the answer as its cause, as BitcoinSend reports a final refusal, so every page
// ends the payment. A wallet-api that sends no sentence gets the app's "The payment was not sent. Please start it
// again."
function notSentFailure<P, S>(
  failure: KeptSubmitFailure<P, S>,
  answer: unknown,
  code: string,
): KeptSubmitFailure<P, S> & Error & { cause: unknown } {
  const userMessage = paymentRefusal(answer)?.userMessage ?? PASSKEY_ERROR_NOT_SENT;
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
// (NOT_SENT_OUTCOMES): the payment is over; a final refusal of it is thrown (`submit-refused`, notSentFailure), which
// every page shows with wallet-api's sentence and without Try again: the person starts over. An outcome that cannot be
// read keeps the failure as it was (the payment may have been sent; Try again asks again). Every other failure submits
// the same signed payment again with its confirmation.
export async function retryKeptPayment<P extends { prepare: { prepareId: string } }, S>(
  sender: KeptPaymentSender<P, S>,
  failure: KeptSubmitFailure<P, S>,
): Promise<{ txid: string; alreadySubmitted?: boolean }> {
  if (failure.code === 'submit-unknown' && CONFIRMATION_REFUSALS.has(refusalCode(failure) ?? '')) {
    let answer: { txid: string };
    try {
      answer = await sender.outcome(failure.prepared.prepare.prepareId);
    } catch (error) {
      const code = (error as { code?: unknown } | null)?.code;
      if (typeof code === 'string' && NOT_SENT_OUTCOMES.has(code)) throw notSentFailure(failure, error, code);
      throw failure;
    }
    return { txid: answer.txid, alreadySubmitted: true };
  }
  return sender.submit(failure.prepared, failure.signed, {
    outcomeUnknown: failure.code === 'submit-unknown',
    ...(failure.confirmation ? { confirmation: failure.confirmation } : {}),
  });
}

export function paymentFailure(error: unknown): PaymentFailure {
  const code = submitFailureCode(error);
  const refusal = paymentRefusal(error);
  if (code === 'submit-unknown') {
    const sentence = CONFIRMATION_REFUSALS.has(refusalCode(error) ?? '') ? undefined : refusal?.userMessage;
    return { text: sentence ?? staleChainSentence(error) ?? PAYMENT_MAY_HAVE_BEEN_SENT, retry: true };
  }
  if (refusal) return { text: refusal.userMessage, retry: code === 'submit-refused' && refusal.retryable };
  if (code === 'submit-refused') return { text: PAYMENT_REFUSED, retry: false };
  return { text: passkeyMessage(error), retry: false };
}

// The text of a send that failed. A prepared payment that can no longer be sent (prepareEnded) has the app's one sentence
// wherever the answer came, before the signature or at the submit: wallet-api's own sentence beside it may still speak of
// an expiry. Any other failure has the text of paymentFailure.
export function sendFailureText(error: unknown): string {
  return prepareEnded(error) ? PASSKEY_ERROR_PREPARE_ENDED : paymentFailure(error).text;
}
