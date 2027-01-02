jest.mock('@dfx.swiss/react', () => ({
  Blockchain: { LIGHTNING: 'Lightning', Ethereum: 'Ethereum' },
  C2BPaymentMethod: { BINANCE_PAY: 'BinancePay', KUCOIN_PAY: 'KucoinPay' },
  PaymentLinkMode: { PUBLIC: 'Public' },
}));

jest.mock('src/config/api', () => ({
  Api: { url: 'http://localhost', version: 'v1' },
}));

const mockUsePaymentLinkContext = jest.fn();

jest.mock('src/contexts/payment-link.context', () => ({
  usePaymentLinkContext: () => mockUsePaymentLinkContext(),
}));

import { renderHook, waitFor } from '@testing-library/react';
import { usePaymentLinkWallets } from '../hooks/payment-link-wallets.hook';
import { WalletInfo } from 'src/dto/payment-link.dto';

const LNURL =
  'lnurl1dp68gurn8ghj7um9wfmxjcm99e3k7mf0v9cxj0m385ekvcenxc6r2c35xvukxefcv5mkvv34x5ekzd3ev56nyd3hxqurzepexejxxepnxscrvwfnv9nxzcn9xq6xyefhvgcxxcmmx4zkyvf5xq6ryvfev9jx2vfexgckyef5xq6x2efnxgcxxcmmx4zkyvf5xq6ryvfev9jx2';

const realUnitWallet = {
  id: 99,
  name: 'RealUnit',
  iconUrl: 'https://example.com/realunit.png',
  deepLink: 'realunit-wallet:',
  hasActionDeepLink: true,
  supportedMethods: ['Ethereum'],
  supportedAssets: [{ name: 'ZCHF', uniqueName: 'Ethereum:ZCHF' }],
  active: true,
  recommended: false,
} as WalletInfo;

const cakeWallet = {
  id: 42,
  name: 'Cake Wallet',
  iconUrl: 'https://example.com/cake.png',
  deepLink: 'cakewallet:',
  supportedMethods: ['Bitcoin'],
  active: true,
  recommended: false,
} as WalletInfo;

const phoenixWallet = {
  id: 7,
  name: 'Phoenix',
  iconUrl: 'https://example.com/phoenix.png',
  deepLink: 'phoenix:',
  supportedMethods: ['Lightning'],
  supportedAssets: [],
  active: true,
  recommended: false,
} as WalletInfo;

