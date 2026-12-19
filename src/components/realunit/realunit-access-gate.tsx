import { SpinnerSize, StyledLoadingSpinner } from '@dfx.swiss/react-components';
import { PropsWithChildren, useEffect, type JSX } from 'react';
import { useNavigation } from 'src/hooks/navigation.hook';
import { useRealunitAccess } from 'src/hooks/realunit-access.hook';
import { RealunitArea, RealunitStaffPrerequisite } from 'src/util/realunit-capability.util';

// The route gate of every RealUnit staff screen (RealunitWorkspace, the layout of /realunit): it renders the screen only once the API granted its area to
// this session (src/util/realunit-capability.util.ts), so no screen starts its requests, or shows a form, for a session
// the API refuses.
// - While the capabilities of the session load: a spinner, no decision.
// - Signed out: the root (/), remembering this page for after the sign-in.
// - Held back by the staff KYC clearance: /staff-kyc-required, which explains and starts it (not remembered, as for
//   the API's STAFF_KYC_REQUIRED in useStaffErrorGuard: the page would only send the person back there).
// - Missing, denied or an unknown answer: the root (/), not remembered, so no later sign-in leads back here.
// The API's routes stay the authority: this gate only follows what the API says it would admit.
export function RealunitAccessGate({ area, children }: PropsWithChildren<{ area: RealunitArea }>): JSX.Element | null {
  const { state, capabilities } = useRealunitAccess();
  const { navigate } = useNavigation();
  const granted = capabilities[area];

  useEffect(() => {
    // navigate returns a Promise since React Router 7: an effect must not return it
    if (state === 'loggedOut') {
      navigate('/', { setRedirect: true });
    } else if (state === 'ready' && !granted.available) {
      navigate(granted.missingPrerequisite === RealunitStaffPrerequisite.STAFF_KYC ? '/staff-kyc-required' : '/', {
        replace: true,
      });
    }
  }, [state, granted.available, granted.missingPrerequisite, navigate]);

  if (state === 'loading') return <StyledLoadingSpinner size={SpinnerSize.LG} />;
  if (state !== 'ready' || !granted.available) return null;
  return <>{children}</>;
}
