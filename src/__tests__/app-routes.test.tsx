// Covers the route table in App.tsx: every lazily loaded screen import, the redirect loaders
// and the Suspense fallback. The providers and statically imported screens are stubbed as in
// app-widget-rerender.test.tsx, and every lazily imported screen module is replaced by stubs
// before App is required, so the test checks App.tsx's own wiring, not the screens.

import { act, fireEvent, render, screen } from '@testing-library/react';
import { readdirSync, readFileSync } from 'fs';
import { join, relative } from 'path';
import { PropsWithChildren, type JSX } from 'react';
import { createMemoryRouter, LoaderFunctionArgs, RouteObject, RouterProvider } from 'react-router-dom';
import { WALLET_ROUTES, WALLET_SCREEN_ROUTES } from '../components/home/wallet/passkey-wallet-routes';
import { isInternalPage } from '../config/internal-pages';
import { isOwnPage, useBackNavigation, useTrackAppHistory } from '../hooks/back-navigation.hook';

type AppModule = typeof import('../App');

// What a visit of a route rendered, in order: the hardware-key gate and the screens (switch internalPages).
const mockRendered: string[] = [];

jest.mock('@dfx.swiss/react', () => ({
  DfxContextProvider: ({ children }: PropsWithChildren) => children,
  PaymentRoutesContextProvider: ({ children }: PropsWithChildren) => children,
  SupportChatContextProvider: ({ children }: PropsWithChildren) => children,
  UserRole: { ADMIN: 'Admin', REALUNIT: 'RealUnit', COMPLIANCE: 'Compliance', SUPPORT: 'Support' },
}));

jest.mock('@dfx.swiss/react-components', () => ({
  SpinnerSize: { SM: 'sm', LG: 'lg' },
  StyledLoadingSpinner: () => <div>loading</div>,
}));

jest.mock('../contexts/window.context', () => ({
  WindowContextProvider: ({ children }: PropsWithChildren) => children,
}));
jest.mock('../contexts/balance.context', () => ({
  BalanceContextProvider: ({ children }: PropsWithChildren) => children,
}));
jest.mock('../contexts/order-ui.context', () => ({
  OrderUIContextProvider: ({ children }: PropsWithChildren) => children,
}));
jest.mock('../contexts/app-handling.context', () => ({
  AppHandlingContextProvider: ({ children }: PropsWithChildren) => children,
  // the way back of every route below (useBackNavigation -> useNavigation)
  useAppHandlingContext: () => ({ params: {}, redirectPath: undefined, setRedirectPath: () => undefined }),
}));
jest.mock('../contexts/settings.context', () => ({
  SettingsContextProvider: ({ children }: PropsWithChildren) => children,
}));
jest.mock('../contexts/wallet.context', () => ({
  WalletContextProvider: ({ children }: PropsWithChildren) => children,
}));
jest.mock('../contexts/payment-link.context', () => ({
  PaymentLinkProvider: ({ children }: PropsWithChildren) => children,
}));
jest.mock('../contexts/payment-link-pos.context', () => ({
  __esModule: true,
  default: ({ children }: PropsWithChildren) => children,
}));
jest.mock('../contexts/realunit.context', () => ({
  RealunitContextProvider: ({ children }: PropsWithChildren) => children,
}));
jest.mock('../components/deleted-address-notice', () => ({
  DeletedAddressGate: ({ children }: PropsWithChildren) => children,
}));
jest.mock('../components/layout-wrapper', () => ({
  LayoutWrapper: ({ children }: PropsWithChildren) => children,
}));
jest.mock('../components/hardware-key/hardware-key-gate', () => ({
  HardwareKeyGate: ({ children }: PropsWithChildren) => {
    mockRendered.push('gate');
    return children;
  },
}));
jest.mock('../components/realunit/workspace', () => ({
  RealunitWorkspace: jest.requireActual('react-router-dom').Outlet,
}));
jest.mock('../components/root-route', () => ({ __esModule: true, default: () => <div>root route</div> }));
jest.mock('../screens/home.screen', () => ({ __esModule: true, default: () => null }));
jest.mock('../screens/error.screen', () => ({
  __esModule: true,
  default: () => {
    mockRendered.push('error page');
    return null;
  },
}));
jest.mock('../screens/compliance-user.screen', () => ({ __esModule: true, default: () => null }));

// Each lazily imported screen is replaced by a module with the screen file's real export names,
// every export a distinct stub component, so a loader that picks the wrong export fails.
const appSource = readFileSync(join(__dirname, '../App.tsx'), 'utf8');
const lazyScreenLoads = Array.from(
  appSource.matchAll(
    /import\('\.\/(screens\/[^']+)'\)(?:\.then\(\(module\) => \(\{\s*default: module\.(\w+),?\s*\}\)\))?/g,
  ),
  (match) => ({ path: match[1], exportName: match[2] ?? 'default' }),
);
const screenStubs = new Map<string, Record<string, () => JSX.Element | null>>();
for (const { path } of lazyScreenLoads) {
  if (screenStubs.has(path)) continue;
  const source = readFileSync(join(__dirname, `../${path}.tsx`), 'utf8');
  const names = Array.from(source.matchAll(/^export (?:function|const|class) (\w+)/gm), (match) => match[1]);
  const stubs = Object.fromEntries(
    ['default', ...names].map((name) => [
      name,
      path === 'screens/wallet-partner-dashboard.screen' && name === 'default'
        ? () => <div data-testid="wallet-partner-dashboard-screen" />
        : () => {
            mockRendered.push(path);
            return null;
          },
    ]),
  );
  screenStubs.set(path, stubs);
  jest.doMock(`../${path}`, () => ({ __esModule: true, ...stubs }));
}

