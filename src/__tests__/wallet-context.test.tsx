import { PropsWithChildren } from 'react';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';

const mockNavigate = jest.fn();
const mockLogout = jest.fn();
const mockAuthenticate = jest.fn();
const mockUpdateSession = jest.fn();
const mockGetSignInfo = jest.fn();
const mockAuthenticateWithChallenge = jest.fn();
const mockReadBalances = jest.fn();
const mockAddSpecialCode = jest.fn();
const mockReloadUser = jest.fn();
const mockGetWalletType = jest.fn();
const mockStoredWalletGet = jest.fn();
const mockStoredWalletSet = jest.fn();
const mockStoredWalletRemove = jest.fn();
const mockJwtDecode = jest.fn();
const mockBrowserLang = jest.fn();

let mockSessionInitialized = true;
let mockLoggedIn = false;
let mockParamsInitialized = true;
let mockAppParams: Record<string, string | undefined> = {};
let mockIsWidget = false;

jest.mock('@dfx.swiss/react', () => ({
  Blockchain: {
    BITCOIN: 'Bitcoin',
    LIGHTNING: 'Lightning',
    ETHEREUM: 'Ethereum',
    ARBITRUM: 'Arbitrum',
    OPTIMISM: 'Optimism',
    POLYGON: 'Polygon',
    BASE: 'Base',
    GNOSIS: 'Gnosis',
    HAQQ: 'Haqq',
    BINANCE_SMART_CHAIN: 'BinanceSmartChain',
    CITREA: 'Citrea',
    CITREA_TESTNET: 'CitreaTestnet',
    SEPOLIA: 'Sepolia',
    SPARK: 'Spark',
    ARKADE: 'Arkade',
    FIRO: 'Firo',
    MONERO: 'Monero',
    ZANO: 'Zano',
    INTERNET_COMPUTER: 'InternetComputer',
    CARDANO: 'Cardano',
    ARWEAVE: 'Arweave',
    SOLANA: 'Solana',
    TRON: 'Tron',
  },
  Utils: {
    isJwt: (token: string) => token.startsWith('jwt.'),
  },
  useApiSession: () => ({ updateSession: mockUpdateSession }),
  useSessionContext: () => ({
    isInitialized: mockSessionInitialized,
    isLoggedIn: mockLoggedIn,
    logout: mockLogout,
    authenticate: mockAuthenticate,
  }),
  useUserContext: () => ({ addSpecialCode: mockAddSpecialCode, reloadUser: mockReloadUser }),
}));

jest.mock('@dfx.swiss/react/dist/definitions/auth', () => ({
  AuthWalletType: {
    METAMASK: 'MetaMask',
    RABBY: 'Rabby',
    WALLET_BROWSER: 'WalletBrowser',
    LEDGER: 'Ledger',
    BIT_BOX: 'BitBox',
    TREZOR: 'Trezor',
    CLI: 'Cli',
    DFX_TARO: 'DfxTaro',
    WALLET_CONNECT: 'WalletConnect',
    PHANTOM: 'Phantom',
    TRUST: 'Trust',
    TRON_LINK: 'TronLink',
  },
}));

jest.mock('browser-lang', () => ({ __esModule: true, default: (options: unknown) => mockBrowserLang(options) }));
jest.mock('jwt-decode', () => ({ jwtDecode: (token: string) => mockJwtDecode(token) }));

jest.mock('../hooks/store.hook', () => ({
  useStore: () => ({
    activeWallet: {
      get: () => mockStoredWalletGet(),
      set: mockStoredWalletSet,
      remove: mockStoredWalletRemove,
    },
  }),
}));

jest.mock('../hooks/wallets/metamask.hook', () => ({
  WalletType: { RABBY: 'Rabby', META_MASK: 'MetaMask', IN_APP_BROWSER: 'InAppBrowser' },
  useMetaMask: () => ({ getWalletType: () => mockGetWalletType() }),
}));

