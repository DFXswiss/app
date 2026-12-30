import { AmlReason, CallQueue, CheckStatus } from '@dfx.swiss/react';
import { useState } from 'react';
import type { AmlDecision, ComplianceUserData, TransactionInfo } from 'src/hooks/compliance.hook';
import { useStaffVerifiedName } from 'src/hooks/staff-verified-name.hook';
import { useNavigation } from 'src/hooks/navigation.hook';
import type { ScorechainClearTarget } from 'src/hooks/scorechain-clear.hook';
import { MONTHLY_LIMIT_CLEAR_LABEL, MonthlyLimitClearRow } from './monthly-limit-clear-row';
import { REF_USER_KYC_CLEAR_LABEL, RefUserKycClearRow } from './ref-user-kyc-clear-row';
import { SCORECHAIN_CLEAR_LABEL, ScorechainClearRow } from './scorechain-clear-row';
import { StaffIdentityBlock } from './staff-identity';
import { useSessionUser } from 'src/contexts/session-user.context';
import { staffSessionCapabilities } from 'src/util/staff-action-capability.util';
import { canResetBuyCryptoAmlForReview, hasBuyCryptoReviewResetEligibleState } from 'src/util/buy-crypto-reset.util';
import { hasBuyFiatReviewResetEligibleState } from 'src/util/buy-fiat-reset.util';
import { statusBadge } from 'src/util/compliance-helpers';
import { scorechainHighlightValue, scorechainHold } from 'src/util/scorechain.util';
import { formatSwissDate } from 'src/util/utils';

function callQueueForReason(reason: string | undefined): CallQueue | undefined {
  return reason && (Object.values(CallQueue) as string[]).includes(reason) ? (reason as CallQueue) : undefined;
}

interface AmlCheckPendingPanelProps {
  data: ComplianceUserData;
  isSaving: boolean;
  // Both resolve to whether the decision was saved; the typed note stays in its field when not. logClerk is the clerk of
  // the KYC log entry the receiver has to write; it is set only while the API does not say that it stores the note itself
  // (canSendAmlNote). When only that entry fails, the receiver keeps it, with the note, until it is written.
  onUpdate: (tx: TransactionInfo, decision: AmlDecision, logClerk?: string) => Promise<boolean>;
  onReset: (tx: TransactionInfo, note: string, logClerk?: string) => Promise<boolean>;
  // Reloads the account after the referrer hold was waived for it (the parked transaction is reset by
  // the API and leaves this panel). The clearance stays even if the referrer's KYC status changes later.
  onRefUserKycCleared?: () => Promise<void>;
  // Reloads the account after compliance acknowledged a transaction's Scorechain hold (the API resets that
  // transaction, so it leaves this panel unless another error parks it again).
  onScorechainCleared?: () => Promise<void>;
}

// Shown under the Reset hint when the transaction carries a hold that Reset cannot resolve: the automatic
// AML run finds the same reason again and parks the transaction right back here.
export const RESET_REF_USER_KYC_HOLD_HINT = `Reset hilft hier nicht: Der Empfehler blockiert die Zahlung bei jeder Prüfung wieder. Verwende «${REF_USER_KYC_CLEAR_LABEL}».`;
export const RESET_SCORECHAIN_HOLD_HINT = `Reset hilft hier nicht: Die Scorechain-Warnung kommt bei jeder Prüfung wieder. Verwende «${SCORECHAIN_CLEAR_LABEL}».`;
export const RESET_MONTHLY_LIMIT_HOLD_HINT = `Reset hilft hier nicht: Das Monatslimit kommt bei jeder Prüfung wieder. Verwende «${MONTHLY_LIMIT_CLEAR_LABEL}».`;

// Shown for a transaction parked because the name-check refresh could not be completed. Here Reset is the
// way out: the automatic AML run repeats the refresh.
export const NAME_CHECK_UNAVAILABLE_HINT =
  'Der Namenscheck konnte nicht ausgeführt werden. Das ist kein Treffer. Reset wiederholt ihn.';

const AML_CHECK_OPTIONS = [CheckStatus.PASS, CheckStatus.FAIL, CheckStatus.PENDING, 'Reset'] as const;

