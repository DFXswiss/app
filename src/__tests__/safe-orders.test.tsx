// The Safe screen with its real state (useSafe) and a real order form (SendInterface): the form acts on the account the
// screen has selected. The SDK, the display components and the parts of the overview without orders are replaced.

const mockCreateAccountOrder = jest.fn();
const mockConfirmOrder = jest.fn();
const mockSetCompletionType = jest.fn();

type MockChildren = { children?: React.ReactNode };
type MockOrder = {
  confirmPayment: () => Promise<void>;
  onFetchPaymentInfo: (data: unknown) => Promise<unknown>;
  balanceFunc?: (asset: { name: string }) => string;
  onSourceAssetChange?: (asset: string) => void;
  defaultValues?: object;
};

const mockBalances: Record<number, { asset: { name: string }; balance: number }[]> = {
  6: [{ asset: { name: 'ZCHF' }, balance: 5 }],
  8: [{ asset: { name: 'WBTC' }, balance: 2 }],
};

jest.mock('@dfx.swiss/react', () => {
  const actual = jest.requireActual('@dfx.swiss/react');
  const { CustodyAccessLevel } = actual;
  const account = { isLegacy: false, accessLevel: CustodyAccessLevel.WRITE };
  const accounts = [
    { ...account, id: 6, title: 'Own', isOwner: true },
    { ...account, id: 8, title: 'Mandate', isOwner: false },
  ];
  const assets = [
    { id: 1, name: 'ZCHF', blockchain: 'Ethereum' },
    { id: 2, name: 'WBTC', blockchain: 'Ethereum' },
  ];
  const balance = (id: number) => ({ totalValue: { chf: 0, eur: 0, usd: 0 }, balances: mockBalances[id] });
  const custody = {
    getAccounts: async () => accounts,
    getAccountBalance: async (id: number) => balance(id),
    getAccountHistory: async () => ({ totalValue: [] }),
    getAccountOrders: async () => [],
    createAccountOrder: (...args: unknown[]) => mockCreateAccountOrder(...args),
    confirmOrder: (...args: unknown[]) => mockConfirmOrder(...args),
  };
  const buy = { currencies: [] };
  const bankAccountContext = { bankAccounts: [{ iban: 'CH00', default: true }] };
  const auth = { session: { address: '0xUser' }, getAuthToken: () => undefined };
  const assetContext = { getAssets: () => assets };
  const userApi = { changeUserAddress: jest.fn() };
  const userContext = {
    user: { addresses: [{ address: '0xTarget', blockchains: ['Ethereum'], isCustody: false }] },
    isUserLoading: false,
    reloadUser: jest.fn(),
    custodyAddresses: [{ address: '0xCustody' }],
  };
  const sessionContext = { isLoggedIn: true, tokenStore: { get: () => 'custody-token', set: jest.fn() } };

  return {
    ...actual,
    useCustody: () => custody,
    useBankAccountContext: () => bankAccountContext,
    useBuy: () => buy,
    useAuthContext: () => auth,
    useUser: () => userApi,
    useAssetContext: () => assetContext,
    useUserContext: () => userContext,
    useSessionContext: () => sessionContext,
  };
});
jest.mock('@dfx.swiss/react-components', () => ({
  AlignContent: {},
  IconColor: {},
  IconSize: {},
  IconVariant: {},
  SpinnerSize: {},
  StyledButtonColor: {},
  StyledButtonWidth: {},
  DfxIcon: () => null,
  Form: ({ children }: MockChildren) => <div>{children}</div>,
  StyledButton: ({ label, onClick, disabled }: { label: string; onClick: () => void; disabled?: boolean }) => (
    <button onClick={onClick} disabled={disabled}>
      {label}
    </button>
  ),
  StyledDataTable: ({ children }: MockChildren) => <div>{children}</div>,
  StyledDataTableRow: ({ children }: MockChildren) => <div>{children}</div>,
  StyledDropdown: () => null,
  StyledInfoText: ({ children }: MockChildren) => <p>{children}</p>,
  StyledInput: () => null,
  StyledLoadingSpinner: () => null,
  StyledVerticalStack: ({ children }: MockChildren) => <div>{children}</div>,
}));
jest.mock('src/components/edit/name.edit', () => ({ NameEdit: () => null }));
jest.mock('src/components/error-hint', () => ({
  ErrorHint: ({ message }: { message: string }) => <div>{message}</div>,
}));
jest.mock('src/components/modal', () => ({ Modal: () => null }));
jest.mock('src/components/order/asset-input', () => {
  const { useController } = jest.requireActual('react-hook-form');
  return {
    AssetInput: ({ control, availableItems }: { control: unknown; availableItems: { name: string }[] }) => {
      const amount = useController({ control, name: 'sendAmount' });
      return (
        <div>
          <span data-testid="offered">{availableItems.map((item) => item.name).join()}</span>
          <input aria-label="amount" value={amount.field.value ?? ''} onChange={amount.field.onChange} />
        </div>
      );
    },
  };
});
jest.mock('src/components/order/order-interface', () => ({
  OrderInterface: ({
    confirmPayment,
    onFetchPaymentInfo,
    balanceFunc,
    onSourceAssetChange,
    defaultValues,
  }: MockOrder) => {
    const sourceAsset = { name: 'ZCHF' };
    const data = { sourceAsset, targetAsset: { name: 'WBTC' }, sourceAmount: '1', ...defaultValues };
    return (
      <div>
        <span data-testid="balance">{balanceFunc?.(sourceAsset)}</span>
        <button onClick={() => onSourceAssetChange?.('ZCHF')}>Pick</button>
        <button onClick={() => onFetchPaymentInfo(data)}>Quote</button>
        <button onClick={confirmPayment}>Confirm</button>
      </div>
    );
  },
}));
jest.mock('src/components/payment/qr-code', () => ({ QrBasic: () => null }));
jest.mock('src/components/payment/safe-completion', () => ({ SafeCompletion: () => null }));
jest.mock('src/components/safe/account-selector', () => ({
  AccountSelector: ({
    accounts,
    onSelect,
  }: {
    accounts: { title: string }[];
    onSelect: (account: { title: string }) => void;
  }) => (
    <div>
      {accounts.map((account) => (
        <button key={account.title} onClick={() => onSelect(account)}>
          {account.title}
        </button>
      ))}
    </div>
  ),
}));
jest.mock('src/components/safe/chart', () => ({ PriceChart: () => null }));
jest.mock('src/components/safe/portfolio', () => ({ Portfolio: () => null }));
jest.mock('src/components/safe/transaction-history', () => ({ TransactionHistory: () => null }));
jest.mock('src/contexts/layout.context', () => ({ useLayoutContext: () => ({ rootRef: { current: null } }) }));
jest.mock('src/contexts/order-ui.context', () => ({
  useOrderUIContext: () => ({ setCompletionType: mockSetCompletionType }),
}));
jest.mock('src/contexts/settings.context', () => {
  const settings = { translate: (_namespace: string, value: string) => value, translateError: String };
  return { useSettingsContext: () => settings };
});
jest.mock('src/contexts/window.context', () => ({ useWindowContext: () => ({ width: 2000 }) }));
jest.mock('src/hooks/guard.hook', () => ({ useUserGuard: () => undefined }));
jest.mock('src/hooks/layout-config.hook', () => ({ useLayoutOptions: () => undefined }));
jest.mock('src/hooks/order.hook', () => ({ OrderType: {} }));
jest.mock('src/hooks/pending-hardware-key-session.hook', () => ({ usePendingHardwareKeySession: () => false }));