jest.mock('../contexts/app-handling.context', () => ({
  useAppHandlingContext: () => ({
    isInitialized: mockParamsInitialized,
    params: mockAppParams,
    isWidget: mockIsWidget,
  }),
}));

jest.mock('../contexts/balance.context', () => ({
  useBalanceContext: () => ({ readBalances: mockReadBalances }),
}));

jest.mock('../hooks/sign-in-challenge.hook', () => ({
  signsStaticMessage: jest.requireActual('../hooks/sign-in-challenge.hook').signsStaticMessage,
  useSignInChallenge: () => ({ getSignInfo: mockGetSignInfo, authenticate: mockAuthenticateWithChallenge }),
}));

import { Blockchain } from '@dfx.swiss/react';
import type { Router } from '@remix-run/router';
import { supportsBlockchain, useWalletContext, WalletContextProvider, WalletType } from '../contexts/wallet.context';

const router = { navigate: mockNavigate } as unknown as Router;
const SESSION_KEY = 'dfx.authenticationToken';
const CHALLENGE = 'sign this_Valid_until:_2026-12-04T10:05:00.000Z_Nonce:_abc';

function wrapper({ children }: PropsWithChildren): JSX.Element {
  return <WalletContextProvider router={router}>{children}</WalletContextProvider>;
}

function renderWallet() {
  return renderHook(() => useWalletContext(), { wrapper });
}

async function ready() {
  const rendered = renderWallet();
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  return rendered;
}

function reset(): void {
  jest.clearAllMocks();
  mockSessionInitialized = true;
  mockLoggedIn = false;
  mockParamsInitialized = true;
  mockAppParams = {};
  mockIsWidget = false;
  sessionStorage.clear();
  mockStoredWalletGet.mockReturnValue(undefined);
  mockBrowserLang.mockReturnValue('en');
  mockAuthenticate.mockResolvedValue('session-token');
  mockGetSignInfo.mockResolvedValue({ message: 'sign this' });
  mockAuthenticateWithChallenge.mockResolvedValue('challenge-session');
  mockJwtDecode.mockReturnValue({ account: 7 });
  mockAddSpecialCode.mockResolvedValue(undefined);
}

beforeEach(reset);

describe('supportsBlockchain', () => {
  it('accepts any blockchain for a wallet without a restriction', () => {
    expect(supportsBlockchain(WalletType.MAIL, Blockchain.BITCOIN)).toBe(true);
    expect(supportsBlockchain(WalletType.ADDRESS, Blockchain.ETHEREUM)).toBe(true);
  });

  it('accepts a supported blockchain and rejects an unsupported one', () => {
    expect(supportsBlockchain(WalletType.LEDGER_BTC, Blockchain.BITCOIN)).toBe(true);
    expect(supportsBlockchain(WalletType.LEDGER_BTC, Blockchain.ETHEREUM)).toBe(false);
    expect(supportsBlockchain(WalletType.META_MASK, Blockchain.ETHEREUM)).toBe(true);
  });
});

describe('useWalletContext', () => {
  it('returns undefined outside the provider', () => {
    const { result } = renderHook(() => useWalletContext());
    expect(result.current).toBeUndefined();
  });
});

