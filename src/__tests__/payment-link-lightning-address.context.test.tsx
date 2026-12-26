// /pl?lightning= with the LNURL of a passkey wallet's own Lightning address (the QR code of its Receive screen): the
// payment-link context names the address for the page and loads nothing. No request goes out (none to the address
// domain, none to the API), nothing is written to the session store, and a payment link kept there does not show in
// its place. Every other foreign or malformed link still ends in "Invalid payment link" without being loaded.

const mockFetchJson = jest.fn();
const mockNavigate = jest.fn();
const mockSetUrlParams = jest.fn();
const mockStoreGet = jest.fn();
const mockStoreSet = jest.fn();
const mockStoreRemove = jest.fn();
const mockReportStore = { get: jest.fn(), set: jest.fn(), remove: jest.fn() };
const mockGetMerchantInfo = jest.fn();
const mockPaymentPolling = { init: jest.fn(), stop: jest.fn() };
const mockWaitPolling = { init: jest.fn(), stop: jest.fn() };
let mockSearchParams = new URLSearchParams();
// the wallet environment of the page host (walletEnvForHost of passkey-host.ts)
let mockEnv = 'prd';

const mockGetPaymentStandards = jest.fn();

jest.mock('@dfx.swiss/react', () => ({
  hasPaymentQuote: jest.requireActual('@dfx.swiss/react').hasPaymentQuote,
  Blockchain: { ETHEREUM: 'Ethereum', LIGHTNING: 'Lightning' },
  PaymentLinkPaymentStatus: { PENDING: 'Pending', COMPLETED: 'Completed' },
  PaymentStandardType: {
    OPEN_CRYPTO_PAY: 'OpenCryptoPay',
    LIGHTNING_BOLT11: 'LightningBolt11',
    PAY_TO_ADDRESS: 'PayToAddress',
  },
  useAssetContext: () => ({ assets: new Map(), assetsLoading: false }),
  usePaymentRoutes: () => ({
    assignPaymentLink: jest.fn(),
    getPaymentMerchantInfo: mockGetMerchantInfo,
    getPaymentStandards: mockGetPaymentStandards,
  }),
}));

jest.mock('react-router-dom', () => ({
  ...jest.requireActual('react-router-dom'),
  useSearchParams: () => [mockSearchParams, mockSetUrlParams],
}));

