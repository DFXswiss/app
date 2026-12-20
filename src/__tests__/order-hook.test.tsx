const mockNavigate = jest.fn();
const mockGetBalances = jest.fn();
let mockCurrencies: unknown[] | undefined;
let mockSession: { address?: string } | undefined;
let mockAvailableBlockchains: string[] | undefined;

jest.mock('@dfx.swiss/react', () => ({
  Blockchain: { BITCOIN: 'Bitcoin', ETHEREUM: 'Ethereum' },
  FiatPaymentMethod: { BANK: 'Bank', CARD: 'Card', INSTANT: 'Instant' },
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
  },
  Utils: { formatAmount: (amount: unknown) => `formatted ${amount}` },
  useAuthContext: () => ({ session: mockSession }),
  useBuy: () => ({ currencies: mockCurrencies }),
  useUserContext: () => ({ user: undefined }),
}));
jest.mock('src/config/labels', () => ({ addressLabel: () => 'session address' }));
jest.mock('src/contexts/app-handling.context', () => ({
  useAppHandlingContext: () => ({ isEmbedded: false, isDfxHosted: true }),
}));
jest.mock('src/contexts/settings.context', () => ({
  useSettingsContext: () => ({ translate: (_: string, text: string) => text }),
}));
jest.mock('src/hooks/app-params.hook', () => ({
  useAppParams: () => ({ wallet: undefined, availableBlockchains: mockAvailableBlockchains }),
}));
jest.mock('src/hooks/blockchain.hook', () => ({ useBlockchain: () => ({ toString: (b: string) => `chain ${b}` }) }));
jest.mock('src/hooks/navigation.hook', () => ({ useNavigation: () => ({ navigate: mockNavigate }) }));
jest.mock('src/hooks/tx-helper.hook', () => ({ useTxHelper: () => ({ getBalances: mockGetBalances }) }));

import { act, renderHook, waitFor } from '@testing-library/react';
import { OrderPaymentInfo } from 'src/dto/order.dto';
import { OrderFormData, OrderType, Side, useOrder } from 'src/hooks/order.hook';

const btc = { id: 1, name: 'BTC', blockchain: 'Bitcoin' };
const eth = { id: 2, name: 'ETH', blockchain: 'Ethereum' };
const chf = { id: 3, name: 'CHF' };

function info(values: Record<string, unknown> = {}): OrderPaymentInfo {
  return {
    paymentInfo: {
      amount: 100,
      estimatedAmount: 0.002,
      minVolume: 10,
      maxVolume: 1000,
      sourceAsset: 'CHF',
      targetAsset: 'BTC',
      ...values,
    },
  } as unknown as OrderPaymentInfo;
}

const form = (values: Partial<OrderFormData> = {}): OrderFormData =>
  ({ sourceAsset: chf, targetAsset: btc, sourceAmount: '100', ...values }) as unknown as OrderFormData;

