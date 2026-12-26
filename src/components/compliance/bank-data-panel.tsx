import type { JSX } from 'react';
import { useRef, useState } from 'react';
import { FeatureFlags } from 'src/config/feature-flags';
import { BankDataAlternative, BankDataInfo, UserDataDetail } from 'src/hooks/compliance.hook';
import { useStaffVerifiedName } from 'src/hooks/staff-verified-name.hook';
import { statusBadge } from 'src/util/compliance-helpers';
import { formatSwissDate } from 'src/util/utils';
import { StaffIdentityBlock } from './staff-identity';

interface BankDataReviewPanelProps {
  bankDatas: BankDataInfo[];
  userData: UserDataDetail;
  // The API stamps the decision with the verified name of the session; the panel only shows it.
  onApprove: (bankDataId: number) => Promise<void>;
  onReject: (bankDataId: number) => Promise<void>;
  // Sends a rejected row back to ManualReview; the decision itself is then made again with onApprove or onReject.
  onReReview: (bankDataId: number) => Promise<void>;
  isSaving: boolean;
}

export const RE_REVIEW_LABEL = 'Erneut prüfen';

export const RE_REVIEW_CONFIRM =
  'Diese abgelehnten Bank-Daten wirklich erneut prüfen?\n\n' +
  'Sie werden auf "ManualReview" zurückgesetzt und erscheinen wieder in der Prüfliste. Die Entscheidung ' +
  '(Akzeptiert oder Abgelehnt) wird danach wie gewohnt getroffen. Ein AML-Reset betroffener Zahlungen erfolgt ' +
  'nicht automatisch.';

type DecisionValue = '' | 'Akzeptiert' | 'Abgelehnt';

type YesNo = '' | 'Ja' | 'Nein';

/**
 * The decision state of a bank data row as the API sends it: `status` and `approved` are JSON null for a row nobody
 * has checked or decided. The shared `BankDataInfo` declares them as `status?: string` and `approved: boolean`, so a
 * `BankDataInfo` fits here, and these checks do not rely on that narrower declaration.
 */
interface BankDataDecisionState {
  type?: string;
  status?: string | null;
  approved: boolean | null;
  manualApproved?: boolean | null;
}

/**
 * A bank data row the customer entered (type User) that was never checked or decided. The API's verification job
 * skips this type, so without a decision here it stays undecided for good. The API matches an unassigned bank
 * transfer to an account by the sender IBAN only through an approved row, so approving it here is what lets such a
 * payment be assigned when the sender name does not match the verified name strictly.
 */
export function isUncheckedCustomerBankData(entry: BankDataDecisionState): boolean {
  return entry.type === 'User' && entry.status == null && entry.approved == null;
}

/**
 * Rows Compliance may approve or reject: the API's ManualReview rows (except Ident) and, while the switch
 * complianceCustomerBankData is on, unchecked customer rows. With the switch off the panel lists what it listed before.
 */
export function isReviewableBankData(entry: BankDataDecisionState): boolean {
  // Ident-type bank data is created from KYC ident results and not relevant for compliance review.
  if (entry.type === 'Ident') return false;
  if (entry.status === 'ManualReview') return true;
  return FeatureFlags.complianceCustomerBankData && isUncheckedCustomerBankData(entry);
}

/**
 * Rows Compliance rejected (status Failed, approved and manualApproved false) that it may send back to ManualReview
 * while the switch complianceBankDataReReview is on, for example after the customer proved that the account is theirs
 * (except Ident, like isReviewableBankData). A row the automatic verification failed (manualApproved not false) is
 * not offered: Compliance never decided it. The API's AML check reads the rejection from the row, so a payment of that
 * IBAN fails again until the row is decided anew.
 */
export function isReReviewableBankData(entry: BankDataDecisionState): boolean {
  if (!FeatureFlags.complianceBankDataReReview) return false;
  return (
    entry.type !== 'Ident' && entry.status === 'Failed' && entry.approved === false && entry.manualApproved === false
  );
}

