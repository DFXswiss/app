import { storageGet, storageSet } from './safe-storage';

// Outlives logouts and launches like the invite itself; only a reset of the DFX storage removes it.
const DELIVERED_INVITE_KEY = 'dfx.srv.deliveredInvite';

// Every invite a sign-in carried, as a JSON list; an earlier version stored the single last one as plain text.
function deliveredInvites(): string[] {
  const stored = storageGet('localStorage', DELIVERED_INVITE_KEY);
  if (stored === undefined) return [];
  try {
    const parsed: unknown = JSON.parse(stored);
    if (Array.isArray(parsed)) return parsed.filter((invite): invite is string => typeof invite === 'string');
  } catch {
    // the plain text of the earlier version
  }
  return [stored];
}

/** Records that the passkey wallet's own DFX sign-in carried this invite, so the API has decided on its account. */
export function markInviteDelivered(invite: string): void {
  const delivered = deliveredInvites();
  if (!delivered.includes(invite))
    storageSet('localStorage', DELIVERED_INVITE_KEY, JSON.stringify([...delivered, invite]));
}

/** Whether the passkey wallet's sign-in already carried this invite; a new invite from a later link is not yet. */
export function isInviteDelivered(invite: string): boolean {
  return deliveredInvites().includes(invite);
}
