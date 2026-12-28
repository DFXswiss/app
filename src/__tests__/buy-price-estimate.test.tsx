const mockReceiveFor = jest.fn();
const mockConfirmFor = jest.fn();
const mockQuoteFor = jest.fn();
const mockUseAppParams = jest.fn();
const mockGetPersonalIbans = jest.fn();
const mockPersonalIban = jest.fn();
const mockRequestedPersonalIban = jest.fn();
let mockCustomerIdentity = 1;

const mockAssets = [
  { id: 113, name: 'BTC', uniqueName: 'Bitcoin', category: 'Public', blockchain: 'Bitcoin', description: 'Bitcoin' },
];
const mockCurrencies = [
  { id: 1, name: 'CHF', sellable: true },
  { id: 2, name: 'EUR', sellable: true },
];
const mockFiatCurrencies = [
  { name: 'EUR', personalIbanAvailable: true },
  { name: 'CHF', personalIbanAvailable: true },
];
const mockPrefCurrency = { name: 'CHF', personalIbanAvailable: true };
const mockAssetsMap = new Map([['Bitcoin', mockAssets]]);
const mockUser = { accountId: 1, kyc: { level: 0 } };
const mockGetAssets = () => mockAssets;
const mockGetAsset = (assets: any[], name: string) => assets.find((asset) => asset.name === name) ?? assets[0];
const mockIsSameAsset = () => false;
const mockGetCurrency = (currencies: any[], name: string) => currencies.find((currency) => currency.name === name);
const mockGetDefaultCurrency = (currencies: any[]) => currencies[0];

jest.mock('@dfx.swiss/react', () => {
  const buyInterface = {
    get currencies() {
      return mockCurrencies;
    },
    receiveFor: (...args: unknown[]) => mockReceiveFor(...args),
    confirmFor: (...args: unknown[]) => mockConfirmFor(...args),
    getPersonalIbans: (...args: unknown[]) => mockGetPersonalIbans(...args),
    quoteFor: (...args: unknown[]) => mockQuoteFor(...args),
  };
  return {
    ...jest.requireActual('../test-utils/personal-iban-sdk-mock').personalIbanSdkMock,
    AssetCategory: { PUBLIC: 'Public', PRIVATE: 'Private' },
    FiatPaymentMethod: { BANK: 'Bank', INSTANT: 'Instant', CARD: 'Card' },
    KycLevel: { Completed: 50 },
    PersonalIbanProvider: { FRICK: 'Frick', YAPEAL: 'Yapeal' },
    VirtualIbanStatus: {
      RESERVED: 'Reserved',
      ACTIVE: 'Active',
      EXPIRED: 'Expired',
      DEACTIVATED: 'Deactivated',
    },
    TransactionError: {
      AMOUNT_TOO_LOW: 'AmountTooLow',
      AMOUNT_TOO_HIGH: 'AmountTooHigh',
      BANK_TRANSACTION_MISSING: 'BankTransactionMissing',
      BANK_TRANSACTION_OR_VIDEO_MISSING: 'BankTransactionOrVideoMissing',
      KYC_REQUIRED: 'KycRequired',
      KYC_DATA_REQUIRED: 'KycDataRequired',
      KYC_REQUIRED_INSTANT: 'KycRequiredInstant',
      LIMIT_EXCEEDED: 'LimitExceeded',
      NATIONALITY_NOT_ALLOWED: 'NationalityNotAllowed',
      PAYMENT_METHOD_NOT_ALLOWED: 'PaymentMethodNotAllowed',
      VIDEO_IDENT_REQUIRED: 'VideoIdentRequired',
      IBAN_CURRENCY_MISMATCH: 'IbanCurrencyMismatch',
      TRADING_NOT_ALLOWED: 'TradingNotAllowed',
      RECOMMENDATION_REQUIRED: 'RecommendationRequired',
      EMAIL_REQUIRED: 'EmailRequired',
    },
    TransactionType: { BUY: 'Buy' },
    Utils: { formatAmount: (value: number) => String(value), createRules: () => ({}) },
    Validations: { Required: undefined },
    useAsset: () => ({
      getAsset: mockGetAsset,
      isSameAsset: mockIsSameAsset,
    }),
    useAssetContext: () => ({
      assets: mockAssetsMap,
      getAssets: mockGetAssets,
    }),
    useAuthContext: () => ({ session: undefined }),
    useBuy: () => buyInterface,
    useFiat: () => ({
      toSymbol: () => '',
      toDescription: () => '',
      getCurrency: mockGetCurrency,
      getDefaultCurrency: mockGetDefaultCurrency,
    }),
    useFiatContext: () => ({ currencies: mockFiatCurrencies }),
    useSessionContext: () => ({ logout: jest.fn() }),
    useUserContext: () => ({ user: mockUser, isUserLoading: false }),
  };
});

