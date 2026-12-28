import { useState } from 'react';
import type { JSX } from 'react';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { PasskeyGlyph } from '../components/home/wallet/passkey-glyph';
import { FeatureFlags } from '../config/feature-flags';
import { FeatureTree } from '../config/feature-tree';
import { WalletDesignProvider } from '../contexts/wallet-design.context';
import HomeScreen, { getMode, SpecialMode } from '../screens/home.screen';
import { HOME_SCREEN_STATE } from '../util/home-screen-state';
import { LOGIN_RETURN_TTL_MS, rememberLoginReturn } from '../util/login-return';

const mockNavigate = jest.fn();
const mockGoBack = jest.fn();
const mockSetOptions = jest.fn();
const mockCloseServices = jest.fn();
const mockSetRedirectPath = jest.fn();
let mockWrapperMounts = 0;

interface TestTile {
  id: string;
  img: string;
  disabled?: boolean;
  next?: { page: string; tiles?: string[]; options?: { service?: string } };
  wallet?: { type: string; blockchain?: string };
  walletType?: string;
  link?: string;
  blockchains?: string[];
}

interface TestPage {
  id: string;
  dfxStyle?: boolean;
  header?: string;
  description?: string;
  bottomImage?: string;
  tiles: TestTile[];
}

interface LayoutConfig {
  title?: string;
  backButton?: boolean;
  onBack?: () => void;
}

interface AppParamsState {
  mode?: string;
  blockchain?: string;
  wallets?: string;
  assetOut?: string;
}

const mockState: {
  isLoggedIn: boolean;
  isSessionInitialized?: boolean;
  session?: { address?: string; blockchains?: string[] };
  user?: object;
  isUserLoading: boolean;
  hasAddress: boolean;
  hasSession: boolean;
  canClose: boolean;
  service?: string;
  isEmbedded: boolean;
  redirectPath?: string;
  isInitialized: boolean;
  activeWallet?: string;
  suspend: boolean;
  blocked?: string;
  appParams: AppParamsState;
  pages: Record<string, TestPage>;
  homeFallback: boolean;
  layout?: LayoutConfig;
  layouts: LayoutConfig[];
  // Set: the connector shows a real sign-in step (PasskeyFlowFrame) with this way back (null: a step without one).
  flowStep?: { label: string; onClick: () => void } | null;
  // How the newest connector reads where /login/passkey leads.
  loginReturn?: () => string;
} = {
  isLoggedIn: false,
  session: undefined,
  user: undefined,
  isUserLoading: false,
  hasAddress: false,
  hasSession: false,
  canClose: false,
  service: undefined,
  isEmbedded: false,
  redirectPath: undefined,
  isInitialized: true,
  activeWallet: undefined,
  suspend: false,
  blocked: undefined,
  appParams: {},
  pages: {},
  homeFallback: false,
  layout: undefined,
  layouts: [],
};

jest.mock('@dfx.swiss/react', () => ({
  Blockchain: { BITCOIN: 'Bitcoin', ETHEREUM: 'Ethereum' },
  useAuthContext: () => ({ session: mockState.session }),
  useSessionContext: () => ({ isLoggedIn: mockState.isLoggedIn, isInitialized: mockState.isSessionInitialized }),
  useUserContext: () => ({
    user: mockState.user,
    isUserLoading: mockState.isUserLoading,
    hasAddress: mockState.hasAddress,
  }),
}));

jest.mock('@dfx.swiss/react-components', () => ({
  DfxIcon: ({ icon, color }: { icon: string; color?: string }) => (
    <span data-testid={`icon-${icon}`} data-color={color}>
      {icon}
    </span>
  ),
  IconColor: { BLUE: 'blue' },
  IconVariant: { WALLET: 'wallet' },
  SpinnerSize: { LG: 'lg' },
  StyledLoadingSpinner: () => <div>loading</div>,
  StyledVerticalStack: ({ children }: { children?: unknown }) => <div>{children as JSX.Element}</div>,
}));

jest.mock('react-i18next', () => ({
  Trans: ({ children }: { children?: unknown }) => <span>{children as JSX.Element}</span>,
}));

jest.mock('../App', () => ({
  Service: { BUY: 'buy', SELL: 'sell', SWAP: 'swap', CONNECT: 'connect' },
}));

// The build environment of the key pair login (agent-environment.ts): a DEV or local build unless a test says otherwise.
let mockAgentLoginAllowed = true;
jest.mock('../components/home/agent-environment', () => ({
  agentLoginAllowed: () => mockAgentLoginAllowed,
}));

jest.mock('../components/home/connect-wrapper', () => ({
  ConnectWrapper: (props: {
    wallet: string;
    blockchain?: string;
    isConnect: boolean;
    onLogin: () => void;
    onCancel: () => void;
    onSwitch: (type: string) => void;
    loginReturn?: () => string;
  }) => {
    const mounted = jest.requireActual<typeof import('react')>('react').useRef(false);
    if (!mounted.current) {
      mockWrapperMounts += 1;
      mounted.current = true;
    }
    // Keeps suspending while the test says the screen is loading: React 19 renders a suspended subtree again
    // after the fallback is shown, and a component that is still loading suspends again.
    if (mockState.suspend) {
      throw new Promise(() => undefined);
    }
    mockState.loginReturn = props.loginReturn;
    const chain = props.blockchain === undefined ? 'undefined' : props.blockchain;
    if (mockState.flowStep !== undefined) {
      const { PasskeyFlowFrame } = jest.requireActual<typeof import('../components/home/wallet/passkey-login-frame')>(
        '../components/home/wallet/passkey-login-frame',
      );
      return (
        <PasskeyFlowFrame variant="start" actions={null} back={mockState.flowStep ?? undefined}>
          <span>{`wallet:${props.wallet}`}</span>
        </PasskeyFlowFrame>
      );
    }
    return (
      <div>
        <span>{`wallet:${props.wallet}`}</span>
        <span>{`chain:${chain}`}</span>
        <span>{`connect:${props.isConnect ? 'yes' : 'no'}`}</span>
        <span>{`auto:${props.loginReturn ? 'yes' : 'no'}`}</span>
        <span>{`return:${props.loginReturn?.() ?? ''}`}</span>
        <button type="button" onClick={props.onLogin}>
          complete-login
        </button>
        <button type="button" onClick={props.onCancel}>
          cancel-connect
        </button>
        <button type="button" onClick={() => props.onSwitch('Mail')}>
          switch-wallet
        </button>
      </div>
    );
  },
}));

jest.mock('../components/home/connect-key-pair', () => ({
  __esModule: true,
  default: ({ onLogin }: { onLogin: () => void }) => (
    <div>
      <span>key pair login</span>
      <button type="button" onClick={onLogin}>
        complete-key-pair-login
      </button>
    </div>
  ),
}));

jest.mock('../components/home/wallet/custody-assets', () => ({
  CustodyAssets: ['ZCHF', 'FPS', 'DEPSPresale'],
}));

jest.mock('../contexts/app-handling.context', () => ({
  CloseType: { BUY: 'buy', SELL: 'sell', SWAP: 'swap', PAYMENT: 'payment', CANCEL: 'cancel' },
  useAppHandlingContext: () => ({
    hasSession: mockState.hasSession,
    canClose: mockState.canClose,
    service: mockState.service,
    isEmbedded: mockState.isEmbedded,
    redirectPath: mockState.redirectPath,
    setRedirectPath: mockSetRedirectPath,
    closeServices: mockCloseServices,
  }),
}));

jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({ translate: (_key: string, value: string) => value }),
}));

jest.mock('../contexts/wallet.context', () => ({
  WalletType: { ADDRESS: 'Address', CLI_ETH: 'CliEth', MAIL: 'Mail', META_MASK: 'MetaMask', PASSKEY: 'Passkey' },
  supportsBlockchain: (wallet: string, blockchain: string) => mockState.blocked !== `${wallet}|${blockchain}`,
  useWalletContext: () => ({ isInitialized: mockState.isInitialized, activeWallet: mockState.activeWallet }),
}));

jest.mock('../contexts/layout.context', () => ({
  useLayoutContext: () => ({ rootRef: { current: null } }),
}));

jest.mock('../hooks/app-params.hook', () => ({
  useAppParams: () => mockState.appParams,
}));

jest.mock('../hooks/feature-tree.hook', () => ({
  isWallet: (tile: { wallet?: unknown }) => tile.wallet != null,
  useFeatureTree: () => ({
    getPage: (pageId?: string, allowedTiles?: string[]) => {
      // Like the real hook, which answers a missing page id with the first page of the feature tree (home).
      if (pageId == null) return mockState.homeFallback ? mockState.pages.home : undefined;
      const found = mockState.pages[pageId];
      if (found == null) return undefined;
      if (allowedTiles == null) return found;
      return { ...found, tiles: found.tiles.filter((tile) => allowedTiles.includes(tile.id)) };
    },
    getWallet: (tile: { wallet: { type: string; blockchain?: string } }) => tile.wallet,
    setOptions: mockSetOptions,
  }),
}));

jest.mock('../hooks/layout-config.hook', () => ({
  useLayoutOptions: (config: LayoutConfig) => {
    mockState.layout = config;
    mockState.layouts.push(config);
  },
}));

jest.mock('../hooks/navigation.hook', () => ({
  clearKycReturnStorage: jest.requireActual('../hooks/navigation.hook').clearKycReturnStorage,
  useNavigation: () => ({ navigate: mockNavigate, goBack: mockGoBack }),
}));

jest.mock('../hooks/resize-observer.hook', () => ({
  useResizeObserver: (callback: (element: HTMLElement) => void) => (element: HTMLElement | null) => {
    if (element == null) return;
    Object.defineProperty(element, 'offsetHeight', { configurable: true, value: 40 });
    callback(element);
  },
}));

function page(id: string, extra: Omit<TestPage, 'id'>): TestPage {
  return { id, ...extra };
}

function createPages(): Record<string, TestPage> {
  return {
    home: page('home', {
      dfxStyle: true,
      header: 'Home header',
      description: 'Home description',
      bottomImage: 'https://example.invalid/home.jpg',
      tiles: [
        { id: 'to-child', img: 'child.jpg', next: { page: 'child', tiles: ['a'], options: { service: 'buy' } } },
        { id: 'to-plain', img: 'plain.jpg', next: { page: 'plain' } },
        { id: 'to-single-stop', img: 'single-stop.jpg', next: { page: 'single-stop' } },
        { id: 'to-missing', img: 'missing.jpg', next: { page: 'missing' } },
        { id: 'to-mid', img: 'mid.jpg', next: { page: 'mid', tiles: ['m'] } },
        { id: 'to-ghost', img: 'ghost.jpg', next: { page: 'ghost' } },
        { id: 'wallet', img: 'wallet.jpg', wallet: { type: 'MetaMask', blockchain: 'Ethereum' } },
        { id: 'plain-wallet', img: 'plain-wallet.jpg', wallet: { type: 'MetaMask' } },
        { id: 'address-wallet', img: 'address.jpg', wallet: { type: 'Address' } },
        { id: 'dead', img: 'dead.jpg' },
        { id: 'soon', img: 'soon.jpg', disabled: true },
      ],
    }),
    child: page('child', {
      header: 'Child header',
      tiles: [
        { id: 'a', img: 'a.jpg' },
        { id: 'b', img: 'b.jpg', next: { page: 'home' } },
      ],
    }),
    plain: page('plain', {
      description: 'Plain page',
      tiles: [
        { id: 'p', img: 'p.jpg', next: { page: 'home' } },
        { id: 'q', img: 'q.jpg' },
      ],
    }),
    'single-stop': page('single-stop', {
      description: 'Single stop',
      tiles: [{ id: 'stop', img: 'stop.jpg' }],
    }),
    mid: page('mid', {
      tiles: [{ id: 'm', img: 'm.jpg', next: { page: 'single-stop' } }],
    }),
    login: page('login', {
      dfxStyle: true,
      header: 'Login',
      description: 'Login desc',
      tiles: [
        { id: 'lw', img: 'lw.jpg', wallet: { type: 'MetaMask', blockchain: 'Ethereum' } },
        { id: 'soon', img: 'soon.jpg', disabled: true },
      ],
    }),
    wallets: page('wallets', {
      tiles: [
        { id: 'mm', img: 'mm.jpg', wallet: { type: 'MetaMask', blockchain: 'Bitcoin' } },
        { id: 'phantom', img: 'phantom.jpg', wallet: { type: 'PhantomSol', blockchain: 'Solana' } },
        { id: 'link', img: 'link.jpg', next: { page: 'child' } },
        { id: 'soon', img: 'soon.jpg', disabled: true },
      ],
    }),
    bare: page('bare', {
      tiles: [
        { id: 'x', img: 'x.jpg', next: { page: 'home' } },
        { id: 'y', img: 'y.jpg' },
      ],
    }),
    styled: page('styled', {
      dfxStyle: true,
      tiles: [
        { id: 's', img: 's.jpg', next: { page: 'home' } },
        { id: 't', img: 't.jpg' },
      ],
    }),
    ghost: page('ghost', {
      description: 'Ghost page',
      tiles: [
        { id: 'g', img: 'g.jpg', next: { page: 'missing' } },
        { id: 'g2', img: 'g2.jpg' },
      ],
    }),
  };
}

