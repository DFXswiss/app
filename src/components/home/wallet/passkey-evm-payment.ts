import type { WalletEvmNetworkId, WalletEvmPayment, WalletSubmitConfirmation } from '@dfx.swiss/core';
import type { EvmKeptPayment, EvmPaymentReview, EvmReviewer, EvmSendResult } from '@dfx.swiss/wallet';
import { passkeyErrorCode } from './passkey-error-text';
import {
  dropEvmRecord,
  keepEvmRecord,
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
//   another tab finds it. It is submitted again as it is, and no new payment starts before its outcome is known;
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
type EvmOutcome = Extract<EvmProgress, { status: 'done' | 'refused' }>;

interface Kept {
  session: OpenPasskey;
  progress?: EvmProgress;
  payments: Map<string, Readonly<EvmKeptPayment>>;
  cancelled: Set<string>;
  /** The payments whose outcome this tab knows: a record that could not be removed says nothing about them. */
  settled: Set<string>;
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
  kept ??= { session, payments: new Map(), cancelled: new Set(), settled: new Set() };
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

/**
 * Takes up what this device kept for the open wallet: a payment without a known outcome, from before a reload or from
 * another tab, becomes the state that shows, and the cancellations are known again. A device storage that cannot be read
 * leaves what this tab knows; wallet-api refuses a new payment while it still sends one (`PaymentUnresolved`).
 */
export async function restoreEvmPayments(): Promise<void> {
  const session = getOpenPasskey();
  if (!session) return;
  const [record, cancelled] = await Promise.all([
    readEvmRecord(session).catch(() => undefined),
    readEvmCancelled(session).catch((): string[] => []),
  ]);
  const state = stateOf(session);
  if (!state) return;
  cancelled.forEach((prepareId) => state.cancelled.add(prepareId));
  if (record && !withoutOutcome(state.progress) && !state.settled.has(record.review.prepareId)) {
    state.progress = { ...record, status: 'unknown' };
  }
  publish();
}

// The states of a submitted payment that say that nothing was sent and nothing will be.
const NOT_SENT_STATES: readonly string[] = ['rejected', 'expired', 'refused'];
// wallet-api's answers to the question for the outcome that say the same: it never received the signed transaction, or
// the prepared payment ended without it (a submitted payment is answered for as long as the account exists).
const NOT_SENT_CODES: readonly string[] = ['PaymentNotSubmitted', 'PrepareExpired', 'PrepareNotFound'];
const NOT_SENT = { code: 'PaymentNotSubmitted' };

function ended(review: EvmShown, payment: WalletEvmPayment): EvmOutcome {
  return NOT_SENT_STATES.includes(payment.state)
    ? { status: 'refused', review, error: NOT_SENT }
    : { status: 'done', review, payment };
}

// The outcome of a payment is known: its record goes, and a cancellation that was sent is remembered.
async function settle(session: OpenPasskey, cancels: readonly string[], outcome: EvmOutcome): Promise<void> {
  const { review } = outcome;
  const cancelled = [...cancels];
  if (outcome.status === 'done' && outcome.payment.replaces) cancelled.push(outcome.payment.replaces);
  const remembered = outcome.status === 'done' && review.kind === 'cancel' ? cancelled : [];
  const state = stateOf(session);
  state?.settled.add(review.prepareId);
  remembered.forEach((prepareId) => state?.cancelled.add(prepareId));
  await settleEvmRecord(session, review.prepareId, remembered).catch(() => undefined);
  show(session, outcome);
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
 * that payment stands in the progress instead.
 */
export async function payEvm(
  run: (send: WalletEvmSend, review: EvmReviewer) => Promise<EvmResult>,
  confirm: (review: Review) => Promise<boolean>,
  replaced?: EvmReplaced,
): Promise<void> {
  await restoreEvmPayments();
  const { session, send } = openWallet();
  if (getDeskSend()?.operation || withoutOutcome(kept?.progress)) throw new Error(PASSKEY_PAYMENT_IN_FLIGHT);
  // Another tab cancelled the payment since the page offered to speed it up.
  if (replaced?.kind === 'speedUp' && replaced.prepareIds.some(cancelledHere)) {
    throw Object.assign(new Error('The payment was cancelled on this device'), { code: 'NonceTaken' });
  }
  clearEvmProgress();
  const cancels = replaced?.kind === 'cancel' ? replaced.prepareIds : [];
  const slot: { operation?: Promise<EvmResult> } = {};
  let held: { review: Review; release: () => void } | undefined;
  let other: EvmPaymentRecord | undefined;
  const operation = run(send, async (review) => {
    if (!(await confirm(review))) return false;
    // The review always yields first, so the operation is stored before the reservation reads it.
    if (!reserveEvmPayment(session, slot.operation as Promise<EvmResult>)) return false;
    held = { review, release: holdWalletLock() };
    show(session, { status: 'submitting', review });
    // Another tab confirmed a payment while this review was open.
    other = await readEvmRecord(session).catch(() => undefined);
    if (other) return false;
    // From here on a reload finds the payment. Without device storage this tab still knows it.
    await keepEvmRecord(session, { review, cancels }).catch(() => undefined);
    return true;
  });
  slot.operation = operation;
  try {
    const { payment, review, kept: checked } = await operation;
    stateOf(session)?.payments.set(payment.prepareId, checked);
    await settle(session, cancels, ended(review, payment));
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
      throw error;
    }
    const { code, signed } = failure;
    if (code === 'submit-refused') {
      await settle(session, cancels, { status: 'refused', review, error });
    } else {
      await signEvmRecord(session, review.prepareId, signed).catch(() => undefined);
      show(session, { status: 'unknown', review, cancels, signed, error });
    }
  } finally {
    settleEvmPayment(session, operation);
    held?.release();
  }
}

/**
 * Submits the kept payment again and, where that proves nothing, asks wallet-api what became of it. A payment whose
 * signed transaction this device no longer has (the page ended before the submit did) is only asked for.
 */
export async function retryEvmPayment(): Promise<void> {
  const progress = kept?.progress;
  if (progress?.status !== 'unknown') return;
  const { session, send } = openWallet();
  const { review, cancels, signed } = progress;
  const slot: { operation?: Promise<EvmProgress> } = {};
  const release = holdWalletLock();
  const operation = Promise.resolve().then((): EvmProgress | Promise<EvmProgress> => {
    if (!reserveEvmPayment(session, slot.operation as Promise<EvmProgress>)) return progress;
    show(session, { status: 'checking', review, cancels, signed });
    return submitAgain(send, { review, cancels, signed });
  });
  slot.operation = operation;
  try {
    const next = await operation;
    if (next.status === 'done' || next.status === 'refused') await settle(session, cancels, next);
    else show(session, next);
  } finally {
    settleEvmPayment(session, operation);
    release();
  }
}

async function submitAgain(send: WalletEvmSend, record: EvmPaymentRecord): Promise<EvmProgress> {
  const { review, signed } = record;
  const { network, prepareId } = review;
  let failed: unknown;
  if (signed) {
    try {
      return ended(review, await send.submit(signed, { outcomeUnknown: true }));
    } catch (error) {
      if (submitFailure(error)?.code === 'submit-refused') return { status: 'refused', review, error };
      failed = error;
    }
  }
  try {
    return ended(review, await send.outcome({ network, prepareId, hash: signed?.hash }));
  } catch (answer) {
    const unknown: EvmProgress = { ...record, status: 'unknown', error: failed ?? answer };
    const code = passkeyErrorCode(answer);
    if (code === undefined || !NOT_SENT_CODES.includes(code)) return unknown;
    // A submit that is still on its way could arrive after this answer: releasing the payment first excludes that.
    if (code === 'PaymentNotSubmitted') {
      try {
        await send.release(network, prepareId);
      } catch (error) {
        if (!NOT_SENT_CODES.includes(passkeyErrorCode(error) ?? '')) return unknown;
      }
    }
    return { status: 'refused', review, error: NOT_SENT };
  }
}
