// The JSON-RPC requests to an injected EVM wallet against a replaced wallet: the exact requests the wallet receives,
// and the results and errors the callers get, which are those web3 1.x sent and gave.

// the real viem, which needs the encoders jsdom does not provide
jest.mock('viem', () => {
  const { TextDecoder, TextEncoder } = jest.requireActual('util');
  Object.assign(global, { TextDecoder, TextEncoder });
  return jest.requireActual('viem');
});

import BigNumber from 'bignumber.js';
import {
  callToken,
  checkAddress,
  encodeTransfer,
  getAccounts,
  getBalance,
  getChainId,
  InjectedProvider,
  personalSign,
  RECEIPT_POLL_LIMIT,
  reconfirmAccounts,
  requestAccounts,
  sendTransaction,
  submitTransaction,
  toBigInt,
  toChecksumAddress,
  tokenAddress,
  toWei,
} from '../injected-rpc';

const ADDRESS = '0x52908400098527886E0F7030069857D2E4169EE7';
const LOWER = ADDRESS.toLowerCase();
const TOKEN = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48';
const HASH = `0x${'11'.repeat(32)}`;

const word = (value: bigint) => value.toString(16).padStart(64, '0');

function provider(answer: (method: string, params: unknown[]) => unknown) {
  return { request: jest.fn(({ method, params }: { method: string; params: unknown[] }) => answer(method, params)) };
}

function answering(results: Record<string, unknown>) {
  return provider((method) => {
    const result = results[method];
    return typeof result === 'function' ? result() : Promise.resolve(result);
  });
}

function minedReceipt(fields: Record<string, unknown> = {}) {
  return {
    transactionHash: HASH,
    transactionIndex: '0x0',
    blockHash: `0x${'22'.repeat(32)}`,
    blockNumber: '0x1',
    cumulativeGasUsed: '0x5208',
    gasUsed: '0x5208',
    effectiveGasPrice: '0x3b9aca00',
    contractAddress: null,
    logs: [],
    status: '0x1',
    ...fields,
  };
}

// each poll for the receipt waits a second
function skipWaits() {
  return jest.spyOn(global, 'setTimeout').mockImplementation((resolve: () => void) => {
    resolve();
    return 0 as unknown as NodeJS.Timeout;
  });
}

// what a call throws synchronously
function thrown(fn: () => unknown): any {
  try {
    fn();
  } catch (e) {
    return e;
  }
  throw new Error('nothing thrown');
}

afterEach(() => {
  jest.restoreAllMocks();
});

describe('accounts and chain', () => {
  it('asks the wallet for its accounts with an empty parameter list and checksums them', async () => {
    const wallet = answering({ eth_accounts: [LOWER, null] });

    await expect(getAccounts(wallet)).resolves.toEqual([ADDRESS, null]);
    expect(wallet.request).toHaveBeenCalledWith({ method: 'eth_accounts', params: [] });
  });

  it('requests the accounts', async () => {
    const wallet = answering({ eth_requestAccounts: [LOWER] });

    await expect(requestAccounts(wallet)).resolves.toEqual([ADDRESS]);
    expect(wallet.request).toHaveBeenCalledWith({ method: 'eth_requestAccounts', params: [] });
  });

  it('reconfirms the account with wallet_requestPermissions, then reads the accounts the wallet shares', async () => {
    const wallet = answering({
      wallet_requestPermissions: [{ parentCapability: 'eth_accounts' }],
      eth_requestAccounts: [LOWER],
    });

    await expect(reconfirmAccounts(wallet)).resolves.toEqual([ADDRESS]);
    expect(wallet.request.mock.calls.map(([args]) => args)).toEqual([
      { method: 'wallet_requestPermissions', params: [{ eth_accounts: {} }] },
      { method: 'eth_requestAccounts', params: [] },
    ]);
  });

  it.each([-32601, 4200])(
    'reconfirms through eth_requestAccounts alone with a wallet without wallet_requestPermissions (%s)',
    async (code) => {
      const wallet = provider((method) =>
        method === 'wallet_requestPermissions'
          ? Promise.reject({ code, message: 'The method does not exist' })
          : Promise.resolve([LOWER]),
      );

      await expect(reconfirmAccounts(wallet)).resolves.toEqual([ADDRESS]);
      expect(wallet.request).toHaveBeenCalledTimes(2);
    },
  );

  it('passes on a rejection of the reconfirmation with its code and asks nothing more', async () => {
    const wallet = provider(() => Promise.reject({ code: 4001, message: 'User rejected the request.' }));

    const error = await reconfirmAccounts(wallet).catch((e) => e);
    expect(error).toBeInstanceOf(Error);
    expect(error).toMatchObject({ code: 4001, message: 'User rejected the request.' });
    expect(wallet.request).toHaveBeenCalledTimes(1);
  });

  it('passes on any other failure of the reconfirmation and asks nothing more', async () => {
    const failure = new Error('Already processing wallet_requestPermissions. Please wait.');
    const wallet = provider(() => Promise.reject(failure));

    await expect(reconfirmAccounts(wallet)).rejects.toThrow('Already processing wallet_requestPermissions');
    await expect(reconfirmAccounts(provider(() => Promise.reject(undefined)))).rejects.toThrow(
      'Promise was rejected with a falsy value',
    );
    expect(wallet.request).toHaveBeenCalledTimes(1);
  });

  it('passes on an empty answer', async () => {
    await expect(getAccounts(answering({ eth_accounts: undefined }))).resolves.toBeUndefined();
  });

  it('fails on an account that is no address', async () => {
    await expect(getAccounts(answering({ eth_accounts: ['0x123'] }))).rejects.toThrow(
      'Given address "0x123" is not a valid Ethereum address.',
    );
  });

  it('reads the chain id as a number', async () => {
    await expect(getChainId(answering({ eth_chainId: '0x89' }))).resolves.toBe(137);
    await expect(getChainId(answering({ eth_chainId: 56 }))).resolves.toBe(56);
  });

  it('fails on a chain id that is no hex string', async () => {
    await expect(getChainId(answering({ eth_chainId: 'polygon' }))).rejects.toThrow(
      'Given value "polygon" is not a valid hex string.',
    );
  });
});

describe('balance and signature', () => {
  it('reads the balance of the lower-case address at the latest block as a decimal string', async () => {
    const wallet = answering({ eth_getBalance: '0xde0b6b3a7640000' });

    await expect(getBalance(wallet, ADDRESS)).resolves.toBe('1000000000000000000');
    expect(wallet.request).toHaveBeenCalledWith({ method: 'eth_getBalance', params: [LOWER, 'latest'] });
  });

  it('reads an empty hex balance as 0', async () => {
    await expect(getBalance(answering({ eth_getBalance: '0x' }), ADDRESS)).resolves.toBe('0');
  });

  it.each([
    ['all lower case', LOWER, LOWER],
    ['all upper case', `0x${ADDRESS.slice(2).toUpperCase()}`, LOWER],
    ['without prefix', ADDRESS.slice(2), LOWER],
    ['all upper case with a mixed-case checksum', `0x${TOKEN.slice(2).toUpperCase()}`, TOKEN.toLowerCase()],
  ])('accepts an address %s', async (_case, address, sent) => {
    const wallet = answering({ eth_getBalance: '0x0' });

    await expect(getBalance(wallet, address)).resolves.toBe('0');
    expect(wallet.request).toHaveBeenCalledWith({ method: 'eth_getBalance', params: [sent, 'latest'] });
  });

  it.each([
    ['a wrong checksum', `${ADDRESS.slice(0, -1)}e`],
    ['no address', 'abc'],
  ])('refuses an address with %s before asking the wallet', async (_case, address) => {
    const wallet = answering({});

    await expect(getBalance(wallet, address)).rejects.toThrow(
      `Provided address ${address} is invalid, the capitalization checksum test failed, or it's an indirect IBAN address which can't be converted.`,
    );
    expect(wallet.request).not.toHaveBeenCalled();
  });

  it('throws the same error for a wrong address at once when only checking it', () => {
    expect(() => checkAddress('0xbad')).toThrow(
      "Provided address 0xbad is invalid, the capitalization checksum test failed, or it's an indirect IBAN address which can't be converted.",
    );
    expect(() => checkAddress(ADDRESS)).not.toThrow();
  });

  it('signs a text as hex with the lower-case address and an empty password', async () => {
    const wallet = answering({ personal_sign: '0xsignature' });

    await expect(personalSign(wallet, '\u0000Hi äö\n\u0000', ADDRESS)).resolves.toBe('0xsignature');
    expect(wallet.request).toHaveBeenCalledWith({ method: 'personal_sign', params: ['0x486920c3a4c3b60a', LOWER, ''] });
  });

  it('signs hex data as it is', async () => {
    const wallet = answering({ personal_sign: '0xsignature' });

    await personalSign(wallet, '0xdeadbeef', ADDRESS);
    expect(wallet.request).toHaveBeenCalledWith({ method: 'personal_sign', params: ['0xdeadbeef', LOWER, ''] });
  });
});

