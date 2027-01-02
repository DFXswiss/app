// Wiring test: TransactionScreen (export CSV, layout title/onBack, render branches) and
// TransactionStatus (load, 10s poll, navigation, refund/support visibility) via the screen entry.

const mockGetTransactionCsv = jest.fn();
const mockGetTransactionHistory = jest.fn();
const mockGetTransactionByUid = jest.fn();
const mockGetTransactionRefund = jest.fn();
const mockSetTransactionRefundTarget = jest.fn();
const mockGetDetailTransactions = jest.fn();
const mockGetUnassignedTransactions = jest.fn();
const mockGetTransactionTargets = jest.fn();
const mockSetTransactionTarget = jest.fn();
const mockGetTransactionInvoice = jest.fn();
const mockGetTransactionReceipt = jest.fn();

const mockNavigate = jest.fn();
const mockSetRedirectPath = jest.fn();
const mockUseLayoutOptions = jest.fn();

// A promise that never settles, used to hold a component in its loading state.
const neverResolves = <T,>(): Promise<T> => new Promise<T>(() => undefined);

let mockUser: any = {
  activeAddress: { address: '0xabc', wallet: 'SomeWallet' },
  phone: undefined,
};
let mockIsLoggedIn = true;

jest.mock('@dfx.swiss/react', () => ({
  TransactionState: {
    COMPLETED: 'Completed',
    UNASSIGNED: 'Unassigned',
    FAILED: 'Failed',
    CHECK_PENDING: 'CheckPending',
    KYC_REQUIRED: 'KycRequired',
    LIMIT_EXCEEDED: 'LimitExceeded',
    RETURN_PENDING: 'ReturnPending',
    RETURNED: 'Returned',
  },
  TransactionType: {
    BUY: 'Buy',
    SELL: 'Sell',
  },
  TransactionFailureReason: {
    BANK_RELEASE_PENDING: 'BankReleasePending',
    INPUT_NOT_CONFIRMED: 'InputNotConfirmed',
    PHONE_VERIFICATION_NEEDED: 'PhoneVerificationNeeded',
  },
  CryptoPaymentMethod: {
    CRYPTO: 'Crypto',
  },
  FiatPaymentMethod: {
    BANK: 'Bank',
    INSTANT: 'Instant',
    CARD: 'Card',
  },
  ExportFormat: {
    CSV: 'Csv',
  },
  SupportIssueType: {
    TRANSACTION_ISSUE: 'TransactionIssue',
  },
  SupportIssueReason: {
    TRANSACTION_MISSING: 'TransactionMissing',
  },
  Utils: {
    formatIban: (v: any) => v,
    formatAmount: (n: any) => String(n),
    createRules: () => ({}),
  },
  Validations: {
    Required: undefined,
  },
  useTransaction: () => ({
    getDetailTransactions: mockGetDetailTransactions,
    getUnassignedTransactions: mockGetUnassignedTransactions,
    getTransactionTargets: mockGetTransactionTargets,
    setTransactionTarget: mockSetTransactionTarget,
    getTransactionInvoice: mockGetTransactionInvoice,
    getTransactionReceipt: mockGetTransactionReceipt,
    getTransactionCsv: mockGetTransactionCsv,
    getTransactionHistory: mockGetTransactionHistory,
    getTransactionByUid: mockGetTransactionByUid,
    getTransactionRefund: mockGetTransactionRefund,
    setTransactionRefundTarget: mockSetTransactionRefundTarget,
  }),
  useSessionContext: () => ({ isLoggedIn: mockIsLoggedIn }),
  useUserContext: () => ({ user: mockUser, userAddresses: [] }),
  useBankAccountContext: () => ({ bankAccounts: [] }),
}));

type StyledButtonProps = {
  label: string;
  onClick?: () => void;
  hidden?: boolean;
  isLoading?: boolean;
  type?: 'button' | 'submit';
  className?: string;
};

jest.mock('@dfx.swiss/react-components', () => ({
  StyledButton: ({ label, onClick, hidden, isLoading, type, className }: StyledButtonProps) =>
    hidden ? null : (
      <button type={type ?? 'button'} onClick={onClick} disabled={isLoading} className={className}>
        {label}
      </button>
    ),
  StyledCollapsible: ({ titleContent, children }: any) => (
    <div>
      {titleContent}
      {children}
    </div>
  ),
  StyledDataTable: ({ children }: any) => <div>{children}</div>,
  StyledDataTableRow: ({ children }: any) => <div>{children}</div>,
  StyledDataTableExpandableRow: ({ children }: any) => <div>{children}</div>,
  StyledVerticalStack: ({ children }: any) => <div>{children}</div>,
  StyledHorizontalStack: ({ children }: any) => <div>{children}</div>,
  StyledIconButton: () => null,
  DfxAssetIcon: () => null,
  DfxIcon: () => null,
  CopyButton: () => null,
  SpinnerSize: { SM: 'sm', LG: 'lg' },
  StyledLoadingSpinner: () => <div data-testid="loading-spinner" />,
  IconVariant: {
    RELOAD: 'reload',
    HELP: 'help',
    EXPAND_LESS: 'expand_less',
    EXPAND_MORE: 'expand_more',
  },
  IconSize: { LG: 'lg' },
  AlignContent: { RIGHT: 'right' },
  AssetIconVariant: {},
  StyledButtonColor: { STURDY_WHITE: 'sturdy-white', BLUE: 'blue', WHITE: 'white' },
  StyledButtonWidth: { FULL: 'full', MIN: 'min' },
  Form: ({ children }: any) => <div>{children}</div>,
  StyledDropdown: ({
    items = [],
    labelFunc,
    descriptionFunc,
  }: {
    items?: ReadonlyArray<unknown>;
    labelFunc?: (item: unknown) => React.ReactNode;
    descriptionFunc?: (item: unknown) => React.ReactNode;
  }) => (
    <div data-testid="target-options">
      {items.map((item, index) => (
        <div key={index}>
          {labelFunc?.(item)} {descriptionFunc?.(item)}
        </div>
      ))}
    </div>
  ),
  StyledInput: () => null,
  StyledLink: ({ label, children }: any) => <div>{label ?? children}</div>,
  StyledSearchDropdown: () => null,
}));

