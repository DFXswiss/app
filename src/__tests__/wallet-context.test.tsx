import { PropsWithChildren, type JSX } from 'react';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';

const mockNavigate = jest.fn();
const mockLogout = jest.fn();
const mockAuthenticate = jest.fn();
const mockUpdateSession = jest.fn();
const mockGetSignMessage = jest.fn();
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
  useAuth: () => ({ getSignMessage: mockGetSignMessage }),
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

// The link-login decision has its own tests (url-login-gate.test.tsx).
jest.mock('../components/url-login-gate', () => ({
  UrlLoginGate: ({ children }: { children?: unknown }) => children,
}));

import { Blockchain } from '@dfx.swiss/react';
import { createMemoryRouter } from 'react-router-dom';
import type { DataRouter as Router } from 'react-router-dom';
import { supportsBlockchain, useWalletContext, WalletContextProvider, WalletType } from '../contexts/wallet.context';
import { launchCredentials } from '../util/session-renewal';
import { prepareUrlLogin, takeReplacedSession } from '../util/url-login';

const router = { navigate: mockNavigate } as unknown as Router;
const SESSION_KEY = 'dfx.authenticationToken';
const LAUNCH = { address: 'launch-address', signature: 'launch-signature' };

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
  sessionStorage.clear();
  localStorage.removeItem('dfx.srv.deliveredInvite');
  mockStoredWalletGet.mockReturnValue(undefined);
  mockBrowserLang.mockReturnValue('en');
  mockAuthenticate.mockResolvedValue('session-token');
  mockGetSignMessage.mockResolvedValue('sign this');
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

  it('logs out and drops the launch credentials when creating the session from credentials fails', async () => {
    mockAppParams = { address: 'address', signature: 'signature' };
    launchCredentials.set({ address: 'address', signature: 'signature' });
    mockAuthenticate.mockRejectedValue(new Error('authentication failed'));
    const { result } = await ready();

    expect(mockLogout).toHaveBeenCalled();
    expect(launchCredentials.get()).toBeUndefined();
    expect(result.current.isInitialized).toBe(true);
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

  it('drops the launch credentials of an earlier launch when a start applies a session', async () => {
    launchCredentials.set(LAUNCH);
    mockAppParams = { session: 'jwt.token' };
    await ready();

    expect(mockUpdateSession).toHaveBeenCalledWith('jwt.token');
    expect(launchCredentials.get()).toBeUndefined();
  });

  it('keeps the launch credentials when the launch with address and signature creates the session', async () => {
    launchCredentials.set(LAUNCH);
    mockAppParams = { address: LAUNCH.address, signature: LAUNCH.signature };
    await ready();

    expect(mockAuthenticate).toHaveBeenCalledTimes(1);
    expect(launchCredentials.get()).toEqual(LAUNCH);
  });

  it('takes the launch with address and signature over a session and keeps the launch credentials', async () => {
    launchCredentials.set(LAUNCH);
    mockAppParams = { address: LAUNCH.address, signature: LAUNCH.signature, session: 'jwt.token' };
    await ready();

    expect(mockAuthenticate).toHaveBeenCalledTimes(1);
    expect(mockUpdateSession).not.toHaveBeenCalled();
    expect(launchCredentials.get()).toEqual(LAUNCH);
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
      expect(mockUpdateSession).not.toHaveBeenCalled();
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

  // A param session starts on the page of the link, with the session in its query.
  async function startWithRedirect(redirect: string): Promise<Router> {
    const realRouter = createMemoryRouter(
      [
        { path: '/', element: null },
        { path: '/account', element: null },
        { path: '/buy', element: null },
        { path: '/buy/sell', element: null },
        { path: '/sell', element: null },
      ],
      { initialEntries: ['/buy?session=x'] },
    ) as unknown as Router;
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

  it('logs in, sets the wallet and blockchain and reloads the user', async () => {
    mockLoggedIn = true;
    const { result } = await ready();
    const onSignMessage = jest.fn().mockResolvedValue('signature');

    await act(async () => {
      await result.current.login(WalletType.LEDGER_BTC, 'address', Blockchain.BITCOIN, onSignMessage, 'key');
    });

    expect(mockGetSignMessage).toHaveBeenCalledWith('address');
    expect(onSignMessage).toHaveBeenCalledWith('address', 'sign this');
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
    mockGetSignMessage.mockRejectedValue(new Error('sign message failed'));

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

  it('drops the launch credentials when another login sets a session', async () => {
    mockLoggedIn = true;
    launchCredentials.set(LAUNCH);
    const { result } = await ready();

    await act(async () => {
      await result.current.setSession('mail-session');
    });

    expect(launchCredentials.get()).toBeUndefined();
    expect(mockUpdateSession).toHaveBeenCalledWith('mail-session');
  });

  it('drops the launch credentials when a wallet login signs in', async () => {
    mockLoggedIn = true;
    launchCredentials.set(LAUNCH);
    const { result } = await ready();
    const onSignMessage = jest.fn().mockResolvedValue('signature');

    await act(async () => {
      await result.current.login(WalletType.META_MASK, 'address', Blockchain.ETHEREUM, onSignMessage);
    });

    expect(launchCredentials.get()).toBeUndefined();
    expect(mockAuthenticate).toHaveBeenCalledTimes(1);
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

describe('WalletContextProvider session renewal', () => {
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

  it('signs in again with the launch credentials when the API rejects their session after a merge', async () => {
    mockLoggedIn = true;
    mockAppParams = { wallet: 'partner-wallet' };
    launchCredentials.set({ address: 'address', signature: 'signature', pubkey: 'pubkey' });
    mockJwtDecode.mockReturnValue({ address: 'address' });
    mockAuthenticate.mockResolvedValue('master-session');
    const renewed = { status: 200 } as Response;
    mockFetch.mockResolvedValueOnce({ status: 401 } as Response).mockResolvedValueOnce(renewed);
    await ready();

    let response: Response | undefined;
    await act(async () => {
      response = await window.fetch(USER_URL, { headers: { Authorization: 'Bearer slave-session' } });
    });

    expect(mockAuthenticate).toHaveBeenCalledWith(
      'address',
      'signature',
      'pubkey',
      undefined,
      'partner-wallet',
      undefined,
      undefined,
      undefined,
      'EN',
    );
    expect(mockFetch).toHaveBeenLastCalledWith(USER_URL, { headers: [['Authorization', 'Bearer master-session']] });
    expect(response).toBe(renewed);
    expect(mockLogout).not.toHaveBeenCalled();
  });

  it('returns the 401 of a launch session the SDK no longer holds without signing in again', async () => {
    mockLoggedIn = true;
    launchCredentials.set({ address: 'address', signature: 'signature' });
    localStorage.setItem(SESSION_KEY, 'other-session');
    mockJwtDecode.mockReturnValue({ address: 'address' });
    const rejected = { status: 401 } as Response;
    mockFetch.mockResolvedValueOnce(rejected);
    await ready();

    let response: Response | undefined;
    await act(async () => {
      response = await window.fetch(USER_URL, { headers: { Authorization: 'Bearer slave-session' } });
    });

    expect(response).toBe(rejected);
    expect(mockAuthenticate).not.toHaveBeenCalled();
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it('leaves fetch untouched in a widget', async () => {
    mockIsWidget = true;
    await ready();

    expect(window.fetch).toBe(mockFetch);
  });

  it('restores fetch when the provider unmounts', async () => {
    const { unmount } = await ready();
    expect(window.fetch).not.toBe(mockFetch);

    unmount();

    expect(window.fetch).toBe(mockFetch);
  });
});
