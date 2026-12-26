// useMetaMask against a replaced injected wallet: the wallet type, the event registration, the connection check,
// balances, adding a token, transactions and the EIP-5792 and EIP-7702 calls, each with the requests the wallet receives
// (those web3 1.x sent before) and the failures the hook handles itself.

const mockTimeout = jest.fn();
let mockIsMobile = false;

// the real viem, which needs the encoders jsdom does not provide
jest.mock('viem', () => {
  const { TextDecoder, TextEncoder } = jest.requireActual('util');
  Object.assign(global, { TextDecoder, TextEncoder });
  return jest.requireActual('viem');
});

jest.mock('@dfx.swiss/react', () => ({
  AssetType: { COIN: 'Coin', TOKEN: 'Token' },
  Blockchain: { ETHEREUM: 'Ethereum', POLYGON: 'Polygon' },
}));

jest.mock('../../web3.hook', () => ({
  useWeb3: () => ({
    toBlockchain: (chainId: string | number) => `chain-${chainId}`,
    toChainHex: (blockchain: string) => (blockchain === 'Ethereum' ? '0x1' : undefined),
    toChainObject: () => ({ chainId: '0x1' }),
  }),
}));

jest.mock('react-device-detect', () => ({
  get isMobile() {
    return mockIsMobile;
  },
}));

jest.mock('../../../util/utils', () => ({ timeout: (...args: unknown[]) => mockTimeout(...args) }));

import { Asset, AssetType, Blockchain } from '@dfx.swiss/react';
import { renderHook } from '@testing-library/react';
import BigNumber from 'bignumber.js';
import { AbortError } from '../../../util/abort-error';
import { TranslatedError } from '../../../util/translated-error';
import { UserRejectedError } from '../../../util/user-rejection';
import { FeatureFlags } from '../../../config/feature-flags';
import { WalletFamily, WalletSource } from '../../../util/wallet-login/injected-wallets';
import { beginInjectedWalletRestore, pinInjectedWallet, resetInjectedWallet } from '../injected-provider';
import { Eip7702AuthorizationData, WalletType, useMetaMask } from '../metamask.hook';

const ADDRESS = '0x52908400098527886E0F7030069857D2E4169EE7';
const LOWER = ADDRESS.toLowerCase();
const TO = '0xde709f2102306220921060314715629080e2fb77';
const TOKEN = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48';
const HASH = `0x${'11'.repeat(32)}`;
const CALL_FIELDS = { from: undefined, gasPrice: undefined, gas: undefined };

const word = (value: bigint) => value.toString(16).padStart(64, '0');

type Answer = (params: any) => unknown;

let answers: Record<string, Answer>;
let ethereum: { request: jest.Mock; on: jest.Mock; removeListener: jest.Mock };
const originalLocation = window.location;

function setup() {
  return renderHook(() => useMetaMask()).result.current;
}

function minedReceipt() {
  return {
    transactionHash: HASH,
    blockHash: `0x${'22'.repeat(32)}`,
    blockNumber: '0x1',
    gasUsed: '0x5208',
    status: '0x1',
  };
}

// the token answers its decimals, its balance and its symbol
function tokenAnswers(decimals: bigint, balance = 0n) {
  answers.eth_call = ([{ data }]: [{ data: string }]) => {
    if (data === '0x313ce567') return `0x${word(decimals)}`;
    if (data.startsWith('0x70a08231')) return `0x${word(balance)}`;
    return `0x${word(32n)}${word(3n)}${Buffer.from('DFX').toString('hex').padEnd(64, '0')}`;
  };
}

function requests() {
  return ethereum.request.mock.calls.map(([args]) => args);
}

beforeEach(() => {
  mockIsMobile = false;
  answers = {
    eth_accounts: () => [LOWER],
    eth_sendTransaction: () => HASH,
    eth_getTransactionReceipt: () => minedReceipt(),
  };
  ethereum = {
    request: jest.fn(async ({ method, params }: { method: string; params: unknown }) => {
      if (!answers[method]) throw { code: 4200, message: `Unsupported method ${method}` };
      return answers[method](params);
    }),
    on: jest.fn(),
    removeListener: jest.fn(),
  };
  (window as any).ethereum = ethereum;
  mockTimeout.mockImplementation((promise: Promise<unknown>) => promise);
});

afterEach(() => {
  delete (window as any).ethereum;
  resetInjectedWallet();
});

