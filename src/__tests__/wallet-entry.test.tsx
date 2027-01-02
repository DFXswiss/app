import { act, fireEvent, render, screen } from '@testing-library/react';
import { ReactNode } from 'react';
import { MemoryRouter, useNavigate } from 'react-router-dom';
import { CustodyAssets } from '../components/home/wallet/custody-assets';
import { WalletDesignProvider } from '../contexts/wallet-design.context';
import HomeScreen, { getMode, SpecialMode } from '../screens/home.screen';
import { setOpenPasskey, type OpenPasskey } from '../components/home/wallet/passkey-session';
import { WALLET_PATHS } from '../components/home/wallet/passkey-wallet-routes';
import { appOrigin } from '../util/app-origin';
import { FeatureFlags } from '../config/feature-flags';

const mockNavigate = jest.fn();
const mockGoBack = jest.fn();
const mockCloseServices = jest.fn();
const mockSetOptions = jest.fn();

let mockConnectMounts = 0;
let mockResizeCallback: ((element: { offsetHeight: number }) => void) | undefined;
let mockLayoutOptions: { title?: string; backButton?: boolean; onBack?: () => void } | undefined;

const mockSessionState = { isLoggedIn: false, isInitialized: true };
const mockAuthState: { session?: { account?: number; address?: string; blockchains: string[] } } = {
  session: undefined,
};
const mockUserState: { user?: { id: number }; isUserLoading: boolean; hasAddress: boolean } = {
  user: undefined,
  isUserLoading: false,
  hasAddress: false,
};
const mockHandlingState = {
  hasSession: false,
  canClose: false,
  service: undefined as string | undefined,
  isEmbedded: false,
  redirectPath: undefined as string | undefined,
};
const mockWalletState = { isInitialized: true, activeWallet: undefined as string | undefined };
const mockParamsState = {
  mode: undefined as string | undefined,
  wallets: undefined as string | undefined,
  blockchain: undefined as string | undefined,
  assetOut: undefined as string | undefined,
  invite: undefined as string | undefined,
};
let mockSupports = true;
let mockMissingPage = false;
let mockHomePage: {
  id: string;
  header?: string;
  description?: string;
  dfxStyle?: boolean;
  bottomImage?: string;
  tiles: Array<Record<string, unknown>>;
} = {
  id: 'home',
  description: 'Home',
  tiles: [{ id: 'buy', img: '/buy.jpg', next: { page: 'buy' } }],
};
const mockPages: Record<string, typeof mockHomePage> = {};

jest.mock('../App', () => ({
  Service: { BUY: 'buy', SELL: 'sell', SWAP: 'swap', CONNECT: 'connect' },
}));

jest.mock('react-i18next', () => ({
  Trans: ({ children }: { children?: ReactNode }) => <span>{children}</span>,
}));

jest.mock('@dfx.swiss/react', () => ({
  Blockchain: { ETHEREUM: 'Ethereum' },
  useSessionContext: () => mockSessionState,
  useAuthContext: () => mockAuthState,
  useUserContext: () => mockUserState,
}));

jest.mock('@dfx.swiss/react-components', () => ({
  SpinnerSize: { LG: 'lg' },
  StyledLoadingSpinner: () => <div>loading</div>,
  StyledVerticalStack: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
}));

jest.mock('../components/home/connect-wrapper', () => ({
  ConnectWrapper: ({
    wallet,
    blockchain,
    isConnect,
    onLogin,
    onCancel,
    onSwitch,
  }: {
    wallet: string;
    blockchain?: string;
    isConnect?: boolean;
    onLogin: () => void;
    onCancel: () => void;
    onSwitch: (type: string) => void;
  }) => {
    // Numbers each mount, so a test can tell a kept screen from a remounted one.
    const [mount] = jest.requireActual<typeof import('react')>('react').useState(() => ++mockConnectMounts);
    return (
      <div data-testid="connect" data-mount={mount}>
        <span>{wallet}</span>
        <span>{blockchain ?? ''}</span>
        <span>{String(isConnect)}</span>
        <button onClick={onLogin}>finish-login</button>
        <button onClick={onCancel}>cancel-connect</button>
        <button onClick={() => onSwitch('Mail')}>switch-wallet</button>
        <button onClick={() => onSwitch('Address')}>switch-address</button>
        <button
          onClick={() =>
            jest
              .requireActual<typeof import('../components/home/wallet/passkey-session')>(
                '../components/home/wallet/passkey-session',
              )
              .setOpenPasskey(undefined)
          }
        >
          Use another passkey
        </button>
      </div>
    );
  },
}));

jest.mock('../components/home/wallet/custody-assets', () => ({
  CustodyAssets: [],
}));

jest.mock('../contexts/layout.context', () => ({
  useLayoutContext: () => ({ rootRef: { current: null } }),
}));

jest.mock('../hooks/layout-config.hook', () => ({
  useLayoutOptions: (options: { title?: string; backButton?: boolean; onBack?: () => void }) => {
    mockLayoutOptions = options;
  },
}));

jest.mock('../contexts/app-handling.context', () => ({
  CloseType: { CANCEL: 'cancel' },
  useAppHandlingContext: () => ({ ...mockHandlingState, closeServices: mockCloseServices }),
}));

jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({
    translate: (_namespace: string, key: string) => key,
  }),
}));

jest.mock('../contexts/wallet.context', () => ({
  WalletType: { PASSKEY: 'Passkey', MAIL: 'Mail', ADDRESS: 'Address', META_MASK: 'MetaMask' },
  supportsBlockchain: () => mockSupports,
  useWalletContext: () => mockWalletState,
}));

jest.mock('../hooks/app-params.hook', () => ({
  useAppParams: () => mockParamsState,
}));

jest.mock('../hooks/feature-tree.hook', () => ({
  isWallet: (tile: { wallet?: unknown }) => tile?.wallet != null,
  useFeatureTree: () => ({
    getPage: (id?: string) => {
      if (mockMissingPage) return undefined;
      if (id && mockPages[id]) return mockPages[id];
      return mockHomePage;
    },
    getWallet: (tile: { wallet: unknown }) => tile.wallet,
    setOptions: mockSetOptions,
  }),
}));

jest.mock('../hooks/navigation.hook', () => ({
  useNavigation: () => ({ navigate: mockNavigate, goBack: mockGoBack }),
}));

jest.mock('../hooks/resize-observer.hook', () => ({
  useResizeObserver: (callback: (element: { offsetHeight: number }) => void) => {
    mockResizeCallback = callback;
    return { current: null };
  },
}));

