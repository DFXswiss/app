// useOrder: the order types, the balances, payment methods, currencies and addresses it offers, and how it fetches and
// judges a quote, including the quote error TaxResidenceRequired in both positions of its switch.

const mockGetBalances = jest.fn();
const mockNavigate = jest.fn();
let mockCurrencies: any[] | undefined;
let mockSession: any;
let mockAvailableBlockchains: string[] | undefined;

jest.mock('@dfx.swiss/react', () => ({
  FiatPaymentMethod: { BANK: 'Bank', INSTANT: 'Instant', CARD: 'Card' },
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
    PAYMENT_METHOD_NOT_ALLOWED: 'PaymentMethodNotAllowed',
    TRADING_NOT_ALLOWED: 'TradingNotAllowed',
    RECOMMENDATION_REQUIRED: 'RecommendationRequired',
    EMAIL_REQUIRED: 'EmailRequired',
    TAX_RESIDENCE_REQUIRED: 'TaxResidenceRequired',
  },
  Utils: { formatAmount: (amount: number) => `fmt:${amount}` },
  useBuy: () => ({ currencies: mockCurrencies }),
  useUserContext: () => ({ user: undefined }),
  useAuthContext: () => ({ session: mockSession }),
}));
jest.mock('src/config/labels', () => ({ addressLabel: (session: any) => `label:${session.address}` }));
jest.mock('src/contexts/app-handling.context', () => ({
  useAppHandlingContext: () => ({ isEmbedded: false, isDfxHosted: true }),
}));
jest.mock('src/contexts/settings.context', () => ({
  useSettingsContext: () => ({ translate: (_namespace: string, text: string) => text }),
}));
jest.mock('src/util/utils', () => ({ deepEqual: (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b) }));
jest.mock('src/hooks/app-params.hook', () => ({
  useAppParams: () => ({ wallet: undefined, availableBlockchains: mockAvailableBlockchains }),
}));
jest.mock('src/hooks/blockchain.hook', () => ({
  useBlockchain: () => ({ toString: (chain: string) => `chain:${chain}` }),
}));
jest.mock('src/hooks/navigation.hook', () => ({ useNavigation: () => ({ navigate: mockNavigate }) }));
jest.mock('src/hooks/tx-helper.hook', () => ({ useTxHelper: () => ({ getBalances: mockGetBalances }) }));

import { act, renderHook, waitFor } from '@testing-library/react';
import { FeatureFlags } from 'src/config/feature-flags';
import { OrderFormData, OrderType, Side, useOrder } from 'src/hooks/order.hook';

const BTC = { id: 1, name: 'BTC', blockchain: 'Bitcoin' } as any;
const ETH = { id: 2, name: 'ETH', blockchain: 'Ethereum' } as any;
const CHF = { id: 3, name: 'CHF' } as any;
const ACCOUNT = { iban: 'CH00' } as any;

