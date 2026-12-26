import { ApiError, CallConfig, useApi } from '@dfx.swiss/react';
import type { AuthWalletType } from '@dfx.swiss/react/dist/definitions/auth';
import { useCallback, useMemo } from 'react';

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
}

export interface SignInChallengeInterface {
  getSignInfo: (address: string) => Promise<SignInfo>;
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
  ) => Promise<string>;
}

// The released @dfx.swiss/react (1.11.0) returns only the static message of `auth/signMessage` and cannot send a
// challenge with the sign-in. Until the release of DFXswiss/packages#294 (`useAuth().getSignInfo` and the trailing
// `challenge` of `authenticate`), these two calls go through the SDK's own `call` with the request of that SDK change;
// with that release, `useAuth` replaces this hook. The SDK cannot send the key of a pending invite (`inviteKey`,
// DFXswiss/backend#6886) either, so a sign-in that carries one goes through this call too, with or without a challenge.
export function useSignInChallenge(): SignInChallengeInterface {
  const { call } = useApi();

  const getSignInfo = useCallback(
    (address: string): Promise<SignInfo> =>
      call<SignInfo>({ url: `auth/signMessage?address=${encodeURIComponent(address)}`, method: 'GET' }),
    [call],
  );

  // The sign-in with the signed challenge, sent unchanged, or without one over the static message; resolves to the
  // access token. `withoutSession` sends it without the current session from the start (the request of the 409 repeat):
  // the DFX API would otherwise add a new address to the account of that session (the passkey wallet's sign-in that
  // replaces another account's session or renews its own after a merge, passkey-dfx-account.ts).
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
    ): Promise<string> => {
      const data: SignInRequest = {
        address,
        signature,
        key,
        usedRef,
        specialCode,
        walletType,
        recommendationCode,
        language,
        challenge,
      };
      if (inviteKey) data.inviteKey = inviteKey;

      // a numeric wallet is the wallet's id, any other one its name (as in the SDK)
      if (wallet) {
        const walletId = parseInt(wallet);
        if (isNaN(walletId)) data.wallet = wallet;
        else data.walletId = walletId;
      }

      const config: CallConfig = withoutSession
        ? { url: 'auth', method: 'POST', data, token: false }
        : { url: 'auth', method: 'POST', data };

      // like the SDK: a 409 for the current session is answered by a sign-in without it
      return call<{ accessToken: string }>(config)
        .catch((e: ApiError) => {
          if (e.statusCode === 409) return call<{ accessToken: string }>({ ...config, token: false });
          throw e;
        })
        .then(({ accessToken }) => accessToken);
    },
    [call],
  );

  return useMemo(() => ({ getSignInfo, authenticate }), [getSignInfo, authenticate]);
}