function resetWorld(): void {
  setOpenPasskey(undefined);
  mockSessionState.isLoggedIn = false;
  mockSessionState.isInitialized = true;
  mockAuthState.session = undefined;
  mockUserState.user = undefined;
  mockUserState.isUserLoading = false;
  mockUserState.hasAddress = false;
  mockHandlingState.hasSession = false;
  mockHandlingState.canClose = false;
  mockHandlingState.service = undefined;
  mockHandlingState.isEmbedded = false;
  mockHandlingState.redirectPath = undefined;
  mockWalletState.isInitialized = true;
  mockWalletState.activeWallet = undefined;
  mockParamsState.mode = undefined;
  mockParamsState.wallets = undefined;
  mockParamsState.invite = undefined;
  mockParamsState.blockchain = undefined;
  mockParamsState.assetOut = undefined;
  mockSupports = true;
  mockMissingPage = false;
  CustodyAssets.splice(0, CustodyAssets.length);
  mockHomePage = {
    id: 'home',
    description: 'Home',
    tiles: [{ id: 'buy', img: '/buy.jpg', next: { page: 'buy' } }],
  };
  for (const key of Object.keys(mockPages)) delete mockPages[key];
  mockNavigate.mockClear();
  mockGoBack.mockClear();
  mockCloseServices.mockClear();
  mockSetOptions.mockClear();
  mockResizeCallback = undefined;
  mockLayoutOptions = undefined;
}

function Harness({ path }: { path: string }) {
  return (
    <MemoryRouter initialEntries={[path]}>
      <HomeScreen />
    </MemoryRouter>
  );
}

function renderAt(path: string) {
  return render(<Harness path={path} />);
}

// Moves the real memory router, the way a link, the browser history or the desk itself does.
function RouterLinks({ paths }: { paths: string[] }) {
  const navigate = useNavigate();
  return (
    <>
      {paths.map((path) => (
        <button key={path} onClick={() => navigate(path)}>{`go ${path}`}</button>
      ))}
    </>
  );
}

function renderStandaloneAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <WalletDesignProvider enabled>
        <HomeScreen />
      </WalletDesignProvider>
    </MemoryRouter>,
  );
}

function renderWithLinks(path: string, paths: string[]) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <RouterLinks paths={paths} />
      <HomeScreen />
    </MemoryRouter>,
  );
}

