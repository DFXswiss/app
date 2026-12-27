import { useApi } from '@dfx.swiss/react';
import { useCallback, useMemo } from 'react';

/** The answer of POST auth/keyPair/challenge, as far as the page needs it. */
export interface KeyPairChallenge {
  challenge: string;
  /** The exact text to sign: its UTF-8 bytes, without a line feed at the end. */
  message: string;
}

export interface KeyPairLoginApi {
  /**
   * GET auth/invite/config: whether the DFX API offers the key pair login (its field `keyPairLogin`). An API that does
   * not have it yet answers without the field, which counts as not offered.
   */
  isKeyPairLoginOffered: () => Promise<boolean>;
  /** POST auth/keyPair/challenge: a single-use challenge for the public key. */
  requestKeyPairChallenge: (publicKey: string) => Promise<KeyPairChallenge>;
  /** POST auth/keyPair: the access token for the signed challenge. */
  signInWithKeyPair: (publicKey: string, challenge: string, signature: string) => Promise<string>;
}

// The routes are public and stand before every sign-in, so none sends the session.
export function useKeyPairLoginApi(): KeyPairLoginApi {
  const { call } = useApi();

  const isKeyPairLoginOffered = useCallback(
    (): Promise<boolean> =>
      call<{ keyPairLogin?: unknown } | undefined>({ url: 'auth/invite/config', method: 'GET', token: false }).then(
        (answer) => answer?.keyPairLogin === true,
      ),
    [call],
  );

  const requestKeyPairChallenge = useCallback(
    (publicKey: string): Promise<KeyPairChallenge> =>
      call<KeyPairChallenge>({ url: 'auth/keyPair/challenge', method: 'POST', data: { publicKey }, token: false }),
    [call],
  );

  const signInWithKeyPair = useCallback(
    (publicKey: string, challenge: string, signature: string): Promise<string> =>
      call<{ accessToken: string }>({
        url: 'auth/keyPair',
        method: 'POST',
        data: { publicKey, challenge, signature },
        token: false,
      }).then(({ accessToken }) => accessToken),
    [call],
  );

  return useMemo(
    () => ({ isKeyPairLoginOffered, requestKeyPairChallenge, signInWithKeyPair }),
    [isKeyPairLoginOffered, requestKeyPairChallenge, signInWithKeyPair],
  );
}
