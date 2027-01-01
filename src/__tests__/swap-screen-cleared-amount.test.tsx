const mockReceiveFor = jest.fn();
const mockUseAppParams = jest.fn();
const mockSetParams = jest.fn();
const mockSendTransaction = jest.fn();
const mockCanSendTransaction = jest.fn();
const mockGetBalances = jest.fn();
const mockNavigate = jest.fn();
const mockLogout = jest.fn();
const mockHandOff = jest.fn();
const mockCloseServices = jest.fn();
const mockSwitchBlockchain = jest.fn();
const mockLayoutOptions = jest.fn();
const mockQuoteErrorProps = jest.fn();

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
  blockchain: 'Bitcoin',
  category: 'Public',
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

let mockAssets = [eth, btc];
let mockSession: { address: string; blockchains: string[]; account?: number } | undefined;
let mockActiveWallet: string | undefined;
let mockFlags: string | undefined;
let mockHideTarget = true;
let mockWalletBlockchain: string | undefined = 'Ethereum';
let mockIsHandingOff = false;
const mockGetAsset = (list: any[], name?: string) =>
  name ? (list ?? []).find((a: any) => a.name === name || a.uniqueName === name) : undefined;
const mockGetAssets = () => mockAssets;
const mockIsSameAsset = (asset: any, filter: string) => asset.name === filter || asset.uniqueName === filter;
const mockTranslate = (_ns: string, key: string) => key;
const mockTranslateError = (key: string) => key;
const sessionAddress = { address: '0xabc', blockchains: ['Ethereum', 'Bitcoin'] };
let mockUserAddresses: { address: string; blockchains: string[] }[] = [];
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
// the raw session token (getAuthToken); undefined unless a case needs its hardware-key claims
let mockAuthToken: string | undefined;
const mockAssetsMap = () =>
  new Map([
    ['Ethereum', mockAssets.filter((a) => a.blockchain === 'Ethereum')],
    ['Bitcoin', mockAssets.filter((a) => a.blockchain === 'Bitcoin')],
  ]);
const mockTxHelper = {
  getBalances: (...args: unknown[]) => mockGetBalances(...args),
  sendTransaction: (...args: unknown[]) => mockSendTransaction(...args),
  canSendTransaction: (...args: unknown[]) => mockCanSendTransaction(...args),
};

