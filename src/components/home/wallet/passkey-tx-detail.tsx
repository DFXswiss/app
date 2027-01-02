import {
  isWalletNetworkEnabled,
  type WalletBitcoinCancellationState,
  type WalletBitcoinOutgoing,
  type WalletBitcoinSpeedUpState,
} from '@dfx.swiss/core';
import { useWalletApi } from '@dfx.swiss/react';
import type { BitcoinSpeedUpTarget } from '@dfx.swiss/wallet';
import {
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type JSX,
  type ReactNode,
} from 'react';
import { useSettingsContext } from '../../../contexts/settings.context';
import {
  addressGroups,
  bitcoinBlockchain,
  bitcoinExplorerTxUrl,
  bitcoinLabel,
  formatBtc,
  formatSignedBtc,
  HISTORY_TITLES,
  isHistoryId,
  opaqueTxLinks,
  type PasskeyBitcoinHistoryRow,
} from './passkey-bitcoin';
import PasskeyCancelPayment, { CANCEL_SENT } from './passkey-cancel-payment';
import { COPY_FEEDBACK_MS } from './passkey-copy';
import { GlassDesignContext } from './passkey-glass/context';
import { CopyGlyph } from './passkey-glass/copy-glyph';
import { CopyIconButton } from './passkey-glass/page-parts';
import {
  accountNews,
  liveReadRefused,
  liveRetryDelay,
  liveVersionPolled,
  noteNews,
  useLiveVersion,
} from './passkey-live';
import { isOnline, useOnline } from './passkey-offline';
import PasskeyOpenCryptoPay, {
  OCP_REOPEN,
  OPEN_CRYPTO_PAY_FEATURE,
  type OpenCryptoPayReopened,
} from './passkey-open-crypto-pay';
import { openCryptoPayClient } from './passkey-open-crypto-pay-send';
import PasskeyOnchainIcon from './passkey-onchain-icon';
import {
  CANCEL_PAYMENT,
  cancelTxid,
  offersCancel,
  outcomeOpen,
  OUTGOING_TITLES,
  outgoingTitle,
} from './passkey-outgoing';
import {
  SALE_CANCEL,
  SALE_CANCEL_HINT,
  SALE_CANCELLATION_TEXTS,
  SALE_CONFIRMED,
  SALE_CONFIRMED_WITHOUT_SPEED_UP,
  SALE_PAYOUT_ACCOUNT,
  SALE_PROCEEDS,
  SALE_PROCEEDS_ABOUT,
  SALE_SOLD,
  SALE_SPEED_UP_TEXTS,
  SALE_SPEEDING_UP,
  SALE_TITLE,
  SALE_UNCONFIRMED,
  saleOf,
  saleProceedsText,
  type PasskeySale,
} from './passkey-sale';
import { getOpenPasskey, subscribeOpenPasskey } from './passkey-session';
import PasskeySpeedUp, {
  SPEED_UP_END_LEAD,
  SPEED_UP_EXPIRED,
  SPEED_UP_EXPIRED_NEW,
  SPEED_UP_NOT_OFFERED_NOW,
  SPEED_UP_READ_FAILED,
  SPEED_UP_SENT,
  SPEED_UP_SWITCHED_OFF,
  type SpeedUpAccount,
} from './passkey-speed-up';
import {
  CHILD_TEXTS,
  childOf,
  childOutcome,
  childOwnText,
  childState,
  confirmedVersion,
  CONFIRMED_WITHOUT_SPEED_UP,
  INCOMING_TX,
  isCancellationRow,
  followWalletConfig,
  isChildRow,
  isSpeedUpRow,
  offersSpeedUp,
  paymentOfRow,
  SPED_UP_TX,
  SPEED_UP,
  SPEED_UP_TEXTS,
  SPEEDING_UP_TITLE,
  speedUpOf,
  speedUpReasonText,
  useSpeedUpEnabled,
  type SpeedUpState,
  type SpeedUpView,
} from './passkey-speed-up-state';
import { PAYMENT_NOT_FINAL_STATUS, PAYMENT_OPEN_HINT } from './passkey-submit';
import { rememberWalletConfig } from './passkey-transaction-gate';
import {
  CANCELLATION_TX,
  cancelPair,
  childPair,
  ORIGINAL_TX,
  RECIPIENT,
  REFUND,
  speedUpPair,
  TOTAL,
  sentAt,
  txAmounts,
  txRecipients,
  type CancelTx,
  type TxAmounts,
  type TxPair,
  type TxRecipient,
} from './passkey-tx-breakdown';
import type { ReviewedTx } from './passkey-tx-review';
import PasskeyTxPending, { TX_CARD, type KnownTransaction } from './passkey-tx-pending';
import { isWalletFeatureEnabled } from './passkey-wallet-features';
import { createWalletClient } from './wallet-client';

// The outbox states of a version that is still on its way.
const OPEN_STATUSES: WalletBitcoinOutgoing['status'][] = ['queued', 'broadcast'];

export const TX_NOT_FOUND = 'Transaction not found';
export const TX_NOT_FOUND_BODY = 'This transaction is not in the history of this wallet.';
// wallet-api capped the history (historyComplete: false): an older transaction may exist but not be loaded.
export const TX_NOT_LOADED_BODY =
  'This transaction is not in the loaded history. Only your most recent transactions are loaded.';
const TX_UNCONFIRMED = 'The Bitcoin network is still confirming the transaction. You do not have to do anything.';
const NOTE_TEST_IDS: Record<string, string> = {
  [TX_UNCONFIRMED]: 'passkey-tx-unconfirmed',
  [PAYMENT_OPEN_HINT]: 'passkey-tx-open',
};
export const TX_LOAD_ERROR = 'Could not load the transaction.';
// wallet-api's statuses that end a payment. A refused payment whose outcome is open is not over (outcomeOpen), only a
// refused replacement or child is.
const FINAL_SENDING: WalletBitcoinOutgoing['status'][] = ['rejected', 'failed', 'replaced'];
// wallet-api's statuses of a payment it still sends: not final, whatever the chain view says.
const OPEN_SENDING: WalletBitcoinOutgoing['status'][] = ['queued', 'broadcast'];

// A row of the history with wallet-api's word on a speed-up (wallet-api's bitcoinSpeedUp; absent while it is off).
type ShownRow = PasskeyBitcoinHistoryRow & { speedUp?: WalletBitcoinSpeedUpState };

type View =
  | { status: 'loading' }
  | { status: 'error' }
  | { status: 'missing'; capped?: boolean }
  | {
      status: 'found';
      row: ShownRow;
      sending?: WalletBitcoinOutgoing['status'];
      // wallet-api's outbox row of this payment, when it has one: its cancellation and whether it can be cancelled.
      payment?: WalletBitcoinOutgoing;
      // Every outbox row of the answer: the other transaction of a cancelled payment is found among them.
      payments: WalletBitcoinOutgoing[];
      // The loaded history: wallet-api's bitcoinSpeedUp finds the incoming payment of a child (by its `parentTxid`) and
      // the chain row of a child in it.
      history: ShownRow[];
    };

// wallet-api's state of the newest cancellation of a payment (`cancellation.state`), in the words of the wallet.
export const CANCELLATION_TEXTS: Record<WalletBitcoinCancellationState, string> = {
  pending: 'A cancellation of this payment is being sent. It waits for confirmation.',
  cancelled: 'This payment was cancelled. {{amount}} came back to your wallet.',
  confirmedFirst: 'This payment was confirmed before its cancellation. It was not cancelled.',
  failed: 'The Bitcoin network refused the cancellation. The payment is still waiting for confirmation.',
};

// A payment wallet-api received but the chain does not show (yet) is not in the
// history; its outbox row in the account answer describes it, with wallet-api's status. A payment wallet-api already
// saw confirmed but the loaded history does not hold (capped, or behind the outbox) is shown as confirmed.
// Its date is wallet-api's: when a confirmed payment was confirmed, and when a rejected, failed or cancelled (replaced)
// one was made (it is in no block, and may never be). A payment still being sent has none yet ("Not yet in a block").
function outgoingTime(payment: WalletBitcoinOutgoing): number | null {
  const at =
    payment.status === 'confirmed'
      ? payment.confirmedAt
      : payment.status === 'rejected' || payment.status === 'failed' || payment.status === 'replaced'
        ? payment.createdAt
        : null;
  const ms = at ? Date.parse(at) : NaN;
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : null;
}

export function outgoingRow(payment: WalletBitcoinOutgoing, ofChild = false): PasskeyBitcoinHistoryRow {
  // A cancelling replacement and a child that pays for an incoming payment (wallet-api's bitcoinSpeedUp) pay the wallet
  // itself: only their fee leaves the wallet, as in wallet-api's history; so does a faster version of a child (`ofChild`).
  // A speed-up of a payment is still the payment to its recipient.
  const toSelf = ofChild || isCancellationRow(payment) || isChildRow(payment);
  return {
    txid: payment.txid,
    confirmed: payment.status === 'confirmed',
    height: payment.blockHeight,
    time: outgoingTime(payment),
    netAmount: toSelf ? -payment.fee : -(payment.amount + payment.fee),
    fee: payment.fee,
    direction: toSelf ? 'self' : 'outgoing',
    historyId: (payment as { historyId?: string }).historyId,
  };
}

// The one status of a shown entry, from one wallet-api answer: the title, the status line (null: the confirmations of the
// chain view, txStatus), whether it still waits for a block (shown as pending), and whether it is over (overOf; the page
// follows it all the same, since a reorganisation of the chain can take its block out again). A cancellation that waits for a block or is done decides title and status of its payment
// (outgoingTitle: «Cancelling…», then «Cancelled»), whether the chain view still lists the payment or not; so does the
// outbox status of a payment the chain view does not list (`sending`). Otherwise the chain view decides: a cancellation
// that failed, or lost against the payment (`confirmedFirst`), leaves the payment's own status.
export interface EntryStatus {
  title: string;
  status: string | null;
  waiting: boolean;
  over: boolean;
}

