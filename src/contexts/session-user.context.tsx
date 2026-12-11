import { useAuthContext, User, useSessionContext, useUserContext } from '@dfx.swiss/react';
import { createContext, PropsWithChildren, useContext, useEffect, useRef, useState } from 'react';

// The API computes a user's capabilities from the role of the session that loads it. The SDK loads
// the user again only when the login state flips: a switch of the session while logged in (another
// address of the account, a new login on top of the old one) keeps the user of the previous session,
// capabilities included. This provider closes that gap. It reloads the user whenever the identity of
// the session changes while logged in, and hands the user out only once a load that started after
// the change has finished with a new user. Until then it hands out no user, so nothing decides on the
// previous session's data. It holds no access rule: the API decides, this only keeps the data fresh.

interface SessionUserInterface {
  // The SDK user loaded for the current session, undefined while it is not (yet) known.
  user?: User;
}

const SessionUserContext = createContext<SessionUserInterface>({});

export function useSessionUser(): SessionUserInterface {
  return useContext(SessionUserContext);
}

// The fields of the session the API reads when it answers GET /v2/user.
export function sessionIdentity(session: { address?: string; user?: number; account: number; role: string }): string {
  return JSON.stringify([session.address, session.user, session.account, session.role]);
}

interface PendingLoad {
  key: string;
  userAtStart?: User;
  sawLoading: boolean;
}

export function SessionUserProvider({ children }: PropsWithChildren): JSX.Element {
  const { session } = useAuthContext();
  const { isLoggedIn } = useSessionContext();
  const { user, isUserLoading, reloadUser } = useUserContext();

  const key = isLoggedIn && session ? sessionIdentity(session) : undefined;

  // A user already loaded and at rest when the provider mounts belongs to the session it meets; any
  // other session met on mount is waited for like a login.
  const [loadedKey, setLoadedKey] = useState(() => (user && !isUserLoading ? key : undefined));
  const previousKeyRef = useRef(loadedKey);
  const pendingRef = useRef<PendingLoad>();

  useEffect(() => {
    const previousKey = previousKeyRef.current;
    previousKeyRef.current = key;
    if (key === previousKey) return;

    // The user of the session left behind no longer counts, also if that session comes back.
    setLoadedKey(undefined);
    pendingRef.current = undefined;
    if (key === undefined) return;

    pendingRef.current = { key, userAtStart: user, sawLoading: false };
    // A login (no previous session) is reloaded by the SDK itself; a switch while logged in is not.
    if (previousKey !== undefined) reloadUser();
  }, [key]);

  useEffect(() => {
    const pending = pendingRef.current;
    if (!pending) return;
    if (isUserLoading) {
      pending.sawLoading = true;
    } else if (pending.sawLoading && user && user !== pending.userAtStart) {
      pendingRef.current = undefined;
      setLoadedKey(pending.key);
    }
  }, [isUserLoading, user]);

  const value = { user: key !== undefined && loadedKey === key ? user : undefined };

  return <SessionUserContext.Provider value={value}>{children}</SessionUserContext.Provider>;
}
