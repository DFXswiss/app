import { Blockchain, useApi, useAuthContext, useSessionContext } from '@dfx.swiss/react';
import { encodeSparkAddress, LoginAutoSigner, LoginMessageMismatchError, type KeyRing } from '@dfx.swiss/wallet';
import { useEffect, useRef } from 'react';
import { WalletType, useWalletContext } from '../../../contexts/wallet.context';
import { useLoginAddress, type OpenAccount } from '../../../hooks/login-address.hook';
import { AddToAccountRefused, type AddToAccountRefusal } from '../../../util/login-address.util';
import { leaveSignIn } from '../../../util/wallet-login/left-sign-in';
import { WalletLoginError, WalletLoginErrorKind } from '../../../util/wallet-login/wallet-login-error';
import {
  ADD_SESSION_CHANGED,
  failedAdd,
  forgetFailedAdd,
  rememberFailedAdd,
  type FailedAdd,
} from './passkey-account-question';
import { SWAP_ADDRESS_TAKEN } from './passkey-error-text';
import { walletEnvForHost } from './passkey-host';
import type { SwapLogin, SwapOrder, SwapOrderRequest } from './passkey-swap';

// The DFX login address of the passkey wallet: BIP-84 receive chain 0, index 0 on the ring's network
// (bcrt1q… on DEV/STG). It is the only address LoginAutoSigner signs a DFX login text for. Buy pays out
// to this address; sell sends from the wallet's own addresses.
export const DFX_LOGIN_INDEX = 0;

// Shown when the SDK refuses to sign: the text from the DFX API is not the login text of this wallet's
// login address, so nothing was signed.
export const DFX_LOGIN_MISMATCH = 'The DFX login request does not match this wallet. Nothing was signed.';

// Shown when a sell would be paid from the open passkey wallet while the DFX session is not the
// one signed in with this wallet's DFX login address (useTxHelper refuses to sign then).
export const DFX_SESSION_MISMATCH = 'The DFX session does not belong to this wallet. Nothing was signed.';

// The DFX API route that issues the read-only history grant of the signed-in DFX account (`POST /v1/historyGrant`,
// answered `{ id, token, created }`; the owner's order of 2026-12-08 in wallet-api's docs/architecture-rule.md). The
// token is `dfxh_` and 43 base64url characters; `DELETE /v1/historyGrant/:id` with the same DFX session revokes it.
export const HISTORY_GRANT_PATH = 'historyGrant';
export const HISTORY_CREDENTIAL_PATTERN = /^dfxh_[A-Za-z0-9_-]{43}$/;
// Shown when the DFX API answers without a history credential; nothing reaches wallet-api then.
export const HISTORY_GRANT_INVALID = 'DFX did not issue the read-only access to your history.';
// When the DFX session is no longer the one the login opened by the time the grant would be asked for (another wallet
// or account signed in, or a logout): nothing is asked for then, and the next DFX login of this wallet tries again.
export const HISTORY_GRANT_SESSION_CHANGED = 'The DFX session changed. The read-only access was not requested.';

// The one DFX API route of the wallet's swap (`PUT /v1/swap/paymentInfos`, the owner's decision of 2026-12-30 in
// wallet-api's docs/architecture-rule.md): it creates the order whose rate, fees, limits and deposit the wallet shows
// and pays. Nothing else of the DFX API's swap is called, and the state of a swap comes from wallet-api's history.
export const SWAP_ORDER_PATH = 'swap/paymentInfos';

// The two routes of the DFX login, as the SDK's sign-in calls them. The wallet calls them itself only for a swap into
// its Lightning balance, whose sign-in must not become the session of buy and sell (sparkToken).
export const LOGIN_MESSAGE_PATH = 'auth/signMessage';
export const LOGIN_PATH = 'auth';

// connect() refused to replace the DFX session of another account without the customer's yes. The wallet asks before
// every such sign-in (passkey-desk.tsx: connectDfx, and renewDfx of the support pages), so it meets this only when
// another tab signed in between the question and the sign-in: connectDfx then stops quietly, and the support's step
// shows its failure, as after Cancel.
export class DfxReplaceNotConfirmed extends Error {
  constructor() {
    super('The DFX session of another account was not replaced: the customer did not confirm it.');
    this.name = 'DfxReplaceNotConfirmed';
  }
}

