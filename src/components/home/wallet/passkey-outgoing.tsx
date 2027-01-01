import type { WalletBitcoinAccount, WalletBitcoinOutgoing } from '@dfx.swiss/core';
import { FeatureFlags } from '../../../config/feature-flags';
import { formatBtc, HISTORY_TITLES } from './passkey-bitcoin';
import { isChildRow, isSpeedUpRow, SPEEDING_UP_TITLE, speedingUp, speedUpEnabled } from './passkey-speed-up-state';
import {
  SALE_CANCELLING,
  SALE_OUTGOING_TITLES,
  SALE_ROW_TITLE,
  SALE_SPEEDING_UP,
  saleOf,
  saleProceedsText,
} from './passkey-sale';
import type { SentStatus } from './passkey-transfer';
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
// wallet-api's status of a payment of a device account that was prepared, by any session of the account, and not
// submitted: nothing was signed or sent. The statuses of @dfx.swiss/core do not name it yet.
const PREPARED = 'prepared' as string;

// The title of a payment: wallet-api's status, or the state of its cancellation while one is pending or done
// (`cancellation` of the account answer, feature walletBitcoinCancel). A payment of a sale (`sale` of the outbox row,
// passkey-sale.ts) is named as a sale in every state.
// With wallet-api's bitcoinSpeedUp a faster version on its way reads «Speeding up…» (of a sale: «Sale is being sped
// up…»), and a payment replaced by its faster version that is in a block (wallet-api's live version `currentTxid` is
// another transaction) reads «Confirmed» (of a sale: its confirmed title).
export function outgoingTitle(row: WalletBitcoinOutgoing): string {
  const sale = saleOf(row) !== undefined;
  if (row.cancellation?.state === 'cancelled') return sale ? SALE_OUTGOING_TITLES.replaced : OUTGOING_TITLES.replaced;
  if (row.cancellation?.state === 'pending') return sale ? SALE_CANCELLING : CANCELLING_TITLE;
  if (speedingUp(row)) return sale ? SALE_SPEEDING_UP : SPEEDING_UP_TITLE;
  const titles = sale ? SALE_OUTGOING_TITLES : OUTGOING_TITLES;
  if (row.status === 'replaced' && spedUp(row)) return titles.confirmed;
  return titles[row.status];
}

type SentAccount = Pick<WalletBitcoinAccount, 'history' | 'outgoing'>;

/** A submitted payment. Two prepared payments can have the same transaction: only the `prepareId` tells them apart. */
export interface SubmittedPayment {
  prepareId?: string;
  txid: string;
}

// The states of an outbox row that the chain itself shows, so they hold for the transaction, whichever prepared payment
// it was submitted for. Every other state is wallet-api's word on the submit of one prepared payment.
const SHOWN_BY_CHAIN: readonly WalletBitcoinOutgoing['status'][] = ['broadcast', 'confirmed', 'replaced'];

const SENT_STATES: Record<WalletBitcoinOutgoing['status'], SentStatus['state']> = {
  queued: 'queued',
  broadcast: 'sent',
  confirmed: 'final',
  replaced: 'final',
  // wallet-api turns both back when a block or another node shows the transaction.
  rejected: 'open',
  failed: 'open',
};

/**
 * What the account answer says of a payment that was submitted: undefined while it names no news of it, because it does
 * not list the payment or the payment is still prepared. What the chain shows of the transaction counts before
 * wallet-api's word on this submit; the refusal of another payment with the same transaction says nothing of this one.
 */
export function accountSentStatus(account: SentAccount, { prepareId, txid }: SubmittedPayment): SentStatus | undefined {
  const rows = (account.outgoing ?? []).filter((entry) => entry.status !== PREPARED);
  const shown = rows.find((entry) => entry.txid === txid && SHOWN_BY_CHAIN.includes(entry.status));
  const entry = account.history.find((item) => item.txid === txid);
  const row = shown ?? (entry || prepareId === undefined ? undefined : rows.find((own) => own.prepareId === prepareId));
  if (row) {
    // A payment that waits for its block says so in the words of the page of a sent payment.
    const waits = (row.status === 'queued' || row.status === 'broadcast') && !row.cancellation;
    return { title: waits ? 'Waiting for confirmation' : outgoingTitle(row), state: SENT_STATES[row.status] };
  }
  if (!entry) return undefined;
  return entry.confirmed
    ? { title: OUTGOING_TITLES.confirmed, state: 'final' }
    : { title: 'Waiting for confirmation', state: 'sent' };
}

