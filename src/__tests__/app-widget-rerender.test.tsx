// Regression test for: a widget attribute/property change (r2wc calling root.render() again
// with new params) must NOT recreate the router or re-navigate to the service's home route.
// Mounts the REAL App component (the shared engine behind MainWidget/MainLib) with a REAL
// createMemoryRouter, capturing the created router instance via a spy routerFactory. Every
// context provider App.tsx renders directly, plus the statically imported components it renders
// here (among them RootRoute, HomeScreen and ErrorScreen), is mocked to a trivial pass-through/stub —
// this test is
// scoped to App.tsx's own router-lifecycle logic, not to any screen's business logic. Other
// lazy-loaded screens are never required (React.lazy only imports on actual navigation, and
// this test never navigates to a route that resolves to one).
// A second block checks that a library/widget mount drops the session an earlier widget left in
// the host page's localStorage before the SDK provider inside App reads it (SEC-076).

import { act, render, waitFor } from '@testing-library/react';
import { createMemoryRouter, RouteObject } from 'react-router-dom';
import type { DataRouter as Router } from 'react-router-dom';
import App, { Service, WidgetParams } from '../App';
import MainLib from '../Main.lib';

// The stored token as the SDK's provider finds it when it mounts (the real one reads it then).
const mockTokensSeenBySdk: (string | null)[] = [];

jest.mock('@dfx.swiss/react', () => ({
  DfxContextProvider: ({ children }: any) => {
    mockTokensSeenBySdk.push(globalThis.localStorage.getItem('dfx.authenticationToken'));
    return children;
  },
  PaymentRoutesContextProvider: ({ children }: any) => children,
  SupportChatContextProvider: ({ children }: any) => children,
  // App statically imports the RealUnit workspace, whose nav reads these at load time.
  UserRole: {
    ADMIN: 'Admin',
    REALUNIT: 'RealUnit',
    COMPLIANCE: 'Compliance',
    SUPPORT: 'Support',
  },
}));

jest.mock('@dfx.swiss/react-components', () => ({
  SpinnerSize: { SM: 'sm', LG: 'lg' },
  StyledLoadingSpinner: () => null,
}));

jest.mock('../contexts/window.context', () => ({
  WindowContextProvider: ({ children }: any) => children,
  useWindowContext: () => ({}),
}));

jest.mock('../contexts/session-user.context', () => ({
  SessionUserProvider: ({ children }: any) => children,
  useSessionUser: () => ({}),
}));

jest.mock('../contexts/balance.context', () => ({
  BalanceContextProvider: ({ children }: any) => children,
  useBalanceContext: () => ({ getBalances: () => [], readBalances: () => undefined, hasBalance: false }),
}));

jest.mock('../contexts/order-ui.context', () => ({
  OrderUIContextProvider: ({ children }: any) => children,
  useOrderUIContext: () => ({}),
}));

let lastAppHandlingParams: WidgetParams | undefined;
jest.mock('../contexts/app-handling.context', () => ({
  AppHandlingContextProvider: (props: any) => {
    lastAppHandlingParams = props.params;
    return props.children;
  },
  useAppHandlingContext: () => ({}),
}));

jest.mock('../contexts/settings.context', () => ({
  SettingsContextProvider: ({ children }: any) => children,
  useSettingsContext: () => ({}),
}));

jest.mock('../contexts/wallet.context', () => ({
  WalletContextProvider: ({ children }: any) => children,
  useWalletContext: () => ({}),
}));

jest.mock('../components/deleted-address-notice', () => ({
  DeletedAddressGate: ({ children }: any) => children,
}));

jest.mock('../components/layout-wrapper', () => ({
  LayoutWrapper: ({ children }: any) => children,
}));

jest.mock('../components/root-route', () => ({
  __esModule: true,
  default: () => <div data-testid="root-route">root</div>,
}));

