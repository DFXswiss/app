import { useAuthContext } from '@dfx.swiss/react';
import { ReactNode, useEffect, useState, type JSX } from 'react';
import { useInRouterContext } from 'react-router-dom';
import { AccountAccessToggles } from 'src/components/compliance/account-access-toggles';
import { AccountMergeEditor } from 'src/components/compliance/account-merge-editor';
import { CollapsibleSection } from 'src/components/compliance/collapsible-section';
import { LimitRequestModal } from 'src/components/compliance/limit-request-modal';
import { OnboardingFeeEditor } from 'src/components/compliance/onboarding-fee-editor';
import { FeatureFlags } from 'src/config/feature-flags';
import { useSessionUser } from 'src/contexts/session-user.context';
import { ReactivateAccount } from 'src/components/compliance/reactivate-account';
import { RiskStatusEditor } from 'src/components/compliance/risk-status-editor';
import { OrganizationEditForm } from 'src/components/compliance/organization-edit-form';
import { UserDataEditForm } from 'src/components/compliance/user-data-edit-form';
import type { UserDataStatusInfo } from 'src/hooks/account-reactivation.hook';
import { useClipboard } from 'src/hooks/clipboard.hook';
import { OrganizationDetail, UserDataDetail, UserInfo } from 'src/hooks/compliance.hook';
import { useNavigation } from 'src/hooks/navigation.hook';
import { useOrganizationEdit } from 'src/hooks/organization-edit.hook';
import { canReactivateAccount, DEACTIVATED_STATUS } from 'src/util/account-reactivation.util';
import { canMergeAccounts } from 'src/util/account-merge.util';
import { appOrigin } from 'src/util/app-origin';
import { display, formatBirthday, formatDate, formatDateTime, Primitive, refName } from 'src/util/compliance-helpers';
import { onboardingFeeCapabilities } from 'src/util/onboarding-fee-capability.util';
import { canEditOrganization, editableOrganizationFields } from 'src/util/organization-edit.util';
import { canManageRiskStatus } from 'src/util/risk-status.util';
import { editableTextFields } from 'src/util/user-data-edit.util';

interface UserDataPanelProps {
  userData: UserDataDetail;
  userDataId?: number;
  canRequestLimit?: boolean;
  canCopyKycLinks?: boolean;
  wide?: boolean;
  onLimitRequestCreated?: () => void;
  onCreateNote?: () => void;
  users?: UserInfo[];
  onAccountAccessChanged?: () => void;
}

function KycLinkButtons({ kycHash }: Readonly<{ kycHash: string }>): JSX.Element {
  const kycLink = useClipboard();
  const videoLink = useClipboard();
  const base = appOrigin();
  const buttonClass =
    'px-2 py-0.5 text-xs font-medium bg-dfxBlue-800 text-white rounded hover:bg-dfxBlue-800/80 transition-colors whitespace-nowrap';
  return (
    <div className="flex gap-2">
      <button
        type="button"
        className={buttonClass}
        onClick={() => kycLink.copy(`${base}/kyc?code=${kycHash}`)}
        title="Copy KYC link"
      >
        {kycLink.isCopying ? '✓ KYC' : 'KYC'}
      </button>
      <button
        type="button"
        className={buttonClass}
        onClick={() => videoLink.copy(`${base}/kyc?code=${kycHash}&step=ident/video`)}
        title="Copy Video Ident link"
      >
        {videoLink.isCopying ? '✓ Video' : 'Video'}
      </button>
    </div>
  );
}

interface AccountMergeEntryProps {
  userDataId: number;
  userData: UserDataDetail;
  onAccountAccessChanged: () => void;
}

// The merge form needs the router to open the remaining account after a merge. It is mounted only
// inside a router so the panel can also render in environments without one (e.g. component tests).
function AccountMergeEntry({
  userDataId,
  userData,
  onAccountAccessChanged,
}: Readonly<AccountMergeEntryProps>): JSX.Element {
  const { navigate } = useNavigation();

  return (
    <AccountMergeEditor
      userDataId={userDataId}
      userData={userData}
      onMerged={(remaining) =>
        remaining === userDataId ? onAccountAccessChanged() : navigate(`/compliance/user/${remaining}`)
      }
    />
  );
}

interface Row {
  key: string;
  value: ReactNode;
}

