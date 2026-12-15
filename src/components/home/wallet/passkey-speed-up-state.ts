import {
  isWalletFeatureEnabled,
  type WalletBitcoinOutgoing,
  type WalletBitcoinSpeedUpState,
  type WalletConfig,
} from '@dfx.swiss/core';
import { useSyncExternalStore } from 'react';
import {
  PASSKEY_ERROR_SPEED_UP_ALREADY_SPENT,
  PASSKEY_ERROR_SPEED_UP_CHAIN,
  PASSKEY_ERROR_SPEED_UP_FUNDS,
  PASSKEY_ERROR_SPEED_UP_NO_FUNDS,
  PASSKEY_ERROR_SPEED_UP_NOT_FOUND,
  PASSKEY_ERROR_SPEED_UP_NOT_POSSIBLE,
  PASSKEY_ERROR_SPEED_UP_SENDER_REPLACED,
  PASSKEY_ERROR_SPEED_UP_SPENT_ONWARD,
  PASSKEY_ERROR_SPEED_UP_TOO_SMALL,
} from './passkey-error-text';

// Speed up an unconfirmed transaction of the passkey wallet (wallet-api's switch `bitcoinSpeedUp`, DFXswiss/wallet-api#172):
// what the account answer says about it. The app has no switch of its own (the owner's rule of 2026-12-15, a declared
// deviation of DFXswiss/app#2030 from "Feature configuration"): it follows `features.bitcoinSpeedUp` of wallet-api's
// `GET /v1/wallet/config`. While that is off,
// absent, not read yet or its read failed, every function here answers as if wallet-api had sent nothing of the speed-up,
// so nothing existing changes.

// The state of the switch in the last config the app read; off until one is read.
let speedUpOn = false;
const listeners = new Set<() => void>();

/**
 * Follows wallet-api's config: every screen that reads `GET /v1/wallet/config` hands the answer here, and `undefined`
 * when the read failed (then the speed-up is off, as without the feature).
 */
export function followWalletConfig(config: WalletConfig | undefined): void {
  const on = isWalletFeatureEnabled(config, 'bitcoinSpeedUp');
  if (on === speedUpOn) return;
  speedUpOn = on;
  listeners.forEach((listener) => listener());
}

/** Whether wallet-api offers the speed-up, as its last read config says. */
export function speedUpEnabled(): boolean {
  return speedUpOn;
}

