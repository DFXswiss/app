import { fireEvent, render, screen } from '@testing-library/react';
import { ReactNode } from 'react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { WALLET_ROUTES, WALLET_TX_ROUTE } from '../components/home/wallet/passkey-wallet-routes';
import { FeatureFlags } from '../config/feature-flags';
import HomeScreen from '../screens/home.screen';

// /wallet and its subpages open the passkey wallet on every host, PRD included, without ?feature=Passkey.
// The entry points (home Wallet tile, menu entry, DFX Wallet tile of the wallet selection, passkey login tile)
// show to every visitor with the switch walletEntryPoints on, and only with the flag while it is off. This
// file runs the real home screen, the real feature tree,
// the real feature-flag hook, the real host check and the real navigation hook; the feature-flag hook
// and the host check read window.location, so each case sets that object, not only the router entry.

jest.mock('../App', () => ({
  Service: { BUY: 'buy', SELL: 'sell', SWAP: 'swap', CONNECT: 'connect' },
}));

jest.mock('react-i18next', () => ({
  Trans: ({ children }: { children?: ReactNode }) => <span>{children}</span>,
}));

const mockLoggedIn = { value: false };

jest.mock('@dfx.swiss/react', () => ({
  Blockchain: {},
  Utils: {},
  useSessionContext: () => ({ isLoggedIn: mockLoggedIn.value, isInitialized: true }),
  useAuthContext: () => ({ session: undefined }),
  useUserContext: () => ({ user: undefined, isUserLoading: false, hasAddress: false }),
}));

jest.mock('@dfx.swiss/react-components', () => ({
  SpinnerSize: { LG: 'lg' },
  StyledLoadingSpinner: () => <div>loading</div>,
}));

jest.mock('../components/home/connect-wrapper', () => ({
  ConnectWrapper: ({ wallet }: { wallet: string }) => <div data-testid="connect">{wallet}</div>,
}));

jest.mock('../components/home/wallet/custody-assets', () => ({
  CustodyAssets: [],
}));

jest.mock('../contexts/layout.context', () => ({
  useLayoutContext: () => ({ rootRef: { current: null } }),
}));

jest.mock('../hooks/layout-config.hook', () => ({
  useLayoutOptions: () => undefined,
}));

const mockHandling = {
  hasSession: false,
  canClose: false,
  service: undefined,
  isEmbedded: false,
  redirectPath: undefined,
  params: {},
  closeServices: () => undefined,
  setRedirectPath: () => undefined,
};

jest.mock('../contexts/app-handling.context', () => ({
  CloseType: { CANCEL: 'cancel' },
  useAppHandlingContext: () => mockHandling,
}));

jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({
    language: { symbol: 'EN' },
    translate: (_namespace: string, key: string) => key,
  }),
}));

jest.mock('../contexts/wallet.context', () => ({
  WalletType: { PASSKEY: 'Passkey', MAIL: 'Mail', ADDRESS: 'Address', META_MASK: 'MetaMask' },
  supportsBlockchain: () => true,
  useWalletContext: () => ({ isInitialized: true, activeWallet: undefined }),
}));

const mockParams = {
  mode: undefined,
  wallets: undefined,
  blockchain: undefined,
  assetOut: undefined,
  setParams: () => undefined,
};

jest.mock('../hooks/app-params.hook', () => ({
  useAppParams: () => mockParams,
}));

jest.mock('../hooks/resize-observer.hook', () => ({
  useResizeObserver: () => ({ current: null }),
}));

const PRD_HOST = 'app.dfx.swiss';
const STG_HOST = 'stg-app.dfx.swiss';
const originalLocation = window.location;

function setPage(hostname: string, search: string): void {
  Object.defineProperty(window, 'location', {
    writable: true,
    configurable: true,
    value: { ...originalLocation, hostname, host: hostname, search },
  });
}

function LocationProbe() {
  const { pathname, search } = useLocation();
  return <span data-testid="location">{`${pathname}${search}`}</span>;
}

function renderAt(hostname: string, path: string, search = '') {
  setPage(hostname, search);
  return render(
    <MemoryRouter initialEntries={[`${path}${search}`]}>
      <LocationProbe />
      <HomeScreen />
    </MemoryRouter>,
  );
}

