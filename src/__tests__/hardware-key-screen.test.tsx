// The standalone staff sign-in (/hardware-key): after the gate it opens the staff area of the role.

let mockSession: { role?: string } | undefined;
let mockIsLoggedIn = true;
let mockIsInitialized = true;
const mockNavigate = jest.fn();

jest.mock('@dfx.swiss/react', () => ({
  useAuthContext: () => ({ session: mockSession }),
  useSessionContext: () => ({ isLoggedIn: mockIsLoggedIn }),
}));
jest.mock('src/contexts/wallet.context', () => ({ useWalletContext: () => ({ isInitialized: mockIsInitialized }) }));
jest.mock('src/hooks/navigation.hook', () => ({ useNavigation: () => ({ navigate: mockNavigate }) }));
jest.mock('src/components/hardware-key/hardware-key-gate', () => ({
  HardwareKeyGate: ({ children }: { children: JSX.Element }) => <div data-testid="gate">{children}</div>,
}));

import { render, screen } from '@testing-library/react';
import HardwareKeyScreen, { STAFF_HOME } from 'src/screens/hardware-key.screen';

beforeEach(() => {
  mockSession = { role: 'Compliance' };
  mockIsLoggedIn = true;
  mockIsInitialized = true;
  mockNavigate.mockClear();
});

describe('HardwareKeyScreen', () => {
  it('runs behind the hardware-key gate', () => {
    render(<HardwareKeyScreen />);
    expect(screen.getByTestId('gate')).toBeInTheDocument();
  });

  it.each(Object.entries(STAFF_HOME))('opens the staff area of %s', (role, path) => {
    mockSession = { role };
    render(<HardwareKeyScreen />);
    expect(mockNavigate).toHaveBeenCalledWith(path, { replace: true });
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

  it('waits until the wallet is initialised', () => {
    mockIsInitialized = false;
    render(<HardwareKeyScreen />);
    expect(mockNavigate).not.toHaveBeenCalled();
  });
});
