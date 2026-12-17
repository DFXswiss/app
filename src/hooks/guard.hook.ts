import { useAuthContext, useSessionContext, useUserContext } from '@dfx.swiss/react';
import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { realunitDashboardRoles, realunitQuotesRoles } from '../config/realunit-dashboard-roles';
import { useAppHandlingContext } from '../contexts/app-handling.context';
import { useSessionUser } from '../contexts/session-user.context';
import { useWalletContext } from '../contexts/wallet.context';
import { loginReturnPath } from '../util/login-return';
import { onboardingFeeCapabilities } from '../util/onboarding-fee-capability.util';
import { staffSessionCapabilities } from '../util/staff-action-capability.util';
import { useNavigation } from './navigation.hook';
import { usePendingHardwareKeySession } from './pending-hardware-key-session.hook';

export function useAddressGuard(redirectPath = '/', isActive = true) {
  useSessionGuard(true, redirectPath, isActive);
}

export function useUserGuard(redirectPath = '/', isActive = true) {
  useSessionGuard(false, redirectPath, isActive);
}

export function useAdminGuard(redirectPath = '/', isActive = true) {
  useStaffAreaGuard('canOpenAdminArea', redirectPath, isActive);
}

export function useRealunitGuard(redirectPath = '/', isActive = true) {
  useUserRoleGuard(realunitDashboardRoles(), redirectPath, isActive);
}

export function useRealunitQuotesGuard(redirectPath = '/', isActive = true) {
  useUserRoleGuard(realunitQuotesRoles(), redirectPath, isActive);
}

export function useComplianceGuard(redirectPath = '/', isActive = true) {
  useStaffAreaGuard('canOpenComplianceArea', redirectPath, isActive);
}

export function useSupportDashboardGuard(redirectPath = '/', isActive = true) {
  useStaffAreaGuard('canOpenSupportDashboard', redirectPath, isActive);
}

export function useSupportStaffGuard(redirectPath = '/', isActive = true) {
  useStaffAreaGuard('canOpenSupportStaffArea', redirectPath, isActive);
}

export function useDebugQueryGuard(redirectPath = '/', isActive = true) {
  useStaffAreaGuard('canUseDebugQuery', redirectPath, isActive);
}

type StaffArea =
  | 'canOpenAdminArea'
  | 'canOpenComplianceArea'
  | 'canOpenSupportDashboard'
  | 'canOpenSupportStaffArea'
  | 'canUseDebugQuery';

// A staff page opens for whoever the API grants its area in the capabilities of the session's user
// (staff-action-capability.util.ts): the API decides, the app holds no role list for it. Logged out sends the visitor
// to `redirectPath` with the sign-in target kept, as before. Until the user of the current session is loaded (also
// after a switch of the session, see SessionUserProvider) the guard waits and decides nothing; a user without the
// capability, also one of an older API that does not send it, is sent to `redirectPath` (fail closed).
function useStaffAreaGuard(area: StaffArea, redirectPath: string, isActive: boolean) {
  const { isLoggedIn } = useSessionContext();
  const { isInitialized } = useWalletContext();
  const { user } = useSessionUser();
  const { navigate } = useNavigation();

  useEffect(() => {
    if (!isActive || !isInitialized) return;
    if (!isLoggedIn) {
      navigate(redirectPath, { setRedirect: true });
      return;
    }
    if (user && !staffSessionCapabilities(user)[area]) navigate(redirectPath, { setRedirect: true });
  }, [user, isLoggedIn, isInitialized, navigate, isActive]);
}

// The partner onboarding-fee screen is open to whoever the API grants the capability: the API
// decides, the app holds no role list for it. Logged out sends the visitor to the sign-in at once,
// which returns to this page after any sign-in (LOGIN_RETURN_PATHS); the address bar's query stays
// behind, so /login opens with its own defaults. The user of the current session without the
// capability is sent to `deniedPath` and the sign-in target is dropped, so no later sign-in leads back
// into a page that sends it away again. Until that user is loaded (also after a switch of the
// session, see SessionUserProvider) the guard waits and decides nothing. An allowed user consumes the
// target.
export function usePartnerOnboardingFeeGuard(deniedPath = '/', isActive = true) {
  const { isLoggedIn } = useSessionContext();
  const { isInitialized } = useWalletContext();
  const { user } = useSessionUser();
  const { redirectPath, setRedirectPath } = useAppHandlingContext();
  const { pathname, search } = useLocation();
  const { navigate } = useNavigation();

  useEffect(() => {
    if (!isActive || !isInitialized) return;
    if (!isLoggedIn) {
      navigate(
        { pathname: '/login' },
        { setRedirect: true, replace: true, clearParams: Array.from(new URLSearchParams(search).keys()) },
      );
      return;
    }
    if (!user) return;
    const target = loginReturnPath(redirectPath);
    if (target && target === loginReturnPath(pathname)) setRedirectPath(undefined);
    if (!onboardingFeeCapabilities(user).canManagePartnerOnboardingFee) navigate(deniedPath, { replace: true });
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

// A pending staff session has no address before its hardware-key proof, and /connect cannot give it one (it would only
// ask the API for another pending token): it is not sent there, but to the staff sign-in (usePendingHardwareKeyRedirect).
function useSessionGuard(requireActiveAddress: boolean, redirectPath: string, isActive: boolean) {
  const { isLoggedIn } = useSessionContext();
  const { session } = useAuthContext();
  const { isInitialized } = useWalletContext();
  const { navigate } = useNavigation();
  const pendingProof = usePendingHardwareKeySession();

  useEffect(() => {
    if (isActive && isInitialized) {
      if (!isLoggedIn) {
        navigate(redirectPath, { setRedirect: true });
      } else if (isLoggedIn && requireActiveAddress && !session?.address && !pendingProof) {
        navigate('/connect', { setRedirect: true });
      }
    }
  }, [session, isInitialized, isLoggedIn, navigate, isActive, pendingProof]);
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
