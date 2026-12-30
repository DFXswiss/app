import { useContext, useEffect, useRef, useState, type JSX } from 'react';
import { useSettingsContext } from '../../../contexts/settings.context';
import { GlassDesignContext } from './passkey-glass/context';
import { passkeyExitGuideUrl } from './passkey-help-links';
import { PASSKEY_EXISTING } from './passkey-host';
import { PasskeyFlowButton, PasskeyFlowFrame, PasskeyMiniCard } from './passkey-login-frame';
import { normalizePasskeyWalletName, PASSKEY_WALLET_NAME_MAX, passkeyWalletNameError } from './passkey-wallet-name';

export const PASSKEY_WELCOME_HEADING = 'Welcome to your DFX Web Wallet';
export const PASSKEY_WELCOME_INTRO = 'We are now creating your new DFX Web Wallet, secured with a passkey.';
export const PASSKEY_WELCOME_WHAT = 'A passkey is a digital key that replaces passwords.';
export const PASSKEY_WELCOME_SECURE = 'You log in to your wallet only with this passkey. DFX never sees your keys.';
// Self-custody, informational only (gap analysis M-22): no question, no checkbox, no extra step and no reminder.
// Creating the wallet never requires or nags for a backup (product owner decision, DFXswiss/app#1763).
export const PASSKEY_WELCOME_CUSTODY = 'You alone hold your bitcoin. DFX can neither access it nor restore it.';
export const PASSKEY_WELCOME_WORDS = 'You can find your 12 recovery words at any time under Settings → Export.';
// The M-04 guide answers how to reach the funds with the 12 words; the help per loss case ("What happens if …") is
// M-17 and does not exist yet, so the link says what its page is.
export const PASSKEY_WELCOME_EXIT_LINK = 'How to open your wallet with your 12 words, without DFX';
// The glass design asks for the name only: the sentences above stay out of it (owner decision of 2026-12-30). The
// recovery words and the guide are in the settings, under Export.
export const PASSKEY_WELCOME_SHORT_HEADING = 'Welcome to DFX';
export const PASSKEY_WALLET_NAME_ASK = 'Give your wallet a name';
export const PASSKEY_WALLET_NAME_LABEL = 'Wallet name';
export const PASSKEY_WALLET_NAME_HINT = '1 to {{max}} characters.';
export const PASSKEY_CREATE_WALLET = 'Create wallet';
export const PASSKEY_CREATING_HEADING = 'Creating your wallet';
export const PASSKEY_CREATING_STATUS =
  'Your browser now asks you to save the passkey. Confirm it with your fingerprint, face or device PIN.';

interface PasskeyWelcomeProps {
  name: string;
  onNameChange: (name: string) => void;
  // Called inside the click (or Enter key) that the user made, so the passkey ceremony keeps its activation.
  onCreate: (name: string) => void;
  // The way back at the top left; without it the step draws none (on /login the arrow of the app header is the way
  // back, CONTRIBUTING.md, "Navigation: the way back").
  onBack?: () => void;
  // Translation key of a rejection of this name by the wallet package; the parent clears it on a name change.
  nameError?: string;
  // Only while wallet-api offers the e-mail account (feature emailPasswordLogin): creates the wallet with an e-mail address and a password instead.
  onEmail?: () => void;
  // Only on the direct entry /wallet/new (switch walletNewEntry): the visible switch to the login of an existing
  // wallet, for a customer who came through a new-wallet link but already has one. It opens no passkey prompt itself.
  onExisting?: () => void;
}

export const PASSKEY_WELCOME_EMAIL = 'Use e-mail and password instead';