// walletLoginResilience: every request after the login goes to the wallet the user chose, not to window.ethereum
describe('the chosen wallet', () => {
  const resilience = FeatureFlags.walletLoginResilience;
  afterEach(() => {
    FeatureFlags.walletLoginResilience = resilience;
  });

  function choose(provider: object): void {
    pinInjectedWallet({
      key: 'k',
      name: 'Wallet',
      family: WalletFamily.OTHER,
      source: WalletSource.EIP6963,
      provider: provider as never,
    });
  }

  it('takes every request, also listeners, and counts as installed without the flags of a known wallet', async () => {
    FeatureFlags.walletLoginResilience = true;
    const chosen = {
      request: jest.fn(async ({ method }: { method: string }) => (method === 'eth_chainId' ? '0x89' : [LOWER])),
      on: jest.fn(),
      removeListener: jest.fn(),
    };
    choose(chosen);
    const hook = setup();

    expect(hook.isInstalled()).toBe(true);
    await expect(hook.getAccount()).resolves.toBe(ADDRESS);
    await expect(hook.requestChainId()).resolves.toBe(137);
    hook.onWalletChange(jest.fn())();

    expect(chosen.on).toHaveBeenCalledWith('accountsChanged', expect.any(Function));
    expect(chosen.removeListener).toHaveBeenCalledWith('chainChanged', expect.any(Function));
    expect(ethereum.request).not.toHaveBeenCalled();
    expect(ethereum.on).not.toHaveBeenCalled();
  });

  it('reads the type of the wallet from the chosen provider', () => {
    FeatureFlags.walletLoginResilience = true;
    choose({ request: jest.fn(), isRabby: true, isMetaMask: true });

    expect(setup().getWalletType()).toBe(WalletType.RABBY);
  });

  // a payment link opened in the browser of a wallet app right after a reload: the restore of the session's wallet still
  // runs when the payment checks the wallet and subscribes to its changes (payment-link.context.tsx)
  it('keeps the wallet type and the change events of the in-app browser while the restore runs and after it', async () => {
    FeatureFlags.walletLoginResilience = true;
    const userAgent = window.navigator.userAgent;
    Object.defineProperty(window.navigator, 'userAgent', { configurable: true, value: 'Mozilla/5.0 MetaMaskMobile' });
    Object.assign(ethereum, { isMetaMask: true });
    const restored = { request: jest.fn(), on: jest.fn(), removeListener: jest.fn() };
    let finish!: (wallet: never) => void;
    const restore = new Promise<never>((resolve) => (finish = resolve));
    beginInjectedWalletRestore(restore);
    const hook = setup();

    expect(hook.isInstalled()).toBe(true);
    expect(hook.getWalletType()).toBe(WalletType.IN_APP_BROWSER);
    const listener = jest.fn();
    const unsubscribe = hook.onWalletChange(listener);
    expect(ethereum.on).toHaveBeenCalledWith('chainChanged', listener);

    finish({
      key: 'k',
      name: 'MetaMask',
      family: WalletFamily.METAMASK,
      source: WalletSource.EIP6963,
      provider: restored,
    } as never);
    await restore;

    // the subscription made during the restore now hears the restored wallet
    expect(ethereum.removeListener).toHaveBeenCalledWith('chainChanged', listener);
    expect(restored.on).toHaveBeenCalledWith('chainChanged', listener);
    unsubscribe();
    expect(restored.removeListener).toHaveBeenCalledWith('accountsChanged', listener);
    expect(restored.removeListener).toHaveBeenCalledWith('chainChanged', listener);
    Object.defineProperty(window.navigator, 'userAgent', { configurable: true, value: userAgent });
  });

  it('is ignored with walletLoginResilience off', async () => {
    FeatureFlags.walletLoginResilience = false;
    const chosen = { request: jest.fn() };
    choose(chosen);

    expect(setup().isInstalled()).toBe(false);
    await expect(setup().getAccount()).resolves.toBe(ADDRESS);
    expect(chosen.request).not.toHaveBeenCalled();
  });
});

describe('getWalletType', () => {
  const userAgent = window.navigator.userAgent;

  afterEach(() => {
    Object.defineProperty(window.navigator, 'userAgent', { configurable: true, value: userAgent });
  });

  it('detects the browser inside a wallet app by its user agent', () => {
    Object.defineProperty(window.navigator, 'userAgent', { configurable: true, value: 'Mozilla/5.0 MetaMaskMobile' });
    (window as any).ethereum = { isMetaMask: true };

    expect(setup().getWalletType()).toBe('InAppBrowser');
  });

  it('detects the browser inside the Trust app on mobile', () => {
    mockIsMobile = true;
    (window as any).ethereum = { isTrust: true };

    expect(setup().getWalletType()).toBe('InAppBrowser');
  });

  it('does not know another injected wallet', () => {
    (window as any).ethereum = { isCoinbaseWallet: true };

    expect(setup().getWalletType()).toBeUndefined();
  });
});

describe('register', () => {
  it('reports the current and every changed account and chain', async () => {
    answers.eth_chainId = () => '0x1';
    const onAccountChanged = jest.fn();
    const onBlockchainChanged = jest.fn();

    setup().register(onAccountChanged, onBlockchainChanged);

    await new Promise(process.nextTick);
    expect(onAccountChanged).toHaveBeenLastCalledWith(ADDRESS);
    expect(onBlockchainChanged).toHaveBeenLastCalledWith('chain-1');
    expect(requests()).toEqual([
      { method: 'eth_accounts', params: [] },
      { method: 'eth_chainId', params: [] },
    ]);

    const listeners = Object.fromEntries(ethereum.on.mock.calls);
    listeners.accountsChanged([]);
    listeners.chainChanged('0x89');

    expect(onAccountChanged).toHaveBeenLastCalledWith(undefined);
    expect(onBlockchainChanged).toHaveBeenLastCalledWith('chain-0x89');
  });

  it('reports no account for a wallet that answers without accounts', async () => {
    answers.eth_accounts = () => undefined;
    answers.eth_chainId = () => '0x1';
    const onAccountChanged = jest.fn();

    setup().register(onAccountChanged, jest.fn());

    await new Promise(process.nextTick);
    expect(onAccountChanged).toHaveBeenCalledWith(undefined);
  });

  it('reports no account and no chain without an injected wallet', async () => {
    delete (window as any).ethereum;
    const onAccountChanged = jest.fn();
    const onBlockchainChanged = jest.fn();

    setup().register(onAccountChanged, onBlockchainChanged);

    await new Promise(process.nextTick);
    expect(onAccountChanged).toHaveBeenCalledWith(undefined);
    expect(onBlockchainChanged).toHaveBeenCalledWith(undefined);
  });
});

