// The Safe screen: which view it shows, its title and back button, the parts of the overview, and the dialog of the
// balance report. The parts themselves are replaced (see safe-components.test.tsx).

const mockSafe: Record<string, unknown> = {};
const mockOrderUi: Record<string, unknown> = {};
const mockUseLayoutOptions = jest.fn();
let mockCurrency: { name: string } | undefined;

type MockChildren = { children?: React.ReactNode };

jest.mock('@dfx.swiss/react', () => ({}));
jest.mock('@dfx.swiss/react-components', () => {
  const { createContext, useContext } = jest.requireActual('react');
  const { useController } = jest.requireActual('react-hook-form');
  const FormControl = createContext(undefined);

  function StyledInput({ name }: { name: string }) {
    const { field } = useController({ control: useContext(FormControl), name });
    return <input aria-label={name} value={field.value ?? ''} onChange={field.onChange} />;
  }

  return {
    IconColor: {},
    IconSize: {},
    IconVariant: {},
    SpinnerSize: { LG: 'large', MD: 'medium' },
    StyledButtonColor: {},
    StyledButtonWidth: {},
    DfxIcon: () => null,
    Form: ({ control, children }: MockChildren & { control: unknown }) => (
      <FormControl.Provider value={control}>{children}</FormControl.Provider>
    ),
    StyledButton: ({ label, onClick }: { label: string; onClick: () => void }) => (
      <button onClick={onClick}>{label}</button>
    ),
    StyledInput,
    StyledLoadingSpinner: ({ size }: { size: string }) => <div data-testid={`spinner ${size}`} />,
    StyledVerticalStack: ({ children }: MockChildren) => <div>{children}</div>,
  };
});
jest.mock('src/components/edit/name.edit', () => ({
  NameEdit: ({ onSuccess }: { onSuccess: () => void }) => <button onClick={onSuccess}>name saved</button>,
}));
jest.mock('src/components/error-hint', () => ({
  ErrorHint: ({ message }: { message: string }) => <div>{message}</div>,
}));
jest.mock('src/components/modal', () => ({
  Modal: ({ isOpen, children }: MockChildren & { isOpen: boolean }) =>
    isOpen ? <div role="dialog">{children}</div> : null,
}));
jest.mock('src/components/payment/safe-completion', () => ({
  SafeCompletion: ({ type, onClose }: { type: string; onClose: () => void }) => (
    <button onClick={onClose}>completed {type}</button>
  ),
}));
jest.mock('src/components/safe/account-selector', () => ({
  AccountSelector: () => <div data-testid="accounts" />,
}));
jest.mock('src/components/safe/chart', () => ({ PriceChart: () => <div data-testid="chart" /> }));
jest.mock('src/components/safe/portfolio', () => ({
  Portfolio: ({ portfolio, currency }: { portfolio: { asset: { name: string } }[]; currency: string }) => (
    <div data-testid="portfolio">{`${portfolio.map((b) => b.asset.name).join()} ${currency}`}</div>
  ),
}));
jest.mock('src/components/safe/safe-transaction-interface', () => ({
  SafeTransactionInterface: () => <div data-testid="orders" />,
}));
jest.mock('src/components/safe/transaction-history', () => ({
  TransactionHistory: () => <div data-testid="activity" />,
}));
jest.mock('src/contexts/order-ui.context', () => ({ useOrderUIContext: () => mockOrderUi }));
jest.mock('src/contexts/settings.context', () => ({
  useSettingsContext: () => ({ currency: mockCurrency, translate: (_namespace: string, value: string) => value }),
}));
jest.mock('src/hooks/guard.hook', () => ({ useUserGuard: () => undefined }));
jest.mock('src/hooks/layout-config.hook', () => ({
  useLayoutOptions: (options: unknown) => mockUseLayoutOptions(options),
}));
jest.mock('src/hooks/safe.hook', () => ({ useSafe: () => mockSafe }));
jest.mock('src/util/utils', () => ({ formatCurrency: (value: number) => `value ${value}` }));

import { act, fireEvent, render, screen } from '@testing-library/react';
import { SafeOperationType } from 'src/dto/safe.dto';
import SafeScreen from 'src/screens/safe.screen';

const reloadPortfolio = jest.fn();
const reloadOrderHistory = jest.fn();
const downloadPdf = jest.fn();
const setCompletionType = jest.fn();
const setPaymentNameForm = jest.fn();
const setBankAccountSelection = jest.fn();

const layout = (): { title: string; onBack?: () => void } => {
  const { calls } = mockUseLayoutOptions.mock;
  return calls[calls.length - 1][0];
};

beforeEach(() => {
  mockCurrency = undefined;
  downloadPdf.mockResolvedValue(undefined);
  Object.assign(mockSafe, {
    isInitialized: true,
    portfolio: {
      totalValue: { chf: 1, eur: 2, usd: 3 },
      balances: [
        { asset: { name: 'ZCHF' }, balance: 5 },
        { asset: { name: 'EMPTY' }, balance: 0 },
      ],
    },
    history: [],
    orderHistory: [],
    isLoadingPortfolio: false,
    isLoadingHistory: false,
    isLoadingOrderHistory: false,
    error: undefined,
    reloadPortfolio,
    reloadOrderHistory,
    downloadPdf,
    custodyAccounts: [{ id: 1 }],
    selectedAccount: { id: 1 },
    selectAccount: jest.fn(),
    canTransact: true,
  });
  Object.assign(mockOrderUi, {
    completionType: undefined,
    showPaymentNameForm: false,
    bankAccountSelection: false,
    setCompletionType,
    setPaymentNameForm,
    setBankAccountSelection,
  });
});

