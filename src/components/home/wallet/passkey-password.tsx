import { checkNewPassword, normalizeEmail, PASSWORD_MIN_LENGTH } from '@dfx.swiss/wallet';
import { useContext, useEffect, useRef, useState, type JSX, type ReactNode, type Ref } from 'react';
import { useSettingsContext } from '../../../contexts/settings.context';
import { GlassDesignContext } from './passkey-glass/context';
import { PasskeyFlowButton, PasskeyFlowFrame, PasskeyFlowNotice, PasskeyMiniCard } from './passkey-login-frame';
import { PASSKEY_ERROR_FALLBACK, passkeyPasswordWrong } from './passkey-error-text';
import { passkeyMessage } from './passkey-host';
import PasskeySheet from './passkey-sheet';

// Screens of a password wallet (wallet-api `passwordWallet`): a passkey without PRF cannot hold the wallet key, so a
// personal password protects the wallet's seed on this device. The password is passed straight to the wallet
// package (PasswordWallet), which derives the key, encrypts and opens the seed; it is never stored and never sent.

export const PASSKEY_PASSWORD_SET_HEADING = 'Set your wallet password';
export const PASSKEY_PASSWORD_SET_INTRO =
  'Your passkey cannot hold the wallet key on this device. A personal password protects your wallet instead. DFX never sees this password.';
export const PASSKEY_PASSWORD_NO_RECOVERY =
  'Nobody can reset a lost password, not even DFX. Write it down and keep it in a safe place.';
// The glass design says the same in fewer words, under a heading of its own.
export const PASSKEY_PASSWORD_SET_SHORT_HEADING = 'Set your password';
export const PASSKEY_PASSWORD_SET_SHORT = 'Write it down. Nobody can reset it.';
export const PASSKEY_REMEMBER_SHORT = 'Keep unlocked for {{days}} days';
export const PASSKEY_PASSWORD_UNLOCK_HEADING = 'Unlock your wallet';
export const PASSKEY_PASSWORD_UNLOCK_INTRO = 'Enter the password of this wallet.';
export const PASSKEY_PASSWORD_LABEL = 'Password';
export const PASSKEY_PASSWORD_CONFIRM_LABEL = 'Confirm password';
export const PASSKEY_PASSWORD_CURRENT_LABEL = 'Current password';
export const PASSKEY_PASSWORD_NEW_LABEL = 'New password';
export const PASSKEY_PASSWORD_HINT = 'At least {{min}} characters.';
export const PASSKEY_PASSWORD_TOO_SHORT = 'The password needs at least {{min}} characters.';
export const PASSKEY_PASSWORD_MISMATCH = 'The passwords do not match.';
export const PASSKEY_PASSWORD_EMPTY = 'Please enter the password.';
export const PASSKEY_PASSWORD_WRONG = 'This password is not correct.';
export const PASSKEY_PASSWORD_RATE_LIMITED = 'Too many attempts. Please wait a while and try again.';
export const PASSKEY_PASSWORD_SET = 'Set password';
export const PASSKEY_PASSWORD_UNLOCK = 'Unlock';
export const PASSKEY_PASSWORD_WORKING = 'Securing your wallet. This can take a few seconds…';
export const PASSKEY_PASSWORD_CHANGE = 'Change password';
export const PASSKEY_PASSWORD_CHANGE_STEP_UP = 'Your browser then asks for your passkey to confirm the change.';
export const PASSKEY_PASSWORD_CHANGED = 'The password was changed.';
// An e-mail account (wallet-api feature emailPasswordLogin) has no passkey: its current password confirms the change.
export const PASSKEY_EMAIL_CHANGE_STEP_UP = 'Your current password confirms the change.';
export const PASSKEY_EMAIL_LABEL = 'E-mail address';
export const PASSKEY_EMAIL_INVALID = 'Please enter a valid e-mail address.';
export const PASSKEY_EMAIL_REMEMBER = 'Keep the wallet unlocked on this device for {{days}} days.';
export const PASSKEY_EMAIL_UNLOCK_INTRO = 'Enter the password of your e-mail wallet.';

