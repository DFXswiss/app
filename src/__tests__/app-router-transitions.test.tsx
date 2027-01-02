// What the customer sees while the next screen is still loading. React Router 7 wraps every
// navigation in React.startTransition unless RouterProvider gets useTransitions={false}; with a
// transition, React keeps the previous screen on display until the next one is ready, so a click
// seems to do nothing. App.tsx opts out to keep the behaviour of version 6: the previous screen
// is hidden at once and the loading spinner of the route's Suspense boundary shows.
//
// Mounts the REAL App with a REAL createMemoryRouter. The providers App.tsx renders directly are
// pass-through stubs (as in app-widget-rerender.test.tsx); the two screens on the way are stubs:
// the settings screen suspends on a promise the test controls, which is what a screen chunk that
// is still downloading does.

import { act, render, screen, waitFor } from '@testing-library/react';
import { createMemoryRouter, RouteObject } from 'react-router-dom';
import type { DataRouter as Router } from 'react-router-dom';
import App from '../App';

jest.mock('@dfx.swiss/react', () => ({
  DfxContextProvider: ({ children }: any) => children,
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
  StyledLoadingSpinner: () => <div data-testid="loading-spinner" />,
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

jest.mock('../contexts/app-handling.context', () => ({
  AppHandlingContextProvider: ({ children }: any) => children,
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

jest.mock('../screens/account.screen', () => ({
  __esModule: true,
  default: () => <div data-testid="account-screen">account</div>,
}));

// The settings screen stays suspended until the test releases it, like a chunk still downloading.
const mockSettingsLoad: { promise?: Promise<void>; release?: () => void; done: boolean } = { done: false };
jest.mock('../screens/settings-page.screen', () => ({
  __esModule: true,
  default: function SettingsScreenStub() {
    if (!mockSettingsLoad.done) throw mockSettingsLoad.promise;
    return <div data-testid="settings-screen">settings</div>;
  },
}));

function renderAppAt(path: string): Router {
  let router: Router | undefined;
  const factory = (routes: RouteObject[]) => {
    router = createMemoryRouter(routes, { initialEntries: [path] });
    return router as Router;
  };
  render(<App routerFactory={factory} />);
  return router as Router;
}

describe('App navigation to a screen that is still loading', () => {
  beforeEach(() => {
    mockSettingsLoad.done = false;
    mockSettingsLoad.promise = new Promise<void>((resolve) => {
      mockSettingsLoad.release = () => {
        mockSettingsLoad.done = true;
        resolve();
      };
    });
  });

  it('replaces the previous screen by the loading spinner at once, then shows the new screen', async () => {
    const router = renderAppAt('/account');
    expect(await screen.findByTestId('account-screen')).toBeVisible();
    expect(screen.queryByTestId('loading-spinner')).not.toBeInTheDocument();

    await act(async () => {
      await router.navigate('/settings');
    });

    // The URL has changed, the previous screen is hidden (React keeps it mounted behind the fallback
    // with display: none) and the spinner shows while the screen loads.
    expect(router.state.location.pathname).toBe('/settings');
    expect(screen.getByTestId('account-screen')).not.toBeVisible();
    expect(screen.getByTestId('loading-spinner')).toBeVisible();
    expect(screen.queryByTestId('settings-screen')).not.toBeInTheDocument();

    await act(async () => {
      mockSettingsLoad.release?.();
    });

    await waitFor(() => expect(screen.getByTestId('settings-screen')).toBeVisible());
    expect(screen.queryByTestId('loading-spinner')).not.toBeInTheDocument();
    expect(screen.queryByTestId('account-screen')).not.toBeInTheDocument();
  });
});
