import { Transaction, TransactionState, useTransaction } from '@dfx.swiss/react';
import { SpinnerSize, StyledLoadingSpinner } from '@dfx.swiss/react-components';
import { Dispatch, Fragment, SetStateAction, useEffect, useState, type JSX } from 'react';
import { ChangeRouteDialog } from 'src/components/compliance/change-route-dialog';
import { ChargebackModal } from 'src/components/compliance/chargeback-modal';
import { RecallDetailsModal } from 'src/components/compliance/recall-details-modal';
import { RecallModal } from 'src/components/compliance/recall-modal';
import { ConfirmDialog } from 'src/components/confirm-dialog';
import {
  BankDataInfo,
  BankTxInfo,
  BuyRouteInfo,
  CryptoInputInfo,
  FiatOutputInfo,
  RecallInfo,
  TransactionInfo,
  useCompliance,
  UserDataDetail,
} from 'src/hooks/compliance.hook';
import { TransactionDetails, useTransactionDetails } from 'src/hooks/compliance-transaction-details.hook';
import { TransactionReloadMarks, useTransactionReloadMarks } from 'src/hooks/transaction-reload-marks.hook';
import {
  getCurrentBuyRoute,
  getRouteChangeErrorMessage,
  getRouteChangeTargets,
  isRouteChangeAllowed,
  RouteChangeableTransaction,
} from 'src/util/buy-crypto-route-change.util';
import { boolBadge, DetailRow, formatDate, statusBadge, TransactionDetailRows } from 'src/util/compliance-helpers';
import { PdfLang } from 'src/util/pdf/support-pdf-common';

const ACTIONS_WITHDRAWN = 'Du darfst auf diesem Konto keine Transaktionen mehr bearbeiten.';

/** The messages of failed actions, each under the id of its own transaction. */
type TxErrors = ReadonlyMap<number, string>;

function withTxError(errors: TxErrors, txId: number, message: string): TxErrors {
  return new Map(errors).set(txId, message);
}

function withoutTxError(errors: TxErrors, txId: number): TxErrors {
  const next = new Map(errors);
  next.delete(txId);
  return next;
}

interface TransactionsTableProps {
  transactions: TransactionInfo[];
  bankTxs: BankTxInfo[];
  cryptoInputs: CryptoInputInfo[];
  bankDatas: BankDataInfo[];
  buyRoutes?: BuyRouteInfo[];
  userData: UserDataDetail;
  userDataId: number;
  expandedBankTxId?: number;
  expandedCryptoInputId?: number;
  expandedBankDataId?: number;
  expandedFiatOutputId?: number;
  expandedTxUid?: string;
  /** The API permits transaction actions. There is no default: without the permission the table offers none. */
  canPerformActions: boolean;
  onExpandBankTx: (id: number | undefined) => void;
  onExpandCryptoInput: (id: number | undefined) => void;
  onExpandBankData: (id: number | undefined) => void;
  onExpandFiatOutput: (id: number | undefined) => void;
  onExpandTxUid: (uid: string | undefined) => void;
  /**
   * Reloads the list; a returned promise settles once the newest list load is shown (true) or failed (false). Without a
   * result the list counts as shown.
   */
  onStatusChanged?: () => void | Promise<boolean | void>;
  /** The reload marks of the rows, kept by the screen so that they survive a switch to another tab. */
  reloadMarks?: TransactionReloadMarks;
  /** The loaded details of the rows, kept by the screen like `expandedTxUid`, so that an expanded row keeps them. */
  details?: TransactionDetails;
}

