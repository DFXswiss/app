const mockLogin = jest.fn();
const mockLogout = jest.fn();
const mockSign = jest.fn();
const mockSignerCreated = jest.fn();
const mockWalletEnvForHost = jest.fn();
let mockActiveWallet: string | undefined;
let mockLoggedIn = false;
let mockSessionAddress: string | undefined;
// The token of the DFX session open now (useAuthContext().getAuthToken reads it at call time).
let mockAuthToken: string | undefined;

const mockCall = jest.fn();

// The SDK's own sign-in calls (`useAuth`) run as published; only the request function below them is replaced.
jest.mock('@dfx.swiss/react/dist/hooks/api.hook', () => ({ useApi: () => ({ call: mockCall }) }));
jest.mock('@dfx.swiss/react', () => ({
  Blockchain: { BITCOIN: 'Bitcoin' },
  useApi: () => ({ call: mockCall }),
  useAuth: jest.requireActual('@dfx.swiss/react/dist/hooks/auth.hook').useAuth,
  useAuthContext: () => ({
    session: mockSessionAddress ? { address: mockSessionAddress } : undefined,
    getAuthToken: () => mockAuthToken,
  }),
  useSessionContext: () => ({ isLoggedIn: mockLoggedIn, logout: mockLogout }),
  useUserContext: () => ({ user: mockUser, isUserLoading: mockUserLoading }),
}));
let mockUserLoading = false;
// The signed-in DFX account as the DFX API describes it (GET /v2/user).
let mockUser: Record<string, unknown> | undefined;

jest.mock('@dfx.swiss/wallet', () => {
  class LoginMessageMismatchError extends Error {
    constructor(message?: string) {
      super(message);
      this.name = 'LoginMessageMismatchError';
    }
  }
  class LoginAutoSigner {
    constructor(keys: unknown, env: unknown) {
      mockSignerCreated(keys, env);
    }
    sign(...args: unknown[]): Promise<string> {
      return mockSign(...args);
    }
  }
  return {
    LoginAutoSigner,
    LoginMessageMismatchError,
    // The mainnet form of the Spark identity, whatever network the ring is on (no network is named).
    encodeSparkAddress: (publicKey: unknown, network?: unknown) => `spark1${String(publicKey)}${String(network ?? '')}`,
  };
});

jest.mock('../components/home/wallet/passkey-host', () => ({
  walletEnvForHost: (hostname: unknown) => mockWalletEnvForHost(hostname),
}));

jest.mock('../contexts/wallet.context', () => ({
  WalletType: { PASSKEY: 'Passkey', META_MASK: 'MetaMask' },
  useWalletContext: () => ({
    login: mockLogin,
    activeWallet: mockActiveWallet,
    replacesStoredSession: (wallet: string, address: string) => mockReplacesStored(wallet, address),
  }),
}));
// The wallet context's check of the token stored on this device (another tab may have signed in).
const mockReplacesStored = jest.fn();

import { LoginMessageMismatchError } from '@dfx.swiss/wallet';
import { renderHook } from '@testing-library/react';
import { AddToAccountRefused, type AddToAccountRefusal } from '../util/login-address.util';
import { isSignInLeft } from '../util/wallet-login/left-sign-in';
import { WalletLoginError, WalletLoginErrorKind } from '../util/wallet-login/wallet-login-error';
import { WalletLoginPhase } from '../util/wallet-login/wallet-login-phase';
import { forgetFailedAdd } from '../components/home/wallet/passkey-account-question';
import {
  DFX_LOGIN_INDEX,
  DFX_LOGIN_MISMATCH,
  DFX_SESSION_MISMATCH,
  DfxAddRefused,
  DfxReplaceNotConfirmed,
  dfxLoginAddress,
  dfxSparkAddress,
  evmLogin,
  HISTORY_GRANT_INVALID,
  HISTORY_GRANT_PATH,
  HISTORY_GRANT_SESSION_CHANGED,
  SWAP_ORDER_PATH,
  usePasskeyDfxAccount,
} from '../components/home/wallet/passkey-dfx-account';

const CREDENTIAL = `dfxh_${'a-_9'.repeat(10)}xyz`;
const DFX_TOKEN = 'dfx-session-of-the-login';
const ISSUED = { id: 7, token: CREDENTIAL, created: '2026-12-09T10:00:00.000Z' };
// Every history grant call carries the DFX session of the login itself, and a 401 of it never touches the open session.
const POST_GRANT = { url: 'historyGrant', method: 'POST', token: DFX_TOKEN, skipAuthHandling: true };
const DELETE_GRANT_7 = { url: 'historyGrant/7', method: 'DELETE', token: DFX_TOKEN, skipAuthHandling: true };

// KeyRing double: bitcoinAddress(chain, index) returns { address }. The implementation is (re)set in
// beforeEach, because react-scripts sets resetMocks:true, which wipes implementations before each test.
const loginAddressOf = (chain: number, index: number) => ({ address: `bcrt1qlogin${chain}-${index}` });
const bitcoinAddress = jest.fn(loginAddressOf);
const keys = { bitcoinAddress, sparkIdentity: () => ({ publicKey: 'identity' }) } as never;
const LOGIN_ADDRESS = 'bcrt1qlogin0-0';
const SPARK_ADDRESS = 'spark1identity';
const SWAP_REQUEST = { sourceAssetId: 2, targetAssetId: 1, amount: 0.01, login: 'bitcoin' as const };
const SPARK_REQUEST = { sourceAssetId: 1, targetAssetId: 3, amount: 0.01, login: 'spark' as const };
// A session token as the DFX API issues it: its middle part names the account.
const tokenOf = (account: unknown, name = '') =>
  `h.${btoa(JSON.stringify({ account, name })).replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, '')}.s`;
// Stand-in for the server text; the signer is a stub, so its content is never checked here.
const LOGIN_TEXT = 'login text from the DFX API';
// The mocked class; the cast keeps the test independent of the SDK's constructor signature.
const MismatchError = LoginMessageMismatchError as unknown as new (message: string) => Error;

// Makes login() run the hook's sign callback with the given server text.
function loginSigning(message: string): void {
  mockLogin.mockImplementation(
    async (_wallet: string, address: string, _chain: string, sign: (a: string, m: string) => Promise<string>) =>
      sign(address, message),
  );
}

