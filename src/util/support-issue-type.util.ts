import { SupportIssueType } from '@dfx.swiss/react';
import { customerKycCapabilities } from './customer-kyc-capability.util';

// The ticket type for security incidents. The pinned SDK does not declare this member of SupportIssueType yet; with an
// SDK that does, replace the constant with SupportIssueType.SECURITY_ISSUE.
export const SECURITY_ISSUE = 'SecurityIssue' as SupportIssueType;

/**
 * The ticket types the API takes from this user, in the order of the lists. An API that does not know the security type
 * refuses it, also as a filter, so it is offered only when the API signals it (`canCreateSecurityIssue` of /v2/user).
 */
export function supportIssueTypes(user: object | undefined): SupportIssueType[] {
  const types = Object.values(SupportIssueType).filter((type) => type !== SECURITY_ISSUE);
  return customerKycCapabilities(user).canCreateSecurityIssue ? [...types, SECURITY_ISSUE] : types;
}
