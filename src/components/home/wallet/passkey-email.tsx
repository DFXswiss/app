import { PASSWORD_MIN_LENGTH } from '@dfx.swiss/wallet';
import { useContext, useEffect, useRef, useState, type JSX } from 'react';
import { FeatureFlags } from '../../../config/feature-flags';
import { useSettingsContext } from '../../../contexts/settings.context';
import {
  PASSKEY_ERROR_EMAIL_LOGIN_FAILED,
  PASSKEY_ERROR_EMAIL_INVALID,
  PASSKEY_ERROR_EMAIL_TAKEN,
  PASSKEY_ERROR_FALLBACK,
  PASSKEY_ERROR_RATE_LIMITED,
  passkeyErrorCode,
  passkeyLoginErrorText,
} from './passkey-error-text';
import { GlassDesignContext } from './passkey-glass/context';
import { PasskeyFlowButton, PasskeyFlowFrame, PasskeyFlowNotice, PasskeyMiniCard } from './passkey-login-frame';
import {
  normalizePasskeyEmail,
  PASSKEY_EMAIL_LABEL,
  PASSKEY_EMAIL_REMEMBER,
  PASSKEY_PASSWORD_CONFIRM_LABEL,
  PASSKEY_PASSWORD_EMPTY,
  PASSKEY_PASSWORD_HINT,
  PASSKEY_PASSWORD_LABEL,
  PASSKEY_PASSWORD_MISMATCH,
  PASSKEY_PASSWORD_NO_RECOVERY,
  PASSKEY_PASSWORD_WORKING,
  PasskeyPasswordField,
  PasskeyRememberShort,
  passkeyEmailError,
  passkeyNewPasswordError,
  passkeyPasswordWrong,
} from './passkey-password';
import {
  normalizePasskeyWalletName,
  PASSKEY_WALLET_NAME_MAX,
  passkeyWalletNameError,
  passkeyWalletNameRejected,
  PASSKEY_WALLET_NAME_REJECTED,
} from './passkey-wallet-name';
import PasskeySheet from './passkey-sheet';
import { EMAIL_LOGIN_FEATURE, useWalletFeature } from './passkey-wallet-features';
import { PASSKEY_CREATE_WALLET, PASSKEY_WALLET_NAME_HINT, PASSKEY_WALLET_NAME_LABEL } from './passkey-welcome';

// The wallet of an e-mail address and a password, without a passkey (wallet-api feature emailPasswordLogin,
// DFXswiss/app#2065). It is a password wallet whose passkey sign-in is replaced by the e-mail address
// and a login proof the wallet package derives from the password on this device. These screens collect the address, the
// password and the wallet name and show wallet-api's answer; the package does every derivation, and neither the address
// nor the password is stored on the device.

export const PASSKEY_EMAIL_USE = 'Use e-mail and password';
export const PASSKEY_EMAIL_LOGIN_HEADING = 'Log in with e-mail and password';
export const PASSKEY_EMAIL_LOGIN_INTRO = 'Open your wallet with the e-mail address and the password you chose for it.';
export const PASSKEY_EMAIL_CREATE_HEADING = 'Create a wallet with e-mail and password';
export const PASSKEY_EMAIL_CREATE_INTRO =
  'Your password protects your wallet on this device. DFX never sees it and does not send you any e-mail.';
export const PASSKEY_EMAIL_LOGIN = 'Log in';
export const PASSKEY_EMAIL_TO_CREATE = 'Create a new wallet';
export const PASSKEY_EMAIL_TO_LOGIN = 'I already have a wallet with this e-mail address';
export const PASSKEY_EMAIL_TO_PASSKEY = 'Use a passkey instead';
export const PASSKEY_EMAIL_CHECKING = 'Checking your password. This can take a few seconds…';
// wallet-api's answers of the e-mail routes (DFXswiss/wallet-api#183).
export const PASSKEY_EMAIL_LOGIN_FAILED = PASSKEY_ERROR_EMAIL_LOGIN_FAILED;
export const PASSKEY_EMAIL_RATE_LIMITED_IN = 'Too many attempts. Please try again in {{minutes}} minutes.';
// The same for a wait of at most one minute: "1 minutes" is no sentence in any of the languages.
export const PASSKEY_EMAIL_RATE_LIMITED_MINUTE = 'Too many attempts. Please try again in 1 minute.';
export const PASSKEY_EMAIL_TAKEN = PASSKEY_ERROR_EMAIL_TAKEN;
export const PASSKEY_EMAIL_FEATURE_OFF =
  'Signing in with e-mail and password is not available right now. Please try again later.';

