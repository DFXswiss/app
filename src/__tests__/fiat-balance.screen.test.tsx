// Unit test of the fiat balance order page. The DFX API calls, the session, the asset and bank-account contexts and the
// wallet payment are replaced here; the real orders run in e2e-stack/specs/fiat-balance.spec.ts.

const mockGetDeposit = jest.fn();
const mockBuy = jest.fn();
const mockSell = jest.fn();
const mockPayout = jest.fn();
const mockGetAssets = jest.fn();
const mockSendTransaction = jest.fn();
const mockCanSendTransaction = jest.fn();
const mockNavigate = jest.fn();
const mockLayoutOptions = jest.fn();
let mockSession: { blockchains: string[] } | undefined;
let mockBankAccounts: { bankAccounts?: unknown[]; isLoading: boolean };

jest.mock('@dfx.swiss/react', () => ({
  useAuthContext: () => ({ session: mockSession }),
  useAssetContext: () => ({ getAssets: mockGetAssets }),
  useBankAccountContext: () => mockBankAccounts,
}));

jest.mock('@dfx.swiss/react-components', () => ({
  SpinnerSize: { LG: 'lg' },
  StyledButtonColor: { STURDY_WHITE: 'sturdy-white' },
  StyledButtonWidth: { FULL: 'full' },
  StyledButton: ({
    label,
    onClick,
    disabled,
    isLoading,
  }: {
    label: string;
    onClick?: () => void;
    disabled?: boolean;
    isLoading?: boolean;
  }) => (
    <button type="button" onClick={onClick} disabled={disabled} aria-busy={isLoading || undefined}>
      {label}
    </button>
  ),
  StyledLoadingSpinner: () => <div data-testid="loading-spinner" />,
  StyledVerticalStack: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

jest.mock('../components/error-hint', () => ({
  ErrorHint: ({ message }: { message: string }) => <div data-testid="error-hint">{message}</div>,
}));

jest.mock('../hooks/guard.hook', () => ({ useAddressGuard: () => undefined }));

jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({
    locale: 'de-CH',
    translate: (_ns: string, key: string, values?: Record<string, string | number>) =>
      key.replace(/{{(\w+)}}/g, (match, name: string) => (values?.[name] === undefined ? match : String(values[name]))),
  }),
}));

jest.mock('../hooks/layout-config.hook', () => ({
  useLayoutOptions: (options: unknown) => mockLayoutOptions(options),
}));

jest.mock('../hooks/navigation.hook', () => ({ useNavigation: () => ({ navigate: mockNavigate }) }));

jest.mock('../hooks/tx-helper.hook', () => ({
  useTxHelper: () => ({ sendTransaction: mockSendTransaction, canSendTransaction: mockCanSendTransaction }),
}));

jest.mock('../hooks/fiat-balance.hook', () => ({
  ...jest.requireActual('../hooks/fiat-balance.hook'),
  useFiatBalance: () => ({ getDeposit: mockGetDeposit, buy: mockBuy, sell: mockSell, payout: mockPayout }),
}));

import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import FiatBalanceScreen, {
  fiatErrorCode,
  formatAssetAmount,
  formatFiat,
  parseFiatAction,
  parseFiatAmount,
  parseFiatCurrency,
  plainTransfer,
} from '../screens/fiat-balance.screen';

const ASSETS = [
  { id: 1, name: 'BTC', blockchain: 'Bitcoin', chainId: undefined, decimals: 8 },
  { id: 2, name: 'ZCHF', blockchain: 'Ethereum', chainId: '0xzchf', decimals: 18 },
];

// Swiss German formats with a typographic apostrophe; the tests compare the formatter's own output.
const fiat = (value: number, currency: 'EUR' | 'CHF') => formatFiat(value, currency, 'de-CH');

const ORDER = {
  id: 7,
  type: 'Buy',
  status: 'Reserved',
  currency: 'EUR',
  amount: 25.5,
  created: '2026-12-08T08:00:00.000Z',
  updated: '2026-12-08T08:00:00.000Z',
};

const SELL = {
  id: 9,
  depositAddress: 'bcrt1qdeposit',
  blockchain: 'Bitcoin',
  asset: { id: 1, name: 'BTC', blockchain: 'Bitcoin' },
  amount: 0.001,
  currency: 'CHF',
  estimatedAmount: 80.12,
  isValid: true,
};

