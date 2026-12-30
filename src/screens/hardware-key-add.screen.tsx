import {
  SpinnerSize,
  StyledButton,
  StyledButtonColor,
  StyledButtonWidth,
  StyledLoadingSpinner,
} from '@dfx.swiss/react-components';
import { useEffect, useRef, type JSX } from 'react';
import { HardwareKeyIllustration } from 'src/components/hardware-key/hardware-key-illustration';
import { useSettingsContext } from 'src/contexts/settings.context';
import { HardwareKeyAdd, HardwareKeyAddStep, useHardwareKeyAdd } from 'src/hooks/hardware-key-add.hook';
import { useLayoutOptions } from 'src/hooks/layout-config.hook';

const NS = 'screens/hardware-key';

// The screens on which the hint of an outdated helper ("... so this step uses your browser") is true: the button of the
// WebAuthn registration, a cancelled touch and an error of that touch. Not 'unsupported' (its own text names the setup),
// not 'session-expired', not the busy screens ('touch', 'working') and not 'added'; a new probe ("Try again", "Check
// again") clears the flag.
const HELPER_OUTDATED_STEPS: HardwareKeyAddStep[] = ['start', 'cancelled', 'error'];

interface StepContent {
  title: string;
  text: string;
  busy?: boolean;
  plugged?: boolean;
  details?: string;
  primary?: { label: string; onClick: () => void };
  secondary?: { label: string; onClick: () => void };
}

