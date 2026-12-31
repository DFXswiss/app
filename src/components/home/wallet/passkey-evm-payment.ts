import type { WalletEvmNetworkId, WalletEvmPayment, WalletSubmitConfirmation } from '@dfx.swiss/core';
import type { EvmKeptPayment, EvmPaymentReview, EvmReviewer, EvmSendResult, SignedEvmPayment } from '@dfx.swiss/wallet';
import { passkeyErrorCode } from './passkey-error-text';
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
// every mount of the pages that show them. Like the keys, this lives in the memory of the tab only and goes with the
// session (the lock, the sign-out). EvmSend of @dfx.swiss/wallet prepares, checks, signs and submits; this module
// decides nothing of a payment. It keeps what the package asks an app to keep:
// - the signed payment of a submit without an answer. It is submitted again as it is, and no new payment starts before
//   its outcome is known;
// - `kept` of every payment sent here, so that a speed-up or a cancellation of it is checked against it;
// - which payments were cancelled here: the package does not notice a cancellation wallet-api leaves out of its answer,
//   so the app does not offer to speed such a payment up.

type Signed = SignedEvmPayment<WalletSubmitConfirmation>;
type Review = Readonly<EvmPaymentReview>;
export type EvmResult = EvmSendResult<WalletSubmitConfirmation>;

export type EvmProgress =
  | { status: 'submitting'; review: Review }
  | { status: 'done'; review: Review; payment: WalletEvmPayment }
  /** The submit got no answer: the payment may have been sent. */
  | { status: 'unknown'; review: Review; signed: Signed; error: unknown }
  /** Signed, but not sent. */
  | { status: 'refused'; review: Review; error: unknown };

interface Kept {
  session: OpenPasskey;
  progress?: EvmProgress;
  payments: Map<string, Readonly<EvmKeptPayment>>;
  cancelled: Set<string>;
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

// The record of `session`, or undefined once it is no longer the open one: a late answer never lands on another login.
function recordOf(session: OpenPasskey): Kept | undefined {
  if (!sameSession(getOpenPasskey(), session)) return undefined;
  kept ??= { session, payments: new Map(), cancelled: new Set() };
  return kept;
}

function show(session: OpenPasskey, progress: EvmProgress | undefined): void {
  const record = recordOf(session);
  if (!record) return;
  record.progress = progress;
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

/** Whether a payment, named by its first version, was cancelled in this tab. */
export function cancelledHere(prepareId: string): boolean {
  return kept?.cancelled.has(prepareId) === true;
}

// The states of a submitted payment that say that nothing was sent and nothing will be.
const NOT_SENT_STATES: readonly string[] = ['rejected', 'expired', 'refused'];
// wallet-api's answers to the question for the outcome that say the same: it never received the signed transaction, or
// the prepared payment ended without it.
const NOT_SENT_CODES: readonly string[] = ['PaymentNotSubmitted', 'PrepareExpired', 'PrepareNotFound'];

function ended(review: Review, payment: WalletEvmPayment): EvmProgress {
  return NOT_SENT_STATES.includes(payment.state)
    ? { status: 'refused', review, error: { code: 'PaymentNotSubmitted' } }
    : { status: 'done', review, payment };
}

// `submit-refused` or `submit-unknown` of the package's EvmSubmitError, whose `signed` is the payment to submit again.
function submitFailure(error: unknown): { code: 'submit-refused' | 'submit-unknown'; signed: Signed } | undefined {
  const { code, signed } = (error ?? {}) as { code?: unknown; signed?: Signed };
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
 * Runs one payment (`run`: a send, a speed-up or a cancellation). `confirm` shows the review and answers the user's
 * decision; from its yes to the end of the submit the payment holds the wallet like a Bitcoin payment. A failure before
 * the signature is thrown and nothing was sent; one after it stands in the progress.
 */
export async function payEvm(
  run: (send: WalletEvmSend, review: EvmReviewer) => Promise<EvmResult>,
  confirm: (review: Review) => Promise<boolean>,
): Promise<void> {
  const { session, send } = openWallet();
  if (getDeskSend()?.operation || kept?.progress?.status === 'unknown') throw new Error(PASSKEY_PAYMENT_IN_FLIGHT);
  clearEvmProgress();
  const slot: { operation?: Promise<EvmResult> } = {};
  let held: { review: Review; release: () => void } | undefined;
  const operation = run(send, async (review) => {
    if (!(await confirm(review))) return false;
    // The review always yields first, so the operation is stored before the reservation reads it.
    if (!reserveEvmPayment(session, slot.operation as Promise<EvmResult>)) return false;
    held = { review, release: holdWalletLock() };
    show(session, { status: 'submitting', review });
    return true;
  });
  slot.operation = operation;
  try {
    const { payment, review, kept: checked } = await operation;
    const record = recordOf(session);
    record?.payments.set(payment.prepareId, checked);
    if (review.kind === 'cancel') record?.cancelled.add(payment.replaces ?? payment.prepareId);
    show(session, ended(review, payment));
  } catch (error) {
    const failure = submitFailure(error);
    if (!held || !failure) {
      if (held) show(session, undefined);
      throw error;
    }
    const { review } = held;
    show(
      session,
      failure.code === 'submit-unknown'
        ? { status: 'unknown', review, signed: failure.signed, error }
        : { status: 'refused', review, error },
    );
  } finally {
    settleEvmPayment(session, operation);
    held?.release();
  }
}

/** Submits the kept payment again and, where that proves nothing, asks wallet-api what became of it. */
export async function retryEvmPayment(): Promise<void> {
  const progress = kept?.progress;
  if (progress?.status !== 'unknown') return;
  const { session, send } = openWallet();
  const { review, signed } = progress;
  const slot: { operation?: Promise<EvmProgress> } = {};
  const release = holdWalletLock();
  const operation = Promise.resolve().then(() => {
    if (!reserveEvmPayment(session, slot.operation as Promise<EvmProgress>)) return progress;
    show(session, { status: 'submitting', review });
    return submitAgain(send, review, signed);
  });
  slot.operation = operation;
  try {
    show(session, await operation);
  } finally {
    settleEvmPayment(session, operation);
    release();
  }
}

async function submitAgain(send: WalletEvmSend, review: Review, signed: Signed): Promise<EvmProgress> {
  try {
    return ended(review, await send.submit(signed, { outcomeUnknown: true }));
  } catch (error) {
    if (submitFailure(error)?.code === 'submit-refused') return { status: 'refused', review, error };
    const { network, prepareId, hash } = signed;
    try {
      return ended(review, await send.outcome({ network, prepareId, hash }));
    } catch (answer) {
      const unknown: EvmProgress = { status: 'unknown', review, signed, error };
      const code = passkeyErrorCode(answer);
      if (code === undefined || !NOT_SENT_CODES.includes(code)) return unknown;
      // A submit that is still on its way could arrive after this answer: releasing the payment first excludes that.
      if (code === 'PaymentNotSubmitted') {
        try {
          await send.release(network, prepareId);
        } catch (failed) {
          if (!NOT_SENT_CODES.includes(passkeyErrorCode(failed) ?? '')) return unknown;
        }
      }
      return { status: 'refused', review, error: answer };
    }
  }
}