// wallet-api's bitcoinSpeedUp: the state of the payment's speed-up (speedUpOf) decides while a faster version is on its
// way («Speeding up…») or once a version is in a block (the faster one: «Confirmed»; the payment itself: «Confirmed,
// without the speed-up»). A refused faster version leaves the payment's own status. A sale keeps SALE_TITLE and names
// these states in the words of a sale («Sale is being sped up…», then confirmed and processed by DFX).
export function entryStatus(
  row: PasskeyBitcoinHistoryRow,
  payment?: WalletBitcoinOutgoing,
  sending?: WalletBitcoinOutgoing['status'],
  speedUp?: SpeedUpState,
): EntryStatus {
  // A sale and its faster version are the sale (passkey-sale.ts): SALE_TITLE in every state, the status in its words.
  const sale = pageSale(row, payment) !== undefined;
  if (speedUp === 'pending') {
    return sale
      ? { title: SALE_TITLE, status: SALE_SPEEDING_UP, waiting: true, over: false }
      : { title: SPEEDING_UP_TITLE, status: SPEEDING_UP_TITLE, waiting: true, over: false };
  }
  if (speedUp === 'spedUp' || speedUp === 'confirmedFirst') {
    if (sale) {
      return {
        title: SALE_TITLE,
        status: speedUp === 'spedUp' ? SALE_CONFIRMED : SALE_CONFIRMED_WITHOUT_SPEED_UP,
        waiting: false,
        over: true,
      };
    }
    // The direction of the shown row: a payment's versions are «Sent Bitcoin», a child's «Sent to yourself».
    return {
      title: HISTORY_TITLES[row.direction],
      status: speedUp === 'spedUp' ? OUTGOING_TITLES.confirmed : CONFIRMED_WITHOUT_SPEED_UP,
      waiting: false,
      over: true,
    };
  }
  const cancel = payment?.cancellation?.state;
  // A chain row of the payment in a block means the payment won: never «Cancelling…» next to it, also while the outbox
  // still says otherwise.
  const own =
    payment && (sending || (!row.confirmed && (cancel === 'pending' || cancel === 'cancelled'))) ? payment : undefined;
  const cancelled = payment?.status === 'replaced' || cancel === 'cancelled';
  // A sale (passkey-sale.ts) is titled a sale in every state, and its status line names the state of the sale.
  if (sale) {
    return {
      title: SALE_TITLE,
      status: own ? outgoingTitle(own) : row.confirmed ? SALE_CONFIRMED : SALE_UNCONFIRMED,
      waiting: !row.confirmed && !cancelled,
      over: overOf(row, payment, cancelled),
    };
  }
  const title = own ? outgoingTitle(own) : HISTORY_TITLES[row.direction];
  return {
    title,
    // An open outcome (outcomeOpen) has its short status, as on the page after the send.
    status: own ? (outcomeOpen(own) ? PAYMENT_NOT_FINAL_STATUS : title) : null,
    waiting: !row.confirmed && !cancelled,
    over: overOf(row, payment, cancelled),
  };
}

// Whether the shown entry is over (nothing of it waits for a block). wallet-api updates its chain view and its outbox in separate
// jobs, so one answer may hold a confirmed chain row while the outbox still sends the payment or waits for its
// cancellation: it is over once both agree, and each of the two changes is an event of its own. A payment with an open
// outcome is not over before a block holds it.
function overOf(
  row: PasskeyBitcoinHistoryRow,
  payment: WalletBitcoinOutgoing | undefined,
  cancelled: boolean,
): boolean {
  const outboxOpen =
    payment !== undefined && (OPEN_SENDING.includes(payment.status) || payment.cancellation?.state === 'pending');
  const ended = payment !== undefined && FINAL_SENDING.includes(payment.status) && !outcomeOpen(payment);
  return (row.confirmed || cancelled || ended) && !outboxOpen;
}

// The sale of the shown transaction: wallet-api names it on the history row and on the outbox row of its payment. A
// cancelling replacement of a sale is no sale (it pays the wallet back).
export function pageSale(row: PasskeyBitcoinHistoryRow, payment?: WalletBitcoinOutgoing): PasskeySale | undefined {
  if (row.direction !== 'outgoing') return undefined;
  return saleOf(row) ?? (payment && !payment.replacesTxid ? saleOf(payment) : undefined);
}

// The cancellation of `payment` as a page shows it, and the version of the payment its first card shows.
interface ShownCancellation {
  // The payment has a faster version (a speed-up row of it, read from the rows' own fields), or is a child of this wallet.
  hasFaster: boolean;
  // Any chain row in a block of a version of the payment, also on the page of another version (confirmedVersion).
  versionInBlock?: string;
  // The state of the payment's newest cancellation the page shows (wallet-api's, where the page knows no better).
  shown?: WalletBitcoinCancellationState;
  // The speed-up of the payment while no cancellation waits or is done (speedUpOf).
  speedUp?: SpeedUpView;
  // The faster version every figure of the payment's page and the first card of its cancellation pair belong to.
  live?: WalletBitcoinOutgoing;
}

// `row`: the chain or outbox row the page shows (on the payment's page, the payment or a version of it).
function shownCancellation(
  payment: WalletBitcoinOutgoing | undefined,
  payments: WalletBitcoinOutgoing[],
  history: ShownRow[],
  row?: PasskeyBitcoinHistoryRow,
  // On the page of a cancellation: the row the payment's own page would show (its chain row, else its outbox row), read
  // only for a payment with a faster version, so both pages decide alike; a payment never sped up reads as on develop.
  paymentRow?: PasskeyBitcoinHistoryRow,
): ShownCancellation {
  const hasFaster =
    payment !== undefined &&
    (isChildRow(payment) || payments.some((r) => isSpeedUpRow(r) && r.replacesTxid === payment.txid));
  const seen = row ?? (hasFaster ? paymentRow : undefined);
  const versionInBlock = confirmedVersion(payment, payments, history) ?? (seen?.confirmed ? seen.txid : undefined);
  // The shown state of the cancellation: a chain row in a block decides before wallet-api's outbox, which may lag
  // behind it (the two are updated by separate jobs), as for a child (liveChild). The cancellation in a block is
  // `cancelled`; a version of the payment in a block (the payment or a faster version) beats a cancellation that waits,
  // was refused, or that wallet-api answers `cancelled` while the cancellation itself is in no block (after a reorg the
  // chain view may hold the version first): `confirmedFirst`, as wallet-api answers once its outbox follows
  // (cancellationState).
  // These rules apply only to a payment with a faster version (a speed-up row of it, read from the rows' own fields): a
  // cancellation of a payment never sped up shows exactly as before the speed-up, also while wallet-api's switch is off:
  // only the payment's own chain row in a block while the cancellation waits says `confirmedFirst`.
  // A child of this wallet (its rows exist only while wallet-api's switch is on) follows the same rules: the chain row
  // of a version in a block decides for it as well, so its page never says confirmed next to a refused cancellation.
  // Every chain row has a txid, so a payment without a cancellation has none in a block.
  const cancelTxidOf = payment?.cancellation?.txid;
  const cancelInBlock = history.some((r) => r.confirmed && r.txid === cancelTxidOf);
  const answered = payment?.cancellation?.state;
  const shown: WalletBitcoinCancellationState | undefined = !hasFaster
    ? row?.confirmed === true && answered === 'pending'
      ? 'confirmedFirst'
      : answered
    : cancelInBlock
      ? 'cancelled'
      : // Also over an answered `cancelled` while the cancellation itself is in no block: after a reorg the chain view
        // may hold a version in a block before the outbox follows (as liveChild).
        versionInBlock !== undefined && (answered === 'pending' || answered === 'failed' || answered === 'cancelled')
        ? 'confirmedFirst'
        : answered;
  const cancelling = shown === 'pending' || shown === 'cancelled';
  const speedUp = cancelling ? undefined : speedUpOf(payment, payments, versionInBlock);
  // While a cancellation of a sped-up payment waits, it competes with the payment's live version: wallet-api's
  // `currentTxid`, a faster version of this payment that is still on its way (queued or broadcast). A refused or unsent
  // faster version is no live version; without `currentTxid` (wallet-api's switch off) there is none.
  // wallet-api's `currentTxid` names a version of this payment: the payment itself (no speed-up row) or its speed-up.
  const cancelledLive =
    shown === 'pending' && hasFaster
      ? payments.find(
          (candidate) =>
            candidate.txid === payment.currentTxid &&
            isSpeedUpRow(candidate) &&
            OPEN_STATUSES.includes(candidate.status),
        )
      : undefined;
  // With a faster version on its way or in a block, every figure and date of the page is that version's (the version
  // that counts): its chain row when the history holds it, else its outbox row. Headline, network fee, total, date,
  // block height and transaction ID then belong to one transaction; the cards below show both. While a cancellation
  // waits, that is the live version the cancellation competes with (`cancelledLive`): its fee is paid if the
  // cancellation loses, the replaced payment's in no outcome.
  const live =
    speedUp && (speedUp.state === 'pending' || speedUp.state === 'spedUp') ? speedUp.replacement : cancelledLive;
  return { hasFaster, versionInBlock, shown, speedUp, live };
}

// The row the page id names. With opaque links (opaqueTxLinks) the id is wallet-api's historyId and a row is found only
// by it; without them it is the txid, as before.
function matches(candidate: { txid: string; historyId?: string }, id: string, opaque: boolean): boolean {
  return opaque ? candidate.historyId === id : candidate.txid === id;
}

