import { KycInfo, KycSession, useAuthContext, User, useUserContext } from '@dfx.swiss/react';
import { useEffect, useMemo } from 'react';
import { useSessionUser } from 'src/contexts/session-user.context';

export interface CustomerUser {
  // The user whose capabilities decide the customer KYC gates; undefined while none of the current session's account is
  // known.
  user?: User;
  // Whether that answer is in: false while it is loading, true also when the session's own load found no user.
  isSettled: boolean;
}

// The user with every capability withheld: each reader of customer-kyc-capability.util.ts then takes the value it gives
// a missing capability, the one that grants nothing. Its other fields (KYC code, trading limit) stay.
function withoutCapabilities(user: User | undefined): User | undefined {
  return user && ({ ...user, capabilities: undefined } as User);
}

// The user the customer KYC gates read (sanction hint, recommendations, support ticket form, limit request, account
// link). The SDK's user context keeps its user up to date within a session (verifyMail, reloadUser), so it is read while
// it belongs to the current session's account and SessionUserProvider has no newer one. When another account signed in on
// top of a signed-in session, the SDK keeps the previous account's user and loads no new one
// (src/contexts/session-user.context.tsx); then the answer SessionUserProvider loaded for the current session itself is
// read, so a gate neither decides on another account's data nor waits for an answer nobody fetches. While the provider
// names its answer disputed, neither its answer nor the SDK's user is known to be the newest: the user is not settled (a
// reader waits as while loading, and refuses nothing) and grants nothing, until a load started after the dispute has
// answered; the provider tries a failed load of the dispute again. It holds no access rule: the API decides, this only
// picks the newest answer of the right account.
export function useCustomerUser(): CustomerUser {
  const { user: sdkUser, isUserLoading } = useUserContext();
  const { session } = useAuthContext();
  const sessionUser = useSessionUser();

  const account = session?.account;
  const sdkAccount = (sdkUser as { accountId?: unknown } | undefined)?.accountId;
  const isSdkOfAccount = account !== undefined && sdkAccount === account;

  const disputed = sessionUser.isDisputed ? (sessionUser.user ?? (isSdkOfAccount ? sdkUser : undefined)) : undefined;
  const withheld = useMemo(() => withoutCapabilities(disputed), [disputed]);
  if (sessionUser.isDisputed) return { user: withheld, isSettled: false };

  if (isSdkOfAccount && !sessionUser.isNewest) return { user: sdkUser, isSettled: !isUserLoading };

  // while the SDK loads the user of the session's account again, the user is not settled, also after a newer answer here
  const isSdkReloading = isSdkOfAccount && isUserLoading;
  return {
    user: sessionUser.user,
    isSettled: sessionUser.isSettled === true && !sessionUser.isRefreshing && !isSdkReloading,
  };
}

// The reason of a KYC answer: its level and the state of its steps (the level can rise or fall without a step: set by
// staff, or stored after the last step).
function kycReason(info: KycInfo | KycSession): string {
  return `${info.kycLevel}|${info.kycSteps.map((s) => `${s.name}:${s.status}`).join(',')}`;
}

// A KYC answer is loaded fresh, the customer user can be older, in both directions: an approval after the login completes
// the KYC while the user's capabilities still say no, and a downgrade (a step back in review, a lower level) leaves a
// user that still grants. The app compares no KYC level of its own, so it cannot tell which user agrees with the answer;
// while isNeeded, the user is asked for again once per KYC answer (and again after a failed load), and the answer tells
// whether a load that started after that request has answered. Until it has, what the user grants for this KYC answer is
// not confirmed: a failed load leaves it unconfirmed (fail closed), a later successful one decides. A change of the session
// (another address or role of the same account) drops the confirmation, so the same mounted KYC answer asks again for the
// new session, and the answer of that session's load confirms it. So does askAgain of the provider: when the handed-out
// user changes (a dispute and its answer, an answer that grants otherwise), and when the load of the reason failed and its
// wait is over, the same mounted KYC answer asks again, without a new visit.
export function useFreshUserForKyc(info: KycInfo | KycSession | undefined, isNeeded: boolean): boolean {
  const { refreshUser, confirmedReason, session, askAgain } = useSessionUser();
  const reason = info && kycReason(info);

  useEffect(() => {
    if (reason !== undefined && isNeeded) refreshUser?.(reason);
  }, [info, isNeeded, session, askAgain]);

  return reason !== undefined && confirmedReason === reason;
}
