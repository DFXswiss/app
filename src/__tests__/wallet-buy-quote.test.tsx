import { act, renderHook } from '@testing-library/react';

const mockReceiveFor = jest.fn();
const mockConfirmFor = jest.fn();
const mockReceiveEstimate = jest.fn();
const mockGetAssets = jest.fn();
let mockBuyCurrencies: unknown[] | undefined;
let mockFiatCurrencies: unknown[] | null;
let mockAssetsLoading = false;
let mockAssetMap = new Map<string, unknown>([['x', {}]]);
let mockUser: { accountId: number; kyc: { level: number } } | undefined;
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

jest.mock('@dfx.swiss/react', () => ({
  AssetCategory: { PUBLIC: 'Public', PRIVATE: 'Private' },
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
    EMAIL_REQUIRED: 'EmailRequired',
  },
  VirtualIbanStatus: { ACTIVE: 'Active' },
  useApi: () => ({ call: jest.fn() }),
  useAssetContext: () => ({ assets: mockAssetMap, assetsLoading: mockAssetsLoading, getAssets: mockGetAssets }),
  useBuy: () => ({ currencies: mockBuyCurrencies, receiveFor: mockReceiveFor, confirmFor: mockConfirmFor }),
  useFiat: () => ({
    getCurrency: (list: { name: string }[], name?: string) => list.find((item) => item.name === name),
    getDefaultCurrency: (list: { name: string }[]) => list[0],
  }),
  useFiatContext: () => ({ currencies: mockFiatCurrencies }),
  useUserContext: () => ({ user: mockUser, isUserLoading: mockUserLoading }),
}));

jest.mock('../contexts/settings.context', () => ({ useSettingsContext: () => ({ currency: mockPrefCurrency }) }));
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
  DEFAULT_BUY_AMOUNT,
  QUOTE_DEBOUNCE_MS,
  useWalletBuyQuote,
} from '../components/home/wallet-buy/use-wallet-buy-quote';

const CHF = { name: 'CHF', sellable: true };
const EUR = { name: 'EUR', sellable: true };
const USD = { name: 'USD', sellable: false };
const BTC = { name: 'BTC', uniqueName: 'BitcoinRegtest/BTC', category: 'Public' };
const PRIVATE = { name: 'P', uniqueName: 'BitcoinRegtest/P', category: 'Private' };
const ETH = { name: 'ETH', uniqueName: 'BitcoinRegtest/ETH', category: 'Public' };

const YAPEAL_ROW = { bank: 'Yapeal', currency: 'CHF', active: true, acceptsPayments: true };

function quoteOf(overrides: Record<string, unknown> = {}) {
  return { id: 1, amount: 100, currency: CHF, asset: BTC, estimatedAmount: 0.001, ...overrides };
}

function apiError(message?: string, statusCode?: number) {
  return { message, statusCode };
}

// Settles the debounce and every pending answer.
async function settle(): Promise<void> {
  await act(async () => {
    jest.advanceTimersByTime(QUOTE_DEBOUNCE_MS);
  });
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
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
  mockBuyCurrencies = [CHF, EUR, USD];
  mockFiatCurrencies = [CHF, EUR];
  mockAssetsLoading = false;
  mockAssetMap = new Map([['x', {}]]);
  mockGetAssets.mockReturnValue([BTC, PRIVATE, ETH]);
  mockUser = { accountId: 7, kyc: { level: 30 } };
  mockUserLoading = false;
  mockWalletInitialized = true;
  mockSelection = { customerIdentity: 7, hasAuthenticatedCustomer: false };
  mockRows = { activePersonalIbans: [], personalIbanRowsSettled: true, userLoadTimedOut: false };
  mockPrefCurrency = undefined;
  FeatureFlags.buyPriceEstimate = true;
  mockReceiveEstimate.mockResolvedValue({ estimatedAmount: 0.5 });
  mockReceiveFor.mockImplementation((data: { exactPrice?: boolean; amount: number }) =>
    Promise.resolve(quoteOf({ amount: data.amount, exactPrice: data.exactPrice === true })),
  );
});

afterEach(() => {
  jest.useRealTimers();
});

