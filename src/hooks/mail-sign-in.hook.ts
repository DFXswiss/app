import { useApi, useAuth } from '@dfx.swiss/react';
import { useCallback, useMemo } from 'react';

// the answer of the code request as the SDK types it (the secret for the code exchange)
type MailLoginCode = Awaited<ReturnType<ReturnType<typeof useAuth>['requestMailLoginCode']>>;

export interface MailSignInInterface {
  /** POST auth/mail: sends the sign-in mail with its link. */
  signInWithMail: (
    mail: string,
    redirectUri: string | undefined,
    recommendationCode: string | undefined,
    wallet: string | undefined,
    inviteKey?: string,
  ) => Promise<void>;
  /** POST auth/mail with withCode: also sends a 6-digit code and returns the secret for its exchange. */
  requestMailLoginCode: (
    mail: string,
    redirectUri: string | undefined,
    recommendationCode: string | undefined,
    wallet: string | undefined,
    inviteKey?: string,
  ) => Promise<MailLoginCode>;
}

// The mail sign-in of the SDK cannot send the key of a pending invite (`inviteKey` of AuthMailDto,
// DFXswiss/backend#6886). A mail sign-in that carries one goes through the SDK's own `call` with the request of the SDK
// and the key; every other one stays the SDK's.
export function useMailSignIn(): MailSignInInterface {
  const { call } = useApi();
  const { signInWithMail: sdkSignInWithMail, requestMailLoginCode: sdkRequestMailLoginCode } = useAuth();

  const signInWithMail = useCallback(
    (
      mail: string,
      redirectUri: string | undefined,
      recommendationCode: string | undefined,
      wallet: string | undefined,
      inviteKey?: string,
    ): Promise<void> =>
      inviteKey
        ? call<void>({
            url: 'auth/mail',
            method: 'POST',
            data: { mail, redirectUri, recommendationCode, wallet, inviteKey },
          })
        : sdkSignInWithMail(mail, redirectUri, recommendationCode, wallet),
    [call, sdkSignInWithMail],
  );

  const requestMailLoginCode = useCallback(
    (
      mail: string,
      redirectUri: string | undefined,
      recommendationCode: string | undefined,
      wallet: string | undefined,
      inviteKey?: string,
    ): Promise<MailLoginCode> =>
      inviteKey
        ? call<MailLoginCode>({
            url: 'auth/mail',
            method: 'POST',
            data: { mail, redirectUri, recommendationCode, wallet, withCode: true, inviteKey },
            token: false,
          })
        : sdkRequestMailLoginCode(mail, redirectUri, recommendationCode, wallet),
    [call, sdkRequestMailLoginCode],
  );

  return useMemo(() => ({ signInWithMail, requestMailLoginCode }), [signInWithMail, requestMailLoginCode]);
}
