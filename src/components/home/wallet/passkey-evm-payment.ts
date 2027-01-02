import type { WalletEvmNetworkId, WalletEvmPayment, WalletSubmitConfirmation } from '@dfx.swiss/core';
import type { EvmKeptPayment, EvmPaymentReview, EvmReviewer, EvmSendResult } from '@dfx.swiss/wallet';
import { passkeyErrorCode } from './passkey-error-text';
import { EVM_RECORDS_UNAVAILABLE } from './passkey-evm-error-text';
import {
  dropEvmRecord,
  keepEvmRecord,
  prefixOf,
  readEvmCancelled,
  readEvmRecord,
  settleEvmRecord,
  signEvmRecord,
  type EvmPaymentRecord,
  type EvmShown,
  type EvmSigned,
} from './passkey-evm-records';
import { holdWalletLock } from './passkey-guard';
import { PASSKEY_LOCKED, PASSKEY_PAYMENT_IN_FLIGHT } from './passkey-payment';
import {
  getDeskSend,
  getOpenPasskey,
  holdSessionEnd,
  reserveEvmPayment,
  sameSession,
  settleEvmPayment,
  subscribeOpenPasskey,
  type OpenPasskey,
} from './passkey-session';
import { createWalletClient, type WalletEvmSend } from './wallet-client';

// The payments of the open wallet on the EVM networks (send, speed up, cancel) from the user's confirmation on, for
// every mount of the pages that show them. Like the keys, the state lives in the memory of the tab and goes with the
// session (the lock, the sign-out). EvmSend of @dfx.swiss/wallet prepares, checks, signs and submits; this module
// decides nothing of a payment. It keeps what the package asks an app to keep:
// - a confirmed payment until its outcome is known, also on the device (passkey-evm-records.ts), so that a reload or
//   another tab, or the next sign-in after a sign-out, finds it. It is submitted again as it is, and no new payment
//   starts before its outcome is known;
// - `kept` of every payment sent here, so that a speed-up or a cancellation of it is checked against it;
// - which payments were cancelled here, also on the device: the package does not notice a cancellation wallet-api leaves
//   out of its answer, so the app does not offer to speed such a payment up.

type Review = Readonly<EvmPaymentReview>;
export type EvmResult = EvmSendResult<WalletSubmitConfirmation>;

/** The payment a speed-up or a cancellation replaces, by the ids of its versions the page knows. */
export interface EvmReplaced {
  kind: 'speedUp' | 'cancel';
  prepareIds: readonly string[];
}

export type EvmProgress =
  | { status: 'submitting'; review: Review }
  | { status: 'done'; review: EvmShown; payment: WalletEvmPayment }
  /** The submit got no answer, or its page ended before the answer: the payment may have been sent. */
  | ({ status: 'unknown'; error?: unknown } & EvmPaymentRecord)
  /** Such a payment while its outcome is asked for. */
  | ({ status: 'checking' } & EvmPaymentRecord)
  /** Confirmed, but not sent. */
  | { status: 'refused'; review: EvmShown; error: unknown };
export type EvmOutcome = Extract<EvmProgress, { status: 'done' | 'refused' }>;
/** How a payment stands after its submit, as payEvm and retryEvmPayment answer it. */
export type EvmEnded = Extract<EvmProgress, { status: 'done' | 'refused' | 'unknown' }>;

interface Kept {
  session: OpenPasskey;
  progress?: EvmProgress;
  payments: Map<string, Readonly<EvmKeptPayment>>;
  cancelled: Set<string>;
  /** The payments whose outcome this tab knows: a record that could not be removed says nothing about them. */
  settled: Set<string>;
  /** The payments wallet-api took in this tab, by the id another page names them with (evmTxId). */
  sent: Map<string, Pick<WalletEvmPayment, 'network' | 'prepareId' | 'hash'>>;
}

let kept: Kept | undefined;
const listeners = new Set<() => void>();

function publish(): void {
  listeners.forEach((listener) => listener());
}

subscribeOpenPasskey(() => {
  if (!kept || sameSession(getOpenPasskey(), kept.session)) return;
  kept = undefined;
  publish();
});

