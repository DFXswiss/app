import { useState } from 'react';
import type { JSX } from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { FeatureTree } from '../config/feature-tree';
import { WalletDesignProvider } from '../contexts/wallet-design.context';
import HomeScreen from '../screens/home.screen';
import { HOME_SCREEN_STATE } from '../util/home-screen-state';

const mockNavigate = jest.fn();
const mockGoBack = jest.fn();
const mockSetOptions = jest.fn();
const mockCloseServices = jest.fn();
const mockSetRedirectPath = jest.fn();
const mockEndEntryMode = jest.fn();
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
  service?: 'buy' | 'sell' | 'swap';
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
  assets?: string;
  blockchains?: string;
}

const mockState: {
  isLoggedIn: boolean;
  session?: { address?: string; blockchains?: string[] };
  user?: object;
  isUserLoading: boolean;
  hasAddress: boolean;
  hasSession: boolean;
  canClose: boolean;
  service?: string;
  isEmbedded: boolean;
  redirectPath?: string;
  entryMode?: string;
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
  entryMode: undefined,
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
  useSessionContext: () => ({ isLoggedIn: mockState.isLoggedIn }),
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

jest.mock('../components/home/wallet/connect-address', () => ({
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
    entryMode: mockState.entryMode,
    endEntryMode: mockEndEntryMode,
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
  mockState.session = undefined;
  mockState.user = undefined;
  mockState.isUserLoading = false;
  mockState.hasAddress = false;
  mockState.hasSession = false;
  mockState.canClose = false;
  mockState.service = undefined;
  mockState.isEmbedded = false;
  mockState.redirectPath = undefined;
  mockState.entryMode = undefined;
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
  mockEndEntryMode.mockReset();
  // Like the context: ends the entry mode of this page load.
  mockEndEntryMode.mockImplementation(() => {
    mockState.entryMode = undefined;
  });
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

    const passkeyChoice = screen.getByRole('button', { name: 'DFX Wallet' });
    expect(passkeyChoice).toHaveAttribute('data-dfx-tile', 'login-with-passkey');
    // The link tile keeps the picture it had as a wallet tile, and the wallet icon when the picture fails.
    const passkeyImage = image(root.container, '/images/login-passkey.jpg');
    if (passkeyImage == null) throw new Error('passkey image missing');
    fireEvent.error(passkeyImage);
    expect(image(root.container, '/images/login-passkey.jpg')).toBeNull();
    expect(passkeyChoice.querySelector('[data-testid="icon-wallet"]')).not.toBeNull();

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

    setup('/', true);

    expect(screen.queryByRole('button', { name: 'DFX Wallet' })).not.toBeInTheDocument();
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
    expect(image(root.container, 'login-passkey.jpg')).not.toBeNull();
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

// The partner pages whose wallet tiles sit on the page itself, taken from the real feature tree.
describe('HomeScreen page service', () => {
  const ONRAMPER_TEXT = 'Buy and sell crypto directly into your wallet!';
  const THORWALLET_TEXT = 'Buy and sell Crypto directly on your Thorwallet Account!';

  function realPage(id: string): TestPage {
    const found = FeatureTree.find((candidate) => candidate.id === id);
    if (found == null) throw new Error(`real page ${id} missing`);
    return found as unknown as TestPage;
  }

  function signedIn(blockchains: string[], withAddress = true) {
    mockState.isLoggedIn = true;
    mockState.user = { id: 1 };
    mockState.session = {
      address: withAddress ? '0x0000000000000000000000000000000000000001' : undefined,
      blockchains,
    };
  }

  beforeEach(() => {
    reset();
    mockState.pages.onramper = realPage('onramper');
    mockState.pages.thorwallet = realPage('thorwallet');
    // The customer came through the Onramper link: this page load brought the mode itself.
    mockState.entryMode = 'onramper';
  });

  it('rejects a page the real feature tree does not have', () => {
    expect(() => realPage('no-such-page')).toThrow('real page no-such-page missing');
  });

  it('continues a wallet sign-in on the Onramper page to /buy', () => {
    signedIn(['Bitcoin']);
    mockState.appParams = { mode: 'onramper', blockchain: 'Ethereum', assetOut: 'ETH' };
    const { container } = setup('/');

    expect(screen.getByText(ONRAMPER_TEXT)).toBeInTheDocument();
    expect(navigatedTo()).toEqual([]);

    signIn(container, 'metamaskrabby');

    // It replaces the partner page, so Back from /buy does not return to the wallet tiles.
    expect(mockNavigate.mock.calls).toEqual([['/buy', { replace: true }]]);
    expect(mockSetOptions).not.toHaveBeenCalled();
    expect(mockSetRedirectPath).not.toHaveBeenCalled();
  });

  it('navigates once when the sign-in on the Onramper page brings a session that fits the link', () => {
    signedIn(['Bitcoin']);
    mockState.appParams = { mode: 'onramper', blockchain: 'Ethereum' };
    const { container } = setup('/');

    clickImage(container, 'metamaskrabby');
    // The wallet has signed in: the session fits now, while the connect step is still open.
    signedIn(['Ethereum']);
    redraw();
    expect(mockNavigate).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'complete-login' }));
    redraw();

    expect(mockNavigate.mock.calls).toEqual([['/buy', { replace: true }]]);
  });

  it('leaves a completed sign-in to its own continuation while the user record still loads', () => {
    signedIn(['Bitcoin']);
    mockState.appParams = { mode: 'onramper', blockchain: 'Ethereum' };
    const { container } = setup('/');

    clickImage(container, 'metamaskrabby');
    signedIn(['Ethereum']);
    mockState.user = undefined;
    fireEvent.click(screen.getByRole('button', { name: 'complete-login' }));
    // The connect step closes before the user record has arrived: the page is not skipped on the side.
    fireEvent.click(screen.getByRole('button', { name: 'cancel-connect' }));
    expect(mockNavigate).not.toHaveBeenCalled();

    mockState.user = { id: 1 };
    redraw();

    expect(mockNavigate.mock.calls).toEqual([['/buy', { replace: true }]]);
  });

  it('sends a session of the requested blockchain from the Onramper page straight to /buy, once', () => {
    signedIn(['Ethereum']);
    mockState.appParams = { mode: 'onramper', blockchain: 'Ethereum' };
    setup('/');

    expect(mockNavigate.mock.calls).toEqual([['/buy', { replace: true }]]);
    // The wallet tiles are not shown on the way.
    expect(screen.queryByText(ONRAMPER_TEXT)).not.toBeInTheDocument();
    expect(screen.getByText('loading')).toBeInTheDocument();

    redraw();
    expect(mockNavigate).toHaveBeenCalledTimes(1);
  });

  it('skips only once per page load: the customer who returns to the page sees the wallet tiles', () => {
    signedIn(['Ethereum']);
    mockState.appParams = { mode: 'onramper', blockchain: 'Ethereum' };
    const first = setup('/');
    expect(mockEndEntryMode).not.toHaveBeenCalled();
    // The skip leaves the page for /buy; the entry mode ends with it.
    first.unmount();
    expect(mockEndEntryMode).toHaveBeenCalledTimes(1);

    // The way back of /buy (the arrow of the header replaces /buy with / when the tab holds no page before it).
    const { container } = setup('/');

    expect(mockNavigate.mock.calls).toEqual([['/buy', { replace: true }]]);
    expect(screen.getByText(ONRAMPER_TEXT)).toBeInTheDocument();
    expect(screen.queryByText('loading')).not.toBeInTheDocument();

    // A sign-in on the page still continues to /buy.
    signIn(container, 'metamaskrabby');
    expect(mockNavigate.mock.calls).toEqual([
      ['/buy', { replace: true }],
      ['/buy', { replace: true }],
    ]);
  });

  it('shows the wallet tiles when the customer returns to the page after a sign-in on it', () => {
    signedIn(['Bitcoin']);
    mockState.appParams = { mode: 'onramper', blockchain: 'Ethereum' };
    const first = setup('/');

    clickImage(first.container, 'metamaskrabby');
    // The wallet signed in with a session of the requested blockchain and continues to /buy.
    signedIn(['Ethereum']);
    fireEvent.click(screen.getByRole('button', { name: 'complete-login' }));
    redraw();
    expect(mockNavigate.mock.calls).toEqual([['/buy', { replace: true }]]);
    first.unmount();
    expect(mockEndEntryMode).toHaveBeenCalledTimes(1);

    // The way back of /buy: the session fits the link, but the page left once already.
    setup('/');

    expect(mockNavigate).toHaveBeenCalledTimes(1);
    expect(screen.getByText(ONRAMPER_TEXT)).toBeInTheDocument();
  });

  it('keeps the entry mode when the page is left without a skip or a sign-in', () => {
    signedIn(['Bitcoin']);
    mockState.appParams = { mode: 'onramper', blockchain: 'Ethereum' };
    const page = setup('/');
    expect(screen.getByText(ONRAMPER_TEXT)).toBeInTheDocument();

    page.unmount();

    expect(mockEndEntryMode).not.toHaveBeenCalled();
  });

  it('sends a session with an address straight to /buy when the link names no blockchain', () => {
    signedIn(['Ethereum']);
    mockState.appParams = { mode: 'onramper' };
    setup('/');

    expect(mockNavigate.mock.calls).toEqual([['/buy', { replace: true }]]);
  });

  it('shows the wallet tiles when the link limits the assets', () => {
    signedIn(['Ethereum']);
    mockState.appParams = { mode: 'onramper', assets: 'BTC' };
    const { container } = setup('/');

    expect(screen.getByText(ONRAMPER_TEXT)).toBeInTheDocument();
    expect(mockNavigate).not.toHaveBeenCalled();

    signIn(container, 'metamaskrabby');
    expect(mockNavigate.mock.calls).toEqual([['/buy', { replace: true }]]);
  });

  it('shows the wallet tiles when the link limits the blockchains', () => {
    signedIn(['Ethereum']);
    mockState.appParams = { mode: 'onramper', blockchains: 'Bitcoin' };
    const { container } = setup('/');

    expect(screen.getByText(ONRAMPER_TEXT)).toBeInTheDocument();
    expect(mockNavigate).not.toHaveBeenCalled();

    signIn(container, 'metamaskrabby');
    expect(mockNavigate.mock.calls).toEqual([['/buy', { replace: true }]]);
  });

  it('shows the wallet tiles when the link limits the assets, also with a requested blockchain of the session', () => {
    signedIn(['Ethereum']);
    mockState.appParams = { mode: 'onramper', blockchain: 'Ethereum', assets: 'BTC' };
    const { container } = setup('/');

    expect(screen.getByText(ONRAMPER_TEXT)).toBeInTheDocument();
    expect(mockNavigate).not.toHaveBeenCalled();

    signIn(container, 'metamaskrabby');
    expect(mockNavigate.mock.calls).toEqual([['/buy', { replace: true }]]);
  });

  it('shows the wallet tiles when the link names an asset to receive without its blockchain', () => {
    signedIn(['Ethereum']);
    mockState.appParams = { mode: 'onramper', assetOut: 'BTC' };
    const { container } = setup('/');

    expect(screen.getByText(ONRAMPER_TEXT)).toBeInTheDocument();
    expect(mockNavigate).not.toHaveBeenCalled();

    signIn(container, 'metamaskrabby');
    expect(mockNavigate.mock.calls).toEqual([['/buy', { replace: true }]]);
  });

  it('shows the Onramper page for a mode an earlier visit stored, and still continues a sign-in there to /buy', () => {
    signedIn(['Ethereum']);
    mockState.appParams = { mode: 'onramper', blockchain: 'Ethereum' };
    // A visit without parameters, or the reload of the cleaned address: the mode comes from the store.
    mockState.entryMode = undefined;
    const stored = setup('/');

    expect(screen.getByText(ONRAMPER_TEXT)).toBeInTheDocument();
    expect(mockNavigate).not.toHaveBeenCalled();

    signIn(stored.container, 'metamaskrabby');
    expect(mockNavigate.mock.calls).toEqual([['/buy', { replace: true }]]);
    stored.unmount();

    // This page load brought another mode in its address; the page shown is not the one it asked for.
    mockNavigate.mockReset();
    mockState.entryMode = 'thorwallet';
    setup('/');
    expect(screen.getByText(ONRAMPER_TEXT)).toBeInTheDocument();
    expect(mockNavigate).not.toHaveBeenCalled();
  });

  it('skips the Onramper page to its service, not to an older return path', () => {
    signedIn(['Ethereum']);
    mockState.appParams = { mode: 'onramper' };
    mockState.redirectPath = '/kyc?code=old';
    setup('/');

    expect(mockNavigate.mock.calls).toEqual([['/buy', { replace: true }]]);
  });

  it('keeps the Onramper page for an expired session, an uninitialized wallet and the connect service', () => {
    signedIn(['Ethereum']);
    mockState.isLoggedIn = false;
    mockState.appParams = { mode: 'onramper', blockchain: 'Ethereum' };
    const expired = setup('/');
    expect(screen.getByText(ONRAMPER_TEXT)).toBeInTheDocument();
    expect(mockNavigate).not.toHaveBeenCalled();
    expired.unmount();

    signedIn(['Ethereum']);
    mockState.isInitialized = false;
    const starting = setup('/');
    expect(screen.getByText('loading')).toBeInTheDocument();
    expect(mockNavigate).not.toHaveBeenCalled();
    starting.unmount();

    mockState.isInitialized = true;
    mockState.service = 'connect';
    setup('/');
    expect(screen.getByText(ONRAMPER_TEXT)).toBeInTheDocument();
    expect(mockNavigate).not.toHaveBeenCalled();
  });

  it('keeps the Onramper page for a session without an address or without the requested blockchain', () => {
    mockState.appParams = { mode: 'onramper' };
    const loggedOut = setup('/');
    expect(screen.getByText(ONRAMPER_TEXT)).toBeInTheDocument();
    expect(navigatedTo()).toEqual([]);
    loggedOut.unmount();

    signedIn([], false);
    const mailOnly = setup('/');
    expect(screen.getByText(ONRAMPER_TEXT)).toBeInTheDocument();
    expect(navigatedTo()).toEqual([]);
    mailOnly.unmount();

    signedIn(['Bitcoin']);
    mockState.appParams = { mode: 'onramper', blockchain: 'Ethereum' };
    setup('/');
    expect(screen.getByText(ONRAMPER_TEXT)).toBeInTheDocument();
    expect(navigatedTo()).toEqual([]);
  });

  it('starts the shared wallet selection on its own only with a requested blockchain, and then towards /account', () => {
    signedIn(['Ethereum']);
    mockState.appParams = { mode: 'wallets' };
    const noChain = setup('/');
    expect(navigatedTo()).toEqual([]);
    noChain.unmount();

    mockState.appParams = { mode: 'wallets', blockchain: 'Ethereum' };
    setup('/');
    expect(navigatedTo()).toEqual(['/account']);
  });

  it('returns to the screen that asked for the sign-in before the service of the page', () => {
    signedIn(['Bitcoin']);
    mockState.appParams = { mode: 'onramper', blockchain: 'Ethereum' };
    mockState.redirectPath = '/sell';
    const { container } = setup('/');

    signIn(container, 'metamaskrabby');

    expect(navigatedTo()).toEqual(['/sell']);
  });

  it('keeps the generic login page on /login with mode=onramper and returns to the guarded path', () => {
    for (const guarded of ['/buy', '/sell']) {
      signedIn(['Ethereum']);
      mockState.appParams = { mode: 'onramper', blockchain: 'Ethereum' };
      mockState.redirectPath = guarded;
      mockNavigate.mockReset();
      const view = setup('/login');

      expect(screen.getByText('Login desc')).toBeInTheDocument();
      expect(screen.queryByText(ONRAMPER_TEXT)).not.toBeInTheDocument();
      expect(navigatedTo()).toEqual([]);

      signIn(view.container, 'lw.jpg');

      expect(navigatedTo()).toEqual(['/', guarded]);
      view.unmount();
    }
  });

  it('shows the wallet tiles on Back to the / a sign-in on /login with mode=onramper pushed', () => {
    for (const guarded of ['/buy', '/sell']) {
      signedIn(['Ethereum']);
      mockState.appParams = { mode: 'onramper', blockchain: 'Ethereum' };
      mockState.entryMode = 'onramper';
      mockState.redirectPath = guarded;
      mockNavigate.mockReset();
      mockEndEntryMode.mockClear();
      const login = setup('/login');

      signIn(login.container, 'lw.jpg');
      expect(navigatedTo()).toEqual(['/', guarded]);
      login.unmount();
      expect(mockEndEntryMode).toHaveBeenCalledTimes(1);

      // Back from the guarded path returns to /, which shows the Onramper page as on develop and sends nowhere.
      mockNavigate.mockReset();
      mockState.redirectPath = undefined;
      const home = setup('/');

      expect(screen.getByText(ONRAMPER_TEXT)).toBeInTheDocument();
      expect(mockNavigate).not.toHaveBeenCalled();
      home.unmount();
    }
  });

  it('never skips a page on a login path, also when that page names a service', () => {
    signedIn(['Ethereum']);
    mockState.appParams = { mode: 'onramper', blockchain: 'Ethereum' };
    mockState.pages.login = { ...mockState.pages.login, service: 'buy' };
    setup('/login');

    expect(screen.getByText('Login desc')).toBeInTheDocument();
    expect(mockNavigate).not.toHaveBeenCalled();
  });

  it('keeps the wallet selection on /login/wallet and /connect with mode=onramper', () => {
    mockState.appParams = { mode: 'onramper' };

    const wallet = setup('/login/wallet');
    expect(screen.queryByText(ONRAMPER_TEXT)).not.toBeInTheDocument();
    expect(image(wallet.container, 'mm.jpg')).not.toBeNull();
    wallet.unmount();

    const connect = setup('/connect');
    expect(screen.queryByText(ONRAMPER_TEXT)).not.toBeInTheDocument();
    expect(image(connect.container, 'mm.jpg')).not.toBeNull();
  });

  it('leaves a partner page without a service as it was: no automatic start and /account after the sign-in', () => {
    signedIn(['Ethereum']);
    mockState.appParams = { mode: 'thorwallet', blockchain: 'Ethereum' };
    const withChain = setup('/');

    expect(screen.getByText(THORWALLET_TEXT)).toBeInTheDocument();
    expect(navigatedTo()).toEqual([]);

    signIn(withChain.container, 'metamaskrabby');
    expect(navigatedTo()).toEqual(['/account']);
    withChain.unmount();

    mockNavigate.mockReset();
    mockState.appParams = { mode: 'thorwallet' };
    setup('/');
    expect(screen.getByText(THORWALLET_TEXT)).toBeInTheDocument();
    expect(navigatedTo()).toEqual([]);
  });
});