describe('WalletContextProvider initialisation', () => {
  it('keeps a stored wallet type that is still known', async () => {
    mockLoggedIn = true;
    mockStoredWalletGet.mockReturnValue('MetaMask');
    const { result } = await ready();

    expect(mockStoredWalletGet).toHaveBeenCalled();
    expect(result.current.activeWallet).toBe(WalletType.META_MASK);
    expect(result.current.isInitialized).toBe(true);
  });

  it('discards a stored wallet type that is no longer known', async () => {
    mockLoggedIn = true;
    mockStoredWalletGet.mockReturnValue('Alby');
    const { result } = await ready();

    expect(result.current.activeWallet).toBeUndefined();
    expect(result.current.isInitialized).toBe(true);
  });

  it('has no active wallet when nothing is stored', async () => {
    mockLoggedIn = true;
    mockStoredWalletGet.mockReturnValue(undefined);
    const { result } = await ready();

    expect(result.current.activeWallet).toBeUndefined();
  });

  it('clears the wallet and reads balances when the session is initialized and logged out', async () => {
    mockLoggedIn = false;
    const { result } = await ready();

    expect(mockStoredWalletRemove).toHaveBeenCalled();
    expect(mockReadBalances).toHaveBeenCalledWith(undefined);
    expect(result.current.activeWallet).toBeUndefined();
    expect(result.current.isInitialized).toBe(true);
  });

  it('does not clear the wallet before the session is initialized', async () => {
    mockSessionInitialized = false;
    const { result } = await ready();

    expect(mockStoredWalletRemove).not.toHaveBeenCalled();
    expect(mockReadBalances).not.toHaveBeenCalled();
    expect(result.current.isInitialized).toBe(false);
  });

  it('does not initialize while the app params are not initialized', async () => {
    mockParamsInitialized = false;
    const { result } = await ready();

    expect(mockAuthenticate).not.toHaveBeenCalled();
    expect(result.current.isInitialized).toBe(false);
  });

  it('adds the special code once the session and the app params are initialized', async () => {
    mockLoggedIn = true;
    mockAddSpecialCode.mockRejectedValue(new Error('special code failed'));
    mockAppParams = { specialCode: 'code' };
    await ready();

    await waitFor(() => expect(mockAddSpecialCode).toHaveBeenCalledWith('code'));
  });
});