// App is required after the screen stubs above are registered.
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { Routes, lazyScreenImports, featureRoute } = require('../App') as AppModule;
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { FeatureFlags } = require('../config/feature-flags') as typeof import('../config/feature-flags');

// Every test starts with the staff pages on and switches them off itself (switch internalPages).
const shippedInternalPages = FeatureFlags.internalPages;
beforeEach(() => {
  FeatureFlags.internalPages = true;
});
afterAll(() => {
  FeatureFlags.internalPages = shippedInternalPages;
});

function searchRoute(routes: RouteObject[], path: string): RouteObject | undefined {
  for (const route of routes) {
    const match = route.path === path ? route : route.children && searchRoute(route.children, path);
    if (match) return match;
  }
  return undefined;
}

function findRoute(routes: RouteObject[], path: string): RouteObject {
  const route = searchRoute(routes, path);
  if (!route) throw new Error(`Route ${path} not found`);
  return route;
}

function collectPaths(routes: RouteObject[]): string[] {
  return routes.flatMap((route) => [
    ...(route.path === undefined ? [] : [route.path]),
    ...(route.children ? collectPaths(route.children) : []),
  ]);
}

async function load(path: string, url: string): Promise<Response> {
  const loader = findRoute(Routes as RouteObject[], path).loader as (args: LoaderFunctionArgs) => Promise<Response>;
  return loader({ request: new Request(url), url: new URL(url), params: {}, pattern: path, context: undefined });
}