const walletPaths = WALLET_ROUTES.map((route) => (route === WALLET_TX_ROUTE ? '/wallet/tx/abc' : route));

// Every case of the entry points sets the switch walletEntryPoints itself, whatever src/config/features/ holds.
const configuredEntryPoints = FeatureFlags.walletEntryPoints;
// The DFX Wallet tile of the wallet selection is checked on /login/wallet, so the switch loginWalletChoiceWithoutPasskey,
// which takes it out of the login's selection, is off in every case (home-screen.test.tsx tests both positions).
const configuredLoginWalletChoice = FeatureFlags.loginWalletChoiceWithoutPasskey;

beforeEach(() => {
  FeatureFlags.loginWalletChoiceWithoutPasskey = false;
});

afterAll(() => {
  FeatureFlags.walletEntryPoints = configuredEntryPoints;
  FeatureFlags.loginWalletChoiceWithoutPasskey = configuredLoginWalletChoice;
  Object.defineProperty(window, 'location', { writable: true, configurable: true, value: originalLocation });
});

describe.each([
  ['off', false],
  ['on', true],
])('the passkey wallet route without ?feature=Passkey, switch walletEntryPoints %s', (_position, on) => {
  beforeEach(() => {
    FeatureFlags.walletEntryPoints = on;
  });

  it('covers every wallet route, including the transaction page', () => {
    expect(walletPaths).toContain('/wallet');
    expect(walletPaths).toContain('/wallet/receive');
    expect(walletPaths).toContain('/wallet/send');
    expect(walletPaths).toContain('/wallet/tx/abc');
    expect(walletPaths).toHaveLength(WALLET_ROUTES.length);
  });

  it.each(walletPaths)('opens the passkey wallet on %s on the production host without a query', (path) => {
    renderAt(PRD_HOST, path);

    expect(screen.getByTestId('connect')).toHaveTextContent('Passkey');
    expect(screen.getByTestId('location')).toHaveTextContent(new RegExp(`^${path}$`));
  });

  it.each(['?lang=en', '?feature=Other'])('opens the passkey wallet on the production host with %s', (search) => {
    renderAt(PRD_HOST, '/wallet', search);

    expect(screen.getByTestId('connect')).toHaveTextContent('Passkey');
  });

  it('still opens the passkey wallet with the flag', () => {
    renderAt(PRD_HOST, '/wallet/send', '?feature=Passkey');

    expect(screen.getByTestId('connect')).toHaveTextContent('Passkey');
  });

  it('opens the passkey wallet on a test network host without a query', () => {
    renderAt(STG_HOST, '/wallet/receive');

    expect(screen.getByTestId('connect')).toHaveTextContent('Passkey');
  });
});