// The page of `id` in one account answer of wallet-api: the page's own reads and the opening read of the speed-up review
// (onAccount) build it alike.
function viewOfAnswer(answer: SpeedUpAccount, id: string, opaque: boolean): View {
  // The receive index stays the wallet screen's business; this page only reads the history and the payments wallet-api
  // still sends.
  const rows: ShownRow[] = answer.history;
  const row = rows.find((candidate) => matches(candidate, id, opaque));
  const payments: (WalletBitcoinOutgoing & { historyId?: string })[] = [
    ...(answer.unresolvedPayment ? [answer.unresolvedPayment] : []),
    ...(answer.outgoing ?? []),
  ];
  // wallet-api's bitcoinSpeedUp: a faster version stands for the payment it speeds up (one entry), found by its own
  // outbox row. wallet-api lists a live version's row whenever it lists its payment (outgoingOfAccount, newest first: a
  // newer row of the same account and wallet, its inputs being the payment's, queued, broadcast, or confirmed in the
  // same pass that marks the payment replaced).
  const payment = paymentOfRow(
    payments.find((candidate) => matches(candidate, id, opaque)),
    payments,
  );
  if (row) return { status: 'found', row, payment, payments, history: rows };
  if (payment) {
    return { status: 'found', row: outgoingRow(payment), sending: payment.status, payment, payments, history: rows };
  }
  // A capped history cannot say an entry is not this wallet's, only that it is not among the loaded rows.
  return { status: 'missing', capped: answer.historyComplete === false };
}

// What the page of `id` shows at once when its history row opened it, from the answer that row came from, exactly as the
// loaded page shows it. None where the page may name figures of another transaction than the row: a payment with a
// faster version, a cancelling replacement, or an id that answer does not hold.
export function knownBitcoinTx(
  answer: SpeedUpAccount,
  id: string,
  opaque: boolean,
  t: Translate,
  locale: string,
): KnownTransaction | undefined {
  const view = viewOfAnswer(answer, id, opaque);
  if (view.status !== 'found') return undefined;
  const { row, payment, payments, history, sending } = view;
  if (payment && (isCancellationRow(payment) || shownCancellation(payment, payments, history, row).hasFaster)) {
    return undefined;
  }
  const { title, status, waiting } = entryStatus(row, payment, sending);
  const sale = pageSale(row, payment);
  // A transaction that only waits for its block says so in a sentence (justSent of the page).
  const justSent = waiting && (!sending || sending === 'broadcast');
  const short = justSent && status === OUTGOING_TITLES.broadcast;
  return {
    title: t(short ? HISTORY_TITLES[row.direction] : title),
    amount: formatSignedBtc(row.netAmount),
    proceeds: sale && saleProceedsText(sale),
    tone: waiting ? 'pending' : row.direction === 'incoming' ? 'in' : undefined,
    status: status && !short ? t(status) : row.confirmed ? t('Confirmed') : txStatus(row, t),
    statusTone: waiting ? 'pending' : undefined,
    date: txDate(waiting ? { ...row, time: row.time ?? sentAt(payment) } : row, t, locale),
    note: justSent ? t(TX_UNCONFIRMED) : sending && outcomeOpen(payment) ? t(PAYMENT_OPEN_HINT) : undefined,
  };
}

// Speed up (wallet-api's bitcoinSpeedUp) with the gates of Cancel payment: no version in a block and wallet-api's answer
// that it is possible now (`speedUp.possible`): for a payment of the account by a replacement (also a child of this
// wallet, which wallet-api sends and speeds up like any payment), for any other transaction that pays the wallet
// (incoming, or a transfer of its own not sent here) by a child. Never after a cancellation. One rule for the button and
// for the review's opening answer (onAccount).
function speedUpOfferOf(view: View): BitcoinSpeedUpTarget | undefined {
  if (view.status !== 'found') return undefined;
  const { row, payment, payments, history } = view;
  const { versionInBlock, shown } = shownCancellation(payment, payments, history, row);
  // Nothing is offered once a version is in a block, whatever the outbox still says (while a cancellation waits or is
  // done, wallet-api offers neither: CancelPending, PaymentCancelled).
  if (versionInBlock !== undefined || shown === 'pending' || shown === 'cancelled') return undefined;
  if (payment) {
    return !isCancellationRow(payment) && offersSpeedUp(payment.speedUp)
      ? { direction: 'outgoing', txid: payment.txid }
      : undefined;
  }
  return row.direction !== 'outgoing' && offersSpeedUp(row.speedUp)
    ? { direction: 'incoming', txid: row.txid }
    : undefined;
}

