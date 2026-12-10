// The payment of a payment link with the injected wallet of an in-app browser, from the payment URI of the API to the
// transaction the wallet is asked to send: PaymentLinkProvider with the real useMetaMask, the real web3 and the real
// EIP-681 parser, against a replaced injected provider. A token goes to its contract as transfer(payee, amount), with
// the payee taken from the `address` parameter of the URI; a coin goes to the target of the URI.

const mockFetchJson = jest.fn();
let mockAssets = new Map<string, unknown[]>();

jest.mock('@dfx.swiss/react', () => ({
  AssetType: { COIN: 'Coin', TOKEN: 'Token' },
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
  useAssetContext: () => ({ assets: mockAssets, assetsLoading: false }),
  usePaymentRoutes: () => ({ assignPaymentLink: jest.fn(), getPaymentMerchantInfo: jest.fn() }),
}));

jest.mock('react-router-dom', () => ({ useSearchParams: () => [new URLSearchParams(), jest.fn()] }));

jest.mock('src/config/api', () => ({ Api: { url: 'https://api.example.com', version: 'v1' } }));

jest.mock('src/contexts/app-handling.context', () => ({
  CloseType: { PAYMENT: 'payment' },
  useAppHandlingContext: () => ({ closeServices: jest.fn() }),
}));

jest.mock('src/hooks/polling', () => ({ usePolling: () => ({ init: jest.fn(), stop: jest.fn() }) }));

jest.mock('src/hooks/session-store.hook', () => ({
  useSessionStore: () => ({
    paymentLinkApiUrlStore: {
      get: () => 'https://api.example.com/v1/paymentLink/payment?routeId=1&externalId=e&amount=5',
      set: jest.fn(),
      remove: jest.fn(),
    },
  }),
}));

jest.mock('src/hooks/app-params.hook', () => ({ useAppParams: () => ({ redirectUri: undefined }) }));

jest.mock('src/hooks/countdown.hook', () => ({
  useCountdown: () => ({ timer: { minutes: 0, seconds: 0 }, startTimer: jest.fn() }),
}));

jest.mock('src/hooks/navigation.hook', () => ({ useNavigation: () => ({ navigate: jest.fn() }) }));

jest.mock('src/hooks/web3.hook', () => ({
  useWeb3: () => ({
    toBlockchain: (chainId: string | number) => (Number(chainId) === 1 ? 'Ethereum' : undefined),
    toChainHex: () => '0x1',
    toChainObject: () => ({ chainId: '0x1' }),
  }),
}));

jest.mock('react-device-detect', () => ({ isMobile: true }));

// useMetaMask returns new functions on every render, and the provider's in-app effect lists isInstalled and
// getWalletType as dependencies, so it loads the payment info again after every render without end (reported on the
// pull request). The real hook keeps the functions of its first render here, so each test sees one load.
jest.mock('src/hooks/wallets/metamask.hook', () => {
  const actual = jest.requireActual('src/hooks/wallets/metamask.hook');
  const { useRef } = jest.requireActual('react');
  return {
    ...actual,
    useMetaMask: () => {
      const hook = actual.useMetaMask();
      const first = useRef(hook);
      return first.current;
    },
  };
});

// web3 hashes the ABI signature of a contract call from a Node Buffer, whose Uint8Array is of the outer realm under
// jsdom, and the keccak behind it accepts only the Uint8Array of the test's realm: the same bytes are handed over in one
jest.mock('ethereum-cryptography/keccak.js', () => {
  const actual = jest.requireActual('ethereum-cryptography/keccak.js');
  return { ...actual, keccak256: (data: ArrayLike<number>) => actual.keccak256(Uint8Array.from(data)) };
});

jest.mock('src/util/utils', () => ({
  ...jest.requireActual('src/util/utils'),
  fetchJson: (...args: unknown[]) => mockFetchJson(...args),
}));

import { act, render, waitFor } from '@testing-library/react';
import Web3 from 'web3';
import { PaymentLinkProvider, usePaymentLinkContext } from 'src/contexts/payment-link.context';

