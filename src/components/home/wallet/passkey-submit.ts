import type { ApiException, WalletApiRefusal } from '@dfx.swiss/core';
import { PASSKEY_GENERIC_ERROR, passkeyMessage } from './passkey-host';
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

// wallet-api's refusal of a payment request, when it sent one: a BitcoinSubmitError carries it as `refusal`, a refused
// prepare or outcome request is wallet-api's answer itself.
export function paymentRefusal(error: unknown): PaymentRefusal | undefined {
  if (typeof error !== 'object' || error === null) return undefined;
  return refusalFields((error as { refusal?: unknown }).refusal) ?? refusalFields(error);
}

// An answer of the API (it names an HTTP status), as opposed to an error of this device.
function apiAnswer(error: unknown): boolean {
  return (
    typeof error === 'object' && error !== null && typeof (error as { statusCode?: unknown }).statusCode === 'number'
  );
}

// What the wallet shows for a failed payment request and whether it offers to send the same request again. wallet-api
// decides both: the text is its `userMessage` and the retry its `retryable`. The app decides nothing from a code, and
// shows none: an answer of the API without a user message gets the generic text.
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
// for the user, the generic text for an API answer without one, never its code; an error of this device keeps its own
// message.
export function walletAnswerText(error: unknown): string {
  return paymentRefusal(error)?.userMessage ?? (apiAnswer(error) ? PASSKEY_GENERIC_ERROR : passkeyMessage(error));
}

export function paymentFailure(error: unknown): PaymentFailure {
  const code = submitFailureCode(error);
  const refusal = paymentRefusal(error);
  if (code === 'submit-unknown') return { text: refusal?.userMessage ?? PAYMENT_MAY_HAVE_BEEN_SENT, retry: true };
  if (refusal) return { text: refusal.userMessage, retry: code === 'submit-refused' && refusal.retryable };
  if (code === 'submit-refused') return { text: PAYMENT_REFUSED, retry: false };
  return { text: apiAnswer(error) ? PASSKEY_GENERIC_ERROR : passkeyMessage(error), retry: false };
}
