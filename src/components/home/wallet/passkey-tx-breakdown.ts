import type { WalletBitcoinCancellation, WalletBitcoinCancellationState, WalletBitcoinOutgoing } from '@dfx.swiss/core';
import type { PasskeyBitcoinHistoryRow } from './passkey-bitcoin';
import { CANCELLING_TITLE, NOT_CONFIRMED, outcomeOpen, OUTGOING_TITLES, statusTitle } from './passkey-outgoing';
import { isCancellationRow, type ChildView, type SpeedUpView } from './passkey-speed-up-state';
import {
  SALE_CANCELLING,
  SALE_CONFIRMED,
  SALE_NOT_FINAL,
  SALE_OUTGOING_TITLES,
  SALE_UNCONFIRMED,
  saleOf,
} from './passkey-sale';
import { PAYMENT_NOT_FINAL } from './passkey-submit';

// What the transaction page shows of a payment beyond its status: the payment amount, the network fee and the total as
// rows of their own, the recipient with the exact amount it got, and for a cancelled payment both transactions. Every
// figure is wallet-api's (the account answer: its history row and its outbox row); nothing here prices or estimates.

export const RECIPIENT = 'Recipient';
export const TOTAL = 'Total';
export const ORIGINAL_TX = 'Original transaction';
export const CANCELLATION_TX = 'Cancellation transaction';
export const REFUND = 'Refund to your wallet';

// Payment amount (what reached the recipient), network fee and their total, in sats.
export interface TxAmounts {
  amount: number;
  fee: number;
  total: number;
}

// The amounts of a payment this wallet sent. The outbox row names them exactly (`amount` reaches the destination,
// `fee` is the network fee); a history row without one has only the net amount and the fee, so the payment amount is
// the net amount without the fee. Undefined where they cannot be told apart: a received payment (its fee was the
// sender's), a payment to the wallet itself (its amount stays in the wallet), a row without a fee, or a net amount that
// is not more than the fee.
export function txAmounts(row: PasskeyBitcoinHistoryRow, payment?: WalletBitcoinOutgoing): TxAmounts | undefined {
  if (row.direction !== 'outgoing') return undefined;
  if (payment && !isCancellationRow(payment)) {
    return { amount: payment.amount, fee: payment.fee, total: payment.amount + payment.fee };
  }
  if (typeof row.fee !== 'number') return undefined;
  const amount = -row.netAmount - row.fee;
  if (amount <= 0) return undefined;
  return { amount, fee: row.fee, total: amount + row.fee };
}

export interface TxRecipient {
  address: string;
  // Sats the address got.
  amount: number;
}

// The recipients of a payment with the exact amount each got: wallet-api's outbox row names its one destination. A
// history row without an outbox row (older than the outbox keeps) names none, and a cancelling replacement pays only the
// wallet itself; both show no recipient.
export function txRecipients(row: PasskeyBitcoinHistoryRow, payment?: WalletBitcoinOutgoing): TxRecipient[] {
  if (row.direction !== 'outgoing' || !payment || isCancellationRow(payment) || !payment.destination) return [];
  return [{ address: payment.destination, amount: payment.amount }];
}

// One of the two transactions of a cancelled payment, as the page shows it.
export interface CancelTx {
  txid: string;
  // Sats; undefined when the answer does not hold that transaction's outbox row.
  fee?: number;
  // The status text (a key of screens/home).
  status: string;
  // Unix seconds of this wallet's broadcast (or creation) of it, from wallet-api's outbox; null when unknown (always for an
  // incoming payment, whose sender's time is not known).
  sent: number | null;
}

export interface CancelPair {
  state: WalletBitcoinCancellationState;
  original: CancelTx;
  replacement: CancelTx;
  // Sats the cancellation pays (pending) or paid (cancelled) back to the wallet; undefined when it pays nothing back
  // (confirmedFirst, failed).
  refund?: number;
}

