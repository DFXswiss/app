import { passkeyErrorText } from './passkey-error-text';
import type { BitcoinSubmitFailure } from './wallet-client';

// BitcoinSend reports a failure after signing as a BitcoinSubmitError with the code `submit-unknown` (it may have
// been broadcast) or `submit-refused` (wallet-api refused it, nothing was broadcast). It keeps the prepared payment
// and the signed transaction; its contract is to retry with submit() of that payment, never with send().
export const PAYMENT_MAY_HAVE_BEEN_SENT = 'The payment may have been sent.';
export const PAYMENT_RESUBMIT_HINT = 'Try again submits this same payment again.';
export const PAYMENT_REFUSED = 'The payment was refused.';

export type SubmitFailureCode = BitcoinSubmitFailure['code'];

// The documented code of such a failure, read from the error itself.
export function submitFailureCode(error: unknown): SubmitFailureCode | undefined {
  const code = typeof error === 'object' && error !== null ? (error as { code?: unknown }).code : undefined;
  return code === 'submit-unknown' || code === 'submit-refused' ? code : undefined;
}

// The reason of a refused submit: BitcoinSend keeps wallet-api's ApiException as the cause. Its message only repeats
// wallet-api's code, so the reason is the text of that code (M-14), or nothing when the code has no text of its own.
export function refusalDetail(error: unknown): string | undefined {
  const cause = typeof error === 'object' && error !== null ? (error as { cause?: unknown }).cause : undefined;
  return cause === undefined ? undefined : passkeyErrorText(cause);
}