jest.mock('../components/error-hint', () => ({
  ErrorHint: ({ message }: any) => <div data-testid="error-hint">{message}</div>,
}));

jest.mock('../config/labels', () => ({
  toPaymentStateLabel: (s: any) => s,
  PaymentFailureReasons: {},
  PaymentMethodLabels: {},
}));

jest.mock('../contexts/app-handling.context', () => ({
  useAppHandlingContext: () => ({ setRedirectPath: mockSetRedirectPath }),
}));
jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({
    translate: (_ns: string, k: string) => k,
    allowedCountries: [],
  }),
}));
jest.mock('../contexts/layout.context', () => ({
  useLayoutContext: () => ({ rootRef: { current: null }, scrollToTop: jest.fn() }),
}));
jest.mock('src/contexts/window.context', () => ({
  useWindowContext: () => ({ width: 800 }),
}));

jest.mock('../hooks/blockchain.hook', () => ({
  useBlockchain: () => ({ toString: (blockchain: unknown) => String(blockchain ?? '') }),
}));
jest.mock('../hooks/guard.hook', () => ({
  useUserGuard: () => undefined,
  useAddressGuard: () => undefined,
}));
jest.mock('../hooks/layout-config.hook', () => ({
  useLayoutOptions: (options: any) => {
    mockUseLayoutOptions(options);
  },
}));
jest.mock('../hooks/navigation.hook', () => ({
  useNavigation: () => ({ navigate: mockNavigate }),
}));

const mockGetTargets = jest.fn();
const mockSetTarget = jest.fn();
const mockGetGuestRefund = jest.fn();
const mockSetGuestRefund = jest.fn();

jest.mock('../hooks/transaction-guest.hook', () => ({
  useTransactionGuest: () => ({
    getTargets: mockGetTargets,
    setTarget: mockSetTarget,
    getRefund: mockGetGuestRefund,
    setRefund: mockSetGuestRefund,
  }),
}));

jest.mock('src/components/cointracking', () => () => <div data-testid="cointracking" />);
jest.mock('src/components/payment/add-bank-account', () => ({
  AddBankAccount: () => null,
}));

jest.mock('../util/utils', () => ({
  ...jest.requireActual('../util/utils'),
  openPdfFromString: jest.fn(),
}));

jest.mock('../util/validation-rules', () => ({
  ZipValidation: undefined,
}));

jest.mock('copy-to-clipboard', () => jest.fn());

import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import TransactionScreen, { STATUS_FIRST_LOAD_RETRY_DELAYS_MS } from '../screens/transaction.screen';

const originalCreateObjectURL = (global.URL as any).createObjectURL;

function makeTx(overrides: Record<string, unknown> = {}) {
  return {
    id: 42,
    uid: 'T123',
    date: '2026-01-01T00:00:00.000Z',
    type: 'Buy',
    state: 'Unassigned',
    inputAsset: 'EUR',
    inputAmount: 100,
    outputAsset: 'BTC',
    outputAmount: 0.001,
    reason: undefined,
    chargebackAmount: undefined,
    ...overrides,
  };
}

const ACTION_SECRET = 'ab'.repeat(32);
const GUEST_ASSIGN_PATH = `/tx/T123/${ACTION_SECRET}/assign`;
const GUEST_REFUND_PATH = `/tx/T123/${ACTION_SECRET}/refund`;
const GUEST_STATUS_PATH = `/tx/T123/${ACTION_SECRET}`;

function renderScreen(path: string) {
  const router = createMemoryRouter(
    [
      { path: '/tx', element: <TransactionScreen /> },
      { path: '/tx/:id/:secret/assign', element: <TransactionScreen /> },
      { path: '/tx/:id/:secret/refund', element: <TransactionScreen /> },
      { path: '/tx/:id/assign', element: <TransactionScreen /> },
      { path: '/tx/:id/refund', element: <TransactionScreen /> },
      { path: '/tx/:id/:secret', element: <TransactionScreen /> },
      { path: '/tx/:id', element: <TransactionScreen /> },
    ],
    { initialEntries: [path] },
  );
  return render(<RouterProvider router={router} />);
}