// The status of the cancelled payment per state of its cancellation: «Cancelling…» while the replacement waits,
// «Cancelled» once it is in a block, «Confirmed» when the payment (or its faster version) won; a refused cancellation
// leaves the payment's own status.
const ORIGINAL_STATUS: Record<WalletBitcoinCancellationState, string | undefined> = {
  pending: CANCELLING_TITLE,
  cancelled: OUTGOING_TITLES.replaced,
  confirmedFirst: OUTGOING_TITLES.confirmed,
  failed: undefined,
};

// The same for the original payment of a sale.
const SALE_ORIGINAL_STATUS: Record<WalletBitcoinCancellationState, string | undefined> = {
  pending: SALE_CANCELLING,
  cancelled: SALE_OUTGOING_TITLES.replaced,
  confirmedFirst: SALE_OUTGOING_TITLES.confirmed,
  failed: undefined,
};

// The status of the cancelling replacement per state: unconfirmed while it waits, confirmed in a block, never sent when
// the payment was confirmed first, refused by the node.
const REPLACEMENT_STATUS: Record<WalletBitcoinCancellationState, string> = {
  pending: 'Unconfirmed',
  cancelled: OUTGOING_TITLES.confirmed,
  confirmedFirst: OUTGOING_TITLES.failed,
  failed: OUTGOING_TITLES.rejected,
};

// A replacement without the cancellation of its payment in the answer: its state from its own outbox status.
function stateOf(replacement: WalletBitcoinOutgoing): WalletBitcoinCancellationState {
  if (replacement.status === 'confirmed') return 'cancelled';
  if (replacement.status === 'rejected' || replacement.status === 'failed') return 'failed';
  return 'pending';
}

function seconds(at: string | null | undefined): number | null {
  const ms = at ? Date.parse(at) : NaN;
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : null;
}

export function sentAt(payment: WalletBitcoinOutgoing | undefined): number | null {
  return seconds(payment?.broadcastAt ?? payment?.createdAt);
}

// A transaction wallet-api's outbox still has to send and the chain view does not list: the page of that transaction
// is titled «Being sent» (entryStatus of passkey-tx-detail.tsx), so its card says so too. One the chain view already
// lists (the outbox follows the chain in a separate job) reads as the chain view has it, unconfirmed, as its page does.
function beingSent(tx: WalletBitcoinOutgoing | undefined, chain: readonly { txid: string }[]): boolean {
  return tx?.status === 'queued' && !chain.some((row) => row.txid === tx.txid);
}

// The cancellation's card next to a payment with a faster version (cancelPair).
function spedUpReplacementStatus(
  state: WalletBitcoinCancellationState,
  replacement: WalletBitcoinOutgoing | undefined,
  chain: readonly { txid: string }[],
): string {
  if (state === 'pending' && beingSent(replacement, chain)) return OUTGOING_TITLES.queued;
  if (state === 'failed' && replacement?.status === 'failed') return OUTGOING_TITLES.failed;
  return REPLACEMENT_STATUS[state];
}

