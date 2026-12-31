import { act, renderHook } from '@testing-library/react';

const mockReceiveFor = jest.fn();
const mockConfirmFor = jest.fn();
const mockReceiveEstimate = jest.fn();
const mockGetAssets = jest.fn();
const mockGetCurrencies = jest.fn();
const mockFetchAssets = jest.fn();
let mockBuyCurrencies: unknown[] | undefined;
let mockFiatCurrencies: unknown[] | null;
let mockAssetsLoading = false;
let mockAssetMap = new Map<string, unknown>([['x', {}]]);
let mockUser: { accountId: number; kyc: { level: number }; capabilities?: unknown } | undefined;
let mockUserLoading = false;
let mockWalletInitialized = true;
let mockSelection: {
  requestedPersonalIban?: string;
  personalIban?: string;
  customerIdentity?: number;
  hasAuthenticatedCustomer: boolean;
};
let mockRows: {
  activePersonalIbans: unknown[] | undefined;
  personalIbanRowsSettled: boolean;
  userLoadTimedOut: boolean;
};
let mockPrefCurrency: { name: string } | undefined;
// The user of the current session (session-user.context.tsx), the one the capabilities come from: 'mirror' hands out
// mockUser, as for a session whose user is loaded.
let mockSessionUser: unknown = 'mirror';
// The identity of the running session (session-user.context.tsx): the wait for its user is bound to it.
let mockSessionKey: string | undefined = 's7';

jest.mock('@dfx.swiss/react', () => ({
  ...jest.requireActual('../test-utils/personal-iban-sdk-mock').personalIbanSdkMock,
  AssetCategory: { PUBLIC: 'Public', PRIVATE: 'Private' },
  Blockchain: { BITCOIN: 'Bitcoin', ETHEREUM: 'Ethereum' },
  FiatPaymentMethod: { BANK: 'Bank' },
  PersonalIbanProvider: { FRICK: 'Frick', YAPEAL: 'Yapeal' },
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
    TAX_RESIDENCE_REQUIRED: 'TaxResidenceRequired',
    EMAIL_REQUIRED: 'EmailRequired',
  },
  VirtualIbanStatus: { ACTIVE: 'Active' },
  useApi: () => ({ call: jest.fn() }),
  useAssetContext: () => ({ assets: mockAssetMap, assetsLoading: mockAssetsLoading, getAssets: mockGetAssets }),
  useAsset: () => ({ getAssets: mockFetchAssets }),
  useBuy: () => ({ currencies: mockBuyCurrencies, receiveFor: mockReceiveFor, confirmFor: mockConfirmFor }),
  useFiat: () => ({
    getCurrency: (list: { name: string }[], name?: string) => list.find((item) => item.name === name),
    getDefaultCurrency: (list: { name: string }[]) => list[0],
    getCurrencies: mockGetCurrencies,
  }),
  useFiatContext: () => ({ currencies: mockFiatCurrencies }),
  useUserContext: () => ({ user: mockUser, isUserLoading: mockUserLoading }),
}));

jest.mock('../contexts/settings.context', () => ({ useSettingsContext: () => ({ currency: mockPrefCurrency }) }));
jest.mock('../contexts/session-user.context', () => ({
  useSessionUser: () => {
    const user = mockSessionUser === 'mirror' ? mockUser : mockSessionUser;
    return { user, isSettled: user !== undefined, session: mockSessionKey };
  },
}));
jest.mock('../contexts/wallet.context', () => ({
  useWalletContext: () => ({ isInitialized: mockWalletInitialized }),
}));
jest.mock('../hooks/buy-estimate.hook', () => ({
  ...jest.requireActual('../hooks/buy-estimate.hook'),
  useBuyEstimate: () => ({ receiveEstimate: mockReceiveEstimate }),
}));
jest.mock('../hooks/personal-iban.hook', () => ({ usePersonalIbanSelection: () => mockSelection }));
jest.mock('../hooks/personal-iban-rows.hook', () => ({ usePersonalIbanRows: () => mockRows }));

import { FeatureFlags } from '../config/feature-flags';
import {
  CATALOG_TIMEOUT_MS,
  CONFIRM_TIMEOUT_MS,
  classifyBuy,
  DEFAULT_BUY_AMOUNT,
  INVALID_OFFER,
  parseBuyAmount,
  QUOTE_DEBOUNCE_MS,
  QUOTE_TIMED_OUT,
  QUOTE_TIMEOUT_MS,
  SESSION_USER_TIMEOUT_MS,
  useWalletBuyQuote,
} from '../components/home/wallet-buy/wallet-buy-quote.hook';
import { EvmLoginError } from '../components/home/wallet-trade-kit/evm-orders.hook';
import { EVM_CONFIRM_FAILED } from '../components/home/wallet-trade-kit/evm-trade';

// As GET /v1/fiat answers them: CHF and EUR offer a personal IBAN (personalIbanAvailable), USD does not.
const CHF = { name: 'CHF', sellable: true, personalIbanAvailable: true };
const EUR = { name: 'EUR', sellable: true, personalIbanAvailable: true };
const USD = { name: 'USD', sellable: false, personalIbanAvailable: false };
const BTC = { name: 'BTC', uniqueName: 'BitcoinRegtest/BTC', category: 'Public' };
const PRIVATE = { name: 'P', uniqueName: 'BitcoinRegtest/P', category: 'Private' };
const ETH = { name: 'ETH', uniqueName: 'BitcoinRegtest/ETH', category: 'Public' };

const YAPEAL_ROW = { bank: 'Yapeal', currency: 'CHF', active: true, acceptsPayments: true };

function quoteOf(overrides: Record<string, unknown> = {}) {
  return { id: 1, amount: 100, currency: CHF, asset: BTC, estimatedAmount: 0.001, isValid: true, ...overrides };
}

function apiError(message?: string, statusCode?: number) {
  return { message, statusCode };
}

// The DFX API's 409 for a quote confirmed already, with its typed code (confirmBuy of DFXswiss/backend).
function alreadyConfirmed() {
  return {
    ...apiError('Transaction request is already confirmed', 409),
    code: 'TRANSACTION_REQUEST_ALREADY_CONFIRMED',
  };
}

// The capabilities of GET /v2/user the buy reads (customer-kyc-access.ts of DFXswiss/backend).
function capabilities(canRequestPersonalIban: boolean) {
  return { canRequestPersonalIban, screeningNoticeRequired: false };
}

// A link whose selector names Bank Frick, for an account whose API capability for it is `allowed`.
function frickLink(allowed: boolean) {
  mockUser = { accountId: 7, kyc: { level: 50 }, capabilities: capabilities(allowed) };
  mockSelection = {
    requestedPersonalIban: 'Frick',
    personalIban: 'Frick',
    customerIdentity: 7,
    hasAuthenticatedCustomer: true,
  };
}

// Whether none of these quote requests asks for a personal IBAN.
function withoutProvider(calls: unknown[][]): boolean {
  return (
    calls.length > 0 && calls.every(([data]) => !Object.prototype.hasOwnProperty.call(data, 'personalIbanProvider'))
  );
}

