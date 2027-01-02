import { PropsWithChildren, type JSX } from 'react';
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
    // like the SDK's own sign-in: it sends the plain sign-in and writes the session itself
    authenticate: (...args: unknown[]) =>
      Promise.resolve(mockAuthenticate(...args)).then((token: string) => {
        mockUpdateSession(token);
        return token;
      }),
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
    WEB_WALLET: 'WebWallet',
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

const mockInviteRedeemed = jest.fn();
const mockInviteKeyForSignIn = jest.fn();
let mockInviteKey: string | undefined;

jest.mock('../contexts/app-handling.context', () => ({
  useAppHandlingContext: () => ({
    isInitialized: mockParamsInitialized,
    params: mockAppParams,
    isWidget: mockIsWidget,
    inviteKeyForSignIn: mockInviteKeyForSignIn,
    signInParams: () => mockAppParams,
    inviteRedeemed: mockInviteRedeemed,
  }),
}));

jest.mock('../contexts/balance.context', () => ({
  useBalanceContext: () => ({ readBalances: mockReadBalances }),
}));

jest.mock('../hooks/sign-in-challenge.hook', () => ({
  signsStaticMessage: jest.requireActual('../hooks/sign-in-challenge.hook').signsStaticMessage,
  useSignInChallenge: () => ({
    getSignInfo: (...args: unknown[]) =>
      Promise.resolve(mockGetSignInfo(...args)).catch(mockAnswered(!!args[1] || !!args[3])),
    // The app's own call sends every sign-in. One without a challenge, an invite key, "without the session" and an
    // account to add to sends the plain sign-in: the tests name that one mockAuthenticate, with its nine arguments.
    authenticate: (...args: unknown[]) =>
      Promise.resolve(
        args.slice(9, 13).some(Boolean)
          ? mockAuthenticateWithChallenge(...args)
          : mockAuthenticate(...args.slice(0, 9)),
      ).catch(mockAnswered(!!args[11] || !!args[12] || !!args[13])),
  }),
}));

// Like the `call` of the package: a request that was sent with the open session and answered 401 clears the stored
// session, unless it was sent to leave the session as it is (or without a session, or for a named account).
function mockAnswered(leavesSession: boolean): (error: unknown) => never {
  return (error) => {
    if (!leavesSession && (error as { statusCode?: number } | undefined)?.statusCode === 401) {
      localStorage.removeItem('dfx.authenticationToken');
    }
    throw error;
  };
}

// The restore of the chosen browser wallet has its own tests (injected-wallet-restore.hook.test.ts).
const mockUseInjectedWalletRestore = jest.fn();
jest.mock('../hooks/wallets/injected-wallet-restore.hook', () => ({
  useInjectedWalletRestore: (isActive: boolean) => mockUseInjectedWalletRestore(isActive),
}));

// The link-login decision has its own tests (url-login-gate.test.tsx).
jest.mock('../components/url-login-gate', () => ({
  UrlLoginGate: ({ children }: { children?: unknown }) => children,
}));

import { Blockchain } from '@dfx.swiss/react';
import { createBrowserRouter, createMemoryRouter } from 'react-router-dom';
import type { DataRouter as Router, RouteObject } from 'react-router-dom';
import { FeatureFlags } from '../config/feature-flags';
import { setInviteSwitches } from '../util/invite-switches';
import { supportsBlockchain, useWalletContext, WalletContextProvider, WalletType } from '../contexts/wallet.context';
import { prepareUrlLogin, takeReplacedSession } from '../util/url-login';
import { leaveSignIn } from '../util/wallet-login/left-sign-in';
import { WalletLoginErrorKind } from '../util/wallet-login/wallet-login-error';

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
  // router.navigate() returns a promise in React Router 7.
  mockNavigate.mockResolvedValue(undefined);
  mockSessionInitialized = true;
  mockLoggedIn = false;
  mockParamsInitialized = true;
  mockAppParams = {};
  mockIsWidget = false;
  mockInviteKey = undefined;
  mockInviteKeyForSignIn.mockImplementation(() => Promise.resolve(mockInviteKey));
  // the device keeps the invite itself unless a test switches the DFX API's pendingInvite on
  setInviteSwitches({ invitation: true, pendingInvite: false });
  sessionStorage.clear();
  localStorage.removeItem('dfx.srv.deliveredInvite');
  mockStoredWalletGet.mockReturnValue(undefined);
  mockBrowserLang.mockReturnValue('en');
  mockAuthenticate.mockResolvedValue('session-token');
  mockGetSignInfo.mockResolvedValue({ message: 'sign this' });
  mockAuthenticateWithChallenge.mockResolvedValue('challenge-session');
  mockJwtDecode.mockReturnValue({ account: 7 });
  mockAddSpecialCode.mockResolvedValue(undefined);
}

beforeEach(reset);