describe('failures', () => {
  it('fails without a wallet', async () => {
    await expect(getAccounts(undefined)).rejects.toThrow('Provider not set or invalid');
  });

  it('keeps the code of a user rejection that is no Error', async () => {
    const rejection = { code: 4001, message: 'User rejected the request.', data: { cause: 'rejectAllApprovals' } };
    const error = await requestAccounts(provider(() => Promise.reject(rejection))).catch((e) => e);

    expect(error).toBeInstanceOf(Error);
    expect(error).toMatchObject(rejection);
  });

  it('appends the data of another failure to its message', async () => {
    const wallet = provider(() =>
      Promise.reject({ code: -32603, message: 'Internal error', data: { reason: 'locked' } }),
    );

    const error = await requestAccounts(wallet).catch((e) => e);
    expect(error).toBeInstanceOf(Error);
    expect(error.message).toBe('Internal error\n{\n  "reason": "locked"\n}');
    expect(error.code).toBeUndefined();
  });

  it('appends data that is text as it is', async () => {
    await expect(requestAccounts(provider(() => Promise.reject({ message: 'Failed', data: 'busy' })))).rejects.toThrow(
      'Failed\nbusy',
    );
  });

  it('passes on a user rejection that is an Error as it is', async () => {
    const error = Object.assign(new Error('User rejected the request.'), { code: 4001 });

    await expect(requestAccounts(provider(() => Promise.reject(error)))).rejects.toBe(error);
  });

  it('passes on a failure without data and an Error as they are', async () => {
    const plain = { code: -32603, message: 'Internal error' };
    const error = new Error('boom');

    await expect(requestAccounts(provider(() => Promise.reject(plain)))).rejects.toBe(plain);
    await expect(requestAccounts(provider(() => Promise.reject(error)))).rejects.toBe(error);
  });

  it('turns a text rejection into an Error', async () => {
    const error = await requestAccounts(provider(() => Promise.reject('User denied transaction'))).catch((e) => e);

    expect(error).toBeInstanceOf(Error);
    expect(error.message).toBe('User denied transaction');
  });

  it('passes on the failure a rejection wraps in its error field', async () => {
    const inner = { code: 4001, message: 'User rejected the request.' };

    await expect(requestAccounts(provider(() => Promise.reject({ error: inner })))).rejects.toBe(inner);
  });

  it('handles a wrapped failure with data like any other', async () => {
    const wrapped = { error: { code: -32603, message: 'Internal error', data: { reason: 'locked' } } };

    await expect(requestAccounts(provider(() => Promise.reject(wrapped)))).rejects.toThrow(
      'Internal error\n{\n  "reason": "locked"\n}',
    );
  });

  it('turns a rejection without any value into an Error', async () => {
    const error = await requestAccounts(provider(() => Promise.reject(undefined))).catch((e) => e);

    expect(error).toBeInstanceOf(Error);
    expect(error.message).toBe('Promise was rejected with a falsy value');
    expect(error).toHaveProperty('reason', undefined);
  });

  it('passes on what a wallet throws right away at once and unchanged, as web3 did', () => {
    const error = new Error('proxy');
    const wallet = provider(() => {
      throw error;
    });

    expect(thrown(() => getAccounts(wallet))).toBe(error);
  });
});

