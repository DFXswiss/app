// Test fixture: what the API answers for a staff session of a role, with staff clearance and every switch of the
// staff endpoints on (DFXswiss/backend staff-action-access.ts and its parity test with RoleGuard). The app holds no
// such matrix; tests use it to stand in for the server's answer of GET /v2/user (capabilities) and GET support/:id
// (permissions). A role the API grants nothing gets empty capabilities.

const ALL_DEPARTMENTS = ['Support', 'Compliance', 'Marketing', 'Cooperation'];
const NOTE_DEPARTMENTS = ['Support', 'Compliance', 'Marketing'];
const ALL_USER_DATA_FIELDS = ['mail', 'phone', 'firstname', 'surname', 'street', 'houseNumber', 'zip', 'location'];
const COMPLIANCE_USER_DATA_FIELDS = ['mail', 'phone', 'street', 'houseNumber', 'zip', 'location'];

function rank(role: string | undefined): { admin: boolean; compliance: boolean; support: boolean } {
  const admin = role === 'Admin' || role === 'SuperAdmin';
  const compliance = admin || role === 'Compliance';
  const support = compliance || role === 'Support';
  return { admin, compliance, support };
}

export function staffCapabilitiesForRole(role: string | undefined): Record<string, unknown> {
  const { admin, compliance, support } = rank(role);
  const departments = admin
    ? ALL_DEPARTMENTS
    : role === 'Compliance'
      ? ['Support', 'Compliance']
      : role === 'Support'
        ? ['Support']
        : role === 'Marketing'
          ? ['Marketing']
          : [];

  return {
    canOpenAdminArea: admin,
    canOpenComplianceArea: compliance,
    canOpenSupportDashboard: support || role === 'Marketing',
    canOpenSupportStaffArea: support,
    canUseDebugQuery: support || role === 'Debug',
    canManuallySetAmlPass: admin,
    canTransferMessageFileToKycFile: compliance,
    canAssignBankTxToBuy: support,
    canAssignBankTx: admin,
    supportDepartments: departments,
    supportNoteDepartments: admin ? NOTE_DEPARTMENTS : [],
  };
}

// The user of GET /v2/user for a staff session of the role.
export function staffUserForRole(role: string | undefined): { capabilities: Record<string, unknown> } | undefined {
  return role ? { capabilities: staffCapabilitiesForRole(role) } : undefined;
}

// The staff actions of GET support/:id for a staff session of the role on an organization account during onboarding.
export function accountPermissionsForRole(role: string | undefined): Record<string, unknown> {
  const { admin, compliance, support } = rank(role);
  return {
    canManageAccountAccess: support,
    accountAccessApplies: support,
    canMergeAccounts: compliance,
    canReactivateAccount: compliance,
    canEditUsedRef: compliance,
    canManageRiskStatus: support,
    editableUserDataFields: admin ? ALL_USER_DATA_FIELDS : compliance ? COMPLIANCE_USER_DATA_FIELDS : [],
    editableOrganizationFields: admin
      ? ['name', 'street', 'houseNumber', 'zip', 'location']
      : compliance
        ? ['street', 'houseNumber', 'zip', 'location']
        : [],
    canShowResetRecommendation: compliance,
  };
}
