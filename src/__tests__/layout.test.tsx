const mockClearParams = jest.fn();
const mockNavigate = jest.fn();
const mockSetAppParams = jest.fn();
const mockAppParams: Record<string, string | boolean | undefined> = {};
let mockAttachNavRef = true;
let mockWebComponent = false;
let mockIsEmbedded = false;
let mockCanClose = false;

jest.mock('@dfx.swiss/react', () => ({ Blockchain: {} }));
jest.mock('src/contexts/wallet.context', () => ({ WalletType: {} }));
jest.mock('../App', () => ({
  __esModule: true,
  Routes: [
    {
      children: [{ path: 'kyc', isKycScreen: true }, { path: 'account' }],
    },
  ],
}));

jest.mock('src/hooks/navigation.hook', () => ({
  useNavigation: () => ({ clearParams: mockClearParams, navigate: mockNavigate }),
}));

jest.mock('src/contexts/settings.context', () => ({
  useSettingsContext: () => ({ translate: (_namespace: string, label: string) => label }),
}));

jest.mock('src/hooks/app-params.hook', () => ({
  useAppParams: () => ({ ...mockAppParams, setParams: mockSetAppParams }),
}));

jest.mock('src/contexts/app-handling.context', () => ({
  useAppHandlingContext: () => ({
    isEmbedded: mockIsEmbedded,
    canClose: mockCanClose,
  }),
}));

jest.mock('src/util/web-component-mode', () => ({
  isWebComponent: () => mockWebComponent,
}));

jest.mock('src/util/utils', () => ({
  isNode: (e: EventTarget | null) => mockIsNode(e),
}));

const mockIsNode = jest.fn((e: EventTarget | null) => e != null && 'nodeType' in e);

jest.mock('src/components/info-banner', () => ({
  InfoBannerComponent: () => <div data-testid="info-banner" />,
}));

jest.mock('src/components/service-notice-banner', () => ({
  ServiceNoticeBanner: () => <div data-testid="service-notice-banner" />,
}));

// renders only for a signed-in customer with a special code in the link; off unless a test switches it on
let mockShowSpecialCode = false;
jest.mock('src/components/special-code-confirmation', () => ({
  SpecialCodeConfirmation: () => (mockShowSpecialCode ? <div data-testid="special-code-confirmation" /> : null),
}));

jest.mock('src/components/navigation', () => {
  const { forwardRef } = jest.requireActual('react') as typeof import('react');

  return {
    Navigation: forwardRef<
      HTMLDivElement,
      {
        title?: string;
        backButton?: boolean;
        onBack?: () => void;
        isOpen: boolean;
        setIsOpen: (value: boolean) => void;
        small?: boolean;
        walletDesign?: boolean;
      }
    >(function NavigationMock({ title, backButton, onBack, isOpen, setIsOpen, small, walletDesign }, ref) {
      return (
        <div
          ref={mockAttachNavRef ? ref : undefined}
          data-testid="navigation"
          data-small={small ? 'true' : 'false'}
          data-open={isOpen ? 'true' : 'false'}
          data-back-button={backButton ? 'true' : 'false'}
          data-wallet-design={walletDesign ? 'true' : 'false'}
        >
          {title && !walletDesign ? <span data-testid="nav-title">{title}</span> : null}
          {onBack ? (
            <button type="button" data-testid="nav-back" onClick={onBack}>
              back
            </button>
          ) : null}
          <button type="button" data-testid="open-nav" onClick={() => setIsOpen(true)}>
            open-nav
          </button>
        </div>
      );
    }),
  };
});

import { act, createEvent, fireEvent, render, screen } from '@testing-library/react';
import { MutableRefObject, ReactNode, type JSX, useLayoutEffect } from 'react';
import { Link, MemoryRouter, useLocation } from 'react-router-dom';
import PasskeySheet from 'src/components/home/wallet/passkey-sheet';
import PasskeyWalletPage from 'src/components/home/wallet/passkey-wallet-page';
import PasskeyWalletActions from 'src/components/home/wallet/passkey-wallet-actions';
import PasskeyWalletHistory from 'src/components/home/wallet/passkey-wallet-history';
import { Layout } from 'src/components/layout';
import { FeatureFlags } from 'src/config/feature-flags';
import { LayoutConfig, LayoutConfigProvider, useLayoutConfigContext } from 'src/contexts/layout-config.context';
import { LayoutContextProvider } from 'src/contexts/layout.context';
import { useAppDesign, useWalletDesign } from 'src/contexts/wallet-design.context';
import { TRADE_RESET } from 'src/util/app-param-names';
import { Routes } from '../App';

const defaultRouteChildren = [{ path: 'kyc', isKycScreen: true }, { path: 'account' }];

function ApplyLayoutConfig({ config }: { config: LayoutConfig }): null {
  const { setConfig } = useLayoutConfigContext();
  useLayoutEffect(() => {
    setConfig(config);
  }, [config, setConfig]);
  return null;
}

function WalletDesignProbe(): JSX.Element {
  return (
    <div data-testid="page-content" data-wallet-design-context={useWalletDesign() ? 'enabled' : 'disabled'}>
      page
    </div>
  );
}