describe('App routes', () => {
  it('renders the root route at the index', () => {
    const root = (Routes as RouteObject[])[0].children?.find((route) => route.index);

    expect(root).toBeDefined();
    const { unmount } = render(<>{root?.element}</>);
    expect(screen.getByText('root route')).toBeInTheDocument();
    unmount();
  });

  it('loads the intended export for every lazily loaded screen', async () => {
    expect(lazyScreenLoads.length).toBeGreaterThan(0);
    expect(lazyScreenImports).toHaveLength(lazyScreenLoads.length);

    const modules = await Promise.all(lazyScreenImports.map((loadScreen) => loadScreen()));

    modules.forEach((module, index) => {
      const { path, exportName } = lazyScreenLoads[index];
      const stub = screenStubs.get(path)?.[exportName];
      expect(stub).toBeDefined();
      expect(module.default).toBe(stub);
    });
  });

  it('loads the Kundengelder lines screen from its named export, not the default', async () => {
    const index = lazyScreenLoads.findIndex(
      ({ exportName }) => exportName === 'DashboardFinancialKundengelderLinesScreen',
    );
    const stubs = screenStubs.get('screens/dashboard-financial-kundengelder.screen');

    expect(index).toBeGreaterThanOrEqual(0);
    const module = await lazyScreenImports[index]();
    expect(module.default).toBe(stubs?.DashboardFinancialKundengelderLinesScreen);
    expect(module.default).not.toBe(stubs?.default);
  });

  it('redirects the old payment link path to /pl and keeps the query', async () => {
    const response = await load('payment-link', 'https://app.example/payment-link?lightning=abc');

    expect(response.status).toBe(302);
    expect(response.headers.get('Location')).toBe('/pl?lightning=abc');
  });

  it('redirects the old recommendation path to /account and keeps the query', async () => {
    const response = await load('recommendation', 'https://app.example/recommendation?code=xyz');

    expect(response.status).toBe(302);
    expect(response.headers.get('Location')).toBe('/account?code=xyz');
  });

  // No app switch gates the fiat balance orders: the DFX API refuses its routes while its own switch is off.
  it('opens the fiat balance orders without a loader of the app', () => {
    expect(findRoute(Routes as RouteObject[], 'wallet/fiat-balance').loader).toBeUndefined();
  });

  it('opens a passkey transaction page on the same home screen as /wallet', () => {
    const wallet = findRoute(Routes as RouteObject[], 'wallet');
    const transaction = findRoute(Routes as RouteObject[], 'wallet/tx/:txid');

    expect((transaction.element as JSX.Element).type).toBe((wallet.element as JSX.Element).type);
  });

  it('opens the details page of an asset on the same home screen as /wallet', () => {
    const wallet = findRoute(Routes as RouteObject[], 'wallet');
    const asset = findRoute(Routes as RouteObject[], 'wallet/asset/:asset');

    expect((asset.element as JSX.Element).type).toBe((wallet.element as JSX.Element).type);
  });

  it('declares exactly the passkey wallet routes that getMode treats as the wallet', () => {
    // /wallet/hardware is a screen of its own behind the switch hardwareWallets (tested below), not a desk page.
    const declared = collectPaths(Routes as RouteObject[]).filter(
      (path) => (path === 'wallet' || path.startsWith('wallet/')) && path !== 'wallet/hardware',
    );
    const wallet = findRoute(Routes as RouteObject[], 'wallet');

    // The wallet pages with a screen of their own (WALLET_SCREEN_ROUTES) are wallet routes too, but not desk pages.
    expect([...declared].sort()).toEqual(
      [...WALLET_ROUTES, ...WALLET_SCREEN_ROUTES].map((route) => route.slice(1)).sort(),
    );
    for (const path of WALLET_ROUTES.map((route) => route.slice(1))) {
      expect((findRoute(Routes as RouteObject[], path).element as JSX.Element).type).toBe(
        (wallet.element as JSX.Element).type,
      );
    }
    expect(searchRoute(Routes as RouteObject[], `wallet/${String.fromCharCode(112, 97, 121)}`)).toBeUndefined();
  });

  describe('hardware wallets route (switch hardwareWallets)', () => {
    const shipped = FeatureFlags.hardwareWallets;

    afterEach(() => {
      FeatureFlags.hardwareWallets = shipped;
    });

    function loadHardware(): unknown {
      const loader = findRoute(Routes as RouteObject[], 'wallet/hardware').loader as () => unknown;
      return loader();
    }

    it('opens the hardware wallet screen, not the wallet desk', () => {
      const hardware = findRoute(Routes as RouteObject[], 'wallet/hardware');
      const wallet = findRoute(Routes as RouteObject[], 'wallet');

      expect((hardware.element as JSX.Element).type).not.toBe((wallet.element as JSX.Element).type);
      expect(lazyScreenLoads.map(({ path }) => path)).toContain('screens/hardware-wallet.screen');
    });

    it('lets the route through while the switch is on', () => {
      FeatureFlags.hardwareWallets = true;

      expect(loadHardware()).toBeNull();
    });

    it('answers 404 like an unknown path while the switch is off', () => {
      FeatureFlags.hardwareWallets = false;

      let thrown: unknown;
      try {
        loadHardware();
      } catch (error) {
        thrown = error;
      }
      expect(thrown).toBeInstanceOf(Response);
      expect((thrown as Response).status).toBe(404);
    });

    it('gates any switch the same way', () => {
      const serviceNotice = FeatureFlags.serviceNotice;
      try {
        FeatureFlags.serviceNotice = false;
        expect(() => featureRoute('serviceNotice')).toThrow(Response);
        FeatureFlags.serviceNotice = true;
        expect(featureRoute('serviceNotice')).toBeNull();
      } finally {
        FeatureFlags.serviceNotice = serviceNotice;
      }
    });
  });

  // Waystone is a network of the main wallet (/wallet), no page of its own: the old route /wallet/waystone is gone and
  // answers like any unknown path.
  it('declares no route /wallet/waystone and loads no Waystone screen', () => {
    expect(searchRoute(Routes as RouteObject[], 'wallet/waystone')).toBeUndefined();
    expect(lazyScreenLoads.map(({ path }) => path)).not.toContain('screens/waystone-experiment.screen');
  });

  // /wallet/new (switch walletNewEntry): the direct entry for a new wallet, on the same home screen as /wallet.
  describe('new-wallet entry route (switch walletNewEntry)', () => {
    const original = FeatureFlags.walletNewEntry;

    afterEach(() => {
      FeatureFlags.walletNewEntry = original;
    });

    function loadNewEntry(): unknown {
      const loader = findRoute(Routes as RouteObject[], 'wallet/new').loader as () => unknown;
      return loader();
    }

    it('opens on the same home screen as /wallet while the switch is on', () => {
      FeatureFlags.walletNewEntry = true;
      const entry = findRoute(Routes as RouteObject[], 'wallet/new');
      const wallet = findRoute(Routes as RouteObject[], 'wallet');

      expect(loadNewEntry()).toBeNull();
      expect((entry.element as JSX.Element).type).toBe((wallet.element as JSX.Element).type);
      // /wallet itself stays without a loader of the app: it opens whatever the switch says
      expect(wallet.loader).toBeUndefined();
    });

    it('answers 404 like an unknown path while the switch is off', () => {
      FeatureFlags.walletNewEntry = false;

      let thrown: unknown;
      try {
        loadNewEntry();
      } catch (error) {
        thrown = error;
      }
      expect(thrown).toBeInstanceOf(Response);
      expect((thrown as Response).status).toBe(404);
    });
  });

  describe('support pages of the wallet (switch walletSupport)', () => {
    const original = FeatureFlags.walletSupport;
    const PATHS = ['wallet/support', 'wallet/support/new', 'wallet/support/ticket'];

    afterEach(() => {
      FeatureFlags.walletSupport = original;
    });

    function load(path: string): unknown {
      const loader = findRoute(Routes as RouteObject[], path).loader as (args: LoaderFunctionArgs) => unknown;
      const url = `https://app.example/${path}`;
      return loader({ request: new Request(url), url: new URL(url), params: {}, pattern: path, context: undefined });
    }

    it.each(PATHS)('opens /%s on the wallet desk while the switch is on', (path) => {
      FeatureFlags.walletSupport = true;
      expect(load(path)).toBeNull();
      const wallet = findRoute(Routes as RouteObject[], 'wallet');
      expect((findRoute(Routes as RouteObject[], path).element as JSX.Element).type).toBe(
        (wallet.element as JSX.Element).type,
      );
    });

    it.each(PATHS)('answers /%s like an unknown path while the switch is off', (path) => {
      FeatureFlags.walletSupport = false;
      let thrown: unknown;
      try {
        load(path);
      } catch (caught) {
        thrown = caught;
      }
      expect(thrown).toBeInstanceOf(Response);
      expect((thrown as Response).status).toBe(404);
    });
  });

  describe('selection and settings pages of the glass wallet (switch walletGlassDesign)', () => {
    const original = FeatureFlags.walletGlassDesign;
    const PATHS = [
      'wallet/receive/choice',
      'wallet/send/choice',
      'wallet/wallets',
      'wallet/words',
      'wallet/other-app',
      'wallet/block-passkey',
    ];

    afterEach(() => {
      FeatureFlags.walletGlassDesign = original;
    });

    const load = (path: string): unknown => (findRoute(Routes as RouteObject[], path).loader as () => unknown)();

    it.each(PATHS)('opens /%s on the wallet desk while the switch is on', (path) => {
      FeatureFlags.walletGlassDesign = true;
      expect(load(path)).toBeNull();
      const wallet = findRoute(Routes as RouteObject[], 'wallet');
      expect((findRoute(Routes as RouteObject[], path).element as JSX.Element).type).toBe(
        (wallet.element as JSX.Element).type,
      );
    });

    it.each(PATHS)('answers /%s like an unknown path while the switch is off', (path) => {
      FeatureFlags.walletGlassDesign = false;
      let thrown: unknown;
      try {
        load(path);
      } catch (caught) {
        thrown = caught;
      }
      expect(thrown).toBeInstanceOf(Response);
      expect((thrown as Response).status).toBe(404);
    });
  });

  describe('DFX Ultra route', () => {
    const original = FeatureFlags.ultra;

    afterEach(() => {
      FeatureFlags.ultra = original;
    });

    function loadUltraRoute(): unknown {
      const loader = findRoute(Routes as RouteObject[], 'wallet/ultra').loader as (args: LoaderFunctionArgs) => unknown;
      const url = 'https://app.example/wallet/ultra';
      return loader({
        request: new Request(url),
        url: new URL(url),
        params: {},
        pattern: 'wallet/ultra',
        context: undefined,
      });
    }

    it('opens /wallet/ultra while the switch is on', () => {
      FeatureFlags.ultra = true;

      expect(loadUltraRoute()).toBeNull();
    });

    it('answers /wallet/ultra like an unknown path while the switch is off', () => {
      FeatureFlags.ultra = false;
      let thrown: unknown;
      try {
        loadUltraRoute();
      } catch (caught) {
        thrown = caught;
      }

      expect(thrown).toBeInstanceOf(Response);
      expect((thrown as Response).status).toBe(404);
    });
  });

  describe('wallet referral route', () => {
    const original = FeatureFlags.walletReferral;

    afterEach(() => {
      FeatureFlags.walletReferral = original;
    });

    function loadReferralRoute(): unknown {
      const loader = findRoute(Routes as RouteObject[], 'wallet/referral').loader as (
        args: LoaderFunctionArgs,
      ) => unknown;
      const url = 'https://app.example/wallet/referral';
      return loader({
        request: new Request(url),
        url: new URL(url),
        params: {},
        pattern: 'wallet/referral',
        context: undefined,
      });
    }

    it('opens /wallet/referral while the switch is on', () => {
      FeatureFlags.walletReferral = true;

      expect(loadReferralRoute()).toBeNull();
    });

    it('answers /wallet/referral like an unknown path while the switch is off', () => {
      FeatureFlags.walletReferral = false;
      let thrown: unknown;
      try {
        loadReferralRoute();
      } catch (caught) {
        thrown = caught;
      }

      expect(thrown).toBeInstanceOf(Response);
      expect((thrown as Response).status).toBe(404);
    });
  });

  describe('wallet KYC route (switch walletKyc)', () => {
    const original = FeatureFlags.walletKyc;

    afterEach(() => {
      FeatureFlags.walletKyc = original;
    });

    function loadKycRoute(): unknown {
      const loader = findRoute(Routes as RouteObject[], 'wallet/kyc').loader as (args: LoaderFunctionArgs) => unknown;
      const url = 'https://app.example/wallet/kyc?return=buy';
      return loader({
        request: new Request(url),
        url: new URL(url),
        params: {},
        pattern: 'wallet/kyc',
        context: undefined,
      });
    }

    it('opens /wallet/kyc while the switch is on', () => {
      FeatureFlags.walletKyc = true;

      expect(loadKycRoute()).toBeNull();
    });

    it('answers /wallet/kyc like an unknown path while the switch is off', () => {
      FeatureFlags.walletKyc = false;
      let thrown: unknown;
      try {
        loadKycRoute();
      } catch (caught) {
        thrown = caught;
      }

      expect(thrown).toBeInstanceOf(Response);
      expect((thrown as Response).status).toBe(404);
    });
  });

  describe('hardware-key gate', () => {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { HardwareKeyGate } = require('../components/hardware-key/hardware-key-gate');

    function isGated(element: unknown): boolean {
      if (!element || typeof element !== 'object') return false;
      const node = element as { type?: unknown; props?: { children?: unknown } };
      if (node.type === HardwareKeyGate) return true;
      const children = node.props?.children;
      return Array.isArray(children) ? children.some(isGated) : isGated(children);
    }

    function gatedPaths(routes: RouteObject[], parent = '', parentGated = false): string[] {
      return routes.flatMap((route) => {
        const path = route.path === undefined ? parent : [parent, route.path].filter(Boolean).join('/');
        const gated = parentGated || isGated(route.element);
        return [
          ...(route.path !== undefined && gated ? [path] : []),
          ...(route.children ? gatedPaths(route.children, path, gated) : []),
        ];
      });
    }

    const gated = gatedPaths(Routes as RouteObject[]).map((path) => path.replace(/^\/+/, ''));

    it.each([
      'compliance',
      'compliance/user/:id',
      'compliance/*',
      'support/user/:id',
      'support/dashboard',
      'support/dashboard/issue/:id',
      'notes',
      'templates',
      'realunit',
      'realunit/treasury',
      'dashboard',
      'dashboard/financial/kundengelder/lines',
      'sitemap',
      'sepa',
      'sepa/manual',
      'blockchain/tx',
      'buyCrypto/update',
      'kyc/log',
      'file/download',
      'admin/hardware-keys',
      'hardware-key/approve',
      'support/debug',
    ])('puts the staff route %s behind the gate', (path) => {
      expect(gated).toContain(path);
    });

    it.each(['buy', 'sell', 'kyc', 'account', 'support', 'support/chat', 'tx/:id', 'partner/onboarding-fee'])(
      'leaves the customer route %s without the gate',
      (path) => {
        expect(gated).not.toContain(path);
      },
    );

    it('serves the staff sign-in screen itself without a second gate', () => {
      expect(gated).not.toContain('hardware-key');
    });

    it('serves the page for a further YubiKey without the gate: the pending session adds a key there', () => {
      expect(gated).not.toContain('hardware-key/add');
    });

    // the admin area (canOpenAdminArea) is open to Admin and SuperAdmin, and the endpoints of the page need a proven
    // session of either
    it('asks Admin and SuperAdmin for the proof on the admin page, the roles the admin area admits', () => {
      const element = findRoute(Routes as RouteObject[], 'admin/hardware-keys').element as JSX.Element;
      const gate = element.props.children as JSX.Element;

      expect(gate.type).toBe(HardwareKeyGate);
      expect(gate.props.proofFor).toEqual(['Admin', 'SuperAdmin']);
    });

    // React Router renders sibling routes without a key: the gate of /admin/hardware-keys has the same type as the
    // sitemap's gate, so only its own key keeps it from taking over that open gate
    it('gives the gate of /admin/hardware-keys its own identity', () => {
      const element = findRoute(Routes as RouteObject[], 'admin/hardware-keys').element as JSX.Element;

      expect((element.props.children as JSX.Element).key).toBe('admin-hardware-keys');
    });
  });

  // The staff sign-in has no switch of this app: the API's switch hardwareKeyLogin only decides whether the proof is
  // required, and the API serves the hardware-key routes in both positions.
  describe('staff sign-in routes', () => {
    const paths = ['hardware-key', 'hardware-key/add', 'hardware-key/approve', 'admin/hardware-keys'];

    // the page for a further YubiKey works with the pending session, so no gate may ask it for a proof first
    it('serves /hardware-key/add without the gate, as a screen of its own', () => {
      const screenOf = (path: string) =>
        ((findRoute(Routes as RouteObject[], path).element as JSX.Element).props.children as JSX.Element).type;

      expect(screenOf('hardware-key/add')).not.toBe(screenOf('hardware-key'));
      expect(lazyScreenLoads.map(({ path }) => path)).toContain('screens/hardware-key-add.screen');
    });

    it.each(paths)('serves /%s without a switch loader of the app', (path) => {
      expect(findRoute(Routes as RouteObject[], path).loader).toBeUndefined();
    });
  });

  // The staff pages move to the dashboard, and this page approves the YubiKey registered there: it is the one deliberate
  // exception to the switch internalPages, and stays reachable behind the proof gate.
  describe('approval of a YubiKey registered on the dashboard', () => {
    const original = { ...FeatureFlags };

    afterEach(() => {
      Object.assign(FeatureFlags, original);
    });

    // Opens the address with every switch of the app in one position, also a switch added later, and answers the status
    // with which the route table refused it (undefined: the page opens). A switched-off route answers from its loader.
    async function refusalOf(address: string, on: boolean): Promise<number | undefined> {
      for (const name of Object.keys(FeatureFlags)) FeatureFlags[name as keyof typeof FeatureFlags] = on;
      const router = createMemoryRouter(Routes as RouteObject[], { initialEntries: [address] });
      await new Promise((resolve) => setTimeout(resolve, 0));
      const [error] = Object.values(router.state.errors ?? {});
      const matched = router.state.matches.map(({ route }) => route.path);
      router.dispose();
      expect(matched).toContain(address.slice(1));
      return error?.status;
    }

    it('asks for the proof by the status of the API, without a role list, with a gate of its own identity', () => {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const { HardwareKeyGate } = require('../components/hardware-key/hardware-key-gate');
      const element = findRoute(Routes as RouteObject[], 'hardware-key/approve').element as JSX.Element;
      const gate = element.props.children as JSX.Element;

      expect(gate.type).toBe(HardwareKeyGate);
      expect(gate.key).toBe('hardware-key-approve');
      expect(gate.props.proofFor).toBeUndefined();
      expect(lazyScreenLoads.map(({ path }) => path)).toContain('screens/hardware-key-approve.screen');
    });

    // A switch that closes this page with the staff pages fails here, whatever its name. The switched staff page next to
    // it shows that the check sees a closed page.
    it.each([
      [true, undefined],
      [false, 404],
    ])(
      'opens with every switch of the app %s, while a switched staff page then answers %s',
      async (on, switchedStaffPage) => {
        expect(await refusalOf('/support/debug', on)).toBe(switchedStaffPage);
        expect(await refusalOf('/hardware-key/approve', on)).toBeUndefined();
      },
    );
  });

  describe('switch debugQuery', () => {
    const original = FeatureFlags.debugQuery;

    afterEach(() => {
      FeatureFlags.debugQuery = original;
    });

    function loadDebugRoute(): unknown {
      const loader = findRoute(Routes as RouteObject[], 'support/debug').loader as (
        args: LoaderFunctionArgs,
      ) => unknown;
      const url = 'https://app.example/support/debug';
      return loader({
        request: new Request(url),
        url: new URL(url),
        params: {},
        pattern: 'support/debug',
        context: undefined,
      });
    }

    it('opens /support/debug while the switch is on', () => {
      FeatureFlags.debugQuery = true;

      expect(loadDebugRoute()).toBeNull();
    });

    it('answers /support/debug like an unknown path while the switch is off', () => {
      FeatureFlags.debugQuery = false;

      let thrown: unknown;
      try {
        loadDebugRoute();
      } catch (error) {
        thrown = error;
      }
      expect(thrown).toBeInstanceOf(Response);
      expect((thrown as Response).status).toBe(404);
    });

    it('lets featureRoute pass a switch that is on and refuse one that is off', () => {
      FeatureFlags.debugQuery = true;
      expect(featureRoute('debugQuery')).toBeNull();

      FeatureFlags.debugQuery = false;
      expect(() => featureRoute('debugQuery')).toThrow(Response);
    });
  });

  // before the visits of every page below, which load the screens
  it('shows the loading spinner while a lazy screen is loading', () => {
    const { unmount } = render(<>{findRoute(Routes as RouteObject[], 'sitemap').element}</>);

    expect(screen.getByText('loading')).toBeInTheDocument();
    unmount();
  });

  // The switch covers every route behind the hardware-key gate but one, and nothing else. Every page of the real route
  // table is opened in both positions, so a route that gets the gate later and is not covered fails here.
  describe('switch internalPages', () => {
    // the one page behind the gate that stays open: staff need it to move to the dashboard
    const EXCEPTION = 'hardware-key/approve';
    const originalDebugQuery = FeatureFlags.debugQuery;
    const originalFetch = global.fetch;
    const mockFetch = jest.fn();

    beforeEach(() => {
      FeatureFlags.debugQuery = true;
      mockFetch.mockReset();
      global.fetch = mockFetch;
    });

    afterEach(() => {
      FeatureFlags.debugQuery = originalDebugQuery;
      global.fetch = originalFetch;
    });

    // Every page of the table: a route without children, an index route as the path of its parent.
    function pagesOf(routes: RouteObject[], parent = ''): string[] {
      return routes.flatMap((route) => {
        const path = [parent, route.path?.replace(/^\/+/, '')].filter(Boolean).join('/');
        return route.children ? pagesOf(route.children, path) : [path];
      });
    }

    const pages = pagesOf(Routes as RouteObject[]);
    const addressOf = (page: string) => `/${page.replace(/:\w+/g, 'p1').replace(/\*/g, 'x')}`;

    // Opens the address as the first page of the tab and answers what the app rendered.
    async function visit(address: string, internalPages: boolean) {
      FeatureFlags.internalPages = internalPages;
      mockRendered.length = 0;
      const router = createMemoryRouter(Routes as RouteObject[], { initialEntries: [address] });
      const view = render(<RouterProvider router={router} useTransitions={false} />);
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
        await new Promise((resolve) => setTimeout(resolve, 0));
      });

      const [error] = Object.values(router.state.errors ?? {});
      const result = {
        location: router.state.location.pathname,
        // the status of a refused route; any other error as it is
        status: error?.status ?? error,
        rendered: Array.from(new Set(mockRendered)),
      };
      view.unmount();
      router.dispose();
      return result;
    }

    const closed = (address: string) => ({ location: address, status: 404, rendered: ['error page'] });

    it('finds the staff pages and the customer pages (the scan itself works)', () => {
      expect(new Set(pages).size).toBe(pages.length);
      expect(pages).toEqual(
        expect.arrayContaining(['', 'account', 'support/tickets', 'compliance', 'compliance/*', 'realunit']),
      );
    });

    it('keeps the approval of a YubiKey registered on the dashboard open, behind the gate', async () => {
      const on = await visit(`/${EXCEPTION}`, true);

      expect(on).toEqual({ location: `/${EXCEPTION}`, status: undefined, rendered: ['gate', expect.any(String)] });
      expect(await visit(`/${EXCEPTION}`, false)).toEqual(on);
      expect(isInternalPage(`/${EXCEPTION}`)).toBe(false);
    });

    const coveredPages = pages.filter((page) => page !== EXCEPTION);
    it.each(coveredPages)('covers the page "/%s" exactly when it is behind the gate', async (page) => {
      const address = addressOf(page);
      const on = await visit(address, true);
      const off = await visit(address, false);
      const isGated = on.rendered.includes('gate');

      // on: the gate, then its screen
      if (isGated) expect(on).toEqual({ location: address, status: undefined, rendered: ['gate', expect.any(String)] });
      // off: neither the gate nor the screen; a page without the gate is the same in both positions
      expect(off).toEqual(isGated ? closed(address) : on);
      expect(mockFetch).not.toHaveBeenCalled();

      // the links and redirects know the same pages by their address
      expect({ page, isInternal: isInternalPage(address) }).toEqual({ page, isInternal: isGated });
    });

    it('answers a staff page in another case like the router matches it', async () => {
      expect((await visit('/Compliance/User/7', true)).rendered).toContain('gate');
      expect(await visit('/Compliance/User/7', false)).toEqual(closed('/Compliance/User/7'));
    });

    it('closes a staff page that is reached by a navigation as well', async () => {
      FeatureFlags.internalPages = false;
      const router = createMemoryRouter(Routes as RouteObject[], { initialEntries: ['/account'] });
      const view = render(<RouterProvider router={router} useTransitions={false} />);
      await act(async () => {
        await router.navigate('/realunit/quotes');
      });

      expect(mockRendered).toContain('error page');
      expect(mockRendered).not.toContain('gate');
      view.unmount();
      router.dispose();
    });

    it.each([
      [true, true, undefined],
      [true, false, 404],
      [false, true, 404],
      [false, false, 404],
    ])('opens /support/debug with debugQuery %s and internalPages %s: status %s', async (debugQuery, on, status) => {
      FeatureFlags.debugQuery = debugQuery;
      const result = await visit('/support/debug', on);

      expect(result.status).toBe(status);
      expect(result.rendered.includes('gate')).toBe(status === undefined);
    });

    // A loader makes a navigation wait: while the switch is on, a staff route has exactly the loader it declares.
    it('adds no loader to a route while the switch is on', () => {
      const loaded = (routes: RouteObject[]): (string | undefined)[] =>
        routes.flatMap((route) => [
          ...(route.loader && isInternalPage(route.path ?? '') ? [route.path] : []),
          ...loaded(route.children ?? []),
        ]);

      expect(loaded(Routes as RouteObject[])).toEqual(['support/debug']);
    });

    // The gate is rendered by the route table alone, where the switch sees it; the staff sign-in is the gate itself.
    it('has the gate nowhere but in the route table and the staff sign-in', () => {
      const root = join(__dirname, '..');
      const filesOf = (dir: string): string[] =>
        readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
          entry.isDirectory()
            ? entry.name === '__tests__'
              ? []
              : filesOf(join(dir, entry.name))
            : [join(dir, entry.name)],
        );
      const withGate = filesOf(root)
        .filter((file) => file.endsWith('.tsx') && /<HardwareKeyGate[\s>]/.test(readFileSync(file, 'utf8')))
        .map((file) => relative(root, file));

      expect(withGate.sort()).toEqual(['App.tsx', 'screens/hardware-key.screen.tsx']);
    });
  });

  describe('/partner-dashboard', () => {
    it('mounts its screen without an app switch: the API signal of the company sign-in decides inside it', async () => {
      const route = findRoute(Routes as RouteObject[], 'partner-dashboard');

      expect(route.loader).toBeUndefined();
      const { unmount } = render(<>{route.element}</>);
      expect(await screen.findByTestId('wallet-partner-dashboard-screen')).toBeInTheDocument();
      unmount();
    });
  });
});

