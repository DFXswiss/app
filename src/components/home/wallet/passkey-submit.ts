import type {
  ApiException,
  WalletApiRefusal,
  WalletBitcoinOutgoing,
  WalletBitcoinSubmitResponse,
  WalletSubmitConfirmation,
} from '@dfx.swiss/core';
import { PASSKEY_ERROR_NOT_SENT, PASSKEY_ERROR_PREPARE_ENDED, passkeyErrorText } from './passkey-error-text';
import { passkeyMessage } from './passkey-host';
import { dropSubmittedPayment, getOpenPasskey, keepSubmittedPayment } from './passkey-session';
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

// The same for the first submit of a cancellation and of a speed-up, which spend the coins of the payment they replace,
// so that one prepared again never pays twice; and of a payment request (passkey-open-crypto-pay.tsx), which is prepared
// again only after wallet-api named the request as still unpaid. Never for a send, a sale or an imported wallet: a refusal
// of the node does not prove that no node has the payment, and one prepared again may spend other coins (checkedSubmit
// reads it as sent with an open outcome). Never for Try again either, as the network may have had the payment before.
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

// wallet-api's answers to a submit that it took the payment and could not bring it to the network: the node refused it,
// or no attempt was answered. Neither is an end: the transaction may have reached the network in an attempt whose answer
// was lost, and wallet-api lists it as sent again when a block or another node shows it.
const NETWORK_REFUSALS = new Set(['BroadcastRejected', 'BroadcastFailed']);

// The failure of a submit as a sender reads it that may prepare no second payment while the first can still confirm
// (/wallet/hardware): a refusal of the network leaves the outcome open (`submit-unknown`, without the sentence that
// calls it final). Every other failure stays as it is.
export function openOutcome(error: unknown): unknown {
  if (submitFailureCode(error) !== 'submit-refused') return error;
  const failure = error as KeptSubmitFailure<unknown, unknown> & { cause?: unknown };
  const code = refusalCode(error) ?? (failure.cause as { code?: unknown } | null | undefined)?.code;
  return typeof code === 'string' && NETWORK_REFUSALS.has(code) ? unknownOutcome(failure, error) : error;
}

/** The failure of a signed payment that may have been sent, whatever its last attempt ended with (`cause`). */
export function unknownOutcome(
  { prepared, signed, confirmation }: Omit<KeptSubmitFailure<unknown, unknown>, 'code' | 'refusal'>,
  cause: unknown,
): Error & KeptSubmitFailure<unknown, unknown> {
  return Object.assign(new Error(PAYMENT_MAY_HAVE_BEEN_SENT), {
    code: 'submit-unknown' as const,
    prepared,
    signed,
    ...(confirmation ? { confirmation } : {}),
    cause,
  });
}

// wallet-api's refusals of a submit that hold for every submit of the payment, whoever sends it: wallet-api never took
// the payment and never will, or a cancellation that is in a block took its place. It answers a payment it took before
// it looks at any of them.
const OVER_FOR_ALL = new Set([
  'PrepareExpired',
  'PrepareNotFound',
  'PaymentNotSubmitted',
  'PaymentCancelled',
  'SubmitPayloadInvalid',
  'TransactionInvalid',
  'TransactionMismatch',
  'TransactionNotSigned',
  'SignatureInvalid',
]);

/**
 * What the failure of a send proves of its signed payment, where several sends can hold the same one (the tabs of
 * /wallet/hardware). `over`: no send of it was taken or can be. `unsent`: nothing of this send is on its way, which says
 * nothing of another one; so is every failure that ended before the submit. Undefined: the payment may have been sent,
 * also after a final refusal that does not speak of the payment itself, as the package reports one also after an answer
 * that was lost.
 */
export function provenUnsent(error: unknown): 'over' | 'unsent' | undefined {
  const failure = submitFailureCode(error);
  if (failure === 'submit-unknown') return undefined;
  if (failure === undefined) return 'unsent';
  const code = paidCode(error) ?? '';
  if (OVER_FOR_ALL.has(code)) return 'over';
  return paymentRefusal(error)?.retryable === false && !CONFIRMATION_REFUSALS.has(code) ? undefined : 'unsent';
}

// What wallet-api answers of a payment it took. `confirmed`: it is in a block.
interface SubmitAnswer {
  txid: string;
  alreadySubmitted?: boolean;
  status?: WalletBitcoinSubmitResponse['status'];
}

// Whether a submit failure has an unknown outcome and wallet-api refused the confirmation of the last attempt: submitting
// it again is refused the same way, so only wallet-api's record of the payment says how it stands.
export function confirmationRefused(error: unknown): boolean {
  return submitFailureCode(error) === 'submit-unknown' && CONFIRMATION_REFUSALS.has(refusalCode(error) ?? '');
}

