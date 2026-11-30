import { fireEvent, render, screen } from '@testing-library/react';
import { ReactNode } from 'react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { WALLET_ROUTES, WALLET_TX_ROUTE } from '../components/home/wallet/passkey-wallet-routes';
import HomeScreen from '../screens/home.screen';

// DFXswiss/intern#582: /wallet and its subpages open the passkey wallet on every host, PRD included,
// without ?feature=Passkey. Only the entry points (home Wallet tile, menu entry, DFX Wallet tile of the
// wallet selection) stay behind the flag. This file runs the real home screen, the real feature tree,
// the real feature-flag hook, the real host check and the real navigation hook; the feature-flag hook
// and the host check read window.location, so each case sets that object, not only the router entry.

jest.mock('../App', () => ({
  Service: { BUY: 'buy', SELL: 'sell', SWAP: 'swap', CONNECT: 'connect' },
}));

jest.mock('react-i18next', () => ({
  Trans: ({ children }: { children?: ReactNode }) => <span>{children}</span>,
}));

jest.mock('@dfx.swiss/react', () => ({
  Blockchain: {},
  Utils: {},
  useSessionContext: () => ({ isLoggedIn: false, isInitialized: true }),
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

jest.mock('../components/home/wallet/connect-address', () => ({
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
const STG_HOST = 'stg.app.dfx.swiss';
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

afterAll(() => {
  Object.defineProperty(window, 'location', { writable: true, configurable: true, value: originalLocation });
});

describe('the passkey wallet route without ?feature=Passkey', () => {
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

describe('the wallet entry points keep the flag', () => {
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
