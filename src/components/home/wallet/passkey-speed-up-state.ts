import type { WalletBitcoinOutgoing, WalletBitcoinSpeedUpState, WalletConfig } from '@dfx.swiss/core';
import { useSyncExternalStore } from 'react';
import {
  PASSKEY_ERROR_SPEED_UP_ALREADY_SPENT,
  PASSKEY_ERROR_SPEED_UP_ANCESTRY,
  PASSKEY_ERROR_SPEED_UP_CHAIN,
  PASSKEY_ERROR_SPEED_UP_NOT_FOUND,
  PASSKEY_ERROR_SPEED_UP_NOT_POSSIBLE,
  PASSKEY_ERROR_SPEED_UP_SENDER_REPLACED,
  PASSKEY_ERROR_SPEED_UP_SPENT_ONWARD,
} from './passkey-error-text';
import { isWalletFeatureEnabled } from './passkey-wallet-features';

// Speed up an unconfirmed transaction of the passkey wallet (wallet-api's switch `bitcoinSpeedUp`, DFXswiss/wallet-api#172):
// what the account answer says about it. The app has no switch of its own (CONTRIBUTING.md, "A feature switch exists
// only once"): it follows `features.bitcoinSpeedUp` of wallet-api's `GET /v1/wallet/config`, read through
// `passkey-wallet-features.ts` like every switch of wallet-api.
//
// Two things are kept apart. How a row is READ (titles, speed-up or cancellation, the faster version of a payment, fee
// and total, the txid Cancel payment names, the child of an incoming payment, the sentences) follows only the row's own
// fields: wallet-api sends `replacementKind`, `currentTxid`, `parentTxid` and `speedUp` only while its switch is on, so a
// row without them reads as before the speed-up (a row with `replacesTxid` and no `replacementKind` is a cancellation;
// that it cancelled its payment is said only when wallet-api names it, `cancelPair` of passkey-tx-breakdown.ts), and no
// config read, failed, late or cancelled, changes how an answer already shown is read. What is OFFERED (the Speed
// up button, the reason instead of it, the review and its requests, the hand-off of a pending incoming entry to its
// Bitcoin page) follows the switch as the last config read says: off until one is read, and off after a failed read.
//
// This module derives what wallet-api does not answer yet (a declared deviation from "Where the logic lives", follow-up
// in DFXswiss/wallet-api): which version of a sped-up payment won (`speedUpOf`, reconciling the chain view with a lagging
// outbox) and what a child and its incoming payment did together (`childOf`, `childOutcome`, by block heights).

// The state of the switch in the last config the app read; off until one is read.
let speedUpOn = false;
// Whether the last config read succeeded and said the switch is off. A failed read (or none yet) offers nothing either,
// but says nothing about wallet-api's switch, which may be on.
let speedUpReadOff = false;
const listeners = new Set<() => void>();

/**
 * Follows wallet-api's config: every screen that reads `GET /v1/wallet/config` hands the answer here, and `undefined`
 * when the read failed (then the speed-up is off, as without the feature).
 */
export function followWalletConfig(config: WalletConfig | undefined): void {
  const on = isWalletFeatureEnabled(config, 'bitcoinSpeedUp');
  speedUpReadOff = config !== undefined && !on;
  if (on === speedUpOn) return;
  speedUpOn = on;
  listeners.forEach((listener) => listener());
}

/** Whether wallet-api offers the speed-up, as its last read config says. */
export function speedUpEnabled(): boolean {
  return speedUpOn;
}

/** Whether the last config read succeeded and said wallet-api's switch is off (not after a failed read or before one). */
export function speedUpReadAsOff(): boolean {
  return speedUpReadOff;
}