function subscribeSpeedUp(listener: () => void): () => void {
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

// The state of the newest speed-up of a payment, from its outbox rows: `pending` (a faster version is on its way),
// `spedUp` (a faster version is in a block), `confirmedFirst` (the payment itself is in a block, so the faster one never
// will be) and `failed` (the node refused the faster version; the payment still waits).
export type SpeedUpState = 'pending' | 'spedUp' | 'confirmedFirst' | 'failed';

export const SPEED_UP_TEXTS: Record<SpeedUpState, string> = {
  pending: 'A faster version of this payment is being sent. It waits for confirmation.',
  spedUp: 'This payment was confirmed with the higher network fee.',
  confirmedFirst: 'This payment was confirmed before its faster version. It was confirmed without the speed-up.',
  failed: 'The Bitcoin network refused the faster transaction. The original one is still waiting for confirmation.',
};

// The state of a child that pays for an incoming transaction (child pays for parent).
export type ChildState = 'pending' | 'confirmed' | 'failed';

export const CHILD_TEXTS: Record<ChildState, string> = {
  pending: 'A transaction that speeds up this payment is being sent. It waits for confirmation.',
  confirmed: 'This payment was confirmed together with the transaction that sped it up.',
  failed: 'The Bitcoin network refused the faster transaction. The original one is still waiting for confirmation.',
};

// The same states on the child's own page: the transfer to the wallet itself says that it pays for an incoming payment.
export const CHILD_OWN_TEXTS: Record<ChildState, string> = {
  pending: 'This transfer to your wallet speeds up an incoming payment. It waits for confirmation.',
  confirmed: 'This transfer to your wallet sped up an incoming payment. It was confirmed.',
  failed: 'The Bitcoin network refused this transfer to your wallet. It does not speed up the incoming payment.',
};

// Why wallet-api says a transaction cannot be sped up (`speedUp.reason` of an outgoing or a history row), as the
// sentence the page shows instead of the button. The page asks for it only on an unconfirmed row that is no
// cancellation and no child of this wallet (passkey-tx-detail.tsx). The reasons of such a row (wallet-api
// speedUpRefusal, the version limit of outgoingView, historyWithSpeedUp) without a sentence are those the page already
// shows: PaymentAlreadyConfirmed (a faster version is in a block: «Faster transaction»), PaymentCancelled (the
// cancellation is in a block), CancelPending (the cancellation on its way) and PaymentNotBroadcast (the payment or its
// speed-up is still being sent: «Sending…», «Speeding up…»); ParentConfirmed only comes with a confirmed row.
export const SPEED_UP_REASON_TEXTS: Readonly<Record<string, string>> = {
  // A payment that is not broadcast (rejected or failed), or one with more than 25 versions.
  SpeedUpNotPossible: PASSKEY_ERROR_SPEED_UP_NOT_POSSIBLE,
  // An unconfirmed outgoing transaction that was not sent through wallet-api for this account.
  PaymentNotFound: PASSKEY_ERROR_SPEED_UP_NOT_FOUND,
  SpeedUpSendsEverything: PASSKEY_ERROR_SPEED_UP_NO_FUNDS,
  InsufficientFunds: PASSKEY_ERROR_SPEED_UP_FUNDS,
  OutputBelowCost: PASSKEY_ERROR_SPEED_UP_TOO_SMALL,
  TooManyUnconfirmedAncestors: PASSKEY_ERROR_SPEED_UP_CHAIN,
  PaymentNotReplaceable: PASSKEY_ERROR_SPEED_UP_NOT_POSSIBLE,
  PaymentSpentOnward: PASSKEY_ERROR_SPEED_UP_SPENT_ONWARD,
  ParentReplaced: PASSKEY_ERROR_SPEED_UP_SENDER_REPLACED,
  // An incoming row whose unconfirmed outputs are all spent or reserved by live prepared payments (wallet-api#172).
  OutputAlreadySpent: PASSKEY_ERROR_SPEED_UP_ALREADY_SPENT,
};

type Row = Pick<WalletBitcoinOutgoing, 'replacesTxid' | 'replacementKind' | 'parentTxid'>;

// A replacement that speeds its payment up: still a payment to the recipient, never a payment to the wallet itself.
export function isSpeedUpRow(row: Row): boolean {
  return speedUpOn && Boolean(row.replacesTxid) && row.replacementKind === 'speedUp';
}

// A replacement that cancels its payment (today's behaviour): every replacement but a speed-up.
export function isCancellationRow(row: Row): boolean {
  return Boolean(row.replacesTxid) && !isSpeedUpRow(row);
}

// A child that pays for an incoming transaction: one transfer to the wallet itself that costs its fee.
export function isChildRow(row: Row): boolean {
  return speedUpOn && !row.replacesTxid && typeof row.parentTxid === 'string' && row.parentTxid !== '';
}

// Whether the page offers Speed up for a row: wallet-api's switch, and its answer that it is possible now.
export function offersSpeedUp(state: WalletBitcoinSpeedUpState | undefined): boolean {
  return speedUpOn && state?.possible === true;
}

// The sentence the page shows instead of Speed up, or undefined (see SPEED_UP_REASON_TEXTS).
export function speedUpReasonText(state: WalletBitcoinSpeedUpState | undefined): string | undefined {
  if (!speedUpOn || state === undefined || state.possible || !state.reason) return undefined;
  return Object.prototype.hasOwnProperty.call(SPEED_UP_REASON_TEXTS, state.reason)
    ? SPEED_UP_REASON_TEXTS[state.reason]
    : undefined;
}

const OPEN: WalletBitcoinOutgoing['status'][] = ['queued', 'broadcast'];
const REFUSED: WalletBitcoinOutgoing['status'][] = ['rejected', 'failed'];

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
// jobs, so a chain row in a block decides which version won while the outbox still waits.
export function speedUpOf(
  payment: WalletBitcoinOutgoing | undefined,
  payments: WalletBitcoinOutgoing[],
  confirmedTxid?: string,
): SpeedUpView | undefined {
  if (!payment || payment.replacesTxid) return undefined;
  const speedUps = payments.filter((row) => isSpeedUpRow(row) && row.replacesTxid === payment.txid);
  if (speedUps.length === 0) return undefined;
  const inBlock =
    speedUps.find((row) => row.status === 'confirmed') ?? speedUps.find((row) => row.txid === confirmedTxid);
  if (inBlock) return { state: 'spedUp', original: payment, replacement: inBlock };
  const latest = newest(speedUps);
  if (payment.status === 'confirmed' || confirmedTxid === payment.txid) {
    return { state: 'confirmedFirst', original: payment, replacement: latest };
  }
  return { state: OPEN.includes(latest.status) ? 'pending' : 'failed', original: payment, replacement: latest };
}

// The newest child that pays for the incoming transaction `parentTxid`, with its state; undefined without one.
export function childOf(
  parentTxid: string,
  payments: WalletBitcoinOutgoing[],
): { state: ChildState; child: WalletBitcoinOutgoing } | undefined {
  const children = payments.filter((row) => isChildRow(row) && row.parentTxid === parentTxid);
  if (children.length === 0) return undefined;
  const child = newest(children);
  return { state: childState(child), child };
}

// The state of a child from its outbox status: in a block, refused by the network, or still on its way.
export function childState(child: Pick<WalletBitcoinOutgoing, 'status'>): ChildState {
  return child.status === 'confirmed' ? 'confirmed' : REFUSED.includes(child.status) ? 'failed' : 'pending';
}

// Whether a payment wallet-api still sends has a faster version on its way: wallet-api names its live version
// (`currentTxid`), which is another transaction than the payment while a speed-up is queued or broadcast.
export function speedingUp(row: Pick<WalletBitcoinOutgoing, 'txid' | 'currentTxid' | 'status'>): boolean {
  return speedUpOn && typeof row.currentTxid === 'string' && row.currentTxid !== row.txid && OPEN.includes(row.status);
}
