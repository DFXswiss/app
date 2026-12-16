import { UserRole } from '@dfx.swiss/react';
import { FeatureFlags } from './feature-flags';

// DFX internal staff, who see the RealUnit dashboard in either position of the switch below.
const DFX_DASHBOARD_ROLES: readonly UserRole[] = [UserRole.ADMIN, UserRole.COMPLIANCE];

// The roles that see the RealUnit dashboard (/realunit), its navigation entry and section tabs: DFX internal staff, and
// RealUnit's own role (UserRole.REALUNIT) while the feature switch `realUnitStaffRoleAccess` is on (its value per
// environment is in src/config/features/). The API decides on its own: it admits the RealUnit role on its staff routes
// through its service switch of the same name. Every guard, menu entry and tab reads the roles here, never a copy.
export function realunitDashboardRoles(): UserRole[] {
  return FeatureFlags.realUnitStaffRoleAccess ? [...DFX_DASHBOARD_ROLES, UserRole.REALUNIT] : [...DFX_DASHBOARD_ROLES];
}

// The pending quotes also admit Support, as the API does for realunit/admin/quotes.
export function realunitQuotesRoles(): UserRole[] {
  return [...realunitDashboardRoles(), UserRole.SUPPORT];
}

// The roles of the staff actions the API keeps from the RealUnit role in either position of its switch: the payment
// confirmation of a quote (PUT realunit/admin/quotes/:id/confirm-payment), the manual prize of a relation
// (POST realunit/referral/admin/relations/:id/manual-prize) and the retry of a prize payout
// (PUT realunit/referral/admin/payouts/:id/retry, which the app does not offer). The API also admits SuperAdmin, which
// this app covers with Admin (CONTRIBUTING.md, "Staff screens").
export const REALUNIT_PRIVILEGED_ROLES: readonly UserRole[] = [UserRole.ADMIN, UserRole.COMPLIANCE];

export function isRealunitPrivilegedRole(role: string | undefined): boolean {
  return role != null && (REALUNIT_PRIVILEGED_ROLES as readonly string[]).includes(role);
}