describe('the wallet entry points with the switch walletEntryPoints on', () => {
  beforeEach(() => {
    FeatureFlags.walletEntryPoints = true;
  });

  afterEach(() => {
    mockHandling.isEmbedded = false;
    mockLoggedIn.value = false;
  });

  it.each([
    ['signed out', false],
    ['signed in', true],
  ])('shows the home Wallet tile on PRD without the flag, %s, and it opens /wallet', (_label, loggedIn) => {
    mockLoggedIn.value = loggedIn;
    renderAt(PRD_HOST, '/', '?lang=en');
    expect(document.querySelectorAll('.grid img')).toHaveLength(4);

    fireEvent.click(screen.getByAltText('Wallet'));

    expect(screen.getByTestId('location')).toHaveTextContent(/^\/wallet\?lang=en$/);
    expect(screen.getByTestId('connect')).toHaveTextContent('Passkey');
  });

  it('shows the DFX Wallet tile first in the wallet selection on PRD without the flag, and it opens /wallet', () => {
    renderAt(PRD_HOST, '/login/wallet');

    const tile = screen.getByAltText('DFX Wallet');
    expect(document.querySelector('[data-dfx-tile]')).toBe(tile);
    fireEvent.click(tile);

    expect(screen.getByTestId('location')).toHaveTextContent(/^\/wallet$/);
    expect(screen.getByTestId('connect')).toHaveTextContent('Passkey');
  });

  it('shows the passkey login tile on /login on PRD without the flag, and it opens /wallet', () => {
    renderAt(PRD_HOST, '/login', '?lang=en');
    const tile = document.querySelector('img[src="/images/login-passkey.jpg"]');
    expect(tile).not.toBeNull();

    fireEvent.click(tile as Element);

    // A link like the other entries: the wallet opens on its own page, not as a sign-in in place on /login.
    expect(screen.getByTestId('location')).toHaveTextContent(/^\/wallet\?lang=en$/);
    expect(screen.getByTestId('connect')).toHaveTextContent('Passkey');
  });

  it('shows no entry point in a frame or the widget of another site', () => {
    mockHandling.isEmbedded = true;

    const home = renderAt(PRD_HOST, '/');
    expect(screen.queryByAltText('Wallet')).not.toBeInTheDocument();
    home.unmount();

    const selection = renderAt(PRD_HOST, '/login/wallet');
    expect(screen.queryByAltText('DFX Wallet')).not.toBeInTheDocument();
    selection.unmount();

    renderAt(PRD_HOST, '/login');
    expect(document.querySelector('img[src="/images/login-passkey.jpg"]')).toBeNull();
  });

  it('shows the entry points as without the switch when the runtime override switches it off', () => {
    window.__dfxWalletEntryPointsOff = true;
    try {
      renderAt(PRD_HOST, '/');
      expect(screen.queryByAltText('Wallet')).not.toBeInTheDocument();
    } finally {
      delete window.__dfxWalletEntryPointsOff;
    }
  });
});

describe('the wallet entry points keep the flag while the switch walletEntryPoints is off', () => {
  beforeEach(() => {
    FeatureFlags.walletEntryPoints = false;
  });

  it('hides the home Wallet tile, the DFX Wallet selection tile and the passkey login tile on PRD without it', () => {
    const home = renderAt(PRD_HOST, '/');
    expect(screen.queryByTestId('connect')).not.toBeInTheDocument();
    expect(screen.queryByAltText('Wallet')).not.toBeInTheDocument();
    expect(document.querySelectorAll('.grid img')).toHaveLength(3);
    home.unmount();

    const selection = renderAt(PRD_HOST, '/login/wallet', '?lang=en');
    expect(screen.queryByAltText('DFX Wallet')).not.toBeInTheDocument();
    expect(document.querySelector('img[src="/images/wallet.jpg"]')).toBeNull();
    selection.unmount();

    renderAt(PRD_HOST, '/login');
    expect(document.querySelector('img[src="/images/login-passkey.jpg"]')).toBeNull();
  });

  it('hides the home Wallet tile on a test network host without the flag', () => {
    renderAt(STG_HOST, '/');

    expect(screen.queryByAltText('Wallet')).not.toBeInTheDocument();
  });

  it('opens /wallet from the home Wallet tile with the flag and keeps the query', () => {
    renderAt(PRD_HOST, '/', '?feature=Passkey&lang=en');
    expect(screen.queryByTestId('connect')).not.toBeInTheDocument();

    fireEvent.click(screen.getByAltText('Wallet'));

    expect(screen.getByTestId('location')).toHaveTextContent(/^\/wallet\?feature=Passkey&lang=en$/);
    expect(screen.getByTestId('connect')).toHaveTextContent('Passkey');
  });

  it('opens /wallet from the DFX Wallet selection tile on PRD with the flag and keeps the query', () => {
    renderAt(PRD_HOST, '/login/wallet', '?feature=Passkey');

    fireEvent.click(screen.getByAltText('DFX Wallet'));

    expect(screen.getByTestId('location')).toHaveTextContent(/^\/wallet\?feature=Passkey$/);
    expect(screen.getByTestId('connect')).toHaveTextContent('Passkey');
  });

  it('opens /wallet from the DFX Wallet selection tile on a test network host without any query', () => {
    renderAt(STG_HOST, '/login/wallet');

    fireEvent.click(screen.getByAltText('DFX Wallet'));

    expect(screen.getByTestId('location')).toHaveTextContent(/^\/wallet$/);
    expect(screen.getByTestId('connect')).toHaveTextContent('Passkey');
  });
});
