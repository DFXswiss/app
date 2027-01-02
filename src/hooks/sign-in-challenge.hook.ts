import { ApiError, CallConfig, SignIn, useApi, useAuth } from '@dfx.swiss/react';
import type { AuthWalletType } from '@dfx.swiss/react/dist/definitions/auth';
import { useCallback, useMemo } from 'react';
import {
  AddToAccount,
  AddToAccountRefused,
  addToAccountRefusal,
  readAddressKnown,
  sessionAccount,
} from '../util/login-address.util';
import { retriedRead, SIGN_MESSAGE_RETRY_DELAYS_MS } from '../util/retried-read.util';

/**
 * The answer of `GET auth/signMessage`: the static sign message and, from an API that issues one, the single-use
 * sign-in challenge with its expiry (DFXswiss/backend#6214). The same shape as `SignMessage` of DFXswiss/packages#294.
 */
export interface SignInfo {
  message: string;
  challenge?: string;
  challengeExpiryDate?: string;
}

/**
 * A custodial Lightning login (LNURL, LNDHUB or a Lightning address) proves the account with the signature it stored
 * at sign-up: the API compares the pasted signature with that stored one, which was made over the static message
 * (DFXswiss/backend#6214, `isLightningSharedSecret`). Such an address signs the static message and sends no challenge.
 * A Lightning node id (LNNID) signs cryptographically and takes the challenge like every other address.
 */
export function signsStaticMessage(address: string): boolean {
  return /^(LNURL|LNDHUB)/i.test(address) || /^\S+@\S+\.\S+$/.test(address);
}

// The body of a sign-in the SDK cannot send (see useSignInChallenge).
interface SignInRequest {
  address: string;
  signature: string;
  key?: string;
  specialCode?: string;
  wallet?: string;
  walletId?: number;
  usedRef?: string;
  walletType?: AuthWalletType;
  recommendationCode?: string;
  language?: string;
  challenge?: string;
  inviteKey?: string;
  accountId?: number;
}

export interface SignInChallengeInterface {
  /**
   * `withoutSession` leaves the open session out of the request. `isCurrent` is the caller's check of its sign-in: once
   * it says no, the read is not asked again and ends with its last failure. `leavesSession` sends the read with the open
   * session and leaves the stored session as it is, whatever the answer.
   */
  getSignInfo: (
    address: string,
    withoutSession?: boolean,
    isCurrent?: () => boolean,
    leavesSession?: boolean,
  ) => Promise<SignInfo>;
  /**
   * Whether the DFX API knows the address, proven by the signature over its login message. It leaves the open session out,
   * opens none, and rejects when the API gives no clear answer.
   */
  addressKnown: (address: string, signature: string) => Promise<boolean>;
  authenticate: (
    address: string,
    signature: string,
    key: string | undefined,
    specialCode: string | undefined,
    wallet: string | undefined,
    usedRef: string | undefined,
    walletType: AuthWalletType | undefined,
    recommendationCode: string | undefined,
    language: string | undefined,
    challenge: string | undefined,
    inviteKey?: string,
    withoutSession?: boolean,
    addTo?: AddToAccount,
    leavesSession?: boolean,
    isCurrent?: () => boolean,
  ) => Promise<string>;
}

// `send` makes the one request, with the account and the session of `addTo`; the SDK neither clears the open session nor
// sends the request again on a 401 of it.
async function addToAccount(send: () => Promise<SignIn>, { accountId, isCurrent }: AddToAccount): Promise<string> {
  // The last moment before the request: another tab, a logout or another sign-in may have changed the session.
  if (!isCurrent()) throw new AddToAccountRefused('session-changed', false);

  const answer = await send().catch((e: ApiError) => {
    const reason = addToAccountRefusal(e);
    throw reason ? new AddToAccountRefused(reason, true) : e;
  });

  // An API that does not know the field could answer for another account: that session is not taken over.
  if (sessionAccount(answer.accessToken) !== accountId) throw new AddToAccountRefused('session-changed', true);
  // The customer signed in elsewhere or out meanwhile: the newer state stays.
  if (!isCurrent()) throw new AddToAccountRefused('session-changed', false);
  return answer.accessToken;
}

// Leaves the open session out; a 401 neither clears nor repeats it (the wallet locks when the DFX session ends).
const WITHOUT_SESSION = { token: false, skipAuthHandling: true } as const;

// A request of a sign-in goes with the open session and leaves the stored session as it is, whatever the answer: a 401
// neither clears it nor sends the request again with a session that was renewed meanwhile.
const LEAVES_SESSION = { skipAuthHandling: true } as const;