export default function PasskeyWelcome({
  name,
  onNameChange,
  onCreate,
  onBack,
  nameError,
  onEmail,
  onExisting,
}: PasskeyWelcomeProps): JSX.Element {
  const { translate, language } = useSettingsContext();
  const t = (key: string, values?: Record<string, string>) => translate('screens/home', key, values);
  const [touched, setTouched] = useState(false);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const error = passkeyWalletNameError(name) ?? nameError;
  const shownError = touched || nameError !== undefined ? error : undefined;
  const showError = shownError !== undefined;
  const glass = useContext(GlassDesignContext) !== null;
  const describedBy =
    [glass ? undefined : 'passkey-wallet-name-hint', showError ? 'passkey-wallet-name-error' : undefined]
      .filter(Boolean)
      .join(' ') || undefined;
  const max = String(PASSKEY_WALLET_NAME_MAX);
  const preview = normalizePasskeyWalletName(name);

  // The screen replaces the account choice; focus moves to its heading so a screen reader announces it.
  // After the wallet package rejected the name, focus goes to the field that shows why.
  useEffect(() => {
    if (nameError !== undefined) (inputRef.current as HTMLInputElement).focus();
    else (headingRef.current as HTMLHeadingElement).focus();
  }, []);

  function submit(): void {
    if (error !== undefined) {
      setTouched(true);
      (inputRef.current as HTMLInputElement).focus();
      return;
    }
    onCreate(normalizePasskeyWalletName(name));
  }

  return (
    <PasskeyFlowFrame
      variant="signup"
      back={onBack ? { label: t('Back'), onClick: onBack } : undefined}
      actions={
        <>
          <PasskeyFlowButton tone="primary" icon label={t(PASSKEY_CREATE_WALLET)} onClick={submit} />
          {/* Only while wallet-api offers the e-mail account: an alternative path, not a way back. */}
          {onEmail ? <PasskeyFlowButton tone="secondary" label={t(PASSKEY_WELCOME_EMAIL)} onClick={onEmail} /> : null}
          {onExisting ? <PasskeyFlowButton tone="secondary" label={t(PASSKEY_EXISTING)} onClick={onExisting} /> : null}
        </>
      }
    >
      <PasskeyMiniCard testId="passkey-welcome-card" idPrefix="dfxwelcome" walletLabel={t('Wallet')} name={preview} />

      <h2
        ref={headingRef}
        tabIndex={-1}
        className="text-center text-lg font-bold leading-[1.3] text-dfxBlue-800 focus-visible:outline focus-visible:outline-2"
      >
        {t(glass ? PASSKEY_WELCOME_SHORT_HEADING : PASSKEY_WELCOME_HEADING)}
      </h2>
      {glass ? null : (
        <>
          <p className="text-left text-base font-normal leading-[1.5]">
            <span className="text-dfxGray-800">{t(PASSKEY_WELCOME_INTRO)}</span>{' '}
            <span className="text-dfxGray-800">{t(PASSKEY_WELCOME_WHAT)}</span>{' '}
            <span className="text-dfxGray-800">{t(PASSKEY_WELCOME_SECURE)}</span>
          </p>

          <div data-testid="passkey-welcome-custody" className="grid gap-2 text-left text-base leading-[1.5]">
            <p className="text-dfxGray-800">{t(PASSKEY_WELCOME_CUSTODY)}</p>
            <p className="text-dfxGray-800">{t(PASSKEY_WELCOME_WORDS)}</p>
            <a
              href={passkeyExitGuideUrl(language?.symbol)}
              target="_blank"
              rel="noopener noreferrer"
              className="justify-self-start text-dfxBlue-800 underline focus-visible:outline focus-visible:outline-2"
            >
              {t(PASSKEY_WELCOME_EXIT_LINK)}
            </a>
          </div>
        </>
      )}

      <div className="grid gap-2 text-left">
        <label
          htmlFor="passkey-wallet-name"
          className={`text-sm font-semibold leading-[1.43] ${glass ? 'text-dfxGray-800' : 'text-dfxBlue-800'}`}
        >
          {t(glass ? PASSKEY_WALLET_NAME_ASK : PASSKEY_WALLET_NAME_LABEL)}
        </label>
        <input
          ref={inputRef}
          id="passkey-wallet-name"
          type="text"
          autoComplete="off"
          spellCheck={false}
          value={name}
          aria-invalid={showError}
          aria-describedby={describedBy}
          onChange={(event) => {
            setTouched(true);
            onNameChange(event.target.value);
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault();
              submit();
            }
          }}
          className={`h-[52px] w-full rounded-[12px] border bg-white px-4 text-base leading-[1.5] text-dfxBlue-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-dfxBlue-800 ${
            showError ? 'border-dfxRedBlue-400' : 'border-dfxGray-500 focus-visible:border-dfxBlue-800'
          }`}
        />
        {glass ? null : (
          <p id="passkey-wallet-name-hint" className="text-sm leading-[1.43] text-dfxGray-800">
            {t(PASSKEY_WALLET_NAME_HINT, { max })}
          </p>
        )}
        {shownError !== undefined ? (
          <p id="passkey-wallet-name-error" role="alert" className="text-sm leading-[1.43] text-dfxRedBlue-400">
            {t(shownError, { max })}
          </p>
        ) : null}
      </div>
    </PasskeyFlowFrame>
  );
}

export function PasskeyCreating({ name, onCancel }: { name: string; onCancel: () => void }): JSX.Element {
  const { translate } = useSettingsContext();
  const headingRef = useRef<HTMLHeadingElement>(null);

  // The screen replaces the step under it; focus moves to the heading so a screen reader announces it.
  useEffect(() => {
    (headingRef.current as HTMLHeadingElement).focus();
  }, []);

  return (
    <PasskeyFlowFrame
      variant="signup"
      actions={<PasskeyFlowButton tone="secondary" label={translate('general/actions', 'Cancel')} onClick={onCancel} />}
    >
      <PasskeyMiniCard
        testId="passkey-creating-card"
        idPrefix="dfxcreating"
        walletLabel={translate('screens/home', 'Wallet')}
        name={name}
      />
      <h2
        ref={headingRef}
        tabIndex={-1}
        className="text-center text-lg font-bold leading-[1.3] text-dfxBlue-800 focus-visible:outline focus-visible:outline-2"
      >
        {translate('screens/home', PASSKEY_CREATING_HEADING)}
      </h2>
      <div className="grid w-full justify-items-center gap-4 text-center">
        <picture className="block w-40" data-testid="passkey-dfx-spinner">
          <source media="(prefers-reduced-motion: reduce)" srcSet="/images/passkey-loader-still.svg" />
          <img className="block h-auto w-40" src="/images/passkey-loader.svg" alt="" />
        </picture>
        <p role="status" className="text-center text-base leading-[1.5] text-dfxGray-800">
          {translate('screens/home', PASSKEY_CREATING_STATUS)}
        </p>
      </div>
    </PasskeyFlowFrame>
  );
}