export function subscribeEvmPayment(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getEvmProgress(): EvmProgress | undefined {
  return kept?.progress;
}

// The state of `session`, or undefined once it is no longer the open one: a late answer never lands on another login.
function stateOf(session: OpenPasskey): Kept | undefined {
  if (!sameSession(getOpenPasskey(), session)) return undefined;
  kept ??= { session, payments: new Map(), cancelled: new Set(), settled: new Set(), sent: new Map() };
  return kept;
}

function show(session: OpenPasskey, progress: EvmProgress | undefined): void {
  const state = stateOf(session);
  if (!state) return;
  state.progress = progress;
  publish();
}

/** Leaves the result of a payment. One without an outcome, or one that is still being submitted, stays. */
export function clearEvmProgress(): void {
  const status = kept?.progress?.status;
  if (kept && (status === 'done' || status === 'refused')) show(kept.session, undefined);
}

/** What this tab kept of a payment, for its speed-up or cancellation. */
export function keptEvmPayment(prepareId: string): Readonly<EvmKeptPayment> | undefined {
  return kept?.payments.get(prepareId);
}

/** Whether a payment, named by one of its versions, was cancelled on this device. */
export function cancelledHere(prepareId: string): boolean {
  return kept?.cancelled.has(prepareId) === true;
}

const withoutOutcome = (progress: EvmProgress | undefined): boolean =>
  progress !== undefined && progress.status !== 'done' && progress.status !== 'refused';

/** Whether a payment of this tab has no known outcome yet: no other one starts before it has (payEvm). */
export function evmPaymentOpen(): boolean {
  return withoutOutcome(kept?.progress);
}

/** The id of a payment wallet-api took: its transaction hash, and its own id for an answer that names no hash yet. */
export function evmTxId(payment: Pick<WalletEvmPayment, 'hash' | 'prepareId'>): string {
  return payment.hash ?? payment.prepareId;
}

/**
 * Takes up what this device kept for the open wallet: a payment without a known outcome, from before a reload or from
 * another tab, becomes the state that shows, and the cancellations are known again. A device storage that cannot be read
 * is not an empty one: the call fails (`evm-records-unavailable`), and no payment starts before it could be read. Only a
 * payment without an outcome this tab knows of needs no reading: it blocks a new one by itself.
 */
export async function restoreEvmPayments(): Promise<void> {
  const session = getOpenPasskey();
  if (!session) return;
  // A session that names no account has no records of its own: it starts no payment (`SessionRequired`).
  prefixOf(session);
  const [record, cancelled] = await Promise.allSettled([readEvmRecord(session), readEvmCancelled(session)]);
  const state = stateOf(session);
  if (!state) return;
  if (cancelled.status === 'fulfilled') cancelled.value.forEach((prepareId) => state.cancelled.add(prepareId));
  const open = record.status === 'fulfilled' ? record.value : undefined;
  if (open && !withoutOutcome(state.progress) && !state.settled.has(open.review.prepareId)) {
    state.progress = { ...open, status: 'unknown' };
  }
  publish();
  if (withoutOutcome(state.progress)) return;
  const failed = [record, cancelled].find((read) => read.status === 'rejected') as PromiseRejectedResult | undefined;
  if (failed) throw recordsUnavailable(failed.reason);
}

function recordsUnavailable(cause: unknown): Error {
  const error = new Error('The records of the EVM payments cannot be read or written on this device');
  return Object.assign(error, { code: EVM_RECORDS_UNAVAILABLE, cause });
}

// The payment to speed up has another version by now, as wallet-api's `NonceTaken` says.
function cancelledMeanwhile(): Error {
  return Object.assign(new Error('The payment was cancelled on this device'), { code: 'NonceTaken' });
}

// The states of a payment whose signed transaction wallet-api took (WalletEvmPaymentState of @dfx.swiss/core): it still
// sends it, or it was mined, or another version of it was. `estimating` and `prepared` come before the submit: they, and
// every state neither list names, leave the outcome unknown.
const SENT_STATES: readonly string[] = ['queued', 'broadcast', 'confirmed', 'reverted', 'replaced'];
// The states that say that nothing was sent and nothing will be.
const NOT_SENT_STATES: readonly string[] = ['rejected', 'expired', 'refused'];
// wallet-api's answers to the question for the outcome that say the same: it never received the signed transaction, or
// the prepared payment ended without it (a submitted payment is answered for as long as the account exists).
const NOT_SENT_CODES: readonly string[] = ['PaymentNotSubmitted', 'PrepareExpired', 'PrepareNotFound'];
const NOT_SENT = { code: 'PaymentNotSubmitted' };

// What an answer of wallet-api about the payment says; undefined while it says nothing about the outcome.
function ended(review: EvmShown, payment: WalletEvmPayment): EvmOutcome | undefined {
  if (NOT_SENT_STATES.includes(payment.state)) return { status: 'refused', review, error: NOT_SENT };
  return SENT_STATES.includes(payment.state) ? { status: 'done', review, payment } : undefined;
}

// The outcome of a payment is known: its record goes, and a cancellation that was sent is remembered.
async function remember(session: OpenPasskey, cancels: readonly string[], outcome: EvmOutcome): Promise<void> {
  const { review } = outcome;
  const cancelled = [...cancels];
  if (outcome.status === 'done' && outcome.payment.replaces) cancelled.push(outcome.payment.replaces);
  const remembered = outcome.status === 'done' && review.kind === 'cancel' ? cancelled : [];
  const state = stateOf(session);
  state?.settled.add(review.prepareId);
  if (outcome.status === 'done') {
    const { network, prepareId, hash } = outcome.payment;
    state?.sent.set(evmTxId(outcome.payment), { network, prepareId, hash });
  }
  remembered.forEach((prepareId) => state?.cancelled.add(prepareId));
  await settleEvmRecord(session, review.prepareId, remembered).catch(() => undefined);
}

async function settle(session: OpenPasskey, cancels: readonly string[], outcome: EvmOutcome): Promise<EvmOutcome> {
  await remember(session, cancels, outcome);
  show(session, outcome);
  return outcome;
}

// `submit-refused` or `submit-unknown` of the package's EvmSubmitError, whose `signed` is the payment to submit again.
function submitFailure(error: unknown): { code: 'submit-refused' | 'submit-unknown'; signed: EvmSigned } | undefined {
  const { code, signed } = (error ?? {}) as { code?: unknown; signed?: EvmSigned };
  return (code === 'submit-refused' || code === 'submit-unknown') && signed ? { code, signed } : undefined;
}

function openWallet(): { session: OpenPasskey; send: WalletEvmSend } {
  const session = getOpenPasskey();
  if (!session?.keys) throw new Error(PASSKEY_LOCKED);
  return { session, send: createWalletClient().evmSend(session, session.keys) };
}

export function evmAccount(network: WalletEvmNetworkId): ReturnType<WalletEvmSend['account']> {
  return openWallet().send.account(network);
}

/**
 * Runs one payment (`run`: a send, a speed-up or a cancellation, the last two with the payment they replace). `confirm`
 * shows the review and answers the user's decision; from its yes to the end of the submit the payment holds the wallet
 * like a Bitcoin payment. A failure before the signature is thrown and nothing was sent; one after it stands in the
 * progress. While the outcome of a payment is unknown, here or in another tab of this browser, no other one starts:
 * that payment stands in the progress instead. Answers the progress the payment ended in, also when the session ended
 * meanwhile.
 */
export async function payEvm(
  run: (send: WalletEvmSend, review: EvmReviewer) => Promise<EvmResult>,
  confirm: (review: Review) => Promise<boolean>,
  replaced?: EvmReplaced,
): Promise<EvmEnded> {
  await restoreEvmPayments();
  const { session, send } = openWallet();
  if (getDeskSend()?.operation || withoutOutcome(kept?.progress)) throw new Error(PASSKEY_PAYMENT_IN_FLIGHT);
  const faster = replaced?.kind === 'speedUp' ? replaced.prepareIds : [];
  // Another tab cancelled the payment since the page offered to speed it up.
  if (faster.some(cancelledHere)) throw cancelledMeanwhile();
  clearEvmProgress();
  const cancels = replaced?.kind === 'cancel' ? replaced.prepareIds : [];
  const slot: { operation?: Promise<EvmResult> } = {};
  let held: { review: Review; release: () => void } | undefined;
  let other: EvmPaymentRecord | undefined;
  let stopped: Error | undefined;
  const operation = run(send, async (review) => {
    if (!(await confirm(review))) return false;
    // The review always yields first, so the operation is stored before the reservation reads it.
    if (!reserveEvmPayment(session, slot.operation as Promise<EvmResult>)) return false;
    held = { review, release: holdWalletLock() };
    show(session, { status: 'submitting', review });
    try {
      // Another tab confirmed a payment while this review was open.
      other = await readEvmRecord(session);
      if (other) return false;
      // Or it cancelled the payment this one speeds up.
      const cancelled = faster.length > 0 ? await readEvmCancelled(session) : [];
      if (faster.some((prepareId) => cancelled.includes(prepareId))) stopped = cancelledMeanwhile();
      // From here on a reload and another tab find the payment.
      else await keepEvmRecord(session, { review, cancels });
    } catch (error) {
      // Nothing of this is certain without the device's storage: nothing is signed.
      stopped = recordsUnavailable(error);
    }
    return stopped === undefined;
  });
  slot.operation = operation;
  try {
    const { payment, review, signed, kept: checked } = await operation;
    stateOf(session)?.payments.set(payment.prepareId, checked);
    const outcome = ended(review, payment);
    if (outcome) return await settle(session, cancels, outcome);
    return await keepUnknown(session, { review, cancels, signed });
  } catch (error) {
    if (!held) throw error;
    const { review } = held;
    if (other) {
      show(session, { ...other, status: 'unknown' });
      throw new Error(PASSKEY_PAYMENT_IN_FLIGHT);
    }
    const failure = submitFailure(error);
    if (!failure) {
      await dropEvmRecord(session, review.prepareId).catch(() => undefined);
      show(session, undefined);
      throw stopped ?? error;
    }
    const { code, signed } = failure;
    if (code === 'submit-refused') return await settle(session, cancels, { status: 'refused', review, error });
    return await keepUnknown(session, { review, cancels, signed }, error);
  } finally {
    settleEvmPayment(session, operation);
    held?.release();
  }
}

// The payment was submitted, and nothing says what became of it: it can be submitted again as it was signed.
async function keepUnknown(
  session: OpenPasskey,
  record: EvmPaymentRecord & { signed: EvmSigned },
  error?: unknown,
): Promise<EvmEnded> {
  await signEvmRecord(session, record.review.prepareId, record.signed).catch(() => undefined);
  const unknown: EvmEnded = { ...record, status: 'unknown', error };
  show(session, unknown);
  return unknown;
}

/**
 * Submits the kept payment again and, where that proves nothing, asks wallet-api what became of it. A payment whose
 * signed transaction this device no longer has (the page ended before the submit did) is only asked for. Answers how it
 * stands then, and undefined where no payment waits for its outcome.
 */
export async function retryEvmPayment(): Promise<EvmEnded | undefined> {
  const progress = kept?.progress;
  if (progress?.status !== 'unknown') return undefined;
  const { session, send } = openWallet();
  const { review, cancels, signed } = progress;
  const slot: { operation?: Promise<EvmEnded> } = {};
  const release = holdWalletLock();
  const operation = Promise.resolve().then((): EvmEnded | Promise<EvmEnded> => {
    if (!reserveEvmPayment(session, slot.operation as Promise<EvmEnded>)) return progress;
    show(session, { status: 'checking', review, cancels, signed });
    return submitAgain(send, { review, cancels, signed });
  });
  slot.operation = operation;
  try {
    const next = await operation;
    if (next.status === 'done' || next.status === 'refused') return await settle(session, cancels, next);
    show(session, next);
    return next;
  } finally {
    settleEvmPayment(session, operation);
    release();
  }
}

/** How long the end of a session waits for wallet-api's answer about its payment. */
export const EVM_END_WAIT_MS = 10_000;

/**
 * The session ends (Sign out, "Use another passkey", the passkey is blocked): asks wallet-api, while the token of
 * `session` is still valid, what became of a payment of its account whose outcome is unknown. Call it before the keys
 * are wiped and the wallet closes. Known, the outcome is settled as on the page; else the record stays on the device, and
 * the next sign-in of the account finds the payment and starts no second one. Nothing is submitted here. The session
 * ends on wallet-api only when the answer is there, at the latest after EVM_END_WAIT_MS.
 */
export async function endEvmPayments(session: OpenPasskey | undefined): Promise<void> {
  // A payment that is being submitted settles its record itself, also after the wallet closed.
  if (!session?.keys || !session.accountId || getDeskSend()?.kind === 'evm') return;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, EVM_END_WAIT_MS);
  });
  const asked = Promise.race([askAtEnd(session, session.keys), late]).finally(() => clearTimeout(timer));
  holdSessionEnd(session.token, asked);
  await asked;
}

