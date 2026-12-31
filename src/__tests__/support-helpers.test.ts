// Mock the label config so support-helpers does not pull in the real @dfx.swiss/react label tables.
jest.mock('src/config/labels', () => ({
  IssueReasonLabels: { Other: 'Other', TransactionMissing: 'Transaction missing' },
  IssueTypeLabels: { KycIssue: 'KYC issue' },
}));

// Mock @dfx.swiss/react to avoid ES module issues in jest.
jest.mock('@dfx.swiss/react', () => ({
  Department: {
    SUPPORT: 'Support',
    COMPLIANCE: 'Compliance',
    MARKETING: 'Marketing',
    COOPERATION: 'Cooperation',
  },
  UserRole: {
    ADMIN: 'Admin',
    SUPPORT: 'Support',
    COMPLIANCE: 'Compliance',
    MARKETING: 'Marketing',
    CUSTODY: 'Custody',
  },
  SupportIssueReason: {
    OTHER: 'Other',
    TRANSACTION_MISSING: 'TransactionMissing',
  },
  SupportIssueType: {
    GENERIC_ISSUE: 'GenericIssue',
    BUG_REPORT: 'BugReport',
    SECURITY_ISSUE: 'SecurityIssue',
  },
}));

import {
  listReasonLabel,
  offeredIssueTypes,
  reasonLabel,
  typeLabel,
  waitTierBadgeClasses,
} from 'src/util/support-helpers';

describe('listReasonLabel', () => {
  it('leaves the catch-all "Other" reason blank in list views', () => {
    expect(listReasonLabel('Other')).toBe('');
  });

  it('keeps specific reasons', () => {
    expect(listReasonLabel('TransactionMissing')).toBe('Transaction missing');
  });
});

describe('waitTierBadgeClasses', () => {
  it('shows the 24h tier in red and the 12h tier in yellow, neutral below', () => {
    expect(waitTierBadgeClasses('24h')).toContain('bg-dfxRed-100');
    expect(waitTierBadgeClasses('12h')).toContain('dfxYellow');
    expect(waitTierBadgeClasses('New')).toContain('bg-dfxGray-300');
    expect(waitTierBadgeClasses(undefined)).toContain('bg-dfxGray-300');
  });
});

describe('typeLabel / reasonLabel', () => {
  it('maps known keys and falls back to the raw value for unknown ones', () => {
    expect(typeLabel('KycIssue')).toBe('KYC issue');
    expect(typeLabel('SomethingNew')).toBe('SomethingNew');
    expect(reasonLabel('TransactionMissing')).toBe('Transaction missing');
    expect(reasonLabel('SomethingNew')).toBe('SomethingNew');
  });
});

describe('offeredIssueTypes', () => {
  it('leaves out the security type, which the API may not take yet', () => {
    expect(offeredIssueTypes()).toEqual(['GenericIssue', 'BugReport']);
  });
});