import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { SafeOperationType } from 'src/dto/safe.dto';
import SafeScreen from 'src/screens/safe.screen';

const CONFIRM = 'Click here to confirm the withdrawal';

async function openSendForm(): Promise<void> {
  render(<SafeScreen />);
  fireEvent.click(await screen.findByRole('button', { name: 'Withdraw' }));
  fireEvent.click(screen.getByRole('button', { name: 'Crypto' }));
  await waitFor(() => expect(screen.getByTestId('offered')).toHaveTextContent('ZCHF'));
}

function enterAmount(value: string): void {
  fireEvent.change(screen.getByLabelText('amount'), { target: { value } });
}

// the form asks for a quote 500 ms after the last change
async function waitForOrder(count: number): Promise<void> {
  await waitFor(() => expect(mockCreateAccountOrder).toHaveBeenCalledTimes(count), { timeout: 3000 });
}

beforeEach(() => {
  mockCreateAccountOrder.mockReset().mockImplementation(async (id: number) => ({
    orderId: id * 10,
    paymentInfo: { amount: 1, sourceAsset: 'asset' },
  }));
  mockConfirmOrder.mockReset().mockResolvedValue(undefined);
  mockSetCompletionType.mockReset();
});

it('offers what the selected Safe holds, and books and confirms the order on that Safe', async () => {
  await openSendForm();

  fireEvent.click(screen.getByRole('button', { name: 'Mandate' }));
  await waitFor(() => expect(screen.getByTestId('offered').textContent).toBe('WBTC'));

  enterAmount('1');
  await waitForOrder(1);
  expect(mockCreateAccountOrder).toHaveBeenCalledWith(
    8,
    expect.objectContaining({ type: 'Send', sourceAsset: 'WBTC', sourceAmount: 1, targetAddress: '0xTarget' }),
    'custody-token',
  );

  await waitFor(() => expect(screen.getByRole('button', { name: CONFIRM })).toBeEnabled());
  fireEvent.click(screen.getByRole('button', { name: CONFIRM }));
  await waitFor(() => expect(mockSetCompletionType).toHaveBeenCalledWith(SafeOperationType.SEND));
  expect(mockConfirmOrder.mock.calls).toEqual([[80, 'custody-token']]);
});