describe('WalletContextProvider param sessions', () => {
  it('creates a session from address and signature, sets the wallet and follows the redirect', async () => {
    mockAppParams = {
      address: 'address',
      signature: 'signature',
      pubkey: 'pubkey',
      type: 'LedgerBtc',
      redirect: '/next',
      wallet: 'partner-wallet',
      refcode: 'ref',
      recommendationCode: 'recommendation',
    };
    mockBrowserLang.mockReturnValue('de');
    const { result } = await ready();

    expect(mockAuthenticate).toHaveBeenCalledWith(
      'address',
      'signature',
      'pubkey',
      undefined,
      'partner-wallet',
      'ref',
      undefined,
      'recommendation',
      'DE',
    );
    expect(mockBrowserLang).toHaveBeenCalledWith({ languages: ['de', 'en', 'fr', 'it'], fallback: 'en' });
    expect(mockStoredWalletSet).toHaveBeenCalledWith(WalletType.LEDGER_BTC);
    expect(mockNavigate).toHaveBeenCalledWith('/next');
    expect(result.current.isInitialized).toBe(true);
  });

  it('skips duplicate credentials and does not navigate without a redirect', async () => {
    mockLoggedIn = true;
    mockAppParams = { address: 'address', signature: 'signature' };
    const { rerender } = await ready();

    expect(mockAuthenticate).toHaveBeenCalledTimes(1);
    expect(mockNavigate).not.toHaveBeenCalled();

    mockAppParams = { address: 'address', signature: 'signature' };
    rerender();

    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(mockAuthenticate).toHaveBeenCalledTimes(1);
  });

  it('creates a new session when only the signature changes', async () => {
    mockLoggedIn = true;
    mockAppParams = { address: 'address', signature: 'signature' };
    const { rerender } = await ready();

    expect(mockAuthenticate).toHaveBeenCalledTimes(1);

    mockAppParams = { address: 'address', signature: 'other-signature' };
    rerender();

    await waitFor(() => expect(mockAuthenticate).toHaveBeenCalledTimes(2));
    expect(mockAuthenticate).toHaveBeenLastCalledWith(
      'address',
      'other-signature',
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      'EN',
    );
  });

  it('logs out when creating the session from credentials fails', async () => {
    mockAppParams = { address: 'address', signature: 'signature' };
    mockAuthenticate.mockRejectedValue(new Error('authentication failed'));
    const { result } = await ready();

    expect(mockLogout).toHaveBeenCalled();
    expect(result.current.isInitialized).toBe(true);
  });

  // A launch link carries a signature made before the launch, so it has no challenge to send (SEC-084).
  it('signs in with the launch signature without a challenge', async () => {
    mockAppParams = { address: 'address', signature: 'signature' };
    await ready();

    expect(mockAuthenticate).toHaveBeenCalledTimes(1);
    expect(mockGetSignInfo).not.toHaveBeenCalled();
    expect(mockAuthenticateWithChallenge).not.toHaveBeenCalled();
  });

  it('does not take a session path when an address has no signature', async () => {
    mockAppParams = { address: 'address' };
    await ready();

    expect(mockAuthenticate).not.toHaveBeenCalled();
    expect(mockUpdateSession).not.toHaveBeenCalled();
    expect(mockLogout).not.toHaveBeenCalled();
  });

  it('applies a valid JWT session and its customer identity', async () => {
    mockAppParams = { session: 'jwt.token', type: 'MetaMask', redirect: '/account' };
    const { result } = await ready();

    expect(mockJwtDecode).toHaveBeenCalledWith('jwt.token');
    expect(mockUpdateSession).toHaveBeenCalledWith('jwt.token');
    expect(mockStoredWalletSet).toHaveBeenCalledWith(WalletType.META_MASK);
    expect(mockNavigate).toHaveBeenCalledWith('/account');
    expect(result.current.isInitialized).toBe(true);
  });

  it('takes the launch with address and signature over a session', async () => {
    mockAppParams = { address: 'launch-address', signature: 'launch-signature', session: 'jwt.token' };
    await ready();

    expect(mockAuthenticate).toHaveBeenCalledTimes(1);
    expect(mockUpdateSession).not.toHaveBeenCalled();
  });

  it('does not apply the same session twice', async () => {
    mockLoggedIn = true;
    mockAppParams = { session: 'jwt.token' };
    const { rerender } = await ready();

    expect(mockUpdateSession).toHaveBeenCalledTimes(1);

    mockAppParams = { session: 'jwt.token' };
    rerender();

    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(mockUpdateSession).toHaveBeenCalledTimes(1);
    expect(mockLogout).not.toHaveBeenCalled();
  });

  it('logs out for a session that is not a JWT', async () => {
    mockAppParams = { session: 'not-a-jwt' };
    await ready();

    expect(mockLogout).toHaveBeenCalled();
    expect(mockUpdateSession).not.toHaveBeenCalled();
    expect(mockJwtDecode).not.toHaveBeenCalled();
  });

  it('logs out for a JWT without a customer identity', async () => {
    mockAppParams = { session: 'jwt.token' };
    mockJwtDecode.mockReturnValue({});
    await ready();

    expect(mockLogout).toHaveBeenCalled();
    expect(mockUpdateSession).not.toHaveBeenCalled();
  });
});