describe('/wallet passkey entry', () => {
  beforeEach(() => {
    resetWorld();
  });

  it('opens the passkey screen when the session is ready and logged out', () => {
    renderAt('/wallet');

    expect(screen.getByTestId('connect')).toHaveTextContent('Passkey');
  });

  it('opens the passkey screen on every wallet subpage, so a reload unlocks and stays on that page', () => {
    for (const path of ['/wallet/receive', '/wallet/receive/address', '/wallet/buy', '/wallet/send/address']) {
      const view = renderAt(path);
      expect(screen.getByTestId('connect')).toHaveTextContent('Passkey');
      view.unmount();
    }
  });

  it('keeps one passkey screen across the wallet pages and remounts it when leaving them', () => {
    setOpenPasskey({ token: 'token', credentialId: 'credential', bitcoinNetwork: 'regtest' });
    renderWithLinks('/wallet', ['/wallet/send', '/wallet', '/login']);
    const mount = screen.getByTestId('connect').getAttribute('data-mount');

    fireEvent.click(screen.getByText('go /wallet/send'));
    expect(screen.getByTestId('connect')).toHaveAttribute('data-mount', mount);
    fireEvent.click(screen.getByText('go /wallet'));
    expect(screen.getByTestId('connect')).toHaveAttribute('data-mount', mount);
    expect(mockLayoutOptions).toMatchObject({ noHeader: true });

    fireEvent.click(screen.getByText('go /login'));
    expect(screen.queryByTestId('connect')).not.toBeInTheDocument();
  });

  // /wallet/new (switch walletNewEntry): each arrival starts the wallet screen fresh on its welcome step, while leaving
  // it for /wallet (the existing-customer login, or the wallet just created there) keeps the same screen and its wallet.
  describe('the new-wallet entry /wallet/new', () => {
    const configured = FeatureFlags.walletNewEntry;

    afterEach(() => {
      FeatureFlags.walletNewEntry = configured;
    });

    it('is the wallet entry, with or without an invitation', () => {
      FeatureFlags.walletNewEntry = true;
      expect(getMode('/wallet/new')).toBe(SpecialMode.WALLET);
      expect(getMode('/wallet/new/')).toBe(SpecialMode.WALLET);
      for (const invite of [undefined, 'Synthetic Referrer 01']) {
        mockParamsState.invite = invite;
        const view = renderAt('/wallet/new');
        expect(screen.getByTestId('connect')).toHaveTextContent('Passkey');
        expect(document.querySelector('img[src="/buy.jpg"]')).toBeNull();
        view.unmount();
      }
    });

    it('starts the screen fresh on each arrival and keeps it when leaving for /wallet', () => {
      FeatureFlags.walletNewEntry = true;
      renderWithLinks('/wallet', ['/wallet/new', '/wallet', '/wallet/send']);
      const first = screen.getByTestId('connect').getAttribute('data-mount');

      fireEvent.click(screen.getByText('go /wallet/new'));
      const arrival = screen.getByTestId('connect').getAttribute('data-mount');
      expect(arrival).not.toBe(first);

      // a wallet created or opened on /wallet/new stays: no remount on the way to /wallet and its pages
      act(() => setOpenPasskey({ token: 'token', credentialId: 'credential', bitcoinNetwork: 'regtest' }));
      fireEvent.click(screen.getByText('go /wallet'));
      expect(screen.getByTestId('connect')).toHaveAttribute('data-mount', arrival);
      fireEvent.click(screen.getByText('go /wallet/send'));
      expect(screen.getByTestId('connect')).toHaveAttribute('data-mount', arrival);

      // the next arrival is a fresh start again
      fireEvent.click(screen.getByText('go /wallet/new'));
      expect(screen.getByTestId('connect').getAttribute('data-mount')).not.toBe(arrival);
    });

    it('restarts on Cancel at /wallet/new as on every wallet page', () => {
      FeatureFlags.walletNewEntry = true;
      renderAt('/wallet/new');
      const mount = screen.getByTestId('connect').getAttribute('data-mount');
      fireEvent.click(screen.getByText('cancel-connect'));
      expect(screen.getByTestId('connect').getAttribute('data-mount')).not.toBe(mount);
      expect(document.querySelector('img[src="/buy.jpg"]')).toBeNull();
    });

    it('starts no fresh screen on /wallet/new while the switch is off', () => {
      FeatureFlags.walletNewEntry = false;
      renderWithLinks('/wallet', ['/wallet/new']);
      const mount = screen.getByTestId('connect').getAttribute('data-mount');
      fireEvent.click(screen.getByText('go /wallet/new'));
      expect(screen.getByTestId('connect')).toHaveAttribute('data-mount', mount);
    });
  });

  // The wallet is a product of its own: Cancel starts it over, it never shows the main app's home grid.
  it('restarts the wallet at its start on cancel, on every wallet page', () => {
    mockSessionState.isLoggedIn = true;
    setOpenPasskey({ token: 'token', credentialId: 'credential', bitcoinNetwork: 'regtest' });
    renderWithLinks('/wallet/send', ['/wallet']);
    const mount = screen.getByTestId('connect').getAttribute('data-mount');
    fireEvent.click(screen.getByText('cancel-connect'));
    expect(screen.getByTestId('connect')).toHaveTextContent('Passkey');
    expect(screen.getByTestId('connect').getAttribute('data-mount')).not.toBe(mount);
    expect(document.querySelector('img[src="/buy.jpg"]')).toBeNull();

    fireEvent.click(screen.getByText('go /wallet'));
    expect(screen.getByTestId('connect')).toHaveTextContent('Passkey');
    fireEvent.click(screen.getByText('cancel-connect'));
    expect(screen.getByTestId('connect')).toHaveTextContent('Passkey');
    expect(document.querySelector('img[src="/buy.jpg"]')).toBeNull();
  });

  it('restarts the wallet on back, on a wallet page', () => {
    renderAt('/wallet');
    const mount = screen.getByTestId('connect').getAttribute('data-mount');
    act(() => mockLayoutOptions?.onBack?.());
    expect(screen.getByTestId('connect')).toHaveTextContent('Passkey');
    expect(screen.getByTestId('connect').getAttribute('data-mount')).not.toBe(mount);
    expect(document.querySelector('img[src="/buy.jpg"]')).toBeNull();
  });

  it('keeps the passkey screen when the session signs in', () => {
    const view = renderAt('/wallet');

    expect(screen.getByTestId('connect')).toHaveTextContent('Passkey');

    mockSessionState.isLoggedIn = true;
    view.rerender(<Harness path="/wallet" />);

    expect(screen.getByTestId('connect')).toHaveTextContent('Passkey');
    expect(document.querySelector('img[src="/buy.jpg"]')).toBeNull();
  });

  it('keeps an open passkey visible with a DFX session', () => {
    mockSessionState.isLoggedIn = true;
    setOpenPasskey({ token: 'token', credentialId: 'credential', bitcoinNetwork: 'regtest' });
    const view = renderAt('/wallet');
    expect(screen.getByTestId('connect')).toHaveTextContent('Passkey');
    expect(mockLayoutOptions).toMatchObject({ noHeader: true });
    view.unmount();
    setOpenPasskey(undefined);
  });

  it('keeps the wallet after cancel for every passkey identity and session', () => {
    mockSessionState.isLoggedIn = true;
    const session: OpenPasskey = { token: 'first-token', credentialId: 'first-credential', bitcoinNetwork: 'regtest' };
    const other: OpenPasskey = { token: 'second-token', credentialId: 'second-credential', bitcoinNetwork: 'regtest' };
    setOpenPasskey(session);
    const view = renderAt('/wallet');
    fireEvent.click(screen.getByText('cancel-connect'));
    mockUserState.hasAddress = true;
    view.rerender(<Harness path="/wallet" />);
    expect(screen.getByTestId('connect')).toHaveTextContent('Passkey');
    act(() => setOpenPasskey({ ...session, receiveIndex: 1 }));
    expect(screen.getByTestId('connect')).toHaveTextContent('Passkey');
    act(() => setOpenPasskey(other));
    fireEvent.click(screen.getByText('cancel-connect'));
    act(() => setOpenPasskey(undefined));
    expect(screen.getByTestId('connect')).toHaveTextContent('Passkey');
    expect(document.querySelector('img[src="/buy.jpg"]')).toBeNull();
  });

  it('keeps the passkey form open when an already signed-in user chooses another passkey', () => {
    mockSessionState.isLoggedIn = true;
    setOpenPasskey({ token: 'token', credentialId: 'credential', bitcoinNetwork: 'regtest' });
    renderAt('/wallet');
    expect(screen.getByTestId('connect')).toHaveTextContent('Passkey');
    fireEvent.click(screen.getByRole('button', { name: 'Use another passkey' }));
    expect(screen.getByTestId('connect')).toHaveTextContent('Passkey');
  });

  it('treats a transaction URL as the wallet entry and nothing else', () => {
    expect(getMode('/wallet/tx/abc')).toBe(SpecialMode.WALLET);
    expect(getMode('/wallet/tx/abc/')).toBe(SpecialMode.WALLET);
    expect(getMode('/wallet/tx/')).toBeUndefined();
    expect(getMode('/wallet/tx/abc/more')).toBeUndefined();
    expect(getMode('/wallet/tx')).toBeUndefined();
    expect(getMode('/wallet')).toBe(SpecialMode.WALLET);
  });

  it('treats the page of an asset as the wallet entry and nothing else', () => {
    expect(getMode('/wallet/asset/BTC')).toBe(SpecialMode.WALLET);
    expect(getMode('/wallet/asset/test:BTC')).toBe(SpecialMode.WALLET);
    expect(getMode('/wallet/asset/BTC/more')).toBeUndefined();
    expect(getMode('/wallet/asset')).toBeUndefined();
  });

  // The router matches /Wallet as /wallet; the wallet does too, so no letter case shows the main app's grid.
  it('treats a wallet route in any letter case as the wallet entry, keeping the case of a txid', () => {
    expect(getMode('/Wallet')).toBe(SpecialMode.WALLET);
    expect(getMode('/WALLET/receive')).toBe(SpecialMode.WALLET);
    expect(getMode('/Wallet/Tx/AbC')).toBe(SpecialMode.WALLET);
    expect(getMode('/Wallet/xyz')).toBeUndefined();
    for (const path of ['/Wallet', '/WALLET/receive']) {
      const view = renderAt(path);
      expect(screen.getByTestId('connect')).toHaveTextContent('Passkey');
      expect(document.querySelector('img[src="/buy.jpg"]')).toBeNull();
      view.unmount();
    }
  });

  it('treats exactly the known wallet routes as the wallet entry', () => {
    for (const path of Object.values(WALLET_PATHS)) {
      expect(getMode(path)).toBe(SpecialMode.WALLET);
      expect(getMode(`${path}/`)).toBe(SpecialMode.WALLET);
    }
    expect(getMode('/wallet/xyz')).toBeUndefined();
    expect(getMode('/wallet/send/xyz')).toBeUndefined();
    expect(getMode('/walletconnect')).toBeUndefined();
    expect(getMode('/login/wallet')).toBe(SpecialMode.LOGIN_WALLET);
    expect(getMode('/login/passkey')).toBe(SpecialMode.LOGIN_PASSKEY);
    expect(getMode('/Login/Passkey/')).toBe(SpecialMode.LOGIN_PASSKEY);
  });

  it('opens the unlock form on a transaction URL, also with a DFX session and after a sign-in', () => {
    const view = renderAt('/wallet/tx/abc');
    expect(screen.getByTestId('connect')).toHaveTextContent('Passkey');
    // A DFX sign-in on the way does not close the form; only the passkey opens the transaction.
    mockSessionState.isLoggedIn = true;
    view.rerender(<Harness path="/wallet/tx/abc" />);
    expect(screen.getByTestId('connect')).toHaveTextContent('Passkey');
    view.unmount();

    // A signed-in user opening a transaction URL is asked for the passkey too.
    renderAt('/wallet/tx/def');
    expect(screen.getByTestId('connect')).toHaveTextContent('Passkey');
    expect(mockLayoutOptions).toMatchObject({ noHeader: false });
  });

  it('opens the unlock form for the DFX session of the passkey wallet when no passkey is open', () => {
    // After the buy or sell hand-off and a reload: the DFX session survives, the key ring does not.
    mockSessionState.isLoggedIn = true;
    mockWalletState.activeWallet = 'Passkey';
    for (const path of ['/wallet', '/wallet/receive', '/wallet/send']) {
      const view = renderAt(path);
      expect(screen.getByTestId('connect')).toHaveTextContent('Passkey');
      expect(document.querySelector('img[src="/buy.jpg"]')).toBeNull();
      view.unmount();
    }
  });

  it('opens the unlock form for the DFX session of another wallet that existed when the page opened', () => {
    // A user signed in with mail who opens the Wallet entry gets the wallet, not the same home grid again.
    mockSessionState.isLoggedIn = true;
    mockWalletState.activeWallet = 'Mail';
    renderAt('/wallet');
    expect(screen.getByTestId('connect')).toHaveTextContent('Passkey');
    expect(document.querySelector('img[src="/buy.jpg"]')).toBeNull();
  });

  it('keeps the form after a sign-in of the passkey wallet or of another wallet here', () => {
    for (const activeWallet of ['Passkey', 'Mail']) {
      mockSessionState.isLoggedIn = false;
      mockUserState.hasAddress = false;
      mockWalletState.activeWallet = activeWallet;
      const view = renderAt('/wallet');
      mockSessionState.isLoggedIn = true;
      view.rerender(<Harness path="/wallet" />);
      expect(screen.getByTestId('connect')).toHaveTextContent('Passkey');
      // A later update of the same page keeps the wallet as well.
      mockUserState.hasAddress = true;
      view.rerender(<Harness path="/wallet" />);
      expect(screen.getByTestId('connect')).toHaveTextContent('Passkey');
      expect(document.querySelector('img[src="/buy.jpg"]')).toBeNull();
      view.unmount();
    }
  });

  it('keeps the passkey wallet on the next wallet page after a sign-in here', () => {
    renderWithLinks('/wallet', ['/wallet/receive']);
    mockSessionState.isLoggedIn = true;
    mockWalletState.activeWallet = 'Mail';
    fireEvent.click(screen.getByText('go /wallet/receive'));
    expect(screen.getByTestId('connect')).toHaveTextContent('Passkey');
  });

  describe('embedded in another site (a frame or the widget)', () => {
    function expectFrameNote(): void {
      const link = screen.getByRole('link', { name: 'Open in its own tab' });
      expect(link).toHaveAttribute('href', `${appOrigin()}/wallet`);
      expect(link).toHaveAttribute('target', '_blank');
      expect(link).toHaveAttribute('rel', 'noopener');
      expect(
        screen.getByText(
          'The wallet does not open inside another page. Open it in its own tab to log in with your passkey.',
        ),
      ).toBeInTheDocument();
    }

    beforeEach(() => {
      mockHandlingState.isEmbedded = true;
    });

    it('opens no passkey form on a wallet page and shows only the link to its own tab', () => {
      for (const path of ['/wallet', '/wallet/send', '/wallet/tx/abc']) {
        const view = renderAt(path);
        expect(screen.queryByTestId('connect')).not.toBeInTheDocument();
        expectFrameNote();
        expect(document.querySelector('img[src="/buy.jpg"]')).toBeNull();
        view.unmount();
      }
    });

    // the tab does not see the frame's storage: the link carries the invitation the frame came with
    it('carries the invitation of a framed wallet page into the link to its own tab', () => {
      mockParamsState.invite = 'Partner & Co';
      renderAt('/wallet');

      expect(screen.getByRole('link', { name: 'Open in its own tab' })).toHaveAttribute(
        'href',
        `${appOrigin()}/wallet?invite=Partner%20%26%20Co`,
      );
    });

    it('opens no passkey form for an open passkey or the DFX session of the passkey wallet', () => {
      mockSessionState.isLoggedIn = true;
      mockWalletState.activeWallet = 'Passkey';
      setOpenPasskey({ token: 'token', credentialId: 'credential', bitcoinNetwork: 'regtest' });
      renderAt('/wallet');
      expect(screen.queryByTestId('connect')).not.toBeInTheDocument();
      expectFrameNote();
      expect(mockLayoutOptions).toMatchObject({ noHeader: false });
    });

    it('hides the passkey tiles and keeps the others', () => {
      mockHomePage = {
        id: 'home',
        description: 'Home',
        tiles: [
          { id: 'buy', img: '/buy.jpg', next: { page: 'buy' } },
          { id: 'wallet', img: '/images/wallet.jpg', feature: 'passkey', link: '/wallet' },
          {
            id: 'login-with-passkey',
            img: '/images/login-passkey.jpg',
            feature: 'passkey',
            link: '/wallet',
            walletType: 'Passkey',
          },
        ],
      };
      renderAt('/');
      expect(document.querySelector('img[src="/buy.jpg"]')).not.toBeNull();
      expect(document.querySelector('img[src="/images/wallet.jpg"]')).toBeNull();
      expect(document.querySelector('img[src="/images/login-passkey.jpg"]')).toBeNull();
      expect(screen.queryByRole('link', { name: 'Open in its own tab' })).not.toBeInTheDocument();
    });

    it('shows the passkey tiles in the standalone app', () => {
      mockHandlingState.isEmbedded = false;
      mockHomePage = {
        id: 'home',
        description: 'Home',
        tiles: [{ id: 'wallet', img: '/images/wallet.jpg', feature: 'passkey', link: '/wallet' }],
      };
      renderAt('/');
      expect(document.querySelector('img[src="/images/wallet.jpg"]')).not.toBeNull();
    });
  });

  it('opens the unlock form when the session is already logged in', () => {
    mockSessionState.isLoggedIn = true;

    renderAt('/wallet');

    expect(screen.getByTestId('connect')).toHaveTextContent('Passkey');
  });

  it('waits for the session before choosing the passkey screen', () => {
    mockSessionState.isInitialized = false;

    renderAt('/wallet');

    expect(screen.getByText('loading')).toBeInTheDocument();
    expect(screen.queryByTestId('connect')).not.toBeInTheDocument();
  });

  it('ignores a switch to another sign-in on a wallet page, and switches the wallet type elsewhere', () => {
    const wallet = renderAt('/wallet');
    fireEvent.click(screen.getByText('switch-wallet'));
    expect(screen.getByTestId('connect')).toHaveTextContent('Passkey');
    expect(screen.queryByText('Mail')).not.toBeInTheDocument();
    wallet.unmount();

    renderAt('/login/mail');
    fireEvent.click(screen.getByText('switch-address'));
    expect(screen.getByTestId('connect')).toHaveTextContent('Address');
  });

  it('stays on the wallet in the standalone app after cancelling, never the home grid', () => {
    const { container } = renderStandaloneAt('/wallet');
    expect(screen.getByRole('heading', { name: 'Connect your wallet' })).toBeInTheDocument();

    fireEvent.click(screen.getByText('cancel-connect'));

    expect(screen.getByTestId('connect')).toHaveTextContent('Passkey');
    expect(screen.getByRole('heading', { name: 'Connect your wallet' })).toBeInTheDocument();
    expect(screen.queryByText('Home')).not.toBeInTheDocument();
    expect(container.querySelector('img[src="/buy.jpg"]')).toBeNull();
  });

  it('shows an open passkey wallet without the sign-in surface on /wallet and its pages', () => {
    setOpenPasskey({ token: 'token', credentialId: 'credential', bitcoinNetwork: 'regtest' });
    const wallet = renderStandaloneAt('/wallet');
    expect(screen.getByTestId('connect')).toHaveTextContent('Passkey');
    expect(screen.queryByRole('heading', { name: 'Connect your wallet' })).not.toBeInTheDocument();
    expect(document.querySelector('.dfx-wallet-auth')).toBeNull();
    wallet.unmount();

    const send = renderStandaloneAt('/wallet/send');
    expect(screen.getByTestId('connect')).toHaveTextContent('Passkey');
    expect(document.querySelector('.dfx-wallet-auth')).toBeNull();
    send.unmount();

    setOpenPasskey(undefined);
    renderStandaloneAt('/wallet');
    expect(screen.getByRole('heading', { name: 'Connect your wallet' })).toBeInTheDocument();
    expect(document.querySelector('.dfx-wallet-auth')).not.toBeNull();
    const mount = screen.getByTestId('connect').getAttribute('data-mount');

    // Opening and closing the wallet drops and restores the frame without remounting the connect screen.
    act(() => setOpenPasskey({ token: 'token', credentialId: 'credential', bitcoinNetwork: 'regtest' }));
    expect(document.querySelector('.dfx-wallet-auth')).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Connect your wallet' })).not.toBeInTheDocument();
    expect(screen.getByTestId('connect')).toHaveAttribute('data-mount', mount);
    act(() => setOpenPasskey(undefined));
    expect(document.querySelector('.dfx-wallet-auth')).not.toBeNull();
    expect(screen.getByTestId('connect')).toHaveAttribute('data-mount', mount);
  });

  it('opens mail login, address connect, and the plain home grid', () => {
    const mail = renderAt('/login/mail');
    expect(screen.getByTestId('connect')).toHaveTextContent('Mail');
    mail.unmount();

    mockSessionState.isLoggedIn = true;
    mockUserState.hasAddress = true;
    const connect = renderAt('/connect');
    expect(screen.getByTestId('connect')).toHaveTextContent('Address');
    expect(screen.getByTestId('connect')).toHaveTextContent('true');
    connect.unmount();

    mockAuthState.session = { address: 'bc1q', blockchains: [] };
    mockUserState.hasAddress = false;
    mockParamsState.assetOut = 'BTC';
    const skipped = renderAt('/connect');
    expect(screen.queryByTestId('connect')).not.toBeInTheDocument();
    skipped.unmount();

    mockSessionState.isLoggedIn = false;
    const home = renderAt('/');
    expect(screen.getByText('Home')).toBeInTheDocument();
    home.unmount();

    const wallets = renderAt('/login/wallet');
    expect(screen.getByText('Home')).toBeInTheDocument();
    wallets.unmount();

    const login = renderAt('/login');
    expect(screen.getByText('Home')).toBeInTheDocument();
    login.unmount();
  });

  it('leaves connect closed when there is no address and no custody asset', () => {
    mockSessionState.isLoggedIn = true;

    const view = renderAt('/connect');

    expect(screen.queryByTestId('connect')).not.toBeInTheDocument();
    act(() => {
      mockLayoutOptions?.onBack?.();
    });
    expect(mockGoBack).toHaveBeenCalled();
    view.unmount();
  });

  it('does nothing on back when an address form is open outside connect', () => {
    renderAt('/login/mail');
    fireEvent.click(screen.getByText('switch-address'));

    act(() => {
      mockLayoutOptions?.onBack?.();
    });

    expect(screen.getByTestId('connect')).toHaveTextContent('Address');
  });

  it('opens the address form for a custody asset when the account has no address yet', () => {
    mockSessionState.isLoggedIn = true;
    CustodyAssets.push('ZCHF');
    mockParamsState.assetOut = 'ZCHF';

    renderAt('/connect');

    expect(screen.getByTestId('connect')).toHaveTextContent('Address');
  });

  it('clears an address form once the session logs out', () => {
    mockSessionState.isLoggedIn = true;
    mockUserState.hasAddress = true;
    const view = renderAt('/connect');
    expect(screen.getByTestId('connect')).toHaveTextContent('Address');

    mockSessionState.isLoggedIn = false;
    view.rerender(<Harness path="/connect" />);

    expect(screen.queryByTestId('connect')).not.toBeInTheDocument();
  });

  it('shows the spinner until the wallet, the user, and the page are ready', () => {
    mockWalletState.isInitialized = false;
    const wallet = renderAt('/');
    expect(screen.getByText('loading')).toBeInTheDocument();
    wallet.unmount();

    mockWalletState.isInitialized = true;
    mockUserState.isUserLoading = true;
    const user = renderAt('/');
    expect(screen.getByText('loading')).toBeInTheDocument();
    user.unmount();

    mockUserState.isUserLoading = false;
    mockMissingPage = true;
    const missing = renderAt('/');
    expect(screen.getByText('loading')).toBeInTheDocument();
    missing.unmount();
  });

  it('renders the DFX title, the fallback header, and the bottom image', () => {
    mockHomePage = {
      id: 'home',
      dfxStyle: true,
      tiles: [{ id: 'buy', img: '/buy.jpg' }],
    };
    const styled = renderAt('/');
    expect(screen.getByText('DFX')).toBeInTheDocument();
    expect(document.querySelector('img[src="https://dfx.swiss/images/app/berge.jpg"]')).not.toBeNull();
    styled.unmount();

    mockHomePage = {
      id: 'home',
      header: 'Custom',
      bottomImage: '/custom.jpg',
      tiles: [{ id: 'buy', img: '/buy.jpg' }],
    };
    const custom = renderAt('/');
    expect(document.querySelector('img[src="/custom.jpg"]')).not.toBeNull();
    custom.unmount();

    mockHomePage = { id: 'home', tiles: [{ id: 'buy', img: '/buy.jpg' }] };
    renderAt('/');
    expect(document.querySelector('img[src="https://dfx.swiss/images/app/berge.jpg"]')).toBeNull();
  });

  it('hides the bottom image while a connect form is open', () => {
    mockHomePage = { id: 'home', dfxStyle: true, bottomImage: '/custom.jpg', tiles: [] };
    renderAt('/wallet');

    expect(screen.getByTestId('connect')).toBeInTheDocument();
    expect(document.querySelector('img[src="/custom.jpg"]')).toBeNull();
  });

  it('offers a link tile with blockchains only for one of them when a blockchain is selected', () => {
    mockHomePage = {
      id: 'home',
      description: 'Home',
      tiles: [
        { id: 'plain', img: '/plain.jpg', link: '/plain' },
        { id: 'dfx-passkey-wallet', img: '/images/wallet.jpg', link: '/wallet', blockchains: ['Bitcoin'] },
      ],
    };
    mockParamsState.blockchain = 'Ethereum';
    const other = renderAt('/connect');
    expect(document.querySelector('img[src="/images/wallet.jpg"]')).toBeNull();
    expect(document.querySelector('img[src="/plain.jpg"]')).not.toBeNull();
    other.unmount();

    mockParamsState.blockchain = 'Bitcoin';
    const bitcoin = renderAt('/connect');
    expect(document.querySelector('img[src="/images/wallet.jpg"]')).not.toBeNull();
    bitcoin.unmount();

    mockParamsState.blockchain = undefined;
    renderAt('/connect');
    expect(document.querySelector('img[src="/images/wallet.jpg"]')).not.toBeNull();
  });

  it('filters wallet tiles by blockchain support and the wallet list', () => {
    mockHomePage = {
      id: 'home',
      description: 'Home',
      tiles: [
        { id: 'plain', img: '/plain.jpg' },
        { id: 'meta', img: '/meta.jpg', wallet: { type: 'MetaMask', blockchain: 'Ethereum' } },
      ],
    };
    mockParamsState.mode = 'home';
    mockParamsState.blockchain = 'Ethereum';
    mockParamsState.wallets = 'MetaMask';
    const shown = renderAt('/');
    expect(document.querySelector('img[src="/plain.jpg"]')).not.toBeNull();
    expect(document.querySelector('img[src="/meta.jpg"]')).not.toBeNull();
    shown.unmount();

    mockSupports = false;
    const blocked = renderAt('/');
    expect(document.querySelector('img[src="/meta.jpg"]')).toBeNull();
    blocked.unmount();

    mockSupports = true;
    mockParamsState.blockchain = undefined;
    mockParamsState.wallets = 'LedgerBtc';
    const listed = renderAt('/');
    expect(document.querySelector('img[src="/meta.jpg"]')).toBeNull();
    listed.unmount();

    mockParamsState.mode = undefined;
    mockParamsState.wallets = 'MetaMask';
    const allowed = renderAt('/');
    expect(document.querySelector('img[src="/meta.jpg"]')).not.toBeNull();
    allowed.unmount();
  });

  describe('the DFX Wallet link tile and the wallets allowlist', () => {
    beforeEach(() => {
      mockHomePage = {
        id: 'wallets',
        description: 'Wallets',
        tiles: [
          {
            id: 'dfx-passkey-wallet',
            img: '/images/wallet.jpg',
            title: 'DFX Web Wallet',
            feature: 'passkey',
            openOnTestNetwork: true,
            link: '/wallet',
            walletType: 'Passkey',
          },
          { id: 'meta', img: '/meta.jpg', wallet: { type: 'MetaMask' } },
          { id: 'plain', img: '/plain.jpg', link: '/somewhere' },
        ],
      };
    });

    it('hides the tile when the allowlist does not contain the passkey wallet', () => {
      mockParamsState.wallets = 'MetaMask';
      renderAt('/');
      expect(screen.queryByAltText('DFX Web Wallet')).not.toBeInTheDocument();
      expect(document.querySelector('img[src="/meta.jpg"]')).not.toBeNull();
      expect(document.querySelector('img[src="/plain.jpg"]')).not.toBeNull();
    });

    it('hides the tile for another allowlist without the passkey wallet', () => {
      mockParamsState.wallets = 'BitBoxBtc';
      renderAt('/');
      expect(screen.queryByAltText('DFX Web Wallet')).not.toBeInTheDocument();
      expect(document.querySelector('img[src="/meta.jpg"]')).toBeNull();
    });

    it('shows the tile when the allowlist contains the passkey wallet', () => {
      mockParamsState.wallets = 'MetaMask,Passkey';
      renderAt('/');
      const tile = screen.getByAltText('DFX Web Wallet');
      expect(document.querySelector('img[src="/meta.jpg"]')).not.toBeNull();
      fireEvent.click(tile);
      expect(mockNavigate).toHaveBeenCalledWith('/wallet');
    });

    it('shows the tile without an allowlist', () => {
      renderAt('/');
      expect(screen.getByAltText('DFX Web Wallet')).toBeInTheDocument();
      expect(document.querySelector('img[src="/meta.jpg"]')).not.toBeNull();
      expect(document.querySelector('img[src="/plain.jpg"]')).not.toBeNull();
    });
  });

  it('opens a wallet tile, follows a single child, and marks a disabled tile', () => {
    mockPages.child = {
      id: 'child',
      description: 'Child',
      tiles: [{ id: 'leaf', img: '/leaf.jpg', next: { page: 'leaf' } }],
    };
    mockPages.leaf = { id: 'leaf', description: 'Leaf', tiles: [{ id: 'end', img: '/end.jpg' }] };
    mockPages.wide = {
      id: 'wide',
      description: 'Wide',
      tiles: [
        { id: 'a', img: '/a.jpg' },
        { id: 'b', img: '/b.jpg' },
      ],
    };
    mockHomePage = {
      id: 'home',
      description: 'Home',
      tiles: [
        { id: 'meta', img: '/meta.jpg', wallet: { type: 'MetaMask', blockchain: 'Ethereum' } },
        { id: 'soon', img: '/soon.jpg', disabled: true },
        { id: 'swap', img: '/swap.jpg', next: { page: 'child', options: { service: 'swap' } } },
        { id: 'stay', img: '/stay.jpg' },
      ],
    };
    mockParamsState.blockchain = 'Ethereum';

    renderAt('/');
    fireEvent.click(document.querySelector('img[src="/meta.jpg"]') as Element);
    expect(screen.getByTestId('connect')).toHaveTextContent('MetaMask');
    expect(screen.getByTestId('connect')).toHaveTextContent('Ethereum');
    fireEvent.click(screen.getByText('cancel-connect'));

    fireEvent.click(document.querySelector('img[src="/soon.jpg"]') as Element);
    expect(screen.getByText('Coming Soon')).toBeInTheDocument();
    mockResizeCallback?.({ offsetHeight: 80 });
    expect(screen.getByText('Coming Soon')).toBeInTheDocument();

    fireEvent.click(document.querySelector('img[src="/stay.jpg"]') as Element);
    expect(screen.getByText('Home')).toBeInTheDocument();

    fireEvent.click(document.querySelector('img[src="/swap.jpg"]') as Element);
    expect(mockSetOptions).toHaveBeenCalledWith({ service: 'swap' });
    expect(screen.getByText('Leaf')).toBeInTheDocument();
  });

  it('navigates a link tile to its route, labels it, and hides it on that route', () => {
    mockHomePage = {
      id: 'home',
      description: 'Home',
      tiles: [
        { id: 'buy', img: '/buy.jpg', next: { page: 'buy' } },
        { id: 'wallet', img: '/images/wallet.jpg', title: 'Wallet', feature: 'passkey', link: '/wallet' },
        // A tile that links to the open route would only reload it, so it is hidden there.
        { id: 'self', img: '/images/self.jpg', title: 'Self', link: '/' },
      ],
    };

    const home = renderAt('/');
    const tile = screen.getByAltText('Wallet');
    expect(tile).toHaveAttribute('src', '/images/wallet.jpg');
    expect(document.querySelector('img[src="/buy.jpg"]')).not.toHaveAttribute('alt');
    expect(screen.queryByAltText('Self')).not.toBeInTheDocument();
    fireEvent.click(tile);
    expect(mockNavigate).toHaveBeenCalledWith('/wallet');
    expect(mockSetOptions).not.toHaveBeenCalled();
    expect(screen.queryByTestId('connect')).not.toBeInTheDocument();
    home.unmount();

    // Closing the unlock form on /wallet keeps the wallet: no home tiles of the main app.
    mockSessionState.isLoggedIn = true;
    renderAt('/wallet');
    fireEvent.click(screen.getByText('cancel-connect'));
    expect(screen.getByTestId('connect')).toHaveTextContent('Passkey');
    expect(document.querySelector('img[src="/buy.jpg"]')).toBeNull();
    expect(screen.queryByAltText('Wallet')).not.toBeInTheDocument();
  });

  it('walks back from a form, from connect, and through a one-tile page', () => {
    // Back on a wallet page starts the wallet over; it never leaves it.
    const wallet = renderAt('/wallet');
    act(() => {
      mockLayoutOptions?.onBack?.();
    });
    expect(screen.getByTestId('connect')).toHaveTextContent('Passkey');
    wallet.unmount();

    mockSessionState.isLoggedIn = true;
    mockAuthState.session = { address: 'bc1q', blockchains: ['Ethereum'] };
    CustodyAssets.push('ZCHF');
    mockParamsState.assetOut = 'ZCHF';
    const connect = renderAt('/connect');
    act(() => {
      mockLayoutOptions?.onBack?.();
    });
    expect(screen.getByTestId('connect')).toHaveTextContent('Address');
    connect.unmount();

    mockParamsState.assetOut = 'BTC';
    const back = renderAt('/connect');
    act(() => {
      mockLayoutOptions?.onBack?.();
    });
    expect(mockGoBack).toHaveBeenCalled();
    back.unmount();

    mockAuthState.session = { blockchains: ['Ethereum'] };
    mockUserState.hasAddress = true;
    const address = renderAt('/connect');
    expect(screen.getByTestId('connect')).toHaveTextContent('Address');
    act(() => {
      mockLayoutOptions?.onBack?.();
    });
    expect(mockGoBack).toHaveBeenCalled();
    address.unmount();

    mockPages.only = {
      id: 'only',
      description: 'Only',
      tiles: [{ id: 'one', img: '/one.jpg', next: { page: 'stop' } }],
    };
    mockPages.stop = { id: 'stop', description: 'Stop', tiles: [{ id: 'done', img: '/done.jpg' }] };
    mockHomePage = {
      id: 'home',
      description: 'Home',
      tiles: [{ id: 'next', img: '/next.jpg', next: { page: 'only', tiles: ['one'] } }],
    };
    mockSessionState.isLoggedIn = false;
    mockAuthState.session = undefined;
    const stack = renderAt('/login');
    fireEvent.click(document.querySelector('img[src="/next.jpg"]') as Element);
    act(() => {
      mockLayoutOptions?.onBack?.();
    });
    expect(screen.getByText('Home')).toBeInTheDocument();
    stack.unmount();

    mockHandlingState.canClose = true;
    renderAt('/');
    expect(mockLayoutOptions?.backButton).toBe(true);
    expect(mockLayoutOptions?.onBack).toBeUndefined();
  });

  it('starts the service after login and when the wallet page already matches', () => {
    mockSessionState.isLoggedIn = true;
    mockUserState.user = { id: 1 };
    mockHandlingState.redirectPath = '/buy';
    const mail = renderAt('/login/mail');
    fireEvent.click(screen.getByText('finish-login'));
    expect(mockNavigate).toHaveBeenCalledWith('/');
    expect(mockNavigate).toHaveBeenCalledWith('/buy');
    mail.unmount();

    mockNavigate.mockClear();
    mockHandlingState.redirectPath = undefined;
    mockAuthState.session = { address: 'bc1q', blockchains: [] };
    mockHomePage = {
      id: 'home',
      description: 'Home',
      tiles: [{ id: 'meta', img: '/meta.jpg', wallet: { type: 'MetaMask' } }],
    };
    // Without a redirect a login page defaults to /buy (loginTarget), even when the session has an address.
    const wallets = renderAt('/login/wallet');
    fireEvent.click(document.querySelector('img[src="/meta.jpg"]') as Element);
    fireEvent.click(screen.getByText('finish-login'));
    expect(mockNavigate).toHaveBeenCalledWith('/');
    expect(mockNavigate).toHaveBeenCalledWith('/buy');
    expect(mockNavigate).not.toHaveBeenCalledWith('/account');
    wallets.unmount();

    mockNavigate.mockClear();
    mockAuthState.session = { blockchains: [] };
    const login = renderAt('/login');
    fireEvent.click(document.querySelector('img[src="/meta.jpg"]') as Element);
    fireEvent.click(screen.getByText('finish-login'));
    expect(mockNavigate).toHaveBeenCalledWith('/');
    expect(mockNavigate).toHaveBeenCalledWith('/buy');
    expect(mockNavigate).not.toHaveBeenCalledWith('/account');
    login.unmount();

    mockNavigate.mockClear();
    mockHandlingState.service = 'connect';
    const closing = renderAt('/login');
    fireEvent.click(document.querySelector('img[src="/meta.jpg"]') as Element);
    fireEvent.click(screen.getByText('finish-login'));
    expect(mockCloseServices).toHaveBeenCalledWith({ type: 'cancel', isComplete: true }, true);
    closing.unmount();

    mockCloseServices.mockClear();
    mockUserState.user = undefined;
    const unsigned = renderAt('/login');
    fireEvent.click(document.querySelector('img[src="/meta.jpg"]') as Element);
    fireEvent.click(screen.getByText('finish-login'));
    expect(mockCloseServices).not.toHaveBeenCalled();
    unsigned.unmount();

    mockUserState.user = { id: 1 };
    mockHomePage = { id: 'wallets', description: 'Wallets', tiles: [{ id: 'meta', img: '/meta.jpg' }] };
    mockAuthState.session = { address: 'bc1q', blockchains: ['Ethereum'] };
    mockParamsState.blockchain = 'Ethereum';
    mockParamsState.mode = 'other';
    mockNavigate.mockClear();
    const matched = renderAt('/');
    expect(mockNavigate).toHaveBeenCalledWith('/account');
    matched.unmount();

    // Outside the login pages there is no default target, so a session without an address stays put.
    mockNavigate.mockClear();
    mockAuthState.session = { blockchains: ['Ethereum'] };
    const noAddress = renderAt('/');
    expect(mockNavigate).not.toHaveBeenCalled();
    noAddress.unmount();

    mockNavigate.mockClear();
    mockAuthState.session = { blockchains: ['Bitcoin'] };
    const otherChain = renderAt('/');
    expect(mockNavigate).not.toHaveBeenCalled();
    otherChain.unmount();

    mockNavigate.mockClear();
    mockParamsState.blockchain = undefined;
    const missingChain = renderAt('/');
    expect(screen.getByText('Wallets')).toBeInTheDocument();
    expect(mockNavigate).not.toHaveBeenCalled();
    missingChain.unmount();

    mockAuthState.session = { address: 'bc1q', blockchains: ['Ethereum'] };
    mockParamsState.blockchain = 'Ethereum';
    mockNavigate.mockClear();
    const loginWallet = renderAt('/login/wallet');
    expect(screen.getByText('Wallets')).toBeInTheDocument();
    expect(mockNavigate).not.toHaveBeenCalled();
    loginWallet.unmount();

    mockAuthState.session = undefined;
    mockParamsState.blockchain = undefined;
    mockHomePage = { id: 'home', description: 'Home', tiles: [] };
    renderAt('/');
    expect(screen.getByText('Home')).toBeInTheDocument();
  });

  it('uses the embedded title and skips the back button when the page is the mode', () => {
    mockHandlingState.isEmbedded = true;
    mockHandlingState.canClose = true;
    mockParamsState.mode = 'home';
    mockHomePage = { id: 'home', header: 'Embedded', tiles: [] };

    renderAt('/');

    expect(mockLayoutOptions?.title).toBe('Embedded');
    expect(mockLayoutOptions?.backButton).toBe(false);
  });

  it('opens a page with several tiles and stops back on a page that is not a single tile', () => {
    mockPages.wide = {
      id: 'wide',
      description: 'Wide',
      tiles: [
        { id: 'a', img: '/a.jpg' },
        { id: 'b', img: '/b.jpg' },
      ],
    };
    mockPages.leaf = { id: 'leaf', description: 'Leaf', tiles: [{ id: 'end', img: '/end.jpg' }] };
    mockHomePage = {
      id: 'home',
      description: 'Home',
      tiles: [
        { id: 'to-wide', img: '/wide.jpg', next: { page: 'wide' } },
        { id: 'to-leaf', img: '/leaf.jpg', next: { page: 'leaf' } },
      ],
    };
    mockParamsState.mode = 'home';

    renderAt('/');
    fireEvent.click(document.querySelector('img[src="/wide.jpg"]') as Element);
    expect(screen.getByText('Wide')).toBeInTheDocument();
    act(() => {
      mockLayoutOptions?.onBack?.();
    });
    expect(screen.getByText('Home')).toBeInTheDocument();

    fireEvent.click(document.querySelector('img[src="/leaf.jpg"]') as Element);
    expect(screen.getByText('Leaf')).toBeInTheDocument();
    act(() => {
      mockLayoutOptions?.onBack?.();
    });
    expect(screen.getByText('Home')).toBeInTheDocument();
  });
});
