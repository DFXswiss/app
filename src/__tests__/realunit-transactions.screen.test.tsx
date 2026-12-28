// Component tests for RealunitTransactionsScreen: the received-transactions list a RealUnit admin sees. The RealUnit
// context is mocked so each test sets what the API returned (rows, loading, error) and checks what the person sees.

const mockNavigate = jest.fn();
const mockFetchTransactions = jest.fn();
let mockContext: Record<string, unknown> = {};

jest.mock('@dfx.swiss/react-components', () => ({
  SpinnerSize: { SM: 'sm', LG: 'lg' },
  StyledButtonWidth: { FULL: 'full' },
  StyledLoadingSpinner: ({ size }: { size?: string }) => <div data-testid={`spinner-${size}`} />,
  StyledButton: ({ label, onClick, disabled }: { label: string; onClick: () => void; disabled?: boolean }) => (
    <button type="button" onClick={onClick} disabled={disabled}>
      {label}
    </button>
  ),
}));

jest.mock('src/components/error-hint', () => ({
  ErrorHint: ({ message }: { message: string }) => <div data-testid="error-hint">{message}</div>,
}));

jest.mock('src/contexts/realunit.context', () => ({
  useRealunitContext: () => mockContext,
}));

jest.mock('src/contexts/settings.context', () => ({
  useSettingsContext: () => ({ translate: (_ns: string, key: string) => key }),
}));

jest.mock('src/hooks/layout-config.hook', () => ({
  useLayoutOptions: () => undefined,
}));

jest.mock('src/hooks/navigation.hook', () => ({
  useNavigation: () => ({ navigate: mockNavigate }),
}));

jest.mock('src/util/utils', () => ({
  blankedAddress: (address: string) => `short:${address}`,
  formatSwissDateTimeWithSeconds: (value: string) => `date:${value}`,
}));

import { fireEvent, render, screen } from '@testing-library/react';
import RealunitTransactionsScreen from 'src/screens/realunit-transactions.screen';

function setContext(overrides: Record<string, unknown> = {}): void {
  mockContext = {
    transactions: [],
    transactionsLoading: false,
    transactionsError: undefined,
    fetchTransactions: mockFetchTransactions,
    ...overrides,
  };
}

const rows = [
  {
    id: 1,
    type: 'BuyCrypto',
    amountInChf: 1500,
    assets: 'REALU',
    userAddress: '0xbuyer',
    outputDate: '2026-12-01T10:00:00Z',
    created: '2026-11-30T10:00:00Z',
  },
  {
    id: 2,
    type: 'BuyFiat',
    amountInChf: 20,
    assets: 'REALU',
    userAddress: '0xseller',
    created: '2026-12-02T10:00:00Z',
  },
  { id: 3, type: 'Swap', assets: 'REALU', created: '2026-12-03T10:00:00Z' },
];

describe('RealunitTransactionsScreen', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    setContext();
  });

  it('shows the large spinner and fetches the first page while nothing is loaded yet', () => {
    setContext({ transactionsLoading: true });
    render(<RealunitTransactionsScreen />);

    expect(screen.getByTestId('spinner-lg')).toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    expect(mockFetchTransactions).toHaveBeenCalledTimes(1);
  });

  it('shows the empty hint when the API returned no transactions', () => {
    render(<RealunitTransactionsScreen />);

    expect(screen.getByText('No received transactions found')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'More' })).not.toBeInTheDocument();
    expect(screen.queryByTestId('error-hint')).not.toBeInTheDocument();
  });

  it('shows the load error instead of the empty hint when the fetch failed', () => {
    setContext({ transactionsError: 'boom' });
    render(<RealunitTransactionsScreen />);

    expect(screen.getByTestId('error-hint')).toHaveTextContent('Failed to load received transactions.');
    expect(screen.queryByText('No received transactions found')).not.toBeInTheDocument();
  });

  it('lists the transactions with readable types, amounts, addresses and dates', () => {
    setContext({ transactions: rows });
    render(<RealunitTransactionsScreen />);

    // already loaded: no refetch on mount
    expect(mockFetchTransactions).not.toHaveBeenCalled();

    const bodyRows = screen.getAllByRole('row').slice(1);
    expect(bodyRows).toHaveLength(3);
    expect(bodyRows[0]).toHaveTextContent('Buy');
    expect(bodyRows[0]).toHaveTextContent((1500).toLocaleString());
    expect(bodyRows[0]).toHaveTextContent('short:0xbuyer');
    expect(bodyRows[0]).toHaveTextContent('date:2026-12-01T10:00:00Z');
    expect(bodyRows[1]).toHaveTextContent('Sell');
    expect(bodyRows[1]).toHaveTextContent('date:2026-12-02T10:00:00Z');
    expect(bodyRows[2]).toHaveTextContent('Swap');
    expect(bodyRows[2]).toHaveTextContent('-');
    expect(screen.queryByTestId('spinner-sm')).not.toBeInTheDocument();
  });

  it('opens the detail on row click and loads more on the More button', () => {
    setContext({ transactions: rows });
    render(<RealunitTransactionsScreen />);

    fireEvent.click(screen.getByText('short:0xseller'));
    expect(mockNavigate).toHaveBeenCalledWith('/realunit/transactions/2');

    fireEvent.click(screen.getByRole('button', { name: 'More' }));
    expect(mockFetchTransactions).toHaveBeenCalledTimes(1);
  });

  it('keeps the list, disables More and shows the small spinner while the next page loads', () => {
    setContext({ transactions: rows, transactionsLoading: true });
    render(<RealunitTransactionsScreen />);

    expect(screen.getAllByRole('row')).toHaveLength(4);
    expect(screen.getByRole('button', { name: 'More' })).toBeDisabled();
    expect(screen.getByTestId('spinner-sm')).toBeInTheDocument();
    expect(screen.queryByTestId('spinner-lg')).not.toBeInTheDocument();
  });
});