jest.mock('@dfx.swiss/react-components', () => {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const React = require('react');
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { Controller } = require('react-hook-form');

  function enrich(elements: any, control: any): any {
    if (!elements) return elements;
    return React.Children.map(elements, (element: any) => {
      if (!React.isValidElement(element)) return element;
      const children = enrich(element.props.children, control);
      return React.cloneElement(element, element.props.name ? { control, children } : { children });
    });
  }

  return {
    AssetIconVariant: {},
    Form: ({ children, control }: any) => <div>{enrich(children, control)}</div>,
    IconColor: { BLUE: 'blue' },
    SpinnerSize: { SM: 'sm', LG: 'lg' },
    StyledButton: ({ label, onClick, disabled }: any) => (
      <button type="button" onClick={onClick} disabled={disabled}>
        {label}
      </button>
    ),
    StyledButtonColor: { STURDY_WHITE: 'sturdy-white' },
    StyledButtonWidth: { MIN: 'min', FULL: 'full' },
    StyledDropdown: () => null,
    StyledHorizontalStack: ({ children }: any) => <div>{children}</div>,
    StyledInfoText: ({ children }: any) => <div>{children}</div>,
    StyledInput: ({ name, control }: any) => (
      <Controller
        name={name}
        control={control}
        render={({ field }: any) => <input aria-label={name} value={field.value ?? ''} onChange={field.onChange} />}
      />
    ),
    StyledLink: ({ children, label }: any) => <div>{label ?? children}</div>,
    StyledLoadingSpinner: () => <div data-testid="loading-spinner" />,
    StyledSearchDropdown: () => null,
    StyledVerticalStack: ({ children }: any) => <div>{children}</div>,
  };
});

jest.mock('src/components/payment/payment-info-buy', () => ({
  PaymentInformationContent: () => <div data-testid="payment-info" />,
}));
jest.mock('src/components/edit/name.edit', () => ({ NameEdit: () => null }));
jest.mock('src/components/error-hint', () => ({
  ErrorHint: ({ message }: { message: string }) => <div data-testid="error-hint">{message}</div>,
}));
jest.mock('src/components/exchange-rate', () => ({
  ExchangeRate: ({ exchangeRate, rate, fees, from, to, amountIn, amountOut }: any) => (
    <div data-testid="exchange-rate">
      {`${amountIn} ${from.name} -> ${amountOut} ${to.name} at ${exchangeRate} (${rate}), fee ${fees.total}`}
    </div>
  ),
  UnavailableFeeDisclosure: () => <div data-testid="unavailable-fee-disclosure" />,
}));
jest.mock('src/components/payment/address-switch', () => ({ AddressSwitch: () => null }));
jest.mock('src/components/payment/buy-completion', () => ({ BuyCompletion: () => <div /> }));
jest.mock('src/components/private-asset-hint', () => ({
  PrivateAssetHint: () => <p data-testid="private-asset-hint" />,
}));
jest.mock('src/components/quote-error-hint', () => ({
  QuoteErrorHint: ({ error }: { error: string }) => <div data-testid="quote-error-hint">{error}</div>,
}));
jest.mock('src/components/quote-request-error', () => ({
  SESSION_EXPIRED_ERROR: 'Session expired',
  QuoteRequestError: ({ message }: { message: string }) => <div data-testid="quote-request-error">{message}</div>,
}));
jest.mock('src/components/sanction-hint', () => ({ SanctionHint: () => null }));
jest.mock('src/config/labels', () => ({ addressLabel: () => '' }));
jest.mock('src/contexts/app-handling.context', () => ({
  CloseType: { CANCEL: 'cancel' },
  useAppHandlingContext: () => ({ isInitialized: true, closeServices: jest.fn() }),
}));
jest.mock('src/contexts/layout.context', () => ({
  useLayoutContext: () => ({ scrollToTop: jest.fn(), rootRef: { current: null } }),
}));
jest.mock('src/contexts/settings.context', () => ({
  useSettingsContext: () => ({
    translate: (_namespace: string, key: string) => key,
    translateError: (key: string) => key,
    currency: mockPrefCurrency,
  }),
}));
jest.mock('src/contexts/wallet.context', () => ({
  useWalletContext: () => ({ blockchain: undefined, isInitialized: true, switchBlockchain: jest.fn() }),
}));
jest.mock('src/contexts/window.context', () => ({ useWindowContext: () => ({ width: 800 }) }));
jest.mock('src/hooks/app-params.hook', () => ({ useAppParams: () => mockUseAppParams() }));
jest.mock('src/hooks/blockchain.hook', () => ({ useBlockchain: () => ({ toString: () => '' }) }));
jest.mock('src/hooks/debounce.hook', () => ({
  __esModule: true,
  default: (value: unknown) => {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const React = require('react');
    const [debouncedValue, setDebouncedValue] = React.useState();
    const previousValue = React.useRef();
    const serializedValue = JSON.stringify(value);

    React.useEffect(() => {
      if (serializedValue !== previousValue.current) {
        previousValue.current = serializedValue;
        setDebouncedValue(value);
      }
    }, [serializedValue, value]);

    return debouncedValue;
  },
}));
jest.mock('src/hooks/guard.hook', () => ({ useAddressGuard: () => undefined }));
jest.mock('src/hooks/layout-config.hook', () => ({ useLayoutOptions: () => undefined }));
jest.mock('src/hooks/navigation.hook', () => ({ useNavigation: () => ({ navigate: jest.fn() }) }));
jest.mock('src/hooks/personal-iban.hook', () => ({
  usePersonalIbanSelection: () => ({
    requestedPersonalIban: mockRequestedPersonalIban(),
    personalIban: mockPersonalIban(),
    customerIdentity: mockCustomerIdentity,
    hasAuthenticatedCustomer: true,
  }),
}));

