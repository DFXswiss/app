let mockWebComponent = false;
const mockParams: { headless?: string } = {};
let mockIsEmbedded = true;
let mockCanClose = false;
let mockHasCustody = false;
// The SDK's own user context; the menu's onboarding-fee entry does not read it.
let mockUser: object | undefined;
// The SessionUserProvider's own loads of the user (SDK useUser().getUser), settled by the tests.
// The implementation is set in beforeEach: the Jest setup resets mock implementations before each test.
const mockFetches: { resolve: (user: object) => void; reject?: (error: Error) => void }[] = [];
const mockGetUser = jest.fn();
// the API client of the hardware-key status the menu asks for
const mockApiCall = jest.fn();
let mockIsLoggedIn = false;
let mockSession: { role?: string; address?: string; account?: number; user?: number } | undefined;
let mockToken: string | undefined;
const mockLogout = jest.fn();
const mockNavigate = jest.fn();
const mockCloseServices = jest.fn();
const mockTradeHref = jest.fn((path: string) => `${path}?dfx-trade-reset=1`);
const mockTradeClick = jest.fn();

jest.mock('src/util/web-component-mode', () => ({
  isWebComponent: () => mockWebComponent,
}));

jest.mock('@dfx.swiss/react', () => ({
  UserRole: { ADMIN: 'Admin', COMPLIANCE: 'Compliance', REALUNIT: 'RealUnit', SUPPORT: 'Support', PARTNER: 'Partner' },
  useAuthContext: () => ({ session: mockSession, getAuthToken: () => mockToken }),
  useSessionContext: () => ({ isLoggedIn: mockIsLoggedIn, logout: mockLogout }),
  useUserContext: () => ({ hasCustody: mockHasCustody, user: mockUser }),
  useUser: () => ({ getUser: mockGetUser }),
  // a new client in every render, as the SDK may give
  useApi: () => ({ call: (config: unknown) => mockApiCall(config) }),
}));

jest.mock('@dfx.swiss/react-components', () => ({
  DfxIcon: ({ icon }: { icon: string }) => <span data-testid={`icon-${icon}`} />,
  IconVariant: new Proxy({}, { get: (_target, key) => String(key).toLowerCase() }),
  IconColor: { BLUE: 'blue', RED: 'red' },
  IconSize: { LG: 'lg' },
  StyledButtonColor: { STURDY_WHITE: 'sturdy-white' },
  StyledButtonWidth: { FULL: 'full' },
  StyledButton: ({
    className,
    label,
    onClick,
    hidden,
  }: {
    className?: string;
    label: string;
    onClick: () => void;
    hidden?: boolean;
  }) => (
    <button
      type="button"
      className={className}
      data-testid="session-button"
      data-hidden={hidden ? 'true' : 'false'}
      onClick={onClick}
    >
      {label}
    </button>
  ),
  StyledLink: ({ label, url }: { label: string; url: string }) => (
    <a data-testid="nav-link" data-url={url} href={url}>
      {label}
    </a>
  ),
}));

jest.mock('src/contexts/app-handling.context', () => ({
  CloseType: { CANCEL: 'cancel' },
  useAppHandlingContext: () => ({
    params: mockParams,
    isEmbedded: mockIsEmbedded,
    canClose: mockCanClose,
    closeServices: mockCloseServices,
  }),
}));

jest.mock('src/contexts/settings.context', () => ({
  useSettingsContext: () => ({ translate: (_ns: string, key: string) => key }),
}));

jest.mock('src/hooks/navigation.hook', () => ({
  useNavigation: () => ({ navigate: mockNavigate }),
}));

jest.mock('src/hooks/trade-navigation.hook', () => ({
  useTradeNavigation: () => ({ href: mockTradeHref, onClick: mockTradeClick }),
}));

// the real entry decides which staff pages the menu shows (switch internalPages, tested below)
let mockRealLinks = false;
jest.mock('src/components/navigation-link', () => ({
  NavigationLink: (props: { icon: string; label: string; url: string; onClose: () => void }) => {
    const { NavigationLink: RealLink } = jest.requireActual('src/components/navigation-link');
    const { icon, label, url, onClose } = props;
    return mockRealLinks ? (
      <RealLink {...props} />
    ) : (
      <button type="button" data-testid="nav-link" data-icon={icon} data-url={url} onClick={onClose}>
        {label}
      </button>
    );
  },
}));

import { act, createEvent, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MutableRefObject, useState, type JSX } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { Navigation } from 'src/components/navigation';
import { FeatureFlags } from 'src/config/feature-flags';
import { LayoutContextProvider } from 'src/contexts/layout.context';
import { staffCapabilitiesForRole, staffUserForRole } from 'src/__fixtures__/staff-capabilities';
import { SessionUserProvider } from 'src/contexts/session-user.context';

interface HarnessProps {
  rootRef: MutableRefObject<HTMLDivElement | null>;
  title?: string;
  backButton?: boolean;
  onBack?: () => void;
  small?: boolean;
  walletDesign?: boolean;
}

function rect(top: number, bottom: number): DOMRect {
  return { top, bottom, left: 0, right: 0, width: 0, height: bottom - top, x: 0, y: top, toJSON: () => ({}) };
}

function Harness({ rootRef, ...props }: HarnessProps): JSX.Element {
  const [isOpen, setIsOpen] = useState(false);

  return (
    <div data-testid="root" ref={rootRef}>
      <Navigation {...props} isOpen={isOpen} setIsOpen={setIsOpen} />
    </div>
  );
}