describe('useWalletBuyQuote', () => {
  it('offers the public buyable assets of the chain and the sellable currencies, the settings currency first', async () => {
    mockPrefCurrency = { name: 'EUR' };
    const { result } = renderHook(() => useWalletBuyQuote('BitcoinRegtest' as never));
    expect(mockGetAssets).toHaveBeenCalledWith(['BitcoinRegtest'], { buyable: true, comingSoon: false });
    expect(result.current.assets).toEqual([BTC, ETH]);
    expect(result.current.assetsLoaded).toBe(true);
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

  it('has no assets while they load or none came, no currencies without a list, and stays idle without an amount', () => {
    mockAssetsLoading = true;
    mockBuyCurrencies = undefined;
    mockFiatCurrencies = null;
    mockGetAssets.mockReturnValue([]);
    const { result, rerender } = renderHook(() => useWalletBuyQuote('Bitcoin' as never));
    expect(result.current.assetsLoaded).toBe(false);
    expect(result.current.currencies).toEqual([]);
    expect(result.current.currency).toBeUndefined();
    expect(result.current.activeFiatNames).toBeUndefined();
    expect(result.current.state).toEqual({ kind: 'idle' });

    mockAssetsLoading = false;
    mockAssetMap = new Map();
    rerender();
    expect(result.current.assetsLoaded).toBe(false);

    mockBuyCurrencies = [CHF];
    mockGetAssets.mockReturnValue([BTC]);
    rerender();
    act(() => result.current.setAmount('0'));
    expect(result.current.state).toEqual({ kind: 'idle' });
  });

  it('quotes the settled amount by bank transfer, then its exact price', async () => {
    const { result } = renderHook(() => useWalletBuyQuote('Bitcoin' as never));
    await settle();
    expect(mockReceiveFor).toHaveBeenNthCalledWith(1, {
      amount: 100,
      currency: CHF,
      asset: BTC,
      paymentMethod: 'Bank',
    });
    expect(mockReceiveFor).toHaveBeenNthCalledWith(2, expect.objectContaining({ exactPrice: true }));
    expect(result.current.state).toEqual({
      kind: 'quote',
      buy: quoteOf({ exactPrice: true }),
      final: true,
      provider: undefined,
    });
    expect(result.current.needsPersonalIbanAcknowledgement).toBe(false);
    expect(result.current.showBank).toBe(false);
    expect(result.current.providerSwitchTarget).toBeUndefined();
    expect(result.current.personalIbanMismatch).toBe(false);
    expect(result.current.frickCurrencies).toEqual(['EUR', 'CHF']);

    // A retry asks again.
    act(() => result.current.retry());
    await settle();
    expect(mockReceiveFor).toHaveBeenCalledTimes(4);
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

  it.each([
    ['AmountTooLow', 'amount'],
    ['AmountTooHigh', 'amount'],
  ])('shows the limit of %p without an exact price', async (error, kind) => {
    mockReceiveFor.mockResolvedValueOnce(quoteOf({ error }));
    const { result } = renderHook(() => useWalletBuyQuote('Bitcoin' as never));
    await settle();
    expect(result.current.state).toMatchObject({ kind, error });
    expect(mockReceiveFor).toHaveBeenCalledTimes(1);
  });

  it('takes a provisional approval as an offer whatever its error', async () => {
    mockReceiveFor.mockResolvedValueOnce(quoteOf({ provisionalApproval: true, error: 'KycRequired' }));
    const { result } = renderHook(() => useWalletBuyQuote('Bitcoin' as never));
    await settle();
    expect(result.current.state).toMatchObject({ kind: 'quote', final: true });
  });

  it('takes an error the buy does not know as an offer', async () => {
    mockReceiveFor.mockResolvedValueOnce(quoteOf({ error: 'SomethingNew' }));
    const { result } = renderHook(() => useWalletBuyQuote('Bitcoin' as never));
    await settle();
    expect(result.current.state).toMatchObject({ kind: 'quote', final: true });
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

  it('loads no estimate with the switch off, for a restriction, after a failure or for an older amount', async () => {
    FeatureFlags.buyPriceEstimate = false;
    mockReceiveFor.mockResolvedValueOnce(quoteOf({ error: 'KycRequired' }));
    const { result } = renderHook(() => useWalletBuyQuote('Bitcoin' as never));
    await settle();
    expect(result.current.state).toEqual({ kind: 'kyc', error: 'KycRequired', message: undefined });
    expect(mockReceiveEstimate).not.toHaveBeenCalled();

    FeatureFlags.buyPriceEstimate = true;
    mockReceiveFor.mockResolvedValueOnce(quoteOf({ error: 'NationalityNotAllowed' }));
    act(() => result.current.setAmount('150'));
    await settle();
    expect(result.current.state).toEqual({ kind: 'kyc', error: 'NationalityNotAllowed', message: undefined });
    expect(mockReceiveEstimate).not.toHaveBeenCalled();

    mockReceiveFor.mockResolvedValueOnce(quoteOf({ error: 'LimitExceeded' }));
    mockReceiveEstimate.mockRejectedValueOnce(new Error('down'));
    act(() => result.current.setAmount('160'));
    await settle();
    expect(result.current.state).toEqual({ kind: 'kyc', error: 'LimitExceeded', message: undefined });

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
    expect(result.current.state).toEqual({
      kind: 'error',
      message: 'Unknown error',
      providerUnavailable: false,
      unreachable: true,
    });

    mockReceiveFor.mockRejectedValueOnce(apiError('Service Unavailable', 503));
    act(() => result.current.retry());
    await settle();
    expect(result.current.state).toMatchObject({ kind: 'error', unreachable: true });

    mockReceiveFor.mockRejectedValueOnce(apiError('Asset not found', 400));
    act(() => result.current.retry());
    await settle();
    expect(result.current.state).toEqual({
      kind: 'error',
      message: 'Asset not found',
      providerUnavailable: false,
      unreachable: false,
    });

    mockReceiveFor.mockRejectedValueOnce(apiError('LimitExceeded', 400));
    act(() => result.current.retry());
    await settle();
    expect(result.current.state).toMatchObject({ kind: 'kyc', error: 'LimitExceeded' });
  });

  it('waits for the personal IBAN rows of a verified account before the first quote', () => {
    mockUser = { accountId: 7, kyc: { level: 50 } };
    mockSelection = { customerIdentity: 7, hasAuthenticatedCustomer: true };
    mockRows = { activePersonalIbans: undefined, personalIbanRowsSettled: false, userLoadTimedOut: false };
    const { result, rerender } = renderHook(() => useWalletBuyQuote('Bitcoin' as never));
    act(() => {
      jest.advanceTimersByTime(QUOTE_DEBOUNCE_MS);
    });
    expect(result.current.state).toEqual({ kind: 'loading' });
    expect(mockReceiveFor).not.toHaveBeenCalled();

    // A user of another account is still loading.
    mockUser = { accountId: 8, kyc: { level: 50 } };
    rerender();
    expect(result.current.state).toEqual({ kind: 'loading' });
    mockUserLoading = true;
    mockRows = { activePersonalIbans: [], personalIbanRowsSettled: true, userLoadTimedOut: true };
    rerender();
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

  it('falls back from the automatic Bank Frick default when the server asks for KYC, with a hint', async () => {
    mockUser = { accountId: 7, kyc: { level: 50 } };
    mockSelection = { customerIdentity: 7, hasAuthenticatedCustomer: true };
    mockRows = { activePersonalIbans: [YAPEAL_ROW], personalIbanRowsSettled: true, userLoadTimedOut: false };
    mockReceiveFor.mockRejectedValueOnce(apiError('KycRequired', 400));
    const { result } = renderHook(() => useWalletBuyQuote('Bitcoin' as never));
    await settle();
    expect(mockReceiveFor).toHaveBeenNthCalledWith(1, expect.objectContaining({ personalIbanProvider: 'Frick' }));
    await settle();
    expect(mockReceiveFor).toHaveBeenNthCalledWith(2, expect.not.objectContaining({ personalIbanProvider: 'Frick' }));
    expect(result.current.frickFallbackHint).toBe(true);
    expect(result.current.state).toMatchObject({ kind: 'quote' });

    // The other provider when the Yapeal answer is verified; Frick when the Frick answer is.
    act(() => result.current.switchProvider('Frick' as never));
    mockReceiveFor.mockImplementation((data: { personalIbanProvider?: string }) =>
      Promise.resolve(
        quoteOf({
          isPersonalIban: true,
          bank: data.personalIbanProvider === 'Frick' ? 'Bank Frick' : 'Yapeal',
          name: 'DFX AG',
        }),
      ),
    );
    await settle();
    expect(result.current.frickFallbackHint).toBe(false);
    expect(result.current.showBank).toBe(true);
    expect(result.current.providerSwitchTarget).toBe('Yapeal');

    act(() => result.current.switchProvider('Yapeal' as never));
    await settle();
    expect(result.current.showBank).toBe(false);
    expect(result.current.providerSwitchTarget).toBe('Frick');
  });

  it('offers Bank Frick next to a verified Yapeal answer of a verified account', async () => {
    mockUser = { accountId: 7, kyc: { level: 50 } };
    mockSelection = { customerIdentity: 7, hasAuthenticatedCustomer: true };
    mockReceiveFor.mockImplementation(() => Promise.resolve(quoteOf({ isPersonalIban: true, bank: 'Yapeal' })));
    const { result } = renderHook(() => useWalletBuyQuote('Bitcoin' as never));
    await settle();
    expect(result.current.providerSwitchTarget).toBe('Frick');
  });

  it('asks for KYC with the personal IBAN sentence and names personal IBAN refusals', async () => {
    mockSelection = {
      requestedPersonalIban: 'Frick',
      personalIban: 'Frick',
      customerIdentity: 7,
      hasAuthenticatedCustomer: true,
    };
    mockReceiveFor.mockRejectedValueOnce(apiError('KycRequired', 400));
    const { result } = renderHook(() => useWalletBuyQuote('Bitcoin' as never));
    await settle();
    expect(result.current.state).toMatchObject({
      kind: 'kyc',
      error: 'KycRequired',
      message: 'Personal IBANs require KYC level 50.',
    });

    mockReceiveFor.mockRejectedValueOnce(apiError('PersonalIbanProviderNotAvailable', 400));
    act(() => result.current.retry());
    await settle();
    expect(result.current.state).toMatchObject({ kind: 'error', providerUnavailable: true, unreachable: false });

    mockReceiveFor.mockRejectedValueOnce(apiError('PersonalIbanIssuanceFailed', 400));
    act(() => result.current.retry());
    await settle();
    expect(result.current.state).toMatchObject({ kind: 'error', providerUnavailable: false });

    mockReceiveFor.mockRejectedValueOnce(apiError(undefined, 400));
    act(() => result.current.retry());
    await settle();
    expect(result.current.state).toMatchObject({ kind: 'error', message: 'Unknown error' });
  });

  it('needs an acknowledgement for an unverifiable personal IBAN answer and drops it on continue', async () => {
    mockSelection = {
      requestedPersonalIban: 'Frick',
      personalIban: 'Frick',
      customerIdentity: 7,
      hasAuthenticatedCustomer: true,
    };
    mockReceiveFor.mockImplementation((data: { personalIbanProvider?: string }) =>
      Promise.resolve(quoteOf({ isPersonalIban: data.personalIbanProvider === 'Frick' })),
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

  it('needs an acknowledgement for a selector the currency does not apply to, and shows the mismatch', async () => {
    mockBuyCurrencies = [{ name: 'GBP', sellable: true }, CHF];
    mockFiatCurrencies = [CHF, EUR, { name: 'GBP' }];
    mockSelection = {
      requestedPersonalIban: 'Frick',
      personalIban: 'Frick',
      customerIdentity: 7,
      hasAuthenticatedCustomer: true,
    };
    mockReceiveFor.mockImplementation(() => Promise.resolve(quoteOf({ currency: { name: 'GBP' } })));
    const { result } = renderHook(() => useWalletBuyQuote('Bitcoin' as never));
    await settle();
    expect(result.current.needsPersonalIbanAcknowledgement).toBe(true);
    expect(result.current.personalIbanMismatch).toBe(true);
    act(() => result.current.continueWithoutPersonalIban());
    expect(result.current.needsPersonalIbanAcknowledgement).toBe(false);

    // Another currency is another scope: the acknowledgement does not carry over to its (unverified) answer.
    act(() => result.current.setCurrency('CHF'));
    await settle();
    expect(result.current.needsPersonalIbanAcknowledgement).toBe(true);
  });

  it('confirms the final quote, takes an already confirmed one as confirmed and reports a refusal', async () => {
    const { result } = renderHook(() => useWalletBuyQuote('Bitcoin' as never));
    await settle();
    const buy = quoteOf({ id: 42 }) as never;

    mockConfirmFor.mockResolvedValueOnce(undefined);
    await expect(result.current.confirm(buy)).resolves.toBe('confirmed');
    expect(mockConfirmFor).toHaveBeenCalledWith(42);

    mockConfirmFor.mockRejectedValueOnce(apiError('Transaction request is already confirmed', 409));
    await expect(result.current.confirm(buy)).resolves.toBe('confirmed');

    mockConfirmFor.mockRejectedValueOnce(apiError('Transaction request is deactivated', 409));
    let outcome: string | undefined;
    await act(async () => {
      outcome = await result.current.confirm(buy);
    });
    expect(outcome).toBe('failed');
    expect(result.current.confirmError).toBe('Transaction request is deactivated');

    mockConfirmFor.mockRejectedValueOnce(apiError(undefined, 500));
    await act(async () => {
      outcome = await result.current.confirm(buy);
    });
    expect(result.current.confirmError).toBe('Unknown error');

    const late = deferred<void>();
    mockConfirmFor.mockReturnValueOnce(late.promise);
    let pending: Promise<string> | undefined;
    act(() => {
      pending = result.current.confirm(buy);
    });
    act(() => result.current.setAmount('120'));
    await act(async () => late.reject(apiError('late', 500)));
    await expect(pending).resolves.toBe('stale');
    await settle();
  });
});
