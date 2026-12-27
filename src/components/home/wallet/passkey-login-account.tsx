import { useEffect, useRef, useState, type JSX } from 'react';
import { useSettingsContext } from '../../../contexts/settings.context';
import { useNavigation } from '../../../hooks/navigation.hook';
import { LOGIN_DEFAULT_TARGET } from '../../../util/login-redirect';
import { freshRedirectPath } from '../../../util/login-return';
import { useBusinessClient } from './passkey-business-history';
import { DfxReplaceNotConfirmed, usePasskeyDfxAccount } from './passkey-dfx-account';
import { PASSKEY_ERROR_FALLBACK } from './passkey-error-text';
import { passkeyMessage, PASSKEY_LOGIN_HEADING, PASSKEY_RETRY } from './passkey-host';
import { PasskeyFlowButton, PasskeyFlowFrame, PasskeyFlowNotice } from './passkey-login-frame';
import { linkAfterDfxLogin } from './passkey-login-link';
import PasskeyReplaceSessionSheet from './passkey-replace-session-sheet';
import { getOpenPasskey, type OpenPasskey } from './passkey-session';

type Step = 'signing-in' | 'asking' | 'declined' | 'failed';

interface PasskeyLoginAccountProps {
  session: OpenPasskey;
  // The page came through an invitation link that this sign-in has to carry (usePasskeyDfxAccount).
  invitation?: boolean;
  // Where this login leads, read by the screen (home.screen.tsx): the page that asked for it, else the page every login
  // leads to. Never a value of the URL.
  loginReturn: string;
  // The waiting view of the sign-in (ConnectPasskey), shown while the DFX sign-in runs.
  waiting: JSX.Element;
}

// The second half of /login/passkey: the passkey is open, and the DFX account signs in with its login address; then the
// tab goes on to `loginReturn`. The page shows no wallet. Over the live DFX session of another account it asks first
// (SEC-275), like every DFX sign-in of the wallet; Cancel there and a failure stay on this page with a button that tries
// again, without another passkey prompt. Leaving the page while the sign-in runs only drops the way on: a sign-in the DFX
// API already accepts still opens the session, as with every login. Mounted per open passkey (key: its token), so another passkey starts afresh.
export default function PasskeyLoginAccount({
  session,
  invitation,
  loginReturn,
  waiting,
}: PasskeyLoginAccountProps): JSX.Element {
  const { translate } = useSettingsContext();
  const { navigate } = useNavigation();
  const dfxAccount = usePasskeyDfxAccount(invitation);
  // The merged history's client (none while walletBusinessHistory is off), for the history grant at this DFX login.
  const businessClient = useBusinessClient().client;
  const [step, setStep] = useState<Step>('signing-in');
  const [error, setError] = useState(PASSKEY_ERROR_FALLBACK);
  const mounted = useRef(true);
  const running = useRef(false);
  // The newest target, read again after the sign-in: it may change meanwhile.
  const loginReturnRef = useRef(loginReturn);
  loginReturnRef.current = loginReturn;

  async function signIn(replaceConfirmed: boolean): Promise<void> {
    const keys = session.keys;
    if (running.current) return;
    if (!keys) {
      setStep('failed');
      return;
    }
    if (!replaceConfirmed && dfxAccount.replacesSession(keys)) {
      setStep('asking');
      return;
    }
    running.current = true;
    setStep('signing-in');
    try {
      await dfxAccount.connect(keys, replaceConfirmed);
    } catch (caught) {
      if (!mounted.current) return;
      // Another account signed in after the check above: asked about like one that was there before.
      if (caught instanceof DfxReplaceNotConfirmed) {
        setStep('asking');
        return;
      }
      setError(passkeyMessage(caught));
      setStep('failed');
      return;
    } finally {
      running.current = false;
    }
    // The screen went, or the passkey was locked or replaced meanwhile: this sign-in leads nowhere.
    if (!mounted.current || getOpenPasskey()?.token !== session.token) return;
    // The same history grant as at every DFX login of the wallet; it does not hold up the way on.
    linkAfterDfxLogin(dfxAccount, businessClient, session.token);
    // A target of LOGIN_RETURN_PATHS may have expired since the last render (the question or the sign-in took its time):
    // it counts as none then, as in passkeyLoginTarget of home.screen.tsx.
    const target = freshRedirectPath(loginReturnRef.current) ?? LOGIN_DEFAULT_TARGET;
    navigate(target, { replace: true });
  }

  useEffect(() => {
    mounted.current = true;
    void signIn(false);
    return () => {
      mounted.current = false;
    };
  }, []);

  if (step === 'signing-in') return waiting;

  if (step === 'asking') {
    return (
      <>
        {waiting}
        <PasskeyReplaceSessionSheet onContinue={() => void signIn(true)} onCancel={() => setStep('declined')} />
      </>
    );
  }

  const failed = step === 'failed';
  return (
    <PasskeyFlowFrame
      variant="start"
      actions={
        <PasskeyFlowButton
          tone="primary"
          label={translate('screens/home', failed ? PASSKEY_RETRY : 'Log in')}
          onClick={() => void signIn(false)}
        />
      }
    >
      {failed ? (
        <PasskeyFlowNotice tone="danger" body={translate('screens/home', error)} />
      ) : (
        <p className="text-center text-lg font-bold leading-[1.3] text-dfxBlue-800">
          {translate('screens/home', PASSKEY_LOGIN_HEADING)}
        </p>
      )}
    </PasskeyFlowFrame>
  );
}
