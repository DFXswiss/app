// Unit tests for the shared support-issue table components: tab and filter controls, the row
// (reason subtitle, Unassigned marker, waiting badge vs. last-message date) and the grouped table
// with its folding Answered section.

jest.mock('@dfx.swiss/react', () => ({
  SupportIssueReason: { OTHER: 'Other' },
  SupportIssueType: {},
  Department: {},
  UserRole: {},
}));

jest.mock('src/contexts/settings.context', () => ({
  useSettingsContext: () => ({
    translate: (_ns: string, key: string) => key,
  }),
}));

jest.mock('src/config/labels', () => ({
  IssueReasonLabels: { Other: 'Other', TransactionMissing: 'Transaction missing' },
  IssueTypeLabels: { GenericIssue: 'General request' },
}));

jest.mock('src/util/compliance-helpers', () => ({
  formatDateTime: (value: string) => `dt:${value}`,
  formatDateTimeShort: (value: string) => `short:${value}`,
  statusBadge: (status: string) => <span data-testid={`status-${status}`}>{status}</span>,
}));

import { fireEvent, render, screen, within } from '@testing-library/react';
import { FilterSelect, GroupedIssueTable, IssueTable, TabButton } from 'src/components/support/issue-table';
import type { SupportIssueListItem } from 'src/hooks/support-dashboard.hook';

const HOUR_MS = 60 * 60 * 1000;

function hoursAgo(hours: number): string {
  return new Date(Date.now() - hours * HOUR_MS).toISOString();
}

function issue(partial: Partial<SupportIssueListItem> = {}): SupportIssueListItem {
  return {
    id: 1,
    uid: 'u1',
    type: 'GenericIssue',
    reason: 'Other',
    state: 'Created',
    name: 'Ticket',
    clerk: 'Jana',
    created: '2026-08-30T10:00:00Z',
    messageCount: 1,
    needsReply: true,
    unassigned: false,
    waitTiers: [],
    escalated: false,
    ...partial,
  };
}

function rowOf(name: string): HTMLElement {
  const row = screen.getByText(name).closest('tr');
  if (!row) throw new Error(`row "${name}" not found`);
  return row;
}

describe('TabButton', () => {
  it('renders the label, marks the active tab and forwards clicks', () => {
    const onClick = jest.fn();
    const { rerender } = render(<TabButton label="Open (3)" active onClick={onClick} />);
    const button = screen.getByRole('button', { name: 'Open (3)' });
    expect(button.className).toContain('border-b-2');

    fireEvent.click(button);
    expect(onClick).toHaveBeenCalledTimes(1);

    rerender(<TabButton label="Open (3)" active={false} onClick={onClick} />);
    expect(screen.getByRole('button', { name: 'Open (3)' }).className).not.toContain('border-b-2');
  });
});

describe('FilterSelect', () => {
  it('offers All plus the options and reports a change', () => {
    const onChange = jest.fn();
    render(
      <FilterSelect
        label="State"
        value=""
        onChange={onChange}
        options={[
          { value: 'Created', label: 'Created' },
          { value: 'Pending', label: 'Pending' },
        ]}
      />,
    );

    const select = screen.getByRole('combobox') as HTMLSelectElement;
    expect(
      within(select)
        .getAllByRole('option')
        .map((o) => o.textContent),
    ).toEqual(['All', 'Created', 'Pending']);

    fireEvent.change(select, { target: { value: 'Pending' } });
    expect(onChange).toHaveBeenCalledWith('Pending');
  });
});

