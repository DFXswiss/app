import { KycInfo, KycSession, useAuthContext, User, useUserContext } from '@dfx.swiss/react';
import { useEffect } from 'react';
import { useSessionUser } from 'src/contexts/session-user.context';

export interface CustomerUser {
  // The user whose capabilities decide the customer KYC gates; undefined while none of the current session's account is
  // known.
  user?: User;
  // Whether that answer is in: false while it is loading, true also when the session's own load found no user.
  isSettled: boolean;
}

// The user the customer KYC gates read (sanction hint, recommendations, support ticket form, limit request, account
// link). The SDK's user context keeps its user up to date within a session (verifyMail, reloadUser), so it is read while
// it belongs to the current session's account and SessionUserProvider has no newer one. When another account signed in on
// top of a signed-in session, the SDK keeps the previous account's user and loads no new one
// (src/contexts/session-user.context.tsx); then the answer SessionUserProvider loaded for the current session itself is
// read, so a gate neither decides on another account's data nor waits for an answer nobody fetches. It holds no access
// rule: the API decides, this only picks the newest answer of the right account.
export function useCustomerUser(): CustomerUser {
  const { user: sdkUser, isUserLoading } = useUserContext();
  const { session } = useAuthContext();
  const sessionUser = useSessionUser();

  const account = session?.account;
  const sdkAccount = (sdkUser as { accountId?: unknown } | undefined)?.accountId;
  if (account !== undefined && sdkAccount === account && !sessionUser.isNewest)
    return { user: sdkUser, isSettled: !isUserLoading };

  return { user: sessionUser.user, isSettled: sessionUser.isSettled === true && !sessionUser.isRefreshing };
}

// A KYC answer is loaded fresh, the customer user can be older: an approval after the login completes the KYC while the
// user's capabilities still say no. For each new KYC answer of the session's account that the user still contradicts, the
// user is asked for again; the provider loads it once per level and state of the steps (the level can rise without a
// step: set by staff, or stored after the last step), and again after a failed load.
export function useUserRefreshForKyc(info: KycInfo | KycSession | undefined, isContradicted: boolean): void {
  const { refreshUser } = useSessionUser();

  useEffect(() => {
    if (!info || !isContradicted) return;
    refreshUser?.(`${info.kycLevel}|${info.kycSteps.map((s) => `${s.name}:${s.status}`).join(',')}`);
  }, [info, isContradicted]);
}
