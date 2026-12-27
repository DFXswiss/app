import { Blockchain } from '@dfx.swiss/react';
import { useEffect, useRef, useState, type FormEvent, type JSX, type RefObject } from 'react';
import { useSettingsContext } from '../../contexts/settings.context';
import { WalletType } from '../../contexts/wallet.context';
import { useSignInChallenge } from '../../hooks/sign-in-challenge.hook';
import { downloadFile } from '../../util/utils';
import { agentAccount, createAgentFile } from './agent-wallet';
import { ConnectBase } from './connect-base';
import type { Account, ConnectProps } from './connect-shared';

const field = 'mt-1 w-full border border-dfxGray-600 px-3 py-2 font-normal';
const secretInput = {
  type: 'password',
  autoComplete: 'off',
  spellCheck: false,
  required: true,
  maxLength: 256,
  'data-1p-ignore': 'true',
  'data-lpignore': 'true',
  'data-form-type': 'other',
} as const;

export default function ConnectAgent(props: ConnectProps): JSX.Element {
  const { translate } = useSettingsContext();
  const t = (text: string) => translate('screens/home', text);
  const { getSignInfo } = useSignInChallenge();
  const [creating, setCreating] = useState(false);
  const [created, setCreated] = useState<string>();
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState<string>();
  const [showSignInError, setShowSignInError] = useState(true);
  const fileInput = useRef<HTMLInputElement>(null);
  const password = useRef<HTMLInputElement>(null);
  const confirmation = useRef<HTMLInputElement>(null);
  const operation = useRef(0);

  useEffect(
    () => () => {
      operation.current++;
    },
    [],
  );

  // Reads a password field and clears it at once. Both forms always render the password field, and the creation form
  // the confirmation field, while their handlers can run, so the ref is set.
  function take(field: RefObject<HTMLInputElement | null>): string {
    const input = field.current as HTMLInputElement;
    const value = input.value;
    input.value = '';
    return value;
  }

  function takePassword() {
    return take(password);
  }

  async function create(event: FormEvent) {
    event.preventDefault();
    if (saving) return;
    const value = takePassword();
    const matches = value === take(confirmation);
    if (!matches || value.trim().length < 16) {
      setFailure('Use at least 16 characters and enter the same password twice.');
      return;
    }
    const id = ++operation.current;
    setSaving(true);
    setFailure(undefined);
    try {
      const { address, json } = await createAgentFile(value);
      if (id !== operation.current) return;
      downloadFile(new Blob([json], { type: 'application/json' }), {}, 'dfx-agent-' + address + '.json');
      // Require the saved file before creating the account. A lost or blocked download cannot strand a new account.
      setCreated(address);
      setCreating(false);
    } catch {
      if (id === operation.current) setFailure('Could not save the key file. Try again.');
    } finally {
      if (id === operation.current) setSaving(false);
    }
  }

  async function getAccount(): Promise<Account> {
    const file = fileInput.current?.files?.[0];
    const value = takePassword();
    if (!file) throw new Error('Check the key file and its password.');
    const id = ++operation.current;
    return agentAccount(file, value, getSignInfo, () => id === operation.current, created);
  }

  return (
    <ConnectBase
      {...props}
      isSupported={() => true}
      getAccount={getAccount}
      signMessage={async () => {
        throw new Error('Missing agent signature');
      }}
      renderContent={({ connect, isConnecting, error, back }) => {
        const busy = saving || isConnecting;
        // The error of a sign-in belongs to that attempt: once the visitor switches the form or creates a wallet it is
        // hidden until the next sign-in, which clears or replaces it (ConnectBase).
        const message =
          failure ??
          (!creating &&
            showSignInError &&
            error &&
            (error === 'Check the key file and its password.' ||
            error === 'Could not verify the DFX sign-in request. Try again.'
              ? error
              : 'Connection failed!'));
        return (
          <form
            key={creating ? 'new' : 'open'}
            data-dfx-agent={creating ? 'create' : 'login'}
            className="w-full flex flex-col gap-4 text-left text-dfxBlue-800"
            autoComplete="off"
            aria-busy={busy}
            onSubmit={
              creating
                ? create
                : (event) => {
                    event.preventDefault();
                    if (busy) return;
                    setShowSignInError(true);
                    void connect(Blockchain.ETHEREUM);
                  }
            }
          >
            <h3 className="text-lg font-bold">{t('Key pair (suitable for AI agents)')}</h3>
            <p className="text-sm text-dfxGray-800" role="status">
              {creating
                ? t(
                    'Save the encrypted Ethereum key file. You need the file and its password for every login. DFX cannot recover them.',
                  )
                : created
                  ? t('Open the file you just saved to complete your first login.')
                  : t(
                      'Open your agent’s Ethereum key file on this device. Only the address and login proof go to DFX.',
                    )}
            </p>
            {created && <code className="break-all text-sm">{created}</code>}
            {!creating && (
              <label className="font-semibold">
                {t('Encrypted key file')}
                <input
                  ref={fileInput}
                  type="file"
                  accept=".json,application/json"
                  className={field}
                  required
                  disabled={busy}
                />
              </label>
            )}
            <label className="font-semibold">
              {creating ? t('New password (at least 16 characters)') : t('Key file password')}
              <input {...secretInput} ref={password} className={field} disabled={busy} />
            </label>
            {creating && (
              <label className="font-semibold">
                {t('Repeat the key file password')}
                <input {...secretInput} ref={confirmation} className={field} disabled={busy} />
              </label>
            )}
            {message && (
              <p className="text-dfxRed-150" role="alert">
                {t(message)}
              </p>
            )}
            <button
              className="dfx-wallet-primary-action bg-dfxBlue-800 text-white font-semibold px-4 py-3"
              type="submit"
              disabled={busy}
            >
              {busy
                ? t('Please wait…')
                : creating
                  ? t('Create wallet and save file')
                  : translate('general/actions', 'Login')}
            </button>
            <button
              type="button"
              className="font-semibold text-dfxBlue-800"
              disabled={busy}
              onClick={() => {
                setCreated(undefined);
                setCreating(!creating && !created);
                setFailure(undefined);
                setShowSignInError(false);
              }}
            >
              {creating || created ? t('Open an existing wallet') : t('Create an agent wallet')}
            </button>
            {!creating && !created && (
              <button
                type="button"
                className="text-dfxBlue-800"
                disabled={busy}
                onClick={() => props.onSwitch(WalletType.CLI_ETH)}
              >
                {t('Sign with an external key')}
              </button>
            )}
            <button
              type="button"
              className="text-dfxGray-800"
              onClick={() => {
                operation.current++;
                back();
              }}
            >
              {translate('general/actions', 'Cancel')}
            </button>
          </form>
        );
      }}
    />
  );
}
