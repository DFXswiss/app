import { StyledButton, StyledButtonColor, StyledButtonWidth, StyledVerticalStack } from '@dfx.swiss/react-components';
import { checkPasskeyPlatform, openInSystemBrowser, type PlatformReport } from '@dfx.swiss/wallet';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useParams } from 'react-router-dom';
import { useSettingsContext } from '../../../contexts/settings.context';
import { ConnectProps } from '../connect-shared';
import { useAppHandlingContext } from '../../../contexts/app-handling.context';
import { useNavigation } from '../../../hooks/navigation.hook';
import PasskeyDesk from './passkey-desk';
import PasskeyFrameNote from './passkey-frame-note';
import PasskeyTxDetail from './passkey-tx-detail';
import type { ReceiveFamily } from './passkey-transfer';
import {
  defaultPasskeyWalletName,
  PASSKEY_WALLET_NAME_REJECTED,
  passkeyWalletNameRejected,
} from './passkey-wallet-name';
import PasskeyWelcome from './passkey-welcome';
import type { PasskeyHistory } from './passkey-wallet-history';
import {
  passkeyDismissed,
  passkeyOsTooOld,
  passkeyPlatformView,
  passkeyPrfUnsupported,
  passkeySeedMismatch,
  passkeyShowIosHint,
  passkeyUnknownCredential,
  PASSKEY_CHOICE_HEADING,
  PASSKEY_COPY_LINK,
  PASSKEY_CREATE,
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
  PASSKEY_SEED_MISMATCH,
  PASSKEY_UNKNOWN_BODY,
  PASSKEY_UNKNOWN_HEADING,
  PASSKEY_WRONG_HOST,
  walletEnvForHost,
} from './passkey-host';
import { getOpenPasskey, setOpenPasskey, subscribeOpenPasskey, type OpenPasskey } from './passkey-session';
import { createWalletClient } from './wallet-client';
import {
  claimWalletTab,
  endWalletSession,
  holdsWalletTab,
  installWalletGuards,
  releaseWalletTab,
  takeOverWalletTab,
  WALLET_IDLE_MINUTES,
} from './passkey-guard';
import {
  getWalletLockReason,
  setWalletLockReason,
  subscribeWalletLockReason,
  type WalletLockReason,
} from './passkey-lock';

type SheetView = 'idle' | 'choice' | 'unknown' | 'welcome' | 'error' | 'elsewhere';
type WelcomeOrigin = 'choice' | 'unknown';
type CeremonyEntry = 'login' | 'authenticate' | 'register';

const PASSKEY_DID_NOT_UNLOCK =
  'This passkey did not unlock the wallet. Please try again with the passkey of this wallet.';

declare global {
  interface Window {
    __dfxHandbookPasskeyHistory?: PasskeyHistory;
    __dfxHandbookPasskeyBalance?: { chf: number; eur: number };
    __dfxHandbookPasskeyAssets?: { name: string; amount: string; chf: number; eur: number; network?: string }[];
    __dfxHandbookPasskeyReceiveError?: ReceiveFamily;
  }
}

// Why the login form shows instead of the wallet (M-07), and the view while another tab holds the wallet.
export const WALLET_LOCKED_IDLE = 'Your wallet was locked after {{minutes}} minutes without activity.';
export const WALLET_LOCKED_OTHER_TAB = 'Your wallet was opened in another tab.';
export const WALLET_SIGNED_OUT = 'You signed out of your wallet.';
export const WALLET_OPEN_ELSEWHERE = 'Your wallet is open in another tab.';
const LOCK_NOTICE: Record<WalletLockReason, string> = {
  idle: WALLET_LOCKED_IDLE,
  'other-tab': WALLET_LOCKED_OTHER_TAB,
  'signed-out': WALLET_SIGNED_OUT,
};