jest.mock('../screens/home.screen', () => ({
  __esModule: true,
  default: () => <div data-testid="home-screen">home</div>,
}));

jest.mock('../screens/error.screen', () => ({
  __esModule: true,
  default: () => <div data-testid="error-screen">error</div>,
}));

jest.mock('../contexts/payment-link.context', () => ({
  PaymentLinkProvider: ({ children }: any) => children,
  usePaymentLinkContext: () => ({}),
}));

jest.mock('../contexts/payment-link-pos.context', () => ({
  __esModule: true,
  default: ({ children }: any) => children,
  usePaymentPosContext: () => ({}),
}));

jest.mock('../contexts/realunit.context', () => ({
  RealunitContextProvider: ({ children }: any) => children,
  useRealunitContext: () => ({}),
}));

jest.mock('../screens/compliance-user.screen', () => ({
  __esModule: true,
  default: () => null,
}));

function createCapturingRouterFactory() {
  let router: Router | undefined;
  const factory = jest.fn((routes: RouteObject[]) => {
    router = createMemoryRouter(routes);
    return router as Router;
  });
  return { factory, getRouter: () => router as Router };
}

describe('App widget re-render stability (router + home navigation)', () => {
  beforeEach(() => {
    lastAppHandlingParams = undefined;
  });

  it('keeps the router and the current route stable and re-forwards params props across a widget attribute re-render', async () => {
    const { factory, getRouter } = createCapturingRouterFactory();
    const initialParams: WidgetParams = { service: Service.CONNECT, lang: 'en' };

    const { rerender } = render(<App routerFactory={factory} params={initialParams} />);

    // First mount: router created exactly once, navigated to the service's home route.
    expect(factory).toHaveBeenCalledTimes(1);
    const router = getRouter();
    await waitFor(() => expect(router.state.location.pathname).toBe('/connect'));
    // App.tsx prop-forwarding only (AppHandlingContextProvider is fully mocked here).
    expect(lastAppHandlingParams?.lang).toBe('en');

    // Customer navigates deeper (past the start screen).
    await act(async () => {
      router.navigate('/login');
    });
    await waitFor(() => expect(router.state.location.pathname).toBe('/login'));

    // Simulate a widget attribute change: r2wc calls root.render() again with new params,
    // re-executing App() on the SAME mounted React root (same fiber, hook state preserved).
    const changedParams: WidgetParams = { service: Service.CONNECT, lang: 'de' };
    rerender(<App routerFactory={factory} params={changedParams} />);

    // Router must not be recreated...
    expect(factory).toHaveBeenCalledTimes(1);
    // ...and the customer must still be on the route they navigated to, not kicked back home.
    await waitFor(() => expect(getRouter().state.location.pathname).toBe('/login'));
    // Asserts only that App.tsx re-forwards the raw `params` prop to the (mocked)
    // AppHandlingContextProvider on re-render — not that arbitrary params are live inside
    // the real context (real params are read once at init; only personalIban is live-wired).
    expect(lastAppHandlingParams?.lang).toBe('de');
  });

  it('still navigates to the service home route on the very first mount (unchanged behavior)', async () => {
    const { factory, getRouter } = createCapturingRouterFactory();
    render(<App routerFactory={factory} params={{ service: Service.CONNECT }} />);

    await waitFor(() => expect(getRouter().state.location.pathname).toBe('/connect'));
  });

  it('never navigates when no service is set (standalone/app scenario unaffected)', async () => {
    const { factory, getRouter } = createCapturingRouterFactory();
    render(<App routerFactory={factory} />);

    await waitFor(() => expect(getRouter()).toBeDefined());
    expect(getRouter().state.location.pathname).toBe('/');
  });
});

