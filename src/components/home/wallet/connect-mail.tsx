import { ApiError, Utils, Validations, useAuthContext, useSessionContext } from '@dfx.swiss/react';
import {
  Form,
  StyledButton,
  StyledButtonColor,
  StyledButtonWidth,
  StyledInput,
  StyledVerticalStack,
} from '@dfx.swiss/react-components';
import { useState, type JSX } from 'react';
import { useForm } from 'react-hook-form';
import { useLocation } from 'react-router-dom';
import { useAppParams } from 'src/hooks/app-params.hook';
import { useAppHandlingContext } from '../../../contexts/app-handling.context';
import { useSettingsContext } from '../../../contexts/settings.context';
import { useWalletContext } from '../../../contexts/wallet.context';
import { useMailSignIn } from '../../../hooks/mail-sign-in.hook';
import { useNavigation } from '../../../hooks/navigation.hook';
import { appOrigin } from '../../../util/app-origin';
import { walletParam } from '../../../util/app-param-names';
import { isPendingInviteOn } from '../../../util/pending-invite';
import { loginCallbackPath, loginRedirectParams, loginTarget } from '../../../util/login-redirect';
import { relativeUrl } from '../../../util/utils';
import { ConnectError, ConnectProps } from '../connect-shared';
import ConnectMailCode from './connect-mail-code';

interface FormData {
  mail: string;
}

interface CodeMode {
  mail: string;
  secret: string;
  requestedAt: number;
  // the key of the pending invite the code request carried
  inviteKey?: string;
}

const TOO_MANY_ATTEMPTS = 'Too many attempts. Please wait a moment and try again.';
const GENERIC_ERROR = 'Something went wrong. Please try again.';

