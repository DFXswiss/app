import { Blockchain, useAuthContext, useSessionContext, useUserContext } from '@dfx.swiss/react';
import { StyledButton, StyledButtonColor, StyledButtonWidth, StyledVerticalStack } from '@dfx.swiss/react-components';
import {
  checkPasskeyPlatform,
  LoginAutoSigner,
  openInSystemBrowser,
  type AuthResult,
  type PlatformReport,
} from '@dfx.swiss/wallet';
import { jwtDecode } from 'jwt-decode';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useSettingsContext } from '../../../contexts/settings.context';
import { useWalletContext, WalletType } from '../../../contexts/wallet.context';
import { ConnectProps } from '../connect-shared';
import { useNavigation } from '../../../hooks/navigation.hook';
import PasskeyDesk, { bitcoinLoginRing } from './passkey-desk';
import type { ReceiveFamily } from './passkey-transfer';
import type { PasskeyHistory } from './passkey-wallet-history';
import {
  passkeyDismissed,
  passkeyMessage,
  passkeyOsTooOld,
  passkeyPlatformBlock,
  passkeyPlatformView,
  passkeyPrfUnsupported,
  passkeyShowIosHint,
  passkeyUnknownCredential,
  PASSKEY_CHOICE_HEADING,
  PASSKEY_COPY_LINK,
  PASSKEY_CREATE,
  PASSKEY_EMAIL_BODY,
  PASSKEY_EMAIL_CONTINUE,
  PASSKEY_EMAIL_HEADING,
  PASSKEY_EXISTING,
  PASSKEY_GENERIC_ERROR,
  PASSKEY_IN_APP_BODY,
  PASSKEY_IN_APP_HEADING,
  PASSKEY_IN_APP_IOS,
  PASSKEY_LINK_COPIED,
  PASSKEY_LOGIN_HEADING,
  PASSKEY_OPEN_BROWSER,
  PASSKEY_PLATFORM_BLOCK,
  PASSKEY_PREPARING,
  PASSKEY_PRF_UNSUPPORTED,
  PASSKEY_RETRY,
  PASSKEY_UNKNOWN_BODY,
  PASSKEY_UNKNOWN_HEADING,
  walletEnvForHost,
} from './passkey-host';
import {
  getOpenPasskey,
  sameSession,
  setOpenPasskey,
  setPasskeySigningIn,
  subscribeOpenPasskey,
} from './passkey-session';
import { createWalletClient } from './wallet-client';

export { passkeyPlatformBlock, walletEnvForHost };

type SheetView = 'idle' | 'choice' | 'email' | 'unknown' | 'error';
type CeremonyEntry = 'login' | 'authenticate' | 'register';

const PASSKEY_DID_NOT_UNLOCK =
  'This passkey did not unlock the wallet. Please try again with the passkey of this wallet.';

const PASSKEY_OTHER_ACCOUNT = 'This Bitcoin address belongs to another DFX account. Please contact support.';
const PASSKEY_EVM_OTHER_ACCOUNT = 'This Ethereum address belongs to another DFX account. Please contact support.';

function accountClaim(token: string | undefined): number {
  if (token === undefined) throw new Error('');
  const account = jwtDecode<{ account?: number }>(token).account;
  if (typeof account !== 'number') throw new Error('');
  return account;
}

declare global {
  interface Window {
    __dfxHandbookPasskeyHistory?: PasskeyHistory;
    __dfxHandbookPasskeyBalance?: { chf: number; eur: number };
    __dfxHandbookPasskeyAssets?: { name: string; amount: string; chf: number; eur: number; network?: string }[];
    __dfxHandbookPasskeyReceiveError?: ReceiveFamily;
  }
}

function isMail(value: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim());
}

function pageUrl(): string {
  const [beforeHash] = window.location.href.split('#');
  return beforeHash;
}

