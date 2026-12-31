// The standalone staff sign-in (/hardware-key): after the gate it opens the staff area of the role, and the RealUnit
// dashboard only when the API grants it to the proven session (its capabilities of GET /v2/user).

let mockSession: { role?: string } | undefined;
let mockIsLoggedIn = true;
let mockIsInitialized = true;
const mockNavigate = jest.fn();

jest.mock('@dfx.swiss/react', () => ({
  UserRole: { ADMIN: 'Admin', COMPLIANCE: 'Compliance', SUPPORT: 'Support', REALUNIT: 'RealUnit' },
  useAuthContext: () => ({ session: mockSession }),
  useSessionContext: () => ({ isLoggedIn: mockIsLoggedIn }),
}));
jest.mock('src/contexts/wallet.context', () => ({ useWalletContext: () => ({ isInitialized: mockIsInitialized }) }));
jest.mock('src/hooks/navigation.hook', () => ({ useNavigation: () => ({ navigate: mockNavigate }) }));
// the RealUnit staff capabilities of the session, as the API answers them
let mockAccess: { state: string; capabilities: { dashboard: { available: boolean; missingPrerequisite?: string } } };
jest.mock('src/hooks/realunit-access.hook', () => ({ useRealunitAccess: () => mockAccess }));
// the location state with which the app sends a pending session here (usePendingHardwareKeyRedirect)
let mockLocationState: unknown;
jest.mock('react-router-dom', () => ({ useLocation: () => ({ state: mockLocationState }) }));
jest.mock('src/components/hardware-key/hardware-key-gate', () => ({
  HardwareKeyGate: ({ children, proofFor }: { children: JSX.Element; proofFor?: string[] }) => (
    <div data-testid="gate" data-proof-for={proofFor?.join(',')}>
      {children}
    </div>
  ),
}));

import { render, screen } from '@testing-library/react';
import type { JSX } from 'react';
import { FeatureFlags } from 'src/config/feature-flags';
import HardwareKeyScreen, { STAFF_HOME } from 'src/screens/hardware-key.screen';
import { HARDWARE_KEY_ROLES } from 'src/util/hardware-key-session';

const ready = (dashboard: { available: boolean; missingPrerequisite?: string }) => ({
  state: 'ready',
  capabilities: { dashboard },
});

// the landing while the staff pages are off: hardware-key-internal-pages.test.tsx
const shippedInternalPages = FeatureFlags.internalPages;
afterAll(() => {
  FeatureFlags.internalPages = shippedInternalPages;
});

beforeEach(() => {
  FeatureFlags.internalPages = true;
  mockSession = { role: 'Compliance' };
  mockIsLoggedIn = true;
  mockIsInitialized = true;
  mockNavigate.mockClear();
  mockAccess = ready({ available: false });
  mockLocationState = undefined;
});