jest.mock('src/components/home/wallet/passkey-host', () => ({
  walletEnvForHost: () => mockEnv,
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
    paymentLinkReportStore: mockReportStore,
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

import { render, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { PaymentLinkProvider, usePaymentLinkContext } from 'src/contexts/payment-link.context';
import { Lnurl } from 'src/util/lnurl';

type ContextValue = ReturnType<typeof usePaymentLinkContext>;

const NAME = '0123456789abcdef';
const ADDRESS_URL = `https://dfx.swiss/.well-known/lnurlp/${NAME}`;
const DFX_URL = 'https://api.example.com/v1/lnurlp/pl_1';

// The provider inside a real router at `path` (the router's own location decides the assign route); only the search
// parameters come from the test.
function renderProvider(path = '/pl'): { current: () => ContextValue } {
  let value: ContextValue | undefined;

  function Consumer(): null {
    value = usePaymentLinkContext();
    return null;
  }

  render(
    <MemoryRouter initialEntries={[path]}>
      <PaymentLinkProvider>
        <Consumer />
      </PaymentLinkProvider>
    </MemoryRouter>,
  );

  return { current: () => value as ContextValue };
}

describe('PaymentLinkProvider with the Lightning address of a passkey wallet', () => {
  const originalFetch = global.fetch;
  let fetchMock: jest.Mock;

  beforeEach(() => {
    jest.clearAllMocks();
    mockFetchJson.mockReset();
    mockSearchParams = new URLSearchParams();
    mockEnv = 'prd';
    mockStoreGet.mockReturnValue(undefined);
    mockReportStore.get.mockReturnValue(undefined);
    mockGetPaymentStandards.mockResolvedValue([]);
    fetchMock = jest.fn();
    global.fetch = fetchMock as unknown as typeof fetch;
  });

  afterEach(() => {
    global.fetch = originalFetch;
  });

  function expectNothingLoadedOrStored(): void {
    expect(fetchMock).not.toHaveBeenCalled();
    expect(mockGetPaymentStandards).not.toHaveBeenCalled();
    expect(mockFetchJson).not.toHaveBeenCalled();
    expect(mockPaymentPolling.init).not.toHaveBeenCalled();
    expect(mockWaitPolling.init).not.toHaveBeenCalled();
    expect(mockStoreSet).not.toHaveBeenCalled();
    expect(mockStoreRemove).not.toHaveBeenCalled();
    expect(mockReportStore.set).not.toHaveBeenCalled();
    expect(mockReportStore.remove).not.toHaveBeenCalled();
    expect(mockNavigate).not.toHaveBeenCalled();
  }

  it('names the address of the LNURL and sends no request', async () => {
    mockSearchParams = new URLSearchParams({ lightning: Lnurl.encode(ADDRESS_URL) });

    const context = renderProvider();
    // let every effect of the mount settle
    await waitFor(() => expect(context.current().lightningAddress).toBe(`${NAME}@dfx.swiss`));
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(context.current().error).toBeUndefined();
    expect(context.current().payRequest).toBeUndefined();
    expect(context.current().paymentStandards).toBeUndefined();
    expectNothingLoadedOrStored();
  });

  it('does not show a payment link kept in the session store in place of the address', async () => {
    mockStoreGet.mockReturnValue(DFX_URL);
    mockFetchJson.mockResolvedValue({ id: 'pl_1', displayName: 'Older Merchant' });
    mockSearchParams = new URLSearchParams({ lightning: Lnurl.addressToLnurl(`${NAME}@dfx.swiss`) });

    const context = renderProvider();
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(context.current().lightningAddress).toBe(`${NAME}@dfx.swiss`);
    expect(context.current().payRequest).toBeUndefined();
    expect(context.current().error).toBeUndefined();
    expectNothingLoadedOrStored();
  });

  it('recognises the domain of the environment: dev.dfx.swiss on DEV', async () => {
    mockEnv = 'dev';
    mockSearchParams = new URLSearchParams({
      lightning: Lnurl.encode(`https://dev.dfx.swiss/.well-known/lnurlp/${NAME}`),
    });

    const context = renderProvider();

    await waitFor(() => expect(context.current().lightningAddress).toBe(`${NAME}@dev.dfx.swiss`));
    expectNothingLoadedOrStored();
  });

  it.each([
    ['another host', `https://example.org/.well-known/lnurlp/${NAME}`],
    ['a look-alike host', `https://dfx.swiss.example.org/.well-known/lnurlp/${NAME}`],
    ['a subdomain', `https://pay.dfx.swiss/.well-known/lnurlp/${NAME}`],
    ['http', `http://dfx.swiss/.well-known/lnurlp/${NAME}`],
    ['a port', `https://dfx.swiss:8443/.well-known/lnurlp/${NAME}`],
    ['credentials', `https://user:pass@dfx.swiss/.well-known/lnurlp/${NAME}`],
    ['a query', `${ADDRESS_URL}?amount=1000`],
    ['a fragment', `${ADDRESS_URL}#x`],
    ['a wrong path', `https://dfx.swiss/lnurlp/${NAME}`],
    ['a bad name', 'https://dfx.swiss/.well-known/lnurlp/alice'],
    ['the domain of another environment', `https://dev.dfx.swiss/.well-known/lnurlp/${NAME}`],
  ])('ends %s in "Invalid payment link" without loading it', async (_case, target) => {
    mockSearchParams = new URLSearchParams({ lightning: Lnurl.encode(target) });

    const context = renderProvider();

    await waitFor(() => expect(context.current().error).toBe('Invalid payment link'));
    expect(context.current().lightningAddress).toBeUndefined();
    expect(context.current().payRequest).toBeUndefined();
    expect(mockFetchJson).not.toHaveBeenCalled();
    // only the payment standards of the API, as for every payment link; nothing of the link's host
    expect(mockGetPaymentStandards).toHaveBeenCalledTimes(1);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([['stg'], ['loc']])(
    'ends the link in "Invalid payment link" on a build without an address domain (%s)',
    async (env) => {
      mockEnv = env;
      mockSearchParams = new URLSearchParams({ lightning: Lnurl.encode(ADDRESS_URL) });

      const context = renderProvider();

      await waitFor(() => expect(context.current().error).toBe('Invalid payment link'));
      expect(context.current().lightningAddress).toBeUndefined();
      expect(mockFetchJson).not.toHaveBeenCalled();
    },
  );

  it('keeps the merchant page first', async () => {
    mockGetMerchantInfo.mockResolvedValue({ displayName: 'Shop' });
    mockSearchParams = new URLSearchParams({ merchant: 'shop-route', lightning: Lnurl.encode(ADDRESS_URL) });

    const context = renderProvider();

    await waitFor(() => expect(context.current().merchantInfo).toEqual({ displayName: 'Shop' }));
    expect(context.current().lightningAddress).toBeUndefined();
    expect(mockFetchJson).not.toHaveBeenCalled();
  });

  it('loads a DFX payment link as before', async () => {
    const payRequest = { id: 'pl_1', displayName: 'Example Merchant AG', message: 'No pending payment' };
    mockFetchJson.mockResolvedValue(payRequest);
    mockSearchParams = new URLSearchParams({ lightning: Lnurl.encode(DFX_URL) });

    const context = renderProvider();

    await waitFor(() => expect(context.current().payRequest).toEqual(payRequest));
    expect(context.current().lightningAddress).toBeUndefined();
    // the first load of the link itself (the context reuses that URL object for its polling afterwards)
    const loaded = new URL(String(mockFetchJson.mock.calls[0][0]));
    expect(`${loaded.origin}${loaded.pathname}`).toBe(DFX_URL);
    expect(mockStoreSet).toHaveBeenCalledWith(DFX_URL);
  });

  // every spelling the router opens as the assign route: case, trailing slashes and percent-encoding follow the router
  it.each([
    ['/pl/assign'],
    ['/pl/ASSIGN'],
    ['/PL/Assign'],
    ['/pl/assign/'],
    ['/pl/assign//'],
    ['/pl/%61ssign'],
    ['/%70l/assig%6E'],
  ])('handles the address link on %s as before: refused, and the stored link removed', async (path) => {
    mockStoreGet.mockReturnValue(DFX_URL);
    mockSearchParams = new URLSearchParams({ lightning: Lnurl.encode(ADDRESS_URL) });

    const context = renderProvider(path);

    await waitFor(() => expect(context.current().error).toBe('Invalid payment link'));
    expect(context.current().lightningAddress).toBeUndefined();
    expect(mockStoreRemove).toHaveBeenCalled();
    expect(mockFetchJson).not.toHaveBeenCalled();
  });

  it('recognises the address on a path the router does not open as the assign route', async () => {
    mockSearchParams = new URLSearchParams({ lightning: Lnurl.encode(ADDRESS_URL) });

    const context = renderProvider('/pl/%2561ssign');

    await waitFor(() => expect(context.current().lightningAddress).toBe(`${NAME}@dfx.swiss`));
  });

  it('opens /pl/assign for a DFX payment link that is not assigned, as before', async () => {
    mockFetchJson.mockResolvedValue({ statusCode: 404, code: 'PAYMENT_LINK_NOT_ASSIGNED', id: 'u1' });
    mockSearchParams = new URLSearchParams({ lightning: Lnurl.encode(DFX_URL) });

    const context = renderProvider();

    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith('/pl/assign'));
    expect(context.current().lightningAddress).toBeUndefined();
  });
});