function AppDesignProbe(): JSX.Element {
  return <div data-testid="app-design">{useAppDesign() ? 'on' : 'off'}</div>;
}

function contentColumn(): HTMLElement {
  const page = screen.getByTestId('page-content');
  const column = page.parentElement;
  if (!column) {
    throw new Error('content column missing');
  }
  return column;
}

function appRoot(): HTMLElement {
  const root = document.getElementById('app-root');
  if (!root) {
    throw new Error('app-root missing');
  }
  return root;
}

function renderLayout({
  path = '/support',
  config,
  children = <div data-testid="page-content">page</div>,
}: {
  path?: string;
  config?: LayoutConfig;
  children?: ReactNode;
} = {}) {
  const modalRootRef: MutableRefObject<HTMLDivElement | null> = { current: null };
  const scrollRef: MutableRefObject<HTMLDivElement | null> = { current: null };
  const rootRef: MutableRefObject<HTMLDivElement | null> = { current: null };

  const tree = () => (
    <MemoryRouter initialEntries={[path]}>
      <LayoutContextProvider modalRootRef={modalRootRef} scrollRef={scrollRef} rootRef={rootRef}>
        <LayoutConfigProvider>
          {config ? <ApplyLayoutConfig config={config} /> : null}
          <Layout>{children}</Layout>
        </LayoutConfigProvider>
      </LayoutContextProvider>
    </MemoryRouter>
  );

  const view = render(tree());
  return { ...view, rerender: () => view.rerender(tree()), modalRootRef, scrollRef, rootRef };
}