describe('onWalletChange', () => {
  it('calls the listener on every account and network switch until it unsubscribes', () => {
    const listener = jest.fn();

    const unsubscribe = setup().onWalletChange(listener);

    expect(ethereum.on.mock.calls).toEqual([
      ['accountsChanged', listener],
      ['chainChanged', listener],
    ]);
    const listeners = Object.fromEntries(ethereum.on.mock.calls);
    listeners.accountsChanged(['0xdef']);
    listeners.chainChanged('0x89');
    expect(listener).toHaveBeenCalledTimes(2);

    unsubscribe();

    expect(ethereum.removeListener.mock.calls).toEqual([
      ['accountsChanged', listener],
      ['chainChanged', listener],
    ]);
  });

  it('listens to nothing without an injected wallet', () => {
    delete (window as any).ethereum;

    const unsubscribe = setup().onWalletChange(jest.fn());

    expect(() => unsubscribe()).not.toThrow();
    expect(ethereum.on).not.toHaveBeenCalled();
  });
});

describe('requestAccount', () => {
  beforeEach(() => {
    answers.eth_requestAccounts = () => [LOWER];
  });

  it('checks the connection, then requests the account', async () => {
    await expect(setup().requestAccount()).resolves.toBe(ADDRESS);
    expect(requests()).toEqual([
      { method: 'eth_accounts', params: [] },
      { method: 'eth_requestAccounts', params: [] },
    ]);
  });

  it('reloads the page when the wallet does not answer in time, with walletLoginResilience off', async () => {
    const reload = jest.fn();
    Object.defineProperty(window, 'location', { configurable: true, value: { reload } });
    mockTimeout.mockRejectedValue(new Error('Timeout'));
    const resilience = FeatureFlags.walletLoginResilience;
    FeatureFlags.walletLoginResilience = false;

    try {
      await expect(setup().requestAccount()).resolves.toBe(ADDRESS);
      expect(reload).toHaveBeenCalled();
    } finally {
      FeatureFlags.walletLoginResilience = resilience;
      Object.defineProperty(window, 'location', { configurable: true, value: originalLocation });
    }
  });

  // walletLoginResilience: a slow wallet never reloads the page, which could repeat on every load
  it('never reloads with walletLoginResilience on and still asks for the connection', async () => {
    const reload = jest.fn();
    Object.defineProperty(window, 'location', { configurable: true, value: { reload } });
    mockTimeout.mockRejectedValue(new Error('Timeout'));
    const resilience = FeatureFlags.walletLoginResilience;
    FeatureFlags.walletLoginResilience = true;

    try {
      await expect(setup().requestAccount()).resolves.toBe(ADDRESS);
      expect(reload).not.toHaveBeenCalled();
      expect(ethereum.request).toHaveBeenCalledWith(expect.objectContaining({ method: 'eth_requestAccounts' }));
    } finally {
      FeatureFlags.walletLoginResilience = resilience;
      Object.defineProperty(window, 'location', { configurable: true, value: originalLocation });
    }
  });

  it('does not reload on another failure of the check', async () => {
    const reload = jest.fn();
    Object.defineProperty(window, 'location', { configurable: true, value: { reload } });
    mockTimeout.mockRejectedValue(new Error('Locked'));

    try {
      await expect(setup().requestAccount()).resolves.toBe(ADDRESS);
      expect(reload).not.toHaveBeenCalled();
    } finally {
      Object.defineProperty(window, 'location', { configurable: true, value: originalLocation });
    }
  });

  it('passes on a failure the hook does not handle', async () => {
    const error = { code: -32603, message: 'Internal error' };
    answers.eth_requestAccounts = () => Promise.reject(error);

    await expect(setup().requestAccount()).rejects.toBe(error);
  });
});

describe('requestBlockchain and requestBalance', () => {
  it('returns the chain of the wallet', async () => {
    answers.eth_chainId = () => '0x89';

    await expect(setup().requestBlockchain()).resolves.toBe('chain-137');
  });

  it('returns the EIP-155 chain id of the wallet as a number', async () => {
    answers.eth_chainId = () => '0x89';

    await expect(setup().requestChainId()).resolves.toBe(137);
    expect(requests()).toEqual([{ method: 'eth_chainId', params: [] }]);
  });

  it('returns the balance of the account in wei', async () => {
    answers.eth_getBalance = () => '0x2a';

    await expect(setup().requestBalance(ADDRESS)).resolves.toBe('42');
    expect(requests()).toEqual([{ method: 'eth_getBalance', params: [LOWER, 'latest'] }]);
  });
});

