// useMetaMask with a replaced injected provider: a request the user rejected in the wallet keeps its EIP-1193 code,
// although a rejection that is not an Error but carries data otherwise becomes a new Error without the code, as web3
// made it. Other failures reach the caller exactly as they did through web3.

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
    toBlockchain: () => 'Ethereum',
    toChainHex: () => '0x89',
    toChainObject: () => ({ chainId: '0x89' }),
  }),
}));

jest.mock('react-device-detect', () => ({ isMobile: false }));

import { Asset, AssetType, Blockchain } from '@dfx.swiss/react';
import { renderHook } from '@testing-library/react';
import BigNumber from 'bignumber.js';
import { AbortError } from '../../../util/abort-error';
import { TranslatedError } from '../../../util/translated-error';
import { useMetaMask } from '../metamask.hook';

const ADDRESS = '0x1234567890123456789012345678901234567890';

type Handler = (params?: unknown) => Promise<unknown>;

let handlers: Record<string, Handler>;

function createProvider() {
  return {
    request: jest.fn(({ method, params }: { method: string; params?: unknown }) =>
      handlers[method] ? handlers[method](params) : Promise.reject(new Error(`unexpected ${method}`)),
    ),
    on: jest.fn(),
  };
}

function useProvider(provider: unknown) {
  (window as any).ethereum = provider;
}

function setup() {
  return renderHook(() => useMetaMask()).result.current;
}

function rejectWith(code: number, message: string, data?: unknown): Handler {
  return () => Promise.reject(data === undefined ? { code, message } : { code, message, data });
}

beforeEach(() => {
  handlers = {
    eth_accounts: () => Promise.resolve([ADDRESS]),
    eth_requestAccounts: () => Promise.resolve([ADDRESS]),
  };
  useProvider(createProvider());
});

afterEach(() => {
  jest.restoreAllMocks();
  delete (window as any).ethereum;
});

const REJECT_ALL = { cause: 'rejectAllApprovals' };

describe('requestAccount', () => {
  it('returns the account', async () => {
    await expect(setup().requestAccount()).resolves.toBe(ADDRESS);
  });

  it.each([
    ['without data', undefined],
    ['with data', REJECT_ALL],
  ])('cancels on a rejection %s', async (_case, data) => {
    handlers.eth_requestAccounts = rejectWith(4001, 'User rejected the request.', data);

    await expect(setup().requestAccount()).rejects.toBeInstanceOf(AbortError);
  });

  it('cancels on a rejection wrapped in an error field', async () => {
    handlers.eth_requestAccounts = () =>
      Promise.reject({ error: { code: 4001, message: 'User rejected the request.' } });

    await expect(setup().requestAccount()).rejects.toBeInstanceOf(AbortError);
  });

  it('fails with an Error on a text rejection', async () => {
    handlers.eth_requestAccounts = () => Promise.reject('User denied account authorization');

    await expect(setup().requestAccount()).rejects.toThrow('User denied account authorization');
  });

  it('keeps the hint for a pending request', async () => {
    handlers.eth_requestAccounts = rejectWith(-32002, 'Already processing eth_requestAccounts.');

    const error = await setup()
      .requestAccount()
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(TranslatedError);
    expect((error as Error).message).toBe('Please confirm or close the pending request in your wallet.');
  });

  it('keeps the wallet text of a pending request that carries data, so it can be mapped to the hint', async () => {
    handlers.eth_requestAccounts = rejectWith(-32603, 'Already processing unlock. Please wait.', { origin: 'dfx' });

    await expect(setup().requestAccount()).rejects.toThrow(/^Already processing unlock\. Please wait\.$/);
  });

  it('leaves the rewritten message of another failure with data as it was', async () => {
    handlers.eth_requestAccounts = rejectWith(-32603, 'Internal error', { reason: 'locked' });

    await expect(setup().requestAccount()).rejects.toThrow('Internal error\n{\n  "reason": "locked"\n}');
  });
});

