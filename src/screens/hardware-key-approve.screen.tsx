import { useAuthContext } from '@dfx.swiss/react';
import {
  SpinnerSize,
  StyledButton,
  StyledButtonColor,
  StyledButtonWidth,
  StyledLoadingSpinner,
} from '@dfx.swiss/react-components';
import { useEffect, useRef, type JSX } from 'react';
import { HardwareKeyIllustration } from 'src/components/hardware-key/hardware-key-illustration';
import { useSessionUser } from 'src/contexts/session-user.context';
import { useSettingsContext } from 'src/contexts/settings.context';
import { HardwareKeyApprove, useHardwareKeyApprove } from 'src/hooks/hardware-key-approve.hook';
import { useLayoutOptions } from 'src/hooks/layout-config.hook';
import { formatSwissDateTime } from 'src/util/utils';

const NS = 'screens/hardware-key';

interface StepAction {
  label: string;
  onClick: () => void;
  disabled?: boolean;
}

interface StepContent {
  title: string;
  text: string;
  busy?: boolean;
  plugged?: boolean;
  details?: string;
  primary?: StepAction;
  secondary?: StepAction;
}

// The page on which staff approve the YubiKey they registered on the dashboard, with a YubiKey that counts already
// (/hardware-key/approve). It serves the move of the staff pages to the dashboard and is removed later by an order of its
// own.
export default function HardwareKeyApproveScreen(): JSX.Element {
  const { translate } = useSettingsContext();
  useLayoutOptions({ title: translate(NS, 'Approve your YubiKey for the dashboard') });
  const approve = useHardwareKeyApprove();
  const content = useStepContent(approve);
  const headingRef = useRef<HTMLHeadingElement>(null);

  // every new state is announced: the heading takes the focus, so a screen reader reads it
  useEffect(() => {
    headingRef.current?.focus();
  }, [approve.step]);

  if (!content) {
    return (
      <div role="status" aria-label={translate('general/actions', 'Loading')} className="flex justify-center py-10">
        <StyledLoadingSpinner size={SpinnerSize.LG} />
      </div>
    );
  }

  return (
    <section
      className="flex flex-col items-center gap-5 w-full max-w-md mx-auto py-6 text-center"
      aria-labelledby="hardware-key-approve-title"
      aria-busy={content.busy === true}
      data-testid={`hardware-key-approve-${approve.step}`}
    >
      <HardwareKeyIllustration plugged={content.plugged} />
      <h2
        id="hardware-key-approve-title"
        ref={headingRef}
        tabIndex={-1}
        className="text-xl font-bold text-dfxBlue-800 outline-none"
      >
        {content.title}
      </h2>
      <div className="text-base text-dfxBlue-800">
        {/* always there, so that a screen reader announces the sentence the moment it appears */}
        <div role="status" className="font-bold">
          {approve.chosenLeft && (
            <p className="mb-5">
              {translate(NS, 'The YubiKey you chose no longer waits for approval. Nothing is chosen now.')}
            </p>
          )}
        </div>
        <p>{content.text}</p>
      </div>
      {approve.step === 'choose' && (
        <>
          <SignedInAccount />
          <KeyChoice approve={approve} />
        </>
      )}
      {content.details && <p className="text-sm text-dfxGray-800">{content.details}</p>}
      {content.busy && <StyledLoadingSpinner size={SpinnerSize.MD} />}
      {content.primary && (
        <StyledButton
          label={content.primary.label}
          onClick={content.primary.onClick}
          disabled={content.primary.disabled}
          width={StyledButtonWidth.FULL}
        />
      )}
      {content.secondary && (
        <StyledButton
          label={content.secondary.label}
          onClick={content.secondary.onClick}
          width={StyledButtonWidth.FULL}
          color={StyledButtonColor.STURDY_WHITE}
        />
      )}
    </section>
  );
}

