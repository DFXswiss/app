import { SupportIssueReason, SupportIssueType } from '@dfx.swiss/react';
import { IssueReasonLabels, IssueTypeLabels } from 'src/config/labels';
import type { SupportWaitTierKey } from 'src/hooks/support-dashboard.hook';

// The rendering helpers for turns, waiting times and statistics live in a dependency-free module; re-exported
// here so existing imports from 'support-helpers' keep working.
export * from './support-stats';

export function typeLabel(type: string): string {
  return IssueTypeLabels[type as SupportIssueType] ?? type;
}

/**
 * The issue types a form or a filter offers. `SECURITY_ISSUE`, new in the SDK, is left out: the API may not take tickets of
 * that type yet. A ticket that has the type still shows its label.
 */
export function offeredIssueTypes(): SupportIssueType[] {
  return Object.values(SupportIssueType).filter((type) => type !== SupportIssueType.SECURITY_ISSUE);
}

export function reasonLabel(reason: string): string {
  return IssueReasonLabels[reason as keyof typeof IssueReasonLabels] ?? reason;
}

// Reason label for list views: the catch-all "Other" is left blank so only specific reasons stand out.
export function listReasonLabel(reason: string): string {
  return reason === SupportIssueReason.OTHER ? '' : reasonLabel(reason);
}

// Badge classes for the most severe customer-waiting tier the API names (see highestWaitTier): red for 24h,
// yellow for 12h, neutral below that.
export function waitTierBadgeClasses(tier: SupportWaitTierKey | undefined): string {
  if (tier === '24h') return 'bg-dfxRed-100 text-white';
  if (tier === '12h') return 'bg-dfxYellow-500/20 text-dfxYellow-700';
  return 'bg-dfxGray-300 text-dfxGray-800';
}
