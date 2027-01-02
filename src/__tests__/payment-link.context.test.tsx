const mockGetPaymentMerchantInfo = jest.fn();
const mockGetPaymentStandards = jest.fn();
const mockAssignPaymentLink = jest.fn();
const mockFetchJson = jest.fn();
const mockNavigate = jest.fn();
const mockSetUrlParams = jest.fn();
const mockStoreGet = jest.fn();
const mockStoreSet = jest.fn();
const mockStoreRemove = jest.fn();
const mockCloseServices = jest.fn();
const mockStartTimer = jest.fn();
const mockPaymentPolling = { init: jest.fn(), stop: jest.fn() };
const mockWaitPolling = { init: jest.fn(), stop: jest.fn() };
const mockMetaMask = {
  isInstalled: jest.fn(),
  getWalletType: jest.fn(),
  onWalletChange: jest.fn(),
  requestAccount: jest.fn(),
  requestChainId: jest.fn(),
  sendTransaction: jest.fn(),
};
const mockLnurlDecode = jest.fn();
let mockSearchParams = new URLSearchParams();
let mockRedirectUri: string | undefined;

jest.mock('@dfx.swiss/react', () => ({
  hasPaymentQuote: jest.requireActual('@dfx.swiss/react').hasPaymentQuote,
  Blockchain: { ETHEREUM: 'Ethereum', POLYGON: 'Polygon', LIGHTNING: 'Lightning' },
  PaymentLinkPaymentStatus: {
    PENDING: 'Pending',
    COMPLETED: 'Completed',
    CANCELLED: 'Cancelled',
    EXPIRED: 'Expired',
  },
  PaymentStandardType: {
    OPEN_CRYPTO_PAY: 'OpenCryptoPay',
    LIGHTNING_BOLT11: 'LightningBolt11',
    PAY_TO_ADDRESS: 'PayToAddress',
  },
  usePaymentRoutes: () => ({
    assignPaymentLink: mockAssignPaymentLink,
    getPaymentMerchantInfo: mockGetPaymentMerchantInfo,
    getPaymentStandards: mockGetPaymentStandards,
  }),
}));

jest.mock('react-router-dom', () => ({
  // rendered outside a router: never the assign route
  useMatch: () => null,
  useSearchParams: () => [mockSearchParams, mockSetUrlParams],
}));

jest.mock('src/config/api', () => ({ Api: { url: 'https://api.example.com', version: 'v1' } }));

jest.mock('src/contexts/app-handling.context', () => ({
  CloseType: { PAYMENT: 'payment' },
  useAppHandlingContext: () => ({ closeServices: mockCloseServices }),
}));

jest.mock('src/hooks/polling', () => ({
  usePolling: ({ timeInterval }: { timeInterval?: number } = {}) =>
    timeInterval ? mockWaitPolling : mockPaymentPolling,
}));

// the held report of the in-app wallet, kept like sessionStorage keeps it
let mockStoredReport: string | undefined;
const mockReportStore = {
  get: () => mockStoredReport,
  set: (value: string) => (mockStoredReport = value),
  remove: () => (mockStoredReport = undefined),
};

jest.mock('src/hooks/session-store.hook', () => ({
  useSessionStore: () => ({
    paymentLinkApiUrlStore: { get: mockStoreGet, set: mockStoreSet, remove: mockStoreRemove },
    paymentLinkReportStore: mockReportStore,
  }),
}));

jest.mock('src/hooks/app-params.hook', () => ({ useAppParams: () => ({ redirectUri: mockRedirectUri }) }));

jest.mock('src/hooks/countdown.hook', () => ({
  useCountdown: () => ({ timer: { minutes: 0, seconds: 0 }, startTimer: mockStartTimer }),
}));

jest.mock('src/hooks/navigation.hook', () => ({ useNavigation: () => ({ navigate: mockNavigate }) }));

jest.mock('src/hooks/wallets/metamask.hook', () => ({
  WalletType: { IN_APP_BROWSER: 'InAppBrowser', META_MASK: 'MetaMask' },
  useMetaMask: () => mockMetaMask,
}));

jest.mock('src/util/lnurl', () => ({
  Lnurl: {
    decode: (value: string) => mockLnurlDecode(value),
    encode: (value: string) => `ENC(${value})`,
    prependLnurl: (value: string) => `lightning:${value}`,
  },
}));

jest.mock('src/util/utils', () => ({
  ...jest.requireActual('src/util/utils'),
  fetchJson: (...args: unknown[]) => mockFetchJson(...args),
}));

import type { ApiError } from '@dfx.swiss/react';
import { act, render, waitFor } from '@testing-library/react';
import { PaymentLinkProvider, usePaymentLinkContext } from 'src/contexts/payment-link.context';
import { READ_RETRY_DELAYS_MS } from 'src/util/retried-read.util';

type ContextValue = ReturnType<typeof usePaymentLinkContext>;
type Route = [string, unknown];

const STORED_URL = 'https://api.example.com/v1/paymentLink/payment?routeId=1&externalId=e&amount=5';
const CALLBACK = 'https://api.example.com/v1/lnurlp/cb/pl_1';
// url() ends a path without a query part with a slash
const CALLBACK_REQUEST = `${CALLBACK}/`;

const merchantInfo = {
  displayName: 'Shop',
  mode: 'Multiple',
  recipient: { name: 'Shop AG' },
  transferAmounts: [{ method: 'Lightning', assets: [{ asset: 'BTC' }] }],
};

const ocpStandard = { id: 'OpenCryptoPay', label: 'OCP', description: 'ocp' };
const p2aStandard = { id: 'PayToAddress', label: 'P2A', description: 'p2a' };

function quoted(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'pl-1',
    externalId: 'ext-1',
    standard: 'OpenCryptoPay',
    possibleStandards: ['OpenCryptoPay', 'PayToAddress', 'LightningBolt11'],
    transferAmounts: [
      { method: 'Lightning', minFee: 0, assets: [{ asset: 'BTC', amount: 1 }] },
      { method: 'Ethereum', minFee: 7, assets: [{ asset: 'ETH', amount: 2 }] },
      { method: 'Polygon', minFee: 0, available: false, assets: [] },
    ],
    quote: { id: 'quote-1', expiration: new Date(Date.now() + 10 * 60 * 1000).toISOString(), payment: 'pay-1' },
    callback: CALLBACK,
    minSendable: 1000,
    maxSendable: 2000,
    requestedAmount: { asset: 'CHF', amount: 5 },
    ...overrides,
  };
}

let requestedUrls: string[] = [];

// answers fetchJson by the first route whose key is part of the URL; a function answer gets the URL
function routeFetchJson(routes: Route[]): void {
  mockFetchJson.mockImplementation(async (target: string | URL) => {
    // the provider changes a URL object after the request, so keep the URL as it was requested
    const value = target.toString();
    requestedUrls.push(value);
    const match = routes.find(([key]) => value.includes(key));
    if (!match) throw new Error(`unexpected request ${value}`);
    const [, answer] = match;
    return typeof answer === 'function' ? answer(value) : answer;
  });
}

function fetchJsonUrls(): string[] {
  return requestedUrls;
}

