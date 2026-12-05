import { StyledButton, StyledButtonColor, StyledButtonWidth, StyledVerticalStack } from '@dfx.swiss/react-components';
import { useEffect, useRef, useState } from 'react';
import { useSettingsContext } from '../../../contexts/settings.context';
import PasskeyDfxLogo from './passkey-dfx-logo';
import { passkeyExitGuideUrl } from './passkey-help-links';
import { PASSKEY_CARD_BACKGROUND } from './passkey-wallet-card';
import { normalizePasskeyWalletName, PASSKEY_WALLET_NAME_MAX, passkeyWalletNameError } from './passkey-wallet-name';

export const PASSKEY_WELCOME_HEADING = 'Welcome to your DFX wallet';
export const PASSKEY_WELCOME_INTRO = 'We are now creating your new DFX wallet, secured with a passkey.';
export const PASSKEY_WELCOME_WHAT = 'A passkey is a digital key that replaces passwords and stays on your device.';
export const PASSKEY_WELCOME_SECURE =
  'Your device protects it with Face ID, Touch ID or your PIN. DFX never sees your keys.';
// Self-custody, informational only (gap analysis M-22): no question, no checkbox, no extra step and no reminder.
// Creating the wallet never requires or nags for a backup (product owner decision, DFXswiss/app#1763).
export const PASSKEY_WELCOME_CUSTODY = 'You alone hold your bitcoin. DFX can neither access it nor restore it.';
export const PASSKEY_WELCOME_WORDS = 'You can find your 12 recovery words at any time under Settings → Security.';
// The M-04 guide answers how to reach the funds with the 12 words; the help per loss case ("What happens if …") is
// M-17 and does not exist yet, so the link says what its page is.
export const PASSKEY_WELCOME_EXIT_LINK = 'How to open your wallet with your 12 words, without DFX';
export const PASSKEY_WALLET_NAME_LABEL = 'Wallet name';
export const PASSKEY_WALLET_NAME_HINT = 'Between 1 and {{max}} characters.';
export const PASSKEY_CREATE_WALLET = 'Create wallet';

interface PasskeyWelcomeProps {
  name: string;
  onNameChange: (name: string) => void;
  // Called inside the click (or Enter key) that the user made, so the passkey ceremony keeps its activation.
  onCreate: (name: string) => void;
  onBack: () => void;
  // Translation key of a rejection of this name by the wallet package; the parent clears it on a name change.
  nameError?: string;
}

export default function PasskeyWelcome({
  name,
  onNameChange,
  onCreate,
  onBack,
  nameError,
}: PasskeyWelcomeProps): JSX.Element {
  const { translate, language } = useSettingsContext();
  const t = (key: string, values?: Record<string, string>) => translate('screens/home', key, values);
  const [touched, setTouched] = useState(false);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const error = passkeyWalletNameError(name) ?? nameError;
  const shownError = touched || nameError !== undefined ? error : undefined;
  const showError = shownError !== undefined;
  const describedBy = showError ? 'passkey-wallet-name-hint passkey-wallet-name-error' : 'passkey-wallet-name-hint';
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
    <StyledVerticalStack gap={4} full>
      <div
        data-testid="passkey-welcome-card"
        aria-hidden="true"
        className="relative overflow-hidden rounded-[20px] px-5 pb-5 pt-4 text-left text-white shadow-[0_3px_20px_-10px_rgba(0,0,0,0.25),0_12px_32px_rgba(7,36,64,0.14)]"
        style={PASSKEY_CARD_BACKGROUND}
      >
        <div className="flex items-center gap-3 text-[18px] font-semibold">
          <PasskeyDfxLogo className="h-5 w-auto" idPrefix="dfxwelcome" />
          <span className="h-4 border-l border-white/30" />
          {t('Wallet')}
        </div>
        <div className="mt-8 flex items-end justify-between gap-3">
          <span className="min-w-0 truncate text-lg font-semibold">{preview}</span>
          <span className="grid h-12 w-12 shrink-0 place-items-center rounded-full border border-white/20 bg-white/10">
            <svg
              viewBox="0 0 24 24"
              className="h-7 w-7"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M12 11v3" />
              <path d="M8.5 8.8A4.5 4.5 0 0116.5 11.5c0 2.6-.5 4.8-1.4 6.6" />
              <path d="M7.6 12c0 2.3-.4 4.2-1.2 5.8" />
              <path d="M12 7a5 5 0 00-5 4" />
              <path d="M5.3 6.4A8.5 8.5 0 0120.5 11.5c0 1.6-.2 3.2-.5 4.6" />
              <path d="M10.2 14.5c0 2-.4 3.8-1.2 5.3" />
              <path d="M13.8 14.6c0 2.1-.3 4-1 5.6" />
            </svg>
          </span>
        </div>
      </div>

      <h2
        ref={headingRef}
        tabIndex={-1}
        className="text-center text-xl font-bold text-dfxBlue-800 focus-visible:outline focus-visible:outline-2"
      >
        {t(PASSKEY_WELCOME_HEADING)}
      </h2>
      <div className="flex flex-col gap-2 text-left text-dfxGray-800">
        <p>{t(PASSKEY_WELCOME_INTRO)}</p>
        <p>{t(PASSKEY_WELCOME_WHAT)}</p>
        <p>{t(PASSKEY_WELCOME_SECURE)}</p>
      </div>
      <div data-testid="passkey-welcome-custody" className="flex flex-col gap-2 text-left text-dfxGray-800">
        <p>{t(PASSKEY_WELCOME_CUSTODY)}</p>
        <p>{t(PASSKEY_WELCOME_WORDS)}</p>
        <a
          href={passkeyExitGuideUrl(language?.symbol)}
          target="_blank"
          rel="noopener noreferrer"
          className="self-start text-dfxBlue-800 underline focus-visible:outline focus-visible:outline-2"
        >
          {t(PASSKEY_WELCOME_EXIT_LINK)}
        </a>
      </div>

      <div className="flex flex-col gap-1 text-left">
        <label htmlFor="passkey-wallet-name" className="text-sm font-semibold text-dfxBlue-800">
          {t(PASSKEY_WALLET_NAME_LABEL)}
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
          className={`min-h-[44px] rounded-lg border px-3 text-dfxBlue-800 focus-visible:outline focus-visible:outline-2 ${
            showError ? 'border-dfxRed-150' : 'border-dfxGray-500'
          }`}
        />
        <p id="passkey-wallet-name-hint" className="text-xs text-dfxGray-800">
          {t(PASSKEY_WALLET_NAME_HINT, { max })}
        </p>
        {shownError !== undefined ? (
          <p id="passkey-wallet-name-error" role="alert" className="text-sm text-[#C81E3C]">
            {t(shownError, { max })}
          </p>
        ) : null}
      </div>

      <StyledVerticalStack gap={2} full>
        <StyledButton width={StyledButtonWidth.FULL} label={t(PASSKEY_CREATE_WALLET)} onClick={submit} />
        <StyledButton
          width={StyledButtonWidth.FULL}
          color={StyledButtonColor.GRAY}
          label={t('Back')}
          onClick={onBack}
        />
      </StyledVerticalStack>
    </StyledVerticalStack>
  );
}