// What the customer reads when the wallet could not be added to the account they chose. The first one also stands for a
// session that changed while the DFX API answered, so it does not say what became of the account.
const ADD_REFUSED: Record<AddToAccountRefusal, string> = {
  'session-changed': ADD_SESSION_CHANGED,
  'account-merged': 'Your DFX account was merged with another one in the meantime. This wallet was not added to it.',
  'address-linked': 'This wallet already belongs to another DFX account. It was not added to yours.',
  'not-allowed': 'This wallet cannot be added to your DFX account. Nothing was changed.',
};

// The wallet was not added to the account the customer chose, and nothing else happened in its place: no separate
// account, no other session. The caller asks again and says so (`notice`, a key of screens/home, also PasskeyDfxAccount's
// failedAdd).
export class DfxAddRefused extends Error {
  constructor(readonly notice: string) {
    super(notice);
    this.name = 'DfxAddRefused';
  }
}

export type DfxOpenAccount = OpenAccount;

// A history grant the DFX API issued: the credential for wallet-api and the revocation of this one grant, for a grant
// that wallet-api did not store (the DFX API keeps at most 10 active grants per account).
export interface HistoryGrant {
  credential: string;
  revoke: () => Promise<void>;
}

export interface PasskeyDfxAccount {
  // Signs in to the DFX API with the passkey Bitcoin login address unless that session is already open; while an
  // invitation is due, also over that session, which was opened without it. Over the DFX session of another account
  // (replacesSession) it signs in only with `replaceConfirmed`, the customer's yes to the wallet's question; without it
  // it rejects with DfxReplaceNotConfirmed: nothing is signed or sent and that session stays as it is. With `renew` it
  // signs in also over the wallet's own session: the support pages after the merge of the DFX account (the account the
  // address belongs to may be another one now, and the session the wallet holds is the merged account's). Such a
  // sign-in replaces the session stored on this device as well, so it asks like every other one (SEC-275).
  connect: (keys: KeyRing, replaceConfirmed: boolean, renew?: boolean) => Promise<void>;
  // A DFX session of another account is live on this device (a mail sign-in, a crypto wallet, a launch, also one
  // another tab signed in: the stored token is read at the call): the wallet's DFX sign-in would replace it, so the
  // wallet asks first. False without a session and over the wallet's own, unless a sign-in happens over it anyway (an
  // invitation is due, or `renew`, the renewal connect makes with it) and the stored session is another account's.
  replacesSession: (keys: KeyRing, renew?: boolean) => boolean;
  // The signed-in DFX account of another login that this wallet could be added to instead of replacing that login, while
  // the DFX API allows it (login-address.hook.ts). Undefined where no such choice exists: no session of another account,
  // an invitation that is due (it opens the wallet's own account), or no permission. Then only `connect` is left.
  accountToAddTo: (keys: KeyRing) => DfxOpenAccount | undefined;
  // Resolves once accountToAddTo can answer: after the SDK loaded the user of the open session, or failed to.
  accountLoaded: () => Promise<void>;
  // Whether DFX knows the wallet's login address already: only an unknown one can be added. Asked with the login text
  // signed on this device; it signs nothing in. It rejects without a clear answer, and the caller then fails.
  isAddressKnown: (keys: KeyRing) => Promise<boolean>;
  // Signs in by adding the wallet's login address to that account. It rejects with DfxAddRefused when the session is no
  // longer the one shown or DFX refuses.
  addToAccount: (keys: KeyRing, account: DfxOpenAccount) => Promise<void>;
  // The customer chose an account for this wallet and the add failed, for whatever reason (`notice` of a DfxAddRefused),
  // in this page load, until the wallet signed in or the customer cancelled (forgetFailedAdd). While it is set, a
  // separate account opens only after a click that names it (passkey-account-question.ts).
  failedAdd: (keys: KeyRing) => FailedAdd | undefined;
  forgetFailedAdd: (keys: KeyRing) => void;
  // The history grant at the DFX login: called right after connect, it binds the grant to the DFX session that login
  // opened (none without a session). The grant it returns asks the DFX API for the read-only history grant of that DFX
  // account with that session's token (no second login), and only while it is still the open DFX session; its
  // revocation carries the same token. The request has no body: no seed, key, password or wallet-api session leaves the
  // device with it. A 401 of these calls neither clears nor retries the DFX session the user has open.
  sessionHistoryGrant: () => (() => Promise<HistoryGrant>) | undefined;
  // Creates one swap order at DFX over the wallet's own DFX session, so DFX pays out to this wallet; over any other
  // session it is refused like an expired login and nothing is sent. The request names the two assets and the amount
  // given, and asks for the exact price; no address and no wallet data. A 401 ends the DFX session, and the page signs in
  // again. A swap into the Lightning balance (`login: 'spark'`) is ordered with a sign-in of the wallet's Spark address in
  // the same DFX account, held in memory for such orders only: the DFX session of buy and sell stays as it is.
  swapOrder: (keys: KeyRing, request: SwapOrderRequest) => Promise<SwapOrder>;
  // Ends the DFX session only when it belongs to the passkey wallet.
  disconnect: () => Promise<void>;
  // The open DFX session is this wallet's own: signed in through the passkey wallet with the DFX login address of
  // these keys. The wallet's buy and sell pages show their form only then. One that DFX refused (sessionEnded) counts
  // only with `endedToo`: for the page that says so, until the customer leaves it.
  isOwnSession: (keys: KeyRing, endedToo?: boolean) => boolean;
  // DFX refused `token`, a session of this wallet, as ended or as one of a merged account, although it still reads as the
  // wallet's own. While it is the open session, the next sign-in of the wallet renews it as `connect` does with `renew`.
  // Nothing is signed in, signed out or asked here.
  sessionEnded: (token: string) => void;
  // The page came through an invitation link that the passkey wallet's own sign-in has not carried yet: the wallet
  // signs in at once, so the DFX account it opens is recorded as that invitation on the server and not only in this
  // browser. Over an open DFX session of another account (a mail sign-in, a launch) it asks first, like every sign-in.
  invitationPending: boolean;
}

