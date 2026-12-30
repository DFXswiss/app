import { useState, useSyncExternalStore, type JSX } from 'react';
import { useSettingsContext } from '../../../contexts/settings.context';
import {
  answerConfirmationPassword,
  cancelConfirmationPassword,
  currentConfirmationRequest,
  subscribeConfirmationRequest,
  type ConfirmationRequest,
} from './passkey-confirm-request';
import { PASSKEY_ERROR_EMAIL_LOGIN_FAILED, passkeyErrorCode } from './passkey-error-text';
import { PasskeyFlowButton, PasskeyFlowNotice } from './passkey-login-frame';
import {
  PASSKEY_EMAIL_LABEL,
  PASSKEY_PASSWORD_EMPTY,
  PASSKEY_PASSWORD_LABEL,
  PasskeyPasswordField,
  normalizePasskeyEmail,
  passkeyEmailError,
  passkeyPasswordError,
} from './passkey-password';
import PasskeySheet from './passkey-sheet';

// The prompt of the payment confirmation of an e-mail account (wallet-api#176, packages#358, packages#356): it has no
// passkey, so the password gate of the wallet package asks for its wallet password where a passkey account confirms
// with its passkey. The gate derives the signing key from the password on the device; this prompt only collects the
// password (and, when the tab does not know it, the e-mail address for a new sign-in) and hands it to the gate. The X,
// Escape and a click beside the sheet cancel it: the gate fails, the wallet package releases the prepared payment and
// nothing is signed.

export const PASSKEY_CONFIRM_PASSWORD_TITLE = 'Confirm the payment';
export const PASSKEY_CONFIRM_PASSWORD_INTRO = 'Enter the password of your wallet to confirm this payment.';
export const PASSKEY_CONFIRM_PASSWORD_ADDRESS =
  'Your wallet signs in again to confirm payments. Enter its e-mail address as well.';
export const PASSKEY_CONFIRM_PASSWORD_SUBMIT = 'Confirm';

function refusalText(error: unknown): string | undefined {
  if (passkeyErrorCode(error) === 'EmailLoginFailed') return PASSKEY_ERROR_EMAIL_LOGIN_FAILED;
  return passkeyPasswordError(error);
}

/** The prompt, shown over the wallet while the gate waits for the password. */
export default function PasskeyConfirmPassword(): JSX.Element | null {
  const request = useSyncExternalStore(subscribeConfirmationRequest, currentConfirmationRequest);
  if (!request) return null;
  // Keyed by the request: a new request (a retry after a wrong password) starts with empty fields.
  return <ConfirmPasswordSheet key={request.id} request={request} />;
}

function ConfirmPasswordSheet({ request }: { request: ConfirmationRequest }): JSX.Element {
  const { translate } = useSettingsContext();
  const t = (key: string) => translate('screens/home', key);
  const [password, setPassword] = useState('');
  const [address, setAddress] = useState('');
  const [touched, setTouched] = useState(false);
  const addressError = request.askAddress ? passkeyEmailError(address) : undefined;
  const passwordError = password === '' ? PASSKEY_PASSWORD_EMPTY : undefined;
  // The refusal of the previous try, as the password steps show it: the package's (`slot-auth-failed`, or wallet-api's
  // rate limit), or wallet-api's of the new sign-in that sends the confirmation key (EmailLoginFailed).
  const previous = request.error === undefined ? undefined : refusalText(request.error);

  function submit(): void {
    setTouched(true);
    if (addressError !== undefined || passwordError !== undefined) return;
    answerConfirmationPassword(
      request.askAddress ? { password, address: normalizePasskeyEmail(address) } : { password },
    );
  }

  return (
    <PasskeySheet
      title={t(PASSKEY_CONFIRM_PASSWORD_TITLE)}
      mark="passkey-confirm-sheet"
      onClose={cancelConfirmationPassword}
    >
      <div className="grid gap-4" data-testid="passkey-confirm-password">
        <p className="text-left text-base leading-[1.5] text-dfxGray-800">{t(PASSKEY_CONFIRM_PASSWORD_INTRO)}</p>
        {request.askAddress ? (
          <>
            <PasskeyFlowNotice body={t(PASSKEY_CONFIRM_PASSWORD_ADDRESS)} />
            <PasskeyPasswordField
              id="passkey-confirm-address"
              type="email"
              label={t(PASSKEY_EMAIL_LABEL)}
              value={address}
              autoComplete="username"
              onChange={setAddress}
              onEnter={submit}
              error={touched && addressError !== undefined ? t(addressError) : undefined}
            />
          </>
        ) : null}
        <PasskeyPasswordField
          id="passkey-confirm-password-field"
          label={t(PASSKEY_PASSWORD_LABEL)}
          value={password}
          autoComplete="current-password"
          onChange={setPassword}
          onEnter={submit}
          error={touched && passwordError !== undefined ? t(passwordError) : undefined}
        />
        {previous !== undefined ? <PasskeyFlowNotice tone="danger" body={t(previous)} /> : null}
        <PasskeyFlowButton tone="primary" label={t(PASSKEY_CONFIRM_PASSWORD_SUBMIT)} onClick={submit} />
      </div>
    </PasskeySheet>
  );
}