// Narrowed by the panel's filters below: a pending manual check always carries type, amlCheck and amlReason,
// a resettable BuyCrypto always carries buyCryptoId, amlCheck and buyCryptoStatus,
// and a resettable BuyFiat always carries buyFiatId and amlCheck.
type PendingTransaction = TransactionInfo & { type: string; amlCheck: string; amlReason: string };
type ResettableTransaction = TransactionInfo & { buyCryptoId: number; amlCheck: string; buyCryptoStatus: string };
type ResettableBuyFiatTransaction = TransactionInfo & { buyFiatId: number; amlCheck: string };

const AML_REASON_OPTIONS: AmlReason[] = [
  AmlReason.NA,
  ...(Object.values(AmlReason) as AmlReason[]).filter((r) => r !== AmlReason.NA).sort((a, b) => a.localeCompare(b)),
];

const AML_NOTE_MAX_LENGTH = 500;

// The entry saveCallOutcome writes for a call with an AML action (buildKycLogMessage). It names only what the call
// changed; the clerk's note is in the entry the API wrote with the AML action, just before it. Where the API does not
// store the note, the entry of the call carries it and counts as a note.
function isCallEntryWithoutNote(comment: string): boolean {
  return (
    Object.values(CallQueue).some((queue) => comment.startsWith(`Services - ${queue}; `)) &&
    !comment.includes('; comment: ')
  );
}

// The verified clerk of the session, and the logClerk of its decisions (AmlCheckPendingPanelProps).
function useDecisionClerk(): { clerk?: string; isLoadingClerk: boolean; logClerk?: string } {
  const { user: staffUser } = useSessionUser();
  const { name: clerk, isLoading: isLoadingClerk } = useStaffVerifiedName();
  const { canSendAmlNote } = staffSessionCapabilities(staffUser);
  return { clerk, isLoadingClerk, logClerk: canSendAmlNote ? undefined : clerk };
}

// The clerk's note every manual AML decision needs. It is written into the customer's KYC log with the decision.
function AmlNoteField({
  txId,
  note,
  onChange,
}: {
  txId: number;
  note: string;
  onChange: (note: string) => void;
}): JSX.Element {
  const id = `aml-note-${txId}`;
  return (
    <div>
      <label htmlFor={id} className="block text-sm text-dfxBlue-800 mb-1">
        Notiz *
      </label>
      <textarea
        id={id}
        className="w-full px-2 py-1 text-sm border border-dfxGray-400 rounded bg-white text-dfxBlue-800"
        rows={3}
        maxLength={AML_NOTE_MAX_LENGTH}
        value={note}
        onChange={(e) => onChange(e.target.value)}
        placeholder="Begründung des Entscheids"
        required
      />
    </div>
  );
}

