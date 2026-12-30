import { SpinnerSize, StyledButton, StyledButtonWidth, StyledLoadingSpinner } from '@dfx.swiss/react-components';
import { PropsWithChildren, ReactNode, useEffect, useRef, type JSX } from 'react';
import { useSettingsContext } from 'src/contexts/settings.context';
import { HardwareKeyGate as Gate, HardwareKeyGateStep, useHardwareKeyGate } from 'src/hooks/hardware-key-gate.hook';
import { useLayoutOptions } from 'src/hooks/layout-config.hook';
import { useNavigation } from 'src/hooks/navigation.hook';
import { HardwareKeyIllustration } from './hardware-key-illustration';

const NS = 'screens/hardware-key';

// The API's switch hardwareKeyLogin decides whether the proof is required (status `required`); the app has no switch of
// its own for it. While the API requires the hardware-key proof (or the session's role is in proofFor), a staff screen
// opens after the proof, and also when a later hardware-key call answers that this session needs no proof
// (HardwareKeyNotRequired, e.g. a user who lost the covered role). A staff session without a proof first waits for the
// status answer; the screen opens once it says no proof is needed or the status route answers 404 (an API without the
// hardware-key routes). It opens at once, without a request, only for a proven token, a token the API cleared before,
// a non-staff session or no session; an expired staff token gets the session-expired step. While the
// proof is pending the gate shows one guided screen per state, with the next step and without a dead end. When the
// proof runs out while the screen is open, the screen stays mounted (hidden) behind the gate, so the person continues
// where they were.
// proofFor: roles that need the proof on this screen even while the API does not require it yet.
export function HardwareKeyGate({ children, proofFor = [] }: PropsWithChildren<{ proofFor?: string[] }>): JSX.Element {
  const gate = useHardwareKeyGate(proofFor);
  const isOpen = gate.step === 'open';

  return (
    <>
      {(isOpen || gate.renewal) && (
        <div style={{ display: isOpen ? 'contents' : 'none' }} data-testid="hardware-key-gate-content">
          {children}
        </div>
      )}
      {!isOpen && (
        <>
          {!gate.renewal && <GateLayout />}
          <GateScreen gate={gate} />
        </>
      )}
    </>
  );
}

function GateLayout(): null {
  const { translate } = useSettingsContext();
  useLayoutOptions({ title: translate(NS, 'Staff sign-in') });
  return null;
}

// The screens on which the hint of an outdated helper ("... so this step uses your browser") is true: the WebAuthn
// screens of the registration the helper could not do (the registration, the confirmation of an account with a WebAuthn
// key, a cancelled touch, a touched YubiKey that is no key of the account) and an error of that step. Not 'unsupported'
// (its own text names the setup, the browser cannot be used), not 'session-expired', not the busy screens ('working',
// 'touch'), and not the helper's own screens: the helper path clears the flag.
const HELPER_OUTDATED_STEPS: HardwareKeyGateStep[] = ['register', 'confirm', 'cancelled', 'wrong-key', 'error'];

interface StepContent {
  title: string;
  text: string;
  busy?: boolean;
  plugged?: boolean;
  details?: ReactNode;
  // at most one action per screen: the sign-in never offers a second button (owner decision 2026-12-12); the
  // confirmation has none, its prompt starts by itself
  primary?: { label: string; onClick: () => void };
}

