import type { SupportIssueListItem } from '../hooks/support-dashboard.hook';
import {
  countOpenIssueGroups,
  customerWaitingHours,
  formatElapsed,
  groupOpenIssues,
  highestWaitTier,
  hoursSince,
  lastActivity,
  trendLabel,
  waitTiersOf,
} from '../util/support-stats';

const NOW = new Date('2026-06-18T12:00:00Z');

function hoursAgo(h: number): string {
  return new Date(NOW.getTime() - h * 60 * 60 * 1000).toISOString();
}

// The turn fields come from the API; a ticket defaults to "our turn, nobody waits yet".
function issue(partial: Partial<SupportIssueListItem>): SupportIssueListItem {
  return {
    id: 1,
    uid: 'u1',
    type: 'TransactionIssue',
    reason: 'Other',
    state: 'Pending',
    name: 'Test',
    created: NOW.toISOString(),
    messageCount: 1,
    needsReply: true,
    unassigned: false,
    waitTiers: [],
    escalated: false,
    ...partial,
  };
}

describe('support-stats elapsed time', () => {
  it('computes hoursSince from string and Date with an explicit now', () => {
    expect(hoursSince(hoursAgo(5), NOW)).toBeCloseTo(5);
    expect(hoursSince(new Date(hoursAgo(3)), NOW)).toBeCloseTo(3);
  });

  it('defaults hoursSince now to the current time', () => {
    const threeHoursAgo = new Date(Date.now() - 3 * 60 * 60 * 1000).toISOString();
    expect(hoursSince(threeHoursAgo)).toBeCloseTo(3, 0);
  });

  it('formats elapsed hours across minute, hour, and day paths', () => {
    expect(formatElapsed(0)).toBe('1m');
    expect(formatElapsed(0.5)).toBe('30m');
    expect(formatElapsed(5)).toBe('5h');
    expect(formatElapsed(26)).toBe('1d 2h');
    expect(formatElapsed(48)).toBe('2d');
  });
});

describe('support-stats customer waiting', () => {
  it('shows the waiting time since the moment the API names', () => {
    expect(customerWaitingHours(issue({ customerWaitingSince: hoursAgo(25) }), NOW)).toBeCloseTo(25);
    expect(customerWaitingHours(issue({ customerWaitingSince: hoursAgo(5) }), NOW)).toBeCloseTo(5);
  });

  it('returns null while the API names no waiting time (the customer’s turn)', () => {
    expect(customerWaitingHours(issue({ needsReply: false, lastMessageDate: hoursAgo(40) }), NOW)).toBeNull();
    expect(customerWaitingHours(issue({ customerWaitingSince: undefined }), NOW)).toBeNull();
  });

  it('defaults customerWaitingHours now to the current time', () => {
    const threeHoursAgo = new Date(Date.now() - 3 * 60 * 60 * 1000).toISOString();
    expect(customerWaitingHours(issue({ customerWaitingSince: threeHoursAgo }))).toBeCloseTo(3, 0);
  });

  it('takes the most severe of the tiers the API lists, nothing without one', () => {
    expect(highestWaitTier(issue({ waitTiers: ['12h', '24h'] }))).toBe('24h');
    expect(highestWaitTier(issue({ waitTiers: ['New'] }))).toBe('New');
    expect(highestWaitTier(issue({ waitTiers: [] }))).toBeUndefined();
  });

  it('reads no tier from a row of an API without the turn fields', () => {
    const oldRow: Partial<SupportIssueListItem> = issue({});
    delete oldRow.needsReply;
    delete oldRow.unassigned;
    delete oldRow.waitTiers;
    delete oldRow.escalated;
    const row = oldRow as SupportIssueListItem;

    expect(waitTiersOf(row)).toEqual([]);
    expect(highestWaitTier(row)).toBeUndefined();
    expect(customerWaitingHours(row, NOW)).toBeNull();
    expect(waitTiersOf(issue({ waitTiers: ['12h'] }))).toEqual(['12h']);
  });
});

