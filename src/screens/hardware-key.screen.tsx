import { useAuthContext, useSessionContext } from '@dfx.swiss/react';
import { useEffect, type JSX } from 'react';
import { useLocation } from 'react-router-dom';
import { HardwareKeyGate } from 'src/components/hardware-key/hardware-key-gate';
import { realunitDashboardRoles } from 'src/config/realunit-dashboard-roles';
import { useWalletContext } from 'src/contexts/wallet.context';
import { useNavigation } from 'src/hooks/navigation.hook';
import { HARDWARE_KEY_ROLES, hardwareKeyTarget } from 'src/util/hardware-key-session';

// The first staff screen of each role, where the staff sign-in leads after the proof.
export const STAFF_HOME: Record<string, string> = {
  Admin: '/sitemap',
  Compliance: '/compliance',
  Support: '/support/dashboard',
  Marketing: '/support/dashboard',
  RealUnit: '/realunit',
};

// The staff sign-in: the hardware-key gate on its own, for a person who signed in on the home page, and where the app
// sends every pending staff session (usePendingHardwareKeyRedirect). A staff session proves its key here even while the
// API does not require it yet. After the proof it opens the page the pending session wanted to open (location state
// HardwareKeyProofState), else the staff area of the role; without a staff role it goes back to the home page.
export default function HardwareKeyScreen(): JSX.Element {
  return (
    <HardwareKeyGate proofFor={HARDWARE_KEY_ROLES}>
      <StaffHomeRedirect />
    </HardwareKeyGate>
  );
}

function StaffHomeRedirect(): null {
  const { session } = useAuthContext();
  const { isLoggedIn } = useSessionContext();
  const { isInitialized } = useWalletContext();
  const { navigate } = useNavigation();
  const { state } = useLocation();

  useEffect(() => {
    if (!isInitialized) return;
    // navigate returns a Promise since React Router 7: an effect must not return it, React would call it as cleanup
    if (!isLoggedIn) {
      navigate('/login', { setRedirect: true });
      return;
    }
    navigate(hardwareKeyTarget(state) ?? staffHome(session?.role), { replace: true });
  }, [isInitialized, isLoggedIn, session, navigate, state]);

  return null;
}

// The RealUnit dashboard follows realunitDashboardRoles(): a role it leaves out (RealUnit's own while the switch
// realUnitStaffRoleAccess is off) gets the home page instead of a dashboard that would send it away.
function staffHome(role: string | undefined): string {
  if (!role) return '/';
  const path = STAFF_HOME[role] ?? '/';
  return path === '/realunit' && !(realunitDashboardRoles() as string[]).includes(role) ? '/' : path;
}