describe('requestChangeToBlockchain', () => {
  it('does nothing without a blockchain', async () => {
    await expect(setup().requestChangeToBlockchain()).resolves.toBeUndefined();
    expect(ethereum.request).not.toHaveBeenCalled();
  });

  it('does nothing for a blockchain without a chain id', async () => {
    await expect(setup().requestChangeToBlockchain(Blockchain.POLYGON)).resolves.toBeUndefined();
    expect(ethereum.request).not.toHaveBeenCalled();
  });

  it('switches to the chain', async () => {
    answers.wallet_switchEthereumChain = () => null;

    await expect(setup().requestChangeToBlockchain(Blockchain.ETHEREUM)).resolves.toBeNull();
    expect(ethereum.request).toHaveBeenCalledWith({
      method: 'wallet_switchEthereumChain',
      params: [{ chainId: '0x1' }],
    });
  });

  it('cancels when the user rejects the switch', async () => {
    answers.wallet_switchEthereumChain = () => Promise.reject({ code: 4001, message: 'User rejected the request.' });

    await expect(setup().requestChangeToBlockchain(Blockchain.ETHEREUM)).rejects.toBeInstanceOf(AbortError);
  });

  it('fails with a generic error when the switch fails without any value', async () => {
    answers.wallet_switchEthereumChain = () => Promise.reject(undefined);

    const change = setup().requestChangeToBlockchain(Blockchain.ETHEREUM);
    await expect(change).rejects.not.toBeInstanceOf(TypeError);
    await expect(change).rejects.toThrow('An unexpected error occurred.');
  });

  it('fails with a generic error when adding the chain fails without any value', async () => {
    answers.wallet_switchEthereumChain = () => Promise.reject({ code: 4902, message: 'Unrecognized chain ID.' });
    answers.wallet_addEthereumChain = () => Promise.reject(undefined);

    await expect(setup().requestChangeToBlockchain(Blockchain.ETHEREUM)).rejects.toThrow(
      'An unexpected error occurred.',
    );
  });
});

describe('sign', () => {
  it('signs the text as hex with the lower-case address and an empty password', async () => {
    answers.personal_sign = () => '0xsignature';

    await expect(setup().sign(ADDRESS, 'message')).resolves.toBe('0xsignature');
    expect(requests()).toEqual([{ method: 'personal_sign', params: ['0x6d657373616765', LOWER, ''] }]);
  });
});

describe('addContract', () => {
  const asset = { blockchain: Blockchain.ETHEREUM, chainId: TOKEN } as Asset;

  it('switches to the chain of the token first', async () => {
    answers.wallet_switchEthereumChain = () => null;

    await expect(setup().addContract(asset, '<svg/>', Blockchain.POLYGON)).resolves.toBe(false);
    expect(ethereum.request).toHaveBeenCalledWith(expect.objectContaining({ method: 'wallet_switchEthereumChain' }));
  });

  it('asks the wallet to watch the token with the symbol and decimals the token returns', async () => {
    tokenAnswers(18n);
    answers.wallet_watchAsset = () => true;

    await expect(setup().addContract(asset, '<svg/>', Blockchain.ETHEREUM)).resolves.toBe(true);
    expect(requests()).toEqual([
      { method: 'eth_call', params: [{ data: '0x95d89b41', ...CALL_FIELDS, to: TOKEN.toLowerCase() }, 'latest'] },
      { method: 'eth_call', params: [{ data: '0x313ce567', ...CALL_FIELDS, to: TOKEN.toLowerCase() }, 'latest'] },
      {
        method: 'wallet_watchAsset',
        params: {
          type: 'ERC20',
          options: {
            address: TOKEN,
            symbol: 'DFX',
            // a decimal string, as web3 decoded it
            decimals: '18',
            image: `data:image/svg+xml;base64,${Buffer.from('<svg/>').toString('base64')}`,
          },
        },
        id: expect.any(Number),
      },
    ]);
  });
});

describe('readBalance', () => {
  const coin = { type: AssetType.COIN } as Asset;
  const token = { type: AssetType.TOKEN, chainId: TOKEN } as Asset;

  it('reads nothing without an address', async () => {
    await expect(setup().readBalance(coin)).resolves.toEqual({ asset: coin, amount: 0 });
  });

  it('fails without an address when asked to', async () => {
    await expect(setup().readBalance(coin, undefined, true)).rejects.toThrow('No address or asset provided');
  });

  it('reads the coin balance', async () => {
    answers.eth_getBalance = () => '0x14d1120d7b160000';

    await expect(setup().readBalance(coin, ADDRESS)).resolves.toEqual({ asset: coin, amount: 1.5 });
  });

  it('reads the token balance with its decimals', async () => {
    tokenAnswers(6n, 2500000n);

    await expect(setup().readBalance(token, ADDRESS)).resolves.toEqual({ asset: token, amount: 2.5 });
    expect(requests()).toEqual([
      { method: 'eth_call', params: [{ data: '0x313ce567', ...CALL_FIELDS, to: TOKEN.toLowerCase() }, 'latest'] },
      {
        method: 'eth_call',
        params: [{ data: `0x70a08231${word(BigInt(ADDRESS))}`, ...CALL_FIELDS, to: TOKEN.toLowerCase() }, 'latest'],
      },
    ]);
  });

  it('reads zero when the balance fails', async () => {
    answers.eth_call = () => Promise.reject({ code: -32000, message: 'execution reverted' });

    await expect(setup().readBalance(token, ADDRESS)).resolves.toEqual({ asset: token, amount: 0 });
  });

  it('fails when the balance fails and it is asked to', async () => {
    answers.eth_call = () => Promise.reject(new Error('Execution reverted'));

    await expect(setup().readBalance(token, ADDRESS, true)).rejects.toThrow('Execution reverted');
  });

  // web3 threw a wrong address at once, inside the try
  it('reads zero for a wrong coin address without asking the wallet', async () => {
    await expect(setup().readBalance(coin, '0xbad')).resolves.toEqual({ asset: coin, amount: 0 });
    expect(ethereum.request).not.toHaveBeenCalled();
  });

  it('fails for a wrong coin address when asked to', async () => {
    await expect(setup().readBalance(coin, '0xbad', true)).rejects.toThrow(
      "Provided address 0xbad is invalid, the capitalization checksum test failed, or it's an indirect IBAN address which can't be converted.",
    );
    expect(ethereum.request).not.toHaveBeenCalled();
  });

  // web3's promise was returned without waiting for it, so a failure of the wallet passed the catch
  it.each([
    ['an error', () => new Error('Wallet failed')],
    ['an error object', () => ({ code: -32603, message: 'Internal error' })],
  ])('passes on %s of the wallet for the coin balance even when not asked to', async (_case, value) => {
    const failure = value();
    answers.eth_getBalance = () => Promise.reject(failure);

    await expect(setup().readBalance(coin, ADDRESS)).rejects.toBe(failure);
    await expect(setup().readBalance(coin, ADDRESS, true)).rejects.toBe(failure);
  });

  it('passes on a user rejection of the coin balance with its code even when not asked to', async () => {
    answers.eth_getBalance = () => Promise.reject({ code: 4001, message: 'User rejected' });

    const reading = setup().readBalance(coin, ADDRESS);
    await expect(reading).rejects.toBeInstanceOf(Error);
    await expect(reading).rejects.toMatchObject({ code: 4001, message: 'User rejected' });
  });
});

