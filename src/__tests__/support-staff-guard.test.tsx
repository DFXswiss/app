// Unit tests for every exported guard in guard.hook.ts: allowed roles stay put, foreign roles
// and logged-out sessions navigate to the redirect path. usePartnerOnboardingFeeGuard follows the
// API's canManagePartnerOnboardingFee capability instead of a role, also for the VipPartner role of the dashboard
// (src/util/vip-partner-role.util.ts). useDebugQueryGuard is pinned against the API's
// RoleGuard(UserRole.DEBUG) hierarchy (Debug, Support, Compliance, Admin, SuperAdmin). useSupportStaffGuard is pinned against
// SUPPORT_DASHBOARD_ROLES by asserting MARKETING is rejected while ADMIN/COMPLIANCE/SUPPORT pass.

let mockIsLoggedIn = true;
let mockIsInitialized = true;
let mockIsUserLoading = false;
let mockSession: { role?: string; address?: string } | undefined = { role: 'Admin', address: '0xabc' };
// the raw token of the session (getAuthToken); undefined unless a case needs its hardware-key claims
let mockAuthToken: string | undefined;

function jwt(claims: Record<string, unknown>): string {
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode(claims)}.signature`;
}
type MockUser = { kyc: { level: number }; capabilities?: object };
let mockUser: MockUser | undefined = { kyc: { level: 50 } };
const mockNavigate = jest.fn();
// The SessionUserProvider's own loads of the user (SDK useUser().getUser), settled by the tests.
// The implementation is set in resetDefaults: the Jest setup resets mock implementations before each test.
const mockFetches: { resolve: (user: MockUser) => void }[] = [];
const mockGetUser = jest.fn();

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
  useAuthContext: () => ({ session: mockSession, getAuthToken: () => mockAuthToken }),
  useUserContext: () => ({ user: mockUser, isUserLoading: mockIsUserLoading }),
  useUser: () => ({ getUser: mockGetUser }),
}));

jest.mock('src/contexts/wallet.context', () => ({
  useWalletContext: () => ({ isInitialized: mockIsInitialized }),
}));

jest.mock('src/hooks/navigation.hook', () => ({
  useNavigation: () => ({ navigate: mockNavigate }),
}));

// The sign-in target of the app handling context and the page the guard runs on (usePartnerOnboardingFeeGuard).
let mockRedirectPath: string | undefined;
const mockSetRedirectPath = jest.fn();
let mockLocation = { pathname: '/partner/onboarding-fee', search: '' };

jest.mock('src/contexts/app-handling.context', () => ({
  useAppHandlingContext: () => ({ redirectPath: mockRedirectPath, setRedirectPath: mockSetRedirectPath }),
}));

jest.mock('react-router-dom', () => ({
  useLocation: () => mockLocation,
}));

import { act, renderHook } from '@testing-library/react';
import { UserRole } from '@dfx.swiss/react';
import { FeatureFlags } from 'src/config/feature-flags';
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
  mockAuthToken = undefined;
  mockUser = { kyc: { level: 50 } };
  mockNavigate.mockClear();
  mockRedirectPath = undefined;
  mockSetRedirectPath.mockClear();
  mockLocation = { pathname: '/partner/onboarding-fee', search: '' };
  mockFetches.length = 0;
  mockGetUser.mockReset().mockImplementation(
    () =>
      new Promise<MockUser>((resolve) => {
        mockFetches.push({ resolve });
      }),
  );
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

    it('navigates to /connect for a customer account token without an address', () => {
      mockSession = { role: UserRole.ACCOUNT };
      mockAuthToken = jwt({ role: 'Account', account: 7 });
      renderHook(() => useAddressGuard());
      expect(mockNavigate).toHaveBeenCalledWith('/connect', { setRedirect: true });
    });

    // /connect would ask the API for another pending token (POST /v1/user/change) and send it back here, endlessly;
    // the pending session goes to the staff sign-in instead (usePendingHardwareKeyRedirect)
    it('does not send a pending staff session (no address before the proof) to /connect', () => {
      mockSession = { role: UserRole.ACCOUNT };
      mockAuthToken = jwt({ role: 'Account', account: 7, hardwareKeyUser: 12 });
      renderHook(() => useAddressGuard());
      expect(mockNavigate).not.toHaveBeenCalled();
    });

    it('still sends a signed-out visitor with a pending token left over to the redirect path', () => {
      mockIsLoggedIn = false;
      mockAuthToken = jwt({ role: 'Account', account: 7, hardwareKeyUser: 12 });
      renderHook(() => useAddressGuard('/login'));
      expect(mockNavigate).toHaveBeenCalledWith('/login', { setRedirect: true });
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

  // The RealUnit dashboard admits Admin and Compliance in either position of the switch realUnitStaffRoleAccess, and
  // RealUnit's own role only while the switch is on; while it is off, that role is sent away like any foreign role.
  // Each case sets the switch itself, so the result does not depend on the value a configuration file gives Jest.
  describe('useRealunitGuard', () => {
    const configured = FeatureFlags.realUnitStaffRoleAccess;
    afterAll(() => {
      FeatureFlags.realUnitStaffRoleAccess = configured;
    });

    it.each([
      [UserRole.ADMIN, true],
      [UserRole.ADMIN, false],
      [UserRole.COMPLIANCE, true],
      [UserRole.COMPLIANCE, false],
    ])('does not navigate for %s (switch on: %p)', (role, on) => {
      FeatureFlags.realUnitStaffRoleAccess = on;
      mockSession = { role, address: '0x1' };
      renderHook(() => useRealunitGuard());
      expect(mockNavigate).not.toHaveBeenCalled();
    });

    it('does not navigate for REALUNIT while realUnitStaffRoleAccess is on', () => {
      FeatureFlags.realUnitStaffRoleAccess = true;
      mockSession = { role: UserRole.REALUNIT, address: '0x1' };
      renderHook(() => useRealunitGuard('/home'));
      expect(mockNavigate).not.toHaveBeenCalled();
    });

    it('navigates for REALUNIT while realUnitStaffRoleAccess is off', () => {
      FeatureFlags.realUnitStaffRoleAccess = false;
      mockSession = { role: UserRole.REALUNIT, address: '0x1' };
      renderHook(() => useRealunitGuard('/home'));
      expect(mockNavigate).toHaveBeenCalledWith('/home', { setRedirect: true });
    });

    it.each([
      [UserRole.SUPPORT, true],
      [UserRole.SUPPORT, false],
      [UserRole.USER, true],
      [UserRole.USER, false],
      [UserRole.MARKETING, true],
      [UserRole.MARKETING, false],
    ])('navigates for %s (switch on: %p)', (role, on) => {
      FeatureFlags.realUnitStaffRoleAccess = on;
      mockSession = { role, address: '0x1' };
      renderHook(() => useRealunitGuard('/home'));
      expect(mockNavigate).toHaveBeenCalledWith('/home', { setRedirect: true });
    });
  });

  describe('useRealunitQuotesGuard', () => {
    const configured = FeatureFlags.realUnitStaffRoleAccess;
    beforeEach(() => {
      FeatureFlags.realUnitStaffRoleAccess = false;
    });
    afterAll(() => {
      FeatureFlags.realUnitStaffRoleAccess = configured;
    });

    it.each([
      [UserRole.ADMIN, true],
      [UserRole.ADMIN, false],
      [UserRole.COMPLIANCE, true],
      [UserRole.COMPLIANCE, false],
      [UserRole.SUPPORT, true],
      [UserRole.SUPPORT, false],
    ])('does not navigate for %s (switch on: %p)', (role, on) => {
      FeatureFlags.realUnitStaffRoleAccess = on;
      mockSession = { role, address: '0x1' };
      renderHook(() => useRealunitQuotesGuard());
      expect(mockNavigate).not.toHaveBeenCalled();
    });

    it('does not navigate for REALUNIT while realUnitStaffRoleAccess is on', () => {
      FeatureFlags.realUnitStaffRoleAccess = true;
      mockSession = { role: UserRole.REALUNIT, address: '0x1' };
      renderHook(() => useRealunitQuotesGuard('/denied'));
      expect(mockNavigate).not.toHaveBeenCalled();
    });

    it('navigates for REALUNIT while realUnitStaffRoleAccess is off', () => {
      FeatureFlags.realUnitStaffRoleAccess = false;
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

    it('navigates to the root when not logged in', () => {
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
    function withCapability(available: boolean, attributesToCaller = true): MockUser {
      return {
        kyc: { level: 0 },
        capabilities: {
          canManagePartnerOnboardingFee: available,
          partnerOnboardingFeeAttributesToCaller: attributesToCaller,
        },
      };
    }

    function renderPartnerGuard(redirectPath?: string, isActive?: boolean) {
      return renderHook(() => usePartnerOnboardingFeeGuard(redirectPath, isActive), {
        wrapper: SessionUserProvider,
      });
    }

    // The provider's load of the user for the session with the given number (0 = the first one).
    async function answer(index: number, user: MockUser): Promise<void> {
      await act(async () => mockFetches[index].resolve(user));
    }

    it('redirects after a switch from a Partner to a User once the user of the new session is loaded', async () => {
      mockSession = { role: UserRole.PARTNER, address: '0xa' };
      const view = renderPartnerGuard('/denied');
      await answer(0, withCapability(true));
      expect(mockNavigate).not.toHaveBeenCalled();

      // The Partner's user no longer counts; the User's load is still running: no decision.
      mockSession = { role: UserRole.USER, address: '0xb' };
      view.rerender();
      expect(mockGetUser).toHaveBeenCalledTimes(2);
      expect(mockNavigate).not.toHaveBeenCalled();

      await answer(1, withCapability(false));
      expect(mockNavigate).toHaveBeenCalledWith('/denied', { replace: true });
    });

    it('does not redirect after a switch from a User to an Admin, also when the User answer comes late', async () => {
      mockSession = { role: UserRole.USER, address: '0xb' };
      const view = renderPartnerGuard();

      // The User's load runs across the switch and answers first: it must not send the Admin away.
      mockSession = { role: UserRole.ADMIN, address: '0xc' };
      view.rerender();
      await answer(0, withCapability(false));
      expect(mockNavigate).not.toHaveBeenCalled();

      await answer(1, withCapability(true, false));
      expect(mockNavigate).not.toHaveBeenCalled();
    });

    // VipPartner is the role of this dashboard, but the guard still follows the API alone: the role opens nothing the
    // API does not grant, and the legacy Partner loses the page once the API stops granting it the capability.
    it('keeps a VipPartner the API grants the capability, and sends one away the API refuses it', async () => {
      mockSession = { role: 'VipPartner', address: '0xv' };
      const view = renderPartnerGuard('/denied');
      await answer(0, withCapability(true));
      expect(mockNavigate).not.toHaveBeenCalled();
      view.unmount();

      renderPartnerGuard('/denied');
      await answer(1, withCapability(false));
      expect(mockNavigate).toHaveBeenCalledWith('/denied', { replace: true });
    });

    it('redirects after a switch from a VipPartner to a legacy Partner the API refuses the capability', async () => {
      mockSession = { role: 'VipPartner', address: '0xv' };
      const view = renderPartnerGuard('/denied');
      await answer(0, withCapability(true));

      mockSession = { role: UserRole.PARTNER, address: '0xp' };
      view.rerender();
      expect(mockNavigate).not.toHaveBeenCalled();

      await answer(1, withCapability(false));
      expect(mockNavigate).toHaveBeenCalledWith('/denied', { replace: true });
    });

    it('does not redirect after a switch from a legacy Partner to a VipPartner the API grants the capability', async () => {
      mockSession = { role: UserRole.PARTNER, address: '0xp' };
      const view = renderPartnerGuard('/denied');

      mockSession = { role: 'VipPartner', address: '0xv' };
      view.rerender();
      // The refusal for the legacy Partner session comes late, for a session left behind: it must not send the
      // VipPartner away.
      await answer(0, withCapability(false));
      await answer(1, withCapability(true));
      expect(mockNavigate).not.toHaveBeenCalled();
    });

    it.each([
      ['a Partner-like caller (attributed)', true],
      ['an Admin-like caller (not attributed)', false],
    ])('does not navigate for %s the API grants the capability', async (_label, attributes) => {
      mockSession = { role: UserRole.USER, address: '0x1' };
      renderPartnerGuard();
      await answer(0, withCapability(true, attributes));
      expect(mockNavigate).not.toHaveBeenCalled();
    });

    it('navigates when the API reports the capability as not available', async () => {
      mockSession = { role: UserRole.PARTNER, address: '0x1' };
      renderPartnerGuard('/denied');
      await answer(0, withCapability(false));
      expect(mockNavigate).toHaveBeenCalledWith('/denied', { replace: true });
      expect(mockNavigate).toHaveBeenCalledTimes(1);
    });

    it('navigates when the API answer carries no capability', async () => {
      mockSession = { role: UserRole.PARTNER, address: '0x1' };
      renderPartnerGuard();
      await answer(0, { kyc: { level: 50 } });
      expect(mockNavigate).toHaveBeenCalledWith('/', { replace: true });
    });

    // A denied account drops the sign-in target that brought it here, so no later sign-in leads back into a page
    // that sends it away again (no loop), and the denial itself sets no new target.
    it('drops the sign-in target of this page when the signed-in user is denied', async () => {
      mockRedirectPath = '/partner/onboarding-fee';
      renderPartnerGuard('/denied');
      await answer(0, withCapability(false));
      expect(mockSetRedirectPath).toHaveBeenCalledWith(undefined);
      expect(mockNavigate).toHaveBeenCalledWith('/denied', { replace: true });
      expect(mockNavigate).not.toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ setRedirect: true }));
    });

    it('consumes the sign-in target of this page when the signed-in user is allowed', async () => {
      mockRedirectPath = '/partner/onboarding-fee';
      renderPartnerGuard();
      expect(mockSetRedirectPath).not.toHaveBeenCalled();
      await answer(0, withCapability(true));
      expect(mockSetRedirectPath).toHaveBeenCalledWith(undefined);
      expect(mockNavigate).not.toHaveBeenCalled();
    });

    it("keeps another page's target (a KYC return) when the signed-in user is allowed", async () => {
      mockRedirectPath = '/kyc?code=1';
      renderPartnerGuard();
      await answer(0, withCapability(true));
      expect(mockSetRedirectPath).not.toHaveBeenCalled();
    });

    it('sends a signed-out visitor to /login, remembers this page and leaves the query behind', () => {
      mockIsLoggedIn = false;
      mockLocation = { pathname: '/partner/onboarding-fee', search: '?session=secret&mode=x' };
      renderPartnerGuard();
      expect(mockNavigate).toHaveBeenCalledWith(
        { pathname: '/login' },
        { setRedirect: true, replace: true, clearParams: ['session', 'mode'] },
      );
      expect(mockSetRedirectPath).not.toHaveBeenCalled();
    });

    it('sends a signed-out visitor to /login also when a denied path is given', () => {
      mockIsLoggedIn = false;
      renderPartnerGuard('/denied');
      expect(mockNavigate).toHaveBeenCalledWith(
        { pathname: '/login' },
        { setRedirect: true, replace: true, clearParams: [] },
      );
    });

    it('does not navigate while the user of the session is loading', () => {
      // The SDK's own user context holds a refusing user; the guard does not read it.
      mockUser = withCapability(false);
      renderPartnerGuard();
      expect(mockGetUser).toHaveBeenCalledTimes(1);
      expect(mockNavigate).not.toHaveBeenCalled();
    });

    it('does not navigate while the wallet is not initialised yet', () => {
      mockIsInitialized = false;
      mockIsLoggedIn = false;
      renderPartnerGuard();
      expect(mockNavigate).not.toHaveBeenCalled();
    });

    it('does not navigate while it is inactive', async () => {
      renderPartnerGuard('/', false);
      await answer(0, withCapability(false));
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
