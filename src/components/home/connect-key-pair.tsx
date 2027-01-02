import { ApiError, type KeyPairChallenge, useAuth, useSessionContext } from '@dfx.swiss/react';
import { SpinnerSize, StyledLoadingSpinner } from '@dfx.swiss/react-components';
import { useEffect, useRef, useState, type FormEvent, type JSX } from 'react';
import { useSettingsContext } from '../../contexts/settings.context';
import { useWalletContext } from '../../contexts/wallet.context';
import { retriedRead } from '../../util/retried-read.util';

// Base64url without padding of the 32 bytes of the public key and of the 64 bytes of the signature, as the DFX API
// takes them.
const PUBLIC_KEY = '[A-Za-z0-9_\\-]{42}[AEIMQUYcgkosw048]';
const SIGNATURE = '[A-Za-z0-9_\\-]{85}[AQgw]';

const field = 'mt-1 w-full border border-dfxGray-600 px-3 py-2 font-normal';
const input = { type: 'text', autoComplete: 'off', autoCapitalize: 'none', spellCheck: false, required: true } as const;

function errorText(error: ApiError): string {
  switch (error.statusCode) {
    case 400:
      return 'The public key or the signature is not valid.';
    case 401:
      return 'Login failed. Sign the new challenge and try again.';
    case 403:
      return 'This login is not allowed. Please contact our support.';
    case 429:
      return 'Too many attempts. Please wait a moment and try again.';
    default:
      return 'Something went wrong. Please try again.';
  }
}

// The key pair login: the public key brings the challenge, its signature signs in. The page never asks for the private
// key.
export default function ConnectKeyPair({ onLogin }: { onLogin: () => void }): JSX.Element {
  const { translate } = useSettingsContext();
  const t = (text: string) => translate('screens/home', text);
  const { getInviteConfig, requestKeyPairChallenge, signInWithKeyPair } = useAuth();
  const { setSession } = useWalletContext();
  const { logout } = useSessionContext();

  const [isOffered, setIsOffered] = useState<boolean>();
  const [publicKey, setPublicKey] = useState('');
  const [signature, setSignature] = useState('');
  const [challenge, setChallenge] = useState<KeyPairChallenge>();
  // counts the challenges asked for the same key: each one is good for one attempt
  const [round, setRound] = useState(0);
  const [isSigningIn, setIsSigningIn] = useState(false);
  const [error, setError] = useState<string>();
  const isMounted = useRef(true);

  useEffect(() => {
    isMounted.current = true;
    // an API that does not have the login yet answers without the field, which counts as not offered
    retriedRead(() => getInviteConfig(), { isCurrent: () => isMounted.current })
      .then((config) => config?.keyPairLogin === true)
      .catch(() => false)
      .then((offered) => isMounted.current && setIsOffered(offered));
    return () => {
      isMounted.current = false;
    };
  }, []);

  useEffect(() => {
    setChallenge(undefined);
    if (!new RegExp(`^${PUBLIC_KEY}$`).test(publicKey)) return undefined;

    let isCurrent = true;
    requestKeyPairChallenge(publicKey)
      .then((answer) => isCurrent && setChallenge(answer))
      .catch((e: ApiError) => isCurrent && setError(errorText(e)));
    return () => {
      isCurrent = false;
    };
  }, [publicKey, round]);

  async function signIn(event: FormEvent) {
    event.preventDefault();
    if (isSigningIn) return;
    setError(undefined);
    // without a challenge (its request failed) the button asks for one again
    if (!challenge) return setRound((count) => count + 1);

    setIsSigningIn(true);
    try {
      const { accessToken } = await signInWithKeyPair(publicKey, challenge.challenge, signature);
      if (!isMounted.current) return;
      await logout();
      await setSession(accessToken);
      onLogin();
    } catch (e) {
      if (!isMounted.current) return;
      setError(errorText(e as ApiError));
      setSignature('');
      setRound((count) => count + 1);
      setIsSigningIn(false);
    }
  }

  if (isOffered === undefined) return <StyledLoadingSpinner size={SpinnerSize.LG} />;
  if (!isOffered) {
    return (
      <p className="text-dfxGray-800" role="status">
        {t('This login method is not available.')}
      </p>
    );
  }

  return (
    <form
      name="key-pair-login"
      aria-label={t('Key pair (suitable for AI agents)')}
      className="w-full flex flex-col gap-4 text-left text-dfxBlue-800"
      autoComplete="off"
      aria-busy={isSigningIn}
      onSubmit={signIn}
    >
      <label className="font-semibold">
        {t('Public key (Ed25519, base64url)')}
        <input
          {...input}
          name="publicKey"
          pattern={PUBLIC_KEY}
          className={field}
          value={publicKey}
          disabled={isSigningIn}
          onChange={(e) => {
            setError(undefined);
            setPublicKey(e.target.value.trim());
          }}
        />
      </label>
      <label className="font-semibold">
        {t('Challenge')}
        <textarea
          name="challenge"
          rows={7}
          readOnly
          className={`${field} break-all font-mono text-xs`}
          value={challenge?.message ?? ''}
        />
      </label>
      <label className="font-semibold">
        {t('Signature (base64url)')}
        <input
          {...input}
          name="signature"
          pattern={SIGNATURE}
          // needed only once there is a challenge to sign
          required={challenge !== undefined}
          className={field}
          value={signature}
          disabled={isSigningIn}
          onChange={(e) => setSignature(e.target.value.trim())}
        />
      </label>
      {error && (
        <p className="text-dfxRed-150" role="alert">
          {t(error)}
        </p>
      )}
      <button
        className="dfx-wallet-primary-action bg-dfxBlue-800 text-white font-semibold px-4 py-3"
        type="submit"
        disabled={isSigningIn}
      >
        {translate('general/actions', 'Login')}
      </button>
    </form>
  );
}