async function askAtEnd(session: OpenPasskey, keys: NonNullable<OpenPasskey['keys']>): Promise<void> {
  try {
    const send = createWalletClient().evmSend(session, keys);
    const record = await readEvmRecord(session);
    if (!record) return;
    const next = await askOutcome(send, record);
    if (next.status === 'done' || next.status === 'refused') await settle(session, record.cancels, next);
  } catch {
    // Without the device's storage nothing is certain: what it holds stays there.
  }
}

// The payment `prepareId` while the page follows its state: one without a known outcome, and one that was sent.
function followed(prepareId: string): Extract<EvmProgress, { status: 'unknown' | 'done' }> | undefined {
  const progress = kept?.progress;
  const follows = progress?.status === 'unknown' || progress?.status === 'done';
  return follows && progress.review.prepareId === prepareId ? progress : undefined;
}

/**
 * Asks wallet-api for the state of the payment `prepareId` the page shows (useFollowedPayment) and submits nothing.
 * Undefined while the answer says nothing about the outcome. Fails when there is no answer, and the read is repeated.
 * A payment whose submit did not end here (its page is gone, or another tab is still signing it) is never released by
 * itself: that would stop it in the other tab. Try again does that.
 */
export async function readEvmOutcome(prepareId: string): Promise<EvmOutcome | undefined> {
  const progress = followed(prepareId);
  if (!progress) return undefined;
  const { send } = openWallet();
  const { review } = progress;
  if (progress.status === 'done') {
    const { hash } = progress.payment;
    return ended(review, await send.outcome({ network: review.network, prepareId, hash: hash ?? undefined }));
  }
  const { cancels, signed } = progress;
  const next = await askOutcome(send, { review, cancels, signed }, { release: signed !== undefined });
  return known(next);
}