describe('HardwareKeyScreen', () => {
  it('runs behind the hardware-key gate, which asks every staff role for the proof', () => {
    render(<HardwareKeyScreen />);
    expect(screen.getByTestId('gate')).toHaveAttribute('data-proof-for', HARDWARE_KEY_ROLES.join(','));
  });

  it('names no RealUnit landing of its own: the API decides it', () => {
    expect(Object.values(STAFF_HOME)).not.toContain('/realunit');
    expect(Object.keys(STAFF_HOME)).not.toContain('RealUnit');
  });

  it.each(Object.entries(STAFF_HOME))('opens the staff area of %s, also while the capabilities load', (role, path) => {
    mockSession = { role };
    mockAccess = { state: 'loading', capabilities: { dashboard: { available: false } } };
    render(<HardwareKeyScreen />);
    expect(mockNavigate).toHaveBeenCalledWith(path, { replace: true });
  });

  it('opens the RealUnit dashboard when the API grants it to the proven RealUnit session', () => {
    mockSession = { role: 'RealUnit' };
    mockAccess = ready({ available: true });
    render(<HardwareKeyScreen />);
    expect(mockNavigate).toHaveBeenCalledWith('/realunit', { replace: true });
  });

  it('opens the RealUnit dashboard when only the staff KYC clearance is missing (the dashboard leads there)', () => {
    mockSession = { role: 'RealUnit' };
    mockAccess = ready({ available: false, missingPrerequisite: 'StaffKyc' });
    render(<HardwareKeyScreen />);
    expect(mockNavigate).toHaveBeenCalledWith('/realunit', { replace: true });
  });

  it('sends the RealUnit role to the root when the API does not grant the dashboard', () => {
    mockSession = { role: 'RealUnit' };
    render(<HardwareKeyScreen />);
    expect(mockNavigate).toHaveBeenCalledWith('/', { replace: true });
    expect(mockNavigate).not.toHaveBeenCalledWith('/realunit', expect.anything());
  });

  it('waits for the capabilities of the proven session before it chooses the RealUnit landing', () => {
    mockSession = { role: 'RealUnit' };
    mockAccess = { state: 'loading', capabilities: { dashboard: { available: false } } };
    const { rerender } = render(<HardwareKeyScreen />);
    expect(mockNavigate).not.toHaveBeenCalled();

    mockAccess = ready({ available: true });
    rerender(<HardwareKeyScreen />);
    expect(mockNavigate).toHaveBeenCalledTimes(1);
    expect(mockNavigate).toHaveBeenCalledWith('/realunit', { replace: true });
  });

  it('decides by the capability, not by the role: a role without a staff area the API grants the dashboard', () => {
    mockSession = { role: 'SuperAdmin' };
    mockAccess = ready({ available: true });
    render(<HardwareKeyScreen />);
    expect(mockNavigate).toHaveBeenCalledWith('/realunit', { replace: true });
  });

  it('names no landing for Marketing, which the API opens no staff screen to', () => {
    expect(Object.keys(STAFF_HOME)).not.toContain('Marketing');
  });

  it('sends Marketing to the root instead of a support dashboard it cannot open', () => {
    mockSession = { role: 'Marketing' };
    render(<HardwareKeyScreen />);
    expect(mockNavigate).toHaveBeenCalledWith('/', { replace: true });
    expect(mockNavigate).not.toHaveBeenCalledWith('/support/dashboard', expect.anything());
  });

  it('goes to the root for a role without a staff screen', () => {
    mockSession = { role: 'User' };
    render(<HardwareKeyScreen />);
    expect(mockNavigate).toHaveBeenCalledWith('/', { replace: true });
  });

  it('goes to the root for a session without role', () => {
    mockSession = undefined;
    render(<HardwareKeyScreen />);
    expect(mockNavigate).toHaveBeenCalledWith('/', { replace: true });
  });

  it('sends a signed-out visitor to the login and back here', () => {
    mockIsLoggedIn = false;
    mockAccess = { state: 'loggedOut', capabilities: { dashboard: { available: false } } };
    render(<HardwareKeyScreen />);
    expect(mockNavigate).toHaveBeenCalledWith('/login', { setRedirect: true });
  });

  // React Router 7's navigate returns a Promise. Returned from the effect, React took it for the effect's cleanup and
  // threw "is not a function" when the screen unmounted on the way to /login (production, 2026-12-14).
  it('leaves for the login without handing the navigation result to React as cleanup', () => {
    mockIsLoggedIn = false;
    mockNavigate.mockReturnValueOnce(Promise.resolve());
    const { unmount } = render(<HardwareKeyScreen />);
    expect(mockNavigate).toHaveBeenCalledWith('/login', { setRedirect: true });
    expect(() => unmount()).not.toThrow();
  });

  it('opens the page the pending session wanted to open, instead of the staff area', () => {
    mockSession = { role: 'Admin' };
    mockLocationState = { hardwareKeyTarget: '/buy?asset-out=BTC' };
    render(<HardwareKeyScreen />);
    expect(mockNavigate).toHaveBeenCalledWith('/buy?asset-out=BTC', { replace: true });
    expect(mockNavigate).not.toHaveBeenCalledWith('/sitemap', expect.anything());
  });

  it('opens the page the pending RealUnit session wanted to open without waiting for the capabilities', () => {
    mockSession = { role: 'RealUnit' };
    mockAccess = { state: 'loading', capabilities: { dashboard: { available: false } } };
    mockLocationState = { hardwareKeyTarget: '/realunit/quotes' };
    render(<HardwareKeyScreen />);
    expect(mockNavigate).toHaveBeenCalledWith('/realunit/quotes', { replace: true });
  });

  it('opens the staff area for a target it does not accept (the staff sign-in itself)', () => {
    mockSession = { role: 'Admin' };
    mockLocationState = { hardwareKeyTarget: '/hardware-key' };
    render(<HardwareKeyScreen />);
    expect(mockNavigate).toHaveBeenCalledWith('/sitemap', { replace: true });
  });

  it('opens the staff area for a protocol-relative target, which would leave the app', () => {
    mockSession = { role: 'Admin' };
    mockLocationState = { hardwareKeyTarget: '//evil.example/login?x=1' };
    render(<HardwareKeyScreen />);
    expect(mockNavigate).toHaveBeenCalledWith('/sitemap', { replace: true });
    expect(mockNavigate).toHaveBeenCalledTimes(1);
  });

  it('waits until the wallet is initialised', () => {
    mockIsInitialized = false;
    render(<HardwareKeyScreen />);
    expect(mockNavigate).not.toHaveBeenCalled();
  });
});