function useStepContent(gate: Gate): StepContent | undefined {
  const { translate } = useSettingsContext();
  const t = (key: string, params?: Record<string, string>) => translate(NS, key, params);
  const allowApps = (
    <p className="text-sm text-dfxGray-800">
      {t('If your browser asks whether this page may access apps on this device, allow it.')}
    </p>
  );
  // A further YubiKey (a replacement after a lost one, a second key) is added on its own page, never on the sign-in of
  // an account with a registered key (owner decision 2026-12-12): its screens only name that page.
  const furtherKey = <FurtherKeyHint />;
  // a renewal: the proof runs out while the staff screen stays open behind the gate (its waiting and its touch screen)
  const renewalHint = gate.renewal ? (
    <p className="text-sm text-dfxGray-800" data-testid="hardware-key-renewal">
      {t('Your YubiKey confirmation runs out soon. Your page stays as it is.')}
    </p>
  ) : undefined;

  switch (gate.step as Exclude<HardwareKeyGateStep, 'open'>) {
    case 'checking':
      return undefined;

    case 'working':
      return {
        title: t('Checking your YubiKey'),
        text: t('This takes a few seconds. You do not need to do anything.'),
        busy: true,
        plugged: true,
      };

    case 'key-missing':
      return {
        title: t('Plug in your YubiKey'),
        text: t('Plug your YubiKey into this computer. The sign-in continues by itself.'),
      };

    case 'confirm':
      // shown only while the page is not in front (hidden, or its window not focused): the YubiKey prompt of the browser
      // starts by itself as soon as it is, without a button. A click into the page focuses its window. The key does not
      // start with 'Plug in your YubiKey.': i18next splits keys at '.' and would stop at that other key, the English text
      // would show in every language
      return {
        title: t('Confirm with your YubiKey'),
        text: t(
          'Plug in your YubiKey: the YubiKey prompt of your browser starts as soon as this page is in front. If nothing happens, click into this page.',
        ),
        details: renewalHint,
      };

    case 'register':
      // adding a YubiKey is always free: the first one of the account, or one for this browser when the account's
      // keys are set up for the DFX YubiKey app only. While the API's approval switch (hardwareKeyAdminApproval) is on,
      // the new YubiKey waits for an admin and signs in only after the approval: the text says so instead of a sign-in
      // right after
      return {
        title: t('Add your YubiKey'),
        text: gate.approvalRequired
          ? gate.accountHasKey
            ? t(
                'Your YubiKey is not added for this browser yet. Plug in your YubiKey, press the button and touch the YubiKey when it blinks. It is added to your account and opens the staff area only after a DFX administrator approved it.',
              )
            : t(
                'Your account has no YubiKey yet. Plug in your YubiKey, press the button and touch the YubiKey when it blinks. It opens the staff area only after a DFX administrator approved it.',
              )
          : gate.accountHasKey
            ? t(
                'Your YubiKey is not added for this browser yet. Plug in your YubiKey, press the button and touch the YubiKey when it blinks. It is added to your account and you are signed in right after.',
              )
            : t(
                'Your account has no YubiKey yet. Plug in your YubiKey, press the button and touch the YubiKey when it blinks. You are signed in right after.',
              ),
        plugged: true,
        primary: { label: t('Add this YubiKey'), onClick: gate.register },
      };

    case 'touch':
      return {
        title: t('Touch your YubiKey'),
        text: t('Touch the gold contact of your YubiKey now. Your browser may show its own window for this.'),
        busy: true,
        plugged: true,
        details: renewalHint,
      };

    case 'cancelled':
      return {
        title: t('The confirmation was cancelled'),
        // the sign-in starts its prompt by itself, which a browser may refuse to open without a click: one wording for
        // every cause. The registration is started by its button and keeps its own wording
        text: gate.cancelledRegistration
          ? t('The YubiKey was not touched in time, or the window of the browser was closed. Try again.')
          : t(
              'The YubiKey was not touched in time, the window of the browser was closed, or the browser did not open its window. Try again.',
            ),
        // the browser answers a YubiKey without a credential of the account like a cancelled prompt: after a sign-in
        // touch the screen names the page for a further YubiKey; after a cancelled first registration "Try again" adds
        // the YubiKey already. While the API's approval switch is on, a touch of a credential of the account that waits
        // for an admin ends the same way (the login options list only the credentials that count): when the keys of the
        // account list such a credential (gate.credentialWaits), one more sentence says so conditionally, never that the
        // YubiKey in use waits
        details: gate.cancelledRegistration ? undefined : (
          <>
            {gate.credentialWaits && (
              <p className="text-sm text-dfxGray-800" data-testid="hardware-key-credential-waits">
                {t(
                  'If you used a YubiKey you added recently, it opens the staff area only after a DFX administrator approved it.',
                )}
              </p>
            )}
            {furtherKey}
          </>
        ),
        primary: { label: t('Try again'), onClick: gate.retryTouch },
      };

    case 'wrong-key':
      return gate.mode === 'webauthn'
        ? {
            title: t('This is not your registered YubiKey'),
            text: t('The YubiKey you touched is not registered for your account. Use your registered YubiKey.'),
            // the page for a further YubiKey only for a credential the API answers HardwareKeyNotRegistered (no key of
            // this account; a key of another account is answered the same way, and that page then says it is
            // registered already); a revoked or rejected one would be refused there as well
            details: gate.addable ? furtherKey : undefined,
            primary: { label: t('Try again'), onClick: gate.confirm },
          }
        : {
            title: t('This is not your registered YubiKey'),
            text: t(
              'The YubiKey plugged in is not the one registered for your account. Plug in your registered YubiKey. The sign-in continues by itself.',
            ),
            // a YubiKey that is no key of the account is not added here (owner decision 2026-12-12); as above, the page
            // is named for a YubiKey that is no key of this account and for the account's own Pending YubiKey, which that
            // page activates (gate.addable), not for a revoked, rejected or registered-already one
            details: gate.addable ? furtherKey : undefined,
            primary: { label: t('Try again'), onClick: gate.retry },
          };

    case 'approval-pending':
      // only while the API's approval switch is on: the key is the account's, an admin has not approved it yet. The page
      // looks again by itself; after the approval the DFX YubiKey app signs in by itself, the browser asks for the touch
      return {
        title: t('Your YubiKey waits for approval by an admin'),
        text: t(
          'Your YubiKey is registered, but it opens the staff area only after a DFX administrator approved it. Ask an administrator to approve it. This page checks again by itself.',
        ),
        plugged: true,
        primary: { label: t('Check again'), onClick: gate.retry },
      };

    case 'unsupported':
      return {
        title: t('This browser cannot use your YubiKey'),
        // an outdated helper: the text names both ways out (this screen shows no hint below it), and the page does not
        // check again by itself
        text: gate.helperOutdated
          ? t(
              'Neither this browser nor the DFX YubiKey app on this computer can register your YubiKey. Set up the DFX YubiKey app again on this computer with setup-yubikey-ssh.sh --person, or use a current version of Chrome, Edge, Firefox or Safari. Then press "Check again".',
            )
          : t(
              'Neither the DFX YubiKey app nor this browser can confirm your sign-in. Start the DFX YubiKey app, or use a current version of Chrome, Edge, Firefox or Safari. This page checks again by itself.',
            ),
        details: allowApps,
        primary: { label: t('Check again'), onClick: gate.retry },
      };

    case 'session-expired':
      return {
        title: t('Please sign in again'),
        text: t('Your sign-in has run out. Sign in again; you will come back to this page.'),
        primary: { label: t('Sign in again'), onClick: gate.signInAgain },
      };

    case 'error':
      switch (gate.errorKind) {
        case 'registration':
          return {
            title: t('The YubiKey could not be registered'),
            text: t('This YubiKey could not be registered. It may not be set up for DFX yet. Please contact DFX IT.'),
            primary: { label: t('Try again'), onClick: gate.retry },
          };
        case 'not-yubikey':
          return {
            title: t('This is not a genuine YubiKey'),
            text: t(
              'Only a YubiKey can be used for the staff area. Other security keys and passkeys saved in a browser or on a phone are not accepted. Use your YubiKey.',
            ),
            primary: { label: t('Try again'), onClick: gate.retry },
          };
        case 'already-registered':
          // WebAuthn only (the helper path leads to the wrong-key screen instead): it can be the account's own YubiKey
          // whose registration answer got lost; "Try again" reads the status and leads to the touch screen of that key
          return {
            title: t('This YubiKey is already registered'),
            text: t(
              'If this YubiKey is your registered one, press "Try again" to sign in with it. Otherwise use another YubiKey or contact a DFX administrator.',
            ),
            primary: { label: t('Try again'), onClick: gate.retry },
          };
        case 'signature':
          return {
            title: t('The sign-in with your YubiKey did not go through'),
            text: t(
              'The confirmation of your YubiKey could not be checked. Try again. If it happens again, please contact DFX IT.',
            ),
            primary: { label: t('Try again'), onClick: gate.retry },
          };
        case 'helper-denied':
          return {
            title: t('The DFX YubiKey app refused the request'),
            text: t(
              'The DFX YubiKey app on this computer did not accept the request of this page. Try again. If it happens again, please contact DFX IT.',
            ),
            primary: { label: t('Try again'), onClick: gate.retry },
          };
        case 'blocked':
          return {
            title: t('The staff area is not available for your account'),
            text: t('Your account cannot use the staff area at the moment. Please contact a DFX administrator.'),
            primary: { label: t('Try again'), onClick: gate.retry },
          };
        default:
          return {
            title: t('Connection problem'),
            text: t(
              'The check could not be completed. Please check your internet connection. This page tries again by itself.',
            ),
            primary: { label: t('Try again'), onClick: gate.retry },
          };
      }
  }
}