function lastLayoutOptions() {
  const calls = mockUseLayoutOptions.mock.calls;
  return calls[calls.length - 1]?.[0] as { title?: string; onBack?: () => void };
}

async function openExportMenu() {
  await userEvent.click(screen.getByRole('button', { name: 'Export CSV' }));
  expect(screen.getByRole('button', { name: 'Compact' })).toBeInTheDocument();
}

beforeEach(() => {
  jest.clearAllMocks();
  mockUser = {
    activeAddress: { address: '0xabc', wallet: 'SomeWallet' },
    phone: undefined,
  };
  mockIsLoggedIn = true;
  mockGetDetailTransactions.mockResolvedValue([]);
  mockGetUnassignedTransactions.mockResolvedValue([]);
  mockGetTransactionCsv.mockReset();
  mockGetTransactionHistory.mockReset();
  mockGetTransactionByUid.mockReset();
  mockGetTransactionRefund.mockReturnValue(neverResolves());
  mockSetTransactionRefundTarget.mockReset();
  mockGetTargets.mockReset();
  mockSetTarget.mockReset();
  mockGetGuestRefund.mockReset();
  mockSetGuestRefund.mockReset();
  (global.URL as any).createObjectURL = jest.fn(() => 'blob:mock-url');
  jest.spyOn(window, 'open').mockImplementation(() => null);
});

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
  if (originalCreateObjectURL) {
    (global.URL as any).createObjectURL = originalCreateObjectURL;
  } else {
    delete (global.URL as any).createObjectURL;
  }
});

// Layout title/onBack variants from TransactionScreen (isRefund / isTransaction / cointracking / error / default).
describe('TransactionScreen layout title and onBack', () => {
  it('sets title "Transaction refund" and onBack navigates to the uid status page', async () => {
    mockGetTransactionByUid.mockReturnValue(neverResolves());
    renderScreen(GUEST_REFUND_PATH);

    await waitFor(() => {
      expect(lastLayoutOptions().title).toBe('Transaction refund');
    });
    expect(lastLayoutOptions().onBack).toEqual(expect.any(Function));

    lastLayoutOptions().onBack?.();
    expect(mockNavigate).toHaveBeenCalledWith('/tx/T123');
  });

  it('sets title "Assign transaction" and onBack navigates to the uid status page', async () => {
    mockGetTargets.mockReturnValue(neverResolves());
    renderScreen(GUEST_ASSIGN_PATH);

    await waitFor(() => {
      expect(lastLayoutOptions().title).toBe('Assign transaction');
    });

    lastLayoutOptions().onBack?.();
    expect(mockNavigate).toHaveBeenCalledWith('/tx/T123');
  });

  it('sets title "Transaction status" and onBack navigates to /tx for T/Q ids without refund', async () => {
    mockGetTransactionByUid.mockReturnValue(neverResolves());
    renderScreen('/tx/T123');

    await waitFor(() => {
      expect(lastLayoutOptions().title).toBe('Transaction status');
    });
    expect(lastLayoutOptions().onBack).toEqual(expect.any(Function));

    lastLayoutOptions().onBack?.();
    expect(mockNavigate).toHaveBeenCalledWith('/tx');
  });

  it('sets cointracking title and onBack restores default list view', async () => {
    renderScreen('/tx');

    await userEvent.click(screen.getByRole('button', { name: 'Cointracking' }));

    await waitFor(() => {
      expect(lastLayoutOptions().title).toBe('Cointracking Link (read rights)');
    });
    expect(screen.getByTestId('cointracking')).toBeInTheDocument();
    expect(lastLayoutOptions().onBack).toEqual(expect.any(Function));

    lastLayoutOptions().onBack?.();

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Cointracking' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Export CSV' })).toBeInTheDocument();
    });
    expect(screen.queryByTestId('cointracking')).not.toBeInTheDocument();
  });

  it('sets title "Transactions" and undefined onBack on the default list view', async () => {
    renderScreen('/tx');

    await waitFor(() => {
      expect(lastLayoutOptions().title).toBe('Transactions');
    });
    expect(lastLayoutOptions().onBack).toBeUndefined();
  });

  it('sets onBack when error is set; onBack clears error and navigates to /tx', async () => {
    mockGetTransactionCsv.mockRejectedValue({ message: 'export failed' });
    renderScreen('/tx');

    await openExportMenu();
    await userEvent.click(screen.getByRole('button', { name: 'Compact' }));

    await waitFor(() => {
      expect(screen.getByTestId('error-hint')).toHaveTextContent('export failed');
    });
    expect(lastLayoutOptions().onBack).toEqual(expect.any(Function));

    lastLayoutOptions().onBack?.();
    expect(mockNavigate).toHaveBeenCalledWith('/tx');

    await waitFor(() => {
      expect(screen.queryByTestId('error-hint')).not.toBeInTheDocument();
    });
  });
});