// One entry of the passkey Bitcoin history. Everything shown comes from the wallet-api account
// answer (POST /v1/wallet/bitcoin/:blockchain/account); the page only picks the row by its page id (txPageId). With
// opaque links an id that is no historyId (an old /wallet/tx/<txid> link) opens no page: onUnknown leaves it for the
// wallet home, and the txid is never looked up.
export default function PasskeyTxDetail({
  id,
  known,
  onBack,
  onUnknown,
}: {
  id: string;
  // What the history row that opened the page showed of the entry: shown until the answer is in; none for a link.
  known?: KnownTransaction;
  onBack: () => void;
  onUnknown: () => void;
}): JSX.Element {
  const glass = useContext(GlassDesignContext);
  const { translate, locale } = useSettingsContext();
  const open = useSyncExternalStore(subscribeOpenPasskey, getOpenPasskey, getOpenPasskey);
  const walletApi = useWalletApi(open?.token);
  const walletApiRef = useRef(walletApi);
  walletApiRef.current = walletApi;
  const [view, setView] = useState<View>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  // A read of wallet-api's answer in the background (the repeated read of a live event, or a refusal of the cancellation
  // that speaks of the payment's state): it keeps the shown page, also when it fails.
  const [refresh, setRefresh] = useState(0);
  const background = useRef(false);
  const online = useOnline();
  // The attempt whose read ended, and whether that read succeeded (`read`) or failed and the page kept an older answer.
  const [loaded, setLoaded] = useState({ attempt: -1, read: false });
  const [copied, setCopied] = useState<string>();
  // The txid of the payment whose review of Cancel payment is open, kept from the moment it opened: a later answer of
  // wallet-api without that payment (for example after a refusal) keeps the review and its Close. `cancelNote` says
  // that the cancellation was sent.
  const [reviewTxid, setReviewTxid] = useState<string>();
  // The live version a refused cancellation named (`replacedBy` of PaymentSpedUp), with the payment it belongs to: the
  // next click on Cancel payment requests it while wallet-api's answer names no newer live version of that payment
  // (`currentTxid`, absent while its switch bitcoinSpeedUp is off). One hop per refusal; nothing without the click.
  const [namedLive, setNamedLive] = useState<{ payment: string; txid: string }>();
  // The payment whose cancellation the open review requests.
  const cancelFor = useRef<string | undefined>(undefined);
  // wallet-api's bitcoinSpeedUp: the transaction whose review of Speed up is open. Only the click on Speed up sets it;
  // no route, query parameter, history state or stored value does, and nothing of it is kept beyond this page.
  const [speedUpTarget, setSpeedUpTarget] = useState<BitcoinSpeedUpTarget>();
  // wallet-api's openCryptoPay as the last read config says, and the OpenCryptoPay payment of the shown transaction while
  // its view is open in the place of this page: how a payment is found again after a reload.
  const [openCryptoPayOn, setOpenCryptoPayOn] = useState(false);
  const [reopened, setReopened] = useState<OpenCryptoPayReopened>();
  const reviewing = reviewTxid !== undefined || speedUpTarget !== undefined || reopened !== undefined;
  // Without the feature, or without an answer about it, the open view of the payment closes too: its reads and its offer
  // to take the coins back end with it, and only the button opens it again.
  const followOpenCryptoPay = (on: boolean): void => {
    setOpenCryptoPayOn(on);
    if (!on) setReopened(undefined);
  };
  const [cancelNote, setCancelNote] = useState<string>();
  // The sentence that ended the review of Speed up (its onEnded or onWithdrawn), shown on the page in the review's place.
  // One rule keeps every end sentence true: a sentence that reports what happened (wallet-api's refusal of the click,
  // a failed read that stopped the review, nothing sent) stays until the next click on Speed up or Cancel payment; a
  // sentence the page derives from a state of now (`untilOffered`: SPEED_UP_SWITCHED_OFF from the config,
  // SPEED_UP_NOT_OFFERED_NOW from the newest answer) is shown only until the page offers Speed up again. A sentence the
  // review ended with (`leadIn`: every onEnded sentence but SPEED_UP_SWITCHED_OFF, which clears) may speak of the
  // transaction as it was at the click («is already confirmed», «spends part of it», …): once a read after the end
  // offers Speed up again it is shown below SPEED_UP_END_LEAD, which names it the answer to the last attempt, until the
  // next click (`offeredSince` keeps the lead-in when a later answer withdraws the offer again). SPEED_UP_READ_FAILED
  // reports in the past itself and needs none. A row's reason (speedUpReason) is no end sentence and follows the
  // newest answer. SPEED_UP_EXPIRED names no button; SPEED_UP_EXPIRED_NEW stands below it only while Speed up is shown.
  const [speedUpEnd, setSpeedUpEnd] = useState<{
    text: string;
    values?: Record<string, string>;
    untilOffered?: boolean;
    leadIn?: boolean;
    offeredSince?: boolean;
  }>();
  const heading = useRef<HTMLHeadingElement>(null);
  const reopenedHeading = useRef<HTMLHeadingElement>(null);
  const cancelButton = useRef<HTMLButtonElement>(null);
  const speedUpButton = useRef<HTMLButtonElement>(null);
  // Set when the review closed: focus returns to Cancel payment, or to the heading when it is not offered any more.
  const [refocus, setRefocus] = useState(false);
  const t = (key: string, values?: Record<string, string | number>) => translate('screens/home', key, values);

  const token = open?.token;
  const keys = open?.keys;
  const onUnknownRef = useRef(onUnknown);
  onUnknownRef.current = onUnknown;
  // A live event of wallet-api (passkey-live.ts) reads the transaction again in the background: confirmation, a
  // replacement or the state of the payment change on the open page, and a failed read keeps what it shows and is
  // repeated until one succeeds.
  const live = useLiveVersion();
  const liveSeen = useRef(live);
  const news = useRef<string | undefined>(undefined);
  // The failed reads since the last live event, until a read succeeds (undefined: every event is delivered).
  const undelivered = useRef<number | undefined>(undefined);
  // wallet-api's bitcoinSpeedUp as the last read config says: the page renders again when it changes.
  const speedUpOn = useSpeedUpEnabled();
  // Whether the shown answer counts as read after the last close or send, the condition of every button. With the
  // switch on only a read of this attempt that succeeded counts: after a failed read the page keeps an older answer,
  // whose buttons stay hidden until a read succeeds. With the switch off (off, absent, not read or a failed config read)
  // a failed read of this attempt counts too, exactly as on develop, which then offers Cancel payment from the older
  // answer again (a behaviour of develop this pull request leaves unchanged).
  const readAfterClose = loaded.attempt === attempt && (loaded.read || !speedUpOn);
  // The id of the last run: a background read keeps only a page shown for the same id.
  const viewId = useRef<string | undefined>(undefined);
  // Whether the last config read asked for opaque links (opaqueTxLinks): the review's opening answer is read with it.
  const opaqueRef = useRef(false);
  // The page's reads are numbered at their start (`readStarts`). The review's opening answer is newer than every read
  // that started before the click on Speed up (`openingAfter`, the count at the click): once the page took that answer
  // (onAccount), such a read ends without effect (`supersededUpTo`), also when it answers later, so an older answer never
  // replaces the newer one.
  const readStarts = useRef(0);
  const openingAfter = useRef(0);
  const supersededUpTo = useRef(0);
  // The newest read whose config answer (or its failure) the page took.
  const configTaken = useRef(0);

  // No read of another session, transaction or attempt counts any more, nor of a page that was left.
  useEffect(
    () => () => {
      supersededUpTo.current = readStarts.current;
    },
    [token, keys, id, attempt],
  );

  useEffect(() => {
    const session = getOpenPasskey();
    if (!session) return;
    const liveRun = liveSeen.current !== live;
    liveSeen.current = live;
    // A newer read ends the repetitions of this one and its failure, but not its answer: with events that follow each
    // other faster than a read answers, nothing new would show until they stop.
    let replaced = false;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const started = ++readStarts.current;
    // Older than the answer the page shows (also the review's opening answer), or of another session, transaction or
    // attempt: this read sets nothing.
    const stale = () => started <= supersededUpTo.current;
    // The page takes the answer of this read: no older one replaces it.
    const take = (next: View): void => {
      supersededUpTo.current = started - 1;
      setView(next);
    };
    // A refresh the page asks for itself (refreshView) and a live event read in the background.
    const sameId = viewId.current === id;
    viewId.current = id;
    if (!sameId) undelivered.current = undefined;
    // The safety poll announced nothing, unless a read an event asked for is still to be repeated.
    const polled = liveRun && liveVersionPolled() && undelivered.current === undefined;
    if (liveRun && !polled) undelivered.current = 0;
    const quiet = (background.current || liveRun) && sameId;
    background.current = false;
    // A reload of the shown transaction (after the review of Cancel payment closed) keeps the page until the answer, and
    // so does a background read of any shown page of this id (also «not found» or a failed load): no loading state.
    setView((current) =>
      (current.status === 'found' && (current.row.txid === id || current.row.historyId === id)) ||
      (quiet && current.status !== 'loading')
        ? current
        : { status: 'loading' },
    );
    (async () => {
      const api = walletApiRef.current;
      // wallet-api's switches bitcoinSpeedUp and openCryptoPay decide what is offered: a failed read of this run switches
      // both offers off, as without the features. A run that was replaced meanwhile (a newer one started) leaves them as
      // they are. No read changes how a shown answer is read (passkey-speed-up-state.ts).
      const config = await api.getConfig().catch((error: unknown) => {
        if (!replaced) {
          configTaken.current = started;
          followWalletConfig(undefined);
          followOpenCryptoPay(false);
        }
        throw error;
      });
      // The gate of a cancellation or a speed-up from this page follows this answer (passkey-transaction-gate.ts).
      rememberWalletConfig(session.token, config);
      // Once a newer read has its config answer, that read asks for the transaction.
      if (stale() || started < configTaken.current) return false;
      configTaken.current = started;
      followWalletConfig(config);
      followOpenCryptoPay(isWalletFeatureEnabled(config, OPEN_CRYPTO_PAY_FEATURE));
      const opaque = opaqueTxLinks(config);
      if (opaque && !isHistoryId(id)) {
        onUnknownRef.current();
        return true;
      }
      // No transaction of a Bitcoin chain wallet-api does not offer (`networks`): nothing of it is read or shown.
      if (
        config.families.bitcoin !== true ||
        !isWalletNetworkEnabled(config, bitcoinBlockchain(session.bitcoinNetwork)) ||
        !session.keys
      ) {
        take({ status: 'missing' });
        return true;
      }
      opaqueRef.current = opaque;
      const answer = await createWalletClient().bitcoinSend(session, session.keys).receiveAccount();
      if (stale()) return false;
      // A change the safety poll finds while the read of an event is still owed was announced.
      noteNews(news, accountNews(answer), polled && undelivered.current === undefined);
      take(viewOfAnswer(answer, id, opaque));
      return true;
    })()
      // Whether this attempt's read succeeded is kept with it (`readAfterClose` above decides what that offers).
      .then((answered) => {
        if (!answered) return;
        // The newest read alone says that nothing is owed: an older answer may be from before the last event.
        if (!replaced) undelivered.current = undefined;
        setLoaded({ attempt, read: true });
      })
      .catch((error: unknown) => {
        // A failed read in the background keeps a shown page. A page without a shown transaction reports the failure.
        if (replaced || stale()) return;
        setView((current) =>
          quiet && (current.status === 'found' || current.status === 'missing') ? current : { status: 'error' },
        );
        setLoaded({ attempt, read: false });
        // The change a live event announced is still to be shown: the read is repeated, also for a transaction in a block,
        // which a reorganisation of the chain can take out of it again. Offline nothing is sent; the live updates read
        // again when the browser is online.
        const failures = undelivered.current;
        if (failures === undefined) return;
        // A refusal that no repetition changes ends the delivery of what was announced: nothing is owed any more, so a
        // change only the safety poll finds later is named as one (noteNews), as in passkey-payment-status.ts.
        if (liveReadRefused(error)) {
          undelivered.current = undefined;
          return;
        }
        undelivered.current = failures + 1;
        retry = setTimeout(() => {
          if (isOnline()) refreshView();
        }, liveRetryDelay(failures));
      });
    return () => {
      replaced = true;
      clearTimeout(retry);
    };
  }, [token, keys, id, attempt, refresh, live]);

  function refreshView(): void {
    background.current = true;
    setRefresh((n) => n + 1);
  }

  // The page follows the shown transaction by the live events alone (`live` above; no timer, CONTRIBUTING.md, hard rule):
  // wallet-api announces a block, a refusal, a replacement and the end of a cancellation, and the page then shows the new
  // status, date and block height and stops offering Cancel payment without a reload.
  const payment = view.status === 'found' ? view.payment : undefined;
  const payments = view.status === 'found' ? view.payments : [];
  const row = view.status === 'found' ? view.row : undefined;
  // wallet-api's bitcoinSpeedUp: the speed-up of the payment, unless a cancellation of it is on its way or done (then the
  // cancellation decides, as before). A chain row in a block names the version that won.
  const history = view.status === 'found' ? view.history : [];
  const {
    hasFaster,
    versionInBlock,
    shown: shownCancel,
    speedUp,
    live: liveVersion,
  } = shownCancellation(payment, payments, history, row);
  const cancelling = shownCancel === 'pending' || shownCancel === 'cancelled';
  // Nothing is offered once a version is in a block, whatever the outbox still says (while a cancellation waits or is
  // done, wallet-api offers neither: CancelPending, PaymentCancelled).
  const settled = versionInBlock !== undefined;
  // The page of a cancellation (opened by its own id): its pair is the pair of the payment it cancels, read by the same
  // rules as on that payment's page, so both pages show the same two transactions with one state each. wallet-api
  // records a cancellation against the payment (`replacesTxid`), also after a speed-up, when it replaces the payment's
  // live version in the mempool; the payment's `cancellation` names its newest one. An older cancellation of the
  // payment reads its own outbox status, as before the speed-up. For a payment never sped up (every one while
  // wallet-api's switch is off) the rules give what the cancellation's page showed before the speed-up: wallet-api's
  // state, the payment first. Only the payment a cancellation replaces names it as its newest (`cancellation.txid`).
  const cancelled =
    payment && isCancellationRow(payment)
      ? payments.find((candidate) => candidate.cancellation?.txid === payment.txid)
      : undefined;
  const pairOf = cancelled
    ? shownCancellation(
        cancelled,
        payments,
        history,
        undefined,
        history.find((candidate) => candidate.txid === cancelled.txid) ?? outgoingRow(cancelled),
      )
    : { hasFaster, shown: shownCancel, live: liveVersion };
  // A faster version of a child pays the wallet itself, as the child does. A page opened by the id of a version that is
  // neither the live nor the winning one (a faster version typed into the address bar) shows the payment itself, so
  // every figure comes from one version.
  const rowOf = (version: WalletBitcoinOutgoing) =>
    history.find((candidate) => candidate.txid === version.txid) ??
    outgoingRow(version, isChildRow(payment as WalletBitcoinOutgoing));
  const shownRow = liveVersion
    ? rowOf(liveVersion)
    : payment && row && row.txid !== payment.txid
      ? rowOf(payment)
      : row;
  // The child that pays for an incoming transaction shown here (not for a payment of the account), with its live version
  // (childOf: the child, its faster version that waits or is in a block, or its cancellation). That version's chain row,
  // in a block, decides (wallet-api's outbox may lag behind it); its height is the chain row's, else the outbox row's.
  const child = row && !payment && row.direction !== 'outgoing' ? childOf(row.txid, payments, history) : undefined;
  const childChain = child && history.find((candidate) => candidate.txid === child.version.txid);
  const childText =
    child && row
      ? CHILD_TEXTS[childOutcome(row, child.state, childChain?.height ?? child.version.blockHeight)]
      : undefined;
  // The page of a child of this wallet: its own state and the incoming payment it pays for (when the loaded history
  // holds it). A child that was itself replaced pays for nothing any more and says nothing of it.
  // While the child itself is sped up, its speed-up says what happens (the block of the speed-up below).
  // While the child is being cancelled or was cancelled, the cancellation says what happens, as for any payment.
  const ownState =
    row && payment && isChildRow(payment) && !speedUp && !cancelling
      ? row.confirmed
        ? 'confirmed'
        : childState(payment)
      : undefined;
  const ownChild = ownState && payment ? { state: ownState, child: payment, version: payment } : undefined;
  const parent = ownChild && history.find((candidate) => candidate.txid === ownChild.child.parentTxid);
  const ownChildText =
    ownChild && row
      ? childOwnText(childOutcome(parent, ownChild.state, row.height ?? ownChild.child.blockHeight), ownChild.state)
      : undefined;
  const entry =
    view.status === 'found' && shownRow
      ? {
          row: shownRow,
          // The payment with the shown state of its cancellation (shownCancel), so the title follows it too.
          ...entryStatus(
            shownRow,
            hasFaster && view.payment && shownCancel && view.payment.cancellation
              ? { ...view.payment, cancellation: { ...view.payment.cancellation, state: shownCancel } }
              : view.payment,
            view.sending,
            speedUp?.state,
          ),
        }
      : undefined;

  // wallet-api can name a speed-up or a cancellation refused after its submit: the page's state then says so, and the note
  // that it was sent goes, also when a later answer no longer lists it.
  const refusedSince =
    (cancelNote === SPEED_UP_SENT &&
      [speedUp?.state, child?.state].some(
        (state) => state === 'failed' || state === 'refused' || state === 'notSent',
      )) ||
    (cancelNote === CANCEL_SENT && shownCancel === 'failed');
  useEffect(() => {
    if (refusedSince && readAfterClose) setCancelNote(undefined);
  }, [refusedSince, readAfterClose]);

  // Moves focus to the page heading once the answer is in, so a screen reader starts on the new page.
  useEffect(() => {
    if (view.status !== 'loading') heading.current?.focus();
  }, [view.status]);

  // Cancel payment is offered only while wallet-api answers that the payment can be cancelled, and never next to a chain
  // row in a block (the outbox may lag behind it); the review opens on it.
  const cancellable =
    view.status === 'found' && !settled && payment !== undefined && offersCancel(payment) ? payment : undefined;
  // Speed up (speedUpOfferOf). Where wallet-api says no and its reason helps the customer, the page shows that reason
  // instead.
  const speedUpOffer = speedUpOfferOf(view);
  // A sale has no recipient for the customer: DFX's deposit address is never shown as one.
  const sale = view.status === 'found' ? pageSale(view.row, view.payment) : undefined;
  // A child of this wallet already pays for the incoming transaction: its state says enough (its outputs are spent by
  // that child, so wallet-api's OutputAlreadySpent would read as if the amount had been sent elsewhere). The reason shows
  // only while no version is in a block, on no cancelling replacement, which says what it is itself, and not while a
  // cancellation of the payment waits or is done: its note says what happens (a payment the network refused while its
  // cancellation waits carries SpeedUpNotPossible, which has a sentence); a faster version stands for its payment,
  // `payment`.
  const speedUpReason =
    row && !settled && !speedUpOffer && !cancelling && !child && !(payment && isCancellationRow(payment))
      ? speedUpReasonText(payment ? payment.speedUp : row.speedUp)
      : undefined;
  // The page offers Speed up now: an answer read after the last close offers it (the button besides needs no open
  // review and a connection). An end sentence of now (`untilOffered`) is false from this moment on: it is not shown in
  // the same render, and it is cleared, so it does not come back with a later answer that withdraws the offer again. A
  // sentence of the review's end (`leadIn`) gets its lead-in in the same render and keeps it until the next click.
  const offeredNow = speedUpOffer !== undefined && readAfterClose;
  // The Speed up button is shown: offered now, no review open and online (nothing can be sent offline).
  const speedUpShown = offeredNow && !reviewing && online;
  useEffect(() => {
    if (!offeredNow) return;
    setSpeedUpEnd((end) =>
      end?.untilOffered ? undefined : end?.leadIn && !end.offeredSince ? { ...end, offeredSince: true } : end,
    );
  }, [offeredNow]);
  // Payment amount, fee and total, the recipients, and both transactions of a cancelled payment (passkey-tx-breakdown).
  // With a faster version on its way or in a block, the fee is the one of that version: the fee really paid.
  const paid = payment && liveVersion ? { ...payment, fee: liveVersion.fee } : payment;
  const amounts = shownRow ? txAmounts(shownRow, paid) : undefined;
  const recipients = shownRow && !sale ? txRecipients(shownRow, paid) : [];
  // One shown state of the cancellation (shownCancel) for the note and both transaction cards. With a faster version
  // waiting or in a block, the first card is that version (it is what the cancellation competes with, and what won).
  const cancellation =
    payment?.cancellation && shownCancel ? { ...payment.cancellation, state: shownCancel } : undefined;
  const pair =
    view.status === 'found'
      ? cancelPair(
          view.payment,
          view.payments,
          // The shown state equals wallet-api's where the page knows no better (cancelPair takes either).
          pairOf.shown,
          pairOf.live,
          pairOf.hasFaster,
          history,
        )
      : undefined;
  // The page of a cancellation of a payment with a faster version, opened while the chain view does not list it: its
  // title and status are its card's (cancelPair), which knows the version that won, so the page and the payment's page
  // name it alike. A cancellation of a payment never sped up keeps the title of its outbox status, as on develop.
  const ownCancellation =
    view.status === 'found' &&
    view.sending !== undefined &&
    payment !== undefined &&
    isCancellationRow(payment) &&
    pairOf.hasFaster &&
    pair !== undefined
      ? pair.replacement.status
      : undefined;
  const state = entry && ownCancellation ? { ...entry, title: ownCancellation, status: ownCancellation } : entry;
  // Sent and in no block yet, with nothing else to say about it: the glass design says so in a sentence, and its title
  // and status stay as short as those of a payment in a block.
  const justSent =
    glass !== null &&
    !!state?.waiting &&
    !cancelling &&
    !speedUp &&
    !(view.status === 'found' && view.sending && view.sending !== 'broadcast');
  // The outcome of the payment is open and no version of it is on the chain: both designs ask not to pay again.
  const openOutcome = view.status === 'found' && view.sending !== undefined && outcomeOpen(payment);
  const shown =
    state && justSent && state.status === OUTGOING_TITLES.broadcast
      ? { ...state, title: HISTORY_TITLES[state.row.direction], status: null }
      : state;
  // The send of the open wallet that prepares, signs and submits the cancellation (only while the review is open).
  const cancelSend = useMemo(
    () => (reviewing && open?.keys ? createWalletClient().bitcoinSend(open, open.keys) : undefined),
    [reviewing, open],
  );
  // The review closed: its focused section is gone, so focus goes to Cancel payment (or Speed up), or to the heading, once
  // the read after the close ended, as on develop. With wallet-api's switch on a failed read shows no button, so the
  // focus goes to the heading then, and a later read that brings the buttons back leaves the focus where the customer
  // has it by then.
  useEffect(() => {
    if (!refocus || loaded.attempt !== attempt) return;
    setRefocus(false);
    (cancelButton.current ?? speedUpButton.current ?? heading.current)?.focus();
  }, [refocus, loaded.attempt, attempt]);

  // In the glass design the line that says what was copied goes after four seconds, as everywhere.
  useEffect(() => {
    if (!glass || copied === undefined) return;
    const timer = setTimeout(() => setCopied(undefined), COPY_FEEDBACK_MS);
    return () => clearTimeout(timer);
  }, [glass, copied]);

  async function copyTxid(value: string, done = 'Transaction ID copied'): Promise<void> {
    try {
      if (!navigator.clipboard?.writeText) throw new Error();
      await navigator.clipboard.writeText(value);
      setCopied(done);
    } catch {
      setCopied('Clipboard is not available.');
    }
  }

  const network = open?.bitcoinNetwork ?? 'mainnet';
  const button =
    'min-h-[44px] rounded-lg px-4 font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2';
  const title = shown
    ? t(shown.title)
    : view.status === 'missing'
      ? t(TX_NOT_FOUND)
      : (view.status === 'loading' && known?.title) || t('Transaction');

  const name = (
    <h1
      ref={heading}
      tabIndex={-1}
      className={`${glass ? 'min-w-0 text-[20px] leading-[1.3]' : 'mt-2 text-2xl'} font-bold focus:outline-none`}
    >
      {title}
    </h1>
  );

  // What the review's own page (glass design) shows of the transaction.
  const reviewed: ReviewedTx = {
    amount: amounts ? formatBtc(amounts.amount) : shownRow && formatSignedBtc(shownRow.netAmount),
    recipient: recipients[0]?.address,
  };
  const cancelReview = (
    <>
      {reviewTxid && cancelSend && (
        <PasskeyCancelPayment
          // wallet-api names the payment to cancel by its txid (a request, not a URL of this browser).
          txid={reviewTxid}
          send={cancelSend}
          sale={sale !== undefined}
          t={t}
          tx={reviewed}
          onLeave={onBack}
          // wallet-api refused it for the payment's state (for example confirmed meanwhile): the page reads wallet-api's
          // answer at once, so its status matches the refusal while the review still shows it.
          onRefused={(replacedBy) => {
            if (replacedBy) setNamedLive({ payment: cancelFor.current as string, txid: replacedBy });
            refreshView();
          }}
          onClose={() => {
            // wallet-api's answer is read again, so Cancel payment is offered only as it says now (for example not
            // after a submit without an answer that did queue the cancellation). Cancel payment may be pressed again
            // before the SDK's release of a kept cancellation is answered: a new prepare of wallet-api ends the older
            // unsubmitted one itself (wallet-api#134, "Cancel a payment").
            setReviewTxid(undefined);
            setRefocus(true);
            setAttempt((n) => n + 1);
          }}
          onSent={() => {
            setReviewTxid(undefined);
            setRefocus(true);
            setCancelNote(CANCEL_SENT);
            setAttempt((n) => n + 1);
          }}
        />
      )}
    </>
  );
  const speedUpReview = (
    <>
      {speedUpTarget && cancelSend && (
        <PasskeySpeedUp
          target={speedUpTarget}
          send={cancelSend}
          t={t}
          tx={reviewed}
          onLeave={onBack}
          locale={locale}
          online={online}
          // The review and every request of it follow the last config read: a read that says off or fails ends it.
          switchOn={speedUpOn}
          sale={sale !== undefined}
          // The newest answer of this page (a live event or a refresh reads it while the review is open) still offers
          // this speed-up, read as the Speed up button is (`readAfterClose`): after a failed read the capability is
          // unknown, and an unknown capability is not offered (REVIEW.md, "The app holds no authority"). A review that
          // has signed nothing ends once it is not (onWithdrawn below). An answer that no longer lists the transaction
          // (the page says it is not found) closes the review instead.
          offered={
            readAfterClose &&
            speedUpOffer?.direction === speedUpTarget.direction &&
            speedUpOffer.txid === speedUpTarget.txid
          }
          listed={view.status !== 'missing'}
          // The review's opening answer is the page's newest read of this attempt: the page shows it and applies its
          // own rule to it, so page and review agree before anything is prepared. Withdrawn there, the review ends
          // itself (onWithdrawn) with the row's reason or SPEED_UP_NOT_OFFERED_NOW; without the transaction, `listed`
          // closes it. A read of the page that started before the click answers nothing after this one.
          onAccount={(account) => {
            supersededUpTo.current = Math.max(supersededUpTo.current, openingAfter.current);
            const next = viewOfAnswer(account, id, opaqueRef.current);
            setView(next);
            setLoaded({ attempt, read: true });
            const offer = speedUpOfferOf(next);
            return offer?.direction === speedUpTarget.direction && offer.txid === speedUpTarget.txid;
          }}
          onRefused={refreshView}
          onClose={() => {
            setSpeedUpTarget(undefined);
            setRefocus(true);
            setAttempt((n) => n + 1);
          }}
          onSent={() => {
            setSpeedUpTarget(undefined);
            setRefocus(true);
            setCancelNote(SPEED_UP_SENT);
            setAttempt((n) => n + 1);
          }}
          onEnded={(message, values) => {
            setSpeedUpTarget(undefined);
            setRefocus(true);
            // The switch read off speaks of now; every other sentence is the answer to this attempt, shown with its
            // lead-in once Speed up is offered again (the rule of the end sentences above).
            const now = message === SPEED_UP_SWITCHED_OFF;
            setSpeedUpEnd({ text: message, values, untilOffered: now, leadIn: !now });
            setAttempt((n) => n + 1);
          }}
          // The speed-up is no longer offered. A failed read of this attempt: the capability is unknown, and the
          // sentence says what happened. Else the newest answer was read: where the page shows the row's own reason
          // (speedUpReason, which follows the newest answer itself) that sentence says why, else the general one. The
          // page reads wallet-api's answer again, as after any end.
          onWithdrawn={() => {
            setSpeedUpTarget(undefined);
            setRefocus(true);
            if (loaded.attempt === attempt && !loaded.read) setSpeedUpEnd({ text: SPEED_UP_READ_FAILED });
            else setSpeedUpEnd(speedUpReason ? undefined : { text: SPEED_UP_NOT_OFFERED_NOW, untilOffered: true });
            setAttempt((n) => n + 1);
          }}
        />
      )}
    </>
  );
  const cancelAction = (
    <>
      {/* Only from an answer read after the last close or send: a reload still on its way offers nothing. */}
      {cancellable && !reviewing && readAfterClose && (
        <>
          {/* On a sale it is named as what it does: the BTC come back, DFX pays nothing out (passkey-sale.ts). */}
          {sale && (
            <p className="mt-4 text-dfxGray-800" data-testid="passkey-sale-cancel-hint">
              {t(SALE_CANCEL_HINT)}
            </p>
          )}
          <button
            ref={cancelButton}
            type="button"
            className={`${button} ${glass ? 'mt-3 bg-dfxRedBlue-400 text-white' : 'mt-4 border border-dfxGray-500'} flex w-full items-center justify-center`}
            onClick={() => {
              setCancelNote(undefined);
              setSpeedUpEnd(undefined);
              // A sped-up payment is cancelled by its live version (wallet-api's bitcoinSpeedUp, cancelTxid), or by the one
              // a refused cancellation named while the answer names none newer.
              const own = cancelTxid(cancellable);
              cancelFor.current = cancellable.txid;
              setReviewTxid(
                namedLive && namedLive.payment === cancellable.txid && own === cancellable.txid ? namedLive.txid : own,
              );
            }}
          >
            {t(sale ? SALE_CANCEL : CANCEL_PAYMENT)}
          </button>
        </>
      )}
    </>
  );
  const speedUpAction = (
    <>
      {speedUpReason && (
        <p className="mt-4 text-dfxGray-800" data-testid="passkey-speed-up-reason">
          {t(speedUpReason)}
        </p>
      )}
      {/* Only from an answer read after the last close or send, and only online: nothing can be sent offline. */}
      {speedUpShown && (
        <button
          ref={speedUpButton}
          type="button"
          className={`${button} ${glass ? 'mt-3' : 'mt-4'} flex w-full items-center justify-center border border-dfxGray-500`}
          onClick={() => {
            setCancelNote(undefined);
            setSpeedUpEnd(undefined);
            openingAfter.current = readStarts.current;
            setSpeedUpTarget(speedUpOffer);
          }}
        >
          {t(SPEED_UP)}
        </button>
      )}
    </>
  );
  // The OpenCryptoPay payment of a transaction that is still on its way: its view says how it stands and, once its
  // outcome stays unknown, takes the coins back. A transaction that takes them back belongs to the page of its payment.
  const ocpId =
    openCryptoPayOn && payment && !isCancellationRow(payment) && !settled && OPEN_STATUSES.includes(payment.status)
      ? payment.openCryptoPayId
      : undefined;
  // The button that opened it is gone: the focus goes to the title the glass design gives this view.
  useEffect(() => {
    if (reopened) reopenedHeading.current?.focus();
  }, [reopened]);
  const closeReopened = () => {
    setReopened(undefined);
    setRefocus(true);
    setAttempt((n) => n + 1);
  };
  const actions = (
    <>
      {ocpId !== undefined && (
        <button
          type="button"
          className={`${button} mt-4 flex w-full items-center justify-center border border-dfxGray-500`}
          onClick={() => setReopened({ id: ocpId, recovering: shownCancel === 'pending' })}
        >
          {t(OCP_REOPEN)}
        </button>
      )}
      {cancelNote && (
        <p role="status" className="mt-4 text-dfxGray-800">
          {t(cancelNote)}
        </p>
      )}
      {speedUpEnd && !(speedUpEnd.untilOffered && offeredNow) && (
        <>
          {/* Next to a Speed up offered again, the kept sentence of the review's end says which attempt it belongs to. */}
          {speedUpEnd.leadIn && (speedUpEnd.offeredSince || offeredNow) && (
            <p className="mt-4 text-dfxGray-800" data-testid="passkey-speed-up-end-lead">
              {t(SPEED_UP_END_LEAD)}
            </p>
          )}
          <p
            role="alert"
            className={`${speedUpEnd.leadIn && (speedUpEnd.offeredSince || offeredNow) ? 'mt-1' : 'mt-4'} text-dfxRed-150`}
            data-testid="passkey-speed-up-end"
          >
            {t(speedUpEnd.text, speedUpEnd.values)}
          </p>
          {/* The expiry names the button that prepares a new speed-up only while that button is shown. */}
          {speedUpEnd.text === SPEED_UP_EXPIRED && speedUpShown && (
            <p className="mt-1 text-dfxGray-800" data-testid="passkey-speed-up-end-new">
              {t(SPEED_UP_EXPIRED_NEW)}
            </p>
          )}
        </>
      )}
      {glass ? speedUpAction : cancelAction}
      {!glass && cancelReview}
      {glass ? cancelAction : speedUpAction}
      {!glass && speedUpReview}
    </>
  );
  // On the page of a payment that waits (glass design) they stand between its first facts and the rest.
  const middle = glass && shown?.waiting === true;

  const glassBack = (onClick: () => void): JSX.Element => (
    <button
      type="button"
      data-glass="back"
      aria-label={t('Back')}
      className="grid h-11 w-11 place-items-center focus-visible:outline focus-visible:outline-2"
      onClick={onClick}
    >
      <svg
        aria-hidden="true"
        viewBox="0 0 24 24"
        className="h-[18px] w-[18px]"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M15 6l-6 6 6 6" />
      </svg>
    </button>
  );

  if (reopened) {
    const paying = (
      <PasskeyOpenCryptoPay
        reopened={reopened}
        client={openCryptoPayClient}
        onSent={refreshView}
        onBack={closeReopened}
        onDone={closeReopened}
        backAtTop={glass !== null}
      />
    );
    // In the glass design the payment has the bar it has on the Send page, in the column of this page.
    return glass ? (
      <main className="passkey-tx-main mx-auto w-full max-w-[560px] pb-10 text-left text-dfxBlue-800">
        <div className="mb-2 flex items-center">
          {glassBack(closeReopened)}
          <h1
            ref={reopenedHeading}
            tabIndex={-1}
            className="min-w-0 text-[20px] font-bold leading-[1.3] focus:outline-none"
          >
            {t('Send')}
          </h1>
        </div>
        {paying}
      </main>
    ) : (
      <main className="mx-auto w-full max-w-[560px] px-4 pb-10 pt-4 text-left text-dfxBlue-800">{paying}</main>
    );
  }

  // In the glass design the review of a speed-up or a cancellation is a page of its own.
  if (glass && reviewing && cancelSend) {
    return (
      <main className="passkey-tx-main passkey-review-main mx-auto w-full max-w-[560px] text-left text-dfxBlue-800">
        {cancelReview}
        {speedUpReview}
      </main>
    );
  }

  return (
    <main className={`mx-auto w-full max-w-[560px] pb-10 text-left text-dfxBlue-800${glass ? ' passkey-tx-main' : ''}`}>
      <div className="flex items-center gap-2 pt-2">
        {glass ? (
          glassBack(onBack)
        ) : (
          <button type="button" className={`${button} -ml-2 flex items-center gap-1`} onClick={onBack}>
            <span aria-hidden="true">←</span>
            {t('Back')}
          </button>
        )}
        {/* In the glass design the title stands beside the back button, as on every other wallet page. */}
        {glass && name}
      </div>
      {!glass && name}
      {view.status === 'loading' &&
        (glass ? (
          <PasskeyTxPending known={known} dateLabel={t('Date')} t={t} />
        ) : (
          <p role="status" className="py-5 text-dfxGray-700">
            {t('Loading transaction…')}
          </p>
        ))}
      {view.status === 'error' && (
        <div className="py-5 text-dfxRed-150">
          <p role="alert">{t(TX_LOAD_ERROR)}</p>
          <button type="button" className={`${button} -ml-4 underline`} onClick={() => setAttempt((n) => n + 1)}>
            {t('Try again')}
          </button>
        </div>
      )}
      {view.status === 'missing' && (
        <div className="py-5">
          <p className="text-dfxGray-700">{t(view.capped ? TX_NOT_LOADED_BODY : TX_NOT_FOUND_BODY)}</p>
          <button type="button" className={`${button} mt-4 w-full border border-dfxGray-500`} onClick={onBack}>
            {t('Back to wallet')}
          </button>
        </div>
      )}
      {shown && (
        <TxFacts
          row={shown.row}
          status={shown.status}
          waiting={shown.waiting}
          over={shown.over}
          network={network}
          locale={locale}
          t={t}
          button={button}
          copied={copied}
          onCopy={(value) => void copyTxid(value)}
          amounts={amounts}
          recipients={recipients}
          sale={sale}
          onCopyAddress={(value) => void copyTxid(value, 'Address copied')}
          glass={glass !== null}
          // When this wallet sent it, while it is in no block.
          sent={sentAt(payment && (liveVersion ?? payment))}
          note={justSent ? TX_UNCONFIRMED : openOutcome ? PAYMENT_OPEN_HINT : undefined}
          actions={middle && actions}
        />
      )}
      {cancellation && (
        <p role="status" className="mt-4 rounded-[16px] bg-dfxGray-300 px-4 py-3" data-testid="passkey-cancellation">
          {t((sale ? SALE_CANCELLATION_TEXTS : CANCELLATION_TEXTS)[cancellation.state], {
            amount: formatBtc(cancellation.refund),
          })}
        </p>
      )}
      {pair && (
        <CancelTxs
          pair={pair}
          labels={[pairOf.live ? SPED_UP_TX : ORIGINAL_TX, CANCELLATION_TX]}
          testId="passkey-cancel-txs"
          // The note above already says how much came back once the payment is cancelled: the card does not repeat it.
          // Whether anything comes back at all is cancelPair's (no refund for confirmedFirst or failed).
          refund={cancellation?.state !== 'cancelled' ? pair.refund : undefined}
          network={network}
          locale={locale}
          t={t}
          button={button}
          onCopy={(value) => void copyTxid(value)}
        />
      )}
      {speedUp && (
        <>
          <p
            role="status"
            className="mt-4 rounded-[16px] bg-dfxGray-300 px-4 py-3"
            data-testid="passkey-speed-up-state"
          >
            {t((sale ? SALE_SPEED_UP_TEXTS : SPEED_UP_TEXTS)[speedUp.state])}
          </p>
          <CancelTxs
            pair={speedUpPair(speedUp, sale !== undefined, history)}
            labels={[ORIGINAL_TX, SPED_UP_TX]}
            testId="passkey-speed-up-txs"
            network={network}
            locale={locale}
            t={t}
            button={button}
            onCopy={(value) => void copyTxid(value)}
          />
        </>
      )}
      {child && row && (
        <>
          <p
            role="status"
            className="mt-4 rounded-[16px] bg-dfxGray-300 px-4 py-3"
            data-testid="passkey-speed-up-state"
          >
            {t(childText as string)}
          </p>
          <CancelTxs
            pair={childPair(row, child, history)}
            labels={[INCOMING_TX, SPED_UP_TX]}
            testId="passkey-speed-up-txs"
            network={network}
            locale={locale}
            t={t}
            button={button}
            onCopy={(value) => void copyTxid(value)}
          />
        </>
      )}
      {ownChild && (
        <>
          <p
            role="status"
            className="mt-4 rounded-[16px] bg-dfxGray-300 px-4 py-3"
            data-testid="passkey-speed-up-state"
          >
            {t(ownChildText as string)}
          </p>
          {parent && (
            <CancelTxs
              pair={childPair(parent, ownChild, history)}
              labels={[INCOMING_TX, SPED_UP_TX]}
              testId="passkey-speed-up-txs"
              network={network}
              locale={locale}
              t={t}
              button={button}
              onCopy={(value) => void copyTxid(value)}
            />
          )}
        </>
      )}
      {!middle && actions}
    </main>
  );
}