describe('useOrder', () => {
  beforeEach(() => {
    mockNavigate.mockReset();
    mockGetBalances.mockReset();
    mockCurrencies = undefined;
    mockSession = undefined;
    mockAvailableBlockchains = undefined;
  });

  describe('order type', () => {
    it.each([
      [OrderType.BUY, true, false, false],
      [OrderType.DEPOSIT, true, false, false],
      [OrderType.SELL, false, true, false],
      [OrderType.SWAP, false, false, true],
    ])('%s is buy %s, sell %s, swap %s', (orderType, isBuy, isSell, isSwap) => {
      const { result } = renderHook(() => useOrder({ orderType }));

      expect(result.current).toMatchObject({ isBuy, isSell, isSwap });
    });
  });

  describe('crypto balances', () => {
    it('fetches no balance without a selected address', () => {
      renderHook(() => useOrder({ orderType: OrderType.BUY, targetAssets: [btc] as any }));

      expect(mockGetBalances).not.toHaveBeenCalled();
    });

    it.each([
      ['buy, its target assets', OrderType.BUY, { targetAssets: [btc] }, [btc]],
      ['buy without target assets', OrderType.BUY, {}, []],
      ['sell, its source assets', OrderType.SELL, { sourceAssets: [eth] }, [eth]],
      ['sell without source assets', OrderType.SELL, {}, []],
      ['swap, no asset', OrderType.SWAP, { sourceAssets: [btc], targetAssets: [eth] }, []],
    ])('fetches the balances of a %s', async (_name, orderType, assets, expected) => {
      mockGetBalances.mockResolvedValue([{ asset: btc, amount: 1 }]);
      const { result } = renderHook(() => useOrder({ orderType, ...(assets as any) }));

      act(() => result.current.setSelectedAddress({ address: '0xabc', label: 'mine', chain: 'Bitcoin' as any }));

      await waitFor(() => expect(result.current.cryptoBalances).toEqual([{ asset: btc, amount: 1 }]));
      expect(mockGetBalances).toHaveBeenCalledWith(expected, '0xabc', 'Bitcoin');
    });

    it('keeps an empty list when the balances answer is empty', async () => {
      mockGetBalances.mockResolvedValue(undefined);
      const { result } = renderHook(() => useOrder({ orderType: OrderType.BUY, targetAssets: [btc] as any }));

      act(() => result.current.setSelectedAddress({ address: '0xabc', label: 'mine' }));

      await waitFor(() => expect(mockGetBalances).toHaveBeenCalled());
      expect(result.current.cryptoBalances).toEqual([]);
    });
  });

  describe('getAvailablePaymentMethods', () => {
    it.each([
      [OrderType.BUY, ['Bank']],
      [OrderType.DEPOSIT, ['Bank']],
      [OrderType.SELL, []],
      [OrderType.SWAP, []],
    ])('offers %s the methods %j', (orderType, methods) => {
      const { result } = renderHook(() => useOrder({ orderType }));

      expect(result.current.getAvailablePaymentMethods()).toEqual(methods);
    });
  });

  describe('getAvailableCurrencies', () => {
    const card = { name: 'CARD', cardSellable: true, instantSellable: false, sellable: false };
    const instant = { name: 'INSTANT', cardSellable: false, instantSellable: true, sellable: false };
    const bank = { name: 'BANK', cardSellable: false, instantSellable: false, sellable: true };

    it('offers no currency before the currencies are loaded', () => {
      const { result } = renderHook(() => useOrder({ orderType: OrderType.BUY }));

      expect(result.current.getAvailableCurrencies('Bank' as any)).toEqual([]);
    });

    it.each([
      ['Card', [card]],
      ['Instant', [instant]],
      ['Bank', [bank]],
      [undefined, [bank]],
    ])('offers for the method %s the currencies that allow it', (method, expected) => {
      mockCurrencies = [card, instant, bank];
      const { result } = renderHook(() => useOrder({ orderType: OrderType.BUY }));

      expect(result.current.getAvailableCurrencies(method as any)).toEqual(expected);
    });
  });

  describe('addressItems', () => {
    it('lists one address per available chain of the crypto assets, then the switch entry', () => {
      mockSession = { address: '0xsession' };
      mockAvailableBlockchains = ['Bitcoin', 'Ethereum', 'Solana'];
      const { result } = renderHook(() => useOrder({ orderType: OrderType.BUY, targetAssets: [btc, eth] as any }));

      expect(result.current.addressItems).toEqual([
        { address: 'session address', label: 'chain Bitcoin', chain: 'Bitcoin' },
        { address: 'session address', label: 'chain Ethereum', chain: 'Ethereum' },
        { address: 'Switch address', label: 'Login with a different address' },
      ]);
    });

    it('takes the source assets of a sell', () => {
      mockSession = { address: '0xsession' };
      mockAvailableBlockchains = ['Ethereum'];
      const { result } = renderHook(() => useOrder({ orderType: OrderType.SELL, sourceAssets: [eth] as any }));

      expect(result.current.addressItems[0]).toEqual({
        address: 'session address',
        label: 'chain Ethereum',
        chain: 'Ethereum',
      });
    });

    it.each([
      ['without a session', undefined, ['Bitcoin'], { targetAssets: [btc] }, OrderType.BUY],
      ['without a session address', {}, ['Bitcoin'], { targetAssets: [btc] }, OrderType.BUY],
      ['without available chains', { address: '0x' }, undefined, { targetAssets: [btc] }, OrderType.BUY],
      ['without a chain of the assets', { address: '0x' }, ['Solana'], { targetAssets: [btc] }, OrderType.BUY],
      ['of a buy without target assets', { address: '0x' }, ['Bitcoin'], {}, OrderType.BUY],
      ['of a sell without source assets', { address: '0x' }, ['Bitcoin'], {}, OrderType.SELL],
    ])('is empty %s', (_name, session, chains, assets, orderType) => {
      mockSession = session;
      mockAvailableBlockchains = chains;
      const { result } = renderHook(() => useOrder({ orderType, ...(assets as any) }));

      expect(result.current.addressItems).toEqual([]);
    });
  });

  describe('handlePaymentInfoFetch', () => {
    function setup(params: Parameters<typeof useOrder>[0] = { orderType: OrderType.BUY }) {
      const view = renderHook(() => useOrder(params));
      const setValue = jest.fn();
      return { view, setValue };
    }

    it('fetches the payment info of a source amount and fills the target amount', async () => {
      const { view, setValue } = setup({
        orderType: OrderType.BUY,
        sourceAssets: [chf] as any,
        targetAssets: [btc] as any,
      });
      const fetch = jest.fn().mockResolvedValue(info());

      act(() => view.result.current.handlePaymentInfoFetch(form(), fetch, setValue));

      await waitFor(() => expect(view.result.current.isFetchingPaymentInfo).toBe(false));
      expect(fetch).toHaveBeenCalledWith({ ...form(), sourceAmount: '100', targetAmount: undefined });
      expect(view.result.current.paymentInfo).toEqual(info());
      expect(setValue).toHaveBeenCalledWith('targetAmount', '0.002');
      expect(setValue).not.toHaveBeenCalledWith('sourceAmount', expect.anything());
    });

    it('fetches the payment info of a target amount and fills the source amount', async () => {
      const { view, setValue } = setup();
      const fetch = jest.fn().mockResolvedValue(info());
      view.result.current.lastEditedFieldRef.current = Side.TARGET;

      act(() => view.result.current.handlePaymentInfoFetch(form({ targetAmount: '0.002' }), fetch, setValue));

      await waitFor(() => expect(view.result.current.isFetchingPaymentInfo).toBe(false));
      expect(fetch).toHaveBeenCalledWith({ ...form(), sourceAmount: undefined, targetAmount: '0.002' });
      expect(setValue).toHaveBeenCalledWith('sourceAmount', '100');
      expect(setValue).not.toHaveBeenCalledWith('targetAmount', expect.anything());
    });

    it('does not fetch the same order twice', async () => {
      const { view, setValue } = setup();
      const fetch = jest.fn().mockResolvedValue(info());

      act(() => view.result.current.handlePaymentInfoFetch(form(), fetch, setValue));
      await waitFor(() => expect(view.result.current.isFetchingPaymentInfo).toBe(false));
      act(() => view.result.current.handlePaymentInfoFetch(form(), fetch, setValue));

      expect(fetch).toHaveBeenCalledTimes(1);
      expect(view.result.current.paymentInfo).toEqual(info());
    });

    it.each([
      ['no form data', undefined, Side.SOURCE, { orderType: OrderType.BUY }],
      ['a source amount of zero', form({ sourceAmount: '0' }), Side.SOURCE, { orderType: OrderType.BUY }],
      ['a target amount of zero', form({ targetAmount: '0' }), Side.TARGET, { orderType: OrderType.BUY }],
      [
        'no source asset',
        form({ sourceAsset: undefined }),
        Side.SOURCE,
        { orderType: OrderType.BUY, sourceAssets: [chf] },
      ],
      [
        'no target asset',
        form({ targetAsset: undefined }),
        Side.SOURCE,
        { orderType: OrderType.BUY, targetAssets: [btc] },
      ],
      ['a sell without bank account', form(), Side.SOURCE, { orderType: OrderType.SELL }],
    ])('fetches nothing and clears the shown result for %s', async (_name, data, side, params) => {
      const { view, setValue } = setup(params as any);
      const fetch = jest.fn().mockResolvedValue(info({ error: 'AmountTooLow' }));
      act(() => view.result.current.handlePaymentInfoFetch(form({ bankAccount: { id: 1 } as any }), fetch, setValue));
      await waitFor(() => expect(view.result.current.paymentInfo).toBeDefined());
      expect(view.result.current.amountError).toBeDefined();

      view.result.current.lastEditedFieldRef.current = side;
      act(() => view.result.current.handlePaymentInfoFetch(data as any, fetch, setValue));

      expect(fetch).toHaveBeenCalledTimes(1);
      expect(view.result.current.paymentInfo).toBeUndefined();
      expect(view.result.current.amountError).toBeUndefined();
      expect(view.result.current.isFetchingPaymentInfo).toBe(false);
    });

    it('fetches a sell with a bank account', async () => {
      const { view, setValue } = setup({ orderType: OrderType.SELL });
      const fetch = jest.fn().mockResolvedValue(info());

      act(() => view.result.current.handlePaymentInfoFetch(form({ bankAccount: { id: 1 } as any }), fetch, setValue));

      await waitFor(() => expect(view.result.current.paymentInfo).toEqual(info()));
    });

    it('keeps no payment info for an empty answer', async () => {
      const { view, setValue } = setup();
      const fetch = jest.fn().mockResolvedValue(undefined);

      act(() => view.result.current.handlePaymentInfoFetch(form(), fetch, setValue));

      await waitFor(() => expect(view.result.current.isFetchingPaymentInfo).toBe(false));
      expect(view.result.current.paymentInfo).toBeUndefined();
      expect(setValue).not.toHaveBeenCalled();
    });

    it('ignores the answer of a fetch that was cancelled', async () => {
      const { view, setValue } = setup();
      let resolve: (value: OrderPaymentInfo) => void = () => undefined;
      const fetch = jest.fn().mockReturnValue(new Promise<OrderPaymentInfo>((r) => (resolve = r)));

      let cancel: (() => void) | void = undefined;
      act(() => {
        cancel = view.result.current.handlePaymentInfoFetch(form(), fetch, setValue);
      });
      expect(view.result.current.isFetchingPaymentInfo).toBe(true);
      (cancel as unknown as () => void)();
      await act(async () => resolve(info()));

      expect(view.result.current.paymentInfo).toBeUndefined();
      expect(view.result.current.isFetchingPaymentInfo).toBe(true);
      expect(setValue).not.toHaveBeenCalled();
    });

    it('ignores the rejection of a fetch that was cancelled', async () => {
      const { view, setValue } = setup();
      let reject: (error: unknown) => void = () => undefined;
      const fetch = jest.fn().mockReturnValue(new Promise<OrderPaymentInfo>((_, r) => (reject = r)));

      let cancel: (() => void) | void = undefined;
      act(() => {
        cancel = view.result.current.handlePaymentInfoFetch(form(), fetch, setValue);
      });
      (cancel as unknown as () => void)();
      await act(async () => reject({ statusCode: 400, message: 'boom' }));

      expect(view.result.current.paymentInfoError).toBeUndefined();
      expect(setValue).not.toHaveBeenCalled();
    });

    it.each([
      [Side.SOURCE, 'targetAmount'],
      [Side.TARGET, 'sourceAmount'],
    ])('clears the other amount of a rejected fetch edited on the %s side', async (side, cleared) => {
      const { view, setValue } = setup();
      view.result.current.lastEditedFieldRef.current = side;
      const fetch = jest.fn().mockRejectedValue({ statusCode: 400, message: 'boom' });

      act(() => view.result.current.handlePaymentInfoFetch(form({ targetAmount: '1' }), fetch, setValue));

      await waitFor(() => expect(view.result.current.paymentInfoError).toBe('boom'));
      expect(setValue).toHaveBeenCalledWith(cleared, undefined);
      expect(setValue).toHaveBeenCalledTimes(1);
    });

    it('fetches the same order again after a rejection', async () => {
      const { view, setValue } = setup();
      const fetch = jest.fn().mockRejectedValueOnce({ statusCode: 500 }).mockResolvedValueOnce(info());

      act(() => view.result.current.handlePaymentInfoFetch(form(), fetch, setValue));
      await waitFor(() => expect(view.result.current.paymentInfoError).toBe('Unknown error'));
      act(() => view.result.current.handlePaymentInfoFetch(form(), fetch, setValue));

      await waitFor(() => expect(view.result.current.paymentInfo).toEqual(info()));
      expect(fetch).toHaveBeenCalledTimes(2);
    });
  });

  describe('validation of the fetched order', () => {
    async function fetchedWith(error?: string) {
      const view = renderHook(() => useOrder({ orderType: OrderType.BUY }));
      const fetch = jest.fn().mockResolvedValue(info({ error }));

      act(() => view.result.current.handlePaymentInfoFetch(form(), fetch, jest.fn()));
      await waitFor(() => expect(view.result.current.isFetchingPaymentInfo).toBe(false));

      return view.result.current;
    }

    it('sets no error for an order without error', async () => {
      const result = await fetchedWith();

      expect(result.amountError).toBeUndefined();
      expect(result.kycError).toBeUndefined();
    });

    it('sets the minimum amount error', async () => {
      const result = await fetchedWith('AmountTooLow');

      expect(result.amountError).toEqual({
        key: 'screens/payment',
        defaultValue: 'Entered amount is below minimum deposit of {{amount}} {{currency}}',
        interpolation: { amount: 'formatted 10', currency: 'CHF' },
        hideInfos: true,
      });
      expect(result.kycError).toBeUndefined();
    });

    it('sets the maximum amount error', async () => {
      const result = await fetchedWith('AmountTooHigh');

      expect(result.amountError).toEqual({
        key: 'screens/payment',
        defaultValue: 'Entered amount is above maximum deposit of {{amount}} {{currency}}',
        interpolation: { amount: 'formatted 1000', currency: 'CHF' },
        hideInfos: true,
      });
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
    ])('sets the KYC error %s', async (error) => {
      const result = await fetchedWith(error);

      expect(result.kycError).toBe(error);
      expect(result.amountError).toBeUndefined();
    });

    it('sets no error for an error the form does not handle', async () => {
      const result = await fetchedWith('SomethingElse');

      expect(result.kycError).toBeUndefined();
      expect(result.amountError).toBeUndefined();
    });
  });
});