// The address as the wallet hands it to the package: trimmed. The package normalises it (NFC, lower case) before it
// sends it, and wallet-api keys it the same way.
export function normalizePasskeyEmail(raw: string): string {
  return raw.trim();
}

// Translation key of an address the device refuses, or undefined: the package's own rule (normalizeEmail, at most
// EMAIL_MAX_LENGTH characters, one `@` before a domain with a dot, no white space), so the step refuses exactly what the
// package would refuse before any request. Whether an account exists is wallet-api's answer, never a check here.
export function passkeyEmailError(raw: string): string | undefined {
  try {
    normalizeEmail(normalizePasskeyEmail(raw));
    return undefined;
  } catch {
    return PASSKEY_EMAIL_INVALID;
  }
}
export const PASSKEY_PASSWORD_REMEMBER =
  'Keep the wallet unlocked on this device for {{days}} days. Signing in with your passkey is still required.';
export const PASSKEY_PASSWORD_DEVICE_UNTIL = 'Unlocked on this device until {{date}}.';
export const PASSKEY_PASSWORD_DEVICE_FORGET = 'Ask for the password on this device';
export const PASSKEY_PASSWORD_DEVICE_FORGOTTEN = 'This device now asks for the password at the next sign-in.';
// The other login of the sign-in's password step on /login (PasskeyPassword's onOtherLogin); both keys exist already,
// in the settings sheet and in the e-mail step (PASSKEY_EMAIL_TO_PASSKEY of passkey-email.tsx).
export const PASSKEY_PASSWORD_OTHER_PASSKEY = 'Use another passkey';
export const PASSKEY_PASSWORD_TO_PASSKEY = 'Use a passkey instead';
export const PASSKEY_PASSWORD_ALREADY_SET = 'The password of this wallet is already set. Enter it to open the wallet.';

export type PasskeyPasswordMode = 'set' | 'unlock' | 'change';

function errorRecord(error: unknown): Record<string, unknown> | undefined {
  return typeof error === 'object' && error !== null ? (error as Record<string, unknown>) : undefined;
}

// A password the wallet package could not open the seed with (passkey-error-text.ts).
export { passkeyPasswordWrong };

// wallet-api limits reads and writes of the seed per account (429 WalletSeedRateLimited).
export function passkeyPasswordRateLimited(error: unknown): boolean {
  const record = errorRecord(error);
  return record?.code === 'WalletSeedRateLimited' || record?.statusCode === 429;
}

// wallet-api without the password wallet: its switch passwordWallet is off (403 WalletFeatureDisabled), or the route
// does not exist yet (404). Such an account keeps its seed with the passkey.
export function passkeyPasswordFeatureOff(error: unknown): boolean {
  const record = errorRecord(error);
  return record?.code === 'WalletFeatureDisabled' || record?.statusCode === 404;
}

// The translation key of a failed password action, shown on the screen; undefined for any other error.
export function passkeyPasswordError(error: unknown): string | undefined {
  if (passkeyPasswordWrong(error)) return PASSKEY_PASSWORD_WRONG;
  if (errorRecord(error)?.code === 'weak-password') return PASSKEY_PASSWORD_TOO_SHORT;
  if (passkeyPasswordRateLimited(error)) return PASSKEY_PASSWORD_RATE_LIMITED;
  return undefined;
}

// The wallet package's rule for a new password; the translation key of the refusal or undefined.
export function passkeyNewPasswordError(password: string): string | undefined {
  try {
    checkNewPassword(password);
    return undefined;
  } catch {
    return PASSKEY_PASSWORD_TOO_SHORT;
  }
}

// The username a password manager saves the wallet password under. Without a username field next to a password field,
// Chrome guesses the account and offers to update an unrelated saved login of this origin with the wallet password.
// The wallet-api account names the wallet the password belongs to; it is stable from the set step to every unlock
// and no secret. Not translated, so the saved login keeps its name when the language changes.
export const PASSKEY_PASSWORD_USERNAME = 'DFX Wallet';

export function passkeyPasswordUsername(accountId?: string): string {
  return accountId ? `${PASSKEY_PASSWORD_USERNAME} ${accountId}` : PASSKEY_PASSWORD_USERNAME;
}

