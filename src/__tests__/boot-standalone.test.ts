const mockCreateRoot = jest.fn();
const mockRender = jest.fn();
const mockInstallStorageFallback = jest.fn();
const mockIsStorageBlocked = jest.fn();
const mockIsStorageHardBlocked = jest.fn();
const mockClearLoginSessionStorage = jest.fn();
const mockInstallChunkErrorHandling = jest.fn();
const mockReportClientError = jest.fn();
const mockRenderHardBlockedPage = jest.fn();
const mockRemoveCachedLanguage = jest.fn();
const mockRememberLaunchUrl = jest.fn();
const mockPrepareUrlLogin = jest.fn();
const mockInstallTranslationDomGuard = jest.fn();
let mockStorage: Record<string, string | undefined> = {};

// The standalone start removes the language the i18next detector cached (languageFromAccount); the widget and the
// library never call it. translations-setup.test.ts tests the function in both positions of the switch.
jest.mock('../translations', () => ({
  removeCachedLanguage: (...args: unknown[]) => mockRemoveCachedLanguage(...args),
}));

jest.mock('react-dom/client', () => ({
  createRoot: (...args: unknown[]) => mockCreateRoot(...args),
}));

jest.mock('../Main', () => ({
  __esModule: true,
  default: function MainStub() {
    return null;
  },
}));

jest.mock('../components/boot-error-boundary', () => ({
  BootErrorBoundary: function BootErrorBoundaryPassThrough({ children }: { children: unknown }) {
    return children;
  },
  renderHardBlockedPage: (...args: unknown[]) => mockRenderHardBlockedPage(...args),
}));

jest.mock('../util/safe-storage', () => ({
  installStorageFallback: (...args: unknown[]) => mockInstallStorageFallback(...args),
  isStorageBlocked: (...args: unknown[]) => mockIsStorageBlocked(...args),
  isStorageHardBlocked: (...args: unknown[]) => mockIsStorageHardBlocked(...args),
  clearLoginSessionStorage: (...args: unknown[]) => mockClearLoginSessionStorage(...args),
  storageGet: (_storage: string, key: string) => mockStorage[key],
  storageSet: (_storage: string, key: string, value: string) => {
    mockStorage[key] = value;
  },
}));

jest.mock('../util/client-error', () => ({
  installChunkErrorHandling: (...args: unknown[]) => mockInstallChunkErrorHandling(...args),
  reportClientError: (...args: unknown[]) => mockReportClientError(...args),
}));

// The guard patches Node.prototype for the whole Jest worker; translation-dom-guard.test.tsx tests it in a
// module of its own. Here only its place in the start matters.
jest.mock('../util/translation-dom-guard', () => ({
  installTranslationDomGuard: (...args: unknown[]) => mockInstallTranslationDomGuard(...args),
}));

jest.mock('../util/launch-url', () => ({
  rememberLaunchUrl: (...args: unknown[]) => mockRememberLaunchUrl(...args),
}));

jest.mock('../util/url-login', () => {
  const actual = jest.requireActual<typeof import('../util/url-login')>('../util/url-login');
  return {
    ...actual,
    prepareUrlLogin: (...args: Parameters<typeof actual.prepareUrlLogin>) => {
      mockPrepareUrlLogin(...args);
      return actual.prepareUrlLogin(...args);
    },
  };
});

import Main from '../Main';
import { BootErrorBoundary } from '../components/boot-error-boundary';
import { startStandaloneApp } from '../util/boot-standalone';
import { getPendingUrlLogin, takeReplacedSession } from '../util/url-login';