describe('support-stats trendLabel', () => {
  it('formats the day label in Swiss notation regardless of the interface language', () => {
    expect(trendLabel('2026-06-18', 'day', 'en-US')).toBe('18.06.');
    expect(trendLabel('2026-06-18', 'day', 'de-CH')).toBe('18.06.');
  });

  it('translates the month name into the interface language', () => {
    expect(trendLabel('2026-06', 'month', 'en-US')).toBe('Jun');
    expect(trendLabel('2026-06', 'month', 'fr-FR')).toBe('juin');
    expect(trendLabel('2026-06', 'month', 'it-IT')).toBe('giu');
  });
});

describe('groupOpenIssues', () => {
  it('puts the tickets the API marks as needing a reply first, newest on top, regardless of state', () => {
    const groups = groupOpenIssues([
      issue({ id: 1, state: 'Pending', needsReply: true, lastMessageDate: '2026-08-30T11:00:00Z' }),
      issue({ id: 2, state: 'Created', needsReply: true, lastMessageDate: '2026-08-31T09:00:00Z' }),
      issue({ id: 3, state: 'Created', needsReply: false, lastMessageDate: '2026-08-31T10:00:00Z' }),
    ]);

    expect(groups.needsReply.map((i) => i.id)).toEqual([2, 1]);
    expect(groups.answered.map((i) => i.id)).toEqual([3]);
    expect(countOpenIssueGroups(groups)).toBe(3);
  });

  it('sorts answered tickets by last message, not by creation date, and ignores the state', () => {
    const groups = groupOpenIssues([
      issue({
        id: 1,
        state: 'Pending',
        created: '2026-08-30T10:00:00Z',
        needsReply: false,
        lastMessageDate: '2026-08-30T11:00:00Z',
      }),
      issue({
        id: 2,
        state: 'Created',
        created: '2026-08-28T10:00:00Z',
        needsReply: false,
        lastMessageDate: '2026-08-31T09:00:00Z',
      }),
    ]);

    expect(groups.needsReply).toEqual([]);
    // ticket 2 was created earlier but has the more recent message, so it comes first
    expect(groups.answered.map((i) => i.id)).toEqual([2, 1]);
  });

  it('falls back to the creation date for tickets without a message', () => {
    const groups = groupOpenIssues([
      issue({ id: 1, created: '2026-08-28T10:00:00Z', needsReply: false }),
      issue({ id: 2, created: '2026-08-27T10:00:00Z', needsReply: false, lastMessageDate: '2026-08-29T10:00:00Z' }),
      issue({ id: 3, created: '2026-08-30T10:00:00Z', needsReply: false }),
    ]);

    expect(groups.answered.map((i) => i.id)).toEqual([3, 2, 1]);
    expect(lastActivity(issue({ created: '2026-08-28T10:00:00Z' }))).toBe(Date.parse('2026-08-28T10:00:00Z'));
  });

  it('applies the state filter before grouping, to both groups', () => {
    const groups = groupOpenIssues(
      [
        issue({ id: 1, state: 'Pending', needsReply: true, lastMessageDate: '2026-08-30T11:00:00Z' }),
        issue({ id: 2, state: 'Created', needsReply: true, lastMessageDate: '2026-08-31T09:00:00Z' }),
        issue({ id: 3, state: 'Created', needsReply: false }),
        issue({ id: 4, state: 'Pending', needsReply: false }),
      ],
      'Created',
    );

    expect(groups.needsReply.map((i) => i.id)).toEqual([2]);
    expect(groups.answered.map((i) => i.id)).toEqual([3]);
    expect(countOpenIssueGroups(groups)).toBe(2);
  });

  it('returns empty groups and a zero count for an empty input', () => {
    const groups = groupOpenIssues([]);
    expect(groups).toEqual({ needsReply: [], answered: [] });
    expect(countOpenIssueGroups(groups)).toBe(0);
  });

  it('treats an empty-string stateFilter as no filter', () => {
    const groups = groupOpenIssues(
      [issue({ id: 1, state: 'Pending', needsReply: false }), issue({ id: 2, state: 'Created', needsReply: false })],
      '',
    );

    expect(groups.answered.map((i) => i.id).sort()).toEqual([1, 2]);
    expect(countOpenIssueGroups(groups)).toBe(2);
  });
});
