import { useAuthContext } from '@dfx.swiss/react';
import { readHardwareKeySession } from 'src/util/hardware-key-session';

// The session token is the pending account token of a staff account: the first factor, waiting for the hardware-key
// proof (claim hardwareKeyUser, role Account, no address). The API gives such a session no address before the proof,
// so nothing may try to "repair" it with another token (POST /v1/user/change, a custody token): the API answers with a
// pending token again, and a screen that waits for an address starts over, endlessly. Only the proof on the staff
// sign-in turns it into a session of the role (usePendingHardwareKeyRedirect). The session of the auth context changes
// with every new token, so every render reads the current one.
export function usePendingHardwareKeySession(): boolean {
  const { getAuthToken } = useAuthContext();
  return readHardwareKeySession(getAuthToken())?.pending === true;
}