async function copyPageUrl(): Promise<boolean> {
  const url = pageUrl();
  const clipboard = navigator.clipboard;
  if (clipboard && typeof clipboard.writeText === 'function') {
    try {
      await clipboard.writeText(url);
      return true;
    } catch {
      void 0;
    }
  }
  const textarea = document.createElement('textarea');
  textarea.value = url;
  textarea.setAttribute('readonly', '');
  textarea.style.position = 'fixed';
  textarea.style.top = '0';
  textarea.style.left = '-9999px';
  document.body.appendChild(textarea);
  try {
    textarea.select();
    return document.execCommand('copy');
  } finally {
    textarea.remove();
  }
}

// Register and log in on the page host, then keep the account in this tab so the rest of the
// merged passkey routes can be tried. /wallet opens this screen without a flag. The tile on /login
// stays behind ?feature=Passkey.
export default function ConnectPasskey(props: ConnectProps): JSX.Element {
  const { isConnect, onCancel, onLogin }: ConnectProps = props;
  const { translate } = useSettingsContext();
  const { login } = useWalletContext();
  const { logout } = useSessionContext();
  const { getAuthToken } = useAuthContext();
  const { reloadUser, isUserLoading } = useUserContext();
  const { navigate } = useNavigation();
  const open = useSyncExternalStore(subscribeOpenPasskey, getOpenPasskey, getOpenPasskey);
  const [report, setReport] = useState<PlatformReport | undefined>();
  const [mail, setMail] = useState('');
  const [busy, setBusy] = useState(false);
  const [opening, setOpening] = useState(false);
  const [error, setError] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const [view, setView] = useState<SheetView>('idle');
  const [entry, setEntry] = useState<CeremonyEntry>('login');
  const [sheetError, setSheetError] = useState<string>();
  const [copied, setCopied] = useState(false);
  const busyRef = useRef(false);
  const unknownOfferedRef = useRef(false);
  const copiedTimer = useRef<ReturnType<typeof setTimeout>>();
  const abandonedRef = useRef(false);
  const signingRef = useRef(false);

  useEffect(() => {
    let cancelled = false;
    void checkPasskeyPlatform(walletEnvForHost(window.location.hostname)).then((next) => {
      if (!cancelled) setReport(next);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    return () => {
      abandonedRef.current = true;
      if (signingRef.current) {
        signingRef.current = false;
        setPasskeySigningIn(false);
      }
      if (copiedTimer.current !== undefined) clearTimeout(copiedTimer.current);
    };
  }, []);

  function markCopied(): void {
    if (copiedTimer.current !== undefined) clearTimeout(copiedTimer.current);
    setCopied(true);
    copiedTimer.current = setTimeout(() => {
      setCopied(false);
      copiedTimer.current = undefined;
    }, 1200);
  }

  async function remember(result: AuthResult, initialSession: AuthResult | undefined): Promise<void> {
    if (abandonedRef.current || getOpenPasskey() !== initialSession) {
      result.keys?.wipe();
      return;
    }
    if (result.state !== 'unlocked' || !result.keys) {
      result.keys?.wipe();
      setSheetError(PASSKEY_DID_NOT_UNLOCK);
      return;
    }
    setOpenPasskey(result);
  }

  function applyCeremonyError(nextEntry: CeremonyEntry, caught: unknown): void {
    if (passkeyDismissed(caught)) {
      if (nextEntry === 'login' && unknownOfferedRef.current) {
        setView('unknown');
        return;
      }
      if (nextEntry === 'register') {
        setView('email');
        return;
      }
      setView('choice');
      return;
    }
    if (passkeyUnknownCredential(caught) && (nextEntry === 'login' || nextEntry === 'authenticate')) {
      unknownOfferedRef.current = true;
      setView('unknown');
      return;
    }
    if (passkeyPrfUnsupported(caught)) {
      setSheetError(PASSKEY_PRF_UNSUPPORTED);
      setView('error');
      return;
    }
    setSheetError(PASSKEY_GENERIC_ERROR);
    setView('error');
  }

  async function run(
    nextEntry: CeremonyEntry,
    action: (initialSession: AuthResult | undefined) => Promise<void>,
  ): Promise<void> {
    if (busyRef.current) return;
    const initialSession = getOpenPasskey();
    busyRef.current = true;
    setBusy(true);
    setEntry(nextEntry);
    setNotice(undefined);
    setSheetError(undefined);
    try {
      await action(initialSession);
      if (abandonedRef.current) return;
      unknownOfferedRef.current = false;
      setView('idle');
    } catch (caught) {
      if (abandonedRef.current) return;
      applyCeremonyError(nextEntry, caught);
    } finally {
      busyRef.current = false;
      if (!abandonedRef.current) setBusy(false);
    }
  }

  async function openApp(path: '/buy' | '/sell' | '/swap'): Promise<void> {
    if (busyRef.current) return;
    const session = getOpenPasskey();
    if (!session?.keys) return;
    const keys = session.keys;
    busyRef.current = true;
    setOpening(true);
    setError(undefined);
    try {
      if (!isConnect) {
        await logout();
        if (abandonedRef.current || !sameSession(getOpenPasskey(), session)) return;
      }
      const priorAccount = isConnect ? accountClaim(getAuthToken()) : undefined;
      const env = walletEnvForHost(window.location.hostname);
      signingRef.current = true;
      setPasskeySigningIn(true);
      await login(
        WalletType.PASSKEY,
        keys.evm(0).address,
        Blockchain.ETHEREUM,
        async (address, message) => new LoginAutoSigner(keys, env).sign('evm', address, message),
        undefined,
        false,
      );
      const evmAccount = accountClaim(getAuthToken());
      if (priorAccount !== undefined && evmAccount !== priorAccount) throw new Error(PASSKEY_EVM_OTHER_ACCOUNT);
      if (abandonedRef.current || !sameSession(getOpenPasskey(), session)) {
        await logout();
        return;
      }
      const loginRing = bitcoinLoginRing(keys);
      try {
        await login(
          WalletType.PASSKEY,
          loginRing.ring.bitcoinAddress(0, 0).address,
          Blockchain.BITCOIN,
          async (address, message) => new LoginAutoSigner(loginRing.ring, env).sign('bitcoin', address, message),
          undefined,
          false,
        );
        if (accountClaim(getAuthToken()) !== evmAccount) throw new Error(PASSKEY_OTHER_ACCOUNT);
        if (abandonedRef.current || !sameSession(getOpenPasskey(), session)) {
          await logout();
          return;
        }
        await login(
          WalletType.PASSKEY,
          keys.evm(0).address,
          Blockchain.ETHEREUM,
          async (address, message) => new LoginAutoSigner(keys, env).sign('evm', address, message),
          undefined,
          false,
        );
        if (accountClaim(getAuthToken()) !== evmAccount) throw new Error(PASSKEY_EVM_OTHER_ACCOUNT);
      } finally {
        loginRing.release();
      }
      if (abandonedRef.current || !sameSession(getOpenPasskey(), session)) {
        await logout();
        return;
      }
      await reloadUser();
      if (abandonedRef.current || !sameSession(getOpenPasskey(), session)) {
        await logout();
        return;
      }
      if (isConnect) {
        onLogin();
        onCancel();
      } else {
        navigate(path);
      }
    } catch (caught) {
      try {
        await logout();
      } catch {
        void 0;
      }
      if (abandonedRef.current) return;
      setError(passkeyMessage(caught));
    } finally {
      busyRef.current = false;
      if (!abandonedRef.current) {
        signingRef.current = false;
        setPasskeySigningIn(false);
      }
      if (!abandonedRef.current) setOpening(false);
    }
  }

  function startLogin(): void {
    void run('login', async (initialSession) => {
      const result = await createWalletClient().login();
      await remember(result, initialSession);
    });
  }

  function startAuthenticate(): void {
    void run('authenticate', async (initialSession) => {
      const result = await createWalletClient().login();
      await remember(result, initialSession);
    });
  }

  function startRegister(): void {
    const address = mail.trim();
    if (!isMail(address)) return;
    void run('register', async (initialSession) => {
      const result = await createWalletClient().register({ mail: address });
      await remember(result, initialSession);
    });
  }

  function openEmail(): void {
    setView('email');
  }

  function retryError(): void {
    if (entry === 'register') {
      setSheetError(undefined);
      setView('email');
      return;
    }
    if (entry === 'authenticate') {
      startAuthenticate();
      return;
    }
    startLogin();
  }

  async function onCopyLink(): Promise<void> {
    try {
      if (await copyPageUrl()) markCopied();
    } catch {
      return;
    }
  }

  function closeButton(): JSX.Element {
    return (
      <StyledButton
        width={StyledButtonWidth.FULL}
        color={StyledButtonColor.RED}
        label={translate('general/actions', 'Close')}
        onClick={onCancel}
      />
    );
  }

  function preparing(): JSX.Element {
    return (
      <StyledVerticalStack gap={2} center>
        <p role="status" className="text-center text-dfxGray-700">
          {translate('screens/home', PASSKEY_PREPARING)}
        </p>
        {closeButton()}
      </StyledVerticalStack>
    );
  }

  if (open) {
    return (
      <StyledVerticalStack gap={2} center full>
        {error ? (
          <p role="alert" className="text-center text-dfxRed-150">
            {translate('screens/home', error)}
          </p>
        ) : null}
        <PasskeyDesk
          opening={opening}
          actionsLocked={isUserLoading}
          onOpenApp={(path) => void openApp(path)}
          onHome={() => navigate('/')}
          balance={process.env.NODE_ENV === 'production' ? undefined : window.__dfxHandbookPasskeyBalance}
          assets={process.env.NODE_ENV === 'production' ? undefined : window.__dfxHandbookPasskeyAssets}
          history={process.env.NODE_ENV === 'production' ? undefined : window.__dfxHandbookPasskeyHistory}
          receiveError={process.env.NODE_ENV === 'production' ? undefined : window.__dfxHandbookPasskeyReceiveError}
          onCancel={onCancel}
          onRevoked={() => setNotice('The passkey wallet was revoked.')}
        />
      </StyledVerticalStack>
    );
  }

  if (busy) return preparing();

  const osValue = report === undefined ? undefined : (report as { os?: unknown }).os;
  const os = typeof osValue === 'string' ? osValue : undefined;
  const platform = passkeyPlatformView(report);

  if (platform === 'pending') return preparing();

  if (platform === 'in-app') {
    return (
      <StyledVerticalStack gap={2} center>
        <p className="text-center text-dfxBlue-800">{translate('screens/home', PASSKEY_IN_APP_HEADING)}</p>
        <p className="text-center text-dfxGray-700">{translate('screens/home', PASSKEY_IN_APP_BODY)}</p>
        {passkeyShowIosHint(navigator.userAgent) ? (
          <p className="text-center text-dfxGray-700">{translate('screens/home', PASSKEY_IN_APP_IOS)}</p>
        ) : null}
        <StyledButton
          width={StyledButtonWidth.FULL}
          label={translate('screens/home', PASSKEY_OPEN_BROWSER)}
          onClick={() => openInSystemBrowser(pageUrl())}
        />
        <StyledButton
          width={StyledButtonWidth.FULL}
          color={StyledButtonColor.GRAY}
          label={translate('screens/home', copied ? PASSKEY_LINK_COPIED : PASSKEY_COPY_LINK)}
          onClick={() => void onCopyLink()}
        />
      </StyledVerticalStack>
    );
  }

  if (platform === 'os-old') {
    const osHint = passkeyOsTooOld(os);
    return (
      <StyledVerticalStack gap={2} center>
        <p role="status" className="text-center text-dfxGray-700">
          {translate(
            'screens/home',
            osHint.key,
            osHint.version === undefined ? undefined : { version: osHint.version },
          )}
        </p>
        {closeButton()}
      </StyledVerticalStack>
    );
  }

  if (platform === 'blocked') {
    return (
      <StyledVerticalStack gap={2} center>
        <p className="text-center text-dfxGray-700">{translate('screens/home', PASSKEY_PLATFORM_BLOCK)}</p>
        {closeButton()}
      </StyledVerticalStack>
    );
  }

  if (view === 'choice') {
    return (
      <StyledVerticalStack gap={2} center>
        <p className="text-center text-dfxBlue-800">{translate('screens/home', PASSKEY_CHOICE_HEADING)}</p>
        <StyledButton
          width={StyledButtonWidth.FULL}
          label={translate('screens/home', PASSKEY_EXISTING)}
          onClick={() => startAuthenticate()}
        />
        <StyledButton
          width={StyledButtonWidth.FULL}
          color={StyledButtonColor.GRAY}
          label={translate('screens/home', PASSKEY_CREATE)}
          onClick={() => openEmail()}
        />
      </StyledVerticalStack>
    );
  }

  if (view === 'email') {
    const mailReady = isMail(mail);
    return (
      <StyledVerticalStack gap={2} center>
        <p className="text-center text-dfxBlue-800">{translate('screens/home', PASSKEY_EMAIL_HEADING)}</p>
        <p className="text-center text-dfxGray-700">{translate('screens/home', PASSKEY_EMAIL_BODY)}</p>
        <label className="w-full text-left text-dfxBlue-800" htmlFor="passkey-mail">
          {translate('screens/kyc', 'Email address')}
          <input
            id="passkey-mail"
            type="email"
            name="mail"
            autoComplete="email"
            value={mail}
            disabled={busy}
            placeholder={translate('screens/kyc', 'example@mail.com')}
            onChange={(event) => setMail(event.target.value)}
            className="mt-1 w-full rounded-md border border-dfxGray-500 p-4 text-base font-normal"
          />
        </label>
        <StyledButton
          width={StyledButtonWidth.FULL}
          label={translate('screens/home', PASSKEY_EMAIL_CONTINUE)}
          onClick={() => startRegister()}
          disabled={!mailReady}
        />
      </StyledVerticalStack>
    );
  }

  if (view === 'unknown') {
    return (
      <StyledVerticalStack gap={2} center>
        <p className="text-center text-dfxBlue-800">{translate('screens/home', PASSKEY_UNKNOWN_HEADING)}</p>
        <p className="text-center text-dfxGray-700">{translate('screens/home', PASSKEY_UNKNOWN_BODY)}</p>
        <StyledButton
          width={StyledButtonWidth.FULL}
          label={translate('screens/home', PASSKEY_RETRY)}
          onClick={() => startLogin()}
        />
        <StyledButton
          width={StyledButtonWidth.FULL}
          color={StyledButtonColor.GRAY}
          label={translate('screens/home', PASSKEY_CREATE)}
          onClick={() => openEmail()}
        />
      </StyledVerticalStack>
    );
  }

  if (view === 'error') {
    const message = sheetError === PASSKEY_PRF_UNSUPPORTED ? PASSKEY_PRF_UNSUPPORTED : PASSKEY_GENERIC_ERROR;
    return (
      <StyledVerticalStack gap={2} center>
        <p role="alert" className="text-center text-dfxRed-150">
          {translate('screens/home', message)}
        </p>
        <StyledButton
          width={StyledButtonWidth.FULL}
          label={translate('screens/home', PASSKEY_RETRY)}
          onClick={() => retryError()}
        />
      </StyledVerticalStack>
    );
  }

  return (
    <StyledVerticalStack gap={2} center>
      {sheetError ? (
        <p role="alert" className="text-center text-dfxRed-150">
          {translate('screens/home', sheetError)}
        </p>
      ) : null}
      <p className="text-center text-dfxBlue-800">{translate('screens/home', PASSKEY_LOGIN_HEADING)}</p>
      {notice ? <p className="text-dfxGray-700">{translate('screens/home', notice)}</p> : null}
      <StyledButton
        width={StyledButtonWidth.FULL}
        label={translate('screens/home', 'Log in')}
        onClick={() => startLogin()}
      />
    </StyledVerticalStack>
  );
}