function AlternativeRows({ alt, verifiedName }: { alt: BankDataAlternative; verifiedName: string }): JSX.Element {
  const [sameVerifiedNamePerson, setSameVerifiedNamePerson] = useState<YesNo>('');
  const [sameBankDataNamePerson, setSameBankDataNamePerson] = useState<YesNo>('');

  const altVerifiedName = alt.verifiedName ?? '-';
  const altBankDataName = alt.name ?? '-';
  const currentVerifiedName = verifiedName || '-';

  return (
    <div className="px-3 py-2 border-b border-dfxGray-300 last:border-0">
      <div className="grid grid-cols-2 gap-x-6 gap-y-1">
        <Row label="bankDataId" value={String(alt.id)} />
        <Row label="userDataId" value={String(alt.userDataId)} />
        <Row label="accountType" value={alt.accountType ?? '-'} />
        <Row label="verifiedName" value={altVerifiedName} />
        <Row label="bankData name" value={altBankDataName} />
        <Row label="type" value={alt.type ?? '-'} />
      </div>

      <div className="mt-3 flex flex-col gap-2 bg-dfxYellow-500/10 rounded px-3 py-2">
        <div className="flex items-center justify-between gap-3">
          <span className="text-sm text-dfxBlue-800">
            Handelt es sich bei &quot;{currentVerifiedName}&quot; und &quot;{altVerifiedName}&quot; wirklich um die
            selbe Person oder ist es ein gemeinschaftliches Ehekonto?
          </span>
          <YesNoSelect value={sameVerifiedNamePerson} onChange={setSameVerifiedNamePerson} />
        </div>
        <div className="flex items-center justify-between gap-3">
          <span className="text-sm text-dfxBlue-800">
            Handelt es sich bei &quot;{altBankDataName}&quot; und &quot;{currentVerifiedName}&quot; wirklich um die
            selbe Person?
          </span>
          <YesNoSelect value={sameBankDataNamePerson} onChange={setSameBankDataNamePerson} />
        </div>
      </div>
    </div>
  );
}

function Row({ label, value }: { label: string; value: string }): JSX.Element {
  return (
    <div className="flex items-center justify-between gap-3">
      <span className="text-xs text-dfxGray-700">{label}</span>
      <span className="text-sm text-dfxBlue-800">{value}</span>
    </div>
  );
}

function YesNoSelect({ value, onChange }: { value: YesNo; onChange: (v: YesNo) => void }): JSX.Element {
  return (
    <select
      className="ml-4 shrink-0 px-2 py-1 text-sm border border-dfxGray-400 rounded bg-white text-dfxBlue-800"
      value={value}
      onChange={(e) => onChange(e.target.value as YesNo)}
    >
      <option value="">—</option>
      <option value="Ja">Ja</option>
      <option value="Nein">Nein</option>
    </select>
  );
}