describe('createTransaction', () => {
  const coin = { type: AssetType.COIN } as Asset;
  const token = { type: AssetType.TOKEN, chainId: TOKEN } as Asset;

  it('sends a coin amount converted to wei and returns the hash once mined', async () => {
    await expect(
      setup().createTransaction(new BigNumber('0.123456789123456789'), coin, ADDRESS, TO, { gasPrice: 5 }),
    ).resolves.toBe(HASH);
    expect(requests()).toEqual([
      {
        method: 'eth_sendTransaction',
        params: [
          {
            from: LOWER,
            to: TO.toLowerCase(),
            value: '0x1b69b4bacd05f15',
            maxPriorityFeePerGas: null,
            maxFeePerGas: null,
            gasPrice: '0x5',
          },
        ],
      },
      { method: 'eth_getTransactionReceipt', params: [HASH] },
    ]);
  });

  it('sends a coin amount already in wei, without a gas price', async () => {
    await setup().createTransaction(new BigNumber(1000), coin, ADDRESS, TO, { isWeiAmount: true });

    const sent = requests()[0].params[0];
    expect(Object.keys(sent)).toEqual(['from', 'to', 'value', 'maxPriorityFeePerGas', 'maxFeePerGas', 'gasPrice']);
    expect(sent).toMatchObject({ value: '0x3e8', gasPrice: undefined });
  });

  it('transfers a token amount converted with its decimals', async () => {
    tokenAnswers(6n);

    await expect(setup().createTransaction(new BigNumber(1.5), token, ADDRESS, TO)).resolves.toBe(HASH);
    expect(requests()).toEqual([
      { method: 'eth_call', params: [{ data: '0x313ce567', ...CALL_FIELDS, to: TOKEN.toLowerCase() }, 'latest'] },
      {
        method: 'eth_sendTransaction',
        params: [
          {
            from: LOWER,
            maxPriorityFeePerGas: null,
            maxFeePerGas: null,
            gasPrice: undefined,
            data: `0xa9059cbb${word(BigInt(TO))}${word(1500000n)}`,
            gas: undefined,
            to: TOKEN.toLowerCase(),
          },
        ],
      },
      { method: 'eth_getTransactionReceipt', params: [HASH] },
    ]);
    expect(Object.keys(requests()[1].params[0])).toEqual([
      'from',
      'maxPriorityFeePerGas',
      'maxFeePerGas',
      'gasPrice',
      'data',
      'gas',
      'to',
    ]);
  });

  it('transfers a token amount already in its smallest unit', async () => {
    await setup().createTransaction(new BigNumber(1500000), token, ADDRESS, TO, { isWeiAmount: true, gasPrice: 7 });

    expect(requests().map(({ method }) => method)).toEqual(['eth_sendTransaction', 'eth_getTransactionReceipt']);
    expect(requests()[0].params[0]).toMatchObject({
      gasPrice: '0x7',
      data: `0xa9059cbb${word(BigInt(TO))}${word(1500000n)}`,
    });
  });

  it.each([
    ['1e-7', '0x174876e800'],
    ['1.2345e-10', '0x75bb290'],
    ['1e-18', '0x1'],
  ])('sends a coin amount of %s converted to wei without exponent notation', async (amount, value) => {
    await expect(setup().createTransaction(new BigNumber(amount), coin, ADDRESS, TO)).resolves.toBe(HASH);

    expect(requests()[0]).toEqual({
      method: 'eth_sendTransaction',
      params: [
        {
          from: LOWER,
          to: TO.toLowerCase(),
          value,
          maxPriorityFeePerGas: null,
          maxFeePerGas: null,
          gasPrice: undefined,
        },
      ],
    });
  });

  it.each([
    ['1e-19', "invalid number value '1e-19', should be a number matching (^-?[0-9.]+)."],
    ['1.5e-19', "invalid number value '1.5e-19', should be a number matching (^-?[0-9.]+)."],
    ['0.1234567890123456789', 'while converting number 0.1234567890123456789 to wei, too many decimal places'],
  ])('refuses a coin amount of %s with more than 18 decimals as web3 did', async (amount, error) => {
    await expect(setup().createTransaction(new BigNumber(amount), coin, ADDRESS, TO)).rejects.toThrow(error);
    expect(ethereum.request).not.toHaveBeenCalled();
  });

  it('refuses a coin amount in wei with decimals below 1e-7 with the text of web3', async () => {
    await expect(
      setup().createTransaction(new BigNumber('1.5e-7'), coin, ADDRESS, TO, { isWeiAmount: true }),
    ).rejects.toThrow('Given value: "1.5e-7"');
    expect(ethereum.request).not.toHaveBeenCalled();
  });

  it('refuses a token amount in its smallest unit with decimals below 1e-7 with the text of web3', async () => {
    await expect(
      setup().createTransaction(new BigNumber('1.5e-7'), token, ADDRESS, TO, { isWeiAmount: true }),
    ).rejects.toThrow('invalid BigNumber string (argument="value", value="1.5e-7"');
    expect(ethereum.request).not.toHaveBeenCalled();
  });

  it('sends a coin amount in wei of 1e21 and above without exponent notation', async () => {
    await expect(
      setup().createTransaction(new BigNumber('1e21'), coin, ADDRESS, TO, { isWeiAmount: true }),
    ).resolves.toBe(HASH);

    expect(requests()[0]).toEqual({
      method: 'eth_sendTransaction',
      params: [
        {
          from: LOWER,
          to: TO.toLowerCase(),
          value: '0x3635c9adc5dea00000',
          maxPriorityFeePerGas: null,
          maxFeePerGas: null,
          gasPrice: undefined,
        },
      ],
    });
  });

  it('transfers a token amount in its smallest unit of 1e21 and above without exponent notation', async () => {
    await expect(
      setup().createTransaction(new BigNumber('1234567890123456789012345'), token, ADDRESS, TO, { isWeiAmount: true }),
    ).resolves.toBe(HASH);

    expect(requests().map(({ method }) => method)).toEqual(['eth_sendTransaction', 'eth_getTransactionReceipt']);
    expect(requests()[0].params[0].data).toBe(
      `0xa9059cbb${word(BigInt(TO))}00000000000000000000000000000000000000000001056e0f36a6443de2df79`,
    );
  });

  it('refuses a coin amount in wei with decimals before asking the wallet', async () => {
    await expect(
      setup().createTransaction(new BigNumber('1000.5'), coin, ADDRESS, TO, { isWeiAmount: true }),
    ).rejects.toThrow('Error: [number-to-bn] while converting number "1000.5" to BN.js instance');
    expect(ethereum.request).not.toHaveBeenCalled();
  });

  it('refuses a token amount in its smallest unit with decimals before asking the wallet', async () => {
    await expect(
      setup().createTransaction(new BigNumber('1000.5'), token, ADDRESS, TO, { isWeiAmount: true }),
    ).rejects.toThrow('invalid BigNumber string (argument="value", value="1000.5"');
    expect(ethereum.request).not.toHaveBeenCalled();
  });

  it.each([0, null, NaN])('leaves out a token gas price of %p, as web3 did', async (gasPrice) => {
    await setup().createTransaction(new BigNumber(1500000), token, ADDRESS, TO, {
      isWeiAmount: true,
      gasPrice: gasPrice as number,
    });

    const sent = requests()[0].params[0];
    expect(Object.keys(sent)).toContain('gasPrice');
    expect(sent.gasPrice).toBeUndefined();
  });

  it('refuses a token gas price with decimals before asking the wallet', async () => {
    await expect(
      setup().createTransaction(new BigNumber(1500000), token, ADDRESS, TO, { isWeiAmount: true, gasPrice: 1.5 }),
    ).rejects.toThrow('Error: [number-to-bn] while converting number "1.5" to BN.js instance');
    expect(ethereum.request).not.toHaveBeenCalled();
  });

  it('fails on a reverted token transfer with the events of the receipt instead of its logs', async () => {
    answers.eth_getTransactionReceipt = () => ({ ...minedReceipt(), status: '0x0', logs: [] });

    const error = await setup()
      .createTransaction(new BigNumber(1500000), token, ADDRESS, TO, { isWeiAmount: true })
      .catch((e) => e);

    const formatted = {
      transactionHash: HASH,
      blockHash: `0x${'22'.repeat(32)}`,
      blockNumber: 1,
      gasUsed: 21000,
      status: false,
      events: {},
    };
    expect(error.message).toBe(`Transaction has been reverted by the EVM:\n${JSON.stringify(formatted, null, 2)}`);
    expect(error.receipt).toHaveProperty('events', {});
    expect(error.receipt).not.toHaveProperty('logs');
  });

  it('fails on a reverted coin transfer with the logs of the receipt', async () => {
    answers.eth_getTransactionReceipt = () => ({ ...minedReceipt(), status: '0x0', logs: [] });

    const error = await setup()
      .createTransaction(new BigNumber(1000), coin, ADDRESS, TO, { isWeiAmount: true })
      .catch((e) => e);

    const formatted = {
      transactionHash: HASH,
      blockHash: `0x${'22'.repeat(32)}`,
      blockNumber: 1,
      gasUsed: 21000,
      status: false,
      logs: [],
    };
    expect(error.message).toBe(`Transaction has been reverted by the EVM:\n${JSON.stringify(formatted, null, 2)}`);
    expect(error.receipt).toHaveProperty('logs', []);
    expect(error.receipt).not.toHaveProperty('events');
  });

  it('does not send a token without its address', async () => {
    await expect(
      setup().createTransaction(new BigNumber(1), { type: AssetType.TOKEN } as Asset, ADDRESS, TO, {
        isWeiAmount: true,
      }),
    ).rejects.toThrow("This contract object doesn't have address set yet, please set an address first.");
    expect(ethereum.request).not.toHaveBeenCalled();
  });

  // as web3 1.10.4's contract send: a sender that is no address fails before the transfer is encoded, an empty one after
  it.each([
    ['an empty sender', '', TO, 'No "from" address specified in neither the given options, nor the default options.'],
    ['an empty sender and a wrong recipient', '', '0x34', 'invalid address (argument="address", value="0x34"'],
    ['a sender that is no address', '0x12', TO, 'Provided address 0x12 is invalid'],
    ['a sender and a recipient that are no addresses', '0x12', '0x34', 'Provided address 0x12 is invalid'],
  ])('refuses a token transfer with %s before asking the wallet', async (_case, from, to, message) => {
    await expect(
      setup().createTransaction(new BigNumber(1500000), token, from, to, { isWeiAmount: true }),
    ).rejects.toThrow(message);
    expect(ethereum.request).not.toHaveBeenCalled();
  });

  it('refuses a coin transfer without a sender before asking the wallet', async () => {
    await expect(setup().createTransaction(new BigNumber(1000), coin, '', TO, { isWeiAmount: true })).rejects.toThrow(
      'The send transactions "from" field must be defined!',
    );
    expect(ethereum.request).not.toHaveBeenCalled();
  });
});

