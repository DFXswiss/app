import { storageGet, storageSet } from './safe-storage';

// Outlives logouts and launches like the invite itself; only a reset of the DFX storage removes it.
const DELIVERED_INVITE_KEY = 'dfx.srv.deliveredInvite';

/** Records that the passkey wallet's own DFX sign-in carried this invite, so the API has decided on its account. */
export function markInviteDelivered(invite: string): void {
  storageSet('localStorage', DELIVERED_INVITE_KEY, invite);
}

/** Whether the passkey wallet's sign-in already carried this invite; a new invite from a later link is not yet. */
export function isInviteDelivered(invite: string): boolean {
  return storageGet('localStorage', DELIVERED_INVITE_KEY) === invite;
}