describe('usePasskeyDfxAccount', () => {
  beforeEach(() => {
    mockLogin.mockReset();
    mockLogout.mockReset();
    mockSign.mockReset();
    mockSignerCreated.mockReset();
    mockWalletEnvForHost.mockReset();
    mockWalletEnvForHost.mockReturnValue('stg');
    mockCall.mockReset();
    bitcoinAddress.mockReset();
    bitcoinAddress.mockImplementation(loginAddressOf);
    mockActiveWallet = undefined;
    mockLoggedIn = false;
    mockSessionAddress = undefined;
    mockAuthToken = DFX_TOKEN;
    mockUser = undefined;
    mockUserLoading = false;
    forgetFailedAdd(LOGIN_ADDRESS);
    localStorage.clear();
    mockReplacesStored.mockReset();
    mockReplacesStored.mockReturnValue(false);
  });

  // The one swap route of the DFX API the wallet calls (PUT /v1/swap/paymentInfos), without `includeTx`.
  it('orders a swap over its own DFX session with exactly one call', async () => {
    mockLoggedIn = true;
    mockActiveWallet = 'Passkey';
    mockSessionAddress = LOGIN_ADDRESS;
    const order = { id: 5 };
    mockCall.mockResolvedValue(order);
    const { result } = renderHook(() => usePasskeyDfxAccount());

    await expect(result.current.swapOrder(keys, SWAP_REQUEST)).resolves.toBe(order);
    expect(SWAP_ORDER_PATH).toBe('swap/paymentInfos');
    expect(mockCall.mock.calls).toEqual([
      [
        {
          url: 'swap/paymentInfos',
          method: 'PUT',
          data: { sourceAsset: { id: 2 }, targetAsset: { id: 1 }, amount: 0.01, exactPrice: true },
          // the session the SDK holds, with its handling of a 401
          token: undefined,
          skipAuthHandling: false,
        },
      ],
    ]);

    // The answer of the DFX API reaches the page as it is.
    const refused = Object.assign(new Error('KycRequired'), { statusCode: 403 });
    mockCall.mockRejectedValue(refused);
    await expect(result.current.swapOrder(keys, SWAP_REQUEST)).rejects.toBe(refused);
  });

  // DFX pays out to the address of the session: over another one the received asset would not reach this wallet.
  it.each([
    ['another wallet', true, 'MetaMask', LOGIN_ADDRESS],
    ['another address', true, 'Passkey', 'bcrt1qother'],
    ['no session', false, 'Passkey', LOGIN_ADDRESS],
  ])('orders no swap over %s', async (_name, loggedIn, wallet, address) => {
    mockLoggedIn = loggedIn;
    mockActiveWallet = wallet;
    mockSessionAddress = address;
    const { result } = renderHook(() => usePasskeyDfxAccount());

    await expect(result.current.swapOrder(keys, SWAP_REQUEST)).rejects.toMatchObject({
      message: DFX_SESSION_MISMATCH,
      statusCode: 401,
    });
    expect(mockCall).not.toHaveBeenCalled();
  });

  // A swap into the Lightning balance: DFX pays out to the address of the sign-in, so the Spark address of this wallet
  // signs in for it, in the same DFX account, and the session of buy and sell stays as it is.
  describe('the order of a swap into the Lightning balance', () => {
    const SESSION = tokenOf(7, 'the session of buy and sell');
    const FRESH = tokenOf(7, 'the own address again');
    const SPARK = tokenOf(7, 'the Spark address');
    type Request = { url: string; method: string; data?: { address?: string }; token?: string | false };
    let ownAnswer: unknown;
    let sparkAnswer: unknown;
    let orderAnswer: unknown;
    const give = async (answer: unknown) => {
      if (answer instanceof Error) throw answer;
      return answer;
    };
    const refusal = (statusCode: number, code?: string) => Object.assign(new Error('refused'), { statusCode, code });
    const requests = () => mockCall.mock.calls.map(([{ method, url }]: [Request]) => `${method} ${url}`);
    const LOGINS = [
      `GET auth/signMessage?address=${LOGIN_ADDRESS}`,
      'POST auth',
      `GET auth/signMessage?address=${SPARK_ADDRESS}`,
      'POST auth',
    ];

    beforeEach(() => {
      mockLoggedIn = true;
      mockActiveWallet = 'Passkey';
      mockSessionAddress = LOGIN_ADDRESS;
      mockAuthToken = SESSION;
      ownAnswer = { accessToken: FRESH };
      sparkAnswer = { accessToken: SPARK };
      orderAnswer = { id: 5 };
      mockSign.mockImplementation(async (family: string) => `${family}-signature`);
      mockCall.mockImplementation(({ url, method, data }: Request) => {
        if (method === 'GET') return give({ message: `text of ${decodeURIComponent(url.split('=')[1])}` });
        if (url === 'auth') return give(data?.address === SPARK_ADDRESS ? sparkAnswer : ownAnswer);
        return give(orderAnswer);
      });
    });

    it('signs the Spark address in beside the session, and orders with exactly that sign-in', async () => {
      const { result } = renderHook(() => usePasskeyDfxAccount());
      expect(dfxSparkAddress(keys)).toBe(SPARK_ADDRESS);
      await expect(result.current.swapOrder(keys, SPARK_REQUEST)).resolves.toEqual({ id: 5 });

      expect(mockCall.mock.calls.map(([request]) => request)).toEqual([
        {
          url: `auth/signMessage?address=${LOGIN_ADDRESS}`,
          method: 'GET',
          token: false,
          skipAuthHandling: true,
        },
        // No session goes with the own address: the API would take one that ran out for none, and only a fresh token is
        // certain to lead the Spark address into this account.
        {
          url: 'auth',
          method: 'POST',
          data: { address: LOGIN_ADDRESS, signature: 'bitcoin-signature' },
          token: false,
          skipAuthHandling: true,
        },
        { url: `auth/signMessage?address=${SPARK_ADDRESS}`, method: 'GET', token: false, skipAuthHandling: true },
        {
          url: 'auth',
          method: 'POST',
          data: { address: SPARK_ADDRESS, signature: 'spark-signature' },
          token: FRESH,
          skipAuthHandling: true,
        },
        {
          url: 'swap/paymentInfos',
          method: 'PUT',
          data: { sourceAsset: { id: 1 }, targetAsset: { id: 3 }, amount: 0.01, exactPrice: true },
          token: SPARK,
          skipAuthHandling: true,
        },
      ]);
      expect(mockSign.mock.calls).toEqual([
        ['bitcoin', LOGIN_ADDRESS, `text of ${LOGIN_ADDRESS}`],
        ['spark', SPARK_ADDRESS, `text of ${SPARK_ADDRESS}`],
      ]);
      // The session of buy and sell: no sign-in of the SDK, no logout.
      expect(mockLogin).not.toHaveBeenCalled();
      expect(mockLogout).not.toHaveBeenCalled();
      expect(result.current.isOwnSession(keys)).toBe(true);
    });

    it('signs in once for the orders of one session, and again for another session', async () => {
      const { result } = renderHook(() => usePasskeyDfxAccount());
      await Promise.all([
        result.current.swapOrder(keys, SPARK_REQUEST),
        result.current.swapOrder(keys, { ...SPARK_REQUEST, amount: 0.02 }),
      ]);
      await result.current.swapOrder(keys, SPARK_REQUEST);
      expect(requests()).toEqual([
        ...LOGINS,
        'PUT swap/paymentInfos',
        'PUT swap/paymentInfos',
        'PUT swap/paymentInfos',
      ]);

      mockCall.mockClear();
      mockAuthToken = tokenOf(7, 'signed in again');
      await result.current.swapOrder(keys, SPARK_REQUEST);
      expect(requests()).toEqual([...LOGINS, 'PUT swap/paymentInfos']);
    });

    it('signs in again after a refused token, and keeps it after every other refusal', async () => {
      const { result } = renderHook(() => usePasskeyDfxAccount());
      for (const [refused, next] of [
        [refusal(400), []],
        [refusal(401), LOGINS],
      ] as const) {
        orderAnswer = refused;
        await expect(result.current.swapOrder(keys, SPARK_REQUEST)).rejects.toBe(refused);
        mockCall.mockClear();
        orderAnswer = { id: 6 };
        await result.current.swapOrder(keys, SPARK_REQUEST);
        expect(requests()).toEqual([...next, 'PUT swap/paymentInfos']);
      }
    });

    it('names a Spark address of another DFX account, with or without the code of the API', async () => {
      const { result } = renderHook(() => usePasskeyDfxAccount());
      for (const code of ['ADDRESS_LINKED_TO_OTHER_ACCOUNT', undefined]) {
        sparkAnswer = refusal(409, code);
        await expect(result.current.swapOrder(keys, SPARK_REQUEST)).rejects.toMatchObject({
          statusCode: 409,
          code: 'ADDRESS_LINKED_TO_OTHER_ACCOUNT',
        });
      }
      // Nothing of a failed sign-in is kept, and no order was asked for.
      expect(requests()).toEqual([...LOGINS, ...LOGINS]);

      sparkAnswer = refusal(503);
      await expect(result.current.swapOrder(keys, SPARK_REQUEST)).rejects.toBe(sparkAnswer);
    });

    // The Spark address joins no account but the one of the open session: its verification and limits count.
    it.each([
      ['the own address belongs to another account now', () => (ownAnswer = { accessToken: tokenOf(8) }), 2],
      ['the token names no account', () => (ownAnswer = { accessToken: 'none' }), 2],
      ['the open session names no account', () => (mockAuthToken = tokenOf('7')), 2],
      ['there is no session token', () => (mockAuthToken = undefined), 2],
      ['the Spark address signed in to another account', () => (sparkAnswer = { accessToken: tokenOf(8) }), 4],
    ])('orders nothing when %s', async (_, arrange, sent) => {
      arrange();
      const { result } = renderHook(() => usePasskeyDfxAccount());
      await expect(result.current.swapOrder(keys, SPARK_REQUEST)).rejects.toMatchObject({
        message: DFX_SESSION_MISMATCH,
        statusCode: 401,
      });
      expect(requests()).toEqual(LOGINS.slice(0, sent));
    });

    it('signs nothing that is not the login text of the Spark address', async () => {
      mockSign.mockImplementation(async (family: string) => {
        if (family === 'spark') throw new MismatchError('not the login text');
        return 'signature';
      });
      const { result } = renderHook(() => usePasskeyDfxAccount());
      await expect(result.current.swapOrder(keys, SPARK_REQUEST)).rejects.toThrow(DFX_LOGIN_MISMATCH);
      expect(requests()).toEqual(LOGINS.slice(0, 3));
    });

    it('signs nothing in over the session of another account', async () => {
      mockSessionAddress = 'bcrt1qother';
      const { result } = renderHook(() => usePasskeyDfxAccount());
      await expect(result.current.swapOrder(keys, SPARK_REQUEST)).rejects.toThrow(DFX_SESSION_MISMATCH);
      expect(mockCall).not.toHaveBeenCalled();
      expect(mockSign).not.toHaveBeenCalled();
    });
  });

  it('uses receive chain 0 index 0 of the ring as the DFX login address', () => {
    expect(DFX_LOGIN_INDEX).toBe(0);
    expect(dfxLoginAddress(keys)).toBe(LOGIN_ADDRESS);
    expect(bitcoinAddress).toHaveBeenCalledWith(0, 0);
  });

  it('signs the login text of the EVM address of the ring, and names a refused text', () => {
    const ring = { evm: (index: number) => ({ address: `0xevm${index}` }), bitcoinAddress } as never;
    mockSign.mockReturnValue('0xsignature');
    const { address, loginAddress, signLogin } = evmLogin(ring);
    expect(address).toBe('0xevm0');
    // The wallet's own session, the only one the address is added with.
    expect(loginAddress).toBe(LOGIN_ADDRESS);
    expect(mockSign).not.toHaveBeenCalled();
    expect(signLogin(LOGIN_TEXT)).toBe('0xsignature');
    expect(mockSignerCreated).toHaveBeenCalledWith(ring, 'stg');
    expect(mockSign).toHaveBeenCalledWith('evm', '0xevm0', LOGIN_TEXT);

    mockSign.mockImplementation(() => {
      throw new MismatchError('other text');
    });
    expect(() => signLogin('other')).toThrow(DFX_LOGIN_MISMATCH);
    mockSign.mockImplementation(() => {
      throw new Error('locked');
    });
    expect(() => signLogin(LOGIN_TEXT)).toThrow('locked');
  });

  it('signs the DFX login text with LoginAutoSigner for the bitcoin login address of the host env', async () => {
    mockSign.mockResolvedValue('bip137-signature');
    let signature: string | undefined;
    mockLogin.mockImplementation(
      async (_wallet: string, address: string, _chain: string, sign: (a: string, m: string) => Promise<string>) => {
        signature = await sign(address, LOGIN_TEXT);
      },
    );
    const { result } = renderHook(() => usePasskeyDfxAccount());

    await result.current.connect(keys, false);

    expect(mockLogin).toHaveBeenCalledWith(
      'Passkey',
      LOGIN_ADDRESS,
      'Bitcoin',
      expect.any(Function),
      undefined,
      undefined,
      false,
      undefined,
      // without another session it keeps the request that sends the session the SDK holds
      false,
    );
    expect(mockWalletEnvForHost).toHaveBeenCalledWith(window.location.hostname);
    expect(mockSignerCreated).toHaveBeenCalledWith(keys, 'stg');
    expect(mockSign).toHaveBeenCalledWith('bitcoin', LOGIN_ADDRESS, LOGIN_TEXT);
    expect(signature).toBe('bip137-signature');
  });

  it('marks the sign-ins that still run as left when the page goes, and none that ended before', async () => {
    const signs: object[] = [];
    let end: () => void = () => undefined;
    mockLogin
      .mockImplementationOnce(async (_wallet: string, _address: string, _chain: string, sign: object) => {
        signs.push(sign);
      })
      .mockImplementationOnce((_wallet: string, _address: string, _chain: string, sign: object) => {
        signs.push(sign);
        return new Promise<void>((resolve) => (end = resolve));
      });
    const { result, unmount } = renderHook(() => usePasskeyDfxAccount());

    await result.current.connect(keys, false);
    const running = result.current.connect(keys, false);
    expect(signs).toHaveLength(2);
    unmount();

    expect(isSignInLeft(signs[0])).toBe(false);
    expect(isSignInLeft(signs[1])).toBe(true);
    end();
    await running.catch(() => undefined);
  });

  // The sign-in of a page that is gone returns without a session and without an error (wallet.context.tsx, login).
  it('ends the sign-in as not confirmed when the page goes while it is on its way', async () => {
    let end: () => void = () => undefined;
    mockLogin.mockImplementationOnce(() => new Promise<void>((resolve) => (end = resolve)));
    const { result, unmount } = renderHook(() => usePasskeyDfxAccount());

    const running = result.current.connect(keys, true).catch((error: unknown) => error);
    expect(mockLogin).toHaveBeenCalledTimes(1);
    unmount();
    end();

    expect(await running).toBeInstanceOf(DfxReplaceNotConfirmed);
  });

  it('signs for the login address even when the callback names another address', async () => {
    mockSign.mockResolvedValue('bip137-signature');
    mockLogin.mockImplementation(
      async (_wallet: string, _address: string, _chain: string, sign: (a: string, m: string) => Promise<string>) =>
        sign('bcrt1qother', LOGIN_TEXT),
    );
    const { result } = renderHook(() => usePasskeyDfxAccount());

    await result.current.connect(keys, false);

    expect(mockSign).toHaveBeenCalledWith('bitcoin', LOGIN_ADDRESS, LOGIN_TEXT);
  });

  it('maps a LoginMessageMismatchError to a clear message', async () => {
    mockSign.mockRejectedValue(new MismatchError('not the login text'));
    loginSigning('some other text');
    const { result } = renderHook(() => usePasskeyDfxAccount());

    await expect(result.current.connect(keys, false)).rejects.toThrow(DFX_LOGIN_MISMATCH);
    expect(mockSign).toHaveBeenCalledWith('bitcoin', LOGIN_ADDRESS, 'some other text');
  });

  it('passes any other signer error through unchanged', async () => {
    const other = new Error('ring wiped');
    mockSign.mockRejectedValue(other);
    loginSigning(LOGIN_TEXT);
    const { result } = renderHook(() => usePasskeyDfxAccount());

    await expect(result.current.connect(keys, false)).rejects.toBe(other);
  });

  it('keeps an open DFX session of the same passkey address', async () => {
    mockLoggedIn = true;
    mockActiveWallet = 'Passkey';
    mockSessionAddress = LOGIN_ADDRESS;
    const { result } = renderHook(() => usePasskeyDfxAccount());

    await result.current.connect(keys, false);

    expect(mockLogin).not.toHaveBeenCalled();
    expect(mockSignerCreated).not.toHaveBeenCalled();
  });

  // The support pages after the merge of the DFX account: the address may belong to another account now, so the wallet
  // signs in again over its own session. Without another account's session stored on this device it replaces none and
  // asks nothing.
  it('signs in again over its own session when asked to renew it', async () => {
    mockLoggedIn = true;
    mockActiveWallet = 'Passkey';
    mockSessionAddress = LOGIN_ADDRESS;
    const { result } = renderHook(() => usePasskeyDfxAccount());

    expect(result.current.replacesSession(keys, true)).toBe(false);
    expect(mockReplacesStored).toHaveBeenLastCalledWith('Passkey', LOGIN_ADDRESS);
    await result.current.connect(keys, false, true);

    expect(mockLogin).toHaveBeenCalledTimes(1);
    expect(mockLogin.mock.calls[0][1]).toBe(LOGIN_ADDRESS);
    expect(mockLogin.mock.calls[0][6]).toBe(false);
    // the session it holds is the merged account's: the renewal goes without it
    expect(mockLogin.mock.calls[0][8]).toBe(true);
  });

  // SEC-275: another tab stored the DFX session of another account while this tab keeps the wallet's own. The renewal
  // signs in over it, so it reads the stored token like a due invitation and asks: without the yes nothing is signed in,
  // with it the sign-in replaces that session.
  it('asks before a renewal replaces the session another tab stored', async () => {
    mockLoggedIn = true;
    mockActiveWallet = 'Passkey';
    mockSessionAddress = LOGIN_ADDRESS;
    mockReplacesStored.mockReturnValue(true);
    const { result } = renderHook(() => usePasskeyDfxAccount());

    // the wallet's own session alone asks nothing; the renewal asks
    expect(result.current.replacesSession(keys)).toBe(false);
    expect(result.current.replacesSession(keys, true)).toBe(true);
    await expect(result.current.connect(keys, false, true)).rejects.toBeInstanceOf(DfxReplaceNotConfirmed);
    expect(mockLogin).not.toHaveBeenCalled();
    expect(mockSignerCreated).not.toHaveBeenCalled();
    expect(mockLogout).not.toHaveBeenCalled();

    await result.current.connect(keys, true, true);
    expect(mockLogin).toHaveBeenCalledTimes(1);
    expect(mockLogin.mock.calls[0][6]).toBe(true);
    expect(mockLogin.mock.calls[0][8]).toBe(true);
  });

  // Another sign-in began or the device stores another session by now: nothing was signed in and nothing replaced.
  it('stops like an unconfirmed replacement when the sign-in ended without signing in', async () => {
    mockLogin.mockRejectedValue(new WalletLoginError(WalletLoginErrorKind.CANCELLED, WalletLoginPhase.AUTH));
    const { result } = renderHook(() => usePasskeyDfxAccount());

    await expect(result.current.connect(keys, true)).rejects.toBeInstanceOf(DfxReplaceNotConfirmed);
    expect(mockLogin).toHaveBeenCalledTimes(1);
  });

  describe('after DFX refused a session of the wallet as ended', () => {
    const ENDED = 'dfx-session-refused';

    function refused() {
      mockLoggedIn = true;
      mockActiveWallet = 'Passkey';
      mockSessionAddress = LOGIN_ADDRESS;
      mockAuthToken = ENDED;
      const { result } = renderHook(() => usePasskeyDfxAccount());
      result.current.sessionEnded(ENDED);
      return result;
    }

    it('counts it as its own only for the page that says so, and renews it without it', async () => {
      const result = refused();
      expect(result.current.isOwnSession(keys)).toBe(false);
      expect(result.current.isOwnSession(keys, true)).toBe(true);
      expect(result.current.replacesSession(keys)).toBe(false);
      expect(mockLogin).not.toHaveBeenCalled();
      expect(mockLogout).not.toHaveBeenCalled();

      await result.current.connect(keys, false);
      expect(mockLogin).toHaveBeenCalledTimes(1);
      expect(mockLogin.mock.calls[0][6]).toBe(false);
      expect(mockLogin.mock.calls[0][8]).toBe(true);

      // The new session is another token.
      mockAuthToken = 'dfx-session-renewed';
      expect(result.current.isOwnSession(keys)).toBe(true);
      await result.current.connect(keys, false);
      expect(mockLogin).toHaveBeenCalledTimes(1);
    });

    it('asks before the renewal replaces the session another tab stored, and offers no account to add to', async () => {
      mockReplacesStored.mockReturnValue(true);
      mockUser = { accountId: 7, capabilities: { canAddLoginAddress: true } };
      const result = refused();
      expect(result.current.replacesSession(keys)).toBe(true);
      expect(result.current.accountToAddTo(keys)).toBeUndefined();
      await expect(result.current.connect(keys, false)).rejects.toBeInstanceOf(DfxReplaceNotConfirmed);
      expect(mockLogin).not.toHaveBeenCalled();
      expect(mockLogout).not.toHaveBeenCalled();
    });

    it('counts another token of the same address as its own, since only the refused one is marked', () => {
      const result = refused();
      mockAuthToken = 'dfx-session-of-the-same-address';
      expect(result.current.isOwnSession(keys)).toBe(true);
      expect(result.current.replacesSession(keys)).toBe(false);
    });

    it('does not own the session of another address, and replaces it only once the customer confirmed', async () => {
      refused();
      mockAuthToken = 'dfx-session-of-another-account';
      mockSessionAddress = 'bcrt1qother';
      const { result } = renderHook(() => usePasskeyDfxAccount());
      expect(result.current.isOwnSession(keys)).toBe(false);
      expect(result.current.isOwnSession(keys, true)).toBe(false);
      expect(result.current.replacesSession(keys)).toBe(true);
      await expect(result.current.connect(keys, false)).rejects.toBeInstanceOf(DfxReplaceNotConfirmed);
      expect(mockSignerCreated).not.toHaveBeenCalled();
      expect(mockLogin).not.toHaveBeenCalled();
      expect(mockLogout).not.toHaveBeenCalled();

      await result.current.connect(keys, true);
      expect(mockLogin).toHaveBeenCalledTimes(1);
      expect(mockLogin.mock.calls[0][6]).toBe(true);
    });
  });

  // SEC-275: over the live session of another account the sign-in replaces it, so the wallet context sends only what
  // this page load's own link brought; without a live session it replaces nothing. Replacing needs the customer's yes.
  it.each([
    ['another wallet', true, 'MetaMask', LOGIN_ADDRESS, true],
    ['another address', true, 'Passkey', 'bcrt1qother', true],
    ['no session', false, 'Passkey', LOGIN_ADDRESS, false],
    ['no session data', true, 'Passkey', undefined, true],
  ])(
    'signs in again with %s',
    async (_name, loggedIn, wallet, address: string | undefined, replacesSession: boolean) => {
      mockLoggedIn = loggedIn;
      mockActiveWallet = wallet;
      mockSessionAddress = address;
      const { result } = renderHook(() => usePasskeyDfxAccount());

      expect(result.current.replacesSession(keys)).toBe(replacesSession);
      await result.current.connect(keys, replacesSession);

      expect(mockLogin).toHaveBeenCalledTimes(1);
      expect(mockLogin.mock.calls[0][6]).toBe(replacesSession);
      // a sign-in that replaces another account's session goes without it, so the DFX API never adds the address there
      expect(mockLogin.mock.calls[0][8]).toBe(replacesSession);
    },
  );

  it.each([
    ['another wallet', 'MetaMask', LOGIN_ADDRESS],
    ['another address', 'Passkey', 'bcrt1qother'],
    ['no session data', 'Passkey', undefined],
  ])(
    'signs nothing in over the live session with %s without the customer confirming it',
    async (_name, wallet, address: string | undefined) => {
      mockLoggedIn = true;
      mockActiveWallet = wallet;
      mockSessionAddress = address;
      const { result, rerender } = renderHook(() => usePasskeyDfxAccount(true));

      // the refusal is an error of its own, so no caller goes on as after a sign-in
      await expect(result.current.connect(keys, false)).rejects.toBeInstanceOf(DfxReplaceNotConfirmed);

      // nothing signed, sent or ended: the other account stays signed in, and the invitation stays due
      expect(mockLogin).not.toHaveBeenCalled();
      expect(mockSignerCreated).not.toHaveBeenCalled();
      expect(mockSign).not.toHaveBeenCalled();
      expect(mockLogout).not.toHaveBeenCalled();
      rerender();
      expect(result.current.invitationPending).toBe(true);
    },
  );

  // Another tab signed in by mail after this tab loaded: this tab's SDK state still has no session, the stored token is
  // another account's. The check reads the store at the call and asks; connect refuses without the yes.
  it('replaces the session another tab stored, which this tab does not see', async () => {
    mockReplacesStored.mockReturnValue(true);
    const { result } = renderHook(() => usePasskeyDfxAccount());

    expect(result.current.replacesSession(keys)).toBe(true);
    expect(mockReplacesStored).toHaveBeenLastCalledWith('Passkey', LOGIN_ADDRESS);
    await expect(result.current.connect(keys, false)).rejects.toBeInstanceOf(DfxReplaceNotConfirmed);
    expect(mockLogin).not.toHaveBeenCalled();

    await result.current.connect(keys, true);
    expect(mockLogin).toHaveBeenCalledTimes(1);
    expect(mockLogin.mock.calls[0][6]).toBe(true);
    expect(mockLogin.mock.calls[0][8]).toBe(true);
  });

  it("does not ask over the wallet's own session in this tab unless an invitation is due", async () => {
    mockLoggedIn = true;
    mockActiveWallet = 'Passkey';
    mockSessionAddress = LOGIN_ADDRESS;
    // another tab stored another account's session meanwhile; this tab keeps its own and signs nothing in
    mockReplacesStored.mockReturnValue(true);
    const own = renderHook(() => usePasskeyDfxAccount());
    expect(own.result.current.replacesSession(keys)).toBe(false);
    await own.result.current.connect(keys, false);
    expect(mockLogin).not.toHaveBeenCalled();

    // a due invitation signs in again, which would replace the stored session: it asks
    const invited = renderHook(() => usePasskeyDfxAccount(true));
    expect(invited.result.current.replacesSession(keys)).toBe(true);
    await expect(invited.result.current.connect(keys, false)).rejects.toBeInstanceOf(DfxReplaceNotConfirmed);
    expect(mockLogin).not.toHaveBeenCalled();
  });

  it("replaces no session over the wallet's own or without a live one", () => {
    const { result, rerender } = renderHook(() => usePasskeyDfxAccount());
    expect(result.current.replacesSession(keys)).toBe(false);

    mockLoggedIn = true;
    mockActiveWallet = 'Passkey';
    mockSessionAddress = LOGIN_ADDRESS;
    rerender();
    expect(result.current.replacesSession(keys)).toBe(false);
  });

  // A wallet DFX does not know, over the live session of another account that may take its address.
  describe('adding the wallet to the signed-in account', () => {
    // An unsigned JWT that names account 7.
    const MAIL_SESSION = `x.${Buffer.from(JSON.stringify({ account: 7 })).toString('base64url')}.x`;

    function mailSession(): void {
      mockLoggedIn = true;
      mockActiveWallet = 'Mail';
      mockAuthToken = MAIL_SESSION;
      localStorage.setItem('dfx.authenticationToken', MAIL_SESSION);
      mockUser = { accountId: 7, mail: 'jane@example.com', capabilities: { canAddLoginAddress: true } };
    }

    it('offers the signed-in account only where the sign-in would replace its session', () => {
      mailSession();
      const { result, rerender } = renderHook(() => usePasskeyDfxAccount());
      expect(result.current.accountToAddTo(keys)).toMatchObject({
        accountId: 7,
        token: MAIL_SESSION,
        hint: 'j***@example.com',
      });

      // the wallet's own session: nothing is replaced, so nothing is asked
      mockActiveWallet = 'Passkey';
      mockSessionAddress = LOGIN_ADDRESS;
      rerender();
      expect(result.current.accountToAddTo(keys)).toBeUndefined();
    });

    // The invitation opens the wallet's own account, as before.
    it('offers no account while an invitation is due', () => {
      mailSession();
      const { result } = renderHook(() => usePasskeyDfxAccount(true));
      expect(result.current.replacesSession(keys)).toBe(true);
      expect(result.current.accountToAddTo(keys)).toBeUndefined();
    });

    it('offers no account without the permission of the DFX API', () => {
      mailSession();
      mockUser = { accountId: 7, mail: 'jane@example.com' };
      const { result } = renderHook(() => usePasskeyDfxAccount());
      expect(result.current.accountToAddTo(keys)).toBeUndefined();
    });

    it('asks DFX for the address with the login text signed on the device and signs nothing in', async () => {
      mailSession();
      mockSign.mockResolvedValue('bip137-signature');
      mockCall.mockResolvedValueOnce({ message: LOGIN_TEXT }).mockResolvedValueOnce({ known: false });
      const { result } = renderHook(() => usePasskeyDfxAccount());

      await expect(result.current.isAddressKnown(keys)).resolves.toBe(false);

      expect(mockSign).toHaveBeenCalledWith('bitcoin', LOGIN_ADDRESS, LOGIN_TEXT);
      expect(mockCall).toHaveBeenLastCalledWith(
        expect.objectContaining({ data: { address: LOGIN_ADDRESS, signature: 'bip137-signature' }, token: false }),
      );
      expect(mockLogin).not.toHaveBeenCalled();
    });

    it('signs in with exactly the account shown and only the own link of this page load', async () => {
      mailSession();
      mockSign.mockResolvedValue('bip137-signature');
      loginSigning(LOGIN_TEXT);
      const { result } = renderHook(() => usePasskeyDfxAccount());
      const account = result.current.accountToAddTo(keys);
      if (!account) throw new Error('no account offered');

      await result.current.addToAccount(keys, account);

      expect(mockLogin.mock.calls).toEqual([
        [
          'Passkey',
          LOGIN_ADDRESS,
          'Bitcoin',
          expect.any(Function),
          undefined,
          undefined,
          true,
          undefined,
          false,
          account,
        ],
      ]);
      expect(mockSign).toHaveBeenCalledWith('bitcoin', LOGIN_ADDRESS, LOGIN_TEXT);
    });

    it.each<[AddToAccountRefusal, boolean, RegExp]>([
      ['session-changed', false, /login changed or ended/],
      ['session-changed', true, /login changed or ended/],
      ['account-merged', true, /merged with another one/],
      ['address-linked', true, /already belongs to another DFX account/],
      ['not-allowed', true, /cannot be added/],
    ])('says why the account did not take the wallet: %s (by the API: %s)', async (reason, byApi, text) => {
      mailSession();
      mockLogin.mockRejectedValue(new AddToAccountRefused(reason, byApi));
      const { result } = renderHook(() => usePasskeyDfxAccount());
      const account = result.current.accountToAddTo(keys);
      if (!account) throw new Error('no account offered');

      const refused = await result.current.addToAccount(keys, account).catch((error: unknown) => error);

      expect(refused).toBeInstanceOf(DfxAddRefused);
      expect((refused as DfxAddRefused).notice).toMatch(text);
      // one sign-in, never a second one for a separate account
      expect(mockLogin).toHaveBeenCalledTimes(1);
      // a session the API refused is not offered again; one that only changed here may be
      expect(result.current.accountToAddTo(keys) === undefined).toBe(byApi);

      // remembered for this page load, also by another page of the wallet, until the customer cancels or it signs in
      const { result: page } = renderHook(() => usePasskeyDfxAccount());
      expect(page.current.failedAdd(keys)?.notice).toMatch(text);
      page.current.forgetFailedAdd(keys);
      expect(result.current.failedAdd(keys)).toBeUndefined();
    });

    it('says that the login changed when the sign-in ended without signing in', async () => {
      mailSession();
      mockLogin.mockRejectedValue(new WalletLoginError(WalletLoginErrorKind.CANCELLED, WalletLoginPhase.AUTH));
      const { result } = renderHook(() => usePasskeyDfxAccount());
      const account = result.current.accountToAddTo(keys);
      if (!account) throw new Error('no account offered');

      const refused = await result.current.addToAccount(keys, account).catch((error: unknown) => error);

      expect(refused).toBeInstanceOf(DfxAddRefused);
      expect((refused as DfxAddRefused).notice).toMatch(/login changed or ended/);
      expect(mockLogin).toHaveBeenCalledTimes(1);
      expect(result.current.failedAdd(keys)?.notice).toMatch(/login changed or ended/);
      // the session only changed here: the account may be offered again
      expect(result.current.accountToAddTo(keys)).toBeDefined();
      result.current.forgetFailedAdd(keys);
    });

    // The sign-in of a page that is gone returns without a session and without an error (wallet.context.tsx, login).
    it('says that the login changed when the page goes while the sign-in is on its way', async () => {
      mailSession();
      let end: () => void = () => undefined;
      mockLogin.mockImplementationOnce(() => new Promise<void>((resolve) => (end = resolve)));
      const { result, unmount } = renderHook(() => usePasskeyDfxAccount());
      const account = result.current.accountToAddTo(keys);
      if (!account) throw new Error('no account offered');

      const running = result.current.addToAccount(keys, account).catch((error: unknown) => error);
      unmount();
      end();
      const refused = await running;

      expect(refused).toBeInstanceOf(DfxAddRefused);
      expect((refused as DfxAddRefused).notice).toMatch(/login changed or ended/);
      expect(result.current.failedAdd(keys)?.notice).toMatch(/login changed or ended/);
      result.current.forgetFailedAdd(keys);
    });

    it.each(['connect', 'addToAccount'] as const)('forgets a refusal once %s signed in', async (signIn) => {
      mailSession();
      mockLogin.mockRejectedValueOnce(new AddToAccountRefused('session-changed', false));
      const { result } = renderHook(() => usePasskeyDfxAccount());
      const account = result.current.accountToAddTo(keys);
      if (!account) throw new Error('no account offered');
      await expect(result.current.addToAccount(keys, account)).rejects.toBeInstanceOf(DfxAddRefused);

      // a failure in between keeps it
      mockLogin.mockRejectedValueOnce(new Error('down'));
      await expect(result.current.connect(keys, true)).rejects.toThrow('down');
      expect(result.current.failedAdd(keys)).toBeDefined();

      await (signIn === 'connect' ? result.current.connect(keys, true) : result.current.addToAccount(keys, account));
      expect(result.current.failedAdd(keys)).toBeUndefined();
    });

    it.each([
      ['an account that is being changed', { statusCode: 409, code: 'ACCOUNT_UPDATE_IN_PROGRESS' }],
      ['too many requests', { statusCode: 429 }],
      ['no connection', { statusCode: 0 }],
      ['a failed request', { statusCode: 503 }],
    ])('remembers the chosen account without a reason after %s, and offers it again', async (_name, failure) => {
      mailSession();
      mockLogin.mockRejectedValueOnce(failure);
      const { result } = renderHook(() => usePasskeyDfxAccount());
      const account = result.current.accountToAddTo(keys);
      if (!account) throw new Error('no account offered');
      await expect(result.current.addToAccount(keys, account)).rejects.toBe(failure);

      expect(result.current.failedAdd(keys)).toEqual({ notice: undefined });
      expect(result.current.accountToAddTo(keys)).toMatchObject({ accountId: 7 });
      await result.current.addToAccount(keys, account);
      expect(result.current.failedAdd(keys)).toBeUndefined();
    });

    it('waits for the user of the open session, but not while an invitation is due', async () => {
      mailSession();
      mockUser = undefined;
      mockUserLoading = true;
      const invited = renderHook(() => usePasskeyDfxAccount(true));
      await invited.result.current.accountLoaded();

      const { result, rerender } = renderHook(() => usePasskeyDfxAccount());
      const loaded = jest.fn();
      const waiting = result.current.accountLoaded().then(loaded);
      await Promise.resolve();
      expect(loaded).not.toHaveBeenCalled();
      mockUserLoading = false;
      rerender();
      await waiting;
      expect(loaded).toHaveBeenCalledTimes(1);
    });

    it('passes a failure that says nothing about the account through', async () => {
      mailSession();
      const down = { statusCode: 503 };
      mockLogin.mockRejectedValue(down);
      const { result } = renderHook(() => usePasskeyDfxAccount());
      const account = result.current.accountToAddTo(keys);
      if (!account) throw new Error('no account offered');

      await expect(result.current.addToAccount(keys, account)).rejects.toBe(down);
      expect(result.current.accountToAddTo(keys)).toBeDefined();
    });
  });

  describe('sessionHistoryGrant', () => {
    // The grant bound right after the login, as passkey-desk's openDfx does.
    function boundGrant(): () => Promise<{ credential: string; revoke: () => Promise<void> }> {
      const { result } = renderHook(() => usePasskeyDfxAccount());
      const grant = result.current.sessionHistoryGrant();
      if (!grant) throw new Error('no grant bound');
      return grant;
    }

    it('binds no grant while no DFX session is open and asks DFX for nothing', () => {
      mockAuthToken = undefined;
      const { result } = renderHook(() => usePasskeyDfxAccount());

      expect(result.current.sessionHistoryGrant()).toBeUndefined();
      expect(mockCall).not.toHaveBeenCalled();
    });

    it('asks the DFX API for the history credential with the DFX session of the login, without a second login', async () => {
      mockCall.mockResolvedValueOnce(ISSUED);
      const grant = boundGrant();
      // Binding asks for nothing; the grant asks once it runs.
      expect(mockCall).not.toHaveBeenCalled();

      await expect(grant()).resolves.toMatchObject({ credential: CREDENTIAL });

      // No login and no body: the token is the DFX session the login opened, and a 401 does not clear that session.
      expect(mockLogin).not.toHaveBeenCalled();
      expect(mockSign).not.toHaveBeenCalled();
      expect(mockCall).toHaveBeenCalledTimes(1);
      expect(mockCall).toHaveBeenCalledWith(POST_GRANT);
      expect(HISTORY_GRANT_PATH).toBe('historyGrant');
      expect(bitcoinAddress).not.toHaveBeenCalled();
    });

    it('asks DFX for nothing once another DFX session is open than the one of the login', async () => {
      const grant = boundGrant();
      mockAuthToken = 'dfx-session-of-another-wallet';

      await expect(grant()).rejects.toThrow(HISTORY_GRANT_SESSION_CHANGED);

      expect(mockCall).not.toHaveBeenCalled();
    });

    it('asks DFX for nothing once the DFX session of the login was closed', async () => {
      const grant = boundGrant();
      mockAuthToken = undefined;

      await expect(grant()).rejects.toThrow(HISTORY_GRANT_SESSION_CHANGED);

      expect(mockCall).not.toHaveBeenCalled();
    });

    it('revokes exactly the issued grant with the DFX session of the login, also after another session opened', async () => {
      mockCall.mockResolvedValueOnce(ISSUED);
      mockCall.mockResolvedValueOnce(undefined);
      const issued = await boundGrant()();
      mockAuthToken = 'dfx-session-of-another-wallet';

      await expect(issued.revoke()).resolves.toBeUndefined();

      expect(mockCall).toHaveBeenCalledTimes(2);
      expect(mockCall).toHaveBeenLastCalledWith(DELETE_GRANT_7);
      expect(mockLogin).not.toHaveBeenCalled();
    });

    it.each([
      ['no token', { id: 7 }],
      ['a token that is no string', { id: 7, token: 42 }],
      ['a token of another kind', { id: 7, token: 'eyJhbGciOiJIUzI1NiJ9.jwt.of-the-session' }],
      ['a token of the wrong length', { id: 7, token: 'dfxh_short' }],
    ])('refuses %s and revokes the grant DFX issued', async (_name, answer) => {
      mockCall.mockResolvedValueOnce(answer);
      mockCall.mockResolvedValueOnce(undefined);

      await expect(boundGrant()()).rejects.toThrow(HISTORY_GRANT_INVALID);

      expect(mockCall).toHaveBeenCalledTimes(2);
      expect(mockCall).toHaveBeenNthCalledWith(1, POST_GRANT);
      expect(mockCall).toHaveBeenNthCalledWith(2, DELETE_GRANT_7);
    });

    it('refuses an answer without a credential also when its revocation fails', async () => {
      mockCall.mockResolvedValueOnce({ id: 7 });
      mockCall.mockRejectedValueOnce(new Error('DFX down'));

      await expect(boundGrant()()).rejects.toThrow(HISTORY_GRANT_INVALID);

      expect(mockCall).toHaveBeenLastCalledWith(DELETE_GRANT_7);
    });

    it.each([
      ['no answer', undefined],
      ['no id', { token: CREDENTIAL }],
      ['an id that is no number', { id: '7', token: CREDENTIAL }],
      ['an id that is no whole number', { id: 7.5, token: CREDENTIAL }],
      ['an id that is not positive', { id: 0, token: CREDENTIAL }],
      ['the old answer shape', { credential: CREDENTIAL }],
    ])('refuses %s and has no grant to revoke', async (_name, answer) => {
      mockCall.mockResolvedValue(answer);

      await expect(boundGrant()()).rejects.toThrow(HISTORY_GRANT_INVALID);

      expect(mockCall).toHaveBeenCalledTimes(1);
      expect(mockCall).toHaveBeenCalledWith(POST_GRANT);
    });

    it('passes a failure of the DFX API through', async () => {
      const refused = { statusCode: 403, message: 'Forbidden' };
      mockCall.mockRejectedValue(refused);

      await expect(boundGrant()()).rejects.toBe(refused);
      expect(mockCall).toHaveBeenCalledTimes(1);
    });
  });

  it("knows the open DFX session as the wallet's own only for its login address through the passkey wallet", () => {
    mockLoggedIn = true;
    mockActiveWallet = 'Passkey';
    mockSessionAddress = LOGIN_ADDRESS;
    const { result } = renderHook(() => usePasskeyDfxAccount());
    expect(result.current.isOwnSession(keys)).toBe(true);
    expect(bitcoinAddress).toHaveBeenLastCalledWith(0, DFX_LOGIN_INDEX);
  });

  it.each([
    ['another wallet', true, 'MetaMask', LOGIN_ADDRESS],
    ['another address', true, 'Passkey', 'bcrt1qother'],
    ['no session', false, 'Passkey', LOGIN_ADDRESS],
    ['no session data', true, 'Passkey', undefined],
  ])("does not take a DFX session with %s as the wallet's own", (_name, loggedIn, wallet, address) => {
    mockLoggedIn = loggedIn;
    mockActiveWallet = wallet;
    mockSessionAddress = address;
    const { result } = renderHook(() => usePasskeyDfxAccount());
    expect(result.current.isOwnSession(keys)).toBe(false);
  });

  it('ends only the DFX session of the passkey wallet', async () => {
    const { result, rerender } = renderHook(() => usePasskeyDfxAccount());
    mockActiveWallet = 'MetaMask';
    rerender();
    await result.current.disconnect();
    expect(mockLogout).not.toHaveBeenCalled();

    mockActiveWallet = 'Passkey';
    rerender();
    await result.current.disconnect();
    expect(mockLogout).toHaveBeenCalledTimes(1);
  });

  it('has an invitation pending for an invitation link, also over an open DFX session of another account', () => {
    let invitation = false;
    const { result, rerender } = renderHook(() => usePasskeyDfxAccount(invitation));
    expect(result.current.invitationPending).toBe(false);

    invitation = true;
    rerender();
    expect(result.current.invitationPending).toBe(true);

    // a mail sign-in or a launch opened a session of another account: the passkey wallet's account still lacks it
    mockLoggedIn = true;
    mockActiveWallet = 'Mail';
    rerender();
    expect(result.current.invitationPending).toBe(true);
  });

  it("signs in once for a due invitation also over the passkey wallet's own open session, then keeps it", async () => {
    mockLoggedIn = true;
    mockActiveWallet = 'Passkey';
    mockSessionAddress = LOGIN_ADDRESS;
    mockLogin.mockResolvedValue(undefined);
    const { result, rerender } = renderHook(() => usePasskeyDfxAccount(true));

    // the session was opened before the link: it did not carry the invitation
    await result.current.connect(keys, false);
    expect(mockLogin).toHaveBeenCalledTimes(1);
    // its own session: the sign-in replaces no other account's (SEC-275)
    expect(mockLogin.mock.calls[0][6]).toBe(false);

    rerender();
    expect(result.current.invitationPending).toBe(false);
    await result.current.connect(keys, false);
    expect(mockLogin).toHaveBeenCalledTimes(1);
  });

  it('keeps the invitation due when its sign-in fails', async () => {
    mockLogin.mockRejectedValue(new Error('down'));
    const { result, rerender } = renderHook(() => usePasskeyDfxAccount(true));

    await expect(result.current.connect(keys, false)).rejects.toThrow('down');

    rerender();
    expect(result.current.invitationPending).toBe(true);
  });
});