// The outcome an answer names. Fails when there was no answer, and is undefined when it says nothing about the outcome.
function known(next: EvmEnded): EvmOutcome | undefined {
  if (next.status !== 'unknown') return next;
  if (next.error !== undefined) throw next.error;
  return undefined;
}

/**
 * The same for a payment another page of the wallet keeps itself (the sale, passkey-evm-sale.ts), whatever the progress
 * shows: asks wallet-api what became of it and submits nothing. Known, its record goes, and the progress shows it no
 * longer, as the page that asked shows the outcome.
 */
export async function readEvmRecordOutcome(record: EvmPaymentRecord): Promise<EvmOutcome | undefined> {
  const { session, send } = openWallet();
  const outcome = known(await askOutcome(send, record, { release: record.signed !== undefined }));
  if (!outcome) return undefined;
  await remember(session, record.cancels, outcome);
  if (followed(record.review.prepareId)) show(session, undefined);
  return outcome;
}

/** wallet-api's newest answer about a payment sent in this tab (evmTxId); undefined for one it does not know. */
export async function readEvmSent(txId: string): Promise<WalletEvmPayment | undefined> {
  const sent = kept?.sent.get(txId);
  if (!sent) return undefined;
  const { network, prepareId, hash } = sent;
  return openWallet().send.outcome({ network, prepareId, hash: hash ?? undefined });
}