let mockRedraw: (() => void) | undefined;

function reset(): void {
  mockState.isLoggedIn = false;
  mockState.isSessionInitialized = undefined;
  mockState.session = undefined;
  mockState.user = undefined;
  mockState.isUserLoading = false;
  mockState.hasAddress = false;
  mockState.hasSession = false;
  mockState.canClose = false;
  mockState.service = undefined;
  mockState.isEmbedded = false;
  mockState.redirectPath = undefined;
  mockState.isInitialized = true;
  mockState.activeWallet = undefined;
  mockState.suspend = false;
  mockState.blocked = undefined;
  mockState.appParams = { mode: 'home' };
  mockState.pages = createPages();
  mockState.homeFallback = false;
  mockState.layout = undefined;
  mockState.layouts = [];
  mockState.flowStep = undefined;
  mockNavigate.mockReset();
  mockGoBack.mockReset();
  mockSetOptions.mockReset();
  mockCloseServices.mockReset();
  mockSetRedirectPath.mockClear();
  // Like the real context: every new target also replaces the stored sign-in target (rememberLoginReturn).
  mockSetRedirectPath.mockImplementation((path: string | undefined) => {
    mockState.redirectPath = path;
    rememberLoginReturn(path);
  });
  mockRedraw = undefined;
  mockWrapperMounts = 0;
  sessionStorage.clear();
}

function MockRoute(): JSX.Element {
  const [, setTick] = useState(0);
  mockRedraw = () => setTick((tick) => tick + 1);
  return <HomeScreen />;
}

function setup(pathname: string, walletDesign = false) {
  const router = createMemoryRouter(
    [
      {
        path: '*',
        element: walletDesign ? (
          <WalletDesignProvider enabled={walletDesign}>
            <MockRoute />
          </WalletDesignProvider>
        ) : (
          <MockRoute />
        ),
      },
    ],
    { initialEntries: [pathname] },
  );
  const view = render(<RouterProvider router={router} />);
  return { ...view, router };
}

function redraw(): void {
  const refresh = mockRedraw;
  if (refresh == null) return;
  act(() => {
    refresh();
  });
}

// The outline of PasskeyGlyph as the component itself draws it, so the check fails for any other icon.
function passkeyGlyphOutline(): string | null {
  const { container, unmount } = render(<PasskeyGlyph className="reference" strokeWidth={1.75} />);
  const outline = container.querySelector('path')?.getAttribute('d') ?? null;
  unmount();
  return outline;
}

// The passkey icon in the icon field of a choice: a line icon in the accent colour of the field, no picture, no fill.
function expectPasskeyGlyph(choice: HTMLElement): void {
  expect(choice.querySelector('img')).toBeNull();
  expect(choice.querySelector('[data-testid="icon-wallet"]')).toBeNull();
  const glyph = choice.querySelector('.dfx-wallet-auth-choice-icon > svg');
  if (glyph == null) throw new Error('passkey icon missing');
  expect(glyph).toHaveClass('dfx-wallet-auth-choice-glyph');
  expect(glyph).toHaveAttribute('fill', 'none');
  expect(glyph).toHaveAttribute('stroke', 'currentColor');
  expect(glyph).toHaveAttribute('stroke-width', '2');
  expect(glyph.querySelector('path')?.getAttribute('d')).toBe(passkeyGlyphOutline());
}

function image(container: HTMLElement, src: string): HTMLImageElement | null {
  const found = container.querySelector(`img[src="${src}"]`);
  return found instanceof HTMLImageElement ? found : null;
}

function imageClass(container: HTMLElement, src: string): string | undefined {
  const found = image(container, src);
  if (found == null) return undefined;
  return found.className;
}

function clickImage(container: HTMLElement, src: string): void {
  const found = image(container, src);
  if (found == null) throw new Error(`missing image ${src}`);
  fireEvent.click(found);
}

function readLayout(): LayoutConfig {
  const config = mockState.layout;
  if (config == null) throw new Error('no layout');
  return config;
}

function pressBack(): void {
  const onBack = readLayout().onBack;
  if (onBack == null) throw new Error('no back handler');
  act(() => {
    onBack();
  });
}

function navigatedTo(): unknown[] {
  return mockNavigate.mock.calls.map((call) => call[0]);
}

function signIn(container: HTMLElement, src: string): void {
  clickImage(container, src);
  fireEvent.click(screen.getByRole('button', { name: 'complete-login' }));
}

