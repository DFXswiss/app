// The payment-link page loads a pay request, and calls its callback, only on a DFX address (SEC-080).
// The address of a ?lightning= link and the one restored from the session store are chosen by whoever
// made the link; neither is fetched, polled or kept when it points elsewhere.

const mockFetchJson = jest.fn();
const mockNavigate = jest.fn();
const mockSetUrlParams = jest.fn();
const mockStoreGet = jest.fn();
const mockStoreSet = jest.fn();
const mockStoreRemove = jest.fn();
const mockPaymentPolling = { init: jest.fn(), stop: jest.fn() };
const mockWaitPolling = { init: jest.fn(), stop: jest.fn() };
let mockSearchParams = new URLSearchParams();

jest.mock('@dfx.swiss/react', () => ({
  Blockchain: { ETHEREUM: 'Ethereum', LIGHTNING: 'Lightning' },
  PaymentLinkPaymentStatus: { PENDING: 'Pending', COMPLETED: 'Completed' },
  PaymentStandardType: {
    OPEN_CRYPTO_PAY: 'OpenCryptoPay',
    LIGHTNING_BOLT11: 'LightningBolt11',
    PAY_TO_ADDRESS: 'PayToAddress',
  },
  useAssetContext: () => ({ assets: new Map(), assetsLoading: false }),
  usePaymentRoutes: () => ({ assignPaymentLink: jest.fn(), getPaymentMerchantInfo: jest.fn() }),
}));

jest.mock('react-router-dom', () => ({
  // rendered outside a router: never the assign route
  useMatch: () => null,
  useSearchParams: () => [mockSearchParams, mockSetUrlParams],
}));

jest.mock('src/config/api', () => ({ Api: { url: 'https://api.example.com', version: 'v1' } }));

jest.mock('src/contexts/app-handling.context', () => ({
  CloseType: { PAYMENT: 'payment' },
  useAppHandlingContext: () => ({ closeServices: jest.fn() }),
}));

jest.mock('src/hooks/polling', () => ({
  usePolling: ({ timeInterval }: { timeInterval?: number } = {}) =>
    timeInterval ? mockWaitPolling : mockPaymentPolling,
}));

jest.mock('src/hooks/session-store.hook', () => ({
  useSessionStore: () => ({
    paymentLinkApiUrlStore: { get: mockStoreGet, set: mockStoreSet, remove: mockStoreRemove },
    paymentLinkReportStore: { get: () => undefined, set: jest.fn(), remove: jest.fn() },
  }),
}));

jest.mock('src/hooks/app-params.hook', () => ({ useAppParams: () => ({ redirectUri: undefined }) }));

jest.mock('src/hooks/countdown.hook', () => ({
  useCountdown: () => ({ timer: { minutes: 0, seconds: 0 }, startTimer: jest.fn() }),
}));

jest.mock('src/hooks/navigation.hook', () => ({ useNavigation: () => ({ navigate: mockNavigate }) }));

jest.mock('src/hooks/wallets/metamask.hook', () => ({
  WalletType: { IN_APP_BROWSER: 'InAppBrowser' },
  useMetaMask: () => ({ isInstalled: () => false, getWalletType: () => undefined }),
}));

jest.mock('src/util/utils', () => ({
  ...jest.requireActual('src/util/utils'),
  fetchJson: (...args: unknown[]) => mockFetchJson(...args),
}));

import { act, render, waitFor } from '@testing-library/react';
import { PaymentLinkProvider, usePaymentLinkContext } from 'src/contexts/payment-link.context';
import { Lnurl } from 'src/util/lnurl';

type ContextValue = ReturnType<typeof usePaymentLinkContext>;

const DFX_URL = 'https://api.example.com/v1/lnurlp/pl_1';
const FOREIGN_URL = 'https://attacker.example.org/pay';
const DFX_CALLBACK = 'https://api.example.com/v1/lnurlp/cb/pl_1';
const FOREIGN_CALLBACK = 'https://attacker.example.org/cb';

function quoted(callback: string): Record<string, unknown> {
  return {
    id: 'pl_1',
    displayName: 'Example Merchant AG',
    standard: 'LightningBolt11',
    possibleStandards: ['OpenCryptoPay', 'LightningBolt11', 'PayToAddress'],
    transferAmounts: [],
    quote: { id: 'q', expiration: '2099-01-01T00:00:00Z', payment: 'p' },
    callback,
    minSendable: 1,
  };
}

function renderProvider(): { current: () => ContextValue } {
  let value: ContextValue | undefined;

  function Consumer(): null {
    value = usePaymentLinkContext();
    return null;
  }

  render(
    <PaymentLinkProvider>
      <Consumer />
    </PaymentLinkProvider>,
  );

  return { current: () => value as ContextValue };
}

function expectRejected(context: { current: () => ContextValue }): void {
  expect(context.current().error).toBe('Invalid payment link');
  expect(context.current().payRequest).toBeUndefined();
  expect(context.current().paymentLinkApiUrl.current).toBe('');
  expect(mockStoreRemove).toHaveBeenCalled();
  expect(mockPaymentPolling.stop).toHaveBeenCalled();
  expect(mockWaitPolling.stop).toHaveBeenCalled();
}

