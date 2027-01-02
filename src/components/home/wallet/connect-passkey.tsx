import { StyledVerticalStack } from '@dfx.swiss/react-components';
import { checkPasskeyPlatform, openInSystemBrowser, type PlatformReport } from '@dfx.swiss/wallet';
import {
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type JSX,
  type RefObject,
} from 'react';
import { useLocation, useParams } from 'react-router-dom';
import { FeatureFlags } from '../../../config/feature-flags';
import { useSettingsContext } from '../../../contexts/settings.context';
import { ConnectProps } from '../connect-shared';
import { useNavigation } from '../../../hooks/navigation.hook';
import PasskeyDesk, {
  PasskeyOfflineDesk,
  type WalletKycSlot,
  type WalletReferralSlot,
  type WalletSupportSlot,
  type WalletSwapSlot,
  type WalletTradeFitSlot,
  type WalletTradeFrameSlot,
  type WalletTradeSlot,
} from './passkey-desk';
import {
  dropWalletDisplay,
  getWalletDisplay,
  showWalletDisplay,
  unreachableError,
  useOnline,
  useWalletDisplay,
} from './passkey-offline';
import { GlassDesignContext } from './passkey-glass/context';
import PasskeyLoginAccount from './passkey-login-account';
import { PasskeyFlowButton, PasskeyFlowFrame, PasskeyFlowNotice, PasskeyMiniCard } from './passkey-login-frame';
import {
  asksPasskeyLogin,
  loginStartEnd,
  passkeyTilePromptOn,
  quietLoginStarts,
  rememberLoginStart,
} from './passkey-login-start';
import PasskeyBusinessDetail from './passkey-business-detail';
import PasskeyEmailStep, {
  lastEmailAccountOfTab,
  passkeyEmailErrorText,
  usePasskeyEmailLogin,
  PASSKEY_EMAIL_USE,
  rememberEmailAccount,
  type PasskeyEmailErrorText,
} from './passkey-email';
import PasskeyPassword, {
  PASSKEY_PASSWORD_RATE_LIMITED,
  PASSKEY_PASSWORD_ALREADY_SET,
  passkeyPasswordError,
  passkeyPasswordFeatureOff,
  passkeyPasswordRateLimited,
} from './passkey-password';
import PasskeyTxDetail from './passkey-tx-detail';
import type { KnownTransaction } from './passkey-tx-pending';
import { PasskeyMainnetOnly } from './passkey-network-receive';
import { usePasskeyLiveUpdates } from './passkey-live';
import type { ReceiveFamily, SendPayment } from './passkey-transfer';
import {
  defaultPasskeyWalletName,
  PASSKEY_WALLET_NAME_REJECTED,
  passkeyWalletNameRejected,
} from './passkey-wallet-name';
import PasskeyWelcome, { PasskeyCreating } from './passkey-welcome';
import type { PasskeyHistory } from './passkey-wallet-history';
import {
  passkeyDismissed,
  passkeyMessage,
  passkeyNetworkRefused,
  passkeyOsTooOld,
  passkeyPlatformView,
  passkeyPrfUnsupported,
  passkeySeedMismatch,
  passkeyShowIosHint,
  passkeyUnknownCredential,
  PASSKEY_BACK_TO_DFX,
  PASSKEY_CHOICE_HEADING,
  PASSKEY_COPY_LINK,
  PASSKEY_CREATE,
  PASSKEY_EXISTING,
  PASSKEY_IN_APP_BODY,
  PASSKEY_IN_APP_HEADING,
  PASSKEY_IN_APP_IOS,
  PASSKEY_LINK_COPIED,
  PASSKEY_LOGIN_HEADING,
  PASSKEY_NETWORK_REFUSED,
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
import { COPY_FAILED, writeClipboard } from './passkey-copy';
import {
  PASSKEY_ERROR_FALLBACK,
  PASSKEY_ERROR_UNREACHABLE,
  passkeyErrorCode,
  passkeyLoginErrorText,
} from './passkey-error-text';
import { passkeyOnOpen } from './passkey-opening';
import {
  endReloadOfDocument,
  RESTORE_CHECK_MS,
  forgetOpenPasskey,
  reloadRemovals,
  restoreOpenPasskey,
  restoreWalletDisplay,
  restoreWasUnreachable,
  sweepDisplay,
} from './passkey-reload';
import { getOpenPasskey, setOpenPasskey, subscribeOpenPasskey, wipeImports, type OpenPasskey } from './passkey-session';
import { createWalletClient, PASSWORD_DEVICE_UNLOCK_DAYS } from './wallet-client';
import {
  claimWalletTab,
  endWalletSession,
  holdsWalletTab,
  installWalletGuards,
  lockWallet,
  releaseWalletTab,
  takeOverWalletTab,
  WALLET_IDLE_MINUTES,
} from './passkey-guard';
import {
  getEndedPayment,
  getWalletLockReason,
  lockOfflineView,
  lockOpenPasskey,
  setWalletLockReason,
  subscribeWalletLockReason,
  walletClosedInTab,
  type WalletLockReason,
} from './passkey-lock';
import PasskeyNewEntry, { type NewEntryExisting } from './passkey-new-entry';
import { isWalletArea, isWalletNewPath, isWalletRootPath, WALLET_ROOT } from './passkey-wallet-routes';
import PasskeyAssetDetails from './passkey-asset-details';
import { walletTxPath } from './passkey-bitcoin';

type EmailEntry = 'email-login' | 'email-create';
type SheetView =
  'idle' | 'choice' | 'unknown' | 'welcome' | 'error' | 'elsewhere' | 'password-set' | 'password-unlock' | EmailEntry;
type WelcomeOrigin = 'choice' | 'unknown' | 'error';
type CeremonyEntry = 'login' | 'authenticate' | 'register' | EmailEntry;

function isEmailEntry(value: string): value is EmailEntry {
  return value === 'email-login' || value === 'email-create';
}

// How often, and how far apart, the restore of a reload asks for the tab claim before it shows the other-tab view:
// about 3 seconds for the page before the reload to give its Web Lock back.
export const RESTORE_CLAIM_TRIES = 10;
export const RESTORE_CLAIM_WAIT_MS = 300;

const PASSKEY_DID_NOT_UNLOCK =
  'This passkey did not unlock the wallet. Please try again with the passkey of this wallet.';

const OWN_PLACE_TEXTS = [PASSKEY_UNKNOWN_HEADING, PASSKEY_WALLET_NAME_REJECTED];

declare global {
  interface Window {
    __dfxHandbookPasskeyHistory?: PasskeyHistory;
    __dfxHandbookPasskeyBalance?: { chf: number; eur: number };
    __dfxHandbookPasskeyAssets?: { name: string; amount: string; chf: number; eur: number; network?: string }[];
    __dfxHandbookPasskeyReceiveError?: ReceiveFamily;
    __dfxHandbookPasskeySend?: SendPayment;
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
// A display copy of the offline view left without a valid reload entry goes when the wallet entry loads, before a
// restore could read it (both run in the queue of passkey-reload.ts); the app's start sweeps only where a reload marker
// exists, so a visitor who never opens the wallet loads nothing of it.
void sweepDisplay();

// The password step of a locked password account: its signed-in session without keys, the tab claim it keeps
// from the ceremony that signed in, and whether a password answer is still out.
interface PasswordStep {
  locked: RefObject<OpenPasskey | undefined>;
  claim: RefObject<boolean>;
  pending: RefObject<boolean>;
}

// The tokens of the sessions a reload reopened (passkey-reload.ts). Such a session belongs to the entry this browser
// keeps: when its restore gives up (wallet-api did not answer in time, Close, the screen left) or its password step is
// left, the entry stays for the next load, as passkey-reload.ts documents, so wallet-api does not end it here. A lock
// removes the entry and ends the session itself (lockOpenPasskey).
const keptSessions = new Set<string>();

// Ends a session that does not open the wallet on wallet-api, unless a reload reopened it (keptSessions).
// wallet-api refused a request of a restore: 4xx, except a rate limit (429) or a timeout (408), which only say "not now"
// (as `refused` of passkey-reload.ts).
function refusedRestore(error: unknown): boolean {
  const status = (error as { statusCode?: unknown } | null)?.statusCode;
  return typeof status === 'number' && status >= 400 && status < 500 && status !== 408 && status !== 429;
}

// The user-activation check of @dfx.swiss/wallet refused a prompt before it opened (UserActivationMissingError, a
// WalletError whose `code` is 'user-activation-missing').
function activationMissing(error: unknown): boolean {
  return (error as { code?: unknown } | null)?.code === 'user-activation-missing';
}

// The browser names WebAuthn but cannot run it: with no authenticator it can use, it answers the request at once with
// NotSupportedError and shows nothing. The platform check cannot tell this beforehand: the browser reports passkeys and
// PRF all the same, and a device without one of its own may still take a security key.
function passkeysUnsupported(error: unknown): boolean {
  const code = passkeyErrorCode(error);
  return code === 'NotSupportedError' || code === 'platform-unsupported';
}

function endUnlessKept(session: OpenPasskey): void {
  if (!keptSessions.has(session.token)) endWalletSession(session);
}

// The locked session of the password step is one a reload reopened (its entry stays when the step is left).
function restoredLocked(session: OpenPasskey | undefined): boolean {
  return session !== undefined && keptSessions.has(session.token);
}

// Leaves the password step without opening the wallet (Cancel, unmount, a seed mismatch, another tab): wallet-api
// ends the locked session, as every login that does not open the wallet, and the step gives back its tab claim. An
// answer that is still out ends the session when it is in (submitPassword), so no request runs on an ended session.
// Switch walletPasskeyOnOpen: the password step of a session a reload reopened ends the reload of this document, so a
// later restore in it is an opening (passkey-reload.ts, endReloadOfDocument); the entry stays for a reload of this tab.
function leavePasswordStep(step: PasswordStep): void {
  const locked = step.locked.current;
  step.locked.current = undefined;
  if (locked && keptSessions.has(locked.token) && passkeyOnOpen()) void endReloadOfDocument(false);
  if (locked && !step.pending.current) endUnlessKept(locked);
  if (step.claim.current) {
    step.claim.current = false;
    releaseWalletTab();
  }
}

// Wipes what a session that does not open the wallet holds: its key ring, the keys of its further wallets and the
// data key of its password wallet, and the slot key of its imported wallets (M-03 part B).
function wipeSession(session: OpenPasskey): void {
  session.keys?.wipe();
  session.wallets?.wipe();
  session.password?.lock();
  wipeImports(session.imports);
}

// Drops a session that does not open the wallet: it is wiped, and wallet-api ends it (unless a reload reopened it).
function discardSession(session: OpenPasskey): void {
  wipeSession(session);
  endUnlessKept(session);
}

// The page for another browser. The address bar no longer shows an invitation the page came with (it lives in this
// browser's storage), so the link carries it again: the other browser has its own storage.
function pageUrl(invite?: string): string {
  const [beforeHash] = window.location.href.split('#');
  if (!invite) return beforeHash;
  const url = new URL(beforeHash);
  if (!url.searchParams.has('invite')) url.searchParams.set('invite', invite);
  return url.toString();
}

// The copy of the wallet's copy controls (passkey-copy.ts): the clipboard, else the copy by selection.
function copyPageUrl(invite?: string): Promise<boolean> {
  return writeClipboard(pageUrl(invite));
}

// Runs `onShow` after the commit that shows it: the automatic start of the passkey prompt from the place of the login
// card. Its effect runs before the effects of ConnectPasskey itself (children first). In a background tab, and on a page
// the browser prepares before it is opened, it waits until the page is visible; `waits` says so meanwhile.
function StartOnShow({ onShow, waits }: { onShow: () => void; waits: RefObject<boolean> }): null {
  useEffect(() => {
    if (document.visibilityState !== 'hidden') {
      onShow();
      return;
    }
    const start = () => {
      if (document.visibilityState === 'hidden') return;
      document.removeEventListener('visibilitychange', start);
      waits.current = false;
      onShow();
    };
    waits.current = true;
    document.addEventListener('visibilitychange', start);
    return () => {
      waits.current = false;
      document.removeEventListener('visibilitychange', start);
    };
  }, []);
  return null;
}

const FLOW_TITLE = 'text-center text-lg font-bold leading-[1.3] text-dfxBlue-800';
const FLOW_COPY = 'text-center text-base leading-[1.5] text-dfxGray-800';

// Register and log in on the page host, then keep the account in this tab so the rest of the
// merged passkey routes can be tried. /wallet opens this screen without a flag. The tile on /login
// shows with the switch walletEntryPoints, otherwise with ?feature=Passkey, and never when embedded.
// `invitation`: the page came through an invitation link that the passkey wallet still has to carry; `invite`: the
// invitation the page came with, for a link to another browser; `invited`: the page came with an invitation, so /wallet
// starts no passkey prompt by itself (all three read by the caller, outside the wallet folder).
// `trade`: the DFX buy and sell form of /wallet/buy and /wallet/sell, handed on to the desk (see WalletTradeSlot).
// `referral`: the referral link and invitations of /wallet/referral, handed on the same way (see WalletReferralSlot).
// `tradeFrame`: the frame of the sign-in states of a trade page, handed on the same way (see WalletTradeFrameSlot).
// `fitsTrade`: which page is the fitted bank purchase, handed on the same way (see WalletTradeFitSlot).
// `swap`: the swap of /wallet/swap, handed on the same way (see WalletSwapSlot), and `swapCode`, which requests its code
// (see PasskeyDeskProps).
// `support`: the support pages of /wallet/support, handed on to the desk the same way (see WalletSupportSlot), and
// `supportCode`, which requests their code (see PasskeyDeskProps).
// `kyc`: the KYC flow of /wallet/kyc, handed on the same way (see WalletKycSlot), and `kycCode`, which requests its code
// (see PasskeyDeskProps). `kycLevel`: the KYC level the app already holds, only shown in the settings.
export default function ConnectPasskey(
  props: ConnectProps & {
    invitation?: boolean;
    invite?: string;
    invited?: boolean;
    trade?: WalletTradeSlot;
    tradeFrame?: WalletTradeFrameSlot;
    fitsTrade?: WalletTradeFitSlot;
    swap?: WalletSwapSlot;
    swapCode?: () => void;
    referral?: WalletReferralSlot;
    support?: WalletSupportSlot;
    supportCode?: () => void;
    kyc?: WalletKycSlot;
    kycCode?: () => void;
    kycLevel?: number;
  },
): JSX.Element {
  const {
    onCancel,
    scrollRef,
    invitation,
    invite,
    invited,
    trade,
    tradeFrame,
    fitsTrade,
    swap,
    swapCode,
    referral,
    support,
    supportCode,
    kyc,
    kycCode,
    kycLevel,
    loginReturn,
  } = props;
  const { translate } = useSettingsContext();
  const glass = useContext(GlassDesignContext);
  const { navigate } = useNavigation();
  const { txid, asset } = useParams();
  const location = useLocation();
  const onWalletPage = isWalletArea(location.pathname);
  // /login/passkey, the passkey sign-in to the DFX account (home.screen.tsx hands down where that login leads): the
  // prompt opens by itself as on /wallet, and the open passkey signs in to DFX and goes on there; no wallet shows.
  const loginTo = onWalletPage ? undefined : loginReturn;
  // The direct entry for a new wallet, /wallet/new (switch walletNewEntry), read when the screen mounts (HomeScreen
  // mounts it fresh on each arrival there): the welcome step shows at once, no login card and no passkey prompt before
  // Create wallet. A wallet this device already holds (open, offline view, or a reload's password step) is asked about
  // first and never replaced without the customer's confirmation (PasskeyNewEntry). Once the screen leaves /wallet/new
  // (the login of an existing wallet, or the wallet just created) it is the wallet's usual screen again.
  const newEntryRef = useRef(FeatureFlags.walletNewEntry && isWalletNewPath(location.pathname));
  const newEntry = newEntryRef.current && isWalletNewPath(location.pathname);
  // A ceremony the visitor started on this screen (not the restore of a kept session): a wallet it opens is the
  // visitor's own choice of this visit, so /wallet/new hands it to /wallet instead of asking about it.
  const startedHereRef = useRef(false);
  // Read by ceremonies that end after a later render: the screen they end on is that of the page shown then.
  const newEntryNowRef = useRef(newEntry);
  newEntryNowRef.current = newEntry;
  // This opening of /wallet or /login/passkey: its history entry, and how an earlier mount of this screen on it ended
  // (loginStartEnd).
  const [openedOnRoot] = useState(() => isWalletRootPath(location.pathname));
  const [openedOnLogin] = useState(() => loginTo !== undefined);
  const [earlierEnd] = useState(() => (openedOnRoot || openedOnLogin ? loginStartEnd(location.key) : undefined));
  // Kept for every entry of /wallet this screen shows, also one it moved to from another wallet page ("Log in with
  // existing wallet" of /wallet/new): Cancel there mounts the screen again, and that is no opening of its own.
  const startEntryRef = useRef<string | undefined>(undefined);
  if (isWalletRootPath(location.pathname) || loginTo !== undefined) startEntryRef.current = location.key;
  // The automatic start opened its prompt on this entry, and no wallet opened since: the screen rests on the choice.
  const promptedRef = useRef(
    earlierEnd === 'prompted' && getOpenPasskey() === undefined && lastEmailAccountOfTab() === undefined,
  );
  // The login card, on /wallet/new the welcome step of the new wallet.
  const startCard = (): SheetView => (newEntryNowRef.current ? 'welcome' : 'idle');
  // The resting view of the screen: the start card, or the choice once the prompt opened by itself (owner decision of
  // 2026-12-26: a dismissed or refused prompt of this kind never ends on the login card), until a wallet opened.
  const restView = (): SheetView => (promptedRef.current && !newEntryNowRef.current ? 'choice' : startCard());
  const handOff = location.state as { payment?: unknown } | null;
  // A tap on a payment that wallet-api still sends or could not send (its row in the history) opens its Bitcoin
  // transaction page (sending status, Cancel payment), also when the merged history resolves its id (wallet-api
  // resolves the opaque id of a Bitcoin row, mempool rows too). That page is the only place of Cancel payment.
  const payment = handOff?.payment === true;
  // The hand-off names a Bitcoin payment, so its page is the Bitcoin transaction page from the first render on, also
  // with the merged history. This tab keeps that id in memory only, so the page stays the same after the hand-off is
  // gone.
  const [paymentTxid, setPaymentTxid] = useState<string>();
  // Read once: the history entry loses it, so Back, Forward or a reload leave no hand-off in the browser history.
  useEffect(() => {
    if (!payment || !txid) return;
    setPaymentTxid(txid);
    navigate(walletTxPath(txid), { replace: true, state: null });
  }, [payment, txid]);
  // Only while its page stays: ConnectPasskey stays mounted across the /wallet routes, and the remembered id is also the
  // id of the payment's merged-history row, which must open its history entry once the visitor left the page.
  useEffect(() => {
    if (paymentTxid !== undefined && paymentTxid !== txid) setPaymentTxid(undefined);
  }, [paymentTxid, txid]);
  // What the history row a transaction page was opened from showed of it (passkey-tx-pending.tsx), in memory only. The
  // desk sets it before it opens the page; it is dropped when that page is left, so a later visit shows no older state.
  const [opened, setOpened] = useState<{ token: string; id: string; known?: KnownTransaction }>();
  useEffect(() => {
    if (!txid) return;
    return () => setOpened(undefined);
  }, [txid]);
  // The automatic start of the passkey sign-in on /wallet (owner decision of 2026-12-26, no switch): where the login
  // card would show, the passkey prompt opens instead, without a click (loginCardStart below). Decided once when this
  // screen mounts, at most one prompt per opening of /wallet: a mount on a history entry whose start is over already
  // (earlierEnd) starts none. It stays off, and today's views show, after a lock or a sign-out of this tab, also one
  // without a reason such as a DFX logout (walletClosedInTab), on a page that came with an invitation (`invited`), on /wallet/new and every other wallet page, and with an e-mail
  // account of this tab: its e-mail step shows when wallet-api offers the e-mail sign-in (owner decision of 2026-12-15),
  // otherwise the login card.
  // The hand-off of passkey-login-start.ts (switch walletPasskeyTilePrompt), which nothing sends any more, asks for the
  // same start also after a lock or a sign-out and with an invitation. That request
  // is taken out of the history entry by the effect of the first render, as the payment hand-off above. That render still
  // waits for the platform check, so the request is gone before any prompt can start. This order rests on `report`
  // starting undefined (useState below) and being set only when the asynchronous checkPasskeyPlatform resolves (its
  // effect below); a platform report that were known synchronously or cached at the first render would break it.
  // /login/passkey (`loginTo`) starts its prompt the same way, once per opening. Whoever opens it chose the passkey
  // sign-in, so it starts also after a lock or a sign-out of this tab and with an invitation; only an e-mail account of
  // this tab gets its e-mail step first (leaveEmail then asks for the passkey).
  const loginStartAsked = useRef(passkeyTilePromptOn() && openedOnRoot && asksPasskeyLogin(location.state));
  const [loginStart, setLoginStart] = useState(() => {
    if (lastEmailAccountOfTab() !== undefined) return false;
    if (loginStartAsked.current) return true;
    if (openedOnLogin) return earlierEnd === undefined;
    return openedOnRoot && earlierEnd === undefined && !invited && !walletClosedInTab();
  });
  // Read by the removal of the screen: whether the start of this opening is over (its prompt opened, or none will).
  const loginStartOverRef = useRef(!loginStart);
  loginStartOverRef.current = !loginStart;
  // The start waits in a background tab until the page is visible (StartOnShow).
  const loginStartWaits = useRef(false);
  useEffect(() => {
    if (loginStartAsked.current) navigate(WALLET_ROOT, { replace: true, state: null });
  }, []);
  const open = useSyncExternalStore(subscribeOpenPasskey, getOpenPasskey, getOpenPasskey);
  // While the wallet is open (unlocked), its screens follow wallet-api's events (switch walletLiveUpdates).
  usePasskeyLiveUpdates(open?.token);
  const lockReason = useSyncExternalStore(subscribeWalletLockReason, getWalletLockReason, getWalletLockReason);
  // How a payment ended that this lock stopped, for a page that is gone with the session.
  const endedPayment = useSyncExternalStore(subscribeWalletLockReason, getEndedPayment, getEndedPayment);
  const [report, setReport] = useState<PlatformReport | undefined>();
  const [busy, setBusy] = useState(false);
  // The check of the session the last load kept (startRestore) runs: no ceremony the visitor started.
  const [restoring, setRestoring] = useState(false);
  // Switch walletOfflineView: the display copy a restore found while wallet-api could not be reached (no session open).
  const restoredDisplay = useWalletDisplay();
  const online = useOnline();
  const [notice, setNotice] = useState<string>();
  const [view, setView] = useState<SheetView>(() => restView());
  const [entry, setEntry] = useState<CeremonyEntry>('login');
  const [sheetError, setSheetError] = useState<string>();
  const [copied, setCopied] = useState(false);
  // Copy link was refused by the browser: said in the line above the buttons until the next copy.
  const [copyFailed, setCopyFailed] = useState(false);
  const [walletName, setWalletName] = useState(() => (newEntryRef.current ? defaultPasskeyWalletName(new Date()) : ''));
  const [walletNameError, setWalletNameError] = useState<string>();
  const [passwordBusy, setPasswordBusy] = useState(false);
  const [passwordError, setPasswordError] = useState<string>();
  // Why the unlock step shows after the set step (the seed is stored already).
  const [passwordNotice, setPasswordNotice] = useState<string>();
  // "Keep the wallet unlocked on this device" of the password steps; kept here, so a switch from the set to the unlock
  // step keeps the customer's choice.
  const [rememberDevice, setRememberDevice] = useState(true);
  // The e-mail steps (wallet-api feature emailPasswordLogin): the address carried from one step to the other, the wallet name the
  // create step starts with, the last failure, and whether the visitor left the e-mail step a lock showed.
  const [emailAddress, setEmailAddress] = useState('');
  const [emailName, setEmailName] = useState('');
  const [emailError, setEmailError] = useState<PasskeyEmailErrorText>();
  const [emailLockLeft, setEmailLockLeft] = useState(false);
  // wallet-api offers the e-mail account (`features.emailPasswordLogin` of its config, loaded on mount): until its answer
  // is in, and when it fails or names no such feature, nothing of the e-mail sign-in shows.
  const emailOffered = usePasskeyEmailLogin();
  // The signed-in but locked wallet-api session of a password account, until its password opens the wallet. It
  // holds no key; it is dropped on Cancel and never becomes the open passkey without keys.
  const lockedSessionRef = useRef<OpenPasskey | undefined>(undefined);
  // The password step and its seed read belong to the moment no wallet is open. Every session that opens counts this up:
  // a step or an answer started before it is stale, even when that session has closed again by then (A, B, A).
  const passwordStepRef = useRef(0);
  const welcomeOriginRef = useRef<WelcomeOrigin>('choice');
  // The card the welcome step was opened from: its ceremony (Try again of an error card) and its sentence.
  const welcomeReturnRef = useRef<{ entry: CeremonyEntry; sheetError?: string }>({ entry: 'login' });
  const registerNameRef = useRef('');
  const busyRef = useRef(false);
  const unknownOfferedRef = useRef(false);
  const copiedTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  // True after the commit that removes this component. setView and setBusy are skipped only then.
  const unmountedRef = useRef(false);
  // The ceremony that is running was given up. Its result is wiped and its error is not shown.
  const abandonedRef = useRef(false);
  const tabLostRef = useRef(false);
  // The password step keeps the tab claim of the ceremony that signed in, so no other tab opens the wallet while its
  // password is entered; the claim goes back when the locked session opens the wallet or ends.
  const passwordClaimRef = useRef(false);
  // A password answer is still out: the session it runs on ends when the answer is in, not before.
  const passwordPendingRef = useRef(false);
  // The tab claim of the restore that runs (startRestore), until it ends (switch walletPasskeyOnOpen: see the pagehide
  // effect below).
  const restoreClaimRef = useRef<{ held: boolean } | undefined>(undefined);
  // The running restore was given up because the page went into the back/forward cache (set only by that pagehide
  // handler, which exists only while the switch walletPasskeyOnOpen is on): it shows no offline view.
  const leftForCacheRef = useRef(false);

  useEffect(() => {
    let cancelled = false;
    void checkPasskeyPlatform(walletEnvForHost(window.location.hostname)).then((next) => {
      if (!cancelled) setReport(next);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // A session opened (this login, another login in this tab): the password step of a locked account and every answer
  // still running for it are over; "Use another passkey" later shows the start screen, not that step.
  useEffect(() => {
    if (!open) return;
    // The lock of an e-mail account shows the e-mail step again (with the address this tab knows); a passkey session
    // forgets it.
    rememberEmailAccount(open.email);
    endPrompted();
    passwordStepRef.current += 1;
    if (lockedSessionRef.current === undefined) return;
    lockedSessionRef.current = undefined;
    setPasswordNotice(undefined);
    setPasswordError(undefined);
    setView(restView());
  }, [open]);

  // The password prompt of an e-mail account's payment confirmation is App's (passkey-confirm-host.tsx), not this
  // screen's: a sale from /sell asks through it too, and its lock or sign-out cancels it there.

  // A new lock shows its e-mail step again, also after the visitor left the one of an earlier lock: a new reason, or a
  // session that ended (a lock without a reason).
  useEffect(() => {
    setEmailLockLeft(false);
  }, [lockReason]);
  useEffect(() => {
    if (!open) setEmailLockLeft(false);
  }, [open]);

  // Clears the copied-link timer when this component leaves the page. It does not abandon a ceremony.
  useEffect(() => {
    return () => {
      if (copiedTimer.current !== undefined) clearTimeout(copiedTimer.current);
    };
  }, []);

  // The client of the passkey ceremony that runs now (login, authenticate, register), until that run() ends. Cancel and
  // the removal of the screen give it up through it, so its navigator.credentials call ends and the next one can start.
  const ceremonyClientRef = useRef<ReturnType<typeof createWalletClient> | undefined>(undefined);

  function ceremonyClient(): ReturnType<typeof createWalletClient> {
    const client = createWalletClient();
    ceremonyClientRef.current = client;
    return client;
  }

  function giveUpCeremony(): void {
    const client = ceremonyClientRef.current;
    ceremonyClientRef.current = undefined;
    client?.cancelCeremony();
  }

  // Every removal marks the running ceremony abandoned during the commit that removes this component.
  // The header back button unmounts the screen and does not call cancel(). A passive effect is too late:
  // the wallet-api answer can settle before it.
  useLayoutEffect(() => {
    // A re-run setup, as in StrictMode, starts mounted and with no abandoned ceremony.
    unmountedRef.current = false;
    abandonedRef.current = false;
    const step: PasswordStep = { locked: lockedSessionRef, claim: passwordClaimRef, pending: passwordPendingRef };
    return () => {
      unmountedRef.current = true;
      abandonedRef.current = true;
      // The browser's Back during a prompt removes the screen without Cancel; give the prompt up all the same.
      giveUpCeremony();
      leavePasswordStep(step);
      keepLoginStart();
    };
  }, []);

  // A later mount on this history entry (Cancel, Back) opens no second prompt by itself. It reads only refs, so the
  // removal of the screen can call the one of the first render.
  function keepLoginStart(): void {
    if (loginStartOverRef.current) {
      rememberLoginStart(startEntryRef.current, promptedRef.current ? 'prompted' : 'quiet');
    }
  }

  // A wallet opened: from now on a lock or a sign-out shows the login card, never the choice of an earlier prompt.
  function endPrompted(): void {
    promptedRef.current = false;
    quietLoginStarts();
  }

  function dropLockedSession(): void {
    leavePasswordStep({ locked: lockedSessionRef, claim: passwordClaimRef, pending: passwordPendingRef });
  }

  function markCopied(): void {
    if (copiedTimer.current !== undefined) clearTimeout(copiedTimer.current);
    setCopied(true);
    copiedTimer.current = setTimeout(() => {
      setCopied(false);
      copiedTimer.current = undefined;
    }, 1200);
  }

  // Opens the wallet with a session that holds its key ring, unless another tab took the wallet over while the passkey
  // prompt (or the password) was open: then the session is dropped and ended on wallet-api, and the wallet stays with
  // the other tab, also a session a reload reopened. Every caller has dropped a stale session (a given-up ceremony, a
  // newer session) already.
  function openSession(session: OpenPasskey): boolean {
    if (!holdsWalletTab()) {
      wipeSession(session);
      endWalletSession(session);
      tabLostRef.current = true;
      return false;
    }
    setWalletLockReason(undefined);
    endPrompted();
    setOpenPasskey(session);
    return true;
  }

  // A wallet-api session without an unlocked key ring opens the wallet only as a password account (switch
  // passwordWallet): wallet-api says whether the account keeps its seed under a password and whether it is stored
  // yet, and the password step follows. Any other session without keys is dropped. Every session that does not open
  // the wallet and does not go on to the password step is ended on wallet-api right away.
  async function remember(
    result: OpenPasskey,
    initialSession: OpenPasskey | undefined,
    step: number,
    registered = false,
    locked: () => boolean = () => false,
    offline?: () => Promise<boolean>,
  ): Promise<SheetView | undefined> {
    // A ceremony that was given up, or one during which a session opened (still open, or closed again since: the step
    // counter `step` was taken when run() started it), ends here and after every later wait: its keys are wiped, its
    // session ends on wallet-api and nothing shows, as for its failure in run(). The direct look at the open session
    // covers a session that opened just now and that the effect on `open`, which runs after the next render, has not
    // counted yet. `locked` tells a restore that a lock came meanwhile: with no session open before or after, the other
    // checks do not see it.
    const stale = () =>
      abandonedRef.current || passwordStepRef.current !== step || getOpenPasskey() !== initialSession || locked();
    if (stale()) {
      discardSession(result);
      return undefined;
    }
    if (result.keys || !holdsWalletTab()) {
      // The account of a registration exists now: when another tab took the wallet over, Use here signs in to it and
      // never registers a second passkey.
      if (!openSession(result) && registered) setEntry('login');
      return undefined;
    }
    try {
      return await passwordStep(result, stale, registered, offline);
    } catch (caught) {
      // A failed seed state (a rate limit, the network) or a seed mismatch of the device unlock ends the login.
      endUnlessKept(result);
      throw caught;
    }
  }

  async function passwordStep(
    result: OpenPasskey,
    stale: () => boolean,
    registered: boolean,
    offline?: () => Promise<boolean>,
  ): Promise<SheetView | undefined> {
    // A registration that comes back without keys under this switch is the password account the package just created
    // (register with allowPassword): it has no seed yet, so the set step follows without asking wallet-api. A failed
    // read there could otherwise offer a retry that registers a second passkey.
    if (registered && FeatureFlags.passwordWallet && result.accountId) {
      lockedSessionRef.current = result;
      setPasswordError(undefined);
      setPasswordNotice(undefined);
      return 'password-set';
    }
    if (FeatureFlags.passwordWallet && result.accountId) {
      const client = createWalletClient();
      // wallet-api with its switch passwordWallet off answers 403 WalletFeatureDisabled (404 before the route
      // existed): such an account keeps its seed with the passkey, as the package reads it too. Any other failure
      // (a rate limit, the network) is the login's error; run() shows none once a session opened meanwhile.
      const state = await client.seedState(result).catch((caught: unknown) => {
        if (passkeyPasswordFeatureOff(caught)) return undefined;
        throw caught;
      });
      if (stale()) {
        endUnlessKept(result);
        return undefined;
      }
      if (state?.seedProtection === 'password') {
        // After this passkey sign-in, a data key this device kept from an earlier password entry opens the wallet
        // without the password. Without a usable one, also when the device store fails, the password step follows;
        // only a seed mismatch ends the login.
        // A restore whose device unlock could not reach wallet-api shows the kept copy read-only instead (`offline`), as
        // a PRF wallet whose reload secret got no answer; without a copy the password step follows as before.
        if (state.walletSeed) {
          let unreachable = false;
          const opened = await client.unlockFromDevice(result).catch((caught: unknown) => {
            if (passkeySeedMismatch(caught)) throw caught;
            unreachable = unreachableError(caught);
            return undefined;
          });
          if (opened) {
            if (stale()) discardSession(opened);
            else openSession(opened);
            return undefined;
          }
          if (stale()) {
            endUnlessKept(result);
            return undefined;
          }
          if (unreachable && offline) {
            if (await offline()) return undefined;
            // A lock or the end of the restore check while the kept copy was read ends the login here, as above.
            if (stale()) {
              endUnlessKept(result);
              return undefined;
            }
          }
        }
        // Another tab took the wallet over meanwhile: the password is asked there, not here.
        if (!holdsWalletTab()) {
          endWalletSession(result);
          tabLostRef.current = true;
          return undefined;
        }
        lockedSessionRef.current = result;
        setPasswordError(undefined);
        setPasswordNotice(undefined);
        return state.walletSeed ? 'password-unlock' : 'password-set';
      }
    }
    // A dropped session takes the slot key of its imported wallets with it.
    wipeImports(result.imports);
    endUnlessKept(result);
    setSheetError(PASSKEY_DID_NOT_UNLOCK);
    // Its sentence stands on the login card, also after a prompt that opened by itself.
    return startCard();
  }

  // The password step of a locked password account: the wallet package sets up or opens the seed with the password
  // on this device. Runs from the click of the step, which shows only with a locked session and takes no second click
  // while it runs; a wrong password stays on the step with its message. busyRef keeps a login from starting until the
  // answer is in, also after Cancel, so a late answer can only be wiped.
  // The step keeps the tab claim of its ceremony: when another tab took the wallet over meanwhile, the password is not
  // sent, the session ends and "Use here" offers the wallet back. The account exists at this step, also after a
  // registration, so Use here then signs in to it and never registers a second passkey.
  function submitPassword(mode: 'set' | 'unlock', password: string, remember: boolean): void {
    const session = lockedSessionRef.current as OpenPasskey;
    if (!holdsWalletTab()) {
      dropLockedSession();
      setEntry('login');
      setView('elsewhere');
      return;
    }
    busyRef.current = true;
    passwordPendingRef.current = true;
    abandonedRef.current = false;
    tabLostRef.current = false;
    const step = passwordStepRef.current;
    const initialSession = getOpenPasskey();
    setPasswordBusy(true);
    setPasswordError(undefined);
    const client = createWalletClient();
    const action =
      mode === 'set'
        ? client.createPasswordWallet(session, password, remember)
        : client.unlockWithPassword(session, password, remember);
    // A session that opened while the step ran has dropped the step already (the effect on `open`), also when it closed
    // again before this answer: the answer is then wiped and locked and shows nothing. The direct look at the open
    // session covers one that opened just now and that the effect, which runs after the next render, has not counted.
    const stale = () => abandonedRef.current || passwordStepRef.current !== step || getOpenPasskey() !== initialSession;
    void action
      .then((opened) => {
        passwordPendingRef.current = false;
        // Cancel, unmount or a session that opened meanwhile left the step already; the late answer is wiped and its
        // session ends.
        if (stale()) {
          discardSession(opened);
          return;
        }
        lockedSessionRef.current = undefined;
        const kept = openSession(opened);
        // An open wallet keeps the tab itself; the claim of the step goes back.
        dropLockedSession();
        if (!kept) setEntry('login');
        setView(kept ? restView() : 'elsewhere');
      })
      .catch((caught: unknown) => {
        passwordPendingRef.current = false;
        // Unmount marks the step abandoned as well (layout cleanup); a session that opened meanwhile dropped the step.
        // The session the step left ends now.
        if (stale()) {
          endUnlessKept(session);
          return;
        }
        // The seed is stored already: another device set it meanwhile, or an earlier try of this device stored it and
        // its answer or the address registration after it failed. The account now opens with that password; the notice
        // says so without guessing which case it was. The package names it before it sends (`wallet-seed-exists`);
        // wallet-api answers a store that lost the race with 409 `WalletSeedExists`.
        const code = (caught as { code?: unknown })?.code;
        if (code === 'wallet-seed-exists' || code === 'WalletSeedExists') {
          setPasswordNotice(PASSKEY_PASSWORD_ALREADY_SET);
          setView('password-unlock');
          return;
        }
        if (passkeySeedMismatch(caught)) {
          dropLockedSession();
          // The account exists now, also after a registration: Try again signs in to it and never registers again.
          setEntry('login');
          setSheetError(PASSKEY_SEED_MISMATCH);
          setView('error');
          return;
        }
        setPasswordError(passkeyPasswordError(caught) ?? passkeyMessage(caught));
      })
      .finally(() => {
        busyRef.current = false;
        if (!unmountedRef.current) setPasswordBusy(false);
      });
  }

  // Cancel of the password step: the locked session never opens the wallet, so it ends on wallet-api (unless a reload
  // reopened it: its entry stays for the next load).
  function cancelPassword(): void {
    abandonedRef.current = true;
    dropLockedSession();
    setPasswordError(undefined);
    setPasswordNotice(undefined);
    setView(restView());
  }

  // "Use another passkey" of the password step on /login/passkey (an e-mail account: "Use a passkey instead"): the step
  // is left as with Cancel, in place, and this click asks for the passkey prompt of the page, as leaveEmail() does. An
  // e-mail account leaves past its e-mail step as well.
  function leavePasswordForPasskey(): void {
    if (lockedSessionRef.current?.email) setEmailLockLeft(true);
    cancelPassword();
    if (loginTo !== undefined && !promptedRef.current) setLoginStart(true);
  }

  function applyCeremonyError(nextEntry: CeremonyEntry, caught: unknown, automatic: boolean): void {
    // The prompt /wallet opened by itself, without a click on this page. A browser may refuse it without showing
    // anything, with the same NotAllowedError as a dismissal, and @dfx.swiss/wallet has a user-activation check of its
    // own ('user-activation-missing'), which this start asks it to leave out (wallet-client.ts). Dismissed or refused, by
    // the browser or by the library, it ends on the choice (owner decision of 2026-12-26), whose buttons are a click of
    // their own: NotAllowedError through passkeyDismissed below, the library's refusal here. No second prompt opens by
    // itself. Every other error, and a refusal after a click, keeps the views below.
    // A browser without passkey support ends there too: the visitor asked for nothing yet, Try again cannot help, and the
    // choice names the other sign-in methods (e-mail and password, where wallet-api offers it).
    if (automatic && (activationMissing(caught) || passkeysUnsupported(caught))) {
      setView('choice');
      return;
    }
    // A failed e-mail step stays on its step with the reason: wrong address or password, too many attempts (with the
    // time wallet-api names), an address with an account, the feature off at wallet-api, the network.
    if (isEmailEntry(nextEntry)) {
      setEmailError(passkeyEmailErrorText(caught));
      setView(nextEntry);
      return;
    }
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
    // A registration of a passkey without PRF while wallet-api has its switch passwordWallet off is refused with 403
    // WalletFeatureDisabled (the package drops the new passkey): this passkey cannot hold a wallet here.
    // Both answers below belong to the password wallet: with its switch off the screen keeps the sentence of the error's
    // code or the general sentence, as before the switch existed (wallet-api's own 429 of the passkey routes included).
    const registrationRefused =
      FeatureFlags.passwordWallet &&
      nextEntry === 'register' &&
      (caught as { code?: unknown } | null)?.code === 'WalletFeatureDisabled';
    if (passkeyPrfUnsupported(caught) || registrationRefused) {
      setSheetError(PASSKEY_PRF_UNSUPPORTED);
      setView('error');
      return;
    }
    // The password wallet's rate limit is read by its status (429); a 429 that carries another code of its own
    // (ChallengeRateLimited) keeps the sentence of that code below.
    const code = passkeyErrorCode(caught);
    const seedRateLimit = code === undefined || code === 'WalletSeedRateLimited';
    if (FeatureFlags.passwordWallet && seedRateLimit && passkeyPasswordRateLimited(caught)) {
      setSheetError(PASSKEY_PASSWORD_RATE_LIMITED);
      setView('error');
      return;
    }
    if (passkeySeedMismatch(caught)) {
      setSheetError(PASSKEY_SEED_MISMATCH);
      setView('error');
      return;
    }
    // The wallet package failed the sign-in closed: wallet-api names a Spark network this device refuses.
    if (passkeyNetworkRefused(caught)) {
      setSheetError(PASSKEY_NETWORK_REFUSED);
      setView('error');
      return;
    }
    // A known code (wallet-api unreachable, too many attempts, …) names what happened; anything else shows the
    // general sentence of the wallet, never the raw message. The unknown-passkey and wallet-name texts belong to their own card
    // and field above, so they do not stand here for another ceremony.
    const text = passkeyLoginErrorText(caught);
    setSheetError(text === undefined || OWN_PLACE_TEXTS.includes(text) ? PASSKEY_ERROR_FALLBACK : text);
    setView('error');
  }

  // The tab claim of a ceremony. A restore right after a reload asks again a few times: the page before the reload
  // gives its Web Lock back only after the browser ended it, which can come a moment after this page started, and the
  // claim answers `busy` meanwhile although no other tab holds the wallet.
  async function claimTab(retry: boolean): Promise<'acquired' | 'busy'> {
    for (let attempt = 1; ; attempt += 1) {
      const answer = await claimWalletTab();
      if (answer !== 'busy' || !retry || attempt >= RESTORE_CLAIM_TRIES) return answer;
      await new Promise((resolve) => setTimeout(resolve, RESTORE_CLAIM_WAIT_MS));
      // Close or unmount during the wait: no further claim, so a screen that is gone starts no restore.
      if (abandonedRef.current) return 'busy';
    }
  }

  async function run(
    nextEntry: CeremonyEntry,
    action: (initialSession: OpenPasskey | undefined, step: number) => Promise<SheetView | undefined>,
    restore = false,
    automatic = false,
  ): Promise<void> {
    if (busyRef.current) return;
    if (!restore) startedHereRef.current = true;
    // Close, Cancel and unmount mark only the ceremony that was running. busyRef already blocks overlap.
    abandonedRef.current = false;
    leftForCacheRef.current = false;
    const initialSession = getOpenPasskey();
    const step = passwordStepRef.current;
    busyRef.current = true;
    setBusy(true);
    setEntry(nextEntry);
    setNotice(undefined);
    setSheetError(undefined);
    tabLostRef.current = false;
    // The claim of this ceremony; a restore's claim goes back at once when the page goes into the back/forward cache.
    const claim = { held: false };
    if (restore) restoreClaimRef.current = claim;
    try {
      // One open wallet per browser: while another tab holds it, no ceremony runs and no key is derived here.
      if ((await claimTab(restore)) === 'busy') {
        // No prompt opened: Back from the other-tab view leads to the login card.
        if (automatic) promptedRef.current = false;
        // On /wallet/new the check of a kept session only looks whether this device already holds a wallet: while
        // another tab holds it, the welcome step stays, and Create wallet later meets the other tab (its "Use here").
        if (!abandonedRef.current) setView(restore && newEntryNowRef.current ? 'welcome' : 'elsewhere');
        return;
      }
      claim.held = true;
      // Cancel or the removal of the screen during the claim: no ceremony starts; the claim goes back below.
      if (abandonedRef.current) return;
      const next = await action(initialSession, step);
      // The password step of a password account keeps the claim until its session opens the wallet or ends.
      if (lockedSessionRef.current) {
        passwordClaimRef.current = true;
        claim.held = false;
      }
      // State updates are skipped only after unmount. A screen that stays mounted leaves the waiting view, or goes
      // on to the password step of a password account.
      if (unmountedRef.current) return;
      unknownOfferedRef.current = false;
      setView(tabLostRef.current ? 'elsewhere' : (next ?? restView()));
    } catch (caught) {
      // An abandoned ceremony, or one during which a session opened (still open, or closed again since), returns a
      // mounted screen to idle without showing its error: that login is over. Unmount skips updates.
      const replaced = passwordStepRef.current !== step || getOpenPasskey() !== initialSession;
      if (abandonedRef.current || replaced) {
        if (unmountedRef.current) return;
        unknownOfferedRef.current = false;
        setView(restView());
        return;
      }
      // On /wallet/new a failed check of a kept session offers no login (its Try again would ask for a passkey): the
      // welcome step stays, and the kept entry stays for the next load of /wallet.
      // (An unmount marked the ceremony abandoned already, so the screen is still mounted here.)
      if (restore && newEntryNowRef.current) {
        setView('welcome');
        return;
      }
      applyCeremonyError(nextEntry, caught, automatic);
    } finally {
      // The ceremony ends its claim; with no wallet open and no other ceremony running, another tab may open it.
      if (claim.held) releaseWalletTab();
      if (restoreClaimRef.current === claim) restoreClaimRef.current = undefined;
      // An ended ceremony is not given up later.
      ceremonyClientRef.current = undefined;
      busyRef.current = false;
      if (!unmountedRef.current) setBusy(false);
    }
  }

  // A reload, or a new tab of this browser (only while the switch walletPasskeyOnOpen is off; with it on only the reload
  // of the tab that held the wallet, passkey-opening.ts), opens the wallet the last load kept (passkey-reload.ts) without
  // a passkey prompt, as long as its wallet-api session is valid; the screen shows the preparing view meanwhile. Without a usable
  // entry the screen shows Log in, as before. A password wallet comes back locked and goes on like after its passkey
  // sign-in: the data key this device kept, otherwise the password step. A lock while that part runs (a DFX logout)
  // wins as during the restore itself: nothing opens, no password step and no error shows. On a wallet page the
  // preparing view has no Close meanwhile: Close there starts the wallet over, which would only run this check again.
  function startRestore(): void {
    setRestoring(true);
    // Whether the restore asked for the entry: not when another tab held the wallet or the screen closed before.
    let ran = false;
    void run(
      'login',
      async (initialSession, step) => {
        ran = true;
        const removals = reloadRemovals();
        const restored = await restoreOpenPasskey();
        // wallet-api could not be reached: the entry stayed, and its display copy shows read-only (offline view) until a
        // restore opens the wallet, a lock removes the entry, or the visitor signs out. Not after a lock that came
        // meanwhile, nor once a wallet opened.
        const showKept = async (): Promise<boolean> => {
          const found = await restoreWalletDisplay();
          if (!found || leftForCacheRef.current || reloadRemovals() !== removals || getOpenPasskey()) return false;
          showWalletDisplay(found);
          return true;
        };
        // This attempt shows no copy: wallet-api answered (also with a 500 or 429, which keep the entry), it opened the
        // wallet or the password step, or no copy was found. A copy an earlier attempt showed (Try again, back online)
        // goes, so the sign-in, the password step or the opened wallet shows instead of "Last synchronized on".
        const dropShown = () => {
          if (getWalletDisplay()?.entry !== undefined) dropWalletDisplay();
        };
        if (!restored || (!restored.keys && !FeatureFlags.passwordWallet)) {
          if (!(!restored && restoreWasUnreachable() && (await showKept()))) dropShown();
          return undefined;
        }
        keptSessions.add(restored.token);
        // The password part (seed state, device unlock) asks wallet-api again, and the HTTP client has no timeout: past
        // RESTORE_CHECK_MS the restore gives up as when wallet-api cannot answer (the entry stays), and a late answer
        // counts as stale, so a wallet the device unlocked late is wiped and locked. Only a password session gets there
        // (a session with keys opens at once): when its password part could not reach wallet-api, in time or at all, its
        // copy shows as for a PRF wallet whose reload secret got no answer; restoreWalletDisplay gives one only while the
        // device unlock is kept. Without a copy, Log in, the error or the password step shows as before. A device
        // unlock that could not reach wallet-api asks for the copy through `offline` and shows no password step then.
        let gaveUp = false;
        let shown = false;
        const locked = () => reloadRemovals() !== removals || gaveUp;
        const offline = async (): Promise<boolean> => {
          if (await showKept()) shown = true;
          return shown;
        };
        const opening = remember(restored, initialSession, step, false, locked, offline);
        opening.catch(() => undefined);
        let timer: ReturnType<typeof setTimeout> | undefined;
        const late = new Promise<undefined>((resolve) => {
          timer = setTimeout(() => {
            gaveUp = true;
            resolve(undefined);
          }, RESTORE_CHECK_MS);
        });
        try {
          const next = await Promise.race([opening, late]);
          if (gaveUp) shown = await showKept();
          return next;
        } catch (caught) {
          if (locked()) return undefined;
          // wallet-api refused the password part (a 4xx other than 408 and 429): after its idle limit it no longer hands
          // this session the password seed (401, SEC-260). The kept entry goes with its session, and Log in shows.
          if (refusedRestore(caught)) {
            await forgetOpenPasskey(restored.token);
            return undefined;
          }
          if (unreachableError(caught)) shown = await showKept();
          if (shown) return undefined;
          throw caught;
        } finally {
          clearTimeout(timer);
          if (!shown) dropShown();
        }
      },
      true,
    ).finally(() => {
      if (!unmountedRef.current) setRestoring(false);
      // Switch walletPasskeyOnOpen: a restore that leaves the page holding nothing of the entry (no open wallet, no
      // password step, no offline view) ends the reload of this document; a later restore in it is an opening.
      const held = getOpenPasskey() || lockedSessionRef.current || getWalletDisplay()?.entry !== undefined;
      if (!held && passkeyOnOpen()) void endReloadOfDocument(ran);
    });
  }

  // Once, when the screen mounts without an open wallet, and only while the switch `walletReload` is on: off, the
  // screen shows Log in at once and loads nothing of the wallet for a restore.
  useEffect(() => {
    if (FeatureFlags.walletReload && !getOpenPasskey()) startRestore();
  }, []);

  // Switch walletPasskeyOnOpen: a return through the back/forward cache is an opening, so a page that goes into that
  // cache leaves its password step (as Cancel does): back, the passkey is asked first, never the password alone. The
  // open wallet and the offline view are locked by passkey-guard.ts. A restore that still runs (it waits for wallet-api)
  // is given up: whatever it gets after the return opens neither the wallet nor the offline view (passkey-reload.ts
  // counts a removal and removes the entry of this document's reload), and its tab claim goes back now, so the page in
  // the cache holds no claim of the wallet.
  // The password step of an e-mail account a reload reopened leaves to its e-mail login step instead: the tab keeps that
  // it is an e-mail account (without an address, which the reload never kept), so the return asks for the address and
  // the password and never for a passkey (owner decision of 2026-12-15).
  useEffect(() => {
    if (!passkeyOnOpen()) return;
    const leave = (event: PageTransitionEvent) => {
      if (!event.persisted) return;
      const email = lockedSessionRef.current?.email;
      if (email) rememberEmailAccount(email);
      if (lockedSessionRef.current) cancelPassword();
      const claim = restoreClaimRef.current;
      if (!claim) return;
      abandonedRef.current = true;
      leftForCacheRef.current = true;
      if (claim.held) {
        claim.held = false;
        releaseWalletTab();
      }
    };
    window.addEventListener('pagehide', leave);
    return () => window.removeEventListener('pagehide', leave);
  }, []);

  // The offline view of a kept wallet (no session open): back online, the restore runs again.
  const offlineDisplay = !open && restoredDisplay?.entry !== undefined ? restoredDisplay.display : undefined;
  useEffect(() => {
    if (online && offlineDisplay && !busyRef.current) startRestore();
  }, [online]);

  // /wallet/new: a wallet the visitor created (or opened) here is the wallet of /wallet from now on, in place of this
  // entry in the history, so a reload or a later lock shows that wallet's own screens and never the new-wallet entry.
  useEffect(() => {
    if (!open || !newEntry || !startedHereRef.current) return;
    setView('idle');
    navigate(WALLET_ROOT, { replace: true });
  }, [open, newEntry]);

  // /wallet/new and this device already holds a wallet the visitor did not open here: asked about before anything else.
  const newEntryExisting: NewEntryExisting | undefined =
    !newEntry || startedHereRef.current
      ? undefined
      : open
        ? 'open'
        : offlineDisplay && !busy
          ? 'offline'
          : view === 'password-set' || view === 'password-unlock'
            ? 'locked'
            : undefined;

  function startLogin(automatic = false): void {
    void run(
      'login',
      async (initialSession, step) => remember(await ceremonyClient().login(automatic), initialSession, step),
      false,
      automatic,
    );
  }

  // The automatic passkey prompt (loginStart above) starts once, from the place of the login card: only once the
  // restore of a kept session and the platform check are over and no other view of the sign-in shows. Starting it
  // uses the start up, so after a dismissed, cancelled or failed prompt no second one opens by itself: the screen rests
  // on the choice from then on (promptedRef; a second call in the same commit, as under StrictMode, finds the ceremony
  // running: run()). The first settled view that is not the login card (the open wallet, the offline view, the password
  // or e-mail step, the error card of a failed restore, another tab, a platform the wallet cannot use) ends the start
  // without a prompt, so a later return to the login card (Back, Cancel of the password step) opens none either. The
  // login card's place starts it in its own effect (StartOnShow), which runs before this one, or, in a background tab,
  // once the page is visible (loginStartWaits keeps the start until then). It checks neither `busy`
  // nor `restoring` itself: it mounts only where the render reaches `if (loginStart)`, and the render returns earlier
  // for a running ceremony or restore (a restore runs through run(), so `if (busy)` covers it) and for the views above
  // the login card; that order is its guard. A restore that found nothing may leave one render with `busy` already
  // false and `restoring` still true; the prompt may start then, which is right, since the login card would show next.
  function loginCardStart(): void {
    setLoginStart(false);
    promptedRef.current = true;
    startLogin(true);
  }
  const platformPending = passkeyPlatformView(report) === 'pending';
  const offlineShown = offlineDisplay !== undefined && !busy;
  const passwordShown = !busy && (view === 'password-set' || view === 'password-unlock');
  useEffect(() => {
    if (!loginStart) return;
    // The open wallet, the offline view of the kept wallet and the password step of a kept session render before the
    // platform check is in (the render below returns them first), so they end the start at once: a lock, a sign-out
    // or Cancel of the password step while the check still runs then leaves the login card, never a prompt.
    if (open || offlineShown || passwordShown) {
      setLoginStart(false);
      return;
    }
    if (busy || restoring || platformPending || loginStartWaits.current) return;
    setLoginStart(false);
  }, [loginStart, busy, restoring, platformPending, open, offlineShown, passwordShown]);

  function startAuthenticate(): void {
    void run('authenticate', async (initialSession, step) =>
      remember(await ceremonyClient().login(), initialSession, step),
    );
  }

  // "Create a new wallet" first shows the welcome step; the passkey prompt only opens from its button.
  // No forced backup, on purpose: creating the wallet neither asks for nor chases a backup of the recovery
  // words, and the wallet is usable at once. Whether to transact without a backup is the user's decision.
  // This is a business decision, not a defect; see "No forced backup in the DFX Web Wallet" in CONTRIBUTING.md.
  function openWelcome(origin: WelcomeOrigin): void {
    welcomeOriginRef.current = origin;
    welcomeReturnRef.current = { entry, sheetError };
    setWalletName(defaultPasskeyWalletName(new Date()));
    setWalletNameError(undefined);
    setView('welcome');
  }

  // Back shows the card the welcome step came from as it was: the error card with its sentence and the ceremony of
  // its Try again, also after a registration that was started from the welcome step and dismissed meanwhile (it
  // cleared the sentence and set its own ceremony).
  function backFromWelcome(): void {
    setEntry(welcomeReturnRef.current.entry);
    setSheetError(welcomeReturnRef.current.sheetError);
    setView(welcomeOriginRef.current);
  }

  // /wallet/new: the login of an existing wallet (the switch of the welcome step, and its way back) is the login card
  // of /wallet, in this history (Back returns to the new wallet). The query of the page goes along, so an invitation
  // still in the address bar stays there; the app keeps the invitation of this visit in this browser as on /wallet.
  // No passkey prompt opens: the login card waits for Log in.
  function toExistingLogin(): void {
    setWalletNameError(undefined);
    setView('idle');
    navigate(WALLET_ROOT);
  }

  // /wallet/new with a wallet on this device, after the customer confirmed: that wallet is signed out the way Sign out
  // of its settings signs it out (its keys wiped, its session and what this browser kept for a reload ended), never
  // deleted; then the welcome step of the new wallet shows.
  function signOutForNewWallet(existing: NewEntryExisting): void {
    if (existing === 'open') lockWallet('signed-out');
    else if (existing === 'offline') lockOfflineView('signed-out');
    else {
      cancelPassword();
      lockOpenPasskey('signed-out');
    }
    setWalletName(defaultPasskeyWalletName(new Date()));
    setWalletNameError(undefined);
    setView('welcome');
  }

  // wallet-api registers the passkey without an e-mail. The DFX account asks for it during buy or KYC.
  // The chosen name becomes the passkey's WebAuthn user name and display name on the device.
  // Runs from the button of the welcome step. Before the ceremony, run() awaits only the tab claim (a Web Lock request,
  // granted at once while no other tab holds the wallet); that a real browser keeps the click's activation across it is
  // not proven by the tests (docs/test-architecture.md).
  function startRegister(name: string): void {
    registerNameRef.current = name;
    // With the switch passwordWallet, a passkey without PRF registers a password account instead of failing; the
    // password step then sets up its seed. A PRF passkey stays password-free.
    void run('register', async (initialSession, step) =>
      remember(await ceremonyClient().register(name, FeatureFlags.passwordWallet), initialSession, step, true),
    );
  }

  // An e-mail sign-in, or a new e-mail account (wallet-api feature emailPasswordLogin): no passkey prompt. The package derives the
  // login proof and the seed's password key on this device, which takes a few seconds (Argon2id), meanwhile the step
  // shows its busy line. The session comes back unlocked and opens like every other one (tab claim, staleness, lock).
  function startEmail(
    nextEntry: EmailEntry,
    signIn: (client: ReturnType<typeof createWalletClient>) => Promise<OpenPasskey>,
  ): void {
    setEmailError(undefined);
    void run(nextEntry, async (initialSession, step) =>
      remember(await signIn(createWalletClient()), initialSession, step),
    );
  }

  function startEmailLogin(address: string, password: string): void {
    setEmailAddress(address);
    startEmail('email-login', (client) => client.emailLogin(address, password, rememberDevice));
  }

  function startEmailCreate(address: string, password: string, name: string): void {
    setEmailAddress(address);
    setEmailName(name);
    startEmail('email-create', (client) => client.emailRegister(address, password, name, rememberDevice));
  }

  // Opens an e-mail step from the passkey login, the welcome step or the other e-mail step; the address typed so far
  // goes along, a new create step starts with the default wallet name.
  function openEmail(next: EmailEntry, address = emailAddress): void {
    setEmailAddress(address);
    // From the welcome step the name chosen there goes along.
    if (next === 'email-create')
      setEmailName(view === 'welcome' && walletName ? walletName : defaultPasskeyWalletName(new Date()));
    setEmailError(undefined);
    setView(next);
  }

  // "Use a passkey instead": back to the passkey login. A step that is still running is given up: its late session is
  // wiped and ended (remember()), as after Close.
  function leaveEmail(): void {
    abandonedRef.current = true;
    setEmailLockLeft(true);
    setEmailError(undefined);
    setView(restView());
    // On /login/passkey the prompt waited for this step: this click asks for it. The start keeps its guards (loginStart):
    // it waits for the platform check and opens nothing where this browser has no passkeys.
    if (loginTo !== undefined && !promptedRef.current) setLoginStart(true);
  }

  function retryError(): void {
    // "Use here" of an e-mail step that another tab interrupted: the step shows again, the password is typed again.
    if (isEmailEntry(entry)) {
      setView(entry);
      return;
    }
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
    const ok = await copyPageUrl(invite);
    setCopyFailed(!ok);
    if (ok) {
      markCopied();
      return;
    }
    // A refused copy right after a successful one must not keep saying Copied.
    if (copiedTimer.current !== undefined) clearTimeout(copiedTimer.current);
    copiedTimer.current = undefined;
    setCopied(false);
  }

  // Close and Cancel abandon the ceremony while this screen is still mounted, and give its passkey prompt up
  // (giveUpCeremony): its rejection then shows no error and no choice. The parent may keep it mounted after onCancel.
  // The layout cleanup above covers every path that removes the component.
  function cancel(): void {
    abandonedRef.current = true;
    giveUpCeremony();
    // On a wallet page onCancel puts a new screen in the place of this one in one commit (home.screen.tsx): the new one
    // reads how this start ended while it renders, before the cleanup of this one runs, so it is kept here already.
    keepLoginStart();
    onCancel();
  }

  // A running ceremony is given up with Cancel, an action of its own: on a wallet page it starts the wallet over (it
  // never leaves the wallet). A screen without one has no button for leaving it at the bottom (CONTRIBUTING.md,
  // "Navigation: the way back"): the sign-in is the start of the wallet, so a Cancel there would only show it again.
  function closeButton(ceremony: boolean): JSX.Element | null {
    if (!ceremony) return null;
    return <PasskeyFlowButton tone="secondary" label={translate('general/actions', 'Cancel')} onClick={cancel} />;
  }

  // The sign-in of the wallet shows no header of the main app (no page the customer cannot get out of: a decision of
  // 2026-12-15 under the owner's mandate, reversible by the owner). The views that would otherwise have no way out of
  // /wallet at all have "Back to DFX" at the top left, to the start of the main app: the platform check, a browser,
  // in-app browser, operating system or host the wallet cannot use, the login card with its notices (signed out,
  // revoked, locked), and the choice while the screen rests on it (promptedRef). It is the one declared exit of this file (wallet-no-main-app-links.test.ts); the open wallet
  // itself has none. Only on a wallet page, as signInBack(): elsewhere (/login/passkey) the arrow of the app header is
  // the way back, and one view shows one control at the top left.
  function backToDfx(): { label: string; onClick: () => void } | undefined {
    if (!onWalletPage) return undefined;
    return { label: translate('screens/home', PASSKEY_BACK_TO_DFX), onClick: () => navigate('/') };
  }

  // The way back at the top left of a sign-in screen after the first one (CONTRIBUTING.md, "Navigation: the way back"):
  // a dismissed, failed or refused step returns to the resting view of the wallet, in place: the login card, or the
  // choice after a prompt that opened by itself (restView). It does not start the wallet over:
  // a new start runs the restore of a kept session again, which would show the same card again (another tab still
  // holding the wallet, or the same failure of the restore). Only on a wallet page: it shows no app header, while
  // elsewhere (/login/passkey) the arrow of the header is the way back. Decision of 2026-12-15 under the owner's mandate,
  // reversible by the owner: this rule of the sign-in wins on the choice, the unknown passkey, the error card and
  // another tab that holds the wallet; the resting view's "Back to DFX" then leads out, so every view has a way out in
  // at most two steps.
  function backToRest(): void {
    // as a fresh screen: a dismissed prompt after the next Log in shows the choice, not the unknown-passkey card again
    unknownOfferedRef.current = false;
    dropLockedSession();
    setPasswordError(undefined);
    setPasswordNotice(undefined);
    setSheetError(undefined);
    setEntry('login');
    setView(restView());
  }

  function signInBack(): { label: string; onClick: () => void } | undefined {
    if (!onWalletPage) return undefined;
    return { label: translate('general/actions', 'Back'), onClick: backToRest };
  }

  // `onShow`: runs once when this view takes the place of the login card (the automatic passkey prompt).
  function preparing(ceremony = true, onShow?: () => void): JSX.Element {
    const preparingText = translate('screens/home', PASSKEY_PREPARING);
    return (
      <PasskeyFlowFrame variant="preparing" actions={closeButton(ceremony)} back={ceremony ? undefined : backToDfx()}>
        <div className="grid w-full justify-items-center gap-4 text-center">
          <picture className="block w-40" data-testid="passkey-dfx-spinner">
            <source media="(prefers-reduced-motion: reduce)" srcSet="/images/passkey-loader-still.svg" />
            <img className="block h-auto w-40" src="/images/passkey-loader.svg" alt="" />
          </picture>
          <p role="status" className={FLOW_COPY}>
            {preparingText.replace(/…$/, '')}
            <span className="dfx-passkey-dots">
              <span className="sr-only">…</span>
              <span className="dfx-passkey-dots-run" aria-hidden="true">
                <span />
                <span />
                <span />
              </span>
            </span>
          </p>
          {onShow ? <StartOnShow onShow={onShow} waits={loginStartWaits} /> : null}
        </div>
      </PasskeyFlowFrame>
    );
  }

  // The choice between an existing and a new wallet: after a dismissed passkey prompt, and the resting view of /wallet
  // once its prompt opened by itself (promptedRef). As the resting view it leads back to DFX, as the login card does, and
  // offers the e-mail sign-in that card offers, since the card does not show then.
  function choiceCard(): JSX.Element {
    const resting = promptedRef.current;
    return (
      <PasskeyFlowFrame
        variant="start"
        back={resting ? backToDfx() : signInBack()}
        actions={
          <>
            <PasskeyFlowButton
              tone="primary"
              label={translate('screens/home', PASSKEY_EXISTING)}
              onClick={() => startAuthenticate()}
            />
            <PasskeyFlowButton
              tone="secondary"
              label={translate('screens/home', PASSKEY_CREATE)}
              onClick={() => openWelcome('choice')}
            />
            {resting && emailOffered ? (
              <PasskeyFlowButton
                tone="secondary"
                label={translate('screens/home', PASSKEY_EMAIL_USE)}
                onClick={() => openEmail('email-login')}
              />
            ) : null}
          </>
        }
      >
        <PasskeyMiniCard
          testId="passkey-choice-card"
          idPrefix="dfxchoice"
          walletLabel={translate('screens/home', 'Wallet')}
          name=""
        />
        <p className={FLOW_TITLE}>{translate('screens/home', PASSKEY_CHOICE_HEADING)}</p>
      </PasskeyFlowFrame>
    );
  }

  // The login card shows only where no prompt opens by itself (loginStart). Its Log in opens the prompt at once; a new
  // wallet is offered by the choice after a dismissed prompt and by /wallet/new. Behind the e-mail sheet of the glass
  // design it leaves its notices to the sheet (`notices` false).
  function loginCard(notices = true): JSX.Element {
    return (
      <PasskeyFlowFrame
        variant="start"
        back={backToDfx()}
        actions={
          <>
            <PasskeyFlowButton
              tone="primary"
              icon
              label={translate(
                'screens/home',
                lockReason === 'idle' || lockReason === 'other-tab' ? 'Unlock' : 'Log in',
              )}
              onClick={() => startLogin()}
            />
            {/* wallet-api feature emailPasswordLogin (with the app's passwordWallet), read from its config: the wallet of an e-mail address and a password, no passkey.
                Off, nothing of it shows and no request goes to wallet-api's e-mail routes. */}
            {emailOffered ? (
              <PasskeyFlowButton
                tone="secondary"
                label={translate('screens/home', PASSKEY_EMAIL_USE)}
                onClick={() => openEmail('email-login')}
              />
            ) : null}
          </>
        }
      >
        <PasskeyMiniCard
          testId="passkey-login-card"
          idPrefix="dfxlogin"
          walletLabel={translate('screens/home', 'Wallet')}
          name=""
        />
        {notices && sheetError ? (
          <PasskeyFlowNotice tone="danger" body={translate('screens/home', sheetError)} />
        ) : null}
        {notices && lockReason ? (
          <PasskeyFlowNotice
            body={translate('screens/home', LOCK_NOTICE[lockReason], { minutes: WALLET_IDLE_MINUTES })}
          />
        ) : null}
        {notices && endedPayment !== undefined ? (
          <PasskeyFlowNotice tone="danger" body={translate('screens/home', endedPayment)} />
        ) : null}
        <h2 className={FLOW_TITLE}>{translate('screens/home', PASSKEY_LOGIN_HEADING)}</h2>
        {notices && notice ? <p className={FLOW_COPY}>{translate('screens/home', notice)}</p> : null}
      </PasskeyFlowFrame>
    );
  }

  // /wallet/tx/:txid: after a reload the kept session (or the login above) opens first, then the same URL shows the
  // entry. With the merged history (walletBusinessHistory) the id is wallet-api's history entry id; otherwise it is the
  // Bitcoin page id (txPageId): wallet-api's opaque historyId with opaque links, else the txid. A payment of Outgoing
  // payments opens the Bitcoin page directly (its hand-off, above), even when the merged history holds its id; an id
  // the merged history does not hold falls back to the Bitcoin page there. Under opaque links that page replaces an
  // old txid link by the wallet home, so it leaves no transaction page in the browser history.
  // Keyed by the id: another transaction is a new page, with no review, note or hand-off of the one before.
  if (newEntryExisting !== undefined) {
    return (
      <PasskeyNewEntry
        existing={newEntryExisting}
        // its way back at the top left, as on the login card: out of the wallet, nothing signed out
        back={backToDfx()}
        onOpen={() => navigate(WALLET_ROOT)}
        onSignOut={() => signOutForNewWallet(newEntryExisting)}
      />
    );
  }

  if (open && txid) {
    // Only for the page the row opened, in the wallet it was opened in.
    const known = opened?.id === txid && opened.token === open.token ? opened.known : undefined;
    const bitcoinPage = (
      <PasskeyTxDetail
        key={txid}
        id={txid}
        known={known}
        onBack={() => navigate(WALLET_ROOT)}
        onUnknown={() => navigate(WALLET_ROOT, { replace: true })}
      />
    );
    // Switch walletExpertMode: a transaction of Mainnet never shows on Testnet (passkey-network-receive.tsx).
    return (
      <StyledVerticalStack gap={2} center full>
        <PasskeyMainnetOnly
          token={open.token}
          network={open.bitcoinNetwork}
          read={() => createWalletClient().walletSettings(open)}
          onLeave={() => navigate(WALLET_ROOT, { replace: true })}
        >
          {payment || paymentTxid === txid ? (
            bitcoinPage
          ) : (
            <PasskeyBusinessDetail
              key={txid}
              id={txid}
              known={known}
              onBack={() => navigate(WALLET_ROOT)}
              fallback={bitcoinPage}
            />
          )}
        </PasskeyMainnetOnly>
      </StyledVerticalStack>
    );
  }

  // /wallet/asset/:asset, opened like a transaction page. The asset list shows on Mainnet only, and so does this page:
  // it is the gate's child, but starts its reads beside those of the gate. Keyed by the session and the asset.
  if (open && asset) {
    return (
      <StyledVerticalStack gap={2} center full>
        <PasskeyAssetDetails
          key={`${open.token}:${asset}`}
          asset={asset}
          token={open.token}
          onBack={() => navigate(WALLET_ROOT)}
          gate={(page) => (
            <PasskeyMainnetOnly
              token={open.token}
              network={open.bitcoinNetwork}
              read={() => createWalletClient().walletSettings(open)}
              onLeave={() => navigate(WALLET_ROOT, { replace: true })}
            >
              {page}
            </PasskeyMainnetOnly>
          )}
        />
      </StyledVerticalStack>
    );
  }

  if (open && loginTo !== undefined) {
    return (
      <PasskeyLoginAccount
        key={open.token}
        session={open}
        invitation={invitation}
        loginReturn={loginTo}
        waiting={preparing(false)}
      />
    );
  }

  if (open) {
    return (
      <StyledVerticalStack gap={2} center full>
        <PasskeyDesk
          // The logo of the wallet card leads to the wallet's own start, never to the main app.
          onHome={() => navigate(WALLET_ROOT)}
          balance={process.env.NODE_ENV === 'production' ? undefined : window.__dfxHandbookPasskeyBalance}
          assets={process.env.NODE_ENV === 'production' ? undefined : window.__dfxHandbookPasskeyAssets}
          history={process.env.NODE_ENV === 'production' ? undefined : window.__dfxHandbookPasskeyHistory}
          receiveError={process.env.NODE_ENV === 'production' ? undefined : window.__dfxHandbookPasskeyReceiveError}
          send={process.env.NODE_ENV === 'production' ? undefined : window.__dfxHandbookPasskeySend}
          scrollRef={scrollRef}
          invitation={invitation}
          trade={trade}
          tradeFrame={tradeFrame}
          fitsTrade={fitsTrade}
          swap={swap}
          swapCode={swapCode}
          referral={referral}
          support={support}
          supportCode={supportCode}
          kyc={kyc}
          kycCode={kycCode}
          kycLevel={kycLevel}
          onOpenTransaction={(id, known) => setOpened({ token: open.token, id, known })}
          onCancel={onCancel}
          onRevoked={() => setNotice('The DFX Web Wallet was revoked.')}
        />
      </StyledVerticalStack>
    );
  }

  // wallet-api could not be reached for the kept wallet. /login/passkey shows no wallet, also not read-only: it says that
  // the service did not answer and tries again.
  if (offlineDisplay && !busy && loginTo !== undefined) {
    return (
      <PasskeyFlowFrame
        variant="start"
        actions={
          <PasskeyFlowButton tone="primary" label={translate('screens/home', PASSKEY_RETRY)} onClick={startRestore} />
        }
      >
        <PasskeyFlowNotice tone="danger" body={translate('screens/home', PASSKEY_ERROR_UNREACHABLE)} />
      </PasskeyFlowFrame>
    );
  }

  // wallet-api could not be reached for the kept wallet: its last synced state, read-only. Sign out removes the entry it
  // was read from and its display copy (lockOfflineView); a sign-out in another tab ends the view (passkey-reload.ts).
  if (offlineDisplay && !busy) {
    return (
      <StyledVerticalStack gap={2} center full>
        <PasskeyOfflineDesk
          display={offlineDisplay}
          onHome={() => navigate(WALLET_ROOT)}
          onRetry={startRestore}
          onSignOut={() => lockOfflineView('signed-out')}
        />
      </StyledVerticalStack>
    );
  }

  // The e-mail steps (wallet-api feature emailPasswordLogin, with the app's passwordWallet): opened from the login, the welcome step or
  // the other e-mail step, and shown by itself after every lock of an e-mail account in this tab until the visitor
  // chooses the passkey: idle, another tab and Sign out with their sentence, and a lock without one, such as the lock of
  // switch walletPasskeyOnOpen before the back/forward cache (an e-mail account opens again with its address and
  // password, never with a passkey; owner decision of 2026-12-15). While a step runs it stays with its busy line; a
  // restore shows preparing() instead.
  const lockedEmail = view === 'idle' && !emailLockLeft && emailOffered ? lastEmailAccountOfTab() : undefined;
  const emailView: EmailEntry | undefined = isEmailEntry(view)
    ? view
    : lockedEmail !== undefined
      ? 'email-login'
      : undefined;
  if (emailView !== undefined && emailOffered && !restoring && (!busy || entry === emailView)) {
    const step = (
      <PasskeyEmailStep
        key={emailView}
        mode={emailView === 'email-login' ? 'login' : 'create'}
        busy={busy}
        error={emailError}
        notice={
          lockedEmail !== undefined && lockReason !== undefined
            ? { key: LOCK_NOTICE[lockReason], values: { minutes: String(WALLET_IDLE_MINUTES) } }
            : undefined
        }
        endedPayment={endedPayment}
        initialAddress={lockedEmail?.address ?? emailAddress}
        initialName={emailName}
        rememberDays={PASSWORD_DEVICE_UNLOCK_DAYS}
        remember={rememberDevice}
        onRememberChange={setRememberDevice}
        onLogin={startEmailLogin}
        onCreate={startEmailCreate}
        onSwitch={(address) => openEmail(emailView === 'email-login' ? 'email-create' : 'email-login', address)}
        onBack={leaveEmail}
        // On /login/passkey the arrow of the app header is the way back (signInBack()); the passkey stays one of the actions.
        backAtTopLeft={onWalletPage}
      />
    );
    // The glass design logs in on a sheet; behind it stands the choice or, everywhere else, the login card.
    if (glass && emailView === 'email-login') {
      return (
        <>
          {restView() === 'choice' ? choiceCard() : loginCard(false)}
          {step}
        </>
      );
    }
    return step;
  }

  // A new wallet shows the create screen. Login, authenticate and the platform check stay on preparing().
  if (busy && entry === 'register') {
    return <PasskeyCreating name={registerNameRef.current} onCancel={cancel} />;
  }

  if (busy) return preparing(!restoring);

  if (view === 'password-set' || view === 'password-unlock') {
    const mode = view === 'password-set' ? 'set' : 'unlock';
    return (
      <PasskeyPassword
        key={mode}
        mode={mode}
        busy={passwordBusy}
        error={passwordError}
        notice={passwordNotice}
        rememberDays={PASSWORD_DEVICE_UNLOCK_DAYS}
        remember={rememberDevice}
        onRememberChange={setRememberDevice}
        onSubmit={(password) => submitPassword(mode, password, rememberDevice)}
        // Only on a wallet page, as signInBack(): on /login/passkey the arrow of the app header is the way back, and the
        // removal of this screen gives the password step up (the layout clean-up above).
        onCancel={onWalletPage ? cancelPassword : undefined}
        // On /login/passkey the unlock step of a session a reload reopened offers the other login as an action of its own, as
        // the e-mail step's "Use a passkey instead" does: the header's arrow leaves the page but keeps that session (its
        // entry stays), so choosing Passkey again would only restore this step. Every other password step ends its
        // session when the arrow removes it (endUnlessKept), and a reload keeps only a wallet that opened, whose seed is
        // set, so the set step never comes back by itself.
        onOtherLogin={
          !onWalletPage && mode === 'unlock' && restoredLocked(lockedSessionRef.current)
            ? leavePasswordForPasskey
            : undefined
        }
        accountId={lockedSessionRef.current?.accountId}
        email={lockedSessionRef.current?.email !== undefined}
      />
    );
  }

  // A cancelled password step whose answer is not in yet: a login waits for it (busyRef), so the screen waits too
  // instead of showing a Log in button that does nothing.
  if (passwordBusy) return preparing();

  const osValue = report === undefined ? undefined : (report as { os?: unknown }).os;
  const os = typeof osValue === 'string' ? osValue : undefined;
  const platform = passkeyPlatformView(report);

  if (platform === 'pending') return preparing(false);

  if (platform === 'in-app') {
    return (
      <PasskeyFlowFrame
        variant="start"
        back={backToDfx()}
        actions={
          <>
            <PasskeyFlowButton
              tone="primary"
              label={translate('screens/home', PASSKEY_OPEN_BROWSER)}
              onClick={() => openInSystemBrowser(pageUrl(invite))}
            />
            <PasskeyFlowButton
              tone="secondary"
              label={translate('screens/home', copied ? PASSKEY_LINK_COPIED : PASSKEY_COPY_LINK)}
              onClick={() => void onCopyLink()}
            />
          </>
        }
      >
        <p className={FLOW_TITLE}>{translate('screens/home', PASSKEY_IN_APP_HEADING)}</p>
        <p className={FLOW_COPY}>{translate('screens/home', PASSKEY_IN_APP_BODY)}</p>
        {passkeyShowIosHint(navigator.userAgent) ? (
          <p className={FLOW_COPY}>{translate('screens/home', PASSKEY_IN_APP_IOS)}</p>
        ) : null}
        {/* Copy link said for screen readers too, and a refused copy said at all (DFXswiss/app#2111). */}
        <p aria-live="polite" data-testid="passkey-copy-link-status" className={FLOW_COPY}>
          {copied
            ? translate('screens/home', PASSKEY_LINK_COPIED)
            : copyFailed
              ? translate('screens/home', COPY_FAILED)
              : ''}
        </p>
      </PasskeyFlowFrame>
    );
  }

  if (platform === 'os-old') {
    const osHint = passkeyOsTooOld(os);
    return (
      <PasskeyFlowFrame variant="start" actions={closeButton(false)} back={backToDfx()}>
        <p role="status" className={FLOW_COPY}>
          {translate(
            'screens/home',
            osHint.key,
            osHint.version === undefined ? undefined : { version: osHint.version },
          )}
        </p>
      </PasskeyFlowFrame>
    );
  }

  if (platform === 'wrong-host' || platform === 'blocked') {
    // A browser without passkeys can still open the wallet of an e-mail address and a password, which needs none. Not in
    // a frame of another site, where the wallet never opens.
    const emailWithoutPasskey = emailOffered && (report?.reason === 'no-webauthn' || report?.reason === 'no-prf');
    return (
      <PasskeyFlowFrame
        variant="start"
        actions={
          emailWithoutPasskey ? (
            <PasskeyFlowButton
              tone="primary"
              label={translate('screens/home', PASSKEY_EMAIL_USE)}
              onClick={() => openEmail('email-login')}
            />
          ) : (
            closeButton(false)
          )
        }
        back={backToDfx()}
      >
        <p className={FLOW_COPY}>
          {translate('screens/home', platform === 'wrong-host' ? PASSKEY_WRONG_HOST : PASSKEY_PLATFORM_BLOCK)}
        </p>
      </PasskeyFlowFrame>
    );
  }

  // Another tab holds the wallet. "Use here" takes it over (the other tab locks itself) and starts the
  // ceremony that was asked for; the way back (of the header, or on a wallet page at the top left of the screen) leaves
  // it to the other tab. A second tab that would reopen the session a reload kept (walletReload) shows this view as
  // well: Use here then signs in with the passkey, so each tab holds a session of its own.
  if (view === 'elsewhere') {
    return (
      <PasskeyFlowFrame
        variant="start"
        back={signInBack()}
        actions={
          <>
            <PasskeyFlowButton
              tone="primary"
              label={translate('screens/home', 'Use here')}
              onClick={() => {
                takeOverWalletTab();
                retryError();
              }}
            />
            {closeButton(false)}
          </>
        }
      >
        <PasskeyFlowNotice body={translate('screens/home', WALLET_OPEN_ELSEWHERE)} />
      </PasskeyFlowFrame>
    );
  }

  if (view === 'choice') return choiceCard();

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
        // On /wallet/new the welcome step is the start: its way back is the login of an existing wallet. Only on a wallet
        // page, as signInBack(): on /login the arrow of the app header is the way back, one control at the top left.
        onBack={newEntry ? toExistingLogin : onWalletPage ? backFromWelcome : undefined}
        onEmail={emailOffered ? () => openEmail('email-create') : undefined}
        onExisting={newEntry ? toExistingLogin : undefined}
      />
    );
  }

  if (view === 'unknown') {
    return (
      <PasskeyFlowFrame
        variant="start"
        back={signInBack()}
        actions={
          <>
            <PasskeyFlowButton
              tone="primary"
              label={translate('screens/home', PASSKEY_RETRY)}
              onClick={() => startLogin()}
            />
            <PasskeyFlowButton
              tone="secondary"
              label={translate('screens/home', PASSKEY_CREATE)}
              onClick={() => openWelcome('unknown')}
            />
          </>
        }
      >
        <PasskeyFlowNotice
          title={translate('screens/home', PASSKEY_UNKNOWN_HEADING)}
          body={translate('screens/home', PASSKEY_UNKNOWN_BODY)}
        />
      </PasskeyFlowFrame>
    );
  }

  if (view === 'error') {
    // applyCeremonyError and the password step set the sentence together with this view (also the password rate
    // limit and the seed mismatch); a retry clears it only while the preparing card shows.
    const message = sheetError as string;
    return (
      <PasskeyFlowFrame
        variant="start"
        back={signInBack()}
        actions={
          <>
            <PasskeyFlowButton
              tone="primary"
              label={translate('screens/home', PASSKEY_RETRY)}
              onClick={() => retryError()}
            />
            {/* After a failed login the customer may have no wallet yet: the same way to a new wallet as on the entry
                screen (the welcome step; Back returns here), while the switch walletCreateOnError is on. After a
                failed registration Try again already creates the wallet again under the chosen name, so a second way
                to the same step is left out. */}
            {entry === 'register' || !FeatureFlags.walletCreateOnError ? null : (
              <PasskeyFlowButton
                tone="secondary"
                label={translate('screens/home', PASSKEY_CREATE)}
                onClick={() => openWelcome('error')}
              />
            )}
          </>
        }
      >
        <PasskeyFlowNotice tone="danger" body={translate('screens/home', message)} />
      </PasskeyFlowFrame>
    );
  }

  // /wallet was opened: the preparing view takes the place of the login card, which does not render meanwhile, and the
  // effect of this view starts the prompt (loginCardStart). Its guard against a running ceremony or restore is the order
  // of this render: `if (busy)` returns above, before this line is reached.
  if (loginStart) return preparing(true, loginCardStart);

  return loginCard();
}