function apiError(code: string, message = 'refused'): Error {
  return Object.assign(new Error(message), { code });
}

function renderAt(search: string) {
  const router = createMemoryRouter([{ path: '/fiat-balance', element: <FiatBalanceScreen /> }], {
    initialEntries: [`/fiat-balance${search}`],
  });
  return render(<RouterProvider router={router} />);
}

function type(label: string, value: string): void {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}

async function press(name: string): Promise<void> {
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name }));
  });
}

beforeEach(() => {
  jest.clearAllMocks();
  mockSession = { blockchains: ['Bitcoin'] };
  mockBankAccounts = {
    isLoading: false,
    bankAccounts: [
      { id: 3, iban: 'CH9300762011623852957', label: 'Salary', active: true },
      { id: 4, iban: 'DE89370400440532013000', active: true },
      { id: 5, iban: 'CH5604835012345678009', active: false },
    ],
  };
  mockGetAssets.mockReturnValue(ASSETS);
  mockCanSendTransaction.mockReturnValue(true);
});

describe('parsers', () => {
  it('reads only the four actions and the two currencies', () => {
    expect(parseFiatAction('payout')).toBe('payout');
    expect(parseFiatAction('swap')).toBeUndefined();
    expect(parseFiatAction(null)).toBeUndefined();
    expect(parseFiatCurrency('CHF')).toBe('CHF');
    expect(parseFiatCurrency('USD')).toBeUndefined();
  });

  it.each([
    ['25', 25],
    ['25.5', 25.5],
    ['25,50', 25.5],
    [' 1’000.25 ', 1000.25],
    ["12'345'678", 12345678],
  ])('reads the amount %p', (input, amount) => {
    expect(parseFiatAmount(input)).toBe(amount);
  });

  it.each(['', '0', '0.00', '-5', '1e3', '1.234', "1'0000", "1'000’000", '1,000.50', 'abc'])('refuses %p', (input) => {
    expect(parseFiatAmount(input)).toBeUndefined();
  });

  it('reads every decimal of an asset amount and leaves the precision to the API', () => {
    expect(parseFiatAmount('0.00012345', 'any')).toBe(0.00012345);
    expect(parseFiatAmount('0,000000000000000001', 'any')).toBe(1e-18);
    expect(parseFiatAmount("1'000.123", 'any')).toBe(1000.123);
    expect(parseFiatAmount('0.', 'any')).toBeUndefined();
    expect(parseFiatAmount('0.000', 'any')).toBeUndefined();
    // The default keeps two decimals for EUR and CHF.
    expect(parseFiatAmount('0.001')).toBeUndefined();
  });

  it('formats fiat amounts like the wallet and asset amounts with every decimal', () => {
    expect(formatFiat(1234.5, 'CHF', 'en-US')).toBe('CHF 1,234.50');
    expect(formatFiat(1, 'EUR', 'en-US')).toBe('€ 1.00');
    expect(formatAssetAmount(0.00012345, 'en-US')).toBe('0.00012345');
    expect(formatAssetAmount(1234, 'en-US')).toBe('1,234');
  });

  it('builds the plain transfer of a sale from the session asset, without id or gasless data', () => {
    const transfer = plainTransfer(SELL as never, ASSETS as never);
    expect(transfer).toEqual({ asset: ASSETS[0], amount: 0.001, depositAddress: 'bcrt1qdeposit' });
    const foreign = { ...SELL, asset: { id: 99, name: 'X', blockchain: 'Y' } };
    expect(plainTransfer(foreign as never, ASSETS as never)).toBeUndefined();
  });

  it('reads the code of an API failure', () => {
    expect(fiatErrorCode(apiError('KYC_REQUIRED'))).toBe('KYC_REQUIRED');
    expect(fiatErrorCode({ code: 404 })).toBeUndefined();
    expect(fiatErrorCode(undefined)).toBeUndefined();
    expect(fiatErrorCode(null)).toBeUndefined();
  });
});