// The real SessionUserProvider sits where the app puts it, so the menu sees the user of the current
// session only, as in the app.
function navigationTree({
  path = '/buy',
  before = [],
  attachRoot = true,
  ...props
}: Omit<HarnessProps, 'rootRef'> & { path?: string; before?: string[]; attachRoot?: boolean } = {}): JSX.Element {
  const rootRef: MutableRefObject<HTMLDivElement | null> = { current: null };
  const harnessRef: MutableRefObject<HTMLDivElement | null> = attachRoot ? rootRef : { current: null };

  return (
    <SessionUserProvider>
      <MemoryRouter initialEntries={[...before, path]} initialIndex={before.length}>
        <LayoutContextProvider modalRootRef={{ current: null }} scrollRef={{ current: null }} rootRef={rootRef}>
          <Harness rootRef={harnessRef} {...props} />
        </LayoutContextProvider>
      </MemoryRouter>
    </SessionUserProvider>
  );
}

function renderNavigation(options: Parameters<typeof navigationTree>[0] = {}) {
  return render(navigationTree(options));
}

function openMenu(): HTMLElement {
  fireEvent.click(screen.getByTestId('icon-menu'));
  const menu = screen.getByRole('navigation').firstElementChild;
  if (!(menu instanceof HTMLElement)) throw new Error('menu missing');
  return menu;
}

function classes(element: Element | null | undefined): string[] {
  return element?.className.split(/\s+/) ?? [];
}

function linkLabels(): string[] {
  return screen.getAllByTestId('nav-link').map((link) => link.textContent ?? '');
}

// A signed-in staff session of the role: the SessionUserProvider loads its user, and the API's answer (capabilities of
// GET /v2/user for the role, src/__fixtures__/staff-capabilities.ts) arrives.
async function answerStaffUser(role: string): Promise<void> {
  await act(async () => {
    for (const fetch of mockFetches) fetch.resolve(staffUserForRole(role) ?? {});
  });
}