type ContextValue = ReturnType<typeof usePaymentLinkContext>;
type Request = { method: string; params?: unknown[] };

const PAYER = '0x1111111111111111111111111111111111111111';
// the deposit address of the quote, which the API names as the payee of the payment URI
const PAYEE = '0x2222222222222222222222222222222222222222';
const USDT_CONTRACT = '0xdac17f958d2ee523a2206206994597c13d831ec7';
const TX_HASH = `0x${'ab'.repeat(32)}`;
const CALLBACK = 'https://api.example.com/v1/lnurlp/cb/pl_1';

const ethAsset = { name: 'ETH', blockchain: 'Ethereum', type: 'Coin', chainId: undefined };
const usdtAsset = { name: 'USDT', blockchain: 'Ethereum', type: 'Token', chainId: USDT_CONTRACT };

let requests: Request[];
let givenProvider: unknown;
const originalUserAgent = window.navigator.userAgent;

function word(value: bigint | string): string {
  const hex = typeof value === 'bigint' ? value.toString(16) : value.replace(/^0x/, '');
  return hex.padStart(64, '0');
}

// the injected wallet of the in-app browser on Ethereum; it holds 10 ETH and 100 USDT and answers the receipt as mined
function useInjectedWallet(): void {
  const answer = ({ method, params = [] }: Request): unknown => {
    switch (method) {
      case 'eth_accounts':
      case 'eth_requestAccounts':
        return [PAYER];
      case 'eth_chainId':
        return '0x1';
      case 'net_version':
        return '1';
      case 'eth_getBalance':
        return `0x${(10n * 10n ** 18n).toString(16)}`;
      case 'eth_call': {
        const { to, data } = params[0] as { to: string; data: string };
        if (to.toLowerCase() !== USDT_CONTRACT) throw new Error(`no contract at ${to}`);
        if (data === '0x313ce567') return `0x${word(6n)}`; // decimals()
        if (data === `0x70a08231${word(PAYER)}`) return `0x${word(100n * 10n ** 6n)}`; // balanceOf(payer)
        throw new Error(`unexpected call ${data}`);
      }
      case 'eth_gasPrice':
        return '0x7';
      case 'eth_getBlockByNumber':
        return { number: '0x1', baseFeePerGas: '0x1' };
      case 'eth_sendTransaction':
        return TX_HASH;
      case 'eth_getTransactionReceipt':
        return {
          transactionHash: TX_HASH,
          transactionIndex: '0x0',
          blockHash: `0x${'cd'.repeat(32)}`,
          blockNumber: '0x1',
          from: PAYER,
          to: null,
          cumulativeGasUsed: '0x5208',
          gasUsed: '0x5208',
          contractAddress: null,
          logs: [],
          logsBloom: `0x${'00'.repeat(256)}`,
          status: '0x1',
        };
      default:
        throw new Error(`unexpected ${method}`);
    }
  };
  const provider = {
    isMetaMask: true,
    request: jest.fn(async (request: Request) => {
      requests.push(request);
      return answer(request);
    }),
    on: jest.fn(),
  };
  (window as any).ethereum = provider;
  (Web3 as any).givenProvider = provider;
}

function quoted(asset: { name: string }, amount: number): Record<string, unknown> {
  return {
    id: 'pl-1',
    externalId: 'ext-1',
    standard: 'OpenCryptoPay',
    possibleStandards: ['OpenCryptoPay', 'PayToAddress'],
    transferAmounts: [{ method: 'Ethereum', minFee: 7, assets: [{ asset: asset.name, amount }] }],
    quote: { id: 'quote-1', expiration: new Date(Date.now() + 10 * 60 * 1000).toISOString(), payment: 'pay-1' },
    callback: CALLBACK,
    minSendable: 1000,
    maxSendable: 2000,
    requestedAmount: { asset: 'CHF', amount: 5 },
  };
}

