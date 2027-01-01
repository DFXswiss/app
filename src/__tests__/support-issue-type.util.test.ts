jest.mock('@dfx.swiss/react', () => ({ SupportIssueType: { SECURITY_ISSUE: 'SecurityIssue' } }));

import { SupportIssueType } from '@dfx.swiss/react';
import { SECURITY_ISSUE, supportIssueTypes } from 'src/util/support-issue-type.util';

const sdkTypes = SupportIssueType as unknown as Record<string, string>;
const signalled = { capabilities: { canCreateSecurityIssue: true } };

describe('supportIssueTypes', () => {
  beforeEach(() => {
    Object.keys(sdkTypes).forEach((key) => delete sdkTypes[key]);
    Object.assign(sdkTypes, { GENERIC_ISSUE: 'GenericIssue', BUG_REPORT: 'BugReport' });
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
    sdkTypes.SECURITY_ISSUE = 'SecurityIssue';

    expect(supportIssueTypes(signalled)).toEqual(['GenericIssue', 'BugReport', 'SecurityIssue']);
    expect(supportIssueTypes({ capabilities: {} })).toEqual(['GenericIssue', 'BugReport']);
  });
});
