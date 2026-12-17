import { ApiError, Blockchain, Buy, Sell, Swap, useAuthContext, useSessionContext } from '@dfx.swiss/react';
import type { DataRouter as Router } from 'react-router-dom';
import { PropsWithChildren, createContext, useContext, useEffect, useMemo, useRef, useState, type JSX } from 'react';
import { useChange } from 'src/hooks/change.hook';
import { Service } from '../App';
import { useIframe } from '../hooks/iframe.hook';
import { usePendingInviteApi } from '../hooks/pending-invite.hook';
import { useStore } from '../hooks/store.hook';
import { removeAccountMutationParams } from '../util/account-mutation-params';
import { APP_PARAM_URL_NAMES, TRADE_RESET } from '../util/app-param-names';
import {
  InviteSwitches,
  inviteSwitchesKnown,
  isInvitationOn,
  isPendingInviteOn,
  setInviteSwitches,
} from '../util/invite-switches';
import {
  PendingInviteStatus,
  isInviteKey,
  readInviteKey,
  removeInviteKey,
  removeStoredInvite,
  removeStoredInviteParam,
  storeInviteKey,
} from '../util/pending-invite';
import { isKnownReturnTarget } from '../util/return-target';
import { storageGet, storageRemove } from '../util/safe-storage';
import { isSafeRedirectUri, relativeUrl, url } from '../util/utils';
import { useBalanceContext } from './balance.context';

const HAND_OFF_BUSY_MS = 3000;

// How long init waits for the switches of the invitation flow (GET auth/invite/config) before it goes on without them.
export const INVITE_SWITCHES_TIMEOUT_MS = 5000;

// An older version kept the address and signature of a launch in this tab's session store to sign in again with them
// (SEC-084); nothing reads it any more.
const LEGACY_LAUNCH_CREDENTIALS_KEY = 'dfx.srv.launchCredentials';
// The SDK keeps the session it sends as the Bearer token under this key.
const SESSION_TOKEN_KEY = 'dfx.authenticationToken';

// --- INTERFACES --- //
// CAUTION: params need to be added to index-widget.tsx
// Session-hygiene list: strip one-shot auth/session/PII/config values from the address bar after
// init so they do not linger. `personal-iban` is intentionally NOT listed — it is a public,
// non-secret customer intent selector and the durable source of truth for the current purchase
// (visible in the address bar for the whole lifetime of the selection).
const urlParamsToRemove = [
  TRADE_RESET.queryParam,
  'headless',
  'borderless',
  'hide-target-selection',
  'flags',
  'lang',
  'address',
  'signature',
  'pubkey',
  'mail',
  'account-type',
  'first-name',
  'last-name',
  'street',
  'house-number',
  'zip',
  'city',
  'country',
  'organization-name',
  'organization-street',
  'organization-house-number',
  'organization-zip',
  'organization-city',
  'organization-country',
  'phone',
  'invite',
  'wallet',
  'wallets',
  'refcode',
  'special-code',
  'recommendation-code',
  'session',
  'redirect',
  'type',
  'redirect-uri',
  'auto-start',
  'mode',
  'blockchain',
  'blockchains',
  'balances',
  'amount-in',
  'amount-out',
  'assets',
  'asset-in',
  'asset-out',
  'payment-method',
  'bank-account',
  'external-transaction-id',
  'trezor-connect-src',
];

export interface AppParams {
  headless?: string;
  borderless?: string;
  hideTargetSelection?: string;
  flags?: string;
  lang?: string;
  address?: string;
  signature?: string;
  pubkey?: string;
  mail?: string;
  accountType?: string;
  firstName?: string;
  lastName?: string;
  street?: string;
  houseNumber?: string;
  zip?: string;
  city?: string;
  country?: string;
  organizationName?: string;
  organizationStreet?: string;
  organizationHouseNumber?: string;
  organizationZip?: string;
  organizationCity?: string;
  organizationCountry?: string;
  phone?: string;
  /** Name of an invitation wallet: it takes the place of `wallet` at every DFX sign-in (see walletParam). */
  invite?: string;
  wallet?: string;
  wallets?: string;
  refcode?: string;
  specialCode?: string;
  recommendationCode?: string;
  session?: string;
  redirect?: string;
  type?: string;
  redirectUri?: string;
  autoStart?: string;
  mode?: string;
  blockchain?: string;
  blockchains?: string;
  balances?: string;
  amountIn?: string;
  amountOut?: string;
  assets?: string;
  assetIn?: string;
  assetOut?: string;
  paymentMethod?: string;
  bankAccount?: string;
  externalTransactionId?: string;
  /** Explicit personal IBAN selector. Public URL name: `personal-iban`. */
  personalIban?: string;
}

export enum CloseType {
  BUY = 'buy',
  SELL = 'sell',
  SWAP = 'swap',
  PAYMENT = 'payment',
  CANCEL = 'cancel',
}

export interface CloseMessageData {
  type: CloseType;
  isComplete?: boolean;
  buy?: Buy;
  sell?: Sell;
  swap?: Swap;
}

export interface CancelServicesParams extends CloseMessageData {
  type: CloseType.CANCEL;
}

export interface BuyServicesParams extends CloseMessageData {
  type: CloseType.BUY;
  isComplete: boolean;
  buy?: Buy;
}

export interface SellServicesParams extends CloseMessageData {
  type: CloseType.SELL;
  isComplete: boolean;
  sell: Sell;
}

export interface SwapServicesParams extends CloseMessageData {
  type: CloseType.SWAP;
  isComplete: boolean;
  swap: Swap;
}

export interface PaymentLinkServicesParams extends CloseMessageData {
  type: CloseType.PAYMENT;
}

export type CloseServicesParams =
  CancelServicesParams | BuyServicesParams | SellServicesParams | SwapServicesParams | PaymentLinkServicesParams;