// The e-mail sign-in shows only while wallet-api's config names its feature `emailPasswordLogin` as on (the effective
// state: true only while its e-mail routes work) and the app's password wallet it builds on is on: an e-mail account is a
// password account. Before the config is in, when it fails or does not name the feature, nothing of it shows. The app has
// no switch of its own for it (owner rule of 2026-12-15). The screen loads wallet-api's config on mount and renders again
// once the answer is in; the wallet client checks the same before every request of the e-mail routes (`emailWallet`).
export function usePasskeyEmailLogin(): boolean {
  return useWalletFeature(EMAIL_LOGIN_FEATURE) && FeatureFlags.passwordWallet;
}

// The last e-mail account this tab opened, in memory only: after a lock (idle, another tab, Sign out) the login shows the
// e-mail step again, with the address when the tab knows it. A passkey sign-in forgets it; closing the tab ends it.
let lastEmailAccount: { address?: string } | undefined;

export function rememberEmailAccount(email: { address?: string } | undefined): void {
  lastEmailAccount = email === undefined ? undefined : { address: email.address };
}

export function lastEmailAccountOfTab(): { address?: string } | undefined {
  return lastEmailAccount;
}

export interface PasskeyEmailErrorText {
  key: string;
  values?: Record<string, string>;
}

function errorRecord(error: unknown): Record<string, unknown> | undefined {
  return typeof error === 'object' && error !== null ? (error as Record<string, unknown>) : undefined;
}

// When wallet-api lets the next attempt through: `retryAfter` in seconds on the error or on the body it wraps (the
// package hands both on). Undefined when it names no time.
export function passkeyEmailRetryAfter(error: unknown): number | undefined {
  for (let current = errorRecord(error), depth = 0; current !== undefined && depth < 3; depth += 1) {
    const value = current.retryAfter;
    if (typeof value === 'number' && Number.isFinite(value) && value > 0) return value;
    current = errorRecord(current.body) ?? errorRecord(current.cause);
  }
  return undefined;
}

// The text of a failed e-mail step: wallet-api's answers by their code, the package's refusal of the password, the wallet
// name rule, and every other failure (the network included) as the wallet shows it elsewhere.
export function passkeyEmailErrorText(error: unknown): PasskeyEmailErrorText {
  const code = passkeyErrorCode(error);
  if (code === 'EmailLoginFailed' || passkeyPasswordWrong(error)) return { key: PASSKEY_EMAIL_LOGIN_FAILED };
  if (code === 'EmailTaken') return { key: PASSKEY_EMAIL_TAKEN };
  // wallet-api's 400 EmailInvalid, or the package's own refusal before any request.
  if (code === 'EmailInvalid' || code === 'invalid-email') return { key: PASSKEY_ERROR_EMAIL_INVALID };
  if (code === 'EmailLoginRateLimited') {
    const seconds = passkeyEmailRetryAfter(error);
    if (seconds === undefined) return { key: PASSKEY_ERROR_RATE_LIMITED };
    const minutes = Math.ceil(seconds / 60);
    if (minutes <= 1) return { key: PASSKEY_EMAIL_RATE_LIMITED_MINUTE };
    return { key: PASSKEY_EMAIL_RATE_LIMITED_IN, values: { minutes: String(minutes) } };
  }
  if (code === 'WalletFeatureDisabled') return { key: PASSKEY_EMAIL_FEATURE_OFF };
  if (passkeyWalletNameRejected(error)) return { key: PASSKEY_WALLET_NAME_REJECTED };
  return { key: passkeyLoginErrorText(error) ?? PASSKEY_ERROR_FALLBACK };
}

export interface PasskeyEmailStepProps {
  mode: 'login' | 'create';
  busy: boolean;
  error?: PasskeyEmailErrorText;
  // Why the step shows (a lock of the wallet), translation key and values.
  notice?: PasskeyEmailErrorText;
  // How a payment ended that the lock stopped (getEndedPayment of passkey-lock.ts).
  endedPayment?: string;
  // The address the step starts with: the one this tab used last, or the one typed on the other step.
  initialAddress?: string;
  initialName: string;
  rememberDays: number;
  remember: boolean;
  onRememberChange: (remember: boolean) => void;
  // Called inside the click or Enter key of the user.
  onLogin: (address: string, password: string) => void;
  onCreate: (address: string, password: string, walletName: string) => void;
  // To the other step, with the address typed so far.
  onSwitch: (address: string) => void;
  // Back to the passkey sign-in; while busy it gives the running step up.
  onBack: () => void;
  // false outside a wallet page (/login): the arrow of the app header is the way back there, so the step draws no
  // second one at the top left, and the passkey stays reachable as an alternative path among its actions (a locked
  // e-mail account of the tab would otherwise show this step again after every new start). Default true.
  backAtTopLeft?: boolean;
}

