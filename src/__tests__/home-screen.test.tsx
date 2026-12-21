import { useState } from 'react';
import type { JSX } from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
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
}));

jest.mock('react-i18next', () => ({
  Trans: ({ children }: { children?: unknown }) => <span>{children as JSX.Element}</span>,
}));

jest.mock('../App', () => ({
  Service: { BUY: 'buy', SELL: 'sell', SWAP: 'swap', CONNECT: 'connect' },
}));

jest.mock('../components/home/connect-wrapper', () => ({
  ConnectWrapper: (props: {
    wallet: string;
    blockchain?: string;
    isConnect: boolean;
    onLogin: () => void;
    onCancel: () => void;
    onSwitch: (type: string) => void;
    loginReturn?: string;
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
    const chain = props.blockchain === undefined ? 'undefined' : props.blockchain;
    return (
      <div>
        <span>{`wallet:${props.wallet}`}</span>
        <span>{`chain:${chain}`}</span>
        <span>{`connect:${props.isConnect ? 'yes' : 'no'}`}</span>
        <span>{`auto:${props.loginReturn ? 'yes' : 'no'}`}</span>
        <span>{`return:${props.loginReturn ?? ''}`}</span>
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
  WalletType: { ADDRESS: 'Address', MAIL: 'Mail', META_MASK: 'MetaMask', PASSKEY: 'Passkey' },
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
  mockNavigate.mockReset();
  mockGoBack.mockReset();
  mockSetOptions.mockReset();
  mockCloseServices.mockReset();
  mockSetRedirectPath.mockClear();
  mockSetRedirectPath.mockImplementation((path: string | undefined) => {
    mockState.redirectPath = path;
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
  beforeEach(() => {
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

    // The owner's flow: Passkey on /login signs in here with its prompt at once (loginReturn), no link to /wallet.
    it('signs in with the passkey in place and opens its prompt at once while the target waits', () => {
      const login = FeatureTree.find((candidate) => candidate.id === 'login');
      if (login == null) throw new Error('real login page missing');
      mockState.pages.login = login as unknown as TestPage;
      mockState.appParams = {};
      mockState.redirectPath = PAGE;
      rememberLoginReturn(PAGE);

      setup('/login', true);
      fireEvent.click(screen.getByRole('button', { name: 'Passkey' }));

      expect(mockNavigate).not.toHaveBeenCalled();
      expect(screen.getByText('wallet:Passkey')).toBeInTheDocument();
      expect(screen.getByText('auto:yes')).toBeInTheDocument();
      // the screen hands the page down; the wallet reads no target itself
      expect(screen.getByText(`return:${PAGE}`)).toBeInTheDocument();

      // Back leaves the passkey sign-in for the choice of methods, the target stays
      pressBack();
      expect(screen.getByRole('button', { name: 'Passkey' })).toBeInTheDocument();
      expect(mockSetRedirectPath).not.toHaveBeenCalled();
    });

    // With the switch loginWalletChoiceWithoutPasskey off the login's wallet choice still offers the DFX Bitcoin Wallet;
    // with it on, /connect does (the block of that switch below).
    it('hands the waiting page to the passkey wallet from the DFX Bitcoin Wallet of the login choice without navigating, switch off', () => {
      const switchConfigured = FeatureFlags.loginWalletChoiceWithoutPasskey;
      FeatureFlags.loginWalletChoiceWithoutPasskey = false;
      try {
        const login = FeatureTree.find((candidate) => candidate.id === 'login');
        const wallets = FeatureTree.find((candidate) => candidate.id === 'wallets');
        const hardwareWallets = FeatureTree.find((candidate) => candidate.id === 'hw-wallets');
        if (login == null || wallets == null || hardwareWallets == null) throw new Error('real pages missing');
        mockState.pages.login = login as unknown as TestPage;
        mockState.pages.wallets = wallets as unknown as TestPage;
        mockState.pages['hw-wallets'] = hardwareWallets as unknown as TestPage;
        mockState.appParams = {};
        mockState.redirectPath = PAGE;
        rememberLoginReturn(PAGE);

        setup('/login', true);
        fireEvent.click(screen.getByRole('button', { name: 'Crypto wallet' }));
        fireEvent.click(screen.getByRole('button', { name: 'DFX Bitcoin Wallet' }));

        expect(mockNavigate).not.toHaveBeenCalled();
        expect(screen.getByText('wallet:Passkey')).toBeInTheDocument();
        expect(screen.getByText('auto:yes')).toBeInTheDocument();
        expect(screen.getByText(`return:${PAGE}`)).toBeInTheDocument();
      } finally {
        FeatureFlags.loginWalletChoiceWithoutPasskey = switchConfigured;
      }
    });

    it('hands the waiting page to the passkey wallet from the DFX Bitcoin Wallet of /connect without navigating, switch on', () => {
      const switchConfigured = FeatureFlags.loginWalletChoiceWithoutPasskey;
      FeatureFlags.loginWalletChoiceWithoutPasskey = true;
      try {
        const wallets = FeatureTree.find((candidate) => candidate.id === 'wallets');
        const hardwareWallets = FeatureTree.find((candidate) => candidate.id === 'hw-wallets');
        if (wallets == null || hardwareWallets == null) throw new Error('real pages missing');
        mockState.pages.wallets = wallets as unknown as TestPage;
        mockState.pages['hw-wallets'] = hardwareWallets as unknown as TestPage;
        mockState.appParams = {};
        mockState.redirectPath = PAGE;
        rememberLoginReturn(PAGE);

        setup('/connect', true);
        fireEvent.click(screen.getByRole('button', { name: 'DFX Bitcoin Wallet' }));

        expect(mockNavigate).not.toHaveBeenCalled();
        expect(screen.getByText('wallet:Passkey')).toBeInTheDocument();
        expect(screen.getByText('auto:yes')).toBeInTheDocument();
        expect(screen.getByText(`return:${PAGE}`)).toBeInTheDocument();
      } finally {
        FeatureFlags.loginWalletChoiceWithoutPasskey = switchConfigured;
      }
    });

    // A target that is no longer fresh in this tab (expired, consumed elsewhere): the Passkey tile keeps its link to
    // /wallet and the wallet gets no page to return to.
    it('keeps the link of the Passkey tile and hands down no page for a stale target', () => {
      const login = FeatureTree.find((candidate) => candidate.id === 'login');
      if (login == null) throw new Error('real login page missing');
      mockState.pages.login = login as unknown as TestPage;
      mockState.appParams = {};
      mockState.redirectPath = PAGE;
      rememberLoginReturn(PAGE, Date.now() - LOGIN_RETURN_TTL_MS - 1);

      setup('/login', true);
      fireEvent.click(screen.getByRole('button', { name: 'Passkey' }));

      expect(navigatedTo()).toEqual(['/wallet']);
      expect(mockWrapperMounts).toBe(0);
    });

    it('hands down no page when the stored target names another page than the screen', () => {
      mockState.redirectPath = PAGE;
      sessionStorage.setItem('dfx.login.return', JSON.stringify({ path: '/kyc', at: Date.now() }));
      mockState.appParams = {};
      const login = FeatureTree.find((candidate) => candidate.id === 'login');
      if (login == null) throw new Error('real login page missing');
      mockState.pages.login = login as unknown as TestPage;

      setup('/login', true);
      fireEvent.click(screen.getByRole('button', { name: 'Passkey' }));

      expect(navigatedTo()).toEqual(['/wallet']);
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
      expect(tiles).toEqual(['login-with-crypto-wallet', 'login-with-mail', 'login-with-passkey']);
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
    expect(screen.getByRole('button', { name: 'DFX Bitcoin Wallet' })).toBeInTheDocument();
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

  it('opens /wallet from the passkey tile of the real login page instead of a sign-in in place', () => {
    const login = FeatureTree.find((candidate) => candidate.id === 'login');
    if (login == null) throw new Error('real login page missing');
    mockState.pages.login = login as unknown as TestPage;
    mockState.appParams = { mode: 'login' };

    const root = setup('/', true);

    const passkeyChoice = screen.getByRole('button', { name: 'Passkey' });
    expect(passkeyChoice).toHaveAttribute('data-dfx-tile', 'login-with-passkey');
    expect(root.container.querySelectorAll('[data-dfx-tile]')).toHaveLength(3);
    expect(root.container.querySelectorAll('[data-dfx-tile]')[2]).toBe(passkeyChoice);
    // The passkey icon in the field of its neighbours instead of the tile's picture.
    expectPasskeyGlyph(passkeyChoice);
    expect(image(root.container, '/images/login-passkey.jpg')).toBeNull();

    fireEvent.click(passkeyChoice);
    expect(navigatedTo()).toEqual(['/wallet']);
    // No sign-in opens on /login: neither the wallet's form nor a DFX login.
    expect(screen.queryByText('wallet:Passkey')).not.toBeInTheDocument();
    expect(mockWrapperMounts).toBe(0);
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
      expect(screen.queryByRole('button', { name: 'DFX Bitcoin Wallet' }) != null).toBe(!canClose);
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

    const passkeyChoice = screen.getAllByRole('button', { name: 'DFX Bitcoin Wallet' })[1];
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

// Switch loginWalletChoiceWithoutPasskey: the wallet choice of the login (/login -> Crypto wallet, /login/wallet) offers
// no DFX Bitcoin Wallet while it is on; every other wallet choice, and the Passkey tile of /login, stay as they are.
describe('HomeScreen with the switch loginWalletChoiceWithoutPasskey', () => {
  const switchConfigured = FeatureFlags.loginWalletChoiceWithoutPasskey;

  // The tiles of the real wallets page in their order, as the login's wallet choice shows them with the switch off.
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

  // The methods of the real login page with only the three of develop. A further method behind a switch of its own (the
  // agent wallet login of #2312, `agentWalletLogin`) is switched off here, so these cases keep proving the return to
  // exactly this choice; the switch does not exist on this base yet, so it is set only where the configuration has it.
  const loginMethods = ['login-with-crypto-wallet', 'login-with-mail', 'login-with-passkey'];
  const flags = FeatureFlags as unknown as Record<string, boolean>;
  const agentWalletLoginConfigured = flags.agentWalletLogin;

  beforeEach(() => {
    reset();
    mockState.appParams = {};
    if (agentWalletLoginConfigured !== undefined) flags.agentWalletLogin = false;
    realPages('login', 'wallets', 'hw-wallets');
  });

  afterEach(() => {
    FeatureFlags.loginWalletChoiceWithoutPasskey = switchConfigured;
    if (agentWalletLoginConfigured !== undefined) flags.agentWalletLogin = agentWalletLoginConfigured;
    delete window.__dfxLoginWalletChoiceWithoutPasskeyOff;
  });

  it.each([
    [true, walletChoiceWithoutPasskey],
    [false, walletChoice],
  ])('with the switch %s, /login -> Crypto wallet shows the tiles %j', (on, tiles) => {
    FeatureFlags.loginWalletChoiceWithoutPasskey = on;
    const root = setup('/login', true);

    fireEvent.click(screen.getByRole('button', { name: 'Crypto wallet' }));

    // The view of the product owner's screenshot: the login's title over the wallet choice.
    expect(screen.getByRole('heading', { name: 'Log in to DFX' })).toBeInTheDocument();
    expect(screen.getByText('Choose a wallet to continue')).toBeInTheDocument();
    expect(shownTiles(root.container)).toEqual(tiles);
    expect(screen.queryByRole('button', { name: 'DFX Bitcoin Wallet' }) != null).toBe(!on);
    expect(screen.getByRole('button', { name: 'MetaMask or Rabby' })).toBeInTheDocument();
    expect(mockNavigate).not.toHaveBeenCalled();

    // Back returns to the choice of methods, whose Passkey tile stays.
    pressBack();
    expect(shownTiles(root.container)).toEqual(loginMethods);
  });

  it('shows the DFX Bitcoin Wallet again in both login entries while the runtime override switches the hiding off', () => {
    FeatureFlags.loginWalletChoiceWithoutPasskey = true;
    window.__dfxLoginWalletChoiceWithoutPasskeyOff = true;

    const login = setup('/login', true);
    fireEvent.click(screen.getByRole('button', { name: 'Crypto wallet' }));
    expect(shownTiles(login.container)).toEqual(walletChoice);
    login.unmount();

    const loginWallet = setup('/login/wallet', true);
    expect(shownTiles(loginWallet.container)).toEqual(walletChoice);
    fireEvent.click(screen.getByRole('button', { name: 'DFX Bitcoin Wallet' }));
    expect(navigatedTo()).toEqual(['/wallet']);
  });

  it.each(['/login/wallet/', '/Login/Wallet', '/LOGIN/WALLET//'])(
    'treats %s as the login wallet choice with the switch on, also with ?mode=wallets',
    (path) => {
      FeatureFlags.loginWalletChoiceWithoutPasskey = true;
      mockState.appParams = { mode: 'wallets' };
      const root = setup(path, true);

      expect(getMode(path, true)).toBe(SpecialMode.LOGIN_WALLET);
      expect(shownTiles(root.container)).toEqual(walletChoiceWithoutPasskey);
    },
  );

  it('treats /login/ as the login with the switch on, also with ?mode=login', () => {
    FeatureFlags.loginWalletChoiceWithoutPasskey = true;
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
    ['/login/%77allet', SpecialMode.LOGIN_WALLET],
    ['/%6Cogin', SpecialMode.LOGIN],
  ])('compares %s the way the router matches it only for a standalone visitor while the switch is on', (path, mode) => {
    FeatureFlags.loginWalletChoiceWithoutPasskey = true;
    expect(getMode(path, true)).toBe(mode);
    // Embedded, or with an integrator's redirect-uri, and for every caller that does not say standalone: exactly.
    expect(getMode(path, false)).toBeUndefined();
    expect(getMode(path)).toBeUndefined();

    FeatureFlags.loginWalletChoiceWithoutPasskey = false;
    expect(getMode(path, true)).toBeUndefined();

    // The runtime switch-off counts as off.
    FeatureFlags.loginWalletChoiceWithoutPasskey = true;
    window.__dfxLoginWalletChoiceWithoutPasskeyOff = true;
    expect(getMode(path, true)).toBeUndefined();
  });

  it('keeps a path with a malformed escape as it is, without throwing', () => {
    FeatureFlags.loginWalletChoiceWithoutPasskey = true;
    expect(() => getMode('/login/%E0%A4%A', true)).not.toThrow();
    expect(getMode('/login/%E0%A4%A', true)).toBeUndefined();
  });

  it('shows /login/%77allet as the login wallet choice without the DFX Bitcoin Wallet with the switch on', () => {
    FeatureFlags.loginWalletChoiceWithoutPasskey = true;
    const root = setup('/login/%77allet', true);

    expect(shownTiles(root.container)).toEqual(walletChoiceWithoutPasskey);
  });

  it.each([
    ['embedded', { isEmbedded: true, canClose: false }],
    ["with an integrator's redirect-uri", { isEmbedded: false, canClose: true }],
  ])('shows /login/wallet/ %s with the switch on as on the base: the start view', (_label, context) => {
    FeatureFlags.loginWalletChoiceWithoutPasskey = true;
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

  it('shows /login/wallet/ with the switch off as on the base: the start view, not the wallet choice', () => {
    FeatureFlags.loginWalletChoiceWithoutPasskey = false;
    // Like the real feature tree, an empty page stack resolves to the home page.
    mockState.homeFallback = true;
    const root = setup('/login/wallet/', true);

    expect(screen.getByText('Home description')).toBeInTheDocument();
    expect(screen.queryByText('Choose a wallet to continue')).not.toBeInTheDocument();
    expect(root.container.querySelector('[data-dfx-tile="metamask"]')).toBeNull();
    expect(readLayout().onBack).toBeUndefined();
  });

  it('compares /login/mail and /connect exactly, as on the base', () => {
    expect(getMode('/login/mail')).toBe(SpecialMode.LOGIN_MAIL);
    expect(getMode('/connect')).toBe(SpecialMode.CONNECT);
    expect(getMode('/Login/Mail/')).toBeUndefined();
    expect(getMode('/CONNECT/')).toBeUndefined();
    expect(getMode('/')).toBeUndefined();
    expect(getMode('/login/other')).toBeUndefined();
  });

  it.each([
    [true, walletChoiceWithoutPasskey],
    [false, walletChoice],
  ])('with the switch %s, /login/wallet shows the tiles %j', (on, tiles) => {
    FeatureFlags.loginWalletChoiceWithoutPasskey = on;
    const root = setup('/login/wallet', true);

    expect(screen.getByRole('heading', { name: 'Connect your wallet' })).toBeInTheDocument();
    expect(shownTiles(root.container)).toEqual(tiles);
    expect(screen.queryByRole('button', { name: 'DFX Bitcoin Wallet' }) != null).toBe(!on);
  });

  it.each([true, false])('with the switch %s, /login/wallet without the wallet design follows it too', (on) => {
    FeatureFlags.loginWalletChoiceWithoutPasskey = on;
    const root = setup('/login/wallet');

    expect(root.container.querySelector('.dfx-wallet-auth')).toBeNull();
    expect(root.container.querySelector('img[data-dfx-tile="dfx-passkey-wallet"]') != null).toBe(!on);
    expect(root.container.querySelector('img[data-dfx-tile="metamask"]')).not.toBeNull();
  });

  it.each([true, false])('with the switch %s, /login keeps its Passkey tile', (on) => {
    FeatureFlags.loginWalletChoiceWithoutPasskey = on;
    const root = setup('/login', true);

    expect(shownTiles(root.container)).toEqual(loginMethods);
    fireEvent.click(screen.getByRole('button', { name: 'Passkey' }));
    expect(navigatedTo()).toEqual(['/wallet']);
  });

  it.each([true, false])('with the switch %s, /connect keeps the DFX Bitcoin Wallet', (on) => {
    FeatureFlags.loginWalletChoiceWithoutPasskey = on;
    const root = setup('/connect', true);

    expect(shownTiles(root.container)).toEqual(walletChoice);
    fireEvent.click(screen.getByRole('button', { name: 'DFX Bitcoin Wallet' }));
    expect(navigatedTo()).toEqual(['/wallet']);
  });

  it.each([true, false])('with the switch %s, Buy -> Bitcoin keeps the DFX Bitcoin Wallet', (on) => {
    FeatureFlags.loginWalletChoiceWithoutPasskey = on;
    realPages('buy');
    mockState.appParams = { mode: 'buy' };
    const root = setup('/', true);

    clickImage(root.container, 'bitcoinlightning');

    expect(screen.getByRole('heading', { name: 'Connect your wallet' })).toBeInTheDocument();
    expect(shownTiles(root.container)).toEqual(['dfx-passkey-wallet', 'hw-wallet', 'cli']);
    expect(mockSetOptions).toHaveBeenCalledWith(expect.objectContaining({ service: 'buy' }));
  });

  // Sell -> Bitcoin and the Bitcoin pages of the WalletPartners bitcoinonly and sunnydecree reach the wallet list outside
  // the login modes: the tile stays in both positions.
  it.each([
    [true, 'sell', 'sell', ['dfx-passkey-wallet', 'hw-wallet', 'cli']],
    [false, 'sell', 'sell', ['dfx-passkey-wallet', 'hw-wallet', 'cli']],
    [true, 'bitcoinonly-buy', 'buy', ['dfx-passkey-wallet', 'hw-wallet']],
    [false, 'bitcoinonly-buy', 'buy', ['dfx-passkey-wallet', 'hw-wallet']],
    [true, 'bitcoinonly-sell', 'sell', ['dfx-passkey-wallet', 'hw-wallet']],
    [false, 'bitcoinonly-sell', 'sell', ['dfx-passkey-wallet', 'hw-wallet']],
    [true, 'sunnydecree-buy', 'buy', ['dfx-passkey-wallet', 'hw-wallet']],
    [false, 'sunnydecree-buy', 'buy', ['dfx-passkey-wallet', 'hw-wallet']],
    [true, 'sunnydecree-sell', 'sell', ['dfx-passkey-wallet', 'hw-wallet']],
    [false, 'sunnydecree-sell', 'sell', ['dfx-passkey-wallet', 'hw-wallet']],
  ])('with the switch %s, %s -> Bitcoin keeps the DFX Bitcoin Wallet', (on, mode, service, tiles) => {
    FeatureFlags.loginWalletChoiceWithoutPasskey = on;
    realPages(mode);
    mockState.appParams = { mode };
    const root = setup('/', true);

    clickImage(root.container, 'bitcoinlightning');

    expect(screen.getByRole('heading', { name: 'Connect your wallet' })).toBeInTheDocument();
    expect(shownTiles(root.container)).toEqual(tiles);
    expect(mockSetOptions).toHaveBeenCalledWith(expect.objectContaining({ service }));
  });

  it.each([true, false])('with the switch %s, the wallets page of ?mode=wallets keeps the DFX Bitcoin Wallet', (on) => {
    FeatureFlags.loginWalletChoiceWithoutPasskey = on;
    mockState.appParams = { mode: 'wallets' };
    const root = setup('/', true);

    expect(shownTiles(root.container)).toEqual(walletChoice);
  });
});