function renderProvider(): { current: () => ContextValue; unmount: () => void; rerender: () => void } {
  let value: ContextValue | undefined;

  function Consumer(): null {
    value = usePaymentLinkContext();
    return null;
  }

  const tree = () => (
    <PaymentLinkProvider>
      <Consumer />
    </PaymentLinkProvider>
  );
  const { unmount, rerender } = render(tree());

  return { current: () => value as ContextValue, unmount, rerender: () => rerender(tree()) };
}

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void; reject: (reason: unknown) => void } {
  let resolve: (value: T) => void = () => undefined;
  let reject: (reason: unknown) => void = () => undefined;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

async function renderWithPayRequest(payRequest: Record<string, unknown>, routes: Route[] = []) {
  mockStoreGet.mockReturnValue(STORED_URL);
  routeFetchJson([['/paymentLink/payment', payRequest], ...routes]);
  const context = renderProvider();
  await waitFor(() => expect(context.current().payRequest).toEqual(payRequest));
  return context;
}

describe('PaymentLinkProvider', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockFetchJson.mockReset();
    requestedUrls = [];
    mockSearchParams = new URLSearchParams();
    mockRedirectUri = undefined;
    mockStoredReport = undefined;
    mockStoreGet.mockReturnValue(undefined);
    mockMetaMask.isInstalled.mockReturnValue(false);
    mockMetaMask.getWalletType.mockReturnValue(undefined);
    mockGetPaymentStandards.mockResolvedValue([]);
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  describe('merchant page', () => {
    beforeEach(() => {
      mockSearchParams = new URLSearchParams('merchant=shop-route');
    });

    it('reads the merchant info for the route, creates no payment and reuses no stored payment URL', async () => {
      mockStoreGet.mockReturnValue(STORED_URL);
      mockGetPaymentMerchantInfo.mockResolvedValue(merchantInfo);

      const context = renderProvider();

      await waitFor(() => expect(context.current().merchantInfo).toEqual(merchantInfo));
      expect(mockGetPaymentMerchantInfo).toHaveBeenCalledTimes(1);
      expect(mockGetPaymentMerchantInfo).toHaveBeenCalledWith('shop-route');
      expect(context.current().merchant).toBe('shop-route');
      expect(context.current().isMerchantMode).toBe(true);
      expect(context.current().payRequest).toBeUndefined();
      expect(context.current().paymentHasQuote(context.current().payRequest)).toBe(false);
      expect(context.current().paymentLinkApiUrl.current).toBe('');
      expect(context.current().error).toBeUndefined();
      expect(mockFetchJson).not.toHaveBeenCalled();
      expect(mockGetPaymentStandards).toHaveBeenCalledTimes(1);
      expect(mockStoreSet).not.toHaveBeenCalled();
      expect(mockStoreRemove).toHaveBeenCalled();
      expect(mockNavigate).not.toHaveBeenCalled();
    });

    it('is in merchant mode before the merchant info has loaded', () => {
      mockGetPaymentMerchantInfo.mockReturnValue(new Promise(() => undefined));

      const context = renderProvider();

      expect(context.current().isMerchantMode).toBe(true);
      expect(context.current().merchantInfo).toBeUndefined();
    });

    it('shows the API error when the route has no public merchant info', async () => {
      mockGetPaymentMerchantInfo.mockRejectedValue({ statusCode: 404, message: 'Payment route not found' });

      const context = renderProvider();

      await waitFor(() => expect(context.current().error).toBe('Payment route not found'));
      expect(context.current().merchantInfo).toBeUndefined();
      expect(context.current().payRequest).toBeUndefined();
      expect(mockFetchJson).not.toHaveBeenCalled();
    });

    it('shows a generic error when the API error has an empty message', async () => {
      // the SDK falls back to the HTTP status text, which is empty over HTTP/2
      // a status that is final at once: a 5xx is asked again before the error shows (below)
      const failure: ApiError = { statusCode: 400, message: '' };
      mockGetPaymentMerchantInfo.mockRejectedValue(failure);

      const context = renderProvider();

      await waitFor(() => expect(context.current().error).toBe('Unknown Error'));
    });

    // One failed answer while the API restarts (503) or the network drops must not leave the page with an error, or
    // without the ways to pay, for good.
    describe('after a failed answer that can pass', () => {
      const unavailable: ApiError = { statusCode: 503, message: 'Service Unavailable' };

      beforeEach(() => jest.useFakeTimers());

      // Lets the answers so far arrive, then the time pass, then the answers of what the time started.
      async function pass(ms: number): Promise<void> {
        await act(async () => {
          for (let i = 0; i < 10; i++) await Promise.resolve();
          jest.advanceTimersByTime(ms);
          for (let i = 0; i < 10; i++) await Promise.resolve();
        });
      }

      it('asks for the merchant info again by itself and shows it, without an error in between', async () => {
        mockGetPaymentMerchantInfo.mockRejectedValueOnce(unavailable).mockResolvedValue(merchantInfo);

        const context = renderProvider();
        await pass(999);
        expect(mockGetPaymentMerchantInfo).toHaveBeenCalledTimes(1);
        expect(context.current().error).toBeUndefined();

        await pass(1);
        expect(mockGetPaymentMerchantInfo).toHaveBeenCalledTimes(2);
        expect(context.current().merchantInfo).toEqual(merchantInfo);
        expect(context.current().error).toBeUndefined();

        await pass(600_000);
        expect(mockGetPaymentMerchantInfo).toHaveBeenCalledTimes(2);
      });

      it('asks for the payment standards again by itself, once', async () => {
        mockGetPaymentMerchantInfo.mockResolvedValue(merchantInfo);
        mockGetPaymentStandards.mockReset();
        mockGetPaymentStandards.mockRejectedValueOnce(unavailable).mockResolvedValue([]);
        const logged = jest.spyOn(console, 'error').mockImplementation(() => undefined);

        renderProvider();
        await pass(999);
        expect(mockGetPaymentStandards).toHaveBeenCalledTimes(1);

        await pass(1);
        expect(mockGetPaymentStandards).toHaveBeenCalledTimes(2);

        await pass(600_000);
        expect(mockGetPaymentStandards).toHaveBeenCalledTimes(2);
        expect(logged).not.toHaveBeenCalled();
        logged.mockRestore();
      });

      it.each([401, 403])('shows the error at once and never asks again after the answer %s', async (statusCode) => {
        const refused: ApiError = { statusCode, message: 'refused' };
        mockGetPaymentMerchantInfo.mockRejectedValue(refused);
        mockGetPaymentStandards.mockReset();
        mockGetPaymentStandards.mockRejectedValue(refused);
        const logged = jest.spyOn(console, 'error').mockImplementation(() => undefined);

        const context = renderProvider();
        await pass(0);
        expect(context.current().error).toBe('refused');

        await pass(600_000);
        expect(mockGetPaymentMerchantInfo).toHaveBeenCalledTimes(1);
        expect(mockGetPaymentStandards).toHaveBeenCalledTimes(1);
        logged.mockRestore();
      });

      it('shows the error after a bounded number of tries, and asks no more once the page is left', async () => {
        mockGetPaymentMerchantInfo.mockRejectedValue(unavailable);

        const context = renderProvider();
        for (const delay of READ_RETRY_DELAYS_MS) {
          expect(context.current().error).toBeUndefined();
          await pass(delay);
        }
        expect(context.current().error).toBe('Service Unavailable');
        expect(mockGetPaymentMerchantInfo).toHaveBeenCalledTimes(READ_RETRY_DELAYS_MS.length + 1);
        context.unmount();

        mockGetPaymentMerchantInfo.mockClear();
        const left = renderProvider();
        await pass(0);
        left.unmount();
        await pass(600_000);
        expect(mockGetPaymentMerchantInfo).toHaveBeenCalledTimes(1);
      });
    });

    describe('when the merchant route in the URL changes', () => {
      const infoB = { ...merchantInfo, displayName: 'Shop B' };

      function changeRoute(context: ReturnType<typeof renderProvider>, query: string): void {
        mockSearchParams = new URLSearchParams(query);
        context.rerender();
      }

      it('loads the new route and drops a late answer for the old one', async () => {
        const answerA = deferred<unknown>();
        mockGetPaymentMerchantInfo.mockReturnValueOnce(answerA.promise).mockResolvedValueOnce(infoB);
        const context = renderProvider();

        changeRoute(context, 'merchant=shop-b');
        await waitFor(() => expect(context.current().merchantInfo).toEqual(infoB));
        await act(async () => answerA.resolve(merchantInfo));

        expect(mockGetPaymentMerchantInfo.mock.calls).toEqual([['shop-route'], ['shop-b']]);
        expect(context.current().merchant).toBe('shop-b');
        expect(context.current().merchantInfo).toEqual(infoB);
        expect(context.current().error).toBeUndefined();
        expect(mockFetchJson).not.toHaveBeenCalled();
      });

      it('drops a late error for the old route', async () => {
        const answerA = deferred<unknown>();
        mockGetPaymentMerchantInfo.mockReturnValueOnce(answerA.promise).mockResolvedValueOnce(infoB);
        const context = renderProvider();

        changeRoute(context, 'merchant=shop-b');
        await waitFor(() => expect(context.current().merchantInfo).toEqual(infoB));
        const failure: ApiError = { statusCode: 404, message: 'Payment route not found' };
        await act(async () => answerA.reject(failure));

        expect(context.current().error).toBeUndefined();
        expect(context.current().merchantInfo).toEqual(infoB);
      });

      it('clears the error and the info of the old route while the new one loads', async () => {
        const failure: ApiError = { statusCode: 404, message: 'Payment route not found' };
        mockGetPaymentMerchantInfo.mockRejectedValueOnce(failure).mockReturnValueOnce(new Promise(() => undefined));
        const context = renderProvider();
        await waitFor(() => expect(context.current().error).toBe('Payment route not found'));

        changeRoute(context, 'merchant=shop-b');

        await waitFor(() => expect(context.current().merchant).toBe('shop-b'));
        expect(context.current().error).toBeUndefined();
        expect(context.current().merchantInfo).toBeUndefined();
      });

      it('keeps a loaded payment when the URL opens a merchant inside the app', async () => {
        mockSearchParams = new URLSearchParams();
        const payRequest = { id: 'pl-1', message: 'Payment complete' };
        const context = await renderWithPayRequest(payRequest);

        changeRoute(context, 'merchant=shop-route');

        expect(mockGetPaymentMerchantInfo).not.toHaveBeenCalled();
        expect(context.current().merchant).toBeUndefined();
        expect(context.current().isMerchantMode).toBe(false);
        expect(context.current().payRequest).toEqual(payRequest);
        expect(context.current().paymentLinkApiUrl.current).toBe(STORED_URL);
      });

      it('keeps the loaded info when the URL keeps the same route', async () => {
        mockGetPaymentMerchantInfo.mockResolvedValue(merchantInfo);
        const context = renderProvider();
        await waitFor(() => expect(context.current().merchantInfo).toEqual(merchantInfo));

        changeRoute(context, 'merchant=shop-route&wallet-id=7');

        expect(mockGetPaymentMerchantInfo).toHaveBeenCalledTimes(1);
        expect(context.current().merchantInfo).toEqual(merchantInfo);
      });
    });

    it('removes showAssets and showMap from the URL and exposes them', async () => {
      mockSearchParams = new URLSearchParams('merchant=SPAR&showAssets&showMap');
      mockGetPaymentMerchantInfo.mockResolvedValue(merchantInfo);

      const context = renderProvider();

      await waitFor(() => expect(context.current().merchantInfo).toEqual(merchantInfo));
      expect(context.current().showAssets).toBe(true);
      expect(context.current().showMap).toBe(true);
      expect(mockSetUrlParams).toHaveBeenCalledTimes(1);
      expect(mockSetUrlParams.mock.calls[0][0].toString()).toBe('merchant=SPAR');
    });
  });

  describe('URL parameters', () => {
    it('loads a stored payment request and clears it on unmount', async () => {
      const context = await renderWithPayRequest({ id: 'pl-1', message: 'payment complete' });

      expect(context.current().isMerchantMode).toBe(false);
      expect(context.current().merchantInfo).toBeUndefined();
      expect(context.current().paymentLinkApiUrl.current).toBe(STORED_URL);
      expect(mockGetPaymentMerchantInfo).not.toHaveBeenCalled();
      expect(mockStoreSet).toHaveBeenCalledWith(STORED_URL);

      context.unmount();

      expect(mockStoreRemove).toHaveBeenCalled();
      expect(mockPaymentPolling.stop).toHaveBeenCalled();
      expect(mockWaitPolling.stop).toHaveBeenCalled();
    });

    it('decodes a lightning parameter', async () => {
      mockSearchParams = new URLSearchParams('lightning=LNURL1');
      mockLnurlDecode.mockReturnValue('https://api.example.com/v1/lnurlp/pl_1');
      routeFetchJson([['/lnurlp/pl_1', { id: 'pl-1' }]]);

      const context = renderProvider();

      await waitFor(() => expect(context.current().payRequest).toEqual({ id: 'pl-1' }));
      expect(mockLnurlDecode).toHaveBeenCalledWith('LNURL1');
      expect(fetchJsonUrls()[0]).toBe('https://api.example.com/v1/lnurlp/pl_1?timeout=0');
    });

    it.each([['routeId=1&externalId=e&amount=5'], ['route=1&e=e&a=5'], ['r=1&message=m&amount=5'], ['r=1&m=m&a=5']])(
      'builds the invoice URL from %s and clears the parameters',
      async (query) => {
        mockSearchParams = new URLSearchParams(query);
        routeFetchJson([['/paymentLink/payment', { id: 'pl-1' }]]);

        const context = renderProvider();

        await waitFor(() => expect(context.current().payRequest).toEqual({ id: 'pl-1' }));
        expect(fetchJsonUrls()[0]).toContain(`https://api.example.com/v1/paymentLink/payment?${query}`);
        expect(mockSetUrlParams).toHaveBeenCalledWith(new URLSearchParams());
      },
    );

    it.each([[''], ['e=e&a=5'], ['r=1&a=5'], ['r=1&e=e']])(
      'goes home without a payment for the parameters %j',
      (query) => {
        mockSearchParams = new URLSearchParams(query);

        renderProvider();

        expect(mockNavigate).toHaveBeenCalledWith('/', { replace: true });
        expect(mockFetchJson).not.toHaveBeenCalled();
        expect(mockStoreRemove).toHaveBeenCalled();
      },
    );

    it('stores a new session URL through setSessionApiUrl', () => {
      const context = renderProvider();

      act(() => context.current().setSessionApiUrl('https://api.example.com/v1/plp?r=2'));

      expect(context.current().paymentLinkApiUrl.current).toBe('https://api.example.com/v1/plp?r=2');
      expect(mockStoreSet).toHaveBeenCalledWith('https://api.example.com/v1/plp?r=2');
    });
  });

  describe('payment standards', () => {
    it('logs a failed standards request', async () => {
      const error = jest.spyOn(console, 'error').mockImplementation(() => undefined);
      const failure = new Error('Service Unavailable');
      mockGetPaymentStandards.mockRejectedValue(failure);

      renderProvider();

      await waitFor(() => expect(error).toHaveBeenCalledWith('Failed to load payment standards:', failure));
      error.mockRestore();
    });

    it('offers the known standards and one pay-to-address entry per available non-Lightning method', async () => {
      mockGetPaymentStandards.mockResolvedValue([ocpStandard, p2aStandard]);

      const context = await renderWithPayRequest(quoted());

      await waitFor(() =>
        expect(context.current().paymentStandards).toEqual([ocpStandard, { ...p2aStandard, blockchain: 'Ethereum' }]),
      );
      const standards = context.current().paymentStandards;

      await act(async () => context.current().fetchPayRequest(STORED_URL));

      expect(context.current().paymentStandards).toBe(standards);
    });

    it('offers no standards for a request without a quote', async () => {
      mockGetPaymentStandards.mockResolvedValue([ocpStandard]);

      const context = await renderWithPayRequest({ id: 'pl-1', possibleStandards: ['OpenCryptoPay'] });

      await waitFor(() => expect(mockGetPaymentStandards).toHaveBeenCalled());
      expect(context.current().paymentStandards).toBeUndefined();
    });
  });

  // The first read of the pay request is asked once and not polled: one failed answer while the API restarts must not
  // leave the customer without the payment.
  describe('the pay request after a failed answer that can pass', () => {
    it.each([
      ['a 503 answer of the API', async () => ({ statusCode: 503, message: 'Service Unavailable' })],
      [
        'a network error',
        async () => {
          throw new TypeError('Failed to fetch');
        },
      ],
      [
        'a 502 answer without a JSON body',
        async () => {
          throw Object.assign(new SyntaxError('Unexpected token <'), { statusCode: 502 });
        },
      ],
    ])('asks again after %s and shows the pay request, without an error', async (_case, failure) => {
      mockStoreGet.mockReturnValue(STORED_URL);
      let asked = 0;
      routeFetchJson([['/paymentLink/payment', () => (asked++ === 0 ? failure() : { id: 'pl-1' })]]);

      const context = renderProvider();

      await waitFor(() => expect(context.current().payRequest).toEqual({ id: 'pl-1' }), { timeout: 3000 });
      expect(asked).toBe(2);
      expect(context.current().error).toBeUndefined();
    });

    it.each([
      ['a 400 answer of the API', async () => ({ statusCode: 400, message: 'Bad request' })],
      [
        'a 404 answer without a JSON body',
        async () => {
          throw Object.assign(new SyntaxError('Unexpected token <'), { statusCode: 404 });
        },
      ],
    ])('asks once after %s', async (_case, failure) => {
      mockStoreGet.mockReturnValue(STORED_URL);
      let asked = 0;
      routeFetchJson([
        [
          '/paymentLink/payment',
          () => {
            asked++;
            return failure();
          },
        ],
      ]);

      renderProvider();

      await waitFor(() => expect(asked).toBe(1));
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 1500));
      });
      expect(asked).toBe(1);
    });
  });

  describe('fetchPayRequest', () => {
    it('opens the assign screen for a link that is not assigned', async () => {
      await renderWithPayRequest({
        statusCode: 400,
        message: 'Payment link not assigned',
        code: 'PAYMENT_LINK_NOT_ASSIGNED',
      });

      expect(mockNavigate).toHaveBeenCalledWith('/pl/assign');
      expect(mockPaymentPolling.init).not.toHaveBeenCalled();
    });

    it.each([
      [{ statusCode: 400, message: 'Bad request' }],
      [{ statusCode: 400 }],
      [{ id: 'pl-1' }],
      // the code decides, not the message: an answer without it takes the normal path
      [{ statusCode: 400, message: 'Payment link not assigned' }],
      [{ statusCode: 400, message: 'Bad request', code: 'SomethingElse' }],
    ])('polls a request without a quote: %j', async (payRequest) => {
      const context = await renderWithPayRequest(payRequest);

      expect(context.current().paymentStatus).toBe('NoPayment');
      expect(mockNavigate).not.toHaveBeenCalled();
      expect(mockPaymentPolling.init).toHaveBeenCalledTimes(1);
      expect(mockPaymentPolling.init.mock.calls[0][0].toString()).toContain('timeout=10');
    });

    it('marks a completed payment and follows the polling responses', async () => {
      const context = await renderWithPayRequest({ id: 'pl-1', message: 'Payment complete' });
      expect(context.current().paymentStatus).toBe('Completed');
      const onResponse = mockPaymentPolling.init.mock.calls[0][1];

      act(() => onResponse({ id: 'pl-1', message: 'waiting' }));
      expect(context.current().paymentStatus).toBe('NoPayment');
      expect(mockPaymentPolling.stop).not.toHaveBeenCalled();

      act(() => onResponse({ id: 'pl-1', message: 'Payment complete' }));
      expect(context.current().paymentStatus).toBe('Completed');
      expect(mockPaymentPolling.stop).toHaveBeenCalledTimes(1);

      const payRequest = quoted();
      act(() => onResponse(payRequest));
      expect(context.current().payRequest).toEqual(payRequest);
      expect(context.current().paymentStatus).toBe('Pending');
      expect(mockPaymentPolling.stop).toHaveBeenCalledTimes(2);
      expect(mockWaitPolling.init).toHaveBeenCalledTimes(1);
    });

    it('waits for the payment of a quoted request', async () => {
      const payRequest = quoted();

      const context = await renderWithPayRequest(payRequest);

      expect(context.current().paymentStatus).toBe('Pending');
      expect(context.current().paymentHasQuote(payRequest as never)).toBe(true);
      expect(mockStartTimer).toHaveBeenCalledWith(new Date((payRequest.quote as { expiration: string }).expiration));
      expect(mockWaitPolling.init.mock.calls[0][0]).toContain('v1/lnurlp/wait/pay-1');
      expect(mockPaymentPolling.init).not.toHaveBeenCalled();
    });

    it.each([
      [new Error('network down'), 'network down'],
      [{}, 'Unknown Error'],
    ])('shows the error of a failed request', async (failure, message) => {
      mockStoreGet.mockReturnValue(STORED_URL);
      mockFetchJson.mockRejectedValue(failure);

      const context = renderProvider();

      await waitFor(() => expect(context.current().error).toBe(message));
    });
  });

  describe('waiting for the payment', () => {
    async function waitCallback() {
      const context = await renderWithPayRequest(quoted());
      return { context, onWait: mockWaitPolling.init.mock.calls[0][1] };
    }

    it('closes the services for a completed payment with a redirect', async () => {
      mockRedirectUri = 'https://shop.example.com';
      const { context, onWait } = await waitCallback();

      act(() => onWait({ status: 'Completed' }));

      expect(mockWaitPolling.stop).toHaveBeenCalled();
      expect(context.current().paymentStatus).toBe('Completed');
      expect(mockCloseServices).toHaveBeenCalledWith({ type: 'payment' }, false);
    });

    it('shows the new status and reloads the request after three seconds', async () => {
      const { context, onWait } = await waitCallback();
      jest.useFakeTimers();
      const calls = mockFetchJson.mock.calls.length;

      act(() => onWait({ status: 'Completed' }));

      expect(context.current().paymentStatus).toBe('Completed');
      expect(mockCloseServices).not.toHaveBeenCalled();
      expect(mockFetchJson).toHaveBeenCalledTimes(calls);
      await act(async () => {
        jest.advanceTimersByTime(3000);
      });
      expect(mockFetchJson).toHaveBeenCalledTimes(calls + 1);
    });

    it.each([
      ['the payment is still pending', { status: 'Pending' }],
      ['the answer is an error', { statusCode: 503, message: 'Service Unavailable' }],
    ])('waits for the same payment again after three seconds when %s', async (_, answer) => {
      const { context, onWait } = await waitCallback();
      jest.useFakeTimers();
      const calls = mockFetchJson.mock.calls.length;

      act(() => onWait(answer));

      expect(mockWaitPolling.stop).toHaveBeenCalled();
      expect(context.current().paymentStatus).toBe('Pending');
      expect(mockFetchJson).toHaveBeenCalledTimes(calls);
      await act(async () => {
        jest.advanceTimersByTime(3000);
      });
      expect(mockFetchJson).toHaveBeenCalledTimes(calls + 1);
      expect(mockWaitPolling.init).toHaveBeenCalledTimes(2);
      expect(mockWaitPolling.init.mock.calls[1][0]).toBe(mockWaitPolling.init.mock.calls[0][0]);
    });
  });

  describe('fetchPaymentIdentifier', () => {
    it('does nothing for a request without a quote', async () => {
      const payRequest = { id: 'pl-1' };
      const context = await renderWithPayRequest(payRequest);
      const calls = mockFetchJson.mock.calls.length;

      await act(async () => context.current().fetchPaymentIdentifier(payRequest as never));

      expect(mockFetchJson).toHaveBeenCalledTimes(calls);
      expect(context.current().paymentIdentifier).toBeUndefined();
    });

    it('builds the short OpenCryptoPay link from the session URL', async () => {
      mockStoreGet.mockReturnValue(
        'https://api.example.com/v1/paymentLink/payment?routeId=1&externalId=e&message=m&amount=5&currency=CHF&expiryDate=d&standard=x',
      );
      const payRequest = quoted();
      routeFetchJson([['/paymentLink/payment', payRequest]]);
      const context = renderProvider();
      await waitFor(() => expect(context.current().payRequest).toEqual(payRequest));

      await act(async () => context.current().fetchPaymentIdentifier(payRequest as never));

      expect(context.current().callbackUrl.current).toBe(CALLBACK);
      expect(context.current().paymentIdentifier).toBe(
        'lightning:ENC(https://api.example.com/v1/plp?r=1&e=e&m=m&a=5&c=CHF&d=d&standard=x)',
      );
    });

    it('keeps a path that has no short form', async () => {
      mockSearchParams = new URLSearchParams('lightning=LNURL1');
      mockLnurlDecode.mockReturnValue('https://api.example.com/v1/lnurlp/pl_1');
      const payRequest = quoted();
      routeFetchJson([['/lnurlp/pl_1', payRequest]]);
      const context = renderProvider();
      await waitFor(() => expect(context.current().payRequest).toEqual(payRequest));

      await act(async () => context.current().fetchPaymentIdentifier(payRequest as never));

      expect(context.current().paymentIdentifier).toBe('lightning:ENC(https://api.example.com/v1/lnurlp/pl_1?)');
    });

    it('asks the callback for a Lightning invoice once per callback URL', async () => {
      const payRequest = quoted({ standard: 'LightningBolt11' });
      const context = await renderWithPayRequest(payRequest, [['/lnurlp/cb/', { pr: 'lnbc1' }]]);

      await act(async () => context.current().fetchPaymentIdentifier(payRequest as never));
      await act(async () => context.current().fetchPaymentIdentifier(payRequest as never));

      const callbacks = fetchJsonUrls().filter((value) => value.startsWith(CALLBACK));
      expect(callbacks).toEqual([`${CALLBACK_REQUEST}?quote=quote-1&amount=1000`]);
      expect(context.current().paymentIdentifier).toBe('lnbc1');
      expect(context.current().isLoadingPaymentIdentifier).toBe(false);
    });

    it('asks the callback for a pay-to-address URI with method and asset', async () => {
      const payRequest = quoted({ standard: 'PayToAddress' });
      const context = await renderWithPayRequest(payRequest, [['/lnurlp/cb/', { uri: 'ethereum:0x1' }]]);

      await act(async () => context.current().fetchPaymentIdentifier(payRequest as never, 'Ethereum' as never, 'ETH'));

      expect(fetchJsonUrls()).toContain(`${CALLBACK_REQUEST}?quote=quote-1&method=Ethereum&asset=ETH`);
      expect(context.current().paymentIdentifier).toBe('ethereum:0x1');
    });

    it.each([
      [undefined, 'ETH'],
      ['Ethereum', undefined],
    ])('waits for method %s and asset %s before asking for a pay-to-address URI', async (method, asset) => {
      const payRequest = quoted({ standard: 'PayToAddress' });
      const context = await renderWithPayRequest(payRequest);
      const calls = mockFetchJson.mock.calls.length;

      await act(async () => context.current().fetchPaymentIdentifier(payRequest as never, method as never, asset));

      expect(mockFetchJson).toHaveBeenCalledTimes(calls);
    });

    it.each([[{ statusCode: 409 }], [null]])('keeps no identifier for the callback answer %j', async (answer) => {
      const payRequest = quoted({ standard: 'LightningBolt11' });
      const context = await renderWithPayRequest(payRequest, [['/lnurlp/cb/', answer]]);

      await act(async () => context.current().fetchPaymentIdentifier(payRequest as never));

      expect(context.current().paymentIdentifier).toBeUndefined();
      expect(context.current().isLoadingPaymentIdentifier).toBe(false);
    });

    it('ignores an answer for a callback URL that is no longer current', async () => {
      const payRequest = quoted({ standard: 'PayToAddress' });
      let answerFirst: (value: unknown) => void = () => undefined;
      const context = await renderWithPayRequest(payRequest, [
        ['asset=ETH', () => new Promise((resolve) => (answerFirst = resolve))],
        ['asset=USDT', { uri: 'ethereum:usdt' }],
      ]);

      act(() => {
        context.current().fetchPaymentIdentifier(payRequest as never, 'Ethereum' as never, 'ETH');
      });
      await act(async () => context.current().fetchPaymentIdentifier(payRequest as never, 'Ethereum' as never, 'USDT'));
      await act(async () => answerFirst({ uri: 'ethereum:eth' }));

      expect(context.current().paymentIdentifier).toBe('ethereum:usdt');
    });

    it('shows a failed callback as an error', async () => {
      const payRequest = quoted({ standard: 'LightningBolt11' });
      const context = await renderWithPayRequest(payRequest, [
        [
          '/lnurlp/cb/',
          () => {
            throw new Error('callback failed');
          },
        ],
      ]);

      await act(async () => context.current().fetchPaymentIdentifier(payRequest as never));

      expect(context.current().error).toBe('callback failed');
      expect(context.current().paymentIdentifier).toBeUndefined();
      expect(context.current().isLoadingPaymentIdentifier).toBe(false);
    });
  });

  describe('MetaMask in-app browser', () => {
    const WALLET_REQUEST = 'https://api.example.com/v1/lnurlp/wallet/pl_1/?quote=quote-1&account=0xabc&chain=1';
    const REPORT = 'https://api.example.com/v1/lnurlp/tx/pl_1/?quote=quote-1&method=Ethereum&tx=0xtx&account=0xabc';
    const transaction = {
      chainId: '0x1',
      from: '0xabc',
      to: '0xdeuro',
      data: '0xa9059cbb',
      value: '0x0',
    };
    const payable = { state: 'Payable', blockchain: 'Ethereum', asset: 'dEURO', amount: 3 };
    const sent = { state: 'Sent', txId: '0xtx' };
    const unsupported = { state: 'UnsupportedBlockchain' };
    const insufficient = { state: 'InsufficientBalance', blockchain: 'Ethereum' };
    const quote2 = { id: 'quote-2', expiration: new Date(Date.now() + 600000).toISOString(), payment: 'pay-2' };

    // the API's answers: to the wallet check (without send), to the tap on Pay (send=true) and to the report; a function
    // answers when it is called (a deferred answer or a thrown error)
    let checkAnswer: unknown;
    let sendAnswer: unknown;
    let reportAnswer: unknown;
    const answer = (value: unknown) => (typeof value === 'function' ? value() : value);
    const walletRoutes: Route[] = [
      ['/lnurlp/wallet/', (target: string) => answer(target.includes('send=true') ? sendAnswer : checkAnswer)],
      ['/lnurlp/tx/', () => answer(reportAnswer)],
    ];

    let walletListener: () => void;
    let unsubscribe: jest.Mock;

    function inAppBrowser(): void {
      mockMetaMask.isInstalled.mockReturnValue(true);
      mockMetaMask.getWalletType.mockReturnValue('InAppBrowser');
      mockMetaMask.requestAccount.mockResolvedValue('0xabc');
      mockMetaMask.requestChainId.mockResolvedValue(1);
      unsubscribe = jest.fn();
      mockMetaMask.onWalletChange.mockImplementation((listener: () => void) => {
        walletListener = listener;
        return unsubscribe;
      });
    }

    function walletRequests(): string[] {
      return fetchJsonUrls().filter((target) => target.includes('/lnurlp/wallet/'));
    }

    function reports(): string[] {
      return fetchJsonUrls().filter((target) => target.includes('/lnurlp/tx/'));
    }

    // the page loads the payment request `payRequest`, the wallet routes stay as they are
    async function showPayRequest(context: { current: () => ContextValue }, payRequest: Record<string, unknown>) {
      routeFetchJson([['/paymentLink/payment', payRequest], ...walletRoutes]);
      await act(async () => context.current().fetchPayRequest(STORED_URL));
    }

    beforeEach(() => {
      checkAnswer = payable;
      sendAnswer = { ...payable, transaction };
      reportAnswer = {};
    });

    it.each([
      ['not installed', () => mockMetaMask.isInstalled.mockReturnValue(false)],
      ['another wallet type', () => mockMetaMask.getWalletType.mockReturnValue('MetaMask')],
    ])('asks the wallet and the API nothing when %s', async (_case, setup) => {
      inAppBrowser();
      setup();

      const context = await renderWithPayRequest(quoted(), walletRoutes);

      expect(mockMetaMask.requestAccount).not.toHaveBeenCalled();
      expect(mockMetaMask.onWalletChange).not.toHaveBeenCalled();
      expect(walletRequests()).toEqual([]);
      expect(context.current().metaMaskPayment).toBeUndefined();
    });

    it('asks the wallet and the API nothing for a request without a quote', async () => {
      inAppBrowser();

      const context = await renderWithPayRequest({ id: 'pl-1' }, walletRoutes);

      expect(mockMetaMask.requestAccount).not.toHaveBeenCalled();
      expect(context.current().metaMaskPayment).toBeUndefined();
      expect(context.current().metaMaskError).toBeUndefined();
    });

    it("asks the API with the wallet's account and chain, without send, and keeps its answer", async () => {
      inAppBrowser();
      const check = deferred<unknown>();
      checkAnswer = () => check.promise;

      const context = await renderWithPayRequest(quoted(), walletRoutes);
      await waitFor(() => expect(walletRequests()).toEqual([WALLET_REQUEST]));
      expect(context.current().isLoadingMetaMask).toBe(true);
      expect(context.current().metaMaskPayment).toBeUndefined();

      await act(async () => check.resolve(payable));

      expect(context.current().metaMaskPayment).toEqual(payable);
      expect(context.current().metaMaskError).toBeUndefined();
      expect(context.current().isLoadingMetaMask).toBe(false);
    });

    it.each([
      ['Sent', sent],
      ['UnsupportedBlockchain', unsupported],
      ['InsufficientBalance', insufficient],
    ])('keeps the answer %s', async (_case, state) => {
      inAppBrowser();
      checkAnswer = state;

      const context = await renderWithPayRequest(quoted(), walletRoutes);

      await waitFor(() => expect(context.current().metaMaskPayment).toEqual(state));
      expect(context.current().metaMaskError).toBeUndefined();
    });

    it.each([
      ['its message', { statusCode: 404, message: 'No pending payment found' }, 'No pending payment found'],
      ['a generic message without one', { statusCode: 503 }, 'Failed to get payment information'],
    ])('shows an error answer of the API with %s', async (_case, error, message) => {
      inAppBrowser();
      checkAnswer = error;

      const context = await renderWithPayRequest(quoted(), walletRoutes);

      await waitFor(() => expect(context.current().metaMaskError).toBe(message));
      expect(context.current().metaMaskPayment).toBeUndefined();
      expect(context.current().isLoadingMetaMask).toBe(false);
    });

    it('shows that the wallet has no account and asks the API nothing', async () => {
      inAppBrowser();
      mockMetaMask.requestAccount.mockResolvedValue(undefined);

      const context = await renderWithPayRequest(quoted(), walletRoutes);

      await waitFor(() => expect(context.current().metaMaskError).toBe('Failed to get account'));
      expect(mockMetaMask.requestChainId).not.toHaveBeenCalled();
      expect(walletRequests()).toEqual([]);
    });

    it('shows the pending-request hint when the wallet is still processing the account request', async () => {
      inAppBrowser();
      mockMetaMask.requestAccount.mockRejectedValue(new Error('Already processing unlock. Please wait.'));

      const context = await renderWithPayRequest(quoted(), walletRoutes);

      await waitFor(() =>
        expect(context.current().metaMaskError).toBe('Please confirm or close the pending request in your wallet.'),
      );
      expect(walletRequests()).toEqual([]);
    });

    it('asks again for the new quote when the pay request changes and stops listening to the wallet for the old one', async () => {
      inAppBrowser();
      const context = await renderWithPayRequest(quoted(), walletRoutes);
      await waitFor(() => expect(context.current().metaMaskPayment).toEqual(payable));
      checkAnswer = { ...payable, amount: 4 };

      await showPayRequest(context, quoted({ quote: { ...quote2, payment: 'pay-1' } }));

      await waitFor(() => expect(context.current().metaMaskPayment).toEqual({ ...payable, amount: 4 }));
      expect(walletRequests()).toEqual([WALLET_REQUEST, WALLET_REQUEST.replace('quote-1', 'quote-2')]);
      expect(unsubscribe).toHaveBeenCalledTimes(1);
      expect(mockMetaMask.onWalletChange).toHaveBeenCalledTimes(2);
    });

    it('asks again with the new chain when the wallet switches its network, and stops listening on unmount', async () => {
      inAppBrowser();
      const context = await renderWithPayRequest(quoted(), walletRoutes);
      await waitFor(() => expect(context.current().metaMaskPayment).toEqual(payable));
      mockMetaMask.requestChainId.mockResolvedValue(137);
      checkAnswer = unsupported;

      await act(async () => walletListener());

      expect(walletRequests()).toEqual([WALLET_REQUEST, WALLET_REQUEST.replace('chain=1', 'chain=137')]);
      expect(context.current().metaMaskPayment).toEqual(unsupported);

      context.unmount();
      expect(unsubscribe).toHaveBeenCalled();
    });

    it('drops the error of an earlier wallet check once a later check answers', async () => {
      inAppBrowser();
      checkAnswer = { statusCode: 503, message: 'Paused' };
      const context = await renderWithPayRequest(quoted(), walletRoutes);
      await waitFor(() => expect(context.current().metaMaskError).toBe('Paused'));

      checkAnswer = payable;
      await act(async () => walletListener());

      expect(context.current().metaMaskError).toBeUndefined();
      expect(context.current().metaMaskPayment).toEqual(payable);
    });

    it('offers no Pay with the answer of an earlier wallet check once a later check fails', async () => {
      inAppBrowser();
      const context = await renderWithPayRequest(quoted(), walletRoutes);
      await waitFor(() => expect(context.current().metaMaskPayment).toEqual(payable));

      checkAnswer = () => {
        throw new Error('Failed to fetch');
      };
      await act(async () => walletListener());

      expect(context.current().metaMaskPayment).toBeUndefined();
      expect(context.current().metaMaskError).toBe('Failed to fetch');
    });

    it.each([
      ['the newer one answers first', true],
      ['the older one answers first', false],
    ])('applies only the answer of the newest of two wallet checks in flight when %s', async (_case, newerFirst) => {
      inAppBrowser();
      const older = deferred<unknown>();
      const newer = deferred<unknown>();
      checkAnswer = () => older.promise;
      const context = await renderWithPayRequest(quoted(), walletRoutes);
      await waitFor(() => expect(walletRequests()).toHaveLength(1));

      checkAnswer = () => newer.promise;
      await act(async () => walletListener());
      expect(walletRequests()).toHaveLength(2);

      if (newerFirst) {
        await act(async () => newer.resolve(unsupported));
        expect(context.current().isLoadingMetaMask).toBe(false);
        await act(async () => older.resolve(payable));
      } else {
        await act(async () => older.resolve(payable));
        expect(context.current().isLoadingMetaMask).toBe(true);
        expect(context.current().metaMaskPayment).toBeUndefined();
        await act(async () => newer.resolve(unsupported));
      }

      expect(context.current().metaMaskPayment).toEqual(unsupported);
      expect(context.current().isLoadingMetaMask).toBe(false);
    });

    it('drops the answer of a wallet check that arrives once the page shows no payment', async () => {
      inAppBrowser();
      const check = deferred<unknown>();
      checkAnswer = () => check.promise;
      const context = await renderWithPayRequest(quoted(), walletRoutes);
      await waitFor(() => expect(walletRequests()).toHaveLength(1));
      await showPayRequest(context, { id: 'pl-1', message: 'Payment complete' });

      await act(async () => check.resolve(payable));

      expect(context.current().metaMaskPayment).toBeUndefined();
      expect(context.current().isLoadingMetaMask).toBe(false);
    });

    describe('payWithMetaMask', () => {
      async function readyToPay() {
        inAppBrowser();
        const context = await renderWithPayRequest(quoted(), walletRoutes);
        await waitFor(() => expect(context.current().metaMaskPayment).toEqual(payable));
        return context;
      }

      // taps Pay while the wallet holds its answer back; returns the end of the payment attempt
      async function tapPayWithOpenWallet(context: { current: () => ContextValue }) {
        const wallet = deferred<string>();
        mockMetaMask.sendTransaction.mockReturnValue(wallet.promise);
        let paying = Promise.resolve();
        act(() => {
          paying = context.current().payWithMetaMask();
        });
        await waitFor(() => expect(mockMetaMask.sendTransaction).toHaveBeenCalledWith(transaction));
        return { wallet, paying: () => paying };
      }

      it('does nothing without a quote', async () => {
        inAppBrowser();
        const context = await renderWithPayRequest({ id: 'pl-1' }, walletRoutes);

        await act(async () => context.current().payWithMetaMask());

        expect(mockMetaMask.requestAccount).not.toHaveBeenCalled();
        expect(mockMetaMask.sendTransaction).not.toHaveBeenCalled();
      });

      it('sends the transaction of the API unchanged, reports its hash with the account, then shows the answer after it', async () => {
        const context = await readyToPay();
        checkAnswer = sent;

        const { wallet, paying } = await tapPayWithOpenWallet(context);
        expect(context.current().isMetaMaskPaying).toBe(true);
        expect(walletRequests()).toEqual([WALLET_REQUEST, `${WALLET_REQUEST}&send=true`]);
        expect(reports()).toEqual([]);

        await act(async () => {
          wallet.resolve('0xtx');
          await paying();
        });

        expect(reports()).toEqual([REPORT]);
        // the answer after the report
        expect(fetchJsonUrls().slice(-2)).toEqual([REPORT, WALLET_REQUEST]);
        expect(context.current().metaMaskPayment).toEqual(sent);
        expect(context.current().metaMaskError).toBeUndefined();
        expect(context.current().isMetaMaskPaying).toBe(false);
      });

      it.each([
        ['Sent', sent],
        ['UnsupportedBlockchain', unsupported],
        ['InsufficientBalance', insufficient],
      ])('shows the answer %s of the tap and sends nothing', async (_case, state) => {
        const context = await readyToPay();
        sendAnswer = state;

        await act(async () => context.current().payWithMetaMask());

        expect(mockMetaMask.sendTransaction).not.toHaveBeenCalled();
        expect(reports()).toEqual([]);
        expect(context.current().metaMaskPayment).toEqual(state);
        expect(context.current().metaMaskError).toBeUndefined();
        expect(context.current().isMetaMaskPaying).toBe(false);
      });

      it('sends nothing for a payable answer without a transaction', async () => {
        const context = await readyToPay();
        sendAnswer = payable;

        await act(async () => context.current().payWithMetaMask());

        expect(mockMetaMask.sendTransaction).not.toHaveBeenCalled();
        expect(context.current().metaMaskError).toBe('Failed to get payment information');
        expect(context.current().metaMaskPayment).toEqual(payable);
      });

      it('shows an error answer of the tap and sends nothing', async () => {
        const context = await readyToPay();
        sendAnswer = { statusCode: 404, message: 'No actual quote found' };

        await act(async () => context.current().payWithMetaMask());

        expect(mockMetaMask.sendTransaction).not.toHaveBeenCalled();
        expect(context.current().metaMaskError).toBe('No actual quote found');
        expect(context.current().isMetaMaskPaying).toBe(false);
      });

      it('ends a cancel in the wallet without an error, without a report and without asking again', async () => {
        const context = await readyToPay();
        mockMetaMask.sendTransaction.mockRejectedValue({ code: 4001, message: 'User denied transaction signature.' });

        await act(async () => context.current().payWithMetaMask());

        expect(context.current().metaMaskError).toBeUndefined();
        expect(reports()).toEqual([]);
        expect(walletRequests()).toEqual([WALLET_REQUEST, `${WALLET_REQUEST}&send=true`]);
        expect(context.current().metaMaskPayment).toEqual(payable);
        expect(context.current().isMetaMaskPaying).toBe(false);
      });

      it('shows another wallet error with Pay, for its payment only', async () => {
        const context = await readyToPay();
        mockMetaMask.sendTransaction.mockRejectedValue(new Error('insufficient funds for gas'));

        await act(async () => context.current().payWithMetaMask());

        expect(context.current().metaMaskError).toBe('insufficient funds for gas');
        expect(context.current().metaMaskPayment).toEqual(payable);
        expect(reports()).toEqual([]);

        // the link's next payment
        await showPayRequest(context, quoted({ quote: quote2 }));

        await waitFor(() => expect(walletRequests()).toHaveLength(3));
        expect(context.current().metaMaskError).toBeUndefined();
        expect(context.current().metaMaskPayment).toEqual(payable);
      });

      it('shows the pending-request hint when the wallet is still processing the payment', async () => {
        const context = await readyToPay();
        mockMetaMask.sendTransaction.mockRejectedValue(
          new Error('Already processing eth_sendTransaction. Please wait.'),
        );

        await act(async () => context.current().payWithMetaMask());

        expect(context.current().metaMaskError).toBe('Please confirm or close the pending request in your wallet.');
        expect(reports()).toEqual([]);
        expect(context.current().isMetaMaskPaying).toBe(false);
      });

      it('shows the message of a refused report with the answer after it, and drops it on the next tap', async () => {
        const context = await readyToPay();
        mockMetaMask.sendTransaction.mockResolvedValue('0xtx');
        reportAnswer = { statusCode: 400, message: 'Invalid transaction id' };

        await act(async () => context.current().payWithMetaMask());

        expect(reports()).toEqual([REPORT]);
        expect(walletRequests()).toHaveLength(3);
        expect(context.current().metaMaskError).toBe('Invalid transaction id');
        expect(context.current().metaMaskPayment).toEqual(payable);
        expect(context.current().isMetaMaskReportHeld).toBe(false);

        // the next tap, cancelled in the wallet
        mockMetaMask.sendTransaction.mockRejectedValue({ code: 4001, message: 'User denied transaction signature.' });
        await act(async () => context.current().payWithMetaMask());

        expect(context.current().metaMaskError).toBeUndefined();
        expect(reports()).toHaveLength(1);
      });

      it('shows nothing of a payment the page no longer shows, and asks for the payment it shows', async () => {
        const context = await readyToPay();
        const { wallet, paying } = await tapPayWithOpenWallet(context);

        // the merchant cancelled the payment, and the link has its next one, with its own answer
        checkAnswer = { ...payable, amount: 4 };
        await showPayRequest(context, quoted({ quote: quote2 }));
        await waitFor(() => expect(context.current().metaMaskPayment).toEqual({ ...payable, amount: 4 }));

        // the wallet sends the transfer of the cancelled payment, which the API refuses
        reportAnswer = { statusCode: 404, message: 'No pending payment found' };
        await act(async () => {
          wallet.resolve('0xtx');
          await paying();
        });

        expect(reports()).toEqual([REPORT]);
        expect(walletRequests().slice(-1)[0]).toBe(WALLET_REQUEST.replace('quote-1', 'quote-2'));
        expect(context.current().metaMaskError).toBeUndefined();
        expect(context.current().metaMaskPayment).toEqual({ ...payable, amount: 4 });
        expect(context.current().isMetaMaskPaying).toBe(false);
      });

      it('shows no wallet error that arrives after the page moved on to another payment', async () => {
        const context = await readyToPay();
        const { wallet, paying } = await tapPayWithOpenWallet(context);
        await showPayRequest(context, quoted({ quote: quote2 }));
        await waitFor(() => expect(walletRequests()).toHaveLength(3));

        await act(async () => {
          wallet.reject(new Error('insufficient funds for gas'));
          await paying();
        });

        expect(context.current().metaMaskError).toBeUndefined();
        expect(context.current().metaMaskPayment).toEqual(payable);
        expect(reports()).toEqual([]);
      });

      it('asks nothing after the report once the page shows no payment', async () => {
        const context = await readyToPay();
        const { wallet, paying } = await tapPayWithOpenWallet(context);
        await showPayRequest(context, { id: 'pl-1', message: 'Payment complete' });

        await act(async () => {
          wallet.resolve('0xtx');
          await paying();
        });

        expect(reports()).toEqual([REPORT]);
        expect(walletRequests()).toEqual([WALLET_REQUEST, `${WALLET_REQUEST}&send=true`]);
        expect(context.current().metaMaskPayment).toBeUndefined();
        expect(context.current().isMetaMaskPaying).toBe(false);
      });

      it('shows the answer of a wallet check that started after the tap, not the later answer of the tap', async () => {
        const context = await readyToPay();
        const tap = deferred<unknown>();
        sendAnswer = () => tap.promise;
        let paying = Promise.resolve();
        act(() => {
          paying = context.current().payWithMetaMask();
        });
        await waitFor(() => expect(walletRequests()).toHaveLength(2));

        checkAnswer = insufficient;
        await act(async () => walletListener());
        expect(context.current().metaMaskPayment).toEqual(insufficient);

        await act(async () => {
          tap.resolve(unsupported);
          await paying;
        });

        expect(context.current().metaMaskPayment).toEqual(insufficient);
        expect(mockMetaMask.sendTransaction).not.toHaveBeenCalled();
        expect(context.current().isMetaMaskPaying).toBe(false);
      });

      it('drops the error of a failed tap when the wallet switches its account or network', async () => {
        const context = await readyToPay();
        mockMetaMask.sendTransaction.mockRejectedValue(new Error('insufficient funds for gas'));
        await act(async () => context.current().payWithMetaMask());
        expect(context.current().metaMaskError).toBe('insufficient funds for gas');

        await act(async () => walletListener());

        expect(context.current().metaMaskError).toBeUndefined();
        expect(context.current().metaMaskPayment).toEqual(payable);
      });

      it('drops the answer of a wallet check started before the report that arrives after the check that followed it', async () => {
        const context = await readyToPay();
        const before = deferred<unknown>();
        checkAnswer = () => before.promise;
        act(() => walletListener());
        await waitFor(() => expect(walletRequests()).toHaveLength(2));
        expect(context.current().isLoadingMetaMask).toBe(true);

        checkAnswer = sent;
        mockMetaMask.sendTransaction.mockResolvedValue('0xtx');
        await act(async () => context.current().payWithMetaMask());
        expect(context.current().metaMaskPayment).toEqual(sent);
        expect(context.current().isLoadingMetaMask).toBe(false);

        await act(async () => before.resolve(payable));

        expect(context.current().metaMaskPayment).toEqual(sent);
        expect(context.current().isLoadingMetaMask).toBe(false);
      });

      describe('a report that does not reach the API', () => {
        it.each([
          [
            'a network error',
            () => {
              throw new TypeError('Failed to fetch');
            },
            'Failed to fetch',
          ],
          ['503', { statusCode: 503, message: 'Service Unavailable' }, 'Service Unavailable'],
          ['429', { statusCode: 429, message: 'Too Many Requests' }, 'Too Many Requests'],
        ])(
          'holds the hash after %s while the API answers Payable, sends nothing more and reports it again',
          async (_case, failure, message) => {
            const context = await readyToPay();
            mockMetaMask.sendTransaction.mockResolvedValue('0xtx');
            reportAnswer = failure;

            await act(async () => context.current().payWithMetaMask());

            expect(reports()).toEqual([REPORT]);
            expect(context.current().isMetaMaskReportHeld).toBe(true);
            expect(context.current().metaMaskError).toBe(message);
            expect(context.current().metaMaskPayment).toEqual(payable);

            // no second transfer while the hash is held
            await act(async () => context.current().payWithMetaMask());
            expect(mockMetaMask.sendTransaction).toHaveBeenCalledTimes(1);
            expect(walletRequests()).toHaveLength(3);

            // the same report again, then the API's answer
            reportAnswer = {};
            checkAnswer = sent;
            await act(async () => context.current().reportMetaMaskPaymentAgain());

            expect(reports()).toEqual([REPORT, REPORT]);
            expect(context.current().isMetaMaskReportHeld).toBe(false);
            expect(context.current().metaMaskError).toBeUndefined();
            expect(context.current().metaMaskPayment).toEqual(sent);
            expect(context.current().isMetaMaskPaying).toBe(false);
            expect(mockMetaMask.sendTransaction).toHaveBeenCalledTimes(1);
          },
        );

        it('drops the hash after a report the API answered with an error, and shows its message with Pay', async () => {
          const context = await readyToPay();
          mockMetaMask.sendTransaction.mockResolvedValue('0xtx');
          reportAnswer = { statusCode: 404, message: 'No pending payment found' };

          await act(async () => context.current().payWithMetaMask());

          expect(context.current().isMetaMaskReportHeld).toBe(false);
          expect(mockStoredReport).toBeUndefined();
          expect(context.current().metaMaskError).toBe('No pending payment found');
          expect(context.current().metaMaskPayment).toEqual(payable);
        });

        it('keeps the hash held through an error answer of the pay request', async () => {
          const context = await readyToPay();
          mockMetaMask.sendTransaction.mockResolvedValue('0xtx');
          reportAnswer = { statusCode: 503, message: 'Service Unavailable' };
          await act(async () => context.current().payWithMetaMask());
          expect(context.current().isMetaMaskReportHeld).toBe(true);

          await showPayRequest(context, { statusCode: 400, message: 'Bad Request' });
          expect(mockStoredReport).toBeDefined();

          await showPayRequest(context, quoted());
          await waitFor(() => expect(context.current().isMetaMaskReportHeld).toBe(true));

          await act(async () => context.current().payWithMetaMask());
          expect(mockMetaMask.sendTransaction).toHaveBeenCalledTimes(1);
          expect(reports()).toEqual([REPORT]);
        });

        it.each([
          ['404', { statusCode: 404, message: 'No actual quote found' }],
          ['200', {}],
        ])(
          'holds the hash no more after a report the API answered with %s, also when the check after it fails, and lets the next check decide',
          async (_case, report) => {
            const context = await readyToPay();
            mockMetaMask.sendTransaction.mockResolvedValue('0xtx');
            reportAnswer = report;
            checkAnswer = { statusCode: 503, message: 'Paused' };

            await act(async () => context.current().payWithMetaMask());

            // the failed check's error, no Pay (no answer), nothing held
            expect(context.current().isMetaMaskReportHeld).toBe(false);
            expect(mockStoredReport).toBeUndefined();
            expect(context.current().metaMaskError).toBe('Paused');
            expect(context.current().metaMaskPayment).toBeUndefined();

            // the next check decides
            checkAnswer = sent;
            await act(async () => walletListener());
            expect(context.current().metaMaskPayment).toEqual(sent);
            expect(context.current().metaMaskError).toBeUndefined();
          },
        );

        it('shows Sent without an error when the API answers Sent after a failed report', async () => {
          const context = await readyToPay();
          mockMetaMask.sendTransaction.mockResolvedValue('0xtx');
          reportAnswer = { statusCode: 404, message: 'No actual quote found' };
          checkAnswer = sent;

          await act(async () => context.current().payWithMetaMask());

          // the quote expired while the wallet sent: 404, although the API recorded the report
          expect(context.current().isMetaMaskReportHeld).toBe(false);
          expect(mockStoredReport).toBeUndefined();
          expect(context.current().metaMaskError).toBeUndefined();
          expect(context.current().metaMaskPayment).toEqual(sent);
        });

        it('holds the hash when the API cannot be asked after the failed report either', async () => {
          const context = await readyToPay();
          mockMetaMask.sendTransaction.mockResolvedValue('0xtx');
          reportAnswer = { statusCode: 503, message: 'Service Unavailable' };
          checkAnswer = { statusCode: 503, message: 'Paused' };

          await act(async () => context.current().payWithMetaMask());

          expect(context.current().isMetaMaskReportHeld).toBe(true);
          expect(context.current().metaMaskError).toBe('Service Unavailable');
          expect(context.current().metaMaskPayment).toBeUndefined();
        });

        it('keeps holding the hash while the report again does not reach the API', async () => {
          const context = await readyToPay();
          mockMetaMask.sendTransaction.mockResolvedValue('0xtx');
          reportAnswer = { statusCode: 503, message: 'Service Unavailable' };
          await act(async () => context.current().payWithMetaMask());

          reportAnswer = { statusCode: 502, message: 'Bad Gateway' };
          await act(async () => context.current().reportMetaMaskPaymentAgain());

          expect(reports()).toEqual([REPORT, REPORT]);
          expect(context.current().isMetaMaskReportHeld).toBe(true);
          expect(context.current().metaMaskError).toBe('Bad Gateway');
        });

        it.each([
          ['another payment', quoted({ quote: quote2 })],
          ['no payment', { id: 'pl-1', message: 'Payment complete' }],
        ])('drops the held hash once the page shows %s', async (_case, payRequest) => {
          const context = await readyToPay();
          mockMetaMask.sendTransaction.mockResolvedValue('0xtx');
          reportAnswer = { statusCode: 503, message: 'Service Unavailable' };
          await act(async () => context.current().payWithMetaMask());
          expect(context.current().isMetaMaskReportHeld).toBe(true);

          await showPayRequest(context, payRequest);

          expect(context.current().isMetaMaskReportHeld).toBe(false);
          expect(context.current().metaMaskError).toBeUndefined();
          expect(mockStoredReport).toBeUndefined();
          await act(async () => context.current().reportMetaMaskPaymentAgain());
          expect(reports()).toEqual([REPORT]);
        });
      });

      describe('a report the API has not confirmed', () => {
        const STORED = { payment: 'pay-1', quote: 'quote-1', method: 'Ethereum', tx: '0xtx', account: '0xabc' };

        it('holds the hash from the moment the wallet returns it, so a reload during the report offers no Pay', async () => {
          const context = await readyToPay();
          mockMetaMask.sendTransaction.mockResolvedValue('0xtx');
          const report = deferred<unknown>();
          reportAnswer = () => report.promise;
          let paying = Promise.resolve();
          act(() => {
            paying = context.current().payWithMetaMask();
          });

          await waitFor(() => expect(reports()).toEqual([REPORT]));
          expect(JSON.parse(mockStoredReport as string)).toEqual(STORED);
          expect(context.current().isMetaMaskReportHeld).toBe(true);

          // the page is reloaded while the report is on its way
          context.unmount();
          const reloaded = await renderWithPayRequest(quoted(), walletRoutes);
          await waitFor(() => expect(reloaded.current().metaMaskPayment).toEqual(payable));
          expect(reloaded.current().isMetaMaskReportHeld).toBe(true);
          await act(async () => reloaded.current().payWithMetaMask());
          expect(mockMetaMask.sendTransaction).toHaveBeenCalledTimes(1);

          await act(async () => {
            report.resolve({});
            await paying;
          });
        });

        it('drops the hash after a report the API accepted and shows its answer, Pay when it answers Payable', async () => {
          const context = await readyToPay();
          mockMetaMask.sendTransaction.mockResolvedValue('0xtx');

          await act(async () => context.current().payWithMetaMask());

          // the API's node showed that the transaction pays elsewhere: Payable after a 200
          expect(reports()).toEqual([REPORT]);
          expect(context.current().isMetaMaskReportHeld).toBe(false);
          expect(mockStoredReport).toBeUndefined();
          expect(context.current().metaMaskError).toBeUndefined();
          expect(context.current().metaMaskPayment).toEqual(payable);
        });

        it('offers to report the held hash again after a reload of the page, without reporting it by itself', async () => {
          mockStoredReport = JSON.stringify(STORED);
          inAppBrowser();
          const context = await renderWithPayRequest(quoted({ quote: { ...quote2, payment: 'pay-1' } }), walletRoutes);
          await waitFor(() => expect(context.current().metaMaskPayment).toEqual(payable));

          expect(context.current().isMetaMaskReportHeld).toBe(true);
          expect(context.current().metaMaskError).toBeUndefined();
          expect(reports()).toEqual([]);
          expect(mockStoredReport).toBe(JSON.stringify(STORED));

          // the same report, of the quote it was sent for
          checkAnswer = sent;
          await act(async () => context.current().reportMetaMaskPaymentAgain());

          expect(reports()).toEqual([REPORT]);
          expect(context.current().isMetaMaskReportHeld).toBe(false);
          expect(context.current().metaMaskPayment).toEqual(sent);
        });

        it('drops a held hash of another payment once the page shows its payment', async () => {
          mockStoredReport = JSON.stringify({ ...STORED, payment: 'pay-0' });
          inAppBrowser();

          const context = await renderWithPayRequest(quoted(), walletRoutes);

          await waitFor(() => expect(mockStoredReport).toBeUndefined());
          expect(context.current().isMetaMaskReportHeld).toBe(false);
        });

        it('holds nothing for an unreadable stored report', async () => {
          mockStoredReport = '{not json';
          inAppBrowser();

          const context = await renderWithPayRequest(quoted(), walletRoutes);
          await waitFor(() => expect(context.current().metaMaskPayment).toEqual(payable));

          expect(context.current().isMetaMaskReportHeld).toBe(false);
        });

        it('drops the held hash when a wallet check answers Sent', async () => {
          mockStoredReport = JSON.stringify(STORED);
          inAppBrowser();
          const context = await renderWithPayRequest(quoted(), walletRoutes);
          await waitFor(() => expect(context.current().metaMaskPayment).toEqual(payable));
          expect(context.current().isMetaMaskReportHeld).toBe(true);

          checkAnswer = sent;
          await act(async () => walletListener());

          expect(context.current().isMetaMaskReportHeld).toBe(false);
          expect(mockStoredReport).toBeUndefined();
          expect(context.current().metaMaskPayment).toEqual(sent);
        });

        it('drops the held hash when its report again is refused, and offers Pay', async () => {
          mockStoredReport = JSON.stringify(STORED);
          inAppBrowser();
          const context = await renderWithPayRequest(quoted(), walletRoutes);
          await waitFor(() => expect(context.current().metaMaskPayment).toEqual(payable));
          reportAnswer = { statusCode: 400, message: 'Transaction does not pay this quote' };

          await act(async () => context.current().reportMetaMaskPaymentAgain());

          expect(reports()).toEqual([REPORT]);
          expect(context.current().isMetaMaskReportHeld).toBe(false);
          expect(mockStoredReport).toBeUndefined();
          expect(context.current().metaMaskError).toBe('Transaction does not pay this quote');
          expect(context.current().metaMaskPayment).toEqual(payable);
        });
      });
    });
  });

  it('assigns the link by its unique id and reloads the payment request', async () => {
    const context = await renderWithPayRequest({
      id: 'pl_blank1',
      externalId: 'ext-1',
      statusCode: 400,
      message: 'Payment link not assigned',
      code: 'PAYMENT_LINK_NOT_ASSIGNED',
    });
    mockAssignPaymentLink.mockResolvedValue(undefined);
    const calls = mockFetchJson.mock.calls.length;

    await act(async () => context.current().assignLink('pl_blank1', 'ext-1', 'Shop'));

    expect(mockAssignPaymentLink).toHaveBeenCalledWith(
      { uniqueId: 'pl_blank1', publicName: 'Shop' },
      undefined,
      'ext-1',
    );
    expect(mockFetchJson).toHaveBeenCalledTimes(calls + 1);
  });

  it('assigns a link without external id by its unique id alone', async () => {
    const context = await renderWithPayRequest({
      id: 'pl_blank2',
      statusCode: 400,
      message: 'Payment link not assigned',
      code: 'PAYMENT_LINK_NOT_ASSIGNED',
    });
    mockAssignPaymentLink.mockResolvedValue(undefined);

    await act(async () => context.current().assignLink('pl_blank2', undefined, 'Shop'));

    expect(mockAssignPaymentLink).toHaveBeenCalledWith(
      { uniqueId: 'pl_blank2', publicName: 'Shop' },
      undefined,
      undefined,
    );
  });

  // The backend's "not assigned" answer carries `"externalId": null` for a blank without one; the SDK's
  // query builder drops only `undefined`, so a null must not reach it as `externalLinkId=null`.
  it('sends no external id narrowing when the answer carries externalId null', async () => {
    const context = await renderWithPayRequest({
      id: 'pl_blank3',
      externalId: null,
      statusCode: 400,
      message: 'Payment link not assigned',
      code: 'PAYMENT_LINK_NOT_ASSIGNED',
    });
    mockAssignPaymentLink.mockResolvedValue(undefined);
    const calls = mockFetchJson.mock.calls.length;

    await act(async () => context.current().assignLink('pl_blank3', null, 'Shop'));

    expect(mockAssignPaymentLink).toHaveBeenCalledWith(
      { uniqueId: 'pl_blank3', publicName: 'Shop' },
      undefined,
      undefined,
    );
    expect(mockFetchJson).toHaveBeenCalledTimes(calls + 1);
  });

  it('propagates an assign failure without reloading the payment request', async () => {
    const context = await renderWithPayRequest({
      id: 'pl_blank4',
      statusCode: 400,
      message: 'Payment link not assigned',
      code: 'PAYMENT_LINK_NOT_ASSIGNED',
    });
    mockAssignPaymentLink.mockRejectedValue({ statusCode: 404, message: 'Payment link not found' });
    const calls = mockFetchJson.mock.calls.length;

    await expect(context.current().assignLink('pl_blank4', undefined, 'Shop')).rejects.toEqual({
      statusCode: 404,
      message: 'Payment link not found',
    });
    expect(mockFetchJson).toHaveBeenCalledTimes(calls);
  });
});
