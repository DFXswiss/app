import {
  SpinnerSize,
  StyledButton,
  StyledButtonColor,
  StyledButtonWidth,
  StyledLoadingSpinner,
} from '@dfx.swiss/react-components';
import { PropsWithChildren, ReactNode, useEffect, useRef } from 'react';
import { useSettingsContext } from 'src/contexts/settings.context';
import { HardwareKeyGate as Gate, HardwareKeyGateStep, useHardwareKeyGate } from 'src/hooks/hardware-key-gate.hook';
import { HardwareKeyLevel } from 'src/hooks/hardware-key.hook';
import { useLayoutOptions } from 'src/hooks/layout-config.hook';
import { HardwareKeyIllustration } from './hardware-key-illustration';

const NS = 'screens/hardware-key';

// Shows a staff screen only after the hardware-key proof. Until then it shows one guided screen per state, with
// the next step and without a dead end. When the proof runs out while the screen is open, the screen stays
// mounted (hidden) behind the gate, so the person continues where they were.
// proofFor: roles that need the proof on this screen even while the API does not require it yet.
export function HardwareKeyGate({ children, proofFor = [] }: PropsWithChildren<{ proofFor?: string[] }>): JSX.Element {
  const gate = useHardwareKeyGate(proofFor);
  const isOpen = gate.step === 'open';

  return (
    <>
      {(isOpen || gate.renewal) && (
        <div style={{ display: isOpen ? 'contents' : 'none' }} data-testid="hardware-key-gate-content">
          {isOpen && gate.keyPending && <PendingKeyNotice fingerprint={gate.fingerprint} />}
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

// Stage 1: the session is proven with a key that still waits for the approval of an administrator. The staff screen
// opens; this notice says that the approval is still open and gives the code the administrator compares.
function PendingKeyNotice({ fingerprint }: { fingerprint?: string }): JSX.Element {
  const { translate } = useSettingsContext();
  const t = (key: string) => translate(NS, key);

  return (
    <div
      role="status"
      className="w-full max-w-md mx-auto mb-4 flex flex-col gap-2 rounded bg-dfxGray-300 px-4 py-3 text-left"
      data-testid="hardware-key-pending-notice"
    >
      <p className="text-sm font-semibold text-dfxBlue-800">{t('Your YubiKey is waiting for approval')}</p>
      <p className="text-sm text-dfxBlue-800">
        {t(
          'You can already work with it. An administrator still has to confirm that it belongs to you. Read them the code below.',
        )}
      </p>
      {fingerprint && <Fingerprint label={t('Code of your YubiKey')} value={fingerprint} />}
    </div>
  );
}

function GateLayout(): null {
  const { translate } = useSettingsContext();
  useLayoutOptions({ title: translate(NS, 'Staff sign-in'), backButton: false });
  return null;
}

interface StepContent {
  title: string;
  text: string;
  busy?: boolean;
  plugged?: boolean;
  details?: ReactNode;
  primary?: { label: string; onClick: () => void };
  secondary?: { label: string; onClick: () => void };
}

function useStepContent(gate: Gate): StepContent | undefined {
  const { translate } = useSettingsContext();
  const t = (key: string, params?: Record<string, string>) => translate(NS, key, params);
  const fingerprint = gate.fingerprint && <Fingerprint label={t('Code of your YubiKey')} value={gate.fingerprint} />;
  const registerAnother = { label: t('Register another YubiKey'), onClick: gate.register };

  switch (gate.step as Exclude<HardwareKeyGateStep, 'open'>) {
    case 'checking':
      return undefined;

    case 'confirm':
      return {
        title: t('Confirm with your YubiKey'),
        text: gate.renewal
          ? t('Your YubiKey confirmation runs out soon. Confirm again to keep working. Your page stays as it is.')
          : t('For the staff area, your sign-in needs your YubiKey. Plug it in and confirm.'),
        primary: { label: t('Confirm with YubiKey'), onClick: gate.confirm },
      };

    case 'working':
      return {
        title: t('Checking your YubiKey'),
        text: t('This takes a few seconds. You do not need to do anything.'),
        busy: true,
        plugged: true,
      };

    case 'helper-missing':
      return {
        title: t('The DFX YubiKey app is not running'),
        text: t(
          'Your computer needs the DFX YubiKey app to confirm your sign-in. Start it, or ask DFX IT to install it. This page checks again by itself.',
        ),
        details: (
          <p className="text-sm text-dfxGray-800">
            {t('If your browser asks whether this page may access apps on this device, allow it.')}
          </p>
        ),
        primary: { label: t('Check again'), onClick: gate.retry },
      };

    case 'key-missing':
      return {
        title: t('Plug in your YubiKey'),
        text: t('Plug your YubiKey into this computer. The sign-in continues by itself.'),
      };

    case 'register':
      return {
        title: t('Register this YubiKey'),
        text:
          gate.level === HardwareKeyLevel.REGISTERED
            ? t(
                'Your account has no YubiKey yet. Register the YubiKey that is plugged in. You can work with it at once; an administrator then confirms that it is yours.',
              )
            : t(
                'Your account has no YubiKey yet. Register the YubiKey that is plugged in. An administrator then confirms that it is yours.',
              ),
        plugged: true,
        primary: { label: t('Register this YubiKey'), onClick: gate.register },
      };

    case 'registering':
      return {
        title: t('Registering your YubiKey'),
        text: t('This takes a few seconds. You do not need to do anything.'),
        busy: true,
        plugged: true,
      };

    case 'pending': {
      const otherKey =
        gate.fingerprint != null && gate.helperFingerprint != null && gate.fingerprint !== gate.helperFingerprint;
      return {
        title: t('Waiting for approval'),
        text: t(
          'Your YubiKey is registered. An administrator now has to confirm that it belongs to you. Read them the code below. The sign-in continues by itself as soon as it is approved.',
        ),
        plugged: true,
        details: (
          <>
            {fingerprint}
            {otherKey && (
              <p className="text-sm text-dfxGray-800">
                {t('The YubiKey plugged in is not the one waiting for approval.')}
              </p>
            )}
          </>
        ),
        secondary: otherKey
          ? { label: t('Register the plugged-in YubiKey instead'), onClick: gate.register }
          : undefined,
      };
    }

    case 'rejected':
      return {
        title: t('Your YubiKey was not approved'),
        text: t(
          'An administrator did not approve this YubiKey. Please contact a DFX administrator. You can also register another YubiKey.',
        ),
        details: fingerprint,
        primary: registerAnother,
      };

    case 'revoked':
      return {
        title: t('Your YubiKey was blocked'),
        text: t(
          'This YubiKey can no longer be used, for example because it was reported lost. Please contact a DFX administrator. You can also register another YubiKey.',
        ),
        details: fingerprint,
        primary: registerAnother,
      };

    case 'wrong-key':
      return {
        title: t('This is not your registered YubiKey'),
        text: t(
          'The YubiKey plugged in is not the one registered for your account. Plug in your registered YubiKey. The sign-in continues by itself.',
        ),
        details: gate.fingerprint && (
          <Fingerprint label={t('Code of your registered YubiKey')} value={gate.fingerprint} />
        ),
        primary: { label: t('Check again'), onClick: gate.confirm },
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
        case 'already-registered':
          return {
            title: t('This YubiKey is already registered'),
            text: t(
              'This YubiKey is already registered and cannot be registered again. Use another YubiKey or contact a DFX administrator.',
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

function Fingerprint({ label, value }: { label: string; value: string }): JSX.Element {
  return (
    <div className="w-full rounded bg-dfxGray-300 px-4 py-3 text-left">
      <p className="text-xs text-dfxGray-800">{label}</p>
      <code className="block break-all text-sm font-semibold text-dfxBlue-800 select-all">{value}</code>
    </div>
  );
}