function base64Url(value: object): string {
  return btoa(JSON.stringify(value)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

// An unsigned token of the shape the API issues; the browser only reads its claims.
function jwt(claims: object): string {
  return `${base64Url({ alg: 'none', typ: 'JWT' })}.${base64Url(claims)}.signature`;
}

const VISITOR_SESSION = jwt({ account: 1, address: '0xvisitor' });
const LINK_SESSION = jwt({ account: 2, address: '0xlinkauthor' });

function openUrl(search: string): void {
  Object.defineProperty(window, 'location', {
    configurable: true,
    value: { origin: 'https://app.example', pathname: '/buy', search, hash: '', replace: jest.fn(), reload: jest.fn() },
  });
}

const mockReplaceState = jest.spyOn(window.history, 'replaceState');

describe('startStandaloneApp', () => {
  beforeEach(() => {
    document.body.innerHTML = '<div id="root"></div>';
    mockCreateRoot.mockReset().mockReturnValue({ render: mockRender });
    mockRender.mockReset();
    mockInstallStorageFallback.mockReset();
    mockIsStorageBlocked.mockReset().mockReturnValue(false);
    mockIsStorageHardBlocked.mockReset().mockReturnValue(false);
    mockClearLoginSessionStorage.mockReset();
    mockInstallChunkErrorHandling.mockReset();
    mockReportClientError.mockReset();
    mockRenderHardBlockedPage.mockReset();
    mockRemoveCachedLanguage.mockReset();
    mockRememberLaunchUrl.mockReset();
    mockPrepareUrlLogin.mockReset();
    mockInstallTranslationDomGuard.mockReset();
    mockReplaceState.mockReset();
    mockStorage = {};
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: { pathname: '/', search: '', reload: jest.fn() },
    });
  });

  it('hard-blocked: does not createRoot and renders the hard-blocked page', () => {
    mockIsStorageHardBlocked.mockReturnValue(true);
    const root = document.getElementById('root');

    startStandaloneApp();

    expect(mockInstallStorageFallback).toHaveBeenCalledTimes(1);
    expect(mockRenderHardBlockedPage).toHaveBeenCalledWith(root);
    expect(mockCreateRoot).not.toHaveBeenCalled();
    expect(mockInstallChunkErrorHandling).not.toHaveBeenCalled();
    expect(mockRemoveCachedLanguage).not.toHaveBeenCalled();
    expect(mockInstallTranslationDomGuard).not.toHaveBeenCalled();
    expect(mockReportClientError).toHaveBeenCalledWith(expect.any(Error), '/');
  });

  it('does nothing when #root is missing', () => {
    document.body.innerHTML = '';
    startStandaloneApp();
    expect(mockCreateRoot).not.toHaveBeenCalled();
    expect(mockRenderHardBlockedPage).not.toHaveBeenCalled();
  });

  it('skips chunk-error reloads when storage is blocked (shim would not survive reload)', () => {
    mockIsStorageBlocked.mockReturnValue(true);
    startStandaloneApp();
    expect(mockInstallChunkErrorHandling).not.toHaveBeenCalled();
    expect(mockCreateRoot).toHaveBeenCalled();
  });

  it('not hard-blocked: installs fallback, chunk handling, and renders Main in BootErrorBoundary', () => {
    startStandaloneApp();

    expect(mockInstallStorageFallback).toHaveBeenCalledTimes(1);
    expect(mockRemoveCachedLanguage).toHaveBeenCalledTimes(1);
    expect(mockRemoveCachedLanguage.mock.invocationCallOrder[0]).toBeGreaterThan(
      mockInstallStorageFallback.mock.invocationCallOrder[0],
    );
    expect(mockRemoveCachedLanguage.mock.invocationCallOrder[0]).toBeLessThan(mockRender.mock.invocationCallOrder[0]);
    expect(mockInstallChunkErrorHandling).toHaveBeenCalledTimes(1);
    expect(mockInstallTranslationDomGuard).toHaveBeenCalledTimes(1);
    expect(mockInstallTranslationDomGuard).toHaveBeenCalledWith();
    expect(mockInstallTranslationDomGuard.mock.invocationCallOrder[0]).toBeLessThan(
      mockCreateRoot.mock.invocationCallOrder[0],
    );
    expect(mockCreateRoot).toHaveBeenCalledWith(document.getElementById('root'));
    expect(mockRender).toHaveBeenCalledTimes(1);
    const element = mockRender.mock.calls[0][0] as { type: unknown; props: { children: { type: unknown } } };
    expect(element.type).toBe(BootErrorBoundary);
    expect(element.props.children.type).toBe(Main);
  });

  it('remembers the launch URL before preparing URL login credentials', () => {
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: { pathname: '/', search: '?lang=en', reload: jest.fn() },
    });

    startStandaloneApp();

    expect(mockRememberLaunchUrl).toHaveBeenCalledWith('/', '?lang=en');
    expect(mockPrepareUrlLogin).toHaveBeenCalledTimes(1);
    expect(mockRememberLaunchUrl.mock.invocationCallOrder[0]).toBeLessThan(
      mockPrepareUrlLogin.mock.invocationCallOrder[0],
    );
  });

  it('takes the theme out of the URL before the launch URL is remembered', () => {
    openUrl('?dark=1&lang=en');
    mockReplaceState.mockImplementation((_state, _title, url) => openUrl(String(url).replace(/^\/buy/, '')));

    startStandaloneApp();

    expect(mockStorage['dfx.srv.darkMode']).toBe('true');
    expect(mockRememberLaunchUrl).toHaveBeenCalledWith('/buy', '?lang=en');
    expect(mockInstallStorageFallback.mock.invocationCallOrder[0]).toBeLessThan(
      mockReplaceState.mock.invocationCallOrder[0],
    );
  });

  it('clears login session when URL has address and signature and no session is stored', () => {
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: { pathname: '/', search: '?address=0x1&signature=sig', reload: jest.fn() },
    });

    startStandaloneApp();

    expect(mockClearLoginSessionStorage).toHaveBeenCalledTimes(1);
  });

  it('clears login session when URL has session and no session is stored', () => {
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: { pathname: '/', search: '?session=abc', reload: jest.fn() },
    });

    startStandaloneApp();

    expect(mockClearLoginSessionStorage).toHaveBeenCalledTimes(1);
  });

  it('does not clear login session when URL has neither', () => {
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: { pathname: '/', search: '?lang=de', reload: jest.fn() },
    });

    startStandaloneApp();

    expect(mockClearLoginSessionStorage).not.toHaveBeenCalled();
  });

  it('does not clear login session when address is present without signature', () => {
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: { pathname: '/', search: '?address=0x1', reload: jest.fn() },
    });

    startStandaloneApp();

    expect(mockClearLoginSessionStorage).not.toHaveBeenCalled();
  });

  describe('with a session of the visitor (SEC-083)', () => {
    beforeEach(() => {
      mockStorage = { 'dfx.authenticationToken': VISITOR_SESSION, 'dfx.srv.activeWallet': 'MetaMask' };
    });

    it('keeps the session and asks before a link session of another account replaces it', () => {
      openUrl(`?session=${LINK_SESSION}&redirect=/buy`);

      startStandaloneApp();

      expect(mockClearLoginSessionStorage).not.toHaveBeenCalled();
      expect(getPendingUrlLogin()).toMatchObject({
        current: { account: 1, address: '0xvisitor' },
        target: { account: 2, address: '0xlinkauthor' },
      });
      // The app starts without the link's credentials, so neither the SDK nor the launch renewal sees them.
      expect(mockReplaceState).toHaveBeenCalledWith(window.history.state, '', '/buy');
      expect(mockRender).toHaveBeenCalledTimes(1);
    });

    it('keeps the session and asks before an address login of another address replaces it', () => {
      openUrl('?address=0xlinkauthor&signature=sig');

      startStandaloneApp();

      expect(mockClearLoginSessionStorage).not.toHaveBeenCalled();
      expect(getPendingUrlLogin()?.target).toEqual({ address: '0xlinkauthor' });
    });

    it('keeps the session when the link session is malformed', () => {
      openUrl('?session=not-a-jwt');

      startStandaloneApp();

      expect(mockClearLoginSessionStorage).not.toHaveBeenCalled();
      expect(getPendingUrlLogin()).toBeUndefined();
      expect(mockReplaceState).toHaveBeenCalledWith(window.history.state, '', '/buy');
    });

    it('signs in silently with a link of the same account', () => {
      openUrl(`?session=${jwt({ account: 1, address: '0xvisitor' })}`);

      startStandaloneApp();

      expect(mockClearLoginSessionStorage).toHaveBeenCalledTimes(1);
      expect(getPendingUrlLogin()).toBeUndefined();
      expect(takeReplacedSession()).toEqual({ token: VISITOR_SESSION, wallet: 'MetaMask' });
      expect(mockReplaceState).not.toHaveBeenCalled();
    });
  });
});