// What a retry needs of the BitcoinSend that kept the payment.
export interface KeptPaymentSender<P, S> {
  submit(
    prepared: P,
    signed: S,
    options: { outcomeUnknown?: boolean; confirmation?: WalletSubmitConfirmation },
  ): Promise<SubmitAnswer>;
  outcome(prepareId: string): Promise<Omit<SubmitAnswer, 'alreadySubmitted'>>;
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

// A payment wallet-api took at submit and names as `rejected` or `failed`: the network did not accept the last attempt
// to send it. That never proves that no node has the transaction, so it can still be confirmed. A node can take it and
// its answer be lost (wallet-api then sends it again, and that attempt can be refused), or it dropped out of the
// mempool after it was taken. The row does not tell these cases from a first and only attempt: `broadcastAt` is set only
// by an answer wallet-api received, and `attempts` does not count one whose outcome wallet-api could not store. So the
// payment is neither done nor unsent, and no page offers a new payment for it: a new one may spend other coins, and both
// would be confirmed.
export const PAYMENT_NOT_FINAL = 'Payment sent, outcome open';
export const PAYMENT_NOT_FINAL_HINT =
  'The Bitcoin network did not accept the last attempt, but may have received this payment before. It can still be confirmed, so please do not pay again. The history of your wallet shows its state.';
// The same on the transaction page of the payment, which shows its state itself.
export const PAYMENT_OPEN_HINT =
  'The Bitcoin network did not accept the last attempt, but may have received this payment before. It can still be confirmed, so please do not pay again.';
// The same for an imported wallet: its history lists the transactions wallet-api found for it, read when it opens, and
// never the state of a payment.
export const IMPORT_NOT_FINAL_HINT =
  'The Bitcoin network did not accept the last attempt, but may have received this payment before. It can still be confirmed, so please do not pay again. If it is confirmed, the history of this wallet lists it when you open the wallet again.';
// Its status on the page after the send and on its transaction page, below the hint. Its line holds one row, also at 320 px and in
// every language.
export const PAYMENT_NOT_FINAL_STATUS = 'Outcome open';

// Whether wallet-api names the payment as ended although it may still be confirmed.
export function sentNotFinal(payment: WalletBitcoinOutgoing | undefined): boolean {
  return payment?.status === 'rejected' || payment?.status === 'failed';
}

// wallet-api's refusals of a submit that it answers from the state of a payment it had taken: `rejected`, `failed`, and
// `replaced` by a faster version that is in a block.
const TAKEN_PAYMENT_CODES = new Set(['BroadcastRejected', 'BroadcastFailed', 'PaymentSpedUp']);

// wallet-api's refusal of a payment it had taken and that a cancellation replaced, once that cancellation is in a block:
// the payment did not reach its destination and the coins are back in the wallet. The payment is over and never followed
// as sent (so it is none of TAKEN_PAYMENT_CODES): checkedSubmit passes it on as the final refusal it is.
const PAYMENT_CANCELLED = 'PaymentCancelled';

// wallet-api's answer to `outcome(prepareId)` of a payment it had taken (TAKEN_PAYMENT_CODES, PAYMENT_CANCELLED), as the
// refusal of a submit (`submit-refused`, never retryable) with the answer as its cause and the kept payment, as
// BitcoinSend reports the same answer of a submit. Its sentence is wallet-api's, else the app's "The payment was
// refused."
function takenFailure<P, S>(
  failure: KeptSubmitFailure<P, S>,
  answer: unknown,
  code: string,
): KeptSubmitFailure<P, S> & Error & { cause: unknown } {
  const userMessage = paymentRefusal(answer)?.userMessage ?? PAYMENT_REFUSED;
  return Object.assign(new Error(userMessage), {
    code: 'submit-refused' as const,
    prepared: failure.prepared,
    signed: failure.signed,
    ...(failure.confirmation ? { confirmation: failure.confirmation } : {}),
    refusal: { code, userMessage, retryable: false },
    cause: answer,
  });
}

// The transaction a kept payment whose outcome is not known (`submit-unknown`) is: its ID is fixed when the payment is
// prepared, before it is signed or sent, so it is known whatever became of the submit. The page that keeps such a payment
// follows this transaction on wallet-api's live events from the moment it keeps it (useSubmittedPayment of
// passkey-payment-status.ts, which also repeats a failed read until it succeeds): once wallet-api names it, the payment
// was sent, and the page shows it as sent without waiting for Try again or for anything else. Undefined for every other
// failure: a refusal is known, and an error without a prepared payment signed nothing.
export function keptPaymentTxid(failure: unknown): string | undefined {
  if (submitFailureCode(failure) !== 'submit-unknown') return undefined;
  const txid = (failure as { prepared?: { prepare?: { txid?: unknown } } }).prepared?.prepare?.txid;
  return typeof txid === 'string' && txid !== '' ? txid : undefined;
}

// The outcome of a submit, with wallet-api's refusals of a payment it had taken (TAKEN_PAYMENT_CODES) read as what they
// are: "Nothing left your wallet" of the first two is not proven (above), and a sped-up payment reached its destination.
// The payment was sent, and the page follows its row (passkey-payment-status.ts) from the one read here, which is kept
// for it (keepSubmittedPayment). Without a row, also when `load` rejects, nothing is known, and the signed payment stays
// kept (`submit-unknown`) with its prepared transaction, which the page follows from then on (keptPaymentTxid): the
// failed read is repeated there, and the row or a live event of it ends the wait. An accepted submit starts without a
// row: an older one of the same transaction is dropped.
export async function checkedSubmit(
  attempt: Promise<{ txid: string; alreadySubmitted?: boolean }>,
  load: (txid: string) => Promise<WalletBitcoinOutgoing | undefined>,
): Promise<{ txid: string; alreadySubmitted?: boolean }> {
  const session = getOpenPasskey();
  try {
    const result = await attempt;
    dropSubmittedPayment(result.txid);
    return result;
  } catch (error) {
    if (submitFailureCode(error) !== 'submit-refused' || !TAKEN_PAYMENT_CODES.has(refusalCode(error) ?? '')) {
      throw error;
    }
    const { prepared, signed, confirmation } = error as BitcoinSubmitFailure;
    const payment = await load(prepared.prepare.txid).catch(() => undefined);
    if (payment) {
      keepSubmittedPayment(session, payment);
      return { txid: payment.txid, alreadySubmitted: true };
    }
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
// every page shows with wallet-api's sentence and without Try again: the person starts over. The same holds for a payment
// that was cancelled (PAYMENT_CANCELLED, takenFailure). An outcome that cannot be read keeps the failure as it was (the
// payment may have been sent; Try again asks again). Every other failure submits the same signed payment again with its
// confirmation.
// A payment that was paid as its faster version (PAID_OUTCOME, from the outcome or from the repeated submit itself) is
// answered like an accepted repeat, under the txid of that version: the recipient has the money, so no page may take it
// for a refusal and offer the order for a second payment.
export async function retryKeptPayment<P extends { prepare: { prepareId: string; txid?: unknown } }, S>(
  sender: KeptPaymentSender<P, S>,
  failure: KeptSubmitFailure<P, S>,
): Promise<SubmitAnswer> {
  const { prepare } = failure.prepared;
  if (confirmationRefused(failure)) return keptOutcome(sender, failure);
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

/**
 * The outcome of a kept payment as wallet-api holds it, without a submit (retryKeptPayment). A payment wallet-api never
 * took is ended by the question: no later submit of it is taken.
 */
export async function keptOutcome<P extends { prepare: { prepareId: string; txid?: unknown } }, S>(
  sender: Pick<KeptPaymentSender<P, S>, 'outcome'>,
  failure: KeptSubmitFailure<P, S>,
): Promise<SubmitAnswer> {
  const { prepare } = failure.prepared;
  let answer: Omit<SubmitAnswer, 'alreadySubmitted'>;
  try {
    answer = await sender.outcome(prepare.prepareId);
  } catch (error) {
    const code = (error as { code?: unknown } | null)?.code;
    if (code === PAID_OUTCOME) return { txid: paidTxid(error, prepare), alreadySubmitted: true };
    if (typeof code === 'string' && NOT_SENT_OUTCOMES.has(code)) throw notSentFailure(failure, error, code);
    // wallet-api took the lost submit and answers the outcome from the payment's row: that answer is known now and is
    // reported as the refusal of a submit. checkedSubmit reads TAKEN_PAYMENT_CODES against the row; PAYMENT_CANCELLED
    // ends the payment, and the page is free for the next one. Kept as unknown, Try again would ask the same outcome
    // and get the same answer without end.
    if (typeof code === 'string' && (TAKEN_PAYMENT_CODES.has(code) || code === PAYMENT_CANCELLED)) {
      throw takenFailure(failure, error, code);
    }
    throw failure;
  }
  return { txid: answer.txid, alreadySubmitted: true, ...(answer.status ? { status: answer.status } : {}) };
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
    const sentence = confirmationRefused(error) ? undefined : refusal?.userMessage;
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
