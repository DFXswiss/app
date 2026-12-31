const mockTypes: Record<string, string> = {};

jest.mock('@dfx.swiss/react', () => ({ SupportIssueType: mockTypes }));

import { SECURITY_ISSUE, supportIssueTypes } from 'src/util/support-issue-type.util';

const signalled = { capabilities: { canCreateSecurityIssue: true } };

describe('supportIssueTypes', () => {
  beforeEach(() => {
    Object.keys(mockTypes).forEach((key) => delete mockTypes[key]);
    Object.assign(mockTypes, { GENERIC_ISSUE: 'GenericIssue', BUG_REPORT: 'BugReport' });
  });

  it('adds the security type when the API signals it', () => {
    expect(supportIssueTypes(signalled)).toEqual(['GenericIssue', 'BugReport', SECURITY_ISSUE]);
  });

  it.each([
    ['no user', undefined],
    ['an older API without the field', { capabilities: {} }],
    ['an API that says off', { capabilities: { canCreateSecurityIssue: false } }],
    ['a malformed value', { capabilities: { canCreateSecurityIssue: 'true' } }],
  ])('leaves the security type out for %s', (_, user) => {
    expect(supportIssueTypes(user)).toEqual(['GenericIssue', 'BugReport']);
  });

  it('follows the signal also with an SDK that declares the type', () => {
    mockTypes.SECURITY_ISSUE = 'SecurityIssue';

    expect(supportIssueTypes(signalled)).toEqual(['GenericIssue', 'BugReport', 'SecurityIssue']);
    expect(supportIssueTypes({ capabilities: {} })).toEqual(['GenericIssue', 'BugReport']);
  });
});
