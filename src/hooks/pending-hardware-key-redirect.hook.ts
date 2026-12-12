import { useSessionContext } from '@dfx.swiss/react';
import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { FeatureFlags } from 'src/config/feature-flags';
import { useAppHandlingContext } from 'src/contexts/app-handling.context';
import { useWalletContext } from 'src/contexts/wallet.context';
import { carriesLogin } from 'src/util/deleted-address';
import {
  HARDWARE_KEY_ROUTE,
  HardwareKeyProofState,
  isHardwareKeyPath,
  isProofTarget,
} from 'src/util/hardware-key-session';
import { useNavigation } from './navigation.hook';
import { usePendingHardwareKeySession } from './pending-hardware-key-session.hook';

// Where a pending session wanted to go when the app sends it to the staff sign-in: the page it is on, with its query; on
// a sign-in page (/, /login, /login/mail, /login/wallet, /connect) the page that sent the person to sign in, if any. Only
// a path of this app that is no page of the staff sign-in is a target (isProofTarget). Undefined: the staff sign-in
// opens the staff home of the role.
export function pendingProofTarget(pathname: string, search: string, redirectPath?: string): string | undefined {
  const target = carriesLogin(pathname) ? redirectPath : `${pathname}${search}`;
  return isProofTarget(target) ? target : undefined;
}

// Sends a pending staff session (usePendingHardwareKeySession) to the staff sign-in from every page but the pages of
// the staff sign-in (/hardware-key and every path below it, isHardwareKeyPath), right after the sign-in as well, and
// gives it the page it wanted to open, which the staff sign-in opens after the proof (location state,
// HardwareKeyProofState). It waits for the wallet context, which applies a session of the link first. While the
// switch staffHardwareKey is off the staff sign-in answers 404, so nothing is sent there: the session stays on its page,
// where no screen re-mints its token either and the API refuses what needs the role.
export function usePendingHardwareKeyRedirect(): void {
  const pending = usePendingHardwareKeySession();
  const { isLoggedIn } = useSessionContext();
  const { isInitialized } = useWalletContext();
  const { redirectPath } = useAppHandlingContext();
  const { pathname, search } = useLocation();
  const { navigate } = useNavigation();

  // every page of the staff sign-in keeps a pending session: /hardware-key and every path below it
  const onStaffSignIn = isHardwareKeyPath(pathname);

  useEffect(() => {
    if (!FeatureFlags.staffHardwareKey || !pending || !isLoggedIn || !isInitialized || onStaffSignIn) return;
    const target = pendingProofTarget(pathname, search, redirectPath);
    const state: HardwareKeyProofState | undefined = target ? { hardwareKeyTarget: target } : undefined;
    navigate(HARDWARE_KEY_ROUTE, { replace: true, state });
  }, [pending, isLoggedIn, isInitialized, onStaffSignIn, pathname, search, redirectPath, navigate]);
}
