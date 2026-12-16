import type { WalletBitcoinOutgoing } from '@dfx.swiss/core';
import { FeatureFlags } from '../../../config/feature-flags';
import { formatBtc, HISTORY_TITLES } from './passkey-bitcoin';
import { SALE_CANCELLING, SALE_OUTGOING_TITLES, SALE_ROW_TITLE, saleOf, saleProceedsText } from './passkey-sale';
import type { PasskeyTx } from './passkey-wallet-history';

// The button of the transaction page (passkey-tx-detail.tsx); the home screen offers no Cancel payment of its own.
export const CANCEL_PAYMENT = 'Cancel payment';
// wallet-api's status of a payment it received, in the words of the wallet. The app keeps no payment state of its own:
// what it shows here is the account answer (`outgoing`, `unresolvedPayment`).
export const OUTGOING_TITLES: Record<WalletBitcoinOutgoing['status'], string> = {
  queued: 'Being sent',
  broadcast: 'Sent, waiting for confirmation',
  confirmed: 'Confirmed',
  rejected: 'Refused by the Bitcoin network',
  failed: 'Could not be sent',
  replaced: 'Cancelled',
};
export const CANCELLING_TITLE = 'Cancelling…';

// The title of a payment: wallet-api's status, or the state of its cancellation while one is pending or done
// (`cancellation` of the account answer, feature walletBitcoinCancel). A payment of a sale (`sale` of the outbox row,
// passkey-sale.ts) is named as a sale in every state.
export function outgoingTitle(row: WalletBitcoinOutgoing): string {
  const sale = saleOf(row) !== undefined;
  if (row.cancellation?.state === 'cancelled') return sale ? SALE_OUTGOING_TITLES.replaced : OUTGOING_TITLES.replaced;
  if (row.cancellation?.state === 'pending') return sale ? SALE_CANCELLING : CANCELLING_TITLE;
  return (sale ? SALE_OUTGOING_TITLES : OUTGOING_TITLES)[row.status];
}

// Whether the app offers Cancel payment for a row: wallet-api decides (`cancellable`), the switch decides whether the
// entry exists at all.
export function offersCancel(row: WalletBitcoinOutgoing): boolean {
  return FeatureFlags.walletBitcoinCancel && row.cancellable === true;
}

// A payment whose cancelling replacement is in a block (wallet-api's status `replaced`, or its cancellation `cancelled`):
// it never reaches the chain, and the history shows only the replacement with its fee.
function cancelled(row: WalletBitcoinOutgoing): boolean {
  return row.status === 'replaced' || row.cancellation?.state === 'cancelled';
}

// The payments wallet-api still sends, or that ended without reaching the chain in the last days. A confirmed payment
// is in the history already and is left out here, and so is a cancelling replacement: its payment shows its state while
// the cancellation waits for a block, and leaves the list once it is cancelled.
export function shownOutgoing(
  unresolved: WalletBitcoinOutgoing | undefined,
  outgoing: WalletBitcoinOutgoing[],
): WalletBitcoinOutgoing[] {
  const rows = outgoing.filter((row) => row.status !== 'confirmed' && !row.replacesTxid && !cancelled(row));
  if (
    unresolved &&
    !unresolved.replacesTxid &&
    !cancelled(unresolved) &&
    !rows.some((row) => row.txid === unresolved.txid)
  ) {
    rows.unshift(unresolved);
  }
  return rows;
}

// The payment a row of the history names, or undefined: by its page id (`pageId` of the payment, for a row of the
// Bitcoin history, a row of a payment the history does not hold yet, or an entry of the merged history with
// wallet-api's opaque id), or by one of the chain transactions of an entry of the merged history. A tap on that row
// opens the payment's transaction page, the only place of Cancel payment, instead of the row's own page.
export function outgoingOfHistoryRow(
  unresolved: WalletBitcoinOutgoing | undefined,
  outgoing: WalletBitcoinOutgoing[],
  pageId: (row: WalletBitcoinOutgoing) => string | undefined,
  id: string,
  chainTxids: string[] = [],
): WalletBitcoinOutgoing | undefined {
  return shownOutgoing(unresolved, outgoing).find((row) => pageId(row) === id || chainTxids.includes(row.txid));
}