describe('Navigation', () => {
  let rectSpy: jest.SpyInstance;

  beforeEach(() => {
    mockWebComponent = false;
    mockParams.headless = undefined;
    mockIsEmbedded = true;
    mockCanClose = false;
    mockHasCustody = false;
    mockUser = undefined;
    mockFetches.length = 0;
    // every answer is the user of the account of the session its load started in, as the API answers GET /v2/user
    mockGetUser.mockReset().mockImplementation(() => {
      const accountId = mockSession?.account;
      return new Promise<object>((resolve, reject) => {
        mockFetches.push({ resolve: (user) => resolve({ accountId, ...user }), reject });
      });
    });
    mockApiCall.mockReset().mockReturnValue(new Promise(() => undefined));
    mockIsLoggedIn = false;
    mockSession = undefined;
    mockLogout.mockReset().mockResolvedValue(undefined);
    mockNavigate.mockReset();
    mockCloseServices.mockReset();
    mockTradeHref.mockReset().mockImplementation((path: string) => `${path}?dfx-trade-reset=1`);
    mockTradeClick.mockReset().mockImplementation((event: React.MouseEvent<HTMLElement>) => event.preventDefault());
    // The real feature-flag hook reads window.location.search, not the MemoryRouter entry
    window.history.replaceState({}, '', '/');
    rectSpy = jest.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: HTMLElement,
    ) {
      return this.dataset.testid === 'root' ? rect(0, 600) : rect(64, 700);
    });
  });

  afterEach(() => rectSpy.mockRestore());

  describe('bar', () => {
    it('renders nothing when embedded without a title', () => {
      const { container } = renderNavigation();
      expect(screen.getByTestId('root')).toBeEmptyDOMElement();
      expect(container.querySelector('nav')).toBeNull();
    });

    it('shows the logo when not embedded and no title is set', () => {
      mockIsEmbedded = false;
      renderNavigation();
      expect(screen.getByAltText('logo')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Open menu' })).toHaveClass('block');
    });

    it('shows the title instead of the logo', () => {
      mockIsEmbedded = false;
      renderNavigation({ title: 'Login' });
      expect(screen.getByText('Login')).toBeInTheDocument();
      expect(screen.queryByAltText('logo')).not.toBeInTheDocument();
    });

    it('shows the local DFX logo instead of the title for the wallet design', () => {
      mockIsEmbedded = false;
      renderNavigation({ title: 'Buy', walletDesign: true });
      expect(screen.getByAltText('DFX')).toBeInTheDocument();
      expect(screen.queryByText('Buy')).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Open menu' })).not.toHaveClass('block');
    });

    it('hides back button and title in headless mode and drops positioning outside web component mode', () => {
      mockParams.headless = 'true';
      renderNavigation({ title: 'Login' });

      const bar = screen.getByTestId('root').firstElementChild;
      expect(classes(bar)).not.toContain('relative');
      expect(classes(bar)).not.toContain('bg-dfxGray-300');
      expect(screen.queryByText('Login')).not.toBeInTheDocument();
      expect(screen.queryByTestId('icon-back')).not.toBeInTheDocument();
    });

    it('hides the bar in headless mode for a partner redirect as well', () => {
      mockIsEmbedded = false;
      mockCanClose = true;
      mockParams.headless = 'true';
      renderNavigation({ title: 'Login' });
      expect(screen.queryByTestId('icon-back')).not.toBeInTheDocument();
    });

    // No partner frames or opened the app: headless would leave the page without a way out (CONTRIBUTING.md,
    // "Navigation: the way back"), so the bar with its back arrow stays.
    it('keeps the back arrow in headless mode in a tab of its own, with no partner to return to', () => {
      mockIsEmbedded = false;
      mockParams.headless = 'true';
      renderNavigation({ title: 'Login' });
      expect(screen.getByRole('button', { name: 'Back' })).toBeInTheDocument();
      expect(screen.getByText('Login')).toBeInTheDocument();
    });

    it('keeps the bar as positioning anchor in headless web component mode', () => {
      mockWebComponent = true;
      mockParams.headless = 'true';
      renderNavigation({ title: 'Login' });

      const bar = screen.getByTestId('root').firstElementChild;
      expect(classes(bar)).toContain('relative');
      expect(classes(bar)).not.toContain('bg-dfxGray-300');
    });

    it('omits the back button when disabled', () => {
      renderNavigation({ title: 'Login', backButton: false });
      expect(screen.queryByTestId('icon-back')).not.toBeInTheDocument();
    });

    it('calls a custom back handler', () => {
      const onBack = jest.fn();
      renderNavigation({ title: 'Login', onBack });

      const backButton = screen.getByRole('button', { name: 'Back' });
      expect(backButton).toHaveAccessibleName('Back');
      expect(backButton).toContainElement(screen.getByTestId('icon-back'));
      fireEvent.click(backButton);
      expect(onBack).toHaveBeenCalledTimes(1);
      expect(mockNavigate).not.toHaveBeenCalled();
    });

    it('navigates back to the page before on a sub page', () => {
      renderNavigation({ title: 'Login', path: '/buy', before: ['/account'] });

      fireEvent.click(screen.getByTestId('icon-back'));
      expect(mockNavigate).toHaveBeenCalledWith(-1);
      expect(mockCloseServices).not.toHaveBeenCalled();
    });

    it('opens the parent page when the sub page was opened directly (no history)', () => {
      renderNavigation({ title: 'Info', path: '/buy/info' });

      fireEvent.click(screen.getByTestId('icon-back'));
      expect(mockNavigate).toHaveBeenCalledWith('/buy', { replace: true });
      expect(mockNavigate).not.toHaveBeenCalledWith(-1);
      expect(mockCloseServices).not.toHaveBeenCalled();
    });

    it('closes the services on the start page', () => {
      renderNavigation({ title: 'Login', path: '/' });

      fireEvent.click(screen.getByTestId('icon-back'));
      expect(mockCloseServices).toHaveBeenCalledWith({ type: 'cancel' }, false);
      expect(mockNavigate).not.toHaveBeenCalled();
    });

    it('toggles the menu with the menu icon', () => {
      renderNavigation({ title: 'Login' });

      expect(screen.getByRole('button', { name: 'Open menu' })).toHaveAttribute('aria-expanded', 'false');
      openMenu();
      expect(screen.getByRole('button', { name: 'Close menu' })).toHaveAttribute('aria-expanded', 'true');
      fireEvent.click(screen.getByTestId('icon-close'));
      expect(screen.queryByRole('navigation')).not.toBeInTheDocument();
      expect(screen.getByTestId('icon-menu')).toBeInTheDocument();
    });
  });

  describe('menu placement', () => {
    it('anchors the menu to the viewport with a backdrop in the standalone app', () => {
      renderNavigation({ title: 'Login' });
      const menu = openMenu();

      expect(classes(menu)).toEqual(expect.arrayContaining(['fixed', 'top-14', 'right-2']));
      expect(classes(menu)).not.toContain('absolute');
      expect(menu.style.maxHeight).toBe('');

      const backdrop = document.querySelector('.fixed.inset-0');
      expect(backdrop).not.toBeNull();
      fireEvent.click(backdrop as Element);
      expect(screen.queryByRole('navigation')).not.toBeInTheDocument();
    });

    it('anchors the wallet-design menu below its actual header', () => {
      renderNavigation({ title: 'Login', walletDesign: true });
      const menu = openMenu();

      expect(classes(menu)).toEqual(expect.arrayContaining(['absolute', 'top-full', 'right-2', 'overflow-y-auto']));
      expect(classes(menu)).not.toContain('fixed');
    });

    it('keeps the menu inside the widget in web component mode', () => {
      mockWebComponent = true;
      renderNavigation({ title: 'Login' });
      const menu = openMenu();

      expect(classes(menu)).toEqual(expect.arrayContaining(['absolute', 'top-full', 'right-2', 'overflow-y-auto']));
      // Must stay above the layout's z-40 widget backdrop
      expect(classes(menu)).toContain('z-50');
      expect(classes(menu)).not.toContain('fixed');
      expect(menu.style.maxHeight).toBe('528px');
      expect(document.querySelector('.fixed')).toBeNull();
      expect(classes(screen.getByRole('navigation').parentElement)).toContain('relative');
    });

    it('leaves the height unbounded when the widget has no room below the bar', () => {
      mockWebComponent = true;
      rectSpy.mockImplementation(function (this: HTMLElement) {
        return this.dataset.testid === 'root' ? rect(0, 60) : rect(64, 700);
      });
      renderNavigation({ title: 'Login' });

      expect(openMenu().style.maxHeight).toBe('');
    });

    it('leaves the height unbounded when the widget root is not attached', () => {
      mockWebComponent = true;
      renderNavigation({ title: 'Login', attachRoot: false });

      expect(openMenu().style.maxHeight).toBe('');
    });

    it('keeps the menu open when clicking inside it', () => {
      renderNavigation({ title: 'Login' });
      const menu = openMenu();

      fireEvent.click(menu);
      expect(screen.getByRole('navigation')).toBeInTheDocument();
    });
  });

  describe('menu content', () => {
    it('shows the full link list for a guest and logs in', () => {
      renderNavigation({ title: 'Login' });
      openMenu();

      expect(linkLabels()).toEqual([
        'Buy',
        'Sell',
        'Swap',
        'Account',
        'Transactions',
        'KYC',
        'Settings',
        'DFX.swiss',
        'Support',
        'Open CryptoPay',
        'Terms and conditions',
        'Privacy policy',
        'Imprint',
      ]);

      const button = screen.getByTestId('session-button');
      expect(button).toHaveTextContent('Login');
      expect(button).toHaveAttribute('data-hidden', 'false');
      expect(button).not.toHaveClass('dfx-wallet-danger');

      fireEvent.click(button);
      expect(mockNavigate).toHaveBeenCalledWith('/login');
      expect(screen.queryByRole('navigation')).not.toBeInTheDocument();
    });

    it('passes reset links and clicks to the trade entries and closes the menu', () => {
      renderNavigation({ title: 'Login', path: '/buy?amount-in=200&asset-out=BTC' });
      openMenu();

      expect(mockTradeHref.mock.calls.map(([path]) => path)).toEqual(['/buy', '/sell', '/swap']);
      const sell = screen.getAllByTestId('nav-link').find((link) => link.textContent === 'Sell');
      expect(sell).toHaveAttribute('href', '/sell?dfx-trade-reset=1');

      fireEvent.click(sell as HTMLElement);
      expect(mockTradeClick).toHaveBeenCalledWith(expect.anything(), '/sell');
      expect(screen.queryByRole('navigation')).not.toBeInTheDocument();
    });

    it('closes the menu without preventing a modified trade click', () => {
      renderNavigation({ title: 'Login' });
      openMenu();

      const sell = screen.getAllByTestId('nav-link').find((link) => link.textContent === 'Sell') as HTMLElement;
      mockTradeClick.mockImplementation(() => undefined);
      const event = createEvent.click(sell, { cancelable: true, ctrlKey: true });
      fireEvent(sell, event);

      expect(event.defaultPrevented).toBe(false);
      expect(mockTradeClick).toHaveBeenCalledWith(expect.anything(), '/sell');
      expect(screen.queryByRole('navigation')).not.toBeInTheDocument();
    });

    it('closes the menu without preventing a middle trade click', () => {
      renderNavigation({ title: 'Login' });
      openMenu();

      const sell = screen.getAllByTestId('nav-link').find((link) => link.textContent === 'Sell') as HTMLElement;
      mockTradeClick.mockImplementation(() => undefined);
      const event = new MouseEvent('auxclick', { bubbles: true, button: 1, cancelable: true });
      fireEvent(sell, event);

      expect(event.defaultPrevented).toBe(false);
      expect(mockTradeClick).toHaveBeenCalledWith(expect.anything(), '/sell');
      expect(screen.queryByRole('navigation')).not.toBeInTheDocument();
    });

    it('logs out a logged-in user', async () => {
      mockIsLoggedIn = true;
      renderNavigation({ title: 'Login' });
      openMenu();

      const button = screen.getByTestId('session-button');
      expect(button).toHaveTextContent('Logout');
      expect(button).toHaveClass('dfx-wallet-danger');

      fireEvent.click(button);
      expect(mockLogout).toHaveBeenCalledTimes(1);
      await waitFor(() => expect(screen.queryByRole('navigation')).not.toBeInTheDocument());
    });

    it('shows only the general links in the small menu and hides login for guests', () => {
      renderNavigation({ title: 'Login', small: true });
      openMenu();

      expect(linkLabels()).toEqual([
        'DFX.swiss',
        'Support',
        'Open CryptoPay',
        'Terms and conditions',
        'Privacy policy',
        'Imprint',
      ]);
      expect(screen.getByTestId('session-button')).toHaveAttribute('data-hidden', 'true');
    });

    it('keeps logout visible in the small menu', () => {
      mockIsLoggedIn = true;
      renderNavigation({ title: 'Login', small: true });
      openMenu();

      expect(screen.getByTestId('session-button')).toHaveAttribute('data-hidden', 'false');
    });

    it('shows the safe for custody users', () => {
      mockHasCustody = true;
      renderNavigation({ title: 'Login' });
      openMenu();

      expect(linkLabels()).toContain('Safe');
    });

    it.each([
      ['Admin', ['Compliance', 'Support Dashboard', 'Financial', 'Sitemap']],
      ['Compliance', ['Compliance', 'Support Dashboard']],
      ['Support', ['Support Dashboard']],
      // no support endpoint admits Marketing, so the API grants it no support dashboard
      ['Marketing', []],
      // The role alone shows no RealUnit and no onboarding-fee entry: both follow the API's capabilities (tested below)
      ['RealUnit', []],
      ['Partner', []],
      ['User', []],
    ])('shows the staff links for role %s', async (role, expected) => {
      mockIsLoggedIn = true;
      mockSession = { role };
      renderNavigation({ title: 'Login' });
      await answerStaffUser(role);
      openMenu();

      const staffLinks = ['Compliance', 'Support Dashboard', 'RealUnit', 'Financial', 'Sitemap', 'Onboarding fee'];
      expect(linkLabels().filter((label) => staffLinks.includes(label))).toEqual(expected);
    });

    describe('switch internalPages', () => {
      const shipped = FeatureFlags.internalPages;

      beforeEach(() => {
        mockRealLinks = true;
      });

      afterEach(() => {
        mockRealLinks = false;
        FeatureFlags.internalPages = shipped;
      });

      async function menuOf(role: string, on: boolean): Promise<string[]> {
        FeatureFlags.internalPages = on;
        mockFetches.length = 0;
        mockIsLoggedIn = true;
        mockSession = { role };
        const { unmount } = renderNavigation({ title: 'Login' });
        // a RealUnit capability on top, so the RealUnit entry shows as well
        const capabilities = { ...staffCapabilitiesForRole(role), realUnitStaffDashboard: { available: true } };
        await act(async () => {
          for (const fetch of mockFetches) fetch.resolve({ capabilities });
        });
        openMenu();
        const labels = linkLabels();
        unmount();
        return labels;
      }

      it.each([
        ['Admin', ['Compliance', 'Support Dashboard', 'RealUnit', 'Financial', 'Hardware keys', 'Sitemap']],
        ['SuperAdmin', ['Compliance', 'Support Dashboard', 'RealUnit', 'Financial', 'Hardware keys', 'Sitemap']],
        ['Compliance', ['Compliance', 'Support Dashboard', 'RealUnit']],
        ['Support', ['Support Dashboard', 'RealUnit']],
        ['RealUnit', ['RealUnit']],
        ['Marketing', ['RealUnit']],
      ])('takes only the staff pages out of the menu of %s while it is off', async (role, staffLinks) => {
        const on = await menuOf(role, true);
        const off = await menuOf(role, false);

        expect(on).toEqual(expect.arrayContaining(staffLinks));
        expect(off).toEqual(on.filter((label) => !staffLinks.includes(label)));
        expect(off).toEqual(expect.arrayContaining(['Account', 'Transactions', 'KYC', 'Settings', 'Support']));
      });
    });

    it('links an Admin to the hardware-key administration', async () => {
      mockIsLoggedIn = true;
      mockSession = { role: 'Admin' };
      renderNavigation({ title: 'Login' });
      await answerStaffUser('Admin');
      openMenu();

      const link = screen.getAllByTestId('nav-link').find((item) => item.textContent === 'Hardware keys');
      expect(link).toHaveAttribute('data-url', '/admin/hardware-keys');
      fireEvent.click(link as HTMLElement);
      expect(screen.queryByRole('navigation')).not.toBeInTheDocument();
    });

    it('shows no staff link to an Admin whose user carries no capabilities (an older API, fail closed)', async () => {
      mockIsLoggedIn = true;
      mockSession = { role: 'Admin' };
      renderNavigation({ title: 'Login' });
      await act(async () => {
        for (const fetch of mockFetches) fetch.resolve({});
      });
      openMenu();

      const staffLinks = ['Compliance', 'Support Dashboard', 'Financial', 'Sitemap', 'Hardware keys'];
      expect(linkLabels().filter((label) => staffLinks.includes(label))).toEqual([]);
    });

    it.each(['Compliance', 'Support', 'User'])('does not show the hardware-key administration to %s', async (role) => {
      mockIsLoggedIn = true;
      mockSession = { role };
      renderNavigation({ title: 'Login' });
      await answerStaffUser(role);
      openMenu();

      expect(linkLabels()).not.toContain('Hardware keys');
    });

    describe('staff sign-in link', () => {
      const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
      const jwt = (claims: Record<string, unknown>) => `${encode({ alg: 'HS256' })}.${encode(claims)}.sig`;

      afterEach(() => {
        mockToken = undefined;
      });

      it('leads a staff account that still needs its YubiKey to the staff sign-in', () => {
        mockSession = { role: 'Account' };
        mockToken = jwt({ role: 'Account', hardwareKeyUser: 4 });
        renderNavigation({ title: 'Login' });
        openMenu();

        const link = screen.getAllByTestId('nav-link').find((item) => item.textContent === 'Staff sign-in');
        expect(link).toHaveAttribute('data-url', '/hardware-key');
        fireEvent.click(link as HTMLElement);
        expect(screen.queryByRole('navigation')).not.toBeInTheDocument();
      });

      it('is not shown to a customer account', () => {
        mockSession = { role: 'Account' };
        mockToken = jwt({ role: 'Account' });
        renderNavigation({ title: 'Login' });
        openMenu();

        expect(linkLabels()).not.toContain('Staff sign-in');
      });

      it('is not shown without a session', () => {
        mockSession = undefined;
        mockToken = jwt({ role: 'Account', hardwareKeyUser: 4 });
        renderNavigation({ title: 'Login' });
        openMenu();

        expect(linkLabels()).not.toContain('Staff sign-in');
      });
    });

    // the page for a further YubiKey (owner decision 2026-12-12): for every staff session, also a pending one whose
    // person lost the YubiKey, never for a customer. It does not depend on the capabilities of GET /v2/user that open
    // the staff areas
    describe('link "Add a further YubiKey"', () => {
      const LABEL = 'Add a further YubiKey';
      const url = '/hardware-key/add';
      const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
      const jwt = (claims: Record<string, unknown>) => `${encode({ alg: 'HS256' })}.${encode(claims)}.sig`;

      afterEach(() => {
        mockToken = undefined;
      });

      it.each([
        ['a pending staff session', { role: 'Account' }, { role: 'Account', hardwareKeyUser: 4 }],
        ['a proven staff session', { role: 'Compliance' }, { role: 'Compliance', hardwareKey: 2 }],
        ['a staff role token without a proof', { role: 'Support' }, { role: 'Support' }],
      ])('leads %s there', (_, session, claims) => {
        mockSession = session;
        mockToken = jwt(claims);
        renderNavigation({ title: 'Login' });
        openMenu();

        const link = screen.getAllByTestId('nav-link').find((item) => item.textContent === LABEL);
        expect(link).toHaveAttribute('data-url', url);
        fireEvent.click(link as HTMLElement);
        expect(screen.queryByRole('navigation')).not.toBeInTheDocument();
      });

      it.each([
        ['a customer', { role: 'User' }, { role: 'User' }],
        ['an account token without a staff user', { role: 'Account' }, { role: 'Account' }],
      ])('is not shown to %s', (_, session, claims) => {
        mockSession = session;
        mockToken = jwt(claims);
        renderNavigation({ title: 'Login' });
        openMenu();

        expect(linkLabels()).not.toContain(LABEL);
      });

      it('is not shown without a session', () => {
        mockSession = undefined;
        mockToken = jwt({ role: 'Compliance', hardwareKey: 2 });
        renderNavigation({ title: 'Login' });
        openMenu();

        expect(linkLabels()).not.toContain(LABEL);
      });
    });

    // The approval of a YubiKey registered on the dashboard follows the API's status (keySelfApproval), not a role.
    describe('link "Approve your YubiKey for the dashboard"', () => {
      const LABEL = 'Approve your YubiKey for the dashboard';
      const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
      const jwt = (claims: Record<string, unknown>) => `${encode({ alg: 'HS256' })}.${encode(claims)}.sig`;

      afterEach(() => {
        mockToken = undefined;
      });

      async function openMenuOf(claims: { role: string } & Record<string, unknown>, small = false): Promise<void> {
        mockSession = { role: claims.role };
        mockToken = jwt(claims);
        renderNavigation({ title: 'Login', small });
        expect(mockApiCall).not.toHaveBeenCalled();
        openMenu();
        await act(async () => undefined);
      }

      it.each([
        ['a proven session', { role: 'Compliance', hardwareKey: 2 }],
        ['a pending session', { role: 'Account', hardwareKeyUser: 4 }],
        ['a proven session of a role this app does not know', { role: 'RoleOfTheFuture', hardwareKey: 2 }],
      ])('leads %s there once the API offers the approval, asked when the menu opens', async (_, claims) => {
        mockApiCall.mockResolvedValue({ keySelfApproval: true });
        await openMenuOf(claims);

        expect(mockApiCall.mock.calls).toEqual([
          [{ url: 'auth/hardwareKey/status', method: 'GET', skipAuthHandling: true }],
        ]);
        const link = screen.getAllByTestId('nav-link').find((item) => item.textContent === LABEL);
        expect(link).toHaveAttribute('data-url', '/hardware-key/approve');
        fireEvent.click(link as HTMLElement);
        expect(screen.queryByRole('navigation')).not.toBeInTheDocument();
      });

      it.each([
        ['answers without the signal', () => mockApiCall.mockResolvedValue({ required: true, proven: true })],
        ['does not offer it', () => mockApiCall.mockResolvedValue({ keySelfApproval: false })],
        ['fails', () => mockApiCall.mockRejectedValue(new Error('offline'))],
        ['has not answered yet', () => mockApiCall.mockReturnValue(new Promise(() => undefined))],
      ])('is not shown while the status %s', async (_, arrange) => {
        arrange();
        await openMenuOf({ role: 'Admin', hardwareKey: 2 });

        expect(mockApiCall).toHaveBeenCalledTimes(1);
        expect(linkLabels()).not.toContain(LABEL);
      });

      it.each([
        ['a customer', { role: 'User' }, false],
        ['a staff role token without a key', { role: 'Support' }, false],
        ['the small menu', { role: 'Compliance', hardwareKey: 2 }, true],
      ])('is not shown to %s, without a request', async (_, claims, small) => {
        mockApiCall.mockResolvedValue({ keySelfApproval: true });
        await openMenuOf(claims, small);

        expect(mockApiCall).not.toHaveBeenCalled();
        expect(linkLabels()).not.toContain(LABEL);
      });

      it('is not shown without a session, without a request', async () => {
        mockToken = jwt({ role: 'Compliance', hardwareKey: 2 });
        renderNavigation({ title: 'Login' });
        openMenu();
        await act(async () => undefined);

        expect(mockApiCall).not.toHaveBeenCalled();
        expect(linkLabels()).not.toContain(LABEL);
      });
    });

    // The hardware-key entries have no switch of this app: the API serves their routes whatever its switch
    // hardwareKeyLogin says, and mints the pending session the staff sign-in entry follows only while it is on.
    describe('hardware-key entries', () => {
      const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
      const jwt = (claims: Record<string, unknown>) => `${encode({ alg: 'HS256' })}.${encode(claims)}.sig`;

      afterEach(() => {
        mockToken = undefined;
      });

      it('shows the hardware-key administration to an Admin', async () => {
        mockIsLoggedIn = true;
        mockSession = { role: 'Admin' };
        renderNavigation({ title: 'Login' });
        await answerStaffUser('Admin');
        openMenu();

        expect(linkLabels()).toContain('Hardware keys');
      });

      it('shows the staff sign-in to a staff account without its proof (a pending session)', () => {
        mockSession = { role: 'Account' };
        mockToken = jwt({ role: 'Account', hardwareKeyUser: 4 });
        renderNavigation({ title: 'Login' });
        openMenu();

        expect(linkLabels()).toContain('Staff sign-in');
      });

      it('shows no staff sign-in to a staff role token the API minted without a pending step (its switch off)', () => {
        mockSession = { role: 'Support' };
        mockToken = jwt({ role: 'Support' });
        renderNavigation({ title: 'Login' });
        openMenu();

        expect(linkLabels()).not.toContain('Staff sign-in');
        expect(linkLabels()).toContain('Add a further YubiKey');
      });

      it.each([
        [true, { role: 'Account', hardwareKeyUser: 4 }],
        [true, { role: 'Admin', hardwareKey: 1 }],
        [false, { role: 'User' }],
      ])('shows the page for a further YubiKey only to a staff session (%s, %o)', (shown, claims) => {
        mockSession = { role: claims.role };
        mockToken = jwt(claims);
        renderNavigation({ title: 'Login' });
        openMenu();

        expect(linkLabels().includes('Add a further YubiKey')).toBe(shown);
      });

      it('shows none of the hardware-key entries to a customer', () => {
        mockSession = { role: 'User' };
        mockToken = jwt({ role: 'User' });
        renderNavigation({ title: 'Login' });
        openMenu();

        expect(linkLabels()).not.toEqual(
          expect.arrayContaining([
            expect.stringMatching(/^(Hardware keys|Staff sign-in|Add a further YubiKey|Approve your YubiKey.*)$/),
          ]),
        );
      });
    });

    // The RealUnit entry follows the API's capability realUnitStaffDashboard of GET /v2/user, not the role.
    describe('RealUnit link', () => {
      function realUnitLink(): HTMLElement | undefined {
        return screen.getAllByTestId('nav-link').find((item) => item.textContent === 'RealUnit');
      }

      beforeEach(() => {
        mockIsLoggedIn = true;
      });

      async function answer(index: number, user: object): Promise<void> {
        await act(async () => mockFetches[index].resolve(user));
      }

      it.each([
        ['RealUnit', { available: true }],
        ['Compliance', { available: true }],
        // held back only by the staff KYC clearance: the entry stays and the dashboard leads to the identification
        ['RealUnit', { available: false, missingPrerequisite: 'StaffKyc' }],
      ])('links %s to the dashboard when the API answers %j', async (role, area) => {
        mockSession = { role };
        renderNavigation({ title: 'Login' });
        openMenu();
        await answer(0, { capabilities: { realUnitStaffDashboard: area } });

        expect(realUnitLink()).toHaveAttribute('data-url', '/realunit');
      });

      it.each([
        ['Admin', { capabilities: { realUnitStaffDashboard: { available: false } } }],
        ['RealUnit', { capabilities: { realUnitStaffDashboard: { available: false } } }],
        // an older API without the field, and a prerequisite this app does not know
        ['Admin', { capabilities: {} }],
        ['RealUnit', { capabilities: { realUnitStaffDashboard: { available: false, missingPrerequisite: 'Phone' } } }],
      ])('hides the entry from %s when the API answers %j', async (role, user) => {
        mockSession = { role };
        renderNavigation({ title: 'Login' });
        openMenu();
        await answer(0, user);

        expect(realUnitLink()).toBeUndefined();
      });

      it('hides the entry while the user of the session loads and after a failed load', async () => {
        mockSession = { role: 'Admin' };
        renderNavigation({ title: 'Login' });
        openMenu();
        expect(realUnitLink()).toBeUndefined();

        await act(async () => mockFetches[0].reject?.(new Error('offline')));
        expect(realUnitLink()).toBeUndefined();
      });

      it('drops the entry at once after a switch to a session the API has not answered yet', async () => {
        mockSession = { role: 'RealUnit', address: '0xa', account: 1, user: 1 };
        const view = renderNavigation({ title: 'Login' });
        openMenu();
        await answer(0, { capabilities: { realUnitStaffDashboard: { available: true } } });
        expect(realUnitLink()).toBeDefined();

        mockSession = { role: 'User', address: '0xb', account: 1, user: 2 };
        view.rerender(navigationTree({ title: 'Login' }));
        expect(realUnitLink()).toBeUndefined();
      });
    });

    // The entry follows the API's capability, not the role: an Admin the API grants it sees it, a
    // Partner the API does not grant it (switch off, older API) does not.
    describe('onboarding fee link', () => {
      function onboardingFeeLink(): HTMLElement | undefined {
        return screen.getAllByTestId('nav-link').find((item) => item.textContent === 'Onboarding fee');
      }

      const granted = {
        capabilities: { canManagePartnerOnboardingFee: true, partnerOnboardingFeeAttributesToCaller: true },
      };
      const refused = {
        capabilities: { canManagePartnerOnboardingFee: false, partnerOnboardingFeeAttributesToCaller: false },
      };

      beforeEach(() => {
        mockIsLoggedIn = true;
      });

      // The provider's load of the user for the session with the given number (0 = the first one).
      async function answer(index: number, user: object): Promise<void> {
        await act(async () => mockFetches[index].resolve(user));
      }

      // The API answers the capability for the session that loads the user. After a switch of the
      // session (another address, another login) the menu waits for the user of the new session.
      it('drops the entry at once after a switch from a Partner to a User', async () => {
        mockSession = { role: 'Partner', address: '0xa', account: 1, user: 1 };
        const view = renderNavigation({ title: 'Login' });
        openMenu();
        await answer(0, granted);
        expect(onboardingFeeLink()).toBeDefined();

        mockSession = { role: 'User', address: '0xb', account: 1, user: 2 };
        view.rerender(navigationTree({ title: 'Login' }));
        expect(mockGetUser).toHaveBeenCalledTimes(2);
        expect(onboardingFeeLink()).toBeUndefined();

        await answer(1, refused);
        expect(onboardingFeeLink()).toBeUndefined();
      });

      it('shows the entry after a switch from a User to an Admin only once the Admin answer arrived', async () => {
        mockSession = { role: 'User', address: '0xb', account: 1, user: 2 };
        const view = renderNavigation({ title: 'Login' });
        openMenu();

        // The User's load runs across the switch and answers last.
        mockSession = { role: 'Admin', address: '0xc', account: 2, user: 3 };
        view.rerender(navigationTree({ title: 'Login' }));
        expect(onboardingFeeLink()).toBeUndefined();

        await answer(1, granted);
        expect(onboardingFeeLink()).toHaveAttribute('data-url', '/partner/onboarding-fee');
        await answer(0, refused);
        expect(onboardingFeeLink()).toHaveAttribute('data-url', '/partner/onboarding-fee');
      });

      it('links to the partner onboarding-fee screen when the API grants the capability', async () => {
        mockSession = { role: 'Admin' };
        renderNavigation({ title: 'Login' });
        openMenu();
        await answer(0, {
          capabilities: { canManagePartnerOnboardingFee: true, partnerOnboardingFeeAttributesToCaller: false },
        });

        const link = onboardingFeeLink();
        expect(link).toHaveAttribute('data-url', '/partner/onboarding-fee');

        fireEvent.click(link as HTMLElement);
        expect(screen.queryByRole('navigation')).not.toBeInTheDocument();
      });

      it('is hidden when the API reports the capability as not available', async () => {
        mockSession = { role: 'Partner' };
        renderNavigation({ title: 'Login' });
        openMenu();
        await answer(0, {
          capabilities: { canManagePartnerOnboardingFee: false, partnerOnboardingFeeAttributesToCaller: true },
        });

        expect(onboardingFeeLink()).toBeUndefined();
      });

      it('is hidden when the API answer carries no capability', async () => {
        mockSession = { role: 'Partner' };
        renderNavigation({ title: 'Login' });
        openMenu();
        await answer(0, { capabilities: {} });

        expect(onboardingFeeLink()).toBeUndefined();
      });

      it('is hidden while the user of the session is loading, whatever the SDK user holds', () => {
        mockSession = { role: 'Partner' };
        mockUser = granted;
        renderNavigation({ title: 'Login' });
        openMenu();

        expect(onboardingFeeLink()).toBeUndefined();
      });
    });

    describe('wallet link', () => {
      function walletLink(): HTMLElement | undefined {
        return screen.getAllByTestId('nav-link').find((link) => link.textContent === 'Wallet');
      }

      // The standalone app; embedded (a frame or the widget) the entry never shows. The cases below set the switch
      // walletEntryPoints themselves, whatever src/config/features/ holds; these first ones run with it off.
      const configuredEntryPoints = FeatureFlags.walletEntryPoints;

      beforeEach(() => {
        mockIsEmbedded = false;
        FeatureFlags.walletEntryPoints = false;
      });

      afterAll(() => {
        FeatureFlags.walletEntryPoints = configuredEntryPoints;
      });

      describe('with the switch walletEntryPoints on', () => {
        beforeEach(() => {
          FeatureFlags.walletEntryPoints = true;
        });

        it.each([
          ['signed out', false],
          ['signed in', true],
        ])('opens /wallet right after Swap without the URL flag, %s', (_label, loggedIn) => {
          mockIsLoggedIn = loggedIn;
          window.history.replaceState({}, '', '/');
          renderNavigation({ title: 'Login' });
          openMenu();

          expect(linkLabels().slice(0, 5)).toEqual(['Buy', 'Sell', 'Swap', 'Wallet', 'Account']);
          expect(walletLink()).toHaveAttribute('data-url', '/wallet');
          expect(walletLink()).toHaveAttribute('data-icon', 'wallet');
        });

        it('is hidden in a frame or the widget of another site', () => {
          mockIsEmbedded = true;
          renderNavigation({ title: 'Login' });
          openMenu();

          expect(walletLink()).toBeUndefined();
          expect(linkLabels().slice(0, 4)).toEqual(['Buy', 'Sell', 'Swap', 'Account']);
        });

        // The wallet never returns to an integrator's redirect-uri, so an integrator's visit gets no entry into it.
        it('is hidden with an integrator return (redirect-uri)', () => {
          mockCanClose = true;
          window.history.replaceState({}, '', '/');
          renderNavigation({ title: 'Login' });
          openMenu();

          expect(walletLink()).toBeUndefined();
          expect(linkLabels().slice(0, 4)).toEqual(['Buy', 'Sell', 'Swap', 'Account']);
        });

        it('stays out of the small menu', () => {
          renderNavigation({ title: 'Login', small: true });
          openMenu();

          expect(walletLink()).toBeUndefined();
        });
      });

      it('is hidden without the passkey feature flag', () => {
        window.history.replaceState({}, '', '/?feature=Other');
        renderNavigation({ title: 'Login' });
        openMenu();

        expect(walletLink()).toBeUndefined();
      });

      it.each(['?feature=Passkey', '?feature=passkey', '?wallet=x&feature=Other,%20PASSKEY'])(
        'opens /wallet right after Swap with %s',
        (search) => {
          window.history.replaceState({}, '', `/${search}`);
          renderNavigation({ title: 'Login' });
          openMenu();

          expect(linkLabels().slice(0, 5)).toEqual(['Buy', 'Sell', 'Swap', 'Wallet', 'Account']);
          const link = walletLink();
          expect(link).toHaveAttribute('data-url', '/wallet');
          expect(link).toHaveAttribute('data-icon', 'wallet');
        },
      );

      it('closes the menu when clicked', () => {
        window.history.replaceState({}, '', '/?feature=Passkey');
        renderNavigation({ title: 'Login' });
        openMenu();

        fireEvent.click(walletLink() as HTMLElement);
        expect(screen.queryByRole('navigation')).not.toBeInTheDocument();
      });

      it('is hidden in a frame or the widget of another site even with the flag', () => {
        mockIsEmbedded = true;
        window.history.replaceState({}, '', '/?feature=Passkey');
        renderNavigation({ title: 'Login' });
        openMenu();

        expect(walletLink()).toBeUndefined();
        expect(linkLabels().slice(0, 4)).toEqual(['Buy', 'Sell', 'Swap', 'Account']);
      });

      it('stays out of the small menu even with the flag', () => {
        window.history.replaceState({}, '', '/?feature=Passkey');
        renderNavigation({ title: 'Login', small: true });
        openMenu();

        expect(walletLink()).toBeUndefined();
      });
    });

    it('closes the menu from every link', async () => {
      mockHasCustody = true;
      mockIsLoggedIn = true;
      mockSession = { role: 'Admin' };
      renderNavigation({ title: 'Login' });
      // the API grants the staff areas of an Admin and the RealUnit dashboard, so their entries are among the links
      await act(async () => {
        for (const fetch of mockFetches)
          fetch.resolve({
            capabilities: { ...staffCapabilitiesForRole('Admin'), realUnitStaffDashboard: { available: true } },
          });
      });

      openMenu();
      const count = screen.getAllByTestId('nav-link').length;
      expect(count).toBe(20);

      for (let i = 0; i < count; i++) {
        if (!screen.queryByRole('navigation')) openMenu();
        fireEvent.click(screen.getAllByTestId('nav-link')[i]);
        expect(screen.queryByRole('navigation')).not.toBeInTheDocument();
      }
    });
  });
});
