const mockLogin = jest.fn();
const mockLogout = jest.fn();
const mockSign = jest.fn();
const mockSignerCreated = jest.fn();
const mockWalletEnvForHost = jest.fn();
let mockActiveWallet: string | undefined;
let mockLoggedIn = false;
let mockSessionAddress: string | undefined;

const mockCall = jest.fn();

jest.mock('@dfx.swiss/react', () => ({
  Blockchain: { BITCOIN: 'Bitcoin' },
  useApi: () => ({ call: mockCall }),
  useAuthContext: () => ({ session: mockSessionAddress ? { address: mockSessionAddress } : undefined }),
  useSessionContext: () => ({ isLoggedIn: mockLoggedIn, logout: mockLogout }),
}));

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
  return { LoginAutoSigner, LoginMessageMismatchError };
});

jest.mock('../components/home/wallet/passkey-host', () => ({
  walletEnvForHost: (hostname: unknown) => mockWalletEnvForHost(hostname),
}));

jest.mock('../contexts/wallet.context', () => ({
  WalletType: { PASSKEY: 'Passkey', META_MASK: 'MetaMask' },
  useWalletContext: () => ({ login: mockLogin, activeWallet: mockActiveWallet }),
}));

import { LoginMessageMismatchError } from '@dfx.swiss/wallet';
import { renderHook } from '@testing-library/react';
import {
  DFX_LOGIN_INDEX,
  DFX_LOGIN_MISMATCH,
  dfxLoginAddress,
  HISTORY_GRANT_INVALID,
  HISTORY_GRANT_PATH,
  usePasskeyDfxAccount,
} from '../components/home/wallet/passkey-dfx-account';

const CREDENTIAL = `dfxh_${'a-_9'.repeat(10)}xyz`;

