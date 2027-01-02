const mockReceiveFor = jest.fn();
const mockUseAppParams = jest.fn();
const mockSetParams = jest.fn();
const mockUpdateAccount = jest.fn();
const mockSendTransaction = jest.fn();
const mockResubmitTransaction = jest.fn();
const mockCanSendTransaction = jest.fn();
const mockGetBalances = jest.fn();
const mockNavigate = jest.fn();
const mockLogout = jest.fn();
const mockHandOff = jest.fn();
const mockCloseServices = jest.fn();
const mockSwitchBlockchain = jest.fn();
const mockLayoutOptions = jest.fn();
const mockQuoteErrorProps = jest.fn();

const chf = { name: 'CHF', sellable: true };
const eur = { name: 'EUR', sellable: true };
const gbp = { name: 'GBP', sellable: false };
const eth = {
  id: 1,
  name: 'ETH',
  uniqueName: 'Ethereum/ETH',
  category: 'Public',
  blockchain: 'Ethereum',
  description: 'Ethereum',
};
const btc = {
  id: 2,
  name: 'BTC',
  uniqueName: 'Bitcoin',
  category: 'Public',
  blockchain: 'Bitcoin',
  description: 'Bitcoin',
};
const usdtPrivate = {
  id: 3,
  name: 'USDT',
  uniqueName: 'Ethereum/USDT',
  category: 'Private',
  blockchain: 'Ethereum',
  description: 'Tether',
};
const bankAccount = { id: 1, iban: 'CH9300762011623852957', preferredCurrency: { name: 'CHF', sellable: true } };
const bankAccountAlt = { id: 2, iban: 'DE89370400440532013000', preferredCurrency: { name: 'CHF', sellable: true } };
let mockAssets = [eth];
let mockSession: { address: string; account?: number } | undefined;
// a signed-in session of account 7: AlreadyVerifiedLink reads the user of the session's account (useCustomerUser)
const SIGNED_IN = { address: '0xabc', account: 7 };
let mockActiveWallet: string | undefined;
let mockFlags: string | undefined;
let mockHideTarget = true;
let mockUser: { accountId?: number; kyc: { level: number }; capabilities?: object } | undefined;
// as AlreadyVerifiedLink reads the context user: only an explicit true of canLinkVerifiedAccount
function mockCanLink(): boolean {
  return (mockUser?.capabilities as { canLinkVerifiedAccount?: unknown } | undefined)?.canLinkVerifiedAccount === true;
}
let mockIsLoggedIn = false;
// What SessionUserProvider hands out: nothing by default, so useCustomerUser reads the SDK's user of the session's
// account; after a switch of the account it is the user loaded for the new session.
let mockSessionUser: { user?: object; isSettled?: boolean; isNewest?: boolean } = {};
// true: the mocked quote hint renders the real AlreadyVerifiedLink instead of its stand-in
let mockRealLink = false;
let mockIsUserLoading = false;
let mockHasBankAccount = true;
const mockGetAsset = (list: any[], name?: string) =>
  name ? (list ?? []).find((a: any) => a.name === name) : undefined;
// The DFX API's asset list: still loading, loaded with none of it sold on the asked chain, or not loaded at all.
let mockAssetsLoading = false;
let mockNoneOnChain = false;
let mockNoAssetsLoaded = false;
const mockGetAssetsCalls = jest.fn();
const mockGetAssets = (...args: unknown[]) => {
  mockGetAssetsCalls(...args);
  return mockNoneOnChain ? [] : mockAssets;
};
const mockLayoutEnabled = jest.fn();
const mockAddressGuard = jest.fn();
const mockBankSelectorProps = jest.fn();
const mockIsSameAsset = (asset: any, filter: string) => asset.name === filter || asset.uniqueName === filter;
const mockGetCurrency = (list: any[], name?: string) => (list ?? []).find((c: any) => c.name === name);
const mockGetDefaultCurrency = (list: any[]) => list?.[0];
const mockCurrencies = [chf, eur, gbp];
const mockFormatIban = jest.fn((iban: string): string | undefined => iban);
let mockWalletBlockchain: string | undefined = 'Ethereum';
let mockPrefCurrency: { name: string } | undefined;
let mockIsInitialized = true;
let mockIsHandingOff = false;
// The app-wide lists: `default` gives the list the tests use; undefined is a list that has not loaded (or failed).
let mockContextCurrencies: any[] | undefined;
let mockContextBankAccounts: any[] | undefined | 'default';
let mockContextBankAccountsError: string | undefined;
const mockGetAccounts = jest.fn();
const mockGetCurrencies = jest.fn();
const mockSellInterface = {
  get currencies() {
    return mockContextCurrencies;
  },
  receiveFor: (...args: unknown[]) => mockReceiveFor(...args),
  checkAddress: () => Promise.resolve({ result: 'Unknown' }),
};
// The key itself; with mockInterpolate the key with its placeholders filled in, for a test that reads a value.
let mockInterpolate = false;
const mockTranslate = (_ns: string, key: string, params?: Record<string, unknown>) =>
  mockInterpolate && params ? key.replace(/{{(\w+)}}/g, (_match, name: string) => String(params[name])) : key;
const mockFormatAmountCrypto = jest.fn((n: number) => String(n));
const mockTranslateError = (key: string) => key;
const mockBlockchains = ['Ethereum', 'Bitcoin'];

jest.mock('@dfx.swiss/react', () => ({
  AssetCategory: { PUBLIC: 'Public', PRIVATE: 'Private' },
  Blockchain: { BITCOIN: 'Bitcoin', ETHEREUM: 'Ethereum' },
  KycLevel: { Completed: 50 },
  TransactionError: {
    AMOUNT_TOO_LOW: 'AmountTooLow',
    AMOUNT_TOO_HIGH: 'AmountTooHigh',
    LIMIT_EXCEEDED: 'LimitExceeded',
    KYC_REQUIRED: 'KycRequired',
    KYC_DATA_REQUIRED: 'KycDataRequired',
    KYC_REQUIRED_INSTANT: 'KycRequiredInstant',
    BANK_TRANSACTION_MISSING: 'BankTransactionMissing',
    BANK_TRANSACTION_OR_VIDEO_MISSING: 'BankTransactionOrVideoMissing',
    VIDEO_IDENT_REQUIRED: 'VideoIdentRequired',
    NATIONALITY_NOT_ALLOWED: 'NationalityNotAllowed',
    IBAN_CURRENCY_MISMATCH: 'IbanCurrencyMismatch',
    PAYMENT_METHOD_NOT_ALLOWED: 'PaymentMethodNotAllowed',
    TRADING_NOT_ALLOWED: 'TradingNotAllowed',
    RECOMMENDATION_REQUIRED: 'RecommendationRequired',
    EMAIL_REQUIRED: 'EmailRequired',
    TAX_RESIDENCE_REQUIRED: 'TaxResidenceRequired',
  },
  TransactionType: { SELL: 'Sell' },
  SellAddressCheckResult: { OK: 'Ok', LIKELY_RETURN: 'LikelyReturn', UNKNOWN: 'Unknown' },
  Utils: {
    formatAmount: (n: number) => String(n),
    formatAmountCrypto: (n: number) => mockFormatAmountCrypto(n),
    formatIban: (...args: unknown[]) => mockFormatIban(...args),
    createRules: (rules: Record<string, unknown>) => rules,
  },
  Validations: { Required: { required: { value: true, message: 'required' } } },
  useAsset: () => ({
    getAsset: mockGetAsset,
    isSameAsset: mockIsSameAsset,
  }),
  useAssetContext: () => ({
    assets: mockNoAssetsLoaded
      ? new Map()
      : new Map([
          ['Ethereum', mockAssets.filter((a) => a.blockchain === 'Ethereum')],
          ['Bitcoin', mockAssets.filter((a) => a.blockchain === 'Bitcoin')],
        ]),
    assetsLoading: mockAssetsLoading,
    getAssets: mockGetAssets,
  }),
  useAuthContext: () => ({ session: mockSession, isLoggedIn: mockIsLoggedIn }),
  useBankAccount: () => ({ getAccounts: (...args: unknown[]) => mockGetAccounts(...args) }),
  useBankAccountContext: () => ({
    bankAccounts:
      mockContextBankAccounts === 'default' ? (mockHasBankAccount ? [bankAccount] : []) : mockContextBankAccounts,
    error: mockContextBankAccountsError,
    updateAccount: (...args: unknown[]) => mockUpdateAccount(...args),
  }),
  useFiat: () => ({
    getCurrencies: (...args: unknown[]) => mockGetCurrencies(...args),
    toDescription: () => 'Swiss Franc',
    getCurrency: mockGetCurrency,
    getDefaultCurrency: mockGetDefaultCurrency,
  }),
  useSell: () => mockSellInterface,
  useSessionContext: () => ({ logout: mockLogout }),
  useUserContext: () => ({ user: mockUser, isUserLoading: mockIsUserLoading }),
}));

jest.mock('@dfx.swiss/react-components', () => {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const React = require('react');
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { Controller } = require('react-hook-form');

  function enrich(elements: any, control: any, rules: any, errors: any): any {
    if (!elements) return elements;
    return React.Children.map(elements, (element: any) => {
      if (!React.isValidElement(element)) return element;
      const props: any = element.props;
      const newChildren = enrich(props.children, control, rules, errors);
      if (props.name) {
        return React.cloneElement(element, {
          control,
          rules: rules?.[props.name],
          error: errors?.[props.name],
          children: newChildren,
        });
      }
      return React.cloneElement(element, { children: newChildren });
    });
  }

  return {
    AssetIconVariant: {},
    CopyButton: () => null,
    DfxIcon: () => null,
    IconColor: { RED: 'Red' },
    IconSize: {},
    IconVariant: {},
    Form: ({ children, control, errors, onSubmit, rules }: any) => (
      <div>
        {enrich(children, control, rules, errors)}
        <button
          type="button"
          data-testid="form-submit"
          onClick={() =>
            onSubmit?.({
              preventDefault() {
                return undefined;
              },
            })
          }
        >
          submit
        </button>
      </div>
    ),
    SpinnerSize: { SM: 'sm', LG: 'lg' },
    // aria-disabled, not disabled: a click still reaches the screen, which must refuse it itself.
    StyledButton: ({ label, onClick, isLoading, color, disabled }: any) => (
      <button
        type="button"
        onClick={onClick}
        aria-busy={isLoading}
        aria-disabled={Boolean(disabled)}
        data-color={color}
      >
        {label}
      </button>
    ),
    StyledButtonColor: { BLUE: 'blue', STURDY_WHITE: 'sturdy-white' },
    StyledButtonWidth: { MIN: 'min', FULL: 'full' },
    StyledDropdown: ({ name, items, labelFunc, descriptionFunc, control, rules }: any) => (
      <Controller
        name={name}
        control={control}
        rules={rules}
        render={({ field }: any) => (
          <div data-testid={`dropdown-${name}`}>
            {(items ?? []).map((item: any, index: number) => (
              <button
                key={`${labelFunc(item)}-${index}`}
                type="button"
                data-testid={`select-${name}-${index}`}
                onClick={() => field.onChange(item)}
              >
                {labelFunc(item)}
                {descriptionFunc?.(item)}
              </button>
            ))}
          </div>
        )}
      />
    ),
    StyledHorizontalStack: ({ children }: any) => <div>{children}</div>,
    StyledInput: ({
      name,
      control,
      rules,
      error,
      buttonLabel,
      buttonClick,
      forceErrorMessage,
      loading,
      disabled,
    }: any) =>
      name ? (
        <Controller
          name={name}
          control={control}
          rules={rules}
          render={({ field }: any) => (
            <>
              <input
                data-testid={`input-${name}`}
                value={field.value ?? ''}
                disabled={Boolean(loading || disabled)}
                onChange={(e: any) => field.onChange(e.target.value)}
              />
              {error && <div data-testid={`field-error-${name}`}>{error.message}</div>}
              {buttonLabel && (
                <button type="button" data-testid={`input-${name}-max`} onClick={buttonClick}>
                  {buttonLabel}
                </button>
              )}
              {forceErrorMessage && <div data-testid={`input-${name}-error`}>{forceErrorMessage}</div>}
            </>
          )}
        />
      ) : null,
    StyledLink: ({ children, label, onClick }: any) =>
      onClick ? (
        <button type="button" onClick={onClick}>
          {label}
        </button>
      ) : (
        <div>{label ?? children}</div>
      ),
    StyledLoadingSpinner: () => <div data-testid="loading-spinner" />,
    StyledSearchDropdown: ({
      name,
      items,
      labelFunc,
      control,
      rules,
      filterFunc,
      balanceFunc,
      descriptionFunc,
      assetIconFunc,
    }: any) => (
      <Controller
        name={name}
        control={control}
        rules={rules}
        render={({ field }: any) => (
          <div data-testid={`dropdown-${name}`}>
            {items?.[0] && filterFunc?.(items[0], undefined)}
            {items?.[0] && filterFunc?.(items[0], 'eth')}
            {items?.[0] && balanceFunc?.(items[0])}
            {items?.[0] && descriptionFunc?.(items[0])}
            {items?.[0] && assetIconFunc?.(items[0])}
            {(items ?? []).map((item: any) => (
              <button
                key={labelFunc(item)}
                type="button"
                data-testid={`select-${name}-${labelFunc(item)}`}
                onClick={() => field.onChange(item)}
              >
                {labelFunc(item)}
              </button>
            ))}
          </div>
        )}
      />
    ),
    StyledVerticalStack: ({ children }: any) => <div>{children}</div>,
  };
});

jest.mock('src/components/order/bank-account-selector', () => ({
  BankAccountSelector: (props: any) => {
    const { onChange, onModalToggle } = props;
    mockBankSelectorProps(props);
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const React = require('react');
    React.useEffect(() => {
      if (mockHasBankAccount) onChange(bankAccount);
    }, []);
    return (
      <div data-testid="bank-account-selector">
        <button type="button" data-testid="bank-account-toggle" onClick={() => onModalToggle(true)}>
          toggle
        </button>
        <button type="button" data-testid="bank-account-alt" onClick={() => onChange(bankAccountAlt)}>
          alt
        </button>
      </div>
    );
  },
}));
jest.mock('src/components/payment/payment-info-sell', () => ({
  PaymentInformationContent: ({ info, infoText }: any) => (
    <div data-testid="payment-info">
      {info.amount}
      <span data-testid="payment-info-text">{infoText}</span>
    </div>
  ),
}));
jest.mock('../components/error-hint', () => ({
  ErrorHint: ({ message }: any) => <div data-testid="error-hint">{message}</div>,
}));
jest.mock('../components/exchange-rate', () => ({
  ExchangeRate: () => <div data-testid="exchange-rate" />,
  // The wallet design's rate card without a quote: "Exchange rate —".
  UnavailableFeeDisclosure: () => <div data-testid="exchange-rate-unavailable" />,
}));
jest.mock('../components/payment/address-switch', () => ({
  AddressSwitch: ({ onClose }: any) => (
    <div data-testid="address-switch">
      <button type="button" data-testid="address-switch-confirm" onClick={() => onClose(true)}>
        confirm
      </button>
      <button type="button" data-testid="address-switch-cancel" onClick={() => onClose(false)}>
        cancel
      </button>
    </div>
  ),
}));
jest.mock('../components/payment/sell-completion', () => {
  const { SellCompletion } = jest.requireActual('../components/payment/sell-completion');
  return {
    SellCompletion: (props: any) => (
      <div data-testid="sell-completion">
        <SellCompletion {...props} />
      </div>
    ),
  };
});
jest.mock('../components/private-asset-hint', () => ({
  PrivateAssetHint: () => <div data-testid="private-asset-hint" />,
}));
jest.mock('../components/quote-error-hint', () => ({
  QuoteErrorHint: (props: any) => {
    mockQuoteErrorProps(props);
    const { AlreadyVerifiedLink } = jest.requireActual('../components/already-verified-link');
    return (
      <div data-testid="quote-error">
        {props.error}
        {mockRealLink && props.showAlreadyVerifiedLink && <AlreadyVerifiedLink />}
        {/* as AlreadyVerifiedLink: the capability of the context user decides, without the field level 0 */}
        {!mockRealLink && props.showAlreadyVerifiedLink && mockCanLink() && <span>I am already verified with DFX</span>}
      </div>
    );
  },
}));
jest.mock('../contexts/session-user.context', () => ({ useSessionUser: () => mockSessionUser }));
jest.mock('../components/sanction-hint', () => ({ SanctionHint: () => <div data-testid="sanction-hint" /> }));
jest.mock('../config/labels', () => ({ addressLabel: (wallet: any) => wallet?.address ?? '' }));
jest.mock('../contexts/app-handling.context', () => ({
  CloseType: { SELL: 'Sell' },
  useAppHandlingContext: () => ({
    isInitialized: mockIsInitialized,
    handOff: mockHandOff,
    closeServices: mockCloseServices,
    isHandingOff: mockIsHandingOff,
  }),
}));
jest.mock('../contexts/layout.context', () => ({
  useLayoutContext: () => ({ scrollToTop: jest.fn(), rootRef: { current: null } }),
}));
jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({
    translate: mockTranslate,
    translateError: mockTranslateError,
    currency: mockPrefCurrency,
  }),
}));
jest.mock('../contexts/wallet.context', () => ({
  WalletType: { PASSKEY: 'Passkey' },
  useWalletContext: () => ({
    blockchain: mockWalletBlockchain,
    activeWallet: mockActiveWallet,
    switchBlockchain: mockSwitchBlockchain,
  }),
}));
jest.mock('src/contexts/window.context', () => ({
  useWindowContext: () => ({ width: 800 }),
}));
jest.mock('../hooks/app-params.hook', () => ({
  useAppParams: () => mockUseAppParams(),
}));
jest.mock('../hooks/blockchain.hook', () => ({
  useBlockchain: () => ({ toString: () => 'Ethereum' }),
}));
jest.mock('../hooks/guard.hook', () => ({
  useAddressGuard: (...args: unknown[]) => mockAddressGuard(...args),
}));
jest.mock('../hooks/layout-config.hook', () => ({
  useLayoutOptions: (opts: unknown, enabled?: boolean) => {
    mockLayoutOptions(opts);
    mockLayoutEnabled(enabled);
  },
}));
jest.mock('../hooks/navigation.hook', () => ({
  useNavigation: () => ({ navigate: mockNavigate }),
}));
// passkey-submit reads its texts from passkey-host, which loads the wallet SDK; the sell screen needs only the codes.
jest.mock('../components/home/wallet/passkey-host', () => ({
  PASSKEY_GENERIC_ERROR: 'Something went wrong. Please try again.',
  passkeyMessage: (error: unknown) => (error instanceof Error ? error.message : 'Something went wrong.'),
}));
let mockSentRow: Record<string, unknown> | undefined;
jest.mock('../components/home/wallet/passkey-payment-status', () => ({ useSubmittedPayment: () => mockSentRow }));
jest.mock('../hooks/tx-helper.hook', () => ({
  useTxHelper: () => ({
    getBalances: (...args: unknown[]) => mockGetBalances(...args),
    sendTransaction: (...args: unknown[]) => mockSendTransaction(...args),
    resubmitTransaction: (...args: unknown[]) => mockResubmitTransaction(...args),
    canSendTransaction: () => mockCanSendTransaction(),
  }),
}));

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { WalletDesignProvider } from 'src/contexts/wallet-design.context';
import SellScreen, {
  SELL_FORM_LOAD_FAILED,
  WALLET_SELL_FAILED,
  WALLET_SELL_UNAVAILABLE,
} from 'src/screens/sell.screen';
import { setOpenPasskey, type OpenPasskey } from 'src/components/home/wallet/passkey-session';
import { PASSKEY_ERROR_FUNDS } from 'src/components/home/wallet/passkey-error-text';
import { retryKeptPayment } from 'src/components/home/wallet/passkey-submit';
import { SALE_CHANGES } from 'src/__fixtures__/sale-changes';
import { SALE_PREPARE_ENDED, SALE_QUOTE_CHANGED, SELL_OFFER_INVALID } from 'src/util/sell-failure';
import { WALLET_CHOICE_REQUIRED, WalletChoiceRequiredError } from 'src/hooks/wallets/injected-provider';