// --- CONTEXT --- //
interface AppHandlingContextInterface {
  isInitialized: boolean;
  hasSession: boolean;
  isEmbedded: boolean;
  isDfxHosted: boolean;
  /** True when running as the embedded web component (not standalone browser). */
  isWidget: boolean;
  /**
   * Live widget `personal-iban` / `personalIban` attribute/property value (widget only).
   * Read by usePersonalIbanSelection (src/hooks/personal-iban.hook.ts); not part of params state.
   */
  widgetPersonalIban?: string;
  availableBlockchains?: Blockchain[];
  params: AppParams;
  setParams: (params: Partial<AppParams>) => void;
  closeServices: (params: CloseServicesParams, navigate: boolean) => boolean;
  /**
   * Hands a confirmed sell or swap to the integrator to pay: closes like
   * `closeServices`, but redirects at once and keeps the redirect URI, so
   * the page stays a hand-off page and can hand off again.
   */
  handOff: (params: SellServicesParams | SwapServicesParams) => boolean;
  redirectPath?: string;
  setRedirectPath: (path?: string) => void;
  canClose: boolean;
  /**
   * True for three seconds (HAND_OFF_BUSY_MS) after `handOff` closed by redirect,
   * close message or widget callback.
   */
  isHandingOff: boolean;
  service?: Service;
  /**
   * While the DFX API keeps pending invites (its switches, invite-switches.ts): the key of the invite it keeps until
   * the first sign-in, sent there as `inviteKey`. The device keeps only this key (`dfx.srv.inviteKey`), never the invite.
   */
  inviteKey?: string;
  /** With pending invites: the DFX API reports the invite of `inviteKey` as still to be redeemed. */
  invitePending: boolean;
  /** A sign-in that carried `inviteKey` succeeded: the device deletes the key. */
  inviteRedeemed: (key: string) => void;
  /**
   * The key a sign-in sends as `inviteKey`: waits for a registration of this visit's invite that still runs, so a
   * sign-in that starts before the DFX API answered carries the key too; after a failed one, the key kept before.
   * `replacesSession`: the sign-in replaces a session in one flow; it sends only the key of this page load's own
   * invitation (SEC-275).
   */
  inviteKeyForSignIn: (replacesSession?: boolean) => Promise<string | undefined>;
  /**
   * What a sign-in sends next to its credentials (`wallet`, with `invite` in its place, `refcode` and
   * `recommendationCode`), read when it is sent, so a sign-in that started before a logout sends no invite the logout
   * ended. `replacesSession`: the sign-in replaces a live session (the connect flow logs out and signs in at once, a mail
   * sign-in or the passkey wallet over another account's session); it sends only what this page load's own link or
   * widget brought, never what an earlier visit or another identity stored (SEC-275).
   */
  signInParams: (replacesSession?: boolean) => SignInParams;
  /**
   * The `mode` this page load brought itself: in its address, or as an attribute of the widget. A `mode` an earlier
   * visit stored is in `params.mode`, but not here. Kept in memory only, so a reload without the parameter has none.
   */
  entryMode?: string;
  /**
   * Ends the entry mode of this page load: a page that skipped itself for it (home.screen.tsx) skips at most once, so
   * a later visit of the page in this page load, such as the way back from its service, shows it.
   */
  endEntryMode: () => void;
}

export type SignInParams = Pick<AppParams, 'wallet' | 'invite' | 'refcode' | 'recommendationCode'>;

interface AppHandlingContextProps extends PropsWithChildren {
  isWidget: boolean;
  service?: Service;
  params?: AppParams;
  router: Router;
  closeCallback?: (data: CloseMessageData) => void;
}

const AppHandlingContext = createContext<AppHandlingContextInterface>(undefined as any);

export function useAppHandlingContext(): AppHandlingContextInterface {
  return useContext(AppHandlingContext);
}

// personalIban is never copied into params state: its source remains the `personal-iban` URL
// parameter (standalone) or live widget property (embedded). See src/hooks/personal-iban.hook.ts
// for source derivation. Customer ownership is checked when a quote applies the selector.
export function removeNonStorageParams(params: AppParams): AppParams {
  // mail, KYC data and special code apply to the visit that brought them, never to a later one (SEC-075)
  const copy = removeAccountMutationParams(params);

  delete copy.address;
  delete copy.signature;
  delete copy.pubkey;
  delete copy.session;
  delete copy.autoStart;

  return copy;
}

// What a sign-in sends next to its credentials (SEC-275).
function signInParamsOf(params: AppParams): SignInParams {
  return {
    wallet: params.wallet,
    invite: params.invite,
    refcode: params.refcode,
    recommendationCode: params.recommendationCode,
  };
}

// The parameters without the values an earlier visit stored that this visit has not changed since (SEC-075).
function withoutRestoredParams(params: AppParams, restored: AppParams): AppParams {
  return Object.fromEntries(
    Object.entries(params).filter(([key, value]) => restored[key as keyof AppParams] !== value),
  ) as AppParams;
}

// The unsigned payout IBAN of the `bank-account` link parameter is valid for the visit that brought it, never for a
// later one, so it is never stored (SEC-077). Only the storage paths drop it: a widget's `bank-account` attribute is
// host configuration and stays after a forced logout (clearCustomerSessionState).
function removeBankAccount(params: AppParams): AppParams {
  const copy = { ...params };

  delete copy.bankAccount;

  return copy;
}

// While the DFX API keeps the invite (pendingInvite), the device neither stores nor restores `invite`: the invite
// of this visit's link lives in memory only, and the key of the pending invite is all the device keeps.
function withoutDeviceInvite(params: AppParams): AppParams {
  if (!isPendingInviteOn() || !('invite' in params)) return params;

  return withoutInvite(params);
}

function withoutInvite(params: AppParams): AppParams {
  const copy = { ...params };

  delete copy.invite;

  return copy;
}