describe('sendTransaction', () => {
  const transaction = {
    chainId: '0x1',
    from: LOWER,
    to: TOKEN,
    data: '0xa9059cbb',
    value: '0x0',
  };

  it('hands the transaction to the wallet unchanged and returns the hash it answers without waiting to be mined', async () => {
    await expect(setup().sendTransaction(transaction)).resolves.toBe(HASH);
    expect(requests()).toEqual([{ method: 'eth_sendTransaction', params: [transaction] }]);
  });

  it('turns a cancel in the wallet into a rejection with the cancel code', async () => {
    answers.eth_sendTransaction = () => Promise.reject({ code: 4001, message: 'User denied transaction signature.' });

    const sending = setup().sendTransaction(transaction);
    await expect(sending).rejects.toBeInstanceOf(UserRejectedError);
    await expect(sending).rejects.toMatchObject({ code: 4001 });
  });

  it('turns a request that is already pending in the wallet into the hint to confirm it', async () => {
    answers.eth_sendTransaction = () => Promise.reject({ code: -32002, message: 'Request already pending.' });

    const sending = setup().sendTransaction(transaction);
    await expect(sending).rejects.toBeInstanceOf(TranslatedError);
    await expect(sending).rejects.toThrow('Please confirm or close the pending request in your wallet.');
  });

  it('passes on another wallet error as the wallet gave it', async () => {
    const error = { code: -32603, message: 'insufficient funds for gas', data: { reason: 'funds' } };
    answers.eth_sendTransaction = () => Promise.reject(error);

    await expect(setup().sendTransaction(transaction)).rejects.toBe(error);
  });
});