afterEach(() => {
  mockSessionUser = {};
  mockRealLink = false;
});

function baseAppParams(overrides: Record<string, unknown> = {}) {
  return {
    assets: undefined,
    assetIn: 'ETH',
    assetOut: 'CHF',
    amountIn: undefined,
    amountOut: undefined,
    blockchain: 'Ethereum',
    externalTransactionId: 'ext-1',
    flags: mockFlags,
    setParams: mockSetParams,
    hideTargetSelection: mockHideTarget,
    availableBlockchains: mockBlockchains,
    ...overrides,
  };
}

function quoteFor(req: any) {
  const spendAmount = req.amount !== undefined ? Number(req.amount) : 0.1;
  const getAmount = req.targetAmount !== undefined ? Number(req.targetAmount) : 250;
  return {
    id: 10,
    amount: spendAmount,
    estimatedAmount: getAmount,
    currency: chf,
    asset: mockAssets[0],
    minVolume: 0.001,
    maxVolume: 100,
    isValid: true,
    exchangeRate: 2500,
    rate: 2500,
    feesTarget: {},
    priceSteps: [],
  };
}

async function flushQuote() {
  // The lists the screen loads itself (bank accounts on the wallet page) arrive first, then the quote's debounce runs.
  await act(async () => {
    for (let i = 0; i < 5; i += 1) {
      await Promise.resolve();
    }
  });
  await act(async () => {
    jest.advanceTimersByTime(500);
  });
  await act(async () => {
    for (let i = 0; i < 20; i += 1) {
      await Promise.resolve();
    }
  });
}