function spedUp(row: WalletBitcoinOutgoing): boolean {
  return typeof row.currentTxid === 'string' && row.currentTxid !== row.txid;
}

// Whether the app offers Cancel payment for a row: wallet-api decides (`cancellable`), the switch decides whether the
// entry exists at all.
export function offersCancel(row: WalletBitcoinOutgoing): boolean {
  return FeatureFlags.walletBitcoinCancel && row.cancellable === true;
}

// The txid Cancel payment asks wallet-api to cancel. A payment that was sped up is cancelled by its live version
// (`currentTxid` of its row, which wallet-api sends only while its bitcoinSpeedUp is on, wallet-api#172): the
// cancellation spends every input of that version and its proof binds `replacesTxid` to the requested txid. A row
// without it names the payment's own txid, as before.
export function cancelTxid(row: WalletBitcoinOutgoing): string {
  return typeof row.currentTxid === 'string' && row.currentTxid !== '' ? row.currentTxid : row.txid;
}

// A payment whose cancelling replacement is in a block (wallet-api's status `replaced`, or its cancellation `cancelled`):
// it never reaches the chain, and the history shows only the replacement with its fee.
function cancelled(row: WalletBitcoinOutgoing): boolean {
  return row.status === 'replaced' || row.cancellation?.state === 'cancelled';
}

// The payments wallet-api still sends, or that ended without reaching the chain in the last days. A confirmed payment
// is in the history already and is left out here, and so is every replacement: a cancelled payment shows its state while
// the cancellation waits for a block and leaves the list once it is cancelled, and a sped-up payment is listed once, by
// itself (wallet-api's bitcoinSpeedUp; it leaves the list once a version is in a block). A child that pays for an
// incoming payment is no payment to anyone: it shows as a transfer to the wallet itself in the history only. A payment
// that is only prepared was never sent (PREPARED), so it is not listed at all.
export function shownOutgoing(
  unresolved: WalletBitcoinOutgoing | undefined,
  outgoing: WalletBitcoinOutgoing[],
): WalletBitcoinOutgoing[] {
  const listed = (row: WalletBitcoinOutgoing) =>
    row.status !== PREPARED && !row.replacesTxid && !cancelled(row) && !isChildRow(row);
  const rows = outgoing.filter((row) => row.status !== 'confirmed' && listed(row));
  if (unresolved && listed(unresolved) && !rows.some((row) => row.txid === unresolved.txid)) {
    rows.unshift(unresolved);
  }
  return rows;
}

// The statuses of an outbox row whose transaction may be on the chain (in the mempool or in a block): every status but a
// refusal of the network and a payment that was not sent.
const ON_CHAIN: readonly WalletBitcoinOutgoing['status'][] = ['queued', 'broadcast', 'confirmed', 'replaced'];

// The chain transactions of a payment: its own, and with wallet-api's bitcoinSpeedUp every version of it that wallet-api's
// answer names, any of which the chain sync may list in place of the payment: the live version (`currentTxid`) and each
// faster version among the account's outbox rows (`versions`; a speed-up names the payment it speeds up as
// `replacesTxid`, wallet-api's outbox, also after a second speed-up of the same payment), so an intermediate version the
// chain still lists, or one in a block before the outbox follows, is the same payment and no second entry.
function paymentTxids(row: WalletBitcoinOutgoing, versions: readonly WalletBitcoinOutgoing[]): string[] {
  const txids = speedingUp(row) ? [row.txid, row.currentTxid as string] : [row.txid];
  for (const version of versions) {
    if (
      isSpeedUpRow(version) &&
      version.replacesTxid === row.txid &&
      ON_CHAIN.includes(version.status) &&
      !txids.includes(version.txid)
    ) {
      txids.push(version.txid);
    }
  }
  return txids;
}

// The live version of a payment, the version its figures come from: wallet-api's `currentTxid` while a faster version of
// it is on its way (as the transaction page reads it), else the payment itself (as `paymentTxids` names it).
function liveTxid(row: WalletBitcoinOutgoing): string {
  return speedingUp(row) ? (row.currentTxid as string) : row.txid;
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
  const shown = shownOutgoing(unresolved, outgoing);
  const direct = shown.find(
    (row) => pageId(row) === id || paymentTxids(row, outgoing).some((txid) => chainTxids.includes(txid)),
  );
  if (direct) return direct;
  // wallet-api's bitcoinSpeedUp: the history row of a faster version names the payment it speeds up.
  const faster = [...(unresolved ? [unresolved] : []), ...outgoing].find(
    (row) => isSpeedUpRow(row) && (pageId(row) === id || chainTxids.includes(row.txid)),
  );
  return faster ? shown.find((row) => row.txid === faster.replacesTxid) : undefined;
}