describe('IssueTable', () => {
  it('shows the empty hint without issues', () => {
    render(<IssueTable issues={[]} showDepartment onRowClick={jest.fn()} />);
    expect(screen.getByText('No issues found')).toBeInTheDocument();
  });

  it('renders the header with and without the department column', () => {
    const { rerender } = render(<IssueTable issues={[issue()]} showDepartment onRowClick={jest.fn()} />);
    expect(screen.getByRole('columnheader', { name: 'Dept' })).toBeInTheDocument();
    expect(screen.queryByRole('columnheader', { name: 'Reason' })).not.toBeInTheDocument();
    expect(screen.queryByRole('columnheader', { name: 'Created' })).not.toBeInTheDocument();

    rerender(<IssueTable issues={[issue()]} showDepartment={false} onRowClick={jest.fn()} />);
    expect(screen.queryByRole('columnheader', { name: 'Dept' })).not.toBeInTheDocument();
  });

  it('shows the App column with the ticket source or a dash only when asked to', () => {
    const issues = [
      issue({ id: 1, name: 'From RealUnit', source: 'RealUnit' }),
      issue({ id: 2, name: 'From DFX', source: 'DFX' }),
      issue({ id: 3, name: 'Without source', source: undefined, lastMessageDate: '2026-09-01T10:00:00Z' }),
    ];
    const { rerender } = render(
      <IssueTable issues={issues} showDepartment={false} showSource onRowClick={jest.fn()} />,
    );

    expect(screen.getByRole('columnheader', { name: 'App' })).toBeInTheDocument();
    expect(within(rowOf('From RealUnit')).getByText('RealUnit')).toBeInTheDocument();
    expect(within(rowOf('From DFX')).getByText('DFX')).toBeInTheDocument();
    expect(within(rowOf('Without source')).getByText('-')).toBeInTheDocument();

    rerender(<IssueTable issues={issues} showDepartment={false} onRowClick={jest.fn()} />);
    expect(screen.queryByRole('columnheader', { name: 'App' })).not.toBeInTheDocument();
    expect(within(rowOf('From RealUnit')).queryByText('RealUnit')).not.toBeInTheDocument();
    expect(within(rowOf('Without source')).queryByText('-')).not.toBeInTheDocument();
  });

  it('shows at most two origins below the name, counts the rest and names all of them', () => {
    render(
      <IssueTable
        issues={[
          issue({ id: 1, name: 'One origin', customerOrigins: ['Orchid'] }),
          issue({ id: 2, name: 'Two origins', customerOrigins: ['Orchid', 'Tulip'] }),
          issue({ id: 3, name: 'Four origins', customerOrigins: ['Orchid', 'Tulip', 'Acacia', 'Birch'] }),
        ]}
        showDepartment={false}
        showCustomerOrigins
        onRowClick={jest.fn()}
      />,
    );

    const originsOf = (name: string): HTMLElement => within(rowOf(name)).getByRole('img');
    expect(originsOf('One origin').textContent).toBe('Orchid');
    expect(originsOf('One origin')).toHaveAccessibleName('Origin: Orchid');
    expect(originsOf('Two origins').textContent).toBe('OrchidTulip');
    expect(originsOf('Four origins').textContent).toBe('OrchidTulip+2');
    expect(originsOf('Four origins')).toHaveAccessibleName('Origin: Orchid, Tulip, Acacia, Birch');
    expect(originsOf('Four origins')).toHaveAttribute('title', 'Origin: Orchid, Tulip, Acacia, Birch');
    // The name keeps an element of its own, so it is found by its exact text beside the origins.
    expect(screen.getByText('Four origins').textContent).toBe('Four origins');
    expect(originsOf('Four origins').closest('td')).toBe(screen.getByText('Four origins').closest('td'));
  });

  it('shows the star of a VIP customer before the name and the origins below it', () => {
    render(
      <IssueTable
        issues={[issue({ name: 'VIP with origin', isVipCustomer: true, customerOrigins: ['Orchid'] })]}
        showDepartment={false}
        showCustomerOrigins
        onRowClick={jest.fn()}
      />,
    );

    const [star, origins, ...others] = within(rowOf('VIP with origin')).getAllByRole('img');
    expect(others).toHaveLength(0);
    expect(star).toHaveAccessibleName('VIP customer');
    expect(origins).toHaveAccessibleName('Origin: Orchid');
    // The star stands on the line of the name, the origins on the next one.
    const nameLine = screen.getByText('VIP with origin');
    expect(star.parentElement).toBe(nameLine);
    expect(star.nextSibling?.textContent).toBe('VIP with origin');
    expect(nameLine.nextElementSibling).toBe(origins);
  });

  it('shows the name alone without origins and while not asked to show them', () => {
    const issues = [
      issue({ id: 1, name: 'Without field' }),
      issue({ id: 2, name: 'Empty field', customerOrigins: [] }),
      issue({ id: 3, name: 'With origin', customerOrigins: ['Orchid'] }),
    ];
    const { rerender } = render(
      <IssueTable issues={issues} showDepartment={false} showCustomerOrigins onRowClick={jest.fn()} />,
    );

    expect(screen.getAllByRole('img')).toHaveLength(1);
    expect(screen.getByText('Without field').innerHTML).toBe('Without field');
    expect(screen.getByText('Empty field').innerHTML).toBe('Empty field');

    rerender(<IssueTable issues={issues} showDepartment={false} onRowClick={jest.fn()} />);
    expect(screen.getByText('With origin').innerHTML).toBe('With origin');
  });

  it('shows the type label, hides the Other reason and keeps specific reasons as subtitle', () => {
    render(
      <IssueTable
        issues={[
          issue({ id: 1, name: 'Other reason', reason: 'Other' }),
          issue({ id: 2, name: 'Specific reason', reason: 'TransactionMissing' }),
        ]}
        showDepartment={false}
        onRowClick={jest.fn()}
      />,
    );

    expect(within(rowOf('Other reason')).getByText('General request')).toBeInTheDocument();
    expect(within(rowOf('Other reason')).queryByText('Other')).not.toBeInTheDocument();
    expect(within(rowOf('Specific reason')).getByText('Transaction missing')).toBeInTheDocument();
  });

  it('marks the tickets the API names unassigned as Unassigned', () => {
    render(
      <IssueTable
        issues={[
          issue({ id: 1, name: 'No clerk', clerk: undefined, unassigned: true }),
          issue({ id: 2, name: 'Bot clerk', clerk: 'AutoResponder', unassigned: true }),
          issue({ id: 3, name: 'Has clerk', clerk: 'Jana', unassigned: false }),
        ]}
        showDepartment={false}
        onRowClick={jest.fn()}
      />,
    );

    expect(within(rowOf('No clerk')).getByText('Unassigned')).toBeInTheDocument();
    expect(within(rowOf('Bot clerk')).getByText('Unassigned')).toBeInTheDocument();
    expect(within(rowOf('Has clerk')).getByText('Jana')).toBeInTheDocument();
    expect(within(rowOf('Has clerk')).queryByText('Unassigned')).not.toBeInTheDocument();
  });

  it('renders the department or a dash, the state badge and the message count', () => {
    render(
      <IssueTable
        issues={[
          issue({ id: 1, name: 'With dept', department: 'Compliance', state: 'Pending', messageCount: 7 }),
          issue({ id: 2, name: 'Without dept', department: undefined, lastMessageDate: '2026-09-01T10:00:00Z' }),
        ]}
        showDepartment
        onRowClick={jest.fn()}
      />,
    );

    const withDept = rowOf('With dept');
    expect(within(withDept).getByText('Compliance')).toBeInTheDocument();
    expect(within(withDept).getByTestId('status-Pending')).toBeInTheDocument();
    expect(within(withDept).getByText('7')).toBeInTheDocument();
    expect(within(rowOf('Without dept')).getByText('-')).toBeInTheDocument();
  });

  it('never shows a waiting badge on paged tabs, only the short last-message date or a dash', () => {
    render(
      <IssueTable
        issues={[
          issue({
            id: 1,
            name: 'Customer last',
            lastMessageAuthor: 'Customer',
            lastMessageDate: hoursAgo(30),
            customerWaitingSince: hoursAgo(30),
            waitTiers: ['12h', '24h'],
            escalated: true,
          }),
          issue({ id: 2, name: 'No message', lastMessageDate: undefined, messageCount: 0 }),
        ]}
        showDepartment={false}
        onRowClick={jest.fn()}
      />,
    );

    expect(within(rowOf('Customer last')).queryByText(/^Waiting/)).not.toBeInTheDocument();
    expect(within(rowOf('Customer last')).getByText(/^short:/)).toBeInTheDocument();
    expect(within(rowOf('No message')).getByText('-')).toBeInTheDocument();
  });

  it('puts both timestamps into the row tooltip, the creation date alone without a message', () => {
    render(
      <IssueTable
        issues={[
          issue({ id: 1, name: 'With message', lastMessageDate: '2026-09-01T10:00:00Z' }),
          issue({ id: 2, name: 'Without message', lastMessageDate: undefined }),
        ]}
        showDepartment={false}
        onRowClick={jest.fn()}
      />,
    );

    expect(within(rowOf('With message')).getByTitle(/Last message: dt:2026-09-01T10:00:00Z/)).toBeInTheDocument();
    expect(within(rowOf('With message')).getByTitle(/Created: dt:2026-08-30T10:00:00Z/)).toBeInTheDocument();
    const withoutTitle = within(rowOf('Without message'))
      .getByTitle(/Created:/)
      .getAttribute('title');
    expect(withoutTitle).toBe('Created: dt:2026-08-30T10:00:00Z');
  });

  it('forwards a row click with the issue', () => {
    const onRowClick = jest.fn();
    const clicked = issue({ id: 42, name: 'Click me' });
    render(<IssueTable issues={[clicked]} showDepartment={false} onRowClick={onRowClick} />);

    fireEvent.click(screen.getByText('Click me'));
    expect(onRowClick).toHaveBeenCalledWith(clicked);
  });
});

