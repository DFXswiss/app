import { useAuthContext, User, useSessionContext, useUser } from '@dfx.swiss/react';
import { createContext, PropsWithChildren, useContext, useEffect, useState } from 'react';

// The API computes a user's capabilities from the role of the session that loads it. The SDK's user
// context loads the user again only when the login state flips: a switch of the session while logged
// in (another address of the account, a new login on top of the old one) keeps the user of the
// previous session, capabilities included, and its single loading flag cannot tell whose load is
// running. This provider therefore loads the user itself, once per session: the SDK's user fetch
// reads the session token when it is called, the answer is tagged with the session it was requested
// for, and only an answer for the current session is handed out. Until it arrived, after a failed
// load and after a switch, no user is handed out, so nothing decides on another session's data. It
// holds no access rule: the API decides, this only keeps the data of the right session.

interface SessionUserInterface {
  // The user loaded for the current session, undefined while it is not (yet) known.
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

interface SessionAnswer {
  key: string;
  // The SDK types an empty answer as undefined; it hands out no user.
  user?: User;
}

export function SessionUserProvider({ children }: PropsWithChildren): JSX.Element {
  const { session } = useAuthContext();
  const { isLoggedIn } = useSessionContext();
  const { getUser } = useUser();

  const key = isLoggedIn && session ? sessionIdentity(session) : undefined;
  const [answer, setAnswer] = useState<SessionAnswer>();

  useEffect(() => {
    // An answer of a session left behind no longer counts, also if that session comes back.
    setAnswer(undefined);
    if (key === undefined) return;

    // The request belongs to this session; the cleanup runs when the session changes (or the
    // provider goes), so a later answer of it is dropped.
    let isCurrent = true;
    getUser()
      .then((user) => {
        if (isCurrent) setAnswer({ key, user });
      })
      .catch(() => {
        // A failed load hands out no user; the next session change loads again.
      });
    return () => {
      isCurrent = false;
    };
  }, [key]);

  // The answer is checked against the session of this render too: in the render of a switch, before
  // the effect cleared it, the previous session's answer is already withheld.
  const value = { user: answer && answer.key === key ? answer.user : undefined };

  return <SessionUserContext.Provider value={value}>{children}</SessionUserContext.Provider>;
}