// The page for a further YubiKey, named in words and as a link; no button adds a key on the sign-in.
const HARDWARE_KEY_ADD_PATH = '/hardware-key/add';

function FurtherKeyHint(): JSX.Element {
  const { translate } = useSettingsContext();
  const { navigate } = useNavigation();
  return (
    <p className="text-sm text-dfxGray-800" data-testid="hardware-key-further-key">
      {translate(
        NS,
        'Is this YubiKey not registered for your account yet, for example a replacement for a lost one? Add it first on the page:',
      )}{' '}
      <a
        href={HARDWARE_KEY_ADD_PATH}
        className="underline text-dfxBlue-800"
        onClick={(e) => {
          e.preventDefault();
          navigate(HARDWARE_KEY_ADD_PATH);
        }}
      >
        {translate(NS, 'Add a further YubiKey')}
      </a>
    </p>
  );
}

function GateScreen({ gate }: { gate: Gate }): JSX.Element {
  const { translate } = useSettingsContext();
  const content = useStepContent(gate);
  const headingRef = useRef<HTMLHeadingElement>(null);

  // every new state is announced: the heading takes the focus, so a screen reader reads it
  useEffect(() => {
    headingRef.current?.focus();
  }, [gate.step]);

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
      aria-labelledby="hardware-key-gate-title"
      aria-busy={content.busy === true}
      data-testid={`hardware-key-gate-${gate.step}`}
    >
      <HardwareKeyIllustration plugged={content.plugged} />
      <h2
        id="hardware-key-gate-title"
        ref={headingRef}
        tabIndex={-1}
        className="text-xl font-bold text-dfxBlue-800 outline-none"
      >
        {content.title}
      </h2>
      <p className="text-base text-dfxBlue-800">{content.text}</p>
      {content.details}
      {gate.helperOutdated && HELPER_OUTDATED_STEPS.includes(gate.step) && (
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
    </section>
  );
}
