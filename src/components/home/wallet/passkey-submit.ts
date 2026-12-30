import type { ApiException, WalletApiRefusal, WalletBitcoinOutgoing, WalletSubmitConfirmation } from '@dfx.swiss/core';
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

// The final refusals of a payment wallet-api had taken at submit: its states of the payment's row, with the code and
// the sentence wallet-api answers for them (the sentences are in the translations).
const AFTER_SUBMIT_REFUSALS = {
  rejected: {
    code: 'BroadcastRejected',
    userMessage: 'The Bitcoin network refused this payment. Nothing left your wallet. Please start a new payment.',
  },
  failed: {
    code: 'BroadcastFailed',
    userMessage:
      'This payment could not be sent within 24 hours. Nothing left your wallet. Please start a new payment.',
  },
};

export type RefusedPaymentStatus = keyof typeof AFTER_SUBMIT_REFUSALS;

// wallet-api's state of a payment that ended without being sent.
export function isRefusedStatus(status: string | undefined): status is RefusedPaymentStatus {
  return status !== undefined && Object.hasOwn(AFTER_SUBMIT_REFUSALS, status);
}

// The refusal of a payment whose submit succeeded and that wallet-api names as refused later (passkey-payment-status.ts),
// in the form BitcoinSend reports a refusal of the submit itself, so every page ends both the same way.
export function refusedAfterSubmit(status: RefusedPaymentStatus): Error & {
  code: 'submit-refused';
  refusal: { code: string; userMessage: string; retryable: false };
} {
  const { code, userMessage } = AFTER_SUBMIT_REFUSALS[status];
  return Object.assign(new Error(userMessage), {
    code: 'submit-refused' as const,
    refusal: { code, userMessage, retryable: false as const },
  });
}

// A payment the network had taken once (`broadcastAt` of its row, which wallet-api keeps) and refused when wallet-api
// sent it again: other nodes may still hold the transaction, so it can still be confirmed. It is neither done nor
// unsent, and no page offers a new payment for it: a new one may spend other coins, and both would be confirmed.
export const PAYMENT_NOT_FINAL = 'Payment sent, outcome open';
export const PAYMENT_NOT_FINAL_HINT =
  'The Bitcoin network accepted this payment and refused it when it was sent again. It can still be confirmed, so please do not pay again. The history of your wallet shows its state.';
// The same for an imported wallet: its history lists the transactions wallet-api found for it, read when it opens, and
// never the state of a payment.
export const IMPORT_NOT_FINAL_HINT =
  'The Bitcoin network accepted this payment and refused it when it was sent again. It can still be confirmed, so please do not pay again. If it is confirmed, the history of this wallet lists it when you open the wallet again.';
// Its status on the page after the send, below PAYMENT_NOT_FINAL_HINT: only the last attempt was refused. Its line holds
// one row, also at 320 px and in every language.
export const PAYMENT_NOT_FINAL_STATUS = 'Last attempt refused';

// Whether wallet-api names the payment as ended although it may still be confirmed. Only `broadcastAt: null` says that the
// payment never reached the network.
export function sentNotFinal(payment: WalletBitcoinOutgoing | undefined): boolean {
  return payment !== undefined && isRefusedStatus(payment.status) && payment.broadcastAt !== null;
}

const REFUSED_CODES = new Set(Object.values(AFTER_SUBMIT_REFUSALS).map(({ code }) => code));

// The outcome of a submit, checked against the payment's row. wallet-api answers a repeated submit with the same refusal
// ("Nothing left your wallet") whether or not the network had taken the payment before, so the row decides: never
// broadcast, the refusal holds; broadcast, the payment was sent and the page follows it (passkey-payment-status.ts);
// without a row nothing is known, and the signed payment stays kept (`submit-unknown`). `load` never rejects.
export async function checkedSubmit(
  attempt: Promise<{ txid: string; alreadySubmitted?: boolean }>,
  load: (txid: string) => Promise<WalletBitcoinOutgoing | undefined>,
): Promise<{ txid: string; alreadySubmitted?: boolean }> {
  try {
    return await attempt;
  } catch (error) {
    if (submitFailureCode(error) !== 'submit-refused' || !REFUSED_CODES.has(refusalCode(error) ?? '')) throw error;
    const { prepared, signed, confirmation } = error as BitcoinSubmitFailure;
    const payment = await load(prepared.prepare.txid);
    if (payment?.broadcastAt === null) throw error;
    if (payment) return { txid: payment.txid, alreadySubmitted: true };
    throw Object.assign(new Error(PAYMENT_MAY_HAVE_BEEN_SENT), {
      code: 'submit-unknown' as const,
      prepared,
      signed,
      ...(confirmation ? { confirmation } : {}),
      cause: error,
    });
  }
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
    return { text: sentence ?? PAYMENT_MAY_HAVE_BEEN_SENT, retry: true };
  }
  if (refusal) return { text: refusal.userMessage, retry: code === 'submit-refused' && refusal.retryable };
  if (code === 'submit-refused') return { text: PAYMENT_REFUSED, retry: false };
  return { text: passkeyMessage(error), retry: false };
}