// The widget (Main.widget) and the library (Main.lib) reset the stored session before they render App; App itself
// leaves storage alone. MainLib is the lighter of the two entry points: no web-component globals, no boot boundary.
describe('widget session storage through the library entry point (SEC-076)', () => {
  const TOKEN_KEY = 'dfx.authenticationToken';
  const WALLET_KEY = 'dfx.srv.activeWallet';
  const PARAMS_KEY = 'dfx.srv.queryParams';

  beforeEach(() => {
    mockTokensSeenBySdk.length = 0;
    localStorage.clear();
    sessionStorage.clear();
    localStorage.setItem(TOKEN_KEY, 'earlier-customer-jwt');
    localStorage.setItem(WALLET_KEY, 'MetaMask');
    localStorage.setItem(PARAMS_KEY, '{"redirect":"/sell","type":"Address"}');
    localStorage.setItem('dfx.srv.language', 'de');
    localStorage.setItem('host.key', 'host');
    sessionStorage.setItem('host.session', 'host');
  });

  it('drops the session an earlier widget stored before the SDK mounts, and only that', () => {
    render(<MainLib service={Service.CONNECT} />);

    expect(mockTokensSeenBySdk[0]).toBeNull();
    expect(localStorage.getItem(TOKEN_KEY)).toBeNull();
    expect(localStorage.getItem(WALLET_KEY)).toBeNull();
    expect(localStorage.getItem(PARAMS_KEY)).toBeNull();
    expect(localStorage.getItem('dfx.srv.language')).toBe('de');
    expect(localStorage.getItem('host.key')).toBe('host');
    expect(sessionStorage.getItem('host.session')).toBe('host');
  });

  // The i18next cache key may belong to the host page's own i18next: the widget's start (App, which sets up the
  // languages when it loads) leaves it alone also while languageFromAccount is on; only the standalone start
  // removes it (boot-standalone.ts).
  it("leaves the host page's i18next language cache alone when the widget starts", () => {
    jest.isolateModules(() => {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const { FeatureFlags } = require('../config/feature-flags');
      FeatureFlags.languageFromAccount = true;
      localStorage.setItem('i18nextLng', 'fr');

      require('../App');
    });
    render(<MainLib service={Service.CONNECT} />);

    expect(localStorage.getItem('i18nextLng')).toBe('fr');
  });

  it('drops the stored session also when the widget has only part of the credentials', () => {
    render(<MainLib address="addr" />);

    expect(mockTokensSeenBySdk[0]).toBeNull();
    expect(localStorage.getItem(TOKEN_KEY)).toBeNull();
  });

  it('keeps the session the customer started in this widget across an attribute re-render', () => {
    const { rerender } = render(<MainLib lang="en" />);
    localStorage.setItem(TOKEN_KEY, 'this-customer-jwt');

    rerender(<MainLib lang="de" />);

    expect(localStorage.getItem(TOKEN_KEY)).toBe('this-customer-jwt');
    expect(mockTokensSeenBySdk[mockTokensSeenBySdk.length - 1]).toBe('this-customer-jwt');
  });

  it('drops the session again when the library mounts anew', () => {
    const first = render(<MainLib lang="en" />);
    localStorage.setItem(TOKEN_KEY, 'this-customer-jwt');
    first.unmount();
    mockTokensSeenBySdk.length = 0;

    render(<MainLib lang="en" />);

    expect(mockTokensSeenBySdk[0]).toBeNull();
    expect(localStorage.getItem(TOKEN_KEY)).toBeNull();
  });

  it('leaves the stored session to App itself, as the standalone app has it', () => {
    const { factory } = createCapturingRouterFactory();

    render(<App routerFactory={factory} />);

    expect(mockTokensSeenBySdk[0]).toBe('earlier-customer-jwt');
    expect(localStorage.getItem(TOKEN_KEY)).toBe('earlier-customer-jwt');
    expect(localStorage.getItem(WALLET_KEY)).toBe('MetaMask');
    expect(localStorage.getItem(PARAMS_KEY)).toBe('{"redirect":"/sell","type":"Address"}');
  });
});