function fmtDate(value: string | undefined): string {
  return value ? formatDate(value) : '-';
}

function fmtDateTime(value: string | undefined): string {
  return value ? formatDateTime(value) : '-';
}

function combinedRow(key: string, secondary: string, primaryVal: Primitive, secondaryVal: Primitive): Row {
  const combined = [primaryVal, secondaryVal].filter(Boolean).join(' ');
  return { key: `${key} / ${secondary}`, value: combined || '-' };
}

function SectionTable({
  rows,
  kycHash,
  canCopyKycLinks,
}: Readonly<{ rows: Row[]; kycHash?: string; canCopyKycLinks?: boolean }>): JSX.Element {
  return (
    <table className="w-full border-collapse">
      <tbody>
        {rows.map((row, idx) => (
          <tr key={`${row.key}-${idx}`} className="border-b border-dfxGray-300 transition-colors hover:bg-dfxGray-300">
            <td className="px-3 py-2 text-left text-sm text-dfxBlue-800 font-medium align-top w-1/2">{row.key}</td>
            <td className="px-3 py-2 text-left text-sm text-dfxBlue-800 break-all">
              {row.key === 'kycHash' && kycHash ? (
                <div className="flex flex-col gap-2 items-start">
                  <a
                    href={`/kyc?code=${kycHash}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-dfxBlue-300 underline hover:text-dfxBlue-800"
                  >
                    {kycHash}
                  </a>
                  {canCopyKycLinks && <KycLinkButtons kycHash={kycHash} />}
                </div>
              ) : (
                row.value
              )}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function userDataRows(d: UserDataDetail, depositLimitNode: ReactNode, idNode: ReactNode, statusNode: ReactNode): Row[] {
  return [
    { key: 'id', value: idNode },
    { key: 'created', value: fmtDateTime(d.created) },
    { key: 'status', value: statusNode },
    { key: 'riskStatus', value: display(d.riskStatus) },
    { key: 'kycStatus', value: display(d.kycStatus) },
    { key: 'kycLevel', value: display(d.kycLevel) },
    { key: 'depositLimit', value: depositLimitNode },
    { key: 'wallet', value: refName(d.wallet) },
  ];
}

function personalDataRows(d: UserDataDetail): Row[] {
  return [
    { key: 'accountType', value: display(d.accountType) },
    { key: 'mail', value: display(d.mail) },
    { key: 'verifiedName', value: display(d.verifiedName) },
    { key: 'verifiedCountry', value: refName(d.verifiedCountry) },
    combinedRow('firstname', 'surname', d.firstname, d.surname),
    combinedRow('street', 'houseNumber', d.street, d.houseNumber),
    combinedRow('zip', 'location', d.zip, d.location),
    { key: 'country', value: refName(d.country) },
    { key: 'nationality', value: refName(d.nationality) },
    { key: 'language', value: refName(d.language) },
    { key: 'birthday', value: d.birthday ? formatBirthday(d.birthday) : '-' },
    { key: 'phone', value: display(d.phone) },
  ];
}

function organizationRows(o: OrganizationDetail): Row[] {
  return [
    { key: 'name', value: display(o.name) },
    combinedRow('street', 'houseNumber', o.street, o.houseNumber),
    combinedRow('zip', 'location', o.zip, o.location),
    { key: 'country', value: refName(o.country) },
    { key: 'legalEntity', value: display(o.legalEntity) },
    { key: 'signatoryPower', value: display(o.signatoryPower) },
    { key: 'complexOrgStructure', value: display(o.complexOrgStructure) },
    { key: 'allBeneficialOwnersName', value: display(o.allBeneficialOwnersName) },
    { key: 'allBeneficialOwnersDomicile', value: display(o.allBeneficialOwnersDomicile) },
    { key: 'accountOpenerAuthorization', value: display(o.accountOpenerAuthorization) },
  ];
}

function kycAmlRows(d: UserDataDetail): Row[] {
  return [
    { key: 'kycType', value: display(d.kycType) },
    { key: 'kycStatus', value: display(d.kycStatus) },
    { key: 'kycLevel', value: display(d.kycLevel) },
    { key: 'kycHash', value: display(d.kycHash) },
    { key: 'kycFileId', value: display(d.kycFileId) },
    { key: 'identDocumentId', value: display(d.identDocumentId) },
    { key: 'identDocumentType', value: display(d.identDocumentType) },
    { key: 'highRisk', value: display(d.highRisk) },
    { key: 'pep', value: display(d.pep) },
    { key: 'bankTransactionVerification', value: display(d.bankTransactionVerification) },
    { key: 'olkypayAllowed', value: display(d.olkypayAllowed) },
  ];
}

function paymentLinkRows(d: UserDataDetail): Row[] {
  return [
    { key: 'paymentLinksAllowed', value: display(d.paymentLinksAllowed) },
    { key: 'paymentLinksConfig', value: display(d.paymentLinksConfig) },
    { key: 'paymentLinksName', value: display(d.paymentLinksName) },
  ];
}

function phoneCallRows(d: UserDataDetail): Row[] {
  return [
    { key: 'phoneCallStatus', value: display(d.phoneCallStatus) },
    { key: 'phoneCallAccepted', value: display(d.phoneCallAccepted) },
    { key: 'phoneCallCheckDate', value: fmtDateTime(d.phoneCallCheckDate) },
    { key: 'phoneCallExternalAccountCheckDate', value: fmtDateTime(d.phoneCallExternalAccountCheckDate) },
    { key: 'phoneCallExternalAccountCheckValues', value: display(d.phoneCallExternalAccountCheckValues) },
    { key: 'phoneCallIpCheckDate', value: fmtDateTime(d.phoneCallIpCheckDate) },
    { key: 'phoneCallIpCountryCheckDate', value: fmtDateTime(d.phoneCallIpCountryCheckDate) },
    { key: 'phoneCallTimes', value: display(d.phoneCallTimes) },
  ];
}

function volumeRows(d: UserDataDetail): Row[] {
  return [
    { key: 'buyVolume', value: display(d.buyVolume) },
    { key: 'annualBuyVolume', value: display(d.annualBuyVolume) },
    { key: 'sellVolume', value: display(d.sellVolume) },
    { key: 'annualSellVolume', value: display(d.annualSellVolume) },
    { key: 'cryptoVolume', value: display(d.cryptoVolume) },
    { key: 'annualCryptoVolume', value: display(d.annualCryptoVolume) },
  ];
}

function otherRows(d: UserDataDetail): Row[] {
  return [
    { key: 'isTrustedReferrer', value: display(d.isTrustedReferrer) },
    { key: 'tradeApprovalDate', value: fmtDate(d.tradeApprovalDate) },
    { key: 'provisionalApprovalDate', value: fmtDate(d.provisionalApprovalDate) },
    { key: 'deactivationDate', value: fmtDate(d.deactivationDate) },
    { key: 'lastNameCheckDate', value: fmtDate(d.lastNameCheckDate) },
    { key: 'letterSentDate', value: fmtDate(d.letterSentDate) },
    { key: 'moderator', value: display(d.moderator) },
  ];
}

export function UserDataPanel({
  userData,
  userDataId,
  canRequestLimit = true,
  canCopyKycLinks = false,
  wide = false,
  onLimitRequestCreated,
  onCreateNote,
  users = [],
  onAccountAccessChanged,
}: Readonly<UserDataPanelProps>): JSX.Element {
  const [showLimitRequestModal, setShowLimitRequestModal] = useState(false);
  const [editFormUserDataId, setEditFormUserDataId] = useState<number>();
  const organizationEdit = useOrganizationEdit(userDataId, onAccountAccessChanged);
  const { session } = useAuthContext();
  // The signed-in staff member of the current session, not the customer shown here: the API tells
  // whether they may manage the customer's onboarding fee.
  const { user: staffUser } = useSessionUser();
  const inRouter = useInRouterContext();
  const editFields = editableTextFields(session?.role);
  const mayEditUserData = editFields !== undefined;

  // The form belongs to one account: it must not carry over to another one, or returning to the first
  // account would reopen its form. The organization form does the same in useOrganizationEdit.
  useEffect(() => {
    setEditFormUserDataId(undefined);
  }, [userDataId]);

  // A reactivation answers with the account's new status row; the box shows it until the screen reloads
  // the account. The row on screen must be that same account: this box stays mounted, and the screen
  // can still pass the previous row with the next route id until the reload returns. Overlay and the
  // button both fail closed unless the row is that id; the overlay also requires the stored answer.
  const [reactivated, setReactivated] = useState<UserDataStatusInfo>();
  const rowIsThisAccount = userData.id === userDataId;
  // The form is keyed by the account it was opened for and reset when the route's userDataId changes
  // underneath it. The reload callback is required for the edit entry point: without it the screen
  // could not show the saved values.
  const editEntryPoint =
    userDataId !== undefined && rowIsThisAccount && onAccountAccessChanged && mayEditUserData
      ? { userDataId, reload: onAccountAccessChanged, fields: editFields }
      : undefined;
  const editTarget = editEntryPoint && editEntryPoint.userDataId === editFormUserDataId ? editEntryPoint : undefined;
  // The organization form follows the same rules, for a linked organization of an organization account and
  // a role that may edit it. While the switch complianceOrganizationEdit is off there is no entry point, so
  // the form never opens and no request goes to the edit endpoint.
  const organizationFields = editableOrganizationFields(session?.role);
  const organizationEditEntryPoint =
    FeatureFlags.complianceOrganizationEdit &&
    userDataId !== undefined &&
    rowIsThisAccount &&
    onAccountAccessChanged &&
    userData.organization &&
    organizationFields &&
    canEditOrganization(session?.role, userData.accountType)
      ? { userDataId, fields: organizationFields }
      : undefined;
  const organizationEditTarget =
    organizationEditEntryPoint && organizationEditEntryPoint.userDataId === organizationEdit.formUserDataId
      ? organizationEditEntryPoint
      : undefined;
  const current: UserDataDetail =
    rowIsThisAccount && reactivated && reactivated.id === userDataId
      ? { ...userData, status: reactivated.status, deactivationDate: reactivated.deactivationDate }
      : userData;

  const statusNode: ReactNode =
    rowIsThisAccount &&
    userDataId !== undefined &&
    current.status === DEACTIVATED_STATUS &&
    canReactivateAccount(session?.role) ? (
      <div className="flex items-center justify-between gap-2">
        <span>{display(current.status)}</span>
        <ReactivateAccount userDataId={userDataId} onReactivated={setReactivated} />
      </div>
    ) : (
      display(current.status)
    );

  const depositLimitNode: ReactNode =
    userDataId && canRequestLimit ? (
      <div className="flex items-center justify-between gap-2">
        <span>{display(userData.depositLimit)}</span>
        <button
          className="px-3 py-1 text-xs text-white bg-dfxBlue-800 hover:bg-dfxBlue-800/80 rounded transition-colors whitespace-nowrap"
          onClick={() => setShowLimitRequestModal(true)}
        >
          Limit Request
        </button>
      </div>
    ) : (
      display(userData.depositLimit)
    );

  const idNode: ReactNode = onCreateNote ? (
    <div className="flex items-center justify-between gap-2">
      <span>{display(userData.id)}</span>
      <button
        className="px-3 py-1 text-xs text-white bg-dfxBlue-800 hover:bg-dfxBlue-800/80 rounded transition-colors whitespace-nowrap"
        onClick={onCreateNote}
      >
        Notiz erstellen
      </button>
    </div>
  ) : (
    display(userData.id)
  );

  let organizationNode: ReactNode;
  if (!userData.organization) {
    organizationNode = <div className="px-3 py-2 text-sm text-dfxGray-700">No organization linked.</div>;
  } else if (organizationEditTarget) {
    // The form starts from the stored values once. A reload after a late save (A -> B -> A) brings new
    // values while the form is open; the key starts the form again from them.
    const { name, street, houseNumber, zip, location, country } = userData.organization;
    organizationNode = (
      <OrganizationEditForm
        key={JSON.stringify([name, street, houseNumber, zip, location, country?.symbol])}
        userDataId={organizationEditTarget.userDataId}
        organization={userData.organization}
        fields={organizationEditTarget.fields}
        onSave={organizationEdit.save}
        onCancel={organizationEdit.close}
      />
    );
  } else {
    organizationNode = (
      <>
        <SectionTable rows={organizationRows(userData.organization)} />
        {organizationEditEntryPoint && (
          <div className="px-3 py-2">
            <button
              type="button"
              className="px-3 py-1 text-xs text-white bg-dfxBlue-800 hover:bg-dfxBlue-800/80 rounded transition-colors whitespace-nowrap"
              onClick={() => organizationEdit.open(organizationEditEntryPoint.userDataId)}
            >
              Edit organization data
            </button>
          </div>
        )}
      </>
    );
  }

  return (
    <>
      <div className={`${wide ? 'w-full' : 'w-1/2'} min-w-0`}>
        <div className="bg-white rounded-lg shadow-sm divide-y divide-dfxGray-300">
          <CollapsibleSection title="UserData" initiallyOpen>
            <SectionTable rows={userDataRows(current, depositLimitNode, idNode, statusNode)} />
            {userDataId !== undefined && rowIsThisAccount && onAccountAccessChanged && (
              <AccountAccessToggles
                userDataId={userDataId}
                provisionalApprovalDate={current.provisionalApprovalDate}
                kycLevel={current.kycLevel}
                users={users}
                onChanged={onAccountAccessChanged}
              />
            )}
            {userDataId !== undefined &&
              rowIsThisAccount &&
              onAccountAccessChanged &&
              canManageRiskStatus(session?.role) && (
                <RiskStatusEditor
                  userDataId={userDataId}
                  currentRiskStatus={current.riskStatus}
                  onChanged={onAccountAccessChanged}
                />
              )}
            {userDataId !== undefined &&
              rowIsThisAccount &&
              onAccountAccessChanged &&
              onboardingFeeCapabilities(staffUser).canManageAccountOnboardingFee && (
                <OnboardingFeeEditor userDataId={userDataId} users={users} onChanged={onAccountAccessChanged} />
              )}
            {userDataId !== undefined &&
              rowIsThisAccount &&
              onAccountAccessChanged &&
              canMergeAccounts(session?.role) &&
              inRouter && (
                <AccountMergeEntry
                  userDataId={userDataId}
                  userData={current}
                  onAccountAccessChanged={onAccountAccessChanged}
                />
              )}
          </CollapsibleSection>

          <CollapsibleSection title="Personal Data" initiallyOpen>
            {editTarget ? (
              <UserDataEditForm
                userDataId={editTarget.userDataId}
                userData={userData}
                fields={editTarget.fields}
                onSaved={() => {
                  setEditFormUserDataId(undefined);
                  editTarget.reload();
                }}
                onCancel={() => setEditFormUserDataId(undefined)}
              />
            ) : (
              <>
                <SectionTable rows={personalDataRows(userData)} />
                {editEntryPoint && (
                  <div className="px-3 py-2">
                    <button
                      type="button"
                      className="px-3 py-1 text-xs text-white bg-dfxBlue-800 hover:bg-dfxBlue-800/80 rounded transition-colors whitespace-nowrap"
                      onClick={() => setEditFormUserDataId(editEntryPoint.userDataId)}
                    >
                      Edit personal data
                    </button>
                  </div>
                )}
              </>
            )}
          </CollapsibleSection>

          <CollapsibleSection title="Organization Data" initiallyOpen={!!userData.organization}>
            {organizationNode}
          </CollapsibleSection>

          <CollapsibleSection title="KYC / AML">
            <SectionTable rows={kycAmlRows(userData)} kycHash={userData.kycHash} canCopyKycLinks={canCopyKycLinks} />
          </CollapsibleSection>

          <CollapsibleSection title="PaymentLink Data">
            <SectionTable rows={paymentLinkRows(userData)} />
          </CollapsibleSection>

          <CollapsibleSection title="PhoneCall">
            <SectionTable rows={phoneCallRows(userData)} />
          </CollapsibleSection>

          <CollapsibleSection title="Volumes">
            <SectionTable rows={volumeRows(userData)} />
          </CollapsibleSection>

          <CollapsibleSection title="Other">
            <SectionTable rows={otherRows(current)} />
          </CollapsibleSection>
        </div>
      </div>
      {userDataId && canRequestLimit && (
        <LimitRequestModal
          isOpen={showLimitRequestModal}
          userDataId={userDataId}
          defaultName={[userData.firstname, userData.surname].filter(Boolean).join(' ') || undefined}
          onClose={() => setShowLimitRequestModal(false)}
          onCreated={onLimitRequestCreated}
        />
      )}
    </>
  );
}
