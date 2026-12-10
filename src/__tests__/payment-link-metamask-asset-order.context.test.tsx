// The MetaMask in-app browser payment no longer picks the asset itself: wherever the pay request lists dEURO, the page
// reads no balance in the wallet and offers the asset the API's wallet check answers (the API now decides the asset).

const mockFetchJson = jest.fn();
const mockStoreGet = jest.fn();
const mockMetaMask = {
  isInstalled: jest.fn(),
  getWalletType: jest.fn(),
  onWalletChange: jest.fn(),
  requestAccount: jest.fn(),
  requestChainId: jest.fn(),
  sendTransaction: jest.fn(),
  readBalance: jest.fn(),
};
const mockPolling = { init: jest.fn(), stop: jest.fn() };

const mockUsdt = { name: 'USDT', blockchain: 'Ethereum', type: 'Token' };
const mockDeuro = { name: 'dEURO', blockchain: 'Ethereum', type: 'Token' };
const mockZchf = { name: 'ZCHF', blockchain: 'Ethereum', type: 'Token' };

jest.mock('@dfx.swiss/react', () => ({
  Blockchain: { ETHEREUM: 'Ethereum', LIGHTNING: 'Lightning' },
  PaymentLinkPaymentStatus: { PENDING: 'Pending', COMPLETED: 'Completed' },
  PaymentStandardType: {
    OPEN_CRYPTO_PAY: 'OpenCryptoPay',
    LIGHTNING_BOLT11: 'LightningBolt11',
    PAY_TO_ADDRESS: 'PayToAddress',
  },
  useAssetContext: () => ({ assets: new Map([['Ethereum', [mockUsdt, mockDeuro, mockZchf]]]), assetsLoading: false }),
  usePaymentRoutes: () => ({ assignPaymentLink: jest.fn(), getPaymentMerchantInfo: jest.fn() }),
}));

jest.mock('react-router-dom', () => ({
  useSearchParams: () => [new URLSearchParams(), jest.fn()],
}));

jest.mock('src/config/api', () => ({ Api: { url: 'https://api.example.com', version: 'v1' } }));

jest.mock('src/contexts/app-handling.context', () => ({
  CloseType: { PAYMENT: 'payment' },
  useAppHandlingContext: () => ({ closeServices: jest.fn() }),
}));

jest.mock('src/hooks/polling', () => ({ usePolling: () => mockPolling }));

jest.mock('src/hooks/session-store.hook', () => ({
  useSessionStore: () => ({
    paymentLinkApiUrlStore: { get: mockStoreGet, set: jest.fn(), remove: jest.fn() },
    paymentLinkReportStore: { get: () => undefined, set: jest.fn(), remove: jest.fn() },
  }),
}));

jest.mock('src/hooks/app-params.hook', () => ({ useAppParams: () => ({ redirectUri: undefined }) }));

jest.mock('src/hooks/countdown.hook', () => ({
  useCountdown: () => ({ timer: { minutes: 0, seconds: 0 }, startTimer: jest.fn() }),
}));

jest.mock('src/hooks/navigation.hook', () => ({ useNavigation: () => ({ navigate: jest.fn() }) }));

jest.mock('src/hooks/wallets/metamask.hook', () => ({
  WalletType: { IN_APP_BROWSER: 'InAppBrowser', META_MASK: 'MetaMask' },
  useMetaMask: () => mockMetaMask,
}));

jest.mock('src/util/utils', () => ({
  ...jest.requireActual('src/util/utils'),
  fetchJson: (...args: unknown[]) => mockFetchJson(...args),
}));

import { render, waitFor } from '@testing-library/react';
import { PaymentLinkProvider, usePaymentLinkContext } from 'src/contexts/payment-link.context';

type ContextValue = ReturnType<typeof usePaymentLinkContext>;

const PAY_URL = 'https://api.example.com/v1/lnurlp/pl_1';
const WALLET_REQUEST = 'https://api.example.com/v1/lnurlp/wallet/pl_1/?quote=q&account=0xabc&chain=1';

// the API's answer to the wallet check: it pays with USDT
const payable = { state: 'Payable', blockchain: 'Ethereum', asset: 'USDT', amount: 5 };

function payRequest(assets: { asset: string; amount?: number }[]): Record<string, unknown> {
  return {
    id: 'pl_1',
    standard: 'OpenCryptoPay',
    possibleStandards: ['OpenCryptoPay'],
    transferAmounts: [{ method: 'Ethereum', minFee: 7, assets }],
    quote: { id: 'q', expiration: new Date(Date.now() + 10 * 60 * 1000).toISOString(), payment: 'p' },
    callback: 'https://api.example.com/v1/lnurlp/cb/pl_1',
    minSendable: 1,
  };
}

function walletRequests(): string[] {
  return mockFetchJson.mock.calls.map(([target]) => String(target)).filter((target) => target.includes('/wallet/'));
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

describe('PaymentLinkProvider MetaMask asset order', () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    jest.clearAllMocks();
    mockStoreGet.mockReturnValue(PAY_URL);
    mockMetaMask.isInstalled.mockReturnValue(true);
    mockMetaMask.getWalletType.mockReturnValue('InAppBrowser');
    mockMetaMask.onWalletChange.mockReturnValue(jest.fn());
    mockMetaMask.requestAccount.mockResolvedValue('0xabc');
    mockMetaMask.requestChainId.mockResolvedValue(1);
    mockMetaMask.readBalance.mockResolvedValue({ amount: 10 });
    global.fetch = jest.fn().mockResolvedValue({ ok: true, json: async () => [] }) as unknown as typeof fetch;
  });

  afterEach(() => {
    global.fetch = originalFetch;
  });

  it.each([
    [
      'listed first',
      [
        { asset: 'dEURO', amount: 3 },
        { asset: 'USDT', amount: 5 },
        { asset: 'ZCHF', amount: 4 },
      ],
    ],
    [
      'listed last',
      [
        { asset: 'USDT', amount: 5 },
        { asset: 'ZCHF', amount: 4 },
        { asset: 'dEURO', amount: 3 },
      ],
    ],
  ])('reads no balance when dEURO is %s and offers the asset the API answers', async (_, assets) => {
    const request = payRequest(assets);
    mockFetchJson.mockImplementation(async (target: URL | string) =>
      String(target).includes('/wallet/') ? payable : request,
    );

    const context = renderProvider();

    await waitFor(() => expect(context.current().metaMaskPayment).toEqual(payable));
    expect(walletRequests()).toEqual([WALLET_REQUEST]);
    expect(mockMetaMask.readBalance).not.toHaveBeenCalled();
  });
});