import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { FeatureFlags } from 'src/config/feature-flags';
import { ESTIMATE_QUOTE_ERRORS, isEstimateQuoteError } from 'src/hooks/buy-estimate.hook';
import BuyScreen from 'src/screens/buy.screen';

const CONFIRM = 'Click here once you have issued the transfer';
const ESTIMATE = '300 CHF -> 0.0031 BTC at 95000 (95500), fee 3';

function appParams(overrides: Record<string, unknown> = {}) {
  return {
    assets: undefined,
    assetIn: 'CHF',
    assetOut: 'BTC',
    amountIn: '300',
    amountOut: undefined,
    blockchain: undefined,
    paymentMethod: undefined,
    externalTransactionId: undefined,
    flags: undefined,
    setParams: jest.fn(),
    hideTargetSelection: true,
    availableBlockchains: [],
    ...overrides,
  };
}

// The answer of PUT /v1/buy/quote for 300 CHF to BTC (standard fee, no account).
function standardQuote(overrides: Record<string, unknown> = {}) {
  return {
    amount: 300,
    estimatedAmount: 0.0031,
    rate: 95500,
    exchangeRate: 95000,
    fees: { rate: 0.0099, fixed: 0, network: 0, min: 0, dfx: 3, bank: 0, total: 3 },
    priceSteps: [],
    minVolume: 1,
    maxVolume: 1000000,
    isValid: true,
    ...overrides,
  };
}

// The account's own quote answered with a quote error (HTTP 200, isValid false).
function accountQuote(overrides: Record<string, unknown> = {}) {
  return {
    id: 91001,
    amount: 300,
    currency: { id: 1, name: 'CHF' },
    estimatedAmount: 0.003,
    asset: { id: 113, name: 'BTC', uniqueName: 'Bitcoin', category: 'Public' },
    minVolume: 1,
    maxVolume: 10000,
    isValid: false,
    error: 'LimitExceeded',
    exchangeRate: 96000,
    rate: 97000,
    fees: { total: 4 },
    priceSteps: [],
    isPersonalIban: false,
    ...overrides,
  };
}

const kycRefusal = { statusCode: 400, message: 'KycRequired', code: 'KycRequired' };

function targetAmountField(): HTMLInputElement {
  return screen.getByLabelText('targetAmount') as HTMLInputElement;
}

