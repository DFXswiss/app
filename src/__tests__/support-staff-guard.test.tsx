// Unit tests for every exported guard in guard.hook.ts: allowed roles stay put, foreign roles
// and logged-out sessions navigate to the redirect path. usePartnerOnboardingFeeGuard follows the
// API's partnerOnboardingFee capability instead of a role. useDebugQueryGuard is pinned against the API's
// RoleGuard(UserRole.DEBUG) hierarchy (Debug, Support, Compliance, Admin, SuperAdmin). useSupportStaffGuard is pinned against
// SUPPORT_DASHBOARD_ROLES by asserting MARKETING is rejected while ADMIN/COMPLIANCE/SUPPORT pass.

let mockIsLoggedIn = true;
let mockIsInitialized = true;
let mockIsUserLoading = false;
let mockSession: { role?: string; address?: string } | undefined = { role: 'Admin', address: '0xabc' };
type MockUser = { kyc: { level: number }; capabilities?: object };
let mockUser: MockUser | undefined = { kyc: { level: 50 } };
const mockNavigate = jest.fn();
const mockReloadUser = jest.fn();

jest.mock('@dfx.swiss/react', () => ({
  UserRole: {
    ACCOUNT: 'Account',
    USER: 'User',
    ADMIN: 'Admin',
    SUPPORT: 'Support',
    COMPLIANCE: 'Compliance',
    MARKETING: 'Marketing',
    REALUNIT: 'RealUnit',
    PARTNER: 'Partner',
  },
  useSessionContext: () => ({ isLoggedIn: mockIsLoggedIn }),
  useAuthContext: () => ({ session: mockSession }),
  useUserContext: () => ({ user: mockUser, isUserLoading: mockIsUserLoading, reloadUser: mockReloadUser }),
}));

jest.mock('src/contexts/wallet.context', () => ({
  useWalletContext: () => ({ isInitialized: mockIsInitialized }),
}));

jest.mock('src/hooks/navigation.hook', () => ({
  useNavigation: () => ({ navigate: mockNavigate }),
}));

import { renderHook } from '@testing-library/react';
import { UserRole } from '@dfx.swiss/react';
import { SessionUserProvider } from 'src/contexts/session-user.context';
import {
  DEBUG_QUERY_ROLES,
  useAddressGuard,
  useAdminGuard,
  useComplianceGuard,
  useDebugQueryGuard,
  useKycLevelGuard,
  usePartnerOnboardingFeeGuard,
  useRealunitGuard,
  useRealunitQuotesGuard,
  useSupportDashboardGuard,
  useSupportStaffGuard,
  useUserGuard,
} from 'src/hooks/guard.hook';

function resetDefaults(): void {
  mockIsLoggedIn = true;
  mockIsInitialized = true;
  mockIsUserLoading = false;
  mockSession = { role: UserRole.ADMIN, address: '0xabc' };
  mockUser = { kyc: { level: 50 } };
  mockNavigate.mockClear();
  mockReloadUser.mockClear();
}