/**
 * Shows the state readEvmOutcome answered. Resolves to true when it ended a payment without a known outcome, whose record
 * then goes as after Try again; a payment that was sent takes its newest state, also that it was not carried out.
 */
export async function takeEvmOutcome(prepareId: string, outcome: EvmOutcome | undefined): Promise<boolean> {
  const progress = followed(prepareId);
  if (!kept || !progress || !outcome) return false;
  if (progress.status === 'unknown') {
    await settle(kept.session, progress.cancels, outcome);
    return true;
  }
  show(kept.session, outcome);
  return false;
}

async function submitAgain(send: WalletEvmSend, record: EvmPaymentRecord): Promise<EvmEnded> {
  const { review, signed } = record;
  let failed: unknown;
  if (signed) {
    try {
      const outcome = ended(review, await send.submit(signed, { outcomeUnknown: true }));
      if (outcome) return outcome;
    } catch (error) {
      if (submitFailure(error)?.code === 'submit-refused') return { status: 'refused', review, error };
      failed = error;
    }
  }
  return askOutcome(send, record, { failed });
}

// Asks wallet-api what became of the payment and submits nothing. `failed` is the submit that proved nothing before;
// without `release` a payment wallet-api never received stays prepared, and its outcome unknown.
async function askOutcome(
  send: WalletEvmSend,
  record: EvmPaymentRecord,
  { failed, release = true }: { failed?: unknown; release?: boolean } = {},
): Promise<EvmEnded> {
  const { review, signed } = record;
  const { network, prepareId } = review;
  try {
    const answer = await send.outcome({ network, prepareId, hash: signed?.hash });
    return ended(review, answer) ?? { ...record, status: 'unknown', error: failed };
  } catch (answer) {
    const unknown = (error: unknown): EvmEnded => ({ ...record, status: 'unknown', error: failed ?? error });
    const code = passkeyErrorCode(answer);
    if (code === undefined || !NOT_SENT_CODES.includes(code)) return unknown(answer);
    // A submit that is still on its way could arrive after this answer: releasing the payment first excludes that.
    if (code === 'PaymentNotSubmitted') {
      if (!release) return unknown(undefined);
      try {
        await send.release(network, prepareId);
      } catch (error) {
        if (!NOT_SENT_CODES.includes(passkeyErrorCode(error) ?? '')) return unknown(error);
      }
    }
    return { status: 'refused', review, error: NOT_SENT };
  }
}
