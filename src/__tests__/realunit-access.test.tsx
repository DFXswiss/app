// The RealUnit staff access of the app follows the capabilities of GET /v2/user alone (DFXswiss/backend,
// src/shared/auth/realunit-staff-capabilities.ts): the reader of those fields, the hook with the state of their load,
// and the route gate of every RealUnit staff screen (loading, missing, stale, denied, held back by the staff KYC
// clearance, granted).

let mockIsLoggedIn = true;
let mockIsInitialized = true;
let mockSessionUser: { user?: object; isSettled?: boolean } = { user: undefined, isSettled: false };
const mockNavigate = jest.fn();

jest.mock('@dfx.swiss/react', () => ({
  useSessionContext: () => ({ isLoggedIn: mockIsLoggedIn }),
}));
jest.mock('@dfx.swiss/react-components', () => ({
  SpinnerSize: { LG: 'lg' },
  StyledLoadingSpinner: ({ size }: { size?: string }) => <div data-testid="loading-spinner" data-size={size} />,
}));
jest.mock('src/contexts/wallet.context', () => ({ useWalletContext: () => ({ isInitialized: mockIsInitialized }) }));
jest.mock('src/contexts/session-user.context', () => ({ useSessionUser: () => mockSessionUser }));
jest.mock('src/hooks/navigation.hook', () => ({ useNavigation: () => ({ navigate: mockNavigate }) }));

import { render, renderHook, screen } from '@testing-library/react';
import { RealunitAccessGate } from 'src/components/realunit/realunit-access-gate';
import { useRealunitAccess } from 'src/hooks/realunit-access.hook';
import {
  isRealunitAreaVisible,
  realunitCapabilities,
  RealunitStaffPrerequisite,
} from 'src/util/realunit-capability.util';

const NONE = {
  dashboard: { available: false },
  quotes: { available: false },
  canConfirmPayment: false,
  canGrantManualPrize: false,
  canManageTransferCostLimits: false,
};

function answered(capabilities: object): void {
  mockSessionUser = { user: { capabilities }, isSettled: true };
}

beforeEach(() => {
  mockIsLoggedIn = true;
  mockIsInitialized = true;
  mockSessionUser = { user: undefined, isSettled: false };
  mockNavigate.mockClear();
});

describe('realunitCapabilities', () => {
  it('reads the five capabilities the API returns', () => {
    expect(
      realunitCapabilities({
        capabilities: {
          realUnitStaffDashboard: { available: true },
          realUnitQuotes: { available: false, missingPrerequisite: 'StaffKyc' },
          canConfirmRealUnitPayment: true,
          canGrantRealUnitManualPrize: true,
          canManageRealUnitTransferCostLimits: true,
        },
      }),
    ).toEqual({
      dashboard: { available: true },
      quotes: { available: false, missingPrerequisite: RealunitStaffPrerequisite.STAFF_KYC },
      canConfirmPayment: true,
      canGrantManualPrize: true,
      canManageTransferCostLimits: true,
    });
  });

  it.each([
    ['no user', undefined],
    ['a user without capabilities', {}],
    ['an older API without the fields', { capabilities: { canEditName: true } }],
    [
      'an API that offers none of them',
      {
        capabilities: {
          realUnitStaffDashboard: { available: false },
          realUnitQuotes: { available: false },
          canConfirmRealUnitPayment: false,
          canGrantRealUnitManualPrize: false,
          canManageRealUnitTransferCostLimits: false,
        },
      },
    ],
    [
      'malformed values',
      {
        capabilities: {
          realUnitStaffDashboard: true,
          realUnitQuotes: { available: 'true' },
          canConfirmRealUnitPayment: 'true',
          canGrantRealUnitManualPrize: 1,
          canManageRealUnitTransferCostLimits: 'true',
        },
      },
    ],
    ['null areas', { capabilities: { realUnitStaffDashboard: null, realUnitQuotes: null } }],
  ])('grants nothing for %s (fail closed)', (_case, user) => {
    expect(realunitCapabilities(user)).toEqual(NONE);
  });

  it('drops a prerequisite the app does not know, and one on an available area', () => {
    expect(
      realunitCapabilities({
        capabilities: {
          realUnitStaffDashboard: { available: false, missingPrerequisite: 'Phone' },
          realUnitQuotes: { available: true, missingPrerequisite: 'StaffKyc' },
        },
      }),
    ).toEqual({ ...NONE, quotes: { available: true } });
  });

  it('shows an area in the navigation when it is available or only waits for a known prerequisite', () => {
    expect(isRealunitAreaVisible({ available: true })).toBe(true);
    expect(isRealunitAreaVisible({ available: false, missingPrerequisite: RealunitStaffPrerequisite.STAFF_KYC })).toBe(
      true,
    );
    expect(isRealunitAreaVisible({ available: false })).toBe(false);
  });
});

