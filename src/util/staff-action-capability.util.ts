import type { Department } from '@dfx.swiss/react';
import { EDITABLE_ORGANIZATION_FIELDS, EditableOrganizationField } from './organization-edit.util';
import { EDITABLE_TEXT_FIELDS, EditableTextField } from './user-data-edit.util';

// The API decides which staff areas and staff actions the session may use and returns that decision as data, decided
// by the same guards, staff clearance and switches as the endpoints (DFXswiss/backend staff-action-access.ts):
// - the capabilities of every UserV2 answer (GET /v2/user and the other UserV2 responses) name the staff areas and the
//   actions of the session;
// - the permissions of GET support/:id name the actions on that account.
// The SDK's types do not declare these optional fields yet, and an older API leaves them out; the readers below only
// read them and treat a missing or malformed value as no access (fail closed). The app keeps no role list of its own
// for them; the endpoints stay authoritative.

export interface StaffSessionCapabilities {
  canOpenAdminArea: boolean;
  canOpenComplianceArea: boolean;
  canOpenSupportDashboard: boolean;
  canOpenSupportStaffArea: boolean;
  canUseDebugQuery: boolean;
  canManuallySetAmlPass: boolean;
  // Whether the API takes the clerk's note with a manual AML decision or reset and writes it into the customer's KYC log
  // itself; without it the app sends no note and writes the log entry, so the note is never lost
  canSendAmlNote: boolean;
  canTransferMessageFileToKycFile: boolean;
  canAssignBankTx: boolean;
  // Whether the API previews the assignment of a bank transaction (GET bankTx/:id/assignmentPreview) and binds the save
  // to what was previewed; without it the admin assigns as before, without a preview
  canPreviewBankTxAssignment: boolean;
  // The reply suggestions of a support issue: GET support/issue/:id/suggestion and its accept and reject
  canHandleReplySuggestions: boolean;
  // The support departments whose issues the session may list and handle
  supportDepartments: Department[];
  // The departments the session chooses from when it files a note; empty when the API picks the session's own
  supportNoteDepartments: Department[];
}

export interface StaffAccountPermissions {
  // Whether the session may stop, resume, refund, recall or reroute a transaction of the account
  canPerformTransactionActions: boolean;
  canManageAccountAccess: boolean;
  // Whether a provisional approval or VIP granted now takes effect (onboarding incomplete)
  accountAccessApplies: boolean;
  canMergeAccounts: boolean;
  canReactivateAccount: boolean;
  canEditUsedRef: boolean;
  canManageRiskStatus: boolean;
  // The text fields of the account operatorMutation accepts from the session, in form order; empty for none
  editableUserDataFields: EditableTextField[];
  // The fields of the linked organization the form offers the session, in form order; empty for none (also while the
  // API's switch userDataLinkedOrganizationEdit is off)
  editableOrganizationFields: EditableOrganizationField[];
  // Whether the reset of a pending recommendation request is offered (narrower than its endpoint, see the backend)
  canShowResetRecommendation: boolean;
}

type Fields<T> = Partial<Record<keyof T, unknown>>;

function departments(value: unknown): Department[] {
  // The API names the departments; the app takes its strings as they are and reads anything else as none.
  if (!Array.isArray(value)) return [];
  return value.filter((entry): entry is Department => typeof entry === 'string' && entry.length > 0);
}

// Only known names, in the order of the form, each once.
function fieldsOf<F extends string>(known: readonly F[], value: unknown): F[] {
  if (!Array.isArray(value)) return [];
  return known.filter((field) => value.includes(field));
}

export function staffSessionCapabilities(user: object | undefined): StaffSessionCapabilities {
  const capabilities = (user as { capabilities?: Fields<StaffSessionCapabilities> } | undefined)?.capabilities;
  return {
    canOpenAdminArea: capabilities?.canOpenAdminArea === true,
    canOpenComplianceArea: capabilities?.canOpenComplianceArea === true,
    canOpenSupportDashboard: capabilities?.canOpenSupportDashboard === true,
    canOpenSupportStaffArea: capabilities?.canOpenSupportStaffArea === true,
    canUseDebugQuery: capabilities?.canUseDebugQuery === true,
    canManuallySetAmlPass: capabilities?.canManuallySetAmlPass === true,
    canSendAmlNote: capabilities?.canSendAmlNote === true,
    canTransferMessageFileToKycFile: capabilities?.canTransferMessageFileToKycFile === true,
    canAssignBankTx: capabilities?.canAssignBankTx === true,
    canPreviewBankTxAssignment: capabilities?.canPreviewBankTxAssignment === true,
    canHandleReplySuggestions: capabilities?.canHandleReplySuggestions === true,
    supportDepartments: departments(capabilities?.supportDepartments),
    supportNoteDepartments: departments(capabilities?.supportNoteDepartments),
  };
}

export function staffAccountPermissions(permissions: object | undefined): StaffAccountPermissions {
  const fields = permissions as Fields<StaffAccountPermissions> | undefined;
  return {
    canPerformTransactionActions: fields?.canPerformTransactionActions === true,
    canManageAccountAccess: fields?.canManageAccountAccess === true,
    accountAccessApplies: fields?.accountAccessApplies === true,
    canMergeAccounts: fields?.canMergeAccounts === true,
    canReactivateAccount: fields?.canReactivateAccount === true,
    canEditUsedRef: fields?.canEditUsedRef === true,
    canManageRiskStatus: fields?.canManageRiskStatus === true,
    editableUserDataFields: fieldsOf(EDITABLE_TEXT_FIELDS, fields?.editableUserDataFields),
    editableOrganizationFields: fieldsOf(EDITABLE_ORGANIZATION_FIELDS, fields?.editableOrganizationFields),
    canShowResetRecommendation: fields?.canShowResetRecommendation === true,
  };
}