type Translate = (key: string, values?: Record<string, string | number>) => string;

interface Fact {
  label: string;
  value: string;
  pending?: boolean;
  // The network of a transaction on the blockchain: marked with the chain icon (switch walletOnchainIcon).
  onchain?: boolean;
}

// Pending or confirmed, with the confirmation count wallet-api reports. The count is not derived here.
export function txStatus(row: PasskeyBitcoinHistoryRow, t: Translate): string {
  if (!row.confirmed) return t('Unconfirmed');
  if (typeof row.confirmations !== 'number') return t('Confirmed');
  if (row.confirmations === 1) return t('Confirmed (1 confirmation)');
  return t('Confirmed ({{count}} confirmations)', { count: row.confirmations });
}

// When the transaction was in a block.
function txDate(row: PasskeyBitcoinHistoryRow, t: Translate, locale: string): string {
  return typeof row.time === 'number'
    ? new Date(row.time * 1000).toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' })
    : t('Not yet in a block');
}

function TxFacts({
  row,
  status,
  waiting,
  over,
  network,
  locale,
  t,
  button,
  copied,
  onCopy,
  amounts,
  recipients,
  sale,
  onCopyAddress,
  glass,
  sent,
  note,
  actions,
}: {
  row: PasskeyBitcoinHistoryRow;
  // The status line and whether the entry waits for a block, from entryStatus (null: txStatus of the row).
  status: string | null;
  waiting: boolean;
  // The entry changes no more: a refused replacement comes into no block, so nothing says «Not yet in a block».
  over: boolean;
  network: Parameters<typeof bitcoinLabel>[0];
  locale: string;
  t: Translate;
  button: string;
  copied?: string;
  onCopy: (txid: string) => void;
  // Payment amount, network fee and total of a sent payment (txAmounts); without them the net amount and the fee.
  amounts?: TxAmounts;
  recipients: TxRecipient[];
  // The sale this transaction pays (pageSale): the coins sold, the proceeds «about», the payout account; no recipient.
  sale?: PasskeySale;
  onCopyAddress: (address: string) => void;
  glass: boolean;
  // Glass design: when this wallet sent a transaction that is in no block (null: not known), and what can be done with
  // it, between its first facts and the rest.
  sent: number | null;
  // The sentence below the amount: the network still confirms the transaction (glass design only), or its outcome is
  // open (both designs).
  note?: string;
  actions?: ReactNode;
}): JSX.Element {
  const explorer = bitcoinExplorerTxUrl(network, row.txid);
  // The glass design gives the confirmations a line of their own.
  const confirmations = glass && !status && row.confirmed ? row.confirmations : undefined;
  const facts: Fact[] = [
    {
      label: t('Status'),
      value: status ? t(status) : typeof confirmations === 'number' ? t('Confirmed') : txStatus(row, t),
      pending: waiting,
    },
    { label: t('Date'), value: txDate(glass && waiting ? { ...row, time: row.time ?? sent } : row, t, locale) },
  ];
  const first = facts.length + 1;
  if (amounts) {
    // A sent payment: what reached the recipient, the network fee and the total that left the wallet, each on its own. A
    // sale: the coins sold instead of an amount to a recipient.
    facts.push(
      { label: t(sale ? SALE_SOLD : 'Amount'), value: formatBtc(amounts.amount) },
      { label: t('Network fee'), value: formatBtc(amounts.fee) },
      { label: t(TOTAL), value: formatBtc(amounts.total) },
    );
  } else {
    facts.push({ label: t('Amount'), value: formatSignedBtc(row.netAmount) });
    // wallet-api reports the fee of a payment this wallet paid; a received payment's fee is the sender's.
    if (row.direction !== 'incoming' && typeof row.fee === 'number') {
      facts.push({ label: t('Network fee'), value: formatBtc(row.fee) });
    }
  }
  if (sale) {
    // The proceeds DFX quoted when the sale was made («about» until DFX fixed the rate) and the account it pays them to.
    facts.push({
      label: t(SALE_PROCEEDS),
      value: t(SALE_PROCEEDS_ABOUT, { amount: sale.amount, currency: sale.currency }),
    });
    if (sale.payoutAccount) facts.push({ label: t(SALE_PAYOUT_ACCOUNT), value: sale.payoutAccount });
  }
  facts.push({ label: t('Network'), value: t(bitcoinLabel(network)), onchain: true });
  if (typeof confirmations === 'number') facts.push({ label: t('Confirmations'), value: String(confirmations) });
  if (typeof row.height === 'number') {
    facts.push({ label: t('Block height'), value: glass ? row.height.toLocaleString(locale) : String(row.height) });
  } else if (glass && waiting && !over) facts.push({ label: t('Block height'), value: t('Not yet in a block') });

  if (glass) {
    const rows = (shown: Fact[]) =>
      shown.map((fact) => (
        <div key={fact.label}>
          <dt>{fact.label}</dt>
          <dd className={fact.pending ? 'text-[#8A5A00]' : undefined}>
            {fact.value}
            {fact.onchain && <PasskeyOnchainIcon className="ml-1" />}
          </dd>
        </div>
      ));
    const identifier = (label: string, value: string, name: string, onCopied: () => void, testId?: string) => (
      <div key={label} className="passkey-value-stacked" data-testid={testId}>
        <dt>{label}</dt>
        <dd>
          <span className="min-w-0 font-mono text-sm [font-feature-settings:'calt'_0] [overflow-wrap:anywhere]">
            {value}
          </span>
          <CopyIconButton name={name} onCopy={onCopied} />
        </dd>
      </div>
    );
    return (
      <>
        <p
          className={`text-3xl font-bold ${
            waiting ? 'text-[#8A5A00]' : row.direction === 'incoming' ? 'text-dfxGreen-300' : ''
          }`}
        >
          {formatSignedBtc(row.netAmount)}
        </p>
        {sale && (
          <p className="mt-1 text-xl font-semibold" data-testid="passkey-sale-proceeds">
            {saleProceedsText(sale)}
          </p>
        )}
        {note && (
          <p data-testid={NOTE_TEST_IDS[note]} className="passkey-tx-note">
            {t(note)}
          </p>
        )}
        {actions && (
          <>
            <dl className={TX_CARD}>{rows(facts.slice(0, first))}</dl>
            {actions}
          </>
        )}
        <dl className={TX_CARD}>
          {rows(actions ? facts.slice(first) : facts)}
          {recipients.map((recipient) =>
            identifier(
              t(RECIPIENT),
              addressGroups(recipient.address).join(' '),
              t('Copy address'),
              () => onCopyAddress(recipient.address),
              'passkey-tx-recipient',
            ),
          )}
          {identifier(t('Transaction ID'), row.txid, t('Copy transaction ID'), () => onCopy(row.txid))}
        </dl>
        <p role="status" className="min-h-[1.5rem] pt-2 text-center text-sm text-dfxGray-800">
          {copied ? t(copied) : ''}
        </p>
        {explorer && (
          <a
            href={explorer}
            target="_blank"
            rel="noopener noreferrer"
            className={`${button} mt-2 flex w-full items-center justify-center border border-dfxGray-500`}
          >
            {t('View in block explorer')}
          </a>
        )}
      </>
    );
  }

  return (
    <>
      <p
        className={`mt-4 text-3xl font-bold ${
          waiting ? 'text-[#8A5A00]' : row.direction === 'incoming' ? 'text-dfxGreen-300' : ''
        }`}
      >
        {formatSignedBtc(row.netAmount)}
      </p>
      {sale && (
        <p className="mt-1 text-xl font-semibold" data-testid="passkey-sale-proceeds">
          {saleProceedsText(sale)}
        </p>
      )}
      {note && (
        <p data-testid={NOTE_TEST_IDS[note]} className="mt-4 rounded-[16px] bg-dfxGray-300 px-4 py-3">
          {t(note)}
        </p>
      )}
      <dl className="mt-6 overflow-hidden rounded-[16px] bg-dfxGray-300">
        {facts.map((fact) => (
          <div
            key={fact.label}
            className="flex min-h-[52px] items-center justify-between gap-3 border-b border-white px-4 py-3"
          >
            <dt className="text-dfxGray-800">{fact.label}</dt>
            <dd className={`text-right font-semibold ${fact.pending ? 'text-[#8A5A00]' : ''}`}>
              {fact.value}
              {fact.onchain && <PasskeyOnchainIcon className="ml-1" />}
            </dd>
          </div>
        ))}
        {recipients.map((recipient) => (
          <div
            key={recipient.address}
            className="grid grid-cols-[1fr_auto] items-center gap-x-3 border-b border-white px-4 py-3"
            data-testid="passkey-tx-recipient"
          >
            <dt className="text-dfxGray-800">{t(RECIPIENT)}</dt>
            <dd className="text-right font-semibold">{formatBtc(recipient.amount)}</dd>
            <dd className="col-span-2 mt-1 flex items-start justify-between gap-2">
              <span className="min-w-0 break-all font-mono text-sm [font-feature-settings:'calt'_0]">
                {recipient.address}
              </span>
              <button
                type="button"
                className={button}
                aria-label={t('Copy address')}
                onClick={() => onCopyAddress(recipient.address)}
              >
                <CopyGlyph />
              </button>
            </dd>
          </div>
        ))}
        <div className="px-4 py-3">
          <dt className="text-dfxGray-800">{t('Transaction ID')}</dt>
          <dd className="mt-1 flex items-start justify-between gap-2">
            <span className="min-w-0 break-all font-mono text-sm [font-feature-settings:'calt'_0]">{row.txid}</span>
            <button
              type="button"
              className={button}
              aria-label={t('Copy transaction ID')}
              onClick={() => onCopy(row.txid)}
            >
              <CopyGlyph />
            </button>
          </dd>
        </div>
      </dl>
      <p role="status" className="min-h-[1.5rem] pt-2 text-sm text-dfxGray-800">
        {copied ? t(copied) : ''}
      </p>
      {explorer && (
        <a
          href={explorer}
          target="_blank"
          rel="noopener noreferrer"
          className={`${button} mt-2 flex w-full items-center justify-center border border-dfxGray-500`}
        >
          {t('View in block explorer')}
        </a>
      )}
    </>
  );
}

