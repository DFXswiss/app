import { useAuthContext, useSessionContext, useUserContext } from '@dfx.swiss/react';
import { useEffect, useRef, useState } from 'react';
import { AddToAccount, accountHint, canAddLoginAddress, sessionAccount } from '../util/login-address.util';
import { storedSessionToken } from '../util/stored-session';
import { useSignInChallenge } from './sign-in-challenge.hook';

/** The signed-in account a new login address may be added to, as it is when the customer is asked. */
export interface OpenAccount extends AddToAccount {
  /** Tells the customer which account it is, never in full (accountHint). */
  hint: string;
}

export interface LoginAddressInterface {
  /**
   * The open DFX account, when the DFX API lets it take a further login address. Undefined in every other case: no
   * session, another one stored by another tab, an account that is not loaded, a missing or malformed capability,
   * an account that cannot be named, or a session the API refused before.
   */
  openAccount: () => OpenAccount | undefined;
  /**
   * Resolves once `openAccount` can answer: while the SDK still loads the user of the open session (GET /v2/user, which it
   * requests at every login), at the end of that load, also a failed one, else at once. It requests nothing itself.
   */
  accountLoaded: () => Promise<void>;
  /**
   * Whether the DFX API knows the address. It opens no session, changes nothing and leaves the open session out: the
   * proof is the signature over the login message of the address. It rejects when the API gives no clear answer.
   */
  isAddressKnown: (address: string, sign: (message: string) => Promise<string>) => Promise<boolean>;
  /** The API refused to add an address to the account of this session: it is not offered for it again. */
  refuse: (account: AddToAccount) => void;
}

// It sends no request of its own: those of the sign-in are all in sign-in-challenge.hook.ts.
export function useLoginAddress(): LoginAddressInterface {
  const { getAuthToken } = useAuthContext();
  const { user, isUserLoading } = useUserContext();
  const { isLoggedIn } = useSessionContext();
  const { getSignInfo, addressKnown } = useSignInChallenge();
  const refused = useRef(new Set<string>());
  const waiting = useRef<(() => void)[]>([]);
  // The SDK starts to load the user in the effects of the render that signed in; this effect belongs to the same ones, so
  // `isUserLoading` says nothing before it ran.
  const [loadStarted, setLoadStarted] = useState(false);
  useEffect(() => setLoadStarted(isLoggedIn), [isLoggedIn]);

  // The open session, unless the API refused it before or another tab stored another one: this tab never loads the user
  // of that one.
  function openToken(): string | undefined {
    const token = getAuthToken();
    return token && !refused.current.has(token) && storedSessionToken() === token ? token : undefined;
  }

  function openAccount(): OpenAccount | undefined {
    const token = openToken();
    // the loaded user may still be the one of the session before
    if (!token || !user || user.accountId !== sessionAccount(token) || !canAddLoginAddress(user)) return undefined;
    const hint = accountHint(user);
    const isCurrent = () => getAuthToken() === token && storedSessionToken() === token;
    return hint ? { accountId: user.accountId, token, hint, isCurrent } : undefined;
  }

  function isAccountLoading(): boolean {
    if (!isLoggedIn || (loadStarted && !isUserLoading)) return false;
    const token = openToken();
    const account = token && sessionAccount(token);
    return account !== undefined && user?.accountId !== account;
  }

  function accountLoaded(): Promise<void> {
    return isAccountLoading() ? new Promise((resolve) => waiting.current.push(resolve)) : Promise.resolve();
  }

  useEffect(() => {
    if (!isAccountLoading()) waiting.current.splice(0).forEach((resolve) => resolve());
  });

  // false once the page that asks is gone: the read of the sign message is then not asked again
  const shown = useRef(true);
  useEffect(() => {
    shown.current = true;
    return () => {
      shown.current = false;
    };
  }, []);

  async function isAddressKnown(address: string, sign: (message: string) => Promise<string>): Promise<boolean> {
    const { message } = await getSignInfo(address, true, () => shown.current);
    return addressKnown(address, await sign(message));
  }

  return { openAccount, accountLoaded, isAddressKnown, refuse: ({ token }) => void refused.current.add(token) };
}
