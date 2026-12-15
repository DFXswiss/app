// The switches of the invitation flow live in the DFX API (DFXswiss/backend, its service switches for invitation links
// and pending invites), which reports them before any sign-in at GET auth/invite/config. The app keeps no switch of its own
// for them: it follows the answer of this page load. While no answer has arrived, or the request failed, both count as
// off, and nothing the device keeps of an invitation is deleted (deviceKeepsInvite).

/** The answer of GET auth/invite/config. */
export interface InviteSwitches {
  /** Invitation links: a sign-in may name an invitation wallet (`invite`). */
  invitation: boolean;
  /** With `invitation`: the DFX API keeps the invite until the first sign-in, the device only its key. */
  pendingInvite: boolean;
}

let switches: InviteSwitches | undefined;

export function isInviteSwitches(value: unknown): value is InviteSwitches {
  if (typeof value !== 'object' || value === null) return false;
  const { invitation, pendingInvite } = value as Record<string, unknown>;
  return typeof invitation === 'boolean' && typeof pendingInvite === 'boolean';
}

/** Takes the answer of the DFX API for this page load. */
export function setInviteSwitches(value: InviteSwitches | undefined): void {
  switches = value && { invitation: value.invitation, pendingInvite: value.pendingInvite };
}

/** Whether the DFX API has answered with its switches on this page load. */
export function inviteSwitchesKnown(): boolean {
  return switches !== undefined;
}

/** Invitation links are on; off while unknown. */
export function isInvitationOn(): boolean {
  return switches?.invitation === true;
}

/** The DFX API keeps the invite of an invitation link: `pendingInvite`, only together with `invitation`; off while unknown. */
export function isPendingInviteOn(): boolean {
  return isInvitationOn() && switches?.pendingInvite === true;
}

/**
 * Whether the device keeps the `invite` it stored across a launch, a logout or a change of the account: while
 * invitation links are on and the DFX API does not keep the invite, and also while the switches are unknown, so that
 * an unknown answer never deletes it.
 */
export function deviceKeepsInvite(): boolean {
  return switches === undefined || (switches.invitation && !switches.pendingInvite);
}
