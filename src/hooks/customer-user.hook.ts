import { useAuthContext, User, useUserContext } from '@dfx.swiss/react';
import { useSessionUser } from 'src/contexts/session-user.context';

export interface CustomerUser {
  // The user whose capabilities decide the customer KYC gates; undefined while none of the current session's account is
  // known.
  user?: User;
  // Whether that answer is in: false while it is loading, true also when the session's own load found no user.
  isSettled: boolean;
}

// The user the customer KYC gates read (sanction hint, recommendations, support ticket form). The SDK's user context
// keeps its user up to date within a session (verifyMail, reloadUser), so it is read while it belongs to the current
// session's account. When another account signed in on top of a signed-in session, the SDK keeps the previous
// account's user and loads no new one (src/contexts/session-user.context.tsx); then the answer SessionUserProvider
// loaded for the current session itself is read, so a gate neither decides on another account's data nor waits for an
// answer nobody fetches. It holds no access rule: the API decides, this only picks the answer of the right account.
export function useCustomerUser(): CustomerUser {
  const { user: sdkUser, isUserLoading } = useUserContext();
  const { session } = useAuthContext();
  const sessionUser = useSessionUser();

  const account = session?.account;
  const sdkAccount = (sdkUser as { accountId?: unknown } | undefined)?.accountId;
  if (account !== undefined && sdkAccount === account) return { user: sdkUser, isSettled: !isUserLoading };

  return { user: sessionUser.user, isSettled: sessionUser.isSettled === true };
}
