import { staffAccountPermissions, staffSessionCapabilities } from 'src/util/staff-action-capability.util';

const NO_SESSION_CAPABILITIES = {
  canOpenAdminArea: false,
  canOpenComplianceArea: false,
  canOpenSupportDashboard: false,
  canOpenSupportStaffArea: false,
  canUseDebugQuery: false,
  canManuallySetAmlPass: false,
  canSendAmlNote: false,
  canTransferMessageFileToKycFile: false,
  canAssignBankTx: false,
  canPreviewBankTxAssignment: false,
  canHandleReplySuggestions: false,
  supportDepartments: [],
  supportNoteDepartments: [],
};

const NO_ACCOUNT_PERMISSIONS = {
  canPerformTransactionActions: false,
  canManageAccountAccess: false,
  accountAccessApplies: false,
  canMergeAccounts: false,
  canReactivateAccount: false,
  canEditUsedRef: false,
  canManageRiskStatus: false,
  editableUserDataFields: [],
  editableOrganizationFields: [],
  canShowResetRecommendation: false,
};

describe('staffSessionCapabilities', () => {
  it('reads every capability the API sends', () => {
    const user = {
      capabilities: {
        canOpenAdminArea: true,
        canOpenComplianceArea: true,
        canOpenSupportDashboard: true,
        canOpenSupportStaffArea: true,
        canUseDebugQuery: true,
        canManuallySetAmlPass: true,
        canSendAmlNote: true,
        canTransferMessageFileToKycFile: true,
        canAssignBankTx: true,
        canPreviewBankTxAssignment: true,
        canHandleReplySuggestions: true,
        supportDepartments: ['Support', 'Compliance', 'Marketing', 'Cooperation'],
        supportNoteDepartments: ['Support', 'Compliance', 'Marketing'],
      },
    };

    expect(staffSessionCapabilities(user)).toEqual(user.capabilities);
  });

  it('reads no staff buy assignment, also when an older API still sends canAssignBankTxToBuy', () => {
    expect(staffSessionCapabilities({ capabilities: { canAssignBankTxToBuy: true } })).toEqual(NO_SESSION_CAPABILITIES);
  });

  it.each([
    ['no user', undefined],
    ['a user without capabilities (an older API)', {}],
    ['empty capabilities', { capabilities: {} }],
  ])('grants nothing for %s (fail closed)', (_, user) => {
    expect(staffSessionCapabilities(user)).toEqual(NO_SESSION_CAPABILITIES);
  });

  it('accepts only the boolean true as a grant', () => {
    const user = {
      capabilities: {
        canOpenAdminArea: 'true',
        canOpenComplianceArea: 1,
        canOpenSupportDashboard: null,
        canUseDebugQuery: {},
        canManuallySetAmlPass: [true],
        canSendAmlNote: 'true',
        canPreviewBankTxAssignment: 'true',
      },
    };

    expect(staffSessionCapabilities(user)).toEqual(NO_SESSION_CAPABILITIES);
  });

  it('keeps the department names, drops other entries and reads a non-list as none', () => {
    expect(
      staffSessionCapabilities({
        capabilities: { supportDepartments: ['Support', '', 7, null], supportNoteDepartments: 'Support' },
      }),
    ).toMatchObject({ supportDepartments: ['Support'], supportNoteDepartments: [] });
  });
});

describe('staffAccountPermissions', () => {
  it('reads every account permission the API sends, the fields in form order', () => {
    expect(
      staffAccountPermissions({
        viewKycFiles: true,
        canPerformTransactionActions: true,
        canManageAccountAccess: true,
        accountAccessApplies: true,
        canMergeAccounts: true,
        canReactivateAccount: true,
        canEditUsedRef: true,
        canManageRiskStatus: true,
        editableUserDataFields: ['location', 'mail', 'firstname'],
        editableOrganizationFields: ['zip', 'name'],
        canShowResetRecommendation: true,
      }),
    ).toEqual({
      canPerformTransactionActions: true,
      canManageAccountAccess: true,
      accountAccessApplies: true,
      canMergeAccounts: true,
      canReactivateAccount: true,
      canEditUsedRef: true,
      canManageRiskStatus: true,
      editableUserDataFields: ['mail', 'firstname', 'location'],
      editableOrganizationFields: ['name', 'zip'],
      canShowResetRecommendation: true,
    });
  });

  it.each([
    ['no permissions', undefined],
    ['the read permissions of an older API only', { viewKycFiles: true, viewSupportIssues: true }],
  ])('grants nothing for %s (fail closed)', (_, permissions) => {
    expect(staffAccountPermissions(permissions)).toEqual(NO_ACCOUNT_PERMISSIONS);
  });

  it('drops unknown fields and reads non-lists and non-booleans as nothing', () => {
    expect(
      staffAccountPermissions({
        canPerformTransactionActions: 'true',
        canMergeAccounts: 'yes',
        editableUserDataFields: ['mail', 'birthday', 'mail'],
        editableOrganizationFields: 'name',
      }),
    ).toEqual({ ...NO_ACCOUNT_PERMISSIONS, editableUserDataFields: ['mail'] });
  });
});