describe('SellScreen', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
    mockInterpolate = false;
    mockFormatAmountCrypto.mockImplementation((n: number) => String(n));
    mockAssets = [eth];
    mockAssetsLoading = false;
    mockNoneOnChain = false;
    mockNoAssetsLoaded = false;
    mockSession = undefined;
    mockActiveWallet = undefined;
    mockFlags = undefined;
    mockHideTarget = true;
    mockUser = undefined;
    mockIsLoggedIn = false;
    mockIsUserLoading = false;
    mockHasBankAccount = true;
    mockContextCurrencies = mockCurrencies;
    mockContextBankAccounts = 'default';
    mockContextBankAccountsError = undefined;
    mockGetAccounts.mockResolvedValue([{ ...bankAccount, active: true }]);
    mockGetCurrencies.mockResolvedValue(mockCurrencies);
    mockWalletBlockchain = 'Ethereum';
    mockPrefCurrency = chf;
    mockIsInitialized = true;
    mockIsHandingOff = false;
    mockFormatIban.mockImplementation((iban: string) => iban);
    mockCanSendTransaction.mockReturnValue(false);
    mockGetBalances.mockResolvedValue([{ asset: eth, amount: 10 }]);
    mockUpdateAccount.mockResolvedValue(bankAccount);
    mockUseAppParams.mockReturnValue(baseAppParams());
    let quotes = 0;
    mockReceiveFor.mockImplementation((req: any) => {
      quotes += 1;
      if (quotes > 25) return Promise.reject(new Error('quote loop'));
      return Promise.resolve(quoteFor(req));
    });
  });

  afterEach(() => {
    cleanup();
    jest.clearAllTimers();
    jest.useRealTimers();
  });

  it('keeps the standalone quote disclosure inside the amount card', async () => {
    const { container } = render(
      <WalletDesignProvider enabled>
        <SellScreen />
      </WalletDesignProvider>,
    );
    await flushQuote();

    expect(container.querySelector('.dfx-wallet-amount-card')).toContainElement(screen.getByTestId('exchange-rate'));
    expect(screen.getByRole('button', { name: 'Click here once you have issued the transaction' })).toHaveAttribute(
      'data-color',
      'blue',
    );
  });

  it('keeps the typed spend amount when only the bank account changes', async () => {
    render(<SellScreen />);
    await flushQuote();
    expect(screen.getByTestId('input-amount')).toHaveValue('0.1');
    await act(async () => {
      screen.getByTestId('bank-account-alt').click();
    });
    await flushQuote();
    expect(screen.getByTestId('input-amount')).toHaveValue('0.1');
    expect(screen.getByTestId('payment-info')).toBeInTheDocument();
  });

  it('does not complete from form submit after the bank account changes before the new quote', async () => {
    mockCanSendTransaction.mockReturnValue(false);
    render(<SellScreen />);
    await flushQuote();
    expect(screen.getByTestId('payment-info')).toBeInTheDocument();
    await act(async () => {
      screen.getByTestId('bank-account-alt').click();
    });
    await act(async () => {
      fireEvent.submit(screen.getByTestId('form-submit').closest('form') as HTMLFormElement);
      await Promise.resolve();
    });
    expect(screen.queryByTestId('sell-completion')).not.toBeInTheDocument();
  });

  it('does not treat a no-op exact-price spend write as a user edit', async () => {
    render(<SellScreen />);
    await flushQuote();
    expect(screen.getByTestId('input-amount')).toHaveValue('0.1');
    await act(async () => {
      fireEvent.change(screen.getByTestId('input-targetAmount'), { target: { value: '100' } });
    });
    await flushQuote();
    expect(screen.getByTestId('input-amount')).toHaveValue('0.1');
    expect(screen.getByTestId('payment-info')).toBeInTheDocument();
  });

  it('does not write exact-price into a spend field cleared while a spend-side quote is in flight', async () => {
    let resolveExact: (value: unknown) => void = () => undefined;
    let hangExact = false;
    mockReceiveFor.mockImplementation((req: any) => {
      if (req.exactPrice && hangExact) {
        return new Promise((resolve) => {
          resolveExact = resolve;
        });
      }
      return Promise.resolve(quoteFor(req));
    });
    render(<SellScreen />);
    await flushQuote();
    hangExact = true;
    await act(async () => {
      fireEvent.change(screen.getByTestId('input-targetAmount'), { target: { value: '100' } });
    });
    await flushQuote();
    await act(async () => {
      fireEvent.change(screen.getByTestId('input-amount'), { target: { value: '' } });
    });
    await act(async () => {
      resolveExact(quoteFor({ targetAmount: 100, exactPrice: true }));
      await Promise.resolve();
    });
    expect(screen.getByTestId('input-amount')).toHaveValue('');
  });

  it('does not write a resolving exact-price into spend when clear and resolve share a turn', async () => {
    let resolveExact: (value: unknown) => void = () => undefined;
    let hangExact = false;
    mockReceiveFor.mockImplementation((req: any) => {
      if (req.exactPrice && hangExact) {
        return new Promise((resolve) => {
          resolveExact = resolve;
        });
      }
      return Promise.resolve(quoteFor(req));
    });
    render(<SellScreen />);
    await flushQuote();
    hangExact = true;
    await act(async () => {
      fireEvent.change(screen.getByTestId('input-targetAmount'), { target: { value: '100' } });
    });
    await flushQuote();
    await act(async () => {
      fireEvent.change(screen.getByTestId('input-amount'), { target: { value: '' } });
      resolveExact(quoteFor({ targetAmount: 100, exactPrice: true }));
      await Promise.resolve();
    });
    expect(screen.getByTestId('input-amount')).toHaveValue('');
  });

  it('does not write exact-price into a target field cleared while a get-side quote is in flight', async () => {
    let resolveExact: (value: unknown) => void = () => undefined;
    let hangExact = false;
    mockReceiveFor.mockImplementation((req: any) => {
      if (req.exactPrice && hangExact) {
        return new Promise((resolve) => {
          resolveExact = resolve;
        });
      }
      return Promise.resolve(quoteFor(req));
    });
    render(<SellScreen />);
    await flushQuote();
    hangExact = true;
    await act(async () => {
      fireEvent.change(screen.getByTestId('input-amount'), { target: { value: '0.2' } });
    });
    await flushQuote();
    await act(async () => {
      fireEvent.change(screen.getByTestId('input-targetAmount'), { target: { value: '' } });
    });
    await act(async () => {
      resolveExact(quoteFor({ amount: 0.2, exactPrice: true }));
      await Promise.resolve();
    });
    expect(screen.getByTestId('input-targetAmount')).toHaveValue('');
  });

  it('does not write a resolving exact-price into target when clear and resolve share a turn', async () => {
    let resolveExact: (value: unknown) => void = () => undefined;
    let hangExact = false;
    mockReceiveFor.mockImplementation((req: any) => {
      if (req.exactPrice && hangExact) {
        return new Promise((resolve) => {
          resolveExact = resolve;
        });
      }
      return Promise.resolve(quoteFor(req));
    });
    render(<SellScreen />);
    await flushQuote();
    hangExact = true;
    await act(async () => {
      fireEvent.change(screen.getByTestId('input-amount'), { target: { value: '0.2' } });
    });
    await flushQuote();
    await act(async () => {
      fireEvent.change(screen.getByTestId('input-targetAmount'), { target: { value: '' } });
      resolveExact(quoteFor({ amount: 0.2, exactPrice: true }));
      await Promise.resolve();
    });
    expect(screen.getByTestId('input-targetAmount')).toHaveValue('');
  });

  it('drops a quote error after the form generation has moved on', async () => {
    let rejectQuote: (err: unknown) => void = () => undefined;
    mockReceiveFor.mockImplementation(
      () =>
        new Promise((_resolve, reject) => {
          rejectQuote = reject;
        }),
    );
    render(<SellScreen />);
    await flushQuote();
    await act(async () => {
      fireEvent.change(screen.getByTestId('input-amount'), { target: { value: '' } });
    });
    await act(async () => {
      rejectQuote({ statusCode: 500, message: 'stale' });
      await Promise.resolve();
    });
    expect(screen.queryByText('stale')).not.toBeInTheDocument();
  });

  it('does not let a stale exact-price overwrite a retyped spend amount', async () => {
    let resolveExact: (value: unknown) => void = () => undefined;
    let hangExact = false;
    mockReceiveFor.mockImplementation((req: any) => {
      if (req.exactPrice && hangExact) {
        return new Promise((resolve) => {
          resolveExact = resolve;
        });
      }
      return Promise.resolve(quoteFor(req));
    });
    render(<SellScreen />);
    await flushQuote();
    hangExact = true;
    await act(async () => {
      fireEvent.change(screen.getByTestId('input-amount'), { target: { value: '0.2' } });
    });
    await flushQuote();
    await act(async () => {
      fireEvent.change(screen.getByTestId('input-amount'), { target: { value: '' } });
    });
    await act(async () => {
      fireEvent.change(screen.getByTestId('input-amount'), { target: { value: '0.3' } });
    });
    await act(async () => {
      resolveExact(quoteFor({ amount: 0.2, exactPrice: true }));
      await Promise.resolve();
    });
    expect(screen.getByTestId('input-amount')).toHaveValue('0.3');
  });

  it('still invalidates quotes when target is cleared after an exact-price no-op write', async () => {
    let resolveExact: (value: unknown) => void = () => undefined;
    let hangExact = false;
    mockReceiveFor.mockImplementation((req: any) => {
      if (req.exactPrice && hangExact) {
        return new Promise((resolve) => {
          resolveExact = resolve;
        });
      }
      return Promise.resolve(quoteFor(req));
    });
    render(<SellScreen />);
    await flushQuote();
    const targetBefore = (screen.getByTestId('input-targetAmount') as HTMLInputElement).value;
    hangExact = true;
    await act(async () => {
      screen.getByTestId('select-currency-1').click();
    });
    await flushQuote();
    expect(screen.getByTestId('input-targetAmount')).toHaveValue(targetBefore);
    await act(async () => {
      fireEvent.change(screen.getByTestId('input-targetAmount'), { target: { value: '' } });
    });
    await act(async () => {
      resolveExact(quoteFor({ amount: 0.1, exactPrice: true }));
      await Promise.resolve();
    });
    expect(screen.getByTestId('input-targetAmount')).toHaveValue('');
    expect(screen.queryByTestId('payment-info')).not.toBeInTheDocument();
  });

  it('still invalidates quotes when spend is cleared after an exact-price no-op write', async () => {
    let resolveExact: (value: unknown) => void = () => undefined;
    let hangExact = false;
    mockReceiveFor.mockImplementation((req: any) => {
      if (req.exactPrice && hangExact) {
        return new Promise((resolve) => {
          resolveExact = resolve;
        });
      }
      return Promise.resolve(quoteFor(req));
    });
    render(<SellScreen />);
    await flushQuote();
    hangExact = true;
    await act(async () => {
      fireEvent.change(screen.getByTestId('input-targetAmount'), { target: { value: '100' } });
    });
    await flushQuote();
    expect(screen.getByTestId('input-amount')).toHaveValue('0.1');
    await act(async () => {
      fireEvent.change(screen.getByTestId('input-amount'), { target: { value: '' } });
    });
    await act(async () => {
      resolveExact(quoteFor({ targetAmount: 100, exactPrice: true }));
      await Promise.resolve();
    });
    expect(screen.getByTestId('input-amount')).toHaveValue('');
    expect(screen.queryByTestId('payment-info')).not.toBeInTheDocument();
  });

  it('clears a KYC quote error when the user empties the spend field', async () => {
    mockReceiveFor.mockImplementation((req: any) => Promise.resolve({ ...quoteFor(req), error: 'KycRequired' }));
    render(<SellScreen />);
    await flushQuote();
    expect(screen.getByTestId('quote-error')).toHaveTextContent('KycRequired');
    await act(async () => {
      fireEvent.change(screen.getByTestId('input-amount'), { target: { value: '' } });
    });
    await flushQuote();
    expect(screen.queryByTestId('quote-error')).not.toBeInTheDocument();
    expect(screen.getByTestId('input-amount')).toHaveValue('');
    expect(screen.queryByTestId('payment-info')).not.toBeInTheDocument();
  });

  it('keeps a cleared amount field empty and accepts the retyped amount', async () => {
    render(<SellScreen />);
    await flushQuote();
    expect(screen.getByTestId('input-amount')).toHaveValue('0.1');
    expect(screen.getByTestId('payment-info')).toBeInTheDocument();

    const callsBeforeClear = mockReceiveFor.mock.calls.length;
    await act(async () => {
      fireEvent.change(screen.getByTestId('input-amount'), { target: { value: '' } });
    });
    await flushQuote();
    expect(screen.queryByTestId('payment-info')).not.toBeInTheDocument();
    expect(screen.getByTestId('input-amount')).toHaveValue('');
    expect(screen.getByTestId('input-amount')).not.toBeDisabled();
    expect(screen.queryByTestId('loading-spinner')).not.toBeInTheDocument();
    expect(mockReceiveFor.mock.calls.length).toBe(callsBeforeClear);

    await act(async () => {
      fireEvent.change(screen.getByTestId('input-amount'), { target: { value: '0.2' } });
    });
    await flushQuote();
    expect(screen.getByTestId('payment-info')).toBeInTheDocument();
    expect(screen.getByTestId('input-amount')).toHaveValue('0.2');
    const retyped = mockReceiveFor.mock.calls.slice(callsBeforeClear);
    expect(retyped.length).toBeGreaterThan(0);
    expect(retyped.every((call: any) => String(call[0].amount) === '0.2')).toBe(true);
  });

  it('keeps a cleared target amount field empty', async () => {
    render(<SellScreen />);
    await flushQuote();
    expect(screen.getByTestId('input-targetAmount')).not.toHaveValue('');

    await act(async () => {
      fireEvent.change(screen.getByTestId('input-targetAmount'), { target: { value: '' } });
    });
    await flushQuote();
    expect(screen.queryByTestId('payment-info')).not.toBeInTheDocument();
    expect(screen.getByTestId('input-targetAmount')).toHaveValue('');
  });

  it('uses the BTC default amount 0.001', async () => {
    mockAssets = [btc];
    mockUseAppParams.mockReturnValue(baseAppParams({ assetIn: 'BTC' }));
    render(<SellScreen />);
    await flushQuote();
    expect(screen.getByTestId('input-amount')).toHaveValue('0.001');
  });

  it('uses amountIn instead of the asset default', async () => {
    mockUseAppParams.mockReturnValue(baseAppParams({ amountIn: '0.5' }));
    render(<SellScreen />);
    await flushQuote();
    expect(screen.getByTestId('input-amount')).toHaveValue('0.5');
  });

  it('quotes from amountOut when spend was never set', async () => {
    mockUseAppParams.mockReturnValue(baseAppParams({ amountIn: undefined, amountOut: '100' }));
    render(<SellScreen />);
    await flushQuote();
    expect(screen.getByTestId('input-targetAmount')).toHaveValue('100');
    expect(mockReceiveFor.mock.calls.some((call: any) => String(call[0].targetAmount) === '100')).toBe(true);
  });

  it('shows amount-too-low from the quote error field', async () => {
    mockReceiveFor.mockImplementation((req: any) =>
      Promise.resolve({ ...quoteFor(req), error: 'AmountTooLow', minVolume: 1 }),
    );
    render(<SellScreen />);
    await flushQuote();
    expect(screen.getByTestId('input-amount-error')).toBeInTheDocument();
  });

  it('shows amount-too-high from the quote error field', async () => {
    mockReceiveFor.mockImplementation((req: any) =>
      Promise.resolve({ ...quoteFor(req), error: 'AmountTooHigh', maxVolume: 1 }),
    );
    render(<SellScreen />);
    await flushQuote();
    expect(screen.getByTestId('input-amount-error')).toBeInTheDocument();
  });

  it('routes KYC quote errors through QuoteErrorHint', async () => {
    mockReceiveFor.mockImplementation((req: any) => Promise.resolve({ ...quoteFor(req), error: 'KycRequired' }));
    render(<SellScreen />);
    await flushQuote();
    expect(screen.getByTestId('quote-error')).toHaveTextContent('KycRequired');
  });

  it('does not show the existing-customer action for the standalone sell customer at KYC level 20', async () => {
    mockSession = { address: '0xabc', account: 7 };
    mockIsLoggedIn = true;
    // the API derives canLinkVerifiedAccount from the KYC level: true exactly at level 0
    mockUser = { accountId: 7, kyc: { level: 20 }, capabilities: { canLinkVerifiedAccount: false } };
    mockReceiveFor.mockImplementation((req: any) => Promise.resolve({ ...quoteFor(req), error: 'KycRequired' }));

    render(
      <WalletDesignProvider enabled>
        <SellScreen />
      </WalletDesignProvider>,
    );
    await flushQuote();

    expect(mockQuoteErrorProps).toHaveBeenLastCalledWith(
      expect.objectContaining({
        error: 'KycRequired',
        showAlreadyVerifiedLink: false,
      }),
    );
    expect(screen.queryByText('I am already verified with DFX')).not.toBeInTheDocument();
  });

  // canLinkVerifiedAccount of the API alone decides, whatever the level: only an explicit true offers the action, and a
  // missing or malformed field counts as false.
  it.each([
    ['the field is true above level 0', 20, { canLinkVerifiedAccount: true }, true],
    ['the field is false at level 0', 0, { canLinkVerifiedAccount: false }, false],
    ['the field is missing at level 0', 0, undefined, false],
    ['the field is missing from the capabilities at level 0', 0, {}, false],
    ['the field is malformed at level 0', 0, { canLinkVerifiedAccount: 'true' }, false],
  ])('offers the standalone existing-customer action when %s', async (_, level, capabilities, shows) => {
    mockSession = { address: '0xabc', account: 7 };
    mockIsLoggedIn = true;
    mockUser = { accountId: 7, kyc: { level }, capabilities };
    mockReceiveFor.mockImplementation((req: any) => Promise.resolve({ ...quoteFor(req), error: 'KycRequired' }));

    render(
      <WalletDesignProvider enabled>
        <SellScreen />
      </WalletDesignProvider>,
    );
    await flushQuote();

    expect(mockQuoteErrorProps).toHaveBeenLastCalledWith(expect.objectContaining({ showAlreadyVerifiedLink: shows }));
    expect(screen.queryAllByText('I am already verified with DFX')).toHaveLength(shows ? 1 : 0);
  });

  it('shows the existing-customer action for the standalone sell customer at KYC level 0', async () => {
    mockSession = { address: '0xabc', account: 7 };
    mockIsLoggedIn = true;
    mockUser = { accountId: 7, kyc: { level: 0 }, capabilities: { canLinkVerifiedAccount: true } };
    mockReceiveFor.mockImplementation((req: any) => Promise.resolve({ ...quoteFor(req), error: 'KycRequired' }));

    render(
      <WalletDesignProvider enabled>
        <SellScreen />
      </WalletDesignProvider>,
    );
    await flushQuote();

    expect(mockQuoteErrorProps).toHaveBeenLastCalledWith(
      expect.objectContaining({
        error: 'KycRequired',
        showAlreadyVerifiedLink: true,
      }),
    );
    expect(screen.getByText('I am already verified with DFX')).toBeInTheDocument();
  });

  it.each([
    { reason: 'the loaded user belongs to another account', accountId: 8, level: 0, loading: false, loggedIn: true },
    { reason: 'the matching user is still loading', accountId: 7, level: 0, loading: true, loggedIn: true },
    { reason: 'the matching session is expired', accountId: 7, level: 0, loading: false, loggedIn: false },
    { reason: 'the matching customer completed KYC', accountId: 7, level: 50, loading: false, loggedIn: true },
  ])('does not offer standalone sell account switching when $reason', async (state) => {
    mockSession = { address: '0xabc', account: 7 };
    mockIsLoggedIn = state.loggedIn;
    mockIsUserLoading = state.loading;
    mockUser = {
      accountId: state.accountId,
      kyc: { level: state.level },
      capabilities: { canLinkVerifiedAccount: state.level === 0 },
    };
    mockReceiveFor.mockImplementation((req: any) => Promise.resolve({ ...quoteFor(req), error: 'KycRequired' }));

    render(
      <WalletDesignProvider enabled>
        <SellScreen />
      </WalletDesignProvider>,
    );
    await flushQuote();

    expect(mockQuoteErrorProps).toHaveBeenLastCalledWith(expect.objectContaining({ showAlreadyVerifiedLink: false }));
  });

  // After a switch of the account the SDK still holds the previous account's user, and SessionUserProvider has the one of
  // the session. The real AlreadyVerifiedLink inside the hint and the screen's own condition both follow the session's
  // account: the previous account's user neither hides nor shows the link.
  it.each([
    ['allows it while the previous one did not', false, { canLinkVerifiedAccount: true }, true, true],
    ['denies it while the previous one allowed it', true, { canLinkVerifiedAccount: false }, true, false],
    ['is not known yet while the previous one allowed it', true, undefined, false, false],
  ])(
    'follows the account of the session after a switch when it %s',
    async (_, previousCanLink, capabilities, isSettled, shows) => {
      mockRealLink = true;
      mockSession = { address: '0xabc', account: 7 };
      mockIsLoggedIn = true;
      mockUser = { accountId: 8, kyc: { level: 50 }, capabilities: { canLinkVerifiedAccount: previousCanLink } };
      mockSessionUser = isSettled
        ? { user: { accountId: 7, kyc: { level: 0 }, capabilities }, isSettled: true }
        : { isSettled: false };
      mockReceiveFor.mockImplementation((req: any) => Promise.resolve({ ...quoteFor(req), error: 'KycRequired' }));

      render(
        <WalletDesignProvider enabled>
          <SellScreen />
        </WalletDesignProvider>,
      );
      await flushQuote();

      expect(mockQuoteErrorProps).toHaveBeenLastCalledWith(expect.objectContaining({ showAlreadyVerifiedLink: shows }));
      expect(screen.queryAllByText('I am already verified with DFX')).toHaveLength(shows ? 1 : 0);
    },
  );

  it.each(['LimitExceeded', 'EmailRequired', 'BankTransactionMissing', 'BankTransactionOrVideoMissing'])(
    'routes %s quote errors through QuoteErrorHint',
    async (error) => {
      mockReceiveFor.mockImplementation((req: any) => Promise.resolve({ ...quoteFor(req), error }));
      render(<SellScreen />);
      await flushQuote();
      expect(screen.getByTestId('quote-error')).toHaveTextContent(error);
    },
  );

  describe('the quote error TaxResidenceRequired (sent only while the API switch kycTaxResidence is on)', () => {
    it.each([
      ['TaxResidenceRequired', 1],
      [undefined, 0],
    ])('routes it through QuoteErrorHint only when the API sends it (%s)', async (error, hints) => {
      mockReceiveFor.mockImplementation((req: any) => Promise.resolve({ ...quoteFor(req), error }));
      render(<SellScreen />);
      await flushQuote();
      expect(screen.queryAllByTestId('quote-error')).toHaveLength(hints);
    });
  });

  it('shows a balance error when the quote exceeds the wallet balance', async () => {
    mockGetBalances.mockResolvedValue([{ asset: eth, amount: 0.01 }]);
    render(<SellScreen />);
    await flushQuote();
    expect(screen.getByTestId('input-amount-error')).toBeInTheDocument();
    // The deposit-address flow: the customer may pay from any wallet, so the balance is a hint and the deposit
    // address with its confirmation stays.
    expect(screen.getByTestId('payment-info')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Click here once you have issued the transaction' })).toHaveAttribute(
      'aria-disabled',
      'false',
    );
  });

  it('keeps a quote error a real error on the deposit-address flow, also above the balance', async () => {
    mockGetBalances.mockResolvedValue([{ asset: eth, amount: 0.01 }]);
    mockReceiveFor.mockImplementation((req: any) =>
      req.exactPrice ? Promise.reject({ statusCode: 500, message: 'boom' }) : Promise.resolve(quoteFor(req)),
    );
    render(<SellScreen />);
    await flushQuote();
    expect(screen.getByTestId('input-amount-error')).toBeInTheDocument();
    expect(screen.getByTestId('error-hint')).toHaveTextContent('boom');
    expect(screen.queryByTestId('payment-info')).not.toBeInTheDocument();
    // The plain quote's other side stays in the form.
    expect(screen.getByTestId('input-targetAmount')).toHaveValue('250');
  });

  it('blocks an amount above the balance on /sell while the passkey wallet pays: no deposit text, no confirmation', async () => {
    mockActiveWallet = 'Passkey';
    mockCanSendTransaction.mockReturnValue(true);
    mockGetBalances.mockResolvedValue([{ asset: eth, amount: 0.01 }]);
    render(<SellScreen />);
    await flushQuote();
    expect(screen.getByTestId('input-amount-error')).toHaveTextContent(
      'Entered amount is higher than available balance of {{amount}} {{asset}}',
    );
    expect(screen.getByTestId('exchange-rate')).toBeInTheDocument();
    expect(screen.queryByTestId('payment-info')).not.toBeInTheDocument();
    // The wallet would be asked for an amount it cannot pay: no exact price, no payment.
    expect(mockReceiveFor.mock.calls.some((call: any) => call[0].exactPrice)).toBe(false);
    const confirm = screen.getByRole('button', { name: 'Complete transaction in your wallet' });
    expect(confirm).toHaveAttribute('aria-disabled', 'true');
    await act(async () => {
      confirm.click();
      fireEvent.submit(screen.getByTestId('form-submit').closest('form') as HTMLFormElement);
      await Promise.resolve();
    });
    expect(mockSendTransaction).not.toHaveBeenCalled();
    expect(mockHandOff).not.toHaveBeenCalled();
  });

  it('asks for the exact price of a held quote on /sell once the passkey wallet no longer pays', async () => {
    mockActiveWallet = 'Passkey';
    mockCanSendTransaction.mockReturnValue(true);
    mockGetBalances.mockResolvedValue([{ asset: eth, amount: 0.01 }]);
    const view = render(<SellScreen />);
    await flushQuote();
    expect(mockReceiveFor.mock.calls.some((call: any) => call[0].exactPrice)).toBe(false);
    expect(screen.queryByTestId('payment-info')).not.toBeInTheDocument();

    // The wallet can no longer sign for this session (locked, another account): /sell becomes the deposit flow.
    mockCanSendTransaction.mockReturnValue(false);
    view.rerender(<SellScreen />);
    await flushQuote();
    expect(mockReceiveFor.mock.calls.some((call: any) => call[0].exactPrice)).toBe(true);
    expect(screen.getByTestId('input-amount-error')).toBeInTheDocument();
    expect(screen.getByTestId('payment-info')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Click here once you have issued the transaction' })).toHaveAttribute(
      'aria-disabled',
      'false',
    );
  });

  it('keeps the balance a hint on /sell when the passkey wallet is active but cannot pay for this session', async () => {
    // A DFX session of someone else (or a wallet without keys): /sell is the deposit-address flow.
    mockActiveWallet = 'Passkey';
    mockCanSendTransaction.mockReturnValue(false);
    mockGetBalances.mockResolvedValue([{ asset: eth, amount: 0.01 }]);
    render(<SellScreen />);
    await flushQuote();
    expect(screen.getByTestId('input-amount-error')).toBeInTheDocument();
    expect(screen.getByTestId('payment-info')).toBeInTheDocument();
    expect(mockReceiveFor.mock.calls.some((call: any) => call[0].exactPrice)).toBe(true);
    expect(screen.getByRole('button', { name: 'Click here once you have issued the transaction' })).toHaveAttribute(
      'aria-disabled',
      'false',
    );
  });

  it('keeps the balance a hint on /sell with a connected wallet that is not the passkey wallet', async () => {
    mockActiveWallet = 'mm';
    mockCanSendTransaction.mockReturnValue(true);
    mockSendTransaction.mockResolvedValue('0xtx');
    mockGetBalances.mockResolvedValue([{ asset: eth, amount: 0.01 }]);
    render(<SellScreen />);
    await flushQuote();
    expect(screen.getByTestId('input-amount-error')).toBeInTheDocument();
    expect(screen.getByTestId('payment-info')).toBeInTheDocument();
    expect(mockReceiveFor.mock.calls.some((call: any) => call[0].exactPrice)).toBe(true);
    const confirm = screen.getByRole('button', { name: 'Complete transaction in your wallet' });
    expect(confirm).toHaveAttribute('aria-disabled', 'false');
    await act(async () => {
      confirm.click();
      await Promise.resolve();
    });
    expect(mockSendTransaction).toHaveBeenCalled();
  });

  // PUT /v1/sell/paymentInfos sends no ident-data rejection (it creates the route with ignoreException); incomplete
  // data comes as the quote error KycDataRequired. Any rejection, also one with that text, shows its message.
  it('shows the message of a rejection instead of navigating', async () => {
    mockReceiveFor.mockRejectedValue({ statusCode: 400, message: 'Ident data incomplete' });
    render(<SellScreen />);
    await flushQuote();
    expect(mockNavigate).not.toHaveBeenCalledWith('/profile');
    expect(screen.getByTestId('error-hint')).toHaveTextContent('Ident data incomplete');
  });

  it('shows a generic error and retries', async () => {
    mockReceiveFor
      .mockRejectedValueOnce({ statusCode: 500, message: 'boom' })
      .mockImplementation((req: any) => Promise.resolve(quoteFor(req)));
    render(<SellScreen />);
    await flushQuote();
    expect(screen.getByTestId('error-hint')).toHaveTextContent('boom');
    await act(async () => {
      fireEvent.change(screen.getByTestId('input-amount'), { target: { value: '0.11' } });
    });
    await flushQuote();
    expect(screen.getByTestId('payment-info')).toBeInTheDocument();
  });

  // The KYC limits of a sale come in the quote's error field (see 'routes KYC quote errors through QuoteErrorHint');
  // an HTTP rejection, with or without a code, is shown as a plain error.
  it.each([
    [{ statusCode: 400, message: 'KycRequired', code: 'KycRequired' }],
    [{ statusCode: 400, message: 'KycRequired' }],
  ])('shows the KYC HTTP rejection %p as a plain error', async (rejection) => {
    mockReceiveFor.mockRejectedValue(rejection);
    render(<SellScreen />);
    await flushQuote();
    expect(screen.queryByTestId('quote-error')).not.toBeInTheDocument();
    expect(screen.getByTestId('error-hint')).toHaveTextContent('KycRequired');
  });

  it('uses Unknown error when the API omits a message', async () => {
    mockReceiveFor.mockRejectedValue({ statusCode: 500 });
    render(<SellScreen />);
    await flushQuote();
    expect(screen.getByTestId('error-hint')).toHaveTextContent('Unknown error');
  });

  it('asks the customer to sign in again instead of retrying when the quote is rejected with 401', async () => {
    mockReceiveFor.mockRejectedValue({ statusCode: 401, message: 'Unauthorized' });
    render(<SellScreen />);
    await flushQuote();
    expect(screen.getByText('Your login has expired. Please sign in again.')).toBeInTheDocument();
    expect(screen.queryByTestId('error-hint')).not.toBeInTheDocument();
    expect(screen.queryByText('Unauthorized')).not.toBeInTheDocument();
    expect(screen.queryByText('Retry')).not.toBeInTheDocument();
    expect(screen.queryByTestId('payment-info')).not.toBeInTheDocument();
    await act(async () => {
      fireEvent.click(screen.getByText('Login'));
    });
    expect(mockLogout).toHaveBeenCalled();
    expect(mockNavigate).toHaveBeenCalledWith('/login', { setRedirect: true });
  });

  it('fills MAX from the available balance', async () => {
    render(<SellScreen />);
    await flushQuote();
    await act(async () => {
      screen.getByTestId('input-amount-max').click();
    });
    expect(screen.getByTestId('input-amount')).toHaveValue('10');
  });

  it('offers no MAX on /sell while the passkey wallet pays, although it shows its balance', async () => {
    // The passkey wallet pays the quoted amount with the network fee on top: its whole balance never fits.
    mockActiveWallet = 'Passkey';
    render(<SellScreen />);
    await flushQuote();
    expect(screen.getByTestId('dropdown-asset')).toHaveTextContent('10');
    expect(screen.queryByTestId('input-amount-max')).not.toBeInTheDocument();
  });

  it('filters assets when an asset filter is set', async () => {
    mockAssets = [eth, btc];
    mockUseAppParams.mockReturnValue(baseAppParams({ assets: 'ETH', assetIn: 'ETH' }));
    render(<SellScreen />);
    await flushQuote();
    expect(screen.getByTestId('select-asset-ETH')).toBeInTheDocument();
    expect(screen.queryByTestId('select-asset-BTC')).not.toBeInTheDocument();
  });

  it('hands off to the integrator when the wallet can send but is not connected', async () => {
    mockCanSendTransaction.mockReturnValue(true);
    mockActiveWallet = undefined;
    render(<SellScreen />);
    await flushQuote();
    await act(async () => {
      screen.getByRole('button', { name: 'Complete transaction in your wallet' }).click();
    });
    expect(mockHandOff).toHaveBeenCalledTimes(1);
    expect(mockHandOff).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'Sell', isComplete: false, sell: expect.anything() }),
    );
    expect(mockUpdateAccount).toHaveBeenCalled();
  });

  it('keeps the confirm button busy during a hand-off', async () => {
    mockCanSendTransaction.mockReturnValue(true);
    mockIsHandingOff = true;
    render(<SellScreen />);
    await flushQuote();
    expect(screen.getByRole('button', { name: 'Complete transaction in your wallet' })).toHaveAttribute(
      'aria-busy',
      'true',
    );
  });

  it('ignores a click during a hand-off', async () => {
    mockCanSendTransaction.mockReturnValue(true);
    mockActiveWallet = undefined;
    mockIsHandingOff = true;
    render(<SellScreen />);
    await flushQuote();
    await act(async () => {
      screen.getByRole('button', { name: 'Complete transaction in your wallet' }).click();
      await Promise.resolve();
    });
    expect(mockHandOff).not.toHaveBeenCalled();
    expect(mockUpdateAccount).not.toHaveBeenCalled();
  });

  it('ignores a form submit during a hand-off', async () => {
    mockCanSendTransaction.mockReturnValue(true);
    mockActiveWallet = undefined;
    mockIsHandingOff = true;
    render(<SellScreen />);
    await flushQuote();
    await act(async () => {
      fireEvent.submit(screen.getByTestId('form-submit').closest('form') as HTMLFormElement);
      await Promise.resolve();
    });
    expect(mockHandOff).not.toHaveBeenCalled();
    expect(mockUpdateAccount).not.toHaveBeenCalled();
  });

  it('completes after a successful wallet send', async () => {
    mockCanSendTransaction.mockReturnValue(true);
    mockActiveWallet = 'mm';
    mockSendTransaction.mockResolvedValue('0xtx');
    render(<SellScreen />);
    await flushQuote();
    await act(async () => {
      screen.getByRole('button', { name: 'Complete transaction in your wallet' }).click();
      await Promise.resolve();
    });
    expect(screen.getByTestId('sell-completion')).toBeInTheDocument();
  });

  it('closes with the confirmed order when the amount changes while the wallet send is pending', async () => {
    let resolveSend: (value: unknown) => void = () => undefined;
    mockCanSendTransaction.mockReturnValue(true);
    mockActiveWallet = 'mm';
    mockSendTransaction.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveSend = resolve;
        }),
    );
    mockReceiveFor.mockImplementation((req: any) => {
      const quote = quoteFor(req);
      return Promise.resolve({ ...quote, uid: `uid-${quote.amount}` });
    });
    render(<SellScreen />);
    await flushQuote();
    await act(async () => {
      screen.getByRole('button', { name: 'Complete transaction in your wallet' }).click();
      await Promise.resolve();
    });
    expect(mockSendTransaction).toHaveBeenCalledWith(expect.objectContaining({ uid: 'uid-0.1' }));
    await act(async () => {
      fireEvent.change(screen.getByTestId('input-amount'), { target: { value: '0.2' } });
    });
    await flushQuote();
    expect(screen.getByTestId('payment-info')).toHaveTextContent('0.2');
    await act(async () => {
      resolveSend('0xtx');
      await Promise.resolve();
    });
    expect(screen.getByTestId('sell-completion')).toBeInTheDocument();
    await act(async () => {
      screen.getByRole('button', { name: 'Close' }).click();
    });
    expect(mockCloseServices).toHaveBeenCalledTimes(1);
    expect(mockCloseServices).toHaveBeenCalledWith(
      { type: 'Sell', isComplete: true, sell: expect.objectContaining({ uid: 'uid-0.1', amount: 0.1 }) },
      true,
    );
  });

  it('swallows a wallet rejection (4001)', async () => {
    mockCanSendTransaction.mockReturnValue(true);
    mockActiveWallet = 'mm';
    mockSendTransaction.mockRejectedValue({ code: 4001 });
    render(<SellScreen />);
    await flushQuote();
    await act(async () => {
      screen.getByRole('button', { name: 'Complete transaction in your wallet' }).click();
      await Promise.resolve();
    });
    expect(screen.queryByTestId('error-hint')).not.toBeInTheDocument();
    expect(screen.queryByTestId('sell-completion')).not.toBeInTheDocument();
  });

  it('shows a retryable error for other send failures', async () => {
    mockCanSendTransaction.mockReturnValue(true);
    mockActiveWallet = 'mm';
    mockSendTransaction.mockRejectedValue({ code: 500, message: 'nope' });
    render(<SellScreen />);
    await flushQuote();
    await act(async () => {
      screen.getByRole('button', { name: 'Complete transaction in your wallet' }).click();
      await Promise.resolve();
    });
    expect(screen.getByTestId('error-hint')).toBeInTheDocument();
    await act(async () => {
      screen.getByRole('button', { name: 'Retry' }).click();
    });
    await flushQuote();
    expect(screen.getByTestId('payment-info')).toBeInTheDocument();
    expect(screen.queryByTestId('error-hint')).not.toBeInTheDocument();
  });

  it('asks for the wallet choice, not the manual transfer, when several browser wallets could belong to the session', async () => {
    mockCanSendTransaction.mockReturnValue(true);
    mockActiveWallet = 'mm';
    mockSendTransaction.mockRejectedValue(new WalletChoiceRequiredError());
    render(<SellScreen />);
    await flushQuote();
    await act(async () => {
      screen.getByRole('button', { name: 'Complete transaction in your wallet' }).click();
      await Promise.resolve();
    });
    expect(screen.getByTestId('wallet-sell-error')).toHaveTextContent(WALLET_CHOICE_REQUIRED);
    expect(
      screen.queryByText('Transaction failed. Click Retry to see the deposit address for manual transfer.'),
    ).not.toBeInTheDocument();
    expect(screen.queryByTestId('error-hint')).not.toBeInTheDocument();
    expect(screen.queryByTestId('sell-completion')).not.toBeInTheDocument();
    expect(mockSendTransaction).toHaveBeenCalledTimes(1);
  });

  it('keeps a passkey payment that failed on submit also on the app page, also after a resubmit error', async () => {
    mockCanSendTransaction.mockReturnValue(true);
    mockActiveWallet = 'Passkey';
    mockSendTransaction.mockRejectedValue({ code: 'submit-unknown', prepared: {}, signed: {} });
    mockResubmitTransaction.mockRejectedValue({ message: 'down' });
    render(<SellScreen />);
    await flushQuote();
    await act(async () => {
      screen.getByRole('button', { name: 'Complete transaction in your wallet' }).click();
      await Promise.resolve();
    });
    expect(screen.getByTestId('sell-kept-payment')).toHaveTextContent('The payment may have been sent.');
    await act(async () => {
      screen.getByRole('button', { name: 'Try again' }).click();
      await Promise.resolve();
    });
    expect(mockSendTransaction).toHaveBeenCalledTimes(1);
    // No manual transfer is offered for a payment that may be on its way: the kept view stays with the error.
    expect(screen.getByTestId('sell-kept-error')).toHaveTextContent(WALLET_SELL_FAILED);
    expect(screen.getByTestId('sell-kept-payment')).toHaveTextContent('The payment may have been sent.');
    expect(screen.queryByText(/deposit address/)).not.toBeInTheDocument();
  });

  it('keeps a passkey payment on the app page in the wallet design with its Try again', async () => {
    mockCanSendTransaction.mockReturnValue(true);
    mockActiveWallet = 'Passkey';
    mockSendTransaction.mockRejectedValue({ code: 'submit-unknown', prepared: {}, signed: {} });
    render(
      <WalletDesignProvider enabled>
        <SellScreen />
      </WalletDesignProvider>,
    );
    await flushQuote();
    await act(async () => {
      screen.getByRole('button', { name: 'Complete transaction in your wallet' }).click();
      await Promise.resolve();
    });
    expect(screen.getByTestId('sell-kept-payment')).toHaveTextContent('The payment may have been sent.');
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
    expect(mockResubmitTransaction).not.toHaveBeenCalled();
  });

  it('offers the manual transfer on the app page after a passkey payment wallet-api refused for good', async () => {
    mockCanSendTransaction.mockReturnValue(true);
    mockActiveWallet = 'Passkey';
    mockSendTransaction.mockRejectedValue({
      code: 'submit-refused',
      prepared: {},
      signed: {},
      refusal: { userMessage: 'This payment cannot be sent.', retryable: false },
    });
    render(<SellScreen />);
    await flushQuote();
    await act(async () => {
      screen.getByRole('button', { name: 'Complete transaction in your wallet' }).click();
      await Promise.resolve();
    });
    expect(screen.queryByTestId('sell-kept-payment')).not.toBeInTheDocument();
    expect(screen.getByTestId('error-hint')).toHaveTextContent(
      'Transaction failed. Click Retry to see the deposit address for manual transfer.',
    );
  });

  it('marks a manual transfer complete without sending', async () => {
    mockCanSendTransaction.mockReturnValue(false);
    render(<SellScreen />);
    await flushQuote();
    await act(async () => {
      screen.getByRole('button', { name: 'Click here once you have issued the transaction' }).click();
      await Promise.resolve();
    });
    expect(screen.getByTestId('sell-completion')).toBeInTheDocument();
  });

  it('shows the private-asset hint', async () => {
    mockAssets = [usdtPrivate];
    mockUseAppParams.mockReturnValue(baseAppParams({ assetIn: 'USDT' }));
    render(<SellScreen />);
    await flushQuote();
    expect(screen.getByTestId('private-asset-hint')).toBeInTheDocument();
  });

  it('opens and cancels the address switch', async () => {
    mockSession = { address: '0xabc' };
    mockHideTarget = false;
    mockUseAppParams.mockReturnValue(baseAppParams({ hideTargetSelection: false }));
    render(<SellScreen />);
    await flushQuote();
    const addressButtons = screen.getAllByTestId(/select-address-/);
    await act(async () => {
      addressButtons[addressButtons.length - 1].click();
    });
    expect(screen.getByTestId('address-switch')).toBeInTheDocument();
    await act(async () => {
      screen.getByTestId('address-switch-cancel').click();
    });
    expect(screen.queryByTestId('address-switch')).not.toBeInTheDocument();
  });

  it('logs out when the address switch is confirmed', async () => {
    mockSession = { address: '0xabc' };
    mockHideTarget = false;
    mockUseAppParams.mockReturnValue(baseAppParams({ hideTargetSelection: false }));
    render(<SellScreen />);
    await flushQuote();
    const addressButtons = screen.getAllByTestId(/select-address-/);
    await act(async () => {
      addressButtons[addressButtons.length - 1].click();
    });
    await act(async () => {
      screen.getByTestId('address-switch-confirm').click();
    });
    expect(mockLogout).toHaveBeenCalled();
    expect(mockNavigate).toHaveBeenCalledWith('/connect', { setRedirect: true });
  });

  it('shows an error and allows retry when updating the bank account fails', async () => {
    mockCanSendTransaction.mockReturnValue(false);
    mockUpdateAccount.mockRejectedValue({ message: 'iban save failed' });
    render(<SellScreen />);
    await flushQuote();
    await act(async () => {
      fireEvent.submit(screen.getByTestId('form-submit').closest('form') as HTMLFormElement);
      await Promise.resolve();
    });
    expect(screen.queryByTestId('sell-completion')).not.toBeInTheDocument();
    expect(screen.getByTestId('error-hint')).toBeInTheDocument();
    mockUpdateAccount.mockResolvedValue(bankAccount);
    await act(async () => {
      screen.getByRole('button', { name: 'Retry' }).click();
    });
    await flushQuote();
    expect(screen.getByTestId('payment-info')).toBeInTheDocument();
    await act(async () => {
      fireEvent.submit(screen.getByTestId('form-submit').closest('form') as HTMLFormElement);
      await Promise.resolve();
    });
    expect(screen.getByTestId('sell-completion')).toBeInTheDocument();
  });

  it('does not complete from form submit while the quote is not final', async () => {
    mockCanSendTransaction.mockReturnValue(false);
    mockReceiveFor.mockImplementation((req: any) => {
      if (req.exactPrice) return new Promise(() => undefined);
      return Promise.resolve(quoteFor(req));
    });
    render(<SellScreen />);
    await flushQuote();
    expect(screen.getByTestId('payment-info')).toBeInTheDocument();
    await act(async () => {
      fireEvent.submit(screen.getByTestId('form-submit').closest('form') as HTMLFormElement);
      await Promise.resolve();
    });
    expect(screen.queryByTestId('sell-completion')).not.toBeInTheDocument();
  });

  it('completes a manual transfer from form submit', async () => {
    mockCanSendTransaction.mockReturnValue(false);
    render(<SellScreen />);
    await flushQuote();
    await act(async () => {
      fireEvent.submit(screen.getByTestId('form-submit').closest('form') as HTMLFormElement);
      await Promise.resolve();
    });
    expect(screen.getByTestId('sell-completion')).toBeInTheDocument();
  });

  it('does not complete from form submit after spend is cleared', async () => {
    mockCanSendTransaction.mockReturnValue(false);
    render(<SellScreen />);
    await flushQuote();
    await act(async () => {
      fireEvent.change(screen.getByTestId('input-amount'), { target: { value: '' } });
    });
    await act(async () => {
      fireEvent.submit(screen.getByTestId('form-submit').closest('form') as HTMLFormElement);
      await Promise.resolve();
    });
    expect(screen.queryByTestId('sell-completion')).not.toBeInTheDocument();
    expect(screen.getByTestId('input-amount')).toHaveValue('');
    expect(screen.getByTestId('field-error-amount')).toHaveTextContent('required');
  });

  it('does not complete from form submit after target is cleared', async () => {
    mockCanSendTransaction.mockReturnValue(false);
    render(<SellScreen />);
    await flushQuote();
    await act(async () => {
      fireEvent.change(screen.getByTestId('input-targetAmount'), { target: { value: '' } });
    });
    await act(async () => {
      fireEvent.submit(screen.getByTestId('form-submit').closest('form') as HTMLFormElement);
      await Promise.resolve();
    });
    expect(screen.queryByTestId('sell-completion')).not.toBeInTheDocument();
    expect(screen.queryByTestId('field-error-targetAmount')).not.toBeInTheDocument();
  });

  it('does not complete from form submit on a private asset', async () => {
    mockCanSendTransaction.mockReturnValue(false);
    mockAssets = [usdtPrivate];
    mockUseAppParams.mockReturnValue(baseAppParams({ assetIn: 'USDT' }));
    render(<SellScreen />);
    await flushQuote();
    expect(screen.getByTestId('private-asset-hint')).toBeInTheDocument();
    await act(async () => {
      fireEvent.submit(screen.getByTestId('form-submit').closest('form') as HTMLFormElement);
      await Promise.resolve();
    });
    expect(screen.queryByTestId('sell-completion')).not.toBeInTheDocument();
  });

  it('completes from form submit on a private asset when the private flag is set', async () => {
    mockCanSendTransaction.mockReturnValue(false);
    mockAssets = [usdtPrivate];
    mockFlags = 'private';
    mockUseAppParams.mockReturnValue(baseAppParams({ assetIn: 'USDT', flags: 'private' }));
    render(<SellScreen />);
    await flushQuote();
    expect(screen.getByTestId('payment-info')).toBeInTheDocument();
    expect(screen.queryByTestId('private-asset-hint')).not.toBeInTheDocument();
    await act(async () => {
      fireEvent.submit(screen.getByTestId('form-submit').closest('form') as HTMLFormElement);
      await Promise.resolve();
    });
    expect(screen.getByTestId('sell-completion')).toBeInTheDocument();
  });

  it('completes from the payment CTA on a private asset when the private flag is set', async () => {
    mockCanSendTransaction.mockReturnValue(false);
    mockAssets = [usdtPrivate];
    mockFlags = 'private';
    mockUseAppParams.mockReturnValue(baseAppParams({ assetIn: 'USDT', flags: 'private' }));
    render(<SellScreen />);
    await flushQuote();
    expect(screen.getByTestId('payment-info')).toBeInTheDocument();
    await act(async () => {
      screen.getByRole('button', { name: 'Click here once you have issued the transaction' }).click();
      await Promise.resolve();
    });
    expect(screen.getByTestId('sell-completion')).toBeInTheDocument();
  });

  it('does not complete from form submit when KYC blocks payment', async () => {
    mockCanSendTransaction.mockReturnValue(false);
    mockReceiveFor.mockImplementation((req: any) => Promise.resolve({ ...quoteFor(req), error: 'KycRequired' }));
    render(<SellScreen />);
    await flushQuote();
    expect(screen.getByTestId('quote-error')).toBeInTheDocument();
    await act(async () => {
      fireEvent.submit(screen.getByTestId('form-submit').closest('form') as HTMLFormElement);
      await Promise.resolve();
    });
    expect(screen.queryByTestId('sell-completion')).not.toBeInTheDocument();
  });

  it('does not complete from form submit when amount is too low', async () => {
    mockCanSendTransaction.mockReturnValue(false);
    mockReceiveFor.mockImplementation((req: any) =>
      Promise.resolve({ ...quoteFor(req), error: 'AmountTooLow', minVolume: 1 }),
    );
    render(<SellScreen />);
    await flushQuote();
    expect(screen.getByTestId('input-amount-error')).toBeInTheDocument();
    await act(async () => {
      fireEvent.submit(screen.getByTestId('form-submit').closest('form') as HTMLFormElement);
      await Promise.resolve();
    });
    expect(screen.queryByTestId('sell-completion')).not.toBeInTheDocument();
  });

  it('does not complete from form submit when a quote error is showing', async () => {
    mockCanSendTransaction.mockReturnValue(false);
    mockReceiveFor.mockRejectedValue({ statusCode: 500, message: 'boom' });
    render(<SellScreen />);
    await flushQuote();
    expect(screen.getByTestId('error-hint')).toHaveTextContent('boom');
    await act(async () => {
      fireEvent.submit(screen.getByTestId('form-submit').closest('form') as HTMLFormElement);
      await Promise.resolve();
    });
    expect(screen.queryByTestId('sell-completion')).not.toBeInTheDocument();
  });

  it('does not start a second send while form submit is already processing', async () => {
    mockCanSendTransaction.mockReturnValue(true);
    mockActiveWallet = 'mm';
    mockSendTransaction.mockImplementation(() => new Promise(() => undefined));
    render(<SellScreen />);
    await flushQuote();
    await act(async () => {
      fireEvent.submit(screen.getByTestId('form-submit').closest('form') as HTMLFormElement);
      await Promise.resolve();
    });
    expect(mockSendTransaction).toHaveBeenCalledTimes(1);
    await act(async () => {
      fireEvent.submit(screen.getByTestId('form-submit').closest('form') as HTMLFormElement);
      await Promise.resolve();
    });
    expect(mockSendTransaction).toHaveBeenCalledTimes(1);
  });

  it('toggles the bank-account modal title', async () => {
    render(<SellScreen />);
    await flushQuote();
    await act(async () => {
      screen.getByTestId('bank-account-toggle').click();
    });
    const latest = mockLayoutOptions.mock.calls[mockLayoutOptions.mock.calls.length - 1][0];
    expect(latest.title).toBe('Select payment account');
    await act(async () => {
      latest.onBack();
    });
    const afterBack = mockLayoutOptions.mock.calls[mockLayoutOptions.mock.calls.length - 1][0];
    expect(afterBack.title).toBe('Sell');
  });

  it('uses the exact You get heading when rate is 1', async () => {
    mockReceiveFor.mockImplementation((req: any) => Promise.resolve({ ...quoteFor(req), rate: 1, exchangeRate: 1 }));
    render(<SellScreen />);
    await flushQuote();
    expect(screen.getByText('You get')).toBeInTheDocument();
  });

  it('uses a non-ETH default of 300', async () => {
    mockAssets = [usdtPrivate];
    mockFlags = 'private';
    mockUseAppParams.mockReturnValue(baseAppParams({ assetIn: 'USDT', flags: 'private' }));
    render(<SellScreen />);
    await flushQuote();
    expect(screen.getByTestId('input-amount')).toHaveValue('300');
  });

  it('quotes from the target side when spend was never set and get data is complete', async () => {
    mockUseAppParams.mockReturnValue(baseAppParams({ amountOut: '100' }));
    render(<SellScreen />);
    await flushQuote();
    await act(async () => {
      fireEvent.change(screen.getByTestId('input-amount'), { target: { value: '' } });
    });
    await act(async () => {
      screen.getByTestId('select-asset-ETH').click();
    });
    await flushQuote();
    expect(mockReceiveFor.mock.calls.some((call: any) => String(call[0].targetAmount) === '100')).toBe(true);
  });

  it('switches blockchain when another chain address is chosen', async () => {
    mockAssets = [eth, btc];
    mockSession = { address: '0xabc' };
    mockHideTarget = false;
    mockUseAppParams.mockReturnValue(baseAppParams({ hideTargetSelection: false, assetIn: 'ETH' }));
    render(<SellScreen />);
    await flushQuote();
    await act(async () => {
      screen.getByTestId('select-address-1').click();
    });
    expect(mockSetParams).toHaveBeenCalled();
    expect(mockSwitchBlockchain).toHaveBeenCalled();
  });

  it('does not retry a quote after the spend amount becomes invalid', async () => {
    mockReceiveFor
      .mockRejectedValueOnce({ statusCode: 500, message: 'boom' })
      .mockImplementation((req: any) => Promise.resolve(quoteFor(req)));
    render(<SellScreen />);
    await flushQuote();
    expect(screen.getByTestId('error-hint')).toHaveTextContent('boom');
    const callsBefore = mockReceiveFor.mock.calls.length;
    await act(async () => {
      fireEvent.change(screen.getByTestId('input-amount'), { target: { value: '0' } });
    });
    await flushQuote();
    const retry = screen.queryByRole('button', { name: 'Retry' });
    if (retry) {
      await act(async () => {
        retry.click();
      });
      await flushQuote();
    }
    const after = mockReceiveFor.mock.calls.slice(callsBefore);
    expect(after.every((call: any) => Number(call[0]?.amount) !== 0.1)).toBe(true);
    expect(screen.queryByTestId('payment-info')).not.toBeInTheDocument();
  });

  it('invokes Retry after a generic error', async () => {
    mockReceiveFor
      .mockRejectedValueOnce({ statusCode: 500, message: 'boom' })
      .mockImplementation((req: any) => Promise.resolve(quoteFor(req)));
    render(<SellScreen />);
    await flushQuote();
    expect(screen.getByTestId('error-hint')).toHaveTextContent('boom');
    await act(async () => {
      screen.getByRole('button', { name: 'Retry' }).click();
    });
    await flushQuote();
    expect(screen.getByTestId('payment-info')).toBeInTheDocument();
  });

  it('quotes from a new spend amount after the target field was cleared', async () => {
    render(<SellScreen />);
    await flushQuote();
    await act(async () => {
      fireEvent.change(screen.getByTestId('input-targetAmount'), { target: { value: '' } });
    });
    await flushQuote();
    const callsBefore = mockReceiveFor.mock.calls.length;
    await act(async () => {
      fireEvent.change(screen.getByTestId('input-amount'), { target: { value: '0.2' } });
    });
    await flushQuote();
    expect(screen.getByTestId('input-amount')).toHaveValue('0.2');
    const after = mockReceiveFor.mock.calls.slice(callsBefore);
    expect(after.length).toBeGreaterThan(0);
    expect(after.every((call: any) => String(call[0].amount) === '0.2')).toBe(true);
  });

  it('does not restore a default amount after the user clears spend and the asset changes', async () => {
    mockAssets = [eth, btc];
    mockUseAppParams.mockReturnValue(baseAppParams({ assetIn: 'ETH' }));
    render(<SellScreen />);
    await flushQuote();
    expect(screen.getByTestId('input-amount')).toHaveValue('0.1');
    await act(async () => {
      fireEvent.change(screen.getByTestId('input-amount'), { target: { value: '' } });
    });
    await flushQuote();
    expect(screen.getByTestId('input-amount')).toHaveValue('');
    await act(async () => {
      screen.getByTestId('select-asset-BTC').click();
    });
    await flushQuote();
    expect(screen.getByTestId('input-amount')).toHaveValue('');
  });

  it('skips the exact-price request when the first quote is empty', async () => {
    mockReceiveFor.mockResolvedValueOnce(undefined);
    render(<SellScreen />);
    await flushQuote();
    expect(mockReceiveFor.mock.calls.some((call: any) => call[0]?.exactPrice)).toBe(false);
  });

  it('renders empty balances in the asset dropdown', async () => {
    mockGetBalances.mockResolvedValue([]);
    render(<SellScreen />);
    await flushQuote();
    expect(screen.getByTestId('select-asset-ETH')).toBeInTheDocument();
  });

  it('falls back to the first asset when assetIn does not match', async () => {
    mockUseAppParams.mockReturnValue(baseAppParams({ assetIn: 'NOPE' }));
    render(<SellScreen />);
    await flushQuote();
    expect(screen.getByTestId('select-asset-ETH')).toBeInTheDocument();
  });

  it('uses the URL blockchain when the wallet chain is unset', async () => {
    mockWalletBlockchain = undefined;
    mockUseAppParams.mockReturnValue(baseAppParams({ blockchain: 'Ethereum' }));
    render(<SellScreen />);
    await flushQuote();
    expect(screen.getByTestId('select-asset-ETH')).toBeInTheDocument();
  });

  it('uses available blockchains when wallet and URL chain are unset', async () => {
    mockWalletBlockchain = undefined;
    mockUseAppParams.mockReturnValue(baseAppParams({ blockchain: undefined, availableBlockchains: ['Ethereum'] }));
    render(<SellScreen />);
    await flushQuote();
    expect(screen.getByTestId('select-asset-ETH')).toBeInTheDocument();
  });

  it('uses an empty blockchain list when none are provided', async () => {
    mockWalletBlockchain = undefined;
    mockUseAppParams.mockReturnValue(baseAppParams({ blockchain: undefined, availableBlockchains: undefined }));
    render(<SellScreen />);
    await act(async () => {
      jest.advanceTimersByTime(500);
    });
    expect(screen.getByTestId('input-amount')).toBeInTheDocument();
  });

  it('omits currencies that are not sellable from the dropdown', async () => {
    render(<SellScreen />);
    await flushQuote();
    expect(screen.getByTestId('dropdown-currency')).toHaveTextContent('CHF');
    expect(screen.getByTestId('dropdown-currency')).not.toHaveTextContent('GBP');
  });

  it('does not apply a non-sellable preferred currency from the bank account', async () => {
    const previousPreferred = bankAccount.preferredCurrency;
    bankAccount.preferredCurrency = gbp;
    try {
      render(<SellScreen />);
      await flushQuote();
      expect(screen.getByTestId('dropdown-currency')).not.toHaveTextContent('GBP');
      expect(screen.getByTestId('dropdown-currency')).toHaveTextContent('CHF');
    } finally {
      bankAccount.preferredCurrency = previousPreferred;
    }
  });

  it('falls back to the preferred currency when assetOut is unknown', async () => {
    mockUseAppParams.mockReturnValue(baseAppParams({ assetOut: 'NOPE' }));
    render(<SellScreen />);
    await flushQuote();
    expect(screen.getByTestId('select-currency-0')).toBeInTheDocument();
  });

  it('falls back to the default currency when assetOut and preferred currency are unknown', async () => {
    mockPrefCurrency = { name: 'GBP' };
    mockUseAppParams.mockReturnValue(baseAppParams({ assetOut: 'NOPE' }));
    render(<SellScreen />);
    await flushQuote();
    expect(screen.getByTestId('select-currency-0')).toBeInTheDocument();
  });

  it('renders when no preferred currency is set', async () => {
    mockPrefCurrency = undefined;
    mockUseAppParams.mockReturnValue(baseAppParams({ assetOut: 'NOPE' }));
    render(<SellScreen />);
    await flushQuote();
    expect(screen.getByTestId('input-amount')).toBeInTheDocument();
  });

  it('restores amountOut into the target field', async () => {
    mockUseAppParams.mockReturnValue(baseAppParams({ amountOut: '100' }));
    render(<SellScreen />);
    await flushQuote();
    expect(screen.getByTestId('input-targetAmount')).toHaveValue('100');
  });

  it('does not restore amountOut after the user clears target', async () => {
    mockUseAppParams.mockReturnValue(baseAppParams({ amountOut: '100' }));
    render(<SellScreen />);
    await flushQuote();
    await act(async () => {
      fireEvent.change(screen.getByTestId('input-targetAmount'), { target: { value: '' } });
    });
    await flushQuote();
    await act(async () => {
      screen.getByTestId('select-asset-ETH').click();
    });
    await flushQuote();
    expect(screen.getByTestId('input-targetAmount')).toHaveValue('');
  });

  it('renders payment info without a formatted IBAN', async () => {
    mockFormatIban.mockReturnValue(undefined);
    render(<SellScreen />);
    await flushQuote();
    expect(screen.getByTestId('payment-info-text')).toBeInTheDocument();
  });

  it('renders the form when the URL chain is not in the address list', async () => {
    mockSession = { address: '0xabc' };
    mockHideTarget = false;
    mockUseAppParams.mockReturnValue(
      baseAppParams({
        hideTargetSelection: false,
        availableBlockchains: ['Ethereum'],
        blockchain: 'Arbitrum',
      }),
    );
    render(<SellScreen />);
    await flushQuote();
    expect(screen.getByTestId('form-submit')).toBeInTheDocument();
  });

  it('renders while uninitialized with a session address present', async () => {
    mockIsInitialized = false;
    mockSession = { address: '0xabc' };
    mockHideTarget = false;
    mockUseAppParams.mockReturnValue(baseAppParams({ hideTargetSelection: false, blockchain: 'Ethereum' }));
    render(<SellScreen />);
    await act(async () => {
      jest.advanceTimersByTime(500);
    });
    expect(screen.getByTestId('input-amount')).toBeInTheDocument();
  });

  it('does not restore the spend default after a typed target and an asset change', async () => {
    mockAssets = [eth, btc];
    mockReceiveFor.mockImplementation((req: any) => {
      if (req.exactPrice) return Promise.resolve(undefined);
      return Promise.resolve(quoteFor(req));
    });
    render(<SellScreen />);
    await flushQuote();
    await act(async () => {
      fireEvent.change(screen.getByTestId('input-amount'), { target: { value: '' } });
    });
    await flushQuote();
    await act(async () => {
      fireEvent.change(screen.getByTestId('input-targetAmount'), { target: { value: '10' } });
    });
    await flushQuote();
    expect(screen.getByTestId('input-amount')).toHaveValue('');
    await act(async () => {
      screen.getByTestId('select-asset-BTC').click();
    });
    await flushQuote();
    expect(screen.getByTestId('input-amount')).toHaveValue('');
    expect(screen.getByTestId('input-targetAmount')).toHaveValue('10');
  });

  it('does not restore amountIn after the user clears spend and the asset changes', async () => {
    mockAssets = [eth, btc];
    mockUseAppParams.mockReturnValue(baseAppParams({ amountIn: '0.2', assetIn: 'ETH' }));
    render(<SellScreen />);
    await flushQuote();
    expect(screen.getByTestId('input-amount')).toHaveValue('0.2');
    await act(async () => {
      fireEvent.change(screen.getByTestId('input-amount'), { target: { value: '' } });
    });
    await flushQuote();
    await act(async () => {
      screen.getByTestId('select-asset-BTC').click();
    });
    await flushQuote();
    expect(screen.getByTestId('input-amount')).toHaveValue('');
  });

  it('renders when no chain and no matching asset exist', async () => {
    mockWalletBlockchain = undefined;
    mockUseAppParams.mockReturnValue(
      baseAppParams({ assetIn: 'NOPE', blockchain: undefined, availableBlockchains: undefined }),
    );
    render(<SellScreen />);
    await act(async () => {
      jest.advanceTimersByTime(500);
    });
    expect(screen.getByTestId('form-submit')).toBeInTheDocument();
  });

  it('does not quote a zero spend amount', async () => {
    render(<SellScreen />);
    await flushQuote();
    const callsBefore = mockReceiveFor.mock.calls.length;
    await act(async () => {
      fireEvent.change(screen.getByTestId('input-amount'), { target: { value: '0' } });
    });
    await flushQuote();
    expect(screen.getByTestId('input-amount')).toHaveValue('0');
    const after = mockReceiveFor.mock.calls.slice(callsBefore);
    expect(after.every((call: any) => Number(call[0]?.amount) !== 0)).toBe(true);
  });

  it('drops a quote error that rejects after unmount', async () => {
    let rejectQuote: (err: unknown) => void = () => undefined;
    mockReceiveFor.mockImplementation(
      () =>
        new Promise((_resolve, reject) => {
          rejectQuote = reject;
        }),
    );
    const { unmount } = render(<SellScreen />);
    await act(async () => {
      jest.advanceTimersByTime(500);
    });
    unmount();
    await act(async () => {
      rejectQuote({ statusCode: 500, message: 'late' });
      await Promise.resolve();
    });
    expect(screen.queryByTestId('error-hint')).not.toBeInTheDocument();
    expect(screen.queryByTestId('payment-info')).not.toBeInTheDocument();
  });

  it('drops a quote that resolves after unmount', async () => {
    let resolveQuote: (value: unknown) => void = () => undefined;
    mockReceiveFor.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveQuote = resolve;
        }),
    );
    const { unmount } = render(<SellScreen />);
    await act(async () => {
      jest.advanceTimersByTime(500);
    });
    unmount();
    await act(async () => {
      resolveQuote(quoteFor({ amount: 0.1 }));
      await Promise.resolve();
    });
    expect(screen.queryByTestId('payment-info')).not.toBeInTheDocument();
    expect(screen.queryByTestId('error-hint')).not.toBeInTheDocument();
  });

  it('shows the already-verified link at KYC level 0 without a bank account', async () => {
    mockSession = SIGNED_IN;
    mockUser = { accountId: 7, kyc: { level: 0 }, capabilities: { canLinkVerifiedAccount: true } };
    mockHasBankAccount = false;
    render(<SellScreen />);
    await flushQuote();
    expect(screen.getByRole('button', { name: 'I am already verified with DFX' })).toBeInTheDocument();
    expect(mockReceiveFor).not.toHaveBeenCalled();
    expect(screen.queryByTestId('payment-info')).not.toBeInTheDocument();
  });

  it('navigates to /link with the redirect set when the already-verified link is clicked', async () => {
    mockSession = SIGNED_IN;
    mockUser = { accountId: 7, kyc: { level: 0 }, capabilities: { canLinkVerifiedAccount: true } };
    mockHasBankAccount = false;
    render(<SellScreen />);
    await flushQuote();
    await act(async () => {
      screen.getByRole('button', { name: 'I am already verified with DFX' }).click();
    });
    expect(mockNavigate).toHaveBeenCalledWith('/link', { setRedirect: true });
  });

  it('shows the already-verified link once in standalone layout', async () => {
    mockSession = SIGNED_IN;
    mockUser = { accountId: 7, kyc: { level: 0 }, capabilities: { canLinkVerifiedAccount: true } };
    mockHasBankAccount = false;
    render(
      <WalletDesignProvider enabled>
        <SellScreen />
      </WalletDesignProvider>,
    );
    await flushQuote();

    expect(screen.getAllByText('I am already verified with DFX')).toHaveLength(1);
  });

  // only an explicit true of canLinkVerifiedAccount shows the link; a missing or malformed field counts as false
  it.each([
    ['with the field true above level 0', { kyc: { level: 10 }, capabilities: { canLinkVerifiedAccount: true } }],
    ['with the field true at level 0', { kyc: { level: 0 }, capabilities: { canLinkVerifiedAccount: true } }],
  ])('shows the already-verified link below the IBAN selection %s', async (_, user) => {
    mockSession = SIGNED_IN;
    mockUser = { accountId: 7, ...user };
    mockHasBankAccount = false;
    render(<SellScreen />);
    await flushQuote();
    expect(screen.getByRole('button', { name: 'I am already verified with DFX' })).toBeInTheDocument();
  });

  it.each([
    ['above KYC level 0', { kyc: { level: 10 }, capabilities: { canLinkVerifiedAccount: false } }],
    ['at KYC level 0 when the API denies it', { kyc: { level: 0 }, capabilities: { canLinkVerifiedAccount: false } }],
    ['without the field at level 0', { kyc: { level: 0 } }],
    ['without the field in the capabilities at level 0', { kyc: { level: 0 }, capabilities: {} }],
    ['with a malformed field at level 0', { kyc: { level: 0 }, capabilities: { canLinkVerifiedAccount: 'true' } }],
  ])('does not show the already-verified link %s', async (_, user) => {
    mockSession = SIGNED_IN;
    mockUser = { accountId: 7, ...user };
    mockHasBankAccount = false;
    render(<SellScreen />);
    await flushQuote();
    expect(screen.getByTestId('bank-account-selector')).toBeInTheDocument();
    expect(screen.queryByText('I am already verified with DFX')).not.toBeInTheDocument();
  });

  it.each([
    ['the loaded user belongs to another account', SIGNED_IN, 8],
    ['no session account is known', { address: '0xabc' }, 7],
  ])('does not show the already-verified link when %s', async (_, session, accountId) => {
    mockSession = session;
    mockUser = { accountId, kyc: { level: 0 }, capabilities: { canLinkVerifiedAccount: true } };
    mockHasBankAccount = false;
    render(<SellScreen />);
    await flushQuote();
    expect(screen.queryByRole('button', { name: 'I am already verified with DFX' })).not.toBeInTheDocument();
  });

  it('does not show the already-verified link once a quote is shown', async () => {
    mockSession = SIGNED_IN;
    mockUser = { accountId: 7, kyc: { level: 0 }, capabilities: { canLinkVerifiedAccount: true } };
    render(<SellScreen />);
    await flushQuote();
    expect(screen.getByTestId('payment-info')).toBeInTheDocument();
    expect(screen.queryByText('I am already verified with DFX')).not.toBeInTheDocument();
  });

  it('does not show the already-verified link once a quote error is shown', async () => {
    mockSession = SIGNED_IN;
    mockUser = { accountId: 7, kyc: { level: 0 }, capabilities: { canLinkVerifiedAccount: true } };
    mockReceiveFor.mockImplementation((req: any) => Promise.resolve({ ...quoteFor(req), error: 'KycRequired' }));
    render(<SellScreen />);
    await flushQuote();
    expect(screen.getByTestId('quote-error')).toHaveTextContent('KycRequired');
    // the standalone link is gone; the quote error hint carries its own
    expect(screen.queryByRole('button', { name: 'I am already verified with DFX' })).not.toBeInTheDocument();
    expect(screen.getByTestId('quote-error')).toHaveTextContent('I am already verified with DFX');
  });

  it('does not show the already-verified link once a quote request error is shown', async () => {
    mockSession = SIGNED_IN;
    mockUser = { accountId: 7, kyc: { level: 0 }, capabilities: { canLinkVerifiedAccount: true } };
    mockReceiveFor.mockRejectedValue({ statusCode: 500, message: 'boom' });
    render(<SellScreen />);
    await flushQuote();
    expect(screen.getByTestId('error-hint')).toHaveTextContent('boom');
    expect(screen.queryByRole('button', { name: 'I am already verified with DFX' })).not.toBeInTheDocument();
  });

  it('keeps the address choice, the deposit address and its own layout and guard on the app page', async () => {
    mockSession = { address: 'bc1qwalletlogin' };
    mockUseAppParams.mockReturnValue(baseAppParams({ hideTargetSelection: false }));
    render(<SellScreen />);
    await flushQuote();
    expect(screen.getByTestId('dropdown-address')).toBeInTheDocument();
    expect(screen.getByTestId('payment-info')).toBeInTheDocument();
    expect(screen.queryByTestId('wallet-sell-info')).not.toBeInTheDocument();
    expect(mockAddressGuard).toHaveBeenLastCalledWith('/login', true);
    expect(mockLayoutEnabled).toHaveBeenLastCalledWith(true);
    expect(mockBankSelectorProps).toHaveBeenLastCalledWith(expect.objectContaining({ modalVariant: undefined }));
  });

  it('keeps the form on the app page when the DFX API sells nothing on the chosen chain', async () => {
    mockNoneOnChain = true;
    render(<SellScreen />);
    await flushQuote();
    expect(screen.queryByTestId('wallet-trade-unavailable')).not.toBeInTheDocument();
    expect(screen.getByTestId('dropdown-asset')).toBeInTheDocument();
  });

  describe('on the app page /sell while the app-wide bank accounts are missing', () => {
    it('shows a spinner while they load and loads none itself', async () => {
      mockContextBankAccounts = undefined;
      render(<SellScreen />);
      await flushQuote();
      expect(screen.getByTestId('sell-form-loading')).toBeInTheDocument();
      expect(mockGetAccounts).not.toHaveBeenCalled();
    });

    it('says that the form could not be loaded when they failed, and Try again loads them on the page', async () => {
      mockContextBankAccounts = undefined;
      mockContextBankAccountsError = 'Internal server error';
      mockSession = { address: '0xabc', account: 7 };
      mockIsLoggedIn = true;
      render(<SellScreen />);
      await flushQuote();
      expect(screen.getByRole('alert')).toHaveTextContent(SELL_FORM_LOAD_FAILED);
      expect(mockGetAccounts).not.toHaveBeenCalled();
      await act(async () => {
        screen.getByRole('button', { name: 'Try again' }).click();
      });
      await flushQuote();
      expect(mockGetAccounts).toHaveBeenCalledTimes(1);
      expect(screen.getByTestId('input-amount')).toBeInTheDocument();
      expect(mockBankSelectorProps).toHaveBeenLastCalledWith(
        expect.objectContaining({ accounts: [{ ...bankAccount, active: true }] }),
      );
    });

    it('passes no list of its own to the account choice while the app-wide list is there', async () => {
      render(<SellScreen />);
      await flushQuote();
      expect(mockBankSelectorProps).toHaveBeenLastCalledWith(expect.objectContaining({ accounts: undefined }));
      expect(mockGetAccounts).not.toHaveBeenCalled();
    });
  });

  describe('on the passkey wallet page /wallet/sell', () => {
    const onDone = jest.fn();
    const WALLET_LOGIN = 'bc1qwalletloginaddress';
    const DEPOSIT = 'bc1qdfxdepositaddress';

    function renderWallet(walletDesign = false) {
      const form = <SellScreen wallet={{ blockchain: 'Bitcoin' as never, onDone }} />;
      return render(walletDesign ? <WalletDesignProvider enabled>{form}</WalletDesignProvider> : form);
    }

    beforeEach(() => {
      mockAssets = [btc];
      mockSession = { address: WALLET_LOGIN, account: 7 };
      mockIsLoggedIn = true;
      mockActiveWallet = 'Passkey';
      // What the wallet can spend (useTxHelper): enough for every quote unless a test says otherwise.
      mockGetBalances.mockResolvedValue([{ asset: btc, amount: 10 }]);
      // The app's own state names another chain and asks for the address choice: the wallet page ignores both.
      mockWalletBlockchain = 'Ethereum';
      mockHideTarget = false;
      mockUseAppParams.mockReturnValue(baseAppParams({ assetIn: 'BTC', hideTargetSelection: false }));
      mockReceiveFor.mockImplementation((req: any) =>
        Promise.resolve({
          ...quoteFor(req),
          asset: btc,
          depositAddress: DEPOSIT,
          paymentRequest: `bitcoin:${DEPOSIT}?amount=0.001`,
        }),
      );
    });

    it('says selling is not available when the DFX API sells nothing on the wallet chain, once its assets loaded', async () => {
      mockNoneOnChain = true;
      mockAssetsLoading = true;
      const view = renderWallet();
      await flushQuote();
      expect(screen.queryByTestId('wallet-trade-unavailable')).not.toBeInTheDocument();

      mockAssetsLoading = false;
      view.rerender(<SellScreen wallet={{ blockchain: 'Bitcoin' as never, onDone }} />);
      await flushQuote();
      expect(screen.getByTestId('wallet-trade-unavailable')).toHaveTextContent(WALLET_SELL_UNAVAILABLE);
      expect(screen.getByRole('alert')).toBe(screen.getByTestId('wallet-trade-unavailable'));
      expect(screen.queryByTestId('dropdown-asset')).not.toBeInTheDocument();
      expect(mockReceiveFor).not.toHaveBeenCalled();
    });

    it('shows no notice while the DFX API has loaded no asset at all', async () => {
      mockNoneOnChain = true;
      mockNoAssetsLoaded = true;
      renderWallet();
      await flushQuote();
      expect(screen.queryByTestId('wallet-trade-unavailable')).not.toBeInTheDocument();
    });

    it('never shows the notice when the asset list arrives with the wallet chain on it', async () => {
      mockNoneOnChain = true;
      mockNoAssetsLoaded = true;
      const view = renderWallet();
      await flushQuote();
      const shown: boolean[] = [];
      const observer = new MutationObserver(() =>
        shown.push(view.container.querySelector('[data-testid="wallet-trade-unavailable"]') !== null),
      );
      observer.observe(view.container, { childList: true, subtree: true });

      // The list and the end of loading arrive in one update, as the SDK sets them.
      mockNoneOnChain = false;
      mockNoAssetsLoaded = false;
      view.rerender(<SellScreen wallet={{ blockchain: 'Bitcoin' as never, onDone }} />);
      await flushQuote();
      observer.disconnect();

      expect(shown).not.toContain(true);
      expect(screen.queryByTestId('wallet-trade-unavailable')).not.toBeInTheDocument();
    });

    describe('while its bank accounts or currencies are missing', () => {
      function deferred<T>() {
        let resolve: (value: T) => void = () => undefined;
        let reject: (error: unknown) => void = () => undefined;
        const promise = new Promise<T>((res, rej) => {
          resolve = res;
          reject = rej;
        });
        return { promise, resolve, reject };
      }

      async function settle() {
        await act(async () => {
          for (let i = 0; i < 10; i += 1) await Promise.resolve();
        });
      }

      function lastSelectorAccounts(): any[] | undefined {
        return mockBankSelectorProps.mock.calls[mockBankSelectorProps.mock.calls.length - 1]?.[0].accounts;
      }

      it('shows a spinner instead of an empty page while the bank accounts load, then the form', async () => {
        const accounts = deferred<any[]>();
        mockGetAccounts.mockReturnValue(accounts.promise);
        renderWallet();
        await settle();
        expect(screen.getByTestId('sell-form-loading')).toBeInTheDocument();
        expect(screen.queryByTestId('input-amount')).not.toBeInTheDocument();
        expect(screen.queryByTestId('sell-form-load-failed')).not.toBeInTheDocument();
        await act(async () => accounts.resolve([{ ...bankAccount, active: true }]));
        await flushQuote();
        expect(screen.queryByTestId('sell-form-loading')).not.toBeInTheDocument();
        expect(screen.getByTestId('input-amount')).toBeInTheDocument();
      });

      it('says that the form could not be loaded when the bank accounts fail, and Try again loads them again', async () => {
        mockGetAccounts.mockRejectedValueOnce(new Error('boom'));
        render(
          <WalletDesignProvider enabled>
            <SellScreen wallet={{ blockchain: 'Bitcoin' as never, onDone }} />
          </WalletDesignProvider>,
        );
        await settle();
        expect(screen.getByRole('alert')).toHaveTextContent(SELL_FORM_LOAD_FAILED);
        expect(screen.getByRole('button', { name: 'Try again' })).toHaveAttribute('data-color', 'blue');
        expect(screen.queryByTestId('input-amount')).not.toBeInTheDocument();
        await act(async () => {
          screen.getByRole('button', { name: 'Try again' }).click();
        });
        await flushQuote();
        expect(mockGetAccounts).toHaveBeenCalledTimes(2);
        expect(screen.queryByTestId('sell-form-load-failed')).not.toBeInTheDocument();
        expect(screen.getByTestId('input-amount')).toBeInTheDocument();
      });

      it('offers the active accounts of the signed-in DFX account, not the app-wide list of an earlier session', async () => {
        mockHasBankAccount = false;
        mockContextBankAccounts = [bankAccount];
        mockGetAccounts.mockResolvedValue([
          { ...bankAccountAlt, active: true },
          { id: 9, iban: 'CH5604835012345678009', active: false },
        ]);
        const view = renderWallet();
        await flushQuote();
        expect(lastSelectorAccounts()).toEqual([{ ...bankAccountAlt, active: true }]);

        // Another DFX account signs in on the open page: its own accounts replace the list, a spinner meanwhile.
        const next = deferred<any[]>();
        mockGetAccounts.mockReturnValue(next.promise);
        mockSession = { address: WALLET_LOGIN, account: 8 };
        view.rerender(<SellScreen wallet={{ blockchain: 'Bitcoin' as never, onDone }} />);
        await settle();
        expect(screen.getByTestId('sell-form-loading')).toBeInTheDocument();
        await act(async () => next.resolve([{ id: 3, iban: 'DE02120300000000202051', active: true }]));
        await flushQuote();
        expect(lastSelectorAccounts()).toEqual([{ id: 3, iban: 'DE02120300000000202051', active: true }]);
      });

      it('adds an account chosen on the page to the list it loaded, once', async () => {
        renderWallet();
        await flushQuote();
        // The selector chose the loaded account on its own: no second entry.
        expect(lastSelectorAccounts()).toEqual([{ ...bankAccount, active: true }]);
        await act(async () => {
          screen.getByTestId('bank-account-alt').click();
        });
        expect(lastSelectorAccounts()).toEqual([{ ...bankAccount, active: true }, bankAccountAlt]);
      });

      it('loads no bank accounts without a DFX session and keeps the spinner', async () => {
        mockIsLoggedIn = false;
        renderWallet();
        await settle();
        expect(mockGetAccounts).not.toHaveBeenCalled();
        expect(screen.getByTestId('sell-form-loading')).toBeInTheDocument();
      });

      // Races of two loads on the open page: the answer of the load that was replaced never counts.
      const account7 = { id: 7, iban: 'CH4431999123000889012', active: true };
      const account8 = { id: 8, iban: 'DE02120300000000202051', active: true };

      function switchToAccount8(view: ReturnType<typeof renderWallet>): void {
        mockSession = { address: WALLET_LOGIN, account: 8 };
        view.rerender(<SellScreen wallet={{ blockchain: 'Bitcoin' as never, onDone }} />);
      }

      it('ignores the failure of the bank account load of the account signed in before', async () => {
        mockHasBankAccount = false;
        const load7 = deferred<any[]>();
        const load8 = deferred<any[]>();
        mockGetAccounts.mockReturnValueOnce(load7.promise).mockReturnValueOnce(load8.promise);
        const view = renderWallet();
        await settle();
        switchToAccount8(view);
        await settle();
        expect(mockGetAccounts).toHaveBeenCalledTimes(2);
        await act(async () => load7.reject(new Error('late')));
        await settle();
        expect(screen.getByTestId('sell-form-loading')).toBeInTheDocument();
        expect(screen.queryByTestId('sell-form-load-failed')).not.toBeInTheDocument();
        await act(async () => load8.resolve([account8]));
        await flushQuote();
        expect(screen.getByTestId('input-amount')).toBeInTheDocument();
        expect(lastSelectorAccounts()).toEqual([account8]);
      });

      it('ignores the accounts of the account signed in before when they arrive last', async () => {
        mockHasBankAccount = false;
        const load7 = deferred<any[]>();
        const load8 = deferred<any[]>();
        mockGetAccounts.mockReturnValueOnce(load7.promise).mockReturnValueOnce(load8.promise);
        const view = renderWallet();
        await settle();
        switchToAccount8(view);
        await settle();
        await act(async () => load8.resolve([account8]));
        await flushQuote();
        await act(async () => load7.resolve([account7]));
        await flushQuote();
        expect(screen.queryByTestId('sell-form-loading')).not.toBeInTheDocument();
        expect(screen.getByTestId('input-amount')).toBeInTheDocument();
        expect(lastSelectorAccounts()).toEqual([account8]);
      });

      // The currencies load again on Try again (shown here for a failed bank account load) while the first one runs.
      async function startSecondCurrencyLoad(first: Promise<any[]>, second: Promise<any[]>): Promise<void> {
        mockContextCurrencies = undefined;
        mockGetCurrencies.mockReturnValueOnce(first).mockReturnValueOnce(second);
        mockGetAccounts.mockRejectedValueOnce(new Error('boom'));
        renderWallet();
        await settle();
        expect(screen.getByTestId('sell-form-load-failed')).toBeInTheDocument();
        await act(async () => {
          screen.getByRole('button', { name: 'Try again' }).click();
        });
        await settle();
        expect(mockGetCurrencies).toHaveBeenCalledTimes(2);
      }

      it('ignores the failure of a currency load that Try again replaced', async () => {
        const first = deferred<any[]>();
        const second = deferred<any[]>();
        await startSecondCurrencyLoad(first.promise, second.promise);
        await act(async () => first.reject(new Error('late')));
        await settle();
        expect(screen.getByTestId('sell-form-loading')).toBeInTheDocument();
        expect(screen.queryByTestId('sell-form-load-failed')).not.toBeInTheDocument();
        await act(async () => second.resolve(mockCurrencies));
        await flushQuote();
        expect(screen.getByTestId('input-amount')).toBeInTheDocument();
      });

      it('ignores the currencies of a load that Try again replaced when they arrive last', async () => {
        const first = deferred<any[]>();
        const second = deferred<any[]>();
        await startSecondCurrencyLoad(first.promise, second.promise);
        await act(async () => second.resolve(mockCurrencies));
        await flushQuote();
        await act(async () => first.resolve([eur]));
        await flushQuote();
        expect(screen.getByTestId('dropdown-currency')).toHaveTextContent('CHF');
      });

      it('loads the currencies itself when the app has none, and offers only the sellable ones', async () => {
        mockContextCurrencies = undefined;
        renderWallet();
        await flushQuote();
        expect(mockGetCurrencies).toHaveBeenCalledTimes(1);
        expect(screen.getByTestId('dropdown-currency')).toHaveTextContent('CHF');
        expect(screen.getByTestId('dropdown-currency')).not.toHaveTextContent('GBP');
      });

      it('does not load the currencies again when the app has them', async () => {
        renderWallet();
        await flushQuote();
        expect(mockGetCurrencies).not.toHaveBeenCalled();
      });

      it('says that the form could not be loaded when the currencies fail, and Try again loads them again', async () => {
        mockContextCurrencies = undefined;
        mockGetCurrencies.mockRejectedValueOnce(new Error('Network error'));
        renderWallet();
        await settle();
        expect(screen.getByTestId('sell-form-load-failed')).toBeInTheDocument();
        await act(async () => {
          screen.getByRole('button', { name: 'Try again' }).click();
        });
        await flushQuote();
        expect(mockGetCurrencies).toHaveBeenCalledTimes(2);
        expect(screen.getByTestId('input-amount')).toBeInTheDocument();
      });

      it('shows the form once the app-wide currencies arrive after its own load failed', async () => {
        mockContextCurrencies = undefined;
        mockGetCurrencies.mockRejectedValueOnce(new Error('Network error'));
        const view = renderWallet();
        await settle();
        expect(screen.getByTestId('sell-form-load-failed')).toBeInTheDocument();
        mockContextCurrencies = mockCurrencies;
        view.rerender(<SellScreen wallet={{ blockchain: 'Bitcoin' as never, onDone }} />);
        await flushQuote();
        expect(screen.queryByTestId('sell-form-load-failed')).not.toBeInTheDocument();
        expect(screen.getByTestId('input-amount')).toBeInTheDocument();
      });
    });

    it('offers only the wallet chain and shows no address, no address choice and no deposit QR code', async () => {
      const { container } = renderWallet();
      await flushQuote();
      expect(mockGetAssetsCalls).toHaveBeenLastCalledWith(['Bitcoin'], { sellable: true, comingSoon: false });
      expect(screen.queryByTestId('dropdown-address')).not.toBeInTheDocument();
      expect(screen.queryByTestId('address-switch')).not.toBeInTheDocument();
      expect(screen.queryByTestId('payment-info')).not.toBeInTheDocument();
      expect(screen.getByTestId('wallet-sell-info')).toHaveTextContent(
        'Your wallet sends {{amount}} {{asset}} to DFX when you confirm. DFX pays the proceeds out to your IBAN {{iban}} in {{currency}}.',
      );
      expect(container.textContent).not.toContain(DEPOSIT);
      expect(container.textContent).not.toContain(WALLET_LOGIN);
      expect(container.textContent).not.toContain('bitcoin:');
      // No address field is set either, so no address choice reaches the app state.
      expect(mockSetParams).not.toHaveBeenCalled();
      expect(mockSwitchBlockchain).not.toHaveBeenCalled();
    });

    it('leaves layout and session guard to the wallet and opens the bank list as a dialog', async () => {
      renderWallet();
      await flushQuote();
      expect(mockAddressGuard).toHaveBeenLastCalledWith('/login', false);
      expect(mockLayoutEnabled).toHaveBeenLastCalledWith(false);
      expect(mockBankSelectorProps).toHaveBeenLastCalledWith(expect.objectContaining({ modalVariant: 'dialog' }));
    });

    it('lets the wallet pay after the confirmation and closes back into the wallet', async () => {
      mockCanSendTransaction.mockReturnValue(true);
      mockSendTransaction.mockResolvedValue('wallet-txid');
      renderWallet();
      await flushQuote();
      await act(async () => {
        screen.getByRole('button', { name: 'Complete transaction in your wallet' }).click();
        await Promise.resolve();
      });
      expect(mockSendTransaction).toHaveBeenCalledWith(expect.objectContaining({ depositAddress: DEPOSIT }));
      expect(mockHandOff).not.toHaveBeenCalled();
      expect(screen.getByTestId('sell-completion')).toBeInTheDocument();
      expect(screen.queryByText(DEPOSIT)).not.toBeInTheDocument();
      await act(async () => {
        screen.getByRole('button', { name: 'Close' }).click();
      });
      expect(onDone).toHaveBeenCalledTimes(1);
      expect(mockCloseServices).not.toHaveBeenCalled();
    });

    it('shows a changed offer for a new confirmation before the wallet pays anything', async () => {
      mockCanSendTransaction.mockReturnValue(true);
      mockSendTransaction.mockResolvedValue('wallet-txid');
      renderWallet();
      await flushQuote();
      const lower = (req: any) =>
        Promise.resolve({ ...quoteFor(req), id: 11, estimatedAmount: 240, asset: btc, depositAddress: DEPOSIT });
      mockReceiveFor.mockImplementation(lower);
      const confirm = () =>
        act(async () => {
          screen.getByRole('button', { name: 'Complete transaction in your wallet' }).click();
          for (let i = 0; i < 20; i += 1) await Promise.resolve();
        });
      await confirm();
      expect(screen.getByTestId('sell-quote-changed')).toHaveTextContent(SALE_QUOTE_CHANGED);
      expect(mockSendTransaction).not.toHaveBeenCalled();

      await confirm();
      expect(mockSendTransaction).toHaveBeenCalledTimes(1);
      expect(mockSendTransaction).toHaveBeenCalledWith(expect.objectContaining({ id: 11, estimatedAmount: 240 }));
    });

    describe('when the confirmed offer no longer holds', () => {
      const confirm = () =>
        act(async () => {
          screen.getByRole('button', { name: 'Complete transaction in your wallet' }).click();
          for (let i = 0; i < 20; i += 1) await Promise.resolve();
        });
      const answer = (req: any, change: Record<string, unknown>) => ({
        ...quoteFor(req),
        asset: btc,
        depositAddress: DEPOSIT,
        ...change,
      });

      beforeEach(async () => {
        mockCanSendTransaction.mockReturnValue(true);
        mockSendTransaction.mockResolvedValue('wallet-txid');
        renderWallet();
        await flushQuote();
        mockReceiveFor.mockClear();
      });

      // The same changed answer to every request: at the first click, and again after the form showed it.
      it.each(SALE_CHANGES)('sends no offer with %s (%s) the form does not show', async (name, kind, change) => {
        const changed = (req: any) => {
          const same = answer(req, {});
          return { ...same, ...change(same) };
        };
        mockReceiveFor.mockImplementation((req: any) => Promise.resolve(changed(req)));
        await confirm();
        await flushQuote();
        expect(mockSendTransaction).not.toHaveBeenCalled();
        if (kind === 'refused') {
          expect(screen.getByTestId('error-hint')).toHaveTextContent(SELL_OFFER_INVALID);
          expect(screen.queryByTestId('sell-quote-changed')).not.toBeInTheDocument();
          expect(screen.queryByRole('button', { name: 'Complete transaction in your wallet' })).not.toBeInTheDocument();
          return;
        }
        expect(screen.getByTestId('sell-quote-changed')).toHaveTextContent(SALE_QUOTE_CHANGED);
        const newest = changed({ amount: 0.001 });
        // The form shows the quote's own amounts; what else differs is not taken over from it.
        expect(screen.getByTestId('input-amount')).toHaveValue(String(newest.amount));
        expect(screen.getByTestId('input-targetAmount')).toHaveValue(String(newest.estimatedAmount));

        await confirm();
        await flushQuote();
        if (kind === 'changed' || name === 'another deposit address') {
          const { amount, estimatedAmount, depositAddress } = newest;
          expect(mockSendTransaction).toHaveBeenCalledTimes(1);
          expect(mockSendTransaction).toHaveBeenCalledWith(
            expect.objectContaining({ amount, estimatedAmount, depositAddress }),
          );
          // Asked every time by the customer's own entry.
          for (const [request] of mockReceiveFor.mock.calls) expect(request.amount).toBe(0.001);
        } else {
          expect(mockSendTransaction).not.toHaveBeenCalled();
        }
      });

      it('shows exactly the offer it was compared with, without asking for a third one', async () => {
        // Every answer pays out less than the one before: only the compared one may show.
        let payout = 241;
        mockReceiveFor.mockImplementation((req: any) => {
          payout -= 1;
          return Promise.resolve(answer(req, { estimatedAmount: payout }));
        });
        await confirm();
        await flushQuote();
        expect(mockReceiveFor).toHaveBeenCalledTimes(1);
        expect(screen.getByTestId('sell-quote-changed')).toHaveTextContent(SALE_QUOTE_CHANGED);
        expect(screen.getByTestId('input-targetAmount')).toHaveValue('240');
        expect(mockSendTransaction).not.toHaveBeenCalled();
      });

      it('names what stands before the sale when that offer says it', async () => {
        mockReceiveFor.mockImplementation((req: any) =>
          Promise.resolve(answer(req, { isValid: false, error: 'KycRequired' })),
        );
        await confirm();
        expect(mockReceiveFor).toHaveBeenCalledTimes(1);
        expect(screen.getByTestId('quote-error')).toHaveTextContent('KycRequired');
        expect(screen.queryByRole('button', { name: 'Complete transaction in your wallet' })).not.toBeInTheDocument();
      });

      it('asks again for an offer of another asset than the one chosen', async () => {
        mockReceiveFor.mockImplementationOnce((req: any) => Promise.resolve(answer(req, { asset: eth })));
        mockReceiveFor.mockImplementation((req: any) => Promise.resolve(answer(req, { estimatedAmount: 239 })));
        await confirm();
        await flushQuote();
        expect(mockReceiveFor.mock.calls.length).toBeGreaterThan(1);
        expect(screen.getByTestId('input-targetAmount')).toHaveValue('239');
        expect(mockSendTransaction).not.toHaveBeenCalled();
      });

      it.each([
        ['in another currency', { currency: eur, estimatedAmount: 300 }],
        ['to another account', { beneficiary: { iban: bankAccountAlt.iban } }],
      ])('asks again for an offer that pays out %s than the one chosen', async (_case, change) => {
        mockReceiveFor.mockImplementationOnce((req: any) => Promise.resolve(answer(req, change)));
        mockReceiveFor.mockImplementation((req: any) => Promise.resolve(answer(req, { estimatedAmount: 239 })));
        await confirm();
        await flushQuote();
        expect(mockReceiveFor.mock.calls.length).toBeGreaterThan(1);
        expect(screen.getByTestId('input-targetAmount')).toHaveValue('239');
        expect(mockSendTransaction).not.toHaveBeenCalled();
      });

      it('keeps an amount entered while that offer was asked for', async () => {
        let resolve: (value: unknown) => void = () => undefined;
        mockReceiveFor.mockImplementationOnce(() => new Promise((done) => (resolve = done)));
        mockReceiveFor.mockImplementation((req: any) => Promise.resolve(answer(req, { estimatedAmount: 500 })));
        await confirm();
        await act(async () => {
          fireEvent.change(screen.getByTestId('input-amount'), { target: { value: '0.002' } });
        });
        await act(async () => {
          resolve(answer({ amount: 0.001 }, { estimatedAmount: 240 }));
          for (let i = 0; i < 20; i += 1) await Promise.resolve();
        });
        await flushQuote();
        expect(screen.getByTestId('input-amount')).toHaveValue('0.002');
        expect(screen.getByTestId('input-targetAmount')).toHaveValue('500');
        expect(mockReceiveFor).toHaveBeenLastCalledWith(expect.objectContaining({ amount: 0.002 }));
        expect(mockSendTransaction).not.toHaveBeenCalled();
      });

      it.each([
        [{ statusCode: 500, message: 'Price service down' }, 'Price service down', 'Retry'],
        [{ statusCode: 401, message: 'Unauthorized' }, 'Your login has expired. Please sign in again.', 'Login'],
      ])('shows the error of the offer request itself: %p', async (error, text, button) => {
        mockReceiveFor.mockRejectedValue(error);
        await confirm();
        expect(screen.getByText(text)).toBeInTheDocument();
        expect(screen.getByRole('button', { name: button })).toBeInTheDocument();
        expect(screen.queryByText(WALLET_SELL_FAILED)).not.toBeInTheDocument();
        expect(mockSendTransaction).not.toHaveBeenCalled();
      });
    });

    // The DFX API answers the amount to sell rounded down to five significant digits and the payout to the cent, so the
    // answered amount asked again would pay out less at the same price.
    describe('with the rounding of the DFX API', () => {
      const pricedAt = (price: number) => (req: any) => {
        const amount = req.amount ?? req.targetAmount / price;
        const step = 10 ** (Math.floor(Math.log10(amount)) - 4);
        return Promise.resolve({
          ...quoteFor(req),
          amount: Number((Math.floor(amount / step) * step).toPrecision(5)),
          estimatedAmount: req.targetAmount ?? Math.round(amount * price * 100) / 100,
          asset: btc,
          depositAddress: DEPOSIT,
        });
      };
      const confirm = () =>
        act(async () => {
          screen.getByRole('button', { name: 'Complete transaction in your wallet' }).click();
          for (let i = 0; i < 20; i += 1) await Promise.resolve();
        });

      beforeEach(() => {
        mockCanSendTransaction.mockReturnValue(true);
        mockSendTransaction.mockResolvedValue('wallet-txid');
        mockReceiveFor.mockImplementation(pricedAt(63521.37));
      });

      it.each([
        ['the payout', { amountOut: '1000' }, { targetAmount: 1000 }],
        ['the amount to sell', { amountIn: '0.0123456789' }, { amount: 0.0123456789 }],
      ])('pays a sale entered by %s on the first click while the price is the same', async (_side, params, asked) => {
        mockUseAppParams.mockReturnValue(baseAppParams({ assetIn: 'BTC', hideTargetSelection: false, ...params }));
        renderWallet();
        await flushQuote();
        const shownAmounts = ['input-amount', 'input-targetAmount'].map(
          (field) => (screen.getByTestId(field) as HTMLInputElement).value,
        );
        await confirm();
        expect(mockReceiveFor).toHaveBeenLastCalledWith(expect.objectContaining({ ...asked, exactPrice: true }));
        expect(screen.queryByTestId('sell-quote-changed')).not.toBeInTheDocument();
        expect(mockSendTransaction).toHaveBeenCalledTimes(1);
        // The form showed the amounts the DFX API answered, also on the side the customer entered.
        const [sent] = mockSendTransaction.mock.calls[0];
        expect(shownAmounts).toEqual([String(sent.amount), String(sent.estimatedAmount)]);
      });

      // A lower price sells more for the entered payout, a higher one less: neither amount is the confirmed one.
      it.each([
        ['lower', [63000, 62500], 0.016],
        ['higher', [64000, 65000], 0.015384],
      ])('asks once for each %s price and pays as soon as the price stays', async (_case, prices, amount) => {
        mockUseAppParams.mockReturnValue(
          baseAppParams({ assetIn: 'BTC', amountOut: '1000', hideTargetSelection: false }),
        );
        renderWallet();
        await flushQuote();
        for (const price of prices) {
          mockReceiveFor.mockImplementation(pricedAt(price));
          await confirm();
          expect(screen.getByTestId('sell-quote-changed')).toHaveTextContent(SALE_QUOTE_CHANGED);
          expect(mockSendTransaction).not.toHaveBeenCalled();
        }
        await confirm();
        expect(mockSendTransaction).toHaveBeenCalledTimes(1);
        expect(mockSendTransaction).toHaveBeenCalledWith(expect.objectContaining({ amount, estimatedAmount: 1000 }));
      });
    });

    it.each([
      ['rejected', '2026-12-30T10:00:00.000Z'],
      ['rejected', null],
      ['failed', null],
    ])('names the open outcome of a %s payment (broadcast at %s), without a new sale', async (status, broadcastAt) => {
      mockCanSendTransaction.mockReturnValue(true);
      mockSendTransaction.mockResolvedValue('wallet-txid');
      mockSentRow = { txid: 'wallet-txid', status, broadcastAt };
      try {
        renderWallet();
        await flushQuote();
        await act(async () => {
          screen.getByRole('button', { name: 'Complete transaction in your wallet' }).click();
          await Promise.resolve();
        });
        expect(screen.getByTestId('sell-not-final')).toHaveTextContent('Sale sent, outcome open');
        expect(mockLayoutOptions).toHaveBeenLastCalledWith(expect.objectContaining({ title: 'Sell' }));
        expect(screen.queryByRole('button', { name: 'Complete transaction in your wallet' })).not.toBeInTheDocument();
        expect(screen.queryByTestId('input-amount')).not.toBeInTheDocument();
      } finally {
        mockSentRow = undefined;
      }
    });

    // Review 2 at b82aa665: a lost submit is completed from wallet-api's row of the prepared transaction. That row can
    // say that the payment is being or was cancelled: DFX receives nothing, so the page shows that state, not a success.
    it.each([
      ['replaced', 'cancelled', 'Sale cancelled'],
      ['broadcast', 'cancelled', 'Sale cancelled'],
      ['rejected', 'cancelled', 'Sale cancelled'],
      ['broadcast', 'pending', 'Sale is being cancelled…'],
    ])(
      'shows the cancellation, not a success, when the row of a lost submit is %s with a cancellation %s',
      async (status, state, title) => {
        mockCanSendTransaction.mockReturnValue(true);
        mockSendTransaction.mockRejectedValue({
          code: 'submit-unknown',
          prepared: { prepare: { prepareId: 'p-1', txid: 'lost-txid' } },
          signed: {},
        });
        mockSentRow = {
          txid: 'lost-txid',
          status,
          broadcastAt: '2026-12-30T10:00:00.000Z',
          cancellation: { state },
        };
        try {
          renderWallet();
          await flushQuote();
          await act(async () => {
            screen.getByRole('button', { name: 'Complete transaction in your wallet' }).click();
            await Promise.resolve();
          });
          await act(async () => undefined);
          expect(screen.getByTestId('sell-cancelled')).toHaveTextContent(title);
          expect(screen.getByText('lost-txid')).toBeInTheDocument();
          expect(screen.queryByText(/You are all set/)).not.toBeInTheDocument();
          expect(screen.queryByText(/We will inform you by email/)).not.toBeInTheDocument();
          expect(screen.queryByTestId('sell-not-final')).not.toBeInTheDocument();
          expect(screen.queryByTestId('sell-kept-payment')).not.toBeInTheDocument();
          expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
          expect(mockLayoutOptions).toHaveBeenLastCalledWith(expect.objectContaining({ title: 'Sell' }));
          expect(mockSendTransaction).toHaveBeenCalledTimes(1);
          expect(mockResubmitTransaction).not.toHaveBeenCalled();
        } finally {
          mockSentRow = undefined;
        }
      },
    );

    it('never ends in a manual transfer when the wallet cannot pay', async () => {
      mockCanSendTransaction.mockReturnValue(false);
      renderWallet();
      await flushQuote();
      await act(async () => {
        screen.getByRole('button', { name: 'Complete transaction in your wallet' }).click();
        await Promise.resolve();
      });
      expect(screen.queryByRole('button', { name: 'Click here once you have issued the transaction' })).toBeNull();
      expect(mockSendTransaction).not.toHaveBeenCalled();
      expect(mockHandOff).not.toHaveBeenCalled();
      expect(screen.queryByTestId('sell-completion')).not.toBeInTheDocument();
      expect(screen.getByTestId('error-hint')).toHaveTextContent(WALLET_SELL_FAILED);
    });

    it('reports a running payment to the wallet from the click on, and the end of it', async () => {
      const onBusy = jest.fn();
      let finish: (txid: string) => void = () => undefined;
      mockCanSendTransaction.mockReturnValue(true);
      mockSendTransaction.mockImplementation(() => new Promise((resolve) => (finish = resolve)));
      const view = render(<SellScreen wallet={{ blockchain: 'Bitcoin' as never, onDone, onBusy }} />);
      await flushQuote();
      expect(onBusy).toHaveBeenLastCalledWith(false);
      await act(async () => {
        screen.getByRole('button', { name: 'Complete transaction in your wallet' }).click();
        await Promise.resolve();
      });
      expect(onBusy).toHaveBeenLastCalledWith(true);
      await act(async () => {
        finish('wallet-txid');
        await Promise.resolve();
      });
      expect(onBusy).toHaveBeenLastCalledWith(false);
      onBusy.mockClear();
      view.unmount();
      expect(onBusy).toHaveBeenCalledWith(false);
    });

    it.each([
      ['submit-unknown', {}, 'The payment may have been sent.', true],
      [
        'submit-refused',
        { refusal: { userMessage: 'Please try again in a minute.', retryable: true } },
        'Please try again in a minute.',
        false,
      ],
    ])(
      'keeps a %s payment wallet-api allows again and submits that same payment, never a new one',
      async (code, refusal, message, hint) => {
        const failure = { code, prepared: {}, signed: {}, ...refusal };
        mockCanSendTransaction.mockReturnValue(true);
        mockSendTransaction.mockRejectedValue(failure);
        mockResubmitTransaction.mockRejectedValueOnce({ ...failure, code: 'submit-unknown', refusal: undefined });
        mockResubmitTransaction.mockResolvedValueOnce('resubmitted-txid');
        renderWallet();
        await flushQuote();
        await act(async () => {
          screen.getByRole('button', { name: 'Complete transaction in your wallet' }).click();
          await Promise.resolve();
        });
        expect(screen.getByTestId('sell-kept-payment')).toHaveTextContent(message);
        // The hint that the same payment is submitted again belongs to an unknown outcome only.
        if (hint) {
          expect(screen.getByTestId('sell-kept-payment')).toHaveTextContent(
            'Try again submits this same payment again.',
          );
        } else {
          expect(screen.getByTestId('sell-kept-payment')).not.toHaveTextContent('Try again submits this same payment');
        }
        expect(screen.queryByTestId('error-hint')).not.toBeInTheDocument();
        // Only the kept order shows: no field to change it and no new quote that could differ from it.
        expect(screen.getByTestId('sell-kept-order')).toHaveTextContent(`0.001 BTC → ${bankAccount.iban} (CHF)`);
        expect(screen.queryByTestId('input-amount')).not.toBeInTheDocument();
        expect(screen.queryByTestId('bank-account-selector')).not.toBeInTheDocument();
        expect(screen.queryByTestId('wallet-sell-info')).not.toBeInTheDocument();
        const quotes = mockReceiveFor.mock.calls.length;
        await flushQuote();
        expect(mockReceiveFor).toHaveBeenCalledTimes(quotes);

        // The first resubmit fails again: the newer failure is kept, still no new payment.
        await act(async () => {
          screen.getByRole('button', { name: 'Try again' }).click();
          await Promise.resolve();
        });
        expect(mockResubmitTransaction).toHaveBeenLastCalledWith(failure);
        expect(screen.getByTestId('sell-kept-payment')).toHaveTextContent('The payment may have been sent.');

        await act(async () => {
          screen.getByRole('button', { name: 'Try again' }).click();
          await Promise.resolve();
        });
        expect(mockResubmitTransaction).toHaveBeenCalledTimes(2);
        expect(mockSendTransaction).toHaveBeenCalledTimes(1);
        expect(screen.getByTestId('sell-completion')).toBeInTheDocument();
        expect(screen.getByText('resubmitted-txid')).toBeInTheDocument();
      },
    );

    it('keeps no payment wallet-api refused for good and shows its sentence with the form', async () => {
      const onBusy = jest.fn();
      const refused = {
        code: 'submit-refused',
        prepared: {},
        signed: {},
        refusal: { userMessage: 'This payment cannot be sent.', retryable: false },
      };
      mockCanSendTransaction.mockReturnValue(true);
      mockSendTransaction.mockRejectedValue(refused);
      render(<SellScreen wallet={{ blockchain: 'Bitcoin' as never, onDone, onBusy }} />);
      await flushQuote();
      await act(async () => {
        screen.getByRole('button', { name: 'Complete transaction in your wallet' }).click();
        await Promise.resolve();
      });
      expect(screen.queryByTestId('sell-kept-payment')).not.toBeInTheDocument();
      // The known cause, without the general error headline.
      expect(screen.getByTestId('wallet-sell-error')).toHaveTextContent('This payment cannot be sent.');
      expect(screen.queryByTestId('error-hint')).not.toBeInTheDocument();
      expect(onBusy).toHaveBeenLastCalledWith(false);
      expect(mockResubmitTransaction).not.toHaveBeenCalled();
    });

    // DFXswiss/wallet-api#430: a faster version of the payment is in a block, or the network had taken the payment and now
    // refuses it, so that it may still be confirmed: the order is not offered a second time.
    it.each([
      ['PaymentSpedUp', undefined],
      ['BroadcastRejected', 'refusedAfterSent'],
    ])('offers no second payment of an order that is or may be paid already (%s)', async (code, reason) => {
      const text = `wallet-api says ${code}`;
      mockCanSendTransaction.mockReturnValue(true);
      mockSendTransaction.mockRejectedValue({
        code: 'submit-refused',
        prepared: {},
        signed: {},
        refusal: { code, reason, userMessage: text, retryable: false },
      });
      renderWallet();
      await flushQuote();
      await act(async () => {
        screen.getByRole('button', { name: 'Complete transaction in your wallet' }).click();
        await Promise.resolve();
      });
      expect(screen.getByTestId('wallet-sell-error')).toHaveTextContent(text);
      expect(screen.queryByRole('button', { name: 'Complete transaction in your wallet' })).not.toBeInTheDocument();
      expect(mockSendTransaction).toHaveBeenCalledTimes(1);
    });

    it('shows the wallet sentence and the kept order without an IBAN the formatter cannot read', async () => {
      mockFormatIban.mockReturnValue(undefined);
      mockCanSendTransaction.mockReturnValue(true);
      mockSendTransaction.mockRejectedValue({ code: 'submit-unknown', prepared: {}, signed: {} });
      const { container } = renderWallet();
      await flushQuote();
      expect(screen.getByTestId('wallet-sell-info')).toBeInTheDocument();
      await act(async () => {
        screen.getByRole('button', { name: 'Complete transaction in your wallet' }).click();
        await Promise.resolve();
      });
      expect(screen.getByTestId('sell-kept-order')).toHaveTextContent('0.001 BTC → (CHF)');
      expect(container.textContent).not.toMatch(/undefined|null/);
    });

    it('drops a kept payment whose resubmit wallet-api refuses for good and brings the form back', async () => {
      mockCanSendTransaction.mockReturnValue(true);
      mockSendTransaction.mockRejectedValue({ code: 'submit-unknown', prepared: {}, signed: {} });
      mockResubmitTransaction.mockRejectedValue({
        code: 'submit-refused',
        prepared: {},
        signed: {},
        refusal: { userMessage: 'This payment cannot be sent.', retryable: false },
      });
      renderWallet();
      await flushQuote();
      await act(async () => {
        screen.getByRole('button', { name: 'Complete transaction in your wallet' }).click();
        await Promise.resolve();
      });
      expect(screen.getByTestId('sell-kept-payment')).toBeInTheDocument();
      await act(async () => {
        screen.getByRole('button', { name: 'Try again' }).click();
        await Promise.resolve();
      });
      await act(async () => undefined);
      expect(screen.queryByTestId('sell-kept-payment')).not.toBeInTheDocument();
      expect(screen.getByTestId('wallet-sell-error')).toHaveTextContent('This payment cannot be sent.');
      expect(screen.queryByTestId('error-hint')).not.toBeInTheDocument();
    });

    // A confirmation wallet-api refused after a lost answer (packages#358): Try again asks for the outcome of the payment
    // (retryKeptPayment, as passkeyResubmit runs it), never for a second submit. The resubmit runs the real retry against
    // a sender whose outcome answers as wallet-api#176 does.
    describe('a kept sale whose confirmation was refused after a lost answer', () => {
      const lostThenRefused = {
        code: 'submit-unknown',
        prepared: { prepare: { prepareId: 'p-1' } },
        signed: {},
        confirmation: { challengeId: 'c' },
        refusal: { code: 'TransactionConfirmationInvalid', userMessage: 'Not valid.', retryable: false },
      };
      const runRetry = (outcome: () => Promise<{ txid: string }>) => {
        const sender = { outcome: jest.fn(outcome), submit: jest.fn(async () => Promise.reject(lostThenRefused)) };
        mockResubmitTransaction.mockImplementation(
          async (failure: never) => (await retryKeptPayment(sender, failure)).txid,
        );
        return sender;
      };
      const keepAndRetry = async () => {
        mockCanSendTransaction.mockReturnValue(true);
        mockSendTransaction.mockRejectedValue(lostThenRefused);
        renderWallet();
        await flushQuote();
        await act(async () => {
          screen.getByRole('button', { name: 'Complete transaction in your wallet' }).click();
          await Promise.resolve();
        });
        expect(screen.getByTestId('sell-kept-payment')).toHaveTextContent('The payment may have been sent.');
        // wallet-api's sentence of the refusal ("Not valid.") is not shown while the outcome is unknown.
        expect(screen.queryByText(/Not valid/)).not.toBeInTheDocument();
        await act(async () => {
          screen.getByRole('button', { name: 'Try again' }).click();
          await Promise.resolve();
        });
        await act(async () => undefined);
      };

      it('completes the sale when wallet-api queued the payment', async () => {
        const sender = runRetry(async () => ({ txid: 'queued-txid' }));
        await keepAndRetry();
        expect(sender.outcome).toHaveBeenCalledWith('p-1');
        expect(sender.submit).not.toHaveBeenCalled();
        expect(screen.getByTestId('sell-completion')).toBeInTheDocument();
        expect(screen.getByText('queued-txid')).toBeInTheDocument();
      });

      it.each([
        [409, 'PaymentNotSubmitted', 'This payment was not sent. Nothing left your wallet.'],
        // The prepared payment is over, the order is not: the next confirmation prepares it again.
        [410, 'PrepareExpired', SALE_PREPARE_ENDED],
        [404, 'PrepareNotFound', SALE_PREPARE_ENDED],
      ])(
        'drops the kept payment and says that nothing was sent when the outcome answers %s %s',
        async (statusCode, code, text) => {
          const sender = runRetry(async () =>
            Promise.reject(Object.assign(new Error(code), { statusCode, code, userMessage: text, retryable: false })),
          );
          await keepAndRetry();
          expect(sender.submit).not.toHaveBeenCalled();
          expect(screen.queryByTestId('sell-kept-payment')).not.toBeInTheDocument();
          expect(screen.getByTestId('wallet-sell-error')).toHaveTextContent(text);
          expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
        },
      );

      it('keeps the sale and its Try again when the outcome cannot be read', async () => {
        const sender = runRetry(async () => Promise.reject(new Error('offline')));
        await keepAndRetry();
        expect(sender.submit).not.toHaveBeenCalled();
        expect(screen.getByTestId('sell-kept-payment')).toHaveTextContent('The payment may have been sent.');
        expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
      });
    });

    it('holds the wallet Back while a payment that may be on its way is kept', async () => {
      const onBusy = jest.fn();
      mockCanSendTransaction.mockReturnValue(true);
      mockSendTransaction.mockRejectedValue({ code: 'submit-unknown', prepared: {}, signed: {} });
      mockResubmitTransaction.mockResolvedValue('resubmitted-txid');
      render(<SellScreen wallet={{ blockchain: 'Bitcoin' as never, onDone, onBusy }} />);
      await flushQuote();
      await act(async () => {
        screen.getByRole('button', { name: 'Complete transaction in your wallet' }).click();
        await Promise.resolve();
      });
      await act(async () => undefined);
      expect(screen.getByTestId('sell-kept-payment')).toBeInTheDocument();
      expect(onBusy).toHaveBeenLastCalledWith(true);
      await act(async () => {
        screen.getByRole('button', { name: 'Try again' }).click();
        await Promise.resolve();
      });
      expect(screen.getByTestId('sell-completion')).toBeInTheDocument();
      expect(onBusy).toHaveBeenLastCalledWith(false);
    });

    it('keeps the payment, its order and the Back hold when a resubmit fails without a code', async () => {
      const failure = { code: 'submit-unknown', prepared: {}, signed: {} };
      const onBusy = jest.fn();
      mockCanSendTransaction.mockReturnValue(true);
      mockSendTransaction.mockRejectedValue(failure);
      mockResubmitTransaction.mockRejectedValueOnce(new Error('Another payment from this wallet is still being sent.'));
      mockResubmitTransaction.mockResolvedValueOnce('later-txid');
      render(<SellScreen wallet={{ blockchain: 'Bitcoin' as never, onDone, onBusy }} />);
      await flushQuote();
      await act(async () => {
        screen.getByRole('button', { name: 'Complete transaction in your wallet' }).click();
        await Promise.resolve();
      });
      await act(async () => {
        screen.getByRole('button', { name: 'Try again' }).click();
        await Promise.resolve();
      });
      await act(async () => undefined);
      expect(screen.getByTestId('sell-kept-error')).toHaveTextContent(WALLET_SELL_FAILED);
      expect(screen.getByTestId('sell-kept-order')).toHaveTextContent(`BTC → ${bankAccount.iban}`);
      expect(screen.queryByTestId('input-amount')).not.toBeInTheDocument();
      expect(onBusy).toHaveBeenLastCalledWith(true);
      // The next Try again submits the same kept payment, not a new one.
      await act(async () => {
        screen.getByRole('button', { name: 'Try again' }).click();
        await Promise.resolve();
      });
      expect(mockResubmitTransaction).toHaveBeenLastCalledWith(failure);
      expect(mockSendTransaction).toHaveBeenCalledTimes(1);
      expect(screen.getByTestId('sell-completion')).toBeInTheDocument();
    });

    it('restores a kept payment when the page is left and opened again for the same wallet session', async () => {
      const wallet = { token: 'kept-token', credentialId: 'cred', bitcoinNetwork: 'regtest' } as OpenPasskey;
      setOpenPasskey(wallet);
      try {
        const failure = { code: 'submit-unknown', prepared: {}, signed: {} };
        mockCanSendTransaction.mockReturnValue(true);
        mockSendTransaction.mockRejectedValue(failure);
        mockResubmitTransaction.mockResolvedValue('restored-txid');
        const first = renderWallet();
        await flushQuote();
        await act(async () => {
          screen.getByRole('button', { name: 'Complete transaction in your wallet' }).click();
          await Promise.resolve();
        });
        expect(screen.getByTestId('sell-kept-payment')).toBeInTheDocument();
        // Browser history or a session change unmounts the form.
        first.unmount();

        renderWallet();
        await flushQuote();
        expect(screen.getByTestId('sell-kept-payment')).toHaveTextContent('The payment may have been sent.');
        expect(screen.queryByRole('button', { name: 'Complete transaction in your wallet' })).toBeNull();
        await act(async () => {
          screen.getByRole('button', { name: 'Try again' }).click();
          await Promise.resolve();
        });
        expect(mockResubmitTransaction).toHaveBeenCalledWith(failure);
        expect(mockSendTransaction).toHaveBeenCalledTimes(1);
        expect(screen.getByTestId('sell-completion')).toBeInTheDocument();

        // Once it went through, a new visit starts with the form again.
        cleanup();
        renderWallet();
        await flushQuote();
        expect(screen.queryByTestId('sell-kept-payment')).not.toBeInTheDocument();
      } finally {
        setOpenPasskey(undefined);
      }
    });

    it('starts one resubmit for two clicks before the page renders busy', async () => {
      let finish: (txid: string) => void = () => undefined;
      mockCanSendTransaction.mockReturnValue(true);
      mockSendTransaction.mockRejectedValue({ code: 'submit-unknown', prepared: {}, signed: {} });
      mockResubmitTransaction.mockImplementation(() => new Promise((resolve) => (finish = resolve)));
      renderWallet();
      await flushQuote();
      await act(async () => {
        screen.getByRole('button', { name: 'Complete transaction in your wallet' }).click();
        await Promise.resolve();
      });
      const again = screen.getByRole('button', { name: 'Try again' });
      await act(async () => {
        again.click();
        again.click();
        await Promise.resolve();
      });
      expect(mockResubmitTransaction).toHaveBeenCalledTimes(1);
      await act(async () => {
        finish('one-txid');
        await Promise.resolve();
      });
      expect(screen.getByTestId('sell-completion')).toBeInTheDocument();
    });

    it('asks to try the wallet payment again, not for a manual transfer, when it fails', async () => {
      mockCanSendTransaction.mockReturnValue(true);
      mockSendTransaction.mockRejectedValue(new Error('Broadcast failed'));
      renderWallet();
      await flushQuote();
      await act(async () => {
        screen.getByRole('button', { name: 'Complete transaction in your wallet' }).click();
        await Promise.resolve();
      });
      expect(screen.getByTestId('error-hint')).toHaveTextContent(WALLET_SELL_FAILED);
      expect(screen.queryByText(/deposit address/)).not.toBeInTheDocument();
      expect(screen.queryByTestId('sell-completion')).not.toBeInTheDocument();
    });

    it('blocks an amount above the wallet balance inline, with the balance in the asset list and no MAX', async () => {
      // The reported case: 0.001 BTC from a wallet that can spend 38,181 sats.
      mockCanSendTransaction.mockReturnValue(true);
      mockSendTransaction.mockResolvedValue('wallet-txid');
      mockGetBalances.mockResolvedValue([{ asset: btc, amount: 0.00038181 }]);
      renderWallet();
      await flushQuote();
      // The wallet names no address: it pays from its own (useTxHelper reads its balance without one).
      expect(mockGetBalances).toHaveBeenCalledWith([btc], undefined, undefined);
      expect(screen.getByTestId('input-amount')).toHaveValue('0.001');
      expect(screen.getByTestId('input-amount-error')).toHaveTextContent(
        'Entered amount is higher than available balance of {{amount}} {{asset}}',
      );
      // No MAX: the sell pays the quoted amount with the network fee on top, so the whole balance never fits.
      expect(screen.queryByTestId('input-amount-max')).not.toBeInTheDocument();
      expect(screen.getByTestId('dropdown-asset')).toHaveTextContent('0.00038181');
      // The quote and its rate stay visible next to the balance message.
      expect(screen.getByTestId('exchange-rate')).toBeInTheDocument();
      await act(async () => {
        screen.getByRole('button', { name: 'Complete transaction in your wallet' }).click();
        await Promise.resolve();
      });
      expect(mockSendTransaction).not.toHaveBeenCalled();
      expect(screen.queryByTestId('error-hint')).not.toBeInTheDocument();

      // An amount within the balance goes to the wallet; whether it also covers the network fee, wallet-api decides
      // when it prepares the payment (its refusal shows as the wallet's error, see below).
      await act(async () => {
        fireEvent.change(screen.getByTestId('input-amount'), { target: { value: '0.0003' } });
      });
      await flushQuote();
      expect(screen.queryByTestId('input-amount-error')).not.toBeInTheDocument();
      await act(async () => {
        screen.getByRole('button', { name: 'Complete transaction in your wallet' }).click();
        await Promise.resolve();
      });
      expect(mockSendTransaction).toHaveBeenCalledWith(expect.objectContaining({ amount: 0.0003 }));
    });

    it('checks the shown quote again when the wallet balance arrives after it', async () => {
      mockCanSendTransaction.mockReturnValue(true);
      let answerBalance: (balances: unknown) => void = () => undefined;
      mockGetBalances.mockReturnValue(new Promise((resolve) => (answerBalance = resolve)));
      renderWallet();
      await flushQuote();
      expect(screen.getByTestId('input-amount')).toHaveValue('0.001');
      expect(screen.queryByTestId('input-amount-error')).not.toBeInTheDocument();

      await act(async () => {
        answerBalance([{ asset: btc, amount: 0.00038181 }]);
        await Promise.resolve();
      });
      expect(screen.getByTestId('input-amount-error')).toHaveTextContent(
        'Entered amount is higher than available balance of {{amount}} {{asset}}',
      );
      // The exact quote was final before the balance came: the page still blocks, without the payment text.
      expect(screen.queryByTestId('wallet-sell-info')).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Complete transaction in your wallet' })).toHaveAttribute(
        'aria-disabled',
        'true',
      );
      await act(async () => {
        screen.getByRole('button', { name: 'Complete transaction in your wallet' }).click();
        await Promise.resolve();
      });
      expect(mockSendTransaction).not.toHaveBeenCalled();
    });

    describe('above the balance (reports of 15.12.2026: 0.0035 BTC, available 0.00034771 BTC)', () => {
      const PRICE_UNAVAILABLE = 'Price temporarily unavailable, please try again in a few minutes';

      beforeEach(() => {
        mockCanSendTransaction.mockReturnValue(true);
        mockSendTransaction.mockResolvedValue('wallet-txid');
        mockInterpolate = true;
        // The page's amount format, so the message shows the balance as the rest of the page shows amounts.
        mockFormatAmountCrypto.mockImplementation((n: number) => `fmt(${n})`);
        mockUseAppParams.mockReturnValue(
          baseAppParams({ assetIn: 'BTC', amountIn: '0.0035', hideTargetSelection: false }),
        );
        mockGetBalances.mockResolvedValue([{ asset: btc, amount: 0.00034771 }]);
      });

      function plainQuote(req: any) {
        return { ...quoteFor(req), asset: btc, depositAddress: DEPOSIT, estimatedAmount: 143.84 };
      }

      async function expectBlocked() {
        expect(screen.getByTestId('input-amount')).toHaveValue('0.0035');
        expect(screen.getByTestId('input-amount-error')).toHaveTextContent(
          'Entered amount is higher than available balance of fmt(0.00034771) BTC',
        );
        // No generic error for a known cause.
        expect(screen.queryByTestId('error-hint')).not.toBeInTheDocument();
        expect(screen.queryByText(PRICE_UNAVAILABLE)).not.toBeInTheDocument();
        // The plain quote stays as information: the amount it gets and its rate.
        expect(screen.getByTestId('input-targetAmount')).toHaveValue('143.84');
        expect(screen.getByTestId('exchange-rate')).toBeInTheDocument();
        expect(screen.queryByTestId('exchange-rate-unavailable')).not.toBeInTheDocument();
        // No "Your wallet sends …" and a confirmation that refuses.
        expect(screen.queryByTestId('wallet-sell-info')).not.toBeInTheDocument();
        const confirm = screen.getByRole('button', { name: 'Complete transaction in your wallet' });
        expect(confirm).toHaveAttribute('aria-disabled', 'true');
        await act(async () => {
          confirm.click();
          fireEvent.submit(screen.getByTestId('form-submit').closest('form') as HTMLFormElement);
          await Promise.resolve();
        });
        expect(mockSendTransaction).not.toHaveBeenCalled();
      }

      it('iPhone: shows the balance message alone when the authenticated exact price fails', async () => {
        mockReceiveFor.mockImplementation((req: any) =>
          req.exactPrice
            ? Promise.reject({ statusCode: 503, message: PRICE_UNAVAILABLE })
            : Promise.resolve(plainQuote(req)),
        );
        renderWallet(true);
        await flushQuote();
        await expectBlocked();
        // The known balance decides without the authenticated exact price.
        expect(mockReceiveFor.mock.calls.some((call: any) => call[0].exactPrice)).toBe(false);
      });

      it('iPhone: ignores an exact price that fails after the balance arrived while it was asked for', async () => {
        let answerBalance: (balances: unknown) => void = () => undefined;
        let failExact: (error: unknown) => void = () => undefined;
        mockGetBalances.mockReturnValue(new Promise((resolve) => (answerBalance = resolve)));
        mockReceiveFor.mockImplementation((req: any) =>
          req.exactPrice ? new Promise((_resolve, reject) => (failExact = reject)) : Promise.resolve(plainQuote(req)),
        );
        renderWallet(true);
        await flushQuote();
        expect(mockReceiveFor.mock.calls.some((call: any) => call[0].exactPrice)).toBe(true);
        await act(async () => {
          answerBalance([{ asset: btc, amount: 0.00034771 }]);
          await Promise.resolve();
        });
        await act(async () => {
          failExact({ statusCode: 503, message: PRICE_UNAVAILABLE });
          for (let i = 0; i < 5; i += 1) await Promise.resolve();
        });
        await expectBlocked();
      });

      it('desktop: shows the quote but no payment text and no confirmation that sends', async () => {
        mockReceiveFor.mockImplementation((req: any) => Promise.resolve(plainQuote(req)));
        renderWallet();
        await flushQuote();
        await expectBlocked();
      });

      it('asks for the exact price of a held quote once the balance covers it, and lets the wallet pay', async () => {
        mockReceiveFor.mockImplementation((req: any) => Promise.resolve(plainQuote(req)));
        const view = renderWallet();
        await flushQuote();
        expect(mockReceiveFor.mock.calls.some((call: any) => call[0].exactPrice)).toBe(false);
        expect(screen.getByRole('button', { name: 'Complete transaction in your wallet' })).toHaveAttribute(
          'aria-disabled',
          'true',
        );

        // The wallet received more meanwhile: the next balance answer covers the amount.
        mockGetBalances.mockResolvedValue([{ asset: btc, amount: 0.01 }]);
        view.rerender(<SellScreen wallet={{ blockchain: 'Bitcoin' as never, onDone }} />);
        await flushQuote();
        expect(screen.queryByTestId('input-amount-error')).not.toBeInTheDocument();
        expect(mockReceiveFor.mock.calls.some((call: any) => call[0].exactPrice)).toBe(true);
        expect(screen.getByTestId('wallet-sell-info')).toBeInTheDocument();
        const confirm = screen.getByRole('button', { name: 'Complete transaction in your wallet' });
        expect(confirm).toHaveAttribute('aria-disabled', 'false');
        await act(async () => {
          confirm.click();
          await Promise.resolve();
        });
        expect(mockSendTransaction).toHaveBeenCalledWith(expect.objectContaining({ amount: 0.0035 }));
      });

      it('blocks nothing when the balance answer does not name the asset: no balance is no balance of 0', async () => {
        mockGetBalances.mockResolvedValue([{ asset: eth, amount: 0.00034771 }]);
        mockReceiveFor.mockImplementation((req: any) => Promise.resolve(plainQuote(req)));
        renderWallet();
        await flushQuote();
        expect(screen.queryByTestId('input-amount-error')).not.toBeInTheDocument();
        expect(screen.getByTestId('wallet-sell-info')).toBeInTheDocument();
        expect(mockReceiveFor.mock.calls.some((call: any) => call[0].exactPrice)).toBe(true);
        expect(screen.getByRole('button', { name: 'Complete transaction in your wallet' })).toHaveAttribute(
          'aria-disabled',
          'false',
        );
      });

      it('lets the wallet pay again once the amount fits the balance', async () => {
        mockReceiveFor.mockImplementation((req: any) => Promise.resolve(plainQuote(req)));
        renderWallet();
        await flushQuote();
        await act(async () => {
          fireEvent.change(screen.getByTestId('input-amount'), { target: { value: '0.0003' } });
        });
        await flushQuote();
        expect(screen.queryByTestId('input-amount-error')).not.toBeInTheDocument();
        expect(screen.getByTestId('wallet-sell-info')).toBeInTheDocument();
        const confirm = screen.getByRole('button', { name: 'Complete transaction in your wallet' });
        expect(confirm).toHaveAttribute('aria-disabled', 'false');
        await act(async () => {
          confirm.click();
          await Promise.resolve();
        });
        expect(mockSendTransaction).toHaveBeenCalledWith(expect.objectContaining({ amount: 0.0003 }));
      });
    });

    it.each([
      [
        'the text of its code',
        Object.assign(new Error('InsufficientFunds'), { code: 'InsufficientFunds', statusCode: 400 }),
        PASSKEY_ERROR_FUNDS,
      ],
      [
        'its own sentence',
        {
          code: 'InsufficientFunds',
          statusCode: 400,
          message: 'InsufficientFunds',
          userMessage: 'Your bitcoin is not enough for this payment.',
          retryable: false,
        },
        'Your bitcoin is not enough for this payment.',
      ],
      // The device's refusals before the signature (@dfx.swiss/wallet 2.0.0-beta.10, DFXswiss/packages#405): nothing
      // was signed, and the sale names each in its own words.
      [
        'the text of a prepared payment that can no longer be sent',
        Object.assign(new Error('internal detail'), { code: 'PrepareExpired' }),
        SALE_PREPARE_ENDED,
      ],
      [
        'the text of the changed prepare the device refused',
        Object.assign(new Error('internal detail'), { code: 'prepare-changed' }),
        'The payment no longer matches what you confirmed. Nothing was sent. Please start the payment again.',
      ],
      [
        "the text of the app's refused check before the signature",
        Object.assign(new Error('internal detail'), { code: 'sign-check-refused' }),
        'This payment can no longer be signed. Nothing was sent. Please start it again.',
      ],
    ])(
      'names a payment wallet-api refused before signing with %s, not the general failure',
      async (_name, refusal, text) => {
        mockCanSendTransaction.mockReturnValue(true);
        mockSendTransaction.mockRejectedValue(refusal);
        // The wallet's own design, where a hidden quote leaves the rate card with "Exchange rate —".
        renderWallet(true);
        await flushQuote();
        expect(screen.getByTestId('exchange-rate')).toBeInTheDocument();
        await act(async () => {
          screen.getByRole('button', { name: 'Complete transaction in your wallet' }).click();
          await Promise.resolve();
        });
        expect(screen.getByTestId('wallet-sell-error')).toHaveTextContent(text);
        expect(screen.queryByTestId('error-hint')).not.toBeInTheDocument();
        expect(screen.queryByText(WALLET_SELL_FAILED)).not.toBeInTheDocument();
        expect(screen.queryByTestId('sell-kept-payment')).not.toBeInTheDocument();
        // The quote with its rate and the confirmation stay: nothing was sent, so the rate card keeps its rate.
        expect(screen.getByTestId('exchange-rate')).toBeInTheDocument();
        expect(screen.queryByTestId('exchange-rate-unavailable')).not.toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Complete transaction in your wallet' })).toBeInTheDocument();

        // A new amount asks for a new quote, which clears the cause.
        await act(async () => {
          fireEvent.change(screen.getByTestId('input-amount'), { target: { value: '0.0002' } });
        });
        await flushQuote();
        expect(screen.queryByTestId('wallet-sell-error')).not.toBeInTheDocument();
      },
    );
  });
});