// Both transactions of a cancelled payment, of a payment with its faster version, or of an incoming payment with the
// child that pays for it (wallet-api's bitcoinSpeedUp), each labelled, with its full txid to copy, its explorer link, its
// fee, its status and when this wallet sent it (wallet-api's outbox time; none for an incoming payment, whose block time
// is the page's «Date»); a cancellation also with the refund it pays back to the wallet. Its labels are
// not the fact labels of TxFacts (Status, Date), so the page keeps one status line.
function CancelTxs({
  pair,
  labels,
  testId,
  refund,
  network,
  locale,
  t,
  button,
  onCopy,
}: {
  pair: TxPair;
  labels: [string, string];
  testId: string;
  refund?: number;
  network: Parameters<typeof bitcoinLabel>[0];
  locale: string;
  t: Translate;
  button: string;
  onCopy: (txid: string) => void;
}): JSX.Element {
  const card = (cardId: string, title: string, tx: CancelTx, refund?: number) => {
    const explorer = bitcoinExplorerTxUrl(network, tx.txid);
    const lines: { label: string; value: string }[] = [];
    if (typeof tx.fee === 'number') lines.push({ label: t('Network fee'), value: formatBtc(tx.fee) });
    if (refund !== undefined) lines.push({ label: t(REFUND), value: formatBtc(refund) });
    if (tx.sent !== null) {
      lines.push({
        label: t('Sent'),
        value: new Date(tx.sent * 1000).toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' }),
      });
    }
    return (
      <li className="rounded-[16px] bg-dfxGray-300 px-4 py-3" data-testid={cardId}>
        <div className="flex items-center justify-between gap-3">
          <h2 className="font-semibold">{t(title)}</h2>
          <span className="text-right font-semibold" data-testid={`${cardId}-status`}>
            {t(tx.status)}
          </span>
        </div>
        <div className="mt-2 flex items-start justify-between gap-2">
          <span className="min-w-0 break-all font-mono text-sm [font-feature-settings:'calt'_0]">{tx.txid}</span>
          <button
            type="button"
            className={button}
            aria-label={t('Copy transaction ID')}
            onClick={() => onCopy(tx.txid)}
          >
            <CopyGlyph />
          </button>
        </div>
        {lines.map((line) => (
          <p key={line.label} className="mt-1 flex justify-between gap-3">
            <span className="text-dfxGray-800">{line.label}</span>
            <span className="text-right font-semibold">{line.value}</span>
          </p>
        ))}
        {explorer && (
          <a
            href={explorer}
            target="_blank"
            rel="noopener noreferrer"
            className={`${button} mt-2 flex w-full items-center justify-center border border-dfxGray-500`}
          >
            {t('View in block explorer')}
          </a>
        )}
      </li>
    );
  };
  return (
    <ul className="mt-4 flex flex-col gap-3" data-testid={testId}>
      {card('passkey-tx-original', labels[0], pair.original)}
      {card('passkey-tx-replacement', labels[1], pair.replacement, refund)}
    </ul>
  );
}