// The sign function a sign-in is given (wallet.context.tsx, login).
type SignIn = (address: string, message: string) => Promise<string>;

// A sign-in that ended without signing in, because it was no longer the current one (wallet.context.tsx, login).
function isEndedSignIn(error: unknown): boolean {
  return error instanceof WalletLoginError && error.kind === WalletLoginErrorKind.CANCELLED;
}

export function dfxLoginAddress(keys: KeyRing): string {
  return keys.bitcoinAddress(0, DFX_LOGIN_INDEX).address;
}

// The Spark address the DFX login knows this wallet by: the mainnet form of its Spark identity on every environment, as
// LoginAutoSigner signs it. DFX pays a swap into the Lightning balance out to this identity.
export function dfxSparkAddress(keys: KeyRing): string {
  return encodeSparkAddress(keys.sparkIdentity().publicKey);
}

// The SDK signs only the DFX login text of this very address, on this device; the key stays in the ring. The env is the
// one the ring was opened with (same host mapping as wallet-client).
async function signLogin(keys: KeyRing, family: SwapLogin, address: string, message: string): Promise<string> {
  const signer = new LoginAutoSigner(keys, walletEnvForHost(window.location.hostname));
  try {
    return await signer.sign(family, address, message);
  } catch (error) {
    if (error instanceof LoginMessageMismatchError) throw new Error(DFX_LOGIN_MISMATCH);
    throw error;
  }
}

// The signature of the DFX login text of the wallet's login address (BIP-137 P2WPKH), for the SDK's sign-in and its
// question whether DFX knows the address.
function loginSigner(keys: KeyRing, address: string): (message: string) => Promise<string> {
  return (message) => signLogin(keys, 'bitcoin', address, message);
}

// The DFX account a session token names, or undefined for a text that is none. It only compares two tokens the DFX API
// issued to this device; the API alone decides what a token may do.
function accountOf(token: string | undefined): number | undefined {
  try {
    const claims = (token as string).split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    const { account } = JSON.parse(atob(claims)) as { account?: unknown };
    return typeof account === 'number' ? account : undefined;
  } catch {
    return undefined;
  }
}

const sessionMismatch = (): Error => Object.assign(new Error(DFX_SESSION_MISMATCH), { statusCode: 401 });

interface SparkLogin {
  // The DFX session of the wallet it was made beside, and the address it signs in.
  session: string | undefined;
  address: string;
  token: Promise<string>;
}

