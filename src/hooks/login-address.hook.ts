import { useApi, useAuthContext, useUserContext } from '@dfx.swiss/react';
import { useRef } from 'react';
import {
  ADDRESS_STATUS_PATH,
  AddToAccount,
  AddressStatusRequest,
  accountHint,
  canAddLoginAddress,
  readAddressKnown,
  sessionAccount,
} from '../util/login-address.util';
import { storedSessionToken } from '../util/stored-session';
import { SignInfo } from './sign-in-challenge.hook';

/** The signed-in account a new login address may be added to, as it is when the customer is asked. */
export interface OpenAccount extends AddToAccount {
  /** Tells the customer which account it is, never in full (accountHint). */
  hint: string;
}

export interface LoginAddressInterface {
  /**
   * The open DFX account, when the DFX API lets it take a further login address. Undefined in every other case: no
   * session, another one stored by another tab, an account that is not loaded (yet), a missing or malformed capability,
   * an account that cannot be named, or a session the API refused before.
   */
  openAccount: () => OpenAccount | undefined;
  /**
   * Whether the DFX API knows the address. It opens no session, changes nothing and leaves the open session out: the
   * proof is the signature over the login message of the address. It rejects when the API gives no clear answer.
   */
  isAddressKnown: (address: string, sign: (message: string) => Promise<string>) => Promise<boolean>;
  /** The API refused to add an address to the account of this session: it is not offered for it again. */
  refuse: (account: AddToAccount) => void;
}

// The SDK has no function for these calls yet, so they go through its own `call`, as in sign-in-challenge.hook.ts.
export function useLoginAddress(): LoginAddressInterface {
  const { getAuthToken } = useAuthContext();
  const { user } = useUserContext();
  const { call } = useApi();
  const refused = useRef(new Set<string>());

  function openAccount(): OpenAccount | undefined {
    const token = getAuthToken();
    if (!token || refused.current.has(token)) return undefined;
    const isCurrent = () => getAuthToken() === token && storedSessionToken() === token;
    // the loaded user may still be the one of the session before
    if (!isCurrent() || !user || user.accountId !== sessionAccount(token) || !canAddLoginAddress(user))
      return undefined;
    const hint = accountHint(user);
    return hint ? { accountId: user.accountId, token, hint, isCurrent } : undefined;
  }

  async function isAddressKnown(address: string, sign: (message: string) => Promise<string>): Promise<boolean> {
    // Without the session, and a 401 neither clears nor repeats it (the wallet locks when the DFX session ends).
    const withoutSession = { token: false, skipAuthHandling: true } as const;
    const { message } = await call<SignInfo>({
      url: `auth/signMessage?address=${encodeURIComponent(address)}`,
      method: 'GET',
      ...withoutSession,
    });
    const data: AddressStatusRequest = { address, signature: await sign(message) };
    return readAddressKnown(await call<unknown>({ url: ADDRESS_STATUS_PATH, method: 'POST', data, ...withoutSession }));
  }

  return { openAccount, isAddressKnown, refuse: ({ token }) => void refused.current.add(token) };
}
