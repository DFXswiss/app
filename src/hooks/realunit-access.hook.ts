import { useSessionContext } from '@dfx.swiss/react';
import { useSessionUser } from 'src/contexts/session-user.context';
import { useWalletContext } from 'src/contexts/wallet.context';
import { RealunitCapabilities, realunitCapabilities } from 'src/util/realunit-capability.util';

// The RealUnit staff capabilities of the current session (src/util/realunit-capability.util.ts) with the state of their
// load: 'loading' until the app is initialized and the user of this very session has been answered (SessionUserProvider
// hands out no user of an earlier session, so nothing decides on stale data), 'loggedOut' without a session, 'ready'
// once the answer is in. A failed or empty answer is 'ready' with every capability off (fail closed).
export type RealunitAccessState = 'loading' | 'loggedOut' | 'ready';

export interface RealunitAccess {
  state: RealunitAccessState;
  capabilities: RealunitCapabilities;
}

export function useRealunitAccess(): RealunitAccess {
  const { isInitialized } = useWalletContext();
  const { isLoggedIn } = useSessionContext();
  const { user, isSettled } = useSessionUser();

  const capabilities = realunitCapabilities(user);
  if (!isInitialized) return { state: 'loading', capabilities };
  if (!isLoggedIn) return { state: 'loggedOut', capabilities };
  return { state: isSettled ? 'ready' : 'loading', capabilities };
}
