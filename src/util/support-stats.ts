// Rendering helpers of the support dashboard. The API decides whose turn a ticket is, the customer-waiting tiers,
// the escalation and the ticket statistics (DFXswiss/backend support-issue-sla.ts and support-issue-statistics.ts);
// this module only formats and orders what it answers.
import type {
  SupportIssueListItem,
  SupportStatBucket,
  SupportStatisticsDto,
  SupportWaitTierKey,
} from 'src/hooks/support-dashboard.hook';

// Author marker the backend stamps on customer messages (mirrors `CustomerAuthor` in DFXswiss/backend); the message
// list renders the customer's bubbles with it.
export const CustomerAuthor = 'Customer';

export type StatGranularity = SupportStatisticsDto['granularity'];
export type TicketBucket = SupportStatBucket;
export type TicketStatistics = SupportStatisticsDto;

const HOUR_MS = 60 * 60 * 1000;

export function hoursSince(date: string | Date, now: Date = new Date()): number {
  return (now.getTime() - new Date(date).getTime()) / HOUR_MS;
}

// Hours the customer has been waiting for a reply, counted from the time the API names, or null while it is the
// customer's turn. Shown as elapsed time only; the tiers come with the ticket.
export function customerWaitingHours(issue: SupportIssueListItem, now: Date = new Date()): number | null {
  return issue.customerWaitingSince ? hoursSince(issue.customerWaitingSince, now) : null;
}

// The waiting tiers of a ticket row. A row of an API without the turn fields has none, so the row shows no tier and
// counts in no tier instead of failing the screen.
export function waitTiersOf(issue: SupportIssueListItem): SupportWaitTierKey[] {
  return Array.isArray(issue.waitTiers) ? issue.waitTiers : [];
}

// The most severe waiting tier of a ticket: the API lists them in ascending severity.
export function highestWaitTier(issue: SupportIssueListItem): SupportWaitTierKey | undefined {
  const tiers = waitTiersOf(issue);
  return tiers[tiers.length - 1];
}

// Human-friendly "2d 4h" / "5h" / "20m" elapsed string.
export function formatElapsed(hours: number): string {
  if (hours < 1) return `${Math.max(1, Math.round(hours * 60))}m`;
  if (hours < 24) return `${Math.floor(hours)}h`;
  const days = Math.floor(hours / 24);
  const rest = Math.floor(hours % 24);
  return rest > 0 ? `${days}d ${rest}h` : `${days}d`;
}

// --- Open-ticket grouping ---

export interface OpenIssueGroups {
  needsReply: SupportIssueListItem[]; // our turn
  answered: SupportIssueListItem[]; // the customer's turn
}

// Timestamp of the latest activity on a ticket: its last message, or its creation while it has none.
export function lastActivity(issue: SupportIssueListItem): number {
  return new Date(issue.lastMessageDate ?? issue.created).getTime();
}

// Splits an open-ticket list into the two dashboard sections by the API's `needsReply`: tickets that need our reply
// first, then the ones we answered. Both are sorted by latest activity (newest on top), so the order matches the
// "Last Msg" column the clerk sees. An optional state filter narrows the list beforehand.
export function groupOpenIssues(issues: SupportIssueListItem[], stateFilter = ''): OpenIssueGroups {
  const filtered = stateFilter ? issues.filter((i) => i.state === stateFilter) : issues;
  const byLastActivity = (a: SupportIssueListItem, b: SupportIssueListItem): number =>
    lastActivity(b) - lastActivity(a);

  return {
    needsReply: filtered.filter((i) => i.needsReply).sort(byLastActivity),
    answered: filtered.filter((i) => !i.needsReply).sort(byLastActivity),
  };
}

export function countOpenIssueGroups(groups: OpenIssueGroups): number {
  return groups.needsReply.length + groups.answered.length;
}

// --- Statistics ---

// Turns a stable bucket key ("YYYY-MM-DD" / "YYYY-MM") into a display label. The numeric day label
// is notation and stays Swiss; a month name is a word and follows the interface language.
export function trendLabel(stableKey: string, granularity: StatGranularity, locale: string): string {
  const [y, m, d] = stableKey.split('-').map(Number);
  return granularity === 'day'
    ? new Date(y, m - 1, d).toLocaleDateString('de-CH', { day: '2-digit', month: '2-digit' })
    : new Date(y, m - 1, 1).toLocaleString(locale, { month: 'short' });
}
