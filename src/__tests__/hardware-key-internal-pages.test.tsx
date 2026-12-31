// The sign-in of a staff account in both positions of the switch internalPages: from the sign-in page over the staff
// sign-in (/hardware-key) and the proof to the page it lands on. The redirect, the landing and the navigation are the
// real ones; only the sessions, the API's answers and the gate's own screens are stubbed.

let mockSession: { role: string } | undefined;
let mockToken: string | undefined;
let mockRole = '';
let mockRedirectPath: string | undefined;

jest.mock('@dfx.swiss/react', () => ({
  useAuthContext: () => ({ session: mockSession, getAuthToken: () => mockToken }),
  useSessionContext: () => ({ isLoggedIn: true }),
}));
jest.mock('src/contexts/wallet.context', () => ({ useWalletContext: () => ({ isInitialized: true }) }));
jest.mock('src/contexts/app-handling.context', () => ({
  useAppHandlingContext: () => ({ redirectPath: mockRedirectPath, setRedirectPath: jest.fn(), params: {} }),
}));
// the API grants the RealUnit dashboard to these two roles
jest.mock('src/hooks/realunit-access.hook', () => ({
  useRealunitAccess: () => ({
    state: 'ready',
    capabilities: { dashboard: { available: ['RealUnit', 'SuperAdmin'].includes(mockSession?.role ?? '') } },
  }),
}));
// the proof turns the pending session into a session of the role
jest.mock('src/components/hardware-key/hardware-key-gate', () => {
  const { useState } = jest.requireActual('react');
  return {
    HardwareKeyGate: ({ children }: { children: JSX.Element }) => {
      const [proven, setProven] = useState(false);
      if (proven) return children;
      return (
        <button
          type="button"
          onClick={() => {
            mockSession = { role: mockRole };
            mockToken = undefined;
            setProven(true);
          }}
        >
          Prove
        </button>
      );
    },
  };
});

import { act, fireEvent, render, screen } from '@testing-library/react';
import type { JSX } from 'react';
import { createMemoryRouter, Outlet, RouterProvider } from 'react-router-dom';
import { FeatureFlags } from 'src/config/feature-flags';
import { isClosedInternalPage } from 'src/config/internal-pages';
import { usePendingHardwareKeyRedirect } from 'src/hooks/pending-hardware-key-redirect.hook';
import HardwareKeyScreen from 'src/screens/hardware-key.screen';

const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
const PENDING = `${encode({ alg: 'HS256' })}.${encode({ role: 'Account', account: 7, hardwareKeyUser: 12 })}.signature`;

function Layout(): JSX.Element {
  usePendingHardwareKeyRedirect();
  return <Outlet />;
}

// Signs the staff account in on the page, proves the key and answers every page the app went through.
async function signIn(role: string, page: string): Promise<string[]> {
  mockRole = role;
  mockSession = { role: 'Account' };
  mockToken = PENDING;
  const router = createMemoryRouter(
    [
      {
        path: '/',
        element: <Layout />,
        children: [
          { path: 'hardware-key', element: <HardwareKeyScreen /> },
          { path: '*', element: null },
        ],
      },
    ],
    { initialEntries: [page] },
  );
  const visited = [router.state.location.pathname];
  router.subscribe(({ location }) => {
    if (location.pathname !== visited[visited.length - 1]) visited.push(location.pathname);
  });
  const { unmount } = render(<RouterProvider router={router} />);
  await act(async () => fireEvent.click(await screen.findByRole('button', { name: 'Prove' })));
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  unmount();
  return visited;
}

describe('sign-in of a staff account (switch internalPages)', () => {
  const shipped = FeatureFlags.internalPages;

  beforeEach(() => {
    mockRedirectPath = undefined;
  });

  afterEach(() => {
    FeatureFlags.internalPages = shipped;
  });

  it.each([
    ['Admin', '/sitemap', '/account'],
    ['SuperAdmin', '/realunit', '/account'],
    ['Compliance', '/compliance', '/account'],
    ['Support', '/support/dashboard', '/account'],
    ['RealUnit', '/realunit', '/account'],
    ['Marketing', '/', '/'],
  ])('lands %s on %s while the switch is on and on %s while it is off', async (role, on, off) => {
    FeatureFlags.internalPages = true;
    expect(await signIn(role, '/login')).toEqual(['/login', '/hardware-key', on]);

    FeatureFlags.internalPages = false;
    expect(await signIn(role, '/login')).toEqual(['/login', '/hardware-key', off]);
    expect(isClosedInternalPage(off)).toBe(false);
  });

  it.each([true, false])('returns to the customer page the person came from (switch %s)', async (on) => {
    FeatureFlags.internalPages = on;
    expect(await signIn('Compliance', '/buy')).toEqual(['/buy', '/hardware-key', '/buy']);
  });

  it('returns to the staff page that sent the person to sign in, and to the account page while it is off', async () => {
    mockRedirectPath = '/compliance/user/7';

    FeatureFlags.internalPages = true;
    expect(await signIn('Compliance', '/login')).toEqual(['/login', '/hardware-key', '/compliance/user/7']);

    FeatureFlags.internalPages = false;
    expect(await signIn('Compliance', '/login')).toEqual(['/login', '/hardware-key', '/account']);
  });
});