// The redirect URI is kept for one browser session only (store.hook.ts), never in the stored parameters;
// on a reload in the same session, loadQueryParams takes it from the session store.
function removeRedirectUri(params: AppParams): AppParams {
  const copy = { ...params };

  delete copy.redirectUri;

  return copy;
}

export function AppHandlingContextProvider(props: AppHandlingContextProps): JSX.Element {
  const { redirectUri: storeRedirectUri, queryParams: storeQueryParams } = useStore();
  const { isUsedByIframe, sendMessage } = useIframe();
  const { readBalances } = useBalanceContext();
  const { isInitialized: isSessionInitialized, isLoggedIn, availableBlockchains } = useSessionContext();
  const {
    isInitialized: isAuthInitialized,
    isLoggedIn: isAuthLoggedIn,
    session,
    getAuthToken,
    setAuthToken,
  } = useAuthContext();
  const { createPendingInvite, getPendingInviteStatus, getInviteSwitches } = usePendingInviteApi();
  // The DFX API has answered with the switches of the invitation flow, or its request failed (both then count as off,
  // invite-switches.ts): the cleanup of what the device keeps of an invitation waits for it, and so does init on a start
  // with an invitation (waitsForInviteSwitches).
  const [inviteSwitchesSettled, setInviteSwitchesSettled] = useState(false);
  const sessionAccount = useRef<{ account?: number } | undefined>(undefined);
  const restoredParams = useRef<AppParams | undefined>(undefined);
  // the invite of this visit's link that went to the DFX API, so a second start of init does not send it again
  const registeredInvite = useRef<string | undefined>(undefined);
  // The key of the pending invite: a standalone page reads it from the device, a widget keeps the one of its own
  // mount in memory only (it never touches the host page's storage, SEC-076).
  const [pendingInvite, setPendingInvite] = useState<{ key?: string; pending: boolean }>(() => ({
    key: isPendingInviteOn() && !props.params ? readInviteKey() : undefined,
    pending: false,
  }));
  // the current key at once, for a sign-in that runs before the next render, and the running registration of the invite
  const inviteKeyRef = useRef(pendingInvite.key);
  const registration = useRef<Promise<void> | undefined>(undefined);
  // the DFX session the invitation was kept for (SEC-275), and how often an invitation ended, so that a registration
  // still running when its invitation ends keeps no key
  const inviteSession = useRef<{ identity?: string } | undefined>(undefined);
  const invitationsEnded = useRef(0);
  // what an earlier visit left on the device: the key of its pending invite (SEC-275), read at the start whatever the
  // switches of the DFX API say, which may not have answered yet: a change of the session ends it either way
  const earlierInviteKey = useRef(props.params ? undefined : readInviteKey());

  const [isInitialized, setIsInitialized] = useState(false);
  const [hasSession, setHasSession] = useState(false);
  const [redirectUri, setRedirectUri] = useState<string>();
  const [isHandingOff, setIsHandingOff] = useState(false);
  const handOffTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [params, setParams] = useState<AppParams>({});
  const [redirectPath, setRedirectPath] = useState<string | undefined>(() => {
    try {
      const stored = sessionStorage.getItem('dfx.kyc.redirect');
      return stored?.startsWith('/kyc?') ? stored : undefined;
    } catch {
      return undefined;
    }
  });
  // the address bar of the standalone app; a widget's address bar is the host page's and is not read
  const [launchSearch] = useState(() => (window as Window).location.search);
  // Init waits for the switches of the DFX API only on a start with an invitation (startsWithInvitation); every other
  // start initialises at once, as it did before the app followed those switches, and takes them when they arrive.
  const [waitsForInviteSwitches] = useState(() => startsWithInvitation(launchSearch));
  // While init waits, the parameters are those of the address the page load opened (taken at the first render, after
  // the URL login of index.tsx took its own): a screen that mounts meanwhile may already clear parameters it has taken
  // (the KYC screen its `address`, the support issue every parameter of its link), which init must still read as this
  // page load's own. Read once: a later init reads the address bar as it is then, so nothing a first init or a logout
  // consumed comes back. A start that does not wait reads the address bar as it is, as before.
  const launchSearchRead = useRef(!waitsForInviteSwitches);
  const query = new URLSearchParams(launchSearchRead.current ? (window as Window).location.search : launchSearch);
  // the same test as loadQueryParams: only parameters it would store count as the address's own; taken again with the
  // switches of the DFX API once they are settled, before init removes the parameters from the address
  const urlStoreParams = useRef(storableUrlParams());
  const urlHasStorableParams = useRef(paramsIsNotEmpty(urlStoreParams.current));
  // what an earlier visit left in the store, read before this page load stores anything (SEC-275); a widget does not
  // read the host page's store (SEC-076)
  const [earlierStoredParams] = useState(() => (props.params ? undefined : storeQueryParams.get()));
  // SEC-275: what this page load's own address or widget attributes brought for a sign-in: the wallet, ref code and
  // recommendation code, the invitation as long as no sign-in carried it and no other identity took over, and the key
  // the DFX API returned for it. A sign-in that replaces a session sends only these: what an earlier visit or another
  // identity stored never reaches the next account. Taken again with the switches of the DFX API once they are settled
  // (applyInviteSwitches): while they are unknown, the address brings no invitation.
  const linkSignInParams = useRef(signInParamsOf(withoutSwitchedOffParams(extractUrlParams(props.params))));
  // the session this page load's own address or widget brought (`session`), and whether the SDK has opened it
  const [launchSession] = useState(() => extractUrlParams(props.params).session);
  const launchSessionOpened = useRef(false);
  const linkInvite = useRef(linkSignInParams.current.invite);
  // a change of the session ended this page load's own invitation: settled switches do not bring it back
  const linkInviteEnded = useRef(false);
  // an invitation ended before the first init (a logout while init waits for the switches): init loads no invite of
  // the link, as if it had run first and the logout had cleared it; linkInvite stays for a sign-in that replaces the
  // session (signInParams)
  const linkInviteEndedBeforeInit = useRef(false);
  const linkInviteKey = useRef<string | undefined>(undefined);
  // what a sign-in sends, read when it is sent: a sign-in that started before a logout sends no invite it ended
  const paramsRef = useRef(params);
  paramsRef.current = params;
  const inviteRef = useRef(params.invite);
  inviteRef.current = params.invite;

  // read before init removes the parameters from the address bar; ends once a page skipped itself for it
  const [entryMode, setEntryMode] = useState(() => extractUrlParams(props.params).mode);

  function endEntryMode(): void {
    setEntryMode(undefined);
  }

  useChange((newVal, oldVal) => {
    if (!newVal && oldVal) {
      clearCustomerSessionState();
    }
  }, isLoggedIn);

  // Parameters stored by an earlier visit belong to the account that was signed in then. Every change of the
  // account after the start - a login, also over an expired session that never counted as logged in, a switch to
  // another account or a logout - drops them from the store and the values this page restored from them, so they
  // never reach another account (SEC-075). Parameters this page load brought in its own address are this visit's,
  // whoever signs in during it.
  useEffect(() => {
    if (!isAuthInitialized) return;

    const account = session?.account;
    const accountChanged = sessionAccount.current && sessionAccount.current.account !== account;
    if (accountChanged && !urlHasStorableParams.current) {
      // A widget leaves the host page's storage alone. The invitation ends with the change as well (below), whatever
      // the switches of the DFX API say.
      if (!props.params) storeQueryParams.remove();
      const restored = restoredParams.current;
      restoredParams.current = undefined;
      if (restored) setParams((p) => withoutRestoredParams(p, restored));
    }
    sessionAccount.current = { account };
  }, [isAuthInitialized, session?.account]);

  // SEC-275: an invitation belongs to the browser before the sign-in that carries it, never to an account. Every change
  // of the DFX session after the start - the sign-in that carried it (it is used once), a switch to another account or
  // address, a logout - ends it, also one this page load's address brought. Only a sign-in that replaces a live session
  // (the connect flow's logout and sign-in) still sends what this page load's own link brought (signInParams); what an
  // earlier visit or another identity stored never reaches another account.
  // The session this page load's own address or widget brought (`session`) carried no invitation: when it opens, what
  // that address or widget brought stays for the sign-in that carries it (the passkey wallet signs in for it over that
  // session), and only what an earlier visit left ends (keepLaunchInvitation).
  // A session that has already expired at the start is no session the invitation was kept for: the SDK keeps it set
  // with isLoggedIn false and ends it with no change the app sees. What an earlier visit stored for a sign-in ends at
  // once, and what this page load's own address brought waits for the first sign-in that opens a session.
  // These ends do not wait for the switches of the DFX API (invite-switches.ts): a change of the session is no unknown
  // answer, and what ends belonged to the earlier identity.
  useEffect(() => {
    if (!isAuthInitialized) return;

    if (!inviteSession.current && session && !isAuthLoggedIn) {
      endEarlierInvitation();
      inviteSession.current = { identity: undefined };
      return;
    }

    const identity = session && JSON.stringify([session.account, session.address]);
    // a session that ends without another one is a logout (see clearCustomerSessionState)
    if (inviteSession.current && inviteSession.current.identity !== identity) {
      if (identity !== undefined && opensLaunchSession()) keepLaunchInvitation();
      else endInvitation(identity !== undefined);
    }
    inviteSession.current = { identity };
  }, [isAuthInitialized, session?.account, session?.address]);

  // runs once on mount, when redirectUri is still unset, and before init reads the stored parameters; a widget does not
  // take the redirect URI an earlier widget left in the host page's session store (see loadQueryParams). A start that
  // waits for the switches of the DFX API cleans the stored values once they are settled (applyInviteSwitches).
  useEffect(() => {
    storageRemove('sessionStorage', LEGACY_LAUNCH_CREDENTIALS_KEY);
    if (!waitsForInviteSwitches) removeLegacyStoredValues();
    if (!props.params) {
      const storedRedirectUri = storeRedirectUri.get();
      if (storedRedirectUri && isKnownReturnTarget(storedRedirectUri)) setRedirectUri(storedRedirectUri);
      else storeRedirectUri.remove();
    }
  }, []);

  // The switches of the invitation flow come from the DFX API, once per page load. Once they are settled - answered,
  // or the request failed - what the device keeps of an invitation is cleaned with them and the stored invite key is
  // checked; on a start with an invitation this happens before init reads the stored parameters.
  // A request that throws at once fails like one that is refused; one that has not answered after
  // INVITE_SWITCHES_TIMEOUT_MS leaves the switches unknown for this page load, and a later answer is ignored.
  useEffect(() => {
    let settled = false;
    // settle runs only after this effect, once the timer below exists
    const settle = (switches?: InviteSwitches) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (switches) setInviteSwitches(switches);
      applyInviteSwitches();
      setInviteSwitchesSettled(true);
    };
    const timer = setTimeout(() => settle(), INVITE_SWITCHES_TIMEOUT_MS);
    Promise.resolve()
      .then(() => (inviteSwitchesKnown() ? undefined : getInviteSwitches()))
      .then(settle, () => settle());
    return () => {
      settled = true;
      clearTimeout(timer);
    };
  }, []);

  // a start without an invitation does not wait for the switches: they change nothing init reads (startsWithInvitation)
  const initReady = isSessionInitialized && (inviteSwitchesSettled || !waitsForInviteSwitches);
  useEffect(() => {
    initReady && init();
  }, [initReady]);

  useEffect(() => {
    return () => clearTimeout(handOffTimer.current);
  }, []);

  // parameters
  function getParameter(query: URLSearchParams, key: string): string | undefined {
    return query.get(key) ?? undefined;
  }

  // Older versions kept the redirect URI in localStorage, which outlived the browser session, and stored the mail,
  // KYC data and special code of a link for every later visit (SEC-075). Neither is read again.
  function removeLegacyStoredValues() {
    storeRedirectUri.removeLegacy();

    // a widget or library instance neither reads nor rewrites the host page's stored parameters (SEC-076)
    if (props.params) return;

    removeKeptInvitation();

    const storedParams = storeQueryParams.get();
    if (!storedParams) return;

    const cleanParams = removeAccountMutationParams(removeRedirectUri(storedParams));
    if (Object.keys(cleanParams).length !== Object.keys(storedParams).length) storeQueryParams.set(cleanParams);

    // init restores them when the address brings no parameters of its own
    if (!urlHasStorableParams.current) restoredParams.current = cleanParams;
  }

  // while the DFX API keeps the invite, what earlier versions kept of an invitation on the device is removed
  // while it does not, a key a former start stored has no function any more and is removed
  // while its switches are unknown, nothing of an invitation is removed; a widget leaves the host page's storage alone
  function removeKeptInvitation() {
    if (props.params) return;
    if (isPendingInviteOn()) removeStoredInvite();
    else if (inviteSwitchesKnown()) removeInviteKey();
  }

  // Whether this page load starts with an invitation, read once at the first render: an `invite` in the address it
  // opened (a widget: in its attributes), or what an earlier visit kept of one on the device - the key of its pending
  // invite (dfx.srv.inviteKey) or an `invite` in the stored parameters (dfx.srv.queryParams). Only these depend on the
  // switches of the DFX API (withoutSwitchedOffParams, withoutDeviceInvite, removeUrlParams, the invite key); without
  // them init reads the same with or without the switches. Even an empty `invite` counts: the switches decide whether
  // the address keeps it (removeUrlParams).
  function startsWithInvitation(search: string): boolean {
    if (props.params) return extractWidgetParams(props.params).invite !== undefined;
    return (
      new URLSearchParams(search).has(APP_PARAM_URL_NAMES.invite) ||
      readInviteKey() !== undefined ||
      storeQueryParams.get()?.invite !== undefined
    );
  }

  function storableUrlParams(): AppParams {
    return removeBankAccount(
      removeNonStorageParams(withoutDeviceInvite(withoutSwitchedOffParams(extractUrlParams(props.params)))),
    );
  }

  // The switches of the DFX API are settled: on a start with an invitation, what this page load's address brought is
  // taken again with them and the stored values are cleaned with them before init; a start without one cleaned them on
  // mount, and its address brought nothing the switches change, so only what the device keeps of an invitation is
  // cleaned with them now. A key of a pending invite counts once the API reports it as pending.
  function applyInviteSwitches() {
    if (waitsForInviteSwitches) {
      urlStoreParams.current = storableUrlParams();
      urlHasStorableParams.current = paramsIsNotEmpty(urlStoreParams.current);
      linkSignInParams.current = signInParamsOf(withoutSwitchedOffParams(extractUrlParams(props.params)));
      if (!linkInviteEnded.current) linkInvite.current = linkSignInParams.current.invite;
      removeLegacyStoredValues();
    } else removeKeptInvitation();

    const key = isPendingInviteOn() && !props.params ? readInviteKey() : undefined;
    inviteKeyRef.current = key;
    setPendingInvite({ key, pending: false });
    if (key) checkStoredInviteKey(key);
  }

  // While the switches of the DFX API are unknown (no answer yet, or a failed request), the app reads no invite, but a
  // rewrite of the stored parameters keeps an invite an earlier visit stored: an unknown answer deletes nothing.
  function keepStoredInvite(next: AppParams, stored: AppParams | undefined): AppParams {
    if (inviteSwitchesKnown() || next.invite !== undefined || stored?.invite === undefined) return next;
    return { ...next, invite: stored.invite };
  }

  function clearCustomerSessionState() {
    // A logout ends the invitation (SEC-275), also one whose session never changed in the SDK (an expired one), and
    // also while the switches of the DFX API are unknown.
    endInvitation(false);
    storeQueryParams.remove();
    storeRedirectUri.remove();
    // The widget's attributes are the host page's configuration, not customer session state: keep
    // them (minus the one-shot credentials and the invitation, which ended) so a forced logout returns to the
    // configured flow.
    const widgetParams = props.params && withoutInvite(removeNonStorageParams(extractWidgetParams(props.params)));
    setParams({ ...widgetParams });
    setRedirectUri(undefined);
  }

  // SEC-275: the invitation ends - the stored `invite`, the key of the pending invite and the invite of this visit in
  // memory. A widget leaves the host page's storage alone (SEC-076): its key and invite live in memory only. A logout
  // (`final` false) keeps only this page load's own invitation for a sign-in that replaces the session in one flow
  // (`signInParams`): the connect flow logs out and signs in the next account at once. A sign-in or a switch to
  // another identity ends that as well.
  function endInvitation(final: boolean) {
    invitationsEnded.current++;
    // only a start that waits for the switches reads its link after this (launchSearchRead, waitsForInviteSwitches)
    if (!launchSearchRead.current) linkInviteEndedBeforeInit.current = true;
    if (final) {
      linkInviteEnded.current = true;
      linkInvite.current = undefined;
      linkInviteKey.current = undefined;
    }
    if (!props.params) {
      removeStoredInviteParam();
      removeInviteKey();
    }
    inviteRef.current = undefined;
    inviteKeyRef.current = undefined;
    setPendingInvite({ pending: false });
    setParams((p) => ('invite' in p ? withoutInvite(p) : p));
  }

  // The session the SDK holds now is the one this page load's own address or widget brought (`session`), seen for the
  // first time: a later return to the same token is a change like any other.
  function opensLaunchSession(): boolean {
    if (launchSession === undefined || launchSessionOpened.current || getAuthToken() !== launchSession) return false;
    launchSessionOpened.current = true;
    return true;
  }

  // SEC-275: the session of a launch link carried no invitation, so the invitation that link or widget brought itself
  // stays with its key for the sign-in that carries it (the passkey wallet over that session sends it, signInParams and
  // inviteKeyForSignIn); a key an earlier visit left ends. Without an invitation of its own, the change ends every
  // invitation, as every other change of the session does. A launch with `address` and `signature` signs in with the
  // invitation, so its session ends it (endInvitation).
  function keepLaunchInvitation() {
    if (linkSignInParams.current.invite === undefined) {
      endInvitation(true);
      return;
    }
    const earlierKey = earlierInviteKey.current;
    if (earlierKey && earlierKey !== linkInviteKey.current) forgetInviteKey(earlierKey);
  }

  // SEC-275: the first session seen had already expired, so it is not the one the invitation was kept for. What an
  // earlier visit stored ends: the key of its pending invite and its stored `invite`, and, with the dead token removed
  // through the SDK, its other stored parameters - `wallet`, `refcode` and `recommendationCode` among them, which a
  // sign-in sends - also where this page load's address keeps the account change (above) from dropping them, as a
  // trade reset that merges the stored parameters does. What this page load's address brought stays for the next
  // sign-in, and a reload of this visit then sees no session and keeps what this visit stored. A widget brings only its
  // own mount's parameters and leaves the host page's storage and session alone (SEC-076).
  function endEarlierInvitation() {
    if (props.params) return;

    if (earlierInviteKey.current) forgetInviteKey(earlierInviteKey.current);
    // only the token this page read: a session another tab signed in meanwhile stays
    const token = getAuthToken();
    if (token && storageGet('localStorage', SESSION_TOKEN_KEY) === token) {
      setAuthToken(undefined);
      endEarlierStoredParams();
    }
    if (linkSignInParams.current.invite !== undefined) return;

    removeStoredInviteParam();
    inviteRef.current = undefined;
    setParams((p) => ('invite' in p ? withoutInvite(p) : p));
  }

  // The parameters an earlier visit stored under the expired session, minus those this page load's address brought
  // with the same value, leave the store and the current parameters, whether init has loaded them already or not.
  function endEarlierStoredParams() {
    if (!earlierStoredParams) return;

    const earlier = Object.fromEntries(
      Object.entries(earlierStoredParams).filter(
        ([key, value]) => urlStoreParams.current[key as keyof AppParams] !== value,
      ),
    ) as AppParams;
    const rest = withoutRestoredParams({ ...storeQueryParams.get() }, earlier);
    if (Object.keys(rest).length) storeQueryParams.set(rest);
    else storeQueryParams.remove();
    setParams((p) => withoutRestoredParams(p, earlier));
  }

  function setParameters(params: Partial<AppParams>) {
    setParams((p) => {
      const updatedParams = { ...p, ...params };
      // a widget keeps its parameters in memory only (see loadQueryParams)
      if (!props.params)
        storeQueryParams.set(
          keepStoredInvite(
            withoutDeviceInvite(removeRedirectUri(removeBankAccount(removeNonStorageParams(updatedParams)))),
            storeQueryParams.get(),
          ),
        );
      return updatedParams;
    });
  }

  function paramsIsNotEmpty(paramSet: AppParams): boolean {
    return Object.values(paramSet).some((value) => value !== undefined);
  }

  function paramsHasSession(params?: AppParams): boolean {
    return Boolean(params?.session || (params?.address && params.signature));
  }

  function loadQueryParams(): AppParams {
    const openedParams = withoutSwitchedOffParams(extractUrlParams(props.params));
    // SEC-275: an invitation that a change of the identity or a logout ended while init waited is not read again from
    // the link
    const linkParams =
      linkInviteEnded.current || linkInviteEndedBeforeInit.current ? withoutInvite(openedParams) : openedParams;
    // while the DFX API keeps the invite, this visit's invite is kept in memory only and never stored
    const linkInvite = isPendingInviteOn() ? linkParams.invite : undefined;
    let queryParams = withoutDeviceInvite(linkParams);
    const urlStoreParams = removeBankAccount(removeNonStorageParams(queryParams));

    // A widget or library instance neither stores nor restores parameters: the stored ones belong to the host page's
    // origin and may come from an earlier mount, an earlier customer or the host URL of an older version (redirect,
    // type, prefill data), so only the embedder's attributes of this mount apply.
    if (!props.params) {
      const stored = storeQueryParams.get();
      const storedParams = stored && withoutDeviceInvite(withoutSwitchedOffParams(stored));
      const resetsTrade =
        query.get(TRADE_RESET.queryParam) === TRADE_RESET.queryValue &&
        TRADE_RESET.paths.some((path) => path === props.router.state.location.pathname);
      if (resetsTrade) {
        const suppliedParams = Object.fromEntries(
          Object.entries(queryParams).filter(([, value]) => value !== undefined),
        ) as AppParams;
        queryParams = {
          ...removeRedirectUri(storedParams ?? {}),
          ...suppliedParams,
          ...TRADE_RESET.appParams,
        };
        storeQueryParams.set(
          keepStoredInvite(removeRedirectUri(removeBankAccount(removeNonStorageParams(queryParams))), stored),
        );
      } else if (paramsIsNotEmpty(urlStoreParams)) {
        // An invitation outlives later links: one that brings other parameters but no invite keeps the stored one.
        if (urlStoreParams.invite === undefined && storedParams?.invite !== undefined) {
          queryParams.invite = urlStoreParams.invite = storedParams.invite;
        }
        storeQueryParams.set(keepStoredInvite(removeRedirectUri(urlStoreParams), stored));
      } else {
        Object.assign(queryParams, removeRedirectUri(storedParams ?? {}));
      }
    }

    // standalone only: a redirect URI of the URL that is not a known return target counts as none, and after a reload
    // in the same session the redirect URI comes from the session store; a widget takes it from its attributes alone,
    // not from a value an earlier widget left in the host page's session
    if (!props.params) {
      queryParams.redirectUri = [queryParams.redirectUri, storeRedirectUri.get()].find(
        (uri) => uri && isKnownReturnTarget(uri),
      );
    }

    if (linkInvite !== undefined) queryParams.invite = linkInvite;

    setParams(queryParams);
    return queryParams;
  }

  // The invite of this visit's link goes to the DFX API at once, which keeps it until the first sign-in and returns its
  // key; the device keeps only that key. A newer link replaces the key of an older one. A failed request keeps nothing.
  // A sign-in started while the request runs waits for it (inviteKeyForSignIn), so it carries the key.
  function registerInvite(invite: string) {
    if (registeredInvite.current === invite) return;
    registeredInvite.current = invite;
    const ended = invitationsEnded.current;

    registration.current = createPendingInvite(invite)
      .then(({ key }) => {
        if (!isInviteKey(key)) return;
        // this page load's own invitation keeps its key for a sign-in that replaces the session, also after a logout
        if (linkInvite.current === invite) linkInviteKey.current = key;
        // an invitation that ended while the DFX API answered keeps no key (SEC-275)
        if (invitationsEnded.current !== ended) return;
        if (!props.params) storeInviteKey(key);
        inviteKeyRef.current = key;
        setPendingInvite({ key, pending: true });
      })
      .catch(() => undefined);
  }

  // The key a sign-in sends: it waits for a registration of this visit's invite that is still running; a failed one
  // lets the sign-in go on with the key kept before, if any. A sign-in that replaces a session sends only the key of
  // this page load's own invitation (SEC-275).
  async function inviteKeyForSignIn(replacesSession?: boolean): Promise<string | undefined> {
    await registration.current;
    return replacesSession ? linkInviteKey.current : inviteKeyRef.current;
  }

  // What a sign-in sends, read when it is sent. A sign-in that replaces a live session sends only what this page load's
  // own link or widget brought, never what an earlier visit or another identity stored (SEC-275).
  function signInParams(replacesSession?: boolean): SignInParams {
    return replacesSession
      ? { ...linkSignInParams.current, invite: linkInvite.current }
      : { ...signInParamsOf(paramsRef.current), invite: inviteRef.current };
  }

  // A key kept from an earlier visit counts only while the DFX API reports its invite as pending; a redeemed, expired
  // or unknown one (404, also while the API has pending invites switched off) is deleted.
  function checkStoredInviteKey(key: string) {
    getPendingInviteStatus(key)
      .then((status) => (status === PendingInviteStatus.PENDING ? confirmInviteKey(key) : forgetInviteKey(key)))
      .catch((e: ApiError) => {
        if (e?.statusCode === 404) forgetInviteKey(key);
      });
  }

  function confirmInviteKey(key: string) {
    setPendingInvite((current) => (current.key === key ? { key, pending: true } : current));
  }

  function forgetInviteKey(key: string) {
    if (!props.params && readInviteKey() === key) removeInviteKey();
    if (inviteKeyRef.current === key) inviteKeyRef.current = undefined;
    setPendingInvite((current) => (current.key === key ? { pending: false } : current));
  }

  // The first sign-in that carried the key has redeemed the invite on the DFX API: the device deletes the key.
  function inviteRedeemed(key: string) {
    forgetInviteKey(key);
  }

  async function init() {
    const params = loadQueryParams();

    if (isPendingInviteOn() && params.invite) registerInvite(params.invite);

    // standalone, loadQueryParams kept only a known return target; a widget's comes from the embedding page
    if (params.redirectUri && isSafeRedirectUri(params.redirectUri)) {
      setRedirectUri(params.redirectUri);
      storeRedirectUri.set(params.redirectUri);
    }

    const hasSession = paramsHasSession(params);
    setHasSession(hasSession);
    if (params.balances || hasSession) {
      readBalances(params.balances);
    }

    setIsInitialized(true);

    launchSearchRead.current = true;
    // the address bar as it is now: a parameter a screen cleared since the start stays cleared
    removeUrlParams(new URLSearchParams((window as Window).location.search));
  }

  // While the DFX API has invitation links switched off, or its switches are unknown, the app reads no `invite`: not
  // from the URL, the widget or the params an earlier visit stored. An empty `invite` is no invitation: it neither
  // replaces a stored one nor hides `wallet`. Nor is a stored value that is no text, as a damaged store can hold.
  function withoutSwitchedOffParams(params: AppParams): AppParams {
    const invite: unknown = params.invite;
    if (isInvitationOn() && (invite === undefined || (typeof invite === 'string' && invite.trim()))) return params;
    const copy = { ...params };
    delete copy.invite;
    return copy;
  }

  // A widget or library instance takes its parameters only from what the embedder configures: the host page's
  // own URL query belongs to whoever wrote the link to that page, so it never sets the session, redirect or type.
  function extractUrlParams(params?: AppParams): AppParams {
    return params
      ? extractWidgetParams(params)
      : {
          ...(Object.fromEntries(
            Object.entries(APP_PARAM_URL_NAMES).map(([key, name]) => [key, getParameter(query, name)]),
          ) as AppParams),
          blockchain: Object.values(Blockchain).find(
            (b) => b.toLowerCase() === getParameter(query, APP_PARAM_URL_NAMES.blockchain)?.toLowerCase(),
          ),
          // hiding the receiving address is a setting of an embedding partner (iframe), never of a link opened
          // as a page of its own (SEC-074)
          hideTargetSelection: isUsedByIframe
            ? getParameter(query, APP_PARAM_URL_NAMES.hideTargetSelection)
            : undefined,
        };
  }

  function extractWidgetParams(params: AppParams): AppParams {
    return (
      Object.entries(params)
        // personalIban stays live and is read by usePersonalIbanSelection (src/hooks/personal-iban.hook.ts).
        .filter(([key, val]) => typeof val === 'string' && key !== 'personalIban')
        .reduce(
          (prev, [key, val]) => {
            prev[key] = val;
            return prev;
          },
          {} as { [key: string]: string },
        )
    );
  }

  // standalone only: a widget read nothing from the host page's address bar, so it leaves that address alone
  function removeUrlParams(query: URLSearchParams) {
    if (props.params) return;
    // while invitation links are off (or unknown), the app leaves an invite in the address bar as it did before the
    // switch existed
    const params = urlParamsToRemove.filter((param) => param !== 'invite' || isInvitationOn());
    if (params.map((param) => query.has(param)).every((b) => !b)) return;
    params.forEach((param) => query.delete(param));

    const path = props.router.state.location.pathname;
    props.router.navigate(relativeUrl({ path, params: query }), { replace: true });

    const { location, history } = window;
    // keeps the router's state (its key and position): without it the way back of the page could not tell that this
    // is the first page of the tab (CONTRIBUTING.md, "Navigation: the way back")
    history.replaceState(history.state, '', url({ base: location.origin, path: location.pathname, params: query }));
  }

  // closing
  function closeServices(params: CloseServicesParams, navigate: boolean): boolean {
    let closed = false;

    if (props.isWidget) {
      if (props.closeCallback) {
        props.closeCallback(createCloseMessageData(params));
        closed = true;
      }
    } else {
      if (isUsedByIframe) {
        sendMessage(createCloseMessageData(params));
        closed = true;
      }

      if (redirectUri) {
        storeRedirectUri.remove();
        setRedirectUri(undefined);

        const uri = getRedirectUri(redirectUri, params);
        setTimeout(() => ((window as Window).location = uri), 2000);
        closed = true;
      }
    }

    if (navigate) {
      props.router.navigate('/account');
      closed = true;
    }

    return closed;
  }

  function handOff(params: SellServicesParams | SwapServicesParams): boolean {
    let closed = false;

    if (props.isWidget) {
      if (props.closeCallback) {
        props.closeCallback(createCloseMessageData(params));
        closed = true;
      }
    } else {
      if (isUsedByIframe) {
        sendMessage(createCloseMessageData(params));
        closed = true;
      }

      if (redirectUri) {
        // keep the URI for this page and session, so the user can hand off again, also after a reload
        (window as Window).location = getRedirectUri(redirectUri, params);
        closed = true;
      }
    }

    if (closed) {
      setIsHandingOff(true);
      clearTimeout(handOffTimer.current);
      handOffTimer.current = setTimeout(() => setIsHandingOff(false), HAND_OFF_BUSY_MS);
    }

    return closed;
  }

  function getRedirectUri(baseUri: string, params: CloseServicesParams): string {
    let uri = new URL(baseUri);

    switch (params.type) {
      case CloseType.BUY:
        uri = adaptUri(uri, params.type);
        break;

      case CloseType.SELL:
        uri = adaptUri(uri, params.type, {
          routeId: params.sell.routeId.toString(),
          amount: params.sell.amount.toString(),
          asset: params.sell.asset.name,
          blockchain: params.sell.asset.blockchain,
          isComplete: params.isComplete.toString(),
          ...(params.sell.uid ? { orderUid: params.sell.uid } : {}),
        });
        break;

      case CloseType.SWAP:
        uri = adaptUri(uri, params.type, {
          routeId: params.swap.routeId.toString(),
          amount: params.swap.amount.toString(),
          asset: params.swap.sourceAsset.name,
          blockchain: params.swap.sourceAsset.blockchain,
          isComplete: params.isComplete.toString(),
          ...(params.swap.uid ? { orderUid: params.swap.uid } : {}),
        });
        break;

      default:
        break;
    }

    return uri.toString();
  }

  function adaptUri(uri: URL, path: string, params?: object): URL {
    params && Object.entries(params).forEach(([key, val]) => uri.searchParams.set(key, val));

    if (uri.origin === 'null') {
      // custom solution for deep link URIs
      const pathname = uri.pathname ? uri.pathname : '//';
      const newUrl = adaptPath(uri.protocol + pathname, path);
      return new URL(url({ base: newUrl, params: uri.searchParams }));
    } else {
      uri.pathname = adaptPath(uri.pathname, path);

      return uri;
    }
  }

  function adaptPath(path: string, newElement: string): string {
    return path + (path.endsWith('/') ? newElement : `/${newElement}`);
  }

  function createCloseMessageData(params: CloseServicesParams): CloseMessageData {
    switch (params.type) {
      case CloseType.BUY:
      case CloseType.SELL:
      case CloseType.SWAP:
      case CloseType.PAYMENT:
        return params;

      default:
        return { type: CloseType.CANCEL };
    }
  }

  const widgetPersonalIban = props.isWidget ? props.params?.personalIban : undefined;

  const context = useMemo(
    () => ({
      isEmbedded: props.isWidget || isUsedByIframe,
      isWidget: props.isWidget,
      widgetPersonalIban,
      hasSession,
      isDfxHosted: window.location.hostname?.split('.').slice(-2).join('.') === 'dfx.swiss',
      closeServices,
      handOff,
      isInitialized,
      params,
      setParams: setParameters,
      availableBlockchains: availableBlockchains?.filter(
        (b) =>
          !params.blockchains ||
          params.blockchains
            .split(',')
            .map((b1) => b1.toLowerCase())
            .includes(b.toLowerCase()),
      ),
      redirectPath,
      setRedirectPath,
      canClose: redirectUri != null,
      isHandingOff,
      service: props.service,
      inviteKey: pendingInvite.key,
      invitePending: pendingInvite.pending,
      inviteRedeemed,
      inviteKeyForSignIn,
      signInParams,
      entryMode,
      endEntryMode,
    }),
    [
      props.isWidget,
      widgetPersonalIban,
      props.service,
      isUsedByIframe,
      redirectUri,
      isHandingOff,
      isInitialized,
      params,
      redirectPath,
      availableBlockchains,
      pendingInvite,
      entryMode,
    ],
  );

  return <AppHandlingContext.Provider value={context}>{props.children}</AppHandlingContext.Provider>;
}
