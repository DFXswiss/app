import { renderHook } from '@testing-library/react';
import { StrictMode } from 'react';

const mockCall = jest.fn();
let mockToken: string | undefined;
let mockSessionUser: unknown;

jest.mock('../contexts/session-user.context', () => ({ useSessionUser: () => ({ user: mockSessionUser }) }));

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

import {
  EvmLoginError,
  SESSION_MARGIN_MS,
  SESSION_PROOF_MS,
  useEvmTrade,
} from '../components/home/wallet-trade-kit/evm-orders.hook';

const ADDRESS = '0xAbCd000000000000000000000000000000000001';
const DEPOSIT = '0x1111111111111111111111111111111111111111';

function jwt(claims: Record<string, unknown>): string {
  const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${part({ alg: 'none' })}.${part(claims)}.x`;
}

// 2100-01-01
const EXP = 4102444800;
const SESSION = jwt({ account: 7, address: 'bc1qlogin', wallet: 12, exp: EXP });
// A session of another account, as another tab may sign it in.
const OTHER = jwt({ account: 9, address: 'bc1qother', exp: EXP });
// The API answers the address in its own spelling.
const EVM_TOKEN = jwt({ account: 7, address: ADDRESS.toLowerCase() });

type Config = { url: string; method: string; token?: unknown; data?: unknown; skipAuthHandling?: boolean };
type Answer = (config: Config) => unknown;
let answers: Record<string, Answer>;

const calls = (url: string): Config[] =>
  mockCall.mock.calls.map(([config]) => config as Config).filter((config) => config.url === url);

const signLogin = jest.fn();
const sessionEnded = jest.fn();
const evm = (overrides: Record<string, unknown> = {}) =>
  ({
    address: ADDRESS,
    loginAddress: 'bc1qlogin',
    networks: ['Ethereum'],
    signLogin,
    sessionEnded,
    ...overrides,
  }) as never;

const refuse = (statusCode: number, code?: string) => () => {
  throw Object.assign(new Error('refused'), { statusCode, code });
};

beforeEach(() => {
  mockToken = SESSION;
  mockSessionUser = undefined;
  signLogin.mockReset();
  signLogin.mockReturnValue('0xsignature');
  sessionEnded.mockReset();
  answers = {
    user: () => ({ accountId: 7, activeAddress: { wallet: 'DFX Wallet' } }),
    [`auth/signMessage?address=${ADDRESS}`]: () => ({ message: 'login text', walletTypes: ['MetaMask', 'WebWallet'] }),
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
    // The session is proven with the last request before the one that adds the address.
    expect(mockCall.mock.calls.map(([config]) => (config as Config).url)).toEqual([
      `auth/signMessage?address=${ADDRESS}`,
      'user',
      'auth',
      'buy/paymentInfos',
    ]);
    expect(calls('auth')).toEqual([
      {
        url: 'auth',
        method: 'POST',
        data: { address: ADDRESS, signature: '0xsignature', walletId: 12, walletType: 'WebWallet' },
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

  // The API finds a wallet by its id or its name, and gives an address with an unknown name to the default wallet.
  it.each([
    ['the web wallet', 31, 'WebWallet'],
    ['an invitation wallet with a display name of its own', 44, 'Partner & Friends'],
  ])('names the wallet of the login address by its id, never by its display name: %s', async (_name, id, shown) => {
    mockToken = jwt({ account: 7, address: 'bc1qlogin', wallet: id, exp: EXP });
    answers.user = () => ({ accountId: 7, activeAddress: { wallet: shown } });
    const { result } = renderHook(() => useEvmTrade(evm()));
    await result.current.receiveBuy({} as never);
    expect(calls('auth')[0].data).toEqual({
      address: ADDRESS,
      signature: '0xsignature',
      walletId: id,
      walletType: 'WebWallet',
    });
  });

  it('sends no wallet id for a session token without the wallet', async () => {
    mockToken = jwt({ account: 7, address: 'bc1qlogin', exp: EXP });
    const { result } = renderHook(() => useEvmTrade(evm()));
    await expect(result.current.receiveBuy({} as never)).resolves.toEqual({ id: 1 });
    // what goes over the wire
    expect(JSON.parse(JSON.stringify(calls('auth').map((config) => config.data)))).toEqual([
      { address: ADDRESS, signature: '0xsignature', walletType: 'WebWallet' },
    ]);
  });

  // Such an API refuses the wallet type with 400: the address signs in without it, and the order goes on.
  it.each([
    ['names other wallet types only', { walletTypes: ['MetaMask', 'DfxTaro'] }, undefined],
    ['names no wallet types', {}, undefined],
    ['names no wallet types, but adds to a named account', {}, { canAddLoginAddress: true }],
  ])('sends no wallet type to an API that %s', async (_name, signInfo, capabilities) => {
    answers[`auth/signMessage?address=${ADDRESS}`] = () => ({ message: 'login text', ...signInfo });
    answers.user = () => ({ accountId: 7, capabilities });
    const { result } = renderHook(() => useEvmTrade(evm()));
    await expect(result.current.receiveBuy({} as never)).resolves.toEqual({ id: 1 });
    // what goes over the wire
    expect(JSON.parse(JSON.stringify(calls('auth').map((config) => config.data)))).toEqual([
      { address: ADDRESS, signature: '0xsignature', walletId: 12, ...(capabilities && { accountId: 7 }) },
    ]);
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
    expect((error as EvmLoginError).fault).toBe('taken');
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
  });

  describe('sends no address', () => {
    const attempt = async (expected: Record<string, unknown> = { fault: 'failed' }) => {
      const { result } = renderHook(() => useEvmTrade(evm()));
      await expect(result.current.receiveBuy({} as never)).rejects.toMatchObject(expected);
      expect(calls('auth')).toHaveLength(0);
      expect(calls('buy/paymentInfos')).toHaveLength(0);
    };

    it.each([
      ['of another wallet', OTHER],
      ['that names no account', jwt({ address: 'bc1qlogin', exp: EXP })],
      ['that names no end', jwt({ account: 7, address: 'bc1qlogin' })],
      ['that cannot be read', 'no token'],
      ['that is missing', undefined],
    ])('with a session %s', async (_name, token) => {
      mockToken = token;
      await attempt();
      expect(mockCall).not.toHaveBeenCalled();
      expect(signLogin).not.toHaveBeenCalled();
    });

    it('for another account or a refused text', async () => {
      answers.user = () => ({ accountId: 8 });
      await attempt();
      signLogin.mockImplementation(() => {
        throw new Error('mismatch');
      });
      await attempt();
    });

    it('once the session changed while the login text or the proof was on its way', async () => {
      answers[`auth/signMessage?address=${ADDRESS}`] = () => {
        mockToken = OTHER;
        return { message: 'login text' };
      };
      await attempt();
      expect(signLogin).not.toHaveBeenCalled();

      mockToken = SESSION;
      answers[`auth/signMessage?address=${ADDRESS}`] = () => ({ message: 'login text' });
      answers.user = () => {
        mockToken = OTHER;
        return { accountId: 7 };
      };
      await attempt();
    });

    // The API would read a session that ends on the way as none, and open a second account for the address.
    describe('with a session that ends', () => {
      const NOW = EXP * 1000 - SESSION_MARGIN_MS;
      let now: number;
      beforeEach(() => {
        jest.spyOn(Date, 'now').mockImplementation(() => now);
      });
      afterEach(() => {
        jest.restoreAllMocks();
      });

      it('within the margin, which reads as an expired login', async () => {
        now = NOW;
        await attempt({ statusCode: 401 });
        expect(mockCall).not.toHaveBeenCalled();
      });

      it('within the margin by the time it is proven', async () => {
        now = NOW - 5;
        answers.user = () => {
          now = NOW;
          return { accountId: 7 };
        };
        await attempt();
      });

      it('later, when its proof took too long', async () => {
        now = NOW - 10 * SESSION_PROOF_MS;
        answers.user = () => {
          now += SESSION_PROOF_MS + 1;
          return { accountId: 7 };
        };
        await attempt();
      });
    });
  });

  it('orders nothing once the session or the wallet changed while the address was added', async () => {
    answers.auth = () => {
      mockToken = OTHER;
      return { accessToken: EVM_TOKEN };
    };
    const { result: other } = renderHook(() => useEvmTrade(evm()));
    await expect(other.current.receiveBuy({} as never)).rejects.toMatchObject({ fault: 'failed' });

    mockToken = SESSION;
    const { result, rerender } = renderHook(({ side }) => useEvmTrade(side), { initialProps: { side: evm() } });
    answers.auth = () => {
      rerender({ side: evm({ address: DEPOSIT }) });
      return { accessToken: EVM_TOKEN };
    };
    await expect(result.current.receiveSell({} as never)).rejects.toMatchObject({ fault: 'failed' });
    expect(calls('buy/paymentInfos')).toHaveLength(0);
    expect(calls('sell/paymentInfos')).toHaveLength(0);
  });

  it.each([
    ['of another account', () => ({ accessToken: jwt({ account: 8, address: ADDRESS }) })],
    ['of another address', () => ({ accessToken: jwt({ account: 7, address: DEPOSIT }) })],
    ['that is missing', () => undefined],
    ['refused with 400', refuse(400)],
    // The EVM address's own refusal: the wallet's own login is still good and does not read as expired.
    ['refused with 401', refuse(401)],
  ])('orders nothing with a token %s', async (_name, answer) => {
    answers.auth = answer;
    const { result } = renderHook(() => useEvmTrade(evm()));
    await expect(result.current.receiveBuy({} as never)).rejects.toMatchObject({ fault: 'failed' });
    expect(calls('buy/paymentInfos')).toHaveLength(0);
  });

  it('passes on that DFX could not be reached', async () => {
    answers.auth = refuse(0);
    const { result } = renderHook(() => useEvmTrade(evm()));
    await expect(result.current.receiveBuy({} as never)).rejects.toMatchObject({ statusCode: 0 });
    // A fault without a status is no refusal of the address either.
    answers.auth = () => {
      throw new TypeError('Failed to fetch');
    };
    await expect(result.current.receiveBuy({} as never)).rejects.toThrow('Failed to fetch');
  });

  it('keeps the newer sign-in when an older one fails, or when two orders meet the same refusal', async () => {
    const { result } = renderHook(() => useEvmTrade(evm()));
    // The sign-in of an earlier session ends in a failure after the one of the session since then began.
    let fail: () => void = () => undefined;
    answers.user = () => new Promise((_resolve, reject) => (fail = () => reject(new Error('late'))));
    const early = result.current.receiveBuy({} as never).catch((error: Error) => error.message);
    await new Promise((resolve) => setTimeout(resolve));
    mockToken = jwt({ account: 7, address: 'bc1qlogin', exp: EXP, iat: 2 });
    answers.user = () => ({ accountId: 7 });
    await result.current.receiveBuy({} as never);
    fail();
    await expect(early).resolves.toBe('late');
    await result.current.receiveBuy({} as never);
    expect(calls('auth')).toHaveLength(1);

    answers['buy/paymentInfos'] = jest
      .fn()
      .mockImplementationOnce(refuse(401))
      .mockImplementationOnce(refuse(401))
      .mockReturnValue({ id: 4 });
    const both = [result.current.receiveBuy({} as never), result.current.receiveBuy({} as never)];
    await expect(Promise.all(both)).resolves.toEqual([{ id: 4 }, { id: 4 }]);
    expect(calls('auth')).toHaveLength(2);
  });

  it('asks for a new token once when the one it holds is refused, and signs in anew for another session', async () => {
    const { result } = renderHook(() => useEvmTrade(evm()));
    await result.current.receiveBuy({} as never);
    answers['buy/paymentInfos'] = jest.fn().mockImplementationOnce(refuse(401)).mockReturnValue({ id: 3 });
    await expect(result.current.receiveBuy({} as never)).resolves.toEqual({ id: 3 });
    expect(calls('auth')).toHaveLength(2);

    mockToken = jwt({ account: 7, address: 'bc1qlogin', exp: EXP, iat: 2 });
    await result.current.receiveBuy({} as never);
    expect(calls('auth')).toHaveLength(3);
    expect(calls('auth')[2].token).toBe(mockToken);

    answers['buy/paymentInfos'] = refuse(403);
    await expect(result.current.receiveBuy({} as never)).rejects.toMatchObject({ statusCode: 403 });
    expect(calls('auth')).toHaveLength(3);
  });

  // The page says so of the EVM address: the wallet's own login is still good.
  it('names the refusal of a new token as the one of the EVM address, after one more try with a held one', async () => {
    answers['buy/paymentInfos'] = refuse(401);
    const { result } = renderHook(() => useEvmTrade(evm()));
    await expect(result.current.receiveBuy({} as never)).rejects.toMatchObject({ fault: 'refused' });
    expect(calls('auth')).toHaveLength(1);
    expect(calls('buy/paymentInfos')).toHaveLength(1);

    await expect(result.current.receiveBuy({} as never)).rejects.toMatchObject({ fault: 'refused' });
    expect(calls('auth')).toHaveLength(2);
    expect(calls('buy/paymentInfos')).toHaveLength(3);
  });

  it('does not try again with a session that changed before the refusal', async () => {
    const { result } = renderHook(() => useEvmTrade(evm()));
    await result.current.receiveBuy({} as never);
    answers['buy/paymentInfos'] = () => {
      mockToken = OTHER;
      return refuse(401)();
    };
    await expect(result.current.receiveBuy({} as never)).rejects.toMatchObject({ fault: 'failed' });
    expect(calls('auth')).toHaveLength(1);
    expect(calls('buy/paymentInfos')).toHaveLength(2);
  });

  // Without this a purchase would read as perhaps confirmed although the confirmation never left the wallet.
  it('says of a confirmation that its sign-in failed, whatever the reason, and passes on what its own request met', async () => {
    const { result } = renderHook(() => useEvmTrade(evm()));
    for (const status of [401, 0]) {
      answers.user = refuse(status);
      await expect(result.current.confirmBuy(1)).rejects.toMatchObject({ fault: 'failed' });
    }
    answers.user = () => ({ accountId: 7 });
    answers.auth = refuse(409);
    await expect(result.current.confirmBuy(1)).rejects.toMatchObject({ fault: 'taken' });
    expect(calls('buy/paymentInfos/1/confirm')).toHaveLength(0);

    answers.auth = () => ({ accessToken: EVM_TOKEN });
    answers['buy/paymentInfos/1/confirm'] = refuse(0);
    await expect(result.current.confirmBuy(1)).rejects.toMatchObject({ statusCode: 0 });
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

describe('the EVM address with a DFX API that adds it to a named account', () => {
  const user = (canAddLoginAddress: unknown, overrides: Record<string, unknown> = {}) => ({
    accountId: 7,
    activeAddress: { wallet: 'DFX Wallet' },
    addresses: [{ address: 'bc1qlogin' }],
    capabilities: { canAddLoginAddress },
    ...overrides,
  });
  const buy = () => renderHook(() => useEvmTrade(evm())).result.current.receiveBuy({} as never);

  beforeEach(() => {
    answers.user = () => user(true);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('names the account of the session, and orders with the token of the address', async () => {
    await expect(buy()).resolves.toEqual({ id: 1 });
    expect(calls('auth')).toEqual([
      {
        url: 'auth',
        method: 'POST',
        data: { address: ADDRESS, signature: '0xsignature', walletId: 12, walletType: 'WebWallet', accountId: 7 },
        token: SESSION,
        skipAuthHandling: true,
      },
    ]);
    expect(calls('buy/paymentInfos')[0].token).toBe(EVM_TOKEN);
  });

  it.each([
    ['no capabilities', undefined],
    ['capabilities without this one', {}],
    ['a text', { canAddLoginAddress: 'true' }],
    ['a number', { canAddLoginAddress: 1 }],
    ['null', { canAddLoginAddress: null }],
  ])('names no account where the API reports %s', async (_name, capabilities) => {
    answers.user = () => user(true, { capabilities });
    await expect(buy()).resolves.toEqual({ id: 1 });
    expect(calls('auth')[0].data).toEqual({
      address: ADDRESS,
      signature: '0xsignature',
      walletId: 12,
      walletType: 'WebWallet',
    });
  });

  it('adds nothing where the API says that this session may not, and says so', async () => {
    for (const addresses of [[{ address: 'bc1qlogin' }], undefined]) {
      answers.user = () => user(false, { addresses });
      await expect(buy()).rejects.toMatchObject({ fault: 'denied' });
    }
    expect(calls('auth')).toHaveLength(0);
    expect(calls('buy/paymentInfos')).toHaveLength(0);
  });

  it('signs in with an address the account already has, also where the session may add none', async () => {
    answers.user = () => user(false, { addresses: [{ address: 'bc1qlogin' }, { address: ADDRESS.toLowerCase() }] });
    await expect(buy()).resolves.toEqual({ id: 1 });
    expect(calls('auth')[0].data).not.toHaveProperty('accountId');
    expect(calls('auth')[0].token).toBe(SESSION);
  });

  // A session that ends between its proof and the request is the first of these: no account and no order come of it.
  it.each([
    [401, 'SESSION_ACCOUNT_MISMATCH', 'session'],
    [401, 'ACCOUNT_MERGED', 'merged'],
    [403, 'ACCOUNT_CANNOT_ADD_ADDRESS', 'denied'],
    [409, 'ADDRESS_LINKED_TO_OTHER_ACCOUNT', 'taken'],
    [409, 'ACCOUNT_UPDATE_IN_PROGRESS', 'busy'],
    [400, 'INVALID_SIGNATURE', 'signature'],
    [401, 'INVALID_CREDENTIALS', 'signature'],
    [403, 'IP_COUNTRY_NOT_ALLOWED', 'country'],
    [403, 'LOGIN_DENIED', 'blocked'],
    [403, 'TFA_REQUIRED', 'failed'],
    [401, undefined, 'failed'],
    [409, undefined, 'failed'],
    [429, undefined, 'failed'],
  ])('orders nothing and asks once, with the session, after %s %s', async (statusCode, code, fault) => {
    answers.auth = refuse(statusCode, code);
    await expect(buy()).rejects.toMatchObject({ name: 'EvmLoginError', fault });
    expect(calls('auth').map((config) => config.token)).toEqual([SESSION]);
    expect(calls('buy/paymentInfos')).toHaveLength(0);
    // Only the two that say so of the wallet's own session end it, and exactly that one.
    expect(sessionEnded.mock.calls).toEqual(fault === 'session' || fault === 'merged' ? [[SESSION]] : []);
  });

  it('passes on that DFX could not be reached', async () => {
    answers.auth = refuse(503);
    await expect(buy()).rejects.toMatchObject({ statusCode: 503 });
  });

  it('can be asked again after a refusal', async () => {
    const { result } = renderHook(() => useEvmTrade(evm()));
    answers.auth = refuse(409, 'ACCOUNT_UPDATE_IN_PROGRESS');
    await expect(result.current.receiveBuy({} as never)).rejects.toMatchObject({ fault: 'busy' });
    answers.auth = () => ({ accessToken: EVM_TOKEN });
    await expect(result.current.receiveBuy({} as never)).resolves.toEqual({ id: 1 });
  });

  describe('and the bounds of the wallet’s own guard', () => {
    let now: number;
    beforeEach(() => {
      now = EXP * 1000 - 10 * SESSION_MARGIN_MS;
      jest.spyOn(Date, 'now').mockImplementation(() => now);
    });

    it('leaves the decision on a slow proof and on a session about to end to the API', async () => {
      answers.user = () => {
        now += SESSION_PROOF_MS + 1;
        return user(true);
      };
      await expect(buy()).resolves.toEqual({ id: 1 });

      mockSessionUser = user(true);
      now = EXP * 1000 - 5;
      await expect(buy()).resolves.toEqual({ id: 1 });
      expect(calls('auth').map((config) => (config.data as { accountId?: number }).accountId)).toEqual([7, 7]);
    });

    it('holds the bounds where the fresh answer no longer reports the capability', async () => {
      mockSessionUser = user(true);
      now = EXP * 1000 - SESSION_MARGIN_MS;
      answers.user = () => user(undefined);
      await expect(buy()).rejects.toMatchObject({ fault: 'failed' });
      expect(calls('auth')).toHaveLength(0);
    });

    it('still names no other account than the one of the session', async () => {
      answers.user = () => user(true, { accountId: 8 });
      await expect(buy()).rejects.toMatchObject({ fault: 'failed' });
      expect(calls('auth')).toHaveLength(0);
    });
  });
});

// One failed answer for the login text (a network error or a 5xx) must not end the order: it is a read and is asked
// again. The requests that change something (POST auth, PUT buy/paymentInfos) are sent once.
describe('a failed answer for the login text', () => {
  const SIGN = `auth/signMessage?address=${ADDRESS}`;

  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  async function pass(ms: number): Promise<void> {
    for (let i = 0; i < 20; i++) await Promise.resolve();
    jest.advanceTimersByTime(ms);
    for (let i = 0; i < 20; i++) await Promise.resolve();
  }

  it.each([503, 0])('is asked again by itself after the status %s, and the order goes through', async (statusCode) => {
    const info = answers[SIGN];
    let failures = 1;
    answers[SIGN] = (config) => (failures-- > 0 ? refuse(statusCode)() : info(config));
    const { result } = renderHook(() => useEvmTrade(evm()));

    const order = result.current.receiveBuy({ amount: 100 } as never);
    await pass(999);
    expect(calls(SIGN)).toHaveLength(1);
    await pass(1);

    await expect(order).resolves.toEqual({ id: 1 });
    expect(calls(SIGN)).toHaveLength(2);
    expect(calls('auth')).toHaveLength(1);
    expect(calls('buy/paymentInfos')).toHaveLength(1);
  });

  it('is asked again after 1, 2 and 4 seconds, then the order fails with the last failure', async () => {
    answers[SIGN] = refuse(503);
    const { result } = renderHook(() => useEvmTrade(evm()));

    const failed = expect(result.current.receiveBuy({} as never)).rejects.toMatchObject({ statusCode: 503 });
    await pass(1_000);
    await pass(2_000);
    expect(calls(SIGN)).toHaveLength(3);
    await pass(4_000);
    await failed;
    expect(calls(SIGN)).toHaveLength(4);

    await pass(600_000);
    expect(calls(SIGN)).toHaveLength(4);
  });

  it.each([401, 403])('is never asked again after the refusal %s', async (statusCode) => {
    answers[SIGN] = refuse(statusCode);
    const { result } = renderHook(() => useEvmTrade(evm()));

    const failed = expect(result.current.receiveBuy({} as never)).rejects.toMatchObject({ statusCode });
    await pass(600_000);

    await failed;
    expect(calls(SIGN)).toHaveLength(1);
  });

  it('is not asked again once the page was left', async () => {
    answers[SIGN] = refuse(503);
    const { result, unmount } = renderHook(() => useEvmTrade(evm()));

    const failed = expect(result.current.receiveBuy({} as never)).rejects.toMatchObject({ statusCode: 503 });
    await pass(0);
    unmount();
    await pass(600_000);

    await failed;
    expect(calls(SIGN)).toHaveLength(1);
  });

  it('sends the sign-in and the order once, also when they meet a 503', async () => {
    answers.auth = refuse(503);
    const { result } = renderHook(() => useEvmTrade(evm()));
    const failed = expect(result.current.receiveBuy({} as never)).rejects.toMatchObject({ statusCode: 503 });
    await pass(600_000);
    await failed;
    expect(calls('auth')).toHaveLength(1);

    answers.auth = () => ({ accessToken: EVM_TOKEN });
    answers['buy/paymentInfos'] = refuse(503);
    const order = expect(result.current.receiveBuy({} as never)).rejects.toMatchObject({ statusCode: 503 });
    await pass(600_000);
    await order;
    expect(calls('buy/paymentInfos')).toHaveLength(1);
  });
});

describe('leaving the page', () => {
  const SIGN = `auth/signMessage?address=${ADDRESS}`;

  // Holds the answer of one request until the page is gone.
  async function leaveDuring(url: string, method: 'receiveBuy' | 'confirmBuy' = 'receiveBuy'): Promise<unknown> {
    const answer = answers[url];
    let release: (() => void) | undefined;
    answers[url] = (config) => new Promise<void>((resolve) => (release = () => resolve())).then(() => answer(config));
    const { result, unmount } = renderHook(() => useEvmTrade(evm()));
    const outcome = result.current[method](1 as never).catch((error: unknown) => error);
    for (let i = 0; i < 50 && release === undefined; i++) await Promise.resolve();
    expect(release).toBeDefined();
    unmount();
    release?.();
    answers[url] = answer;
    return outcome;
  }

  it('signs nothing once the login text comes late', async () => {
    await expect(leaveDuring(SIGN)).resolves.toMatchObject({ fault: 'failed' });
    expect(signLogin).not.toHaveBeenCalled();
    expect(calls('user')).toHaveLength(0);
    expect(calls('auth')).toHaveLength(0);
  });

  it.each([
    ['without', undefined],
    ['with', { canAddLoginAddress: true }],
  ])('adds nothing once the proof of the session comes late, %s the capability', async (_name, capabilities) => {
    answers.user = () => ({ accountId: 7, capabilities });
    await expect(leaveDuring('user')).resolves.toMatchObject({ fault: 'failed' });
    expect(calls('auth')).toHaveLength(0);
  });

  it('orders and confirms nothing once the token comes late', async () => {
    await expect(leaveDuring('auth')).resolves.toMatchObject({ fault: 'failed' });
    expect(calls('buy/paymentInfos')).toHaveLength(0);
    await expect(leaveDuring('auth', 'confirmBuy')).resolves.toMatchObject({ fault: 'failed' });
    expect(calls('buy/paymentInfos/1/confirm')).toHaveLength(0);
  });

  // The report would keep or sign in again the page the customer opened since then.
  it.each([
    ['SESSION_ACCOUNT_MISMATCH', 'session'],
    ['ACCOUNT_MERGED', 'merged'],
  ])('does not report the session as ended once %s comes late', async (code, fault) => {
    answers.user = () => ({ accountId: 7, capabilities: { canAddLoginAddress: true } });
    answers.auth = refuse(401, code);
    await expect(leaveDuring('auth')).resolves.toMatchObject({ fault });
    expect(calls('auth')).toHaveLength(1);
    expect(sessionEnded).not.toHaveBeenCalled();
  });

  it('is not what the second mount of a development build reads as', async () => {
    const { result } = renderHook(() => useEvmTrade(evm()), { wrapper: StrictMode });
    await expect(result.current.receiveBuy({} as never)).resolves.toEqual({ id: 1 });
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