describe('VIP customer', () => {
  const issues = [
    issue({ id: 1, name: 'From VIP', isVipCustomer: true }),
    issue({ id: 2, name: 'Not VIP', isVipCustomer: false }),
    issue({ id: 3, name: 'Older API' }),
  ];

  function expectStarOnlyForVip(): void {
    const star = within(rowOf('From VIP')).getByRole('img', { name: 'VIP customer' });
    expect(star.nextSibling?.textContent).toBe('From VIP');
    expect(within(rowOf('Not VIP')).queryByRole('img')).not.toBeInTheDocument();
    expect(within(rowOf('Older API')).queryByRole('img')).not.toBeInTheDocument();
  }

  it('puts the star before the name in the paged table', () => {
    render(<IssueTable issues={issues} showDepartment onRowClick={jest.fn()} />);
    expectStarOnlyForVip();
  });

  it('puts the star before the name in the grouped table', () => {
    render(
      <GroupedIssueTable groups={{ needsReply: issues, answered: [] }} showDepartment={false} onRowClick={jest.fn()} />,
    );
    expectStarOnlyForVip();
  });
});

describe('GroupedIssueTable', () => {
  it('shows the empty hint when both groups are empty', () => {
    render(<GroupedIssueTable groups={{ needsReply: [], answered: [] }} showDepartment onRowClick={jest.fn()} />);
    expect(screen.getByText('No issues found')).toBeInTheDocument();
  });

  it('shows the waiting time with the colour of the most severe tier the API names', () => {
    const waiting = (hours: number): Partial<SupportIssueListItem> => ({
      lastMessageAuthor: 'Customer',
      lastMessageDate: hoursAgo(hours),
      customerWaitingSince: hoursAgo(hours),
    });
    render(
      <GroupedIssueTable
        groups={{
          needsReply: [
            issue({ id: 1, name: 'Fresh', ...waiting(0.5), waitTiers: ['New'] }),
            issue({ id: 2, name: 'Half day', ...waiting(13), waitTiers: ['12h'] }),
            issue({ id: 3, name: 'Escalated', ...waiting(30), waitTiers: ['12h', '24h'], escalated: true }),
            issue({ id: 4, name: 'No message yet', lastMessageAuthor: undefined, lastMessageDate: undefined }),
          ],
          answered: [],
        }}
        showDepartment={false}
        onRowClick={jest.fn()}
      />,
    );

    expect(screen.getByText('Awaiting reply (4)')).toBeInTheDocument();
    expect(within(rowOf('Fresh')).getByText('Waiting 30m').className).toContain('bg-dfxGray-300');
    expect(within(rowOf('Half day')).getByText('Waiting 13h').className).toContain('dfxYellow');
    expect(within(rowOf('Escalated')).getByText('Waiting 1d 6h').className).toContain('bg-dfxRed-100');
    expect(within(rowOf('No message yet')).getByText('-')).toBeInTheDocument();
  });

  it('folds Answered while tickets await a reply and unfolds it on click', () => {
    render(
      <GroupedIssueTable
        groups={{
          needsReply: [issue({ id: 1, name: 'Needs reply', lastMessageAuthor: 'Customer' })],
          answered: [issue({ id: 2, name: 'Answered ticket', lastMessageAuthor: 'Jana' })],
        }}
        showDepartment={false}
        onRowClick={jest.fn()}
      />,
    );

    const header = screen.getByRole('button', { name: /Answered \(1\)/ });
    expect(header).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText('Answered ticket')).not.toBeInTheDocument();

    fireEvent.click(header);
    expect(screen.getByRole('button', { name: /Answered \(1\)/ })).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText('Answered ticket')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Answered \(1\)/ }));
    expect(screen.queryByText('Answered ticket')).not.toBeInTheDocument();
  });

  it('keeps Answered open while nothing awaits a reply and the Awaiting header is not a button', () => {
    const onRowClick = jest.fn();
    const answered = issue({ id: 2, name: 'Answered ticket', lastMessageAuthor: 'Jana' });
    render(
      <GroupedIssueTable groups={{ needsReply: [], answered: [answered] }} showDepartment onRowClick={onRowClick} />,
    );

    expect(screen.queryByText(/Awaiting reply/)).not.toBeInTheDocument();
    expect(screen.getByText('Answered ticket')).toBeInTheDocument();

    fireEvent.click(screen.getByText('Answered ticket'));
    expect(onRowClick).toHaveBeenCalledWith(answered);
  });

  it('spans the section headers over the six columns plus the App and Dept columns it shows', () => {
    const groups = { needsReply: [issue({ id: 1, name: 'Needs reply', source: 'RealUnit' })], answered: [] };
    const header = (): HTMLElement | null => screen.getByText('Awaiting reply (1)').closest('td');
    const headerCells = (): number => screen.getAllByRole('columnheader').length;
    const { rerender } = render(<GroupedIssueTable groups={groups} showDepartment showSource onRowClick={jest.fn()} />);

    expect(screen.getByRole('columnheader', { name: 'App' })).toBeInTheDocument();
    expect(within(rowOf('Needs reply')).getByText('RealUnit')).toBeInTheDocument();
    expect(headerCells()).toBe(8);
    expect(header()).toHaveAttribute('colspan', '8');

    rerender(<GroupedIssueTable groups={groups} showDepartment={false} showSource onRowClick={jest.fn()} />);
    expect(headerCells()).toBe(7);
    expect(header()).toHaveAttribute('colspan', '7');

    rerender(<GroupedIssueTable groups={groups} showDepartment onRowClick={jest.fn()} />);
    expect(headerCells()).toBe(7);
    expect(header()).toHaveAttribute('colspan', '7');

    rerender(<GroupedIssueTable groups={groups} showDepartment={false} onRowClick={jest.fn()} />);
    expect(screen.queryByRole('columnheader', { name: 'App' })).not.toBeInTheDocument();
    expect(headerCells()).toBe(6);
    expect(header()).toHaveAttribute('colspan', '6');
  });

  it('shows the origins of a customer in both sections only when asked to', () => {
    const groups = {
      needsReply: [issue({ id: 1, name: 'Needs reply', customerOrigins: ['Orchid'] })],
      answered: [issue({ id: 2, name: 'Answered ticket', customerOrigins: ['Tulip'] })],
    };
    const { rerender } = render(
      <GroupedIssueTable groups={groups} showDepartment={false} showCustomerOrigins onRowClick={jest.fn()} />,
    );
    fireEvent.click(screen.getByRole('button', { name: /Answered \(1\)/ }));

    expect(within(rowOf('Needs reply')).getByRole('img', { name: 'Origin: Orchid' })).toBeInTheDocument();
    expect(within(rowOf('Answered ticket')).getByRole('img', { name: 'Origin: Tulip' })).toBeInTheDocument();

    rerender(<GroupedIssueTable groups={groups} showDepartment={false} onRowClick={jest.fn()} />);
    expect(screen.queryByRole('img')).not.toBeInTheDocument();
  });

  it('renders the Awaiting header without toggle semantics', () => {
    render(
      <GroupedIssueTable
        groups={{ needsReply: [issue({ id: 1, name: 'Needs reply', lastMessageAuthor: 'Customer' })], answered: [] }}
        showDepartment={false}
        onRowClick={jest.fn()}
      />,
    );

    expect(screen.queryByRole('button', { name: /Awaiting reply/ })).not.toBeInTheDocument();
    expect(screen.getByText('Awaiting reply (1)')).toBeInTheDocument();
  });
});
