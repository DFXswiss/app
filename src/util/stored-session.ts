import { jwtDecode } from 'jwt-decode';
import { storageGet } from './safe-storage';

// The SDK keeps the session it sends as the Bearer token under this key, and the app the type of the wallet that
// signed it in (useStore().activeWallet).
const SESSION_KEY = 'dfx.authenticationToken';
const ACTIVE_WALLET_KEY = 'dfx.srv.activeWallet';

/** The DFX session stored on this device now: another tab may have signed in or out since this one loaded. */
export function storedSessionToken(): string | undefined {
  return storageGet('localStorage', SESSION_KEY) || undefined;
}

/**
 * Whether a sign-in of `wallet` with `address` would replace the DFX session stored on this device. The SDK reads the
 * stored token only once, when the page loads, and tabs do not tell each other about a sign-in, so the in-memory state
 * of a tab can miss a session another tab signed in (a mail link opens a tab of its own): the stored token decides,
 * read at the call. A stored token that is not a readable JWT counts as a session (the safe side: the caller asks
 * first); an expired one replaces nothing. The session is the signing-in wallet's own only when its address claim is
 * `address` and the stored wallet type is `wallet`.
 */
export function storedSessionReplacedBy(wallet: string, address: string): boolean {
  const token = storedSessionToken();
  if (!token) return false;
  let claims: { address?: unknown; exp?: unknown };
  try {
    claims = jwtDecode<{ address?: unknown; exp?: unknown }>(token);
  } catch {
    return true;
  }
  // a payload that is no object (JSON null, a number, a string) is not readable either
  if (claims === null || typeof claims !== 'object') return true;
  if (typeof claims.exp === 'number' && claims.exp * 1000 <= Date.now()) return false;
  return !(claims.address === address && storageGet('localStorage', ACTIVE_WALLET_KEY) === wallet);
}

/** A sign-in ended before its request: the DFX session stored on this device is no longer the one it started with. */
export class StoredSessionChanged extends Error {
  constructor() {
    super('The DFX session on this device changed during the sign-in. Nothing was sent.');
    this.name = 'StoredSessionChanged';
  }
}

/**
 * Called right before the request of a sign-in of `wallet` with `address` that started while `started` was the stored
 * session: throws StoredSessionChanged when another account's session is stored by now, so the customer decides about
 * that one first. The wallet's own session, from another tab, ends no sign-in.
 */
export function keepsStoredSession(started: string | undefined, wallet: string, address: string): void {
  if (storedSessionToken() !== started && storedSessionReplacedBy(wallet, address)) throw new StoredSessionChanged();
}