describe('SafeScreen views', () => {
  it('shows an error alone', () => {
    mockSafe.error = 'safe boom';
    render(<SafeScreen />);
    expect(screen.getByText('safe boom')).toBeInTheDocument();
    expect(screen.queryByTestId('portfolio')).not.toBeInTheDocument();
  });

  it('shows a spinner until the Safe is ready', () => {
    mockSafe.isInitialized = false;
    render(<SafeScreen />);
    expect(screen.getByTestId('spinner large')).toBeInTheDocument();
  });

  it.each([
    [SafeOperationType.DEPOSIT, 'Deposit Complete'],
    [SafeOperationType.RECEIVE, 'Receive Complete'],
    [SafeOperationType.WITHDRAW, 'Withdraw Complete'],
    [SafeOperationType.SEND, 'Send Complete'],
    [SafeOperationType.SWAP, 'Swap Complete'],
  ])('shows the end of an order (%s), reads the balances again after it and the activity on close', (type, title) => {
    mockOrderUi.completionType = type;
    render(<SafeScreen />);
    expect(layout().title).toBe(title);
    expect(reloadPortfolio).not.toHaveBeenCalled();

    layout().onBack?.();
    expect(setCompletionType).toHaveBeenCalledTimes(1);
    expect(reloadPortfolio).toHaveBeenCalledTimes(1);
    expect(reloadOrderHistory).not.toHaveBeenCalled();

    fireEvent.click(screen.getByText(`completed ${type}`));
    expect(setCompletionType).toHaveBeenCalledTimes(2);
    expect(setCompletionType).toHaveBeenLastCalledWith();
    expect(reloadPortfolio).toHaveBeenCalledTimes(2);
    expect(reloadOrderHistory).toHaveBeenCalledTimes(1);
  });

  it('asks for the name a payment needs, and goes back from there', () => {
    mockOrderUi.showPaymentNameForm = true;
    render(<SafeScreen />);

    fireEvent.click(screen.getByText('name saved'));
    layout().onBack?.();
    expect(setPaymentNameForm.mock.calls).toEqual([[false], [false]]);
  });

  it('names the choice of the bank account, and goes back from there', () => {
    mockOrderUi.bankAccountSelection = true;
    render(<SafeScreen />);
    expect(layout().title).toBe('Select payment account');

    layout().onBack?.();
    expect(setBankAccountSelection).toHaveBeenCalledWith(false);
  });
});

describe('SafeScreen overview', () => {
  it('shows the value and the assets with a balance, and no chart or selector for one value and one account', () => {
    mockSafe.history = [{}];
    render(<SafeScreen />);

    expect(layout()).toEqual({ title: 'My DFX Safe', onBack: undefined });
    expect(screen.getByText('value 1')).toBeInTheDocument();
    expect(screen.getByTestId('portfolio')).toHaveTextContent('ZCHF chf');
    expect(screen.getByTestId('orders')).toBeInTheDocument();
    expect(screen.getByTestId('activity')).toBeInTheDocument();
    expect(screen.queryByTestId('chart')).not.toBeInTheDocument();
    expect(screen.queryByTestId('accounts')).not.toBeInTheDocument();
  });

  it('shows the chart and the selector when there is something to compare', () => {
    Object.assign(mockSafe, { history: [{}, {}], custodyAccounts: [{ id: 1 }, { id: 2 }] });
    render(<SafeScreen />);
    expect(screen.getByTestId('chart')).toBeInTheDocument();
    expect(screen.getByTestId('accounts')).toBeInTheDocument();
  });

  it('starts in the currency of the user and changes it on a click', () => {
    mockCurrency = { name: 'EUR' };
    render(<SafeScreen />);
    expect(screen.getByText('value 2')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'USD' }));
    expect(screen.getByText('value 3')).toBeInTheDocument();
  });

  it('shows a spinner for the value while it loads and no order form without write access', () => {
    Object.assign(mockSafe, { isLoadingPortfolio: true, canTransact: false });
    render(<SafeScreen />);
    expect(screen.getByTestId('spinner medium')).toBeInTheDocument();
    expect(screen.queryByTestId('orders')).not.toBeInTheDocument();
  });
});

describe('SafeScreen balance report', () => {
  function openDialog(): void {
    render(<SafeScreen />);
    fireEvent.click(screen.getByTitle('Download PDF'));
  }

  async function download(): Promise<void> {
    fireEvent.click(screen.getByText('Download'));
    await act(async () => undefined);
  }

  it('offers today, downloads the chosen day in the shown currency and closes', async () => {
    openDialog();
    expect(screen.getByLabelText('date')).toHaveValue(new Date().toISOString().split('T')[0]);

    fireEvent.change(screen.getByLabelText('date'), { target: { value: '2026-12-01' } });
    await download();
    expect(downloadPdf).toHaveBeenCalledWith({ date: '2026-12-01', currency: 'CHF' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it.each([
    [new Error('pdf boom'), 'pdf boom'],
    [{}, 'Unknown error'],
  ])('stays open and names a failed download (%#)', async (error, message) => {
    downloadPdf.mockRejectedValue(error);
    openDialog();
    await download();
    expect(screen.getByRole('dialog')).toHaveTextContent(message);
  });

  it('closes on cancel without a download', () => {
    openDialog();
    fireEvent.click(screen.getByText('Cancel'));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(downloadPdf).not.toHaveBeenCalled();
  });
});
