// Component tests for RealunitTransactionDetailScreen: one received transaction, read from the RealUnit context by
// the id in the URL. The context is mocked so each test sets what the API returned (rows, loading, error).

const mockNavigate = jest.fn();
const mockFetchTransactions = jest.fn();
const mockParams: { id?: string } = { id: '1' };
let mockContext: Record<string, unknown> = {};

jest.mock('@dfx.swiss/react-components', () => ({
  SpinnerSize: { SM: 'sm', LG: 'lg' },
  StyledLoadingSpinner: ({ size }: { size?: string }) => <div data-testid={`spinner-${size}`} />,
}));

jest.mock('src/components/error-hint', () => ({
  ErrorHint: ({ message }: { message: string }) => <div data-testid="error-hint">{message}</div>,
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
import RealunitTransactionDetailScreen from 'src/screens/realunit-transaction-detail.screen';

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
    userAddress: '0xab/cd',
    outputDate: '2026-12-01T10:00:00Z',
    created: '2026-11-30T10:00:00Z',
  },
  { id: 2, type: 'BuyFiat', amountInChf: 20, assets: 'REALU', created: '2026-12-02T10:00:00Z' },
  { id: 3, type: 'Swap', assets: 'ZCHF', created: '2026-12-03T10:00:00Z' },
];

function valueOf(key: string): HTMLElement {
  const keyCell = screen.getByText(key, { selector: 'td' });
  return keyCell.nextElementSibling as HTMLElement;
}

describe('RealunitTransactionDetailScreen', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockParams.id = '1';
    setContext();
  });

  it('fetches the transactions and shows a spinner while nothing is loaded yet', () => {
    setContext({ transactionsLoading: true });
    render(<RealunitTransactionDetailScreen />);

    expect(screen.getByTestId('spinner-lg')).toBeInTheDocument();
    expect(mockFetchTransactions).toHaveBeenCalledTimes(1);
  });

  it('shows the load error when the fetch failed and the transaction is unknown', () => {
    setContext({ transactionsError: 'boom' });
    render(<RealunitTransactionDetailScreen />);

    expect(screen.getByTestId('error-hint')).toHaveTextContent('Failed to load transaction details.');
  });

  it('says not found when the loaded list does not hold the requested id', () => {
    mockParams.id = '99';
    setContext({ transactions: rows });
    render(<RealunitTransactionDetailScreen />);

    expect(screen.getByText('Transaction not found')).toBeInTheDocument();
    expect(mockFetchTransactions).not.toHaveBeenCalled();
  });

  it('shows a buy with its address link, and the address opens the account summary', () => {
    // a later page failed, but the requested transaction is already loaded: show it
    setContext({ transactions: rows, transactionsError: 'later page failed' });
    render(<RealunitTransactionDetailScreen />);

    expect(valueOf('Type')).toHaveTextContent('Buy');
    expect(valueOf('Amount CHF')).toHaveTextContent((1500).toLocaleString());
    expect(valueOf('Assets')).toHaveTextContent('REALU');
    expect(valueOf('Date')).toHaveTextContent('date:2026-12-01T10:00:00Z');
    expect(screen.queryByTestId('error-hint')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'short:0xab/cd' }));
    expect(mockNavigate).toHaveBeenCalledWith('/realunit/user/0xab%2Fcd');
  });

  it('shows a sell without address as a dash and falls back to the created date', () => {
    mockParams.id = '2';
    setContext({ transactions: rows });
    render(<RealunitTransactionDetailScreen />);

    expect(valueOf('Type')).toHaveTextContent('Sell');
    expect(valueOf('Address')).toHaveTextContent('-');
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    expect(valueOf('Date')).toHaveTextContent('date:2026-12-02T10:00:00Z');
  });

  it('shows another type unchanged and an empty amount when the API sent none', () => {
    mockParams.id = '3';
    setContext({ transactions: rows });
    render(<RealunitTransactionDetailScreen />);

    expect(valueOf('Type')).toHaveTextContent('Swap');
    expect(valueOf('Amount CHF')).toBeEmptyDOMElement();
    expect(valueOf('Assets')).toHaveTextContent('ZCHF');
  });
});