describe('HomeScreen', () => {
  const initialAgentLogin = FeatureFlags.agentWalletLogin;
  afterEach(() => {
    FeatureFlags.agentWalletLogin = initialAgentLogin;
  });
  beforeEach(() => {
    FeatureFlags.agentWalletLogin = true;
    reset();
  });

  it('rejects a layout read before the screen has rendered', () => {
    redraw();
    expect(() => readLayout()).toThrow('no layout');
  });

  it('shows the description, custom image and coming-soon label', () => {
    const { container } = setup('/');

    expect(screen.getByText('Home description')).toBeInTheDocument();
    expect(image(container, 'https://example.invalid/home.jpg')).not.toBeNull();
    expect(screen.getByText('Coming Soon')).toBeInTheDocument();
    expect(imageClass(container, 'no-such.jpg')).toBeUndefined();
    expect(imageClass(container, 'wallet.jpg')).toBe('cursor-pointer');
    expect(imageClass(container, 'soon.jpg')).toBe('opacity-60');
    expect(() => clickImage(container, 'no-such.jpg')).toThrow('missing image no-such.jpg');
    expect(screen.queryByText(/Access\s+with this easy/)).not.toBeInTheDocument();
    expect(readLayout().title).toBeUndefined();
    expect(readLayout().backButton).toBe(false);
    expect(readLayout().onBack).toEqual(expect.any(Function));
  });

  it('shows the toolbox hero and the default image for a dfx-styled page without a description', () => {
    mockState.appParams.mode = 'styled';
    mockState.isEmbedded = true;
    const { container } = setup('/');

    expect(screen.getByText(/Access\s+with this easy/)).toBeInTheDocument();
    expect(screen.getByText('DFX')).toBeInTheDocument();
    expect(image(container, 'https://dfx.swiss/images/app/berge.jpg')).not.toBeNull();
    expect(readLayout().title).toBe('DFX');
  });

  it('shows neither a description nor a hero when the page has neither', () => {
    mockState.appParams.mode = 'bare';
    const { container } = setup('/');

    expect(screen.queryByText('Home description')).not.toBeInTheDocument();
    expect(screen.queryByText(/Access\s+with this easy/)).not.toBeInTheDocument();
    expect(container.querySelector('img[src^="https://"]')).toBeNull();
  });

  it('shows the spinner until the wallet is initialized', () => {
    mockState.isInitialized = false;
    setup('/');
    expect(screen.getByText('loading')).toBeInTheDocument();
    expect(screen.queryByText('Home description')).not.toBeInTheDocument();
  });

  it('shows the spinner while the user record is loading', () => {
    mockState.isUserLoading = true;
    setup('/');
    expect(screen.getByText('loading')).toBeInTheDocument();
    expect(screen.queryByText('Home description')).not.toBeInTheDocument();
  });

  it('keeps the connect wrapper mounted while the user record loads after login', () => {
    const { container } = setup('/connect');
    signIn(container, 'mm.jpg');
    const wrapper = screen.getByText('wallet:MetaMask');
    expect(mockWrapperMounts).toBe(1);

    mockState.isUserLoading = true;
    redraw();

    expect(screen.getByText('wallet:MetaMask')).toBe(wrapper);
    expect(mockWrapperMounts).toBe(1);
    expect(screen.queryByText('loading')).not.toBeInTheDocument();
  });

  // #2225, login metrics: the browser wallet screen waits for the session itself and must not be unmounted by the user
  // load after its sign-in, before it reported the login (walletLoginResilience)
  it('keeps the browser wallet screen mounted while the user loads before its login is reported', () => {
    const resilience = FeatureFlags.walletLoginResilience;
    FeatureFlags.walletLoginResilience = true;
    try {
      const { container } = setup('/connect');
      clickImage(container, 'mm.jpg');
      const wrapper = screen.getByText('wallet:MetaMask');

      mockState.isUserLoading = true;
      redraw();

      expect(screen.getByText('wallet:MetaMask')).toBe(wrapper);
      expect(mockWrapperMounts).toBe(1);
      expect(screen.queryByText('loading')).not.toBeInTheDocument();
    } finally {
      FeatureFlags.walletLoginResilience = resilience;
    }
  });

  it('shows the spinner of the user load over the browser wallet screen with walletLoginResilience off', () => {
    const resilience = FeatureFlags.walletLoginResilience;
    FeatureFlags.walletLoginResilience = false;
    try {
      const { container } = setup('/connect');
      clickImage(container, 'mm.jpg');
      expect(screen.getByText('wallet:MetaMask')).toBeInTheDocument();

      mockState.isUserLoading = true;
      redraw();

      expect(screen.getByText('loading')).toBeInTheDocument();
      expect(screen.queryByText('wallet:MetaMask')).not.toBeInTheDocument();
    } finally {
      FeatureFlags.walletLoginResilience = resilience;
    }
  });

  it('shows the spinner of the user load over another wallet before its login is reported', () => {
    const resilience = FeatureFlags.walletLoginResilience;
    FeatureFlags.walletLoginResilience = true;
    try {
      const { container } = setup('/connect');
      clickImage(container, 'phantom.jpg');
      expect(screen.getByText('wallet:PhantomSol')).toBeInTheDocument();

      mockState.isUserLoading = true;
      redraw();

      expect(screen.getByText('loading')).toBeInTheDocument();
    } finally {
      FeatureFlags.walletLoginResilience = resilience;
    }
  });

  it('shows the spinner and leaves the way back to the header when no page is selected', () => {
    mockState.appParams.mode = undefined;
    setup('/buy');
    expect(screen.getByText('loading')).toBeInTheDocument();
    expect(readLayout().onBack).toBeUndefined();
    // every route of the home screen but / has its way back (CONTRIBUTING.md, "Navigation: the way back")
    expect(readLayout().backButton).toBe(true);
    expect(() => pressBack()).toThrow('no back handler');
  });

  it('navigates a /login sign-in without a redirect path to /buy', () => {
    mockState.isLoggedIn = true;
    mockState.user = { id: 1 };
    mockState.session = { address: 'bc1qxy2kgdygjrsqtzq2n0yrf2493p83kkfjhx0wlh', blockchains: ['Bitcoin'] };
    sessionStorage.setItem('dfx.kyc.redirect', '/kyc?address=bc1');
    sessionStorage.setItem('dfx.kyc.address', 'bc1');
    const { container } = setup('/login');

    expect(screen.getByText('Login desc')).toBeInTheDocument();
    signIn(container, 'lw.jpg');

    expect(navigatedTo()).toEqual(['/', '/buy']);
    expect(mockSetRedirectPath).not.toHaveBeenCalled();
    expect(sessionStorage.getItem('dfx.kyc.redirect')).toBe('/kyc?address=bc1');
    expect(sessionStorage.getItem('dfx.kyc.address')).toBe('bc1');
  });

  it('keeps a stored redirect after navigating to it', () => {
    mockState.isLoggedIn = true;
    mockState.user = { id: 1 };
    mockState.session = { address: 'bc1', blockchains: ['Bitcoin'] };
    mockState.redirectPath = '/settings';
    const { container } = setup('/login');

    signIn(container, 'lw.jpg');

    expect(navigatedTo()).toEqual(['/', '/settings']);
    expect(mockState.redirectPath).toBe('/settings');
    expect(mockSetRedirectPath).not.toHaveBeenCalled();
  });

  // The verification-call link of the mails: a wallet sign-in (and the mail code, which ends the same way) opens the
  // section the guard of the settings page kept (LOGIN_RETURN_ANCHORS).
  it('opens the verification-call section after a sign-in in place', () => {
    mockState.isLoggedIn = true;
    mockState.user = { id: 1 };
    mockState.session = { address: 'bc1', blockchains: ['Bitcoin'] };
    mockState.redirectPath = '/settings?a=call';
    const { container } = setup('/login');

    signIn(container, 'lw.jpg');

    expect(navigatedTo()).toEqual(['/', '/settings?a=call']);
    // opened once: no later reader of the target (a mail change, goBack) opens the section again
    expect(mockSetRedirectPath).toHaveBeenCalledWith(undefined);
    expect(mockState.redirectPath).toBeUndefined();
  });

  // A wallet sign-in that loaded /login again: the context restored the section from this tab's store (LOGIN_RETURN_KEY),
  // the sign-in opens it, and opening it removes it from the store too, so the next page load finds no section.
  it('opens the verification-call section kept across a page load of /login, and removes it from the store', () => {
    mockState.isLoggedIn = true;
    mockState.user = { id: 1 };
    mockState.session = { address: 'bc1', blockchains: ['Bitcoin'] };
    rememberLoginReturn('/settings?a=call');
    expect(sessionStorage.getItem('dfx.login.return')).not.toBeNull();
    mockState.redirectPath = '/settings?a=call';
    const { container } = setup('/login');

    signIn(container, 'lw.jpg');

    expect(navigatedTo()).toEqual(['/', '/settings?a=call']);
    expect(mockState.redirectPath).toBeUndefined();
    expect(sessionStorage.getItem('dfx.login.return')).toBeNull();
  });

  it('leaves both KYC sessionStorage entries in place after navigating to a redirect', () => {
    const target = '/kyc?address=bc1';
    mockState.isLoggedIn = true;
    mockState.user = { id: 1 };
    mockState.session = { address: 'bc1', blockchains: ['Bitcoin'] };
    mockState.redirectPath = target;
    sessionStorage.setItem('dfx.kyc.redirect', target);
    sessionStorage.setItem('dfx.kyc.address', 'bc1');
    const { container } = setup('/login');

    signIn(container, 'lw.jpg');

    expect(navigatedTo()).toEqual(['/', target]);
    expect(mockState.redirectPath).toBe(target);
    expect(mockSetRedirectPath).not.toHaveBeenCalled();
    expect(sessionStorage.getItem('dfx.kyc.redirect')).toBe(target);
    expect(sessionStorage.getItem('dfx.kyc.address')).toBe('bc1');
  });

  it('navigates a /login sign-in with a redirect path to that path', () => {
    mockState.isLoggedIn = true;
    mockState.user = { id: 1 };
    mockState.session = { address: 'bc1qxy2kgdygjrsqtzq2n0yrf2493p83kkfjhx0wlh', blockchains: ['Bitcoin'] };
    mockState.redirectPath = '/settings';
    const { container } = setup('/login');

    signIn(container, 'lw.jpg');

    expect(navigatedTo()).toEqual(['/', '/settings']);
  });

  // The page of LOGIN_RETURN_PATHS that sent a signed-out visitor to /login: every sign-in returns to it once, in
  // place of /login in the history, and consumes the target; never /buy, /account or /wallet.
  describe('the return to /partner/onboarding-fee', () => {
    const PAGE = '/partner/onboarding-fee';

    function signedIn(): void {
      mockState.isLoggedIn = true;
      mockState.user = { id: 1 };
      mockState.session = { address: 'bc1', blockchains: ['Bitcoin'] };
      mockState.redirectPath = PAGE;
      rememberLoginReturn(PAGE);
    }

    it('returns a wallet sign-in on /login to the page and consumes the target', () => {
      signedIn();
      const { container } = setup('/login');

      signIn(container, 'lw.jpg');

      expect(navigatedTo()).toEqual([PAGE]);
      expect(mockNavigate).toHaveBeenLastCalledWith(PAGE, { replace: true });
      expect(mockSetRedirectPath).toHaveBeenCalledWith(undefined);
      expect(mockState.redirectPath).toBeUndefined();
    });

    it('returns a sign-in of /login/mail and /login/wallet to the page as well', () => {
      signedIn();
      const mail = setup('/login/mail');
      fireEvent.click(screen.getByRole('button', { name: 'complete-login' }));
      expect(navigatedTo()).toEqual([PAGE]);
      mail.unmount();

      mockNavigate.mockReset();
      signedIn();
      const wallet = setup('/login/wallet');
      signIn(wallet.container, 'mm.jpg');
      expect(navigatedTo()).toEqual([PAGE]);
    });

    it('returns a sign-in on the home page to the page instead of /account', () => {
      signedIn();
      const { container } = setup('/');

      signIn(container, 'wallet.jpg');

      expect(navigatedTo()).toEqual([PAGE]);
      expect(mockSetRedirectPath).toHaveBeenCalledWith(undefined);
    });

    // Review 2 of #2183: the in-memory target of this page load outlived the 30-minute limit of the stored one.
    it('drops a target older than 30 minutes and continues a /login sign-in as a plain one', () => {
      signedIn();
      rememberLoginReturn(PAGE, Date.now() - LOGIN_RETURN_TTL_MS - 1);
      const { container } = setup('/login');

      signIn(container, 'lw.jpg');

      expect(navigatedTo()).toEqual(['/', '/buy']);
      expect(mockSetRedirectPath).toHaveBeenCalledWith(undefined);
      expect(mockState.redirectPath).toBeUndefined();
    });

    it('continues a sign-in on the home page with a stale target to the account, not the page', () => {
      signedIn();
      sessionStorage.removeItem('dfx.login.return');
      const { container } = setup('/');

      signIn(container, 'wallet.jpg');

      expect(navigatedTo()).toEqual(['/account']);
      expect(mockSetRedirectPath).toHaveBeenCalledWith(undefined);
    });

    it('keeps a plain /login sign-in on /buy once the target was consumed', () => {
      signedIn();
      const first = setup('/login');
      signIn(first.container, 'lw.jpg');
      first.unmount();

      mockNavigate.mockReset();
      const second = setup('/login');
      signIn(second.container, 'lw.jpg');
      expect(navigatedTo()).toEqual(['/', '/buy']);
    });

    it('drops the target when the visitor leaves /login with Back', () => {
      mockState.redirectPath = PAGE;
      mockState.appParams = {};
      setup('/login');

      pressBack();

      expect(mockSetRedirectPath).toHaveBeenCalledWith(undefined);
      expect(navigatedTo()).toEqual(['/']);
    });

    it("keeps another page's target when the visitor leaves /login with Back", () => {
      mockState.redirectPath = '/settings';
      mockState.appParams = {};
      setup('/login');

      pressBack();

      expect(mockSetRedirectPath).not.toHaveBeenCalled();
      expect(navigatedTo()).toEqual(['/']);
    });

    // The owner's flow: Passkey on /login opens /login/passkey, which keeps the target and hands it to the sign-in.
    it('opens /login/passkey from the Passkey tile, whose sign-in returns to the waiting target', () => {
      const login = FeatureTree.find((candidate) => candidate.id === 'login');
      if (login == null) throw new Error('real login page missing');
      mockState.pages.login = login as unknown as TestPage;
      mockState.appParams = {};
      mockState.redirectPath = PAGE;
      rememberLoginReturn(PAGE);

      const choice = setup('/login', true);
      fireEvent.click(screen.getByRole('button', { name: 'Passkey' }));
      expect(mockNavigate.mock.calls).toEqual([['/login/passkey']]);
      expect(mockWrapperMounts).toBe(0);
      choice.unmount();
      mockNavigate.mockReset();

      mockState.isSessionInitialized = true;
      setup('/login/passkey', true);
      expect(screen.getByText('wallet:Passkey')).toBeInTheDocument();
      // the screen hands the page down; the wallet reads no target itself
      expect(screen.getByText(`return:${PAGE}`)).toBeInTheDocument();

      // Back leads to the choice of methods, the target stays
      pressBack();
      expect(mockNavigate.mock.calls).toEqual([['/login', { replace: true }]]);
      expect(mockSetRedirectPath).not.toHaveBeenCalled();
    });

    // The login's wallet choice offers no DFX Bitcoin Wallet; /connect does (the block of the login's wallet choice below).
    it('opens /login/passkey from the DFX Bitcoin Wallet of /connect while the target waits', () => {
      const wallets = FeatureTree.find((candidate) => candidate.id === 'wallets');
      const hardwareWallets = FeatureTree.find((candidate) => candidate.id === 'hw-wallets');
      if (wallets == null || hardwareWallets == null) throw new Error('real pages missing');
      mockState.pages.wallets = wallets as unknown as TestPage;
      mockState.pages['hw-wallets'] = hardwareWallets as unknown as TestPage;
      mockState.appParams = {};
      mockState.redirectPath = PAGE;
      rememberLoginReturn(PAGE);

      setup('/connect', true);
      fireEvent.click(screen.getByRole('button', { name: 'DFX Web Wallet' }));

      expect(mockNavigate.mock.calls).toEqual([['/login/passkey']]);
      expect(mockWrapperMounts).toBe(0);
    });

    // A target that is no longer fresh in this tab (expired, consumed elsewhere) counts as none: the sign-in leads where
    // every other login leads.
    it.each([
      ['an expired target', () => rememberLoginReturn(PAGE, Date.now() - LOGIN_RETURN_TTL_MS - 1)],
      [
        'a stored target of another page',
        () => sessionStorage.setItem('dfx.login.return', JSON.stringify({ path: '/kyc', at: Date.now() })),
      ],
    ])('leads /login/passkey to /buy with %s', (_name, store) => {
      mockState.appParams = {};
      mockState.redirectPath = PAGE;
      store();
      mockState.isSessionInitialized = true;
      setup('/login/passkey', true);
      expect(screen.getByText('return:/buy')).toBeInTheDocument();
    });

    // The connector reads the target after its sign-in, which may outlive the 30 minutes.
    it('leads /login/passkey to /buy when the target expires after the page rendered', () => {
      const start = Date.now();
      mockState.appParams = {};
      mockState.redirectPath = PAGE;
      rememberLoginReturn(PAGE, start);
      mockState.isSessionInitialized = true;
      setup('/login/passkey', true);
      expect(mockState.loginReturn?.()).toBe(PAGE);

      const now = jest.spyOn(Date, 'now').mockReturnValue(start + LOGIN_RETURN_TTL_MS + 1);
      expect(mockState.loginReturn?.()).toBe('/buy');
      now.mockRestore();
    });

    it('leads /login/passkey to a page outside LOGIN_RETURN_PATHS that asked for the sign-in', () => {
      mockState.appParams = {};
      mockState.redirectPath = '/settings';
      mockState.isSessionInitialized = true;
      setup('/login/passkey', true);
      expect(screen.getByText('return:/settings')).toBeInTheDocument();
      expect(mockSetRedirectPath).not.toHaveBeenCalled();
    });

    // The verification-call section of the mails (LOGIN_RETURN_ANCHORS): the passkey sign-in reads its target once, when
    // it goes on, and that read consumes it, so no later reader of the target (a mail change, goBack) opens it again.
    it('consumes the verification-call target when the passkey sign-in reads it', () => {
      mockState.appParams = {};
      mockState.redirectPath = '/settings?a=call';
      mockState.isSessionInitialized = true;
      setup('/login/passkey', true);
      // the mock of the connector reads the target when it renders, as the sign-in does when it goes on
      expect(mockSetRedirectPath.mock.calls).toEqual([[undefined]]);
      expect(mockState.redirectPath).toBeUndefined();
    });

    it('keeps other wallet sign-ins without the passkey prompt', () => {
      signedIn();
      mockState.isLoggedIn = false;
      setup('/login');
      clickImage(document.body, 'lw.jpg');
      expect(screen.getByText('auto:no')).toBeInTheDocument();
    });

    // The wallet's own page keeps the passkey wallet: no prompt at once for a waiting target, and Back starts it over.
    it('opens the passkey wallet of /wallet without the in-place passkey prompt while the target waits, and Back restarts it', () => {
      mockState.isSessionInitialized = true;
      mockState.homeFallback = true;
      mockState.redirectPath = PAGE;

      setup('/wallet');

      expect(screen.getByText('wallet:Passkey')).toBeInTheDocument();
      expect(screen.getByText('auto:no')).toBeInTheDocument();
      const mounts = mockWrapperMounts;
      pressBack();
      expect(mockWrapperMounts).toBe(mounts + 1);
      expect(mockNavigate).not.toHaveBeenCalled();
      expect(mockSetRedirectPath).not.toHaveBeenCalled();
    });

    // A switch request of the passkey wallet on its own page never opens a sign-in of the main app.
    it('keeps the passkey wallet of /wallet when it asks to switch to another wallet', () => {
      mockState.isSessionInitialized = true;
      mockState.homeFallback = true;
      mockState.redirectPath = PAGE;
      setup('/wallet');
      expect(screen.getByText('wallet:Passkey')).toBeInTheDocument();
      fireEvent.click(screen.getByText('switch-wallet'));
      expect(screen.getByText('wallet:Passkey')).toBeInTheDocument();
      // Its Cancel starts the passkey wallet over instead of leaving it.
      const mounts = mockWrapperMounts;
      fireEvent.click(screen.getByText('cancel-connect'));
      expect(mockWrapperMounts).toBe(mounts + 1);
      expect(screen.getByText('wallet:Passkey')).toBeInTheDocument();
    });

    it('shows every sign-in method of the real login page while the target waits', () => {
      const login = FeatureTree.find((candidate) => candidate.id === 'login');
      if (login == null) throw new Error('real login page missing');
      mockState.pages.login = login as unknown as TestPage;
      mockState.appParams = {};
      mockState.redirectPath = PAGE;

      const root = setup('/login', true);

      expect(screen.getByRole('heading', { name: 'Log in to DFX' })).toBeInTheDocument();
      const tiles = Array.from(root.container.querySelectorAll('[data-dfx-tile]')).map((tile) =>
        tile.getAttribute('data-dfx-tile'),
      );
      expect(tiles).toEqual(['login-with-crypto-wallet', 'login-with-mail', 'login-with-passkey', 'login-with-agent']);
      expect(screen.getByRole('button', { name: 'Crypto wallet' })).toBeEnabled();
      expect(screen.getByRole('button', { name: 'Email' })).toBeEnabled();
      expect(screen.getByRole('button', { name: 'Passkey' })).toBeEnabled();
      expect(mockNavigate).not.toHaveBeenCalled();
    });
  });

  it('navigates a /connect sign-in to /account', () => {
    mockState.isLoggedIn = true;
    mockState.user = { id: 1 };
    mockState.session = { address: 'bc1qxy2kgdygjrsqtzq2n0yrf2493p83kkfjhx0wlh', blockchains: ['Bitcoin'] };
    mockState.appParams.mode = undefined;
    const { container } = setup('/connect');

    signIn(container, 'mm.jpg');

    expect(navigatedTo()).toEqual(['/account']);
    expect(screen.getByText('connect:yes')).toBeInTheDocument();
  });

  it('falls through /login/mail and /login/wallet the same way', () => {
    mockState.isLoggedIn = true;
    mockState.user = { id: 1 };
    mockState.session = { blockchains: [] };

    const mail = setup('/login/mail');
    expect(screen.getByText('wallet:Mail')).toBeInTheDocument();
    expect(screen.getByText('connect:no')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'complete-login' }));
    expect(navigatedTo()).toEqual(['/', '/buy']);
    mail.unmount();

    mockNavigate.mockReset();
    const wallet = setup('/login/wallet');
    signIn(wallet.container, 'mm.jpg');
    expect(navigatedTo()).toEqual(['/', '/buy']);
  });

  it('uses labelled compact auth choices only for the standalone wallet design', () => {
    mockState.pages.login.tiles = [
      { id: 'login-with-crypto-wallet', img: 'crypto.jpg', next: { page: 'wallets' } },
      { id: 'login-with-mail', img: 'mail.jpg', wallet: { type: 'Mail' } },
      { id: 'unmapped-method', img: 'missing.jpg', disabled: true },
    ];

    const styled = setup('/login', true);
    expect(screen.getByRole('heading', { name: 'Log in to DFX' })).toBeInTheDocument();
    expect(screen.getByText('Choose how to continue')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Crypto wallet' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Email' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Unmapped Method Coming Soon/ })).toBeDisabled();
    expect(image(styled.container, 'https://dfx.swiss/images/app/berge.jpg')).toBeNull();
    expect(image(styled.container, 'crypto.jpg')).toBeNull();
    expect(image(styled.container, 'mail.jpg')).toBeNull();
    expect(
      screen.getByRole('button', { name: 'Crypto wallet' }).querySelector('[data-testid="icon-wallet"]'),
    ).not.toHaveAttribute('data-color');
    expect(
      screen.getByRole('button', { name: 'Email' }).querySelector('.dfx-wallet-auth-choice-fallback'),
    ).toHaveTextContent('@');

    fireEvent.click(screen.getByRole('button', { name: 'Crypto wallet' }));
    expect(screen.getByRole('heading', { name: 'Log in to DFX' })).toBeInTheDocument();
    expect(screen.getByText('Choose a wallet to continue')).toBeInTheDocument();
    styled.unmount();

    const legacy = setup('/login');
    expect(legacy.container.querySelector('.dfx-wallet-auth')).toBeNull();
    expect(image(legacy.container, 'crypto.jpg')).not.toBeNull();
    expect(image(legacy.container, 'https://dfx.swiss/images/app/berge.jpg')).not.toBeNull();
  });

  it('keeps the login title for the root login choice selected through mode', () => {
    mockState.pages.login.tiles = [
      { id: 'login-with-crypto-wallet', img: 'crypto.jpg', next: { page: 'wallets' } },
      { id: 'login-with-mail', img: 'mail.jpg', wallet: { type: 'Mail' } },
    ];
    mockState.appParams = { mode: 'login' };

    setup('/', true);

    expect(screen.getByRole('heading', { name: 'Log in to DFX' })).toBeInTheDocument();
    expect(screen.getByText('Choose how to continue')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Crypto wallet' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Email' })).toBeInTheDocument();
  });

  it('uses the shared auth surface for the real wallets page with its passkey link tile', () => {
    const wallets = FeatureTree.find((candidate) => candidate.id === 'wallets');
    const hardwareWallets = FeatureTree.find((candidate) => candidate.id === 'hw-wallets');
    if (wallets == null || hardwareWallets == null) throw new Error('real wallet pages missing');
    mockState.pages.wallets = wallets as unknown as TestPage;
    mockState.pages['hw-wallets'] = hardwareWallets as unknown as TestPage;
    mockState.appParams = { mode: 'wallets' };

    const root = setup('/', true);

    expect(root.container.querySelector('.dfx-wallet-auth')).not.toBeNull();
    expect(screen.getByRole('heading', { name: 'Connect your wallet' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'DFX Web Wallet' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'MetaMask or Rabby' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Hardware wallet' })).toBeInTheDocument();

    const metaMaskChoice = screen.getByRole('button', { name: 'MetaMask or Rabby' });
    expect(image(root.container, '/images/wallets/metamask.svg')).not.toBeNull();
    expect(image(root.container, '/images/wallets/rabby.svg')).not.toBeNull();
    const failedProviderImage = image(root.container, '/images/wallets/metamask.svg');
    if (failedProviderImage == null) throw new Error('MetaMask image missing');
    fireEvent.error(failedProviderImage);
    expect(image(root.container, '/images/wallets/metamask.svg')).toBeNull();
    expect(image(root.container, '/images/wallets/rabby.svg')).toBeNull();
    expect(metaMaskChoice.querySelector('[data-testid="icon-wallet"]')).not.toHaveAttribute('data-color');

    fireEvent.click(metaMaskChoice);
    expect(screen.getByText('wallet:MetaMask')).toBeInTheDocument();
    expect(root.container.querySelector('.dfx-wallet-auth-content')).toContainElement(
      screen.getByText('wallet:MetaMask'),
    );
  });

  // CONTRIBUTING.md, "Navigation: the way back": a sign-in step nested in the card puts its way back into the card's
  // header, as its first element, before the title; nothing of the card stands above it (the empty row below the title
  // of #2433 is gone).
  describe('the way back of a sign-in step in the auth card', () => {
    function openStep(step: { label: string; onClick: () => void } | null) {
      const wallets = FeatureTree.find((candidate) => candidate.id === 'wallets');
      const hardwareWallets = FeatureTree.find((candidate) => candidate.id === 'hw-wallets');
      if (wallets == null || hardwareWallets == null) throw new Error('real wallet pages missing');
      mockState.pages.wallets = wallets as unknown as TestPage;
      mockState.pages['hw-wallets'] = hardwareWallets as unknown as TestPage;
      mockState.appParams = { mode: 'wallets' };
      mockState.flowStep = step;
      const root = setup('/', true);
      fireEvent.click(screen.getByRole('button', { name: 'MetaMask or Rabby' }));
      const header = root.container.querySelector('.dfx-wallet-auth-header');
      if (!(header instanceof HTMLElement)) throw new Error('auth header missing');
      return { root, header };
    }

    it('shows it first in the header, before the title, and nowhere else', () => {
      const onClick = jest.fn();
      const { root, header } = openStep({ label: 'Back to DFX', onClick });

      const back = screen.getByTestId('passkey-flow-back');
      expect(screen.getAllByTestId('passkey-flow-back')).toHaveLength(1);
      expect(header.firstElementChild).toBe(back);
      expect(header).toHaveAttribute('data-back', 'true');
      const title = screen.getByRole('heading', { name: 'Connect your wallet' });
      expect(back.compareDocumentPosition(title) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      // the step's own column starts with its content: no row of its own for the way back below the title
      expect(screen.getByTestId('passkey-flow').firstElementChild).toBe(screen.getByTestId('passkey-flow-content'));
      // first in the focus order of the card
      const button = screen.getByRole('button', { name: 'Back to DFX' });
      expect(back).toContainElement(button);
      expect(root.container.querySelector('.dfx-wallet-auth button')).toBe(button);

      fireEvent.click(button);
      expect(onClick).toHaveBeenCalledTimes(1);
    });

    it("follows the step's label and calls its newest handler", () => {
      const first = jest.fn();
      openStep({ label: 'Back to DFX', onClick: first });
      const second = jest.fn();
      mockState.flowStep = { label: 'Back', onClick: second };
      redraw();

      expect(screen.queryByRole('button', { name: 'Back to DFX' })).not.toBeInTheDocument();
      const button = within(screen.getByTestId('passkey-flow-back')).getByRole('button', { name: 'Back' });
      fireEvent.click(button);
      expect(second).toHaveBeenCalledTimes(1);
      expect(first).not.toHaveBeenCalled();

      // the same label with a new handler: the same button stays, and only the newest handler runs
      const third = jest.fn();
      mockState.flowStep = { label: 'Back', onClick: third };
      redraw();
      const same = within(screen.getByTestId('passkey-flow-back')).getByRole('button', { name: 'Back' });
      expect(same).toBe(button);
      fireEvent.click(same);
      expect(third).toHaveBeenCalledTimes(1);
      expect(second).toHaveBeenCalledTimes(1);
      expect(first).not.toHaveBeenCalled();
    });

    it('shows none for a step without a way back, and drops it when the step leaves the card', () => {
      const { header } = openStep(null);
      expect(screen.queryByTestId('passkey-flow-back')).not.toBeInTheDocument();
      expect(header).not.toHaveAttribute('data-back');

      mockState.flowStep = { label: 'Back', onClick: jest.fn() };
      redraw();
      expect(header.firstElementChild).toBe(screen.getByTestId('passkey-flow-back'));

      // the connector shows something else than a sign-in step: the frame is gone, and so is its way back
      mockState.flowStep = undefined;
      redraw();
      expect(screen.getByText('wallet:MetaMask')).toBeInTheDocument();
      expect(screen.queryByTestId('passkey-flow-back')).not.toBeInTheDocument();
      expect(header).not.toHaveAttribute('data-back');
    });
  });

  describe('key pair login', () => {
    const NAME = 'Key pair (suitable for AI agents)';
    const original = FeatureFlags.agentWalletLogin;
    beforeEach(() => {
      FeatureFlags.agentWalletLogin = true;
      mockState.pages.login = FeatureTree.find((page) => page.id === 'login') as unknown as TestPage;
      mockState.appParams = {};
    });
    afterEach(() => {
      FeatureFlags.agentWalletLogin = original;
      mockAgentLoginAllowed = true;
    });

    it('adds the tile after Passkey, a link to the page of the key pair login', () => {
      const { container } = setup('/login', true);
      const button = screen.getByRole('button', { name: NAME });
      expect(container.querySelectorAll('[data-dfx-tile]')[3]).toBe(button);
      expect(button.querySelector('img')).toHaveAttribute('src', '/images/wallets/ai-agent.svg');
      fireEvent.click(button);
      expect(navigatedTo()).toEqual(['/login/key-pair']);
    });

    it.each(['off', 'staging', 'embedded', 'redirect', 'blockchain', 'wallets'])(
      'hides the tile when constrained by %s',
      (mode) => {
        FeatureFlags.agentWalletLogin = mode !== 'off';
        mockAgentLoginAllowed = mode !== 'staging';
        mockState.isEmbedded = mode === 'embedded';
        mockState.canClose = mode === 'redirect';
        if (mode === 'blockchain') mockState.appParams.blockchain = 'Bitcoin';
        if (mode === 'wallets') mockState.appParams.wallets = 'Mail,Passkey';
        setup('/login', true);
        expect(screen.queryByRole('button', { name: NAME })).toBeNull();
        expect(screen.getByRole('button', { name: 'Email' })).toBeInTheDocument();
      },
    );

    it.each([true, false])(
      'shows the page on its address and leads back to /login (wallet design: %s)',
      async (design) => {
        const { container } = setup('/login/key-pair', design);
        expect(await screen.findByText('key pair login')).toBeInTheDocument();
        expect(container.querySelector('[data-dfx-tile]')).toBeNull();
        // neither a tile nor the picture of the login page below the form
        expect(container.querySelector('img')).toBeNull();
        expect(screen.queryByText('Choose how to continue')).toBeNull();
        if (design) expect(screen.getByRole('heading', { name: NAME })).toBeInTheDocument();
        expect(readLayout().backButton).toBe(true);
        pressBack();
        expect(mockNavigate.mock.calls).toEqual([['/login', { replace: true }]]);
      },
    );

    it('leads where the other login methods lead after the sign-in', async () => {
      mockState.isLoggedIn = true;
      mockState.user = { id: 1 };
      mockState.session = { blockchains: [] };
      setup('/login/key-pair', true);
      fireEvent.click(await screen.findByRole('button', { name: 'complete-key-pair-login' }));
      expect(navigatedTo()).toEqual(['/', '/buy']);
    });

    it.each(['off', 'staging', 'embedded', 'redirect'])(
      'shows the other login methods instead of the page when constrained by %s',
      (mode) => {
        FeatureFlags.agentWalletLogin = mode !== 'off';
        mockAgentLoginAllowed = mode !== 'staging';
        mockState.isEmbedded = mode === 'embedded';
        mockState.canClose = mode === 'redirect';
        setup('/login/key-pair', true);
        expect(screen.queryByText('key pair login')).toBeNull();
        expect(screen.queryByRole('button', { name: NAME })).toBeNull();
        expect(screen.getByRole('button', { name: 'Email' })).toBeInTheDocument();
      },
    );

    it('opens the wallet a connect screen of the main app switches to', () => {
      const { container } = setup('/connect');
      clickImage(container, 'mm.jpg');
      expect(screen.getByText('wallet:MetaMask')).toBeInTheDocument();
      fireEvent.click(screen.getByText('switch-wallet'));
      expect(screen.getByText('wallet:Mail')).toBeInTheDocument();
      fireEvent.click(screen.getByText('cancel-connect'));
      expect(image(container, 'mm.jpg')).not.toBeNull();
    });
  });

  // The Passkey tile of /login opens /login/passkey (order of 2026-12-26), never /wallet. The switch
  // walletPasskeyTilePrompt, which decided about a hand-off to /wallet, changes nothing any more.
  describe('the Passkey tile of /login and its page /login/passkey', () => {
    const configured = FeatureFlags.walletPasskeyTilePrompt;

    afterEach(() => {
      FeatureFlags.walletPasskeyTilePrompt = configured;
    });

    function realLoginPage(): void {
      const login = FeatureTree.find((candidate) => candidate.id === 'login');
      if (login == null) throw new Error('real login page missing');
      mockState.pages.login = login as unknown as TestPage;
      mockState.appParams = { mode: 'login' };
    }

    it.each([true, false])('opens /login/passkey in both layouts (walletPasskeyTilePrompt %s)', (on) => {
      FeatureFlags.walletPasskeyTilePrompt = on;
      realLoginPage();

      const card = setup('/', true);
      const passkeyChoice = screen.getByRole('button', { name: 'Passkey' });
      expect(passkeyChoice).toHaveAttribute('data-dfx-tile', 'login-with-passkey');
      expect(card.container.querySelectorAll('[data-dfx-tile]')).toHaveLength(4);
      expect(card.container.querySelectorAll('[data-dfx-tile]')[2]).toBe(passkeyChoice);
      // The passkey icon in the field of its neighbours instead of the tile's picture.
      expectPasskeyGlyph(passkeyChoice);
      expect(image(card.container, '/images/login-passkey.jpg')).toBeNull();
      fireEvent.click(passkeyChoice);
      expect(mockNavigate.mock.calls).toEqual([['/login/passkey']]);
      card.unmount();

      mockNavigate.mockReset();
      const legacy = setup('/');
      expect(legacy.container.querySelector('.dfx-wallet-auth')).toBeNull();
      clickImage(legacy.container, '/images/login-passkey.jpg');
      expect(mockNavigate.mock.calls).toEqual([['/login/passkey']]);
      expect(mockWrapperMounts).toBe(0);
    });

    // A typed address, a reload and a bookmark open the page itself, in any spelling the router matches.
    it.each(['/login/passkey', '/login/passkey/', '/Login/Passkey'])(
      'shows the passkey sign-in in the login card on %s and leads to /buy',
      (path) => {
        realLoginPage();
        mockState.appParams = {};
        mockState.isSessionInitialized = true;
        setup(path, true);
        expect(screen.getByRole('heading', { name: 'Log in to DFX' })).toBeInTheDocument();
        expect(screen.getByText('wallet:Passkey')).toBeInTheDocument();
        expect(screen.getByText('return:/buy')).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Passkey' })).not.toBeInTheDocument();
        expect(mockNavigate).not.toHaveBeenCalled();
      },
    );

    it('leads to the page that sent the visitor to sign in', () => {
      realLoginPage();
      mockState.appParams = {};
      mockState.redirectPath = '/settings';
      mockState.isSessionInitialized = true;
      setup('/login/passkey', true);
      expect(screen.getByText('return:/settings')).toBeInTheDocument();
    });

    it('waits for the session before it mounts the sign-in', () => {
      realLoginPage();
      mockState.appParams = {};
      mockState.isSessionInitialized = false;
      setup('/login/passkey', true);
      expect(mockWrapperMounts).toBe(0);
    });

    it("offers no passkey sign-in with an integrator's redirect-uri: the other ways to sign in show", () => {
      realLoginPage();
      mockState.appParams = {};
      mockState.canClose = true;
      mockState.isSessionInitialized = true;
      setup('/login/passkey', true);
      expect(mockWrapperMounts).toBe(0);
      expect(screen.getByRole('button', { name: 'Email' })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Passkey' })).not.toBeInTheDocument();
    });

    it('opens no passkey sign-in framed by another site', () => {
      realLoginPage();
      mockState.appParams = {};
      mockState.isEmbedded = true;
      mockState.isSessionInitialized = true;
      setup('/login/passkey', true);
      expect(mockWrapperMounts).toBe(0);
      expect(
        screen.getByText(
          'The passkey sign-in does not open inside another page. Open it in its own tab to log in to DFX.',
        ),
      ).toBeInTheDocument();
      expect(screen.getByRole('link', { name: 'Open in its own tab' }).getAttribute('href')).toMatch(
        /\/login\/passkey$/,
      );
    });

    it.each(['a frame', 'a redirect-uri'])('leads back to /login also in %s', (where) => {
      realLoginPage();
      mockState.appParams = {};
      mockState.isEmbedded = where === 'a frame';
      mockState.canClose = where === 'a redirect-uri';
      mockState.isSessionInitialized = true;
      setup('/login/passkey', true);
      pressBack();
      expect(mockNavigate.mock.calls).toEqual([['/login', { replace: true }]]);
    });

    it('mounts the sign-in again on the same page after Cancel', () => {
      realLoginPage();
      mockState.appParams = {};
      mockState.isSessionInitialized = true;
      setup('/login/passkey', true);
      expect(mockWrapperMounts).toBe(1);
      fireEvent.click(screen.getByRole('button', { name: 'cancel-connect' }));
      expect(mockWrapperMounts).toBe(2);
      expect(screen.getByText('wallet:Passkey')).toBeInTheDocument();
      expect(mockNavigate).not.toHaveBeenCalled();
    });

    // The wallet's own entries stay links to /wallet and carry no request.
    it('opens /wallet from the home Wallet tile and DFX Bitcoin Wallet', () => {
      FeatureFlags.walletPasskeyTilePrompt = true;
      const home = FeatureTree.find((candidate) => candidate.id === 'home');
      const wallets = FeatureTree.find((candidate) => candidate.id === 'wallets');
      const hardwareWallets = FeatureTree.find((candidate) => candidate.id === 'hw-wallets');
      if (home == null || wallets == null || hardwareWallets == null) throw new Error('real pages missing');
      mockState.pages.home = home as unknown as TestPage;
      mockState.pages.wallets = wallets as unknown as TestPage;
      mockState.pages['hw-wallets'] = hardwareWallets as unknown as TestPage;

      mockState.appParams = { mode: 'home' };
      const grid = setup('/');
      const walletTile = grid.container.querySelector('img[data-dfx-tile="wallet"]');
      if (walletTile == null) throw new Error('home Wallet tile missing');
      fireEvent.click(walletTile);
      expect(mockNavigate.mock.calls).toEqual([['/wallet']]);
      grid.unmount();

      mockNavigate.mockReset();
      mockState.appParams = { mode: 'wallets' };
      setup('/', true);
      fireEvent.click(screen.getByRole('button', { name: 'DFX Web Wallet' }));
      expect(mockNavigate.mock.calls).toEqual([['/wallet']]);
    });
  });

  it('offers no passkey tile to an integrator sign-in with a redirect-uri, and keeps the other tiles', () => {
    const login = FeatureTree.find((candidate) => candidate.id === 'login');
    if (login == null) throw new Error('real login page missing');
    mockState.pages.login = login as unknown as TestPage;
    mockState.appParams = { mode: 'login' };
    mockState.canClose = true;

    const root = setup('/', true);

    // By the tile's id, not by its name: a check of a name would pass for any name.
    expect(root.container.querySelector('[data-dfx-tile="login-with-passkey"]')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Passkey' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Crypto wallet' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Email' })).toBeInTheDocument();
  });

  it('offers no entry into the passkey wallet at all with a redirect-uri: home Wallet tile, DFX Wallet of the selection', () => {
    const home = FeatureTree.find((candidate) => candidate.id === 'home');
    const wallets = FeatureTree.find((candidate) => candidate.id === 'wallets');
    const hardwareWallets = FeatureTree.find((candidate) => candidate.id === 'hw-wallets');
    if (home == null || wallets == null || hardwareWallets == null) throw new Error('real pages missing');
    mockState.pages.home = home as unknown as TestPage;
    mockState.pages.wallets = wallets as unknown as TestPage;
    mockState.pages['hw-wallets'] = hardwareWallets as unknown as TestPage;

    for (const canClose of [false, true]) {
      mockState.canClose = canClose;
      mockState.appParams = { mode: 'home' };
      const grid = setup('/');
      expect(grid.container.querySelector('img[data-dfx-tile="wallet"]') != null).toBe(!canClose);
      expect(grid.container.querySelector('img[data-dfx-tile="buy"]')).not.toBeNull();
      grid.unmount();

      mockState.appParams = { mode: 'wallets' };
      const selection = setup('/', true);
      expect(screen.queryByRole('button', { name: 'DFX Web Wallet' }) != null).toBe(!canClose);
      expect(screen.getByRole('button', { name: 'MetaMask or Rabby' })).toBeInTheDocument();
      selection.unmount();
    }
  });

  it('maps every wallet choice to its local brand mark and gives the CLI its terminal glyph', () => {
    mockState.pages.wallets = page('wallets', {
      tiles: [
        { id: 'phantom-sol', img: 'old.jpg', wallet: { type: 'PhantomSol' } },
        { id: 'trust-sol', img: 'old.jpg', wallet: { type: 'TrustSol' } },
        { id: 'trust-trx', img: 'old.jpg', wallet: { type: 'TrustTrx' } },
        { id: 'tronlink-trx', img: 'old.jpg', wallet: { type: 'TronLink' } },
        { id: 'walletconnect', img: 'old.jpg', wallet: { type: 'WalletConnect' } },
        { id: 'ledger', img: 'old.jpg', wallet: { type: 'Ledger' } },
        { id: 'trezor', img: 'old.jpg', wallet: { type: 'Trezor' } },
        { id: 'bitbox', img: 'old.jpg', wallet: { type: 'BitBox' } },
        { id: 'cake', img: 'old.jpg', wallet: { type: 'Cake' } },
        { id: 'monero-wallet', img: 'old.jpg', wallet: { type: 'Monero' } },
        { id: 'dfx-wallet', img: 'old.jpg', wallet: { type: 'Passkey' } },
        { id: 'dfx-passkey-wallet', img: 'passkey-wallet.jpg', wallet: { type: 'Passkey' } },
        { id: 'login-with-passkey', img: 'login-passkey.jpg', wallet: { type: 'Passkey' } },
        { id: 'cli', img: 'old.jpg', wallet: { type: 'Cli' } },
      ],
    });
    mockState.appParams = { mode: 'wallets' };

    const root = setup('/', true);

    for (const src of [
      '/images/wallets/phantom.svg',
      '/images/wallets/trust-wallet.svg',
      '/images/wallets/tronlink.png',
      '/images/wallets/walletconnect.svg',
      '/images/wallets/ledger.svg',
      '/images/wallets/trezor.svg',
      '/images/wallets/bitbox.svg',
      '/images/wallets/cake.svg',
      '/images/wallets/monero.png',
      '/images/wallets/dfx.svg',
    ]) {
      expect(image(root.container, src)).not.toBeNull();
    }
    expect(root.container.querySelectorAll('img[src="/images/wallets/trust-wallet.svg"]')).toHaveLength(2);
    expect(root.container.querySelectorAll('img[src="/images/wallets/dfx.svg"]')).toHaveLength(1);
    expect(image(root.container, 'passkey-wallet.jpg')).not.toBeNull();
    // In the sign-in card the passkey login tile shows the passkey icon, never its picture.
    expect(image(root.container, 'login-passkey.jpg')).toBeNull();
    expectPasskeyGlyph(screen.getByRole('button', { name: 'Passkey' }));
    expect(screen.getByRole('button', { name: 'Command line wallet' })).toHaveTextContent('>_');
    expect(image(root.container, 'old.jpg')).toBeNull();

    const passkeyChoice = screen.getByRole('button', { name: 'DFX Web Wallet' });
    const passkeyImage = image(root.container, 'passkey-wallet.jpg');
    if (passkeyImage == null) throw new Error('passkey image missing');
    fireEvent.error(passkeyImage);
    expect(image(root.container, 'passkey-wallet.jpg')).toBeNull();
    expect(passkeyChoice.querySelector('[data-testid="icon-wallet"]')).not.toHaveAttribute('data-color');

    const phantomChoice = screen.getByRole('button', { name: 'Phantom' });
    const phantomImage = image(root.container, '/images/wallets/phantom.svg');
    if (phantomImage == null) throw new Error('Phantom image missing');
    fireEvent.error(phantomImage);
    expect(image(root.container, '/images/wallets/phantom.svg')).toBeNull();
    expect(phantomChoice.querySelector('[data-testid="icon-wallet"]')).not.toHaveAttribute('data-color');
  });

  it('keeps the legacy grid when a wallet page contains a non-wallet tile', () => {
    mockState.pages.wallets = page('wallets', {
      tiles: [
        { id: 'dfx-passkey-wallet', img: '/images/wallet.jpg', walletType: 'Passkey', link: '/wallet' },
        { id: 'metamask', img: 'mm.jpg', wallet: { type: 'MetaMask' } },
        { id: 'promotion', img: 'promotion.jpg', link: '/promotion' },
      ],
    });
    mockState.appParams = { mode: 'wallets' };

    const legacy = setup('/', true);

    expect(legacy.container.querySelector('.dfx-wallet-auth')).toBeNull();
    expect(image(legacy.container, 'promotion.jpg')).not.toBeNull();
  });

  it('keeps mail and wallet provider states inside the shared auth surface', () => {
    const mail = setup('/login/mail', true);
    expect(screen.getByRole('heading', { name: 'Log in to DFX' })).toBeInTheDocument();
    expect(screen.getByText('wallet:Mail')).toBeInTheDocument();
    expect(screen.queryByText('Choose a wallet to continue')).not.toBeInTheDocument();
    mail.unmount();

    setup('/connect', true);
    expect(screen.getByRole('heading', { name: 'Connect your wallet' })).toBeInTheDocument();
    expect(screen.getByText('Choose a wallet to continue')).toBeInTheDocument();
  });

  it.each([
    ['/login', 'Log in to DFX', 'Choose how to continue'],
    ['/login/wallet', 'Connect your wallet', 'Choose a wallet to continue'],
    ['/connect', 'Connect your wallet', 'Choose a wallet to continue'],
  ])(
    'leaves %s for / on Back from its first page instead of drawing the home grid in the sign-in card',
    (path, title, subtitle) => {
      // Like the real feature tree, an empty page stack would resolve to the home service grid.
      mockState.homeFallback = true;
      mockState.isSessionInitialized = true;
      setup(path, true);

      // The card of the sign-in route from the first render on, never the service grid in it.
      expect(mockState.layouts.length).toBeGreaterThan(0);
      expect(mockState.layouts.every((layout) => layout.backButton === true)).toBe(true);
      expect(screen.getByRole('heading', { name: title })).toBeInTheDocument();
      expect(screen.getByText(subtitle)).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'To Child' })).not.toBeInTheDocument();

      pressBack();

      // Back goes to / with the state that keeps the home grid there.
      expect(mockNavigate.mock.calls).toEqual([['/', { replace: true, state: HOME_SCREEN_STATE }]]);
      expect(screen.getByRole('heading', { name: title })).toBeInTheDocument();
      expect(screen.getByText(subtitle)).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'To Child' })).not.toBeInTheDocument();
      expect(screen.queryByText('Home description')).not.toBeInTheDocument();
    },
  );

  it('starts a ?mode= entry on its page already in the first render', () => {
    // Like the real feature tree, an empty page stack would resolve to the home page for that render.
    mockState.homeFallback = true;
    mockState.isEmbedded = true;
    mockState.appParams = { mode: 'child' };
    setup('/');

    expect(mockState.layouts.length).toBeGreaterThan(0);
    expect(mockState.layouts.every((layout) => layout.title === 'Child header')).toBe(true);
  });

  it('still steps back inside a sign-in route before it leaves it', () => {
    mockState.homeFallback = true;
    mockState.pages.login.tiles = [
      { id: 'login-with-crypto-wallet', img: 'crypto.jpg', next: { page: 'wallets' } },
      { id: 'login-with-mail', img: 'mail.jpg', wallet: { type: 'Mail' } },
    ];
    setup('/login', true);

    fireEvent.click(screen.getByRole('button', { name: 'Crypto wallet' }));
    expect(screen.getByRole('button', { name: 'Phantom' })).toBeInTheDocument();

    pressBack();
    expect(mockNavigate).not.toHaveBeenCalled();
    expect(screen.getByText('Choose how to continue')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Email' }));
    expect(screen.getByText('wallet:Mail')).toBeInTheDocument();
    pressBack();
    expect(mockNavigate).not.toHaveBeenCalled();
    expect(screen.getByText('Choose how to continue')).toBeInTheDocument();

    pressBack();
    expect(mockNavigate.mock.calls).toEqual([['/', { replace: true, state: HOME_SCREEN_STATE }]]);
  });

  it('keeps wallet filtering and source order in the labelled auth choices', () => {
    mockState.pages.wallets.tiles = [
      { id: 'metamask', img: 'mm.jpg', wallet: { type: 'MetaMask', blockchain: 'Bitcoin' } },
      { id: 'phantom-sol', img: 'phantom.jpg', wallet: { type: 'PhantomSol', blockchain: 'Solana' } },
      { id: 'hw-wallet', img: 'hardware.jpg', next: { page: 'child' } },
    ];
    mockState.appParams = { wallets: 'MetaMask' };

    setup('/login/wallet', true);

    const choices = screen.getAllByRole('button');
    expect(choices).toHaveLength(2);
    expect(choices[0]).toHaveAccessibleName('MetaMask or Rabby');
    expect(choices[1]).toHaveAccessibleName('Hardware wallet');
    expect(screen.queryByRole('button', { name: 'Phantom' })).not.toBeInTheDocument();
  });

  it('on the home page keeps a sign-in without a target and follows a redirect path or the account', () => {
    mockState.isLoggedIn = true;
    mockState.user = { id: 1 };
    mockState.session = undefined;
    const missingSession = setup('/');
    signIn(missingSession.container, 'wallet.jpg');
    expect(mockNavigate).not.toHaveBeenCalled();
    missingSession.unmount();

    mockNavigate.mockReset();
    mockState.session = { blockchains: [] };
    const nowhere = setup('/');
    signIn(nowhere.container, 'wallet.jpg');
    expect(mockNavigate).not.toHaveBeenCalled();
    nowhere.unmount();

    mockNavigate.mockReset();
    mockState.redirectPath = '/settings';
    const redirected = setup('/');
    signIn(redirected.container, 'wallet.jpg');
    expect(navigatedTo()).toEqual(['/settings']);
    redirected.unmount();

    mockNavigate.mockReset();
    mockState.redirectPath = undefined;
    mockState.session = { address: 'bc1', blockchains: ['Bitcoin'] };
    const account = setup('/');
    signIn(account.container, 'wallet.jpg');
    expect(navigatedTo()).toEqual(['/account']);
  });

  it('closes a widget connect service instead of navigating', () => {
    mockState.isLoggedIn = true;
    mockState.user = { id: 1 };
    mockState.service = 'connect';
    const { container } = setup('/login');

    signIn(container, 'lw.jpg');

    expect(mockCloseServices).toHaveBeenCalledWith({ type: 'cancel', isComplete: true }, true);
    expect(mockNavigate).not.toHaveBeenCalled();
    expect(screen.queryByText(/wallet:/)).not.toBeInTheDocument();
  });

  it('does not navigate before the session, the user and a completed login are all present', () => {
    mockState.isInitialized = false;
    setup('/');
    expect(mockNavigate).not.toHaveBeenCalled();

    mockState.isInitialized = true;
    mockState.isLoggedIn = false;
    redraw();
    expect(screen.getByText('Home description')).toBeInTheDocument();
    expect(mockNavigate).not.toHaveBeenCalled();

    mockState.isLoggedIn = true;
    mockState.user = undefined;
    redraw();
    expect(mockNavigate).not.toHaveBeenCalled();

    mockState.user = { id: 1 };
    redraw();
    expect(mockNavigate).not.toHaveBeenCalled();
  });

  it('starts from a wallets page when the session already includes that blockchain', () => {
    mockState.appParams = { mode: 'wallets', blockchain: 'Bitcoin' };
    mockState.session = { address: 'bc1', blockchains: ['Bitcoin'] };
    mockState.isLoggedIn = true;
    setup('/');
    expect(navigatedTo()).toEqual(['/account']);
  });

  it('does not start from a wallets page when the blockchain or the session does not qualify', () => {
    mockState.appParams = { mode: 'wallets' };
    mockState.session = { address: 'bc1', blockchains: ['Bitcoin'] };
    const noChain = setup('/');
    expect(mockNavigate).not.toHaveBeenCalled();
    noChain.unmount();

    mockState.appParams = { mode: 'wallets', blockchain: 'Bitcoin' };
    mockState.session = undefined;
    const noSession = setup('/');
    expect(mockNavigate).not.toHaveBeenCalled();
    noSession.unmount();

    mockState.session = { address: 'bc1', blockchains: ['Ethereum'] };
    const otherChain = setup('/');
    expect(mockNavigate).not.toHaveBeenCalled();
    otherChain.unmount();

    mockState.session = { address: 'bc1', blockchains: ['Bitcoin'] };
    setup('/login/wallet');
    expect(mockNavigate).not.toHaveBeenCalled();
  });

  it('opens the address wallet on /connect and clears it after logout', () => {
    mockState.isLoggedIn = true;
    mockState.hasAddress = true;
    mockState.appParams.mode = undefined;
    const view = setup('/connect');
    expect(screen.getByText('wallet:Address')).toBeInTheDocument();

    mockState.hasAddress = false;
    redraw();
    expect(screen.getByText('wallet:Address')).toBeInTheDocument();

    mockState.isLoggedIn = false;
    redraw();
    expect(screen.queryByText(/wallet:/)).not.toBeInTheDocument();
    expect(image(view.container, 'mm.jpg')).not.toBeNull();
  });

  it('opens the address wallet for a custody asset and skips it otherwise', () => {
    mockState.isLoggedIn = true;
    mockState.session = { blockchains: [] };
    mockState.appParams = { assetOut: 'ZCHF' };
    const custody = setup('/connect');
    expect(screen.getByText('wallet:Address')).toBeInTheDocument();
    custody.unmount();

    mockState.appParams = { assetOut: 'NOPE' };
    const other = setup('/connect');
    expect(screen.queryByText(/wallet:/)).not.toBeInTheDocument();
    other.unmount();

    mockState.appParams = {};
    mockState.session = { address: 'bc1', blockchains: ['Bitcoin'] };
    const skipped = setup('/connect');
    expect(screen.queryByText(/wallet:/)).not.toBeInTheDocument();
    expect(image(skipped.container, 'mm.jpg')).not.toBeNull();
  });

  it('leaves /connect on its tiles when logged out', () => {
    mockState.appParams.mode = undefined;
    const { container } = setup('/connect');
    expect(image(container, 'mm.jpg')).not.toBeNull();
    expect(image(container, 'phantom.jpg')).not.toBeNull();
    expect(screen.queryByText(/wallet:/)).not.toBeInTheDocument();
    pressBack();
    expect(mockGoBack).not.toHaveBeenCalled();
    expect(mockNavigate.mock.calls).toEqual([['/', { replace: true, state: HOME_SCREEN_STATE }]]);
    expect(image(container, 'mm.jpg')).not.toBeNull();
  });

  it('walks tiles forward, including a single-tile shortcut, a dead tile and a missing page', () => {
    const { container } = setup('/');

    clickImage(container, 'dead.jpg');
    expect(screen.getByText('Home description')).toBeInTheDocument();
    expect(mockSetOptions).not.toHaveBeenCalled();

    mockState.isEmbedded = true;
    clickImage(container, 'child.jpg');
    expect(mockSetOptions).toHaveBeenCalledWith({ service: 'buy' });
    expect(readLayout().title).toBe('Child header');
    expect(screen.queryByText('Child header')).not.toBeInTheDocument();
    expect(image(container, 'a.jpg')).not.toBeNull();
    expect(image(container, 'b.jpg')).toBeNull();

    pressBack();
    expect(screen.getByText('Home description')).toBeInTheDocument();

    mockSetOptions.mockClear();
    clickImage(container, 'plain.jpg');
    expect(mockSetOptions).not.toHaveBeenCalled();
    expect(screen.getByText('Plain page')).toBeInTheDocument();
    pressBack();

    clickImage(container, 'single-stop.jpg');
    expect(screen.getByText('Single stop')).toBeInTheDocument();
    pressBack();

    clickImage(container, 'mid.jpg');
    expect(screen.getByText('Single stop')).toBeInTheDocument();
    pressBack();
    expect(screen.getByText('Home description')).toBeInTheDocument();

    clickImage(container, 'missing.jpg');
    expect(screen.getByText('loading')).toBeInTheDocument();
  });

  it('stops going back when the page underneath cannot be resolved', () => {
    const view = setup('/');
    clickImage(view.container, 'ghost.jpg');
    expect(screen.getByText('Ghost page')).toBeInTheDocument();
    clickImage(view.container, 'g.jpg');
    expect(screen.getByText('loading')).toBeInTheDocument();

    delete mockState.pages.ghost;
    pressBack();
    mockState.pages.ghost = page('ghost', {
      description: 'Ghost page',
      tiles: [
        { id: 'g', img: 'g.jpg', next: { page: 'missing' } },
        { id: 'g2', img: 'g2.jpg' },
      ],
    });
    redraw();
    expect(screen.getByText('Ghost page')).toBeInTheDocument();
    expect(screen.queryByText('Home description')).not.toBeInTheDocument();
  });

  it('clears a wallet connection, including one remembered only by the back handler', () => {
    const { container } = setup('/');
    clickImage(container, 'wallet.jpg');
    expect(screen.getByText('wallet:MetaMask')).toBeInTheDocument();
    expect(image(container, 'https://example.invalid/home.jpg')).toBeNull();
    expect(readLayout().backButton).toBe(true);

    pressBack();
    expect(screen.getByText('Home description')).toBeInTheDocument();

    clickImage(container, 'wallet.jpg');
    fireEvent.click(screen.getByRole('button', { name: 'cancel-connect' }));
    expect(screen.getByText('Home description')).toBeInTheDocument();
    pressBack();
    expect(screen.getByText('Home description')).toBeInTheDocument();
    pressBack();
    expect(screen.getByText('loading')).toBeInTheDocument();
  });

  it('goes back from an address wallet on /connect and restores it for a custody asset', () => {
    mockState.isLoggedIn = true;
    mockState.hasAddress = true;
    mockState.appParams = {};
    const addressed = setup('/connect');
    expect(screen.getByText('wallet:Address')).toBeInTheDocument();
    pressBack();
    expect(mockGoBack).toHaveBeenCalledTimes(1);
    expect(screen.getByText('wallet:Address')).toBeInTheDocument();
    addressed.unmount();

    mockGoBack.mockReset();
    mockState.hasAddress = false;
    mockState.session = { blockchains: [] };
    mockState.appParams = { assetOut: 'ZCHF' };
    setup('/connect');
    fireEvent.click(screen.getByRole('button', { name: 'cancel-connect' }));
    expect(screen.queryByText(/wallet:/)).not.toBeInTheDocument();
    pressBack();
    expect(mockGoBack).not.toHaveBeenCalled();
    expect(screen.getByText('wallet:Address')).toBeInTheDocument();
  });

  it('goes back from /connect when there is nothing to connect', () => {
    mockState.isLoggedIn = true;
    mockState.session = { blockchains: [] };
    mockState.appParams = {};
    const missing = setup('/connect');
    expect(screen.queryByText(/wallet:/)).not.toBeInTheDocument();
    pressBack();
    expect(mockGoBack).toHaveBeenCalledTimes(1);
    missing.unmount();

    mockGoBack.mockReset();
    mockState.appParams = { assetOut: 'NOPE' };
    setup('/connect');
    pressBack();
    expect(mockGoBack).toHaveBeenCalledTimes(1);
  });

  it('does nothing on back when an address wallet is open and there is no page to return to', () => {
    const view = setup('/');
    clickImage(view.container, 'address.jpg');
    expect(screen.getByText('wallet:Address')).toBeInTheDocument();

    mockState.appParams = { wallets: 'x' };
    redraw();
    expect(screen.getByText('loading')).toBeInTheDocument();
    pressBack();
    expect(mockGoBack).not.toHaveBeenCalled();
    expect(mockNavigate).not.toHaveBeenCalled();
    expect(screen.getByText('loading')).toBeInTheDocument();
  });

  it('filters wallet tiles by blockchain support and by the wallets query', () => {
    mockState.appParams = { mode: 'wallets' };
    const view = setup('/');
    expect(image(view.container, 'mm.jpg')).not.toBeNull();
    expect(image(view.container, 'phantom.jpg')).not.toBeNull();
    expect(image(view.container, 'link.jpg')).not.toBeNull();

    mockState.appParams = { mode: 'wallets', blockchain: 'Solana' };
    mockState.blocked = 'PhantomSol|Solana';
    redraw();
    expect(image(view.container, 'mm.jpg')).not.toBeNull();
    expect(image(view.container, 'phantom.jpg')).toBeNull();
    expect(mockNavigate).not.toHaveBeenCalled();

    mockState.appParams = { mode: 'wallets', wallets: 'MetaMask' };
    mockState.blocked = undefined;
    redraw();
    expect(image(view.container, 'mm.jpg')).not.toBeNull();
    expect(image(view.container, 'phantom.jpg')).toBeNull();
    expect(image(view.container, 'link.jpg')).not.toBeNull();
  });

  it('shows the chain from the wallet or, when it has none, from the page', () => {
    const { container } = setup('/');
    clickImage(container, 'wallet.jpg');
    expect(screen.getByText('chain:Ethereum')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'switch-wallet' }));
    expect(screen.getByText('wallet:Mail')).toBeInTheDocument();
    expect(screen.getByText('chain:Ethereum')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'cancel-connect' }));

    mockState.appParams = { ...mockState.appParams, blockchain: 'Bitcoin' };
    clickImage(container, 'plain-wallet.jpg');
    expect(screen.getByText('chain:Bitcoin')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'cancel-connect' }));

    mockState.appParams = { mode: 'home' };
    clickImage(container, 'plain-wallet.jpg');
    expect(screen.getByText('chain:undefined')).toBeInTheDocument();
  });

  it('shows the suspense fallback while the connect screen is still loading', () => {
    mockState.suspend = true;
    setup('/login/mail');
    expect(screen.getByText('loading')).toBeInTheDocument();
    expect(screen.queryByText(/wallet:/)).not.toBeInTheDocument();
  });

  it('enables the back button when the screen can close and is not embedded', () => {
    mockState.canClose = true;
    mockState.isEmbedded = false;
    setup('/');
    expect(readLayout().backButton).toBe(true);
    expect(readLayout().title).toBeUndefined();
  });

  it('puts the title in the layout when embedded and skips the back button on the root page', () => {
    mockState.canClose = true;
    mockState.isEmbedded = true;
    const view = setup('/');
    expect(readLayout().backButton).toBe(false);
    expect(readLayout().title).toBe('Home header');

    mockState.canClose = false;
    clickImage(view.container, 'plain.jpg');
    expect(readLayout().backButton).toBe(true);
    expect(screen.getByText('Plain page')).toBeInTheDocument();
  });
});

