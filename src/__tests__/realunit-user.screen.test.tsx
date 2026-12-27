// Component tests for RealunitUserScreen: the account summary of one RealUnit address (details, balance history and
// paged on-chain history). The RealUnit context is mocked so each test sets what the API returned.

const mockCopy = jest.fn();
const mockFetchAccountSummary = jest.fn();
const mockFetchAccountHistory = jest.fn();
const mockFetchTokenPrice = jest.fn();
const mockParams: { address?: string } = { address: '0xholder' };
let mockContext: Record<string, unknown> = {};

jest.mock('@dfx.swiss/react-components', () => ({
  IconColor: { GRAY: 'gray' },
  SpinnerSize: { SM: 'sm', LG: 'lg' },
  StyledButtonWidth: { MIN: 'min' },
  StyledLoadingSpinner: ({ size }: { size?: string }) => <div data-testid={`spinner-${size}`} />,
  StyledButton: ({ label, onClick, disabled }: { label: string; onClick: () => void; disabled?: boolean }) => (
    <button type="button" onClick={onClick} disabled={disabled}>
      {label}
    </button>
  ),
  CopyButton: ({ onCopy }: { onCopy: () => void }) => (
    <button type="button" aria-label="copy" onClick={onCopy}>
      copy
    </button>
  ),
}));

jest.mock('src/components/realunit/balance-chart', () => ({
  BalanceMetric: { REALU: 'realu', CHF: 'chf' },
  BalanceChart: ({ metric, historicalBalances }: { metric: string; historicalBalances: unknown[] }) => (
    <div data-testid="balance-chart" data-metric={metric} data-points={historicalBalances.length} />
  ),
}));

jest.mock('src/components/safe/button-group', () => ({
  ButtonGroupSize: { SM: 'sm' },
  ButtonGroup: ({
    items,
    onClick,
    buttonLabel,
  }: {
    items: string[];
    onClick: (item: string) => void;
    buttonLabel: (item: string) => string;
  }) => (
    <div data-testid="metric-group">
      {items.map((item) => (
        <button key={item} type="button" onClick={() => onClick(item)}>
          {`metric:${buttonLabel(item)}`}
        </button>
      ))}
    </div>
  ),
}));

jest.mock('react-router-dom', () => ({
  useParams: () => mockParams,
}));

jest.mock('src/contexts/realunit.context', () => ({
  useRealunitContext: () => mockContext,
}));

jest.mock('src/contexts/settings.context', () => ({
  useSettingsContext: () => ({ translate: (_ns: string, key: string) => key }),
}));

jest.mock('src/hooks/clipboard.hook', () => ({
  useClipboard: () => ({ copy: mockCopy }),
}));

jest.mock('src/hooks/layout-config.hook', () => ({
  useLayoutOptions: () => undefined,
}));

jest.mock('src/util/utils', () => ({
  blankedAddress: (address: string) => `short:${address}`,
  formatCurrency: (value: number) => `chf:${value}`,
  formatSwissDateTimeWithSeconds: (value: string) => `date:${value}`,
}));

import { fireEvent, render, screen, within } from '@testing-library/react';
import RealunitUserScreen from 'src/screens/realunit-user.screen';

const summary = {
  address: '0xholder',
  addressType: 1,
  balance: '10',
  lastUpdated: '2026-12-01T10:00:00Z',
  historicalBalances: [
    { balance: '5', timestamp: '2026-11-01T00:00:00Z' },
    { balance: '10', timestamp: '2026-12-01T00:00:00Z' },
  ],
};

const pageInfo = { startCursor: 'start-1', endCursor: 'end-1', hasNextPage: true, hasPreviousPage: false };

const history = {
  address: '0xholder',
  addressType: 1,
  totalCount: 4,
  pageInfo,
  history: [
    {
      timestamp: '2026-12-01T10:00:00Z',
      eventType: 'Transfer',
      txHash: '0xhash1',
      transfer: { from: '0xfrom', to: '0xto', value: '3.456' },
    },
    {
      timestamp: '2026-12-02T10:00:00Z',
      eventType: 'Approval',
      txHash: '',
      approval: { spender: '0xspender', value: '7' },
    },
    {
      timestamp: '2026-12-03T10:00:00Z',
      eventType: 'TokensDeclaredInvalid',
      txHash: '0xhash3',
      tokensDeclaredInvalid: { amount: '2', message: 'invalid' },
    },
    {
      timestamp: '2026-12-04T10:00:00Z',
      eventType: 'AddressTypeUpdate',
      txHash: '0xhash4',
      addressTypeUpdate: { addressType: 'Shareholder' },
    },
  ],
};