// The original payment and its cancelling replacement, for a page of either: the payment with its `cancellation`, or
// the replacement (`replacesTxid`) with the payment it cancels. `payments` are every outbox row of the answer
// (`unresolvedPayment` and `outgoing`). Undefined for a payment without a cancellation. `shownState` replaces the state
// of the answer where the page knows better: a chain row of the payment in a block while wallet-api's outbox still
// says the cancellation waits (the two are updated by separate jobs) is `confirmedFirst`.
// While wallet-api's bitcoinSpeedUp is off a faster version has no `replacementKind` and looks like a cancellation. A
// replacement that waits or is in a block is one only when wallet-api says so (`replacementKind`, or the `cancellation` of
// its payment, which names every cancellation that waits or is in a block): without that there is no pair, so the page
// never calls a payment cancelled whose faster version reached the recipient.
export function cancelPair(
  payment: WalletBitcoinOutgoing | undefined,
  payments: WalletBitcoinOutgoing[],
  shownState?: WalletBitcoinCancellationState,
  // A faster version of the payment that waits or is in a block (speedUpOf): the first card shows it instead of the
  // payment, with its own fee and status, so the page never calls the replaced payment confirmed.
  faster?: WalletBitcoinOutgoing,
  // The payment has a faster version (any speed-up row of it): only then a refused cancellation's first card reads
  // «Unconfirmed», as the speed-up cards call it; without one it reads wallet-api's status, as before the speed-up.
  spedUp = false,
  // The chain view of the answer (beingSent).
  chain: readonly { txid: string }[] = [],
): CancelPair | undefined {
  if (!payment) return undefined;
  let original: WalletBitcoinOutgoing | undefined;
  let replacement: WalletBitcoinOutgoing | undefined;
  let cancellation: Pick<WalletBitcoinCancellation, 'txid' | 'state' | 'fee' | 'refund'>;
  let originalTxid: string;
  if (isCancellationRow(payment)) {
    replacement = payment;
    originalTxid = payment.replacesTxid as string;
    original = payments.find((candidate) => candidate.txid === originalTxid);
    const named = payment.replacementKind === 'cancel' || original?.cancellation?.txid === payment.txid;
    if (!named && stateOf(payment) !== 'failed') return undefined;
    cancellation =
      original?.cancellation?.txid === payment.txid
        ? original.cancellation
        : { txid: payment.txid, state: stateOf(payment), fee: payment.fee, refund: payment.amount };
  } else {
    if (!payment.cancellation) return undefined;
    original = payment;
    originalTxid = payment.txid;
    cancellation = payment.cancellation;
    const txid = cancellation.txid;
    replacement = payments.find((candidate) => candidate.txid === txid);
  }
  const state = shownState ?? cancellation.state;
  const first = faster ?? original;
  // The original payment of a sale is named in the words of a sale (passkey-sale.ts).
  const sale = saleOf(original) !== undefined;
  // A payment with an open outcome reads as on its page and in the history (outcomeOpen).
  const notFinal = sale ? SALE_NOT_FINAL : PAYMENT_NOT_FINAL;
  // Without its row the payment is not known as a sale (saleOf above), so it reads as a payment.
  const status = outcomeOpen(first) ? notFinal : first ? statusTitle(first, sale) : OUTGOING_TITLES.broadcast;
  const own = sale ? SALE_ORIGINAL_STATUS[state] : ORIGINAL_STATUS[state];
  return {
    state,
    original: {
      txid: faster ? faster.txid : originalTxid,
      fee: first?.fee,
      // A refused cancellation leaves the first transaction as it is: wallet-api's status; next to the cards of a speed-up
      // «Unconfirmed» while it is broadcast or the chain view lists it, as they call it (of a sale: «Sale waits for
      // confirmation», as the sale's speed-up cards call it), and «Being sent» while it is queued and not listed
      // (beingSent), as speedUpPair calls a queued faster version, so one transaction never shows two states. A sale's
      // first transaction is named in the words of a sale.
      status:
        own ??
        (spedUp &&
        (first === undefined || first.status === 'broadcast' || (first.status === 'queued' && !beingSent(first, chain)))
          ? sale
            ? SALE_UNCONFIRMED
            : 'Unconfirmed'
          : status),
      sent: sentAt(first),
    },
    replacement: {
      txid: cancellation.txid,
      fee: cancellation.fee,
      // Of a payment with a faster version, a cancellation wallet-api still has to send reads «Being sent» (beingSent),
      // and one that ended without being sent «Could not be sent», as its own outbox status says (its own page takes
      // this card's status, passkey-tx-detail.tsx); of a payment never sped up it reads as on develop.
      status: spedUp ? spedUpReplacementStatus(state, replacement, chain) : REPLACEMENT_STATUS[state],
      sent: sentAt(replacement),
    },
    // Only a cancellation that waits or is in a block pays anything back; a refused one or one the payment beat does not.
    refund: state === 'pending' || state === 'cancelled' ? cancellation.refund : undefined,
  };
}

// wallet-api's bitcoinSpeedUp: the two transactions of a payment with a speed-up (speedUpOf), or of an incoming payment
// with the child that pays for it (childOf), as the page shows them, one card each.
export const REPLACED_BY_FASTER = 'Replaced by the faster transaction';

export interface TxPair {
  original: CancelTx;
  replacement: CancelTx;
}

