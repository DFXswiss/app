// VipPartner: the role of the privileged onboarding-fee dashboard (/partner/onboarding-fee, see "Terminology" in
// CONTRIBUTING.md). It is a role of its own, neither VIP nor the legacy role Partner, and never a WalletPartner (a
// non-custodial wallet collaborating with DFX). UserRole of @dfx.swiss/react has no member for it yet, so it is named
// here by its string value, as the API issues it (like DEBUG_QUERY_ROLES in src/hooks/guard.hook.ts).
//
// The role grants nothing in the app: whether the dashboard and its operations are open is the API's decision, read
// from its capabilities (src/util/onboarding-fee-capability.util.ts). The role only narrows what the app shows.
export const VIP_PARTNER_ROLE = 'VipPartner';

// Exactly the VipPartner role of the current session: not VIP, not the legacy Partner, and no staff role that the API
// lets use the same endpoints.
export function isVipPartnerRole(role: string | undefined): boolean {
  return role === VIP_PARTNER_ROLE;
}