// The wallet's EVM address and the signature of its DFX login text, for the trade pages: DFX binds an order to the
// address it was asked with, so an order of an EVM asset needs that address in the wallet's own DFX account
// (wallet-trade-kit/evm-orders.hook.ts asks DFX for it). LoginAutoSigner signs nothing but the login text of this address.
// `loginAddress`: the address of the wallet's own DFX session, the only session the EVM address is added with.
export interface EvmLogin {
  address: string;
  loginAddress: string;
  signLogin: (message: string) => string;
}

export function evmLogin(keys: KeyRing): EvmLogin {
  const { address } = keys.evm(0);
  return {
    address,
    loginAddress: dfxLoginAddress(keys),
    signLogin: (message) => {
      try {
        return new LoginAutoSigner(keys, walletEnvForHost(window.location.hostname)).sign('evm', address, message);
      } catch (error) {
        if (error instanceof LoginMessageMismatchError) throw new Error(DFX_LOGIN_MISMATCH);
        throw error;
      }
    },
  };
}

// The DFX session of the wallet that DFX refused last (sessionEnded), in the memory of this page load. It means only that
// very token: a new sign-in, of this wallet or of another account, leaves it without effect.
let endedSession: string | undefined;

// Buy, sell, KYC and the order of a swap stay on the DFX API, so the passkey wallet needs a DFX customer session next to its
// wallet-api session. The two tokens are separate: this one is the SDK customer session.
// `invitation`: the page came through an invitation link, as the caller outside the wallet folder read it.
export function usePasskeyDfxAccount(invitation = false): PasskeyDfxAccount {
  const { login, activeWallet, replacesStoredSession } = useWalletContext();
  const { session, getAuthToken } = useAuthContext();
  const { isLoggedIn, logout } = useSessionContext();
  const { call } = useApi();
  const loginAddress = useLoginAddress();
  // set once a sign-in of this wallet carried the invitation; the caller's delivery mark is read again only later
  const invitationCarried = useRef(false);
  // the sign-in of the Spark address for the swaps into the Lightning balance, in memory only
  const sparkLogin = useRef<SparkLogin | undefined>(undefined);
  const invitationDue = (): boolean => invitation && !invitationCarried.current;

  // The sign-ins of this page that still run, each by the sign function it was given. When the page goes they are
  // marked as left (left-sign-in.ts): such a sign-in asks nothing again, signs nothing and changes no session.
  const signIns = useRef(new Set<SignIn>());
  useEffect(
    () => () => {
      signIns.current.forEach((signIn) => leaveSignIn(signIn));
      signIns.current.clear();
    },
    [],
  );
  function signInOfPage(sign: (message: string) => Promise<string>): SignIn {
    // the login text of this address, whatever address the callback names
    const signIn: SignIn = (_address, message) => sign(message);
    signIns.current.add(signIn);
    return signIn;
  }
  // Whether the page went while this sign-in ran: it is no longer among the sign-ins of the page that still run.
  const isLeftByPage = (signIn: SignIn): boolean => !signIns.current.has(signIn);

  const renewalDue = (): boolean => endedSession !== undefined && getAuthToken() === endedSession;

  function isOwnSession(keys: KeyRing, endedToo = false): boolean {
    return (
      isLoggedIn &&
      activeWallet === WalletType.PASSKEY &&
      session?.address === dfxLoginAddress(keys) &&
      (endedToo || !renewalDue())
    );
  }

  function replacesSession(keys: KeyRing, renew = false): boolean {
    const own = isOwnSession(keys, true);
    // over the wallet's own session no sign-in happens, unless an invitation is due or the sign-in is a renewal
    if (own && !invitationDue() && !renew && !renewalDue()) return false;
    // this tab's SDK state, or the token stored on this device now, which another tab may have signed in meanwhile
    return (isLoggedIn && !own) || replacesStoredSession(WalletType.PASSKEY, dfxLoginAddress(keys));
  }

  async function connect(keys: KeyRing, replaceConfirmed: boolean, renewal = false): Promise<void> {
    const address = dfxLoginAddress(keys);
    const due = invitationDue();
    const renew = renewal || renewalDue();
    if (!due && !renew && isOwnSession(keys)) return;
    // SEC-275: over the live session of another account (a mail sign-in, a launch) this sign-in replaces that session,
    // so it carries only what this page load's own link brought, never what an earlier visit or that account stored
    const replaces = replacesSession(keys, renew);
    // The customer did not say yes to replacing that session: nothing is signed, sent or consumed, it stays live, and
    // the caller stops (fails closed) instead of going on as after a sign-in.
    if (replaces && !replaceConfirmed) throw new DfxReplaceNotConfirmed();
    const sign = signInOfPage(loginSigner(keys, address));
    try {
      await login(
        WalletType.PASSKEY,
        address,
        Blockchain.BITCOIN,
        sign,
        undefined,
        undefined,
        replaces,
        undefined,
        // A sign-in that replaces a session or renews the wallet's own goes without the session the SDK holds: with it,
        // the DFX API adds a new address to that session's account (another person's, or the merged one).
        replaces || renew,
      );
      // The page went while the sign-in was on its way: the sign-in returns without a session, and ends here like one
      // that is no longer the current one.
      if (isLeftByPage(sign)) throw new DfxReplaceNotConfirmed();
    } catch (error) {
      // Another sign-in began or the device stores another session by now: this one signed nothing in and replaced
      // nothing, as when the customer did not confirm the replacement.
      throw isEndedSignIn(error) ? new DfxReplaceNotConfirmed() : error;
    } finally {
      signIns.current.delete(sign);
    }
    if (due) invitationCarried.current = true;
    forgetFailedAdd(address);
  }

  function accountToAddTo(keys: KeyRing): DfxOpenAccount | undefined {
    // The account of an ended session is none to add to: it is the wallet's own, whose renewal opens the account the
    // address belongs to now.
    return !invitationDue() && !renewalDue() && replacesSession(keys) ? loginAddress.openAccount() : undefined;
  }

  function accountLoaded(): Promise<void> {
    return invitationDue() ? Promise.resolve() : loginAddress.accountLoaded();
  }

  function isAddressKnown(keys: KeyRing): Promise<boolean> {
    const address = dfxLoginAddress(keys);
    return loginAddress.isAddressKnown(address, loginSigner(keys, address));
  }

  async function addToAccount(keys: KeyRing, account: DfxOpenAccount): Promise<void> {
    const address = dfxLoginAddress(keys);
    const sign = signInOfPage(loginSigner(keys, address));
    try {
      await login(
        WalletType.PASSKEY,
        address,
        Blockchain.BITCOIN,
        sign,
        undefined,
        undefined,
        // SEC-275: another login is signed in, so this sign-in carries only what this page load's own link brought
        true,
        undefined,
        false,
        account,
      );
      // The page went while the sign-in was on its way: it returns without a session, so nothing was added.
      if (isLeftByPage(sign)) throw new AddToAccountRefused('session-changed', false);
      forgetFailedAdd(address);
    } catch (caught) {
      // Another sign-in began or the device stores another session by now: the session is no longer the one shown.
      const error = isEndedSignIn(caught) ? new AddToAccountRefused('session-changed', false) : caught;
      const notice = error instanceof AddToAccountRefused ? ADD_REFUSED[error.reason] : undefined;
      rememberFailedAdd(address, { notice });
      if (!(error instanceof AddToAccountRefused)) throw error;
      if (error.byApi) loginAddress.refuse(account);
      throw new DfxAddRefused(ADD_REFUSED[error.reason]);
    } finally {
      signIns.current.delete(sign);
    }
  }

  function sessionHistoryGrant(): (() => Promise<HistoryGrant>) | undefined {
    const sessionToken = getAuthToken();
    if (!sessionToken) return undefined;
    const revoke = (id: number) =>
      call<void>({
        url: `${HISTORY_GRANT_PATH}/${id}`,
        method: 'DELETE',
        token: sessionToken,
        skipAuthHandling: true,
      });
    return async () => {
      if (getAuthToken() !== sessionToken) throw new Error(HISTORY_GRANT_SESSION_CHANGED);
      const answer = await call<{ id?: unknown; token?: unknown } | undefined>({
        url: HISTORY_GRANT_PATH,
        method: 'POST',
        token: sessionToken,
        skipAuthHandling: true,
      });
      const id = answer?.id;
      const credential = answer?.token;
      if (typeof id !== 'number' || !Number.isSafeInteger(id) || id <= 0) throw new Error(HISTORY_GRANT_INVALID);
      if (typeof credential !== 'string' || !HISTORY_CREDENTIAL_PATTERN.test(credential)) {
        // DFX issued grant `id`, but its answer carries no credential wallet-api could store: revoke it at once, so no
        // unused grant stays active at DFX.
        await revoke(id).catch(() => undefined);
        throw new Error(HISTORY_GRANT_INVALID);
      }
      return { credential, revoke: () => revoke(id) };
    };
  }

  // One sign-in at the existing DFX login beside the SDK's session, which never sees its token: nothing is stored, and a
  // refusal of it neither clears nor retries that session. With `account`, the DFX API adds a new address to the account
  // of that token; with false the request carries no session.
  async function signIn(keys: KeyRing, family: SwapLogin, address: string, account: string | false): Promise<string> {
    const { message } = await call<{ message: string }>({
      url: `${LOGIN_MESSAGE_PATH}?address=${encodeURIComponent(address)}`,
      method: 'GET',
      token: false,
      skipAuthHandling: true,
    });
    const signature = await signLogin(keys, family, address, message);
    const { accessToken } = await call<{ accessToken: string }>({
      url: LOGIN_PATH,
      method: 'POST',
      data: { address, signature },
      token: account,
      skipAuthHandling: true,
    });
    return accessToken;
  }

  // The DFX API takes a session it no longer accepts (one that ran out) for none and would then open a new DFX account
  // for an address it does not know, without the customer's verification and limits. So the Spark address never signs in
  // with the session the SDK holds: the wallet's own address signs in first, without a session, and the Spark address
  // joins the account of that fresh token. Every token must name the account of the open DFX session.
  async function signInSpark(keys: KeyRing, address: string, session: string | undefined): Promise<string> {
    const account = accountOf(session);
    const own = await signIn(keys, 'bitcoin', dfxLoginAddress(keys), false);
    if (account === undefined || accountOf(own) !== account) throw sessionMismatch();
    const token = await signIn(keys, 'spark', address, own).catch((error: { statusCode?: number } | undefined) => {
      // 409 of the login has this one meaning; its code comes only with a switch of the DFX API.
      if (error?.statusCode !== 409) throw error;
      throw Object.assign(new Error(SWAP_ADDRESS_TAKEN), { statusCode: 409, code: SWAP_ADDRESS_TAKEN });
    });
    if (accountOf(token) !== account) throw sessionMismatch();
    return token;
  }

  // One sign-in for the orders of this wallet beside this DFX session; a failed one is not kept.
  function sparkToken(keys: KeyRing): Promise<string> {
    const session = getAuthToken();
    const address = dfxSparkAddress(keys);
    const held = sparkLogin.current;
    if (held && held.session === session && held.address === address) return held.token;
    const token = signInSpark(keys, address, session);
    sparkLogin.current = { session, address, token };
    token.catch(() => forgetSparkLogin(token));
    return token;
  }

  function forgetSparkLogin(token: Promise<string>): void {
    if (sparkLogin.current?.token === token) sparkLogin.current = undefined;
  }

  async function swapOrder(
    keys: KeyRing,
    { sourceAssetId, targetAssetId, amount, login: receiver }: SwapOrderRequest,
  ): Promise<SwapOrder> {
    if (!isOwnSession(keys)) throw sessionMismatch();
    const spark = receiver === 'spark' ? sparkToken(keys) : undefined;
    const orderToken = await spark;
    try {
      return await call<SwapOrder>({
        url: SWAP_ORDER_PATH,
        method: 'PUT',
        data: { sourceAsset: { id: sourceAssetId }, targetAsset: { id: targetAssetId }, amount, exactPrice: true },
        // without one: the wallet's own DFX session, with the SDK's handling of a 401
        token: orderToken,
        skipAuthHandling: orderToken !== undefined,
      });
    } catch (error) {
      if (spark && (error as { statusCode?: number } | undefined)?.statusCode === 401) forgetSparkLogin(spark);
      throw error;
    }
  }

  async function disconnect(): Promise<void> {
    if (activeWallet !== WalletType.PASSKEY) return;
    await logout();
  }

  return {
    connect,
    replacesSession,
    accountToAddTo,
    accountLoaded,
    isAddressKnown,
    addToAccount,
    failedAdd: (keys) => failedAdd(dfxLoginAddress(keys)),
    forgetFailedAdd: (keys) => forgetFailedAdd(dfxLoginAddress(keys)),
    sessionHistoryGrant,
    swapOrder,
    disconnect,
    isOwnSession,
    sessionEnded: (token) => {
      endedSession = token;
    },
    invitationPending: invitationDue(),
  };
}