// The account the approval counts for: its number is the one of the session, its e-mail address comes with the user the
// API answered for this same session, so after a change of the session nothing of the account before stays.
function SignedInAccount(): JSX.Element {
  const { translate } = useSettingsContext();
  const { session } = useAuthContext();
  const { user } = useSessionUser();

  return (
    <div className="w-full text-sm text-dfxGray-800" data-testid="hardware-key-approve-account">
      <p>{translate(NS, 'You are signed in with this account:')}</p>
      {user?.mail && <p className="text-base font-bold text-dfxBlue-800 break-all">{user.mail}</p>}
      <p>{translate(NS, 'DFX account {{account}}', { account: `${session?.account}` })}</p>
    </div>
  );
}

// The keys that wait, each with its code and the time of its registration. None is chosen for the person, also not a
// single one: the choice is part of the comparison.
function KeyChoice({ approve }: { approve: HardwareKeyApprove }): JSX.Element {
  const { translate } = useSettingsContext();

  return (
    <fieldset className="flex flex-col gap-3 w-full">
      <legend className="mb-2 w-full text-base font-bold text-dfxBlue-800">
        {translate(NS, 'Which registration do you want to approve?')}
      </legend>
      {approve.keys.map((key) => (
        <label
          key={key.id}
          className="flex items-center gap-4 w-full rounded-lg border border-dfxGray-300 bg-white p-4 text-left cursor-pointer"
        >
          <input
            type="radio"
            name="hardware-key-approve"
            className="h-5 w-5 shrink-0"
            checked={approve.chosen?.id === key.id}
            onChange={() => approve.choose(key)}
          />
          <span className="flex flex-col min-w-0">
            <span className="text-sm text-dfxGray-800">{translate(NS, 'Comparison code')}</span>
            <span className="font-mono text-lg font-bold text-dfxBlue-800 break-all">{key.comparisonCode}</span>
            <span className="text-sm text-dfxGray-800">
              {translate(NS, 'Registered on {{created}}', { created: formatSwissDateTime(key.created) })}
            </span>
          </span>
        </label>
      ))}
    </fieldset>
  );
}

// Which YubiKey the touch means (never the one that waits), and what each of two touches does.
function touchDetails(touch: HardwareKeyApprove['touch'], t: (key: string) => string): string {
  switch (touch) {
    case 'first':
      return t('First of two touches, with the YubiKey that you already use on this site: it signs you in.');
    case 'second':
      return t('Second touch, with the same YubiKey: it approves your new YubiKey.');
    default:
      return t('Use the YubiKey that you already use on this site, not the new one.');
  }
}

