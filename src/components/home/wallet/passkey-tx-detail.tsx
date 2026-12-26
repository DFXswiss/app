import {
  isWalletNetworkEnabled,
  type WalletBitcoinCancellationState,
  type WalletBitcoinOutgoing,
} from '@dfx.swiss/core';
import { useWalletApi } from '@dfx.swiss/react';
import { useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore, type JSX } from 'react';
import { useSettingsContext } from '../../../contexts/settings.context';
import {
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
import { GlassDesignContext } from './passkey-glass/context';
import { useLiveVersion } from './passkey-live';
import { useOnline } from './passkey-offline';
import PasskeyOnchainIcon from './passkey-onchain-icon';
import { CANCEL_PAYMENT, offersCancel, outgoingTitle } from './passkey-outgoing';
import {
  SALE_CANCEL,
  SALE_CANCEL_HINT,
  SALE_CANCELLATION_TEXTS,
  SALE_CONFIRMED,
  SALE_PAYOUT_ACCOUNT,
  SALE_PROCEEDS,
  SALE_PROCEEDS_ABOUT,
  SALE_SOLD,
  SALE_TITLE,
  SALE_UNCONFIRMED,
  saleOf,
  saleProceedsText,
  type PasskeySale,
} from './passkey-sale';
import { getOpenPasskey, subscribeOpenPasskey } from './passkey-session';
import { rememberWalletConfig } from './passkey-transaction-gate';
import {
  CANCELLATION_TX,
  cancelPair,
  ORIGINAL_TX,
  RECIPIENT,
  REFUND,
  TOTAL,
  txAmounts,
  txRecipients,
  type CancelPair,
  type CancelTx,
  type TxAmounts,
  type TxRecipient,
} from './passkey-tx-breakdown';
import { createWalletClient } from './wallet-client';

export const TX_NOT_FOUND = 'Transaction not found';
export const TX_NOT_FOUND_BODY = 'This transaction is not in the history of this wallet.';
// wallet-api capped the history (historyComplete: false): an older transaction may exist but not be loaded.
export const TX_NOT_LOADED_BODY =
  'This transaction is not in the loaded history. Only your most recent transactions are loaded.';
export const TX_LOAD_ERROR = 'Could not load the transaction.';
// How often the page reads wallet-api's answer again while the transaction it shows waits for a block.
export const TX_REFRESH_MS = 30_000;
// wallet-api's statuses of a payment that will never be in a block: the page stops asking for news of it.
const FINAL_SENDING: WalletBitcoinOutgoing['status'][] = ['rejected', 'failed', 'replaced'];
// wallet-api's statuses of a payment it still sends: not final, whatever the chain view says.
const OPEN_SENDING: WalletBitcoinOutgoing['status'][] = ['queued', 'broadcast'];

type View =
  | { status: 'loading' }
  | { status: 'error' }
  | { status: 'missing'; capped?: boolean }
  | {
      status: 'found';
      row: PasskeyBitcoinHistoryRow;
      sending?: WalletBitcoinOutgoing['status'];
      // wallet-api's outbox row of this payment, when it has one: its cancellation and whether it can be cancelled.
      payment?: WalletBitcoinOutgoing;
      // Every outbox row of the answer: the other transaction of a cancelled payment is found among them.
      payments: WalletBitcoinOutgoing[];
    };

// wallet-api's state of the newest cancellation of a payment (`cancellation.state`), in the words of the wallet.
export const CANCELLATION_TEXTS: Record<WalletBitcoinCancellationState, string> = {
  pending: 'A cancellation of this payment is being sent. It waits for confirmation.',
  cancelled: 'This payment was cancelled. {{amount}} came back to your wallet.',
  confirmedFirst: 'This payment was confirmed before its cancellation. It was not cancelled.',
  failed: 'The Bitcoin network refused the cancellation. The payment is still waiting for confirmation.',
};

// A payment wallet-api received but the chain does not show yet (or never will: rejected, failed) is not in the
// history; its outbox row in the account answer describes it, with wallet-api's status. A payment wallet-api already
// saw confirmed but the loaded history does not hold (capped, or behind the outbox) is shown as confirmed.
// Its date is wallet-api's: when a confirmed payment was confirmed, and when a rejected, failed or cancelled (replaced)
// one was made (it will never be in a block). A payment still being sent has none yet ("Not yet in a block").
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

export function outgoingRow(payment: WalletBitcoinOutgoing): PasskeyBitcoinHistoryRow {
  return {
    txid: payment.txid,
    confirmed: payment.status === 'confirmed',
    height: payment.blockHeight,
    time: outgoingTime(payment),
    // A cancelling replacement pays the wallet itself: only its fee leaves the wallet, as in wallet-api's history.
    netAmount: payment.replacesTxid ? -payment.fee : -(payment.amount + payment.fee),
    fee: payment.fee,
    direction: payment.replacesTxid ? 'self' : 'outgoing',
    historyId: (payment as { historyId?: string }).historyId,
  };
}

// The one status of a shown entry, from one wallet-api answer: the title, the status line (null: the confirmations of the
// chain view, txStatus), whether it still waits for a block (shown as pending), and whether it is over (the page stops
// reading wallet-api again). A cancellation that waits for a block or is done decides title and status of its payment
// (outgoingTitle: «Cancelling…», then «Cancelled»), whether the chain view still lists the payment or not; so does the
// outbox status of a payment the chain view does not list (`sending`). Otherwise the chain view decides: a cancellation
// that failed, or lost against the payment (`confirmedFirst`), leaves the payment's own status.
export interface EntryStatus {
  title: string;
  status: string | null;
  waiting: boolean;
  over: boolean;
}

export function entryStatus(
  row: PasskeyBitcoinHistoryRow,
  payment?: WalletBitcoinOutgoing,
  sending?: WalletBitcoinOutgoing['status'],
): EntryStatus {
  const cancel = payment?.cancellation?.state;
  // A chain row of the payment in a block means the payment won: never «Cancelling…» next to it, also while the outbox
  // still says otherwise.
  const own =
    payment && (sending || (!row.confirmed && (cancel === 'pending' || cancel === 'cancelled'))) ? payment : undefined;
  const cancelled = payment?.status === 'replaced' || cancel === 'cancelled';
  // A sale (passkey-sale.ts) is titled a sale in every state, and its status line names the state of the sale.
  if (pageSale(row, payment)) {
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
    status: own ? title : null,
    waiting: !row.confirmed && !cancelled,
    over: overOf(row, payment, cancelled),
  };
}

// Whether the shown entry is over (the page stops reading wallet-api again). wallet-api updates its chain view and its
// outbox in separate jobs, so one answer may hold a confirmed chain row while the outbox still sends the payment or
// waits for its cancellation: the page keeps reading until both agree.
function overOf(
  row: PasskeyBitcoinHistoryRow,
  payment: WalletBitcoinOutgoing | undefined,
  cancelled: boolean,
): boolean {
  const outboxOpen =
    payment !== undefined && (OPEN_SENDING.includes(payment.status) || payment.cancellation?.state === 'pending');
  return (
    (row.confirmed || cancelled || (payment !== undefined && FINAL_SENDING.includes(payment.status))) && !outboxOpen
  );
}

// The sale of the shown transaction: wallet-api names it on the history row and on the outbox row of its payment. A
// cancelling replacement of a sale is no sale (it pays the wallet back).
export function pageSale(row: PasskeyBitcoinHistoryRow, payment?: WalletBitcoinOutgoing): PasskeySale | undefined {
  if (row.direction !== 'outgoing') return undefined;
  return saleOf(row) ?? (payment && !payment.replacesTxid ? saleOf(payment) : undefined);
}

// The row the page id names. With opaque links (opaqueTxLinks) the id is wallet-api's historyId and a row is found only
// by it; without them it is the txid, as before.
function matches(candidate: { txid: string; historyId?: string }, id: string, opaque: boolean): boolean {
  return opaque ? candidate.historyId === id : candidate.txid === id;
}

// One entry of the passkey Bitcoin history. Everything shown comes from the wallet-api account
// answer (POST /v1/wallet/bitcoin/:blockchain/account); the page only picks the row by its page id (txPageId). With
// opaque links an id that is no historyId (an old /wallet/tx/<txid> link) opens no page: onUnknown leaves it for the
// wallet home, and the txid is never looked up.
export default function PasskeyTxDetail({
  id,
  onBack,
  onUnknown,
}: {
  id: string;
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
  // A read of wallet-api's answer in the background (the poll while the transaction waits for a block, or a refusal of
  // the cancellation that speaks of the payment's state): it keeps the shown page, also when it fails.
  const [refresh, setRefresh] = useState(0);
  const background = useRef(false);
  const online = useOnline();
  // The attempt whose answer is shown.
  const [loaded, setLoaded] = useState(-1);
  const [copied, setCopied] = useState<string>();
  // The txid of the payment whose review of Cancel payment is open, kept from the moment it opened: a later answer of
  // wallet-api without that payment (for example after a refusal) keeps the review and its Close. `cancelNote` says
  // that the cancellation was sent.
  const [reviewTxid, setReviewTxid] = useState<string>();
  const reviewing = reviewTxid !== undefined;
  const [cancelNote, setCancelNote] = useState<string>();
  const heading = useRef<HTMLHeadingElement>(null);
  const cancelButton = useRef<HTMLButtonElement>(null);
  // Set when the review closed: focus returns to Cancel payment, or to the heading when it is not offered any more.
  const [refocus, setRefocus] = useState(false);
  const t = (key: string, values?: Record<string, string | number>) => translate('screens/home', key, values);

  const token = open?.token;
  const keys = open?.keys;
  const onUnknownRef = useRef(onUnknown);
  onUnknownRef.current = onUnknown;
  // A live event of wallet-api (passkey-live.ts) reads the transaction again in the background: confirmation, a
  // replacement or the state of the payment change on the open page, and a failed read keeps what it shows.
  const live = useLiveVersion();
  const liveSeen = useRef(live);
  // The id of the last run: a background read keeps only a page shown for the same id.
  const viewId = useRef<string | undefined>(undefined);

  useEffect(() => {
    const session = getOpenPasskey();
    if (!session) return;
    const liveRun = liveSeen.current !== live;
    liveSeen.current = live;
    // A new token, key ring or id re-runs this effect, which cancels the answer of the old one.
    let cancelled = false;
    // The poll while the transaction waits for a block and a live event read in the background.
    const sameId = viewId.current === id;
    viewId.current = id;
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
      const config = await api.getConfig();
      // The gate of a cancellation from this page follows this answer (passkey-transaction-gate.ts).
      rememberWalletConfig(session.token, config);
      if (cancelled) return;
      const opaque = opaqueTxLinks(config);
      if (opaque && !isHistoryId(id)) {
        onUnknownRef.current();
        return;
      }
      // No transaction of a Bitcoin chain wallet-api does not offer (`networks`): nothing of it is read or shown.
      if (
        config.families.bitcoin !== true ||
        !isWalletNetworkEnabled(config, bitcoinBlockchain(session.bitcoinNetwork)) ||
        !session.keys
      ) {
        setView({ status: 'missing' });
        return;
      }
      const answer = await createWalletClient().bitcoinSend(session, session.keys).receiveAccount();
      if (cancelled) return;
      // The receive index stays the wallet screen's business; this page only reads the history and the payments
      // wallet-api still sends.
      const rows: PasskeyBitcoinHistoryRow[] = answer.history;
      const row = rows.find((candidate) => matches(candidate, id, opaque));
      const payments: (WalletBitcoinOutgoing & { historyId?: string })[] = [
        ...(answer.unresolvedPayment ? [answer.unresolvedPayment] : []),
        ...(answer.outgoing ?? []),
      ];
      const payment = payments.find((candidate) => matches(candidate, id, opaque));
      if (row) {
        setView({ status: 'found', row, payment, payments });
        return;
      }
      if (payment) {
        setView({ status: 'found', row: outgoingRow(payment), sending: payment.status, payment, payments });
        return;
      }
      // A capped history cannot say an entry is not this wallet's, only that it is not among the loaded rows.
      setView({ status: 'missing', capped: answer.historyComplete === false });
    })()
      .catch(() => {
        // A failed read in the background keeps a shown page; the next one tries again. A page without a shown
        // transaction reports the failure.
        if (!cancelled) {
          setView((current) =>
            quiet && (current.status === 'found' || current.status === 'missing') ? current : { status: 'error' },
          );
        }
      })
      .finally(() => {
        if (!cancelled) setLoaded(attempt);
      });
    return () => {
      cancelled = true;
    };
  }, [token, keys, id, attempt, refresh, live]);

  function refreshView(): void {
    background.current = true;
    setRefresh((n) => n + 1);
  }

  // While the shown transaction waits for a block, the page reads wallet-api's answer again, so it shows the
  // confirmation (status, date, block height) and stops offering Cancel payment without a reload. It stops once the
  // transaction is in a block or will never be, while the review of Cancel payment is open (the review's own answer
  // tells), while the browser is offline (nothing is sent then), and when the page is left. A payment whose cancellation
  // waits for a block is read again until the cancellation or the payment is in one.
  const entry =
    view.status === 'found' ? { row: view.row, ...entryStatus(view.row, view.payment, view.sending) } : undefined;
  const waiting = entry !== undefined && !entry.over;
  useEffect(() => {
    if (!waiting || reviewing || !online) return;
    const timer = setInterval(refreshView, TX_REFRESH_MS);
    return () => clearInterval(timer);
  }, [waiting, reviewing, online]);

  // Moves focus to the page heading once the answer is in, so a screen reader starts on the new page.
  useEffect(() => {
    if (view.status !== 'loading') heading.current?.focus();
  }, [view.status]);

  // Cancel payment is offered only while wallet-api answers that the payment can be cancelled, and never next to a chain
  // row in a block (the outbox may lag behind it); the review opens on it.
  const payment = view.status === 'found' ? view.payment : undefined;
  const cancellable =
    view.status === 'found' && !view.row.confirmed && payment !== undefined && offersCancel(payment)
      ? payment
      : undefined;
  // Payment amount, fee and total, the recipients, and both transactions of a cancelled payment (passkey-tx-breakdown).
  const amounts = view.status === 'found' ? txAmounts(view.row, view.payment) : undefined;
  // A sale has no recipient for the customer: DFX's deposit address is never shown as one.
  const sale = view.status === 'found' ? pageSale(view.row, view.payment) : undefined;
  const recipients = view.status === 'found' && !sale ? txRecipients(view.row, view.payment) : [];
  // One shown state of the cancellation for the note and both transaction cards: a chain row of the payment in a block
  // means the payment won (`confirmedFirst`), also while wallet-api's outbox still says the cancellation waits.
  const lagging = view.status === 'found' && view.row.confirmed && payment?.cancellation?.state === 'pending';
  const cancellation = payment?.cancellation
    ? { ...payment.cancellation, state: lagging ? ('confirmedFirst' as const) : payment.cancellation.state }
    : undefined;
  const pair =
    view.status === 'found'
      ? cancelPair(view.payment, view.payments, lagging ? 'confirmedFirst' : undefined)
      : undefined;
  // The send of the open wallet that prepares, signs and submits the cancellation (only while the review is open).
  const cancelSend = useMemo(
    () => (reviewing && open?.keys ? createWalletClient().bitcoinSend(open, open.keys) : undefined),
    [reviewing, open],
  );
  // The review closed: its focused section is gone, so focus goes to Cancel payment, or to the heading, once wallet-api's
  // answer read after the close is shown.
  useEffect(() => {
    if (!refocus || loaded !== attempt) return;
    setRefocus(false);
    (cancelButton.current ?? heading.current)?.focus();
  }, [refocus, loaded, attempt]);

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
  const title = entry ? t(entry.title) : view.status === 'missing' ? t(TX_NOT_FOUND) : t('Transaction');

  return (
    <main className="mx-auto w-full max-w-[560px] pb-10 text-left text-dfxBlue-800">
      <div className="flex items-center gap-2 pt-2">
        {glass ? (
          <button
            type="button"
            data-glass="back"
            aria-label={t('Back')}
            className="grid h-11 w-11 place-items-center focus-visible:outline focus-visible:outline-2"
            onClick={onBack}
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
        ) : (
          <button type="button" className={`${button} -ml-2 flex items-center gap-1`} onClick={onBack}>
            <span aria-hidden="true">←</span>
            {t('Back')}
          </button>
        )}
      </div>
      <h1 ref={heading} tabIndex={-1} className="mt-2 text-2xl font-bold focus:outline-none">
        {title}
      </h1>
      {view.status === 'loading' && (
        <p role="status" className="py-5 text-dfxGray-700">
          {t('Loading transaction…')}
        </p>
      )}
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
      {entry && (
        <TxFacts
          row={entry.row}
          status={entry.status}
          waiting={entry.waiting}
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
          // The note above already says how much came back once the payment is cancelled: the card does not repeat it.
          // Whether anything comes back at all is cancelPair's (no refund for confirmedFirst or failed).
          showRefund={cancellation?.state !== 'cancelled'}
          network={network}
          locale={locale}
          t={t}
          button={button}
          onCopy={(value) => void copyTxid(value)}
        />
      )}
      {cancelNote && (
        <p role="status" className="mt-4 text-dfxGray-800">
          {t(cancelNote)}
        </p>
      )}
      {/* Only from an answer read after the last close or send: a reload still on its way offers nothing. */}
      {cancellable && !reviewing && loaded === attempt && (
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
            className={`${button} mt-4 flex w-full items-center justify-center border border-dfxGray-500`}
            onClick={() => {
              setCancelNote(undefined);
              setReviewTxid(cancellable.txid);
            }}
          >
            {t(sale ? SALE_CANCEL : CANCEL_PAYMENT)}
          </button>
        </>
      )}
      {reviewTxid && cancelSend && (
        <PasskeyCancelPayment
          // wallet-api names the payment to cancel by its txid (a request, not a URL of this browser).
          txid={reviewTxid}
          send={cancelSend}
          sale={sale !== undefined}
          t={t}
          // wallet-api refused it for the payment's state (for example confirmed meanwhile): the page reads wallet-api's
          // answer at once, so its status matches the refusal while the review still shows it.
          onRefused={refreshView}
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

function TxFacts({
  row,
  status,
  waiting,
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
}: {
  row: PasskeyBitcoinHistoryRow;
  // The status line and whether the entry waits for a block, from entryStatus (null: txStatus of the row).
  status: string | null;
  waiting: boolean;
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
}): JSX.Element {
  const explorer = bitcoinExplorerTxUrl(network, row.txid);
  const facts: Fact[] = [
    {
      label: t('Status'),
      value: status ? t(status) : txStatus(row, t),
      pending: waiting,
    },
    {
      label: t('Date'),
      value:
        typeof row.time === 'number'
          ? new Date(row.time * 1000).toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' })
          : t('Not yet in a block'),
    },
  ];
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
  if (typeof row.height === 'number') facts.push({ label: t('Block height'), value: String(row.height) });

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
                ⧉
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
              ⧉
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

// Both transactions of a cancelled payment, each labelled, with its full txid to copy, its explorer link, its fee, its
// status and when it was sent; the replacement also with the refund it pays back to the wallet. Its labels are not the
// fact labels of TxFacts (Status, Date), so the page keeps one status line.
function CancelTxs({
  pair,
  showRefund,
  network,
  locale,
  t,
  button,
  onCopy,
}: {
  pair: CancelPair;
  showRefund: boolean;
  network: Parameters<typeof bitcoinLabel>[0];
  locale: string;
  t: Translate;
  button: string;
  onCopy: (txid: string) => void;
}): JSX.Element {
  const card = (testId: string, title: string, tx: CancelTx, refund?: number) => {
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
      <li className="rounded-[16px] bg-dfxGray-300 px-4 py-3" data-testid={testId}>
        <div className="flex items-center justify-between gap-3">
          <h2 className="font-semibold">{t(title)}</h2>
          <span className="text-right font-semibold" data-testid={`${testId}-status`}>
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
            ⧉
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
    <ul className="mt-4 flex flex-col gap-3" data-testid="passkey-cancel-txs">
      {card('passkey-tx-original', ORIGINAL_TX, pair.original)}
      {card('passkey-tx-replacement', CANCELLATION_TX, pair.replacement, showRefund ? pair.refund : undefined)}
    </ul>
  );
}