const SPEED_UP_ORIGINAL_STATUS: Record<SpeedUpView['state'], string> = {
  pending: 'Unconfirmed',
  spedUp: REPLACED_BY_FASTER,
  confirmedFirst: OUTGOING_TITLES.confirmed,
  failed: 'Unconfirmed',
  notSent: 'Unconfirmed',
};

const SPEED_UP_REPLACEMENT_STATUS: Record<SpeedUpView['state'], string> = {
  pending: 'Unconfirmed',
  spedUp: OUTGOING_TITLES.confirmed,
  confirmedFirst: NOT_CONFIRMED,
  failed: OUTGOING_TITLES.rejected,
  notSent: OUTGOING_TITLES.failed,
};

// The cards of a sale's speed-up (passkey-sale.ts): where a card names the state of the sale, the words of a sale (it waits
// for confirmation, or it is confirmed and DFX processes it); a card that speaks of the transaction alone (replaced by
// the faster one, not confirmed, refused, not sent) reads as for every payment, since the sale goes on with the other.
const SALE_SPEED_UP_ORIGINAL_STATUS: Record<SpeedUpView['state'], string> = {
  ...SPEED_UP_ORIGINAL_STATUS,
  pending: SALE_UNCONFIRMED,
  confirmedFirst: SALE_CONFIRMED,
  failed: SALE_UNCONFIRMED,
  notSent: SALE_UNCONFIRMED,
};

const SALE_SPEED_UP_REPLACEMENT_STATUS: Record<SpeedUpView['state'], string> = {
  ...SPEED_UP_REPLACEMENT_STATUS,
  pending: SALE_UNCONFIRMED,
  spedUp: SALE_CONFIRMED,
};

export function speedUpPair(view: SpeedUpView, sale = false, chain: readonly { txid: string }[] = []): TxPair {
  return {
    original: {
      txid: view.original.txid,
      fee: view.original.fee,
      status: (sale ? SALE_SPEED_UP_ORIGINAL_STATUS : SPEED_UP_ORIGINAL_STATUS)[view.state],
      sent: sentAt(view.original),
    },
    replacement: {
      txid: view.replacement.txid,
      fee: view.replacement.fee,
      // A faster version wallet-api still has to send reads «Being sent» (beingSent), as develop names a queued payment
      // and as the cancellation pair and the incoming payment's page name the same transaction.
      status:
        view.state === 'pending' && beingSent(view.replacement, chain)
          ? (sale ? SALE_OUTGOING_TITLES : OUTGOING_TITLES).queued
          : (sale ? SALE_SPEED_UP_REPLACEMENT_STATUS : SPEED_UP_REPLACEMENT_STATUS)[view.state],
      sent: sentAt(view.replacement),
    },
  };
}

const CHILD_STATUS: Record<ChildView['state'], string> = {
  pending: 'Unconfirmed',
  confirmed: OUTGOING_TITLES.confirmed,
  refused: OUTGOING_TITLES.rejected,
  notSent: OUTGOING_TITLES.failed,
  cancelling: CANCELLING_TITLE,
  cancelled: OUTGOING_TITLES.replaced,
};

// The incoming payment (the sender's fee is not this wallet's, so none is shown) and the child that pays for it.
// The incoming payment's card has no time either: when the sender sent it is not known (a history row's `time` is the
// block's, which the page's «Date» shows). The child's card shows its live version (childOf): a faster version of the
// child that waits or is in a block, sent at its outbox time. A version wallet-api still has to send reads «Being sent»
// (beingSent), as its own page and its speed-up card call it.
export function childPair(
  parent: PasskeyBitcoinHistoryRow,
  child: ChildView,
  chain: readonly { txid: string }[] = [],
): TxPair {
  return {
    original: {
      txid: parent.txid,
      status: parent.confirmed ? OUTGOING_TITLES.confirmed : 'Unconfirmed',
      sent: null,
    },
    replacement: {
      txid: child.version.txid,
      fee: child.version.fee,
      status:
        child.state === 'pending' && beingSent(child.version, chain)
          ? OUTGOING_TITLES.queued
          : CHILD_STATUS[child.state],
      sent: sentAt(child.version),
    },
  };
}