async function readyToPay(asset: { name: string }, amount: number, uri: string): Promise<() => ContextValue> {
  mockAssets = new Map([['Ethereum', [asset]]]);
  const payRequest = quoted(asset, amount);
  mockFetchJson.mockImplementation(async (target: string | URL) => {
    const value = target.toString();
    if (value.includes('/paymentLink/payment')) return payRequest;
    if (value.includes('/lnurlp/cb/')) return { uri };
    if (value.includes('/lnurlp/tx/')) return {};
    throw new Error(`unexpected request ${value}`);
  });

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
  const current = () => value as ContextValue;
  await waitFor(() => expect(current().metaMaskInfo ?? current().metaMaskError).toBeDefined());
  expect(current().metaMaskError).toBeUndefined();
  expect(current().metaMaskInfo?.transferAsset).toEqual(asset);
  return current;
}

function sentTransactions(): unknown[] {
  return requests.filter((r) => r.method === 'eth_sendTransaction').map((r) => r.params);
}

function reportedTransaction(): string[] {
  return mockFetchJson.mock.calls.map(([target]) => target.toString()).filter((url) => url.includes('/lnurlp/tx/'));
}

describe('PaymentLinkProvider payment with the injected wallet of an in-app browser', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    requests = [];
    givenProvider = (Web3 as any).givenProvider;
    // its keccak rejects the Uint8Array of jsdom, and the addresses are valid already
    jest.spyOn(Web3.utils, 'toChecksumAddress').mockImplementation((address: string) => address);
    Object.defineProperty(window.navigator, 'userAgent', {
      value: 'Mozilla/5.0 MetaMaskMobile/7.40.0',
      configurable: true,
    });
    global.fetch = jest.fn().mockResolvedValue({ ok: true, json: async () => [] }) as unknown as typeof fetch;
    useInjectedWallet();
  });

  afterEach(() => {
    jest.restoreAllMocks();
    delete (window as any).ethereum;
    (Web3 as any).givenProvider = givenProvider;
    Object.defineProperty(window.navigator, 'userAgent', { value: originalUserAgent, configurable: true });
  });

  it('sends a token to its contract as a transfer to the payee of the payment URI', async () => {
    const current = await readyToPay(
      usdtAsset,
      5,
      `ethereum:${USDT_CONTRACT}@1/transfer?address=${PAYEE}&uint256=5000000`,
    );

    await act(async () => current().payWithMetaMask());

    expect(current().metaMaskError).toBeUndefined();
    expect(sentTransactions()).toEqual([
      [
        {
          from: PAYER,
          to: USDT_CONTRACT,
          // transfer(address,uint256) of 5 USDT (6 decimals) to the payee, never to the token contract itself
          data: `0xa9059cbb${word(PAYEE)}${word(5000000n)}`,
          gasPrice: '0x7',
          maxPriorityFeePerGas: null,
          maxFeePerGas: null,
        },
      ],
    ]);
    expect(reportedTransaction()).toEqual([
      `https://api.example.com/v1/lnurlp/tx/pl_1/?quote=quote-1&method=Ethereum&tx=${TX_HASH}`,
    ]);
  });

  it('sends a coin to the target of the payment URI', async () => {
    const current = await readyToPay(ethAsset, 2, `ethereum:${PAYEE}@1?value=2000000000000000000`);

    await act(async () => current().payWithMetaMask());

    expect(current().metaMaskError).toBeUndefined();
    expect(sentTransactions()).toEqual([
      [
        {
          from: PAYER,
          to: PAYEE,
          value: `0x${(2n * 10n ** 18n).toString(16)}`,
          gasPrice: '0x7',
          maxPriorityFeePerGas: null,
          maxFeePerGas: null,
        },
      ],
    ]);
    expect(reportedTransaction()).toEqual([
      `https://api.example.com/v1/lnurlp/tx/pl_1/?quote=quote-1&method=Ethereum&tx=${TX_HASH}`,
    ]);
  });
});