// The username field of a wallet password, for the password manager only: present in the page (a field with
// display:none is skipped by some password managers), visually hidden, read-only and out of the tab order and the
// accessibility tree. No form element around it: a wallet file renders none (wallet client rule).
// An e-mail account passes its address (`value`), the username its login form saved the password under.
export function PasskeyPasswordUsername({ accountId, value }: { accountId?: string; value?: string }): JSX.Element {
  return (
    <input
      type="text"
      name="username"
      autoComplete="username"
      value={value ?? passkeyPasswordUsername(accountId)}
      readOnly
      tabIndex={-1}
      aria-hidden="true"
      data-testid="passkey-password-username"
      className="sr-only"
    />
  );
}

interface FieldProps {
  id: string;
  label: string;
  value: string;
  autoComplete: 'current-password' | 'new-password' | 'username';
  onChange: (value: string) => void;
  onEnter: () => void;
  hint?: string;
  error?: string;
  inputRef?: Ref<HTMLInputElement>;
  // `email` for the address of an e-mail account (passkey-email.tsx); a password field otherwise.
  type?: 'password' | 'email';
  disabled?: boolean;
}

// One labelled field of the password steps, with its hint and its error; the e-mail steps use it for the address too.
export function PasskeyPasswordField({
  id,
  label,
  value,
  autoComplete,
  onChange,
  onEnter,
  hint,
  error,
  inputRef,
  type = 'password',
  disabled = false,
}: FieldProps): JSX.Element {
  const glass = useContext(GlassDesignContext);
  const describedBy = [hint ? `${id}-hint` : undefined, error ? `${id}-error` : undefined].filter(Boolean).join(' ');
  return (
    <div className="grid gap-2 text-left">
      <label
        htmlFor={id}
        className={`text-sm font-semibold leading-[1.43] ${glass ? 'text-dfxGray-800' : 'text-dfxBlue-800'}`}
      >
        {label}
      </label>
      <input
        ref={inputRef}
        id={id}
        type={type}
        inputMode={type === 'email' ? 'email' : undefined}
        autoCapitalize={type === 'email' ? 'none' : undefined}
        autoComplete={autoComplete}
        spellCheck={false}
        disabled={disabled}
        value={value}
        aria-invalid={error !== undefined}
        aria-describedby={describedBy || undefined}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault();
            onEnter();
          }
        }}
        className={`h-[52px] rounded-[12px] border bg-white px-4 text-base leading-[1.5] text-dfxBlue-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-dfxBlue-800 ${
          error !== undefined ? 'border-dfxRedBlue-400' : 'border-dfxGray-500 focus-visible:border-dfxBlue-800'
        }`}
      />
      {hint ? (
        <p id={`${id}-hint`} className="text-sm leading-[1.43] text-dfxGray-800">
          {hint}
        </p>
      ) : null}
      {error !== undefined ? (
        <p id={`${id}-error`} role="alert" className="text-sm leading-[1.43] text-dfxRedBlue-400">
          {error}
        </p>
      ) : null}
    </div>
  );
}

export interface PasskeyPasswordFormProps {
  mode: PasskeyPasswordMode;
  busy: boolean;
  // Translation key of the last failure of the wallet package or wallet-api (passkeyPasswordError), or a generic one.
  error?: string;
  // Translation key of a finished change, shown instead of the form fields' error.
  done?: string;
  // Called inside the click or Enter key of the user; `current` only in the mode `change`.
  onSubmit: (password: string, current?: string) => void;
  // The way to the view before inside a sheet (see the buttons below).
  back?: { label: string; onClick: () => void; disabled?: boolean };
  // wallet-api account of the wallet, the username the password manager saves the password under.
  accountId?: string;
  // Translation key of the sentence how the change is confirmed (mode `change`): the passkey, or for an e-mail account
  // its current password.
  stepUp?: string;
  // An e-mail account names its address as the username (the login form of passkey-email.tsx saves it so); `null`: the
  // screen shows a field for the address itself; absent: the hidden username of the wallet account.
  username?: string | null;
  // Stands between the fields and the button (the glass design's checkbox of the device unlock).
  extra?: ReactNode;
}