afterAll(() => {
  setInviteSwitches(undefined);
});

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

  // SEC-082: the special code of a link waits for the customer's confirmation (special-code-confirmation.tsx)
  it('does not add the special code of the link to a signed-in account by itself', async () => {
    mockLoggedIn = true;
    mockAppParams = { specialCode: 'code' };
    const { result } = await ready();

    expect(result.current.isInitialized).toBe(true);
    expect(mockAddSpecialCode).not.toHaveBeenCalled();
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

  it('signs a launch in with the wallet of an invitation link instead of the wallet param', async () => {
    mockAppParams = { address: 'address', signature: 'signature', wallet: 'partner-wallet', invite: 'Partner' };
    mockBrowserLang.mockReturnValue('de');
    await ready();

    expect(mockAuthenticate).toHaveBeenCalledWith(
      'address',
      'signature',
      undefined,
      undefined,
      'Partner',
      undefined,
      undefined,
      undefined,
      'DE',
    );
    // the launch signs in another account than the passkey wallet's: that wallet still signs in for the invitation
    expect(localStorage.getItem('dfx.srv.deliveredInvite')).toBeNull();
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
    // the session of the sign-in is written, the session of the link is not
    expect(mockUpdateSession.mock.calls).toEqual([['session-token']]);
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

  describe('a link of the account that was signed in (SEC-083)', () => {
    const originalLocation = window.location;

    // The boot step (url-login.ts) cleared the stored login of the same account and kept it in memory.
    function launchSameAccount(search: string): void {
      localStorage.setItem(SESSION_KEY, 'visitor-session');
      localStorage.setItem('dfx.srv.activeWallet', 'MetaMask');
      mockJwtDecode.mockReturnValue({ account: 7, address: 'address' });
      Object.defineProperty(window, 'location', {
        configurable: true,
        value: { origin: 'https://app.example', pathname: '/', search, hash: '' },
      });
      expect(prepareUrlLogin()).toBe('login');
    }

    afterEach(() => {
      Object.defineProperty(window, 'location', { configurable: true, writable: true, value: originalLocation });
      takeReplacedSession();
      localStorage.clear();
    });

    it('restores the session when the sign-in with address and signature fails', async () => {
      launchSameAccount('?address=address&signature=bad-signature');
      mockAppParams = { address: 'address', signature: 'bad-signature' };
      mockAuthenticate.mockRejectedValue(new Error('authentication failed'));
      await ready();

      expect(mockLogout).not.toHaveBeenCalled();
      expect(mockUpdateSession).toHaveBeenCalledWith('visitor-session');
      expect(mockStoredWalletSet).toHaveBeenCalledWith(WalletType.META_MASK);
      expect(takeReplacedSession()).toBeUndefined();
    });

    it('restores the session without a wallet when the stored wallet is unknown', async () => {
      launchSameAccount('?address=address&signature=bad-signature');
      localStorage.removeItem('dfx.srv.activeWallet');
      mockAppParams = { address: 'address', signature: 'bad-signature' };
      mockAuthenticate.mockRejectedValue(new Error('authentication failed'));
      await ready();

      expect(mockLogout).not.toHaveBeenCalled();
      expect(mockUpdateSession).toHaveBeenCalledWith('visitor-session');
    });

    it('drops the replaced session when the sign-in with address and signature succeeds', async () => {
      launchSameAccount('?address=address&signature=signature');
      mockAppParams = { address: 'address', signature: 'signature' };
      await ready();

      expect(mockAuthenticate).toHaveBeenCalledTimes(1);
      // the session of the sign-in is written, the replaced one is not put back
      expect(mockUpdateSession.mock.calls).toEqual([['session-token']]);
      expect(takeReplacedSession()).toBeUndefined();
    });

    it('never tries the failed address and signature again when the parameters change later', async () => {
      launchSameAccount('?address=address&signature=bad-signature');
      mockAppParams = { address: 'address', signature: 'bad-signature' };
      mockAuthenticate.mockRejectedValue(new Error('authentication failed'));
      const { rerender } = await ready();
      expect(mockUpdateSession).toHaveBeenCalledWith('visitor-session');

      // The buy screen sets the blockchain; the parameters still carry the link's address and signature.
      mockAppParams = { address: 'address', signature: 'bad-signature', blockchain: 'Ethereum' };
      rerender();
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
      });

      expect(mockAuthenticate).toHaveBeenCalledTimes(1);
      expect(mockUpdateSession).toHaveBeenCalledTimes(1);
      expect(mockLogout).not.toHaveBeenCalled();
    });

    it('hands the replaced session to the check of the link session by the API', async () => {
      launchSameAccount('?session=jwt.same-account');
      mockAppParams = { session: 'jwt.same-account' };
      await ready();

      expect(mockUpdateSession).toHaveBeenCalledTimes(1);
      expect(mockUpdateSession).toHaveBeenCalledWith('jwt.same-account');
      expect(takeReplacedSession()).toBeUndefined();
    });

    describe('when the API answers the link session', () => {
      const USER_URL = 'https://api.example/v2/user';
      const originalFetch = window.fetch;
      let mockFetch: jest.Mock;

      beforeEach(() => {
        mockFetch = jest.fn();
        window.fetch = mockFetch;
        // Like the SDK, a new session is stored at once and sent with every later request.
        mockUpdateSession.mockImplementation((token: string) => localStorage.setItem(SESSION_KEY, token));
      });

      afterEach(() => {
        cleanup();
        window.fetch = originalFetch;
        mockUpdateSession.mockReset();
      });

      async function sendWithLinkSession(url = USER_URL): Promise<Response | undefined> {
        let response: Response | undefined;
        await act(async () => {
          response = await window.fetch(url, { headers: { Authorization: 'Bearer jwt.same-account' } });
        });
        return response;
      }

      it('restores the replaced session and never applies the link session again when the API rejects it', async () => {
        launchSameAccount('?session=jwt.same-account');
        mockAppParams = { session: 'jwt.same-account' };
        const { rerender } = await ready();
        expect(localStorage.getItem(SESSION_KEY)).toBe('jwt.same-account');
        const retried = { status: 200, ok: true } as Response;
        // A public endpoint answers 200 to the rejected session before GET user answers 401.
        mockFetch.mockResolvedValueOnce({ status: 200, ok: true } as Response);
        mockFetch.mockResolvedValueOnce({ status: 401, ok: false } as Response).mockResolvedValueOnce(retried);

        expect((await sendWithLinkSession('https://api.example/v1/asset'))?.status).toBe(200);
        expect(await sendWithLinkSession()).toBe(retried);
        expect(localStorage.getItem(SESSION_KEY)).toBe('visitor-session');
        expect(mockUpdateSession).toHaveBeenLastCalledWith('visitor-session');
        expect(mockStoredWalletSet).toHaveBeenLastCalledWith(WalletType.META_MASK);
        expect(mockFetch).toHaveBeenLastCalledWith(USER_URL, {
          headers: [['Authorization', 'Bearer visitor-session']],
        });

        mockAppParams = { session: 'jwt.same-account', blockchain: 'Ethereum' };
        rerender();
        await act(async () => {
          await new Promise((resolve) => setTimeout(resolve, 0));
        });

        expect(mockUpdateSession).toHaveBeenCalledTimes(2);
        expect(mockLogout).not.toHaveBeenCalled();
      });

      it('keeps the link session when the API accepts it', async () => {
        launchSameAccount('?session=jwt.same-account');
        mockAppParams = { session: 'jwt.same-account' };
        await ready();
        mockFetch.mockResolvedValue({ status: 200, ok: true } as Response);

        await sendWithLinkSession();

        expect(mockUpdateSession).toHaveBeenCalledTimes(1);
        expect(mockUpdateSession).toHaveBeenCalledWith('jwt.same-account');
      });
    });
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

// The redirect parameter against the real router: an absolute http(s) URL opens its in-app path as with React
// Router 6 on the web, a relative value resolves against the current page; React Router 7 refuses any other
// external target with a rejected promise, which must not end as
// an unhandled rejection, and the customer stays where they are.
describe('WalletContextProvider redirect parameter with the real router', () => {
  const unhandled: unknown[] = [];
  const onUnhandled = (reason: unknown) => unhandled.push(reason);

  beforeEach(() => {
    unhandled.length = 0;
    process.on('unhandledRejection', onUnhandled);
  });

  afterEach(() => {
    process.off('unhandledRejection', onUnhandled);
  });

  const memoryRouter = (routes: RouteObject[], address: string): Router =>
    createMemoryRouter(routes, { initialEntries: [address] }) as unknown as Router;

  // the router of the app; it takes every address through the URL parser, the memory router does not
  const browserRouter = (routes: RouteObject[], address: string): Router => {
    window.history.replaceState(null, '', address);
    return createBrowserRouter(routes) as unknown as Router;
  };

  // A param session starts on the page of the link, with the session in its query.
  async function startWithRedirect(
    redirect: string,
    page = '/buy',
    routes?: RouteObject[],
    createRouter = memoryRouter,
  ): Promise<Router> {
    const realRouter = createRouter(
      routes ?? [
        { path: '/', element: null },
        { path: '/account', element: null },
        { path: '/buy', element: null },
        { path: '/buy/sell', element: null },
        { path: '/sell', element: null },
        { path: '/compliance', element: null },
      ],
      `${page}?session=x`,
    );
    expect(realRouter.state.location.pathname).toBe(page);
    mockAppParams = { session: 'jwt.token', type: 'MetaMask', redirect };
    renderHook(() => useWalletContext(), {
      wrapper: ({ children }: PropsWithChildren) => (
        <WalletContextProvider router={realRouter}>{children}</WalletContextProvider>
      ),
    });
    // Let the session promise, the navigation and a possible rejection event run.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    return realRouter;
  }

  // As React Router 6 did on the web for well-formed values: the path, query and fragment of an absolute http(s)
  // URL of any origin open in the app; a relative value resolves against the current page.
  it.each([
    ['https://attacker.example/buy?x=1#h', '/buy', '?x=1', '#h'],
    ['//attacker.example/sell', '/sell', '', ''],
    [`${window.location.origin}/account?tab=1`, '/account', '?tab=1', ''],
    ['/sell', '/sell', '', ''],
    ['?tab=1', '/buy', '?tab=1', ''],
    ['#h', '/buy', '', '#h'],
    ['sell', '/buy/sell', '', ''],
  ])('opens the in-app target of the redirect %s', async (redirect, pathname, search, hash) => {
    const realRouter = await startWithRedirect(redirect);

    expect(mockUpdateSession).toHaveBeenCalledWith('jwt.token');
    expect(realRouter.state.location.pathname).toBe(pathname);
    expect(realRouter.state.location.search).toBe(search);
    expect(realRouter.state.location.hash).toBe(hash);
    expect(unhandled).toEqual([]);
  });

  describe('to a staff page (switch internalPages)', () => {
    const shipped = FeatureFlags.internalPages;

    afterEach(() => {
      FeatureFlags.internalPages = shipped;
    });

    it.each([
      [true, '/compliance'],
      [false, '/account'],
    ])('with the switch %s, opens %s', async (on, pathname) => {
      FeatureFlags.internalPages = on;
      const realRouter = await startWithRedirect('/compliance');

      expect(realRouter.state.location.pathname).toBe(pathname);
      expect(unhandled).toEqual([]);
    });

    // The shape of the app's route table: every page below the layout, a section with an index page and pages below it.
    const APP_ROUTES: RouteObject[] = [
      {
        path: '/',
        element: null,
        children: [
          { index: true, element: null },
          ...['account', 'buy', 'buy/info', 'sell', 'compliance', 'compliance/*', 'support/user/:id'].map((path) => ({
            path,
            element: null,
          })),
          {
            path: 'support',
            element: null,
            children: [
              { index: true, element: null },
              { path: 'tickets', element: null },
            ],
          },
        ],
      },
    ];

    // A relative target is resolved the way the router resolves it before it is checked: `opened` is where the router
    // itself leads with the switch on.
    it.each([
      ['/buy', '../compliance', '/compliance'],
      ['/support', 'user/7', '/support/user/7'],
      ['/support', './user/7?tab=kyc#files', '/support/user/7'],
      ['/support/tickets', '../user/7', '/support/user/7'],
      ['/support/tickets', '../%75ser/7', '/support/%75ser/7'],
      ['/buy/info', '../compliance/user/7', '/compliance/user/7'],
      ['/buy', '../../../compliance', '/compliance'],
      ['/', 'compliance', '/compliance'],
      ['/buy', '/%63ompliance', '/%63ompliance'],
      ['/buy', 'https://dfx.swiss/%63ompliance', '/%63ompliance'],
    ])('from %s, the target %s opens %s only while the switch is on', async (page, redirect, opened) => {
      FeatureFlags.internalPages = true;
      const on = await startWithRedirect(redirect, page, APP_ROUTES);
      expect(on.state.location.pathname).toBe(opened);
      expect(on.state.errors).toBeNull();
      cleanup();

      FeatureFlags.internalPages = false;
      const off = await startWithRedirect(redirect, page, APP_ROUTES);
      expect(off.state.location.pathname).toBe('/account');
      expect(off.state.location.search).toBe('');
      expect(unhandled).toEqual([]);
    });

    it.each([
      ['/buy', '../sell?x=1', '/sell', '?x=1'],
      ['/buy/info', '../sell', '/sell', ''],
      ['/buy', '..', '/', ''],
      ['/buy', '?tab=1', '/buy', '?tab=1'],
      ['/support', 'tickets', '/support/tickets', ''],
      ['/buy', 'compliance', '/buy/compliance', ''],
      ['/buy', '../%zz', '/%zz', ''],
    ])('from %s, the target %s opens %s%s in both positions', async (page, redirect, pathname, search) => {
      const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
      for (const on of [true, false]) {
        FeatureFlags.internalPages = on;
        const realRouter = await startWithRedirect(redirect, page, APP_ROUTES);
        expect(realRouter.state.location.pathname).toBe(pathname);
        expect(realRouter.state.location.search).toBe(search);
        cleanup();
      }
      expect(unhandled).toEqual([]);
      warn.mockRestore();
    });

    // Encoded dot segments: the router resolves the literal ones first, each taking the segment before it away, and
    // only the router of the app resolves the encoded ones that are left. `inApp` and `inWidget` are where the two lead
    // with the switch on; with it off the target gives way as soon as one of them is a staff page.
    describe('with encoded dot segments', () => {
      const originalUrl = window.location.href;

      afterEach(() => {
        window.history.replaceState(null, '', originalUrl);
      });

      async function open(redirect: string, page: string, createRouter: typeof memoryRouter): Promise<string> {
        const router = await startWithRedirect(redirect, page, APP_ROUTES, createRouter);
        const { pathname } = router.state.location;
        router.dispose();
        cleanup();
        return pathname;
      }

      it.each([
        ['/buy', '/compliance/%2e/..', '/compliance', '/compliance'],
        ['/buy', '../compliance/%2E/..', '/compliance', '/compliance'],
        ['/buy', '../compliance/user/%2e%2e/..', '/compliance/user', '/compliance/user'],
        ['/', 'compliance/%2e./..', '/compliance', '/compliance'],
        ['/support', '.%2e/../user/7', '/support/user/7', '/support/user/7'],
        ['/support/tickets', '../%2e/../user/7', '/support/user/7', '/support/user/7'],
        ['/buy', '%2e%2e/compliance', '/compliance', '/buy/%2e%2e/compliance'],
        ['/buy/info', './%2E./.%2e/compliance', '/compliance', '/buy/info/%2E./.%2e/compliance'],
        ['/buy', '/compliance/%2e%2e', '/', '/compliance/%2e%2e'],
        ['/buy', '../compliance/.%2E/sell', '/sell', '/compliance/.%2E/sell'],
      ])(
        'from %s, the target %s opens %s (widget: %s) only while the switch is on',
        async (page, redirect, inApp, inWidget) => {
          FeatureFlags.internalPages = true;
          expect(await open(redirect, page, browserRouter)).toBe(inApp);
          expect(await open(redirect, page, memoryRouter)).toBe(inWidget);

          FeatureFlags.internalPages = false;
          expect(await open(redirect, page, browserRouter)).toBe('/account');
          expect(await open(redirect, page, memoryRouter)).toBe('/account');
          expect(unhandled).toEqual([]);
        },
      );

      it.each([
        ['/buy', '../sell/%2e/..', '/sell'],
        ['/buy', '/compliance/%2e/../../sell', '/sell'],
        ['/buy', '%2e%2e/../compliance', '/buy/compliance'],
      ])('from %s, the target %s opens %s in both positions', async (page, redirect, pathname) => {
        for (const on of [true, false]) {
          FeatureFlags.internalPages = on;
          expect(await open(redirect, page, browserRouter)).toBe(pathname);
          expect(await open(redirect, page, memoryRouter)).toBe(pathname);
        }
        expect(unhandled).toEqual([]);
      });
    });
  });

  // Unlike React Router 6, which showed the not-found screen for it, surrounding whitespace is trimmed and the
  // scheme is matched in any case.
  it('trims an absolute http(s) URL and matches its scheme in any case', async () => {
    const realRouter = await startWithRedirect('  HTTPS://attacker.example/account ');

    expect(realRouter.state.location.pathname).toBe('/account');
    expect(realRouter.state.location.search).toBe('');
    expect(unhandled).toEqual([]);
  });

  // Another scheme is refused by the router: the customer stays where they are.
  it.each(['javascript:alert(1)', 'mailto:a@b.c'])(
    'stays on the current page for the redirect %s without an unhandled rejection',
    async (redirect) => {
      const realRouter = await startWithRedirect(redirect);

      expect(mockUpdateSession).toHaveBeenCalledWith('jwt.token');
      expect(realRouter.state.location.pathname).toBe('/buy');
      expect(realRouter.state.location.search).toBe('?session=x');
      expect(unhandled).toEqual([]);
    },
  );

  // An http value that is no valid URL goes to the router unchanged, which resolves it as a relative path.
  it('hands an invalid http URL to the router as it is', async () => {
    const realRouter = await startWithRedirect('http://[');

    expect(realRouter.state.location.pathname).toBe('/buy/http:/[');
    expect(unhandled).toEqual([]);
  });
});

describe('WalletContextProvider public API', () => {
  it("marks the invitation delivered once the passkey wallet's own sign-in carried it", async () => {
    mockAppParams = { invite: 'Partner' };
    const { result } = await ready();

    await act(async () => {
      await result.current.login(WalletType.PASSKEY, 'address', Blockchain.BITCOIN, jest.fn().mockResolvedValue('sig'));
    });

    expect(mockAuthenticate.mock.calls[0][4]).toBe('Partner');
    expect(localStorage.getItem('dfx.srv.deliveredInvite')).toBe('["Partner"]');
  });

  it('marks no invitation when the passkey sign-in fails or brings none, nor for a sign-in of another wallet', async () => {
    const onSignMessage = jest.fn().mockResolvedValue('sig');
    mockAppParams = { invite: 'Partner' };
    const { result } = await ready();
    mockAuthenticate.mockRejectedValueOnce(new Error('authentication failed'));
    await act(async () => {
      await expect(
        result.current.login(WalletType.PASSKEY, 'address', Blockchain.BITCOIN, onSignMessage),
      ).rejects.toThrow('authentication failed');
    });
    await act(async () => {
      await result.current.login(WalletType.LEDGER_BTC, 'address', Blockchain.BITCOIN, onSignMessage);
    });
    expect(localStorage.getItem('dfx.srv.deliveredInvite')).toBeNull();

    mockAppParams = {};
    const { result: withoutInvite } = await ready();
    await act(async () => {
      await withoutInvite.current.login(WalletType.PASSKEY, 'address', Blockchain.BITCOIN, onSignMessage);
    });
    expect(mockAuthenticate).toHaveBeenCalledTimes(3);
    expect(localStorage.getItem('dfx.srv.deliveredInvite')).toBeNull();
  });

  describe('while the DFX API keeps the invite (pendingInvite)', () => {
    const KEY = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJ0123_-Q';

    beforeEach(() => {
      setInviteSwitches({ invitation: true, pendingInvite: true });
      mockInviteKey = KEY;
    });

    it.each([
      ['WebWallet', ['WebWallet']],
      [undefined, undefined],
    ])('sends the key with the passkey sign-in through the app call (wallet type %s)', async (type, walletTypes) => {
      mockGetSignInfo.mockResolvedValue({ message: 'sign this', walletTypes });
      mockAppParams = { invite: 'Partner' };
      const { result } = await ready();

      await act(async () => {
        await result.current.login(
          WalletType.PASSKEY,
          'address',
          Blockchain.BITCOIN,
          jest.fn().mockResolvedValue('sig'),
        );
      });

      expect(mockAuthenticate).not.toHaveBeenCalled();
      expect(mockAuthenticateWithChallenge).toHaveBeenCalledWith(
        'address',
        'sig',
        undefined,
        undefined,
        'Partner',
        undefined,
        type,
        undefined,
        'EN',
        undefined,
        KEY,
        // a sign-in that replaces no session sends the current one
        undefined,
        undefined,
        // and leaves the stored session as it is
        true,
        // with the check of the sign-in before a repeat after a 409
        expect.any(Function),
      );
      expect(mockUpdateSession).toHaveBeenCalledWith('challenge-session');
      expect(mockInviteRedeemed).toHaveBeenCalledWith(KEY);
      // the delivery record is neither read nor written
      expect(localStorage.getItem('dfx.srv.deliveredInvite')).toBeNull();
    });

    it('sends the key with a challenge sign-in of another wallet and deletes it afterwards', async () => {
      mockGetSignInfo.mockResolvedValue({ message: 'sign this', challenge: CHALLENGE });
      const { result } = await ready();

      await act(async () => {
        await result.current.login(
          WalletType.LEDGER_BTC,
          'address',
          Blockchain.BITCOIN,
          jest.fn().mockResolvedValue('sig'),
        );
      });

      expect(mockAuthenticateWithChallenge.mock.calls[0][9]).toBe(CHALLENGE);
      expect(mockAuthenticateWithChallenge.mock.calls[0][10]).toBe(KEY);
      expect(mockInviteRedeemed).toHaveBeenCalledWith(KEY);
    });

    // Review 2 of #1933: a launch with invite, address and signature starts its sign-in before the API returned the key
    it('lets a launch sign-in wait for the key of the invite that is still being registered', async () => {
      let answerKey: (key: string | undefined) => void = () => undefined;
      mockInviteKeyForSignIn.mockReturnValue(new Promise<string | undefined>((resolve) => (answerKey = resolve)));
      mockAppParams = { address: 'address', signature: 'signature', invite: 'Partner' };
      renderWallet();
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
      });

      expect(mockInviteKeyForSignIn).toHaveBeenCalled();
      expect(mockAuthenticate).not.toHaveBeenCalled();
      expect(mockAuthenticateWithChallenge).not.toHaveBeenCalled();

      await act(async () => {
        answerKey(KEY);
        await new Promise((resolve) => setTimeout(resolve, 0));
      });

      expect(mockAuthenticate).not.toHaveBeenCalled();
      expect(mockAuthenticateWithChallenge.mock.calls[0][4]).toBe('Partner');
      expect(mockAuthenticateWithChallenge.mock.calls[0][10]).toBe(KEY);
      expect(mockInviteRedeemed).toHaveBeenCalledWith(KEY);
    });

    it('sends no sign-in once it is no longer the current one when the key of the invite arrives', async () => {
      let answerKey: (key: string | undefined) => void = () => undefined;
      mockInviteKeyForSignIn.mockReturnValue(new Promise<string | undefined>((resolve) => (answerKey = resolve)));
      localStorage.setItem(SESSION_KEY, 'earlier-session');
      const { result } = await ready();

      let ended: Promise<unknown> = Promise.resolve();
      await act(async () => {
        ended = result.current
          .login(WalletType.LEDGER_BTC, 'address', Blockchain.BITCOIN, jest.fn().mockResolvedValue('sig'))
          .catch((e: unknown) => e);
      });
      await waitFor(() => expect(mockInviteKeyForSignIn).toHaveBeenCalled());
      // the device stores another session by now
      localStorage.setItem(SESSION_KEY, 'another-session');

      await act(async () => {
        answerKey(KEY);
        expect(await ended).toMatchObject({ kind: WalletLoginErrorKind.CANCELLED });
      });

      expect(mockAuthenticate).not.toHaveBeenCalled();
      expect(mockAuthenticateWithChallenge).not.toHaveBeenCalled();
      expect(mockUpdateSession).not.toHaveBeenCalled();
      expect(mockLogout).not.toHaveBeenCalled();
      expect(localStorage.getItem(SESSION_KEY)).toBe('another-session');
    });

    it('gives the sign-in it sends its own check, which says no once the device stores another session', async () => {
      mockInviteKeyForSignIn.mockResolvedValue(KEY);
      localStorage.setItem(SESSION_KEY, 'earlier-session');
      // the request is still on its way when the device stores another session
      const checks: boolean[] = [];
      mockAuthenticateWithChallenge.mockImplementation((...args: unknown[]) => {
        const isCurrent = args[14] as () => boolean;
        checks.push(isCurrent());
        localStorage.setItem(SESSION_KEY, 'another-session');
        checks.push(isCurrent());
        return Promise.reject({ statusCode: 409, message: 'Conflict' });
      });
      const { result } = await ready();

      let ended: unknown;
      await act(async () => {
        ended = await result.current
          .login(WalletType.LEDGER_BTC, 'address', Blockchain.BITCOIN, jest.fn().mockResolvedValue('sig'))
          .catch((e: unknown) => e);
      });

      expect(checks).toEqual([true, false]);
      expect(ended).toMatchObject({ statusCode: 409 });
      expect(mockAuthenticateWithChallenge).toHaveBeenCalledTimes(1);
      expect(mockUpdateSession).not.toHaveBeenCalled();
      expect(mockLogout).not.toHaveBeenCalled();
      expect(localStorage.getItem(SESSION_KEY)).toBe('another-session');
    });

    it('lets a launch sign-in go on without a key when the registration failed', async () => {
      mockInviteKeyForSignIn.mockResolvedValue(undefined);
      mockAppParams = { address: 'address', signature: 'signature', invite: 'Partner' };
      await ready();

      expect(mockAuthenticate.mock.calls[0][4]).toBe('Partner');
      expect(mockAuthenticateWithChallenge).not.toHaveBeenCalled();
      expect(mockInviteRedeemed).not.toHaveBeenCalled();
    });

    it('keeps the key and the earlier session when the sign-in fails', async () => {
      mockAuthenticateWithChallenge.mockRejectedValueOnce(new Error('authentication failed'));
      localStorage.setItem(SESSION_KEY, 'earlier-session');
      const { result } = await ready();

      await act(async () => {
        await expect(
          result.current.login(WalletType.PASSKEY, 'address', Blockchain.BITCOIN, jest.fn().mockResolvedValue('sig')),
        ).rejects.toThrow('authentication failed');
      });

      expect(mockInviteRedeemed).not.toHaveBeenCalled();
      // the passkey wallet keeps the DFX session that existed before the failed sign-in: nothing wrote or removed it
      expect(mockUpdateSession).not.toHaveBeenCalled();
      expect(mockLogout).not.toHaveBeenCalled();
      expect(localStorage.getItem(SESSION_KEY)).toBe('earlier-session');
      localStorage.removeItem(SESSION_KEY);
    });

    it('signs in through the SDK as before without a key', async () => {
      mockInviteKey = undefined;
      mockAppParams = { invite: 'Partner' };
      const { result } = await ready();

      await act(async () => {
        await result.current.login(
          WalletType.PASSKEY,
          'address',
          Blockchain.BITCOIN,
          jest.fn().mockResolvedValue('sig'),
        );
      });

      expect(mockAuthenticate.mock.calls[0][4]).toBe('Partner');
      expect(mockAuthenticateWithChallenge).not.toHaveBeenCalled();
      expect(mockInviteRedeemed).not.toHaveBeenCalled();
      expect(localStorage.getItem('dfx.srv.deliveredInvite')).toBeNull();
    });

    it.each([
      ['while invitation is off', { invitation: false, pendingInvite: true }],
      ['while the switches of the DFX API are unknown', undefined],
    ])('sends no key %s', async (_, switches) => {
      setInviteSwitches(switches);
      const { result } = await ready();

      await act(async () => {
        await result.current.login(
          WalletType.PASSKEY,
          'address',
          Blockchain.BITCOIN,
          jest.fn().mockResolvedValue('sig'),
        );
      });

      expect(mockAuthenticate).toHaveBeenCalled();
      expect(mockAuthenticateWithChallenge).not.toHaveBeenCalled();
      expect(mockInviteRedeemed).not.toHaveBeenCalled();
    });
  });

  it('logs in, sets the wallet and blockchain and reloads the user', async () => {
    mockLoggedIn = true;
    const { result } = await ready();
    const onSignMessage = jest.fn().mockResolvedValue('signature');

    await act(async () => {
      await result.current.login(WalletType.LEDGER_BTC, 'address', Blockchain.BITCOIN, onSignMessage, 'key');
    });

    expect(mockGetSignInfo).toHaveBeenCalledWith('address', undefined, expect.any(Function), true);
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

  // SEC-082: the API adds a special code sent with the login to the account, also to an existing one
  it('does not send the special code of the link with the login', async () => {
    mockLoggedIn = true;
    mockAppParams = { specialCode: 'code', wallet: 'partner-wallet' };
    const { result } = await ready();

    await act(async () => {
      await result.current.login(WalletType.LEDGER_BTC, 'address', Blockchain.BITCOIN, async () => 'signature');
    });

    expect(mockAuthenticate).toHaveBeenCalledWith(
      'address',
      'signature',
      undefined,
      undefined,
      'partner-wallet',
      undefined,
      'Ledger',
      undefined,
      'EN',
    );
    expect(mockAddSpecialCode).not.toHaveBeenCalled();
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
      // the special code of a link waits for the customer's confirmation (SEC-082)
      undefined,
      'partner-wallet',
      'ref',
      'Ledger',
      'rec',
      'EN',
      CHALLENGE,
      // no pending invite
      undefined,
      // a sign-in that replaces no session sends the current one
      undefined,
      undefined,
      // and leaves the stored session as it is
      true,
      // with the check of the sign-in before a repeat after a 409
      expect.any(Function),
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

  // The passkey wallet's sign-in that replaces another account's session or renews its own after a merge goes without
  // the session the SDK holds (passkey-dfx-account.ts): the SDK's sign-in always sends it, so it takes the app's call.
  it('signs in without the current session through the app call when the passkey wallet asks for it', async () => {
    mockLoggedIn = true;
    const { result } = await ready();

    await act(async () => {
      await result.current.login(
        WalletType.PASSKEY,
        'bc1q-login',
        Blockchain.BITCOIN,
        jest.fn().mockResolvedValue('passkey-signature'),
        undefined,
        undefined,
        true,
        undefined,
        true,
      );
    });

    expect(mockAuthenticate).not.toHaveBeenCalled();
    expect(mockAuthenticateWithChallenge).toHaveBeenCalledTimes(1);
    expect(mockAuthenticateWithChallenge.mock.calls[0][0]).toBe('bc1q-login');
    expect(mockAuthenticateWithChallenge.mock.calls[0][1]).toBe('passkey-signature');
    expect(mockAuthenticateWithChallenge.mock.calls[0][11]).toBe(true);
    expect(mockUpdateSession).toHaveBeenCalledWith('challenge-session');
  });

  // The passkey wallet joins the account the customer chose: the app's call carries that account.
  describe('with the account to add the address to', () => {
    const addTo = { accountId: 7, token: 'mail-session', isCurrent: () => true };
    const add = (login: ReturnType<typeof useWalletContext>['login']) =>
      login(
        WalletType.PASSKEY,
        'bc1q-login',
        Blockchain.BITCOIN,
        jest.fn().mockResolvedValue('passkey-signature'),
        undefined,
        undefined,
        true,
        undefined,
        false,
        addTo,
      );

    it('signs in through the app call with that account', async () => {
      mockLoggedIn = true;
      const { result } = await ready();

      await act(async () => add(result.current.login));

      expect(mockAuthenticate).not.toHaveBeenCalled();
      expect(mockAuthenticateWithChallenge).toHaveBeenCalledTimes(1);
      expect(mockAuthenticateWithChallenge.mock.calls[0].slice(11)).toEqual([false, addTo, true, expect.any(Function)]);
      expect(mockUpdateSession.mock.calls).toEqual([['challenge-session']]);
      expect(result.current.activeWallet).toBe(WalletType.PASSKEY);
    });

    // It may have failed because the customer changed the session: the state now is the one that counts.
    it('restores no session after a refusal', async () => {
      mockLoggedIn = true;
      localStorage.setItem('dfx.authenticationToken', 'mail-session');
      mockAuthenticateWithChallenge.mockRejectedValueOnce(new Error('refused'));
      const { result } = await ready();

      await act(async () => {
        await expect(add(result.current.login)).rejects.toThrow('refused');
      });

      expect(mockUpdateSession).not.toHaveBeenCalled();
      expect(mockLogout).not.toHaveBeenCalled();
      localStorage.removeItem('dfx.authenticationToken');
    });
  });

  // The DFX API tells the users of the passkey wallet apart by the wallet name and the wallet type of their sign-in.
  describe('the wallet name and type a sign-in sends', () => {
    type Login = ReturnType<typeof useWalletContext>['login'];
    const sign = () => jest.fn().mockResolvedValue('signature');
    const passkey = (login: Login) => login(WalletType.PASSKEY, 'bc1q-login', Blockchain.BITCOIN, sign());
    // over the session of another account, without that session (passkey-dfx-account.ts, connect)
    const passkeyWithoutSession = (login: Login) =>
      login(WalletType.PASSKEY, 'bc1q-login', Blockchain.BITCOIN, sign(), undefined, undefined, true, undefined, true);
    // added to the account the customer chose (passkey-dfx-account.ts, addToAccount)
    const passkeyAddTo = (login: Login) =>
      login(
        WalletType.PASSKEY,
        'bc1q-login',
        Blockchain.BITCOIN,
        sign(),
        undefined,
        undefined,
        true,
        undefined,
        false,
        { accountId: 7, token: 'mail-session', isCurrent: () => true },
      );

    async function sent(login: (login: Login) => Promise<void>) {
      mockLoggedIn = true;
      const { result } = await ready();
      await act(async () => login(result.current.login));
      const calls = [...mockAuthenticate.mock.calls, ...mockAuthenticateWithChallenge.mock.calls];
      expect(calls).toHaveLength(1);
      return { wallet: calls[0][4], walletType: calls[0][6] };
    }

    describe.each([
      ['with the session', passkey],
      ['without the session', passkeyWithoutSession],
      ['into a chosen account', passkeyAddTo],
    ])('of the passkey wallet %s', (_name, login) => {
      it.each([
        ['no link', {}, 'WebWallet'],
        ['an empty wallet', { wallet: '' }, 'WebWallet'],
        ['a wallet link', { wallet: 'partner-wallet' }, 'partner-wallet'],
        ['an invitation link', { invite: 'Partner' }, 'Partner'],
        ['an invitation and a wallet', { invite: 'Partner', wallet: 'partner-wallet' }, 'Partner'],
      ])('with %s', async (_link, params, wallet) => {
        mockAppParams = params;
        mockGetSignInfo.mockResolvedValue({ message: 'sign this', walletTypes: ['MetaMask', 'WebWallet'] });
        await expect(sent(login)).resolves.toEqual({ wallet, walletType: 'WebWallet' });
        expect(mockGetSignInfo).toHaveBeenCalledTimes(1);

        // An API that does not name the wallet type refuses it, and may already have a wallet named WebWallet that it
        // would store with the address: the sign-in goes without the type and names only the wallet of a link.
        const linked = wallet === 'WebWallet' ? undefined : wallet;
        for (const signInfo of [{ message: 'sign this', walletTypes: ['MetaMask'] }, { message: 'sign this' }]) {
          mockAuthenticate.mockClear();
          mockAuthenticateWithChallenge.mockClear();
          mockGetSignInfo.mockResolvedValue(signInfo);
          await expect(sent(login)).resolves.toEqual({ wallet: linked, walletType: undefined });
        }
      });
    });

    // The signal is for the web wallet alone: the other sign-ins neither wait for it nor take its type.
    describe.each([
      ['names the web wallet', { walletTypes: ['WebWallet'] }],
      ['names no wallet types', {}],
    ])('while the API %s', (_state, signal) => {
      beforeEach(() => mockGetSignInfo.mockResolvedValue({ message: 'sign this', ...signal }));

      it.each([
        [WalletType.LEDGER_BTC, 'Ledger'],
        [WalletType.DFX_TARO, 'DfxTaro'],
        [WalletType.MAIL, undefined],
        [WalletType.ADDRESS, undefined],
      ])('a sign-in of %s names no wallet without a link', async (type, walletType) => {
        const login = (walletLogin: Login) => walletLogin(type, 'address', Blockchain.BITCOIN, sign());
        await expect(sent(login)).resolves.toEqual({ wallet: undefined, walletType });
      });
    });
  });

  // Every other sign-in that replaces a session keeps the SDK's request, with the session and its 409 repeat.
  it('keeps the SDK sign-in with the current session for a replacing sign-in that does not ask otherwise', async () => {
    mockLoggedIn = true;
    const { result } = await ready();

    await act(async () => {
      await result.current.login(
        WalletType.LEDGER_BTC,
        'address',
        Blockchain.BITCOIN,
        jest.fn().mockResolvedValue('signature'),
        undefined,
        undefined,
        true,
      );
    });

    expect(mockAuthenticate).toHaveBeenCalledTimes(1);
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

// A sign-in is the current one until another sign-in begins, the device stores another session than the one it began
// with, or its page is gone. From then on it asks nothing again, asks the wallet for nothing and changes no session.
describe('a sign-in that is no longer the current one', () => {
  type Login = ReturnType<typeof useWalletContext>['login'];
  type Sign = (address: string, message: string) => Promise<string>;

  // an answer the test gives later
  function later<T>() {
    let resolve: (value: T) => void = () => undefined;
    let reject: (reason: Error) => void = () => undefined;
    const promise = new Promise<T>((res, rej) => {
      resolve = res;
      reject = rej;
    });
    return { promise, resolve, reject };
  }

  // what ends a sign-in, each as the step that happens while the sign-in waits
  // the last entry: whether the page itself left the sign-in
  const ENDINGS: [string, (login: Login, sign: Sign) => void, boolean][] = [
    ['the device stores a newer session', () => localStorage.setItem(SESSION_KEY, 'newer-session'), false],
    ['its page is gone', (_login, sign) => leaveSignIn(sign), true],
    [
      'another sign-in began',
      (login) => {
        mockGetSignInfo.mockReturnValueOnce(new Promise(() => undefined));
        void login(WalletType.LEDGER_BTC, 'other', Blockchain.BITCOIN, jest.fn());
      },
      false,
    ],
  ];

  // begins a sign-in whose read of the sign message the test answers
  async function begun(wallet = WalletType.META_MASK) {
    mockLoggedIn = true;
    const { result, rerender } = await ready();
    const info = later<{ message: string; challenge?: string }>();
    mockGetSignInfo.mockReturnValueOnce(info.promise);
    const sign = jest.fn().mockResolvedValue('signature');
    const login = result.current.login;
    const ended = login(wallet, 'address', Blockchain.ETHEREUM, sign).then(
      () => undefined,
      (e: Error) => e,
    );
    const isCurrent: () => boolean = mockGetSignInfo.mock.calls[0][2];
    mockLogout.mockClear();
    mockUpdateSession.mockClear();
    mockStoredWalletRemove.mockClear();
    return { login, sign, info, ended, isCurrent, rerender };
  }

  // The customer logs out, or the session ends: the device stores no session any more, and the app shows it.
  async function logOut(rerender: () => void): Promise<void> {
    localStorage.removeItem(SESSION_KEY);
    mockLoggedIn = false;
    await act(async () => rerender());
  }

  afterEach(() => localStorage.removeItem(SESSION_KEY));

  describe.each(ENDINGS)('once %s', (_name, end, isLeft) => {
    it('tells the read of the sign message to stop asking', async () => {
      const { login, sign, isCurrent } = await begun();
      expect(isCurrent()).toBe(true);

      end(login, sign);

      expect(isCurrent()).toBe(false);
    });

    it('leaves the session and the wallet as they are when it fails late', async () => {
      const { login, sign, info, ended } = await begun();
      end(login, sign);

      await act(async () => {
        info.reject(new Error('sign message failed'));
        expect(await ended).toEqual(new Error('sign message failed'));
      });

      expect(mockLogout).not.toHaveBeenCalled();
      expect(mockStoredWalletRemove).not.toHaveBeenCalled();
      expect(mockUpdateSession).not.toHaveBeenCalled();
    });

    it('asks the wallet for nothing and opens no session when its answer comes late', async () => {
      const { login, sign, info, ended } = await begun();
      end(login, sign);

      await act(async () => {
        info.resolve({ message: 'sign this', challenge: CHALLENGE });
        expect(await ended).toMatchObject({ kind: WalletLoginErrorKind.CANCELLED });
      });

      expect(sign).not.toHaveBeenCalled();
      expect(mockAuthenticate).not.toHaveBeenCalled();
      expect(mockAuthenticateWithChallenge).not.toHaveBeenCalled();
      expect(mockUpdateSession).not.toHaveBeenCalled();
      expect(mockLogout).not.toHaveBeenCalled();
      expect(mockStoredWalletSet).not.toHaveBeenCalled();
      expect(mockReloadUser).not.toHaveBeenCalled();
    });

    it('sends no sign-in when it ends while the wallet signs', async () => {
      const { login, sign, info, ended } = await begun();
      const signature = later<string>();
      sign.mockReturnValueOnce(signature.promise);
      await act(async () => info.resolve({ message: 'sign this', challenge: CHALLENGE }));
      expect(sign).toHaveBeenCalledTimes(1);
      end(login, sign);

      await act(async () => {
        signature.resolve('signature');
        expect(await ended).toMatchObject({ kind: WalletLoginErrorKind.CANCELLED });
      });

      expect(mockAuthenticateWithChallenge).not.toHaveBeenCalled();
      expect(mockUpdateSession).not.toHaveBeenCalled();
      expect(mockLogout).not.toHaveBeenCalled();
    });

    it.each([
      ['the challenge', CHALLENGE, mockAuthenticateWithChallenge],
      ['the static message', undefined, mockAuthenticate],
    ])('does not take its session when it ends while the sign-in with %s is sent', async (_sent, challenge, signIn) => {
      const { login, sign, info, ended } = await begun();
      const session = later<string>();
      signIn.mockReturnValueOnce(session.promise);
      await act(async () => info.resolve({ message: 'sign this', challenge }));
      await waitFor(() => expect(signIn).toHaveBeenCalledTimes(1));
      end(login, sign);

      await act(async () => {
        session.resolve('late-session');
        // the page that left knows it; every other caller is told that nothing was signed in
        const told = isLeft ? undefined : expect.objectContaining({ kind: WalletLoginErrorKind.CANCELLED });
        expect(await ended).toEqual(told);
      });

      expect(mockUpdateSession).not.toHaveBeenCalled();
      expect(mockLogout).not.toHaveBeenCalled();
      expect(mockStoredWalletSet).not.toHaveBeenCalled();
      expect(mockReloadUser).not.toHaveBeenCalled();
    });
  });

  it('takes the session of a sign-in with the static message that is still the current one', async () => {
    const { info, ended } = await begun();

    await act(async () => {
      info.resolve({ message: 'sign this' });
      expect(await ended).toBeUndefined();
    });

    expect(mockAuthenticate).toHaveBeenCalledTimes(1);
    expect(mockUpdateSession.mock.calls).toEqual([['session-token']]);
    expect(mockStoredWalletSet).toHaveBeenCalledWith(WalletType.META_MASK);
    expect(mockReloadUser).toHaveBeenCalled();
  });

  // A failed sign-in of the passkey wallet writes no session: a newer one stays.
  it('puts no earlier session back over a newer one when the passkey wallet fails late', async () => {
    localStorage.setItem(SESSION_KEY, 'earlier-session');
    const { info, ended } = await begun(WalletType.PASSKEY);
    localStorage.setItem(SESSION_KEY, 'newer-session');

    await act(async () => {
      info.reject(new Error('sign message failed'));
      expect(await ended).toEqual(new Error('sign message failed'));
    });

    expect(mockUpdateSession).not.toHaveBeenCalled();
    expect(mockLogout).not.toHaveBeenCalled();
  });

  it('goes on as before while the device stores the session it began with', async () => {
    localStorage.setItem(SESSION_KEY, 'earlier-session');
    const { sign, info, ended, isCurrent } = await begun();

    await act(async () => {
      info.resolve({ message: 'sign this', challenge: CHALLENGE });
      expect(await ended).toBeUndefined();
    });

    expect(isCurrent()).toBe(true);
    expect(sign).toHaveBeenCalledWith('address', CHALLENGE);
    expect(mockUpdateSession).toHaveBeenCalledWith('challenge-session');
    expect(mockStoredWalletSet).toHaveBeenCalledWith(WalletType.META_MASK);
    expect(mockReloadUser).toHaveBeenCalled();
  });

  // A logout of the customer, or a session that ended, after the sign-in began: the customer stays logged out.
  describe('once the customer logged out after it began', () => {
    beforeEach(() => localStorage.setItem(SESSION_KEY, 'earlier-session'));

    it('fails without putting a session back after a logout during the repeats', async () => {
      const { sign, info, ended, isCurrent, rerender } = await begun(WalletType.PASSKEY);
      await logOut(rerender);
      expect(isCurrent()).toBe(false);

      await act(async () => {
        info.reject(new Error('sign message failed'));
        expect(await ended).toEqual(new Error('sign message failed'));
      });

      expect(sign).not.toHaveBeenCalled();
      expect(mockUpdateSession).not.toHaveBeenCalled();
      expect(localStorage.getItem(SESSION_KEY)).toBeNull();
    });

    it('takes no session and asks the wallet for nothing after a logout during the repeats', async () => {
      const { sign, info, ended, rerender } = await begun();
      await logOut(rerender);

      await act(async () => {
        info.resolve({ message: 'sign this', challenge: CHALLENGE });
        expect(await ended).toMatchObject({ kind: WalletLoginErrorKind.CANCELLED });
      });

      expect(sign).not.toHaveBeenCalled();
      expect(mockAuthenticate).not.toHaveBeenCalled();
      expect(mockAuthenticateWithChallenge).not.toHaveBeenCalled();
      expect(mockUpdateSession).not.toHaveBeenCalled();
      expect(mockStoredWalletSet).not.toHaveBeenCalled();
      expect(mockReloadUser).not.toHaveBeenCalled();
      expect(localStorage.getItem(SESSION_KEY)).toBeNull();
    });

    it.each([401, 503])(
      'puts no session back when it fails with %s after a logout while the sign-in was sent',
      async (statusCode) => {
        const { sign, info, ended, rerender } = await begun(WalletType.PASSKEY);
        const session = later<string>();
        mockAuthenticate.mockReturnValueOnce(session.promise);
        await act(async () => info.resolve({ message: 'sign this' }));
        await waitFor(() => expect(mockAuthenticate).toHaveBeenCalledTimes(1));
        await logOut(rerender);
        const refused = Object.assign(new Error('refused'), { statusCode });

        await act(async () => {
          session.reject(refused);
          expect(await ended).toBe(refused);
        });

        expect(sign).toHaveBeenCalledTimes(1);
        expect(mockUpdateSession).not.toHaveBeenCalled();
        expect(localStorage.getItem(SESSION_KEY)).toBeNull();
      },
    );

    it('takes no session when its answer comes after a logout while the sign-in was sent', async () => {
      const { sign, info, ended, rerender } = await begun();
      const session = later<string>();
      mockAuthenticate.mockReturnValueOnce(session.promise);
      await act(async () => info.resolve({ message: 'sign this' }));
      await waitFor(() => expect(mockAuthenticate).toHaveBeenCalledTimes(1));
      await logOut(rerender);

      await act(async () => {
        session.resolve('late-session');
        expect(await ended).toMatchObject({ kind: WalletLoginErrorKind.CANCELLED });
      });

      expect(sign).toHaveBeenCalledTimes(1);
      expect(mockUpdateSession).not.toHaveBeenCalled();
      expect(mockStoredWalletSet).not.toHaveBeenCalled();
      expect(mockReloadUser).not.toHaveBeenCalled();
      expect(localStorage.getItem(SESSION_KEY)).toBeNull();
    });
  });

  // The connect screen logs out right before it signs in: that logout belongs to the sign-in.
  it('signs in after the logout of its own screen, also when the app shows that logout only later', async () => {
    localStorage.setItem(SESSION_KEY, 'earlier-session');
    mockLoggedIn = true;
    const { result, rerender } = await ready();
    localStorage.removeItem(SESSION_KEY);
    const info = later<{ message: string; challenge?: string }>();
    mockGetSignInfo.mockReturnValueOnce(info.promise);
    const sign = jest.fn().mockResolvedValue('signature');
    const done = result.current.login(WalletType.META_MASK, 'address', Blockchain.ETHEREUM, sign);
    mockLoggedIn = false;
    await act(async () => rerender());

    await act(async () => {
      info.resolve({ message: 'sign this', challenge: CHALLENGE });
      await done;
    });

    expect(sign).toHaveBeenCalledWith('address', CHALLENGE);
    expect(mockUpdateSession).toHaveBeenCalledWith('challenge-session');
    expect(mockStoredWalletSet).toHaveBeenCalledWith(WalletType.META_MASK);
    expect(mockReloadUser).toHaveBeenCalled();
  });

  // The session ended in another tab: only what the device stores changes, this tab shows nothing of it yet.
  describe('once the session ended in another tab after it began', () => {
    const refused = Object.assign(new Error('Unauthorized'), { statusCode: 401 });

    beforeEach(() => localStorage.setItem(SESSION_KEY, 'earlier-session'));

    it('puts nothing back when the read of the sign message is then answered 401', async () => {
      const { sign, info, ended, isCurrent } = await begun(WalletType.PASSKEY);
      localStorage.removeItem(SESSION_KEY);
      expect(isCurrent()).toBe(false);

      await act(async () => {
        info.reject(refused);
        expect(await ended).toBe(refused);
      });

      expect(sign).not.toHaveBeenCalled();
      expect(mockUpdateSession).not.toHaveBeenCalled();
      expect(mockLogout).not.toHaveBeenCalled();
      expect(localStorage.getItem(SESSION_KEY)).toBeNull();
    });

    it('puts nothing back when the sign-in is then answered 401', async () => {
      const { info, ended } = await begun(WalletType.PASSKEY);
      const session = later<string>();
      mockAuthenticate.mockReturnValueOnce(session.promise);
      await act(async () => info.resolve({ message: 'sign this' }));
      await waitFor(() => expect(mockAuthenticate).toHaveBeenCalledTimes(1));
      localStorage.removeItem(SESSION_KEY);

      await act(async () => {
        session.reject(refused);
        expect(await ended).toBe(refused);
      });

      expect(mockUpdateSession).not.toHaveBeenCalled();
      expect(mockLogout).not.toHaveBeenCalled();
      expect(localStorage.getItem(SESSION_KEY)).toBeNull();
    });
  });

  // The requests of a sign-in leave the stored session as it is: a 401 of one of them removes nothing, so the passkey
  // wallet keeps its session and stays open.
  describe('of the passkey wallet whose request is answered 401', () => {
    const refused = Object.assign(new Error('Unauthorized'), { statusCode: 401 });
    let removed: jest.SpyInstance;

    beforeEach(() => {
      localStorage.setItem(SESSION_KEY, 'earlier-session');
      removed = jest.spyOn(Storage.prototype, 'removeItem');
    });
    afterEach(() => removed.mockRestore());

    function expectSessionLeft(): void {
      expect(removed).not.toHaveBeenCalledWith(SESSION_KEY);
      expect(localStorage.getItem(SESSION_KEY)).toBe('earlier-session');
      expect(mockUpdateSession).not.toHaveBeenCalled();
      expect(mockLogout).not.toHaveBeenCalled();
      expect(mockStoredWalletRemove).not.toHaveBeenCalled();
    }

    it('keeps the stored session at every moment when the read of the sign message is answered 401', async () => {
      const { sign, info, ended } = await begun(WalletType.PASSKEY);
      expect(mockGetSignInfo.mock.calls[0][3]).toBe(true);

      await act(async () => {
        info.reject(refused);
        expect(await ended).toBe(refused);
      });

      expect(sign).not.toHaveBeenCalled();
      expectSessionLeft();
    });

    it('keeps the stored session at every moment when the sign-in is answered 401', async () => {
      const { sign, info, ended } = await begun(WalletType.PASSKEY);
      mockAuthenticate.mockRejectedValueOnce(refused);

      await act(async () => {
        info.resolve({ message: 'sign this' });
        expect(await ended).toBe(refused);
      });

      expect(sign).toHaveBeenCalledTimes(1);
      expectSessionLeft();
    });
  });

  it('logs out as before when the current sign-in fails', async () => {
    const { info, ended } = await begun();

    await act(async () => {
      info.reject(new Error('sign message failed'));
      expect(await ended).toEqual(new Error('sign message failed'));
    });

    expect(mockLogout).toHaveBeenCalledTimes(1);
    expect(mockStoredWalletRemove).toHaveBeenCalled();
  });
});

// A widget has no link login of its own, so it installs no link-session check on the host page's fetch.
describe('WalletContextProvider in a widget', () => {
  it('leaves the fetch of the host page alone', async () => {
    const hostFetch = window.fetch;
    mockIsWidget = true;

    await ready();

    expect(window.fetch).toBe(hostFetch);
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

    // the link-session check (SEC-083) passes a 401 of a session that replaced none through unchanged
    expect(response).toBe(rejected);
    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(mockAuthenticate).toHaveBeenCalledTimes(1);
    expect(sessionStorage.length).toBe(0);
  });
});

// walletLoginResilience: the browser wallet screen runs each step of the login through `steps` and guards the late
// effects of an attempt that ended (connect-injected.tsx).
describe('WalletContextProvider login guarded by steps', () => {
  function steps(order: string[] = []) {
    let isCurrent = true;
    return {
      order,
      end: () => {
        isCurrent = false;
      },
      value: {
        run: jest.fn(<T,>(phase: string, task: () => Promise<T>) => {
          order.push(phase);
          return task();
        }),
        isCurrent: () => isCurrent,
      },
    };
  }

  it('runs the challenge, the signature and the sign-in as steps and writes the session itself', async () => {
    const guard = steps();
    const onSign = jest.fn().mockResolvedValue('0xsig');
    const { result } = await ready();

    await act(async () => {
      await result.current.login(
        WalletType.META_MASK,
        '0xabc',
        Blockchain.ETHEREUM,
        onSign,
        undefined,
        undefined,
        false,
        guard.value as never,
      );
    });

    expect(guard.order).toEqual(['challenge', 'signing', 'auth']);
    expect(onSign).toHaveBeenCalledWith('0xabc', 'sign this');
    expect(mockAuthenticate).toHaveBeenCalledTimes(1);
    expect(mockAuthenticateWithChallenge).not.toHaveBeenCalled();
    expect(mockUpdateSession).toHaveBeenCalledWith('session-token');
    expect(mockStoredWalletSet).toHaveBeenCalledWith(WalletType.META_MASK);
    expect(mockReloadUser).toHaveBeenCalled();
  });

  it('writes no session, logs nothing out and sets no wallet for an attempt that ended before DFX answered', async () => {
    const guard = steps();
    const answer: { resolve?: (token: string) => void } = {};
    mockAuthenticate.mockReturnValue(new Promise<string>((resolve) => (answer.resolve = resolve)));
    guard.value.run.mockImplementation(<T,>(phase: string, task: () => Promise<T>) => {
      if (phase !== 'auth') return task();
      // the deadline of the sign-in ends the attempt while the request still runs
      task();
      guard.end();
      return Promise.reject(new Error('timeout'));
    });
    const { result } = await ready();
    // the start of a logged-out provider removes the stored wallet once; only what the login does counts here
    mockStoredWalletRemove.mockClear();

    await act(async () => {
      await expect(
        result.current.login(
          WalletType.META_MASK,
          '0xabc',
          Blockchain.ETHEREUM,
          jest.fn().mockResolvedValue('0xsig'),
          undefined,
          undefined,
          false,
          guard.value as never,
        ),
      ).rejects.toThrow('timeout');
    });
    await act(async () => {
      answer.resolve?.('late-session');
      await Promise.resolve();
    });

    expect(mockUpdateSession).not.toHaveBeenCalled();
    expect(mockLogout).not.toHaveBeenCalled();
    expect(mockStoredWalletSet).not.toHaveBeenCalled();
    expect(mockStoredWalletRemove).not.toHaveBeenCalled();
  });

  it('logs out as before for a failure of the attempt that is still on screen', async () => {
    const guard = steps();
    const { result } = await ready();
    mockStoredWalletRemove.mockClear();

    await act(async () => {
      await expect(
        result.current.login(
          WalletType.META_MASK,
          '0xabc',
          Blockchain.ETHEREUM,
          jest.fn().mockRejectedValue(new Error('declined')),
          undefined,
          undefined,
          false,
          guard.value as never,
        ),
      ).rejects.toThrow('declined');
    });

    expect(mockLogout).toHaveBeenCalledTimes(1);
    expect(mockStoredWalletRemove).toHaveBeenCalled();
  });

  it('sets no wallet when the attempt ended right as its last step succeeded', async () => {
    const guard = steps();
    guard.value.run.mockImplementation(async <T,>(phase: string, task: () => Promise<T>) => {
      const value = await task();
      if (phase === 'auth') guard.end();
      return value;
    });
    const { result } = await ready();

    await act(async () => {
      await result.current.login(
        WalletType.META_MASK,
        '0xabc',
        Blockchain.ETHEREUM,
        jest.fn().mockResolvedValue('0xsig'),
        undefined,
        undefined,
        false,
        guard.value as never,
      );
    });

    // the session was written while the attempt still ran; the wallet of an attempt that ended is not set
    expect(mockUpdateSession).toHaveBeenCalledWith('session-token');
    expect(mockStoredWalletSet).not.toHaveBeenCalled();
    expect(mockReloadUser).not.toHaveBeenCalled();
  });

  it('restores the chosen browser wallet only for a signed-in browser wallet session', async () => {
    await ready();
    expect(mockUseInjectedWalletRestore).toHaveBeenLastCalledWith(false);
    cleanup();

    mockLoggedIn = true;
    mockStoredWalletGet.mockReturnValue(WalletType.META_MASK);
    await ready();
    expect(mockUseInjectedWalletRestore).toHaveBeenLastCalledWith(true);
  });
});