describe('WalletContextProvider public API', () => {
  it('logs in, sets the wallet and blockchain and reloads the user', async () => {
    mockLoggedIn = true;
    const { result } = await ready();
    const onSignMessage = jest.fn().mockResolvedValue('signature');

    await act(async () => {
      await result.current.login(WalletType.LEDGER_BTC, 'address', Blockchain.BITCOIN, onSignMessage, 'key');
    });

    expect(mockGetSignInfo).toHaveBeenCalledWith('address');
    expect(onSignMessage).toHaveBeenCalledWith('address', 'sign this');
    expect(mockAuthenticateWithChallenge).not.toHaveBeenCalled();
    expect(mockAuthenticate).toHaveBeenCalledWith(
      'address',
      'signature',
      'key',
      undefined,
      undefined,
      undefined,
      'Ledger',
      undefined,
      'EN',
    );
    expect(mockStoredWalletSet).toHaveBeenCalledWith(WalletType.LEDGER_BTC);
    expect(result.current.activeWallet).toBe(WalletType.LEDGER_BTC);
    expect(result.current.blockchain).toBe(Blockchain.BITCOIN);
    expect(mockReloadUser).toHaveBeenCalled();
  });

  it('uses the detected MetaMask wallet type for a MetaMask login', async () => {
    mockLoggedIn = true;
    const { result } = await ready();
    const onSignMessage = jest.fn().mockResolvedValue('signature');

    mockGetWalletType.mockReturnValueOnce('MetaMask');
    mockGetWalletType.mockReturnValueOnce('Rabby');
    mockGetWalletType.mockReturnValueOnce('InAppBrowser');
    mockGetWalletType.mockReturnValueOnce(undefined);

    for (let i = 0; i < 4; i += 1) {
      await act(async () => {
        await result.current.login(WalletType.META_MASK, 'address', Blockchain.ETHEREUM, onSignMessage);
      });
    }

    expect(mockGetWalletType).toHaveBeenCalledTimes(4);
    expect(mockAuthenticate.mock.calls[0][6]).toBe('MetaMask');
    expect(mockAuthenticate.mock.calls[1][6]).toBe('Rabby');
    expect(mockAuthenticate.mock.calls[2][6]).toBe('WalletBrowser');
    expect(mockAuthenticate.mock.calls[3][6]).toBe('MetaMask');
  });

  it('maps a wallet without an auth type to no auth wallet', async () => {
    mockLoggedIn = true;
    const { result } = await ready();
    const onSignMessage = jest.fn().mockResolvedValue('signature');

    await act(async () => {
      await result.current.login(WalletType.MAIL, 'address', Blockchain.BITCOIN, onSignMessage);
    });

    expect(mockAuthenticate.mock.calls[0][6]).toBeUndefined();
  });

  it('logs out, clears the wallet and rethrows when signing in fails', async () => {
    mockLoggedIn = true;
    const { result } = await ready();
    mockGetSignInfo.mockRejectedValue(new Error('sign message failed'));

    await act(async () => {
      await expect(
        result.current.login(WalletType.META_MASK, 'address', Blockchain.ETHEREUM, jest.fn()),
      ).rejects.toThrow('sign message failed');
    });

    expect(mockLogout).toHaveBeenCalled();
    expect(mockStoredWalletRemove).toHaveBeenCalled();
    expect(mockReloadUser).not.toHaveBeenCalled();
  });

  it('logs out, clears the wallet and rethrows when the session cannot be created', async () => {
    mockLoggedIn = true;
    const { result } = await ready();
    const onSignMessage = jest.fn().mockResolvedValue('signature');
    mockAuthenticate.mockRejectedValue(new Error('session failed'));

    await act(async () => {
      await expect(
        result.current.login(WalletType.META_MASK, 'address', Blockchain.ETHEREUM, onSignMessage),
      ).rejects.toThrow('session failed');
    });

    expect(mockLogout).toHaveBeenCalled();
    expect(mockStoredWalletRemove).toHaveBeenCalled();
  });

  it('passes a browser language made upper case or none at all', async () => {
    mockLoggedIn = true;
    const { result } = await ready();
    mockBrowserLang.mockReturnValue(undefined);

    await act(async () => {
      await result.current.login(WalletType.LEDGER_BTC, 'address', Blockchain.BITCOIN, jest.fn());
    });

    expect(mockAuthenticate.mock.calls[0][8]).toBeUndefined();
  });

  it('sets a session with and without a wallet and blockchain', async () => {
    mockLoggedIn = true;
    const { result } = await ready();

    await act(async () => {
      await result.current.setSession('session-one', WalletType.META_MASK, Blockchain.ETHEREUM);
    });

    expect(mockUpdateSession).toHaveBeenCalledWith('session-one');
    expect(mockStoredWalletSet).toHaveBeenCalledWith(WalletType.META_MASK);
    expect(result.current.activeWallet).toBe(WalletType.META_MASK);
    expect(result.current.blockchain).toBe(Blockchain.ETHEREUM);

    await act(async () => {
      await result.current.setSession('session-two');
    });

    expect(mockUpdateSession).toHaveBeenLastCalledWith('session-two');
    expect(mockStoredWalletRemove).toHaveBeenCalled();
    expect(result.current.activeWallet).toBeUndefined();
    expect(result.current.blockchain).toBeUndefined();
  });

  // SEC-084: an API with the single-use challenge verifies the signature over it.
  it('signs the challenge the API issues and sends it back with the signature', async () => {
    mockLoggedIn = true;
    mockAppParams = { specialCode: 'special', wallet: 'partner-wallet', refcode: 'ref', recommendationCode: 'rec' };
    mockGetSignInfo.mockResolvedValue({ message: 'sign this', challenge: CHALLENGE, challengeExpiryDate: 'later' });
    const { result } = await ready();
    const onSignMessage = jest.fn().mockResolvedValue('challenge-signature');

    await act(async () => {
      await result.current.login(WalletType.LEDGER_BTC, 'address', Blockchain.BITCOIN, onSignMessage, 'key');
    });

    expect(onSignMessage).toHaveBeenCalledWith('address', CHALLENGE);
    expect(mockAuthenticateWithChallenge).toHaveBeenCalledWith(
      'address',
      'challenge-signature',
      'key',
      'special',
      'partner-wallet',
      'ref',
      'Ledger',
      'rec',
      'EN',
      CHALLENGE,
    );
    expect(mockAuthenticate).not.toHaveBeenCalled();
    expect(mockUpdateSession).toHaveBeenCalledWith('challenge-session');
    expect(result.current.activeWallet).toBe(WalletType.LEDGER_BTC);
    expect(mockReloadUser).toHaveBeenCalled();
  });

  it('logs out and rethrows when the sign-in with the challenge fails', async () => {
    mockLoggedIn = true;
    mockGetSignInfo.mockResolvedValue({ message: 'sign this', challenge: CHALLENGE });
    mockAuthenticateWithChallenge.mockRejectedValue(new Error('challenge expired'));
    const { result } = await ready();

    await act(async () => {
      await expect(
        result.current.login(WalletType.META_MASK, 'address', Blockchain.ETHEREUM, jest.fn().mockResolvedValue('s')),
      ).rejects.toThrow('challenge expired');
    });

    expect(mockUpdateSession).not.toHaveBeenCalled();
    expect(mockLogout).toHaveBeenCalled();
    expect(mockStoredWalletRemove).toHaveBeenCalled();
  });

  it('takes a signature made before the login with the sign info it was made for, without a new one', async () => {
    mockLoggedIn = true;
    const { result } = await ready();
    const onSignMessage = jest.fn().mockResolvedValue('pasted-signature');

    await act(async () => {
      await result.current.login(WalletType.CLI_ETH, 'address', Blockchain.ETHEREUM, onSignMessage, undefined, {
        message: 'sign this',
        challenge: CHALLENGE,
      });
    });

    expect(mockGetSignInfo).not.toHaveBeenCalled();
    expect(onSignMessage).toHaveBeenCalledWith('address', CHALLENGE);
    expect(mockAuthenticateWithChallenge.mock.calls[0][1]).toBe('pasted-signature');
    expect(mockAuthenticateWithChallenge.mock.calls[0][9]).toBe(CHALLENGE);
  });

  it('takes a signature made before the login over the static message without a challenge', async () => {
    mockLoggedIn = true;
    const { result } = await ready();
    const onSignMessage = jest.fn().mockResolvedValue('pasted-signature');

    await act(async () => {
      await result.current.login(WalletType.CLI_ETH, 'address', Blockchain.ETHEREUM, onSignMessage, undefined, {
        message: 'static text',
      });
    });

    expect(mockGetSignInfo).not.toHaveBeenCalled();
    expect(onSignMessage).toHaveBeenCalledWith('address', 'static text');
    expect(mockAuthenticate.mock.calls[0][1]).toBe('pasted-signature');
    expect(mockAuthenticateWithChallenge).not.toHaveBeenCalled();
  });

  // The passkey wallet's LoginAutoSigner signs only the static login text.
  it('signs the static message for the passkey wallet also when the API issues a challenge', async () => {
    mockLoggedIn = true;
    mockGetSignInfo.mockResolvedValue({ message: 'sign this', challenge: CHALLENGE });
    const { result } = await ready();
    const onSignMessage = jest.fn().mockResolvedValue('passkey-signature');

    await act(async () => {
      await result.current.login(WalletType.PASSKEY, 'bc1q-login', Blockchain.BITCOIN, onSignMessage);
    });

    expect(onSignMessage).toHaveBeenCalledWith('bc1q-login', 'sign this');
    expect(mockAuthenticate.mock.calls[0][1]).toBe('passkey-signature');
    expect(mockAuthenticateWithChallenge).not.toHaveBeenCalled();
  });

  // The API compares a custodial Lightning signature with the stored one, made over the static message.
  it.each(['LNURL1DP68GURN8GHJ7', 'LNDHUB1ABCDEF'])(
    'signs the static message for the custodial Lightning address %s and sends no challenge',
    async (address) => {
      mockLoggedIn = true;
      mockGetSignInfo.mockResolvedValue({ message: 'sign this', challenge: CHALLENGE });
      const { result } = await ready();
      const onSignMessage = jest.fn().mockResolvedValue('stored-signature');

      await act(async () => {
        await result.current.login(WalletType.CLI_LN, address, Blockchain.LIGHTNING, onSignMessage);
      });

      expect(onSignMessage).toHaveBeenCalledWith(address, 'sign this');
      expect(mockAuthenticate.mock.calls[0][0]).toBe(address);
      expect(mockAuthenticate.mock.calls[0][1]).toBe('stored-signature');
      expect(mockAuthenticateWithChallenge).not.toHaveBeenCalled();
    },
  );

  it('signs the challenge for a Lightning node id', async () => {
    mockLoggedIn = true;
    mockGetSignInfo.mockResolvedValue({ message: 'sign this', challenge: CHALLENGE });
    const { result } = await ready();
    const address = `LNNID${'A'.repeat(66)}`;
    const onSignMessage = jest.fn().mockResolvedValue('node-signature');

    await act(async () => {
      await result.current.login(WalletType.CLI_LN, address, Blockchain.LIGHTNING, onSignMessage);
    });

    expect(onSignMessage).toHaveBeenCalledWith(address, CHALLENGE);
    expect(mockAuthenticateWithChallenge.mock.calls[0][9]).toBe(CHALLENGE);
    expect(mockAuthenticate).not.toHaveBeenCalled();
  });

  it('switches the blockchain', async () => {
    mockLoggedIn = true;
    const { result } = await ready();

    act(() => {
      result.current.switchBlockchain(Blockchain.BITCOIN);
    });

    expect(result.current.blockchain).toBe(Blockchain.BITCOIN);
  });
});

