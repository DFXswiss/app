const mockLogin = jest.fn();
const mockLogout = jest.fn();
const mockSign = jest.fn();
const mockSignerCreated = jest.fn();
const mockWalletEnvForHost = jest.fn();
let mockActiveWallet: string | undefined;
let mockLoggedIn = false;
let mockSessionAddress: string | undefined;

jest.mock('@dfx.swiss/react', () => ({
  Blockchain: { BITCOIN: 'Bitcoin' },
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
  usePasskeyDfxAccount,
} from '../components/home/wallet/passkey-dfx-account';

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
    await result.current.connect(keys);
    expect(mockLogin).toHaveBeenCalledTimes(1);

    rerender();
    expect(result.current.invitationPending).toBe(false);
    await result.current.connect(keys);
    expect(mockLogin).toHaveBeenCalledTimes(1);
  });

  it('keeps the invitation due when its sign-in fails', async () => {
    mockLogin.mockRejectedValue(new Error('down'));
    const { result, rerender } = renderHook(() => usePasskeyDfxAccount(true));

    await expect(result.current.connect(keys)).rejects.toThrow('down');

    rerender();
    expect(result.current.invitationPending).toBe(true);
  });
});
