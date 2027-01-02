import { SupportIssueType } from '@dfx.swiss/react';
import { customerKycCapabilities } from './customer-kyc-capability.util';

/**
 * The ticket types the API takes from this user, in the order of the lists. An API that does not know the security type
 * refuses it, also as a filter, so it is offered only when the API signals it (`canCreateSecurityIssue` of /v2/user).
 */
export function supportIssueTypes(user: object | undefined): SupportIssueType[] {
  const { canCreateSecurityIssue } = customerKycCapabilities(user);
  return Object.values(SupportIssueType).filter(
    (type) => type !== SupportIssueType.SECURITY_ISSUE || canCreateSecurityIssue,
  );
}

/**
 * The chosen ticket type while the list still offers it, else the fallback: a choice made before the signal went away
 * is neither shown nor sent.
 */
export function offeredIssueType(user: object | undefined, chosen: string, fallback: string): string {
  return supportIssueTypes(user).some((type) => type === chosen) ? chosen : fallback;
}
