import { FeatureFlags } from '../config/feature-flags';
import { storageGet, storageGetJson, storageRemove, storageSet, storageSetJson } from './safe-storage';

// The pending invite of an invitation link lives on the DFX API (POST auth/invite) until the first sign-in; the device
// keeps only its key, under this key, and deletes it after that sign-in (CONTRIBUTING.md, "The device never stores
// wallet data").
export const INVITE_KEY_STORAGE = 'dfx.srv.inviteKey';

// Earlier places of the invitation on the device: the record of delivered invitations and `invite` in the stored
// link parameters. Neither is read while the DFX API keeps the invite.
export const DELIVERED_INVITE_STORAGE = 'dfx.srv.deliveredInvite';
const QUERY_PARAMS_STORAGE = 'dfx.srv.queryParams';

// The key the DFX API returns: 32 random bytes, base64url without padding (DFXswiss/backend, PendingInviteKeyFormat).
const INVITE_KEY_FORMAT = /^[A-Za-z0-9_-]{43}$/;

export enum PendingInviteStatus {
  PENDING = 'Pending',
  REDEEMED = 'Redeemed',
  EXPIRED = 'Expired',
}

/** The answer of POST auth/invite. */
export interface PendingInvite {
  key: string;
  expires: string;
}

/** Whether the DFX API keeps the invite of an invitation link: `walletPendingInvite`, only together with `walletInvitation`. */
export function isPendingInviteOn(): boolean {
  return FeatureFlags.walletInvitation && FeatureFlags.walletPendingInvite;
}

export function isInviteKey(value: unknown): value is string {
  return typeof value === 'string' && INVITE_KEY_FORMAT.test(value);
}

/** The stored key of the pending invite; a value that is no key is removed and counts as none. */
export function readInviteKey(): string | undefined {
  const key = storageGet('localStorage', INVITE_KEY_STORAGE);
  if (key === undefined || isInviteKey(key)) return key;
  storageRemove('localStorage', INVITE_KEY_STORAGE);
  return undefined;
}

export function storeInviteKey(key: string): void {
  storageSet('localStorage', INVITE_KEY_STORAGE, key);
}

export function removeInviteKey(): void {
  storageRemove('localStorage', INVITE_KEY_STORAGE);
}

/**
 * Removes what earlier versions kept of an invitation on the device: the record of delivered invitations and a stored
 * `invite` in the link parameters (the other stored parameters stay).
 */
export function removeStoredInvite(): void {
  storageRemove('localStorage', DELIVERED_INVITE_STORAGE);
  removeStoredInviteParam();
}

/** Removes a stored `invite` from the link parameters; the other stored parameters stay (SEC-275). */
export function removeStoredInviteParam(): void {
  const stored = storageGetJson<unknown>('localStorage', QUERY_PARAMS_STORAGE);
  if (typeof stored !== 'object' || stored === null || !('invite' in stored)) return;

  const rest = { ...(stored as Record<string, unknown>) };
  delete rest.invite;
  if (Object.keys(rest).length) storageSetJson('localStorage', QUERY_PARAMS_STORAGE, rest);
  else storageRemove('localStorage', QUERY_PARAMS_STORAGE);
}
