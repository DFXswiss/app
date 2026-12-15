import type { WalletBitcoinCancellationState, WalletBitcoinOutgoing } from '@dfx.swiss/core';
import { useWalletApi } from '@dfx.swiss/react';
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useSettingsContext } from '../../../contexts/settings.context';
import {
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
import { CANCEL_PAYMENT, offersCancel, OUTGOING_TITLES, outgoingTitle } from './passkey-outgoing';
import { useLiveVersion } from './passkey-live';
import { getOpenPasskey, subscribeOpenPasskey } from './passkey-session';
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
  const { translate, locale } = useSettingsContext();
  const open = useSyncExternalStore(subscribeOpenPasskey, getOpenPasskey, getOpenPasskey);
  const walletApi = useWalletApi(open?.token);
  const walletApiRef = useRef(walletApi);
  walletApiRef.current = walletApi;
  const [view, setView] = useState<View>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  // The attempt whose answer is shown.
  const [loaded, setLoaded] = useState(-1);
  const [copied, setCopied] = useState<string>();
  // The review of Cancel payment is open; `cancelNote` says that the cancellation was sent.
  const [reviewing, setReviewing] = useState(false);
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

  useEffect(() => {
    const session = getOpenPasskey();
    if (!session) return;
    const background = liveSeen.current !== live;
    liveSeen.current = live;
    // A new token, key ring or id re-runs this effect, which cancels the answer of the old one.
    let cancelled = false;
    // A reload of the shown transaction (after the review of Cancel payment closed) keeps the page until the answer.
    setView((current) =>
      current.status === 'found' && (current.row.txid === id || current.row.historyId === id)
        ? current
        : { status: 'loading' },
    );
    (async () => {
      const api = walletApiRef.current;
      const config = await api.getConfig();
      if (cancelled) return;
      const opaque = opaqueTxLinks(config);
      if (opaque && !isHistoryId(id)) {
        onUnknownRef.current();
        return;
      }
      if (config.families.bitcoin !== true || !session.keys) {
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
        if (!cancelled)
          setView((current) => (background && current.status === 'found' ? current : { status: 'error' }));
      })
      .finally(() => {
        if (!cancelled) setLoaded(attempt);
      });
    return () => {
      cancelled = true;
    };
  }, [token, keys, id, attempt, live]);

  // Moves focus to the page heading once the answer is in, so a screen reader starts on the new page.
  useEffect(() => {
    if (view.status !== 'loading') heading.current?.focus();
  }, [view.status]);

  // Cancel payment is offered only while wallet-api answers that the payment can be cancelled; the review opens on it.
  const payment = view.status === 'found' ? view.payment : undefined;
  const cancellable = payment !== undefined && offersCancel(payment);
  // Payment amount, fee and total, the recipients, and both transactions of a cancelled payment (passkey-tx-breakdown).
  const amounts = view.status === 'found' ? txAmounts(view.row, view.payment) : undefined;
  const recipients = view.status === 'found' ? txRecipients(view.row, view.payment) : [];
  const pair = view.status === 'found' ? cancelPair(view.payment, view.payments) : undefined;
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
  const title =
    view.status === 'found'
      ? t(view.sending && view.payment ? outgoingTitle(view.payment) : HISTORY_TITLES[view.row.direction])
      : view.status === 'missing'
        ? t(TX_NOT_FOUND)
        : t('Transaction');

  return (
    <main className="mx-auto w-full max-w-[560px] pb-10 text-left text-dfxBlue-800">
      <div className="flex items-center gap-2 pt-2">
        <button type="button" className={`${button} -ml-2 flex items-center gap-1`} onClick={onBack}>
          <span aria-hidden="true">←</span>
          {t('Back')}
        </button>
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
      {view.status === 'found' && (
        <TxFacts
          row={view.row}
          sending={view.sending}
          network={network}
          locale={locale}
          t={t}
          button={button}
          copied={copied}
          onCopy={(value) => void copyTxid(value)}
          amounts={amounts}
          recipients={recipients}
          onCopyAddress={(value) => void copyTxid(value, 'Address copied')}
        />
      )}
      {payment?.cancellation && (
        <p role="status" className="mt-4 rounded-[16px] bg-dfxGray-300 px-4 py-3" data-testid="passkey-cancellation">
          {t(CANCELLATION_TEXTS[payment.cancellation.state], { amount: formatBtc(payment.cancellation.refund) })}
        </p>
      )}
      {pair && (
        <CancelTxs
          pair={pair}
          // The note above already says how much came back once the payment is cancelled: the card does not repeat it.
          // Whether anything comes back at all is cancelPair's (no refund for confirmedFirst or failed).
          showRefund={payment?.cancellation?.state !== 'cancelled'}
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
        <button
          ref={cancelButton}
          type="button"
          className={`${button} mt-4 flex w-full items-center justify-center border border-dfxGray-500`}
          onClick={() => {
            setCancelNote(undefined);
            setReviewing(true);
          }}
        >
          {t(CANCEL_PAYMENT)}
        </button>
      )}
      {reviewing && cancelSend && payment && (
        <PasskeyCancelPayment
          // wallet-api names the payment to cancel by its txid (a request, not a URL of this browser).
          txid={payment.txid}
          send={cancelSend}
          t={t}
          onClose={() => {
            // wallet-api's answer is read again, so Cancel payment is offered only as it says now (for example not
            // after a submit without an answer that did queue the cancellation). Cancel payment may be pressed again
            // before the SDK's release of a kept cancellation is answered: a new prepare of wallet-api ends the older
            // unsubmitted one itself (wallet-api#134, "Cancel a payment").
            setReviewing(false);
            setRefocus(true);
            setAttempt((n) => n + 1);
          }}
          onSent={() => {
            setReviewing(false);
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
  sending,
  network,
  locale,
  t,
  button,
  copied,
  onCopy,
  amounts,
  recipients,
  onCopyAddress,
}: {
  row: PasskeyBitcoinHistoryRow;
  sending?: WalletBitcoinOutgoing['status'];
  network: Parameters<typeof bitcoinLabel>[0];
  locale: string;
  t: Translate;
  button: string;
  copied?: string;
  onCopy: (txid: string) => void;
  // Payment amount, network fee and total of a sent payment (txAmounts); without them the net amount and the fee.
  amounts?: TxAmounts;
  recipients: TxRecipient[];
  onCopyAddress: (address: string) => void;
}): JSX.Element {
  const explorer = bitcoinExplorerTxUrl(network, row.txid);
  const facts: Fact[] = [
    {
      label: t('Status'),
      value: sending ? t(OUTGOING_TITLES[sending]) : txStatus(row, t),
      pending: !row.confirmed && sending !== 'replaced',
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
    // A sent payment: what reached the recipient, the network fee and the total that left the wallet, each on its own.
    facts.push(
      { label: t('Amount'), value: formatBtc(amounts.amount) },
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
  facts.push({ label: t('Network'), value: t(bitcoinLabel(network)) });
  if (typeof row.height === 'number') facts.push({ label: t('Block height'), value: String(row.height) });

  return (
    <>
      <p
        className={`mt-4 text-3xl font-bold ${
          !row.confirmed && sending !== 'replaced'
            ? 'text-[#8A5A00]'
            : row.direction === 'incoming'
              ? 'text-dfxGreen-300'
              : ''
        }`}
      >
        {formatSignedBtc(row.netAmount)}
      </p>
      <dl className="mt-6 overflow-hidden rounded-[16px] bg-dfxGray-300">
        {facts.map((fact) => (
          <div
            key={fact.label}
            className="flex min-h-[52px] items-center justify-between gap-3 border-b border-white px-4 py-3"
          >
            <dt className="text-dfxGray-800">{fact.label}</dt>
            <dd className={`text-right font-semibold ${fact.pending ? 'text-[#8A5A00]' : ''}`}>{fact.value}</dd>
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