function deferred<T>() {
  let resolve: (value: T) => void = () => undefined;
  let reject: (reason?: unknown) => void = () => undefined;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const order = (data: Partial<OrderFormData> = {}): OrderFormData => ({
  sourceAsset: CHF,
  targetAsset: BTC,
  sourceAmount: '100',
  targetAmount: '0.01',
  ...data,
});

const quote = (paymentInfo: Record<string, unknown> = {}) =>
  ({
    paymentInfo: {
      amount: 100,
      estimatedAmount: 0.002,
      sourceAsset: 'CHF',
      minVolume: 10,
      maxVolume: 1000,
      ...paymentInfo,
    },
  }) as any;

const initialSwitch = FeatureFlags.kycTaxResidence;

beforeEach(() => {
  jest.clearAllMocks();
  mockCurrencies = [
    { name: 'CHF', sellable: true, cardSellable: false, instantSellable: true },
    { name: 'EUR', sellable: false, cardSellable: true, instantSellable: false },
  ];
  mockSession = { address: '0xabc' };
  mockAvailableBlockchains = ['Bitcoin', 'Ethereum', 'Solana'];
  mockGetBalances.mockResolvedValue([{ asset: BTC, amount: 1 }]);
});

afterEach(() => {
  FeatureFlags.kycTaxResidence = initialSwitch;
});

describe('order types', () => {
  it.each([
    [OrderType.BUY, true, false, false],
    [OrderType.DEPOSIT, true, false, false],
    [OrderType.SELL, false, true, false],
    [OrderType.SWAP, false, false, true],
  ])('tells %s apart', (orderType, isBuy, isSell, isSwap) => {
    const { result } = renderHook(() => useOrder({ orderType }));
    expect(result.current).toMatchObject({ isBuy, isSell, isSwap });
  });
});

describe('balances', () => {
  it('asks nothing without a selected address', () => {
    renderHook(() => useOrder({ orderType: OrderType.BUY, targetAssets: [BTC] }));
    expect(mockGetBalances).not.toHaveBeenCalled();
  });

  it.each([
    ['a buy, its target assets', OrderType.BUY, { targetAssets: [BTC] }, [BTC]],
    ['a buy without target assets', OrderType.BUY, {}, []],
    ['a sale, its source assets', OrderType.SELL, { sourceAssets: [ETH] }, [ETH]],
    ['a sale without source assets', OrderType.SELL, {}, []],
    ['a swap, none', OrderType.SWAP, { sourceAssets: [BTC], targetAssets: [ETH] }, []],
  ])('asks the balances of %s for the selected address', async (_case, orderType, assets, expected) => {
    const { result } = renderHook(() => useOrder({ orderType, ...assets }));

    act(() => result.current.setSelectedAddress({ address: '0xabc', label: 'Bitcoin', chain: 'Bitcoin' as any }));

    await waitFor(() => expect(result.current.cryptoBalances).toEqual([{ asset: BTC, amount: 1 }]));
    expect(mockGetBalances).toHaveBeenCalledWith(expected, '0xabc', 'Bitcoin');
  });

  it('keeps an empty list when no balances come back', async () => {
    mockGetBalances.mockResolvedValue(undefined);
    const { result } = renderHook(() => useOrder({ orderType: OrderType.BUY, targetAssets: [BTC] }));

    act(() => result.current.setSelectedAddress({ address: '0xabc', label: 'Bitcoin' }));

    await waitFor(() => expect(mockGetBalances).toHaveBeenCalled());
    expect(result.current.cryptoBalances).toEqual([]);
  });
});

describe('payment methods and currencies', () => {
  it('offers the bank to a buy and a deposit, and nothing to a sale', () => {
    expect(
      renderHook(() => useOrder({ orderType: OrderType.BUY })).result.current.getAvailablePaymentMethods(),
    ).toEqual(['Bank']);
    expect(
      renderHook(() => useOrder({ orderType: OrderType.DEPOSIT })).result.current.getAvailablePaymentMethods(),
    ).toEqual(['Bank']);
    expect(
      renderHook(() => useOrder({ orderType: OrderType.SELL })).result.current.getAvailablePaymentMethods(),
    ).toEqual([]);
  });

  it('offers the currencies of each payment method', () => {
    const { result } = renderHook(() => useOrder({ orderType: OrderType.BUY }));

    expect(result.current.getAvailableCurrencies('Card' as any).map((c) => c.name)).toEqual(['EUR']);
    expect(result.current.getAvailableCurrencies('Instant' as any).map((c) => c.name)).toEqual(['CHF']);
    expect(result.current.getAvailableCurrencies('Bank' as any).map((c) => c.name)).toEqual(['CHF']);
    expect(result.current.getAvailableCurrencies().map((c) => c.name)).toEqual(['CHF']);
  });

  it('offers no currency before they are loaded', () => {
    mockCurrencies = undefined;
    const { result } = renderHook(() => useOrder({ orderType: OrderType.BUY }));
    expect(result.current.getAvailableCurrencies()).toEqual([]);
  });
});

describe('addresses', () => {
  it('offers the session address on each chain of the crypto assets, and a switch', () => {
    const { result } = renderHook(() => useOrder({ orderType: OrderType.BUY, targetAssets: [BTC, ETH] }));

    expect(result.current.addressItems).toEqual([
      { address: 'label:0xabc', label: 'chain:Bitcoin', chain: 'Bitcoin' },
      { address: 'label:0xabc', label: 'chain:Ethereum', chain: 'Ethereum' },
      { address: 'Switch address', label: 'Login with a different address' },
    ]);
  });

  it('takes the source assets of a sale', () => {
    const { result } = renderHook(() => useOrder({ orderType: OrderType.SELL, sourceAssets: [ETH] }));
    expect(result.current.addressItems.map((a) => a.label)).toEqual([
      'chain:Ethereum',
      'Login with a different address',
    ]);
  });

  it.each([
    ['without a session address', () => (mockSession = {}), { targetAssets: [BTC] }],
    ['without available chains', () => (mockAvailableBlockchains = undefined), { targetAssets: [BTC] }],
    ['without crypto assets of a buy', () => undefined, {}],
    ['without crypto assets of a sale', () => undefined, { orderType: OrderType.SELL }],
  ])('offers none %s', (_case, arrange, params) => {
    arrange();
    const { result } = renderHook(() => useOrder({ orderType: OrderType.BUY, ...params }));
    expect(result.current.addressItems).toEqual([]);
  });
});

describe('quotes', () => {
  function setup(
    orderType = OrderType.BUY,
    assets: Record<string, unknown> = { sourceAssets: [CHF], targetAssets: [BTC] },
  ) {
    const view = renderHook(() => useOrder({ orderType, ...assets }));
    const setValue = jest.fn();
    const fetch = jest.fn();
    const run = (data: OrderFormData | undefined, side = Side.SOURCE) => {
      view.result.current.lastEditedFieldRef.current = side;
      let cleanup: (() => void) | void = undefined;
      act(() => {
        cleanup = view.result.current.handlePaymentInfoFetch(data as OrderFormData, fetch, setValue);
      });
      return cleanup as unknown as (() => void) | undefined;
    };
    return { view, setValue, fetch, run };
  }

  it.each([
    ['no data', undefined, Side.SOURCE, OrderType.BUY],
    ['no source amount', order({ sourceAmount: '0' }), Side.SOURCE, OrderType.BUY],
    ['no target amount', order({ targetAmount: undefined }), Side.TARGET, OrderType.BUY],
    ['no source asset', order({ sourceAsset: undefined }), Side.SOURCE, OrderType.BUY],
    ['no target asset', order({ targetAsset: undefined }), Side.SOURCE, OrderType.BUY],
    ['no bank account of a sale', order(), Side.SOURCE, OrderType.SELL],
  ])('asks no quote with %s', (_case, data, side, orderType) => {
    const { fetch, run, view } = setup(orderType);
    run(data as OrderFormData, side);

    expect(fetch).not.toHaveBeenCalled();
    expect(view.result.current.isFetchingPaymentInfo).toBe(false);
  });

  it('asks without assets to check where the order has none', async () => {
    const { fetch, run } = setup(OrderType.SELL, {});
    fetch.mockResolvedValue(undefined);
    run(order({ sourceAsset: undefined, targetAsset: undefined, bankAccount: ACCOUNT }));

    expect(fetch).toHaveBeenCalledWith(expect.objectContaining({ bankAccount: ACCOUNT, targetAmount: undefined }));
  });

  it('quotes from the edited source amount and fills the target', async () => {
    const { fetch, run, setValue, view } = setup();
    fetch.mockResolvedValue(quote());
    run(order());

    expect(fetch).toHaveBeenCalledWith(order({ targetAmount: undefined }));
    await waitFor(() => expect(view.result.current.paymentInfo).toEqual(quote()));
    expect(setValue).toHaveBeenCalledWith('targetAmount', '0.002');
    expect(setValue).not.toHaveBeenCalledWith('sourceAmount', expect.anything());
    expect(view.result.current.isFetchingPaymentInfo).toBe(false);

    // the same order is not asked twice
    run(order());
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('quotes from the edited target amount and fills the source', async () => {
    const { fetch, run, setValue, view } = setup();
    fetch.mockResolvedValue(quote());
    run(order(), Side.TARGET);

    expect(fetch).toHaveBeenCalledWith(order({ sourceAmount: undefined }));
    await waitFor(() => expect(view.result.current.paymentInfo).toBeDefined());
    expect(setValue).toHaveBeenCalledWith('sourceAmount', '100');
  });

  it('keeps nothing of an empty answer', async () => {
    const { fetch, run, view } = setup();
    fetch.mockResolvedValue(undefined);
    run(order());

    await waitFor(() => expect(view.result.current.isFetchingPaymentInfo).toBe(false));
    expect(view.result.current.paymentInfo).toBeUndefined();
  });

  it('opens the profile when the ident data are incomplete', async () => {
    const { fetch, run, setValue, view } = setup();
    fetch.mockRejectedValue({ statusCode: 400, message: 'Ident data incomplete' });
    run(order(), Side.TARGET);

    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith('/profile'));
    expect(setValue).toHaveBeenCalledWith('sourceAmount', undefined);
    expect(view.result.current.paymentInfoError).toBeUndefined();
  });

  it.each([
    [{ statusCode: 400, message: 'Other' }, 'Other'],
    [{ statusCode: 500 }, 'Unknown error'],
  ])('shows another error and asks again next time %#', async (error, message) => {
    const { fetch, run, setValue, view } = setup();
    fetch.mockRejectedValueOnce(error).mockResolvedValue(quote());
    run(order());

    await waitFor(() => expect(view.result.current.paymentInfoError).toBe(message));
    expect(setValue).toHaveBeenCalledWith('targetAmount', undefined);
    expect(mockNavigate).not.toHaveBeenCalled();

    run(order());
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('drops the answer of a fetch that was cleaned up', async () => {
    const { fetch, run, setValue, view } = setup();
    const answer = deferred<unknown>();
    const failure = deferred<unknown>();
    fetch.mockReturnValueOnce(answer.promise).mockReturnValueOnce(failure.promise);

    run(order())?.();
    run(order({ sourceAmount: '200' }))?.();
    await act(async () => {
      answer.resolve(quote());
      failure.reject({ statusCode: 500, message: 'late' });
    });

    expect(view.result.current.paymentInfo).toBeUndefined();
    expect(view.result.current.paymentInfoError).toBeUndefined();
    expect(view.result.current.isFetchingPaymentInfo).toBe(true);
    expect(setValue).not.toHaveBeenCalled();
  });

  describe('judging the quote', () => {
    it.each([
      ['AmountTooLow', 'Entered amount is below minimum deposit of {{amount}} {{currency}}', 'fmt:10'],
      ['AmountTooHigh', 'Entered amount is above maximum deposit of {{amount}} {{currency}}', 'fmt:1000'],
    ])('shows the amount error %s', async (error, defaultValue, amount) => {
      const { fetch, run, view } = setup();
      fetch.mockResolvedValue(quote({ error }));
      run(order());

      await waitFor(() =>
        expect(view.result.current.amountError).toEqual({
          key: 'screens/payment',
          defaultValue,
          interpolation: { amount, currency: 'CHF' },
          hideInfos: true,
        }),
      );
      expect(view.result.current.kycError).toBeUndefined();
    });

    it.each([
      'LimitExceeded',
      'KycRequired',
      'KycDataRequired',
      'KycRequiredInstant',
      'BankTransactionMissing',
      'BankTransactionOrVideoMissing',
      'VideoIdentRequired',
      'NationalityNotAllowed',
      'PaymentMethodNotAllowed',
      'TradingNotAllowed',
      'RecommendationRequired',
      'EmailRequired',
    ])('hands the KYC error %s to the hint', async (error) => {
      const { fetch, run, view } = setup();
      fetch.mockResolvedValue(quote({ error }));
      run(order());

      await waitFor(() => expect(view.result.current.kycError).toBe(error));
    });

    it('hands TaxResidenceRequired to the hint while the switch kycTaxResidence is on', async () => {
      FeatureFlags.kycTaxResidence = true;
      const { fetch, run, view } = setup();
      fetch.mockResolvedValue(quote({ error: 'TaxResidenceRequired' }));
      run(order());

      await waitFor(() => expect(view.result.current.kycError).toBe('TaxResidenceRequired'));
    });

    it('leaves TaxResidenceRequired alone while the switch is off, as before the switch existed', async () => {
      FeatureFlags.kycTaxResidence = false;
      const { fetch, run, view } = setup();
      fetch.mockResolvedValue(quote({ error: 'TaxResidenceRequired' }));
      run(order());

      await waitFor(() => expect(view.result.current.paymentInfo).toBeDefined());
      expect(view.result.current.kycError).toBeUndefined();
      expect(view.result.current.amountError).toBeUndefined();
    });
  });
});