function useStepContent(approve: HardwareKeyApprove): StepContent | undefined {
  const { translate } = useSettingsContext();
  const t = (key: string) => translate(NS, key);
  const reload = { label: t('Check again'), onClick: approve.reload };
  const tryAgain = { label: t('Try again'), onClick: approve.tryAgain };
  const toList = { label: t('Back to the list'), onClick: approve.reload };
  const signInAgain = { label: t('Sign in again'), onClick: approve.signInAgain };

  switch (approve.step) {
    case 'checking':
      return undefined;

    case 'not-offered':
      return {
        title: t('This is not available at the moment'),
        text: t(
          'You cannot approve a YubiKey here yourself at the moment. If your new YubiKey waits for approval, ask a DFX administrator.',
        ),
      };

    case 'prove':
      return {
        title: t('First confirm who you are'),
        text: t(
          'To approve a new YubiKey, you first sign in with the YubiKey that you already use on this site. You will come back to this page.',
        ),
        plugged: true,
        primary: { label: t('Sign in with your YubiKey'), onClick: approve.prove },
      };

    case 'key-refused':
      return {
        title: t('The YubiKey you signed in with cannot approve another one'),
        text: t(
          'Sign in again with a YubiKey that a DFX administrator approved for this site. You will come back to this page.',
        ),
        details: t('If you have no such YubiKey, ask a DFX administrator to approve your new one.'),
        primary: signInAgain,
        secondary: reload,
      };

    case 'none':
      return {
        title: t('No registration waits for you'),
        text: t(
          'Register your YubiKey on the dashboard first. It then appears here by itself. If it does not, press "Check again".',
        ),
        primary: reload,
      };

    case 'choose':
      return {
        title: t('Compare the codes'),
        text: t('Compare the code here with the code the dashboard shows you. Both must be exactly the same.'),
        details: t(
          'Approve only a registration that you made yourself just now, and only when both codes are the same. If the codes differ, or you registered nothing, approve nothing and tell a DFX administrator.',
        ),
        primary: { label: t('Approve this YubiKey'), onClick: approve.confirm, disabled: !approve.chosen },
        // a newer registration may be missing here while the open connection of the list brings nothing
        secondary: reload,
      };

    case 'working':
      return {
        title: t('Checking your YubiKey'),
        text: t('This takes a few seconds. You do not need to do anything.'),
        busy: true,
        plugged: true,
      };

    case 'touch':
      return {
        title: t('Touch your YubiKey'),
        text: t('Touch the gold contact of your YubiKey now. Your browser may show its own window for this.'),
        details: touchDetails(approve.touch, t),
        busy: true,
        plugged: true,
      };

    case 'browser':
      return {
        title: t('Confirm in your browser'),
        text: t(
          'The DFX YubiKey app on this computer cannot confirm this approval, so this step uses your browser. Press the button and touch the YubiKey that you already use on this site twice: once to sign in, once to approve.',
        ),
        plugged: true,
        primary: { label: t('Confirm with two touches'), onClick: approve.confirmInBrowser },
        secondary: toList,
      };

    case 'cannot-confirm':
      return {
        title: t('This device cannot confirm the approval yet'),
        text: t(
          'Nothing was approved. Ask a DFX administrator to approve your YubiKey, or open this page on a device where you sign in by touching your YubiKey in the browser.',
        ),
        primary: toList,
      };

    case 'cancelled':
      return {
        title: t('The confirmation was cancelled'),
        text: t('The YubiKey was not touched in time, or the window of the browser was closed. Try again.'),
        details: t('Nothing was approved. If your YubiKey does not react here, ask a DFX administrator to approve it.'),
        primary: tryAgain,
        secondary: toList,
      };

    case 'wrong-key':
      return {
        title: t('This is not your registered YubiKey'),
        text: t('Nothing was approved. Use the YubiKey with which you sign in here, and try again.'),
        primary: tryAgain,
        secondary: toList,
      };

    case 'approved':
      return {
        title: t('Your YubiKey is approved'),
        text: t('It counts from now on. Go back to the dashboard: it continues by itself.'),
        details: approve.chosen && `${t('Comparison code')}: ${approve.chosen.comparisonCode}`,
        plugged: true,
      };

    case 'already-approved':
      return {
        title: t('This YubiKey is already approved'),
        text: t('There is nothing left to do here. Go back to the dashboard.'),
        secondary: toList,
      };

    case 'gone':
      return {
        title: t('This registration no longer exists'),
        text: t('Nothing was approved. Register your YubiKey on the dashboard again, then come back to this page.'),
        primary: toList,
      };

    case 'not-allowed':
      return {
        title: t('A DFX administrator has to approve this YubiKey'),
        text: t('You cannot approve it yourself. Please ask a DFX administrator.'),
        secondary: toList,
      };

    case 'session-expired':
      return {
        title: t('Please sign in again'),
        text: t('Your sign-in no longer counts for this step. Sign in again; you will come back to this page.'),
        primary: signInAgain,
      };

    case 'session-changed':
      return {
        title: t('Your sign-in changed in another tab'),
        text: t(
          'You signed in or out in another tab of this browser. Nothing was approved, and that change stays as it is. Load this page again to go on.',
        ),
        primary: { label: t('Load the page again'), onClick: approve.reloadPage },
      };

    case 'error':
      return {
        title: t('This step could not be completed'),
        text: t(
          'Please check your internet connection and try again. The list then shows which registrations still wait.',
        ),
        primary: { label: t('Try again'), onClick: approve.reload },
      };
  }
}