// wallet-api's bitcoinSpeedUp: the unconfirmed incoming or self row of the Bitcoin history that a pending entry of the
// merged history names by one of its chain transactions. Its Bitcoin page is the one place of Speed up, so the entry
// opens it like a payment wallet-api still sends; with the switch off nothing is handed over. Without a history (no
// account answer yet) or without chain transactions of the entry nothing is handed over either.
export function pendingBitcoinRow<T extends { txid: string; confirmed: boolean; direction: string }>(
  history: T[] | undefined,
  chainTxids: string[] | undefined,
): T | undefined {
  if (!speedUpEnabled() || !history || !chainTxids) return undefined;
  return history.find((row) => !row.confirmed && row.direction !== 'outgoing' && chainTxids.includes(row.txid));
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
// (by its page id or a chain transaction; with wallet-api's bitcoinSpeedUp also any version of it that wallet-api's
// answer names: its live version and its faster versions among `versions`, every outbox row of the account answer) names
// the payment's state instead of its own; every other payment is a row of its own on top of the list, in the order
// wallet-api answers them. A row that has ended keeps its own state (a version in a block shows the fee it really paid),
// and a payment one of whose versions is such a row is no second entry. Pending rows of several versions of one payment
// are the same payment and one row: wallet-api syncs each address on its own (`saveAddressSync`), so until the address
// of the replaced version is synced again, one answer can list that version and its replacement as unconfirmed
// together. The one row is the row of the payment's live version (`liveTxid`), the version every other figure of the
// payment comes from, at the place of the first of them, so the list keeps its order; without a row of the live version
// the first of them stays. Only a row of another version joins it: a further row of the payment itself stays a row of
// its own, as on develop, so rows without wallet-api's version fields (its switch bitcoinSpeedUp off) merge exactly as
// on develop.
export function historyWithPayments(
  items: PasskeyTx[],
  refs: HistoryRowRef[],
  payments: WalletBitcoinOutgoing[],
  pageId: (row: WalletBitcoinOutgoing) => string | undefined,
  translate: (key: string) => string,
  versions: readonly WalletBitcoinOutgoing[] = [],
): PasskeyTx[] {
  if (payments.length === 0) return items;
  const merged = [...items];
  // What each row of `merged` names: a row of the live version moved to the place of the first row of its payment names
  // what that row named.
  const rowRefs = [...refs];
  const own: PasskeyTx[] = [];
  // The pending rows that are another version of a payment kept on another row.
  const absorbed = new Set<number>();
  for (const payment of payments) {
    const id = pageId(payment);
    const txids = paymentTxids(payment, versions);
    // A row names the payment itself (its page id or its own txid), or another version of it (only rows with wallet-api's
    // version fields name one: `currentTxid`, a speed-up row among `versions`).
    const namesItself = (ref: HistoryRowRef) => (id !== undefined && ref.id === id) || ref.txids.includes(payment.txid);
    const namesOther = (ref: HistoryRowRef) => ref.txids.some((txid) => txid !== payment.txid && txids.includes(txid));
    const names = (ref: HistoryRowRef) => namesItself(ref) || namesOther(ref);
    const pending = (i: number) => !absorbed.has(i) && merged[i]?.pending === true;
    // The rows that are one row of the payment: the first pending row that names the payment itself (as on develop) and
    // every pending row of another version; a further row of the payment itself stays as it is, as on develop.
    const itself = rowRefs.findIndex((ref, i) => pending(i) && !namesOther(ref) && namesItself(ref));
    const named = rowRefs.flatMap((ref, i) => ((pending(i) && namesOther(ref)) || i === itself ? [i] : []));
    if (named.length > 0) {
      const [first] = named;
      const live = liveTxid(payment);
      const kept = named.find((i) => rowRefs[i].txids.includes(live)) ?? first;
      merged[first] = { ...merged[kept], ...saleShape(merged[kept], payment, translate), ...paymentState(payment) };
      rowRefs[first] = rowRefs[kept];
      named.forEach((i) => {
        if (i !== first) absorbed.add(i);
      });
    } else if (!rowRefs.some(names)) {
      own.push(paymentRow(payment, id, translate));
    }
  }
  return [...own, ...merged.filter((_, i) => !absorbed.has(i))];
}