function BankDataEntry({
  entry,
  verifiedName,
  onApprove,
  onReject,
  isSaving,
}: {
  entry: BankDataInfo;
  verifiedName: string;
  onApprove: (id: number) => Promise<void>;
  onReject: (id: number) => Promise<void>;
  isSaving: boolean;
}): JSX.Element {
  // The API refuses a decision of a session without a verified name, so the form only saves once the editor is known.
  const { name: clerk, isLoading: isLoadingClerk } = useStaffVerifiedName();
  // Only undecided rows reach this form (ManualReview or an unchecked customer row), so it starts without a decision.
  const [decision, setDecision] = useState<DecisionValue>('');
  const [isProcessing, setIsProcessing] = useState(false);
  const nameMismatch = verifiedName && entry.name && verifiedName.toLowerCase() !== entry.name.toLowerCase();

  async function runDecision(action: (id: number) => Promise<void>): Promise<void> {
    setIsProcessing(true);
    try {
      await action(entry.id);
    } finally {
      setIsProcessing(false);
    }
  }

  const action = decision === 'Akzeptiert' ? onApprove : decision === 'Abgelehnt' ? onReject : undefined;
  const handleSave = action && clerk ? () => void runDecision(action) : undefined;

  return (
    <div className="flex flex-col gap-4">
      {/* Status */}
      <div className="flex items-center gap-3">
        <span className="text-sm text-dfxGray-700 font-medium">Status:</span>
        {statusBadge(entry.status ?? '-')}
        <span className="text-xs text-dfxGray-700">Eingangsdatum: {formatSwissDate(entry.created)}</span>
      </div>

      {isUncheckedCustomerBankData(entry) && (
        <div
          data-testid="unchecked-customer-bank-data"
          className="bg-dfxYellow-500/10 border border-dfxYellow-500 rounded-lg px-3 py-2 text-sm text-dfxBlue-800"
        >
          Vom Kunden erfasste IBAN ohne automatische Prüfung. Eine Freigabe ordnet eingehende Zahlungen von dieser IBAN
          dem Kunden zu.
        </div>
      )}

      {/* Checks */}
      <div>
        <h3 className="text-dfxGray-700 mb-2 font-semibold text-sm">Checks</h3>
        <div className="bg-white rounded-lg shadow-sm">
          <div className="flex items-center justify-between px-3 py-2 border-b border-dfxGray-300">
            <span className="text-sm text-dfxBlue-800">IBAN</span>
            <span className="text-sm text-dfxBlue-800 font-mono">{entry.iban}</span>
          </div>
          <div className="flex items-center justify-between px-3 py-2 border-b border-dfxGray-300">
            <span className="text-sm text-dfxBlue-800">Type</span>
            <span className="text-sm text-dfxBlue-800">{entry.type ?? '-'}</span>
          </div>
          <div className="flex items-center justify-between px-3 py-2 border-b border-dfxGray-300">
            <span className="text-sm text-dfxBlue-800">userData verifiedName</span>
            <span className="text-sm text-dfxBlue-800">{verifiedName || '-'}</span>
          </div>
          <div className="flex items-center justify-between px-3 py-2 border-b border-dfxGray-300">
            <span className="text-sm text-dfxBlue-800">bankData name</span>
            <span className={`text-sm ${nameMismatch ? 'text-dfxRed-100 font-semibold' : 'text-dfxBlue-800'}`}>
              {entry.name || '-'}
            </span>
          </div>
          {nameMismatch && (
            <div className="px-3 py-2 border-b border-dfxGray-300 last:border-0">
              <span className="text-sm text-dfxYellow-700">
                Handelt es sich bei &quot;{verifiedName}&quot; und &quot;{entry.name}&quot; um die selbe Person oder ist
                es ein gemeinschaftliches Ehekonto?
              </span>
            </div>
          )}
          {entry.comment && (
            <div className="flex items-center justify-between px-3 py-2 border-b border-dfxGray-300 last:border-0">
              <span className="text-sm text-dfxBlue-800">Comment</span>
              <span className="text-sm text-dfxBlue-800">{entry.comment}</span>
            </div>
          )}
        </div>
      </div>

      {/* Alternative bankData with same IBAN (approved=true, different user) */}
      {entry.alternatives && entry.alternatives.length > 0 && (
        <div>
          <h3 className="text-dfxGray-700 mb-2 font-semibold text-sm">Alternative bankData mit gleicher IBAN:</h3>
          <div className="bg-white rounded-lg shadow-sm">
            {entry.alternatives.map((alt) => (
              <AlternativeRows key={alt.id} alt={alt} verifiedName={verifiedName} />
            ))}
          </div>
        </div>
      )}

      {/* Decision */}
      <div className="bg-white rounded-lg shadow-sm px-3 py-3">
        <div className="flex items-center justify-between">
          <span className="text-sm text-dfxBlue-800 font-medium">Die Bank-Daten werden:</span>
          <select
            className={`ml-4 shrink-0 px-2 py-1 text-sm border border-dfxGray-400 rounded ${
              decision === 'Akzeptiert'
                ? 'bg-dfxGreen-100/20 text-dfxGreen-100'
                : decision === 'Abgelehnt'
                  ? 'bg-dfxRed-100/20 text-dfxRed-100'
                  : 'bg-white text-dfxBlue-800'
            }`}
            value={decision}
            onChange={(e) => setDecision(e.target.value as DecisionValue)}
          >
            <option value="">—</option>
            <option value="Akzeptiert">Akzeptiert</option>
            <option value="Abgelehnt">Abgelehnt</option>
          </select>
        </div>
      </div>

      <div className="bg-white rounded-lg shadow-sm px-3 py-3">
        <StaffIdentityBlock label="Editor:" />
      </div>

      {/* Save */}
      <div>
        <button
          className="px-4 py-2 text-sm text-white bg-dfxBlue-800 hover:bg-dfxBlue-800/80 rounded-lg transition-colors disabled:opacity-50"
          onClick={handleSave}
          disabled={!handleSave || isSaving || isProcessing || isLoadingClerk}
        >
          {isProcessing ? 'Speichern...' : 'Speichern'}
        </button>
      </div>
    </div>
  );
}