describe('Layout', () => {
  const configuredGlassDesign = FeatureFlags.walletGlassDesign;
  const originalCss = window.CSS;

  beforeEach(() => {
    Object.defineProperty(window, 'CSS', { configurable: true, value: { ...originalCss, supports: () => true } });
    FeatureFlags.walletGlassDesign = false;
    mockClearParams.mockReset();
    mockNavigate.mockReset();
    mockSetAppParams.mockReset();
    Object.keys(mockAppParams).forEach((key) => delete mockAppParams[key]);
    mockAttachNavRef = true;
    mockWebComponent = false;
    mockIsEmbedded = false;
    mockCanClose = false;
    mockIsNode.mockReset();
    mockIsNode.mockImplementation((e: EventTarget | null) => e != null && 'nodeType' in e);
    Routes[0].children = [...defaultRouteChildren];
  });

  afterEach(() => {
    Object.defineProperty(window, 'CSS', { configurable: true, value: originalCss });
    FeatureFlags.walletGlassDesign = configuredGlassDesign;
  });

  it('places the info banner inside the content column after navigation on /support', () => {
    const { modalRootRef, scrollRef, rootRef } = renderLayout({
      config: { title: 'Support tickets', backButton: true },
    });

    const root = appRoot();
    const nav = screen.getByTestId('navigation');
    const banner = screen.getByTestId('info-banner');
    const page = screen.getByTestId('page-content');
    const column = contentColumn();

    expect(root.firstElementChild).toBe(nav);
    expect(column.firstElementChild).toBe(screen.getByTestId('service-notice-banner'));
    expect(column.children[1]).toBe(screen.getByRole('heading', { name: 'Support tickets' }));
    expect(column.children[2]).toBe(banner);
    expect(column.children[3]).toBe(page);
    expect(banner.parentElement).toBe(column);
    expect(nav.compareDocumentPosition(banner) & Node.DOCUMENT_POSITION_FOLLOWING).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
    expect(column.className.split(/\s+/)).toEqual(
      expect.arrayContaining(['relative', 'w-full', 'max-w-screen-md', 'text-center', 'p-5', 'gap-2']),
    );
    expect(rootRef.current).toBe(root);
    expect(modalRootRef.current).toBe(scrollRef.current);
    expect(modalRootRef.current?.className.split(/\s+/)).toContain('overflow-auto');
    expect(modalRootRef.current?.contains(banner)).toBe(true);
    expect(screen.queryByTestId('nav-title')).not.toBeInTheDocument();
    expect(nav).toHaveAttribute('data-wallet-design', 'true');
    expect(nav).toHaveAttribute('data-small', 'false');
  });

  it('keeps the banner on nested /support paths and hides it elsewhere', () => {
    const { unmount } = renderLayout({ path: '/support/tickets' });
    expect(screen.getByTestId('info-banner')).toBeInTheDocument();
    unmount();

    renderLayout({ path: '/account' });
    expect(screen.queryByTestId('info-banner')).not.toBeInTheDocument();
    expect(contentColumn().children[1]).toBe(screen.getByTestId('page-content'));
  });

  it.each(['/', '/account', '/sell', '/swap', '/kyc'])(
    'mounts the service notice once, above the page content, on %s',
    (path) => {
      renderLayout({ path });

      const notices = screen.getAllByTestId('service-notice-banner');
      expect(notices).toHaveLength(1);
      expect(contentColumn().firstElementChild).toBe(notices[0]);
      expect(
        notices[0].compareDocumentPosition(screen.getByTestId('page-content')) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    },
  );

  // SEC-082: the special code of a link waits for the customer's confirmation on every screen
  it('shows the special-code confirmation after the service notice, above the page content', () => {
    mockShowSpecialCode = true;
    try {
      renderLayout({ path: '/account' });

      const column = contentColumn();
      expect(column.children[0]).toBe(screen.getByTestId('service-notice-banner'));
      expect(column.children[1]).toBe(screen.getByTestId('special-code-confirmation'));
      expect(column.children[2]).toBe(screen.getByTestId('page-content'));
    } finally {
      mockShowSpecialCode = false;
    }
  });

  it('does not show the banner on a KYC route', () => {
    renderLayout({ path: '/kyc?code=abc' });
    expect(screen.queryByTestId('info-banner')).not.toBeInTheDocument();
    expect(mockClearParams).not.toHaveBeenCalled();
  });

  it('clears the code param on non-KYC routes', () => {
    renderLayout({ path: '/support?code=abc' });
    expect(mockClearParams).toHaveBeenCalledWith(['code']);
  });

  it('clears the code param when KYC children are missing', () => {
    Routes[0].children = undefined;
    renderLayout({ path: '/account?code=abc' });
    expect(mockClearParams).toHaveBeenCalledWith(['code']);
  });

  // The layout's effect runs after the effects of a screen mounted in the same commit, and
  // clearParams replaces the URL with the layout's render-time pathname. Navigating without a code
  // to drop would undo that screen's redirect (e.g. /support/chat -> /support/issue).
  it('leaves the URL alone on non-KYC routes without a code param', () => {
    renderLayout({ path: '/support/chat?session=abc' });
    expect(mockClearParams).not.toHaveBeenCalled();
  });

  it('does not close the navigation when the click is inside it', () => {
    renderLayout();
    fireEvent.click(screen.getByTestId('open-nav'));
    expect(screen.getByTestId('navigation')).toHaveAttribute('data-open', 'true');

    fireEvent.click(screen.getByTestId('navigation'));
    expect(screen.getByTestId('navigation')).toHaveAttribute('data-open', 'true');
  });

  it('closes the navigation when clicking outside of it', () => {
    renderLayout();
    fireEvent.click(screen.getByTestId('open-nav'));
    expect(screen.getByTestId('navigation')).toHaveAttribute('data-open', 'true');

    fireEvent.click(screen.getByTestId('page-content'));
    expect(screen.getByTestId('navigation')).toHaveAttribute('data-open', 'false');
  });

  it('renders no widget backdrop in the standalone app', () => {
    renderLayout();
    fireEvent.click(screen.getByTestId('open-nav'));

    expect(appRoot().className.split(/\s+/)).not.toContain('relative');
    expect(appRoot().querySelector('.absolute.inset-0')).toBeNull();
  });

  it('covers the widget with a backdrop that closes the navigation in web component mode', () => {
    mockWebComponent = true;
    renderLayout();
    expect(appRoot().className.split(/\s+/)).toContain('relative');
    expect(appRoot()).not.toHaveAttribute('data-dfx-wallet');
    expect(appRoot().querySelector('.absolute.inset-0')).toBeNull();

    fireEvent.click(screen.getByTestId('open-nav'));
    const backdrop = appRoot().querySelector(':scope > .absolute.inset-0.z-40');
    expect(backdrop).not.toBeNull();

    fireEvent.click(backdrop as Element);
    expect(screen.getByTestId('navigation')).toHaveAttribute('data-open', 'false');
    expect(appRoot().querySelector('.absolute.inset-0')).toBeNull();
  });

  it('ignores outside clicks while the navigation is closed', () => {
    renderLayout();
    fireEvent.click(screen.getByTestId('page-content'));
    expect(screen.getByTestId('navigation')).toHaveAttribute('data-open', 'false');
  });

  it('does not close the navigation when the click target is not a node', () => {
    renderLayout();
    fireEvent.click(screen.getByTestId('open-nav'));
    mockIsNode.mockReturnValue(false);

    fireEvent.click(screen.getByTestId('page-content'));
    expect(screen.getByTestId('navigation')).toHaveAttribute('data-open', 'true');
  });

  it('does not close the navigation when the nav ref is unattached', () => {
    mockAttachNavRef = false;
    renderLayout();
    fireEvent.click(screen.getByTestId('open-nav'));
    expect(screen.getByTestId('navigation')).toHaveAttribute('data-open', 'true');

    fireEvent.click(screen.getByTestId('page-content'));
    expect(screen.getByTestId('navigation')).toHaveAttribute('data-open', 'true');
  });

  it('applies textStart, noPadding, noMaxWidth and smallMenu', () => {
    const onBack = jest.fn();
    renderLayout({
      config: { textStart: true, noPadding: true, noMaxWidth: true, smallMenu: true, onBack },
    });

    const classes = contentColumn().className.split(/\s+/);
    expect(classes).toContain('text-start');
    expect(classes).not.toContain('text-center');
    expect(classes).not.toContain('max-w-screen-md');
    expect(classes).not.toContain('p-5');
    expect(contentColumn()).toHaveAttribute('data-dfx-width', 'wide');
    expect(contentColumn()).toHaveAttribute('data-dfx-padding', 'none');
    expect(screen.getByTestId('navigation')).toHaveAttribute('data-small', 'true');

    fireEvent.click(screen.getByTestId('nav-back'));
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it('drops padding when borderless is set', () => {
    mockAppParams.borderless = true;
    renderLayout();
    expect(contentColumn().className.split(/\s+/)).not.toContain('p-5');
  });

  it('scopes the wallet design only to standalone first-party DFX routes', () => {
    const { unmount } = renderLayout({ path: '/buy', children: <WalletDesignProbe /> });
    expect(appRoot()).toHaveAttribute('data-dfx-wallet', 'standalone');
    expect(screen.getByTestId('page-content')).toHaveAttribute('data-wallet-design-context', 'enabled');
    expect(appRoot()).not.toHaveAttribute('data-dfx-route');
    expect(appRoot().className.split(/\s+/)).toContain('dfx-wallet-shell');
    expect(contentColumn()).toHaveAttribute('data-dfx-width', 'default');
    expect(contentColumn()).toHaveAttribute('data-dfx-padding', 'default');
    unmount();

    for (const mode of ['home', 'buy', 'sell', 'login']) {
      mockAppParams.mode = mode;
      const { unmount: unmountNamedDfxMode } = renderLayout({ path: '/buy' });
      expect(appRoot()).toHaveAttribute('data-dfx-wallet', 'standalone');
      unmountNamedDfxMode();
    }

    mockAppParams.mode = undefined;
    mockIsEmbedded = true;
    renderLayout({ path: '/buy', children: <WalletDesignProbe /> });
    expect(appRoot()).not.toHaveAttribute('data-dfx-wallet');
    expect(screen.getByTestId('page-content')).toHaveAttribute('data-wallet-design-context', 'disabled');
  });

  it.each([
    ['on', 'on a page of the standalone app', '/settings', () => undefined],
    ['off', 'in the wallet area', '/wallet/buy', () => undefined],
    ['off', 'in a frame', '/settings', () => (mockIsEmbedded = true)],
    ['off', 'in the widget', '/settings', () => (mockWebComponent = true)],
    ['off', 'where the page leads back to another site', '/settings', () => (mockCanClose = true)],
    ['off', 'on a borderless page', '/settings', () => (mockAppParams.borderless = true)],
    ['off', 'on a headless page', '/settings', () => (mockAppParams.headless = 'true')],
    ['off', 'for a brand of its own', '/settings', () => (mockAppParams.wallet = 'RealUnit')],
  ])('has the look of a migrated page %s %s', (look, _where, path, arrange) => {
    arrange();
    renderLayout({ path, children: <AppDesignProbe /> });
    expect(screen.getByTestId('app-design')).toHaveTextContent(look);
  });

  it('has no look of a migrated page outside the layout', () => {
    render(<AppDesignProbe />);
    expect(screen.getByTestId('app-design')).toHaveTextContent('off');
  });

  it.each(['/wallet', '/wallet/receive', '/Wallet/send/address/'])(
    'adds the glass design on %s with the switch on',
    (path) => {
      FeatureFlags.walletGlassDesign = true;
      renderLayout({ path });
      expect(appRoot()).toHaveClass('dfx-wallet-glass');
      expect(document.body).toHaveClass('dfx-wallet-glass');
      expect(appRoot().querySelector('filter[id="lg-optics"]')).toBeInTheDocument();
    },
  );

  it.each([
    ['on', 'data-glass-lifted'],
    ['off', 'data-glass-sliding'],
  ])('moves the selection of the wallet with the glass effect %s', async (effect, state) => {
    FeatureFlags.walletGlassDesign = true;
    localStorage.setItem('dfx.wallet.glass', effect);
    try {
      renderLayout({ path: '/wallet' });
      const group = document.createElement('div');
      group.className = 'wtk-seg';
      group.innerHTML = '<button aria-pressed="false">EUR</button>';
      appRoot().append(group);
      const euro = group.firstElementChild as HTMLElement;
      euro.getBoundingClientRect = () => ({ left: 0, top: 0, width: 80, height: 32 }) as DOMRect;
      await act(async () => euro.setAttribute('aria-pressed', 'true'));
      expect(group).toHaveAttribute(state);
    } finally {
      localStorage.removeItem('dfx.wallet.glass');
    }
  });

  it('keeps the dock design without optics when the visitor chose Off before signing in', () => {
    FeatureFlags.walletGlassDesign = true;
    localStorage.setItem('dfx.wallet.glass', 'off');
    try {
      renderLayout({ path: '/wallet' });
      expect(appRoot()).toHaveClass('dfx-wallet-glass', 'dfx-wallet-opaque');
      expect(document.body).toHaveClass('dfx-wallet-opaque');
      expect(appRoot().querySelector('[data-glass-filters]')).toBeNull();
    } finally {
      localStorage.removeItem('dfx.wallet.glass');
    }
  });

  it.each(['/wallet', '/account'])('does not consult the display choice on %s without the glass layout', (path) => {
    FeatureFlags.walletGlassDesign = path === '/account';
    const read = jest.spyOn(Storage.prototype, 'getItem');
    const listen = jest.spyOn(window, 'addEventListener');
    try {
      renderLayout({ path });
      expect(read).not.toHaveBeenCalledWith('dfx.wallet.glass');
      expect(listen.mock.calls.map(([type]) => type)).not.toContain('storage');
    } finally {
      read.mockRestore();
      listen.mockRestore();
    }
  });

  it.each(['/wallet', '/wallet/receive'])('keeps the existing wallet design on %s with glass off', (path) => {
    renderLayout({ path });
    expect(appRoot()).toHaveClass('dfx-wallet-shell');
    expect(appRoot()).not.toHaveClass('dfx-wallet-glass');
    expect(document.body).not.toHaveClass('dfx-wallet-glass');
    expect(appRoot().querySelector('[data-glass-filters]')).not.toBeInTheDocument();
  });

  it.each(['/account', '/login/wallet', '/sell', '/walletconnect'])('omits glass outside the wallet on %s', (path) => {
    FeatureFlags.walletGlassDesign = true;
    renderLayout({ path });
    expect(appRoot()).toHaveClass('dfx-wallet-shell');
    expect(appRoot()).not.toHaveClass('dfx-wallet-glass');
    expect(document.body).not.toHaveClass('dfx-wallet-glass');
  });

  it('removes the body glass class on leaving the wallet and restores it on return', () => {
    FeatureFlags.walletGlassDesign = true;
    const remove = jest.spyOn(document.body, 'removeEventListener');
    const outsideLayout = jest.fn();
    function RouteLinks(): JSX.Element {
      const { pathname } = useLocation();
      useLayoutEffect(() => {
        if (pathname === '/sell') {
          outsideLayout(
            document.body.classList.contains('dfx-wallet-glass'),
            remove.mock.calls.some(([type]) => type === 'pointerdown'),
          );
        }
      }, [pathname]);
      return (
        <>
          <Link to="/sell">Sell outside the wallet</Link>
          <Link to="/wallet/receive">Return to wallet</Link>
        </>
      );
    }

    try {
      renderLayout({ path: '/wallet', children: <RouteLinks /> });
      expect(document.body).toHaveClass('dfx-wallet-glass');
      fireEvent.click(screen.getByRole('link', { name: 'Sell outside the wallet' }));
      expect(outsideLayout).toHaveBeenCalledWith(false, true);
      expect(appRoot()).not.toHaveClass('dfx-wallet-glass');
      expect(document.body).not.toHaveClass('dfx-wallet-glass');
      fireEvent.click(screen.getByRole('link', { name: 'Return to wallet' }));
      expect(appRoot()).toHaveClass('dfx-wallet-glass');
      expect(document.body).toHaveClass('dfx-wallet-glass');
    } finally {
      remove.mockRestore();
    }
  });

  it('clears the body glass class when switched off and when the layout unmounts', () => {
    FeatureFlags.walletGlassDesign = true;
    const view = renderLayout({ path: '/wallet' });
    expect(document.body).toHaveClass('dfx-wallet-glass');

    FeatureFlags.walletGlassDesign = false;
    view.rerender();
    expect(appRoot()).not.toHaveClass('dfx-wallet-glass');
    expect(document.body).not.toHaveClass('dfx-wallet-glass');

    FeatureFlags.walletGlassDesign = true;
    view.rerender();
    expect(document.body).toHaveClass('dfx-wallet-glass');
    view.unmount();
    expect(document.body).not.toHaveClass('dfx-wallet-glass');
  });

  it.each([
    ['/wallet', true, true],
    ['/wallet', false, false],
    ['/login/wallet', true, false],
  ] as const)('scopes the glass wallet controls to the layout (%s, switch %s)', (path, enabled, glass) => {
    FeatureFlags.walletGlassDesign = enabled;
    renderLayout({
      path,
      children: (
        <>
          <PasskeyWalletActions onAction={jest.fn()} />
          <PasskeyWalletHistory />
          <PasskeyWalletPage title="Send" onBack={jest.fn()} />
          <PasskeySheet title="Payment" onClose={jest.fn()} />
        </>
      ),
    });
    const close = screen.getByRole('button', { name: /Close$/ });
    const back = screen.getByRole('button', { name: /Back$/ });
    const history = screen.getByRole('region', { name: 'History' });
    const empty = screen.getByText('Not available yet');
    if (glass) {
      // The glass design folds the history, so its card lies deeper in the region.
      expect(history).toContainElement(empty.closest<HTMLElement>('.passkey-history-card'));
      expect(close).toHaveAttribute('data-glass', 'close');
      expect(close.parentElement).toHaveAttribute('data-glass', 'sheet-head');
      expect(back).toHaveAttribute('data-glass', 'back');
    } else {
      expect(empty.parentElement).toBe(history);
      expect(appRoot().querySelector('[data-glass]')).toBeNull();
      expect(close.parentElement?.outerHTML).not.toContain('glass');
      expect(back.outerHTML).not.toContain('glass');
    }
    expect(appRoot().classList.contains('dfx-wallet-glass')).toBe(glass);
    expect(document.body.classList.contains('dfx-wallet-glass')).toBe(glass);
    expect(screen.queryAllByRole('button', { name: 'Scan' })).toHaveLength(glass ? 1 : 0);
  });

  it.each([
    ['/wallet', 'light'],
    ['/wallet/receive', 'light'],
    ['/buy', null],
    ['/login/wallet', null],
  ])('keeps only the wallet light in dark mode (%s)', (path, theme) => {
    renderLayout({ path });
    expect(appRoot().getAttribute('data-dfx-theme')).toBe(theme);
  });

  it('omits glass when the wallet is embedded even with the switch on', () => {
    FeatureFlags.walletGlassDesign = true;
    mockIsEmbedded = true;
    renderLayout({ path: '/wallet' });
    expect(appRoot()).not.toHaveClass('dfx-wallet-shell');
    expect(appRoot()).not.toHaveClass('dfx-wallet-glass');
    expect(document.body).not.toHaveClass('dfx-wallet-glass');
    expect(appRoot().querySelector('[data-glass-filters]')).not.toBeInTheDocument();
  });

  it.each([
    ['/RealUnit/quotes/7', {}],
    ['/partner', {}],
    ['/partner/onboarding-fee', {}],
    ['/buy', { mode: 'partner' }],
    ['/buy', { mode: 'bitcoinonly' }],
    ['/buy', { mode: 'kevinsoell' }],
    ['/buy', { mode: 'realunit' }],
    ['/kyc', { wallet: 'RealUnit' }],
    ['/buy', { mode: 'Home' }],
    ['/buy', { headless: 'true' }],
    ['/buy', { borderless: true }],
    ['/pl?merchant=SPAR', {}],
    ['/pl/offers?merchant=SPAR', {}],
  ])('does not scope the wallet design on excluded route %s', (path, params) => {
    Object.assign(mockAppParams, params);
    renderLayout({ path });
    expect(appRoot()).not.toHaveAttribute('data-dfx-wallet');
  });

  it('leaves out the wallet design and its page heading while the WalletPartner dashboard shows', () => {
    renderLayout({
      path: '/partner-dashboard',
      config: { title: 'Non-Custodial WalletPartner Program', noMaxWidth: true, noWalletDesign: true },
      children: <WalletDesignProbe />,
    });
    expect(appRoot()).not.toHaveAttribute('data-dfx-wallet');
    expect(screen.getByTestId('page-content')).toHaveAttribute('data-wallet-design-context', 'disabled');
    expect(document.querySelector('.dfx-wallet-page-heading')).toBeNull();
  });

  // Without the API's signal /partner-dashboard shows the app's screen for an unknown path; the layout around it must be
  // that of a truly unknown path, so nothing in the layout may tell that the WalletPartner statistics exist.
  it('lays out /partner-dashboard without the signal exactly like an unknown path', () => {
    const layoutShape = () => ({
      rootClass: appRoot().className,
      wallet: appRoot().getAttribute('data-dfx-wallet'),
      content: contentColumn().className,
      width: contentColumn().getAttribute('data-dfx-width'),
      padding: contentColumn().getAttribute('data-dfx-padding'),
      designContext: screen.getByTestId('page-content').getAttribute('data-wallet-design-context'),
      heading: document.querySelector('.dfx-wallet-page-heading')?.textContent ?? null,
    });
    const errorScreenConfig = { title: 'Error' };

    const { unmount } = renderLayout({
      path: '/partner-dashboard?lang=en',
      config: errorScreenConfig,
      children: <WalletDesignProbe />,
    });
    const dashboardPath = layoutShape();
    unmount();

    renderLayout({
      path: '/partner-dashboard-unknown?lang=en',
      config: errorScreenConfig,
      children: <WalletDesignProbe />,
    });
    expect(dashboardPath).toEqual(layoutShape());
    expect(dashboardPath.wallet).toBe('standalone');
  });

  it('keeps the wallet design on a non-partner route with the same prefix', () => {
    renderLayout({ path: '/partnership' });
    expect(appRoot()).toHaveAttribute('data-dfx-wallet', 'standalone');
  });

  it.each(['/pl', '/pl?merchant=', '/plausible?merchant=SPAR', '/account?merchant=SPAR'])(
    'keeps wallet design for non-merchant payment-link lookalike %s',
    (path) => {
      renderLayout({ path });
      expect(appRoot()).toHaveAttribute('data-dfx-wallet', 'standalone');
    },
  );

  it('keeps a partner redirect launch out of the standalone shell and trade navigation', () => {
    mockCanClose = true;
    renderLayout({
      path: '/sell?amount-in=300&redirect-uri=https%3A%2F%2Fpartner.example%2Fdone',
      config: { title: 'Sell' },
      children: <WalletDesignProbe />,
    });

    expect(appRoot()).not.toHaveAttribute('data-dfx-wallet');
    expect(screen.getByTestId('page-content')).toHaveAttribute('data-wallet-design-context', 'disabled');
    expect(screen.queryByRole('navigation', { name: 'Buy, Sell, Swap' })).not.toBeInTheDocument();
  });

  it('clears trade URL and stored AppParams on a tab change while preserving app context', () => {
    Object.assign(mockAppParams, {
      amountIn: '300',
      amountOut: '0.1',
      assets: 'BTC,ETH',
      assetIn: 'CHF',
      assetOut: 'BTC',
      blockchain: 'Bitcoin',
      paymentMethod: 'Card',
      bankAccount: 'stored-account',
      externalTransactionId: 'old-order',
      personalIban: 'yapeal',
      lang: 'de',
      session: 'stored-session',
      refcode: 'stored-ref',
    });
    const path =
      '/sell?' +
      [
        'amount=300',
        'amount-in=300',
        'amount-out=0.1',
        'asset=BTC',
        'assets=BTC%2CETH',
        'asset-in=CHF',
        'asset-out=BTC',
        'currency=CHF',
        'blockchain=Bitcoin',
        'payment-method=Card',
        'bank-account=url-account',
        'external-transaction-id=old-order',
        'personal-iban=yapeal',
        'lightning=invoice',
        'key=secret',
        'lang=de',
        'session=jwt',
        'address=0xabc',
        'signature=customer-signature',
        'mail=customer%40example.com',
        'balances=1%40ETH',
        'feature=trade',
        'scope=orders',
        'ref=campaign',
        'client=Aktionariat',
      ].join('&');
    const { unmount } = renderLayout({ path, config: { title: 'Sell' } });
    const tradeNavigation = screen.getByRole('navigation', { name: 'Buy, Sell, Swap' });
    expect(tradeNavigation).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Sell' })).toHaveAttribute('aria-current', 'page');

    const buy = screen.getByRole('link', { name: 'Buy' });
    const target = new URL(buy.getAttribute('href') as string, 'https://app.dfx.swiss');
    expect(target.pathname).toBe('/buy');
    expect(Array.from(target.searchParams.entries())).toEqual([
      ['lang', 'de'],
      ['feature', 'trade'],
      ['scope', 'orders'],
      ['ref', 'campaign'],
      ['client', 'Aktionariat'],
      [TRADE_RESET.queryParam, TRADE_RESET.queryValue],
    ]);

    fireEvent.click(buy);
    expect(mockSetAppParams).toHaveBeenCalledWith({
      blockchain: undefined,
      amountIn: undefined,
      amountOut: undefined,
      assets: undefined,
      assetIn: undefined,
      assetOut: undefined,
      paymentMethod: undefined,
      bankAccount: undefined,
      externalTransactionId: undefined,
      personalIban: undefined,
    });
    expect(mockNavigate).toHaveBeenCalledWith({ pathname: '/buy' }, { clearParams: TRADE_RESET.urlParams });
    unmount();

    renderLayout({ path: '/buy/info', config: { title: 'Buy' } });
    expect(screen.queryByRole('navigation', { name: 'Buy, Sell, Swap' })).not.toBeInTheDocument();
  });

  it('keeps the active tab untouched and leaves modified or middle tab changes to the browser', () => {
    renderLayout({ path: '/sell?amount-in=300&lang=de', config: { title: 'Sell' } });

    const active = screen.getByRole('link', { name: 'Sell' });
    const activeClick = createEvent.click(active, { cancelable: true });
    fireEvent(active, activeClick);
    expect(activeClick.defaultPrevented).toBe(true);

    const activeMetaClick = createEvent.click(active, { cancelable: true, metaKey: true });
    fireEvent(active, activeMetaClick);
    expect(activeMetaClick.defaultPrevented).toBe(false);
    expect(mockSetAppParams).not.toHaveBeenCalled();
    expect(active).toHaveAttribute('href', '/sell?amount-in=300&lang=de');

    const buy = screen.getByRole('link', { name: 'Buy' });
    for (const modifier of [{ metaKey: true }, { ctrlKey: true }, { shiftKey: true }, { altKey: true }]) {
      const event = createEvent.click(buy, { cancelable: true, ...modifier });
      fireEvent(buy, event);
      expect(event.defaultPrevented).toBe(false);
    }
    const middleClick = createEvent.click(buy, { button: 1, cancelable: true });
    fireEvent(buy, middleClick);
    expect(middleClick.defaultPrevented).toBe(false);
    fireEvent(screen.getByRole('link', { name: 'Swap' }), new MouseEvent('auxclick', { bubbles: true, button: 1 }));

    expect(mockSetAppParams).not.toHaveBeenCalled();
    expect(mockNavigate).not.toHaveBeenCalled();
    expect(screen.getByRole('link', { name: 'Buy' })).toHaveAttribute(
      'href',
      `/buy?lang=de&${TRADE_RESET.queryParam}=${TRADE_RESET.queryValue}`,
    );
  });

  it.each([
    ['/buy/', 'Buy'],
    ['/BUY', 'Buy'],
    ['/Sell/', 'Sell'],
  ])('keeps route-equivalent trade tab %s active without resetting the form', (pathname, title) => {
    const path = `${pathname}?amount-in=300&lang=de`;
    renderLayout({ path, config: { title } });

    expect(screen.getByRole('navigation', { name: 'Buy, Sell, Swap' })).toBeInTheDocument();
    const active = screen.getByRole('link', { name: title });
    expect(active).toHaveAttribute('aria-current', 'page');
    expect(active).toHaveAttribute('href', path);

    fireEvent.click(active);

    expect(mockSetAppParams).not.toHaveBeenCalled();
    expect(mockNavigate).not.toHaveBeenCalled();
  });

  it('uses the screen heading when standalone content already provides one', () => {
    renderLayout({
      path: '/dashboard/financial/kundengelder',
      config: { title: 'Kundengelder', hasPageHeading: true },
      children: <h1>Kundengelder</h1>,
    });

    expect(screen.getAllByRole('heading', { name: 'Kundengelder', exact: true })).toHaveLength(1);
  });

  it('does not render trade links without the matching trade title', () => {
    const { unmount } = renderLayout({ path: '/account' });
    expect(screen.queryByRole('navigation', { name: 'Buy, Sell, Swap' })).not.toBeInTheDocument();
    unmount();

    renderLayout({ path: '/sell', config: { title: 'Buy' } });
    expect(screen.queryByRole('navigation', { name: 'Buy, Sell, Swap' })).not.toBeInTheDocument();
  });

  it('builds marker-only trade links when there are no other query parameters', () => {
    renderLayout({ path: '/sell', config: { title: 'Sell' } });
    expect(screen.getByRole('link', { name: 'Buy' })).toHaveAttribute(
      'href',
      `/buy?${TRADE_RESET.queryParam}=${TRADE_RESET.queryValue}`,
    );
  });

  it('never exposes a dynamic route path on the layout root', () => {
    renderLayout({ path: '/tx/transaction-id/transaction-secret' });
    expect(appRoot()).not.toHaveAttribute('data-dfx-route');
    expect(appRoot().outerHTML).not.toContain('transaction-secret');
  });

  it('leaves the scroll ref unchanged on unmount', () => {
    const { unmount, modalRootRef, scrollRef } = renderLayout();
    expect(modalRootRef.current).not.toBeNull();
    expect(scrollRef.current).not.toBeNull();
    unmount();
    expect(modalRootRef.current).not.toBeNull();
    expect(scrollRef.current).not.toBeNull();
  });

  it('uses a wide left-aligned padded column on /realunit routes', () => {
    const { unmount } = renderLayout({ path: '/realunit' });
    let classes = contentColumn().className.split(/\s+/);
    expect(classes).toContain('text-start');
    expect(classes).toContain('p-5');
    expect(classes).not.toContain('max-w-screen-md');
    expect(classes).not.toContain('text-center');
    unmount();

    const { unmount: unmountNested } = renderLayout({ path: '/realunit/quotes/7' });
    classes = contentColumn().className.split(/\s+/);
    expect(classes).toContain('text-start');
    expect(classes).toContain('p-5');
    expect(classes).not.toContain('max-w-screen-md');
    expect(classes).not.toContain('text-center');
    unmountNested();

    const { unmount: unmountCaseInsensitive } = renderLayout({ path: '/RealUnit/quotes/7' });
    classes = contentColumn().className.split(/\s+/);
    expect(classes).toContain('text-start');
    expect(classes).not.toContain('max-w-screen-md');
    expect(appRoot()).not.toHaveAttribute('data-dfx-wallet');
    unmountCaseInsensitive();

    renderLayout({ path: '/account' });
    expect(contentColumn().className.split(/\s+/)).toContain('max-w-screen-md');
  });
});

// The wallet is a product of its own: no header, logo link to / or menu of the main app on its pages.
it.each([
  '/wallet',
  '/wallet/',
  '/wallet/receive',
  '/wallet/send/address',
  '/wallet/tx/abc',
  '/wallet/asset/BTC',
  '/wallet/unknown',
  '/Wallet',
])('shows no navigation of the main app on the wallet page %s', (path) => {
  renderLayout({ path });
  expect(screen.queryByTestId('navigation')).not.toBeInTheDocument();
  expect(screen.getByTestId('page-content')).toBeInTheDocument();
});

it.each(['/', '/buy', '/login/wallet', '/walletconnect'])('keeps the navigation outside the wallet on %s', (path) => {
  renderLayout({ path });
  expect(screen.getByTestId('navigation')).toBeInTheDocument();
});

it('hides the navigation when noHeader is set', () => {
  renderLayout({ config: { noHeader: true } });
  expect(screen.queryByTestId('navigation')).not.toBeInTheDocument();
});

it('closes the navigation overlay when the header is hidden', () => {
  mockWebComponent = true;
  let hideHeader: () => void = () => undefined;
  function HideHeader(): JSX.Element {
    const { setConfig } = useLayoutConfigContext();
    hideHeader = () => setConfig({ noHeader: true });
    return <div>page</div>;
  }
  renderLayout({ children: <HideHeader /> });
  fireEvent.click(screen.getByTestId('open-nav'));
  expect(appRoot().querySelector('.absolute.inset-0.z-40')).not.toBeNull();
  act(() => hideHeader());
  expect(screen.queryByTestId('navigation')).not.toBeInTheDocument();
  expect(appRoot().querySelector('.absolute.inset-0.z-40')).toBeNull();
});