function setContext(overrides: Record<string, unknown> = {}): void {
  mockContext = {
    accountSummary: undefined,
    history: undefined,
    isLoading: false,
    tokenPrice: undefined,
    fetchAccountSummary: mockFetchAccountSummary,
    fetchAccountHistory: mockFetchAccountHistory,
    fetchTokenPrice: mockFetchTokenPrice,
    ...overrides,
  };
}

function historyRow(eventType: string): HTMLElement {
  return screen.getByText(eventType).closest('tr') as HTMLElement;
}

describe('RealunitUserScreen', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockParams.address = '0xholder';
    setContext();
  });

  it('loads the token price, summary and history of the address and shows a spinner meanwhile', () => {
    setContext({ isLoading: true });
    render(<RealunitUserScreen />);

    expect(screen.getByTestId('spinner-lg')).toBeInTheDocument();
    expect(mockFetchTokenPrice).toHaveBeenCalledTimes(1);
    expect(mockFetchAccountSummary).toHaveBeenCalledWith('0xholder');
    expect(mockFetchAccountHistory).toHaveBeenCalledWith('0xholder');
  });

  it('says no data when the API returned no summary, and fetches nothing without an address', () => {
    mockParams.address = undefined;
    render(<RealunitUserScreen />);

    expect(screen.getByText('No data available')).toBeInTheDocument();
    expect(mockFetchTokenPrice).toHaveBeenCalledTimes(1);
    expect(mockFetchAccountSummary).not.toHaveBeenCalled();
    expect(mockFetchAccountHistory).not.toHaveBeenCalled();
  });

  it('shows the account details and copies the address', () => {
    setContext({ accountSummary: { ...summary, historicalBalances: undefined } });
    render(<RealunitUserScreen />);

    expect(screen.getByText('short:0xholder')).toBeInTheDocument();
    expect(screen.getByText('date:2026-12-01T10:00:00Z')).toBeInTheDocument();
    // without balance history and without history the chart and the history table stay hidden
    expect(screen.queryByTestId('balance-chart')).not.toBeInTheDocument();
    expect(screen.queryByText(/Transaction History/)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'copy' }));
    expect(mockCopy).toHaveBeenCalledWith('0xholder');
  });

  it('switches the balance chart between REALU and CHF using the token price', () => {
    setContext({ accountSummary: summary, tokenPrice: { chf: 2.5 } });
    render(<RealunitUserScreen />);

    const chart = screen.getByTestId('balance-chart');
    expect(chart).toHaveAttribute('data-metric', 'realu');
    expect(chart).toHaveAttribute('data-points', '2');
    expect(screen.getByText('Current balance').parentElement).toHaveTextContent('10 REALU');

    fireEvent.click(screen.getByRole('button', { name: 'metric:CHF' }));
    expect(screen.getByTestId('balance-chart')).toHaveAttribute('data-metric', 'chf');
    expect(screen.getByText('chf:25')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'metric:REALU' }));
    expect(screen.getByTestId('balance-chart')).toHaveAttribute('data-metric', 'realu');
  });

  it('values the CHF balance at zero while the token price is not loaded', () => {
    setContext({ accountSummary: summary });
    render(<RealunitUserScreen />);

    fireEvent.click(screen.getByRole('button', { name: 'metric:CHF' }));
    expect(screen.getByText('chf:0')).toBeInTheDocument();
  });

  it('lists every kind of history event with its details and copy buttons', () => {
    setContext({ accountSummary: { ...summary, historicalBalances: undefined }, history });
    render(<RealunitUserScreen />);

    expect(screen.getByText('Transaction History (4)', { exact: false })).toBeInTheDocument();

    const transfer = historyRow('Transfer');
    expect(transfer).toHaveTextContent('date:2026-12-01T10:00:00Z');
    expect(transfer).toHaveTextContent('short:0xfrom');
    expect(transfer).toHaveTextContent('short:0xto');
    expect(transfer).toHaveTextContent('Value: 3.46');
    const [copyFrom, copyTo, copyHash] = within(transfer).getAllByRole('button', { name: 'copy' });
    fireEvent.click(copyFrom);
    fireEvent.click(copyTo);
    fireEvent.click(copyHash);
    expect(mockCopy.mock.calls).toEqual([['0xfrom'], ['0xto'], ['0xhash1']]);

    const approval = historyRow('Approval');
    expect(approval).toHaveTextContent('short:0xspender');
    expect(approval).toHaveTextContent('Value: 7.00');
    // no tx hash: a dash and only the spender copy button
    expect(approval).toHaveTextContent('-');
    const approvalCopies = within(approval).getAllByRole('button', { name: 'copy' });
    expect(approvalCopies).toHaveLength(1);
    fireEvent.click(approvalCopies[0]);
    expect(mockCopy).toHaveBeenLastCalledWith('0xspender');

    expect(historyRow('TokensDeclaredInvalid')).toHaveTextContent('Amount: 2');
    expect(historyRow('AddressTypeUpdate')).toHaveTextContent('Type: Shareholder');
  });

  it('copies an empty text for a mint transfer and an approval the API sent without addresses', () => {
    setContext({
      accountSummary: { ...summary, historicalBalances: undefined },
      history: {
        ...history,
        history: [
          { timestamp: '2026-12-05T10:00:00Z', eventType: 'Mint', txHash: '', transfer: { value: '1' } },
          { timestamp: '2026-12-06T10:00:00Z', eventType: 'OpenApproval', txHash: '', approval: { value: '2' } },
        ],
      },
    });
    render(<RealunitUserScreen />);

    const [copyFrom, copyTo] = within(historyRow('Mint')).getAllByRole('button', { name: 'copy' });
    fireEvent.click(copyFrom);
    fireEvent.click(copyTo);
    fireEvent.click(within(historyRow('OpenApproval')).getByRole('button', { name: 'copy' }));

    expect(mockCopy.mock.calls).toEqual([[''], [''], ['']]);
    expect(historyRow('Mint')).toHaveTextContent('Value: 1.00');
  });

  it('pages forward with the end cursor and back with the start cursor', () => {
    setContext({
      accountSummary: summary,
      history: { ...history, pageInfo: { ...pageInfo, hasPreviousPage: true } },
    });
    render(<RealunitUserScreen />);
    mockFetchAccountHistory.mockClear();

    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(mockFetchAccountHistory).toHaveBeenLastCalledWith('0xholder', 'end-1', 'next');

    fireEvent.click(screen.getByRole('button', { name: 'Previous' }));
    expect(mockFetchAccountHistory).toHaveBeenLastCalledWith('0xholder', 'start-1', 'prev');
  });

  it('disables the page buttons at the ends of the history', () => {
    setContext({
      accountSummary: summary,
      history: { ...history, pageInfo: { ...pageInfo, hasNextPage: false, hasPreviousPage: false } },
    });
    render(<RealunitUserScreen />);

    expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Previous' })).toBeDisabled();
  });

  it('does not page when the route carries no address', () => {
    mockParams.address = undefined;
    setContext({ accountSummary: summary, history });
    render(<RealunitUserScreen />);

    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(mockFetchAccountHistory).not.toHaveBeenCalled();
  });

  it('shows a spinner in the history while a page loads', () => {
    setContext({ accountSummary: summary, history, isLoading: true });
    render(<RealunitUserScreen />);

    expect(screen.getByText('short:0xholder')).toBeInTheDocument();
    expect(screen.getByTestId('spinner-lg')).toBeInTheDocument();
    expect(screen.queryByText('Transfer')).not.toBeInTheDocument();
  });

  it('says no transactions for an empty history and counts zero without a total', () => {
    setContext({ accountSummary: summary, history: { ...history, history: [], totalCount: undefined } });
    render(<RealunitUserScreen />);

    expect(screen.getByText('No transactions found')).toBeInTheDocument();
    expect(screen.getByText('Transaction History (0)', { exact: false })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Next' })).not.toBeInTheDocument();
  });
});