export function TransactionsTable({
  transactions,
  bankTxs,
  cryptoInputs,
  bankDatas,
  buyRoutes,
  userData,
  userDataId,
  expandedBankTxId,
  expandedCryptoInputId,
  expandedBankDataId,
  expandedFiatOutputId,
  expandedTxUid,
  canPerformActions,
  onExpandBankTx,
  onExpandCryptoInput,
  onExpandBankData,
  onExpandFiatOutput,
  onExpandTxUid,
  onStatusChanged,
  reloadMarks,
  details,
}: TransactionsTableProps): JSX.Element {
  const { getTransactionByUid } = useTransaction();
  const { downloadTransactionPdf, stopTransaction, resumeTransaction, changeBuyCryptoRoute } = useCompliance();
  // Without the screen the table keeps the details itself.
  const ownDetails = useTransactionDetails(userDataId);
  const {
    txDetailCache,
    setTxDetailCache,
    txDetailLoading,
    setTxDetailLoading,
    txDetailErrors,
    setTxDetailErrors,
    newestLoadsRef,
  } = details ?? ownDetails;
  const [isPdfDownloading, setIsPdfDownloading] = useState(false);
  const [pdfError, setPdfError] = useState<string>();
  const [stoppingTxId, setStoppingTxId] = useState<number>();
  const [stopConfirmTxId, setStopConfirmTxId] = useState<number>();
  const [stopErrors, setStopErrors] = useState<TxErrors>(new Map());
  const [resumingTxId, setResumingTxId] = useState<number>();
  const [resumeConfirmTxId, setResumeConfirmTxId] = useState<number>();
  const [resumeErrors, setResumeErrors] = useState<TxErrors>(new Map());
  const [chargebackTxId, setChargebackTxId] = useState<number>();
  const [recallBankTxId, setRecallBankTxId] = useState<number>();
  const [viewingRecall, setViewingRecall] = useState<RecallInfo>();
  const [routeChangeTxId, setRouteChangeTxId] = useState<number>();
  // The rows that wait for a reload or whose list reload failed (stopping a second row must not release the first).
  // The screen keeps them, so that they survive a switch to another tab; without the screen the table keeps its own.
  const ownReloadMarks = useTransactionReloadMarks(transactions);
  const {
    stopsInFlight,
    setStopsInFlight,
    resumesInFlight,
    setResumesInFlight,
    refundsInFlight,
    setRefundsInFlight,
    routeChangesInFlight,
    setRouteChangesInFlight,
    staleTxIds,
    setStaleTxIds,
  } = reloadMarks ?? ownReloadMarks;
  const [changingRouteTxId, setChangingRouteTxId] = useState<number>();
  const [routeChangeErrors, setRouteChangeErrors] = useState<TxErrors>(new Map());

  function setTxDetailError(uid: string, message: string): void {
    setTxDetailErrors((prev) => new Map(prev).set(uid, message));
  }

  function clearTxDetailError(uid: string): void {
    setTxDetailErrors((prev) => {
      const next = new Map(prev);
      next.delete(uid);
      return next;
    });
  }

  // The first load of a row and every reload after an action: only the newest request of a transaction is shown, and it
  // ends the spinner of its row.
  async function loadTxDetail(uid: string, failureMessage: string): Promise<void> {
    const load = Symbol(uid);
    newestLoadsRef.current.set(uid, load);
    const isNewest = (): boolean => newestLoadsRef.current.get(uid) === load;
    try {
      const loadedDetail = await getTransactionByUid(uid);
      if (!isNewest()) return;
      setTxDetailCache((prev) => new Map(prev).set(uid, loadedDetail));
      clearTxDetailError(uid);
    } catch (e) {
      if (!isNewest()) return;
      setTxDetailCache((prev) => {
        const next = new Map(prev);
        next.delete(uid);
        return next;
      });
      setTxDetailError(uid, e instanceof Error ? e.message : failureMessage);
    }
    newestLoadsRef.current.delete(uid);
    setTxDetailLoading((current) => (current === uid ? undefined : current));
  }

  // On the return from another tab the kept details may be old. The expanded row shows them until its reload answers,
  // and a load that still runs, such as the reload after an action, is not doubled. Any other row loads again when opened:
  // its details and the answers of its running loads are dropped.
  useEffect(() => {
    setTxDetailCache((prev) => new Map(Array.from(prev).filter(([uid]) => uid === expandedTxUid)));
    Array.from(newestLoadsRef.current.keys())
      .filter((uid) => uid !== expandedTxUid)
      .forEach((uid) => newestLoadsRef.current.delete(uid));
    if (expandedTxUid && txDetailCache.has(expandedTxUid) && !newestLoadsRef.current.has(expandedTxUid)) {
      void loadTxDetail(expandedTxUid, 'Failed to refresh transaction details');
    }
  }, []);

  // After a stop, resume, refund or route change, also a refused one: the API may know a newer status than this screen.
  // Settles once both the list and the detail have reloaded. A row whose list reload failed is marked stale as soon as
  // that list reload settles, so a newer list shown afterwards clears the mark, whenever the detail reload ends.
  async function reloadAfterStatusCall(tx?: TransactionInfo): Promise<void> {
    const list = Promise.resolve(onStatusChanged?.()).then((listShown) => {
      if (tx && listShown === false) setStaleTxIds((prev) => new Set(prev).add(tx.id));
    });
    await Promise.all([list, tx && loadTxDetail(tx.uid, 'Failed to refresh transaction details')]);
  }

  // An action ends only what belongs to its own transaction: meanwhile the dialog of another one may be open.
  function openStop(txId: number): void {
    setStopErrors((prev) => withoutTxError(prev, txId));
    setStopConfirmTxId(txId);
  }

  function openResume(txId: number): void {
    setResumeErrors((prev) => withoutTxError(prev, txId));
    setResumeConfirmTxId(txId);
  }

  async function confirmStop(txId: number): Promise<void> {
    const tx = transactions.find((t) => t.id === txId);
    setStoppingTxId(txId);
    setStopsInFlight((prev) => new Set(prev).add(txId));
    setStopErrors((prev) => withoutTxError(prev, txId));
    try {
      try {
        await stopTransaction(txId);
      } catch (e) {
        const message = e instanceof Error ? e.message : 'Stop failed';
        setStopErrors((prev) => withTxError(prev, txId, message));
        await reloadAfterStatusCall(tx);
        return;
      }

      setStopConfirmTxId((current) => (current === txId ? undefined : current));
      await reloadAfterStatusCall(tx);
    } finally {
      setStoppingTxId((current) => (current === txId ? undefined : current));
      setStopsInFlight((prev) => {
        const next = new Set(prev);
        next.delete(txId);
        return next;
      });
    }
  }

  // The row is marked like that of a stop, so it offers no second resume after a switch to another tab and back.
  function confirmResume(txId: number): Promise<void> {
    return markWhile(txId, setResumesInFlight, () => resume(txId));
  }

  async function resume(txId: number): Promise<void> {
    const tx = transactions.find((t) => t.id === txId);
    setResumingTxId(txId);
    setResumeErrors((prev) => withoutTxError(prev, txId));
    try {
      try {
        await resumeTransaction(txId);
      } catch (e) {
        const message = e instanceof Error ? e.message : 'Resume failed';
        setResumeErrors((prev) => withTxError(prev, txId, message));
        await reloadAfterStatusCall(tx);
        return;
      }

      setResumeConfirmTxId((current) => (current === txId ? undefined : current));
      await reloadAfterStatusCall(tx);
    } finally {
      setResumingTxId((current) => (current === txId ? undefined : current));
    }
  }

  // Marks the row in the given set while the given work runs.
  async function markWhile(
    txId: number,
    setInFlight: Dispatch<SetStateAction<ReadonlySet<number>>>,
    work: () => Promise<void>,
  ): Promise<void> {
    setInFlight((prev) => new Set(prev).add(txId));
    try {
      await work();
    } finally {
      setInFlight((prev) => {
        const next = new Set(prev);
        next.delete(txId);
        return next;
      });
    }
  }

  // The API decides whether the route may change (buyCryptoRouteChangeAllowed of the list). While a stop, a refund or a
  // route change of this row runs or its reloads are pending, the list does not know it yet: the screen waits for the
  // reload, and after a failed list reload for a later one. The open dialog follows the same decision (its own running
  // change aside, which locks it), so a change that is no longer offered cannot be confirmed.
  function isRouteChangeOffered(tx: TransactionInfo): tx is RouteChangeableTransaction {
    return (
      canPerformActions &&
      !stopsInFlight.has(tx.id) &&
      !refundsInFlight.has(tx.id) &&
      !routeChangesInFlight.has(tx.id) &&
      !staleTxIds.has(tx.id) &&
      isRouteChangeAllowed(tx)
    );
  }

  async function handleRefunded(tx: TransactionInfo | undefined): Promise<void> {
    setChargebackTxId(undefined);
    if (!tx) {
      onStatusChanged?.();
      return;
    }

    await markWhile(tx.id, setRefundsInFlight, () => reloadAfterStatusCall(tx));
  }

  function openRouteChange(tx: RouteChangeableTransaction): void {
    setRouteChangeErrors((prev) => withoutTxError(prev, tx.id));
    setRouteChangeTxId(tx.id);
  }

  // The row is marked before the change is sent, so it offers no second change after a switch to another tab and back
  // while the first one still runs.
  function confirmRouteChange(tx: RouteChangeableTransaction, buyId: number): Promise<void> {
    return markWhile(tx.id, setRouteChangesInFlight, () => changeRoute(tx, buyId));
  }

  async function changeRoute(tx: RouteChangeableTransaction, buyId: number): Promise<void> {
    // The transaction may leave the list while its change runs, which closes its dialog, and another one's dialog may
    // open: this change ends only its own state.
    const endChange = (): void => setChangingRouteTxId((current) => (current === tx.id ? undefined : current));
    setChangingRouteTxId(tx.id);
    setRouteChangeErrors((prev) => withoutTxError(prev, tx.id));
    try {
      await changeBuyCryptoRoute(tx.buyCryptoId, buyId);
    } catch (e) {
      // A refused change keeps the dialog, locked until both the list and the detail have reloaded: the API may know
      // a newer status than this screen, for example a stop or a payout that started meanwhile. Only then the dialog
      // shows the API's message and offers the change again, if the reloaded list still allows it.
      await reloadAfterStatusCall(tx);
      setRouteChangeErrors((prev) => withTxError(prev, tx.id, getRouteChangeErrorMessage(e)));
      endChange();
      return;
    }

    // The change is over. Until the list and the detail have reloaded they still show the old route, so the row offers
    // no new change before then.
    setRouteChangeTxId((current) => (current === tx.id ? undefined : current));
    endChange();
    await reloadAfterStatusCall(tx);
  }

  async function handleDownloadPdf(): Promise<void> {
    setIsPdfDownloading(true);
    setPdfError(undefined);
    try {
      await downloadTransactionPdf(userDataId);
    } catch (e) {
      setPdfError(e instanceof Error ? e.message : 'PDF download failed');
    } finally {
      setIsPdfDownloading(false);
    }
  }

  async function handleTxPdf(tx: TransactionInfo, ramp: 'onramp' | 'offramp', lang: PdfLang): Promise<void> {
    const bankTx = bankTxs?.find((b) => b.transactionId === tx.id);
    const cryptoInput = cryptoInputs?.find((c) => c.transactionId === tx.id);
    const { generateTransactionPdf } = await import('src/util/pdf/support-tx-pdf');
    generateTransactionPdf({
      transaction: tx,
      bankTx,
      cryptoInput,
      userData,
      ramp,
      lang,
    });
  }

  async function handleAccountInfoPdf(tx: TransactionInfo, lang: PdfLang): Promise<void> {
    const bankTx = bankTxs?.find((b) => b.transactionId === tx.id);
    const bankData = tx.bankDataId != null ? bankDatas?.find((b) => b.id === tx.bankDataId) : undefined;
    const { generateAccountInfoPdf } = await import('src/util/pdf/support-account-pdf');
    generateAccountInfoPdf({
      userData,
      transaction: tx,
      bankTx,
      bankData,
      lang,
    });
  }

  function handleUidClick(uid: string): void {
    if (expandedTxUid === uid) {
      onExpandTxUid(undefined);
      return;
    }

    onExpandTxUid(uid);
    clearTxDetailError(uid);

    if (txDetailCache.has(uid)) return;

    setTxDetailLoading(uid);
    void loadTxDetail(uid, 'Failed to load transaction details');
  }
  const bankTxByTxId = new Map(
    bankTxs
      ?.filter((b): b is BankTxInfo & { transactionId: number } => b.transactionId != null)
      .map((b) => [b.transactionId, b]),
  );
  const cryptoInputByTxId = new Map(
    cryptoInputs
      ?.filter((c): c is CryptoInputInfo & { transactionId: number } => c.transactionId != null)
      .map((c) => [c.transactionId, c]),
  );
  const bankDataById = new Map(bankDatas?.map((b) => [b.id, b]));
  const chargebackTx = transactions.find((t) => t.id === chargebackTxId);
  // The dialog shows the transaction as the list has it now, not as it was when the dialog opened.
  const routeChangeTx = transactions.find(
    (t): t is RouteChangeableTransaction => t.id === routeChangeTxId && t.buyCryptoId != null,
  );
  const isRouteChangeTxGone = routeChangeTxId != null && !routeChangeTx;

  // A dialog whose transaction left the list is closed for good: it does not come back with the transaction.
  useEffect(() => {
    if (isRouteChangeTxGone) setRouteChangeTxId(undefined);
  }, [isRouteChangeTxGone]);

  const isChangingOpenRoute = routeChangeTx != null && changingRouteTxId === routeChangeTx.id;

  // An open Stop or Resume dialog loses its Confirm once a reload withdraws the permission. It says so also below the
  // API's message of a refused action, whose reload may be the one that withdraws it.
  function actionNotices(error: string | undefined): JSX.Element | undefined {
    if (!error && canPerformActions) return undefined;
    return (
      <>
        {error && <p className="text-xs text-primary-red">{error}</p>}
        {!canPerformActions && <p className={`text-xs text-primary-red ${error ? 'mt-2' : ''}`}>{ACTIONS_WITHDRAWN}</p>}
      </>
    );
  }

  return (
    <div>
      <div className="flex justify-end mb-1">
        {transactions.length > 0 && (
          <button
            className="text-xs text-dfxBlue-300 underline hover:text-dfxBlue-800 disabled:opacity-50 disabled:no-underline"
            onClick={handleDownloadPdf}
            disabled={isPdfDownloading}
          >
            {isPdfDownloading ? 'Downloading...' : 'PDF'}
          </button>
        )}
      </div>
      {pdfError && <p className="text-xs text-primary-red mb-1">{pdfError}</p>}
      <table className="w-full border-collapse">
        <thead className="sticky top-0 bg-dfxGray-300">
          <tr>
            <th className="px-3 py-2 text-center text-sm font-semibold text-dfxBlue-800">ID</th>
            <th className="px-3 py-2 text-center text-sm font-semibold text-dfxBlue-800">UID</th>
            <th className="px-3 py-2 text-left text-sm font-semibold text-dfxBlue-800">Type</th>
            <th className="px-3 py-2 text-left text-sm font-semibold text-dfxBlue-800">Source</th>
            <th className="px-3 py-2 text-right text-sm font-semibold text-dfxBlue-800">Input</th>
            <th className="px-3 py-2 text-right text-sm font-semibold text-dfxBlue-800">Amount (CHF)</th>
            <th className="px-3 py-2 text-right text-sm font-semibold text-dfxBlue-800">Amount (EUR)</th>
            <th className="px-3 py-2 text-right text-sm font-semibold text-dfxBlue-800">Output</th>
            <th className="px-3 py-2 text-center text-sm font-semibold text-dfxBlue-800">AML Check</th>
            <th className="px-3 py-2 text-center text-sm font-semibold text-dfxBlue-800">Chargeback</th>
            <th className="px-3 py-2 text-center text-sm font-semibold text-dfxBlue-800">Bank TX</th>
            <th className="px-3 py-2 text-center text-sm font-semibold text-dfxBlue-800">Bank Data</th>
            <th className="px-3 py-2 text-center text-sm font-semibold text-dfxBlue-800">Crypto In</th>
            <th className="px-3 py-2 text-center text-sm font-semibold text-dfxBlue-800">Fiat Out</th>
            <th className="px-3 py-2 text-center text-sm font-semibold text-dfxBlue-800">Created</th>
            <th className="px-3 py-2 text-center text-sm font-semibold text-dfxBlue-800">Completed</th>
          </tr>
        </thead>
        <tbody>
          {transactions.length > 0 ? (
            transactions.map((tx) => {
              const bankTx = bankTxByTxId.get(tx.id);
              const cryptoInput = cryptoInputByTxId.get(tx.id);
              const bankData = tx.bankDataId != null ? bankDataById.get(tx.bankDataId) : undefined;
              const fiatOutput: FiatOutputInfo | undefined = tx.fiatOutput;
              const isBankTxExpanded = expandedBankTxId === bankTx?.id;
              const isCryptoExpanded = expandedCryptoInputId === cryptoInput?.id;
              const isBankDataExpanded = expandedBankDataId === bankData?.id;
              const isFiatOutputExpanded = expandedFiatOutputId === fiatOutput?.id;
              const detailError = txDetailErrors.get(tx.uid);

              return (
                <Fragment key={tx.id}>
                  <tr className="border-b border-dfxGray-300 transition-colors hover:bg-dfxGray-300">
                    <td className="px-3 py-2 text-sm text-dfxBlue-800">{tx.id}</td>
                    <td
                      className="px-3 py-2 text-sm text-dfxBlue-800 font-mono text-xs cursor-pointer text-dfxBlue-300 underline hover:text-dfxBlue-800"
                      onClick={() => handleUidClick(tx.uid)}
                    >
                      {tx.uid}
                    </td>
                    <td className="px-3 py-2 text-sm text-dfxBlue-800 text-left">{tx.type || '-'}</td>
                    <td className="px-3 py-2 text-sm text-dfxBlue-800 text-left">{tx.sourceType}</td>
                    <td className="px-3 py-2 text-sm text-dfxBlue-800 text-right">
                      {tx.inputAmount != null ? `${tx.inputAmount.toFixed(2)} ${tx.inputAsset ?? ''}` : '-'}
                    </td>
                    <td className="px-3 py-2 text-sm text-dfxBlue-800 text-right">
                      {tx.amountInChf?.toFixed(2) || '-'}
                    </td>
                    <td className="px-3 py-2 text-sm text-dfxBlue-800 text-right">
                      {tx.amountInEur?.toFixed(2) || '-'}
                    </td>
                    <td className="px-3 py-2 text-sm text-dfxBlue-800 text-right">
                      {tx.outputAmount != null && tx.outputAsset
                        ? `${tx.outputAmount} ${tx.outputAsset}`
                        : (tx.outputAsset ?? '-')}
                    </td>
                    <td className="px-3 py-2 text-sm text-dfxBlue-800">
                      {tx.amlCheck ? statusBadge(tx.amlCheck) : '-'}
                    </td>
                    <td className="px-3 py-2 text-sm text-dfxBlue-800 text-center">
                      {tx.chargebackDate ? (
                        <span className="text-primary-red">
                          {formatDate(tx.chargebackDate)}
                          {tx.amlReason && (
                            <>
                              <br />
                              <span className="text-xs">{tx.amlReason}</span>
                            </>
                          )}
                        </span>
                      ) : (
                        '-'
                      )}
                    </td>
                    <td className="px-3 py-2 text-sm text-dfxBlue-800 text-center">
                      {bankTx ? (
                        <button
                          className="text-dfxBlue-300 underline hover:text-dfxBlue-800"
                          onClick={() => onExpandBankTx(isBankTxExpanded ? undefined : bankTx.id)}
                        >
                          {bankTx.id}
                        </button>
                      ) : (
                        '-'
                      )}
                    </td>
                    <td className="px-3 py-2 text-sm text-dfxBlue-800 text-center">
                      {bankData ? (
                        <button
                          className="text-dfxBlue-300 underline hover:text-dfxBlue-800"
                          onClick={() => onExpandBankData(isBankDataExpanded ? undefined : bankData.id)}
                        >
                          {bankData.id}
                        </button>
                      ) : (
                        (tx.bankDataId ?? '-')
                      )}
                    </td>
                    <td className="px-3 py-2 text-sm text-dfxBlue-800 text-center">
                      {cryptoInput ? (
                        <button
                          className="text-dfxBlue-300 underline hover:text-dfxBlue-800"
                          onClick={() => onExpandCryptoInput(isCryptoExpanded ? undefined : cryptoInput.id)}
                        >
                          {cryptoInput.id}
                        </button>
                      ) : (
                        '-'
                      )}
                    </td>
                    <td className="px-3 py-2 text-sm text-dfxBlue-800 text-center">
                      {fiatOutput ? (
                        <button
                          className="text-dfxBlue-300 underline hover:text-dfxBlue-800"
                          onClick={() => onExpandFiatOutput(isFiatOutputExpanded ? undefined : fiatOutput.id)}
                        >
                          {fiatOutput.id}
                        </button>
                      ) : (
                        '-'
                      )}
                    </td>
                    <td className="px-3 py-2 text-sm text-dfxBlue-800">{formatDate(tx.created)}</td>
                    <td className="px-3 py-2 text-sm text-dfxBlue-800 text-center">
                      {tx.isCompleted ? (
                        <span className="text-dfxGreen-100">Yes</span>
                      ) : (
                        <span className="text-dfxYellow-500">No</span>
                      )}
                    </td>
                  </tr>

                  {isBankTxExpanded && bankTx && (
                    <tr key={`bankTx-${bankTx.id}`} className="bg-dfxGray-300/50">
                      <td colSpan={16} className="px-6 py-3">
                        <table className="text-sm text-dfxBlue-800 text-left">
                          <tbody>
                            <DetailRow label="Account Service Ref" value={bankTx.accountServiceRef} />
                            <DetailRow label="Name" value={bankTx.name} />
                            <DetailRow label="IBAN" value={bankTx.iban} mono />
                            <DetailRow label="Remittance Info" value={bankTx.remittanceInfo} />
                          </tbody>
                        </table>
                      </td>
                    </tr>
                  )}

                  {isBankDataExpanded && bankData && (
                    <tr key={`bankData-${bankData.id}`} className="bg-dfxGray-300/50">
                      <td colSpan={16} className="px-6 py-3">
                        <table className="text-sm text-dfxBlue-800 text-left">
                          <tbody>
                            <DetailRow label="IBAN" value={bankData.iban} mono />
                            <DetailRow label="Name" value={bankData.name} />
                            <DetailRow label="Type" value={bankData.type} />
                            {bankData.status && (
                              <tr>
                                <td className="pr-3 py-0.5 font-medium whitespace-nowrap">Status:</td>
                                <td className="py-0.5">{statusBadge(bankData.status)}</td>
                              </tr>
                            )}
                            <tr>
                              <td className="pr-3 py-0.5 font-medium whitespace-nowrap">Approved:</td>
                              <td className="py-0.5">{boolBadge(bankData.approved)}</td>
                            </tr>
                            {bankData.manualApproved != null && (
                              <tr>
                                <td className="pr-3 py-0.5 font-medium whitespace-nowrap">Manual Approved:</td>
                                <td className="py-0.5">{boolBadge(bankData.manualApproved)}</td>
                              </tr>
                            )}
                            <tr>
                              <td className="pr-3 py-0.5 font-medium whitespace-nowrap">Active:</td>
                              <td className="py-0.5">{boolBadge(bankData.active)}</td>
                            </tr>
                            <DetailRow label="Comment" value={bankData.comment} />
                            <DetailRow label="Created" value={formatDate(bankData.created)} />
                          </tbody>
                        </table>
                      </td>
                    </tr>
                  )}

                  {isCryptoExpanded && cryptoInput && (
                    <tr key={`ci-${cryptoInput.id}`} className="bg-dfxGray-300/50">
                      <td colSpan={16} className="px-6 py-3">
                        <table className="text-sm text-dfxBlue-800 text-left">
                          <tbody>
                            <DetailRow
                              label="TX ID"
                              value={cryptoInput.inTxId}
                              url={cryptoInput.inTxExplorerUrl}
                              mono
                            />
                            <DetailRow
                              label="Asset"
                              value={
                                cryptoInput.assetName
                                  ? `${cryptoInput.assetName} (${cryptoInput.blockchain})`
                                  : cryptoInput.blockchain
                              }
                            />
                            <DetailRow label="Amount" value={cryptoInput.amount} />
                            <DetailRow label="Status" value={cryptoInput.status} />
                            <DetailRow label="Sender" value={cryptoInput.senderAddresses} mono />
                            <DetailRow
                              label="Return TX"
                              value={cryptoInput.returnTxId}
                              url={cryptoInput.returnTxExplorerUrl}
                              mono
                            />
                            <DetailRow label="Purpose" value={cryptoInput.purpose} />
                          </tbody>
                        </table>
                      </td>
                    </tr>
                  )}

                  {isFiatOutputExpanded && fiatOutput && (
                    <tr key={`fo-${fiatOutput.id}`} className="bg-dfxGray-300/50">
                      <td colSpan={16} className="px-6 py-3">
                        <table className="text-sm text-dfxBlue-800 text-left">
                          <tbody>
                            <DetailRow label="Type" value={fiatOutput.type} />
                            <DetailRow
                              label="Amount (buyFiat possibly batched)"
                              value={
                                fiatOutput.amount != null
                                  ? `${fiatOutput.amount} ${fiatOutput.currency ?? ''}`
                                  : undefined
                              }
                            />
                            <DetailRow
                              label="Valuta Date"
                              value={fiatOutput.valutaDate ? formatDate(fiatOutput.valutaDate) : undefined}
                            />
                            <DetailRow label="Name" value={fiatOutput.name} />
                            <DetailRow
                              label="Address"
                              value={
                                [fiatOutput.address, fiatOutput.houseNumber].filter(Boolean).join(' ') || undefined
                              }
                            />
                            <DetailRow
                              label="ZIP / City"
                              value={[fiatOutput.zip, fiatOutput.city].filter(Boolean).join(' ') || undefined}
                            />
                            <DetailRow label="Country" value={fiatOutput.country} />
                            <DetailRow label="IBAN" value={fiatOutput.iban} mono />
                            <DetailRow label="BIC" value={fiatOutput.bic} mono />
                            <DetailRow label="Bank ID" value={fiatOutput.bank?.id} />
                            <DetailRow label="Bank Name" value={fiatOutput.bank?.name} />
                            <DetailRow label="Bank IBAN" value={fiatOutput.bank?.iban} mono />
                            <DetailRow label="Bank Tx ID" value={fiatOutput.bankTxId} />
                            <DetailRow label="Origin Entity ID" value={fiatOutput.originEntityId} />
                            <DetailRow
                              label="Ready Date"
                              value={fiatOutput.isReadyDate ? formatDate(fiatOutput.isReadyDate) : undefined}
                            />
                            <DetailRow
                              label="Transmitted Date"
                              value={
                                fiatOutput.isTransmittedDate ? formatDate(fiatOutput.isTransmittedDate) : undefined
                              }
                            />
                            <DetailRow
                              label="Confirmed Date"
                              value={fiatOutput.isConfirmedDate ? formatDate(fiatOutput.isConfirmedDate) : undefined}
                            />
                            <DetailRow
                              label="Approved Date"
                              value={fiatOutput.isApprovedDate ? formatDate(fiatOutput.isApprovedDate) : undefined}
                            />
                            <DetailRow
                              label="Output Date"
                              value={fiatOutput.outputDate ? formatDate(fiatOutput.outputDate) : undefined}
                            />
                            <DetailRow
                              label="Completed"
                              value={fiatOutput.isComplete != null ? String(fiatOutput.isComplete) : undefined}
                            />
                          </tbody>
                        </table>
                      </td>
                    </tr>
                  )}

                  {expandedTxUid === tx.uid && (
                    <tr key={`txDetail-${tx.uid}`} className="bg-dfxGray-300/50">
                      <td colSpan={16} className="px-6 py-3">
                        {txDetailLoading === tx.uid ? (
                          <StyledLoadingSpinner size={SpinnerSize.SM} />
                        ) : txDetailCache.has(tx.uid) ? (
                          (() => {
                            const detail = txDetailCache.get(tx.uid) as Transaction;
                            const isStopped = (detail.state as string) === 'Stopped';
                            return (
                              <>
                                <TransactionDetailRows
                                  tx={detail}
                                  amlCheck={tx.amlCheck}
                                  amlReason={tx.amlReason}
                                  comment={tx.comment}
                                  chargebackAllowedDate={tx.chargebackAllowedDate}
                                  chargebackAllowedDateUser={tx.chargebackAllowedDateUser}
                                  amlHolds={tx.amlHolds}
                                  scorechainLink={{
                                    userDataId,
                                    buyCryptoId: tx.buyCryptoId,
                                    buyFiatId: tx.buyFiatId,
                                  }}
                                />
                                {(() => {
                                  const canStop = tx.type === 'BuyCrypto' && !tx.isCompleted;
                                  const canResume = tx.type === 'BuyCrypto' && !tx.isCompleted && isStopped;
                                  const canChargeback =
                                    [
                                      TransactionState.FAILED,
                                      TransactionState.CHECK_PENDING,
                                      TransactionState.KYC_REQUIRED,
                                      TransactionState.LIMIT_EXCEEDED,
                                      TransactionState.UNASSIGNED,
                                    ].includes(detail.state) && !detail.chargebackAmount;
                                  const existingRecall = bankTx?.recall;
                                  const canRecall = bankTx != null && !existingRecall;
                                  const showStop = canStop && canPerformActions;
                                  const showResume = canResume && canPerformActions;
                                  const showChargeback = canChargeback && canPerformActions;
                                  const showRecall = canRecall && canPerformActions;
                                  const routeChangeableTx = isRouteChangeOffered(tx) ? tx : undefined;
                                  const ramp: 'onramp' | 'offramp' | undefined =
                                    tx.type === 'BuyCrypto' ? 'onramp' : tx.type === 'BuyFiat' ? 'offramp' : undefined;
                                  const showRampPdf = ramp != null;
                                  if (
                                    !showStop &&
                                    !showResume &&
                                    !routeChangeableTx &&
                                    !showChargeback &&
                                    !showRecall &&
                                    !existingRecall &&
                                    !showRampPdf
                                  )
                                    return null;
                                  return (
                                    <div className="mt-3 pt-3 border-t border-dfxGray-400/50 flex gap-2 flex-wrap">
                                      {showRampPdf && (
                                        <>
                                          <button
                                            className="px-3 py-1 text-xs text-dfxBlue-800 bg-dfxGray-300 hover:bg-dfxGray-400/80 rounded transition-colors"
                                            onClick={() => handleTxPdf(tx, ramp, 'de')}
                                          >
                                            Transaction PDF (DE)
                                          </button>
                                          <button
                                            className="px-3 py-1 text-xs text-dfxBlue-800 bg-dfxGray-300 hover:bg-dfxGray-400/80 rounded transition-colors"
                                            onClick={() => handleTxPdf(tx, ramp, 'en')}
                                          >
                                            Transaction PDF (EN)
                                          </button>
                                          <button
                                            className="px-3 py-1 text-xs text-dfxBlue-800 bg-dfxGray-300 hover:bg-dfxGray-400/80 rounded transition-colors"
                                            onClick={() => handleAccountInfoPdf(tx, 'de')}
                                          >
                                            Account PDF (DE)
                                          </button>
                                          <button
                                            className="px-3 py-1 text-xs text-dfxBlue-800 bg-dfxGray-300 hover:bg-dfxGray-400/80 rounded transition-colors"
                                            onClick={() => handleAccountInfoPdf(tx, 'en')}
                                          >
                                            Account PDF (EN)
                                          </button>
                                        </>
                                      )}
                                      {showStop && (
                                        <button
                                          className="px-3 py-1 text-xs text-white bg-dfxRed-100 hover:bg-dfxRed-100/80 rounded transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                                          onClick={() => openStop(tx.id)}
                                          disabled={stoppingTxId === tx.id || stopsInFlight.has(tx.id) || isStopped}
                                        >
                                          {stoppingTxId === tx.id ? 'Stopping...' : isStopped ? 'Stopped' : 'Stop'}
                                        </button>
                                      )}
                                      {showResume && (
                                        <button
                                          className="px-3 py-1 text-xs text-white bg-dfxBlue-800 hover:bg-dfxBlue-800/80 rounded transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                                          onClick={() => openResume(tx.id)}
                                          disabled={resumesInFlight.has(tx.id)}
                                        >
                                          {resumingTxId === tx.id ? 'Resuming...' : 'Resume'}
                                        </button>
                                      )}
                                      {routeChangeableTx && (
                                        <button
                                          className="px-3 py-1 text-xs text-white bg-dfxBlue-800 hover:bg-dfxBlue-800/80 rounded transition-colors"
                                          onClick={() => openRouteChange(routeChangeableTx)}
                                        >
                                          Change route
                                        </button>
                                      )}
                                      {showChargeback && (
                                        <button
                                          className="px-3 py-1 text-xs text-white bg-dfxRed-100 hover:bg-dfxRed-100/80 rounded transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                                          onClick={() => setChargebackTxId(tx.id)}
                                          disabled={refundsInFlight.has(tx.id)}
                                        >
                                          Chargeback
                                        </button>
                                      )}
                                      {showRecall && (
                                        <button
                                          className="px-3 py-1 text-xs text-white bg-dfxRed-100 hover:bg-dfxRed-100/80 rounded transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                                          onClick={() => setRecallBankTxId(bankTx.id)}
                                        >
                                          Recall
                                        </button>
                                      )}
                                      {existingRecall && (
                                        <button
                                          className="px-3 py-1 text-xs text-dfxBlue-800 bg-dfxGray-300 hover:bg-dfxGray-400/80 rounded transition-colors"
                                          onClick={() => setViewingRecall(existingRecall)}
                                        >
                                          Recall #{existingRecall.id}
                                        </button>
                                      )}
                                    </div>
                                  );
                                })()}
                              </>
                            );
                          })()
                        ) : detailError != null ? (
                          <p className="text-primary-red text-sm">{detailError}</p>
                        ) : null}
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })
          ) : (
            <tr>
              <td colSpan={16} className="px-3 py-4 text-center text-dfxGray-700">
                No transactions
              </td>
            </tr>
          )}
        </tbody>
      </table>
      {stopConfirmTxId != null && (
        <ConfirmDialog
          isOpen
          title="Transaktion stoppen"
          message="Möchtest du diese Transaktion wirklich stoppen? Nach dem Stopp muss sie manuell weiterbearbeitet werden."
          confirmLabel="Stop"
          destructive
          isLoading={stoppingTxId === stopConfirmTxId}
          confirmDisabled={!canPerformActions}
          onConfirm={() => confirmStop(stopConfirmTxId)}
          onCancel={() => setStopConfirmTxId(undefined)}
        >
          {actionNotices(stopErrors.get(stopConfirmTxId))}
        </ConfirmDialog>
      )}
      {resumeConfirmTxId != null && (
        <ConfirmDialog
          isOpen
          title="Transaktion fortsetzen"
          message="Möchtest du diese Transaktion wirklich fortsetzen? Sie geht zurück in die automatische Verarbeitung."
          confirmLabel="Resume"
          isLoading={resumingTxId === resumeConfirmTxId}
          confirmDisabled={!canPerformActions}
          onConfirm={() => confirmResume(resumeConfirmTxId)}
          onCancel={() => setResumeConfirmTxId(undefined)}
        >
          {actionNotices(resumeErrors.get(resumeConfirmTxId))}
        </ConfirmDialog>
      )}
      {routeChangeTx && (
        <ChangeRouteDialog
          buyCryptoId={routeChangeTx.buyCryptoId}
          currentRoute={getCurrentBuyRoute(routeChangeTx, buyRoutes)}
          routes={getRouteChangeTargets(routeChangeTx, buyRoutes)}
          resetsMail={routeChangeTx.buyCryptoRouteChangeResetsMail === true}
          isLoading={isChangingOpenRoute}
          isOffered={isChangingOpenRoute || isRouteChangeOffered(routeChangeTx)}
          refusal={routeChangeTx.buyCryptoRouteChangeRefusal}
          reloadFailed={staleTxIds.has(routeChangeTx.id)}
          error={routeChangeErrors.get(routeChangeTx.id)}
          onConfirm={(buyId) => confirmRouteChange(routeChangeTx, buyId)}
          onCancel={() => setRouteChangeTxId(undefined)}
        />
      )}
      <ChargebackModal
        isOpen={chargebackTxId != null}
        transactionId={chargebackTxId}
        transactionType={chargebackTx?.type}
        sourceType={chargebackTx?.sourceType}
        onClose={() => setChargebackTxId(undefined)}
        onSuccess={() => void handleRefunded(chargebackTx)}
      />
      <RecallModal
        isOpen={recallBankTxId != null}
        bankTxId={recallBankTxId}
        onClose={() => setRecallBankTxId(undefined)}
        onSuccess={() => setRecallBankTxId(undefined)}
      />
      <RecallDetailsModal
        isOpen={viewingRecall != null}
        recall={viewingRecall}
        onClose={() => setViewingRecall(undefined)}
      />
    </div>
  );
}