// A payment that ended without reaching the chain (refused by the network, or not sent at all) and whose cancellation
// does not run: the history names its state in red, like a failed entry. Every other shown payment can still change and
// names its state in yellow.
function paymentEnded(row: WalletBitcoinOutgoing): boolean {
  return row.cancellation?.state !== 'pending' && (row.status === 'rejected' || row.status === 'failed');
}

// The state of a payment as the history row shows it: wallet-api's status under the date.
function paymentState(row: WalletBitcoinOutgoing): Pick<PasskeyTx, 'pending' | 'pendingLabel' | 'statusLabel'> {
  const title = outgoingTitle(row);
  return paymentEnded(row)
    ? { pending: false, pendingLabel: undefined, statusLabel: title }
    : { pending: true, pendingLabel: title, statusLabel: undefined };
}

// The history row of a payment the history does not hold (yet): queued by wallet-api and not yet seen by the chain
// sync, refused by the network, or not sent at all. `id` is the id its row opens (the payment's page id); without one
// (with opaque links: no historyId) the row is shown without a link.
// A payment of a sale is a row of a sale: «Sold», the coins sold and the proceeds DFX quoted, never «Sent».
export function paymentRow(
  row: WalletBitcoinOutgoing,
  id: string | undefined,
  translate: (key: string) => string,
): PasskeyTx {
  const sale = saleOf(row);
  return {
    txid: id,
    historyId: id,
    type: sale ? 'sell' : 'send',
    title: translate(sale ? SALE_ROW_TITLE : HISTORY_TITLES.outgoing),
    date: '',
    amount: `-${formatBtc(row.amount)}`,
    direction: 'out',
    fiatValue: sale ? saleProceedsText(sale) : '',
    ...paymentState(row),
  };
}

// A pending row of the history that is the payment of a sale reads as a sale, whatever the row said (for example a row
// of the Bitcoin history, or of a merged history matched before wallet-api knew the sale): «Sold», the sale icon, and
// the quoted proceeds where the row shows no fiat side.
function saleShape(
  row: PasskeyTx,
  payment: WalletBitcoinOutgoing,
  translate: (key: string) => string,
): Partial<PasskeyTx> {
  const sale = saleOf(payment);
  if (!sale) return {};
  return { type: 'sell', title: translate(SALE_ROW_TITLE), fiatValue: row.fiatValue || saleProceedsText(sale) };
}

// What a row of the history names of its payment: its page id and the chain transactions it holds (the txid of a row
// of the Bitcoin history, the chain transactions of an entry of the merged history).
export interface HistoryRowRef {
  id?: string;
  txids: string[];
}

// The history with wallet-api's payments merged in (there is no list of its own for them): every payment wallet-api
// still sends or could not send (shownOutgoing) is one row of the history. A pending row that already is the payment
// (by its page id or a chain transaction) names the payment's state instead of its own; every other payment is a row of
// its own on top of the list, in the order wallet-api answers them. A row that has ended keeps its own state.
export function historyWithPayments(
  items: PasskeyTx[],
  refs: HistoryRowRef[],
  payments: WalletBitcoinOutgoing[],
  pageId: (row: WalletBitcoinOutgoing) => string | undefined,
  translate: (key: string) => string,
): PasskeyTx[] {
  if (payments.length === 0) return items;
  const merged = [...items];
  const own: PasskeyTx[] = [];
  for (const payment of payments) {
    const id = pageId(payment);
    const index = refs.findIndex(
      (ref, i) =>
        merged[i]?.pending === true && ((id !== undefined && ref.id === id) || ref.txids.includes(payment.txid)),
    );
    if (index >= 0) {
      merged[index] = { ...merged[index], ...saleShape(merged[index], payment, translate), ...paymentState(payment) };
    } else if (!refs.some((ref) => (id !== undefined && ref.id === id) || ref.txids.includes(payment.txid))) {
      own.push(paymentRow(payment, id, translate));
    }
  }
  return [...own, ...merged];
}