// From the first load of the wallet entry on, the idle lock and the end of a session on wallet-api run for
// every page of this tab (a session opens only here).
installWalletGuards();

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
  const { onCancel }: ConnectProps = props;
  const { translate } = useSettingsContext();
  const { navigate } = useNavigation();
  // A third-party page can frame the app and reach this screen by in-app navigation, past the /wallet
  // frame-ancestors header, or embed it as the widget. Embedded, neither the ceremony nor the desk runs.
  const { isEmbedded: framed } = useAppHandlingContext();
  const { txid } = useParams();
  const open = useSyncExternalStore(subscribeOpenPasskey, getOpenPasskey, getOpenPasskey);
  const lockReason = useSyncExternalStore(subscribeWalletLockReason, getWalletLockReason, getWalletLockReason);
  const [report, setReport] = useState<PlatformReport | undefined>();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string>();
  const [view, setView] = useState<SheetView>('idle');
  const [entry, setEntry] = useState<CeremonyEntry>('login');
  const [sheetError, setSheetError] = useState<string>();
  const [copied, setCopied] = useState(false);
  const [walletName, setWalletName] = useState('');
  const [walletNameError, setWalletNameError] = useState<string>();
  const welcomeOriginRef = useRef<WelcomeOrigin>('choice');
  const registerNameRef = useRef('');
  const busyRef = useRef(false);
  const unknownOfferedRef = useRef(false);
  const copiedTimer = useRef<ReturnType<typeof setTimeout>>();
  const abandonedRef = useRef(false);
  const tabLostRef = useRef(false);

  useEffect(() => {
    if (framed) return;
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

  // A wallet-api session without an unlocked key ring cannot open the wallet; it is dropped. A session that does
  // not open the wallet is ended on wallet-api right away.
  function remember(result: OpenPasskey, initialSession: OpenPasskey | undefined): void {
    if (abandonedRef.current || getOpenPasskey() !== initialSession) {
      result.keys?.wipe();
      endWalletSession(result);
      return;
    }
    // Another tab took the wallet over while the passkey prompt was open: the wallet stays there.
    if (!holdsWalletTab()) {
      result.keys?.wipe();
      endWalletSession(result);
      tabLostRef.current = true;
      return;
    }
    if (!result.keys) {
      endWalletSession(result);
      setSheetError(PASSKEY_DID_NOT_UNLOCK);
      return;
    }
    setWalletLockReason(undefined);
    setOpenPasskey(result);
  }

  function applyCeremonyError(nextEntry: CeremonyEntry, caught: unknown): void {
    // The wallet package refuses an invalid name before the passkey prompt opens; the welcome step shows it
    // on the name field so the customer can change it.
    if (nextEntry === 'register' && passkeyWalletNameRejected(caught)) {
      setWalletNameError(PASSKEY_WALLET_NAME_REJECTED);
      setView('welcome');
      return;
    }
    if (passkeyDismissed(caught)) {
      // A dismissed passkey prompt for a new wallet goes back to the welcome step with the chosen name.
      if (nextEntry === 'register') {
        setView('welcome');
        return;
      }
      if (nextEntry === 'login' && unknownOfferedRef.current) {
        setView('unknown');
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
    if (passkeySeedMismatch(caught)) {
      setSheetError(PASSKEY_SEED_MISMATCH);
      setView('error');
      return;
    }
    setSheetError(PASSKEY_GENERIC_ERROR);
    setView('error');
  }

  async function run(
    nextEntry: CeremonyEntry,
    action: (initialSession: OpenPasskey | undefined) => Promise<void>,
  ): Promise<void> {
    if (busyRef.current) return;
    const initialSession = getOpenPasskey();
    busyRef.current = true;
    setBusy(true);
    setEntry(nextEntry);
    setNotice(undefined);
    setSheetError(undefined);
    tabLostRef.current = false;
    let claimedHere = false;
    try {
      // One open wallet per browser: while another tab holds it, no ceremony runs and no key is derived here.
      if ((await claimWalletTab()) === 'busy') {
        if (!abandonedRef.current) setView('elsewhere');
        return;
      }
      claimedHere = true;
      await action(initialSession);
      if (abandonedRef.current) return;
      unknownOfferedRef.current = false;
      setView(tabLostRef.current ? 'elsewhere' : 'idle');
    } catch (caught) {
      if (abandonedRef.current) return;
      applyCeremonyError(nextEntry, caught);
    } finally {
      // The ceremony ends its claim; with no wallet open and no other ceremony running, another tab may open it.
      if (claimedHere) releaseWalletTab();
      busyRef.current = false;
      if (!abandonedRef.current) setBusy(false);
    }
  }

  function startLogin(): void {
    void run('login', async (initialSession) => {
      remember(await createWalletClient().login(), initialSession);
    });
  }

  function startAuthenticate(): void {
    void run('authenticate', async (initialSession) => {
      remember(await createWalletClient().login(), initialSession);
    });
  }

  // "Open a new account" first shows the welcome step; the passkey prompt only opens from its button.
  function openWelcome(origin: WelcomeOrigin): void {
    welcomeOriginRef.current = origin;
    setWalletName(defaultPasskeyWalletName(new Date()));
    setWalletNameError(undefined);
    setView('welcome');
  }

  // wallet-api registers the passkey without an e-mail. The DFX account asks for it during buy or KYC.
  // The chosen name becomes the passkey's WebAuthn user name and display name on the device.
  // Runs synchronously from the button of the welcome step, so the ceremony keeps the click's activation.
  function startRegister(name: string): void {
    registerNameRef.current = name;
    void run('register', async (initialSession) => {
      remember(await createWalletClient().register(name), initialSession);
    });
  }

  function retryError(): void {
    if (entry === 'register') {
      startRegister(registerNameRef.current);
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

  if (framed) return <PasskeyFrameNote />;

  // /wallet/tx/:txid: after a reload the login above runs first, then the same URL shows the entry.
  if (open && txid) {
    return (
      <StyledVerticalStack gap={2} center full>
        <PasskeyTxDetail txid={txid} onBack={() => navigate('/wallet')} />
      </StyledVerticalStack>
    );
  }

  if (open) {
    return (
      <StyledVerticalStack gap={2} center full>
        <PasskeyDesk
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

  if (platform === 'wrong-host' || platform === 'blocked') {
    return (
      <StyledVerticalStack gap={2} center>
        <p className="text-center text-dfxGray-700">
          {translate('screens/home', platform === 'wrong-host' ? PASSKEY_WRONG_HOST : PASSKEY_PLATFORM_BLOCK)}
        </p>
        {closeButton()}
      </StyledVerticalStack>
    );
  }

  // Another tab holds the wallet. "Use here" takes it over (the other tab locks itself) and starts the
  // ceremony that was asked for; Close leaves it to the other tab.
  if (view === 'elsewhere') {
    return (
      <StyledVerticalStack gap={2} center>
        <p role="status" className="text-center text-dfxBlue-800">
          {translate('screens/home', WALLET_OPEN_ELSEWHERE)}
        </p>
        <StyledButton
          width={StyledButtonWidth.FULL}
          label={translate('screens/home', 'Use here')}
          onClick={() => {
            takeOverWalletTab();
            retryError();
          }}
        />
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
          onClick={() => openWelcome('choice')}
        />
      </StyledVerticalStack>
    );
  }

  if (view === 'welcome') {
    return (
      <PasskeyWelcome
        name={walletName}
        nameError={walletNameError}
        onNameChange={(next) => {
          setWalletName(next);
          setWalletNameError(undefined);
        }}
        onCreate={startRegister}
        onBack={() => setView(welcomeOriginRef.current)}
      />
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
          onClick={() => openWelcome('unknown')}
        />
      </StyledVerticalStack>
    );
  }

  if (view === 'error') {
    const message =
      sheetError === PASSKEY_PRF_UNSUPPORTED || sheetError === PASSKEY_SEED_MISMATCH
        ? sheetError
        : PASSKEY_GENERIC_ERROR;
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
      {lockReason ? (
        <p role="status" className="text-center text-dfxBlue-800">
          {translate('screens/home', LOCK_NOTICE[lockReason], { minutes: WALLET_IDLE_MINUTES })}
        </p>
      ) : null}
      <p className="text-center text-dfxBlue-800">{translate('screens/home', PASSKEY_LOGIN_HEADING)}</p>
      {notice ? <p className="text-dfxGray-700">{translate('screens/home', notice)}</p> : null}
      <StyledButton
        width={StyledButtonWidth.FULL}
        label={translate('screens/home', lockReason === 'idle' || lockReason === 'other-tab' ? 'Unlock' : 'Log in')}
        onClick={() => startLogin()}
      />
    </StyledVerticalStack>
  );
}
