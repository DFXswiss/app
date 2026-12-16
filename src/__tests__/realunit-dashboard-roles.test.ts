import { UserRole } from '@dfx.swiss/react';
import { FeatureFlags } from 'src/config/feature-flags';
import {
  isRealunitPrivilegedRole,
  REALUNIT_PRIVILEGED_ROLES,
  realunitDashboardRoles,
  realunitQuotesRoles,
} from 'src/config/realunit-dashboard-roles';

// The RealUnit dashboard admits DFX internal staff, and RealUnit's own role while the switch realUnitStaffRoleAccess
// is on. Each case sets the switch itself, so the result does not depend on the value a configuration file gives it.
describe('RealUnit dashboard roles', () => {
  const original = FeatureFlags.realUnitStaffRoleAccess;
  afterEach(() => {
    FeatureFlags.realUnitStaffRoleAccess = original;
  });

  it('admits Admin and Compliance to the dashboard, and not the RealUnit role, while the switch is off', () => {
    FeatureFlags.realUnitStaffRoleAccess = false;
    expect(realunitDashboardRoles()).toEqual([UserRole.ADMIN, UserRole.COMPLIANCE]);
    expect(realunitQuotesRoles()).toEqual([UserRole.ADMIN, UserRole.COMPLIANCE, UserRole.SUPPORT]);
  });

  it('admits the RealUnit role to the dashboard and the pending quotes while the switch is on', () => {
    FeatureFlags.realUnitStaffRoleAccess = true;
    expect(realunitDashboardRoles()).toEqual([UserRole.ADMIN, UserRole.COMPLIANCE, UserRole.REALUNIT]);
    expect(realunitQuotesRoles()).toEqual([UserRole.ADMIN, UserRole.COMPLIANCE, UserRole.REALUNIT, UserRole.SUPPORT]);
  });

  it('follows the switch at each call, not at import', () => {
    FeatureFlags.realUnitStaffRoleAccess = true;
    expect(realunitDashboardRoles()).toContain(UserRole.REALUNIT);
    FeatureFlags.realUnitStaffRoleAccess = false;
    expect(realunitDashboardRoles()).not.toContain(UserRole.REALUNIT);
    expect(realunitQuotesRoles()).not.toContain(UserRole.REALUNIT);
  });

  it('hands out a fresh list, so a caller cannot change the roles of the next one', () => {
    FeatureFlags.realUnitStaffRoleAccess = false;
    realunitDashboardRoles().push(UserRole.REALUNIT);
    expect(realunitDashboardRoles()).not.toContain(UserRole.REALUNIT);
  });

  it.each([true, false])('keeps the privileged actions with Admin and Compliance (switch on: %p)', (on) => {
    FeatureFlags.realUnitStaffRoleAccess = on;
    expect(REALUNIT_PRIVILEGED_ROLES).toEqual([UserRole.ADMIN, UserRole.COMPLIANCE]);
    expect(isRealunitPrivilegedRole(UserRole.ADMIN)).toBe(true);
    expect(isRealunitPrivilegedRole(UserRole.COMPLIANCE)).toBe(true);
    expect(isRealunitPrivilegedRole(UserRole.REALUNIT)).toBe(false);
    expect(isRealunitPrivilegedRole(UserRole.SUPPORT)).toBe(false);
    expect(isRealunitPrivilegedRole(undefined)).toBe(false);
  });
});