// A wallet whose request throws right away instead of rejecting: web3 let the value out of its call at once, so on
// develop requestAccount, which awaits it in a try, handled it, while sign and sendTransaction, which chain their
// handling to the returned promise, and requestBalance passed it on unchanged, and register threw it (develop's hook
// with web3 1.10.4 gave exactly these results).
describe('a wallet that throws right away', () => {
  const values: [string, () => unknown][] = [
    ['a user rejection', () => ({ code: 4001, message: 'User rejected' })],
    ['a pending request', () => ({ code: -32002, message: 'pending' })],
    ['undefined', () => undefined],
    ['a text', () => 'busy'],
  ];

  function throwing(failure: unknown, except?: string) {
    ethereum.request.mockImplementation(({ method }: { method: string }) => {
      if (method === except) return Promise.resolve([LOWER]);
      throw failure;
    });
  }

  it('turns a user rejection in requestAccount into a cancel', async () => {
    throwing({ code: 4001, message: 'User rejected' }, 'eth_accounts');

    await expect(setup().requestAccount()).rejects.toBeInstanceOf(UserRejectedError);
  });

  it('turns a pending request in requestAccount into the hint to confirm it', async () => {
    throwing({ code: -32002, message: 'pending' }, 'eth_accounts');

    const requesting = setup().requestAccount();
    await expect(requesting).rejects.toBeInstanceOf(TranslatedError);
    await expect(requesting).rejects.toThrow('Please confirm or close the pending request in your wallet.');
  });

  it('turns undefined in requestAccount into the generic error', async () => {
    throwing(undefined, 'eth_accounts');

    await expect(setup().requestAccount()).rejects.toThrow('An unexpected error occurred.');
  });

  it('passes on a text from requestAccount unchanged', async () => {
    throwing('busy', 'eth_accounts');

    await expect(setup().requestAccount()).rejects.toBe('busy');
  });

  it.each(values)('passes on %s unchanged from sign, sendTransaction and requestBalance', async (_case, value) => {
    const failure = value();
    throwing(failure);
    const hook = setup();

    await expect(hook.sign(ADDRESS, 'hi')).rejects.toBe(failure);
    await expect(hook.sendTransaction({ from: LOWER } as any)).rejects.toBe(failure);
    await expect(hook.requestBalance(ADDRESS)).rejects.toBe(failure);
  });

  it.each(values)('throws %s out of register', (_case, value) => {
    const failure = value();
    throwing(failure);

    let error: unknown = 'nothing thrown';
    try {
      setup().register(jest.fn(), jest.fn());
    } catch (e) {
      error = e;
    }
    expect(error).toBe(failure);
  });
});