jest.mock('@dfx.swiss/react', () => ({
  AssetCategory: { PUBLIC: 'Public', PRIVATE: 'Private' },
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
  TransactionType: { SWAP: 'Swap' },
  Utils: {
    formatAmount: (n: number) => String(n),
    formatAmountCrypto: (n: number) => String(n),
    createRules: (rules: Record<string, unknown>) => rules,
  },
  Validations: { Required: { required: { value: true, message: 'required' } } },
  useAsset: () => ({
    getAsset: mockGetAsset,
    isSameAsset: mockIsSameAsset,
  }),
  useAssetContext: () => ({
    assets: mockAssetsMap(),
    getAssets: mockGetAssets,
  }),
  useAuthContext: () => ({ session: mockSession, isLoggedIn: mockIsLoggedIn, getAuthToken: () => mockAuthToken }),
  useSessionContext: () => ({ logout: mockLogout }),
  useUserContext: () => ({ userAddresses: mockUserAddresses, user: mockUser, isUserLoading: mockIsUserLoading }),
  useSwap: () => ({ receiveFor: (...args: unknown[]) => mockReceiveFor(...args) }),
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
    IconColor: {},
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
    StyledButton: ({ label, onClick, isLoading, color }: any) => (
      <button type="button" onClick={onClick} aria-busy={isLoading} data-color={color}>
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
    StyledLink: ({ children, label }: any) => <div>{label ?? children}</div>,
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
            {filterFunc?.(items?.[0], undefined)}
            {filterFunc?.(items?.[0], 'eth')}
            {balanceFunc?.(items?.[0])}
            {descriptionFunc?.(items?.[0])}
            {assetIconFunc?.(items?.[0])}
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

jest.mock('../components/error-hint', () => ({
  ErrorHint: ({ message }: any) => <div data-testid="error-hint">{message}</div>,
}));
jest.mock('../components/exchange-rate', () => ({
  ExchangeRate: () => <div data-testid="exchange-rate" />,
  UnavailableFeeDisclosure: () => null,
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
jest.mock('../components/payment/payment-info-sell', () => ({
  PaymentInformationContent: ({ info, order }: any) => (
    <div data-testid="payment-info" data-order={order}>
      {info.amount}
    </div>
  ),
}));
jest.mock('../components/payment/swap-completion', () => {
  const { SwapCompletion } = jest.requireActual('../components/payment/swap-completion');
  return {
    SwapCompletion: (props: any) => (
      <div data-testid="swap-completion">
        <SwapCompletion {...props} />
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
  CloseType: { SWAP: 'Swap' },
  useAppHandlingContext: () => ({
    isInitialized: true,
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
  }),
}));
jest.mock('../contexts/wallet.context', () => ({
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
  useAddressGuard: () => undefined,
}));
jest.mock('../hooks/layout-config.hook', () => ({
  useLayoutOptions: (opts: unknown) => mockLayoutOptions(opts),
}));
jest.mock('../hooks/navigation.hook', () => ({
  useNavigation: () => ({ navigate: mockNavigate }),
}));
jest.mock('../hooks/tx-helper.hook', () => ({
  useTxHelper: () => mockTxHelper,
}));

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { WalletDesignProvider } from 'src/contexts/wallet-design.context';
import SwapScreen from 'src/screens/swap.screen';

afterEach(() => {
  mockSessionUser = {};
  mockRealLink = false;
});

function baseAppParams(overrides: Record<string, unknown> = {}) {
  return {
    assets: undefined,
    assetIn: 'ETH',
    assetOut: 'BTC',
    amountIn: undefined,
    blockchain: 'Ethereum',
    externalTransactionId: 'ext-1',
    flags: mockFlags,
    setParams: mockSetParams,
    hideTargetSelection: mockHideTarget,
    availableBlockchains: ['Ethereum', 'Bitcoin'],
    ...overrides,
  };
}

function quoteFor(req: any) {
  const spendAmount = req.amount !== undefined ? Number(req.amount) : 0.1;
  const getAmount = req.targetAmount !== undefined ? Number(req.targetAmount) : 0.004;
  return {
    id: 10,
    amount: spendAmount,
    estimatedAmount: getAmount,
    sourceAsset: eth,
    targetAsset: btc,
    minVolume: 0.001,
    maxVolume: 100,
    isValid: true,
    exchangeRate: 0.04,
    rate: 0.04,
    fees: {},
    priceSteps: [],
  };
}

async function flushQuote() {
  await act(async () => {
    jest.advanceTimersByTime(500);
  });
  await act(async () => {
    for (let i = 0; i < 20; i += 1) {
      await Promise.resolve();
    }
  });
}

describe('SwapScreen', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
    mockAssets = [eth, btc];
    mockSession = sessionAddress;
    mockUserAddresses = [];
    mockUser = undefined;
    mockIsLoggedIn = false;
    mockIsUserLoading = false;
    mockActiveWallet = undefined;
    mockFlags = undefined;
    mockHideTarget = true;
    mockWalletBlockchain = 'Ethereum';
    mockIsHandingOff = false;
    mockAuthToken = undefined;
    mockCanSendTransaction.mockReturnValue(false);
    mockGetBalances.mockResolvedValue([
      { asset: eth, amount: 10 },
      { asset: btc, amount: 1 },
    ]);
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
        <SwapScreen />
      </WalletDesignProvider>,
    );
    await flushQuote();

    expect(container.querySelector('.dfx-wallet-amount-card')).toContainElement(screen.getByTestId('exchange-rate'));
    expect(screen.getByRole('button', { name: 'Click here once you have issued the transaction' })).toHaveAttribute(
      'data-color',
      'blue',
    );
  });

  // The SDK's receiveFor switches to the receiver address first (POST /v1/user/change) when it is not the active one;
  // a pending staff session has no active address before its hardware-key proof, so it would mint a token each time.
  it('requests no quote for a pending staff session', async () => {
    const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
    mockAuthToken = `${encode({ alg: 'HS256' })}.${encode({ role: 'Account', account: 7, hardwareKeyUser: 12 })}.sig`;

    render(<SwapScreen />);
    await flushQuote();

    expect(mockReceiveFor).not.toHaveBeenCalled();
  });

  it('requests the quote for a customer session as before', async () => {
    render(<SwapScreen />);
    await flushQuote();

    expect(mockReceiveFor).toHaveBeenCalled();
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
    render(<SwapScreen />);
    await flushQuote();
    hangExact = true;
    await act(async () => {
      fireEvent.change(screen.getByTestId('input-targetAmount'), { target: { value: '0.01' } });
    });
    await flushQuote();
    expect(screen.getByTestId('input-amount')).toBeDisabled();
    await act(async () => {
      fireEvent.change(screen.getByTestId('input-amount'), { target: { value: '' } });
    });
    expect(screen.getByTestId('input-amount')).not.toBeDisabled();
    await act(async () => {
      resolveExact(quoteFor({ targetAmount: 0.01, exactPrice: true }));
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
    render(<SwapScreen />);
    await flushQuote();
    hangExact = true;
    await act(async () => {
      fireEvent.change(screen.getByTestId('input-targetAmount'), { target: { value: '0.01' } });
    });
    await flushQuote();
    await act(async () => {
      fireEvent.change(screen.getByTestId('input-amount'), { target: { value: '' } });
      resolveExact(quoteFor({ targetAmount: 0.01, exactPrice: true }));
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
    render(<SwapScreen />);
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
    render(<SwapScreen />);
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
    render(<SwapScreen />);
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
    render(<SwapScreen />);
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
    render(<SwapScreen />);
    await flushQuote();
    const targetBefore = (screen.getByTestId('input-targetAmount') as HTMLInputElement).value;
    expect(targetBefore).not.toBe('');
    hangExact = true;
    await act(async () => {
      screen.getByTestId('select-sourceAsset-BTC').click();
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
    render(<SwapScreen />);
    await flushQuote();
    hangExact = true;
    await act(async () => {
      fireEvent.change(screen.getByTestId('input-targetAmount'), { target: { value: '0.01' } });
    });
    await flushQuote();
    expect(screen.getByTestId('input-amount')).toHaveValue('0.1');
    await act(async () => {
      fireEvent.change(screen.getByTestId('input-amount'), { target: { value: '' } });
    });
    await act(async () => {
      resolveExact(quoteFor({ targetAmount: 0.01, exactPrice: true }));
      await Promise.resolve();
    });
    expect(screen.getByTestId('input-amount')).toHaveValue('');
    expect(screen.queryByTestId('payment-info')).not.toBeInTheDocument();
  });

  it('clears a KYC quote error when the user empties the spend field', async () => {
    mockReceiveFor.mockImplementation((req: any) => Promise.resolve({ ...quoteFor(req), error: 'KycRequired' }));
    render(<SwapScreen />);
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
    render(<SwapScreen />);
    await flushQuote();
    expect(screen.getByTestId('input-amount')).toHaveValue('0.1');
    expect(screen.getByTestId('payment-info')).toBeInTheDocument();
    // The payment block is asked for a swap, so a wallet that pays no swap (passkey) keeps the QR code.
    expect(screen.getByTestId('payment-info')).toHaveAttribute('data-order', 'swap');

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
    render(<SwapScreen />);
    await flushQuote();
    expect(screen.getByTestId('input-targetAmount')).not.toHaveValue('');

    await act(async () => {
      fireEvent.change(screen.getByTestId('input-targetAmount'), { target: { value: '' } });
    });
    await flushQuote();
    expect(screen.queryByTestId('payment-info')).not.toBeInTheDocument();
    expect(screen.getByTestId('input-targetAmount')).toHaveValue('');
  });

  it('uses amountIn instead of the asset default', async () => {
    mockUseAppParams.mockReturnValue(baseAppParams({ amountIn: '0.5' }));
    render(<SwapScreen />);
    await flushQuote();
    expect(screen.getByTestId('input-amount')).toHaveValue('0.5');
  });

  it('uses a stablecoin default of 100', async () => {
    mockAssets = [usdtPrivate, btc];
    mockFlags = 'private';
    mockUseAppParams.mockReturnValue(baseAppParams({ assetIn: 'USDT', flags: 'private' }));
    render(<SwapScreen />);
    await flushQuote();
    expect(screen.getByTestId('input-amount')).toHaveValue('100');
  });

  it('shows amount-too-low from the quote error field', async () => {
    mockReceiveFor.mockImplementation((req: any) =>
      Promise.resolve({ ...quoteFor(req), error: 'AmountTooLow', minVolume: 1 }),
    );
    render(<SwapScreen />);
    await flushQuote();
    expect(screen.getByTestId('input-amount-error')).toBeInTheDocument();
    await act(async () => {
      fireEvent.submit(screen.getByTestId('form-submit').closest('form') as HTMLFormElement);
      await Promise.resolve();
    });
    expect(screen.queryByTestId('swap-completion')).not.toBeInTheDocument();
  });

  it('shows amount-too-high from the quote error field', async () => {
    mockReceiveFor.mockImplementation((req: any) =>
      Promise.resolve({ ...quoteFor(req), error: 'AmountTooHigh', maxVolume: 1 }),
    );
    render(<SwapScreen />);
    await flushQuote();
    expect(screen.getByTestId('input-amount-error')).toBeInTheDocument();
  });

  it('routes KYC quote errors through QuoteErrorHint', async () => {
    mockReceiveFor.mockImplementation((req: any) => Promise.resolve({ ...quoteFor(req), error: 'KycRequired' }));
    render(<SwapScreen />);
    await flushQuote();
    expect(screen.getByTestId('quote-error')).toHaveTextContent('KycRequired');
  });

  it('does not show the existing-customer action for the standalone swap customer at KYC level 20', async () => {
    mockSession = { ...sessionAddress, account: 7 };
    mockIsLoggedIn = true;
    // the API derives canLinkVerifiedAccount from the KYC level: true exactly at level 0
    mockUser = { accountId: 7, kyc: { level: 20 }, capabilities: { canLinkVerifiedAccount: false } };
    mockReceiveFor.mockImplementation((req: any) => Promise.resolve({ ...quoteFor(req), error: 'KycRequired' }));

    render(
      <WalletDesignProvider enabled>
        <SwapScreen />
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
    mockSession = { ...sessionAddress, account: 7 };
    mockIsLoggedIn = true;
    mockUser = { accountId: 7, kyc: { level }, capabilities };
    mockReceiveFor.mockImplementation((req: any) => Promise.resolve({ ...quoteFor(req), error: 'KycRequired' }));

    render(
      <WalletDesignProvider enabled>
        <SwapScreen />
      </WalletDesignProvider>,
    );
    await flushQuote();

    expect(mockQuoteErrorProps).toHaveBeenLastCalledWith(expect.objectContaining({ showAlreadyVerifiedLink: shows }));
    expect(screen.queryAllByText('I am already verified with DFX')).toHaveLength(shows ? 1 : 0);
  });

  it('shows the existing-customer action for the standalone swap customer at KYC level 0', async () => {
    mockSession = { ...sessionAddress, account: 7 };
    mockIsLoggedIn = true;
    mockUser = { accountId: 7, kyc: { level: 0 }, capabilities: { canLinkVerifiedAccount: true } };
    mockReceiveFor.mockImplementation((req: any) => Promise.resolve({ ...quoteFor(req), error: 'KycRequired' }));

    render(
      <WalletDesignProvider enabled>
        <SwapScreen />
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

  it('does not offer standalone swap account switching for a user from another session identity', async () => {
    mockSession = { ...sessionAddress, account: 7 };
    mockIsLoggedIn = true;
    // also where that other account could still be linked
    mockUser = { accountId: 8, kyc: { level: 0 }, capabilities: { canLinkVerifiedAccount: true } };
    mockReceiveFor.mockImplementation((req: any) => Promise.resolve({ ...quoteFor(req), error: 'KycRequired' }));

    render(
      <WalletDesignProvider enabled>
        <SwapScreen />
      </WalletDesignProvider>,
    );
    await flushQuote();

    expect(mockQuoteErrorProps).toHaveBeenLastCalledWith(expect.objectContaining({ showAlreadyVerifiedLink: false }));
    expect(screen.queryByText('I am already verified with DFX')).not.toBeInTheDocument();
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
      mockSession = { ...sessionAddress, account: 7 };
      mockIsLoggedIn = true;
      mockUser = { accountId: 8, kyc: { level: 50 }, capabilities: { canLinkVerifiedAccount: previousCanLink } };
      mockSessionUser = isSettled
        ? { user: { accountId: 7, kyc: { level: 0 }, capabilities }, isSettled: true }
        : { isSettled: false };
      mockReceiveFor.mockImplementation((req: any) => Promise.resolve({ ...quoteFor(req), error: 'KycRequired' }));

      render(
        <WalletDesignProvider enabled>
          <SwapScreen />
        </WalletDesignProvider>,
      );
      await flushQuote();

      expect(mockQuoteErrorProps).toHaveBeenLastCalledWith(expect.objectContaining({ showAlreadyVerifiedLink: shows }));
      expect(screen.queryAllByText('I am already verified with DFX')).toHaveLength(shows ? 1 : 0);
    },
  );

  it('shows a balance error when the quote exceeds the wallet balance', async () => {
    mockGetBalances.mockResolvedValue([{ asset: eth, amount: 0.01 }]);
    render(<SwapScreen />);
    await flushQuote();
    await act(async () => {
      fireEvent.change(screen.getByTestId('input-amount'), { target: { value: '0.2' } });
    });
    await flushQuote();
    expect(screen.getByTestId('input-amount-error')).toBeInTheDocument();
  });

  // PUT /v1/swap/paymentInfos sends no ident-data rejection; any rejection, also one with that text, shows its message.
  it('shows the message of a rejection instead of navigating', async () => {
    mockReceiveFor.mockRejectedValue({ statusCode: 400, message: 'Ident data incomplete' });
    render(<SwapScreen />);
    await flushQuote();
    expect(mockNavigate).not.toHaveBeenCalledWith('/profile');
    expect(screen.getByTestId('error-hint')).toHaveTextContent('Ident data incomplete');
  });

  it('shows a generic error and retries', async () => {
    mockReceiveFor
      .mockRejectedValueOnce({ statusCode: 500, message: 'boom' })
      .mockImplementation((req: any) => Promise.resolve(quoteFor(req)));
    render(<SwapScreen />);
    await flushQuote();
    expect(screen.getByTestId('error-hint')).toHaveTextContent('boom');
    await act(async () => {
      fireEvent.change(screen.getByTestId('input-amount'), { target: { value: '0.11' } });
    });
    await flushQuote();
    expect(screen.getByTestId('payment-info')).toBeInTheDocument();
  });

  // The KYC limits of a swap come in the quote's error field; an HTTP rejection, with or without a code, is shown as a
  // plain error.
  it.each([
    [{ statusCode: 400, message: 'KycRequired', code: 'KycRequired' }],
    [{ statusCode: 400, message: 'KycRequired' }],
  ])('shows the KYC HTTP rejection %p as a plain error', async (rejection) => {
    mockReceiveFor.mockRejectedValue(rejection);
    render(<SwapScreen />);
    await flushQuote();
    expect(screen.queryByTestId('quote-error')).not.toBeInTheDocument();
    expect(screen.getByTestId('error-hint')).toHaveTextContent('KycRequired');
  });

  it('uses Unknown error when the API omits a message', async () => {
    mockReceiveFor.mockRejectedValue({ statusCode: 500 });
    render(<SwapScreen />);
    await flushQuote();
    expect(screen.getByTestId('error-hint')).toHaveTextContent('Unknown error');
  });

  it('asks the customer to sign in again instead of retrying when the quote is rejected with 401', async () => {
    mockReceiveFor.mockRejectedValue({ statusCode: 401, message: 'Unauthorized' });
    render(<SwapScreen />);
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
    render(<SwapScreen />);
    await flushQuote();
    await act(async () => {
      screen.getByTestId('input-amount-max').click();
    });
    expect(screen.getByTestId('input-amount')).toHaveValue('10');
  });

  it('filters assets when an asset filter is set', async () => {
    mockUseAppParams.mockReturnValue(baseAppParams({ assets: 'ETH', assetIn: 'ETH', assetOut: 'ETH' }));
    render(<SwapScreen />);
    await flushQuote();
    expect(screen.getByTestId('select-sourceAsset-ETH')).toBeInTheDocument();
    expect(screen.queryByTestId('select-sourceAsset-BTC')).not.toBeInTheDocument();
  });

  it('hands off to the integrator when the wallet can send but is not connected', async () => {
    mockCanSendTransaction.mockReturnValue(true);
    mockActiveWallet = undefined;
    render(<SwapScreen />);
    await flushQuote();
    await act(async () => {
      screen.getByRole('button', { name: 'Complete transaction in your wallet' }).click();
    });
    expect(mockHandOff).toHaveBeenCalledTimes(1);
    expect(mockHandOff).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'Swap', isComplete: false, swap: expect.anything() }),
    );
    // The swap screen always asks for a swap, so a wallet that pays no swap (passkey) is not offered.
    expect(mockCanSendTransaction).toHaveBeenCalled();
    expect(mockCanSendTransaction.mock.calls.every((call) => call.length === 1 && call[0] === 'swap')).toBe(true);
  });

  it('keeps the confirm button busy during a hand-off', async () => {
    mockCanSendTransaction.mockReturnValue(true);
    mockIsHandingOff = true;
    render(<SwapScreen />);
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
    render(<SwapScreen />);
    await flushQuote();
    await act(async () => {
      screen.getByRole('button', { name: 'Complete transaction in your wallet' }).click();
      await Promise.resolve();
    });
    expect(mockHandOff).not.toHaveBeenCalled();
  });

  it('ignores a form submit during a hand-off', async () => {
    mockCanSendTransaction.mockReturnValue(true);
    mockActiveWallet = undefined;
    mockIsHandingOff = true;
    render(<SwapScreen />);
    await flushQuote();
    await act(async () => {
      fireEvent.submit(screen.getByTestId('form-submit').closest('form') as HTMLFormElement);
      await Promise.resolve();
    });
    expect(mockHandOff).not.toHaveBeenCalled();
  });

  it('completes after a successful wallet send', async () => {
    mockCanSendTransaction.mockReturnValue(true);
    mockActiveWallet = 'mm';
    mockSendTransaction.mockResolvedValue('0xtx');
    render(<SwapScreen />);
    await flushQuote();
    await act(async () => {
      screen.getByRole('button', { name: 'Complete transaction in your wallet' }).click();
      await Promise.resolve();
    });
    expect(screen.getByTestId('swap-completion')).toBeInTheDocument();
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
    render(<SwapScreen />);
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
    expect(screen.getByTestId('swap-completion')).toBeInTheDocument();
    await act(async () => {
      screen.getByRole('button', { name: 'Close' }).click();
    });
    expect(mockCloseServices).toHaveBeenCalledTimes(1);
    expect(mockCloseServices).toHaveBeenCalledWith(
      { type: 'Swap', isComplete: true, swap: expect.objectContaining({ uid: 'uid-0.1', amount: 0.1 }) },
      true,
    );
  });

  it('swallows a wallet rejection (4001)', async () => {
    mockCanSendTransaction.mockReturnValue(true);
    mockActiveWallet = 'mm';
    mockSendTransaction.mockRejectedValue({ code: 4001 });
    render(<SwapScreen />);
    await flushQuote();
    await act(async () => {
      screen.getByRole('button', { name: 'Complete transaction in your wallet' }).click();
      await Promise.resolve();
    });
    expect(screen.queryByTestId('error-hint')).not.toBeInTheDocument();
    expect(screen.queryByTestId('swap-completion')).not.toBeInTheDocument();
  });

  it('shows a retryable error for other send failures', async () => {
    mockCanSendTransaction.mockReturnValue(true);
    mockActiveWallet = 'mm';
    mockSendTransaction.mockRejectedValue({ code: 500, message: 'nope' });
    render(<SwapScreen />);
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

  it('marks a manual transfer complete without sending', async () => {
    mockCanSendTransaction.mockReturnValue(false);
    render(<SwapScreen />);
    await flushQuote();
    await act(async () => {
      screen.getByRole('button', { name: 'Click here once you have issued the transaction' }).click();
      await Promise.resolve();
    });
    expect(screen.getByTestId('swap-completion')).toBeInTheDocument();
  });

  it('shows the private-asset hint', async () => {
    mockAssets = [usdtPrivate, btc];
    mockUseAppParams.mockReturnValue(baseAppParams({ assetIn: 'USDT' }));
    render(<SwapScreen />);
    await flushQuote();
    expect(screen.getByTestId('private-asset-hint')).toBeInTheDocument();
  });

  it('opens and cancels the address switch', async () => {
    mockHideTarget = false;
    mockUseAppParams.mockReturnValue(baseAppParams({ hideTargetSelection: false }));
    render(<SwapScreen />);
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
    mockHideTarget = false;
    mockUseAppParams.mockReturnValue(baseAppParams({ hideTargetSelection: false }));
    render(<SwapScreen />);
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

  // SEC-074: an embedding partner may hide the address selection, but never the address that receives the asset
  it('shows the receiving address read-only when the address selection is hidden', async () => {
    mockSession = { address: '0xabc0000000000000000000000000000000000def', blockchains: ['Ethereum', 'Bitcoin'] };
    mockUseAppParams.mockReturnValue(baseAppParams({ hideTargetSelection: 'true' }));
    render(<SwapScreen />);
    await flushQuote();
    expect(screen.queryByTestId('dropdown-address')).not.toBeInTheDocument();
    const receivingAddress = screen.getByTestId('receiving-address');
    expect(receivingAddress).toHaveTextContent('Receiving address');
    expect(receivingAddress).toHaveTextContent('0xabc0000000000000000000000000000000000def');
    expect(receivingAddress).toHaveTextContent('Ethereum');
  });

  it('shows no receiving address while no address of the customer is known', async () => {
    mockSession = undefined;
    mockUseAppParams.mockReturnValue(baseAppParams({ hideTargetSelection: 'true' }));
    render(<SwapScreen />);
    await flushQuote();
    expect(screen.queryByTestId('receiving-address')).not.toBeInTheDocument();
    expect(screen.queryByTestId('dropdown-address')).not.toBeInTheDocument();
  });

  it('does not complete from form submit after the spend amount changes before the new quote', async () => {
    mockCanSendTransaction.mockReturnValue(false);
    render(<SwapScreen />);
    await flushQuote();
    await act(async () => {
      fireEvent.change(screen.getByTestId('input-amount'), { target: { value: '0.2' } });
    });
    await act(async () => {
      fireEvent.submit(screen.getByTestId('form-submit').closest('form') as HTMLFormElement);
      await Promise.resolve();
    });
    expect(screen.queryByTestId('swap-completion')).not.toBeInTheDocument();
  });

  it('does not complete from form submit while the quote is not final', async () => {
    mockCanSendTransaction.mockReturnValue(false);
    mockReceiveFor.mockImplementation((req: any) => {
      if (req.exactPrice) return new Promise(() => undefined);
      return Promise.resolve(quoteFor(req));
    });
    render(<SwapScreen />);
    await flushQuote();
    await act(async () => {
      fireEvent.submit(screen.getByTestId('form-submit').closest('form') as HTMLFormElement);
      await Promise.resolve();
    });
    expect(screen.queryByTestId('swap-completion')).not.toBeInTheDocument();
  });

  it('completes a manual transfer from form submit', async () => {
    mockCanSendTransaction.mockReturnValue(false);
    render(<SwapScreen />);
    await flushQuote();
    await act(async () => {
      fireEvent.submit(screen.getByTestId('form-submit').closest('form') as HTMLFormElement);
      await Promise.resolve();
    });
    expect(screen.getByTestId('swap-completion')).toBeInTheDocument();
  });

  it('does not complete from form submit after spend is cleared', async () => {
    mockCanSendTransaction.mockReturnValue(false);
    render(<SwapScreen />);
    await flushQuote();
    await act(async () => {
      fireEvent.change(screen.getByTestId('input-amount'), { target: { value: '' } });
    });
    await act(async () => {
      fireEvent.submit(screen.getByTestId('form-submit').closest('form') as HTMLFormElement);
      await Promise.resolve();
    });
    expect(screen.queryByTestId('swap-completion')).not.toBeInTheDocument();
    expect(screen.getByTestId('input-amount')).toHaveValue('');
    expect(screen.getByTestId('field-error-amount')).toHaveTextContent('required');
  });

  it('does not complete from form submit after target is cleared', async () => {
    mockCanSendTransaction.mockReturnValue(false);
    render(<SwapScreen />);
    await flushQuote();
    await act(async () => {
      fireEvent.change(screen.getByTestId('input-targetAmount'), { target: { value: '' } });
    });
    await act(async () => {
      fireEvent.submit(screen.getByTestId('form-submit').closest('form') as HTMLFormElement);
      await Promise.resolve();
    });
    expect(screen.queryByTestId('swap-completion')).not.toBeInTheDocument();
    expect(screen.queryByTestId('field-error-targetAmount')).not.toBeInTheDocument();
  });

  it('does not complete from form submit on a private asset', async () => {
    mockCanSendTransaction.mockReturnValue(false);
    mockAssets = [usdtPrivate, btc];
    mockUseAppParams.mockReturnValue(baseAppParams({ assetIn: 'USDT' }));
    render(<SwapScreen />);
    await flushQuote();
    expect(screen.getByTestId('private-asset-hint')).toBeInTheDocument();
    await act(async () => {
      fireEvent.submit(screen.getByTestId('form-submit').closest('form') as HTMLFormElement);
      await Promise.resolve();
    });
    expect(screen.queryByTestId('swap-completion')).not.toBeInTheDocument();
  });

  it('completes from form submit on a private source when the private flag is set', async () => {
    mockCanSendTransaction.mockReturnValue(false);
    mockAssets = [usdtPrivate, btc];
    mockFlags = 'private';
    mockUseAppParams.mockReturnValue(baseAppParams({ assetIn: 'USDT', flags: 'private' }));
    render(<SwapScreen />);
    await flushQuote();
    expect(screen.getByTestId('payment-info')).toBeInTheDocument();
    expect(screen.queryByTestId('private-asset-hint')).not.toBeInTheDocument();
    await act(async () => {
      fireEvent.submit(screen.getByTestId('form-submit').closest('form') as HTMLFormElement);
      await Promise.resolve();
    });
    expect(screen.getByTestId('swap-completion')).toBeInTheDocument();
  });

  it('completes from the payment CTA on a private source when the private flag is set', async () => {
    mockCanSendTransaction.mockReturnValue(false);
    mockAssets = [usdtPrivate, btc];
    mockFlags = 'private';
    mockUseAppParams.mockReturnValue(baseAppParams({ assetIn: 'USDT', flags: 'private' }));
    render(<SwapScreen />);
    await flushQuote();
    expect(screen.getByTestId('payment-info')).toBeInTheDocument();
    await act(async () => {
      screen.getByRole('button', { name: 'Click here once you have issued the transaction' }).click();
      await Promise.resolve();
    });
    expect(screen.getByTestId('swap-completion')).toBeInTheDocument();
  });

  it('does not complete from form submit on a private target asset', async () => {
    mockCanSendTransaction.mockReturnValue(false);
    mockAssets = [eth, usdtPrivate];
    mockUseAppParams.mockReturnValue(baseAppParams({ assetOut: 'USDT' }));
    render(<SwapScreen />);
    await flushQuote();
    expect(screen.getByTestId('private-asset-hint')).toBeInTheDocument();
    await act(async () => {
      fireEvent.submit(screen.getByTestId('form-submit').closest('form') as HTMLFormElement);
      await Promise.resolve();
    });
    expect(screen.queryByTestId('swap-completion')).not.toBeInTheDocument();
  });

  it('does not complete from form submit when KYC blocks payment', async () => {
    mockCanSendTransaction.mockReturnValue(false);
    mockReceiveFor.mockImplementation((req: any) => Promise.resolve({ ...quoteFor(req), error: 'KycRequired' }));
    render(<SwapScreen />);
    await flushQuote();
    expect(screen.getByTestId('quote-error')).toBeInTheDocument();
    await act(async () => {
      fireEvent.submit(screen.getByTestId('form-submit').closest('form') as HTMLFormElement);
      await Promise.resolve();
    });
    expect(screen.queryByTestId('swap-completion')).not.toBeInTheDocument();
  });

  it('does not complete from form submit when a quote error is showing', async () => {
    mockCanSendTransaction.mockReturnValue(false);
    mockReceiveFor.mockRejectedValue({ statusCode: 500, message: 'boom' });
    render(<SwapScreen />);
    await flushQuote();
    expect(screen.getByTestId('error-hint')).toHaveTextContent('boom');
    await act(async () => {
      fireEvent.submit(screen.getByTestId('form-submit').closest('form') as HTMLFormElement);
      await Promise.resolve();
    });
    expect(screen.queryByTestId('swap-completion')).not.toBeInTheDocument();
  });

  it('does not start a second send while form submit is already processing', async () => {
    mockCanSendTransaction.mockReturnValue(true);
    mockActiveWallet = 'mm';
    mockSendTransaction.mockImplementation(() => new Promise(() => undefined));
    render(<SwapScreen />);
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

  it('uses the exact You get heading when rate is 1', async () => {
    mockReceiveFor.mockImplementation((req: any) => Promise.resolve({ ...quoteFor(req), rate: 1, exchangeRate: 1 }));
    render(<SwapScreen />);
    await flushQuote();
    expect(screen.getByText('You get')).toBeInTheDocument();
  });

  it('switches blockchain when another chain address is chosen', async () => {
    mockHideTarget = false;
    mockUseAppParams.mockReturnValue(baseAppParams({ hideTargetSelection: false, assetOut: undefined }));
    render(<SwapScreen />);
    await flushQuote();
    await act(async () => {
      screen.getByTestId('select-address-1').click();
    });
    expect(mockSetParams).toHaveBeenCalled();
    expect(mockSwitchBlockchain).toHaveBeenCalled();
  });

  it('keeps the typed spend amount when only the receive address changes on the same chain', async () => {
    mockHideTarget = false;
    mockUserAddresses = [{ address: '0xdef', blockchains: ['Ethereum'] }];
    mockUseAppParams.mockReturnValue(baseAppParams({ hideTargetSelection: false }));
    render(<SwapScreen />);
    await flushQuote();
    expect(screen.getByTestId('input-amount')).toHaveValue('0.1');
    await act(async () => {
      screen.getByTestId('select-address-1').click();
    });
    await flushQuote();
    expect(screen.getByTestId('input-amount')).toHaveValue('0.1');
    expect(screen.getByTestId('payment-info')).toBeInTheDocument();
    expect(mockReceiveFor.mock.calls.some((call: any) => call[0]?.receiverAddress === '0xdef')).toBe(true);
  });

  it('does not retry a quote after the spend amount becomes invalid', async () => {
    mockReceiveFor
      .mockRejectedValueOnce({ statusCode: 500, message: 'boom' })
      .mockImplementation((req: any) => Promise.resolve(quoteFor(req)));
    render(<SwapScreen />);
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
    render(<SwapScreen />);
    await flushQuote();
    expect(screen.getByTestId('error-hint')).toHaveTextContent('boom');
    await act(async () => {
      screen.getByRole('button', { name: 'Retry' }).click();
    });
    await flushQuote();
    expect(screen.getByTestId('payment-info')).toBeInTheDocument();
  });

  it('quotes from the target side after spend is cleared and the target asset changes', async () => {
    render(<SwapScreen />);
    await flushQuote();
    await act(async () => {
      fireEvent.change(screen.getByTestId('input-amount'), { target: { value: '' } });
    });
    await flushQuote();
    await act(async () => {
      fireEvent.change(screen.getByTestId('input-targetAmount'), { target: { value: '0.01' } });
    });
    await act(async () => {
      screen.getByTestId('select-targetAsset-BTC').click();
    });
    await flushQuote();
    expect(mockReceiveFor.mock.calls.some((call: any) => String(call[0].targetAmount) === '0.01')).toBe(true);
  });

  it('aligns the blockchain with assetOut when an address exists for that chain', async () => {
    mockUserAddresses = [{ address: '0xbtc', blockchains: ['Bitcoin'] }];
    mockUseAppParams.mockReturnValue(baseAppParams({ assetOut: 'Bitcoin/BTC', blockchain: 'Ethereum' }));
    render(<SwapScreen />);
    await flushQuote();
    expect(mockSetParams).toHaveBeenCalledWith({ blockchain: 'Bitcoin' });
    expect(mockSwitchBlockchain).toHaveBeenCalledWith('Bitcoin');
  });

  it('shows the address dropdown when blockchain is unset and assetOut is set', async () => {
    mockHideTarget = false;
    mockUseAppParams.mockReturnValue(
      baseAppParams({ blockchain: undefined, assetOut: 'Bitcoin/BTC', hideTargetSelection: false }),
    );
    render(<SwapScreen />);
    await flushQuote();
    expect(screen.getByTestId('dropdown-address')).toBeInTheDocument();
  });

  it('falls back to the wallet blockchain when assetIn does not match', async () => {
    mockUseAppParams.mockReturnValue(baseAppParams({ assetIn: 'NOPE' }));
    render(<SwapScreen />);
    await flushQuote();
    expect(screen.getByTestId('select-sourceAsset-ETH')).toBeInTheDocument();
  });

  it('quotes from get data when spend was never set', async () => {
    mockUseAppParams.mockReturnValue(baseAppParams({ assetIn: 'NOPE' }));
    render(<SwapScreen />);
    await flushQuote();
    await act(async () => {
      fireEvent.change(screen.getByTestId('input-targetAmount'), { target: { value: '0.01' } });
    });
    await flushQuote();
    expect(mockReceiveFor.mock.calls.some((call: any) => String(call[0].targetAmount) === '0.01')).toBe(true);
  });

  it('quotes from a new spend amount after the target field was cleared', async () => {
    render(<SwapScreen />);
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

  it('keeps leftover target and does not quote after spend is cleared and the source asset changes', async () => {
    render(<SwapScreen />);
    await flushQuote();
    const targetBefore = (screen.getByTestId('input-targetAmount') as HTMLInputElement).value;
    expect(targetBefore).not.toBe('');
    await act(async () => {
      fireEvent.change(screen.getByTestId('input-amount'), { target: { value: '' } });
    });
    await flushQuote();
    const callsBefore = mockReceiveFor.mock.calls.length;
    await act(async () => {
      screen.getByTestId('select-sourceAsset-BTC').click();
    });
    await flushQuote();
    expect(screen.getByTestId('input-amount')).toHaveValue('');
    expect(screen.getByTestId('input-targetAmount')).toHaveValue(targetBefore);
    expect(mockReceiveFor.mock.calls.slice(callsBefore)).toEqual([]);
  });

  it('skips the exact-price request when the first quote is empty', async () => {
    mockReceiveFor.mockResolvedValueOnce(undefined);
    render(<SwapScreen />);
    await flushQuote();
    expect(mockReceiveFor.mock.calls.some((call: any) => call[0]?.exactPrice)).toBe(false);
  });

  it('renders empty balances in the asset dropdown', async () => {
    mockGetBalances.mockResolvedValue([]);
    render(<SwapScreen />);
    await flushQuote();
    expect(screen.getByTestId('select-sourceAsset-ETH')).toBeInTheDocument();
  });

  it('quotes spend from leftover get data after a typed target and a source-asset change', async () => {
    mockReceiveFor.mockImplementation((req: any) => {
      if (req.exactPrice) return Promise.resolve(undefined);
      return Promise.resolve(quoteFor(req));
    });
    render(<SwapScreen />);
    await flushQuote();
    await act(async () => {
      fireEvent.change(screen.getByTestId('input-amount'), { target: { value: '' } });
    });
    await flushQuote();
    await act(async () => {
      fireEvent.change(screen.getByTestId('input-targetAmount'), { target: { value: '0.01' } });
    });
    await flushQuote();
    expect(screen.getByTestId('input-amount')).toHaveValue('');
    await act(async () => {
      screen.getByTestId('select-sourceAsset-BTC').click();
    });
    await flushQuote();
    expect(screen.getByTestId('input-amount')).toHaveValue('');
    expect(mockReceiveFor.mock.calls.some((call: any) => String(call[0].targetAmount) === '0.01')).toBe(true);
  });

  it('groups multiple source assets on the same chain when loading balances', async () => {
    const usdc = {
      id: 4,
      name: 'USDC',
      uniqueName: 'Ethereum/USDC',
      category: 'Public',
      blockchain: 'Ethereum',
      description: 'USD Coin',
    };
    mockAssets = [eth, usdc, btc];
    mockGetBalances.mockResolvedValue([
      { asset: eth, amount: 10 },
      { asset: usdc, amount: 20 },
      { asset: btc, amount: 1 },
    ]);
    render(<SwapScreen />);
    await flushQuote();
    expect(screen.getByTestId('select-sourceAsset-ETH')).toBeInTheDocument();
    expect(screen.getByTestId('select-sourceAsset-USDC')).toBeInTheDocument();
  });

  it('does not restore amountIn after the user clears spend and the source asset changes', async () => {
    mockUseAppParams.mockReturnValue(baseAppParams({ amountIn: '0.2' }));
    render(<SwapScreen />);
    await flushQuote();
    expect(screen.getByTestId('input-amount')).toHaveValue('0.2');
    await act(async () => {
      fireEvent.change(screen.getByTestId('input-amount'), { target: { value: '' } });
    });
    await flushQuote();
    await act(async () => {
      screen.getByTestId('select-sourceAsset-BTC').click();
    });
    await flushQuote();
    expect(screen.getByTestId('input-amount')).toHaveValue('');
  });

  it('does not quote a zero spend amount', async () => {
    render(<SwapScreen />);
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

  it('shows the private-asset hint for a private target asset', async () => {
    mockAssets = [eth, usdtPrivate];
    mockUseAppParams.mockReturnValue(baseAppParams({ assetOut: 'USDT' }));
    render(<SwapScreen />);
    await flushQuote();
    expect(screen.getByTestId('private-asset-hint')).toBeInTheDocument();
  });

  it('shows payment details when the private flag is set', async () => {
    mockAssets = [usdtPrivate];
    mockFlags = 'private';
    mockUseAppParams.mockReturnValue(baseAppParams({ assetIn: 'USDT', flags: 'private' }));
    render(<SwapScreen />);
    await flushQuote();
    expect(screen.getByTestId('payment-info')).toBeInTheDocument();
  });

  it('renders the form when the assetOut chain is missing', async () => {
    mockHideTarget = false;
    mockUseAppParams.mockReturnValue(
      baseAppParams({
        blockchain: undefined,
        assetOut: 'Monero/XMR',
        hideTargetSelection: false,
      }),
    );
    render(<SwapScreen />);
    await flushQuote();
    expect(screen.getByTestId('form-submit')).toBeInTheDocument();
  });

  it.each([
    'LimitExceeded',
    'KycDataRequired',
    'KycRequiredInstant',
    'BankTransactionMissing',
    'BankTransactionOrVideoMissing',
    'VideoIdentRequired',
    'NationalityNotAllowed',
    'IbanCurrencyMismatch',
    'PaymentMethodNotAllowed',
    'TradingNotAllowed',
    'RecommendationRequired',
    'EmailRequired',
  ])('routes %s through QuoteErrorHint', async (error) => {
    mockReceiveFor.mockImplementation((req: any) => Promise.resolve({ ...quoteFor(req), error }));
    render(<SwapScreen />);
    await flushQuote();
    expect(screen.getByTestId('quote-error')).toHaveTextContent(error);
  });

  describe('the quote error TaxResidenceRequired (sent only while the API switch kycTaxResidence is on)', () => {
    it.each([
      ['TaxResidenceRequired', 1],
      [undefined, 0],
    ])('routes it through QuoteErrorHint only when the API sends it (%s)', async (error, hints) => {
      mockReceiveFor.mockImplementation((req: any) => Promise.resolve({ ...quoteFor(req), error }));
      render(<SwapScreen />);
      await flushQuote();
      expect(screen.queryAllByTestId('quote-error')).toHaveLength(hints);
    });
  });

  it('renders the form when the session is missing', async () => {
    mockSession = undefined;
    render(<SwapScreen />);
    await flushQuote();
    expect(screen.getByTestId('form-submit')).toBeInTheDocument();
  });

  it('renders when the wallet chain is unset and assetIn does not match', async () => {
    mockWalletBlockchain = undefined;
    mockUseAppParams.mockReturnValue(baseAppParams({ assetIn: 'NOPE' }));
    render(<SwapScreen />);
    await flushQuote();
    expect(screen.getByTestId('form-submit')).toBeInTheDocument();
  });

  it('keeps the blockchain when it already matches assetOut', async () => {
    mockUserAddresses = [{ address: '0xbtc', blockchains: ['Bitcoin'] }];
    mockUseAppParams.mockReturnValue(baseAppParams({ assetOut: 'Bitcoin/BTC', blockchain: 'Bitcoin' }));
    render(<SwapScreen />);
    await flushQuote();
    expect(mockSetParams).not.toHaveBeenCalledWith({ blockchain: 'Bitcoin' });
  });

  it('drops a quote error that rejects after unmount', async () => {
    let rejectQuote: (err: unknown) => void = () => undefined;
    mockReceiveFor.mockImplementation(
      () =>
        new Promise((_resolve, reject) => {
          rejectQuote = reject;
        }),
    );
    const { unmount } = render(<SwapScreen />);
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
    const { unmount } = render(<SwapScreen />);
    await act(async () => {
      jest.advanceTimersByTime(500);
    });
    unmount();
    await act(async () => {
      resolveQuote({
        id: 10,
        amount: 0.1,
        estimatedAmount: 0.01,
        sourceAsset: eth,
        targetAsset: btc,
        minVolume: 0.001,
        maxVolume: 100,
        isValid: true,
        exchangeRate: 1,
        rate: 1,
        feesTarget: {},
        priceSteps: [],
      });
      await Promise.resolve();
    });
    expect(screen.queryByTestId('payment-info')).not.toBeInTheDocument();
    expect(screen.queryByTestId('error-hint')).not.toBeInTheDocument();
  });
});
