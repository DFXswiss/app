import { useAuthContext, UserRole, useSessionContext, useUserContext } from '@dfx.swiss/react';
import { useEffect } from 'react';
import { REALUNIT_DASHBOARD_ROLES, REALUNIT_QUOTES_ROLES } from '../config/realunit-dashboard-roles';
import { useSessionUser } from '../contexts/session-user.context';
import { useWalletContext } from '../contexts/wallet.context';
import { onboardingFeeCapabilities } from '../util/onboarding-fee-capability.util';
import { useNavigation } from './navigation.hook';

export function useAddressGuard(redirectPath = '/', isActive = true) {
  useSessionGuard(true, redirectPath, isActive);
}

export function useUserGuard(redirectPath = '/', isActive = true) {
  useSessionGuard(false, redirectPath, isActive);
}

export function useAdminGuard(redirectPath = '/', isActive = true) {
  useUserRoleGuard([UserRole.ADMIN], redirectPath, isActive);
}

export function useRealunitGuard(redirectPath = '/', isActive = true) {
  useUserRoleGuard(REALUNIT_DASHBOARD_ROLES, redirectPath, isActive);
}

export function useRealunitQuotesGuard(redirectPath = '/', isActive = true) {
  useUserRoleGuard(REALUNIT_QUOTES_ROLES, redirectPath, isActive);
}

export function useComplianceGuard(redirectPath = '/', isActive = true) {
  useUserRoleGuard([UserRole.ADMIN, UserRole.COMPLIANCE], redirectPath, isActive);
}

export const SUPPORT_DASHBOARD_ROLES = [UserRole.ADMIN, UserRole.COMPLIANCE, UserRole.SUPPORT, UserRole.MARKETING];

export function useSupportDashboardGuard(redirectPath = '/', isActive = true) {
  useUserRoleGuard(SUPPORT_DASHBOARD_ROLES, redirectPath, isActive);
}

export const SUPPORT_STAFF_ROLES = [UserRole.ADMIN, UserRole.COMPLIANCE, UserRole.SUPPORT];

export function useSupportStaffGuard(redirectPath = '/', isActive = true) {
  useUserRoleGuard(SUPPORT_STAFF_ROLES, redirectPath, isActive);
}

// The roles of the API's RoleGuard(UserRole.DEBUG) on POST support/debug: Debug and every role above it in the API's
// hierarchy. Debug and SuperAdmin are not members of UserRole of @dfx.swiss/react, but the API issues both, so they are
// named here by their string values (as in HARDWARE_KEY_ROLES of src/util/hardware-key-session.ts).
export const DEBUG_QUERY_ROLES: readonly string[] = ['Debug', 'Support', 'Compliance', 'Admin', 'SuperAdmin'];

export function useDebugQueryGuard(redirectPath = '/', isActive = true) {
  useUserRoleGuard(DEBUG_QUERY_ROLES, redirectPath, isActive);
}

// The roles of the API's hardware-key administration (GET hardwareKey, PUT hardwareKey/:id/approve|reject|revoke):
// Admin and SuperAdmin. SuperAdmin is not a member of UserRole of @dfx.swiss/react, but the API issues it, so it is
// named by its string value (as in DEBUG_QUERY_ROLES).
export const HARDWARE_KEY_ADMIN_ROLES: readonly string[] = [UserRole.ADMIN, 'SuperAdmin'];

export function useHardwareKeyAdminGuard(redirectPath = '/', isActive = true) {
  useUserRoleGuard(HARDWARE_KEY_ADMIN_ROLES, redirectPath, isActive);
}

// The partner onboarding-fee screen is open to whoever the API grants the capability: the API
// decides, the app holds no role list for it. Logged out sends the visitor away at once; the user of
// the current session without the capability is sent away too. Until that user is loaded (also after
// a switch of the session, see SessionUserProvider) the guard waits and decides nothing.
export function usePartnerOnboardingFeeGuard(redirectPath = '/', isActive = true) {
  const { isLoggedIn } = useSessionContext();
  const { isInitialized } = useWalletContext();
  const { user } = useSessionUser();
  const { navigate } = useNavigation();

  useEffect(() => {
    if (!isActive || !isInitialized) return;
    const denied = user && !onboardingFeeCapabilities(user).canManagePartnerOnboardingFee;
    if (!isLoggedIn || denied) navigate(redirectPath, { setRedirect: true });
  }, [user, isLoggedIn, isInitialized, navigate, isActive]);
}

// No default arguments here: every caller above is a public guard that already applies its own
// defaults and passes both values on, so defaults on this one would be unreachable branches.
function useUserRoleGuard(requiresUserRoles: readonly string[], redirectPath: string, isActive: boolean) {
  const { isLoggedIn } = useSessionContext();
  const { isInitialized } = useWalletContext();
  const { navigate } = useNavigation();
  const { session } = useAuthContext();

  useEffect(() => {
    if (isActive && isInitialized && (!isLoggedIn || (session && !requiresUserRoles.includes(session.role)))) {
      navigate(redirectPath, { setRedirect: true });
    }
  }, [session, isLoggedIn, isInitialized, navigate, isActive]);
}

function useSessionGuard(requireActiveAddress: boolean, redirectPath: string, isActive: boolean) {
  const { isLoggedIn } = useSessionContext();
  const { session } = useAuthContext();
  const { isInitialized } = useWalletContext();
  const { navigate } = useNavigation();

  useEffect(() => {
    if (isActive && isInitialized) {
      if (!isLoggedIn) {
        navigate(redirectPath, { setRedirect: true });
      } else if (isLoggedIn && requireActiveAddress && !session?.address) {
        navigate('/connect', { setRedirect: true });
      }
    }
  }, [session, isInitialized, isLoggedIn, navigate, isActive]);
}

export function useKycLevelGuard(minLevel: number, redirectPath = '/') {
  const { isInitialized } = useWalletContext();
  const { user, isUserLoading } = useUserContext();
  const { navigate } = useNavigation();

  useEffect(() => {
    if (user && !isUserLoading && isInitialized && user.kyc.level < minLevel) {
      navigate(redirectPath, { setRedirect: true });
    }
  }, [isInitialized, user, isUserLoading, navigate]);
}