describe('guard.hook', () => {
  beforeEach(() => {
    resetDefaults();
  });

  describe('useAddressGuard', () => {
    it('does not navigate when logged in with an active address', () => {
      renderHook(() => useAddressGuard());
      expect(mockNavigate).not.toHaveBeenCalled();
    });

    it('navigates to the redirect path when not logged in', () => {
      mockIsLoggedIn = false;
      renderHook(() => useAddressGuard('/login'));
      expect(mockNavigate).toHaveBeenCalledWith('/login', { setRedirect: true });
    });

    it('navigates to /connect when logged in without an active address', () => {
      mockSession = { role: UserRole.ADMIN };
      renderHook(() => useAddressGuard());
      expect(mockNavigate).toHaveBeenCalledWith('/connect', { setRedirect: true });
    });
  });

  describe('useUserGuard', () => {
    it('does not navigate when logged in even without an address', () => {
      mockSession = { role: UserRole.USER };
      renderHook(() => useUserGuard());
      expect(mockNavigate).not.toHaveBeenCalled();
    });

    it('navigates to the redirect path when not logged in', () => {
      mockIsLoggedIn = false;
      renderHook(() => useUserGuard('/login'));
      expect(mockNavigate).toHaveBeenCalledWith('/login', { setRedirect: true });
    });
  });

  describe('useAdminGuard', () => {
    it('does not navigate for ADMIN', () => {
      mockSession = { role: UserRole.ADMIN, address: '0x1' };
      renderHook(() => useAdminGuard());
      expect(mockNavigate).not.toHaveBeenCalled();
    });

    it('navigates when the role is not ADMIN', () => {
      mockSession = { role: UserRole.SUPPORT, address: '0x1' };
      renderHook(() => useAdminGuard('/denied'));
      expect(mockNavigate).toHaveBeenCalledWith('/denied', { setRedirect: true });
    });

    it('navigates when not logged in', () => {
      mockIsLoggedIn = false;
      renderHook(() => useAdminGuard());
      expect(mockNavigate).toHaveBeenCalledWith('/', { setRedirect: true });
    });
  });

  // The RealUnit dashboard is for DFX internal staff only: RealUnit's own role is sent away like any foreign role.
  describe('useRealunitGuard', () => {
    it.each([[UserRole.ADMIN], [UserRole.COMPLIANCE]])('does not navigate for %s', (role) => {
      mockSession = { role, address: '0x1' };
      renderHook(() => useRealunitGuard());
      expect(mockNavigate).not.toHaveBeenCalled();
    });

    it.each([[UserRole.REALUNIT], [UserRole.SUPPORT], [UserRole.USER], [UserRole.MARKETING]])(
      'navigates for %s',
      (role) => {
        mockSession = { role, address: '0x1' };
        renderHook(() => useRealunitGuard('/home'));
        expect(mockNavigate).toHaveBeenCalledWith('/home', { setRedirect: true });
      },
    );
  });

  describe('useRealunitQuotesGuard', () => {
    it.each([[UserRole.ADMIN], [UserRole.COMPLIANCE], [UserRole.SUPPORT]])('does not navigate for %s', (role) => {
      mockSession = { role, address: '0x1' };
      renderHook(() => useRealunitQuotesGuard());
      expect(mockNavigate).not.toHaveBeenCalled();
    });

    it('navigates for REALUNIT', () => {
      mockSession = { role: UserRole.REALUNIT, address: '0x1' };
      renderHook(() => useRealunitQuotesGuard('/denied'));
      expect(mockNavigate).toHaveBeenCalledWith('/denied', { setRedirect: true });
    });

    it('navigates for MARKETING', () => {
      mockSession = { role: UserRole.MARKETING, address: '0x1' };
      renderHook(() => useRealunitQuotesGuard('/denied'));
      expect(mockNavigate).toHaveBeenCalledWith('/denied', { setRedirect: true });
    });

    it('navigates for USER', () => {
      mockSession = { role: UserRole.USER, address: '0x1' };
      renderHook(() => useRealunitQuotesGuard());
      expect(mockNavigate).toHaveBeenCalledWith('/', { setRedirect: true });
    });

    it('navigates when not logged in', () => {
      mockIsLoggedIn = false;
      renderHook(() => useRealunitQuotesGuard());
      expect(mockNavigate).toHaveBeenCalledWith('/', { setRedirect: true });
    });
  });

  describe('useComplianceGuard', () => {
    it('does not navigate for COMPLIANCE', () => {
      mockSession = { role: UserRole.COMPLIANCE, address: '0x1' };
      renderHook(() => useComplianceGuard());
      expect(mockNavigate).not.toHaveBeenCalled();
    });

    it('navigates for a foreign role', () => {
      mockSession = { role: UserRole.SUPPORT, address: '0x1' };
      renderHook(() => useComplianceGuard());
      expect(mockNavigate).toHaveBeenCalledWith('/', { setRedirect: true });
    });
  });

  describe('useSupportDashboardGuard', () => {
    it('does not navigate for MARKETING (dashboard-only role)', () => {
      mockSession = { role: UserRole.MARKETING, address: '0x1' };
      renderHook(() => useSupportDashboardGuard());
      expect(mockNavigate).not.toHaveBeenCalled();
    });

    it('navigates for a foreign role', () => {
      mockSession = { role: UserRole.USER, address: '0x1' };
      renderHook(() => useSupportDashboardGuard('/out'));
      expect(mockNavigate).toHaveBeenCalledWith('/out', { setRedirect: true });
    });
  });

  describe('useSupportStaffGuard', () => {
    it.each([[UserRole.ADMIN], [UserRole.COMPLIANCE], [UserRole.SUPPORT]])('does not navigate for %s', (role) => {
      mockSession = { role, address: '0x1' };
      renderHook(() => useSupportStaffGuard());
      expect(mockNavigate).not.toHaveBeenCalled();
    });

    it('navigates for MARKETING (staff is narrower than the dashboard allow-list)', () => {
      mockSession = { role: UserRole.MARKETING, address: '0x1' };
      renderHook(() => useSupportStaffGuard('/denied'));
      expect(mockNavigate).toHaveBeenCalledWith('/denied', { setRedirect: true });
    });

    it('navigates when not logged in', () => {
      mockIsLoggedIn = false;
      renderHook(() => useSupportStaffGuard());
      expect(mockNavigate).toHaveBeenCalledWith('/', { setRedirect: true });
    });
  });

  describe('useDebugQueryGuard', () => {
    it('admits exactly the roles of the API guard on POST support/debug', () => {
      expect(DEBUG_QUERY_ROLES).toEqual(['Debug', 'Support', 'Compliance', 'Admin', 'SuperAdmin']);
    });

    it.each([['Debug'], ['Support'], ['Compliance'], ['Admin'], ['SuperAdmin']])('does not navigate for %s', (role) => {
      mockSession = { role, address: '0x1' };
      renderHook(() => useDebugQueryGuard());
      expect(mockNavigate).not.toHaveBeenCalled();
    });

    it.each([['RealUnit'], ['Marketing'], ['Partner'], ['User']])('navigates for %s', (role) => {
      mockSession = { role, address: '0x1' };
      renderHook(() => useDebugQueryGuard('/denied'));
      expect(mockNavigate).toHaveBeenCalledWith('/denied', { setRedirect: true });
    });

    it('navigates to the home page when not logged in', () => {
      mockIsLoggedIn = false;
      renderHook(() => useDebugQueryGuard());
      expect(mockNavigate).toHaveBeenCalledWith('/', { setRedirect: true });
    });

    it('does not navigate while it is inactive', () => {
      mockSession = { role: 'User', address: '0x1' };
      renderHook(() => useDebugQueryGuard('/', false));
      expect(mockNavigate).not.toHaveBeenCalled();
    });
  });

  // The guard reads the API's capability of the current session's user; the role plays no part. It
  // runs inside the real SessionUserProvider, as in the app.
  describe('usePartnerOnboardingFeeGuard', () => {
    function withCapability(available: boolean, attributesCustomerToCaller = true): MockUser {
      return { kyc: { level: 0 }, capabilities: { partnerOnboardingFee: { available, attributesCustomerToCaller } } };
    }

    function renderPartnerGuard(redirectPath?: string, isActive?: boolean) {
      return renderHook(() => usePartnerOnboardingFeeGuard(redirectPath, isActive), {
        wrapper: SessionUserProvider,
      });
    }

    it('redirects after a switch from a Partner to a User once the user of the new session is loaded', () => {
      mockSession = { role: UserRole.PARTNER, address: '0xa' };
      mockUser = withCapability(true);
      const view = renderPartnerGuard('/denied');
      expect(mockNavigate).not.toHaveBeenCalled();

      // The SDK still holds the Partner's user: no decision on it, a reload starts.
      mockSession = { role: UserRole.USER, address: '0xb' };
      view.rerender();
      expect(mockReloadUser).toHaveBeenCalledTimes(1);
      mockIsUserLoading = true;
      view.rerender();
      expect(mockNavigate).not.toHaveBeenCalled();

      mockUser = withCapability(false);
      mockIsUserLoading = false;
      view.rerender();
      expect(mockNavigate).toHaveBeenCalledWith('/denied', { setRedirect: true });
    });

    it('does not redirect after a switch from a User to an Admin while the user of the new session loads', () => {
      mockSession = { role: UserRole.USER, address: '0xb' };
      mockUser = withCapability(false);
      const view = renderPartnerGuard();
      expect(mockNavigate).toHaveBeenCalledTimes(1);
      mockNavigate.mockClear();

      // The User's refused capability is still in the SDK; it must not send the Admin away.
      mockSession = { role: UserRole.ADMIN, address: '0xc' };
      view.rerender();
      expect(mockReloadUser).toHaveBeenCalledTimes(1);
      mockIsUserLoading = true;
      view.rerender();
      mockUser = withCapability(true, false);
      mockIsUserLoading = false;
      view.rerender();
      expect(mockNavigate).not.toHaveBeenCalled();
    });

    it.each([
      ['a Partner-like caller (attributed)', true],
      ['an Admin-like caller (not attributed)', false],
    ])('does not navigate for %s the API grants the capability', (_label, attributes) => {
      mockSession = { role: UserRole.USER, address: '0x1' };
      mockUser = withCapability(true, attributes);
      renderPartnerGuard();
      expect(mockNavigate).not.toHaveBeenCalled();
    });

    it('navigates when the API reports the capability as not available', () => {
      mockSession = { role: UserRole.PARTNER, address: '0x1' };
      mockUser = withCapability(false);
      renderPartnerGuard('/denied');
      expect(mockNavigate).toHaveBeenCalledWith('/denied', { setRedirect: true });
    });

    it('navigates when the API answer carries no capability', () => {
      mockSession = { role: UserRole.PARTNER, address: '0x1' };
      mockUser = { kyc: { level: 50 } };
      renderPartnerGuard();
      expect(mockNavigate).toHaveBeenCalledWith('/', { setRedirect: true });
    });

    it('navigates when not logged in', () => {
      mockIsLoggedIn = false;
      mockUser = undefined;
      renderPartnerGuard();
      expect(mockNavigate).toHaveBeenCalledWith('/', { setRedirect: true });
    });

    it('does not navigate while the user is loading', () => {
      mockIsUserLoading = true;
      mockUser = withCapability(false);
      renderPartnerGuard();
      expect(mockNavigate).not.toHaveBeenCalled();
    });

    it('does not navigate while no user is loaded yet', () => {
      mockUser = undefined;
      renderPartnerGuard();
      expect(mockNavigate).not.toHaveBeenCalled();
    });

    it('does not navigate while the wallet is not initialised yet', () => {
      mockIsInitialized = false;
      mockIsLoggedIn = false;
      renderPartnerGuard();
      expect(mockNavigate).not.toHaveBeenCalled();
    });

    it('does not navigate while it is inactive', () => {
      mockUser = withCapability(false);
      renderPartnerGuard('/', false);
      expect(mockNavigate).not.toHaveBeenCalled();
    });
  });

  describe('useKycLevelGuard', () => {
    it('does not navigate when the user is at or above the minimum level', () => {
      mockUser = { kyc: { level: 50 } };
      renderHook(() => useKycLevelGuard(40));
      expect(mockNavigate).not.toHaveBeenCalled();
    });

    it('navigates when the user is below the minimum level', () => {
      mockUser = { kyc: { level: 20 } };
      renderHook(() => useKycLevelGuard(40, '/kyc'));
      expect(mockNavigate).toHaveBeenCalledWith('/kyc', { setRedirect: true });
    });

    it('does not navigate while the user is still loading', () => {
      mockIsUserLoading = true;
      mockUser = { kyc: { level: 0 } };
      renderHook(() => useKycLevelGuard(40));
      expect(mockNavigate).not.toHaveBeenCalled();
    });

    it('does not navigate when no user is loaded yet', () => {
      mockUser = undefined;
      renderHook(() => useKycLevelGuard(40));
      expect(mockNavigate).not.toHaveBeenCalled();
    });

    it('does not navigate when the wallet is not initialised yet', () => {
      mockIsInitialized = false;
      mockUser = { kyc: { level: 0 } };
      renderHook(() => useKycLevelGuard(40));
      expect(mockNavigate).not.toHaveBeenCalled();
    });
  });

  describe('shared inactive / uninitialised branches', () => {
    it('does not navigate when isActive is false even if the role is wrong', () => {
      mockSession = { role: UserRole.USER, address: '0x1' };
      renderHook(() => useAdminGuard('/', false));
      expect(mockNavigate).not.toHaveBeenCalled();
    });

    it('does not navigate when the wallet is not initialised yet', () => {
      mockIsInitialized = false;
      mockIsLoggedIn = false;
      renderHook(() => useAdminGuard());
      expect(mockNavigate).not.toHaveBeenCalled();
    });

    it('useSessionGuard does not navigate when inactive', () => {
      mockIsLoggedIn = false;
      renderHook(() => useUserGuard('/', false));
      expect(mockNavigate).not.toHaveBeenCalled();
    });

    it('useSessionGuard does not navigate while the wallet is not initialised', () => {
      mockIsInitialized = false;
      mockIsLoggedIn = false;
      renderHook(() => useUserGuard());
      expect(mockNavigate).not.toHaveBeenCalled();
    });

    it('role guard does not navigate when logged in without a session object', () => {
      mockSession = undefined;
      mockIsLoggedIn = true;
      renderHook(() => useAdminGuard());
      expect(mockNavigate).not.toHaveBeenCalled();
    });
  });
});
