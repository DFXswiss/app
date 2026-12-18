import { isPendingWalletRequest, PENDING_WALLET_REQUEST_HINT } from '../pending-wallet-request';
import { hasUserRejectedCode } from '../user-rejection';
import { API_PHASES, WalletLoginPhase } from './wallet-login-phase';

// What ended a login attempt, as a kind the screen explains and the metrics count. The raw text of a wallet or of the
// API never goes into the metrics: it can carry an address or other data of the person.
export enum WalletLoginErrorKind {
  REJECTED = 'rejected',
  PENDING = 'pending',
  TIMEOUT = 'timeout',
  OFFLINE = 'offline',
  // a request to the DFX API reached no server while the browser is online (an outage, a blocked request, DNS): the
  // visitor's internet connection is fine, so the screen does not send them to check it (#2225)
  UNREACHABLE = 'unreachable',
  EXPIRED = 'expired',
  CANCELLED = 'cancelled',
  IDENTITY_CHANGED = 'identityChanged',
  NETWORK_CHANGED = 'networkChanged',
  NO_ACCOUNT = 'noAccount',
  NO_WALLET = 'noWallet',
  API = 'api',
  UNKNOWN = 'unknown',
}

// EIP-1474 'resource unavailable': the wallet still has an earlier request of this page open in its window.
export const PENDING_REQUEST_CODE = -32002;

// The stable codes of the DFX API's sign-in errors (DFXswiss/backend, service switch signInErrorCodes) after which
// another attempt cannot succeed: the screen offers no retry for them, only another wallet or the way back.
const FINAL_API_CODES = ['ACCOUNT_MERGED', 'ADDRESS_LINKED_TO_OTHER_ACCOUNT', 'IP_COUNTRY_NOT_ALLOWED', 'LOGIN_DENIED'];

// The DFX API's code of an expired single-use sign-in challenge.
const EXPIRED_API_CODES = ['CHALLENGE_EXPIRED', 'CHALLENGE_INVALID'];

export class WalletLoginError extends Error {
  constructor(
    readonly kind: WalletLoginErrorKind,
    readonly phase: WalletLoginPhase,
    // the message of the API or of an unknown failure, shown as before; never sent to the metrics
    readonly detail?: string,
    // the stable code of the DFX API, sent to the metrics only when it has the shape of such a code
    readonly code?: string,
  ) {
    super(detail ?? kind);
    this.name = 'WalletLoginError';
  }

  /** Whether another attempt can succeed. A retry is always the user's own decision, never automatic. */
  get isRetryable(): boolean {
    return this.kind !== WalletLoginErrorKind.API || !FINAL_API_CODES.includes(this.code ?? '');
  }
}

interface ApiFailure {
  statusCode: number;
  message?: unknown;
  code?: unknown;
}

function isApiFailure(e: unknown): e is ApiFailure {
  return typeof e === 'object' && e !== null && typeof (e as ApiFailure).statusCode === 'number';
}

function messageOf(e: unknown): string | undefined {
  if (e instanceof Error) return e.message;
  if (typeof e === 'object' && e !== null && typeof (e as { message?: unknown }).message === 'string') {
    return (e as { message: string }).message;
  }
  return undefined;
}

function codeOf(e: unknown): unknown {
  return typeof e === 'object' && e !== null ? (e as { code?: unknown }).code : undefined;
}

function apiCode(value: unknown): string | undefined {
  return typeof value === 'string' && /^[A-Z][A-Z0-9_]{1,63}$/.test(value) ? value : undefined;
}

/** The typed error of a failure in `phase`. `isOnline` is the browser's `navigator.onLine` at the time. */
export function toWalletLoginError(e: unknown, phase: WalletLoginPhase, isOnline: boolean): WalletLoginError {
  if (e instanceof WalletLoginError) return e;

  if (hasUserRejectedCode(e)) return new WalletLoginError(WalletLoginErrorKind.REJECTED, phase);

  const message = messageOf(e);
  const isPending =
    codeOf(e) === PENDING_REQUEST_CODE ||
    (message !== undefined && (isPendingWalletRequest(message) || message === PENDING_WALLET_REQUEST_HINT));
  if (isPending) return new WalletLoginError(WalletLoginErrorKind.PENDING, phase);

  const isApiPhase = API_PHASES.includes(phase);
  if (isApiPhase && !isOnline) return new WalletLoginError(WalletLoginErrorKind.OFFLINE, phase);

  if (isApiFailure(e)) {
    // the SDK answers a request that reached no server with the status 0: offline when the browser says so, else the
    // DFX API is what could not be reached
    if (e.statusCode === 0) {
      return new WalletLoginError(isOnline ? WalletLoginErrorKind.UNREACHABLE : WalletLoginErrorKind.OFFLINE, phase);
    }

    const code = apiCode(e.code);
    if (code && EXPIRED_API_CODES.includes(code)) return new WalletLoginError(WalletLoginErrorKind.EXPIRED, phase);

    return new WalletLoginError(WalletLoginErrorKind.API, phase, message, code);
  }

  return new WalletLoginError(WalletLoginErrorKind.UNKNOWN, phase, message);
}
