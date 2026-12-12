import { useAuthContext, useSessionContext } from '@dfx.swiss/react';
import { useEffect } from 'react';
import { HardwareKeyGate } from 'src/components/hardware-key/hardware-key-gate';
import { REALUNIT_DASHBOARD_ROLES } from 'src/config/realunit-dashboard-roles';
import { useWalletContext } from 'src/contexts/wallet.context';
import { useNavigation } from 'src/hooks/navigation.hook';
import { HARDWARE_KEY_ROLES } from 'src/util/hardware-key-session';

// The first staff screen of each role, where the staff sign-in leads after the proof.
export const STAFF_HOME: Record<string, string> = {
  Admin: '/sitemap',
  Compliance: '/compliance',
  Support: '/support/dashboard',
  Marketing: '/support/dashboard',
  RealUnit: '/realunit',
};

// The staff sign-in: the hardware-key gate on its own, for a person who signed in on the home page. A staff session
// proves its key here even while the API does not require it yet. After the proof it opens the staff area of the
// role; without a staff role it goes back to the home page. The key gives the gate the identity of this route (as the
// key of the route element in App.tsx), so the proof never comes from a gate of another route.
export default function HardwareKeyScreen(): JSX.Element {
  return (
    <HardwareKeyGate key="hardware-key" proofFor={HARDWARE_KEY_ROLES}>
      <StaffHomeRedirect />
    </HardwareKeyGate>
  );
}

function StaffHomeRedirect(): null {
  const { session } = useAuthContext();
  const { isLoggedIn } = useSessionContext();
  const { isInitialized } = useWalletContext();
  const { navigate } = useNavigation();

  useEffect(() => {
    if (!isInitialized) return;
    if (!isLoggedIn) return navigate('/login', { setRedirect: true });
    navigate(staffHome(session?.role), { replace: true });
  }, [isInitialized, isLoggedIn, session, navigate]);

  return null;
}

// The RealUnit dashboard follows REALUNIT_DASHBOARD_ROLES: a role it leaves out (today RealUnit's own) gets the home
// page instead of a dashboard that would send it away.
function staffHome(role: string | undefined): string {
  if (!role) return '/';
  const path = STAFF_HOME[role] ?? '/';
  return path === '/realunit' && !(REALUNIT_DASHBOARD_ROLES as string[]).includes(role) ? '/' : path;
}