// The checkbox of the glass design that keeps the wallet unlocked on this device, in one short line.
export function PasskeyRememberShort({
  id,
  days,
  checked,
  disabled,
  onChange,
}: {
  id: string;
  days: number;
  checked: boolean;
  disabled: boolean;
  onChange: (checked: boolean) => void;
}): JSX.Element {
  const { translate } = useSettingsContext();
  return (
    <label htmlFor={id} className="flex min-h-11 items-center gap-3 text-left text-base leading-[1.5]">
      <input
        id={id}
        type="checkbox"
        className="shrink-0"
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange(event.target.checked)}
      />
      <span>{translate('screens/home', PASSKEY_REMEMBER_SHORT, { days: String(days) })}</span>
    </label>
  );
}

// The fields and checks of one password step. Only what the user typed is checked here: the package's length rule
// and that the confirmation matches. Whether the password opens the wallet is the package's answer (`error`).
export function PasskeyPasswordForm({
  mode,
  busy,
  error,
  done,
  onSubmit,
  back,
  accountId,
  stepUp = PASSKEY_PASSWORD_CHANGE_STEP_UP,
  username,
  extra,
}: PasskeyPasswordFormProps): JSX.Element {
  const { translate } = useSettingsContext();
  const glass = useContext(GlassDesignContext);
  const min = String(PASSWORD_MIN_LENGTH);
  const t = (key: string) => translate('screens/home', key, { min });
  const [current, setCurrent] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [touched, setTouched] = useState(false);
  const firstRef = useRef<HTMLInputElement>(null);
  const isNew = mode !== 'unlock';

  useEffect(() => {
    firstRef.current?.focus();
  }, []);

  // A failed attempt clears what was typed for the password that failed, so the next try starts empty; the emptied
  // field shows no "enter the password" message until the next submit.
  useEffect(() => {
    if (error === undefined) return;
    if (mode === 'unlock') setPassword('');
    if (mode === 'change') setCurrent('');
    setTouched(false);
    firstRef.current?.focus();
  }, [error]);

  const lengthError = isNew ? passkeyNewPasswordError(password) : undefined;
  const mismatch = isNew && confirm !== password;
  const missingCurrent = mode === 'change' && current === '';
  const missingPassword = mode === 'unlock' && password === '';

  function submit(): void {
    if (busy) return;
    setTouched(true);
    if (lengthError !== undefined || mismatch || missingCurrent || missingPassword) return;
    onSubmit(password, mode === 'change' ? current : undefined);
  }

  const newLabel = mode === 'change' ? PASSKEY_PASSWORD_NEW_LABEL : PASSKEY_PASSWORD_LABEL;
  const submitLabel =
    mode === 'set' ? PASSKEY_PASSWORD_SET : mode === 'unlock' ? PASSKEY_PASSWORD_UNLOCK : PASSKEY_PASSWORD_CHANGE;

  const fields = (
    <>
      {mode === 'change' ? (
        <PasskeyPasswordField
          id="passkey-password-current"
          label={t(PASSKEY_PASSWORD_CURRENT_LABEL)}
          value={current}
          autoComplete="current-password"
          onChange={setCurrent}
          onEnter={submit}
          error={touched && missingCurrent ? t(PASSKEY_PASSWORD_EMPTY) : undefined}
          inputRef={firstRef}
        />
      ) : null}
      <PasskeyPasswordField
        id="passkey-password"
        label={t(newLabel)}
        value={password}
        autoComplete={isNew ? 'new-password' : 'current-password'}
        onChange={setPassword}
        onEnter={submit}
        hint={isNew ? t(PASSKEY_PASSWORD_HINT) : undefined}
        error={
          touched && lengthError !== undefined
            ? t(lengthError)
            : touched && missingPassword
              ? t(PASSKEY_PASSWORD_EMPTY)
              : undefined
        }
        inputRef={mode === 'change' ? undefined : firstRef}
      />
      {isNew ? (
        <PasskeyPasswordField
          id="passkey-password-confirm"
          label={t(PASSKEY_PASSWORD_CONFIRM_LABEL)}
          value={confirm}
          autoComplete="new-password"
          onChange={setConfirm}
          onEnter={submit}
          error={touched && lengthError === undefined && mismatch ? t(PASSKEY_PASSWORD_MISMATCH) : undefined}
        />
      ) : null}
    </>
  );

  return (
    <div className="grid w-full gap-4" data-testid={`passkey-password-${mode}`}>
      {username === null ? null : <PasskeyPasswordUsername accountId={accountId} value={username} />}
      {/* The sheet of the glass design groups the fields in one white card; the sign-in card is one already. */}
      {glass && mode === 'change' ? <div className="passkey-step-card grid gap-4 p-4">{fields}</div> : fields}
      {extra}
      {mode === 'change' ? <p className="text-sm leading-[1.43] text-dfxGray-800">{t(stepUp)}</p> : null}
      {busy ? (
        <p role="status" className="text-center text-base leading-[1.5] text-dfxGray-800">
          {t(PASSKEY_PASSWORD_WORKING)}
        </p>
      ) : null}
      {!busy && error !== undefined ? <PasskeyFlowNotice tone="danger" body={t(error)} /> : null}
      {!busy && done !== undefined ? (
        <p role="status" className="text-sm font-semibold leading-[1.43] text-dfxGreen-300">
          {t(done)}
        </p>
      ) : null}
      {/* The way back is the control at the top left of the sheet or the step (CONTRIBUTING.md, "Navigation: the way
          back"), so the form has no Close of its own. A form inside a view of a sheet offers `back`: it returns to the
          sheet's view before, which the X at the top left (it closes the whole sheet) does not. The sign-in's step on
          /login puts its other login there (PasskeyPassword's onOtherLogin), an action and no second way back. */}
      <div className="grid gap-3">
        <PasskeyFlowButton tone="primary" label={t(submitLabel)} onClick={submit} />
        {back ? (
          <PasskeyFlowButton tone="secondary" label={back.label} onClick={back.onClick} disabled={back.disabled} />
        ) : null}
      </div>
    </div>
  );
}

