import { jwtDecode } from 'jwt-decode';
import { clearLoginSessionStorage, storageGet } from './safe-storage';
import { isSameAddress } from './session-renewal';

// The SDK keeps the session it sends as the Bearer token under this key; the app keeps the active wallet next to it.
const SESSION_KEY = 'dfx.authenticationToken';
const ACTIVE_WALLET_KEY = 'dfx.srv.activeWallet';

// A link that logs in to another account must not also hide where a purchase is paid out (SEC-074).
const PARAMS_DROPPED_ON_SWITCH = ['hide-target-selection'];

/** The account a session belongs to, as far as the browser can tell from the token or the link. */
export interface LoginIdentity {
  account?: number;
  address?: string;
}

/** A link login that waits for the visitor to keep the current account or to switch. */
export interface PendingUrlLogin {
  current: LoginIdentity;
  target: LoginIdentity;
  /** The link to load again, without the current session, when the visitor switches. */
  switchUrl: string;
}

/** The session a same-account link login replaced; restored when the link's sign-in fails. */
export interface ReplacedSession {
  token: string;
  wallet?: string;
}

export type UrlLoginDecision = 'none' | 'login' | 'ignored' | 'confirm';

let pendingLogin: PendingUrlLogin | undefined;
let replacedSession: ReplacedSession | undefined;

interface SessionClaims {
  account?: unknown;
  address?: unknown;
  exp?: unknown;
}

// A usable session: a decodable token with a numeric account that has not expired.
function sessionIdentity(token: string | undefined, now: number): LoginIdentity | undefined {
  if (!token) return undefined;

  let claims: SessionClaims;
  try {
    claims = jwtDecode<SessionClaims>(token);
  } catch {
    return undefined;
  }

  if (typeof claims.account !== 'number') return undefined;
  if (typeof claims.exp === 'number' && now > claims.exp * 1000) return undefined;

  return { account: claims.account, address: typeof claims.address === 'string' ? claims.address : undefined };
}

function isSameAccount(current: LoginIdentity, target: LoginIdentity): boolean {
  // A URL session names its account; an address login names only its address, which belongs to one account.
  return target.account !== undefined
    ? target.account === current.account
    : isSameAddress(current.address, target.address as string);
}

// The page continues in the current session without anything the link brought along.
function removeLinkParams(): void {
  const { pathname, hash } = window.location;
  window.history.replaceState(window.history.state, '', `${pathname}${hash}`);
}

function switchUrl(): string {
  const { origin, pathname, search, hash } = window.location;
  const params = new URLSearchParams(search);
  PARAMS_DROPPED_ON_SWITCH.forEach((name) => params.delete(name));
  // Never empty: a link that asks always keeps its credentials (`session`, or `address` with `signature`).
  return `${origin}${pathname}?${params.toString()}${hash}`;
}

/**
 * Decides, before React starts, what a standalone page load does with login credentials in its URL (`?session=` or
 * `?address=` with `&signature=`):
 * - `none`: the URL brings no credentials.
 * - `login`: no usable session exists, or the credentials belong to the account of the current session: the stored
 *   login is cleared and the app signs in with the credentials. A replaced same-account session is kept in memory
 *   and restored when that sign-in fails.
 * - `ignored`: a session exists and the URL session is not a usable token: the link's parameters are removed and
 *   the current session stays.
 * - `confirm`: a session of another account exists: the link's parameters are removed, nothing is cleared, and the
 *   visitor decides with {@link UrlLoginGate} whether to keep the current account or to switch.
 */
export function prepareUrlLogin(now = Date.now()): UrlLoginDecision {
  pendingLogin = undefined;
  replacedSession = undefined;

  const params = new URLSearchParams(window.location.search);
  if (!(params.has('address') && params.has('signature')) && !params.has('session')) return 'none';

  const token = storageGet('localStorage', SESSION_KEY);
  const current = sessionIdentity(token, now);
  if (!current) {
    clearLoginSessionStorage();
    return 'login';
  }

  // The wallet context takes address and signature over a session, so the decision does the same.
  const address = params.get('address');
  const target =
    address && params.get('signature') ? { address } : sessionIdentity(params.get('session') ?? undefined, now);
  if (!target) {
    removeLinkParams();
    return 'ignored';
  }

  if (isSameAccount(current, target)) {
    const wallet = storageGet('localStorage', ACTIVE_WALLET_KEY);
    clearLoginSessionStorage();
    replacedSession = { token: token as string, wallet };
    return 'login';
  }

  pendingLogin = { current, target, switchUrl: switchUrl() };
  removeLinkParams();
  return 'confirm';
}

export function getPendingUrlLogin(): PendingUrlLogin | undefined {
  return pendingLogin;
}

/** The visitor keeps the current account: the link is discarded. */
export function keepCurrentLogin(): void {
  pendingLogin = undefined;
}

/** The visitor switches: the current login is cleared and the link is loaded again as a new launch. */
export function switchToUrlLogin(): void {
  const pending = pendingLogin;
  if (!pending) return;

  pendingLogin = undefined;
  clearLoginSessionStorage();
  window.location.replace(pending.switchUrl);
}

/** Hands out the session a same-account link login replaced, once. */
export function takeReplacedSession(): ReplacedSession | undefined {
  const replaced = replacedSession;
  replacedSession = undefined;
  return replaced;
}
