// What the API answers a staff session of a role in the mocked GET /v2/user (capabilities) and GET support/:id
// (permissions) of the gate specs. The staff guards, the staff menu links and the staff actions read only these
// answers (src/util/staff-action-capability.util.ts) and deny whatever is missing, so a mock without them sends the
// staff page away or hides its actions. The values come from the unit-test fixture of the same answers
// (src/__fixtures__/staff-capabilities.ts: every switch of the staff endpoints on), so both kinds of tests stand in for
// the same API.
import { accountPermissionsForRole, staffCapabilitiesForRole } from '../../src/__fixtures__/staff-capabilities';

export { accountPermissionsForRole, staffCapabilitiesForRole };

type WithCapabilities = { capabilities?: Record<string, unknown> };

// The mocked user with the staff capabilities of the role added; capabilities the mock already names (for example the
// RealUnit ones) stay and win over the role's.
export function withStaffCapabilities<T extends object>(
  user: T,
  role: string | undefined,
): T & { capabilities: Record<string, unknown> } {
  const own = (user as WithCapabilities).capabilities ?? {};
  return { ...user, capabilities: { ...staffCapabilitiesForRole(role), ...own } };
}

// The KYC level from which the API counts an account's onboarding as complete (backend account access rules).
const ONBOARDING_COMPLETE_KYC_LEVEL = 50;

// The permissions of a mocked GET support/:id answer with the staff actions of the role on the account of the fixture
// added; permissions the mock already names stay and win over the role's. A provisional approval or VIP granted now
// takes effect only while the account's onboarding is incomplete (accountAccessApplies), as the API decides it.
export function withAccountPermissions<T extends object>(
  permissions: T,
  role: string | undefined,
  account: { kycLevel: number },
): T {
  const forRole = accountPermissionsForRole(role);
  const applies = forRole.accountAccessApplies === true && account.kycLevel < ONBOARDING_COMPLETE_KYC_LEVEL;
  return { ...forRole, accountAccessApplies: applies, ...permissions };
}