describe('usePaymentLinkWallets', () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    mockUsePaymentLinkContext.mockReturnValue({
      paymentIdentifier: `https://pay.example.com/?lightning=${LNURL}`,
      payRequest: undefined,
      paymentHasQuote: () => false,
    });

    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => [realUnitWallet],
    }) as unknown as typeof fetch;
  });

  afterEach(() => {
    global.fetch = originalFetch;
    jest.clearAllMocks();
  });

  it('exposes hasActionDeepLink for RealUnit and builds a lightning LNURL deeplink', async () => {
    const { result } = renderHook(() => usePaymentLinkWallets());

    await waitFor(() => {
      expect(result.current.isLoading).toBe(false);
    });

    const wallet = result.current.otherWallets.find((w) => w.name === 'RealUnit');
    expect(wallet).toBeDefined();
    expect(wallet?.hasActionDeepLink).toBe(true);

    const deeplink = await result.current.getDeeplinkByWalletId(99);
    expect(deeplink).toBe(`realunit-wallet:lightning:${LNURL}`);
  });

  it('does not expose hasActionDeepLink for non-Lightning wallets without the backend flag', async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => [cakeWallet],
    }) as unknown as typeof fetch;

    const { result } = renderHook(() => usePaymentLinkWallets());

    await waitFor(() => {
      expect(result.current.isLoading).toBe(false);
    });

    const wallet = result.current.otherWallets.find((w) => w.id === 42);
    expect(wallet).toBeDefined();
    expect(wallet?.hasActionDeepLink).toBe(false);

    const deeplink = await result.current.getDeeplinkByWalletId(42);
    expect(deeplink).toBe('cakewallet:');
  });

  it('exposes hasActionDeepLink for Lightning wallets via supportedMethods alone, without the backend flag', async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => [phoenixWallet],
    }) as unknown as typeof fetch;

    const { result } = renderHook(() => usePaymentLinkWallets());

    await waitFor(() => {
      expect(result.current.isLoading).toBe(false);
    });

    const wallet = result.current.otherWallets.find((w) => w.id === 7);
    expect(wallet).toBeDefined();
    expect(wallet?.hasActionDeepLink).toBe(true);

    const deeplink = await result.current.getDeeplinkByWalletId(7);
    expect(deeplink).toBe(`phoenix:lightning:${LNURL}`);
  });

  it('adds no second lightning: to a wallet whose deeplink is the scheme itself', async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => [{ ...realUnitWallet, deepLink: 'lightning:' }],
    }) as unknown as typeof fetch;

    const { result } = renderHook(() => usePaymentLinkWallets());
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    await expect(result.current.getDeeplinkByWalletId(99)).resolves.toBe(`lightning:${LNURL}`);
  });

  it('has no deeplink for an unknown wallet or without a payment identifier', async () => {
    const { result, rerender } = renderHook(() => usePaymentLinkWallets());
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    await expect(result.current.getDeeplinkByWalletId(1)).resolves.toBeUndefined();

    mockUsePaymentLinkContext.mockReturnValue({ paymentIdentifier: undefined, paymentHasQuote: () => false });
    rerender();

    expect(result.current.getWalletById(99)).toBeDefined();
    await expect(result.current.getDeeplinkByWalletId(99)).resolves.toBeUndefined();
  });

  it('sorts the wallets into recommended, other and semi-compatible ones', async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => [
        { ...cakeWallet, id: 1, recommended: true },
        { ...cakeWallet, id: 2 },
        { ...cakeWallet, id: 3, semiCompatible: true },
        { id: 4, name: 'No methods', active: true },
      ],
    }) as unknown as typeof fetch;

    const { result } = renderHook(() => usePaymentLinkWallets());
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    expect(result.current.recommendedWallets.map((w) => w.id)).toEqual([1]);
    expect(result.current.otherWallets.map((w) => w.id)).toEqual([2, 4]);
    expect(result.current.semiCompatibleWallets.map((w) => w.id)).toEqual([3]);
  });

  it('leaves out wallets without a deeplink for a public payment', async () => {
    mockUsePaymentLinkContext.mockReturnValue({
      paymentIdentifier: `https://pay.example.com/?lightning=${LNURL}`,
      payRequest: { mode: 'Public' },
      paymentHasQuote: () => false,
    });
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => [cakeWallet, { ...cakeWallet, id: 43, deepLink: undefined }],
    }) as unknown as typeof fetch;

    const { result } = renderHook(() => usePaymentLinkWallets());
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    expect(result.current.otherWallets.map((w) => w.id)).toEqual([42]);
  });

  it.each([
    ['an HTTP error', () => Promise.resolve({ ok: false, status: 404 }), 'Failed to fetch wallet apps: HTTP 404'],
    ['a failure without a message', () => Promise.reject({}), 'Failed to load wallet apps'],
  ])('reports %s of the wallet list', async (_case, answer, message) => {
    global.fetch = jest.fn().mockImplementation(answer) as unknown as typeof fetch;

    const { result } = renderHook(() => usePaymentLinkWallets());

    await waitFor(() => expect(result.current.error).toBe(message));
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.otherWallets).toEqual([]);
  });

  // One failed answer that can pass must not leave the payment page without its wallets for good.
  it.each([
    ['a 503 answer', () => Promise.resolve({ ok: false, status: 503 })],
    ['a network error', () => Promise.reject(new TypeError('Failed to fetch'))],
  ])('asks for the wallet list again after a failed answer that can pass: %s', async (_case, failure) => {
    const fetchMock = jest
      .fn()
      .mockImplementationOnce(failure)
      .mockResolvedValue({ ok: true, json: async () => [realUnitWallet] });
    global.fetch = fetchMock as unknown as typeof fetch;

    const { result } = renderHook(() => usePaymentLinkWallets());

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2), { timeout: 3000 });
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.error).toBeUndefined();
    expect(result.current.getWalletById(realUnitWallet.id)).toBeDefined();
  });

  describe('wallets that open the payment of one transfer method', () => {
    const supportedMethods = ['Lightning', 'BinancePay', 'KucoinPay'];
    const wallet = (name: string) => ({ id: 5, name, deepLink: 'app:', supportedMethods, active: true }) as WalletInfo;
    let fetchMock: jest.Mock;

    // the wallet list first, then the callback of the quote
    function answer(name: string, callback: unknown): void {
      fetchMock = jest
        .fn()
        .mockResolvedValueOnce({ ok: true, json: async () => [wallet(name)] })
        .mockResolvedValue({ ok: true, json: async () => callback });
      global.fetch = fetchMock as unknown as typeof fetch;
    }

    async function deeplink(): Promise<string | undefined> {
      const { result } = renderHook(() => usePaymentLinkWallets());
      await waitFor(() => expect(result.current.isLoading).toBe(false));
      return result.current.getDeeplinkByWalletId(5);
    }

    beforeEach(() => {
      mockUsePaymentLinkContext.mockReturnValue({
        paymentIdentifier: `https://pay.example.com/?lightning=${LNURL}`,
        payRequest: {
          callback: 'https://api.example.com/v1/lnurlp/cb/pl_1',
          quote: { id: 'quote-1' },
          transferAmounts: [
            { method: 'Lightning', available: true, assets: [{ asset: 'BTC', amount: '0.0001' }] },
            { method: 'BinancePay', available: true, assets: [{ asset: 'USDT', amount: '5' }] },
            { method: 'KucoinPay', available: true, assets: [{ asset: 'USDC', amount: '5' }] },
          ],
        },
        paymentHasQuote: () => true,
      });
    });

    it.each([
      ['Muun', 'Lightning', 'BTC', { pr: 'lnbc1' }, 'app:lnbc1'],
      ['Binance', 'BinancePay', 'USDT', { uri: 'https://binance.example.com/pay' }, 'https://binance.example.com/pay'],
      ['KuCoin Pay', 'KucoinPay', 'USDC', { uri: 'https://kucoin.example.com/pay' }, 'https://kucoin.example.com/pay'],
    ])('%s asks for the method %s', async (name, method, asset, callback, expected) => {
      answer(name, callback);

      await expect(deeplink()).resolves.toBe(expected);

      const requested = new URL(String(fetchMock.mock.calls[1][0]));
      expect(Object.fromEntries(requested.searchParams)).toEqual({ quote: 'quote-1', method, asset });
    });

    it('sends no asset when the quote does not name the method', async () => {
      const payment = mockUsePaymentLinkContext();
      mockUsePaymentLinkContext.mockReturnValue({
        ...payment,
        payRequest: { ...payment.payRequest, transferAmounts: [] },
      });
      answer('Binance', {});

      await expect(deeplink()).resolves.toBeUndefined();
      expect(new URL(String(fetchMock.mock.calls[1][0])).searchParams.get('asset')).toBe('');
    });

    it.each([['Muun'], ['Binance'], ['KuCoin Pay']])('%s has no deeplink without a quote', async (name) => {
      mockUsePaymentLinkContext.mockReturnValue({
        paymentIdentifier: `https://pay.example.com/?lightning=${LNURL}`,
        payRequest: { id: 'pl_1' },
        paymentHasQuote: () => false,
      });
      answer(name, undefined);

      await expect(deeplink()).resolves.toBeUndefined();
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });
  });
});