it('offers the assets to receive for a deposit in crypto', async () => {
  render(<SafeScreen />);
  fireEvent.click(await screen.findByRole('button', { name: 'Deposit' }));
  fireEvent.click(screen.getByRole('button', { name: 'Crypto' }));

  expect(screen.getByTestId('offered')).toHaveTextContent('ZCHF,WBTC');
  expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled();
});

it('starts a new form when another Safe is selected: neither the amount nor the order of the first one stays', async () => {
  await openSendForm();
  enterAmount('3');
  await waitForOrder(1);
  expect(mockCreateAccountOrder.mock.calls[0][0]).toBe(6);
  await waitFor(() => expect(screen.getByRole('button', { name: CONFIRM })).toBeEnabled());

  fireEvent.click(screen.getByRole('button', { name: 'Mandate' }));
  await waitFor(() => expect(screen.getByTestId('offered').textContent).toBe('WBTC'));

  expect(screen.getByLabelText('amount')).toHaveValue('');
  expect(screen.getByRole('button', { name: CONFIRM })).toBeDisabled();
  expect(mockCreateAccountOrder).toHaveBeenCalledTimes(1);
});

// Leaves the next confirmation open; the returned function lets it end.
function holdConfirmation(): () => Promise<void> {
  let end: () => void = () => undefined;
  mockConfirmOrder.mockReturnValueOnce(new Promise<void>((resolve) => (end = resolve)));
  return () => act(async () => end());
}

async function press(name: string): Promise<void> {
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name }));
  });
}

describe('a confirmation that ends after its form is gone', () => {
  it('leaves the send form of the other Safe as it is', async () => {
    const endConfirmation = holdConfirmation();
    await openSendForm();
    enterAmount('3');
    await waitForOrder(1);
    await waitFor(() => expect(screen.getByRole('button', { name: CONFIRM })).toBeEnabled());
    await press(CONFIRM);

    await press('Mandate');
    await waitFor(() => expect(screen.getByTestId('offered').textContent).toBe('WBTC'));
    enterAmount('1');
    await waitForOrder(2);
    await waitFor(() => expect(screen.getByRole('button', { name: CONFIRM })).toBeEnabled());
    await endConfirmation();

    expect(mockSetCompletionType).not.toHaveBeenCalled();
    expect(screen.getByLabelText('amount')).toHaveValue('1');

    await press(CONFIRM);
    expect(mockSetCompletionType.mock.calls).toEqual([[SafeOperationType.SEND]]);
    expect(mockConfirmOrder.mock.calls.map(([orderId]) => orderId)).toEqual([60, 80]);
  });

  it.each([
    ['Deposit', SafeOperationType.DEPOSIT, ''],
    ['Withdraw', SafeOperationType.WITHDRAW, '5'],
    ['Swap', SafeOperationType.SWAP, '5'],
  ])('shows no completion over the %s form of the other Safe', async (operation, type, balance) => {
    const endConfirmation = holdConfirmation();
    render(<SafeScreen />);
    fireEvent.click(await screen.findByRole('button', { name: operation }));
    await waitFor(() => expect(screen.getByTestId('balance').textContent).toBe(balance));
    await press('Pick');
    await press('Quote');
    await press('Confirm');

    await press('Mandate');
    await press('Quote');
    await endConfirmation();
    expect(mockSetCompletionType).not.toHaveBeenCalled();

    await press('Confirm');
    expect(mockSetCompletionType.mock.calls).toEqual([[type]]);
    expect(mockConfirmOrder.mock.calls.map(([orderId]) => orderId)).toEqual([60, 80]);
  });
});