// Render branches: error, refund, status, cointracking, default list, export menu, hidden flags.
describe('TransactionScreen render branches', () => {
  it('renders ErrorHint when export sets error', async () => {
    mockGetTransactionCsv.mockRejectedValue({ message: 'csv boom' });
    renderScreen('/tx');

    await openExportMenu();
    await userEvent.click(screen.getByRole('button', { name: 'Compact' }));

    await waitFor(() => {
      expect(screen.getByTestId('error-hint')).toHaveTextContent('csv boom');
    });
  });

  it('renders refund branch (loading spinner) for /tx/:id/:secret/refund with T/Q id', async () => {
    mockGetTransactionByUid.mockReturnValue(neverResolves());
    renderScreen(GUEST_REFUND_PATH);

    await waitFor(() => {
      expect(screen.getByTestId('loading-spinner')).toBeInTheDocument();
    });
    expect(lastLayoutOptions().title).toBe('Transaction refund');
    expect(screen.queryByRole('button', { name: 'Export CSV' })).not.toBeInTheDocument();
  });

  it('renders TransactionStatus branch for id starting with T (no refund)', async () => {
    mockGetTransactionByUid.mockReturnValue(neverResolves());
    renderScreen('/tx/T123');

    await waitFor(() => {
      expect(screen.getByTestId('loading-spinner')).toBeInTheDocument();
    });
    expect(lastLayoutOptions().title).toBe('Transaction status');
  });

  it('renders TransactionStatus branch for id starting with Q', async () => {
    mockGetTransactionByUid.mockResolvedValue(makeTx({ uid: 'Q9', state: 'Completed' }));
    renderScreen('/tx/Q9');

    await waitFor(() => {
      expect(mockGetTransactionByUid).toHaveBeenCalledWith('Q9');
    });
    await waitFor(() => {
      expect(screen.queryByTestId('loading-spinner')).not.toBeInTheDocument();
    });
  });

  it('renders CoinTracking when showCoinTracking is true', async () => {
    renderScreen('/tx');

    await userEvent.click(screen.getByRole('button', { name: 'Cointracking' }));

    expect(screen.getByTestId('cointracking')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Export CSV' })).not.toBeInTheDocument();
  });

  it('renders default view with Cointracking, Export CSV, and transaction list', async () => {
    renderScreen('/tx');

    expect(screen.getByRole('button', { name: 'Cointracking' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Export CSV' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Your Transactions' })).toBeInTheDocument();
  });

  it('toggles the export CSV submenu open and closed', async () => {
    renderScreen('/tx');

    expect(screen.queryByRole('button', { name: 'Compact' })).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Export CSV' }));
    expect(screen.getByRole('button', { name: 'Compact' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'CoinTracking' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Chain-Report' })).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Export CSV' }));
    expect(screen.queryByRole('button', { name: 'Compact' })).not.toBeInTheDocument();
  });

  it('shows CoinTracking and Chain-Report when user.activeAddress is set', async () => {
    mockUser = { activeAddress: { address: '0xabc', wallet: 'SomeWallet' } };
    renderScreen('/tx');
    await openExportMenu();

    expect(screen.getByRole('button', { name: 'CoinTracking' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Chain-Report' })).toBeInTheDocument();
  });

  it('hides CoinTracking and Chain-Report when user.activeAddress is unset', async () => {
    mockUser = { activeAddress: undefined };
    renderScreen('/tx');
    await openExportMenu();

    expect(screen.getByRole('button', { name: 'Compact' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'CoinTracking' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Chain-Report' })).not.toBeInTheDocument();
  });
});

// exportCsv: Compact URL, history blob URLs, errors, early return when user is missing.
describe('TransactionScreen exportCsv', () => {
  it('opens getTransactionCsv URL for Compact export', async () => {
    mockGetTransactionCsv.mockResolvedValue('https://csv.example/compact');
    renderScreen('/tx');

    await openExportMenu();
    await userEvent.click(screen.getByRole('button', { name: 'Compact' }));

    await waitFor(() => {
      expect(mockGetTransactionCsv).toHaveBeenCalled();
      expect(window.open).toHaveBeenCalledWith('https://csv.example/compact', '_blank');
    });
  });

  it('opens object URL for CoinTracking export via getTransactionHistory', async () => {
    mockGetTransactionHistory.mockResolvedValue('col1,col2\n1,2');
    renderScreen('/tx');

    await openExportMenu();
    await userEvent.click(screen.getByRole('button', { name: 'CoinTracking' }));

    await waitFor(() => {
      expect(mockGetTransactionHistory).toHaveBeenCalledWith('CoinTracking', {
        userAddress: '0xabc',
        format: 'Csv',
      });
      expect((global.URL as any).createObjectURL).toHaveBeenCalled();
      expect(window.open).toHaveBeenCalledWith('blob:mock-url', '_blank');
    });
  });

  it('opens object URL for Chain-Report export via getTransactionHistory', async () => {
    mockGetTransactionHistory.mockResolvedValue('a,b\n3,4');
    renderScreen('/tx');

    await openExportMenu();
    await userEvent.click(screen.getByRole('button', { name: 'Chain-Report' }));

    await waitFor(() => {
      expect(mockGetTransactionHistory).toHaveBeenCalledWith('ChainReport', {
        userAddress: '0xabc',
        format: 'Csv',
      });
      expect((global.URL as any).createObjectURL).toHaveBeenCalled();
      expect(window.open).toHaveBeenCalledWith('blob:mock-url', '_blank');
    });
  });

  it('shows ErrorHint on export failure, resets loading, and closes the export menu', async () => {
    mockGetTransactionCsv.mockRejectedValue({ message: 'export denied' });
    renderScreen('/tx');

    await openExportMenu();
    await userEvent.click(screen.getByRole('button', { name: 'Compact' }));

    await waitFor(() => {
      expect(screen.getByTestId('error-hint')).toHaveTextContent('export denied');
    });
    expect(screen.queryByRole('button', { name: 'Compact' })).not.toBeInTheDocument();
  });

  it('shows ErrorHint "Unknown error" when export rejects without a message', async () => {
    mockGetTransactionCsv.mockRejectedValue({});
    renderScreen('/tx');

    await openExportMenu();
    await userEvent.click(screen.getByRole('button', { name: 'Compact' }));

    await waitFor(() => {
      expect(screen.getByTestId('error-hint')).toHaveTextContent('Unknown error');
    });
  });

  it('returns early when user is undefined and does not call export services', async () => {
    mockUser = undefined;
    renderScreen('/tx');

    await openExportMenu();
    await userEvent.click(screen.getByRole('button', { name: 'Compact' }));

    await waitFor(() => {
      expect(mockGetTransactionCsv).not.toHaveBeenCalled();
      expect(mockGetTransactionHistory).not.toHaveBeenCalled();
    });
  });
});

// TransactionStatus via TransactionScreen: initial load, poll interval, errors, navigation, refund UI.
describe('TransactionStatus via TransactionScreen', () => {
  it('shows loading spinner until getTransactionByUid resolves, then shows detail actions', async () => {
    let resolveTx: (value: unknown) => void = () => undefined;
    mockGetTransactionByUid.mockReturnValue(
      new Promise((resolve) => {
        resolveTx = resolve;
      }),
    );

    renderScreen(GUEST_STATUS_PATH);

    expect(screen.getByTestId('loading-spinner')).toBeInTheDocument();
    expect(mockGetTransactionByUid).toHaveBeenCalledWith('T123');

    await act(async () => {
      resolveTx(makeTx({ state: 'Unassigned' }));
    });

    await waitFor(() => {
      expect(screen.queryByTestId('loading-spinner')).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Assign transaction' })).toBeInTheDocument();
    });
  });

  it('polls getTransactionByUid again after 10s when state is not Completed or Returned', async () => {
    jest.useFakeTimers();
    mockGetTransactionByUid.mockResolvedValue(makeTx({ state: 'Unassigned' }));

    renderScreen('/tx/T123');

    await waitFor(
      () => {
        // Mount fetch + effect re-run after state is set both call getTransactionByUid.
        expect(mockGetTransactionByUid.mock.calls.length).toBeGreaterThanOrEqual(1);
      },
      { advanceTimers: jest.advanceTimersByTime },
    );

    const callsAfterLoad = mockGetTransactionByUid.mock.calls.length;

    await act(async () => {
      jest.advanceTimersByTime(10000);
    });

    await waitFor(
      () => {
        expect(mockGetTransactionByUid.mock.calls.length).toBeGreaterThan(callsAfterLoad);
      },
      { advanceTimers: jest.advanceTimersByTime },
    );
  });

  it('does not poll again after 10s when state is Completed (Returned uses the same guard)', async () => {
    // Returned is the same branch: fetchTransaction skips when state is COMPLETED or RETURNED.
    // The guard only applies once that state is in React state, so wait for the loading spinner
    // to disappear (setTransaction done) before advancing timers — not just for the mock call count.
    jest.useFakeTimers();
    mockGetTransactionByUid.mockResolvedValue(makeTx({ state: 'Completed' }));

    renderScreen('/tx/T123');

    await waitFor(() => {
      expect(screen.queryByTestId('loading-spinner')).not.toBeInTheDocument();
    });

    mockGetTransactionByUid.mockClear();

    await act(async () => {
      jest.advanceTimersByTime(10000);
    });

    expect(mockGetTransactionByUid).not.toHaveBeenCalled();
  });

  it('does not poll again after 10s when state is Returned', async () => {
    // Guard in fetchTransaction is live only after loaded state is in React state; wait for spinner gone.
    jest.useFakeTimers();
    mockGetTransactionByUid.mockResolvedValue(makeTx({ state: 'Returned' }));

    renderScreen('/tx/T123');

    await waitFor(() => {
      expect(screen.queryByTestId('loading-spinner')).not.toBeInTheDocument();
    });

    mockGetTransactionByUid.mockClear();

    await act(async () => {
      jest.advanceTimersByTime(10000);
    });

    expect(mockGetTransactionByUid).not.toHaveBeenCalled();
  });

  it('clears the poll interval on unmount so further ticks do not fetch', async () => {
    jest.useFakeTimers();
    const clearIntervalSpy = jest.spyOn(global, 'clearInterval');
    mockGetTransactionByUid.mockResolvedValue(makeTx({ state: 'Unassigned' }));

    const { unmount } = renderScreen('/tx/T123');

    await waitFor(
      () => {
        expect(mockGetTransactionByUid).toHaveBeenCalled();
      },
      { advanceTimers: jest.advanceTimersByTime },
    );

    const callsBeforeUnmount = mockGetTransactionByUid.mock.calls.length;
    unmount();
    expect(clearIntervalSpy).toHaveBeenCalled();

    await act(async () => {
      jest.advanceTimersByTime(10000);
    });

    expect(mockGetTransactionByUid).toHaveBeenCalledTimes(callsBeforeUnmount);
  });

  it('surfaces getTransactionByUid errors via TransactionScreen ErrorHint', async () => {
    mockGetTransactionByUid.mockRejectedValue({ message: 'tx not found' });
    renderScreen('/tx/T123');

    await waitFor(() => {
      expect(screen.getByTestId('error-hint')).toHaveTextContent('tx not found');
    });
  });

  it('surfaces "Unknown error" when getTransactionByUid rejects without a message', async () => {
    mockGetTransactionByUid.mockRejectedValue({});
    renderScreen('/tx/T123');

    await waitFor(() => {
      expect(screen.getByTestId('error-hint')).toHaveTextContent('Unknown error');
    });
  });

  it('hides guest assign/refund buttons on status without an action secret', async () => {
    mockIsLoggedIn = true;
    mockGetTransactionByUid.mockResolvedValue(makeTx({ id: 42, uid: 'T123', state: 'Unassigned' }));
    renderScreen('/tx/T123');

    await waitFor(() => {
      expect(screen.queryByTestId('loading-spinner')).not.toBeInTheDocument();
    });

    expect(screen.queryByRole('button', { name: 'Assign transaction' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Request refund' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Create support ticket' })).toBeInTheDocument();
  });

  it('navigates to the secret assign path without login when the status URL includes a secret', async () => {
    mockIsLoggedIn = false;
    mockGetTransactionByUid.mockResolvedValue(makeTx({ id: 42, uid: 'T123', state: 'Unassigned' }));
    renderScreen(GUEST_STATUS_PATH);

    const assign = await screen.findByRole('button', { name: 'Assign transaction' });
    await userEvent.click(assign);

    expect(mockSetRedirectPath).not.toHaveBeenCalled();
    expect(mockNavigate).toHaveBeenCalledWith(`/tx/T123/${ACTION_SECRET}/assign`);
    expect(mockNavigate).not.toHaveBeenCalledWith('/login');
  });

  it('shows Assign transaction for Unassigned with secret and navigates to /tx/{uid}/{secret}/assign', async () => {
    mockGetTransactionByUid.mockResolvedValue(makeTx({ id: 7, uid: 'T123', state: 'Unassigned' }));
    renderScreen(GUEST_STATUS_PATH);

    const assign = await screen.findByRole('button', { name: 'Assign transaction' });
    await userEvent.click(assign);

    expect(mockNavigate).toHaveBeenCalledWith(`/tx/T123/${ACTION_SECRET}/assign`);
  });

  it('shows Confirm refund and Create support ticket for Failed when secret is present', async () => {
    mockGetTransactionByUid.mockResolvedValue(
      makeTx({ state: 'Failed', reason: undefined, chargebackAmount: undefined }),
    );
    renderScreen(GUEST_STATUS_PATH);

    expect(await screen.findByRole('button', { name: 'Confirm refund' })).toHaveClass('dfx-wallet-danger');
    expect(screen.getByRole('button', { name: 'Create support ticket' })).toBeInTheDocument();
  });

  it('shows Create support ticket without refund when Failed status has no secret', async () => {
    mockGetTransactionByUid.mockResolvedValue(
      makeTx({ state: 'Failed', reason: undefined, chargebackAmount: undefined }),
    );
    renderScreen('/tx/T123');

    expect(await screen.findByRole('button', { name: 'Create support ticket' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Confirm refund' })).not.toBeInTheDocument();
  });

  it('labels refund as Request refund for Unassigned and navigates to /tx/{uid}/{secret}/refund', async () => {
    mockGetTransactionByUid.mockResolvedValue(makeTx({ uid: 'T123', state: 'Unassigned' }));
    renderScreen(GUEST_STATUS_PATH);

    const refund = await screen.findByRole('button', { name: 'Request refund' });
    expect(refund).toHaveClass('dfx-wallet-danger');
    await userEvent.click(refund);

    expect(mockNavigate).toHaveBeenCalledWith(`/tx/T123/${ACTION_SECRET}/refund`);
  });

  it('hides refund/support when reason is BankReleasePending', async () => {
    mockGetTransactionByUid.mockResolvedValue(
      makeTx({ state: 'Failed', reason: 'BankReleasePending', chargebackAmount: undefined }),
    );
    renderScreen('/tx/T123');

    await waitFor(() => {
      expect(mockGetTransactionByUid).toHaveBeenCalled();
    });
    await waitFor(() => {
      expect(screen.queryByTestId('loading-spinner')).not.toBeInTheDocument();
    });

    expect(screen.queryByRole('button', { name: 'Confirm refund' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Request refund' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Create support ticket' })).not.toBeInTheDocument();
  });

  it('hides refund/support when chargebackAmount is set', async () => {
    mockGetTransactionByUid.mockResolvedValue(makeTx({ state: 'Failed', reason: undefined, chargebackAmount: 10 }));
    renderScreen('/tx/T123');

    await waitFor(() => {
      expect(screen.queryByTestId('loading-spinner')).not.toBeInTheDocument();
    });

    expect(screen.queryByRole('button', { name: 'Confirm refund' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Create support ticket' })).not.toBeInTheDocument();
  });

  it('hides refund/support when activeAddress.wallet starts with RealUnit', async () => {
    mockUser = {
      activeAddress: { address: '0xabc', wallet: 'RealUnit-main' },
      phone: undefined,
    };
    mockGetTransactionByUid.mockResolvedValue(
      makeTx({ state: 'Failed', reason: undefined, chargebackAmount: undefined }),
    );
    renderScreen('/tx/T123');

    await waitFor(() => {
      expect(screen.queryByTestId('loading-spinner')).not.toBeInTheDocument();
    });

    expect(screen.queryByRole('button', { name: 'Confirm refund' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Create support ticket' })).not.toBeInTheDocument();
  });

  it('treats missing user as non-RealUnit so refund/support still render for Failed with secret', async () => {
    // user?.activeAddress?.wallet?.startsWith(...) short-circuits to undefined → ?? false.
    mockUser = undefined;
    mockGetTransactionByUid.mockResolvedValue(
      makeTx({ state: 'Failed', reason: undefined, chargebackAmount: undefined }),
    );
    renderScreen(GUEST_STATUS_PATH);

    expect(await screen.findByRole('button', { name: 'Confirm refund' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Create support ticket' })).toBeInTheDocument();
  });

  it('navigates to the support issue path with the transaction uid', async () => {
    mockGetTransactionByUid.mockResolvedValue(
      makeTx({ uid: 'T123', state: 'Failed', reason: undefined, chargebackAmount: undefined }),
    );
    renderScreen('/tx/T123');

    const support = await screen.findByRole('button', { name: 'Create support ticket' });
    await userEvent.click(support);

    expect(mockNavigate).toHaveBeenCalledWith('/support/issue?issue-type=TransactionIssue&tx=T123');
  });
});

// The first load of the status page is asked again after a failed answer that can pass (a network error or a 5xx);
// every later read of the status keeps its one attempt.
describe('TransactionStatus first load after a failed answer', () => {
  const unavailable = { statusCode: 503, message: 'Service Unavailable' };

  beforeEach(() => jest.useFakeTimers());

  // Lets the answers so far arrive, then the time pass, then the answers of what the time started.
  async function pass(ms: number): Promise<void> {
    await act(async () => {
      for (let i = 0; i < 10; i++) await Promise.resolve();
      jest.advanceTimersByTime(ms);
      for (let i = 0; i < 10; i++) await Promise.resolve();
    });
  }

  it('waits 1, 2, 4, 8 and 15 seconds between the tries', () => {
    expect(STATUS_FIRST_LOAD_RETRY_DELAYS_MS).toEqual([1_000, 2_000, 4_000, 8_000, 15_000]);
  });

  it.each([503, 0])(
    'asks again after the status %s and shows the transaction, without an error',
    async (statusCode) => {
      mockGetTransactionByUid
        .mockRejectedValueOnce({ statusCode, message: 'failed' })
        .mockResolvedValue(makeTx({ state: 'Completed' }));
      renderScreen(GUEST_STATUS_PATH);

      // while it waits to ask again the page loads: no request, no error
      await pass(999);
      expect(mockGetTransactionByUid).toHaveBeenCalledTimes(1);
      expect(screen.getByTestId('loading-spinner')).toBeInTheDocument();
      expect(screen.queryByTestId('error-hint')).not.toBeInTheDocument();

      await pass(1);
      await pass(0);
      expect(mockGetTransactionByUid).toHaveBeenCalledTimes(2);
      expect(screen.queryByTestId('loading-spinner')).not.toBeInTheDocument();
      expect(screen.queryByTestId('error-hint')).not.toBeInTheDocument();

      await pass(600_000);
      expect(mockGetTransactionByUid).toHaveBeenCalledTimes(2);
    },
  );

  it('asks once per wait and shows the last failure after the last one', async () => {
    mockGetTransactionByUid.mockRejectedValue(unavailable);
    renderScreen('/tx/T123');

    for (const delay of STATUS_FIRST_LOAD_RETRY_DELAYS_MS) {
      await pass(0);
      expect(screen.queryByTestId('error-hint')).not.toBeInTheDocument();
      expect(screen.getByTestId('loading-spinner')).toBeInTheDocument();
      await pass(delay);
    }
    await pass(0);

    expect(screen.getByTestId('error-hint')).toHaveTextContent('Service Unavailable');
    expect(mockGetTransactionByUid).toHaveBeenCalledTimes(STATUS_FIRST_LOAD_RETRY_DELAYS_MS.length + 1);

    await pass(600_000);
    expect(mockGetTransactionByUid).toHaveBeenCalledTimes(STATUS_FIRST_LOAD_RETRY_DELAYS_MS.length + 1);
  });

  it.each([400, 401, 403, 404])(
    'shows the error at once and never asks again after the answer %s',
    async (statusCode) => {
      mockGetTransactionByUid.mockRejectedValue({ statusCode, message: 'refused' });
      renderScreen('/tx/T123');

      await pass(0);
      expect(screen.getByTestId('error-hint')).toHaveTextContent('refused');

      await pass(600_000);
      expect(mockGetTransactionByUid).toHaveBeenCalledTimes(1);
    },
  );

  it('keeps the one attempt of every later read of the status', async () => {
    const tx = makeTx({ state: 'Unassigned' });
    // the first load, the read that follows it, then the read after 10 seconds
    mockGetTransactionByUid.mockResolvedValueOnce(tx).mockResolvedValueOnce(tx).mockRejectedValue(unavailable);
    renderScreen('/tx/T123');
    await pass(0);
    await pass(0);
    expect(screen.queryByTestId('loading-spinner')).not.toBeInTheDocument();
    expect(mockGetTransactionByUid).toHaveBeenCalledTimes(2);

    await pass(10_000);
    await pass(0);
    expect(screen.getByTestId('error-hint')).toHaveTextContent('Service Unavailable');
    expect(mockGetTransactionByUid).toHaveBeenCalledTimes(3);

    await pass(600_000);
    expect(mockGetTransactionByUid).toHaveBeenCalledTimes(3);
  });

  it('asks no more once the page is gone', async () => {
    mockGetTransactionByUid.mockRejectedValue(unavailable);
    const { unmount } = renderScreen('/tx/T123');
    await pass(0);
    expect(mockGetTransactionByUid).toHaveBeenCalledTimes(1);

    unmount();
    await pass(600_000);
    expect(mockGetTransactionByUid).toHaveBeenCalledTimes(1);
  });
});

describe('TransactionAssign via TransactionScreen', () => {
  beforeEach(() => {
    mockGetTargets.mockResolvedValue([
      {
        id: 7,
        bankUsage: 'ABCD-EFGH',
        address: '0xabc',
        asset: { name: 'BTC', blockchain: 'Bitcoin' },
      },
    ]);
    mockSetTarget.mockResolvedValue(undefined);
  });

  it('preselects the only target and submits the assignment', async () => {
    mockIsLoggedIn = false;
    renderScreen(GUEST_ASSIGN_PATH);

    const assign = await screen.findByRole('button', { name: 'Assign transaction' });
    await userEvent.click(assign);

    await waitFor(() => {
      expect(mockSetTarget).toHaveBeenCalledWith('T123', ACTION_SECRET, 7);
      expect(mockNavigate).toHaveBeenCalledWith('/tx/T123');
    });
  });

  it('does not preselect a target when more than one exists', async () => {
    mockGetTargets.mockResolvedValue([
      {
        id: 7,
        bankUsage: 'AAAA-BBBB',
        address: '0xabc',
        asset: { name: 'BTC', blockchain: 'Bitcoin' },
      },
      {
        id: 8,
        bankUsage: 'CCCC-DDDD',
        address: '0xdef',
        asset: { name: 'ETH', blockchain: 'Ethereum' },
      },
    ]);
    mockIsLoggedIn = false;
    renderScreen(GUEST_ASSIGN_PATH);

    await waitFor(() => {
      expect(mockGetTargets).toHaveBeenCalledWith('T123', ACTION_SECRET);
    });
    expect(await screen.findByTestId('target-options')).toHaveTextContent('AAAA-BBBB');
    expect(screen.getByTestId('target-options')).toHaveTextContent('Bitcoin/BTC');
    expect(mockSetTarget).not.toHaveBeenCalled();
  });

  it('surfaces getTargets errors via ErrorHint', async () => {
    mockGetTargets.mockRejectedValue({ message: 'targets failed' });
    renderScreen(GUEST_ASSIGN_PATH);

    await waitFor(() => {
      expect(screen.getByTestId('error-hint')).toHaveTextContent('targets failed');
    });
  });

  it('shows Unknown error when getTargets rejects without a message', async () => {
    mockGetTargets.mockRejectedValue({});
    renderScreen(GUEST_ASSIGN_PATH);

    await waitFor(() => {
      expect(screen.getByTestId('error-hint')).toHaveTextContent('Unknown error');
    });
    expect(mockSetTarget).not.toHaveBeenCalled();
    expect(mockNavigate).not.toHaveBeenCalledWith('/tx/T123');
  });

  it('surfaces setTarget errors via ErrorHint', async () => {
    mockSetTarget.mockRejectedValue({ message: 'assign failed' });
    renderScreen(GUEST_ASSIGN_PATH);

    const assign = await screen.findByRole('button', { name: 'Assign transaction' });
    await userEvent.click(assign);

    await waitFor(() => {
      expect(screen.getByTestId('error-hint')).toHaveTextContent('assign failed');
    });
  });

  it('shows Unknown error when setTarget rejects without a message', async () => {
    mockSetTarget.mockRejectedValue({});
    renderScreen(GUEST_ASSIGN_PATH);

    const assign = await screen.findByRole('button', { name: 'Assign transaction' });
    await userEvent.click(assign);

    await waitFor(() => {
      expect(screen.getByTestId('error-hint')).toHaveTextContent('Unknown error');
    });
    expect(mockSetTarget).toHaveBeenCalledWith('T123', ACTION_SECRET, 7);
    expect(mockNavigate).not.toHaveBeenCalledWith('/tx/T123');
  });
});
