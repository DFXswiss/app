import { storageGetJson, storageSetJson } from './safe-storage';

// Outlives logouts and launches (the invite itself ends at the next change of the DFX session, SEC-275); only a reset
// of the DFX storage removes it.
const DELIVERED_INVITE_KEY = 'dfx.srv.deliveredInvite';

// Every invite a sign-in carried, as a JSON list; a value that is no list of names counts as none.
function deliveredInvites(): string[] {
  const parsed = storageGetJson<unknown>('localStorage', DELIVERED_INVITE_KEY);
  return Array.isArray(parsed) ? parsed.filter((invite): invite is string => typeof invite === 'string') : [];
}

/** Records that the passkey wallet's own DFX sign-in carried this invite, so the API has decided on its account. */
export function markInviteDelivered(invite: string): void {
  const delivered = deliveredInvites();
  if (!delivered.includes(invite)) storageSetJson('localStorage', DELIVERED_INVITE_KEY, [...delivered, invite]);
}

/** Whether the passkey wallet's sign-in already carried this invite; a new invite from a later link is not yet. */
export function isInviteDelivered(invite: string): boolean {
  return deliveredInvites().includes(invite);
}