// The navigation rule (CONTRIBUTING.md, "Navigation: the way back"): the way back of every route of the app leads to
// a page of the app, also when the route was opened directly by its URL or reloaded as the first page of the tab (no
// history before it). The route table is App.tsx's own; each screen is replaced by a probe that is the way back of
// the header (useBackNavigation), so the test needs no screen and covers every route, also a new one.
describe('the way back of every route', () => {
  // The start page has no way back; the passkey wallet pages have their own (passkey-wallet-page.tsx, the desk and
  // its sheets, tested in their own files); the two old paths only redirect.
  const OWN_WAY_BACK = new Set(['/', '/payment-link', '/recommendation']);

  function BackProbe(): JSX.Element {
    // as the layout does, so the router's history is known from its first page on
    useTrackAppHistory();
    const back = useBackNavigation();
    return (
      <button type="button" onClick={back}>
        Back
      </button>
    );
  }

  // The route table with every element replaced by the probe and without loaders (a switch that is off answers 404
  // before any screen; the way back of its route is checked all the same).
  function probeRoutes(routes: RouteObject[]): RouteObject[] {
    return routes.map((route) => {
      const probe = { ...route, element: <BackProbe />, loader: undefined, errorElement: undefined, lazy: undefined };
      if (route.index) return { ...probe, children: undefined } as RouteObject;
      return { ...probe, children: route.children ? probeRoutes(route.children) : undefined } as RouteObject;
    });
  }

  // Every declared path, absolute, with a value for each parameter and splat.
  function concretePaths(routes: RouteObject[], prefix = ''): string[] {
    return routes.flatMap((route) => {
      const own = route.path === undefined ? prefix : `${prefix}/${route.path}`.replace(/\/+/g, '/');
      const here = route.path === undefined || route.index ? [] : [own.replace(/:\w+/g, 'p1').replace(/\*/g, 'x')];
      return [...here, ...(route.children ? concretePaths(route.children, own === '/' ? '' : own) : [])];
    });
  }

  const table = Routes as RouteObject[];
  const paths = Array.from(new Set(concretePaths(table)))
    .map((path) => (path.length > 1 ? path.replace(/\/$/, '') : path))
    .filter((path) => !OWN_WAY_BACK.has(path) && path !== '/wallet' && !path.startsWith('/wallet/'));

  // The first entry is opened directly; every further one is reached by a navigation inside the app.
  async function open(entries: string[]) {
    const router = createMemoryRouter(probeRoutes(table), { initialEntries: [entries[0]] });
    const view = render(<RouterProvider router={router} />);
    for (const entry of entries.slice(1)) {
      await act(async () => {
        await router.navigate(entry);
      });
    }
    return { router, view };
  }

  it('finds every route of the app (the scan itself works)', () => {
    expect(paths.length).toBeGreaterThan(100);
    expect(paths).toEqual(
      expect.arrayContaining(['/buy/info', '/compliance/user/p1/kyc-step/p1', '/realunit/quotes/p1']),
    );
  });

  it.each(paths)('opened directly, %s leads back to a parent page of the app', async (path) => {
    const { router, view } = await open([path]);
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Back' })));

    const target = router.state.location.pathname;
    expect(target).not.toBe(path);
    expect(path.startsWith(target === '/' ? '/' : `${target}/`)).toBe(true);
    // a page of its own: neither an unknown path nor the "not found" catch-all of a section
    expect(isOwnPage(table, target)).toBe(true);
    // the way back replaces the entry: the browser's back button does not return to the page that was left
    expect(router.state.historyAction).toBe('REPLACE');
    view.unmount();
  });

  it.each(paths)('with a page before it, %s leads back to that page', async (path) => {
    const { router, view } = await open(['/account', path]);
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Back' })));

    expect(router.state.location.pathname).toBe('/account');
    view.unmount();
  });

  it.each([
    ['/buy/info', '/buy'],
    ['/compliance/user/7/kyc-step/9', '/compliance/user/7'],
    ['/compliance/bank-tx/7/recall', '/compliance/bank-tx/7'],
    ['/support/dashboard/issue/3', '/support/dashboard'],
    ['/tx/1/secret/refund', '/tx/1/secret'],
    ['/realunit/quotes/5', '/realunit/quotes'],
    ['/dashboard/financial/history/expenses', '/dashboard/financial/history'],
    ['/compliance/no-such-page', '/compliance'],
  ])('opened directly, %s leads back to %s', async (path, parent) => {
    const { router, view } = await open([path]);
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Back' })));

    expect(router.state.location.pathname).toBe(parent);
    view.unmount();
  });

  // The error page of a closed staff page (switch internalPages) leads to a page that opens.
  it.each([
    ['/compliance/user/7/kyc-step/9', '/'],
    ['/support/dashboard/issue/3', '/support'],
    ['/realunit/quotes/5', '/'],
    ['/buy/info', '/buy'],
  ])('with the staff pages off, %s leads back to %s', async (path, parent) => {
    FeatureFlags.internalPages = false;
    const { router, view } = await open([path]);
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Back' })));

    expect(router.state.location.pathname).toBe(parent);
    view.unmount();
  });
});