// Settles the debounce and every pending answer.
async function settle(): Promise<void> {
  await act(async () => {
    jest.advanceTimersByTime(QUOTE_DEBOUNCE_MS);
  });
  await act(async () => {
    for (let i = 0; i < 10; i++) await Promise.resolve();
  });
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

beforeEach(() => {
  jest.useFakeTimers();
  jest.clearAllMocks();
  mockReceiveFor.mockReset();
  mockConfirmFor.mockReset();
  mockBuyCurrencies = [CHF, EUR, USD];
  mockFiatCurrencies = [CHF, EUR];
  mockAssetsLoading = false;
  mockAssetMap = new Map([['x', {}]]);
  mockGetAssets.mockReturnValue([BTC, PRIVATE, ETH]);
  mockGetCurrencies.mockResolvedValue([CHF, EUR, USD, { name: 'GBP', buyable: false, sellable: false }]);
  mockFetchAssets.mockResolvedValue([]);
  mockUser = { accountId: 7, kyc: { level: 30 }, capabilities: capabilities(false) };
  mockUserLoading = false;
  mockWalletInitialized = true;
  mockSelection = { customerIdentity: 7, hasAuthenticatedCustomer: false };
  mockRows = { activePersonalIbans: [], personalIbanRowsSettled: true, userLoadTimedOut: false };
  mockPrefCurrency = undefined;
  mockSessionUser = 'mirror';
  mockSessionKey = 's7';
  FeatureFlags.buyPriceEstimate = true;
  mockReceiveEstimate.mockResolvedValue({ estimatedAmount: 0.5 });
  mockReceiveFor.mockImplementation((data: { exactPrice?: boolean; amount: number }) =>
    Promise.resolve(quoteOf({ amount: data.amount, exactPrice: data.exactPrice === true })),
  );
});

afterEach(() => {
  jest.useRealTimers();
});

describe('parseBuyAmount', () => {
  it.each([
    ['', { kind: 'empty' }],
    ['  ', { kind: 'empty' }],
    ['100', { kind: 'amount', value: 100, text: '100' }],
    ['12.5', { kind: 'amount', value: 12.5, text: '12.5' }],
    ['12,50', { kind: 'amount', value: 12.5, text: '12.50' }],
    [' 7 ', { kind: 'amount', value: 7, text: '7' }],
    ['0', { kind: 'amount', value: 0, text: '0' }],
  ])('reads %p', (typed, parsed) => {
    expect(parseBuyAmount(typed)).toEqual(parsed);
  });

  // Each of these would have been read as another amount before: a sign dropped, a thousands separator taken as the
  // decimal point, a third decimal rounded.
  // The limit of a buy is the API's: an amount over it is a valid amount. Leading zeros count for nothing. Beyond 13
  // digits before the separator (15 significant digits with two decimals) a number is no longer exactly the amount
  // typed (9007199254740993 reads as ...992), and a very long one becomes Infinity, which goes out as null: refused,
  // never changed.
  it('takes 13 digits before the separator without leading zeros and refuses more', () => {
    expect(parseBuyAmount('1000000000')).toEqual({ kind: 'amount', value: 1000000000, text: '1000000000' });
    expect(parseBuyAmount('0000000100.00')).toEqual({ kind: 'amount', value: 100, text: '100.00' });
    expect(parseBuyAmount('00')).toEqual({ kind: 'amount', value: 0, text: '0' });
    expect(parseBuyAmount('9999999999999.99')).toEqual({
      kind: 'amount',
      value: 9999999999999.99,
      text: '9999999999999.99',
    });
    expect(parseBuyAmount('000' + '9'.repeat(13))).toEqual({
      kind: 'amount',
      value: 9999999999999,
      text: '9999999999999',
    });
    expect(parseBuyAmount('1' + '0'.repeat(13))).toEqual({ kind: 'invalid' });
    expect(parseBuyAmount('9007199254740993')).toEqual({ kind: 'invalid' });
    expect(parseBuyAmount('9'.repeat(400))).toEqual({ kind: 'invalid' });
  });

  // An amount over the API's limit goes to the API, whose answer shows (here its maximum).
  it('asks the API for an amount of ten digits and shows its limit', async () => {
    const { result } = renderHook(() => useWalletBuyQuote('Bitcoin' as never));
    await settle();
    mockReceiveFor.mockImplementation(() => Promise.resolve(quoteOf({ error: 'AmountTooHigh', maxVolume: 100000 })));
    act(() => result.current.setAmount('1000000000'));
    await settle();
    expect(mockReceiveFor).toHaveBeenLastCalledWith(expect.objectContaining({ amount: 1000000000 }));
    expect(result.current.state).toMatchObject({ kind: 'amount', error: 'AmountTooHigh' });
  });

  it.each(['-50', '+50', '1,000.50', '1.000,50', "1'000", '1 000', '12.345', '1e3', '12.', '.5', 'abc', '0x10'])(
    'refuses %p',
    (typed) => {
      expect(parseBuyAmount(typed)).toEqual({ kind: 'invalid' });
    },
  );
});

describe('classifyBuy', () => {
  it.each([
    [{ isValid: true }, { kind: 'offer' }],
    // Only isValid exactly true is an offer: a missing flag or another value is none.
    [{}, { kind: 'invalid' }],
    [{ isValid: 'true' }, { kind: 'invalid' }],
    [{ isValid: 1 }, { kind: 'invalid' }],
    [{ error: 'AmountTooLow' }, { kind: 'amount', error: 'AmountTooLow' }],
    [{ error: 'AmountTooHigh' }, { kind: 'amount', error: 'AmountTooHigh' }],
    [{ error: 'KycRequired' }, { kind: 'kyc', error: 'KycRequired' }],
    // the API sends TaxResidenceRequired only while its switch kycTaxResidence is on
    [{ error: 'TaxResidenceRequired' }, { kind: 'kyc', error: 'TaxResidenceRequired' }],
    [{ error: 'SomethingNew' }, { kind: 'invalid' }],
    [{ isValid: false }, { kind: 'invalid' }],
    [{ provisionalApproval: true, isValid: false, error: 'KycRequired' }, { kind: 'offer' }],
  ])('reads %p', (answer, read) => {
    expect(classifyBuy(answer as never)).toEqual(read);
  });
});

describe('useWalletBuyQuote with the EVM side of the wallet', () => {
  const COIN = { id: 1, name: 'BTC', uniqueName: 'Bitcoin/BTC', category: 'Public', blockchain: 'Bitcoin' };
  const USDC = { id: 2, name: 'USDC', uniqueName: 'Ethereum/USDC', category: 'Public', blockchain: 'Ethereum' };
  const HIDDEN = { ...USDC, id: 3, uniqueName: 'Ethereum/P', category: 'Private' };
  const receiveBuy = jest.fn();
  const confirmBuy = jest.fn();
  const evm = { networks: ['Ethereum'], receiveBuy, confirmBuy } as never;
  const off = { networks: [], receiveBuy, confirmBuy } as never;
  const show = (side = evm) => renderHook(() => useWalletBuyQuote('Bitcoin' as never, side));

  beforeEach(() => {
    receiveBuy.mockReset();
    confirmBuy.mockReset();
    mockGetAssets.mockImplementation((chains: string[]) => (chains[0] === 'Bitcoin' ? [COIN] : [USDC, HIDDEN]));
    receiveBuy.mockImplementation((data: { exactPrice?: boolean; amount: number }) =>
      Promise.resolve(quoteOf({ asset: USDC, amount: data.amount, exactPrice: data.exactPrice === true })),
    );
  });

  it('offers Bitcoin first and then the assets of the networks, and quotes each on its own way', async () => {
    const { result } = show();
    expect(result.current.assets).toEqual([COIN, USDC]);
    expect(result.current.asset).toBe(COIN);
    await settle();
    expect(mockReceiveFor).toHaveBeenCalledTimes(2);
    expect(receiveBuy).not.toHaveBeenCalled();

    act(() => result.current.setAsset('Ethereum/USDC'));
    await settle();
    expect(mockReceiveFor).toHaveBeenCalledTimes(2);
    expect(receiveBuy).toHaveBeenCalledWith(expect.objectContaining({ asset: USDC }));
    expect(result.current.state).toMatchObject({ kind: 'quote', final: true, buy: { asset: USDC } });

    confirmBuy.mockResolvedValue(undefined);
    await act(async () => {
      await expect(result.current.confirm(quoteOf({ asset: USDC }) as never)).resolves.toBe('confirmed');
    });
    expect(confirmBuy).toHaveBeenCalledWith(1);
    expect(mockConfirmFor).not.toHaveBeenCalled();
  });

  it('is the purchase of Bitcoin alone while the wallet names no EVM network', () => {
    const { result } = show(off);
    expect(result.current.assets).toEqual([COIN]);
    expect(mockGetAssets.mock.calls.every(([chains]) => chains.length === 1 && chains[0] === 'Bitcoin')).toBe(true);
  });

  it('takes no answer for another asset or network as an offer', async () => {
    const { result } = show();
    act(() => result.current.setAsset('Ethereum/USDC'));
    for (const asset of [COIN, { ...USDC, blockchain: 'Base' }]) {
      receiveBuy.mockResolvedValue(quoteOf({ asset, exactPrice: true }));
      act(() => result.current.retry());
      await settle();
      expect(result.current.state).toEqual({ kind: 'error', message: INVALID_OFFER, unreachable: false });
    }
  });

  it.each([
    'taken',
    'denied',
    'session',
    'merged',
    'busy',
    'signature',
    'country',
    'blocked',
    'failed',
    'refused',
  ] as const)(
    'says when the EVM address could not be used (%s)',
    async (fault) => {
      receiveBuy.mockRejectedValue(new EvmLoginError(fault));
      const { result } = show();
      act(() => result.current.setAsset('Ethereum/USDC'));
      await settle();
      expect(result.current.state).toEqual({ kind: 'evmLogin', fault });
    },
  );

  it('calls a confirmation whose sign-in failed not carried out, never unknown', async () => {
    const { result } = show();
    await settle();
    confirmBuy.mockRejectedValue(new EvmLoginError('failed'));
    await act(async () => {
      await expect(result.current.confirm(quoteOf({ asset: USDC }) as never)).resolves.toBe('failed');
    });
    expect(result.current.confirmError).toBe(EVM_CONFIRM_FAILED);
  });

  it('asks for the lists of all its networks again', async () => {
    mockAssetsLoading = true;
    mockFetchAssets.mockResolvedValue([
      { ...USDC, buyable: true },
      { ...COIN, buyable: true },
      { ...HIDDEN, buyable: true },
    ]);
    const { result } = show();
    await act(async () => result.current.retryCatalog());
    expect(mockFetchAssets).toHaveBeenCalledWith(['Bitcoin', 'Ethereum']);
    expect(result.current.assets.map((item) => item.uniqueName)).toEqual(['Bitcoin/BTC', 'Ethereum/USDC']);
    await settle();
  });
});

describe('useWalletBuyQuote', () => {
  it('offers the public buyable assets of the chain and the sellable currencies, the settings currency first', async () => {
    mockPrefCurrency = { name: 'EUR' };
    const { result } = renderHook(() => useWalletBuyQuote('BitcoinRegtest' as never));
    expect(mockGetAssets).toHaveBeenCalledWith(['BitcoinRegtest'], { buyable: true, comingSoon: false });
    expect(result.current.catalog).toBe('ready');
    expect(result.current.assets).toEqual([BTC, ETH]);
    expect(result.current.currencies).toEqual([CHF, EUR]);
    expect(result.current.currency).toBe(EUR);
    expect(result.current.asset).toBe(BTC);
    expect(result.current.amount).toBe(DEFAULT_BUY_AMOUNT);
    expect(result.current.state).toEqual({ kind: 'loading' });

    act(() => result.current.setCurrency('CHF'));
    act(() => result.current.setAsset('BitcoinRegtest/ETH'));
    expect(result.current.currency).toBe(CHF);
    expect(result.current.asset).toBe(ETH);
    await settle();
  });

  it('loads the catalog, says when it did not come, and loads the currencies again on retry', async () => {
    mockAssetsLoading = true;
    mockBuyCurrencies = undefined;
    mockFiatCurrencies = null;
    mockGetAssets.mockReturnValue([]);
    const { result, rerender } = renderHook(() => useWalletBuyQuote('Bitcoin' as never));
    expect(result.current.catalog).toBe('loading');
    expect(result.current.currencies).toEqual([]);
    expect(result.current.currency).toBeUndefined();
    expect(result.current.state).toEqual({ kind: 'idle' });

    // Never an endless spinner: after the timeout the page says it could not load.
    await act(async () => {
      jest.advanceTimersByTime(CATALOG_TIMEOUT_MS);
    });
    expect(result.current.catalog).toBe('failed');

    // A retry asks for both lists again; a refusal fails again.
    mockGetCurrencies.mockRejectedValueOnce(new Error('down'));
    mockFetchAssets.mockRejectedValueOnce(new Error('down'));
    await act(async () => result.current.retryCatalog());
    expect(mockGetCurrencies).toHaveBeenCalledTimes(1);
    expect(mockFetchAssets).toHaveBeenCalledWith(['Bitcoin']);
    expect(result.current.catalog).toBe('failed');

    mockFetchAssets.mockReturnValueOnce(new Promise(() => undefined));
    await act(async () => result.current.retryCatalog());
    expect(result.current.catalog).toBe('loading');
    mockAssetsLoading = false;
    mockGetAssets.mockReturnValue([BTC]);
    rerender();
    expect(result.current.catalog).toBe('ready');
    expect(result.current.currencies).toEqual([CHF, EUR]);
  });

  // The personal IBAN currencies of the list Try again fetched itself count as those of the app's list.
  it('reads the personal IBAN currencies of the list a retry fetched', async () => {
    mockBuyCurrencies = undefined;
    mockFiatCurrencies = null;
    const { result } = renderHook(() => useWalletBuyQuote('Bitcoin' as never));
    await act(async () => {
      jest.advanceTimersByTime(CATALOG_TIMEOUT_MS);
    });
    expect(result.current.personalIbanCurrencies).toBeUndefined();
    await act(async () => result.current.retryCatalog());
    expect(result.current.catalog).toBe('ready');
    expect(result.current.personalIbanCurrencies).toEqual(['CHF', 'EUR']);
    await settle();
  });

  // Each retry has its number: an older one that answers after a newer one started changes nothing, neither by its
  // refusal nor by its lists; the newer one wins.
  it('lets the newer retry of the catalog win over an older one that answers later', async () => {
    mockBuyCurrencies = undefined;
    mockAssetMap = new Map();
    mockGetAssets.mockReturnValue([]);
    const { result } = renderHook(() => useWalletBuyQuote('Bitcoin' as never));
    await act(async () => {
      jest.advanceTimersByTime(CATALOG_TIMEOUT_MS);
    });
    expect(result.current.catalog).toBe('failed');

    const olderCurrencies = deferred<unknown[]>();
    const olderAssets = deferred<unknown[]>();
    const newerCurrencies = deferred<unknown[]>();
    const newerAssets = deferred<unknown[]>();
    mockGetCurrencies.mockReturnValueOnce(olderCurrencies.promise).mockReturnValueOnce(newerCurrencies.promise);
    mockFetchAssets.mockReturnValueOnce(olderAssets.promise).mockReturnValueOnce(newerAssets.promise);
    await act(async () => result.current.retryCatalog());
    await act(async () => result.current.retryCatalog());
    expect(result.current.catalog).toBe('loading');

    // The older try is refused and then answers its lists: the newer one still loads, and nothing of the older shows.
    await act(async () => olderCurrencies.reject(new Error('down')));
    expect(result.current.catalog).toBe('loading');
    const olderAsset = { ...ETH, uniqueName: 'Bitcoin/OLD', blockchain: 'Bitcoin', buyable: true, comingSoon: false };
    await act(async () => olderAssets.resolve([olderAsset]));
    expect(result.current.catalog).toBe('loading');
    expect(result.current.assets).toEqual([]);

    // The newer try answers: its lists are the catalog.
    const newerAsset = { ...BTC, blockchain: 'Bitcoin', buyable: true, comingSoon: false };
    await act(async () => newerCurrencies.resolve([CHF]));
    await act(async () => newerAssets.resolve([newerAsset]));
    expect(result.current.catalog).toBe('ready');
    expect(result.current.currencies).toEqual([CHF]);
    expect(result.current.assets).toEqual([newerAsset]);

    // No deadline of either try ends the catalog that is there.
    await act(async () => {
      jest.advanceTimersByTime(CATALOG_TIMEOUT_MS);
    });
    expect(result.current.catalog).toBe('ready');
    await settle();
  });

  // The currencies of an older retry that come after a newer one started are not taken; the newer one's are.
  it('takes the currencies of the newer retry, not those of an older one that come later', async () => {
    mockBuyCurrencies = undefined;
    const { result } = renderHook(() => useWalletBuyQuote('Bitcoin' as never));
    await act(async () => {
      jest.advanceTimersByTime(CATALOG_TIMEOUT_MS);
    });
    expect(result.current.catalog).toBe('failed');

    const older = deferred<unknown[]>();
    const newer = deferred<unknown[]>();
    mockGetCurrencies.mockReturnValueOnce(older.promise).mockReturnValueOnce(newer.promise);
    await act(async () => result.current.retryCatalog());
    await act(async () => result.current.retryCatalog());

    await act(async () => older.resolve([EUR]));
    expect(result.current.catalog).toBe('loading');
    expect(result.current.currencies).toEqual([]);

    await act(async () => newer.resolve([CHF]));
    expect(result.current.catalog).toBe('ready');
    expect(result.current.currencies).toEqual([CHF]);
    await settle();
  });

  it('loads only the currencies again when only they failed', async () => {
    mockBuyCurrencies = undefined;
    const { result } = renderHook(() => useWalletBuyQuote('Bitcoin' as never));
    await act(async () => {
      jest.advanceTimersByTime(CATALOG_TIMEOUT_MS);
    });
    expect(result.current.catalog).toBe('failed');
    await act(async () => result.current.retryCatalog());
    expect(mockFetchAssets).not.toHaveBeenCalled();
    expect(result.current.catalog).toBe('ready');
    await settle();
  });

  it('loads the assets again when only they failed, and recovers', async () => {
    mockAssetMap = new Map();
    mockGetAssets.mockReturnValue([]);
    const fetched = { ...BTC, blockchain: 'Bitcoin', buyable: true, comingSoon: false };
    mockFetchAssets.mockResolvedValueOnce([
      fetched,
      { ...ETH, blockchain: 'Ethereum', buyable: true, comingSoon: false },
      { ...ETH, uniqueName: 'Bitcoin/SOON', blockchain: 'Bitcoin', buyable: true, comingSoon: true },
      { ...ETH, uniqueName: 'Bitcoin/NOBUY', blockchain: 'Bitcoin', buyable: false, comingSoon: false },
    ]);
    const { result } = renderHook(() => useWalletBuyQuote('Bitcoin' as never));
    await act(async () => {
      jest.advanceTimersByTime(CATALOG_TIMEOUT_MS);
    });
    expect(result.current.catalog).toBe('failed');

    await act(async () => result.current.retryCatalog());
    // The currencies were there: only the assets are asked for again.
    expect(mockGetCurrencies).not.toHaveBeenCalled();
    expect(result.current.catalog).toBe('ready');
    expect(result.current.assets).toEqual([fetched]);
    await settle();
  });

  // The quote carries the amount it was asked with: the API's QR code is built from it, while the answer's `amount` is
  // rounded down (64.07 answers 64.06).
  it('keeps the requested amount with the quote, not the rounded amount of the answer', async () => {
    mockReceiveFor.mockImplementation((data: { exactPrice?: boolean }) =>
      Promise.resolve(quoteOf({ amount: 64.06, exactPrice: data.exactPrice === true })),
    );
    const { result } = renderHook(() => useWalletBuyQuote('Bitcoin' as never));
    act(() => result.current.setAmount('64.07'));
    await settle();
    expect(mockReceiveFor).toHaveBeenLastCalledWith(expect.objectContaining({ amount: 64.07 }));
    expect(result.current.state).toMatchObject({ kind: 'quote', final: true, requested: 64.07 });
    expect((result.current.state as { buy: { amount: number } }).buy.amount).toBe(64.06);
  });

  it('quotes without a signed-in customer', async () => {
    mockSelection = { hasAuthenticatedCustomer: false };
    const { result } = renderHook(() => useWalletBuyQuote('Bitcoin' as never));
    await settle();
    expect(result.current.state).toMatchObject({ kind: 'quote', key: expect.stringContaining('"account":null') });
  });

  it('stays idle without an amount and refuses an amount it does not take, without asking DFX', async () => {
    const { result } = renderHook(() => useWalletBuyQuote('Bitcoin' as never));
    act(() => result.current.setAmount('0'));
    await settle();
    expect(result.current.state).toEqual({ kind: 'idle' });
    act(() => result.current.setAmount(''));
    await settle();
    expect(result.current.state).toEqual({ kind: 'idle' });
    act(() => result.current.setAmount('-50'));
    await settle();
    expect(result.current.state).toEqual({ kind: 'invalid' });
    act(() => result.current.setAmount('1,000.50'));
    await settle();
    expect(result.current.state).toEqual({ kind: 'invalid' });
    // Only the prefilled amount was asked for (at once, before the first change); none of the typed ones.
    expect(mockReceiveFor).toHaveBeenCalledTimes(2);
    expect(mockReceiveFor.mock.calls.every(([data]) => data.amount === 100)).toBe(true);
  });

  // REVIEW.md, response times: the first quote, of the prefilled amount, waits for nothing; only a change by the
  // customer settles first (QUOTE_DEBOUNCE_MS).
  it('asks for the first quote at once and waits only for typed changes to settle', async () => {
    const { result } = renderHook(() => useWalletBuyQuote('Bitcoin' as never));
    expect(mockReceiveFor).toHaveBeenCalledTimes(2);
    expect(mockReceiveFor.mock.calls[0][0]).toMatchObject({ amount: 100 });
    await act(async () => undefined);
    act(() => result.current.setAmount('150'));
    act(() => {
      jest.advanceTimersByTime(QUOTE_DEBOUNCE_MS - 1);
    });
    expect(mockReceiveFor).toHaveBeenCalledTimes(2);
    expect(result.current.state).toEqual({ kind: 'loading' });
    act(() => {
      jest.advanceTimersByTime(1);
    });
    expect(mockReceiveFor).toHaveBeenCalledTimes(4);
    expect(mockReceiveFor.mock.calls[2][0]).toMatchObject({ amount: 150 });
    // Another currency or asset settles the same way.
    act(() => result.current.setCurrency('EUR'));
    expect(mockReceiveFor).toHaveBeenCalledTimes(4);
    await settle();
    expect(mockReceiveFor).toHaveBeenCalledTimes(6);
    act(() => result.current.setAsset('BitcoinRegtest/ETH'));
    expect(mockReceiveFor).toHaveBeenCalledTimes(6);
    await settle();
    expect(mockReceiveFor).toHaveBeenCalledTimes(8);
  });

  it('quotes the settled amount by bank transfer, then its exact price, bound to what it was asked for', async () => {
    const { result } = renderHook(() => useWalletBuyQuote('Bitcoin' as never));
    await settle();
    expect(mockReceiveFor).toHaveBeenNthCalledWith(1, {
      amount: 100,
      currency: CHF,
      asset: BTC,
      paymentMethod: 'Bank',
    });
    expect(mockReceiveFor).toHaveBeenNthCalledWith(2, expect.objectContaining({ exactPrice: true }));
    expect(result.current.state).toMatchObject({
      kind: 'quote',
      buy: quoteOf({ exactPrice: true }),
      final: true,
      provider: undefined,
    });
    expect(result.current.needsPersonalIbanAcknowledgement).toBe(false);
    expect(result.current.showBank).toBe(false);
    expect(result.current.providerSwitchTarget).toBeUndefined();

    // The shown quote belongs to its amount, currency and asset: another one shows no old figures.
    act(() => result.current.setAmount('100,5'));
    expect(result.current.state).toEqual({ kind: 'loading' });
    await settle();
    expect(result.current.state).toMatchObject({ kind: 'quote', key: expect.stringContaining('"amount":100.5') });
    act(() => result.current.setCurrency('EUR'));
    expect(result.current.state).toEqual({ kind: 'loading' });
    await settle();
    act(() => result.current.setAsset('BitcoinRegtest/ETH'));
    expect(result.current.state).toEqual({ kind: 'loading' });
    await settle();

    // A retry asks again.
    const calls = mockReceiveFor.mock.calls.length;
    act(() => result.current.retry());
    await settle();
    expect(mockReceiveFor).toHaveBeenCalledTimes(calls + 2);
  });

  it('shows the first answer before the exact price and drops answers of an older amount', async () => {
    const first = deferred<unknown>();
    const exact = deferred<unknown>();
    mockReceiveFor.mockReturnValueOnce(first.promise).mockReturnValueOnce(exact.promise);
    const { result } = renderHook(() => useWalletBuyQuote('Bitcoin' as never));
    await settle();
    await act(async () => first.resolve(quoteOf()));
    expect(result.current.state).toMatchObject({ kind: 'quote', final: false });

    act(() => result.current.setAmount('200'));
    await act(async () => exact.resolve(quoteOf({ exactPrice: true })));
    expect(result.current.state).toEqual({ kind: 'loading' });

    await settle();

    // An older first answer and an older refusal change nothing either.
    const late = deferred<unknown>();
    mockReceiveFor.mockReturnValueOnce(late.promise);
    act(() => result.current.setAmount('300'));
    await settle();
    act(() => result.current.setAmount('400'));
    await act(async () => late.resolve(quoteOf()));
    expect(result.current.state).toEqual({ kind: 'loading' });
    await settle();

    const lateError = deferred<unknown>();
    mockReceiveFor.mockReturnValueOnce(lateError.promise);
    act(() => result.current.setAmount('500'));
    await settle();
    act(() => result.current.setAmount('600'));
    await act(async () => lateError.reject(apiError('late', 400)));
    expect(result.current.state).toEqual({ kind: 'loading' });
    await settle();
    expect(result.current.state).toMatchObject({ kind: 'quote', final: true });
  });

  it('changes nothing after the page is gone', async () => {
    const first = deferred<unknown>();
    const exact = deferred<unknown>();
    mockReceiveFor.mockReturnValueOnce(first.promise).mockReturnValueOnce(exact.promise);
    const errors = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const { result, unmount } = renderHook(() => useWalletBuyQuote('Bitcoin' as never));
    await settle();
    unmount();
    await act(async () => first.resolve(quoteOf()));
    await act(async () => exact.resolve(quoteOf({ exactPrice: true })));
    expect(mockReceiveFor).toHaveBeenCalledTimes(2);
    expect(result.current.state).toEqual({ kind: 'loading' });
    errors.mockRestore();
  });

  // The quote and its exact price go out together (REVIEW.md: no request waits for another one); the first one does not
  // hold the exact price back.
  it('asks for the quote and its exact price at once, without waiting for the first answer', async () => {
    const first = deferred<unknown>();
    const exact = deferred<unknown>();
    mockReceiveFor.mockReturnValueOnce(first.promise).mockReturnValueOnce(exact.promise);
    const { result } = renderHook(() => useWalletBuyQuote('Bitcoin' as never));
    await settle();
    // Both requests are out while neither has answered.
    expect(mockReceiveFor).toHaveBeenCalledTimes(2);
    expect(mockReceiveFor.mock.calls[0][0]).not.toHaveProperty('exactPrice');
    expect(mockReceiveFor.mock.calls[1][0]).toMatchObject({ exactPrice: true });
    expect(result.current.state).toEqual({ kind: 'loading' });
    await act(async () => first.resolve(quoteOf()));
    expect(result.current.state).toMatchObject({ kind: 'quote', final: false });
    await act(async () => exact.resolve(quoteOf({ exactPrice: true })));
    expect(result.current.state).toMatchObject({ kind: 'quote', final: true });
  });

  // The run is decided only once both requests answered: an exact price that answers first shows, but is final only
  // once the first answer is an offer too; the later first answer does not replace it.
  it('shows an exact price that answers first, final only once the first answer is an offer', async () => {
    const first = deferred<unknown>();
    const exact = deferred<unknown>();
    mockReceiveFor.mockReturnValueOnce(first.promise).mockReturnValueOnce(exact.promise);
    const { result } = renderHook(() => useWalletBuyQuote('Bitcoin' as never));
    await settle();
    await act(async () => exact.resolve(quoteOf({ id: 2, exactPrice: true })));
    expect(result.current.state).toMatchObject({ kind: 'quote', final: false, buy: { id: 2 } });
    await act(async () => first.resolve(quoteOf({ id: 1 })));
    expect(result.current.state).toMatchObject({ kind: 'quote', final: true, buy: { id: 2 } });
  });

  // A late refusal of the first request after a valid exact price (the money path): the exact price never became final
  // or payable, the refusal reads as before, also with its fallback from a personal IBAN; the late answer of the exact
  // price is not final either.
  it('reads a late refusal of the first request after a valid exact price, which never became final', async () => {
    frickLink(true);
    const first = deferred<unknown>();
    const exact = deferred<unknown>();
    mockReceiveFor.mockReturnValueOnce(first.promise).mockReturnValueOnce(exact.promise);
    const { result } = renderHook(() => useWalletBuyQuote('Bitcoin' as never));
    await settle();
    await act(async () =>
      exact.resolve(quoteOf({ id: 2, exactPrice: true, isPersonalIban: true, bank: 'Bank Frick' })),
    );
    expect(result.current.state).toMatchObject({ kind: 'quote', final: false, provider: 'Frick' });
    await act(async () => first.reject({ ...apiError('KycRequired', 400), code: 'KycRequired' }));
    // The fallback without a personal IBAN: its own quote, and only it is final.
    await settle();
    expect(result.current.personalIbanFallbacks).toBe(1);
    expect(withoutProvider(mockReceiveFor.mock.calls.slice(2))).toBe(true);
    expect(result.current.state).toMatchObject({ kind: 'quote', final: true, provider: undefined });
  });

  // Once the run is decided, no answer of it changes the page: a refusal of the exact price after the first answer
  // was no offer (here a notice of verification) keeps that notice, and its estimate still completes it.
  it('keeps the decided notice of verification and its estimate when the other request is refused later', async () => {
    const first = deferred<unknown>();
    const exact = deferred<unknown>();
    const estimate = deferred<unknown>();
    mockReceiveFor.mockReturnValueOnce(first.promise).mockReturnValueOnce(exact.promise);
    mockReceiveEstimate.mockReturnValueOnce(estimate.promise);
    const { result } = renderHook(() => useWalletBuyQuote('Bitcoin' as never));
    await settle();
    await act(async () => first.resolve(quoteOf({ error: 'KycRequired', isValid: false })));
    expect(result.current.state).toEqual({ kind: 'kyc', error: 'KycRequired' });
    await act(async () => exact.reject(apiError('Asset not found', 400)));
    expect(result.current.state).toEqual({ kind: 'kyc', error: 'KycRequired' });
    await act(async () => estimate.resolve({ estimatedAmount: 0.3 }));
    expect(result.current.state).toEqual({ kind: 'kyc', error: 'KycRequired', estimate: { estimatedAmount: 0.3 } });
  });

  // The estimate completes only the notice it was asked for: when the run is decided otherwise before it comes (here the
  // deadline), it lapses.
  it('drops an estimate once another state replaced the notice it completes', async () => {
    const exact = deferred<unknown>();
    const estimate = deferred<unknown>();
    mockReceiveFor
      .mockResolvedValueOnce(quoteOf({ error: 'KycRequired', isValid: false }))
      .mockReturnValueOnce(exact.promise);
    mockReceiveEstimate.mockReturnValueOnce(estimate.promise);
    const { result } = renderHook(() => useWalletBuyQuote('Bitcoin' as never));
    await settle();
    expect(result.current.state).toEqual({ kind: 'kyc', error: 'KycRequired' });
    // The run is decided with the notice; a new run (Try again) replaces it before the estimate comes.
    mockReceiveFor.mockImplementation(() => new Promise(() => undefined));
    act(() => result.current.retry());
    expect(result.current.state).toEqual({ kind: 'loading' });
    await act(async () => estimate.resolve({ estimatedAmount: 0.3 }));
    expect(result.current.state).toEqual({ kind: 'loading' });
  });

  it('reads a refusal of the first request as before, whatever the exact price answers', async () => {
    const first = deferred<unknown>();
    const exact = deferred<unknown>();
    mockReceiveFor.mockReturnValueOnce(first.promise).mockReturnValueOnce(exact.promise);
    const { result } = renderHook(() => useWalletBuyQuote('Bitcoin' as never));
    await settle();
    await act(async () => first.reject({ ...apiError('KYC required', 400), code: 'KycRequired' }));
    expect(result.current.state).toMatchObject({ kind: 'kyc', error: 'KycRequired' });
    // A later exact price and a later refusal of it change nothing.
    await act(async () => exact.resolve(quoteOf({ exactPrice: true })));
    expect(result.current.state).toMatchObject({ kind: 'kyc', error: 'KycRequired' });

    // A refusal of the exact price after a first offer counts too.
    const second = deferred<unknown>();
    const secondExact = deferred<unknown>();
    mockReceiveFor.mockReturnValueOnce(second.promise).mockReturnValueOnce(secondExact.promise);
    act(() => result.current.retry());
    await settle();
    await act(async () => second.resolve(quoteOf()));
    expect(result.current.state).toMatchObject({ kind: 'quote', final: false });
    await act(async () => secondExact.reject(apiError('Asset not found', 400)));
    expect(result.current.state).toEqual({ kind: 'error', message: 'Asset not found', unreachable: false });
    await act(async () => undefined);
    expect(result.current.state).toEqual({ kind: 'error', message: 'Asset not found', unreachable: false });
  });

  // The run has QUOTE_TIMEOUT_MS until its exact price: without it the page says DFX could not be reached and offers to
  // try again, and a late answer of the run that ran out changes nothing.
  it('says DFX could not be reached when a quote gets no answer in time, and drops its late answer', async () => {
    const first = deferred<unknown>();
    const exact = deferred<unknown>();
    mockReceiveFor.mockReturnValueOnce(first.promise).mockReturnValueOnce(exact.promise);
    const { result } = renderHook(() => useWalletBuyQuote('Bitcoin' as never));
    // The first quote goes at once: its deadline runs from the render, the settle took QUOTE_DEBOUNCE_MS of it.
    await settle();
    await act(async () => {
      jest.advanceTimersByTime(QUOTE_TIMEOUT_MS - QUOTE_DEBOUNCE_MS - 1);
    });
    expect(result.current.state).toEqual({ kind: 'loading' });
    await act(async () => {
      jest.advanceTimersByTime(1);
    });
    const timedOut = { kind: 'error', message: QUOTE_TIMED_OUT, unreachable: true };
    expect(result.current.state).toEqual(timedOut);

    await act(async () => first.resolve(quoteOf()));
    await act(async () => exact.resolve(quoteOf({ exactPrice: true })));
    expect(result.current.state).toEqual(timedOut);
    expect(mockReceiveFor).toHaveBeenCalledTimes(2);

    // Try again asks again; an answer in time keeps its quote after the deadline would have passed.
    act(() => result.current.retry());
    await settle();
    expect(result.current.state).toMatchObject({ kind: 'quote', final: true });
    await act(async () => {
      jest.advanceTimersByTime(QUOTE_TIMEOUT_MS);
    });
    expect(result.current.state).toMatchObject({ kind: 'quote', final: true });
  });

  it('ends the run at its deadline when only the first answer came, and drops the late exact price', async () => {
    const first = deferred<unknown>();
    const exact = deferred<unknown>();
    mockReceiveFor.mockReturnValueOnce(first.promise).mockReturnValueOnce(exact.promise);
    const { result } = renderHook(() => useWalletBuyQuote('Bitcoin' as never));
    await settle();
    await act(async () => first.resolve(quoteOf()));
    expect(result.current.state).toMatchObject({ kind: 'quote', final: false });
    await act(async () => {
      jest.advanceTimersByTime(QUOTE_TIMEOUT_MS - QUOTE_DEBOUNCE_MS - 1);
    });
    expect(result.current.state).toMatchObject({ kind: 'quote', final: false });
    await act(async () => {
      jest.advanceTimersByTime(1);
    });
    expect(result.current.state).toMatchObject({ kind: 'error', message: QUOTE_TIMED_OUT, unreachable: true });
    await act(async () => exact.resolve(quoteOf({ exactPrice: true })));
    expect(result.current.state).toMatchObject({ kind: 'error', message: QUOTE_TIMED_OUT, unreachable: true });
  });

  it('drops the deadline of a request whose page is gone', async () => {
    const first = deferred<unknown>();
    const exact = deferred<unknown>();
    mockReceiveFor.mockReturnValueOnce(first.promise).mockReturnValueOnce(exact.promise);
    const errors = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const { result, unmount } = renderHook(() => useWalletBuyQuote('Bitcoin' as never));
    await settle();
    unmount();
    await act(async () => {
      jest.advanceTimersByTime(QUOTE_TIMEOUT_MS);
    });
    expect(result.current.state).toEqual({ kind: 'loading' });
    errors.mockRestore();
  });

  it.each([
    ['AmountTooLow', 'amount'],
    ['AmountTooHigh', 'amount'],
  ])('shows the limit of %p, and the exact price asked at once changes nothing', async (error, kind) => {
    mockReceiveFor.mockResolvedValueOnce(quoteOf({ error }));
    const { result } = renderHook(() => useWalletBuyQuote('Bitcoin' as never));
    await settle();
    expect(result.current.state).toMatchObject({ kind, error });
    expect(mockReceiveFor).toHaveBeenCalledTimes(2);
  });

  it('takes a provisional approval as an offer whatever its error', async () => {
    mockReceiveFor.mockImplementation(() =>
      Promise.resolve(quoteOf({ provisionalApproval: true, isValid: false, error: 'KycRequired' })),
    );
    const { result } = renderHook(() => useWalletBuyQuote('Bitcoin' as never));
    await settle();
    expect(result.current.state).toMatchObject({ kind: 'quote', final: true });
  });

  it('takes no unknown error and no invalid answer as an offer', async () => {
    mockReceiveFor.mockResolvedValueOnce(quoteOf({ error: 'SomethingNew' }));
    const { result } = renderHook(() => useWalletBuyQuote('Bitcoin' as never));
    await settle();
    expect(result.current.state).toEqual({ kind: 'error', message: INVALID_OFFER, unreachable: false });

    mockReceiveFor.mockResolvedValueOnce(quoteOf({ isValid: false }));
    act(() => result.current.retry());
    await settle();
    expect(result.current.state).toMatchObject({ kind: 'error', message: INVALID_OFFER });
  });

  it('reads the exact price like the first answer and takes only a valid exact price as final', async () => {
    // The exact price refused for verification.
    mockReceiveFor
      .mockResolvedValueOnce(quoteOf())
      .mockResolvedValueOnce(quoteOf({ exactPrice: true, isValid: false, error: 'KycRequired' }));
    const { result } = renderHook(() => useWalletBuyQuote('Bitcoin' as never));
    await settle();
    expect(result.current.state).toMatchObject({ kind: 'kyc', error: 'KycRequired' });

    // The exact price above the maximum.
    mockReceiveFor
      .mockResolvedValueOnce(quoteOf())
      .mockResolvedValueOnce(quoteOf({ exactPrice: true, isValid: false, error: 'AmountTooHigh' }));
    act(() => result.current.retry());
    await settle();
    expect(result.current.state).toMatchObject({ kind: 'amount', error: 'AmountTooHigh' });

    // The exact price marked invalid.
    mockReceiveFor
      .mockResolvedValueOnce(quoteOf())
      .mockResolvedValueOnce(quoteOf({ exactPrice: true, isValid: false }));
    act(() => result.current.retry());
    await settle();
    expect(result.current.state).toMatchObject({ kind: 'error', message: INVALID_OFFER });

    // An answer that is no exact price.
    mockReceiveFor.mockResolvedValueOnce(quoteOf()).mockResolvedValueOnce(quoteOf({ exactPrice: false }));
    act(() => result.current.retry());
    await settle();
    expect(result.current.state).toMatchObject({ kind: 'error', message: INVALID_OFFER });
  });

  it('asks to verify first and loads the standard estimate as the price', async () => {
    mockReceiveFor.mockResolvedValueOnce(quoteOf({ error: 'KycRequired' }));
    mockReceiveEstimate.mockResolvedValueOnce({ estimatedAmount: 0.002 });
    const { result } = renderHook(() => useWalletBuyQuote('Bitcoin' as never));
    await settle();
    expect(mockReceiveEstimate).toHaveBeenCalledWith({ currency: CHF, asset: BTC, amount: 100, paymentMethod: 'Bank' });
    expect(result.current.state).toEqual({
      kind: 'kyc',
      error: 'KycRequired',
      message: undefined,
      estimate: { estimatedAmount: 0.002 },
    });
  });

  // The estimate has the deadline of every quote request: a later answer changes nothing, and the verification notice
  // stays, without a price.
  it('gives the estimate the quote deadline and keeps the notice without a price after it', async () => {
    const estimate = deferred<unknown>();
    mockReceiveFor.mockResolvedValueOnce(quoteOf({ error: 'KycRequired' }));
    mockReceiveEstimate.mockReturnValueOnce(estimate.promise);
    const { result } = renderHook(() => useWalletBuyQuote('Bitcoin' as never));
    await settle();
    const notice = { kind: 'kyc', error: 'KycRequired', message: undefined };
    expect(result.current.state).toEqual(notice);
    await act(async () => {
      jest.advanceTimersByTime(QUOTE_TIMEOUT_MS);
    });
    expect(result.current.state).toEqual(notice);
    await act(async () => estimate.resolve({ estimatedAmount: 0.002 }));
    expect(result.current.state).toEqual(notice);
  });

  it('shows an estimate that comes just within the deadline', async () => {
    const estimate = deferred<unknown>();
    mockReceiveFor.mockResolvedValueOnce(quoteOf({ error: 'KycRequired' }));
    mockReceiveEstimate.mockReturnValueOnce(estimate.promise);
    const { result } = renderHook(() => useWalletBuyQuote('Bitcoin' as never));
    // The deadline runs from the start of the run, when the estimate is asked for (settle took QUOTE_DEBOUNCE_MS of it).
    await settle();
    await act(async () => {
      jest.advanceTimersByTime(QUOTE_TIMEOUT_MS - QUOTE_DEBOUNCE_MS - 1);
    });
    await act(async () => estimate.resolve({ estimatedAmount: 0.002 }));
    expect(result.current.state).toMatchObject({ kind: 'kyc', estimate: { estimatedAmount: 0.002 } });
  });

  // The estimate does not wait for the account's answer (REVIEW.md: no request waits for another one): it is asked for
  // with the account's quote, once per run, only with buyPriceEstimate on, and dropped when the answer needs none.
  it('asks for the estimate together with the account quote, once per run, and drops it without a verification error', async () => {
    const first = deferred<unknown>();
    const exact = deferred<unknown>();
    mockReceiveFor.mockReturnValueOnce(first.promise).mockReturnValueOnce(exact.promise);
    const { result } = renderHook(() => useWalletBuyQuote('Bitcoin' as never));
    await act(async () => undefined);
    // Before any answer of the account.
    expect(mockReceiveFor).toHaveBeenCalledTimes(2);
    expect(mockReceiveEstimate).toHaveBeenCalledTimes(1);
    expect(mockReceiveEstimate).toHaveBeenCalledWith({ currency: CHF, asset: BTC, amount: 100, paymentMethod: 'Bank' });
    await act(async () => {
      first.resolve(quoteOf());
      exact.resolve(quoteOf({ exactPrice: true }));
    });
    expect(result.current.state).toMatchObject({ kind: 'quote', final: true });
    expect(result.current.state).not.toHaveProperty('estimate');
    expect(mockReceiveEstimate).toHaveBeenCalledTimes(1);

    // With the switch off, no estimate at all.
    FeatureFlags.buyPriceEstimate = false;
    act(() => result.current.retry());
    await settle();
    expect(mockReceiveFor).toHaveBeenCalledTimes(4);
    expect(mockReceiveEstimate).toHaveBeenCalledTimes(1);
  });

  // CONTRIBUTING.md, buyPriceEstimate: with the switch off an answer with a verification error carries its own amount
  // and a refusal (400) carries none; with it on, the answer's amount is not taken (the standard estimate is).
  describe('the amount of a verification error by the switch buyPriceEstimate', () => {
    const original = FeatureFlags.buyPriceEstimate;
    afterEach(() => {
      FeatureFlags.buyPriceEstimate = original;
    });

    it.each([
      [false, 'an answer', () => mockReceiveFor.mockResolvedValueOnce(quoteOf({ error: 'KycRequired' })), 0.001],
      [
        false,
        'a refusal',
        () => mockReceiveFor.mockRejectedValueOnce({ ...apiError('KYC required', 400), code: 'KycRequired' }),
        undefined,
      ],
      [true, 'an answer', () => mockReceiveFor.mockResolvedValueOnce(quoteOf({ error: 'KycRequired' })), undefined],
      [
        true,
        'a refusal',
        () => mockReceiveFor.mockRejectedValueOnce({ ...apiError('KYC required', 400), code: 'KycRequired' }),
        undefined,
      ],
    ])('with the switch %p, %s carries the amount %p', async (on, _, arrange, received) => {
      FeatureFlags.buyPriceEstimate = on;
      mockReceiveEstimate.mockReturnValue(new Promise(() => undefined));
      arrange();
      const { result } = renderHook(() => useWalletBuyQuote('Bitcoin' as never));
      await settle();
      expect(result.current.state).toMatchObject({ kind: 'kyc', error: 'KycRequired' });
      expect((result.current.state as { received?: number }).received).toBe(received);
    });
  });

  it('shows no estimate with the switch off, for a restriction, after a failure or for an older amount', async () => {
    FeatureFlags.buyPriceEstimate = false;
    mockReceiveFor.mockResolvedValueOnce(quoteOf({ error: 'KycRequired' }));
    const { result } = renderHook(() => useWalletBuyQuote('Bitcoin' as never));
    await settle();
    // With the switch off the answer's own amount (quoteOf: 0.001), never an estimate.
    expect(result.current.state).toEqual({ kind: 'kyc', error: 'KycRequired', message: undefined, received: 0.001 });
    expect(mockReceiveEstimate).not.toHaveBeenCalled();

    FeatureFlags.buyPriceEstimate = true;
    mockReceiveFor.mockResolvedValueOnce(quoteOf({ error: 'NationalityNotAllowed' }));
    act(() => result.current.setAmount('150'));
    await settle();
    // Asked for with the quote, but a restriction shows none.
    expect(result.current.state).toEqual({ kind: 'kyc', error: 'NationalityNotAllowed' });
    expect(mockReceiveEstimate).toHaveBeenCalledTimes(1);

    mockReceiveFor.mockResolvedValueOnce(quoteOf({ error: 'LimitExceeded' }));
    mockReceiveEstimate.mockRejectedValueOnce(new Error('down'));
    act(() => result.current.setAmount('160'));
    await settle();
    expect(result.current.state).toEqual({ kind: 'kyc', error: 'LimitExceeded' });

    const estimate = deferred<unknown>();
    mockReceiveFor.mockResolvedValueOnce(quoteOf({ error: 'LimitExceeded' }));
    mockReceiveEstimate.mockReturnValueOnce(estimate.promise);
    act(() => result.current.setAmount('170'));
    await settle();
    act(() => result.current.setAmount('180'));
    await act(async () => estimate.resolve({ estimatedAmount: 1 }));
    expect(result.current.state).toEqual({ kind: 'loading' });
    await settle();
  });

  it('leads back after a refused login, and names DFX unreachable or its refusal', async () => {
    mockReceiveFor.mockRejectedValueOnce(apiError('Unauthorized', 401));
    const { result } = renderHook(() => useWalletBuyQuote('Bitcoin' as never));
    await settle();
    expect(result.current.state).toEqual({ kind: 'expired' });

    mockReceiveFor.mockRejectedValueOnce(apiError(undefined, undefined));
    act(() => result.current.retry());
    await settle();
    expect(result.current.state).toEqual({ kind: 'error', message: 'Unknown error', unreachable: true });

    // Status 0: the browser got no answer at all.
    mockReceiveFor.mockRejectedValueOnce(apiError('Failed to fetch', 0));
    act(() => result.current.retry());
    await settle();
    expect(result.current.state).toMatchObject({ kind: 'error', unreachable: true });

    mockReceiveFor.mockRejectedValueOnce(apiError('Service Unavailable', 503));
    act(() => result.current.retry());
    await settle();
    expect(result.current.state).toMatchObject({ kind: 'error', unreachable: true });

    mockReceiveFor.mockRejectedValueOnce(apiError('Asset not found', 400));
    act(() => result.current.retry());
    await settle();
    expect(result.current.state).toEqual({ kind: 'error', message: 'Asset not found', unreachable: false });

    // A refusal without a code whose text names a reason is shown as the API's message: the text is never read.
    for (const text of ['LimitExceeded', 'KycRequired', 'PersonalIbanProviderNotAvailable']) {
      mockReceiveFor.mockRejectedValueOnce(apiError(text, 400));
      act(() => result.current.retry());
      await settle();
      expect(result.current.state).toEqual({ kind: 'error', message: text, unreachable: false });
    }
  });

  // The reasons PUT /v1/buy/paymentInfos names by its code (QuoteErrorCodes of DFXswiss/backend), on a quote without a
  // personal IBAN: each takes the path of its reason, whatever the message says.
  it.each([
    ['KycRequired', 'KycRequired'],
    ['EmailRequired', 'EmailRequired'],
    ['RecommendationRequired', 'RecommendationRequired'],
    ['PaymentMethodNotAllowed', 'PaymentMethodNotAllowed'],
  ])('reads the refusal code %s as its reason', async (code, error) => {
    mockReceiveFor.mockRejectedValueOnce({ ...apiError('Some text', 400), code });
    const { result } = renderHook(() => useWalletBuyQuote('Bitcoin' as never));
    await settle();
    expect(result.current.state).toMatchObject({ kind: 'kyc', error });
    // The quote and its exact price, nothing more.
    expect(mockReceiveFor).toHaveBeenCalledTimes(2);
    expect(result.current.personalIbanFallbackHint).toBe(false);
  });

  it('shows the message of a refusal with a code it does not know, and of one with a code that is no text', async () => {
    mockReceiveFor.mockRejectedValueOnce({ ...apiError('Something new', 400), code: 'SomethingNew' });
    const { result } = renderHook(() => useWalletBuyQuote('Bitcoin' as never));
    await settle();
    expect(result.current.state).toEqual({ kind: 'error', message: 'Something new', unreachable: false });

    mockReceiveFor.mockRejectedValueOnce({ ...apiError('Odd', 400), code: 7 });
    act(() => result.current.retry());
    await settle();
    expect(result.current.state).toEqual({ kind: 'error', message: 'Odd', unreachable: false });

    // A code that is a property of every object is no reason.
    mockReceiveFor.mockRejectedValueOnce({ ...apiError('Odd', 400), code: 'toString' });
    act(() => result.current.retry());
    await settle();
    expect(result.current.state).toEqual({ kind: 'error', message: 'Odd', unreachable: false });
  });

  // The quote does not wait for the account's user and personal IBAN rows (REVIEW.md, response times): it goes out with
  // them, without a provider, and no quote is payable while the automatic Bank Frick default may still apply.
  function pendingAccount() {
    mockUser = { accountId: 7, kyc: { level: 50 }, capabilities: capabilities(true) };
    mockSelection = { customerIdentity: 7, hasAuthenticatedCustomer: true };
    mockUserLoading = true;
    mockSessionUser = undefined;
    mockRows = { activePersonalIbans: undefined, personalIbanRowsSettled: false, userLoadTimedOut: false };
  }

  it('asks for the first quote while the user and the personal IBAN rows have not answered, and holds it unpayable', async () => {
    pendingAccount();
    const { result } = renderHook(() => useWalletBuyQuote('Bitcoin' as never));
    await settle();
    expect(mockReceiveFor).toHaveBeenCalledTimes(2);
    expect(withoutProvider(mockReceiveFor.mock.calls)).toBe(true);
    expect(result.current.state).toMatchObject({ kind: 'quote', final: true, provider: undefined });
    expect(result.current.providerPending).toBe(true);
  });

  it('asks again with Bank Frick once the user and rows make it the provider, and only that quote is final then', async () => {
    pendingAccount();
    const { result, rerender } = renderHook(() => useWalletBuyQuote('Bitcoin' as never));
    await settle();
    expect(result.current.providerPending).toBe(true);

    // The user with the capability and the account's Yapeal row answer: the automatic Bank Frick default applies.
    mockUserLoading = false;
    mockSessionUser = 'mirror';
    mockRows = { activePersonalIbans: [YAPEAL_ROW], personalIbanRowsSettled: true, userLoadTimedOut: false };
    rerender();
    // The first quote is no longer shown: its key has no provider.
    expect(result.current.state).toEqual({ kind: 'loading' });
    expect(result.current.providerPending).toBe(false);
    // No debounce for a provider learned later: the new quote goes out at once.
    await act(async () => {
      for (let i = 0; i < 10; i++) await Promise.resolve();
    });
    expect(mockReceiveFor).toHaveBeenCalledTimes(4);
    expect(mockReceiveFor.mock.calls[2][0]).toMatchObject({ personalIbanProvider: 'Frick' });
    expect(mockReceiveFor.mock.calls[3][0]).toMatchObject({ personalIbanProvider: 'Frick', exactPrice: true });
    expect(result.current.state).toMatchObject({ kind: 'quote', final: true, provider: 'Frick' });
  });

  it('keeps the first quote without a new request when the user and rows leave the provider as it was', async () => {
    pendingAccount();
    const { result, rerender } = renderHook(() => useWalletBuyQuote('Bitcoin' as never));
    await settle();
    const first = result.current.state;

    // The user answers, the account has no Yapeal row: no automatic Bank Frick default.
    mockUserLoading = false;
    mockSessionUser = 'mirror';
    mockRows = { activePersonalIbans: [], personalIbanRowsSettled: true, userLoadTimedOut: false };
    rerender();
    await settle();
    expect(mockReceiveFor).toHaveBeenCalledTimes(2);
    expect(result.current.providerPending).toBe(false);
    expect(result.current.state).toBe(first);
  });

  // The SDK's user is there, the user of the current session is not: nothing is payable; it comes with the capability:
  // a new quote with Bank Frick, and only that one is final and decides the choice.
  it('waits for the user of the session: then asks with Bank Frick, and only that quote decides', async () => {
    mockUser = { accountId: 7, kyc: { level: 50 }, capabilities: capabilities(true) };
    mockSelection = { customerIdentity: 7, hasAuthenticatedCustomer: true };
    mockRows = { activePersonalIbans: [YAPEAL_ROW], personalIbanRowsSettled: true, userLoadTimedOut: false };
    mockSessionUser = undefined;
    const { result, rerender } = renderHook(() => useWalletBuyQuote('Bitcoin' as never));
    await settle();
    expect(result.current.providerPending).toBe(true);
    expect(withoutProvider(mockReceiveFor.mock.calls)).toBe(true);
    mockSessionUser = 'mirror';
    rerender();
    await act(async () => {
      for (let i = 0; i < 10; i++) await Promise.resolve();
    });
    expect(result.current.providerPending).toBe(false);
    expect(mockReceiveFor.mock.calls[2][0]).toMatchObject({ personalIbanProvider: 'Frick' });
    expect(result.current.state).toMatchObject({ kind: 'quote', final: true, provider: 'Frick' });
  });

  // The wait for the user of the session has the limit of the wait for the SDK's user: after it the session counts as one
  // without capabilities, the choice is decided and the quote without a personal IBAN is payable; a user that comes
  // later changes nothing.
  it('decides the choice when the wait for the user of the session runs out, without capabilities', async () => {
    mockUser = { accountId: 7, kyc: { level: 50 }, capabilities: capabilities(true) };
    mockSelection = { customerIdentity: 7, hasAuthenticatedCustomer: true };
    mockRows = { activePersonalIbans: [YAPEAL_ROW], personalIbanRowsSettled: true, userLoadTimedOut: false };
    mockSessionUser = undefined;
    const { result, rerender } = renderHook(() => useWalletBuyQuote('Bitcoin' as never));
    await settle();
    expect(result.current.providerPending).toBe(true);
    await act(async () => {
      jest.advanceTimersByTime(SESSION_USER_TIMEOUT_MS - QUOTE_DEBOUNCE_MS - 1);
    });
    expect(result.current.providerPending).toBe(true);
    await act(async () => {
      jest.advanceTimersByTime(1);
    });
    expect(result.current.providerPending).toBe(false);
    expect(result.current.state).toMatchObject({ kind: 'quote', final: true, provider: undefined });
    expect(mockReceiveFor).toHaveBeenCalledTimes(2);
    // The user that answers after the limit grants nothing.
    mockSessionUser = 'mirror';
    rerender();
    await settle();
    expect(mockReceiveFor).toHaveBeenCalledTimes(2);
    expect(result.current.providerPending).toBe(false);
  });

  // The notice of the name screening follows only the API's capability screeningNoticeRequired of the current session's
  // user, never the KYC level: only the value true decides it; false, a missing field, a missing or malformed
  // `capabilities`, any other value and a missing user do not.
  it.each([
    ['true at level 50', { accountId: 7, kyc: { level: 50 }, capabilities: { screeningNoticeRequired: true } }, true],
    [
      'false at level 20',
      { accountId: 7, kyc: { level: 20 }, capabilities: { screeningNoticeRequired: false } },
      false,
    ],
    [
      'missing at level 20',
      { accountId: 7, kyc: { level: 20 }, capabilities: { canRequestPersonalIban: false } },
      false,
    ],
    ['without capabilities at level 20', { accountId: 7, kyc: { level: 20 } }, false],
    ['not an object at level 20', { accountId: 7, kyc: { level: 20 }, capabilities: 'yes' }, false],
    [
      'another value at level 20',
      { accountId: 7, kyc: { level: 20 }, capabilities: { screeningNoticeRequired: 'true' } },
      false,
    ],
    ['without a user', undefined, false],
  ])('decides the screening notice from the capability: %s', async (_, user, notice) => {
    mockSessionUser = user;
    const { result } = renderHook(() => useWalletBuyQuote('Bitcoin' as never));
    await settle();
    expect(result.current.screeningNotice).toBe(notice);
  });

  it('decides the screening notice only from the user of the current session, not the SDK user', async () => {
    mockUser = { accountId: 7, kyc: { level: 20 }, capabilities: { screeningNoticeRequired: true } };
    mockSessionUser = undefined;
    const { result, rerender } = renderHook(() => useWalletBuyQuote('Bitcoin' as never));
    await settle();
    expect(result.current.screeningNotice).toBe(false);
    mockUser = { accountId: 7, kyc: { level: 50 }, capabilities: { screeningNoticeRequired: false } };
    mockSessionUser = { accountId: 7, kyc: { level: 20 }, capabilities: { screeningNoticeRequired: true } };
    rerender();
    expect(result.current.screeningNotice).toBe(true);
  });

  // One deadline for both capabilities, bound to the running session: after it neither Bank Frick nor the notice of the
  // name screening counts for that session, also when its user answers later; another session waits anew.
  it('binds the deadline to the session: no capability counts after it, a new session waits anew', async () => {
    mockUser = {
      accountId: 7,
      kyc: { level: 50 },
      capabilities: { canRequestPersonalIban: true, screeningNoticeRequired: true },
    };
    mockSelection = { customerIdentity: 7, hasAuthenticatedCustomer: true };
    mockRows = { activePersonalIbans: [YAPEAL_ROW], personalIbanRowsSettled: true, userLoadTimedOut: false };
    mockSessionUser = undefined;
    const { result, rerender } = renderHook(() => useWalletBuyQuote('Bitcoin' as never));
    await settle();
    expect(result.current.screeningNotice).toBe(false);
    await act(async () => {
      jest.advanceTimersByTime(SESSION_USER_TIMEOUT_MS);
    });
    expect(result.current.providerPending).toBe(false);
    // The user of this session answers after its deadline: neither capability counts.
    mockSessionUser = 'mirror';
    rerender();
    await settle();
    expect(result.current.screeningNotice).toBe(false);
    expect(withoutProvider(mockReceiveFor.mock.calls)).toBe(true);
    expect(mockReceiveFor).toHaveBeenCalledTimes(2);

    // A new session of the same account waits anew, and its user's answer within the deadline counts.
    mockSessionKey = 's8';
    mockSessionUser = undefined;
    rerender();
    expect(result.current.providerPending).toBe(true);
    mockSessionUser = 'mirror';
    rerender();
    await settle();
    expect(result.current.screeningNotice).toBe(true);
    expect(mockReceiveFor).toHaveBeenLastCalledWith(
      expect.objectContaining({ personalIbanProvider: 'Frick', exactPrice: true }),
    );
  });

  // A link's selector for Bank Frick waits for the user of the session too: before it the quote goes without a personal
  // IBAN and is not payable, without the note yet; after it, the link applies with or without the capability.
  it.each([
    ['with the capability', true],
    ['without the capability', false],
  ])('holds a Bank Frick link unpayable until the user of the session answers, then %s', async (_, allowed) => {
    frickLink(allowed);
    mockSessionUser = undefined;
    const { result, rerender } = renderHook(() => useWalletBuyQuote('Bitcoin' as never));
    await settle();
    expect(result.current.providerPending).toBe(true);
    expect(result.current.personalIbanFallbackHint).toBe(false);
    expect(withoutProvider(mockReceiveFor.mock.calls)).toBe(true);
    mockSessionUser = 'mirror';
    rerender();
    await settle();
    expect(result.current.providerPending).toBe(false);
    if (allowed) {
      expect(mockReceiveFor).toHaveBeenLastCalledWith(
        expect.objectContaining({ personalIbanProvider: 'Frick', exactPrice: true }),
      );
      expect(result.current.personalIbanFallbackHint).toBe(false);
    } else {
      expect(mockReceiveFor).toHaveBeenCalledTimes(2);
      expect(result.current.personalIbanFallbackHint).toBe(true);
    }
  });

  it('settles the choice when the wait for the user runs out, and when the user has no capability for Bank Frick', async () => {
    pendingAccount();
    const { result, rerender } = renderHook(() => useWalletBuyQuote('Bitcoin' as never));
    await settle();
    expect(result.current.providerPending).toBe(true);
    mockRows = { activePersonalIbans: [], personalIbanRowsSettled: true, userLoadTimedOut: true };
    rerender();
    expect(result.current.providerPending).toBe(false);

    // A loaded user without the capability: the rows do not matter, nothing is pending.
    mockUserLoading = false;
    mockSessionUser = { accountId: 7, kyc: { level: 50 }, capabilities: capabilities(false) };
    mockRows = { activePersonalIbans: undefined, personalIbanRowsSettled: false, userLoadTimedOut: false };
    rerender();
    expect(result.current.providerPending).toBe(false);
    // With the capability the rows decide: pending until they answered.
    mockSessionUser = 'mirror';
    rerender();
    expect(result.current.providerPending).toBe(true);
  });

  it('leaves nothing pending without a signed-in customer, with a Yapeal selector, a Yapeal switch', async () => {
    pendingAccount();
    mockSelection = { customerIdentity: 7, hasAuthenticatedCustomer: false };
    const { result, rerender } = renderHook(() => useWalletBuyQuote('Bitcoin' as never));
    await settle();
    expect(result.current.providerPending).toBe(false);
    mockSelection = {
      requestedPersonalIban: 'Yapeal',
      personalIban: 'Yapeal',
      customerIdentity: 7,
      hasAuthenticatedCustomer: true,
    };
    rerender();
    expect(result.current.providerPending).toBe(false);
    mockSelection = { customerIdentity: 7, hasAuthenticatedCustomer: true };
    rerender();
    expect(result.current.providerPending).toBe(true);
    act(() => result.current.switchProvider('Yapeal' as never));
    expect(result.current.providerPending).toBe(false);
  });

  it('waits for the account of an explicit selector, refuses an unrecognized one and goes on without it', async () => {
    mockSelection = {
      requestedPersonalIban: 'Frick',
      personalIban: 'Frick',
      customerIdentity: 7,
      hasAuthenticatedCustomer: false,
    };
    const { result, rerender } = renderHook(() => useWalletBuyQuote('Bitcoin' as never));
    await settle();
    expect(result.current.state).toEqual({ kind: 'loading' });

    mockWalletInitialized = false;
    mockSelection = { ...mockSelection, hasAuthenticatedCustomer: true };
    rerender();
    await settle();
    expect(result.current.state).toEqual({ kind: 'loading' });

    mockWalletInitialized = true;
    mockSelection = {
      requestedPersonalIban: 'Revolut',
      personalIban: 'Revolut',
      customerIdentity: 7,
      hasAuthenticatedCustomer: true,
    };
    rerender();
    await settle();
    expect(result.current.state).toEqual({ kind: 'unrecognized' });

    act(() => result.current.showAvailableIban());
    await settle();
    expect(result.current.state).toMatchObject({ kind: 'quote', final: true });
  });

  it('falls back from the refused automatic Bank Frick default once, with the hint, until the own switch', async () => {
    mockUser = { accountId: 7, kyc: { level: 50 }, capabilities: capabilities(true) };
    mockSelection = { customerIdentity: 7, hasAuthenticatedCustomer: true };
    mockRows = { activePersonalIbans: [YAPEAL_ROW], personalIbanRowsSettled: true, userLoadTimedOut: false };
    mockReceiveFor.mockRejectedValueOnce({ ...apiError('KycRequired', 400), code: 'KycRequired' });
    const { result } = renderHook(() => useWalletBuyQuote('Bitcoin' as never));
    await settle();
    expect(mockReceiveFor).toHaveBeenNthCalledWith(1, expect.objectContaining({ personalIbanProvider: 'Frick' }));
    await settle();
    // The quote and its exact price again, both without a personal IBAN.
    expect(withoutProvider(mockReceiveFor.mock.calls.slice(2))).toBe(true);
    expect(result.current.personalIbanFallbackHint).toBe(true);
    expect(result.current.state).toMatchObject({ kind: 'quote' });

    // The other provider when the Yapeal answer is verified; Frick when the Frick answer is.
    mockReceiveFor.mockImplementation((data: { personalIbanProvider?: string; exactPrice?: boolean }) =>
      Promise.resolve(
        quoteOf({
          isPersonalIban: true,
          bank: data.personalIbanProvider === 'Frick' ? 'Bank Frick' : 'Yapeal',
          name: 'DFX AG',
          exactPrice: data.exactPrice === true,
        }),
      ),
    );
    act(() => result.current.switchProvider('Frick' as never));
    // The quote of the other provider is not shown as the new one.
    expect(result.current.state).toEqual({ kind: 'loading' });
    await settle();
    expect(result.current.personalIbanFallbackHint).toBe(false);
    expect(result.current.showBank).toBe(true);
    expect(result.current.providerSwitchTarget).toBe('Yapeal');

    act(() => result.current.switchProvider('Yapeal' as never));
    await settle();
    expect(result.current.showBank).toBe(false);
    expect(result.current.providerSwitchTarget).toBe('Frick');
  });

  it('offers Bank Frick next to a verified Yapeal answer of a verified account', async () => {
    mockUser = { accountId: 7, kyc: { level: 50 }, capabilities: capabilities(true) };
    mockSelection = { customerIdentity: 7, hasAuthenticatedCustomer: true };
    mockReceiveFor.mockImplementation((data: { exactPrice?: boolean }) =>
      Promise.resolve(quoteOf({ isPersonalIban: true, bank: 'Yapeal', exactPrice: data.exactPrice === true })),
    );
    const { result } = renderHook(() => useWalletBuyQuote('Bitcoin' as never));
    await settle();
    expect(result.current.providerSwitchTarget).toBe('Frick');
  });

  // The Bank Frick choice follows only the API's capability canRequestPersonalIban, never the KYC level: only the value
  // true grants it; false, a missing field, a missing or malformed `capabilities` and any other value refuse it (even
  // at KYC level 50), and a true capability grants it at any level.
  it.each([
    ['true at a low level', 20, { canRequestPersonalIban: true }, 'Frick'],
    ['false at level 50', 50, { canRequestPersonalIban: false }, undefined],
    ['missing at level 50', 50, { screeningNoticeRequired: false }, undefined],
    ['without capabilities at level 50', 50, undefined, undefined],
    ['not an object at level 50', 50, 'yes', undefined],
    ['null at level 50', 50, null, undefined],
    ['another value at level 50', 50, { canRequestPersonalIban: 'true' }, undefined],
  ])('reads the Bank Frick choice from the capability: %s', async (_, level, caps, target) => {
    mockUser = { accountId: 7, kyc: { level }, capabilities: caps };
    mockSelection = { customerIdentity: 7, hasAuthenticatedCustomer: true };
    mockReceiveFor.mockImplementation((data: { exactPrice?: boolean }) =>
      Promise.resolve(quoteOf({ isPersonalIban: true, bank: 'Yapeal', exactPrice: data.exactPrice === true })),
    );
    const { result } = renderHook(() => useWalletBuyQuote('Bitcoin' as never));
    await settle();
    expect(result.current.providerSwitchTarget).toBe(target);
    // No automatic Bank Frick default without the capability.
    if (target === undefined) {
      expect(mockReceiveFor).not.toHaveBeenCalledWith(expect.objectContaining({ personalIbanProvider: 'Frick' }));
    }
  });

  // Bank Frick only with the API's capability, on every way it is chosen: the link's selector and a held switch ask for
  // no personal IBAN without it (also while it is missing), and the page says so with the fallback hint; with it, they
  // ask for Bank Frick.
  it.each([
    ['the link selector', () => frickLink(false)],
    ['a held switch', () => (mockUser = { accountId: 7, kyc: { level: 50 }, capabilities: capabilities(false) })],
  ])('asks for no Bank Frick by %s without the capability, with the hint', async (way, arrange) => {
    arrange();
    mockSelection = { ...mockSelection, customerIdentity: 7, hasAuthenticatedCustomer: true };
    const { result } = renderHook(() => useWalletBuyQuote('Bitcoin' as never));
    await settle();
    if (way === 'a held switch') {
      act(() => result.current.switchProvider('Frick' as never));
      await settle();
    }
    expect(mockReceiveFor).not.toHaveBeenCalledWith(expect.objectContaining({ personalIbanProvider: 'Frick' }));
    expect(withoutProvider(mockReceiveFor.mock.calls)).toBe(true);
    expect(result.current.personalIbanFallbackHint).toBe(true);
    expect(result.current.state).toMatchObject({ kind: 'quote', final: true, provider: undefined });
    // Nothing was refused: no fallback was counted.
    expect(result.current.personalIbanFallbacks).toBe(0);
  });

  it.each([
    ['the link selector', () => frickLink(true)],
    ['a held switch', () => (mockUser = { accountId: 7, kyc: { level: 50 }, capabilities: capabilities(true) })],
  ])('asks for Bank Frick by %s with the capability true', async (way, arrange) => {
    arrange();
    mockSelection = { ...mockSelection, customerIdentity: 7, hasAuthenticatedCustomer: true };
    const { result } = renderHook(() => useWalletBuyQuote('Bitcoin' as never));
    await settle();
    if (way === 'a held switch') {
      act(() => result.current.switchProvider('Frick' as never));
      await settle();
    }
    expect(mockReceiveFor).toHaveBeenLastCalledWith(
      expect.objectContaining({ personalIbanProvider: 'Frick', exactPrice: true }),
    );
    expect(result.current.personalIbanFallbackHint).toBe(false);
  });

  // The capabilities come from the user of the current session (session-user.context.tsx), not from the SDK's user: the
  // SDK's user of a session left behind grants nothing, and none is granted while the current one is not loaded.
  it('grants no Bank Frick from the SDK user of a previous session while the current session has no user', async () => {
    // The SDK still hands out the previous session's user with the capability; the current session's is not loaded.
    frickLink(true);
    mockSessionUser = undefined;
    const { result } = renderHook(() => useWalletBuyQuote('Bitcoin' as never));
    await settle();
    expect(mockReceiveFor).not.toHaveBeenCalledWith(expect.objectContaining({ personalIbanProvider: 'Frick' }));
    // Not decided yet: nothing payable, and no note before the answer of the session's user.
    expect(result.current.providerPending).toBe(true);
    expect(result.current.personalIbanFallbackHint).toBe(false);
  });

  it('grants Bank Frick once the current session has its user with the capability', async () => {
    frickLink(false);
    mockSessionUser = { accountId: 7, kyc: { level: 50 }, capabilities: capabilities(true) };
    const { result } = renderHook(() => useWalletBuyQuote('Bitcoin' as never));
    await settle();
    expect(mockReceiveFor).toHaveBeenCalledWith(expect.objectContaining({ personalIbanProvider: 'Frick' }));
    expect(result.current.personalIbanFallbackHint).toBe(false);
  });

  // A refused quote that asked for a personal IBAN (here the link's selector), with any code or none (owner decision
  // of 2026-12-23): the buy asks once again without a personal IBAN and shows the general hint; the text of the refusal
  // is never read.
  it.each([
    ['with the code KycRequired', { ...apiError('KycRequired', 400), code: 'KycRequired' }],
    ['with another code', { ...apiError('Payment method not allowed', 400), code: 'PaymentMethodNotAllowed' }],
    ['without a code', apiError('PersonalIbanProviderNotAvailable', 400)],
    ['without a code or a text', apiError(undefined, 404)],
    ['with 499', apiError('Client closed', 499)],
  ])('falls back from a refused personal IBAN %s, once, with the hint', async (_, error) => {
    frickLink(true);
    mockReceiveFor.mockRejectedValueOnce(error);
    const { result } = renderHook(() => useWalletBuyQuote('Bitcoin' as never));
    await settle();
    expect(mockReceiveFor).toHaveBeenNthCalledWith(1, expect.objectContaining({ personalIbanProvider: 'Frick' }));
    await settle();
    // The requests after the refusal carry no personal IBAN, and their answer shows.
    expect(mockReceiveFor).toHaveBeenCalledTimes(4);
    expect(withoutProvider(mockReceiveFor.mock.calls.slice(2))).toBe(true);
    expect(result.current.personalIbanFallbackHint).toBe(true);
    expect(result.current.personalIbanFallbacks).toBe(1);
    expect(result.current.state).toMatchObject({ kind: 'quote', final: true });
  });

  it('falls back only once: a refusal of the request without a personal IBAN reads by its code or shows', async () => {
    frickLink(true);
    mockReceiveFor
      .mockRejectedValueOnce(apiError('PersonalIbanIssuanceFailed', 400))
      .mockRejectedValueOnce(apiError('PersonalIbanIssuanceFailed', 400))
      .mockRejectedValueOnce({ ...apiError('KycRequired', 400), code: 'KycRequired' });
    const { result } = renderHook(() => useWalletBuyQuote('Bitcoin' as never));
    await settle();
    await settle();
    expect(result.current.state).toMatchObject({ kind: 'kyc', error: 'KycRequired' });
    expect(result.current.personalIbanFallbackHint).toBe(true);
    // Both refusals of the first run made one fallback.
    expect(result.current.personalIbanFallbacks).toBe(1);
    expect(mockReceiveFor).toHaveBeenCalledTimes(4);

    // Refused again without a code: the API's message, no further fallback.
    mockReceiveFor.mockRejectedValueOnce(apiError('Asset not found', 400));
    act(() => result.current.retry());
    await settle();
    expect(result.current.state).toEqual({ kind: 'error', message: 'Asset not found', unreachable: false });
    expect(mockReceiveFor).toHaveBeenCalledTimes(6);
    expect(withoutProvider(mockReceiveFor.mock.calls.slice(2))).toBe(true);
    expect(result.current.personalIbanFallbacks).toBe(1);
  });

  // Neither a login refused (401), nor a server fault, nor no answer falls back: they read as before.
  it.each([
    ['401', apiError('Unauthorized', 401), { kind: 'expired' }],
    [
      '500',
      apiError('Internal server error', 500),
      { kind: 'error', message: 'Internal server error', unreachable: true },
    ],
    [
      'no status',
      apiError('Failed to fetch', undefined),
      { kind: 'error', message: 'Failed to fetch', unreachable: true },
    ],
  ])('does not fall back from a personal IBAN refused with %s', async (_, error, state) => {
    frickLink(true);
    mockReceiveFor.mockRejectedValueOnce(error);
    const { result } = renderHook(() => useWalletBuyQuote('Bitcoin' as never));
    await settle();
    await settle();
    expect(result.current.state).toEqual(state);
    expect(mockReceiveFor).toHaveBeenCalledTimes(2);
    expect(result.current.personalIbanFallbackHint).toBe(false);
  });

  it('needs an acknowledgement for an unverifiable personal IBAN answer and drops it on continue', async () => {
    frickLink(true);
    mockReceiveFor.mockImplementation((data: { personalIbanProvider?: string; exactPrice?: boolean }) =>
      Promise.resolve(
        quoteOf({ isPersonalIban: data.personalIbanProvider === 'Frick', exactPrice: data.exactPrice === true }),
      ),
    );
    const { result } = renderHook(() => useWalletBuyQuote('Bitcoin' as never));
    await settle();
    expect(result.current.personalIbanVerificationFailed).toBe(true);
    expect(result.current.needsPersonalIbanAcknowledgement).toBe(true);
    act(() => result.current.continueWithoutPersonalIban());
    await settle();
    expect(mockReceiveFor).toHaveBeenLastCalledWith(expect.not.objectContaining({ personalIbanProvider: 'Frick' }));
    expect(result.current.needsPersonalIbanAcknowledgement).toBe(false);

    // A Yapeal selector whose answer is no Yapeal IBAN fails verification too.
    act(() => result.current.switchProvider('Yapeal' as never));
    await settle();
    expect(result.current.personalIbanVerificationFailed).toBe(true);
  });

  // Bank Frick only for a currency GET /v1/fiat marks personalIbanAvailable: true, as on the app's buy page (the shared
  // personal-iban-choice.ts): by the link, the account's default and a switch. A currency marked false and one without
  // the flag ask for no personal IBAN. If the API still refuses, the buy falls back once without one, with the hint.
  const LISTED = { name: 'SEK', sellable: true, personalIbanAvailable: true };
  const DECLINED = { name: 'GBP', sellable: true, personalIbanAvailable: false };
  const UNFLAGGED = { name: 'NOK', sellable: true };
  function only(currency: { name: string }) {
    mockBuyCurrencies = [currency];
    mockFiatCurrencies = [CHF, EUR, LISTED, DECLINED, UNFLAGGED];
  }

  it('asks Bank Frick for a currency of the API list, and falls back once on its refusal', async () => {
    only(LISTED);
    frickLink(true);
    mockReceiveFor.mockRejectedValueOnce(apiError('Personal IBAN not available for SEK', 400));
    const { result } = renderHook(() => useWalletBuyQuote('Bitcoin' as never));
    await settle();
    expect(result.current.personalIbanCurrencies).toEqual(['CHF', 'EUR', 'SEK']);
    expect(mockReceiveFor).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ currency: LISTED, personalIbanProvider: 'Frick' }),
    );
    await settle();
    expect(withoutProvider(mockReceiveFor.mock.calls.slice(2))).toBe(true);
    expect(result.current.personalIbanFallbackHint).toBe(true);
    expect(result.current.needsPersonalIbanAcknowledgement).toBe(false);
    expect(result.current.state).toMatchObject({ kind: 'quote', final: true, provider: undefined });
  });

  it.each([
    ['marked false', DECLINED],
    ['without the flag', UNFLAGGED],
  ])('asks no Bank Frick for a currency %s, and asks to acknowledge the link', async (_, currency) => {
    only(currency);
    frickLink(true);
    mockReceiveFor.mockImplementation((data: { exactPrice?: boolean; amount: number }) =>
      Promise.resolve(quoteOf({ amount: data.amount, currency, exactPrice: data.exactPrice === true })),
    );
    const { result } = renderHook(() => useWalletBuyQuote('Bitcoin' as never));
    await settle();
    await settle();
    expect(withoutProvider(mockReceiveFor.mock.calls)).toBe(true);
    expect(result.current.personalIbanFallbackHint).toBe(false);
    expect(result.current.needsPersonalIbanAcknowledgement).toBe(true);
    expect(result.current.personalIbanVerificationFailed).toBe(false);
  });

  // The real API refuses a bank transfer in a currency without a personal IBAN also without a provider
  // (PersonalIbanCurrencyNotSupported): the notice of the link's selector comes before the offer and does not depend on
  // its answer; after "Continue without personal IBAN" the API's answer shows, its refusal too.
  it('asks to acknowledge the link before the offer for a currency outside the API list, then shows the refusal', async () => {
    only(DECLINED);
    frickLink(true);
    const refusal = deferred<unknown>();
    mockReceiveFor.mockReturnValueOnce(refusal.promise).mockReturnValueOnce(new Promise(() => undefined));
    const { result } = renderHook(() => useWalletBuyQuote('Bitcoin' as never));
    await settle();
    expect(result.current.state).toEqual({ kind: 'loading' });
    expect(result.current.needsPersonalIbanAcknowledgement).toBe(true);
    await act(async () => refusal.reject({ ...apiError('Personal IBAN is not supported', 400) }));
    expect(result.current.state).toEqual({
      kind: 'error',
      message: 'Personal IBAN is not supported',
      unreachable: false,
    });
    expect(result.current.needsPersonalIbanAcknowledgement).toBe(true);
    expect(withoutProvider(mockReceiveFor.mock.calls)).toBe(true);

    act(() => result.current.continueWithoutPersonalIban());
    expect(result.current.needsPersonalIbanAcknowledgement).toBe(false);
    expect(result.current.state).toMatchObject({ kind: 'error', message: 'Personal IBAN is not supported' });
    // The same request: nothing is asked again.
    expect(mockReceiveFor).toHaveBeenCalledTimes(2);
  });

  // No notice before the offer for an unrecognized selector (its own notice), nor while the API's list is unknown.
  it.each([
    ['an unrecognized selector', () => (mockSelection = { ...mockSelection, requestedPersonalIban: 'Revolut' })],
    ['the list not loaded', () => (mockFiatCurrencies = null)],
  ])('asks no acknowledgement before the offer with %s', async (_, arrange) => {
    only(DECLINED);
    frickLink(true);
    arrange();
    mockReceiveFor.mockImplementation(() => new Promise(() => undefined));
    const { result } = renderHook(() => useWalletBuyQuote('Bitcoin' as never));
    await settle();
    expect(result.current.needsPersonalIbanAcknowledgement).toBe(false);
  });

  // Bank Frick next to a verified Yapeal answer only for a currency of the API's list, the check the request makes.
  it('offers no Bank Frick next to a verified Yapeal answer for a currency outside the API list', async () => {
    only(DECLINED);
    mockUser = { accountId: 7, kyc: { level: 50 }, capabilities: capabilities(true) };
    mockSelection = { customerIdentity: 7, hasAuthenticatedCustomer: true };
    mockReceiveFor.mockImplementation((data: { exactPrice?: boolean }) =>
      Promise.resolve(
        quoteOf({ currency: DECLINED, isPersonalIban: true, bank: 'Yapeal', exactPrice: data.exactPrice === true }),
      ),
    );
    const { result } = renderHook(() => useWalletBuyQuote('Bitcoin' as never));
    await settle();
    expect(result.current.state).toMatchObject({ kind: 'quote', final: true });
    expect(result.current.providerSwitchTarget).toBeUndefined();
  });

  it('asks no Bank Frick while the list of GET /v1/fiat has not loaded', async () => {
    only(LISTED);
    mockFiatCurrencies = null;
    mockUser = { accountId: 7, kyc: { level: 50 }, capabilities: capabilities(true) };
    mockSelection = { customerIdentity: 7, hasAuthenticatedCustomer: true };
    const { result } = renderHook(() => useWalletBuyQuote('Bitcoin' as never));
    await settle();
    act(() => result.current.switchProvider('Frick' as never));
    await settle();
    expect(result.current.personalIbanCurrencies).toBeUndefined();
    expect(withoutProvider(mockReceiveFor.mock.calls)).toBe(true);
  });

  // A link's selector does not wait for GET /v1/fiat: the quote goes without a provider, and its answer asks to
  // acknowledge the link while the list is still unknown (the page then shows the sentence without the API's list).
  it('asks to acknowledge the link while the list of GET /v1/fiat has not loaded', async () => {
    only(LISTED);
    mockFiatCurrencies = null;
    frickLink(true);
    const { result } = renderHook(() => useWalletBuyQuote('Bitcoin' as never));
    await settle();
    await settle();
    expect(withoutProvider(mockReceiveFor.mock.calls)).toBe(true);
    expect(result.current.personalIbanCurrencies).toBeUndefined();
    expect(result.current.needsPersonalIbanAcknowledgement).toBe(true);
    expect(result.current.personalIbanVerificationFailed).toBe(false);
  });

  it.each([
    [
      'the account default',
      () => {
        mockUser = { accountId: 7, kyc: { level: 50 }, capabilities: capabilities(true) };
        mockSelection = { customerIdentity: 7, hasAuthenticatedCustomer: true };
        // The default applies to a holder of a Yapeal IBAN of the currency.
        mockRows = {
          activePersonalIbans: [{ ...YAPEAL_ROW, currency: 'SEK' }],
          personalIbanRowsSettled: true,
          userLoadTimedOut: false,
        };
      },
      undefined,
    ],
    [
      'a switch',
      () => {
        mockUser = { accountId: 7, kyc: { level: 50 }, capabilities: capabilities(true) };
        mockSelection = { customerIdentity: 7, hasAuthenticatedCustomer: true };
      },
      'Frick',
    ],
  ])('asks Bank Frick for a currency of the API list by %s', async (_, arrange, switchTo) => {
    only(LISTED);
    arrange();
    const { result } = renderHook(() => useWalletBuyQuote('Bitcoin' as never));
    await settle();
    if (switchTo) {
      expect(withoutProvider(mockReceiveFor.mock.calls)).toBe(true);
      act(() => result.current.switchProvider(switchTo as never));
      await settle();
    }
    expect(mockReceiveFor).toHaveBeenLastCalledWith(
      expect.objectContaining({ currency: LISTED, personalIbanProvider: 'Frick', exactPrice: true }),
    );
    expect(result.current.personalIbanFallbackHint).toBe(false);
  });

  describe('confirm', () => {
    async function ready() {
      const hook = renderHook(() => useWalletBuyQuote('Bitcoin' as never));
      await settle();
      return hook;
    }
    const buy = quoteOf({ id: 42 }) as never;

    it('confirms the quote once', async () => {
      const { result } = await ready();
      mockConfirmFor.mockResolvedValueOnce(undefined);
      await act(async () => {
        await expect(result.current.confirm(buy)).resolves.toBe('confirmed');
      });
      expect(mockConfirmFor).toHaveBeenCalledWith(42);
    });

    it('reports a quote confirmed before as earlier, not as a new confirmation', async () => {
      const { result } = await ready();
      mockConfirmFor.mockRejectedValueOnce(alreadyConfirmed());
      await act(async () => {
        await expect(result.current.confirm(buy)).resolves.toBe('earlier');
      });
    });

    // Every 400 ends the quote (confirmBuy answers 400 only for a quote that is not valid or expired), whatever its text
    // and without a code; so does a 404.
    it.each([
      ['an expired quote', apiError('Transaction request is expired', 400)],
      ['a quote that is not valid', apiError('Transaction request is not valid', 400)],
      ['a 400 without a code and another text', apiError('Bad request', 400)],
      ['a 400 without a text', apiError(undefined, 400)],
      ['a quote that is gone', apiError('Transaction request not found', 404)],
    ])('calls %s dead and never confirms it again', async (_, error) => {
      const { result } = await ready();
      mockConfirmFor.mockRejectedValueOnce(error);
      let outcome: string | undefined;
      await act(async () => {
        outcome = await result.current.confirm(buy);
      });
      expect(outcome).toBe('dead');
      expect(result.current.deadQuotes).toEqual([42]);
      expect(result.current.confirmError).toBeUndefined();
      await act(async () => {
        outcome = await result.current.confirm(buy);
      });
      expect(outcome).toBe('dead');
      expect(mockConfirmFor).toHaveBeenCalledTimes(1);
    });

    it('reports another refusal', async () => {
      const { result } = await ready();
      mockConfirmFor.mockRejectedValueOnce(apiError(undefined, 500));
      let outcome: string | undefined;
      await act(async () => {
        outcome = await result.current.confirm(buy);
      });
      expect(outcome).toBe('failed');
      expect(result.current.confirmError).toBe('Unknown error');
      // The error belongs to the quote it came for.
      expect(result.current.confirmErrorQuoteId).toBe(42);
      mockConfirmFor.mockRejectedValueOnce(apiError('Forbidden', 403));
      await act(async () => {
        outcome = await result.current.confirm(buy);
      });
      expect(outcome).toBe('failed');
      expect(result.current.confirmError).toBe('Forbidden');
      // A confirmation of another quote clears it and names its own id.
      mockConfirmFor.mockRejectedValueOnce(apiError('Other', 422));
      await act(async () => {
        await result.current.confirm(quoteOf({ id: 43 }) as never);
      });
      expect(result.current.confirmError).toBe('Other');
      expect(result.current.confirmErrorQuoteId).toBe(43);
    });

    // The deadline ends only the page's wait: the request is still watched, and its late definite answer goes to the
    // `onLate` of exactly that attempt; an answer in time, or a late one that is no definite result, never does.
    it.each([
      ['a 200', undefined, 'confirmed'],
      ['a 409 confirmed already', alreadyConfirmed(), 'earlier'],
      ['a 400 expired', apiError('Transaction request is expired', 400), 'dead'],
    ])('passes %s that comes after the deadline to the attempt', async (_, error, expected) => {
      const { result } = await ready();
      const answer = deferred<void>();
      mockConfirmFor.mockReturnValueOnce(answer.promise);
      const onLate = jest.fn();
      let pending: Promise<string> | undefined;
      act(() => {
        pending = result.current.confirm(buy, onLate);
      });
      await act(async () => {
        jest.advanceTimersByTime(CONFIRM_TIMEOUT_MS);
      });
      await expect(pending).resolves.toBe('unknown');
      expect(onLate).not.toHaveBeenCalled();
      await act(async () => (error ? answer.reject(error) : answer.resolve()));
      expect(onLate).toHaveBeenCalledWith(expected);
      expect(onLate).toHaveBeenCalledTimes(1);
      if (expected === 'dead') expect(result.current.deadQuotes).toEqual([42]);
    });

    // The first attempt gets no answer in time, Check again finds the quote dead in time, then the first attempt's 400
    // comes late: the quote is named dead once, never twice.
    it('names a quote dead once when the late 400 of an earlier attempt follows a 400 in time', async () => {
      const { result } = await ready();
      const first = deferred<void>();
      mockConfirmFor.mockReturnValueOnce(first.promise);
      const onLate = jest.fn();
      let pending: Promise<string> | undefined;
      act(() => {
        pending = result.current.confirm(buy, onLate);
      });
      await act(async () => {
        jest.advanceTimersByTime(CONFIRM_TIMEOUT_MS);
      });
      await expect(pending).resolves.toBe('unknown');
      mockConfirmFor.mockRejectedValueOnce(apiError('Transaction request is expired', 400));
      await act(async () => {
        await expect(result.current.confirm(buy)).resolves.toBe('dead');
      });
      expect(result.current.deadQuotes).toEqual([42]);
      await act(async () => first.reject(apiError('Transaction request is expired', 400)));
      expect(onLate).toHaveBeenCalledWith('dead');
      expect(result.current.deadQuotes).toEqual([42]);
    });

    it('passes no late answer that is no definite result, nor one that came in time', async () => {
      const { result } = await ready();
      const answer = deferred<void>();
      mockConfirmFor.mockReturnValueOnce(answer.promise);
      const onLate = jest.fn();
      let pending: Promise<string> | undefined;
      act(() => {
        pending = result.current.confirm(buy, onLate);
      });
      await act(async () => {
        jest.advanceTimersByTime(CONFIRM_TIMEOUT_MS);
      });
      await expect(pending).resolves.toBe('unknown');
      await act(async () => answer.reject(apiError('Internal server error', 500)));
      expect(onLate).not.toHaveBeenCalled();
      expect(result.current.confirmError).toBeUndefined();

      mockConfirmFor.mockResolvedValueOnce(undefined);
      const inTime = jest.fn();
      await act(async () => {
        await expect(result.current.confirm(buy, inTime)).resolves.toBe('confirmed');
      });
      expect(inTime).not.toHaveBeenCalled();
    });

    // A gateway in front of the API answered (502, 503, 504): the API may have stored the confirmation, so the result
    // is unknown and Check again confirms the same quote id. Other server errors stay failures.
    it.each([502, 503, 504])('calls a confirmation answered %s by a gateway unknown', async (status) => {
      const { result } = await ready();
      mockConfirmFor.mockRejectedValueOnce(apiError('Bad Gateway', status));
      let outcome: string | undefined;
      await act(async () => {
        outcome = await result.current.confirm(buy);
      });
      expect(outcome).toBe('unknown');
      expect(result.current.confirmError).toBeUndefined();
      mockConfirmFor.mockRejectedValueOnce(alreadyConfirmed());
      await act(async () => {
        outcome = await result.current.confirm(buy);
      });
      expect(outcome).toBe('earlier');
      expect(mockConfirmFor).toHaveBeenNthCalledWith(2, 42);
    });

    // Only the code TRANSACTION_REQUEST_ALREADY_CONFIRMED makes a 409 `earlier`; the text is never read. Every other 409
    // (the API changed no row, which has no code; the old text of a confirmed quote without its code; any other
    // conflict) says nothing sure about the quote, so the result is unknown and the same quote may be confirmed again.
    it.each([
      ['a 409 deactivated without a code', apiError('Transaction request is deactivated', 409)],
      [
        'a 409 with the text of a confirmed quote but without its code',
        apiError('Transaction request is already confirmed', 409),
      ],
      ['a 409 with another text', apiError('Some other conflict', 409)],
      ['a 409 with another code', { ...apiError('Conflict', 409), code: 'SOMETHING_ELSE' }],
    ])('calls %s unknown, never earlier', async (_, error) => {
      const { result } = await ready();
      mockConfirmFor.mockRejectedValueOnce(error);
      let outcome: string | undefined;
      await act(async () => {
        outcome = await result.current.confirm(buy);
      });
      expect(outcome).toBe('unknown');
      expect(result.current.confirmError).toBeUndefined();
      expect(result.current.deadQuotes).toEqual([]);
      // The same quote may be confirmed again.
      mockConfirmFor.mockResolvedValueOnce(undefined);
      await act(async () => {
        outcome = await result.current.confirm(buy);
      });
      expect(outcome).toBe('confirmed');
      expect(mockConfirmFor).toHaveBeenNthCalledWith(2, 42);
    });

    // Buying paused (503 with the code TRANSACTIONS_PAUSED) is a refusal before any confirmation: a failure with the
    // API's message, not a gateway. A 503 without that code stays unknown (the gateway case above).
    it('calls a paused buy a failure with its message, and a 503 without that code unknown', async () => {
      const { result } = await ready();
      const paused = {
        ...apiError('Transactions are temporarily paused. Your account, KYC and support remain available.', 503),
        code: 'TRANSACTIONS_PAUSED',
      };
      mockConfirmFor.mockRejectedValueOnce(paused);
      let outcome: string | undefined;
      await act(async () => {
        outcome = await result.current.confirm(buy);
      });
      expect(outcome).toBe('failed');
      expect(result.current.confirmError).toBe(
        'Transactions are temporarily paused. Your account, KYC and support remain available.',
      );
      expect(result.current.confirmErrorQuoteId).toBe(42);

      mockConfirmFor.mockRejectedValueOnce(apiError('Service Unavailable', 503));
      await act(async () => {
        outcome = await result.current.confirm(buy);
      });
      expect(outcome).toBe('unknown');
    });

    // The code of a paused buy counts only with the status 503 the API sends it with: on a 502 or 504 the gateway's
    // unknown result stays, on a 409 it reads as every 409 without the code of a confirmed quote.
    it.each([
      [502, 'unknown'],
      [504, 'unknown'],
      [409, 'unknown'],
      [500, 'failed'],
    ])('reads the code of a paused buy on status %p as that status', async (status, expected) => {
      const { result } = await ready();
      mockConfirmFor.mockRejectedValueOnce({ ...apiError('Paused', status), code: 'TRANSACTIONS_PAUSED' });
      let outcome: string | undefined;
      await act(async () => {
        outcome = await result.current.confirm(buy);
      });
      expect(outcome).toBe(expected);
    });

    // A confirmation whose request got no answer at all may have reached the server and confirmed the quote: its result
    // is unknown, never a plain failure that would offer the same transfer again.
    it.each([
      ['without a status', apiError('Failed to fetch', undefined)],
      ['with status 0', apiError('Failed to fetch', 0)],
      ['without an error object', undefined],
    ])('calls a confirmation without an answer %s unknown', async (_, error) => {
      const { result } = await ready();
      mockConfirmFor.mockRejectedValueOnce(error);
      let outcome: string | undefined;
      await act(async () => {
        outcome = await result.current.confirm(buy);
      });
      expect(outcome).toBe('unknown');
      expect(result.current.confirmError).toBeUndefined();
      expect(result.current.deadQuotes).toEqual([]);
    });

    it('runs one confirmation of a quote at a time', async () => {
      const { result } = await ready();
      const late = deferred<void>();
      mockConfirmFor.mockReturnValueOnce(late.promise);
      let first: Promise<string> | undefined;
      act(() => {
        first = result.current.confirm(buy);
      });
      await expect(result.current.confirm(buy)).resolves.toBe('busy');
      expect(mockConfirmFor).toHaveBeenCalledTimes(1);
      await act(async () => late.resolve());
      await expect(first).resolves.toBe('confirmed');
    });

    // A confirmation without an answer never holds the page: after the deadline its result is unknown, the same quote
    // may be confirmed again (the API answers that it is confirmed already), and a late answer changes nothing.
    it('says the result is unknown when no answer comes in time, and confirms the same quote again', async () => {
      const { result } = await ready();
      const late = deferred<void>();
      mockConfirmFor.mockReturnValueOnce(late.promise);
      let pending: Promise<string> | undefined;
      act(() => {
        pending = result.current.confirm(buy);
      });
      await act(async () => {
        jest.advanceTimersByTime(CONFIRM_TIMEOUT_MS - 1);
      });
      let settledEarly = false;
      void pending?.then(() => (settledEarly = true));
      await act(async () => undefined);
      expect(settledEarly).toBe(false);
      await act(async () => {
        jest.advanceTimersByTime(1);
      });
      await expect(pending).resolves.toBe('unknown');

      mockConfirmFor.mockRejectedValueOnce(alreadyConfirmed());
      await act(async () => {
        await expect(result.current.confirm(buy)).resolves.toBe('earlier');
      });
      expect(mockConfirmFor).toHaveBeenNthCalledWith(2, 42);
      await act(async () => late.resolve());
      expect(result.current.confirmError).toBeUndefined();
    });
  });
});
