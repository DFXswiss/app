import type { KeyRing } from '@dfx.swiss/wallet';
import { useEffect, useRef, useState, type JSX } from 'react';
import { useSettingsContext } from '../../../contexts/settings.context';
import { useNavigation } from '../../../hooks/navigation.hook';
import { accountQuestion, needsAccountQuestion, type AccountQuestion } from './passkey-account-question';
import PasskeyAccountQuestionSheet from './passkey-account-question-sheet';
import { useBusinessClient } from './passkey-business-history';
import {
  DfxAddRefused,
  DfxReplaceNotConfirmed,
  usePasskeyDfxAccount,
  type DfxOpenAccount,
} from './passkey-dfx-account';
import { PASSKEY_ERROR_FALLBACK } from './passkey-error-text';
import { passkeyMessage, PASSKEY_LOGIN_HEADING, PASSKEY_RETRY } from './passkey-host';
import { PasskeyFlowButton, PasskeyFlowFrame, PasskeyFlowNotice } from './passkey-login-frame';
import { linkAfterDfxLogin } from './passkey-login-link';
import { getOpenPasskey, type OpenPasskey } from './passkey-session';

type Step = 'signing-in' | 'asking' | 'declined' | 'failed';

interface PasskeyLoginAccountProps {
  session: OpenPasskey;
  // The page came through an invitation link that this sign-in has to carry (usePasskeyDfxAccount).
  invitation?: boolean;
  // Reads where this login leads now (passkeyLoginTarget of home.screen.tsx): the page that asked for it, while it is
  // fresh, else the page every login leads to. Never a value of the URL. A wallet file reads no target itself.
  loginReturn: () => string;
  // The waiting view of the sign-in (ConnectPasskey), shown while the DFX sign-in runs.
  waiting: JSX.Element;
}

// The second half of /login/passkey: the passkey is open, and the DFX account signs in with its login address; then the
// tab goes on to the page `loginReturn` names. The page shows no wallet. Over the live DFX session of another account it asks first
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
  const [question, setQuestion] = useState<AccountQuestion>({ replaces: true });
  const [error, setError] = useState(PASSKEY_ERROR_FALLBACK);
  const mounted = useRef(true);
  const running = useRef(false);
  // The newest target, read again after the sign-in: it may change meanwhile.
  const loginReturnRef = useRef(loginReturn);
  loginReturnRef.current = loginReturn;
  // The newest DFX session: it may change while the page waits for DFX or for the customer.
  const dfxAccountRef = useRef(dfxAccount);
  dfxAccountRef.current = dfxAccount;

  function ask(next: AccountQuestion): void {
    setQuestion(next);
    setStep('asking');
  }

  function fail(message: string): void {
    setError(message);
    setStep('failed');
  }

  function cancel(): void {
    if (session.keys) dfxAccountRef.current.forgetRefusedAdd(session.keys);
    setStep('declined');
  }

  // Runs one request of the sign-in while the page waits; undefined once it failed, was refused or outlived the page.
  async function request<T>(task: () => Promise<T>): Promise<{ result: T } | undefined> {
    running.current = true;
    setStep('signing-in');
    try {
      return { result: await task() };
    } catch (caught) {
      if (!mounted.current) return undefined;
      // Another account signed in after the check: asked about like one that was there before.
      if (caught instanceof DfxReplaceNotConfirmed) {
        ask({ replaces: true });
        return undefined;
      }
      if (!(caught instanceof DfxAddRefused)) {
        fail(passkeyMessage(caught));
        return undefined;
      }
    } finally {
      running.current = false;
    }
    // The chosen account did not take the wallet: asked again as things stand now, with the reason. It never turns into
    // the separate account by itself (passkey-account-question.ts).
    await signIn();
    return undefined;
  }

  // Without an answer it asks first where there is something to ask. `answer`: the account of the question, or 'own' for
  // the wallet's own.
  async function signIn(answer?: DfxOpenAccount | 'own'): Promise<void> {
    const keys = session.keys;
    if (running.current) return;
    if (!keys) {
      setStep('failed');
      return;
    }
    if (!answer && needsAccountQuestion(dfxAccountRef.current, keys)) {
      const asked = await request(() => accountQuestion(() => dfxAccountRef.current, keys));
      if (!asked || !mounted.current) return;
      const { question: next, notice } = asked.result;
      if (next) return ask(next);
      if (notice) return fail(notice);
    }
    const dfx = dfxAccountRef.current;
    const done = await request(() =>
      answer && answer !== 'own'
        ? dfx.addToAccount(keys, answer)
        : dfx.connect(keys, answer === 'own' && question.replaces),
    );
    // It failed or asks again, the screen went, or the passkey was locked or replaced meanwhile: this sign-in leads
    // nowhere.
    if (!done || !mounted.current || getOpenPasskey()?.token !== session.token) return;
    // The same history grant as at every DFX login of the wallet; it does not hold up the way on.
    linkAfterDfxLogin(dfxAccount, businessClient, session.token);
    // Read only now: the target may have expired while the question or the sign-in took its time.
    const target = loginReturnRef.current();
    navigate(target, { replace: true });
  }

  useEffect(() => {
    mounted.current = true;
    void signIn();
    return () => {
      mounted.current = false;
    };
  }, []);

  if (step === 'signing-in') return waiting;

  if (step === 'asking') {
    return (
      <>
        {waiting}
        <PasskeyAccountQuestionSheet
          question={question}
          onAdd={() => void signIn(question.account)}
          onOwn={() => void signIn('own')}
          onCancel={cancel}
        />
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
          onClick={() => void signIn()}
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