// The settings sheet that changes the password of an open password wallet. `onChange` runs the package's password
// change (every passphrase slot re-wrapped, passkey step-up); the sheet only shows its progress and its answer.
// It also shows until when the wallet stays unlocked on this device and lets the user end that at once.
export function PasskeyPasswordSheet({
  onChange,
  loadDeviceUntil,
  onForgetDevice,
  onClose,
  returnFocus,
  accountId,
  email,
}: {
  // `address`: the e-mail address of an e-mail account, typed in the sheet when the session holds none.
  onChange: (currentPassword: string, newPassword: string, address?: string) => Promise<void>;
  loadDeviceUntil: () => Promise<Date | undefined>;
  onForgetDevice: () => Promise<void>;
  onClose: () => void;
  returnFocus?: HTMLElement | null;
  accountId?: string;
  // An e-mail account (wallet-api feature emailPasswordLogin): its current password confirms the change, and the package needs its
  // address. A session a reload reopened holds none, so the sheet asks for it.
  email?: { address?: string };
}): JSX.Element {
  const { translate, locale } = useSettingsContext();
  const glass = useContext(GlassDesignContext);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [typedAddress, setTypedAddress] = useState('');
  const [addressTouched, setAddressTouched] = useState(false);
  const askAddress = email !== undefined && email.address === undefined;
  const addressError = askAddress ? passkeyEmailError(typedAddress) : undefined;
  const [done, setDone] = useState<string>();
  const [attempt, setAttempt] = useState(0);
  const [deviceUntil, setDeviceUntil] = useState<Date>();
  const [deviceNote, setDeviceNote] = useState<string>();
  const mounted = useRef(true);
  // One removal of the device key at a time; a second click while it runs does nothing.
  const forgetting = useRef(false);
  // A password change is running (set in the click, cleared when its answer is in).
  const changing = useRef(false);

  useEffect(
    () => () => {
      mounted.current = false;
    },
    [],
  );

  useEffect(() => {
    loadDeviceUntil()
      .then((until) => {
        if (mounted.current) setDeviceUntil(until);
      })
      .catch(() => undefined);
  }, []);

  function forgetDevice(): void {
    if (forgetting.current) return;
    forgetting.current = true;
    setDeviceNote(undefined);
    onForgetDevice()
      .then(() => {
        if (!mounted.current) return;
        setDeviceUntil(undefined);
        setDeviceNote(PASSKEY_PASSWORD_DEVICE_FORGOTTEN);
      })
      .catch(() => {
        if (mounted.current) setDeviceNote(PASSKEY_ERROR_FALLBACK);
      })
      .finally(() => {
        forgetting.current = false;
      });
  }

  // The form passes the current password in the mode `change` and takes no second submit while busy.
  function submit(password: string, current?: string): void {
    if (addressError !== undefined) {
      setAddressTouched(true);
      return;
    }
    changing.current = true;
    setBusy(true);
    setError(undefined);
    setDone(undefined);
    const address = email === undefined ? undefined : (email.address ?? normalizePasskeyEmail(typedAddress));
    onChange(current as string, password, address)
      .then(() => {
        if (!mounted.current) return;
        setDone(PASSKEY_PASSWORD_CHANGED);
        // A new, empty form: the old and new password do not stay in the fields after the change.
        setAttempt((value) => value + 1);
      })
      .catch((caught: unknown) => {
        if (mounted.current) setError(passkeyPasswordError(caught) ?? passkeyMessage(caught));
      })
      .finally(() => {
        changing.current = false;
        if (mounted.current) setBusy(false);
      });
  }

  // While a change runs, Escape and a click beside the sheet do nothing either, like the disabled Close at the top left:
  // the sheet stays open until it can show which password is valid.
  function closeUnlessChanging(): void {
    if (!changing.current) onClose();
  }

  return (
    <PasskeySheet
      title={translate('screens/home', PASSKEY_PASSWORD_CHANGE)}
      onClose={closeUnlessChanging}
      busy={busy}
      returnFocus={returnFocus}
    >
      {/* The device unlock first, so its state and its button stay in view above the longer form. */}
      {deviceUntil !== undefined ? (
        <div className="mb-4 grid gap-3" data-testid="passkey-password-device">
          <p className="text-sm leading-[1.43] text-dfxGray-800">
            {translate('screens/home', PASSKEY_PASSWORD_DEVICE_UNTIL, {
              date: deviceUntil.toLocaleString(locale, {
                dateStyle: 'medium',
                timeStyle: 'short',
              }),
            })}
          </p>
          <PasskeyFlowButton
            tone="secondary"
            label={translate('screens/home', PASSKEY_PASSWORD_DEVICE_FORGET)}
            onClick={forgetDevice}
          />
        </div>
      ) : null}
      {deviceNote !== undefined ? (
        <p role="status" className="mb-4 text-sm leading-[1.43] text-dfxGray-800">
          {translate('screens/home', deviceNote)}
        </p>
      ) : null}
      {askAddress ? (
        <div className={glass ? 'passkey-step-card mb-4 p-4' : 'mb-4'}>
          <PasskeyPasswordField
            id="passkey-password-email"
            type="email"
            label={translate('screens/home', PASSKEY_EMAIL_LABEL)}
            value={typedAddress}
            autoComplete="username"
            onChange={setTypedAddress}
            onEnter={() => setAddressTouched(true)}
            disabled={busy}
            error={addressTouched && addressError !== undefined ? translate('screens/home', addressError) : undefined}
          />
        </div>
      ) : null}
      <PasskeyPasswordForm
        key={attempt}
        mode="change"
        busy={busy}
        error={error}
        done={done}
        onSubmit={submit}
        accountId={accountId}
        stepUp={email === undefined ? undefined : PASSKEY_EMAIL_CHANGE_STEP_UP}
        username={email === undefined ? undefined : askAddress ? null : email.address}
      />
    </PasskeySheet>
  );
}

