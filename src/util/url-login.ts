import { jwtDecode } from 'jwt-decode';
import { clearLoginSessionStorage, storageGet } from './safe-storage';

// The SDK keeps the session it sends as the Bearer token under this key; the app keeps the active wallet next to it.
const SESSION_KEY = 'dfx.authenticationToken';
const ACTIVE_WALLET_KEY = 'dfx.srv.activeWallet';

// A confirmed switch to another account loads the link without hiding where a purchase is paid out. This is only the
// switch: SEC-074 (the flag on a launch without a session, and its storage) stays open and is fixed separately.
const PARAMS_DROPPED_ON_SWITCH = ['hide-target-selection'];

// Request helpers of the link-session check (they came from session-renewal.ts, removed by SEC-084).
export function headerList(headers: HeadersInit = []): [string, string][] {
  if (Array.isArray(headers)) return headers as [string, string][];
  if (typeof (headers as Headers).entries === 'function') return Array.from((headers as Headers).entries());
  return Object.entries(headers);
}

export function isAuthorization([name]: [string, string]): boolean {
  return name.toLowerCase() === 'authorization';
}

export function requestUrl(input: RequestInfo | URL): string {
  return typeof input === 'object' && 'url' in input ? input.url : String(input);
}

const HEX_ADDRESS = /^0x[0-9a-f]+$/i;

// A hex (EVM) address is case-insensitive: a link carries the checksummed form, the session may carry another case.
// Base58 addresses (Bitcoin legacy, Solana, Tron, Monero) are case-sensitive and must match exactly.
export function isSameAddress(sessionAddress: string | undefined, launchAddress: string): boolean {
  return (
    sessionAddress === launchAddress ||
    (sessionAddress !== undefined &&
      HEX_ADDRESS.test(sessionAddress) &&
      HEX_ADDRESS.test(launchAddress) &&
      sessionAddress.toLowerCase() === launchAddress.toLowerCase())
  );
}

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

/** The session a same-account link login replaced; restored when the link's sign-in fails or is rejected. */
export interface ReplacedSession {
  token: string;
  wallet?: string;
}

export type UrlLoginDecision = 'none' | 'login' | 'ignored' | 'confirm';

// A same-account link session the API has not answered yet, with the session it replaced.
interface LinkSessionCheck {
  token: string;
  replaced: ReplacedSession;
  rejected: boolean;
}

let pendingLogin: PendingUrlLogin | undefined;
let replacedSession: ReplacedSession | undefined;
let linkSessionCheck: LinkSessionCheck | undefined;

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
 *   and restored when that sign-in fails or the API rejects the link session.
 * - `ignored`: a session exists and the URL session is not a usable token: the link's parameters are removed and
 *   the current session stays.
 * - `confirm`: a session of another account exists: the link's parameters are removed, nothing is cleared, and the
 *   visitor decides with {@link UrlLoginGate} whether to keep the current account or to switch.
 */
export function prepareUrlLogin(now = Date.now()): UrlLoginDecision {
  pendingLogin = undefined;
  replacedSession = undefined;
  linkSessionCheck = undefined;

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

/**
 * A link session is installed without a check by the API. When it replaced a session of the same account, that
 * session is kept until the API has answered a request with the link session (see {@link installLinkSessionCheck}).
 */
export function checkLinkSession(token: string): void {
  const replaced = takeReplacedSession();
  linkSessionCheck = replaced && { token, replaced, rejected: false };
}

function bearerToken(init: RequestInit | undefined): string | undefined {
  const authorization = headerList(init?.headers).find(isAuthorization)?.[1];
  return authorization?.startsWith('Bearer ') ? authorization.slice('Bearer '.length) : undefined;
}

// The user of the session: the API answers it only for a session it has authenticated. The SDK sends the session with
// every request, and public endpoints (assets, fiats, languages, countries) answer 200 also for a session the API
// rejects, so only this answer proves that the API accepted the link session.
const USER_PATH = /\/v\d+\/user\/?(\?|$)/;

function provesSession(input: RequestInfo | URL, init: RequestInit | undefined): boolean {
  const method = (init?.method ?? 'GET').toUpperCase();
  return method === 'GET' && USER_PATH.test(requestUrl(input));
}

/**
 * Watches the requests sent with a same-account link session (checkLinkSession). A successful answer to `GET user`
 * accepts it and drops the kept session; successful answers of other endpoints prove nothing and change nothing. A 401
 * rejects it: `restore` installs the kept session again and the request is sent once more with it, so the SDK never
 * sees the 401 and does not log out; later requests that still carry the rejected link session are answered the same
 * way while the kept session is the current one. A 401 of a link session that another login has replaced already, and
 * a late 401 after the visitor left the kept session, reach the caller unchanged.
 */
export function installLinkSessionCheck(
  restore: (replaced: ReplacedSession, rejectedToken: string) => void,
  currentSession: () => string | undefined,
): () => void {
  const originalFetch = window.fetch;

  window.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const response = await originalFetch(input, init);
    const check = linkSessionCheck;
    if (!check || bearerToken(init) !== check.token) return response;

    if (response.status !== 401) {
      if (response.ok && !check.rejected && provesSession(input, init)) linkSessionCheck = undefined;
      return response;
    }

    if (!check.rejected) {
      if (currentSession() !== check.token) return response;
      check.rejected = true;
      restore(check.replaced, check.token);
    }
    if (currentSession() !== check.replaced.token) return response;

    const headers = headerList(init?.headers).filter((header) => !isAuthorization(header));
    headers.push(['Authorization', `Bearer ${check.replaced.token}`]);
    return originalFetch(input, { ...init, headers });
  };

  return () => {
    window.fetch = originalFetch;
  };
}
