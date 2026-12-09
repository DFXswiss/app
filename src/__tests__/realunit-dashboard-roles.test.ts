import { UserRole } from '@dfx.swiss/react';
import { REALUNIT_DASHBOARD_ROLES, REALUNIT_QUOTES_ROLES } from 'src/config/realunit-dashboard-roles';

// The RealUnit dashboard is for DFX internal staff only. RealUnit's own role comes back by adding it to
// REALUNIT_DASHBOARD_ROLES; until then this test pins that it is left out everywhere.
describe('RealUnit dashboard roles', () => {
  it('admits Admin and Compliance to the dashboard, and not the RealUnit role', () => {
    expect(REALUNIT_DASHBOARD_ROLES).toEqual([UserRole.ADMIN, UserRole.COMPLIANCE]);
    expect(REALUNIT_DASHBOARD_ROLES).not.toContain(UserRole.REALUNIT);
  });

  it('admits Support to the pending quotes in addition, and not the RealUnit role', () => {
    expect(REALUNIT_QUOTES_ROLES).toEqual([UserRole.ADMIN, UserRole.COMPLIANCE, UserRole.SUPPORT]);
    expect(REALUNIT_QUOTES_ROLES).not.toContain(UserRole.REALUNIT);
  });
});