// The page for a further YubiKey (/hardware-key/add): a replacement after a lost one, or a
// second key. It works with the pending session of the first factor as well as with a proven one; the sign-in itself
// (/hardware-key) offers only the confirmation with the registered YubiKey and names this page.
export default function HardwareKeyAddScreen(): JSX.Element {
  const { translate } = useSettingsContext();
  useLayoutOptions({ title: translate(NS, 'Add a further YubiKey') });
  const add = useHardwareKeyAdd();
  const content = useStepContent(add);
  const headingRef = useRef<HTMLHeadingElement>(null);

  // every new state is announced: the heading takes the focus, so a screen reader reads it
  useEffect(() => {
    headingRef.current?.focus();
  }, [add.step]);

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
      aria-labelledby="hardware-key-add-title"
      aria-busy={content.busy === true}
      data-testid={`hardware-key-add-${add.step}`}
    >
      <HardwareKeyIllustration plugged={content.plugged} />
      <h2
        id="hardware-key-add-title"
        ref={headingRef}
        tabIndex={-1}
        className="text-xl font-bold text-dfxBlue-800 outline-none"
      >
        {content.title}
      </h2>
      <p className="text-base text-dfxBlue-800">{content.text}</p>
      {content.details && <p className="text-sm text-dfxGray-800">{content.details}</p>}
      {add.helperOutdated && HELPER_OUTDATED_STEPS.includes(add.step) && (
        <p className="text-sm text-dfxGray-800" data-testid="hardware-key-helper-outdated">
          {translate(
            NS,
            'Your DFX YubiKey app is outdated and cannot register your YubiKey, so this step uses your browser. Set up the DFX YubiKey app again on this computer with setup-yubikey-ssh.sh --person.',
          )}
        </p>
      )}
      {content.busy && <StyledLoadingSpinner size={SpinnerSize.MD} />}
      {content.primary && (
        <StyledButton label={content.primary.label} onClick={content.primary.onClick} width={StyledButtonWidth.FULL} />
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

function useStepContent(add: HardwareKeyAdd): StepContent | undefined {
  const { translate } = useSettingsContext();
  const t = (key: string) => translate(NS, key);
  const tryAgain = { label: t('Try again'), onClick: add.retry };
  const toSignIn = { label: t('To the staff sign-in'), onClick: add.toSignIn };

  switch (add.step) {
    case 'checking':
      return undefined;

    case 'start':
      return {
        title: t('Add a further YubiKey'),
        text:
          add.mode === 'helper'
            ? t(
                'Add another YubiKey to your account, for example a replacement for a lost one. Plug in the new YubiKey and press the button. The DFX YubiKey app adds it, without a touch.',
              )
            : t(
                'Add another YubiKey to your account, for example a replacement for a lost one. Plug in the new YubiKey, press the button and touch the YubiKey when it blinks.',
              ),
        plugged: true,
        primary: { label: t('Add this YubiKey'), onClick: add.add },
        secondary: toSignIn,
      };

    case 'key-missing':
      return {
        title: t('Plug in the new YubiKey'),
        text: t('Plug the YubiKey you want to add into this computer. This page continues by itself.'),
        secondary: toSignIn,
      };

    case 'working':
      return {
        title: t('Adding your YubiKey'),
        text: t('This takes a few seconds. You do not need to do anything.'),
        busy: true,
        plugged: true,
      };

    case 'touch':
      return {
        title: t('Touch your YubiKey'),
        text: t('Touch the gold contact of your YubiKey now. Your browser may show its own window for this.'),
        busy: true,
        plugged: true,
      };

    case 'added':
      return {
        title: t('Your YubiKey is added'),
        // only while the API's approval switch (hardwareKeyAdminApproval) is on: the new YubiKey counts after an admin
        // approved it. A status without an answer leaves open whether it counts at once: the text says neither
        text: add.approvalPending
          ? t(
              'The new YubiKey is a key of your account now. It waits for approval by an admin and counts only after a DFX administrator approved it.',
            )
          : add.approvalUnknown
            ? t('The new YubiKey is a key of your account now. Sign in with it on the staff sign-in.')
            : add.mode === 'webauthn'
              ? t('The new YubiKey is a key of your account now and counts at once. You are signed in with it.')
              : t(
                  'The new YubiKey is a key of your account now and counts at once. Sign in with it on the staff sign-in.',
                ),
        details: t(
          'If you lost your old YubiKey, ask a DFX administrator to revoke it. Adding a new one does not revoke the old one.',
        ),
        plugged: true,
        primary: { label: t('Continue'), onClick: add.toSignIn },
      };

    case 'cancelled':
      return {
        title: t('The confirmation was cancelled'),
        text: t('The YubiKey was not touched in time, or the window of the browser was closed. Try again.'),
        primary: { label: t('Try again'), onClick: add.retryTouch },
        secondary: toSignIn,
      };

    case 'unsupported':
      return {
        title: t('This browser cannot use your YubiKey'),
        // an outdated helper: the text names both ways out (this screen shows no hint below it), and the page does not
        // check again by itself
        text: add.helperOutdated
          ? t(
              'Neither this browser nor the DFX YubiKey app on this computer can register your YubiKey. Set up the DFX YubiKey app again on this computer with setup-yubikey-ssh.sh --person, or use a current version of Chrome, Edge, Firefox or Safari. Then press "Check again".',
            )
          : t(
              'Neither the DFX YubiKey app nor this browser can add your YubiKey. Start the DFX YubiKey app, or use a current version of Chrome, Edge, Firefox or Safari. This page checks again by itself.',
            ),
        primary: { label: t('Check again'), onClick: add.retry },
      };

    case 'session-expired':
      return {
        title: t('Please sign in again'),
        text: t('Your sign-in has run out. Sign in again; you will come back to this page.'),
        primary: { label: t('Sign in again'), onClick: add.signInAgain },
      };

    case 'error':
      switch (add.errorKind) {
        case 'already-registered':
          return {
            title: t('This YubiKey is already registered'),
            text: t(
              'This YubiKey is already a key of your account or of another account, or a DFX administrator revoked or rejected it. If it is your registered YubiKey, sign in with it on the staff sign-in. Otherwise plug in another YubiKey.',
            ),
            primary: toSignIn,
            secondary: tryAgain,
          };
        case 'not-yubikey':
          return {
            title: t('This is not a genuine YubiKey'),
            text: t(
              'Only a YubiKey can be used for the staff area. Other security keys and passkeys saved in a browser or on a phone are not accepted. Use your YubiKey.',
            ),
            primary: tryAgain,
          };
        case 'not-staff':
          return {
            title: t('This page is for staff accounts'),
            text: t('Only a staff account adds a YubiKey. Your account holds no staff role.'),
          };
        case 'blocked':
          return {
            title: t('The staff area is not available for your account'),
            text: t('Your account cannot use the staff area at the moment. Please contact a DFX administrator.'),
            primary: tryAgain,
          };
        case 'helper-denied':
          return {
            title: t('The DFX YubiKey app refused the request'),
            text: t(
              'The DFX YubiKey app on this computer did not accept the request of this page. Try again. If it happens again, please contact DFX IT.',
            ),
            primary: tryAgain,
          };
        case 'registration':
          return {
            title: t('The YubiKey could not be added'),
            text: t('DFX did not add this YubiKey. Try again. If it happens again, please contact DFX IT.'),
            details: add.message,
            primary: tryAgain,
          };
        default:
          return {
            title: t('Connection problem'),
            text: t('The answer of DFX did not arrive. Please check your internet connection and try again.'),
            primary: tryAgain,
          };
      }
  }
}
