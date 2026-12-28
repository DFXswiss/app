import { useAuthContext, useSessionContext } from '@dfx.swiss/react';
import { useEffect, type JSX } from 'react';
import { useLocation } from 'react-router-dom';
import { HardwareKeyGate } from 'src/components/hardware-key/hardware-key-gate';
import { useWalletContext } from 'src/contexts/wallet.context';
import { useNavigation } from 'src/hooks/navigation.hook';
import { RealunitAccess, useRealunitAccess } from 'src/hooks/realunit-access.hook';
import { HARDWARE_KEY_ROLES, hardwareKeyTarget } from 'src/util/hardware-key-session';
import { isRealunitAreaVisible } from 'src/util/realunit-capability.util';

// The first staff screen of each DFX staff role, where the staff sign-in leads after the proof: a landing only, each
// screen keeps its own capability guard. The RealUnit dashboard is no entry here: it is the landing of a session whose
// own role has none, decided by the API's capability (below). Marketing has none either: the API opens no staff screen
// to it (no canOpenSupportDashboard), so a landing there would only bounce.
export const STAFF_HOME: Record<string, string> = {
  Admin: '/sitemap',
  Compliance: '/compliance',
  Support: '/support/dashboard',
};

// The staff sign-in: the hardware-key gate on its own, for a person who signed in at the root (/), and where the app
// sends every pending staff session (usePendingHardwareKeyRedirect). A staff session proves its key here even while the
// API does not require it yet. After the proof it opens the page the pending session wanted to open (location state
// HardwareKeyProofState), else the staff area of the role; without one the RealUnit dashboard when the API grants it to
// the proven session (or holds it back only for the staff KYC clearance, which the dashboard then leads to), else the
// root (/).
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
  const access = useRealunitAccess();
  // the landing waits for the capabilities of the proven session; a target of its own does not
  const target = hardwareKeyTarget(state) ?? staffHome(session?.role, access);

  useEffect(() => {
    if (!isInitialized) return;
    // navigate returns a Promise since React Router 7: an effect must not return it, React would call it as cleanup
    if (!isLoggedIn) {
      navigate('/login', { setRedirect: true });
      return;
    }
    if (target) navigate(target, { replace: true });
  }, [isInitialized, isLoggedIn, target, navigate]);

  return null;
}

// undefined: not decided yet, the capabilities of this session are still loading
function staffHome(role: string | undefined, access: RealunitAccess): string | undefined {
  const home = role ? STAFF_HOME[role] : undefined;
  if (home) return home;
  if (access.state === 'loading') return undefined;
  return access.state === 'ready' && isRealunitAreaVisible(access.capabilities.dashboard) ? '/realunit' : '/';
}