describe('buy page price estimate (switch buyPriceEstimate)', () => {
  const initialSwitch = FeatureFlags.buyPriceEstimate;

  beforeEach(() => {
    jest.clearAllMocks();
    FeatureFlags.buyPriceEstimate = true;
    mockCustomerIdentity = 1;
    mockUseAppParams.mockReturnValue(appParams());
    mockGetPersonalIbans.mockResolvedValue([]);
    mockPersonalIban.mockReturnValue(undefined);
    mockRequestedPersonalIban.mockReturnValue(undefined);
    mockConfirmFor.mockResolvedValue(undefined);
    mockAssets[0].category = 'Public';
  });

  afterAll(() => {
    FeatureFlags.buyPriceEstimate = initialSwitch;
  });

  it('shows amount, rate and fees of the standard quote next to the KYC notice for an unverified account', async () => {
    mockReceiveFor.mockRejectedValue(kycRefusal);
    mockQuoteFor.mockResolvedValue(standardQuote());

    const { container } = render(<BuyScreen />);

    await waitFor(() => expect(screen.getByTestId('exchange-rate')).toHaveTextContent(ESTIMATE));
    expect(targetAmountField().value).toBe('0.0031');
    expect(screen.getByText('You get about')).toBeInTheDocument();
    expect(screen.getByTestId('quote-error-hint')).toHaveTextContent('KycRequired');

    // the estimate asks the public quote of the SDK (no token) for the same request
    expect(mockQuoteFor).toHaveBeenCalledTimes(1);
    expect(mockQuoteFor).toHaveBeenCalledWith({
      currency: expect.objectContaining({ id: 1, name: 'CHF' }),
      asset: expect.objectContaining({ id: 113, name: 'BTC' }),
      amount: 300,
      paymentMethod: 'Bank',
    });

    // writing the estimate into the form starts no new quote
    expect(mockReceiveFor).toHaveBeenCalledTimes(1);

    // the purchase cannot start: no payment details, no confirmation, a submit confirms nothing
    expect(screen.queryByTestId('payment-info')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: CONFIRM })).not.toBeInTheDocument();
    fireEvent.submit(container.querySelector('form') as HTMLFormElement);
    expect(mockConfirmFor).not.toHaveBeenCalled();
  });

  it('asks the estimate for the target amount and writes the spend amount when the customer entered what they get', async () => {
    mockUseAppParams.mockReturnValue(appParams({ amountIn: undefined, amountOut: '0.0031' }));
    mockReceiveFor.mockRejectedValue(kycRefusal);
    mockQuoteFor.mockResolvedValue(standardQuote());

    render(<BuyScreen />);

    await waitFor(() => expect(screen.getByTestId('exchange-rate')).toHaveTextContent(ESTIMATE));
    expect(mockQuoteFor).toHaveBeenCalledWith({
      currency: expect.objectContaining({ id: 1 }),
      asset: expect.objectContaining({ id: 113 }),
      targetAmount: 0.0031,
      paymentMethod: 'Bank',
    });
    expect((screen.getByLabelText('amount') as HTMLInputElement).value).toBe('300');
    expect(mockReceiveFor).toHaveBeenCalledTimes(1);
  });

  it('shows the standard price, never the account quote with its own fee, when the API answers a limit error', async () => {
    mockReceiveFor.mockResolvedValue(accountQuote());
    mockQuoteFor.mockResolvedValue(standardQuote());

    render(<BuyScreen />);

    await waitFor(() => expect(screen.getByTestId('exchange-rate')).toHaveTextContent(ESTIMATE));
    expect(targetAmountField().value).toBe('0.0031');
    expect(screen.getByTestId('quote-error-hint')).toHaveTextContent('LimitExceeded');
    expect(screen.queryByTestId('payment-info')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: CONFIRM })).not.toBeInTheDocument();
    expect(mockQuoteFor).toHaveBeenCalledWith(expect.objectContaining({ amount: 300 }));
    // the refused account quote asks no exact price
    expect(mockReceiveFor).toHaveBeenCalledTimes(1);
  });

  it('shows no price for an account quote with a limit error when the estimate cannot be loaded', async () => {
    mockReceiveFor.mockResolvedValue(accountQuote());
    mockQuoteFor.mockRejectedValue({ statusCode: 503, message: 'Price temporarily unavailable' });

    render(<BuyScreen />);

    await waitFor(() => expect(mockQuoteFor).toHaveBeenCalledTimes(1));
    await act(async () => undefined);
    expect(screen.getByTestId('quote-error-hint')).toHaveTextContent('LimitExceeded');
    expect(screen.queryByTestId('exchange-rate')).not.toBeInTheDocument();
    expect(targetAmountField().value).toBe('');
  });

  it('keeps the exact price and the payment details of a provisionally approved quote, without an estimate', async () => {
    mockReceiveFor.mockResolvedValue(
      accountQuote({ error: 'KycRequired', provisionalApproval: true, iban: 'CH0000000000000000000' }),
    );

    render(<BuyScreen />);

    await waitFor(() => expect(screen.getByTestId('payment-info')).toBeInTheDocument());
    await waitFor(() => expect(mockReceiveFor).toHaveBeenCalledTimes(2));
    expect(mockReceiveFor).toHaveBeenLastCalledWith(expect.objectContaining({ exactPrice: true }));
    expect(screen.queryByTestId('quote-error-hint')).not.toBeInTheDocument();
    expect(screen.getByTestId('exchange-rate')).toHaveTextContent('300 CHF -> 0.003 BTC at 96000 (97000), fee 4');
    expect(mockQuoteFor).not.toHaveBeenCalled();
  });

  it('shows the estimate for the personal-IBAN KYC refusal as well', async () => {
    mockPersonalIban.mockReturnValue('Frick');
    mockRequestedPersonalIban.mockReturnValue('Frick');
    mockReceiveFor.mockRejectedValue(kycRefusal);
    mockQuoteFor.mockResolvedValue(standardQuote());

    render(<BuyScreen />);

    await waitFor(() => expect(screen.getByTestId('exchange-rate')).toHaveTextContent(ESTIMATE));
    expect(screen.getByTestId('quote-error-hint')).toHaveTextContent('KycRequired');
    expect(screen.queryByRole('button', { name: CONFIRM })).not.toBeInTheDocument();
  });

  it('shows no price for a refusal that verification does not lift', async () => {
    mockReceiveFor.mockRejectedValue({
      statusCode: 400,
      message: 'PaymentMethodNotAllowed',
      code: 'PaymentMethodNotAllowed',
    });

    render(<BuyScreen />);

    await waitFor(() => expect(screen.getByTestId('quote-error-hint')).toHaveTextContent('PaymentMethodNotAllowed'));
    expect(mockQuoteFor).not.toHaveBeenCalled();
    expect(screen.queryByTestId('exchange-rate')).not.toBeInTheDocument();
    expect(targetAmountField().value).toBe('');
  });

  it('keeps the page without a price while the switch is off', async () => {
    FeatureFlags.buyPriceEstimate = false;
    mockReceiveFor.mockRejectedValue(kycRefusal);

    render(<BuyScreen />);

    await waitFor(() => expect(screen.getByTestId('quote-error-hint')).toHaveTextContent('KycRequired'));
    expect(mockQuoteFor).not.toHaveBeenCalled();
    expect(screen.queryByTestId('exchange-rate')).not.toBeInTheDocument();
    expect(targetAmountField().value).toBe('');
  });

  it('keeps the page without a price while the switch is off, also for the personal-IBAN refusal and an account quote error', async () => {
    FeatureFlags.buyPriceEstimate = false;
    mockPersonalIban.mockReturnValue('Frick');
    mockRequestedPersonalIban.mockReturnValue('Frick');
    mockReceiveFor.mockRejectedValue(kycRefusal);

    const { unmount } = render(<BuyScreen />);
    await waitFor(() => expect(screen.getByTestId('quote-error-hint')).toHaveTextContent('KycRequired'));
    expect(mockQuoteFor).not.toHaveBeenCalled();
    unmount();

    mockPersonalIban.mockReturnValue(undefined);
    mockRequestedPersonalIban.mockReturnValue(undefined);
    mockReceiveFor.mockReset();
    mockReceiveFor.mockResolvedValue(accountQuote());
    render(<BuyScreen />);
    await waitFor(() => expect(screen.getByTestId('quote-error-hint')).toHaveTextContent('LimitExceeded'));
    // as before: the exact price of the account quote fills the amount, without rate and fees
    await waitFor(() => expect(targetAmountField().value).toBe('0.003'));
    expect(screen.queryByTestId('exchange-rate')).not.toBeInTheDocument();
    expect(mockQuoteFor).not.toHaveBeenCalled();
  });

  it('keeps the notice alone when the estimate cannot be loaded', async () => {
    mockReceiveFor.mockRejectedValue(kycRefusal);
    mockQuoteFor.mockRejectedValue({ statusCode: 503, message: 'Price temporarily unavailable' });

    render(<BuyScreen />);

    await waitFor(() => expect(mockQuoteFor).toHaveBeenCalledTimes(1));
    await act(async () => undefined);
    expect(screen.getByTestId('quote-error-hint')).toHaveTextContent('KycRequired');
    expect(screen.queryByTestId('exchange-rate')).not.toBeInTheDocument();
    expect(screen.queryByTestId('quote-request-error')).not.toBeInTheDocument();
    expect(targetAmountField().value).toBe('');
  });

  it('shows no price for a private asset without its flag', async () => {
    mockAssets[0].category = 'Private';
    mockReceiveFor.mockRejectedValue(kycRefusal);
    mockQuoteFor.mockResolvedValue(standardQuote());

    render(<BuyScreen />);

    await waitFor(() => expect(mockQuoteFor).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(targetAmountField().value).toBe('0.0031'));
    expect(screen.queryByTestId('exchange-rate')).not.toBeInTheDocument();
  });

  it('drops an estimate that arrives after the customer changed the amount', async () => {
    let resolveEstimate: (value: unknown) => void = () => undefined;
    mockReceiveFor.mockRejectedValue(kycRefusal);
    mockQuoteFor.mockReturnValueOnce(new Promise((resolve) => (resolveEstimate = resolve)));
    mockQuoteFor.mockResolvedValue(standardQuote({ amount: 500, estimatedAmount: 0.0052 }));

    render(<BuyScreen />);

    await waitFor(() => expect(mockQuoteFor).toHaveBeenCalledTimes(1));
    fireEvent.change(screen.getByLabelText('amount'), { target: { value: '500' } });
    await act(async () => resolveEstimate(standardQuote()));

    await waitFor(() => expect(targetAmountField().value).toBe('0.0052'));
    expect(mockQuoteFor).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId('exchange-rate')).toHaveTextContent('500 CHF -> 0.0052 BTC');
  });

  it('drops an estimate that arrives after the customer emptied the amount', async () => {
    let resolveEstimate: (value: unknown) => void = () => undefined;
    mockReceiveFor.mockRejectedValue(kycRefusal);
    mockQuoteFor.mockReturnValueOnce(new Promise((resolve) => (resolveEstimate = resolve)));

    render(<BuyScreen />);

    await waitFor(() => expect(mockQuoteFor).toHaveBeenCalledTimes(1));
    fireEvent.change(screen.getByLabelText('amount'), { target: { value: '' } });
    await act(async () => resolveEstimate(standardQuote()));

    expect(targetAmountField().value).toBe('');
    expect(screen.queryByTestId('exchange-rate')).not.toBeInTheDocument();
  });

  it('drops an estimate that arrives after the page was left', async () => {
    let resolveEstimate: (value: unknown) => void = () => undefined;
    mockReceiveFor.mockRejectedValue(kycRefusal);
    mockQuoteFor.mockReturnValueOnce(new Promise((resolve) => (resolveEstimate = resolve)));

    const { unmount } = render(<BuyScreen />);

    await waitFor(() => expect(mockQuoteFor).toHaveBeenCalledTimes(1));
    unmount();
    await act(async () => resolveEstimate(standardQuote()));
    expect(screen.queryByTestId('exchange-rate')).not.toBeInTheDocument();
  });

  it('drops an estimate that arrives for another account', async () => {
    let resolveEstimate: (value: unknown) => void = () => undefined;
    mockReceiveFor.mockRejectedValue(kycRefusal);
    mockQuoteFor.mockReturnValueOnce(new Promise((resolve) => (resolveEstimate = resolve)));

    const { rerender } = render(<BuyScreen />);

    await waitFor(() => expect(mockQuoteFor).toHaveBeenCalledTimes(1));
    mockCustomerIdentity = 2;
    rerender(<BuyScreen />);
    await act(async () => resolveEstimate(standardQuote()));

    expect(screen.queryByTestId('exchange-rate')).not.toBeInTheDocument();
  });
});

describe('isEstimateQuoteError', () => {
  it('names the quote errors that verification, data, a limit request, a recommendation or an email lift', () => {
    expect(ESTIMATE_QUOTE_ERRORS).toEqual([
      'KycRequired',
      'KycDataRequired',
      'KycRequiredInstant',
      'LimitExceeded',
      'BankTransactionMissing',
      'BankTransactionOrVideoMissing',
      'VideoIdentRequired',
      'RecommendationRequired',
      'EmailRequired',
    ]);
    for (const error of ESTIMATE_QUOTE_ERRORS) expect(isEstimateQuoteError(error)).toBe(true);
  });

  it('refuses no error and the refusals that verification does not lift', () => {
    expect(isEstimateQuoteError(undefined)).toBe(false);
    for (const error of [
      'NationalityNotAllowed',
      'IbanCurrencyMismatch',
      'PaymentMethodNotAllowed',
      'TradingNotAllowed',
    ]) {
      expect(isEstimateQuoteError(error as never)).toBe(false);
    }
  });
});
