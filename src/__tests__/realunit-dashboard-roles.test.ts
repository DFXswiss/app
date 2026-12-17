import { UserRole } from '@dfx.swiss/react';
import { FeatureFlags } from 'src/config/feature-flags';
import {
  isRealunitPrivilegedRole,
  REALUNIT_PRIVILEGED_ROLES,
  realUnitStaffRoleAccessOn,
  realunitDashboardRoles,
  realunitQuotesRoles,
} from 'src/config/realunit-dashboard-roles';

// The RealUnit dashboard admits DFX internal staff, and RealUnit's own role while the switch realUnitStaffRoleAccess
// is on. Each case sets the switch itself, so the result does not depend on the value a configuration file gives it.
describe('RealUnit dashboard roles', () => {
  const original = FeatureFlags.realUnitStaffRoleAccess;
  afterEach(() => {
    FeatureFlags.realUnitStaffRoleAccess = original;
    delete window.__dfxRealUnitStaffRoleAccessOff;
  });

  describe('realUnitStaffRoleAccessOn', () => {
    it('is off while the switch is off, also without the override', () => {
      FeatureFlags.realUnitStaffRoleAccess = false;
      expect(realUnitStaffRoleAccessOn('production', 'prd')).toBe(false);
      expect(realUnitStaffRoleAccessOn('development', 'loc')).toBe(false);
    });

    it('is on while the switch is on and no override is set', () => {
      FeatureFlags.realUnitStaffRoleAccess = true;
      expect(realUnitStaffRoleAccessOn('production', 'prd')).toBe(true);
      expect(realUnitStaffRoleAccessOn('production', 'test')).toBe(true);
      expect(realUnitStaffRoleAccessOn('development', 'loc')).toBe(true);
      expect(realUnitStaffRoleAccessOn()).toBe(true);
    });

    it('reads the override only in a development build or a build of the test switch set', () => {
      FeatureFlags.realUnitStaffRoleAccess = true;
      window.__dfxRealUnitStaffRoleAccessOff = true;
      expect(realUnitStaffRoleAccessOn('development', 'loc')).toBe(false);
      expect(realUnitStaffRoleAccessOn('test', 'loc')).toBe(false);
      expect(realUnitStaffRoleAccessOn('production', 'test')).toBe(false);
      // A shipped build ignores it.
      expect(realUnitStaffRoleAccessOn('production', 'prd')).toBe(true);
      expect(realUnitStaffRoleAccessOn('production', 'stg')).toBe(true);
      expect(realUnitStaffRoleAccessOn('production', 'dev')).toBe(true);
    });

    it('takes only true as the override', () => {
      FeatureFlags.realUnitStaffRoleAccess = true;
      (window as unknown as { __dfxRealUnitStaffRoleAccessOff: unknown }).__dfxRealUnitStaffRoleAccessOff = 'true';
      expect(realUnitStaffRoleAccessOn('development', 'loc')).toBe(true);
    });

    it('never switches the RealUnit role on: the override cannot turn a switch that is off on', () => {
      FeatureFlags.realUnitStaffRoleAccess = false;
      window.__dfxRealUnitStaffRoleAccessOff = false;
      expect(realUnitStaffRoleAccessOn('development', 'test')).toBe(false);
    });
  });

  it('leaves the RealUnit role out of the dashboard and the pending quotes while the override is set', () => {
    // Jest runs NODE_ENV test, where the override is read.
    FeatureFlags.realUnitStaffRoleAccess = true;
    window.__dfxRealUnitStaffRoleAccessOff = true;
    expect(realunitDashboardRoles()).toEqual([UserRole.ADMIN, UserRole.COMPLIANCE]);
    expect(realunitQuotesRoles()).toEqual([UserRole.ADMIN, UserRole.COMPLIANCE, UserRole.SUPPORT]);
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