// The full screen of the login flow: set the password of a new password account, or unlock an existing one. The
// checkbox keeps the wallet unlocked on this device for `rememberDays` days after the password: the next passkey
// sign-in on this device then opens it without the password. Off, the device keeps nothing. Its value lives with the
// caller, so it survives a switch from one step to the other. `notice` says why a step shows (translation key).
export default function PasskeyPassword({
  mode,
  busy,
  error,
  notice,
  rememberDays,
  remember,
  onRememberChange,
  onSubmit,
  onCancel,
  onOtherLogin,
  accountId,
  email = false,
}: {
  mode: 'set' | 'unlock';
  busy: boolean;
  error?: string;
  notice?: string;
  rememberDays: number;
  remember: boolean;
  onRememberChange: (remember: boolean) => void;
  onSubmit: (password: string) => void;
  // The way back at the top left; without it the step draws none (on /login the arrow of the app header is the way
  // back, and its removal of the screen gives the step up).
  onCancel?: () => void;
  // The other login, an action of the step itself below the form (no second way back): "Use another passkey", for an
  // e-mail account "Use a passkey instead". Only where the step has no way back of its own (/login).
  onOtherLogin?: () => void;
  accountId?: string;
  // The unlock step of an e-mail account a reload reopened (wallet-api feature emailPasswordLogin): no passkey in its sentences.
  email?: boolean;
}): JSX.Element {
  const { translate } = useSettingsContext();
  const t = (key: string) => translate('screens/home', key);
  const glass = useContext(GlassDesignContext) !== null;
  const setIntro = glass ? PASSKEY_PASSWORD_SET_SHORT : PASSKEY_PASSWORD_SET_INTRO;
  const intro = mode === 'set' ? setIntro : email ? PASSKEY_EMAIL_UNLOCK_INTRO : PASSKEY_PASSWORD_UNLOCK_INTRO;
  const setHeading = glass ? PASSKEY_PASSWORD_SET_SHORT_HEADING : PASSKEY_PASSWORD_SET_HEADING;

  return (
    <PasskeyFlowFrame
      variant={mode === 'set' ? 'signup' : 'start'}
      actions={null}
      // Back gives the running password step up (also while busy), as Cancel did at the bottom before.
      back={onCancel ? { label: t('Back'), onClick: onCancel } : undefined}
    >
      <PasskeyMiniCard testId="passkey-password-card" idPrefix="dfxpassword" walletLabel={t('Wallet')} name="" />
      <h2 className="text-center text-lg font-bold leading-[1.3] text-dfxBlue-800">
        {t(mode === 'set' ? setHeading : PASSKEY_PASSWORD_UNLOCK_HEADING)}
      </h2>
      <p
        className={
          glass
            ? '-mt-3 text-center text-sm leading-[1.43] text-dfxGray-800'
            : 'text-left text-base leading-[1.5] text-dfxGray-800'
        }
      >
        {t(intro)}
      </p>
      {mode === 'set' && !glass ? <PasskeyFlowNotice tone="info" body={t(PASSKEY_PASSWORD_NO_RECOVERY)} /> : null}
      {notice !== undefined ? <PasskeyFlowNotice tone="info" body={t(notice)} /> : null}
      {glass ? null : (
        <label
          htmlFor="passkey-password-remember"
          className="flex items-start gap-3 text-left text-sm leading-[1.43] text-dfxBlue-800"
        >
          <input
            id="passkey-password-remember"
            type="checkbox"
            className="mt-0.5 h-4 w-4 shrink-0 accent-dfxBlue-800"
            checked={remember}
            disabled={busy}
            onChange={(event) => onRememberChange(event.target.checked)}
          />
          <span>
            {translate('screens/home', email ? PASSKEY_EMAIL_REMEMBER : PASSKEY_PASSWORD_REMEMBER, {
              days: String(rememberDays),
            })}
          </span>
        </label>
      )}
      <PasskeyPasswordForm
        extra={
          glass ? (
            <PasskeyRememberShort
              id="passkey-password-remember"
              days={rememberDays}
              checked={remember}
              disabled={busy}
              onChange={onRememberChange}
            />
          ) : undefined
        }
        mode={mode}
        busy={busy}
        error={error}
        onSubmit={(password) => onSubmit(password)}
        accountId={accountId}
        back={
          onOtherLogin
            ? { label: t(email ? PASSKEY_PASSWORD_TO_PASSKEY : PASSKEY_PASSWORD_OTHER_PASSKEY), onClick: onOtherLogin }
            : undefined
        }
      />
    </PasskeyFlowFrame>
  );
}
