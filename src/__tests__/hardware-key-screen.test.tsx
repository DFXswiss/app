// The standalone staff sign-in (/hardware-key): after the gate it opens the staff area of the role.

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

// The RealUnit dashboard admits the RealUnit role only while the switch realUnitStaffRoleAccess is on; each case sets
// it, off unless the case needs it on.
const originalStaffRoleAccess = FeatureFlags.realUnitStaffRoleAccess;

beforeEach(() => {
  mockSession = { role: 'Compliance' };
  mockIsLoggedIn = true;
  mockIsInitialized = true;
  mockNavigate.mockClear();
  FeatureFlags.realUnitStaffRoleAccess = false;
  mockLocationState = undefined;
});

afterAll(() => {
  FeatureFlags.realUnitStaffRoleAccess = originalStaffRoleAccess;
});

describe('HardwareKeyScreen', () => {
  it('runs behind the hardware-key gate, which asks every staff role for the proof', () => {
    render(<HardwareKeyScreen />);
    expect(screen.getByTestId('gate')).toHaveAttribute('data-proof-for', HARDWARE_KEY_ROLES.join(','));
  });

  it.each(Object.entries(STAFF_HOME).filter(([role]) => role !== 'RealUnit'))(
    'opens the staff area of %s',
    (role, path) => {
      mockSession = { role };
      render(<HardwareKeyScreen />);
      expect(mockNavigate).toHaveBeenCalledWith(path, { replace: true });
    },
  );

  it('sends the RealUnit role to the home page while realUnitStaffRoleAccess is off', () => {
    mockSession = { role: 'RealUnit' };
    render(<HardwareKeyScreen />);
    expect(mockNavigate).toHaveBeenCalledWith('/', { replace: true });
    expect(mockNavigate).not.toHaveBeenCalledWith('/realunit', expect.anything());
  });

  it('opens the RealUnit dashboard for the RealUnit role while realUnitStaffRoleAccess is on', () => {
    FeatureFlags.realUnitStaffRoleAccess = true;
    mockSession = { role: 'RealUnit' };
    render(<HardwareKeyScreen />);
    expect(mockNavigate).toHaveBeenCalledWith('/realunit', { replace: true });
  });

  it('goes to the home page for a role without a staff screen', () => {
    mockSession = { role: 'User' };
    render(<HardwareKeyScreen />);
    expect(mockNavigate).toHaveBeenCalledWith('/', { replace: true });
  });

  it('goes to the home page for a session without role', () => {
    mockSession = undefined;
    render(<HardwareKeyScreen />);
    expect(mockNavigate).toHaveBeenCalledWith('/', { replace: true });
  });

  it('sends a signed-out visitor to the login and back here', () => {
    mockIsLoggedIn = false;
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