describe('signEip7702Authorization', () => {
  const authData: Eip7702AuthorizationData = {
    contractAddress: '0xdelegate',
    chainId: 1,
    nonce: 3,
    typedData: { domain: {}, types: {}, primaryType: 'Authorization', message: {} },
  };

  it('splits the typed data signature into its parts', async () => {
    const r = `0x${'a'.repeat(64)}`;
    const s = 'b'.repeat(64);
    answers.eth_signTypedData_v4 = () => `${r}${s}1c`;

    await expect(setup().signEip7702Authorization(authData)).resolves.toEqual({
      chainId: 1,
      address: '0xdelegate',
      nonce: 3,
      r,
      s: `0x${s}`,
      yParity: 1,
    });
    expect(ethereum.request).toHaveBeenCalledWith({
      method: 'eth_signTypedData_v4',
      params: [ADDRESS, JSON.stringify(authData.typedData)],
    });
  });

  it('fails without a connected account', async () => {
    answers.eth_accounts = () => [];

    await expect(setup().signEip7702Authorization(authData)).rejects.toThrow('No account connected');
  });

  it('cancels when the user rejects the signature', async () => {
    answers.eth_signTypedData_v4 = () => Promise.reject({ code: 4001, message: 'User rejected the request.' });

    await expect(setup().signEip7702Authorization(authData)).rejects.toBeInstanceOf(AbortError);
  });
});

describe('EIP-5792 calls', () => {
  const calls = [{ to: '0xto', data: '0xdata', value: '0x0' }];

  it('reports no paymaster support without a connected account', async () => {
    answers.eth_accounts = () => [];

    await expect(setup().supportsEip5792Paymaster(1)).resolves.toBe(false);
  });

  it('fails to send calls without a connected account', async () => {
    answers.eth_accounts = () => [];

    await expect(setup().sendCallsWithPaymaster(calls, 'https://paymaster', 1)).rejects.toThrow('No account connected');
  });

  it('waits on the calls id the wallet returns as a plain value', async () => {
    answers.wallet_getCapabilities = () => ({ '0x1': { paymasterService: { supported: true } } });
    answers.wallet_sendCalls = () => 'calls-id';
    answers.wallet_getCallsStatus = () => ({ status: 'CONFIRMED', receipts: [{ transactionHash: '0xhash' }] });

    await expect(setup().sendCallsWithPaymaster(calls, 'https://paymaster', 1)).resolves.toBe('0xhash');
    expect(ethereum.request).toHaveBeenCalledWith({ method: 'wallet_getCallsStatus', params: ['calls-id'] });
  });

  it('gives up waiting after two minutes', async () => {
    answers.wallet_getCapabilities = () => ({ '0x1': { paymasterService: { supported: true } } });
    answers.wallet_sendCalls = () => ({ id: 'calls-id' });
    answers.wallet_getCallsStatus = () => ({ status: 'PENDING' });

    const { sendCallsWithPaymaster } = setup();
    // each poll waits a second
    const wait = jest.spyOn(global, 'setTimeout').mockImplementation((resolve: () => void) => {
      resolve();
      return 0 as unknown as NodeJS.Timeout;
    });

    try {
      await expect(sendCallsWithPaymaster(calls, 'https://paymaster', 1)).rejects.toThrow(
        'Transaction timeout - please check your wallet',
      );
      expect(wait).toHaveBeenCalledTimes(120);
    } finally {
      wait.mockRestore();
    }
    // two account lookups, the capabilities, the calls and 120 status polls
    expect(ethereum.request).toHaveBeenCalledTimes(124);
  });

  it('reports no paymaster support when the wallet cannot tell its capabilities', async () => {
    answers.wallet_getCapabilities = () => Promise.reject({ code: -32601, message: 'Method not found' });

    await expect(setup().supportsEip5792Paymaster(1)).resolves.toBe(false);
  });

  it('refuses to send calls through a wallet without paymaster support', async () => {
    answers.wallet_getCapabilities = () => ({ '0x1': { paymasterService: { supported: false } } });

    await expect(setup().sendCallsWithPaymaster(calls, 'https://paymaster', 1)).rejects.toThrow(
      'Your wallet does not support gasless transactions. Please update MetaMask to v12.20+ and enable Smart Account.',
    );
    expect(ethereum.request).not.toHaveBeenCalledWith(expect.objectContaining({ method: 'wallet_sendCalls' }));
  });

  it('fails when the wallet reports the calls as failed', async () => {
    answers.wallet_getCapabilities = () => ({ '0x1': { paymasterService: { supported: true } } });
    answers.wallet_sendCalls = () => ({ id: 'calls-id' });
    answers.wallet_getCallsStatus = () => ({ status: 'FAILED' });

    await expect(setup().sendCallsWithPaymaster(calls, 'https://paymaster', 1)).rejects.toThrow('Transaction failed');
  });
});