function TransactionEntry({
  tx,
  onUpdate,
  onReset,
  isSaving,
  userDataId,
  canResetBuyCrypto,
  onRefUserKycCleared,
  onScorechainCleared,
}: {
  tx: PendingTransaction;
  onUpdate: (decision: AmlDecision, logClerk?: string) => Promise<boolean>;
  onReset: (note: string, logClerk?: string) => Promise<boolean>;
  isSaving: boolean;
  userDataId?: number;
  canResetBuyCrypto: boolean;
  onRefUserKycCleared?: () => Promise<void>;
  onScorechainCleared?: () => Promise<void>;
}): JSX.Element {
  const { navigate } = useNavigation();
  // The API decides whether the session may set a manual Pass (capabilities of the session's user).
  const { user: staffUser } = useSessionUser();
  const allowPass = staffSessionCapabilities(staffUser).canManuallySetAmlPass;
  const amlCheckOptions = AML_CHECK_OPTIONS.filter((opt) => opt !== CheckStatus.PASS || allowPass);
  const { clerk, isLoadingClerk, logClerk } = useDecisionClerk();
  const [amlCheck, setAmlCheck] = useState<string>(tx.amlCheck);
  const [amlReason, setAmlReason] = useState<AmlReason>(tx.amlReason as AmlReason);
  const [setPriceDate, setSetPriceDate] = useState(false);
  const [note, setNote] = useState('');
  const [isProcessing, setIsProcessing] = useState(false);
  // Reset clears amlCheck, amlReason and priceDefinitionAllowedDate on the API side and hands the
  // transaction back to the automatic AML run, so the decision inputs below carry no meaning for it.
  // Fail never sets priceDefinitionAllowedDate (backend uses that field for Pass / payout price definition).
  const isReset = amlCheck === 'Reset';
  const isFail = amlCheck === CheckStatus.FAIL;
  const amlHolds = tx.amlHolds ?? [];
  const hasRefUserHold = userDataId != null && amlHolds.includes('InvalidKycStatusRefUser');
  const hasMonthlyLimitHold = amlHolds.includes('MonthlyLimitReached');
  const scorechainHoldKind = scorechainHold(amlHolds);
  const scorechainTarget: ScorechainClearTarget | undefined =
    tx.buyCryptoId != null
      ? { kind: 'buyCrypto', id: tx.buyCryptoId }
      : tx.buyFiatId != null
        ? { kind: 'buyFiat', id: tx.buyFiatId }
        : undefined;

  async function handleSave(): Promise<void> {
    // Fail-closed client guard; API rejects Pass for non-Admin regardless.
    if (amlCheck === CheckStatus.PASS && !allowPass) return;
    setIsProcessing(true);
    try {
      const saved = isReset
        ? await onReset(note.trim(), logClerk)
        : await onUpdate(
            {
              amlCheck,
              amlReason,
              priceDefinitionAllowedDate: setPriceDate && !isFail ? new Date().toISOString() : undefined,
              note: note.trim(),
            },
            logClerk,
          );
      if (saved) setNote('');
    } finally {
      setIsProcessing(false);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      {/* Status */}
      <div className="flex items-center gap-3">
        <span className="text-sm text-dfxGray-700 font-medium">Status:</span>
        {statusBadge(tx.amlCheck)}
        <span className="text-xs text-dfxGray-700">Eingangsdatum: {formatSwissDate(tx.created)}</span>
      </div>

      {/* Checks / Info */}
      <div>
        <h3 className="text-dfxGray-700 mb-2 font-semibold text-sm">Transaction Details</h3>
        <div className="bg-white rounded-lg shadow-sm">
          <div className="flex items-center justify-between px-3 py-2 border-b border-dfxGray-300">
            <span className="text-sm text-dfxBlue-800">ID</span>
            <span className="text-sm text-dfxBlue-800">{tx.id}</span>
          </div>
          <div className="flex items-center justify-between px-3 py-2 border-b border-dfxGray-300">
            <span className="text-sm text-dfxBlue-800">UID</span>
            <span className="text-sm text-dfxBlue-800 font-mono">{tx.uid}</span>
          </div>
          <div className="flex items-center justify-between px-3 py-2 border-b border-dfxGray-300">
            <span className="text-sm text-dfxBlue-800">Type</span>
            <span className="text-sm text-dfxBlue-800">{tx.type}</span>
          </div>
          <div className="flex items-center justify-between px-3 py-2 border-b border-dfxGray-300">
            <span className="text-sm text-dfxBlue-800">Source</span>
            <span className="text-sm text-dfxBlue-800">{tx.sourceType}</span>
          </div>
          <div className="flex items-center justify-between px-3 py-2 border-b border-dfxGray-300">
            <span className="text-sm text-dfxBlue-800">Input</span>
            <span className="text-sm text-dfxBlue-800">
              {tx.inputAmount != null ? `${tx.inputAmount} ${tx.inputAsset ?? ''}` : '-'}
            </span>
          </div>
          <div className="flex items-center justify-between px-3 py-2 border-b border-dfxGray-300">
            <span className="text-sm text-dfxBlue-800">Input Tx Id</span>
            <span className="text-sm text-dfxBlue-800 font-mono break-all">{tx.inputTxId ?? '-'}</span>
          </div>
          <div className="flex items-center justify-between px-3 py-2 border-b border-dfxGray-300">
            <span className="text-sm text-dfxBlue-800">CHF</span>
            <span className="text-sm text-dfxBlue-800">
              {tx.amountInChf != null ? `${tx.amountInChf.toFixed(2)}` : '-'}
            </span>
          </div>
          <div className="flex items-start justify-between px-3 py-2 border-b border-dfxGray-300">
            <span className="text-sm text-dfxBlue-800">Comment</span>
            <span className="text-sm text-dfxBlue-800 text-right max-w-[60%] whitespace-pre-wrap">
              {userDataId != null && amlHolds.includes('ScorechainHighRisk') ? (
                <button
                  className="text-dfxBlue-300 underline hover:text-dfxBlue-800 text-right"
                  onClick={() => {
                    const value = scorechainHighlightValue({ buyCryptoId: tx.buyCryptoId, buyFiatId: tx.buyFiatId });
                    navigate(
                      {
                        pathname: `/compliance/scorechain/user/${userDataId}`,
                        search: value ? `?highlight=${value}` : '',
                      },
                      { clearParams: ['status', 'search'] },
                    );
                  }}
                >
                  {tx.comment}
                </button>
              ) : (
                (tx.comment ?? '-')
              )}
            </span>
          </div>
          <div className="flex items-center justify-between px-3 py-2 border-b border-dfxGray-300">
            <span className="text-sm text-dfxBlue-800">AML Reason</span>
            <span className="text-sm text-dfxBlue-800">{tx.amlReason}</span>
          </div>
        </div>
      </div>

      {/* AML Decision */}
      <div>
        <h3 className="text-dfxGray-700 mb-2 font-semibold text-sm">Entscheid</h3>
        <div className="bg-white rounded-lg shadow-sm">
          <div className="flex items-center justify-between px-3 py-2 border-b border-dfxGray-300">
            <span className="text-sm text-dfxBlue-800">AmlCheck</span>
            <select
              className="ml-4 shrink-0 px-2 py-1 text-sm border border-dfxGray-400 rounded bg-white text-dfxBlue-800"
              value={amlCheck}
              onChange={(e) => setAmlCheck(e.target.value)}
            >
              <option value="">—</option>
              {amlCheckOptions
                .filter((opt) => opt !== 'Reset' || tx.buyCryptoId == null || canResetBuyCrypto)
                .map((opt) => (
                  <option key={opt} value={opt}>
                    {opt}
                  </option>
                ))}
            </select>
          </div>
          {!allowPass && (
            <p className="px-3 py-2 text-xs text-dfxGray-700 border-b border-dfxGray-300">
              Pass setzt nur die automatische AML-Prüfung (oder Admin). Bei Unsicherheit Reset wählen.
            </p>
          )}
          {tx.buyCryptoId != null && !canResetBuyCrypto && (
            <p className="px-3 py-2 text-xs text-dfxGray-700 border-b border-dfxGray-300">
              Reset ist erst verfügbar, wenn der BuyCrypto noch unvollständig ist und kein Payout/Refund/Batch läuft.
            </p>
          )}
          {amlHolds.includes('NameCheckUnavailable') && (
            <p className="px-3 py-2 text-xs text-dfxGray-700 border-b border-dfxGray-300">
              {NAME_CHECK_UNAVAILABLE_HINT}
            </p>
          )}
          {hasRefUserHold && userDataId != null && (
            <RefUserKycClearRow userDataId={userDataId} disabled={isSaving} onCleared={onRefUserKycCleared} />
          )}
          {scorechainHoldKind && scorechainTarget && (
            <ScorechainClearRow
              target={scorechainTarget}
              hold={scorechainHoldKind}
              disabled={isSaving}
              onCleared={onScorechainCleared}
            />
          )}
          {hasMonthlyLimitHold && scorechainTarget && (
            <MonthlyLimitClearRow target={scorechainTarget} disabled={isSaving} onCleared={onScorechainCleared} />
          )}
          {isReset ? (
            <div className="px-3 py-2 flex flex-col gap-1">
              <p className="text-xs text-dfxGray-700">
                Reset entfernt AmlCheck, AmlReason und priceDefinitionAllowedDate. Die automatische AML-Prüfung
                entscheidet neu.
              </p>
              {hasRefUserHold && <p className="text-xs text-dfxRed-100">{RESET_REF_USER_KYC_HOLD_HINT}</p>}
              {scorechainHoldKind === 'HighRisk' && scorechainTarget && (
                <p className="text-xs text-dfxRed-100">{RESET_SCORECHAIN_HOLD_HINT}</p>
              )}
              {hasMonthlyLimitHold && scorechainTarget && (
                <p className="text-xs text-dfxRed-100">{RESET_MONTHLY_LIMIT_HOLD_HINT}</p>
              )}
            </div>
          ) : (
            <>
              <div className="flex items-center justify-between px-3 py-2 border-b border-dfxGray-300">
                <span className="text-sm text-dfxBlue-800">AmlReason</span>
                <select
                  className="ml-4 shrink-0 px-2 py-1 text-sm border border-dfxGray-400 rounded bg-white text-dfxBlue-800 max-w-[250px]"
                  value={amlReason}
                  onChange={(e) => setAmlReason(e.target.value as AmlReason)}
                >
                  {AML_REASON_OPTIONS.map((reason) => (
                    <option key={reason} value={reason}>
                      {reason}
                    </option>
                  ))}
                </select>
              </div>
              {!isFail && (
                <div className="flex items-center justify-between px-3 py-2 border-b border-dfxGray-300 last:border-0">
                  <span className="text-sm text-dfxBlue-800">priceDefinitionAllowedDate setzen</span>
                  <input
                    type="checkbox"
                    checked={setPriceDate}
                    onChange={(e) => setSetPriceDate(e.target.checked)}
                    className="rounded"
                  />
                </div>
              )}
            </>
          )}
        </div>
      </div>

      <div className="bg-white rounded-lg shadow-sm px-3 py-3 flex flex-col gap-3">
        <AmlNoteField txId={tx.id} note={note} onChange={setNote} />
        <StaffIdentityBlock label="Editor:" />
      </div>

      <div>
        <button
          className="px-4 py-2 text-sm text-white bg-dfxBlue-800 hover:bg-dfxBlue-800/80 rounded-lg transition-colors disabled:opacity-50"
          onClick={handleSave}
          disabled={isSaving || isProcessing || isLoadingClerk || !amlCheck || !clerk || !note.trim()}
        >
          {isProcessing ? 'Speichern...' : 'Speichern'}
        </button>
      </div>
    </div>
  );
}

function ResettableEntry({
  tx,
  sourceLabel,
  isSaving,
  onReset,
}: {
  tx: ResettableTransaction | ResettableBuyFiatTransaction;
  sourceLabel: string;
  isSaving: boolean;
  onReset: (note: string, logClerk?: string) => Promise<boolean>;
}): JSX.Element {
  const { clerk, isLoadingClerk, logClerk } = useDecisionClerk();
  const [note, setNote] = useState('');
  const [isProcessing, setIsProcessing] = useState(false);

  // The reset button is disabled while saving or processing, so a click never overlaps a running reset.
  async function handleReset(): Promise<void> {
    if (
      !window.confirm(
        `AML-Check für ${sourceLabel} wirklich zurücksetzen?\n\nDer Status ${tx.amlCheck} wird entfernt und die Transaktion erneut durch den AML-Check verarbeitet.`,
      )
    )
      return;

    setIsProcessing(true);
    try {
      if (await onReset(note.trim(), logClerk)) setNote('');
    } finally {
      setIsProcessing(false);
    }
  }

  return (
    <div className="bg-white rounded-lg shadow-sm p-4 text-left flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-dfxBlue-800 font-semibold">{sourceLabel}</h3>
          <p className="text-xs text-dfxGray-700">
            Transaction {tx.id} · AML {tx.amlCheck}
            {tx.amlReason ? ` · ${tx.amlReason}` : ''}
            {tx.buyCryptoStatus ? ` · Status ${tx.buyCryptoStatus}` : ''}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            className="px-3 py-1.5 text-sm text-white bg-dfxRed-100 hover:bg-dfxRed-150 rounded transition-colors disabled:opacity-50"
            disabled={isSaving || isProcessing || isLoadingClerk || !clerk || !note.trim()}
            onClick={handleReset}
          >
            {isProcessing ? 'Wird zurückgesetzt...' : 'AML-Check zurücksetzen'}
          </button>
        </div>
      </div>
      <AmlNoteField txId={tx.id} note={note} onChange={setNote} />
      <StaffIdentityBlock label="Editor:" />
    </div>
  );
}

export function AmlCheckPendingPanel({
  data,
  isSaving,
  onUpdate,
  onReset,
  onRefUserKycCleared,
  onScorechainCleared,
}: AmlCheckPendingPanelProps): JSX.Element {
  const { navigate } = useNavigation();

  const pendingTxs = data.transactions.filter(
    (tx): tx is PendingTransaction =>
      tx.type != null && tx.amlCheck === CheckStatus.PENDING && tx.amlReason === AmlReason.MANUAL_CHECK,
  );
  const callQueueTxs = data.transactions.filter(
    (tx): tx is TransactionInfo & { type: string } =>
      tx.type != null && tx.amlCheck === CheckStatus.PENDING && callQueueForReason(tx.amlReason) != null,
  );
  const handledTransactionIds = new Set([...pendingTxs, ...callQueueTxs].map((tx) => tx.id));
  // hasBuyCryptoReviewResetEligibleState guarantees buyCryptoId and buyCryptoStatus.
  const resettableTxs = data.transactions.filter(
    (tx): tx is ResettableTransaction =>
      tx.type != null &&
      tx.amlCheck != null &&
      hasBuyCryptoReviewResetEligibleState(tx) &&
      !handledTransactionIds.has(tx.id),
  );
  const resettableBuyFiatTxs = data.transactions.filter(
    (tx): tx is ResettableBuyFiatTransaction =>
      tx.type != null && hasBuyFiatReviewResetEligibleState(tx) && !handledTransactionIds.has(tx.id),
  );
  const ud = data.userData;

  const walletNames = Array.from(new Set(data.users.map((u) => u.walletName).filter((n): n is string => !!n)));
  const latestManualLogComment = (data.kycLogs ?? [])
    .filter((l) => l.type === 'ManualLog' && l.comment && !isCallEntryWithoutNote(l.comment))
    .sort((a, b) => new Date(b.created).getTime() - new Date(a.created).getTime())[0]?.comment;

  // User context info
  const userInfo = (
    <div>
      <h3 className="text-dfxGray-700 mb-2 font-semibold text-sm">User Kontext</h3>
      <div className="bg-white rounded-lg shadow-sm">
        <div className="flex items-center justify-between px-3 py-2 border-b border-dfxGray-300">
          <span className="text-sm text-dfxBlue-800">Wallet</span>
          <span className="text-sm text-dfxBlue-800">{walletNames.length ? walletNames.join(', ') : '-'}</span>
        </div>
        <div className="flex items-center justify-between px-3 py-2 border-b border-dfxGray-300">
          <span className="text-sm text-dfxBlue-800">UserDataId</span>
          <span className="text-sm text-dfxBlue-800">{String(ud.id ?? '-')}</span>
        </div>
        <div className="flex items-center justify-between px-3 py-2 border-b border-dfxGray-300">
          <span className="text-sm text-dfxBlue-800">KycLevel</span>
          <span className="text-sm text-dfxBlue-800">{String(ud.kycLevel ?? '-')}</span>
        </div>
        <div className="flex items-center justify-between px-3 py-2 border-b border-dfxGray-300">
          <span className="text-sm text-dfxBlue-800">KycStatus</span>
          <span className="text-sm text-dfxBlue-800">{String(ud.kycStatus ?? '-')}</span>
        </div>
        <div className="flex items-start justify-between px-3 py-2 border-b border-dfxGray-300">
          <span className="text-sm text-dfxBlue-800">KycLog Manual Comment</span>
          <span className="text-sm text-dfxBlue-800 text-right max-w-[60%] whitespace-pre-wrap">
            {latestManualLogComment ?? '-'}
          </span>
        </div>
        <div className="flex items-center justify-between px-3 py-2 border-b border-dfxGray-300">
          <span className="text-sm text-dfxBlue-800">Status</span>
          <span className="text-sm text-dfxBlue-800">{String(ud.status ?? '-')}</span>
        </div>
        <div className="flex items-center justify-between px-3 py-2 border-b border-dfxGray-300">
          <span className="text-sm text-dfxBlue-800">RiskStatus</span>
          <span className="text-sm text-dfxBlue-800">{String(ud.riskStatus ?? '-')}</span>
        </div>
        <div className="flex items-center justify-between px-3 py-2 border-b border-dfxGray-300">
          <span className="text-sm text-dfxBlue-800">VerifiedName</span>
          <span className="text-sm text-dfxBlue-800">{String(ud.verifiedName ?? '-')}</span>
        </div>
        <div className="flex items-center justify-between px-3 py-2 border-b border-dfxGray-300">
          <span className="text-sm text-dfxBlue-800">Mail</span>
          <span className="text-sm text-dfxBlue-800">{String(ud.mail ?? '-')}</span>
        </div>
        <div className="flex items-center justify-between px-3 py-2 border-b border-dfxGray-300 last:border-0">
          <span className="text-sm text-dfxBlue-800">Nationality</span>
          <span className="text-sm text-dfxBlue-800">
            {String(
              typeof ud.nationality === 'object' && ud.nationality
                ? ((ud.nationality as Record<string, unknown>).name ?? '-')
                : (ud.nationality ?? '-'),
            )}
          </span>
        </div>
      </div>
    </div>
  );

  const callQueueInfo =
    callQueueTxs.length > 0 ? (
      <div className="bg-white rounded-lg shadow-sm p-4 text-left">
        <h3 className="text-dfxGray-700 mb-2 font-semibold text-sm">Weitere AML-Prüfungen über Call-Queue</h3>
        <p className="text-xs text-dfxGray-700 mb-3">
          Diese pendenten Transaktionen werden über die Call-Queue bearbeitet.
        </p>
        <ul className="divide-y divide-dfxGray-300 border-t border-dfxGray-300">
          {callQueueTxs.map((tx) => {
            const queue = callQueueForReason(tx.amlReason);
            const canNavigate = queue != null && ud.id != null;
            return (
              <li key={tx.id} className="py-2 flex items-start justify-between gap-3">
                <div className="text-sm text-dfxBlue-800 flex flex-col items-start flex-1 min-w-0 text-left">
                  <span>
                    <span className="font-mono">{tx.id}</span> · {tx.type}
                  </span>
                  <span className="text-xs text-dfxGray-700 break-all">{tx.amlReason}</span>
                </div>
                {canNavigate && (
                  <button
                    className="px-2 py-1 text-xs font-medium text-white rounded transition-colors bg-dfxBlue-800 hover:bg-dfxBlue-800/80 shrink-0"
                    onClick={() =>
                      navigate(
                        {
                          pathname: `/compliance/call-queues/${queue}/${ud.id}`,
                          search: `?txId=${tx.id}`,
                        },
                        { clearParams: ['status', 'search'] },
                      )
                    }
                  >
                    Zur Call-Queue
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      </div>
    ) : null;

  if (pendingTxs.length === 0 && resettableTxs.length === 0 && resettableBuyFiatTxs.length === 0) {
    return (
      <div className="flex flex-col gap-4">
        {userInfo}
        <div className="bg-white rounded-lg shadow-sm p-6 text-center text-dfxGray-700">
          Keine pendenten AML-Prüfungen vorhanden.
        </div>
        {callQueueInfo}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      {userInfo}
      {callQueueInfo}
      {(resettableTxs.length > 0 || resettableBuyFiatTxs.length > 0) && (
        <div className="flex flex-col gap-3">
          <h3 className="text-dfxGray-700 font-semibold text-sm">Bestehenden AML-Check zurücksetzen</h3>
          {resettableTxs.map((tx) => (
            <ResettableEntry
              key={tx.id}
              tx={tx}
              sourceLabel={`BuyCrypto ${tx.buyCryptoId}`}
              isSaving={isSaving}
              onReset={(note, logClerk) => onReset(tx, note, logClerk)}
            />
          ))}
          {resettableBuyFiatTxs.map((tx) => (
            <ResettableEntry
              key={tx.id}
              tx={tx}
              sourceLabel={`BuyFiat ${tx.buyFiatId}`}
              isSaving={isSaving}
              onReset={(note, logClerk) => onReset(tx, note, logClerk)}
            />
          ))}
        </div>
      )}
      {pendingTxs.map((tx) => (
        <div key={tx.id} className="border-b border-dfxGray-300 pb-6 last:border-0">
          <TransactionEntry
            tx={tx}
            onUpdate={(decision, logClerk) => onUpdate(tx, decision, logClerk)}
            onReset={(note, logClerk) => onReset(tx, note, logClerk)}
            isSaving={isSaving}
            userDataId={ud.id}
            canResetBuyCrypto={canResetBuyCryptoAmlForReview(tx)}
            onRefUserKycCleared={onRefUserKycCleared}
            onScorechainCleared={onScorechainCleared}
          />
        </div>
      ))}
    </div>
  );
}