describe('sign', () => {
  it('cancels on a rejection with data', async () => {
    handlers.personal_sign = rejectWith(4001, 'User rejected the request.', { location: 'confirmation', cause: null });

    await expect(setup().sign(ADDRESS, 'message')).rejects.toBeInstanceOf(AbortError);
  });

  it('passes on an Error the wallet rejected with', async () => {
    const error = Object.assign(new Error('User rejected the request.'), { code: 4001, data: REJECT_ALL });
    handlers.personal_sign = () => Promise.reject(error);

    await expect(setup().sign(ADDRESS, 'message')).rejects.toBeInstanceOf(AbortError);
  });
});

describe('createTransaction', () => {
  it('keeps the code of a rejected transaction with data, which keeps the user on the form', async () => {
    handlers.eth_sendTransaction = rejectWith(4001, 'User rejected the request.', REJECT_ALL);

    const transaction = setup().createTransaction(
      new BigNumber(1),
      { type: AssetType.COIN } as Asset,
      ADDRESS,
      ADDRESS,
    );

    await expect(transaction).rejects.toBeInstanceOf(Error);
    await expect(transaction).rejects.toMatchObject({ code: 4001, message: 'User rejected the request.' });
  });
});

describe('createTransaction with a wrapped rejection', () => {
  it('keeps the code of the wrapped rejection', async () => {
    handlers.eth_sendTransaction = () =>
      Promise.reject({ error: { code: 4001, message: 'User rejected the request.' } });

    await expect(
      setup().createTransaction(new BigNumber(1), { type: AssetType.COIN } as Asset, ADDRESS, ADDRESS),
    ).rejects.toEqual({ code: 4001, message: 'User rejected the request.' });
  });
});

describe('requestChangeToBlockchain', () => {
  beforeEach(() => {
    handlers.wallet_switchEthereumChain = rejectWith(4902, 'Unrecognized chain ID.');
  });

  it('adds the chain the wallet does not know', async () => {
    handlers.wallet_addEthereumChain = () => Promise.resolve(null);

    await expect(setup().requestChangeToBlockchain(Blockchain.POLYGON)).resolves.toBeNull();
  });

  it('cancels with the code when the user rejects the switch, which keeps the user on the form', async () => {
    handlers.wallet_switchEthereumChain = rejectWith(4001, 'User rejected the request.');

    const change = setup().requestChangeToBlockchain(Blockchain.POLYGON);
    await expect(change).rejects.toBeInstanceOf(AbortError);
    await expect(change).rejects.toHaveProperty('code', 4001);
  });

  it('cancels with the code when the user rejects adding the chain', async () => {
    handlers.wallet_addEthereumChain = rejectWith(4001, 'User rejected the request.');

    const change = setup().requestChangeToBlockchain(Blockchain.POLYGON);
    await expect(change).rejects.toBeInstanceOf(AbortError);
    await expect(change).rejects.toHaveProperty('code', 4001);
  });

  it('passes on another failure to add the chain', async () => {
    handlers.wallet_addEthereumChain = rejectWith(-32002, 'Request already pending.');

    await expect(setup().requestChangeToBlockchain(Blockchain.POLYGON)).rejects.toEqual({
      code: -32002,
      message: 'Request already pending.',
    });
  });
});

describe('injected provider', () => {
  it('works with a wallet that does not emit events', async () => {
    const { request } = createProvider();
    useProvider({ request });

    await expect(setup().requestAccount()).resolves.toBe(ADDRESS);
  });

  it('works with a legacy wallet without request', async () => {
    const legacy = {
      sendAsync: jest.fn((payload: { id: number }, callback: (e: unknown, r: unknown) => void) =>
        callback(null, { jsonrpc: '2.0', id: payload.id, result: [ADDRESS] }),
      ),
    };
    useProvider(legacy);

    await expect(setup().getAccount()).resolves.toBe(ADDRESS);
    expect(legacy.sendAsync).toHaveBeenCalled();
  });
});