// The one bridge of the app's sign-in calls. What `useAuth()` of @dfx.swiss/react covers goes through it: the status of an
// address (`addressStatus`) and `POST auth` with the open session or with `accountId` and the token of that account
// (`authenticate`, both of DFXswiss/packages#468). Four requests the SDK has no parameter for stay here, over its `call`:
// - `GET auth/signMessage`: `getSignInfo` of the SDK cannot leave the open session out, and it puts the address into the URL
//   without encoding it;
// - `POST auth` without the open session from the start (`withoutSession`);
// - `POST auth` with the key of a pending invite (`inviteKey`, DFXswiss/backend#6886);
// - `POST auth` that leaves the stored session as it is (`leavesSession`): the SDK's sign-in takes that option only
//   together with an account.
export function useSignInChallenge(): SignInChallengeInterface {
  const { call } = useApi();
  const { addressStatus, authenticate: sdkAuthenticate } = useAuth();

  // A read, so one failed answer (a network error or a 5xx) does not end the sign-in: it is asked
  // again after 1, 2 and 4 seconds, never after a refusal (retried-read.util.ts). Each try gets a config of its own,
  // since the SDK writes the session's token into the one it is given. The repeats end as soon as the caller's sign-in
  // is no longer the current one (`isCurrent`).
  const getSignInfo = useCallback(
    (
      address: string,
      withoutSession?: boolean,
      isCurrent?: () => boolean,
      leavesSession?: boolean,
    ): Promise<SignInfo> =>
      retriedRead(
        () =>
          call<SignInfo>({
            url: `auth/signMessage?address=${encodeURIComponent(address)}`,
            method: 'GET',
            ...(withoutSession ? WITHOUT_SESSION : leavesSession ? LEAVES_SESSION : undefined),
          }),
        { isCurrent, delays: SIGN_MESSAGE_RETRY_DELAYS_MS },
      ),
    [call],
  );

  const addressKnown = useCallback(
    async (address: string, signature: string): Promise<boolean> =>
      readAddressKnown(await addressStatus(address, signature)),
    [addressStatus],
  );

  // The sign-in with the signed challenge, sent unchanged, or without one over the static message; resolves to the
  // access token. `withoutSession` sends it without the current session from the start (the request of the 409 repeat):
  // the DFX API would otherwise add a new address to the account of that session (the passkey wallet's sign-in that
  // replaces another account's session or renews its own after a merge, passkey-dfx-account.ts).
  // `addTo` adds the address to exactly the account the customer was shown, or fails (AddToAccountRefused): it goes with
  // that account's own token and id, only while that session is still open, and is never repeated without the session,
  // which would open a separate account.
  // `leavesSession` sends the request of the SDK's own sign-in (the same address, body, session and repeat after a 409)
  // and leaves the stored session as it is, whatever the answer. `isCurrent` is the caller's check of its sign-in, asked
  // before the repeat after a 409: once it says no, that repeat is not sent.
  const authenticate = useCallback(
    (
      address: string,
      signature: string,
      key: string | undefined,
      specialCode: string | undefined,
      wallet: string | undefined,
      usedRef: string | undefined,
      walletType: AuthWalletType | undefined,
      recommendationCode: string | undefined,
      language: string | undefined,
      challenge: string | undefined,
      inviteKey?: string,
      withoutSession?: boolean,
      addTo?: AddToAccount,
      leavesSession?: boolean,
      isCurrent?: () => boolean,
    ): Promise<string> => {
      if (!inviteKey && (addTo || !(withoutSession || leavesSession))) {
        const signIn = () =>
          sdkAuthenticate(
            address,
            signature,
            key,
            specialCode,
            wallet,
            usedRef,
            walletType,
            recommendationCode,
            language,
            challenge,
            addTo?.accountId,
            addTo?.token,
          );
        return addTo ? addToAccount(signIn, addTo) : signIn().then(({ accessToken }) => accessToken);
      }

      const data: SignInRequest = {
        address,
        signature,
        key,
        usedRef,
        specialCode,
        walletType,
        recommendationCode,
        language,
      };

      // a numeric wallet is the wallet's id, any other one its name (as in the SDK)
      if (wallet) {
        const walletId = parseInt(wallet);
        if (isNaN(walletId)) data.wallet = wallet;
        else data.walletId = walletId;
      }

      // as in the SDK: a challenge is sent only when there is one
      if (challenge) data.challenge = challenge;
      if (inviteKey) data.inviteKey = inviteKey;

      if (addTo) {
        const { accountId, token } = addTo;
        return addToAccount(
          () =>
            call<SignIn>({ url: 'auth', method: 'POST', data: { ...data, accountId }, token, skipAuthHandling: true }),
          addTo,
        );
      }

      const config: CallConfig = { url: 'auth', method: 'POST', data };
      if (withoutSession) config.token = false;
      if (leavesSession) config.skipAuthHandling = true;

      // like the SDK: a 409 for the current session is answered by a sign-in without it; a sign-in that is no longer
      // the current one by then sends nothing more and ends with the 409
      return call<SignIn>(config)
        .catch((e: ApiError) => {
          if (e.statusCode === 409 && (!isCurrent || isCurrent())) return call<SignIn>({ ...config, token: false });
          throw e;
        })
        .then(({ accessToken }) => accessToken);
    },
    [call, sdkAuthenticate],
  );

  return useMemo(() => ({ getSignInfo, addressKnown, authenticate }), [getSignInfo, addressKnown, authenticate]);
}