/** Calls `listener` whenever a read config switches the speed-up on or off, until the returned function ends it. */
export function subscribeSpeedUp(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** speedUpEnabled for a component: it renders again when a read config switches the speed-up on or off. */
export function useSpeedUpEnabled(): boolean {
  return useSyncExternalStore(subscribeSpeedUp, speedUpEnabled, speedUpEnabled);
}

export const SPEED_UP = 'Speed up';
export const SPEEDING_UP_TITLE = 'Speeding up…';
export const SPED_UP_TX = 'Faster transaction';
export const INCOMING_TX = 'Incoming transaction';
export const CONFIRMED_WITHOUT_SPEED_UP = 'Confirmed, without the speed-up';

// The state of the speed-up of a payment, from its outbox rows: `pending` (a faster version is on its way),
// `spedUp` (a faster version is in a block), `confirmedFirst` (the payment itself is in a block, so the faster one never
// will be), `failed` (the node refused the faster version, wallet-api's `rejected`; the payment still waits) and
// `notSent` (wallet-api could not send it, its `failed`; the payment still waits).
export type SpeedUpState = 'pending' | 'spedUp' | 'confirmedFirst' | 'failed' | 'notSent';

export const SPEED_UP_TEXTS: Record<SpeedUpState, string> = {
  pending: 'A faster version of this payment is being sent. It waits for confirmation.',
  spedUp: 'This payment was confirmed with the higher network fee.',
  confirmedFirst: 'This payment was confirmed before its faster version. It was confirmed without the speed-up.',
  failed: 'The Bitcoin network refused the faster transaction. The original one is still waiting for confirmation.',
  notSent: 'The faster transaction could not be sent. The original one is still waiting for confirmation.',
};

// The state of a child that pays for an incoming transaction (child pays for parent), from its outbox status: on its
// way, in a block, refused by the node (`rejected`) or not sent by wallet-api (`failed`).
export type ChildState = 'pending' | 'confirmed' | 'refused' | 'notSent';

// What a child and its incoming payment did together, from both rows (childOutcome). The incoming payment may be
// confirmed in a block before its child (its own fee was enough), and the child then stays valid and is mined later.
// `pending`: the child waits, the incoming payment is not known to be confirmed; `before`: the incoming payment is
// confirmed and the child still waits; `after`: the child was confirmed in a later block than the incoming payment;
// `together`: both in the same block; `confirmed`: the child is confirmed and a height is missing (nothing more is
// said); `refused`, `notSent`: the child will never be in a block and the incoming payment is not known to be
// confirmed; `without`: the same with the incoming payment confirmed.
export type ChildOutcome =
  | 'pending'
  | 'before'
  | 'after'
  | 'together'
  | 'confirmed'
  | 'refused'
  | 'notSent'
  | 'without'
  | 'cancelling'
  | 'cancellingAfter'
  | 'cancelled';

// A child that is being cancelled or was cancelled (its cancellation of wallet-api, `cancellation.state`): its page shows
// the cancellation like any payment's, and the incoming payment's page says only that. The cancellation spends the same
// output of the incoming payment, so no sentence claims the incoming payment was confirmed without it.
export type ChildCancelState = 'cancelling' | 'cancelled';
type ChildCancelOutcome = ChildCancelState | 'cancellingAfter';

const WITHOUT_SPEED_UP =
  'This payment was confirmed before the transaction that was meant to speed it up. It was confirmed without the speed-up.';

// The incoming payment's page.
export const CHILD_TEXTS: Record<ChildOutcome, string> = {
  pending: 'A transaction that speeds up this payment is being sent. It waits for confirmation.',
  before: WITHOUT_SPEED_UP,
  after: WITHOUT_SPEED_UP,
  together: 'This payment was confirmed together with the transaction that sped it up.',
  confirmed: 'This payment and the transaction that was meant to speed it up are both confirmed.',
  refused:
    'The Bitcoin network refused the transaction that was meant to speed up this payment. This payment is still waiting for confirmation.',
  notSent:
    'The transaction that was meant to speed up this payment could not be sent. This payment is still waiting for confirmation.',
  without: 'This payment was confirmed without the speed-up.',
  cancelling:
    'The transaction that was meant to speed up this payment is being cancelled. This payment is still waiting for confirmation.',
  cancellingAfter: 'This payment is confirmed. The transaction that was meant to speed it up is being cancelled.',
  cancelled: 'The transaction that was meant to speed up this payment was cancelled.',
};

// The child's own page: the transfer to the wallet itself says what it did for the incoming payment. A refused or unsent
// child says so whatever the incoming payment did (`without` takes the text of the child's state).
export const CHILD_OWN_TEXTS: Record<Exclude<ChildOutcome, 'without' | ChildCancelOutcome>, string> = {
  pending: 'This transfer to your wallet was made to speed up an incoming payment. It waits for confirmation.',
  before:
    'The incoming payment was confirmed without this transfer. This transfer now only moves the amount within your wallet and waits for confirmation.',
  after:
    'The incoming payment was confirmed without this transfer. This transfer only moved the amount within your wallet and was confirmed later.',
  together: 'This transfer to your wallet sped up an incoming payment. Both were confirmed in the same block.',
  confirmed: 'This transfer to your wallet was made to speed up an incoming payment. It was confirmed.',
  refused: 'The Bitcoin network refused this transfer to your wallet. It does not speed up the incoming payment.',
  notSent: 'This transfer to your wallet could not be sent. It does not speed up the incoming payment.',
};

type InBlock = { confirmed: boolean; height?: number | null };

// What a child (its state and block height) and its incoming payment (its row, unknown when the loaded history does not
// hold it) did together. A height that is missing never decides «together» or «after».
export function childOutcome(
  incoming: InBlock | undefined,
  state: ChildState,
  childHeight: number | null | undefined,
): Exclude<ChildOutcome, ChildCancelOutcome>;
export function childOutcome(
  incoming: InBlock | undefined,
  state: ChildState | ChildCancelState,
  childHeight: number | null | undefined,
): ChildOutcome;
export function childOutcome(
  incoming: InBlock | undefined,
  state: ChildState | ChildCancelState,
  childHeight: number | null | undefined,
): ChildOutcome {
  const incomingConfirmed = incoming?.confirmed === true;
  if (state === 'cancelling') return incomingConfirmed ? 'cancellingAfter' : 'cancelling';
  if (state === 'cancelled') return 'cancelled';
  if (state === 'refused' || state === 'notSent') return incomingConfirmed ? 'without' : state;
  if (state === 'pending') return incomingConfirmed ? 'before' : 'pending';
  const height = incoming?.height;
  if (incomingConfirmed && typeof height === 'number' && typeof childHeight === 'number') {
    if (childHeight === height) return 'together';
    if (childHeight > height) return 'after';
  }
  return 'confirmed';
}

// The sentence of the child's own page for an outcome (never a cancellation's: its page shows the cancellation).
export function childOwnText(outcome: Exclude<ChildOutcome, ChildCancelOutcome>, state: ChildState): string {
  return CHILD_OWN_TEXTS[outcome === 'without' ? (state as 'refused' | 'notSent') : outcome];
}

// Why wallet-api says a transaction cannot be sped up (`speedUp.reason` of an outgoing or a history row), as the
// sentence the page shows instead of the button. The page asks for it only on an unconfirmed row that is no
// cancellation and no child of this wallet (passkey-tx-detail.tsx). Every reason wallet-api answers on such a row
// (speedUpRefusal, the version limit of outgoingView and historyWithSpeedUp of wallet-api develop, whose contract
// DFXswiss/wallet-api#204 set, and of a wallet-api before it) has a sentence here or is one the page already shows (SPEED_UP_REASONS_SHOWN); any other reason shows the general
// sentence (speedUpReasonText), never nothing.
export const SPEED_UP_REASON_TEXTS: Readonly<Record<string, string>> = {
  // A payment that is not broadcast (rejected or failed), or one with more than 25 versions.
  SpeedUpNotPossible: PASSKEY_ERROR_SPEED_UP_NOT_POSSIBLE,
  // An unconfirmed outgoing transaction that was not sent through wallet-api for this account.
  PaymentNotFound: PASSKEY_ERROR_SPEED_UP_NOT_FOUND,
  // Also on an incoming or self row (wallet-api develop, since DFXswiss/wallet-api#204): its unconfirmed ancestors
  // exceed the limits even for the smallest child.
  TooManyUnconfirmedAncestors: PASSKEY_ERROR_SPEED_UP_CHAIN,
  PaymentNotReplaceable: PASSKEY_ERROR_SPEED_UP_NOT_POSSIBLE,
  PaymentSpentOnward: PASSKEY_ERROR_SPEED_UP_SPENT_ONWARD,
  ParentReplaced: PASSKEY_ERROR_SPEED_UP_SENDER_REPLACED,
  // An incoming row whose unconfirmed outputs are all spent or reserved by live prepared payments (wallet-api#172).
  OutputAlreadySpent: PASSKEY_ERROR_SPEED_UP_ALREADY_SPENT,
  // wallet-api develop, since DFXswiss/wallet-api#204: an incoming row whose fee, or the fee or chain of an unconfirmed
  // ancestor, is not stored yet (retryable).
  AncestryUnknown: PASSKEY_ERROR_SPEED_UP_ANCESTRY,
};

// The reasons without a sentence of their own: the page already says why. PaymentAlreadyConfirmed (a faster version is
// in a block: «Faster transaction»), PaymentCancelled (the cancellation is in a block), CancelPending (the cancellation
// on its way) and PaymentNotBroadcast (the payment or its speed-up is still being sent: «Being sent», «Speeding up…»);
// ParentConfirmed only comes with a confirmed row.
export const SPEED_UP_REASONS_SHOWN: readonly string[] = [
  'PaymentAlreadyConfirmed',
  'PaymentCancelled',
  'CancelPending',
  'PaymentNotBroadcast',
  'ParentConfirmed',
];

type Row = Pick<WalletBitcoinOutgoing, 'replacesTxid' | 'replacementKind' | 'parentTxid'>;

// A replacement that speeds its payment up: still a payment to the recipient, never a payment to the wallet itself. Read
// from the row alone (`replacementKind` comes only while wallet-api's switch is on). wallet-api sends `replacementKind`
// only together with `replacesTxid`; the guard keeps a row without it from being read as a faster version (not every
// use matches `replacesTxid` first: outgoingOfHistoryRow takes the first such row an entry names, cancelledLive matches
// by `currentTxid`).
export function isSpeedUpRow(row: Row): boolean {
  return Boolean(row.replacesTxid) && row.replacementKind === 'speedUp';
}

// A replacement that cancels its payment (today's behaviour): every replacement but a speed-up.
export function isCancellationRow(row: Row): boolean {
  return Boolean(row.replacesTxid) && !isSpeedUpRow(row);
}

// A child that pays for an incoming transaction: one transfer to the wallet itself that costs its fee. Read from the row
// alone (`parentTxid` comes only while wallet-api's switch is on).
export function isChildRow(row: Row): boolean {
  return !row.replacesTxid && typeof row.parentTxid === 'string' && row.parentTxid !== '';
}

// Whether the page offers Speed up for a row: wallet-api's switch, and its answer that it is possible now.
export function offersSpeedUp(state: WalletBitcoinSpeedUpState | null | undefined): boolean {
  return speedUpOn && state?.possible === true;
}

// The sentence the page shows instead of Speed up, or undefined where the page says why itself (SPEED_UP_REASONS_SHOWN).
// A reason this app does not know (a newer wallet-api) or none at all shows the general sentence: wallet-api said no.
export function speedUpReasonText(state: WalletBitcoinSpeedUpState | null | undefined): string | undefined {
  if (!speedUpOn || !state || state.possible) return undefined;
  // No reason (or one that is no text) is in neither list: the general sentence.
  const reason = state.reason as string;
  if (SPEED_UP_REASONS_SHOWN.includes(reason)) return undefined;
  return Object.prototype.hasOwnProperty.call(SPEED_UP_REASON_TEXTS, reason)
    ? SPEED_UP_REASON_TEXTS[reason]
    : PASSKEY_ERROR_SPEED_UP_NOT_POSSIBLE;
}

const OPEN: WalletBitcoinOutgoing['status'][] = ['queued', 'broadcast'];

function newest(rows: WalletBitcoinOutgoing[]): WalletBitcoinOutgoing {
  return rows.reduce((latest, row) => (Date.parse(row.createdAt) > Date.parse(latest.createdAt) ? row : latest));
}

// The payment a row stands for: a speed-up stands for the payment it speeds up (one entry), every other row for itself.
export function paymentOfRow(
  row: WalletBitcoinOutgoing | undefined,
  payments: WalletBitcoinOutgoing[],
): WalletBitcoinOutgoing | undefined {
  if (!row || !isSpeedUpRow(row)) return row;
  return payments.find((candidate) => candidate.txid === row.replacesTxid && !candidate.replacesTxid) ?? row;
}

export interface SpeedUpView {
  state: SpeedUpState;
  original: WalletBitcoinOutgoing;
  // The faster version shown: the one in a block, else the newest.
  replacement: WalletBitcoinOutgoing;
}

// The speed-up of a payment from the outbox rows of one answer, or undefined for a payment without one. `confirmedTxid`
// is the txid of a chain row in a block the page shows: wallet-api updates its chain view and its outbox in separate
// jobs, so a chain row in a block decides which version won while the outbox still waits, and also over an outbox that
// names another version in a block (after a reorg), as for the cancellation (shownCancellation of passkey-tx-detail.tsx).
export function speedUpOf(
  payment: WalletBitcoinOutgoing | undefined,
  payments: WalletBitcoinOutgoing[],
  confirmedTxid?: string,
): SpeedUpView | undefined {
  if (!payment || payment.replacesTxid) return undefined;
  const speedUps = payments.filter((row) => isSpeedUpRow(row) && row.replacesTxid === payment.txid);
  if (speedUps.length === 0) return undefined;
  const originalInBlock = confirmedTxid === payment.txid;
  const inBlock = originalInBlock
    ? undefined
    : (speedUps.find((row) => row.txid === confirmedTxid) ?? speedUps.find((row) => row.status === 'confirmed'));
  if (inBlock) return { state: 'spedUp', original: payment, replacement: inBlock };
  const latest = newest(speedUps);
  if (payment.status === 'confirmed' || originalInBlock) {
    return { state: 'confirmedFirst', original: payment, replacement: latest };
  }
  // An earlier faster version still waits when a newer one was refused: the payment is still being sped up.
  const open = speedUps.filter((row) => OPEN.includes(row.status));
  if (open.length > 0) return { state: 'pending', original: payment, replacement: newest(open) };
  // «The original one is still waiting» is true only while wallet-api still sends the payment; a payment that ended
  // (refused, not sent, replaced) shows its own end state, nothing of the speed-up.
  if (!OPEN.includes(payment.status)) return undefined;
  if (latest.status === 'rejected') return { state: 'failed', original: payment, replacement: latest };
  if (latest.status === 'failed') return { state: 'notSent', original: payment, replacement: latest };
  // A faster version replaced by something else that is neither on its way nor in a block: nothing true to say.
  return undefined;
}

// The txid of a version of `payment` (the payment itself or one of its faster versions) that a row of the chain view
// shows in a block, whatever page the answer is shown on: wallet-api's outbox may lag behind its chain view, and a
// version in a block decides which one won (speedUpOf) and that nothing is offered any more.
export function confirmedVersion(
  payment: WalletBitcoinOutgoing | undefined,
  payments: WalletBitcoinOutgoing[],
  history: { txid: string; confirmed: boolean }[],
): string | undefined {
  if (!payment) return undefined;
  const versions = new Set([
    payment.txid,
    ...payments.filter((row) => isSpeedUpRow(row) && row.replacesTxid === payment.txid).map((row) => row.txid),
  ]);
  return history.find((row) => row.confirmed && versions.has(row.txid))?.txid;
}

// A child with its live version: the child itself, or the faster version of it that waits or is in a block (a child is a
// payment of the account, which wallet-api speeds up and cancels like any other). `state` is the state of that version,
// or the state of the child's cancellation.
export interface ChildView {
  state: ChildState | ChildCancelState;
  child: WalletBitcoinOutgoing;
  version: WalletBitcoinOutgoing;
}

// The live version of a child, from the outbox rows and the chain view (`history`). A chain row in a block decides first
// (wallet-api's outbox may lag behind it): the cancellation's, else the child's or a faster version's (confirmedVersion).
// Else a cancellation that waits (with the live faster version it competes with) or is done, else a faster version that
// waits or is in a block (speedUpOf), else the child itself. A refused or unsent faster version leaves the child as it
// is. Undefined for a child that ended without any of these (replaced by something neither waiting nor in a block).
export function liveChild(
  child: WalletBitcoinOutgoing,
  payments: WalletBitcoinOutgoing[],
  history: { txid: string; confirmed: boolean }[],
): ChildView | undefined {
  const cancellation = child.cancellation;
  if (cancellation && history.some((row) => row.confirmed && row.txid === cancellation.txid)) {
    return { state: 'cancelled', child, version: child };
  }
  const inBlock = confirmedVersion(child, payments, history);
  if (!inBlock && cancellation?.state === 'pending') {
    // The cancellation competes with the child's live version, read as the child's own page reads it (cancelledLive of
    // passkey-tx-detail.tsx): wallet-api's `currentTxid`, a faster version of the child still on its way; else the
    // child itself. Both pages then name one transaction and its fee.
    const live = payments.find(
      (row) => row.txid === child.currentTxid && isSpeedUpRow(row) && OPEN.includes(row.status),
    );
    return { state: 'cancelling', child, version: live ?? child };
  }
  if (!inBlock && cancellation?.state === 'cancelled') return { state: 'cancelled', child, version: child };
  const faster = speedUpOf(child, payments, inBlock);
  if (faster?.state === 'spedUp') return { state: 'confirmed', child, version: faster.replacement };
  if (faster?.state === 'pending') return { state: 'pending', child, version: faster.replacement };
  if (inBlock === child.txid) return { state: 'confirmed', child, version: child };
  const state = childState(child);
  return state ? { state, child, version: child } : undefined;
}

// The newest child that pays for the incoming transaction `parentTxid` and has a live version, with that version;
// undefined without one. A child replaced by nothing that waits or is in a block pays for nothing any more.
export function childOf(
  parentTxid: string,
  payments: WalletBitcoinOutgoing[],
  history: { txid: string; confirmed: boolean }[] = [],
): ChildView | undefined {
  const views = payments
    .filter((row) => isChildRow(row) && row.parentTxid === parentTxid)
    .map((row) => liveChild(row, payments, history))
    .filter((view): view is ChildView => view !== undefined);
  if (views.length === 0) return undefined;
  const child = newest(views.map((view) => view.child));
  return views.find((view) => view.child === child);
}

// The state of a child from its outbox status: in a block, refused by the network, not sent, or still on its way;
// undefined for a child that was itself replaced (cancelled), which pays for nothing any more.
export function childState(child: Pick<WalletBitcoinOutgoing, 'status'>): ChildState | undefined {
  if (child.status === 'confirmed') return 'confirmed';
  if (child.status === 'rejected') return 'refused';
  if (child.status === 'failed') return 'notSent';
  return OPEN.includes(child.status) ? 'pending' : undefined;
}

// Whether a payment wallet-api still sends has a faster version on its way: wallet-api names its live version
// (`currentTxid`), which is another transaction than the payment while a speed-up is queued or broadcast.
export function speedingUp(row: Pick<WalletBitcoinOutgoing, 'txid' | 'currentTxid' | 'status'>): boolean {
  return typeof row.currentTxid === 'string' && row.currentTxid !== row.txid && OPEN.includes(row.status);
}

// Whether a payment wallet-api names `replaced` was replaced by its faster version and not by a cancellation: its live
// version (`currentTxid`) is another transaction, which is in a block and pays the same recipient.
export function spedUp(row: Pick<WalletBitcoinOutgoing, 'txid' | 'currentTxid'>): boolean {
  return typeof row.currentTxid === 'string' && row.currentTxid !== row.txid;
}