export default function ConnectMail({ isConnect, onLogin, onCancel }: ConnectProps): JSX.Element {
  const { translate, translateError } = useSettingsContext();
  const { requestMailLoginCode, signInWithMail } = useMailSignIn();
  const { setSession } = useWalletContext();
  const { logout } = useSessionContext();
  const { navigate } = useNavigation();
  const { session } = useAuthContext();
  const { redirectPath, isWidget, widgetPersonalIban, inviteKeyForSignIn, inviteForSignIn, inviteRedeemed } =
    useAppHandlingContext();
  const { search, pathname } = useLocation();
  const appParams = useAppParams();
  const { recommendationCode } = appParams;
  // SEC-275: a mail sign-in that replaces a session (also an expired one; the code login logs it out at the end)
  // carries only this page load's own invitation, never one an earlier visit or the identity of that session stored
  const replacesSession = !isConnect && Boolean(session);
  const sentWallet = (): string | undefined =>
    walletParam({ wallet: appParams.wallet, invite: inviteForSignIn(replacesSession) });
  // the key of an invite the DFX API keeps (walletPendingInvite): the mail sign-in sends it as well, also when it starts
  // while the invite of the link is still being handed to the API
  const sentInviteKey = async (): Promise<string | undefined> =>
    isPendingInviteOn() ? inviteKeyForSignIn(replacesSession) : undefined;

  const [isLoading, setIsLoading] = useState(false);
  const [mailSent, setMailSent] = useState(false);
  const [codeMode, setCodeMode] = useState<CodeMode>();
  const [error, setError] = useState<string>();

  const mail = new URLSearchParams(search).get('user') || undefined;

  const win: Window = window;
  // Merge redirectPath with personal-iban from the widget attribute when embedded, otherwise from the page query.
  // Do not copy the entire live search — that would forward user=/arbitrary= into the magic link.
  // The origin is the app's own, not the embedding page's (the API only accepts the app's origins as login redirect).
  // Without a login target the callback goes to `/account` only when it has to carry the partner `redirect-uri`.
  const callbackParams = loginRedirectParams({ isWidget, widgetPersonalIban }, win.location.search);
  const callbackPath = loginCallbackPath(loginTarget(redirectPath, pathname), callbackParams);
  const redirectUri = callbackPath && `${appOrigin()}${relativeUrl({ path: callbackPath, params: callbackParams })}`;

  const {
    control,
    handleSubmit,
    formState: { isValid, errors },
  } = useForm<FormData>({
    mode: 'onTouched',
    defaultValues: { mail },
  });

  const rules = Utils.createRules({
    mail: [Validations.Required, Validations.Mail],
  });

  async function submit({ mail }: FormData): Promise<void> {
    setIsLoading(true);
    setError(undefined);
    const inviteKey = await sentInviteKey();
    if (isWidget) {
      // The code's validity starts when it is requested, not when the response arrives.
      const requestedAt = Date.now();
      requestMailLoginCode(mail, redirectUri, recommendationCode, sentWallet(), inviteKey)
        .then(({ secret }) => setCodeMode({ mail, secret, requestedAt, inviteKey }))
        .catch((error: ApiError) => setError(error.statusCode === 429 ? TOO_MANY_ATTEMPTS : GENERIC_ERROR))
        .finally(() => setIsLoading(false));
      return;
    }

    // The sign-in completes when the mail link is opened, also in another browser; a key this browser still holds then
    // is deleted at its next start, when the DFX API reports the invite as redeemed.
    signInWithMail(mail, redirectUri, recommendationCode, sentWallet(), inviteKey)
      .then(() => setMailSent(true))
      .catch((error: ApiError) => setError(error.message ?? 'Unknown error'))
      .finally(() => setIsLoading(false));
  }

  async function resendCode(mail: string): Promise<number> {
    const inviteKey = await sentInviteKey();
    const requestedAt = Date.now();
    const { secret } = await requestMailLoginCode(mail, redirectUri, recommendationCode, sentWallet(), inviteKey);
    setCodeMode({ mail, secret, requestedAt, inviteKey });
    return requestedAt;
  }

  async function completeLogin(accessToken: string): Promise<void> {
    if (!isConnect) await logout();
    await setSession(accessToken);
    // the code sign-in that carried the key has redeemed the invite on the DFX API: the device deletes the key
    if (codeMode?.inviteKey) inviteRedeemed(codeMode.inviteKey);
    onLogin();
    // Unlike the mail link, the code login completes without a page load, so the connect step has to be left here.
    onCancel();
  }

  function goBack() {
    onCancel();
    navigate({ pathname: '/' }, { clearParams: ['user'] });
  }

  return codeMode ? (
    <ConnectMailCode
      secret={codeMode.secret}
      requestedAt={codeMode.requestedAt}
      onResend={() => resendCode(codeMode.mail)}
      onSuccess={completeLogin}
      onBack={() => setCodeMode(undefined)}
    />
  ) : (
    <Form control={control} rules={rules} errors={errors} onSubmit={handleSubmit(submit)} translate={translateError}>
      <StyledVerticalStack gap={6} full center>
        {mailSent ? (
          <>
            <p className="text-dfxGray-700">
              {translate('screens/home', 'We have sent an email with further instructions to the address provided.')}
            </p>

            <StyledButton
              label={translate('general/actions', 'Back')}
              onClick={goBack}
              width={StyledButtonWidth.MIN}
              color={StyledButtonColor.STURDY_WHITE}
            />
          </>
        ) : (
          <>
            <StyledInput
              name="mail"
              autocomplete="email"
              type="email"
              label={translate('screens/kyc', 'Email address')}
              placeholder={translate('screens/kyc', 'example@mail.com')}
              disabled={isLoading}
              full
              smallLabel
            />

            <StyledButton
              type="submit"
              disabled={!isValid}
              label={translate('general/actions', 'Next')}
              onClick={handleSubmit(submit)}
              width={StyledButtonWidth.MIN}
              className="self-center dfx-wallet-primary-action"
              isLoading={isLoading}
            />

            {error && <ConnectError error={error} />}
          </>
        )}
      </StyledVerticalStack>
    </Form>
  );
}