// The wallet choice of the login (/login -> Crypto wallet, /login/wallet) offers no DFX Bitcoin Wallet; every other
// wallet choice whose tile list holds dfx-passkey-wallet, and the Passkey tile of /login, stay as they are.
describe('HomeScreen: the login wallet choice without the DFX Bitcoin Wallet', () => {
  // The tiles of the real wallets page in their order, as the other wallet choices with this tile list show them.
  const walletChoice = [
    'dfx-passkey-wallet',
    'metamask',
    'hw-wallet',
    'phantom-sol',
    'trust-sol',
    'tronlink-trx',
    'walletconnect',
    'cli',
  ];
  const walletChoiceWithoutPasskey = walletChoice.filter((id) => id !== 'dfx-passkey-wallet');

  function realPages(...ids: string[]): void {
    for (const id of ids) {
      const found = FeatureTree.find((candidate) => candidate.id === id);
      if (found == null) throw new Error(`real page ${id} missing`);
      mockState.pages[id] = found as unknown as TestPage;
    }
  }

  function shownTiles(container: HTMLElement): (string | null)[] {
    return Array.from(container.querySelectorAll('[data-dfx-tile]')).map((tile) => tile.getAttribute('data-dfx-tile'));
  }

  // These cases expect the three login methods without the agent wallet login, so `agentWalletLogin` is off here.
  const loginMethods = ['login-with-crypto-wallet', 'login-with-mail', 'login-with-passkey'];
  const agentWalletLoginConfigured = FeatureFlags.agentWalletLogin;

  beforeEach(() => {
    reset();
    mockState.appParams = {};
    FeatureFlags.agentWalletLogin = false;
    realPages('login', 'wallets', 'hw-wallets');
  });

  afterEach(() => {
    FeatureFlags.agentWalletLogin = agentWalletLoginConfigured;
  });

  it('shows /login -> Crypto wallet without the DFX Bitcoin Wallet', () => {
    const root = setup('/login', true);

    fireEvent.click(screen.getByRole('button', { name: 'Crypto wallet' }));

    // The view of the product owner's screenshot: the login's title over the wallet choice.
    expect(screen.getByRole('heading', { name: 'Log in to DFX' })).toBeInTheDocument();
    expect(screen.getByText('Choose a wallet to continue')).toBeInTheDocument();
    expect(shownTiles(root.container)).toEqual(walletChoiceWithoutPasskey);
    expect(screen.queryByRole('button', { name: 'DFX Web Wallet' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'MetaMask or Rabby' })).toBeInTheDocument();
    expect(mockNavigate).not.toHaveBeenCalled();

    // Back returns to the choice of methods, whose Passkey tile stays.
    pressBack();
    expect(shownTiles(root.container)).toEqual(loginMethods);
  });

  it('shows /login/key-pair -> Crypto wallet without the DFX Bitcoin Wallet where the key pair login is off', () => {
    const root = setup('/login/key-pair', true);
    expect(shownTiles(root.container)).toEqual(loginMethods);

    fireEvent.click(screen.getByRole('button', { name: 'Crypto wallet' }));

    expect(screen.getByRole('heading', { name: 'Log in to DFX' })).toBeInTheDocument();
    expect(shownTiles(root.container)).toEqual(walletChoiceWithoutPasskey);
  });

  it.each(['/login/wallet/', '/Login/Wallet', '/LOGIN/WALLET//'])(
    'treats %s as the login wallet choice, also with ?mode=wallets',
    (path) => {
      mockState.appParams = { mode: 'wallets' };
      const root = setup(path, true);

      expect(getMode(path, true)).toBe(SpecialMode.LOGIN_WALLET);
      expect(shownTiles(root.container)).toEqual(walletChoiceWithoutPasskey);
    },
  );

  it('treats /login/ as the login, also with ?mode=login', () => {
    mockState.appParams = { mode: 'login' };
    const root = setup('/login/', true);

    expect(getMode('/login/', true)).toBe(SpecialMode.LOGIN);
    fireEvent.click(screen.getByRole('button', { name: 'Crypto wallet' }));
    expect(shownTiles(root.container)).toEqual(walletChoiceWithoutPasskey);
  });

  it.each([
    ['/login/wallet/', SpecialMode.LOGIN_WALLET],
    ['/Login/Wallet', SpecialMode.LOGIN_WALLET],
    ['/login/', SpecialMode.LOGIN],
    ['/Login/Key-Pair/', SpecialMode.LOGIN_KEY_PAIR],
  ])('compares %s the way the router matches it only for a standalone visitor', (path, mode) => {
    expect(getMode(path, true)).toBe(mode);
    // Embedded, or with an integrator's redirect-uri, and for every caller that does not say standalone: exactly.
    expect(getMode(path, false)).toBeUndefined();
    expect(getMode(path)).toBeUndefined();
  });

  it.each([
    ['embedded', { isEmbedded: true, canClose: false }],
    ["with an integrator's redirect-uri", { isEmbedded: false, canClose: true }],
  ])('shows /login/wallet/ %s as on the base: the start view', (_label, context) => {
    mockState.isEmbedded = context.isEmbedded;
    mockState.canClose = context.canClose;
    mockState.homeFallback = true;
    const root = setup('/login/wallet/', true);

    expect(screen.getByText('Home description')).toBeInTheDocument();
    expect(screen.queryByText('Choose a wallet to continue')).not.toBeInTheDocument();
    expect(root.container.querySelector('[data-dfx-tile="metamask"]')).toBeNull();

    // The exact /login/wallet keeps its wallet choice there, as on the base.
    root.unmount();
    const exact = setup('/login/wallet', true);
    expect(exact.container.querySelector('[data-dfx-tile="metamask"]')).not.toBeNull();
  });

  it('compares /login/mail and /connect exactly, as on the base', () => {
    expect(getMode('/login/mail')).toBe(SpecialMode.LOGIN_MAIL);
    expect(getMode('/connect')).toBe(SpecialMode.CONNECT);
    expect(getMode('/Login/Mail/')).toBeUndefined();
    expect(getMode('/CONNECT/')).toBeUndefined();
    expect(getMode('/')).toBeUndefined();
    expect(getMode('/login/other')).toBeUndefined();
  });

  it('shows /login/wallet without the DFX Bitcoin Wallet', () => {
    const root = setup('/login/wallet', true);

    expect(screen.getByRole('heading', { name: 'Connect your wallet' })).toBeInTheDocument();
    expect(shownTiles(root.container)).toEqual(walletChoiceWithoutPasskey);
    expect(screen.queryByRole('button', { name: 'DFX Web Wallet' })).not.toBeInTheDocument();
  });

  it('shows /login/wallet without the wallet design without the DFX Bitcoin Wallet too', () => {
    const root = setup('/login/wallet');

    expect(root.container.querySelector('.dfx-wallet-auth')).toBeNull();
    expect(root.container.querySelector('img[data-dfx-tile="dfx-passkey-wallet"]')).toBeNull();
    expect(root.container.querySelector('img[data-dfx-tile="metamask"]')).not.toBeNull();
  });

  it('keeps the Passkey tile of /login', () => {
    const root = setup('/login', true);

    expect(shownTiles(root.container)).toEqual(loginMethods);
    fireEvent.click(screen.getByRole('button', { name: 'Passkey' }));
    expect(navigatedTo()).toEqual(['/login/passkey']);
  });

  it('keeps the DFX Bitcoin Wallet on /connect', () => {
    const root = setup('/connect', true);

    expect(shownTiles(root.container)).toEqual(walletChoice);
    fireEvent.click(screen.getByRole('button', { name: 'DFX Web Wallet' }));
    expect(navigatedTo()).toEqual(['/wallet']);
  });

  // Buy and Sell -> Bitcoin and the Bitcoin pages of the WalletPartners bitcoinonly and sunnydecree reach the wallet list
  // outside the login modes: the tile stays.
  it.each([
    ['buy', 'buy', ['dfx-passkey-wallet', 'hw-wallet', 'cli']],
    ['sell', 'sell', ['dfx-passkey-wallet', 'hw-wallet', 'cli']],
    ['bitcoinonly-buy', 'buy', ['dfx-passkey-wallet', 'hw-wallet']],
    ['bitcoinonly-sell', 'sell', ['dfx-passkey-wallet', 'hw-wallet']],
    ['sunnydecree-buy', 'buy', ['dfx-passkey-wallet', 'hw-wallet']],
    ['sunnydecree-sell', 'sell', ['dfx-passkey-wallet', 'hw-wallet']],
  ])('keeps the DFX Bitcoin Wallet in %s -> Bitcoin', (mode, service, tiles) => {
    realPages(mode);
    mockState.appParams = { mode };
    const root = setup('/', true);

    clickImage(root.container, 'bitcoinlightning');

    expect(screen.getByRole('heading', { name: 'Connect your wallet' })).toBeInTheDocument();
    expect(shownTiles(root.container)).toEqual(tiles);
    expect(mockSetOptions).toHaveBeenCalledWith(expect.objectContaining({ service }));
  });

  it('keeps the DFX Bitcoin Wallet on the wallets page of ?mode=wallets', () => {
    mockState.appParams = { mode: 'wallets' };
    const root = setup('/', true);

    expect(shownTiles(root.container)).toEqual(walletChoice);
  });
});
