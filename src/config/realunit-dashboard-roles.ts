import { UserRole } from '@dfx.swiss/react';

// The roles that see the RealUnit dashboard (/realunit) and its navigation entry: DFX internal staff only. RealUnit's
// own role (UserRole.REALUNIT) is left out until the owner opens the dashboard to RealUnit staff; adding it to this
// list brings back the entry, the pages and the section tabs for that role. The API decides on its own: it admits
// the RealUnit role again once its `realUnit` switch is on, or when RealUnitStaffDashboardRoles there lists it.
export const REALUNIT_DASHBOARD_ROLES: UserRole[] = [UserRole.ADMIN, UserRole.COMPLIANCE];

// The pending quotes also admit Support, as the API does for realunit/admin/quotes.
export const REALUNIT_QUOTES_ROLES: UserRole[] = [...REALUNIT_DASHBOARD_ROLES, UserRole.SUPPORT];