// A rejected row: read only, with the one action that sends it back to ManualReview after a confirmation. The row then
// shows up among the pending entries above, where the clerk decides it as usual.
function RejectedBankDataEntry({
  entry,
  onReReview,
  isSaving,
}: {
  entry: BankDataInfo;
  onReReview: (id: number) => Promise<void>;
  isSaving: boolean;
}): JSX.Element {
  // The API refuses a change of a session without a verified name, like a decision.
  const { name: clerk, isLoading: isLoadingClerk } = useStaffVerifiedName();
  const [isProcessing, setIsProcessing] = useState(false);
  // isProcessing disables the button only after the next render; a second click in the same tick must not send twice.
  const processingRef = useRef(false);

  async function handleReReview(): Promise<void> {
    if (processingRef.current) return;
    if (!window.confirm(RE_REVIEW_CONFIRM)) return;
    processingRef.current = true;
    setIsProcessing(true);
    try {
      await onReReview(entry.id);
    } finally {
      processingRef.current = false;
      setIsProcessing(false);
    }
  }

  return (
    <div data-testid="rejected-bank-data" className="bg-white rounded-lg shadow-sm">
      <div className="flex items-center justify-between gap-3 px-3 py-2 border-b border-dfxGray-300">
        <div className="flex items-center gap-3">
          {/* isReReviewableBankData lists only Failed rows */}
          {statusBadge(String(entry.status))}
          <span className="text-sm text-dfxBlue-800 font-mono">{entry.iban}</span>
        </div>
        <button
          type="button"
          className="shrink-0 px-3 py-1.5 text-sm text-white bg-dfxBlue-800 hover:bg-dfxBlue-800/80 rounded transition-colors disabled:opacity-50"
          onClick={() => void handleReReview()}
          disabled={!clerk || isLoadingClerk || isSaving || isProcessing}
        >
          {isProcessing ? 'Wird zurückgesetzt...' : RE_REVIEW_LABEL}
        </button>
      </div>
      <div className="grid grid-cols-2 gap-x-6 gap-y-1 px-3 py-2">
        <Row label="Type" value={entry.type ?? '-'} />
        <Row label="bankData name" value={entry.name || '-'} />
        <Row label="Eingangsdatum" value={formatSwissDate(entry.created)} />
        {entry.comment && <Row label="Comment" value={entry.comment} />}
      </div>
    </div>
  );
}

export function BankDataReviewPanel({
  bankDatas,
  userData,
  onApprove,
  onReject,
  onReReview,
  isSaving,
}: BankDataReviewPanelProps): JSX.Element {
  const pendingEntries = bankDatas.filter(isReviewableBankData);
  const rejectedEntries = bankDatas.filter(isReReviewableBankData);
  const verifiedName = String(userData.verifiedName ?? '');

  return (
    <div className="flex flex-col gap-6">
      {pendingEntries.length === 0 ? (
        <div className="bg-white rounded-lg shadow-sm p-6 text-center text-dfxGray-700">
          Keine Bank-Daten zur Prüfung vorhanden.
        </div>
      ) : (
        pendingEntries.map((entry) => (
          <div key={entry.id} className="border-b border-dfxGray-300 pb-6 last:border-0">
            <BankDataEntry
              entry={entry}
              verifiedName={verifiedName}
              onApprove={onApprove}
              onReject={onReject}
              isSaving={isSaving}
            />
          </div>
        ))
      )}

      {rejectedEntries.length > 0 && (
        <div className="flex flex-col gap-2">
          <h3 className="text-dfxGray-700 font-semibold text-sm">Abgelehnte Bank-Daten:</h3>
          <div className="bg-white rounded-lg shadow-sm px-3 py-3">
            <StaffIdentityBlock label="Editor:" />
          </div>
          {rejectedEntries.map((entry) => (
            <RejectedBankDataEntry key={entry.id} entry={entry} onReReview={onReReview} isSaving={isSaving} />
          ))}
        </div>
      )}
    </div>
  );
}