describe('a wallet from before EIP-1193', () => {
  type Answer = (payload: { id: number }) => [unknown, unknown?];

  function legacy(answer: Answer, method: 'sendAsync' | 'send' = 'sendAsync') {
    const send = jest.fn((payload: { id: number }, callback: (e: unknown, r?: unknown) => void) =>
      callback(...answer(payload)),
    );
    return { wallet: { [method]: send } as InjectedProvider, send };
  }

  it('sends a JSON-RPC payload with sendAsync', async () => {
    const { wallet, send } = legacy(({ id }) => [null, { jsonrpc: '2.0', id, result: [LOWER] }]);

    await expect(getAccounts(wallet)).resolves.toEqual([ADDRESS]);
    expect(send).toHaveBeenCalledWith(
      { jsonrpc: '2.0', id: expect.any(Number), method: 'eth_accounts', params: [] },
      expect.any(Function),
    );
  });

  it('sends with send when there is no sendAsync', async () => {
    const { wallet } = legacy(({ id }) => [null, { jsonrpc: '2.0', id, result: '0x1' }], 'send');

    await expect(getChainId(wallet)).resolves.toBe(1);
  });

  it('prefers sendAsync over send when the wallet has both', async () => {
    const { wallet, send: sendAsync } = legacy(({ id }) => [null, { jsonrpc: '2.0', id, result: '0x1' }]);
    const send = jest.fn((_payload: unknown, callback: (e: unknown) => void) => callback(new Error('send used')));

    await expect(getChainId({ ...wallet, send })).resolves.toBe(1);
    expect(sendAsync).toHaveBeenCalledTimes(1);
    expect(send).not.toHaveBeenCalled();
  });

  it('fails on the answer to another request', async () => {
    const { wallet } = legacy(({ id }) => [null, { jsonrpc: '2.0', id: id + 1, result: [] }]);

    await expect(getAccounts(wallet)).rejects.toThrow(/^Wrong response id \d+ \(expected: \d+\) in \{"jsonrpc"/);
  });

  it('passes on the failure of the call', async () => {
    const error = new Error('closed');
    const { wallet } = legacy(() => [error]);

    await expect(getAccounts(wallet)).rejects.toBe(error);
  });

  it('turns an error answer into an Error with its data', async () => {
    const { wallet } = legacy(({ id }) => [null, { jsonrpc: '2.0', id, error: { message: 'denied', data: 'x' } }]);

    const error = await getAccounts(wallet).catch((e) => e);
    expect(error.message).toBe('Returned error: denied');
    expect(error.data).toBe('x');
  });

  it('describes an error answer without a message by the answer', async () => {
    const { wallet } = legacy(({ id }) => [null, { jsonrpc: '2.0', id, error: { code: 1 } }]);

    const error = await getAccounts(wallet).catch((e) => e);
    expect(error.message).toMatch(/^Returned error: \{"jsonrpc":"2.0","id":\d+,"error":\{"code":1\}\}$/);
    expect(error.data).toBeNull();
  });

  it.each([
    ['no answer', () => undefined],
    ['no JSON-RPC version', ({ id }: { id: number }) => ({ id, result: [] })],
    ['no id', () => ({ jsonrpc: '2.0', result: [] })],
    ['no result', ({ id }: { id: number }) => ({ jsonrpc: '2.0', id })],
  ])('fails on an answer with %s', async (_case, response) => {
    const { wallet } = legacy((payload) => [null, response(payload)]);

    await expect(getAccounts(wallet)).rejects.toThrow('Invalid JSON RPC response: ');
  });

  it('fails on a wallet without any way to send', async () => {
    await expect(getAccounts({})).rejects.toThrow('Provider does not have a request or send method to use.');
  });
});

describe('tokens', () => {
  const callFields = { from: undefined, gasPrice: undefined, gas: undefined };

  it('reads the symbol with a call to the lower-case token address', async () => {
    const symbol = `0x${word(32n)}${word(3n)}${Buffer.from('DFX').toString('hex').padEnd(64, '0')}`;
    const wallet = answering({ eth_call: symbol });

    await expect(callToken(wallet, TOKEN, 'symbol')).resolves.toBe('DFX');
    expect(wallet.request).toHaveBeenCalledWith({
      method: 'eth_call',
      params: [{ data: '0x95d89b41', ...callFields, to: TOKEN.toLowerCase() }, 'latest'],
    });
    expect(Object.keys(wallet.request.mock.calls[0][0].params[0])).toEqual(['data', 'from', 'gasPrice', 'gas', 'to']);
  });

  it('reads numbers as decimal strings', async () => {
    const wallet = answering({ eth_call: `0x${word(6n)}` });

    await expect(callToken(wallet, TOKEN, 'decimals')).resolves.toBe('6');
    await expect(callToken(wallet, TOKEN, 'balanceOf', [ADDRESS])).resolves.toBe('6');
    expect(wallet.request).toHaveBeenLastCalledWith({
      method: 'eth_call',
      params: [{ data: `0x70a08231${word(BigInt(ADDRESS))}`, ...callFields, to: TOKEN.toLowerCase() }, 'latest'],
    });
  });

  it.each([null, undefined, ''])('passes on the empty answer %p as it came', async (answer) => {
    await expect(callToken(answering({ eth_call: answer }), TOKEN, 'decimals')).resolves.toBe(answer);
  });

  it('adds the prefix to an owner without 0x', async () => {
    const wallet = answering({ eth_call: `0x${word(6n)}` });

    await expect(callToken(wallet, TOKEN, 'balanceOf', [ADDRESS.slice(2)])).resolves.toBe('6');
    expect(wallet.request.mock.calls[0][0].params[0].data).toBe(`0x70a08231${word(BigInt(ADDRESS))}`);
  });

  it('refuses an owner with a wrong checksum with the text of ethers', async () => {
    const wallet = answering({});
    const bad = `${ADDRESS.slice(0, -1)}e`;

    await expect(callToken(wallet, TOKEN, 'balanceOf', [bad])).rejects.toThrow(
      `bad address checksum (argument="address", value="${bad}", code=INVALID_ARGUMENT, version=address/5.8.0) (argument="_owner", value="${bad}", code=INVALID_ARGUMENT, version=abi/5.8.0)`,
    );
    expect(wallet.request).not.toHaveBeenCalled();
  });

  it('fails on an answer without data', async () => {
    await expect(callToken(answering({ eth_call: '0x' }), TOKEN, 'decimals')).rejects.toThrow(
      "Returned values aren't valid, did it run Out of Gas?",
    );
  });

  it('needs the token address', async () => {
    const wallet = answering({});

    await expect(callToken(wallet, undefined, 'decimals')).rejects.toThrow(
      "This contract object doesn't have address set yet, please set an address first.",
    );
    expect(() => tokenAddress('')).toThrow("This contract object doesn't have address set yet");
    expect(tokenAddress(TOKEN)).toBe(TOKEN.toLowerCase());
    expect(wallet.request).not.toHaveBeenCalled();
  });

  it('encodes a transfer', () => {
    const data = `0xa9059cbb${word(BigInt(ADDRESS))}${word(1500000n)}`;

    expect(encodeTransfer(ADDRESS, '1500000')).toBe(data);
    expect(encodeTransfer(ADDRESS.slice(2), '1500000')).toBe(data);
    expect(encodeTransfer(`0x${ADDRESS.slice(2).toUpperCase()}`, '0x16e360')).toBe(data);
  });

  it('encodes a recipient in lower or upper case whose checksum has both', () => {
    const data = `0xa9059cbb${word(BigInt(TOKEN))}${word(1n)}`;

    expect(encodeTransfer(TOKEN.toLowerCase(), '1')).toBe(data);
    expect(encodeTransfer(`0x${TOKEN.slice(2).toUpperCase()}`, '1')).toBe(data);
  });

  it('encodes amounts longer than 32 characters unchanged by the padding', () => {
    const transfer = (amount: bigint) => `0xa9059cbb${word(BigInt(ADDRESS))}${word(amount)}`;

    expect(encodeTransfer(ADDRESS, `1${'0'.repeat(40)}`)).toBe(transfer(10n ** 40n));
    expect(encodeTransfer(ADDRESS, `0X${'a'.repeat(40)}`)).toBe(transfer(BigInt(`0x${'a'.repeat(40)}`)));
    expect(encodeTransfer(ADDRESS, (2n ** 256n - 1n).toString())).toBe(transfer(2n ** 256n - 1n));
  });

  it.each([
    [
      'a recipient with a wrong checksum',
      `${ADDRESS.slice(0, -1)}e`,
      '1',
      `bad address checksum (argument="address", value="${ADDRESS.slice(0, -1)}e", code=INVALID_ARGUMENT, version=address/5.8.0) (argument="_to", value="${ADDRESS.slice(0, -1)}e", code=INVALID_ARGUMENT, version=abi/5.8.0)`,
    ],
    [
      'a recipient without 0x with a wrong checksum',
      `${ADDRESS.slice(2, -1)}e`,
      '1',
      `bad address checksum (argument="address", value="${ADDRESS.slice(0, -1)}e", code=INVALID_ARGUMENT, version=address/5.8.0) (argument="_to", value="${ADDRESS.slice(2, -1)}e", code=INVALID_ARGUMENT, version=abi/5.8.0)`,
    ],
    [
      'a recipient that is no address',
      'abc',
      '1',
      'invalid address (argument="address", value="abc", code=INVALID_ARGUMENT, version=address/5.8.0) (argument="_to", value="abc", code=INVALID_ARGUMENT, version=abi/5.8.0)',
    ],
    [
      'an amount with decimals',
      ADDRESS,
      '1123456.7',
      'invalid BigNumber string (argument="value", value="1123456.7", code=INVALID_ARGUMENT, version=bignumber/5.8.0)',
    ],
    [
      'an amount of 32 characters with decimals, quoted without padding',
      ADDRESS,
      `1.${'2'.repeat(30)}`,
      `invalid BigNumber string (argument="value", value="1.${'2'.repeat(30)}", code=INVALID_ARGUMENT, version=bignumber/5.8.0)`,
    ],
    [
      'an amount of 33 characters with decimals, quoted with web3 padding',
      ADDRESS,
      `1.${'2'.repeat(31)}`,
      `invalid BigNumber string (argument="value", value="${'0'.repeat(223)}1.${'2'.repeat(31)}", code=INVALID_ARGUMENT, version=bignumber/5.8.0)`,
    ],
    [
      'a negative amount',
      ADDRESS,
      '-1',
      'value out-of-bounds (argument="_value", value="-1", code=INVALID_ARGUMENT, version=abi/5.8.0)',
    ],
    [
      'an amount beyond 256 bits, quoted with web3 padding',
      ADDRESS,
      (2n ** 256n).toString(),
      `value out-of-bounds (argument="_value", value="${'0'.repeat(178)}${2n ** 256n}", code=INVALID_ARGUMENT, version=abi/5.8.0)`,
    ],
    [
      'a long amount in exponent notation, quoted with web3 padding',
      ADDRESS,
      '1.2345678901234567890123456789012345e+40',
      `invalid BigNumber string (argument="value", value="${'0'.repeat(216)}1.2345678901234567890123456789012345e+40", code=INVALID_ARGUMENT, version=bignumber/5.8.0)`,
    ],
    [
      'a long negative hex amount, quoted with web3 padding',
      ADDRESS,
      `-0x${'1'.repeat(40)}`,
      `value out-of-bounds (argument="_value", value="-0x${'0'.repeat(216)}${'1'.repeat(40)}", code=INVALID_ARGUMENT, version=abi/5.8.0)`,
    ],
  ])('refuses %s with the text of ethers', (_case, to, amount, message) => {
    let error: any;
    try {
      encodeTransfer(to, amount);
    } catch (e) {
      error = e;
    }
    expect(error.message).toBe(message);
    expect(error.code).toBe('INVALID_ARGUMENT');
  });
});

describe('numbers', () => {
  it('converts integers, hex and negative values', () => {
    expect(toBigInt('42')).toBe(42n);
    expect(toBigInt(' 0x2A ')).toBe(42n);
    expect(toBigInt('-0x2a')).toBe(-42n);
    expect(toBigInt(7)).toBe(7n);
  });

  it('reads like web3: empty and 0x are 0, hex digits without 0x are hex', () => {
    expect(toBigInt('0x')).toBe(0n);
    expect(toBigInt('')).toBe(0n);
    expect(toBigInt('-0x')).toBe(-0n);
    expect(toBigInt('abc')).toBe(2748n);
    expect(toBigInt('1a')).toBe(26n);
    expect(toBigInt('-12')).toBe(-12n);
    expect(toBigInt('-0x12')).toBe(-18n);
  });

  it.each([
    ['1.5', '"1.5"'],
    ['-0x-5', '"-0x-5"'],
    ['1e+21', '"1e+21"'],
    ['0x1g', '"0x1g"'],
    [1.5, '1.5'],
  ])('refuses %s with the text of web3', (value, json) => {
    expect(() => toBigInt(value)).toThrow(
      `Error: [number-to-bn] while converting number ${json} to BN.js instance, error: invalid number value. Value must be an integer, hex string, BN or BigNumber instance. Note, decimals are not supported. Given value: "${value}"`,
    );
  });

  it('converts ether to wei exactly', () => {
    expect(toWei('0.123456789123456789')).toBe('123456789123456789');
    expect(toWei('2')).toBe('2000000000000000000');
  });

  it('refuses ether with more than 18 decimals or in exponent notation', () => {
    expect(() => toWei('0.1234567890123456789')).toThrow(
      '[ethjs-unit] while converting number 0.1234567890123456789 to wei, too many decimal places',
    );
    expect(() => toWei('1e-8')).toThrow(
      "while converting number to string, invalid number value '1e-8', should be a number matching (^-?[0-9.]+).",
    );
  });

  it('checksums an address', () => {
    expect(toChecksumAddress(LOWER.slice(2))).toBe(ADDRESS);
  });
});

describe('sendTransaction', () => {
  const coin = { from: ADDRESS, to: TOKEN, value: '1000', maxPriorityFeePerGas: null, maxFeePerGas: null, gasPrice: 5 };

  it('hands the transaction over with lower-case addresses and hex numbers, and returns the hash once mined', async () => {
    const wallet = answering({ eth_sendTransaction: HASH, eth_getTransactionReceipt: minedReceipt() });

    await expect(sendTransaction(wallet, coin)).resolves.toBe(HASH);
    expect(wallet.request.mock.calls.map(([args]) => args)).toEqual([
      {
        method: 'eth_sendTransaction',
        params: [
          {
            from: LOWER,
            to: TOKEN.toLowerCase(),
            value: '0x3e8',
            maxPriorityFeePerGas: null,
            maxFeePerGas: null,
            gasPrice: '0x5',
          },
        ],
      },
      { method: 'eth_getTransactionReceipt', params: [HASH] },
    ]);
  });

  it('keeps the order and the empty fields of the transaction', async () => {
    const wallet = answering({ eth_sendTransaction: HASH, eth_getTransactionReceipt: minedReceipt() });

    await sendTransaction(wallet, { from: ADDRESS, gasPrice: undefined, data: '0x', gas: undefined, to: undefined });
    const sent = wallet.request.mock.calls[0][0].params[0];
    expect(Object.keys(sent)).toEqual(['from', 'gasPrice', 'data', 'gas', 'to']);
    expect(sent).toEqual({ from: LOWER, data: '0x' });
  });

  it.each([
    ['a value that is no number', { value: 'abc' }, 'Given input "abc" is not a number.'],
    ['a negative value', { value: '-16' }, null],
    ['a negative hex value', { value: '-0x10' }, null],
  ])('converts %s like web3', async (_case, fields, message) => {
    const wallet = answering({ eth_sendTransaction: HASH, eth_getTransactionReceipt: minedReceipt() });

    const sending = sendTransaction(wallet, { ...coin, ...fields });
    if (message) {
      await expect(sending).rejects.toThrow(message);
    } else {
      await sending;
      expect(wallet.request.mock.calls[0][0].params[0].value).toBe('-0x10');
    }
  });

  it('converts the fee fields to hex', async () => {
    const wallet = answering({ eth_sendTransaction: HASH, eth_getTransactionReceipt: minedReceipt() });

    await sendTransaction(wallet, { ...coin, maxPriorityFeePerGas: 2, maxFeePerGas: '100' });
    expect(wallet.request.mock.calls[0][0].params[0]).toMatchObject({
      maxPriorityFeePerGas: '0x2',
      maxFeePerGas: '0x64',
    });
  });

  it('keeps polling while the receipt has no block yet', async () => {
    const wait = skipWaits();
    const pending = minedReceipt({ blockHash: null, status: null });
    const receipts = [pending, pending, minedReceipt()];
    const wallet = answering({ eth_sendTransaction: HASH, eth_getTransactionReceipt: () => receipts.shift() });

    await expect(sendTransaction(wallet, coin)).resolves.toBe(HASH);
    expect(wallet.request).toHaveBeenCalledTimes(4);
    expect(wait).toHaveBeenCalledTimes(2);
  });

  it('adds no gas price to a receipt without one', async () => {
    const receipt = minedReceipt({ status: '0x0' });
    delete (receipt as Record<string, unknown>).effectiveGasPrice;
    const wallet = answering({ eth_sendTransaction: HASH, eth_getTransactionReceipt: receipt });

    const error = await sendTransaction(wallet, coin).catch((e) => e);
    expect(Object.keys(error.receipt)).not.toContain('effectiveGasPrice');
  });

  it('polls every second until the transaction is mined, after a failed first look', async () => {
    const wait = skipWaits();
    const receipts = [Promise.reject(new Error('not yet')), Promise.resolve(null), Promise.resolve(minedReceipt())];
    receipts[0].catch(() => undefined);
    const wallet = answering({ eth_sendTransaction: HASH, eth_getTransactionReceipt: () => receipts.shift() });

    await expect(sendTransaction(wallet, coin)).resolves.toBe(HASH);
    expect(wallet.request).toHaveBeenCalledTimes(4);
    expect(wait).toHaveBeenCalledTimes(2);
    expect(wait).toHaveBeenCalledWith(expect.any(Function), 1000);
  });

  it('gives up after 750 polls', async () => {
    const wait = skipWaits();
    const wallet = answering({ eth_sendTransaction: HASH, eth_getTransactionReceipt: null });

    const error = await sendTransaction(wallet, coin).catch((e) => e);
    expect(error.message).toBe(
      'Transaction was not mined within 750 seconds, please make sure your transaction was properly sent. Be aware that it might still be mined!',
    );
    expect(Object.keys(error)).toContain('receipt');
    expect(error.receipt).toBeUndefined();
    expect(wait).toHaveBeenCalledTimes(RECEIPT_POLL_LIMIT + 1);
  });

  it.each([
    ['with data', { code: -32000, message: 'failed', data: { a: 1 } }, '\n{}'],
    ['without data', { code: -32000, message: 'failed' }, '\n{\n  "code": -32000,\n  "message": "failed"\n}'],
  ])('fails when a poll fails %s', async (_case, failure, details) => {
    skipWaits();
    let looks = 0;
    const wallet = answering({
      eth_sendTransaction: HASH,
      eth_getTransactionReceipt: () => (looks++ ? Promise.reject(failure) : Promise.resolve(null)),
    });

    await expect(sendTransaction(wallet, coin)).rejects.toThrow(`Failed to check for transaction receipt:${details}`);
  });

  it('fails on a receipt that is no object', async () => {
    skipWaits();
    let looks = 0;
    const wallet = answering({
      eth_sendTransaction: HASH,
      eth_getTransactionReceipt: () => Promise.resolve(looks++ ? 'mined' : null),
    });

    await expect(sendTransaction(wallet, coin)).rejects.toThrow('Failed to check for transaction receipt:\n{}');
  });

  // web3 left the transaction pending forever or failed it, depending on the wallet; here it is a failed look
  it('takes a first look at the receipt that throws right away as a failed look', async () => {
    const wait = skipWaits();
    let looks = 0;
    const wallet = provider((method) => {
      if (method === 'eth_sendTransaction') return Promise.resolve(HASH);
      if (!looks++) throw 'busy';
      return Promise.resolve(minedReceipt());
    });

    await expect(sendTransaction(wallet, coin)).resolves.toBe(HASH);
    expect(wait).toHaveBeenCalledTimes(1);
  });

  it('fails with the value a poll for the receipt throws right away', async () => {
    skipWaits();
    let looks = 0;
    const wallet = provider((method) => {
      if (method === 'eth_sendTransaction') return Promise.resolve(HASH);
      if (!looks++) return Promise.resolve(null);
      throw 'busy';
    });

    await expect(sendTransaction(wallet, coin)).rejects.toThrow('Failed to check for transaction receipt:\nbusy');
  });

  it('fails on a reverted transaction with the formatted receipt', async () => {
    const receipt = minedReceipt({ status: '0x0', contractAddress: LOWER });
    const wallet = answering({ eth_sendTransaction: HASH, eth_getTransactionReceipt: receipt });

    const error = await sendTransaction(wallet, coin).catch((e) => e);
    const formatted = {
      ...receipt,
      transactionIndex: 0,
      blockNumber: 1,
      cumulativeGasUsed: 21000,
      gasUsed: 21000,
      effectiveGasPrice: 1000000000,
      contractAddress: ADDRESS,
      status: false,
    };
    expect(error.message).toBe(`Transaction has been reverted by the EVM:\n${JSON.stringify(formatted, null, 2)}`);
    expect(error.receipt).toEqual(formatted);
  });

  it('fails as out of gas on a receipt without a status value', async () => {
    const receipt = minedReceipt({
      status: null,
      blockNumber: null,
      transactionIndex: null,
      effectiveGasPrice: undefined,
      gasUsed: undefined,
    });
    const wallet = answering({ eth_sendTransaction: HASH, eth_getTransactionReceipt: receipt });

    const error = await sendTransaction(wallet, coin).catch((e) => e);
    expect(error.message).toMatch(/^Transaction ran out of gas. Please provide more gas:\n/);
    expect(error.receipt).toMatchObject({
      blockNumber: null,
      transactionIndex: null,
      status: null,
      cumulativeGasUsed: 21000,
    });
  });

  it('gives the receipt of a reverted token transaction its events instead of its logs', async () => {
    skipWaits();
    let looks = 0;
    const receipt = minedReceipt({ status: '0x0' });
    const wallet = answering({
      eth_sendTransaction: HASH,
      eth_getTransactionReceipt: () => Promise.resolve(looks++ ? receipt : null),
    });

    const error = await sendTransaction(wallet, coin, true).catch((e) => e);
    const formatted: Record<string, unknown> = {
      ...receipt,
      transactionIndex: 0,
      blockNumber: 1,
      cumulativeGasUsed: 21000,
      gasUsed: 21000,
      effectiveGasPrice: 1000000000,
      status: false,
    };
    delete formatted.logs;
    formatted.events = {};
    expect(error.message).toBe(`Transaction has been reverted by the EVM:\n${JSON.stringify(formatted, null, 2)}`);
    expect(Object.keys(error.receipt)).toEqual(Object.keys(formatted));
  });

  it.each([
    ['logs', { logs: [{ address: TOKEN }] }],
    ['no logs at all', { logs: undefined }],
  ])('leaves a token receipt with %s as it came', async (_case, fields) => {
    const receipt = minedReceipt({ status: '0x0', ...fields });
    const wallet = answering({ eth_sendTransaction: HASH, eth_getTransactionReceipt: receipt });

    const error = await sendTransaction(wallet, coin, true).catch((e) => e);
    expect(error.receipt).not.toHaveProperty('events');
    expect(error.receipt.logs).toEqual(fields.logs);
  });

  it('accepts a receipt without a status', async () => {
    const wallet = answering({
      eth_sendTransaction: HASH,
      eth_getTransactionReceipt: minedReceipt({ status: undefined }),
    });

    await expect(sendTransaction(wallet, coin)).resolves.toBe(HASH);
  });

  it('passes on the rejection of the transaction', async () => {
    const rejection = { code: 4001, message: 'User rejected the request.', data: { cause: 'rejectAllApprovals' } };
    const wallet = provider(() => Promise.reject(rejection));

    await expect(sendTransaction(wallet, coin)).rejects.toMatchObject({ code: 4001, message: rejection.message });
  });
});

// Edge cases whose expected values were taken from web3 1.10.4 (with its browser bundle for the rejection).
describe('edge cases as web3 1.10.4 handled them', () => {
  const MIXED = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed';
  const ZEROS_AB = `0xAb${'0'.repeat(38)}`;
  const ZEROS_BA = `0xaB${'0'.repeat(38)}`;

  it('encodes a recipient with a valid mixed-case checksum', () => {
    expect(encodeTransfer(MIXED, '5')).toBe(
      '0xa9059cbb0000000000000000000000005aaeb6053f3e94c9b9a09f33669435e7ef1beaed0000000000000000000000000000000000000000000000000000000000000005',
    );
    expect(encodeTransfer(MIXED.slice(2), '1')).toBe(
      '0xa9059cbb0000000000000000000000005aaeb6053f3e94c9b9a09f33669435e7ef1beaed0000000000000000000000000000000000000000000000000000000000000001',
    );
  });

  it('reads the balance of an owner with a valid mixed-case checksum', async () => {
    const wallet = answering({ eth_call: `0x${word(6n)}` });

    await expect(callToken(wallet, TOKEN, 'balanceOf', [MIXED])).resolves.toBe('6');
    expect(wallet.request.mock.calls[0][0].params[0].data).toBe(
      '0x70a082310000000000000000000000005aaeb6053f3e94c9b9a09f33669435e7ef1beaed',
    );
  });

  it('reads a hex balance as hex', async () => {
    await expect(getBalance(answering({ eth_getBalance: '0x10' }), ADDRESS)).resolves.toBe('16');
  });

  it.each([
    ['a valid mixed-case checksum', MIXED, '0x5aaeb6053f3e94c9b9a09f33669435e7ef1beaed'],
    ['a valid mixed-case checksum without prefix', MIXED.slice(2), '0x5aaeb6053f3e94c9b9a09f33669435e7ef1beaed'],
    ['all lower case without prefix', '52908400098527886e0f7030069857d2e4169ee7', LOWER],
    ['all upper case without prefix', '52908400098527886E0F7030069857D2E4169EE7', LOWER],
    ['all upper case with 0X', '0X52908400098527886E0F7030069857D2E4169EE7', LOWER],
    ['all lower case with 0X', '0X52908400098527886e0f7030069857d2e4169ee7', LOWER],
  ])('asks for the balance of an address %s in lower case with 0x', async (_case, address, sent) => {
    const wallet = answering({ eth_getBalance: '0x10' });

    await expect(getBalance(wallet, address)).resolves.toBe('16');
    expect(wallet.request).toHaveBeenCalledWith({ method: 'eth_getBalance', params: [sent, 'latest'] });
  });

  it.each([
    [
      'a text that ends in an address',
      'pay to 0xabababababababababababababababababababab',
      '0x70617920746f20307861626162616261626162616261626162616261626162616261626162616261626162616261626162',
    ],
    [
      'a text that ends in a checksum address',
      'pay to 0x52908400098527886E0F7030069857D2E4169EE7',
      '0x70617920746f20307835323930383430303039383532373838364530463730333030363938353744324534313639454537',
    ],
    ['a text that starts with hex', '0x12 hello', '0x307831322068656c6c6f'],
    ['a text with runs of \\u0000 around and inside', '\u0000\u0000a\u0000b\u0000\u0000', '0x610062'],
    ['a text with \\u0000 inside', 'a\u0000b', '0x610062'],
    ['a text with a run of \\u0000 in front', '\u0000\u0000a\u0000b', '0x610062'],
  ])('signs %s as the hex of its UTF-8 bytes', async (_case, text, data) => {
    const wallet = answering({ personal_sign: '0xsignature' });

    await personalSign(wallet, text, ADDRESS);
    expect(wallet.request).toHaveBeenCalledWith({ method: 'personal_sign', params: [data, LOWER, ''] });
  });

  it('encodes a transfer of 0', () => {
    expect(encodeTransfer(ADDRESS, '0')).toBe(
      '0xa9059cbb00000000000000000000000052908400098527886e0f7030069857d2e4169ee70000000000000000000000000000000000000000000000000000000000000000',
    );
  });

  it.each([
    ['0 as text and number', { value: '0', gasPrice: 0 }],
    ['0 as number and text', { value: 0, gasPrice: '0' }],
    ['0 as hex', { value: '0x0', gasPrice: '0x00' }],
    ['negative 0', { value: '-0', gasPrice: '-0x0' }],
  ])('hands over a value and gas price of %s as 0x0', async (_case, fields) => {
    const wallet = answering({ eth_sendTransaction: HASH, eth_getTransactionReceipt: minedReceipt() });

    await sendTransaction(wallet, { from: ADDRESS, to: TOKEN, ...fields });
    expect(wallet.request.mock.calls[0][0]).toEqual({
      method: 'eth_sendTransaction',
      params: [{ from: LOWER, to: TOKEN.toLowerCase(), value: '0x0', gasPrice: '0x0' }],
    });
  });

  it.each([
    ['a leading space', ` ${ADDRESS}`],
    ['a trailing space', `${ADDRESS} `],
    ['extra characters at the end', `${ADDRESS}00`],
    ['extra characters in front', `x${ADDRESS}`],
  ])('refuses to checksum an address with %s', (_case, address) => {
    expect(() => toChecksumAddress(address)).toThrow(`Given address "${address}" is not a valid Ethereum address.`);
  });

  it.each([
    ['a leading space', ` ${ADDRESS}`],
    ['extra characters at the end', `${ADDRESS}00`],
    ['extra characters in front', `x${ADDRESS}`],
    ['two extra digits in front', `00${ADDRESS.slice(2)}`],
    ['a wrong checksum with adjacent upper and lower case', ZEROS_AB],
    ['a wrong checksum with adjacent lower and upper case', ZEROS_BA],
  ])('refuses the balance of an address with %s', async (_case, address) => {
    const wallet = answering({});

    await expect(getBalance(wallet, address)).rejects.toThrow(
      `Provided address ${address} is invalid, the capitalization checksum test failed, or it's an indirect IBAN address which can't be converted.`,
    );
    expect(wallet.request).not.toHaveBeenCalled();
  });

  it.each([
    [
      'a leading space',
      ` ${ADDRESS}`,
      'invalid address (argument="address", value=" 0x52908400098527886E0F7030069857D2E4169EE7", code=INVALID_ARGUMENT, version=address/5.8.0) (argument="_to", value=" 0x52908400098527886E0F7030069857D2E4169EE7", code=INVALID_ARGUMENT, version=abi/5.8.0)',
    ],
    [
      'extra characters at the end',
      `${ADDRESS}00`,
      'invalid address (argument="address", value="0x52908400098527886E0F7030069857D2E4169EE700", code=INVALID_ARGUMENT, version=address/5.8.0) (argument="_to", value="0x52908400098527886E0F7030069857D2E4169EE700", code=INVALID_ARGUMENT, version=abi/5.8.0)',
    ],
    [
      'extra characters in front',
      `x${ADDRESS}`,
      'invalid address (argument="address", value="x0x52908400098527886E0F7030069857D2E4169EE7", code=INVALID_ARGUMENT, version=address/5.8.0) (argument="_to", value="x0x52908400098527886E0F7030069857D2E4169EE7", code=INVALID_ARGUMENT, version=abi/5.8.0)',
    ],
    [
      'a wrong checksum with adjacent upper and lower case',
      ZEROS_AB,
      'bad address checksum (argument="address", value="0xAb00000000000000000000000000000000000000", code=INVALID_ARGUMENT, version=address/5.8.0) (argument="_to", value="0xAb00000000000000000000000000000000000000", code=INVALID_ARGUMENT, version=abi/5.8.0)',
    ],
    [
      'a wrong checksum with adjacent lower and upper case',
      ZEROS_BA,
      'bad address checksum (argument="address", value="0xaB00000000000000000000000000000000000000", code=INVALID_ARGUMENT, version=address/5.8.0) (argument="_to", value="0xaB00000000000000000000000000000000000000", code=INVALID_ARGUMENT, version=abi/5.8.0)',
    ],
    [
      'a wrong checksum with upper and lower case far apart',
      `0xA${'0'.repeat(38)}b`,
      'bad address checksum (argument="address", value="0xA00000000000000000000000000000000000000b", code=INVALID_ARGUMENT, version=address/5.8.0) (argument="_to", value="0xA00000000000000000000000000000000000000b", code=INVALID_ARGUMENT, version=abi/5.8.0)',
    ],
  ])('refuses a recipient with %s with the text of ethers', (_case, to, message) => {
    const error = thrown(() => encodeTransfer(to, '1'));

    expect(error.message).toBe(message);
    expect(error.code).toBe('INVALID_ARGUMENT');
  });

  it('refuses an owner with a wrong checksum with adjacent upper and lower case', async () => {
    const wallet = answering({});

    await expect(callToken(wallet, TOKEN, 'balanceOf', [ZEROS_AB])).rejects.toThrow(
      'bad address checksum (argument="address", value="0xAb00000000000000000000000000000000000000", code=INVALID_ARGUMENT, version=address/5.8.0) (argument="_owner", value="0xAb00000000000000000000000000000000000000", code=INVALID_ARGUMENT, version=abi/5.8.0)',
    );
    expect(wallet.request).not.toHaveBeenCalled();
  });

  it.each([
    ['0x12zz', '0x12zz'],
    ['zz0x12', 'zz0x12'],
    [`10x${'1'.repeat(36)}`, `${'0'.repeat(217)}10x${'1'.repeat(36)}`],
    [`-10x${'1'.repeat(35)}`, `-${'0'.repeat(218)}10x${'1'.repeat(35)}`],
    [`0x${'1'.repeat(10)}0x${'1'.repeat(24)}`, `0x${'0'.repeat(220)}${'1'.repeat(10)}0x${'1'.repeat(24)}`],
    [`-0x${'1'.repeat(10)}0x${'1'.repeat(23)}`, `-0x${'0'.repeat(221)}${'1'.repeat(10)}0x${'1'.repeat(23)}`],
  ])('refuses the amount %s with the text of ethers', (amount, value) => {
    const error = thrown(() => encodeTransfer(ADDRESS, amount));

    expect(error.message).toBe(
      `invalid BigNumber string (argument="value", value="${value}", code=INVALID_ARGUMENT, version=bignumber/5.8.0)`,
    );
    expect(error.code).toBe('INVALID_ARGUMENT');
  });

  it.each(['10x5', '-10x5', '1-0x5', '0x0x5', '-0x0x5'])('refuses the number %s with the text of web3', (value) => {
    expect(() => toBigInt(value)).toThrow(
      `Error: [number-to-bn] while converting number "${value}" to BN.js instance, error: invalid number value. Value must be an integer, hex string, BN or BigNumber instance. Note, decimals are not supported. Given value: "${value}"`,
    );
  });

  it('reads numbers with an upper-case prefix, a sign after 0x, a double sign and a leading space', () => {
    expect(toBigInt('0X10')).toBe(16n);
    expect(toBigInt('0x10')).toBe(16n);
    expect(toBigInt('0x-5')).toBe(-5n);
    expect(toBigInt('--5')).toBe(5n);
    expect(toBigInt(' 5')).toBe(5n);
    expect(toBigInt('-0')).toBe(0n);
  });

  it('asks for the chain id with an empty parameter list', async () => {
    const wallet = answering({ eth_chainId: '0x89' });

    await expect(getChainId(wallet)).resolves.toBe(137);
    expect(wallet.request).toHaveBeenCalledWith({ method: 'eth_chainId', params: [] });
  });

  it.each([
    ['all upper case', '5AAEB6053F3E94C9B9A09F33669435E7EF1BEAED'],
    ['all lower case', '5aaeb6053f3e94c9b9a09f33669435e7ef1beaed'],
  ])('accepts an address without prefix in %s whose checksum has both cases', async (_case, address) => {
    const wallet = answering({ eth_getBalance: '0x10' });

    await expect(getBalance(wallet, address)).resolves.toBe('16');
    expect(wallet.request).toHaveBeenCalledWith({
      method: 'eth_getBalance',
      params: ['0x5aaeb6053f3e94c9b9a09f33669435e7ef1beaed', 'latest'],
    });
  });

  it.each([
    ['object data', { reason: 'x' }],
    ['text data', 'busy'],
  ])('passes on a rejection with a function that carries %s as it is', async (_case, data) => {
    const rejection = Object.assign(() => undefined, { message: 'fn failed', data });

    await expect(requestAccounts(provider(() => Promise.reject(rejection)))).rejects.toBe(rejection);
    await expect(requestAccounts(provider(() => Promise.reject({ error: rejection })))).rejects.toBe(rejection);
  });

  it.each([
    ['an empty gas used', { gasUsed: undefined }, { gasUsed: undefined }],
    ['a gas used that is an empty text', { gasUsed: '' }, { gasUsed: '' }],
    ['a cumulative gas used of 0', { cumulativeGasUsed: 0 }, { cumulativeGasUsed: 0 }],
    [
      'an empty block number and index',
      { blockNumber: undefined, transactionIndex: undefined },
      { blockNumber: undefined, transactionIndex: undefined },
    ],
    [
      'a block number and index that are empty texts',
      { blockNumber: '', transactionIndex: '' },
      { blockNumber: '', transactionIndex: '' },
    ],
  ])('keeps %s of a receipt as it came', async (_case, fields, kept) => {
    const receipt = minedReceipt({ status: '0x0', ...fields });
    const wallet = answering({ eth_sendTransaction: HASH, eth_getTransactionReceipt: receipt });

    const error = await sendTransaction(wallet, { from: ADDRESS, to: TOKEN, value: '1' }).catch((e) => e);
    const formatted = {
      ...receipt,
      transactionIndex: 0,
      blockNumber: 1,
      cumulativeGasUsed: 21000,
      gasUsed: 21000,
      effectiveGasPrice: 1000000000,
      status: false,
      ...kept,
    };
    expect(error.message).toBe(`Transaction has been reverted by the EVM:\n${JSON.stringify(formatted, null, 2)}`);
    expect(error.receipt).toStrictEqual(formatted);
  });

  describe('the arguments of a token function', () => {
    const BAD = `${ADDRESS.slice(0, -1)}e`;
    const badChecksum =
      'bad address checksum (argument="address", value="0x52908400098527886E0F7030069857D2E4169EEe", code=INVALID_ARGUMENT, version=address/5.8.0) (argument="_owner", value="0x52908400098527886E0F7030069857D2E4169EEe", code=INVALID_ARGUMENT, version=abi/5.8.0)';

    it.each([
      [
        'balanceOf without an owner',
        TOKEN,
        'balanceOf',
        [],
        'Invalid number of parameters for "balanceOf". Got 0 expected 1!',
      ],
      [
        'balanceOf with two owners',
        TOKEN,
        'balanceOf',
        [ADDRESS, ADDRESS],
        'Invalid number of parameters for "balanceOf". Got 2 expected 1!',
      ],
      [
        'decimals with an argument',
        TOKEN,
        'decimals',
        ['x'],
        'Invalid number of parameters for "decimals". Got 1 expected 0!',
      ],
      [
        'symbol with two arguments',
        TOKEN,
        'symbol',
        ['x', 'y'],
        'Invalid number of parameters for "symbol". Got 2 expected 0!',
      ],
      [
        'no token and no owner',
        undefined,
        'balanceOf',
        [],
        'Invalid number of parameters for "balanceOf". Got 0 expected 1!',
      ],
      ['no token and an owner with a wrong checksum', undefined, 'balanceOf', [BAD], badChecksum],
      ['an empty token and an owner with a wrong checksum', '', 'balanceOf', [BAD], badChecksum],
      [
        'no token and an argument for decimals',
        undefined,
        'decimals',
        ['x'],
        'Invalid number of parameters for "decimals". Got 1 expected 0!',
      ],
      [
        'a token that is no address and no owner',
        'abc',
        'balanceOf',
        [],
        "Provided address abc is invalid, the capitalization checksum test failed, or it's an indirect IBAN address which can't be converted.",
      ],
      [
        'a token that is no address and an owner with a wrong checksum',
        'abc',
        'balanceOf',
        [BAD],
        "Provided address abc is invalid, the capitalization checksum test failed, or it's an indirect IBAN address which can't be converted.",
      ],
      [
        'an owner that is undefined',
        TOKEN,
        'balanceOf',
        [undefined],
        'invalid address (argument="address", value=undefined, code=INVALID_ARGUMENT, version=address/5.8.0) (argument="_owner", value=undefined, code=INVALID_ARGUMENT, version=abi/5.8.0)',
      ],
      [
        'an owner that is null',
        TOKEN,
        'balanceOf',
        [null],
        'invalid address (argument="address", value=null, code=INVALID_ARGUMENT, version=address/5.8.0) (argument="_owner", value=null, code=INVALID_ARGUMENT, version=abi/5.8.0)',
      ],
      [
        'an owner that is a number',
        TOKEN,
        'balanceOf',
        [5],
        'invalid address (argument="address", value=5, code=INVALID_ARGUMENT, version=address/5.8.0) (argument="_owner", value=5, code=INVALID_ARGUMENT, version=abi/5.8.0)',
      ],
      [
        'an owner that is an object reading as an address',
        TOKEN,
        'balanceOf',
        [{ toString: () => ADDRESS }],
        'invalid address (argument="address", value={}, code=INVALID_ARGUMENT, version=address/5.8.0) (argument="_owner", value={}, code=INVALID_ARGUMENT, version=abi/5.8.0)',
      ],
      [
        'an owner that is an object reading as an address without prefix',
        TOKEN,
        'balanceOf',
        [{ toString: () => ADDRESS.slice(2) }],
        'invalid address (argument="address", value={}, code=INVALID_ARGUMENT, version=address/5.8.0) (argument="_owner", value={}, code=INVALID_ARGUMENT, version=abi/5.8.0)',
      ],
    ] as [string, string | undefined, 'symbol' | 'decimals' | 'balanceOf', unknown[], string][])(
      'refuses a call with %s before asking the wallet',
      async (_case, token, functionName, args, message) => {
        const wallet = answering({});

        const error = await callToken(wallet, token, functionName, args).catch((e) => e);
        expect(error).toBeInstanceOf(Error);
        expect(error.message).toBe(message);
        expect(wallet.request).not.toHaveBeenCalled();
      },
    );
  });

  it.each([
    ['null', null],
    ['0', 0],
    ['an empty text', ''],
    ['false', false],
  ])('turns a rejection with %s into an Error that carries it as its reason', async (_case, value) => {
    const error = await requestAccounts(provider(() => Promise.reject(value))).catch((e) => e);

    expect(error).toBeInstanceOf(Error);
    expect(error.message).toBe('Promise was rejected with a falsy value');
    expect(Object.keys(error)).toEqual(['reason']);
    expect(error.reason).toBe(value);
  });

  // web3 called the wallet outside any promise: for every request and every kind of wallet, what the wallet threw came
  // out of the call at once and unchanged, without the formatting of a rejection
  describe('a wallet that throws right away', () => {
    const values: [string, () => unknown][] = [
      ['a text', () => 'busy'],
      ['a failure with data', () => ({ message: 'm', data: { a: 1 } })],
      ['a failure wrapped in its error field', () => ({ error: { message: 'inner', code: 1 } })],
      ['a text wrapped in its error field', () => ({ error: 'inner' })],
      ['undefined', () => undefined],
      ['null', () => null],
      ['an empty text', () => ''],
      ['0', () => 0],
      ['false', () => false],
      ['a user rejection', () => ({ code: 4001, message: 'User rejected' })],
      ['an Error', () => new Error('boom')],
    ];
    const calls: [string, (wallet: InjectedProvider) => unknown][] = [
      ['getAccounts', (wallet) => getAccounts(wallet)],
      ['requestAccounts', (wallet) => requestAccounts(wallet)],
      ['getChainId', (wallet) => getChainId(wallet)],
      ['getBalance', (wallet) => getBalance(wallet, ADDRESS)],
      ['personalSign', (wallet) => personalSign(wallet, 'hi', ADDRESS)],
      ['callToken', (wallet) => callToken(wallet, TOKEN, 'decimals')],
      ['sendTransaction', (wallet) => sendTransaction(wallet, { from: ADDRESS, to: TOKEN, value: '1' })],
      ['submitTransaction', (wallet) => submitTransaction(wallet, { from: LOWER, to: TOKEN })],
    ];
    const cases = ['request', 'sendAsync', 'send'].flatMap((kind) =>
      values.map(([name, value]) => [kind, name, value] as [string, string, () => unknown]),
    );

    it.each(cases)('passes on a %s that throws %s', (kind, _name, value) => {
      for (const [name, call] of calls) {
        const failure = value();
        const wallet = {
          [kind]: jest.fn(() => {
            throw failure;
          }),
        } as InjectedProvider;

        expect([name, thrown(() => call(wallet))]).toEqual([name, failure]);
        expect(thrown(() => call(wallet))).toBe(failure);
      }
    });

    it.each(['sendAsync', 'send'])(
      'fails an awaiting caller with the undefined or null a legacy %s throws',
      async (kind) => {
        for (const failure of [undefined, null]) {
          const wallet = {
            [kind]: () => {
              throw failure;
            },
          } as InjectedProvider;

          await expect((async () => getAccounts(wallet))()).rejects.toBe(failure);
          await expect((async () => submitTransaction(wallet, {}))()).rejects.toBe(failure);
        }
      },
    );
  });
});

describe('submitTransaction', () => {
  // a transaction the API built, with hex quantities
  const transaction = { chainId: '0x1', from: LOWER, to: TOKEN, data: '0xa9059cbb', value: '0x0' };

  it('hands the transaction over unchanged and returns the hash without asking for a receipt', async () => {
    const wallet = answering({ eth_sendTransaction: HASH });

    await expect(submitTransaction(wallet, transaction)).resolves.toBe(HASH);
    expect(wallet.request.mock.calls).toEqual([[{ method: 'eth_sendTransaction', params: [transaction] }]]);
  });

  it('sends through a wallet from before EIP-1193', async () => {
    const send = jest.fn((payload: { id: number }, callback: (e: unknown, r?: unknown) => void) =>
      callback(null, { jsonrpc: '2.0', id: payload.id, result: HASH }),
    );

    await expect(submitTransaction({ sendAsync: send }, transaction)).resolves.toBe(HASH);
    expect(send).toHaveBeenCalledWith(
      { jsonrpc: '2.0', id: expect.any(Number), method: 'eth_sendTransaction', params: [transaction] },
      expect.any(Function),
    );
  });

  it('passes on a wallet error with data as the wallet gave it', async () => {
    const error = { code: -32603, message: 'Internal JSON-RPC error.', data: { message: 'insufficient funds' } };

    const wallet = provider(() => Promise.reject(error));

    await expect(submitTransaction(wallet, transaction)).rejects.toBe(error);
  });

  it('keeps the code of a rejection by the user', async () => {
    const rejection = { code: 4001, message: 'User rejected the request.' };

    const wallet = provider(() => Promise.reject(rejection));

    await expect(submitTransaction(wallet, transaction)).rejects.toMatchObject(rejection);
  });

  it('fails without a wallet', async () => {
    await expect(submitTransaction(undefined, transaction)).rejects.toThrow('Provider not set or invalid');
  });
});

// Expected values measured with web3 1.10.4 from develop's node_modules (utils.hexToNumber, utils.toBN,
// eth.getChainId, eth.sendTransaction and a contract's send, each with a replaced EIP-1193 wallet).
describe('numbers and senders as web3 1.10.4 gave them', () => {
  const numberToBn = (json: string, text: string) =>
    `Error: [number-to-bn] while converting number ${json} to BN.js instance, error: invalid number value. Value must be an integer, hex string, BN or BigNumber instance. Note, decimals are not supported. Given value: "${text}"`;

  it.each([
    ['0x', 0],
    ['-0x', 0],
    ['-0x1', -1],
    ['0X10', 16],
    ['0x1fffffffffffff', 9007199254740991],
    ['-0x1fffffffffffff', -9007199254740991],
    ['0x10000000000000', 4503599627370496],
    [-5, -5],
    [2 ** 53 - 1, 9007199254740991],
  ])('reads the chain id %p as %p', async (value, number) => {
    await expect(getChainId(answering({ eth_chainId: value }))).resolves.toBe(number);
  });

  it('reads every item of a chain id list', async () => {
    await expect(getChainId(answering({ eth_chainId: ['0x1'] }))).resolves.toEqual([1]);
    await expect(getChainId(answering({ eth_chainId: [] }))).resolves.toEqual([]);
  });

  it.each(['0x20000000000000', '-0x20000000000000', '0xffffffffffffffffff', 2 ** 53, -(2 ** 53)])(
    'refuses the chain id %p, which a number cannot hold exactly',
    async (value) => {
      await expect(getChainId(answering({ eth_chainId: value }))).rejects.toThrow(
        'Number can only safely store up to 53 bits',
      );
    },
  );

  it.each([
    [1.5, '1.5', '1.5'],
    [true, 'true', 'true'],
    [1e21, '1e+21', '1e+21'],
    [Infinity, 'null', 'Infinity'],
    [{}, '{}', '[object Object]'],
  ])('refuses the chain id %p with the text of web3', async (value, json, text) => {
    await expect(getChainId(answering({ eth_chainId: value }))).rejects.toThrow(numberToBn(json, text));
  });

  it.each([
    ['an array', ['0x1'], '["0x1"]', '0x1'],
    ['an empty array', [], '[]', ''],
    ['undefined', undefined, 'undefined', 'undefined'],
    ['an object without mul', { toString: () => '12' }, '{}', '12'],
    ['a BigNumber with decimals', new BigNumber(1.5), '"1.5"', '1.5'],
  ])('refuses %s as a number with the text of web3', (_case, value, json, text) => {
    expect(() => toBigInt(value)).toThrow(numberToBn(json, text));
  });

  it('refuses null as a number with the TypeError web3 passed on', () => {
    expect(() => toBigInt(null)).toThrow(
      `TypeError: Cannot read properties of null (reading 'toString') Given value: "null"`,
    );
  });

  it.each([
    ['a BigNumber', new BigNumber(12), 12n],
    ['a negative BigNumber', new BigNumber(-7), -7n],
    ['an object with mul', { mul: () => undefined, toString: () => '12' }, 12n],
  ])('reads %s as a number', (_case, value, number) => {
    expect(toBigInt(value)).toBe(number);
  });

  it('reads a gas used of 0x in a receipt as 0', async () => {
    const receipt = minedReceipt({ status: '0x0', gasUsed: '0x' });
    const wallet = answering({ eth_sendTransaction: HASH, eth_getTransactionReceipt: receipt });

    const error = await sendTransaction(wallet, { from: ADDRESS, to: TOKEN, value: '1' }).catch((e) => e);
    expect(error.message).toMatch(/^Transaction has been reverted by the EVM:\n/);
    expect(error.receipt.gasUsed).toBe(0);
  });

  it.each([
    ['a gas used of 2^53', { gasUsed: '0x20000000000000' }],
    ['a gas used with decimals', { gasUsed: 1.5 }],
    ['a gas used of true', { gasUsed: true }],
  ])('fails to check a receipt with %s', async (_case, fields) => {
    skipWaits();
    const wallet = answering({ eth_sendTransaction: HASH, eth_getTransactionReceipt: minedReceipt(fields) });

    await expect(sendTransaction(wallet, { from: ADDRESS, to: TOKEN, value: '1' })).rejects.toThrow(
      'Failed to check for transaction receipt:\n{}',
    );
  });

  describe('the sender of a coin transaction', () => {
    const NO_SENDER = 'The send transactions "from" field must be defined!';
    const invalid = (address: string) =>
      `Provided address ${address} is invalid, the capitalization checksum test failed, or it's an indirect IBAN address which can't be converted.`;

    it.each([
      ['missing', {}],
      ['empty', { from: '' }],
      ['null', { from: null }],
      ['false', { from: false }],
    ])('must be given: %s is refused before the wallet is asked', async (_case, fields) => {
      const wallet = answering({});

      await expect(sendTransaction(wallet, { ...fields, to: TOKEN, value: '1' })).rejects.toThrow(NO_SENDER);
      expect(wallet.request).not.toHaveBeenCalled();
    });

    it.each([
      ['an invalid recipient', { from: '0x12', to: '0x34', value: '1' }, invalid('0x34')],
      ['an invalid value', { from: '0x12', to: TOKEN, value: 'abc' }, 'Given input "abc" is not a number.'],
      ['an invalid recipient and no sender', { from: '', to: '0x34', value: '1' }, invalid('0x34')],
      ['an invalid value and no sender', { from: '', to: TOKEN, value: 'abc' }, 'Given input "abc" is not a number.'],
      ['a sender that is no address', { from: '0x12', to: TOKEN, value: '1' }, invalid('0x12')],
    ])('is checked after the recipient and the numbers: %s', async (_case, transaction, message) => {
      const wallet = answering({});

      await expect(sendTransaction(wallet, transaction)).rejects.toThrow(message);
      expect(wallet.request).not.toHaveBeenCalled();
    });

    it.each([
      ['the number 0', 0],
      ['the number 5', 5],
      ['an object', { a: 1 }],
    ])('is handed over as it is when it is %s', async (_case, from) => {
      const wallet = answering({ eth_sendTransaction: HASH, eth_getTransactionReceipt: minedReceipt() });

      await expect(sendTransaction(wallet, { from, to: TOKEN, value: '1' })).resolves.toBe(HASH);
      expect(wallet.request.mock.calls[0][0]).toEqual({
        method: 'eth_sendTransaction',
        params: [{ from, to: TOKEN.toLowerCase(), value: '0x1' }],
      });
    });
  });

  describe('the sender of a token transaction', () => {
    const token = { maxPriorityFeePerGas: null, maxFeePerGas: null, gasPrice: undefined, data: '0x', to: TOKEN };

    it.each([
      ['missing', {}],
      ['empty', { from: '' }],
      ['null', { from: null }],
      ['0', { from: 0 }],
    ])('must be given: %s is refused with the text of the contract', async (_case, fields) => {
      const wallet = answering({});

      await expect(sendTransaction(wallet, { ...fields, ...token }, true)).rejects.toThrow(
        'No "from" address specified in neither the given options, nor the default options.',
      );
      expect(wallet.request).not.toHaveBeenCalled();
    });

    it.each([
      ['5', 5],
      ['0x12', '0x12'],
      ['an object', { a: 1 }],
    ])('must be an address: %s is refused with the address text', async (_case, from) => {
      const wallet = answering({});

      await expect(sendTransaction(wallet, { from, ...token }, true)).rejects.toThrow(
        `Provided address ${from} is invalid, the capitalization checksum test failed, or it's an indirect IBAN address which can't be converted.`,
      );
      expect(wallet.request).not.toHaveBeenCalled();
    });
  });
});