// KeyRing double: bitcoinAddress(chain, index) returns { address }. The implementation is (re)set in
// beforeEach, because react-scripts sets resetMocks:true, which wipes implementations before each test.
const loginAddressOf = (chain: number, index: number) => ({ address: `bcrt1qlogin${chain}-${index}` });
const bitcoinAddress = jest.fn(loginAddressOf);
const keys = { bitcoinAddress } as never;
const LOGIN_ADDRESS = 'bcrt1qlogin0-0';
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
  });

  it('uses receive chain 0 index 0 of the ring as the DFX login address', () => {
    expect(DFX_LOGIN_INDEX).toBe(0);
    expect(dfxLoginAddress(keys)).toBe(LOGIN_ADDRESS);
    expect(bitcoinAddress).toHaveBeenCalledWith(0, 0);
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

    await result.current.connect(keys);

    expect(mockLogin).toHaveBeenCalledWith('Passkey', LOGIN_ADDRESS, 'Bitcoin', expect.any(Function));
    expect(mockWalletEnvForHost).toHaveBeenCalledWith(window.location.hostname);
    expect(mockSignerCreated).toHaveBeenCalledWith(keys, 'stg');
    expect(mockSign).toHaveBeenCalledWith('bitcoin', LOGIN_ADDRESS, LOGIN_TEXT);
    expect(signature).toBe('bip137-signature');
  });

  it('signs for the login address even when the callback names another address', async () => {
    mockSign.mockResolvedValue('bip137-signature');
    mockLogin.mockImplementation(
      async (_wallet: string, _address: string, _chain: string, sign: (a: string, m: string) => Promise<string>) =>
        sign('bcrt1qother', LOGIN_TEXT),
    );
    const { result } = renderHook(() => usePasskeyDfxAccount());

    await result.current.connect(keys);

    expect(mockSign).toHaveBeenCalledWith('bitcoin', LOGIN_ADDRESS, LOGIN_TEXT);
  });

  it('maps a LoginMessageMismatchError to a clear message', async () => {
    mockSign.mockRejectedValue(new MismatchError('not the login text'));
    loginSigning('some other text');
    const { result } = renderHook(() => usePasskeyDfxAccount());

    await expect(result.current.connect(keys)).rejects.toThrow(DFX_LOGIN_MISMATCH);
    expect(mockSign).toHaveBeenCalledWith('bitcoin', LOGIN_ADDRESS, 'some other text');
  });

  it('passes any other signer error through unchanged', async () => {
    const other = new Error('ring wiped');
    mockSign.mockRejectedValue(other);
    loginSigning(LOGIN_TEXT);
    const { result } = renderHook(() => usePasskeyDfxAccount());

    await expect(result.current.connect(keys)).rejects.toBe(other);
  });

  it('keeps an open DFX session of the same passkey address', async () => {
    mockLoggedIn = true;
    mockActiveWallet = 'Passkey';
    mockSessionAddress = LOGIN_ADDRESS;
    const { result } = renderHook(() => usePasskeyDfxAccount());

    await result.current.connect(keys);

    expect(mockLogin).not.toHaveBeenCalled();
    expect(mockSignerCreated).not.toHaveBeenCalled();
  });

  it.each([
    ['another wallet', true, 'MetaMask', LOGIN_ADDRESS],
    ['another address', true, 'Passkey', 'bcrt1qother'],
    ['no session', false, 'Passkey', LOGIN_ADDRESS],
    ['no session data', true, 'Passkey', undefined],
  ])('signs in again with %s', async (_name, loggedIn, wallet, address: string | undefined) => {
    mockLoggedIn = loggedIn;
    mockActiveWallet = wallet;
    mockSessionAddress = address;
    const { result } = renderHook(() => usePasskeyDfxAccount());

    await result.current.connect(keys);

    expect(mockLogin).toHaveBeenCalledTimes(1);
  });

  describe('grantHistory', () => {
    it('signs in to DFX first, then asks the DFX API for the history credential with the DFX session only', async () => {
      mockSign.mockResolvedValue('bip137-signature');
      loginSigning(LOGIN_TEXT);
      const order: string[] = [];
      mockLogin.mockImplementationOnce(async () => order.push('login'));
      mockCall.mockImplementationOnce(async () => {
        order.push('grant');
        return { credential: CREDENTIAL };
      });
      const { result } = renderHook(() => usePasskeyDfxAccount());

      await expect(result.current.grantHistory(keys)).resolves.toBe(CREDENTIAL);

      expect(order).toEqual(['login', 'grant']);
      // No body and no token of its own: the SDK adds the DFX session. Neither the keys nor anything of them go along.
      expect(mockCall).toHaveBeenCalledWith({ url: HISTORY_GRANT_PATH, method: 'POST' });
      expect(HISTORY_GRANT_PATH).toBe('history-grant');
      expect(bitcoinAddress).toHaveBeenCalledWith(0, 0);
      expect(JSON.stringify(mockCall.mock.calls)).not.toContain(LOGIN_ADDRESS);
    });

    it('keeps an open DFX session of the same passkey address', async () => {
      mockLoggedIn = true;
      mockActiveWallet = 'Passkey';
      mockSessionAddress = LOGIN_ADDRESS;
      mockCall.mockResolvedValue({ credential: CREDENTIAL });
      const { result } = renderHook(() => usePasskeyDfxAccount());

      await expect(result.current.grantHistory(keys)).resolves.toBe(CREDENTIAL);
      expect(mockLogin).not.toHaveBeenCalled();
    });

    it('asks for no credential when the DFX login fails', async () => {
      mockLogin.mockRejectedValue(new Error('Signature rejected'));
      const { result } = renderHook(() => usePasskeyDfxAccount());

      await expect(result.current.grantHistory(keys)).rejects.toThrow('Signature rejected');
      expect(mockCall).not.toHaveBeenCalled();
    });

    it.each([
      ['no answer', undefined],
      ['no credential', {}],
      ['a credential that is no string', { credential: 42 }],
      ['a credential of another kind', { credential: 'eyJhbGciOiJIUzI1NiJ9.jwt.of-the-session' }],
      ['a credential of the wrong length', { credential: 'dfxh_short' }],
    ])('refuses %s', async (_name, answer) => {
      mockLogin.mockResolvedValue(undefined);
      mockCall.mockResolvedValue(answer);
      const { result } = renderHook(() => usePasskeyDfxAccount());

      await expect(result.current.grantHistory(keys)).rejects.toThrow(HISTORY_GRANT_INVALID);
    });

    it('passes a failure of the DFX API through', async () => {
      mockLogin.mockResolvedValue(undefined);
      const refused = { statusCode: 403, message: 'Forbidden' };
      mockCall.mockRejectedValue(refused);
      const { result } = renderHook(() => usePasskeyDfxAccount());

      await expect(result.current.grantHistory(keys)).rejects.toBe(refused);
    });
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
});