describe('useRealunitAccess', () => {
  it('is loading until the app is initialized', () => {
    mockIsInitialized = false;
    answered({ realUnitStaffDashboard: { available: true } });
    expect(renderHook(() => useRealunitAccess()).result.current.state).toBe('loading');
  });

  it('is logged out without a session', () => {
    mockIsLoggedIn = false;
    expect(renderHook(() => useRealunitAccess()).result.current).toEqual({ state: 'loggedOut', capabilities: NONE });
  });

  it('is loading while the user of this session is not answered (also after a switch of the session)', () => {
    expect(renderHook(() => useRealunitAccess()).result.current).toEqual({ state: 'loading', capabilities: NONE });
  });

  it('is ready with every capability off after a failed or empty answer', () => {
    mockSessionUser = { user: undefined, isSettled: true };
    expect(renderHook(() => useRealunitAccess()).result.current).toEqual({ state: 'ready', capabilities: NONE });
  });

  it('is ready with the capabilities of the answer', () => {
    answered({ realUnitStaffDashboard: { available: true }, canConfirmRealUnitPayment: true });
    expect(renderHook(() => useRealunitAccess()).result.current).toEqual({
      state: 'ready',
      capabilities: { ...NONE, dashboard: { available: true }, canConfirmPayment: true },
    });
  });
});

describe('RealunitAccessGate', () => {
  function renderGate(area: 'dashboard' | 'quotes' = 'dashboard') {
    return render(
      <RealunitAccessGate area={area}>
        <div>screen</div>
      </RealunitAccessGate>,
    );
  }

  it('shows a spinner and decides nothing while the capabilities load', () => {
    renderGate();
    expect(screen.getByTestId('loading-spinner')).toHaveAttribute('data-size', 'lg');
    expect(screen.queryByText('screen')).not.toBeInTheDocument();
    expect(mockNavigate).not.toHaveBeenCalled();
  });

  it('renders the screen when the API grants its area', () => {
    answered({ realUnitStaffDashboard: { available: true } });
    renderGate();
    expect(screen.getByText('screen')).toBeInTheDocument();
    expect(mockNavigate).not.toHaveBeenCalled();
  });

  it('reads the area of the screen: the quotes for the pending transactions', () => {
    answered({ realUnitStaffDashboard: { available: false }, realUnitQuotes: { available: true } });
    const { unmount } = renderGate('quotes');
    expect(screen.getByText('screen')).toBeInTheDocument();
    unmount();

    renderGate('dashboard');
    expect(screen.queryByText('screen')).not.toBeInTheDocument();
    expect(mockNavigate).toHaveBeenCalledWith('/', { replace: true });
  });

  it.each([
    ['denied', { realUnitStaffDashboard: { available: false } }],
    ['missing (an older API)', {}],
    ['an unknown prerequisite', { realUnitStaffDashboard: { available: false, missingPrerequisite: 'Phone' } }],
  ])('sends the session to the root without remembering the page when the area is %s', (_case, capabilities) => {
    answered(capabilities);
    renderGate();
    expect(screen.queryByText('screen')).not.toBeInTheDocument();
    expect(mockNavigate).toHaveBeenCalledWith('/', { replace: true });
  });

  it('sends the session to the root after a failed load of its user', () => {
    mockSessionUser = { user: undefined, isSettled: true };
    renderGate();
    expect(screen.queryByText('screen')).not.toBeInTheDocument();
    expect(mockNavigate).toHaveBeenCalledWith('/', { replace: true });
  });

  it('leads to the staff identification when only the staff KYC clearance is missing', () => {
    answered({ realUnitStaffDashboard: { available: false, missingPrerequisite: 'StaffKyc' } });
    renderGate();
    expect(screen.queryByText('screen')).not.toBeInTheDocument();
    expect(mockNavigate).toHaveBeenCalledWith('/staff-kyc-required', { replace: true });
  });

  it('sends a signed-out visitor to the root and remembers the page for after the sign-in', () => {
    mockIsLoggedIn = false;
    renderGate();
    expect(screen.queryByText('screen')).not.toBeInTheDocument();
    expect(mockNavigate).toHaveBeenCalledWith('/', { setRedirect: true });
  });

  it('withdraws the screen when a later answer of the session no longer grants it', () => {
    answered({ realUnitStaffDashboard: { available: true } });
    const view = renderGate();
    expect(screen.getByText('screen')).toBeInTheDocument();

    // a switch of the session: no answer yet, then a denial
    mockSessionUser = { user: undefined, isSettled: false };
    view.rerender(
      <RealunitAccessGate area="dashboard">
        <div>screen</div>
      </RealunitAccessGate>,
    );
    expect(screen.queryByText('screen')).not.toBeInTheDocument();
    expect(screen.getByTestId('loading-spinner')).toBeInTheDocument();

    answered({ realUnitStaffDashboard: { available: false } });
    view.rerender(
      <RealunitAccessGate area="dashboard">
        <div>screen</div>
      </RealunitAccessGate>,
    );
    expect(screen.queryByText('screen')).not.toBeInTheDocument();
    expect(mockNavigate).toHaveBeenCalledWith('/', { replace: true });
  });
});