// SEC-084: the launch signature is never sent a second time. A 401 for the session of a launch reaches the SDK
// unchanged, which logs out as for every other rejected session.
describe('WalletContextProvider rejected launch session', () => {
  const USER_URL = 'https://api.example/v2/user';
  const originalFetch = window.fetch;
  let mockFetch: jest.Mock;

  beforeEach(() => {
    mockFetch = jest.fn();
    window.fetch = mockFetch;
    localStorage.setItem(SESSION_KEY, 'slave-session');
  });

  afterEach(() => {
    cleanup();
    window.fetch = originalFetch;
    localStorage.removeItem(SESSION_KEY);
  });

  it('returns the 401 of the launch session without signing in again with the launch signature', async () => {
    mockAppParams = { address: 'address', signature: 'signature' };
    mockJwtDecode.mockReturnValue({ address: 'address' });
    const rejected = { status: 401 } as Response;
    mockFetch.mockResolvedValueOnce(rejected);
    await ready();
    expect(mockAuthenticate).toHaveBeenCalledTimes(1);

    let response: Response | undefined;
    await act(async () => {
      response = await window.fetch(USER_URL, { headers: { Authorization: 'Bearer slave-session' } });
    });

    expect(window.fetch).toBe(mockFetch);
    expect(response).toBe(rejected);
    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(mockAuthenticate).toHaveBeenCalledTimes(1);
    expect(sessionStorage.length).toBe(0);
  });
});
