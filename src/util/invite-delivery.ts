import { storageGet, storageSet } from './safe-storage';

// Outlives logouts and launches like the invite itself; only a reset of the DFX storage removes it.
const DELIVERED_INVITE_KEY = 'dfx.srv.deliveredInvite';

/** Records that a DFX sign-in carried this invite to the server, where the invitation now belongs to the account. */
export function markInviteDelivered(invite: string): void {
  storageSet('localStorage', DELIVERED_INVITE_KEY, invite);
}

/** Whether a DFX sign-in already carried this invite; a new invite from a later link is not delivered yet. */
export function isInviteDelivered(invite: string): boolean {
  return storageGet('localStorage', DELIVERED_INVITE_KEY) === invite;
}