describe('FiatBalanceScreen', () => {
  it('refuses a page without a known action or currency', () => {
    renderAt('?action=swap&currency=EUR');

    expect(screen.getByTestId('error-hint')).toHaveTextContent(
      'This page needs an action and a currency (EUR or CHF).',
    );
    expect(mockLayoutOptions).toHaveBeenCalledWith(expect.objectContaining({ title: 'Cash balance' }));
  });

  it('refuses a page without a currency', () => {
    renderAt('?action=deposit');

    expect(screen.getByTestId('error-hint')).toBeInTheDocument();
    expect(mockGetDeposit).not.toHaveBeenCalled();
  });

  describe('deposit', () => {
    it('shows the bank details of a deposit without choosing an asset', async () => {
      mockGetDeposit.mockResolvedValue({
        currency: 'EUR',
        iban: 'LI95088110104693K000E',
        bic: 'BFRILI22',
        name: 'DFX AG',
        street: 'Bahnhofweg',
        number: '1',
        zip: '9490',
        city: 'Vaduz',
        country: 'Liechtenstein',
        reference: 'FB-1234',
        minAmount: 1,
      });
      renderAt('?action=deposit&currency=EUR');

      expect(screen.getByTestId('loading-spinner')).toBeInTheDocument();
      await waitFor(() => expect(screen.getByTestId('fiat-deposit-details')).toBeInTheDocument());
      const details = screen.getByTestId('fiat-deposit-details');
      expect(mockGetDeposit).toHaveBeenCalledWith('EUR');
      expect(details).toHaveTextContent('LI95088110104693K000E');
      expect(details).toHaveTextContent('Bahnhofweg 1, 9490 Vaduz, Liechtenstein');
      expect(details).toHaveTextContent('FB-1234');
      expect(details).toHaveTextContent(fiat(1, 'EUR'));
      expect(mockLayoutOptions).toHaveBeenCalledWith(expect.objectContaining({ title: 'Deposit to your balance' }));

      await press('Back to wallet');
      expect(mockNavigate).toHaveBeenCalledWith('/wallet');
    });

    it('leaves out the rows the API does not send', async () => {
      mockGetDeposit.mockResolvedValue({ currency: 'CHF', iban: 'CH93', bic: 'X', name: 'DFX AG' });
      renderAt('?action=deposit&currency=CHF');

      await waitFor(() => expect(screen.getByTestId('fiat-deposit-details')).toBeInTheDocument());
      expect(screen.queryByText('Address')).not.toBeInTheDocument();
      expect(screen.queryByText('Reference')).not.toBeInTheDocument();
      expect(screen.queryByText('Minimum amount')).not.toBeInTheDocument();
    });

    it('offers the verification when the API asks for it', async () => {
      mockGetDeposit.mockRejectedValue(apiError('KYC_REQUIRED'));
      renderAt('?action=deposit&currency=EUR');

      await waitFor(() =>
        expect(screen.getByTestId('error-hint')).toHaveTextContent('Please complete your verification first.'),
      );
      await press('Complete verification');
      expect(mockNavigate).toHaveBeenCalledWith('/kyc', { setRedirect: true });
    });

    it('drops an answer that arrives after the page is gone', async () => {
      let answer: (value: unknown) => void = () => undefined;
      let fail: (reason: unknown) => void = () => undefined;
      mockGetDeposit
        .mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)))
        .mockImplementationOnce(() => new Promise((_resolve, reject) => (fail = reject)));
      renderAt('?action=deposit&currency=EUR').unmount();
      renderAt('?action=deposit&currency=EUR').unmount();

      await act(async () => {
        answer({ currency: 'EUR', iban: 'X', bic: 'Y', name: 'Z' });
        fail(new Error('late'));
      });
      expect(screen.queryByTestId('fiat-deposit-details')).not.toBeInTheDocument();
    });
  });

  describe('buy', () => {
    it('places a partial buy from the balance with the chosen asset', async () => {
      mockBuy.mockResolvedValue(ORDER);
      renderAt('?action=buy&currency=EUR');

      expect(mockGetAssets).toHaveBeenCalledWith(['Bitcoin'], { buyable: true, comingSoon: false });
      const button = screen.getByRole('button', { name: 'Buy' });
      expect(button).toBeDisabled();
      fireEvent.change(screen.getByLabelText('Asset'), { target: { value: '1' } });
      type('Amount in EUR', 'abc');
      expect(button).toBeDisabled();
      type('Amount in EUR', '25.50');
      expect(button).toBeEnabled();

      await press('Buy');
      expect(mockBuy).toHaveBeenCalledWith({ currency: 'EUR', amount: 25.5, assetId: 1 });
      expect(screen.getByRole('status')).toHaveTextContent('Your order was placed.');
      expect(screen.getByTestId('fiat-order')).toHaveTextContent(fiat(25.5, 'EUR'));
      expect(screen.getByTestId('fiat-order')).toHaveTextContent('Reserved');
    });

    it('shows the text of a known code and of an unknown failure', async () => {
      mockBuy.mockRejectedValueOnce(apiError('INSUFFICIENT_BALANCE'));
      mockBuy.mockRejectedValueOnce(apiError('SOMETHING_NEW', 'The API says no.'));
      mockBuy.mockRejectedValueOnce({});
      renderAt('?action=buy&currency=CHF');
      fireEvent.change(screen.getByLabelText('Asset'), { target: { value: '2' } });
      type('Amount in CHF', '10');

      await press('Buy');
      expect(screen.getByTestId('error-hint')).toHaveTextContent('Your available balance is too low for this amount.');
      expect(screen.queryByRole('button', { name: 'Complete verification' })).not.toBeInTheDocument();
      await press('Buy');
      expect(screen.getByTestId('error-hint')).toHaveTextContent('The API says no.');
      await press('Buy');
      expect(screen.getByTestId('error-hint')).toHaveTextContent('Something went wrong. Please try again.');
    });

    it('offers no asset without a session', () => {
      mockSession = undefined;
      renderAt('?action=buy&currency=EUR');

      expect(mockGetAssets).toHaveBeenCalledWith([], { buyable: true, comingSoon: false });
    });
  });

  describe('sell', () => {
    it('places the sale and pays it from the open wallet', async () => {
      mockSell.mockResolvedValue(SELL);
      mockSendTransaction.mockResolvedValue('txid');
      renderAt('?action=sell&currency=CHF');

      expect(mockGetAssets).toHaveBeenCalledWith(['Bitcoin'], { sellable: true, comingSoon: false });
      fireEvent.change(screen.getByLabelText('Asset'), { target: { value: '1' } });
      type('Amount of the asset', 'abc');
      expect(screen.getByRole('button', { name: 'Continue' })).toBeDisabled();
      type('Amount of the asset', '0.001');
      await press('Continue');
      expect(mockSell).toHaveBeenCalledWith({ assetId: 1, currency: 'CHF', amount: 0.001 });

      const details = screen.getByTestId('fiat-sell-details');
      expect(details).toHaveTextContent('0.001 BTC');
      expect(details).toHaveTextContent(fiat(80.12, 'CHF'));
      expect(details).toHaveTextContent('bcrt1qdeposit');

      await press('Pay from wallet');
      // Only the plain transfer: the session asset, the amount and the address; no id of the order.
      expect(mockSendTransaction).toHaveBeenCalledWith({
        asset: ASSETS[0],
        amount: 0.001,
        depositAddress: 'bcrt1qdeposit',
      });
      expect(screen.getByRole('status')).toHaveTextContent(
        'Your payment was sent. The proceeds are credited to your CHF balance.',
      );
    });

    it('keeps the sale when the payment fails', async () => {
      mockSell.mockResolvedValue(SELL);
      mockSendTransaction.mockRejectedValue(new Error('Open your passkey wallet first.'));
      renderAt('?action=sell&currency=CHF');
      fireEvent.change(screen.getByLabelText('Asset'), { target: { value: '1' } });
      type('Amount of the asset', '1');
      await press('Continue');

      await press('Pay from wallet');
      expect(screen.getByTestId('error-hint')).toHaveTextContent('Open your passkey wallet first.');
      expect(screen.getByTestId('fiat-sell-details')).toBeInTheDocument();
    });

    it('asks for a manual transfer when no wallet can pay', async () => {
      mockCanSendTransaction.mockReturnValue(false);
      mockSell.mockResolvedValue(SELL);
      renderAt('?action=sell&currency=EUR');
      fireEvent.change(screen.getByLabelText('Asset'), { target: { value: '1' } });
      type('Amount of the asset', '1');
      await press('Continue');

      expect(screen.getByText('Send exactly this amount to the deposit address.')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Pay from wallet' })).not.toBeInTheDocument();
    });

    it('asks for a manual transfer when the sold asset is not one of the session', async () => {
      mockSell.mockResolvedValue({ ...SELL, asset: { id: 99, name: 'XYZ', blockchain: 'Other' } });
      renderAt('?action=sell&currency=EUR');
      fireEvent.change(screen.getByLabelText('Asset'), { target: { value: '1' } });
      type('Amount of the asset', '1');
      await press('Continue');

      expect(screen.getByText('Send exactly this amount to the deposit address.')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Pay from wallet' })).not.toBeInTheDocument();
    });

    it('shows a sale the API refused without its address, and goes back to the form', async () => {
      mockSell.mockResolvedValueOnce({ ...SELL, isValid: false, error: 'AMOUNT_TOO_LOW' });
      renderAt('?action=sell&currency=EUR');
      fireEvent.change(screen.getByLabelText('Asset'), { target: { value: '1' } });
      type('Amount of the asset', '1');
      await press('Continue');

      expect(screen.getByTestId('error-hint')).toHaveTextContent('The amount is too low.');
      expect(screen.queryByTestId('fiat-sell-details')).not.toBeInTheDocument();
      expect(screen.queryByText('bcrt1qdeposit')).not.toBeInTheDocument();
      expect(screen.queryByText('Send exactly this amount to the deposit address.')).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Pay from wallet' })).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Back to wallet' })).toBeInTheDocument();

      await press('Change the sale');
      expect(screen.getByRole('button', { name: 'Continue' })).toBeInTheDocument();
      expect(screen.queryByTestId('error-hint')).not.toBeInTheDocument();
    });

    it('shows the fallback text of a refused sale without a code', async () => {
      mockSell.mockResolvedValueOnce({ ...SELL, isValid: false });
      renderAt('?action=sell&currency=EUR');
      fireEvent.change(screen.getByLabelText('Asset'), { target: { value: '1' } });
      type('Amount of the asset', '1');
      await press('Continue');

      expect(screen.getByTestId('error-hint')).toHaveTextContent('This sale cannot be placed.');
    });

    it('shows a refused sale on the form', async () => {
      mockSell.mockRejectedValue(apiError('TRANSACTIONS_PAUSED'));
      renderAt('?action=sell&currency=EUR');
      fireEvent.change(screen.getByLabelText('Asset'), { target: { value: '1' } });
      type('Amount of the asset', '1');
      await press('Continue');

      expect(screen.getByTestId('error-hint')).toHaveTextContent(
        'This function is paused at the moment. Please try again later.',
      );
      expect(screen.getByRole('button', { name: 'Continue' })).toBeInTheDocument();
    });
  });

  describe('payout', () => {
    it('pays out to an active own bank account', async () => {
      mockPayout.mockResolvedValue({ ...ORDER, type: 'Payout', status: 'Processing', currency: 'CHF', amount: 40 });
      renderAt('?action=payout&currency=CHF');

      const select = screen.getByLabelText('Bank account');
      expect(screen.getByRole('option', { name: 'Salary – CH9300762011623852957' })).toBeInTheDocument();
      expect(screen.getByRole('option', { name: 'DE89370400440532013000' })).toBeInTheDocument();
      expect(screen.queryByRole('option', { name: 'CH5604835012345678009' })).not.toBeInTheDocument();
      fireEvent.change(select, { target: { value: '3' } });
      type('Amount in CHF', '40');

      await press('Pay out');
      expect(mockPayout).toHaveBeenCalledWith({ currency: 'CHF', amount: 40, bankAccountId: 3 });
      expect(screen.getByTestId('fiat-order')).toHaveTextContent('Processing');
    });

    it('waits for the bank accounts', () => {
      mockBankAccounts = { isLoading: true };
      renderAt('?action=payout&currency=CHF');

      expect(screen.getByTestId('loading-spinner')).toBeInTheDocument();
    });

    it('asks for an own bank account first and keeps the payout disabled', () => {
      mockBankAccounts = { isLoading: false };
      renderAt('?action=payout&currency=EUR');

      expect(screen.getByTestId('error-hint')).toHaveTextContent('Add your own bank account first.');
      type('Amount in EUR', '10');
      expect(screen.getByRole('button', { name: 'Pay out' })).toBeDisabled();
    });

    it('shows a refused payout', async () => {
      mockPayout.mockRejectedValue(apiError('BANK_ACCOUNT_NOT_VERIFIED'));
      renderAt('?action=payout&currency=EUR');
      fireEvent.change(screen.getByLabelText('Bank account'), { target: { value: '4' } });
      type('Amount in EUR', '10');

      await press('Pay out');
      expect(screen.getByTestId('error-hint')).toHaveTextContent('This bank account is not verified yet.');
    });
  });
});
