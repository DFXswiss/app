jest.mock('@dfx.swiss/react', () => ({
  SupportIssueType: { GENERIC_ISSUE: 'GenericIssue', BUG_REPORT: 'BugReport', SECURITY_ISSUE: 'SecurityIssue' },
}));

import { offeredIssueType, supportIssueTypes } from 'src/util/support-issue-type.util';

const signalled = { capabilities: { canCreateSecurityIssue: true } };

describe('supportIssueTypes', () => {
  it('holds the security type when the API signals it', () => {
    expect(supportIssueTypes(signalled)).toEqual(['GenericIssue', 'BugReport', 'SecurityIssue']);
  });

  it.each([
    ['no user', undefined],
    ['an older API without the field', { capabilities: {} }],
    ['an API that says off', { capabilities: { canCreateSecurityIssue: false } }],
    ['a malformed value', { capabilities: { canCreateSecurityIssue: 'true' } }],
  ])('leaves the security type out for %s', (_, user) => {
    expect(supportIssueTypes(user)).toEqual(['GenericIssue', 'BugReport']);
  });
});

describe('offeredIssueType', () => {
  it('keeps a choice the list offers', () => {
    expect(offeredIssueType(signalled, 'SecurityIssue', '')).toBe('SecurityIssue');
    expect(offeredIssueType(undefined, 'BugReport', '')).toBe('BugReport');
  });

  it('takes the fallback for a choice the list does not offer', () => {
    expect(offeredIssueType({ capabilities: {} }, 'SecurityIssue', 'GenericIssue')).toBe('GenericIssue');
    expect(offeredIssueType(signalled, '', '')).toBe('');
  });
});
