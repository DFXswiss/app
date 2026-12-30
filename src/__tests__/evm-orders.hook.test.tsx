import { renderHook } from '@testing-library/react';

const mockCall = jest.fn();
let mockToken: string | undefined;

jest.mock('@dfx.swiss/react', () => ({
  AssetType: { COIN: 'Coin', TOKEN: 'Token' },
  Blockchain: { ETHEREUM: 'Ethereum', BASE: 'Base' },
  AuthUrl: { auth: 'auth', signMessage: 'auth/signMessage' },
  UserUrl: { get: 'user' },
  BuyUrl: { receive: 'buy/paymentInfos', confirm: (id: number) => `buy/paymentInfos/${id}/confirm` },
  SellUrl: { receive: 'sell/paymentInfos' },
  useApi: () => ({ call: mockCall }),
  useAuthContext: () => ({ getAuthToken: () => mockToken }),
}));

import { EvmLoginError, useEvmTrade } from '../components/home/wallet-trade-kit/evm-orders.hook';

const ADDRESS = '0xAbCd000000000000000000000000000000000001';
const DEPOSIT = '0x1111111111111111111111111111111111111111';

function jwt(claims: Record<string, unknown>): string {
  const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${part({ alg: 'none' })}.${part(claims)}.x`;
}

const SESSION = jwt({ account: 7, address: 'bc1qlogin' });
// The API answers the address in its own spelling.
const EVM_TOKEN = jwt({ account: 7, address: ADDRESS.toLowerCase() });

type Config = { url: string; method: string; token?: unknown; data?: unknown; skipAuthHandling?: boolean };
type Answer = (config: Config) => unknown;
let answers: Record<string, Answer>;

const calls = (url: string): Config[] =>
  mockCall.mock.calls.map(([config]) => config as Config).filter((config) => config.url === url);

const signLogin = jest.fn();
const evm = (overrides: Record<string, unknown> = {}) =>
  ({ address: ADDRESS, networks: ['Ethereum'], signLogin, ...overrides }) as never;

const refuse = (statusCode: number) => () => {
  throw Object.assign(new Error('refused'), { statusCode });
};

beforeEach(() => {
  mockToken = SESSION;
  signLogin.mockReset();
  signLogin.mockReturnValue('0xsignature');
  answers = {
    user: () => ({ accountId: 7, activeAddress: { wallet: 'DFX Wallet' } }),
    [`auth/signMessage?address=${ADDRESS}`]: () => ({ message: 'login text' }),
    auth: () => ({ accessToken: EVM_TOKEN }),
    'buy/paymentInfos': () => ({ id: 1 }),
    'buy/paymentInfos/1/confirm': () => undefined,
    'sell/paymentInfos': () => ({ id: 2 }),
  };
  mockCall.mockReset();
  mockCall.mockImplementation(async (config: Config) => answers[config.url](config));
});

describe('the EVM address in the DFX account of the wallet', () => {
  it('adds the address with the session of the wallet, and orders with the token of that address', async () => {
    const { result } = renderHook(() => useEvmTrade(evm()));
    // Nothing is signed or asked for before the first order.
    expect(mockCall).not.toHaveBeenCalled();

    await expect(result.current.receiveBuy({ amount: 100 } as never)).resolves.toEqual({ id: 1 });
    expect(calls('user')).toEqual([{ url: 'user', version: 'v2', method: 'GET', token: SESSION }]);
    expect(calls(`auth/signMessage?address=${ADDRESS}`)[0].token).toBe(false);
    expect(signLogin).toHaveBeenCalledWith('login text');
    expect(calls('auth')).toEqual([
      {
        url: 'auth',
        method: 'POST',
        data: { address: ADDRESS, signature: '0xsignature', wallet: 'DFX Wallet' },
        token: SESSION,
        skipAuthHandling: true,
      },
    ]);
    expect(calls('buy/paymentInfos')).toEqual([
      { url: 'buy/paymentInfos', method: 'PUT', data: { amount: 100 }, token: EVM_TOKEN, skipAuthHandling: true },
    ]);

    // Later orders, also of the sale, use the same token.
    await result.current.confirmBuy(1);
    await result.current.receiveSell({ amount: 5 } as never);
    expect(calls('auth')).toHaveLength(1);
    expect(calls('buy/paymentInfos/1/confirm')[0]).toMatchObject({ method: 'PUT', token: EVM_TOKEN });
    expect(calls('sell/paymentInfos')[0]).toMatchObject({ data: { amount: 5 }, token: EVM_TOKEN });
  });

  it('signs in once for two orders at the same time', async () => {
    const { result } = renderHook(() => useEvmTrade(evm()));
    await Promise.all([result.current.receiveBuy({} as never), result.current.receiveBuy({} as never)]);
    expect(calls('auth')).toHaveLength(1);
    expect(calls('buy/paymentInfos')).toHaveLength(2);
  });

  it('says that the address is taken when DFX answers 409, and never signs in without the session', async () => {
    answers.auth = refuse(409);
    const { result } = renderHook(() => useEvmTrade(evm()));
    const error = await result.current.receiveBuy({} as never).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(EvmLoginError);
    expect((error as EvmLoginError).taken).toBe(true);
    expect(calls('auth').map((config) => config.token)).toEqual([SESSION]);
    expect(calls('buy/paymentInfos')).toHaveLength(0);

    // The next order asks again: the address may be free or the accounts one meanwhile.
    answers.auth = () => ({ accessToken: EVM_TOKEN });
    await expect(result.current.receiveBuy({} as never)).resolves.toEqual({ id: 1 });
  });

  // The API reads a refused token as no session and would open a second account for the address.
  it.each([
    ['the session is no longer accepted', refuse(401)],
    ['the API does not answer', refuse(500)],
  ])('sends no address when %s', async (_name, answer) => {
    answers.user = answer;
    const { result } = renderHook(() => useEvmTrade(evm()));
    await expect(result.current.receiveBuy({} as never)).rejects.toThrow('refused');
    expect(calls('auth')).toHaveLength(0);
    expect(signLogin).not.toHaveBeenCalled();
  });

  it('sends no address for another account, a changed session, an unreadable session or a refused text', async () => {
    const attempt = async () => {
      const { result } = renderHook(() => useEvmTrade(evm()));
      await expect(result.current.receiveBuy({} as never)).rejects.toMatchObject({ taken: false });
      expect(calls('auth')).toHaveLength(0);
    };
    answers.user = () => ({ accountId: 8 });
    await attempt();
    answers.user = () => {
      mockToken = jwt({ account: 9 });
      return { accountId: 7 };
    };
    await attempt();
    mockToken = 'no token';
    answers.user = () => ({ accountId: 7 });
    await attempt();
    mockToken = undefined;
    await attempt();
    mockToken = SESSION;
    signLogin.mockImplementation(() => {
      throw new Error('mismatch');
    });
    await attempt();
  });

  it.each([
    ['of another account', () => ({ accessToken: jwt({ account: 8, address: ADDRESS }) })],
    ['of another address', () => ({ accessToken: jwt({ account: 7, address: DEPOSIT }) })],
    ['that is missing', () => undefined],
    ['refused with 400', refuse(400)],
  ])('orders nothing with a token %s', async (_name, answer) => {
    answers.auth = answer;
    const { result } = renderHook(() => useEvmTrade(evm()));
    await expect(result.current.receiveBuy({} as never)).rejects.toMatchObject({ taken: false });
    expect(calls('buy/paymentInfos')).toHaveLength(0);
  });

  it('passes on that DFX could not be reached', async () => {
    answers.auth = refuse(0);
    const { result } = renderHook(() => useEvmTrade(evm()));
    await expect(result.current.receiveBuy({} as never)).rejects.toMatchObject({ statusCode: 0 });
  });

  it('asks for a new token once when the one it holds is refused, and signs in anew for another session', async () => {
    const { result } = renderHook(() => useEvmTrade(evm()));
    await result.current.receiveBuy({} as never);
    answers['buy/paymentInfos'] = jest
      .fn()
      .mockImplementationOnce(refuse(401))
      .mockReturnValue({ id: 3 });
    await expect(result.current.receiveBuy({} as never)).resolves.toEqual({ id: 3 });
    expect(calls('auth')).toHaveLength(2);

    mockToken = jwt({ account: 7, address: 'bc1qlogin', iat: 2 });
    await result.current.receiveBuy({} as never);
    expect(calls('auth')).toHaveLength(3);
    expect(calls('auth')[2].token).toBe(mockToken);

    answers['buy/paymentInfos'] = refuse(403);
    await expect(result.current.receiveBuy({} as never)).rejects.toMatchObject({ statusCode: 403 });
    expect(calls('auth')).toHaveLength(3);
  });

  it('offers no network without the EVM side, and keeps an open order usable when it goes', async () => {
    const { result, rerender } = renderHook(({ side }) => useEvmTrade(side), { initialProps: { side: evm() as any } });
    expect(result.current.networks).toEqual(['Ethereum']);
    const { networks } = result.current;
    rerender({ side: evm() });
    expect(result.current.networks).toBe(networks);
    await result.current.receiveBuy({} as never);
    rerender({ side: undefined });
    expect(result.current).toMatchObject({ networks: [], address: undefined, payments: undefined });
    await expect(result.current.confirmBuy(1)).resolves.toBeUndefined();

    const { result: none } = renderHook(() => useEvmTrade(undefined));
    await expect(none.current.receiveBuy({} as never)).rejects.toBeInstanceOf(EvmLoginError);
  });
});

describe('the payment of an EVM sale', () => {
  const ETH = { id: 2, uniqueName: 'Ethereum/ETH', name: 'ETH', blockchain: 'Ethereum', type: 'Coin', decimals: 18 };
  const order = {
    isValid: true,
    asset: ETH,
    blockchain: 'Ethereum',
    amount: 0.1,
    depositAddress: DEPOSIT,
    currency: { name: 'CHF' },
    estimatedAmount: 300,
    beneficiary: { iban: 'CH9300762011623852957' },
  };
  const payments = { spendable: jest.fn(), send: jest.fn(), resubmit: jest.fn(), status: jest.fn() };

  it('sends exactly the checked order, named as a sale, and submits a kept payment again', async () => {
    payments.send.mockResolvedValue('0xhash');
    payments.resubmit.mockResolvedValue('0xagain');
    const { result } = renderHook(() => useEvmTrade(evm({ payments })));
    await expect(result.current.pay(order as never, ETH as never, 0.1)).resolves.toBe('0xhash');
    expect(payments.send).toHaveBeenCalledWith({
      network: 'Ethereum',
      contract: null,
      to: DEPOSIT,
      amount: '0.1',
      sale: { currency: 'CHF', amount: '300.00', payoutAccount: 'CH…2957' },
    });
    const failure = { code: 'submit-unknown' };
    await expect(result.current.resubmit(failure)).resolves.toBe('0xagain');
    expect(payments.resubmit).toHaveBeenCalledWith(failure);
  });

  it('sends nothing for an order that does not match, without an asset, or without EVM payments', async () => {
    const { result } = renderHook(() => useEvmTrade(evm({ payments })));
    await expect(result.current.pay({ ...order, amount: 1 } as never, ETH as never, 0.1)).rejects.toThrow('match');
    await expect(result.current.pay(order as never, undefined, 0.1)).rejects.toThrow('match');
    const { result: without } = renderHook(() => useEvmTrade(evm()));
    await expect(without.current.pay(order as never, ETH as never, 0.1)).rejects.toThrow('cannot send');
    await expect(without.current.resubmit({})).rejects.toThrow('cannot send');
    expect(payments.send).not.toHaveBeenCalled();
  });
});