describe('PaymentLinkProvider origin check', () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    jest.clearAllMocks();
    mockFetchJson.mockReset();
    mockSearchParams = new URLSearchParams();
    mockStoreGet.mockReturnValue(undefined);
    global.fetch = jest.fn().mockResolvedValue({ ok: true, json: async () => [] }) as unknown as typeof fetch;
  });

  afterEach(() => {
    global.fetch = originalFetch;
  });

  it('rejects a ?lightning= link to a foreign host without loading it', async () => {
    mockSearchParams = new URLSearchParams({ lightning: Lnurl.encode(FOREIGN_URL) });

    const context = renderProvider();

    await waitFor(() => expect(context.current().error).toBe('Invalid payment link'));
    expectRejected(context);
    expect(mockFetchJson).not.toHaveBeenCalled();
    expect(mockPaymentPolling.init).not.toHaveBeenCalled();
    expect(mockNavigate).not.toHaveBeenCalled();
  });

  it('rejects a foreign address restored from the session store without loading it', async () => {
    mockStoreGet.mockReturnValue(FOREIGN_URL);

    const context = renderProvider();

    await waitFor(() => expect(context.current().error).toBe('Invalid payment link'));
    expectRejected(context);
    expect(mockFetchJson).not.toHaveBeenCalled();
  });

  it('rejects a foreign address handed to fetchPayRequest after a DFX link loaded', async () => {
    mockSearchParams = new URLSearchParams({ lightning: Lnurl.encode(DFX_URL) });
    mockFetchJson.mockResolvedValue(quoted(DFX_CALLBACK));
    const context = renderProvider();
    await waitFor(() => expect(context.current().payRequest).toBeDefined());
    mockFetchJson.mockClear();

    await act(async () => context.current().fetchPayRequest(FOREIGN_URL));

    expectRejected(context);
    expect(mockFetchJson).not.toHaveBeenCalled();
  });

  it('loads a DFX link and keeps its address', async () => {
    mockSearchParams = new URLSearchParams({ lightning: Lnurl.encode(DFX_URL) });
    const payRequest = quoted(DFX_CALLBACK);
    mockFetchJson.mockResolvedValue(payRequest);

    const context = renderProvider();

    await waitFor(() => expect(context.current().payRequest).toEqual(payRequest));
    expect(mockFetchJson.mock.calls[0][0].toString()).toBe(`${DFX_URL}?timeout=0`);
    expect(context.current().error).toBeUndefined();
    expect(context.current().paymentLinkApiUrl.current).toBe(DFX_URL);
    expect(mockStoreSet).toHaveBeenCalledWith(DFX_URL);
  });

  it('rejects a pay request whose callback points to a foreign host', async () => {
    mockSearchParams = new URLSearchParams({ lightning: Lnurl.encode(DFX_URL) });
    mockFetchJson.mockResolvedValue(quoted(FOREIGN_CALLBACK));

    const context = renderProvider();

    await waitFor(() => expect(context.current().error).toBe('Invalid payment link'));
    expectRejected(context);
    expect(mockWaitPolling.init).not.toHaveBeenCalled();
    expect(mockFetchJson).toHaveBeenCalledTimes(1);
  });

  it('stops polling when a polled answer brings a foreign callback', async () => {
    mockSearchParams = new URLSearchParams({ lightning: Lnurl.encode(DFX_URL) });
    mockFetchJson.mockResolvedValue({ id: 'pl_1', message: 'No pending payment' });
    const context = renderProvider();
    await waitFor(() => expect(mockPaymentPolling.init).toHaveBeenCalledTimes(1));
    const onResponse = mockPaymentPolling.init.mock.calls[0][1];

    act(() => onResponse(quoted(FOREIGN_CALLBACK)));

    expectRejected(context);
    expect(mockWaitPolling.init).not.toHaveBeenCalled();
  });

  it.each([['LightningBolt11'], ['PayToAddress']])('never calls a foreign callback for %s', async (standard) => {
    mockSearchParams = new URLSearchParams({ lightning: Lnurl.encode(DFX_URL) });
    mockFetchJson.mockResolvedValue(quoted(DFX_CALLBACK));
    const context = renderProvider();
    await waitFor(() => expect(context.current().payRequest).toBeDefined());
    mockFetchJson.mockClear();

    await act(async () =>
      context
        .current()
        .fetchPaymentIdentifier({ ...quoted(FOREIGN_CALLBACK), standard } as never, 'Ethereum' as never, 'ETH'),
    );

    expectRejected(context);
    expect(mockFetchJson).not.toHaveBeenCalled();
    expect(context.current().paymentIdentifier).toBeUndefined();
  });

  it('calls a DFX callback', async () => {
    mockSearchParams = new URLSearchParams({ lightning: Lnurl.encode(DFX_URL) });
    const payRequest = quoted(DFX_CALLBACK);
    mockFetchJson.mockImplementation(async (target: string | URL) =>
      target.toString().startsWith(DFX_CALLBACK) ? { pr: 'lnbc1' } : payRequest,
    );
    const context = renderProvider();
    await waitFor(() => expect(context.current().payRequest).toEqual(payRequest));

    await act(async () => context.current().fetchPaymentIdentifier(payRequest as never));

    await waitFor(() => expect(context.current().paymentIdentifier).toBe('lnbc1'));
    expect(context.current().error).toBeUndefined();
  });
});