// The login step (address, password) and the create step (address, password, repeat, wallet name). The checks here are
// only what the user typed: an address of the right shape, the package's password rule, the repeat and the wallet name
// rules of a passkey wallet. Whether the account exists or the password opens it is wallet-api's and the package's answer.
export default function PasskeyEmailStep({
  mode,
  busy,
  error,
  notice,
  endedPayment,
  initialAddress = '',
  initialName,
  rememberDays,
  remember,
  onRememberChange,
  onLogin,
  onCreate,
  onSwitch,
  onBack,
  backAtTopLeft = true,
}: PasskeyEmailStepProps): JSX.Element {
  const { translate } = useSettingsContext();
  const glass = useContext(GlassDesignContext) !== null;
  const min = String(PASSWORD_MIN_LENGTH);
  const max = String(PASSKEY_WALLET_NAME_MAX);
  const t = (key: string, values?: Record<string, string>) => translate('screens/home', key, values);
  const [address, setAddress] = useState(initialAddress);
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [name, setName] = useState(initialName);
  const [touched, setTouched] = useState(false);
  const addressRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  const create = mode === 'create';

  // The address field first, or the password when the address is known (the lock of an e-mail account).
  useEffect(() => {
    (initialAddress ? passwordRef : addressRef).current?.focus();
  }, []);

  // A failed login clears the password, so the next try starts empty; the address stays.
  useEffect(() => {
    if (error === undefined) return;
    if (!create) setPassword('');
    setTouched(false);
  }, [error]);

  const addressError = passkeyEmailError(address);
  const passwordError = create
    ? passkeyNewPasswordError(password)
    : password === ''
      ? PASSKEY_PASSWORD_EMPTY
      : undefined;
  const mismatch = create && confirm !== password;
  const nameError = create ? passkeyWalletNameError(name) : undefined;

  function submit(): void {
    if (busy) return;
    setTouched(true);
    if (addressError !== undefined || passwordError !== undefined || mismatch || nameError !== undefined) return;
    const normalized = normalizePasskeyEmail(address);
    if (create) onCreate(normalized, password, normalizePasskeyWalletName(name));
    else onLogin(normalized, password);
  }

  const shown = (value: string | undefined, values?: Record<string, string>) =>
    touched && value !== undefined ? t(value, values) : undefined;

  const addressField = (
    <PasskeyPasswordField
      id="passkey-email-address"
      type="email"
      label={t(PASSKEY_EMAIL_LABEL)}
      value={address}
      autoComplete="username"
      onChange={setAddress}
      onEnter={submit}
      disabled={busy}
      error={shown(addressError)}
      inputRef={addressRef}
    />
  );
  const passwordField = (
    <PasskeyPasswordField
      id="passkey-email-password"
      label={t(PASSKEY_PASSWORD_LABEL)}
      value={password}
      autoComplete={create ? 'new-password' : 'current-password'}
      onChange={setPassword}
      onEnter={submit}
      disabled={busy}
      hint={create ? t(PASSKEY_PASSWORD_HINT, { min }) : undefined}
      error={shown(passwordError, { min })}
      inputRef={passwordRef}
    />
  );
  const rememberShort = (
    <PasskeyRememberShort
      id="passkey-email-remember"
      days={rememberDays}
      checked={remember}
      disabled={busy}
      onChange={onRememberChange}
    />
  );
  const progress = busy ? (
    <p role="status" className="text-center text-base leading-[1.5] text-dfxGray-800">
      {t(create ? PASSKEY_PASSWORD_WORKING : PASSKEY_EMAIL_CHECKING)}
    </p>
  ) : null;
  const failure =
    !busy && error !== undefined ? <PasskeyFlowNotice tone="danger" body={t(error.key, error.values)} /> : null;
  const buttons = (
    <>
      <PasskeyFlowButton
        tone="primary"
        label={t(create ? PASSKEY_CREATE_WALLET : PASSKEY_EMAIL_LOGIN)}
        onClick={submit}
        disabled={busy}
      />
      <PasskeyFlowButton
        tone="secondary"
        label={t(create ? PASSKEY_EMAIL_TO_LOGIN : PASSKEY_EMAIL_TO_CREATE)}
        onClick={() => onSwitch(normalizePasskeyEmail(address))}
        disabled={busy}
      />
    </>
  );

  // The glass design logs in on a sheet over the login card (connect-passkey.tsx shows that card behind it). Closing it
  // is the way back to the passkey login; while a step runs it gives it up.
  if (glass && !create) {
    return (
      <PasskeySheet title={t(PASSKEY_EMAIL_LOGIN_HEADING)} onClose={onBack}>
        <div className="grid gap-4" data-testid="passkey-email-login">
          {notice !== undefined ? <PasskeyFlowNotice body={t(notice.key, notice.values)} /> : null}
          {endedPayment !== undefined ? <PasskeyFlowNotice tone="danger" body={t(endedPayment)} /> : null}
          <div className="passkey-step-card grid gap-4 p-4">
            {addressField}
            {passwordField}
          </div>
          {rememberShort}
          {progress}
          {failure}
          <div className="grid gap-2">{buttons}</div>
        </div>
      </PasskeySheet>
    );
  }

  return (
    <PasskeyFlowFrame
      variant={create ? 'signup' : 'start'}
      // The way back to the passkey login, at the top left (CONTRIBUTING.md, "Navigation: the way back"); while a step
      // runs it gives it up.
      back={backAtTopLeft ? { label: t(PASSKEY_EMAIL_TO_PASSKEY), onClick: onBack } : undefined}
      actions={
        <>
          {buttons}
          {/* Outside a wallet page: an alternative path, not a way back (it gives a running step up, as the arrow did). */}
          {backAtTopLeft ? null : (
            <PasskeyFlowButton tone="secondary" label={t(PASSKEY_EMAIL_TO_PASSKEY)} onClick={onBack} />
          )}
        </>
      }
    >
      <div className="grid gap-5" data-testid={`passkey-email-${mode}`}>
        <PasskeyMiniCard
          testId="passkey-email-card"
          idPrefix="dfxemail"
          walletLabel={t('Wallet')}
          name={create ? normalizePasskeyWalletName(name) : ''}
        />
        <h2 className="text-center text-lg font-bold leading-[1.3] text-dfxBlue-800">
          {t(create ? PASSKEY_EMAIL_CREATE_HEADING : PASSKEY_EMAIL_LOGIN_HEADING)}
        </h2>
        {notice !== undefined ? <PasskeyFlowNotice body={t(notice.key, notice.values)} /> : null}
        {endedPayment !== undefined ? <PasskeyFlowNotice tone="danger" body={t(endedPayment)} /> : null}
        <p className="text-left text-base leading-[1.5] text-dfxGray-800">
          {t(create ? PASSKEY_EMAIL_CREATE_INTRO : PASSKEY_EMAIL_LOGIN_INTRO)}
        </p>
        {create ? <PasskeyFlowNotice body={t(PASSKEY_PASSWORD_NO_RECOVERY)} /> : null}
        {addressField}
        {passwordField}
        {create ? (
          <>
            <PasskeyPasswordField
              id="passkey-email-confirm"
              label={t(PASSKEY_PASSWORD_CONFIRM_LABEL)}
              value={confirm}
              autoComplete="new-password"
              onChange={setConfirm}
              onEnter={submit}
              disabled={busy}
              error={passwordError === undefined && mismatch ? shown(PASSKEY_PASSWORD_MISMATCH) : undefined}
            />
            <div className="grid gap-2 text-left">
              <label
                htmlFor="passkey-email-wallet-name"
                className="text-sm font-semibold leading-[1.43] text-dfxBlue-800"
              >
                {t(PASSKEY_WALLET_NAME_LABEL)}
              </label>
              <input
                id="passkey-email-wallet-name"
                type="text"
                autoComplete="off"
                spellCheck={false}
                value={name}
                disabled={busy}
                aria-invalid={touched && nameError !== undefined}
                aria-describedby="passkey-email-wallet-name-hint"
                onChange={(event) => setName(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault();
                    submit();
                  }
                }}
                className={`h-[52px] rounded-[12px] border bg-white px-4 text-base leading-[1.5] text-dfxBlue-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-dfxBlue-800 ${
                  touched && nameError !== undefined ? 'border-dfxRedBlue-400' : 'border-dfxGray-500'
                }`}
              />
              <p id="passkey-email-wallet-name-hint" className="text-sm leading-[1.43] text-dfxGray-800">
                {t(PASSKEY_WALLET_NAME_HINT, { max })}
              </p>
              {touched && nameError !== undefined ? (
                <p role="alert" className="text-sm leading-[1.43] text-dfxRedBlue-400">
                  {t(nameError, { max })}
                </p>
              ) : null}
            </div>
          </>
        ) : null}
        {glass ? (
          rememberShort
        ) : (
          <label
            htmlFor="passkey-email-remember"
            className="flex items-start gap-3 text-left text-sm leading-[1.43] text-dfxBlue-800"
          >
            <input
              id="passkey-email-remember"
              type="checkbox"
              className="mt-0.5 h-4 w-4 shrink-0 accent-dfxBlue-800"
              checked={remember}
              disabled={busy}
              onChange={(event) => onRememberChange(event.target.checked)}
            />
            <span>{t(PASSKEY_EMAIL_REMEMBER, { days: String(rememberDays) })}</span>
          </label>
        )}
        {progress}
        {failure}
      </div>
    </PasskeyFlowFrame>
  );
}
