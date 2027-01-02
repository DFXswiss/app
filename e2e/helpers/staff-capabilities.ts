// What the API answers a staff session of a role in the mocked GET /v2/user (capabilities) and GET support/:id
// (permissions) of the gate specs. The staff guards, the staff menu links and the staff actions read only these
// answers (src/util/staff-action-capability.util.ts) and deny whatever is missing, so a mock without them sends the
// staff page away or hides its actions. The values come from the unit-test fixture of the same answers
// (src/__fixtures__/staff-capabilities.ts: every switch of the staff endpoints on), so both kinds of tests stand in for
// the same API.
import { accountPermissionsForRole, staffCapabilitiesForRole } from '../../src/__fixtures__/staff-capabilities';

export { accountPermissionsForRole, staffCapabilitiesForRole };

// The app counts a user only when its accountId is the account of the session (src/contexts/session-user.context.tsx);
// any other answer is a failed load, and the staff guards send the page away.
type StaffUser = { accountId: number; capabilities?: object };

// The mocked user with the staff capabilities of the role added; capabilities the mock already names (for example the
// RealUnit ones) stay and win over the role's. The user names the `account` of its session token as accountId: no check
// reads the types of the specs, so a user without it is refused here and not only by the type.
export function withStaffCapabilities<T extends StaffUser>(
  user: T,
  role: string | undefined,
): T & { capabilities: Record<string, unknown> } {
  if (typeof user.accountId !== 'number') {
    throw new Error('The mocked staff user needs the account of its session token as accountId');
  }
  return { ...user, capabilities: { ...staffCapabilitiesForRole(role), ...user.capabilities } };
}

// The KYC level from which the API counts an account's onboarding as complete (backend account access rules); a
// negative level is no onboarding either.
const ONBOARDING_COMPLETE_KYC_LEVEL = 50;

// The account types whose linked organization row the API offers to edit.
const ORGANIZATION_ACCOUNT_TYPES = ['Organization', 'SoleProprietorship'];

export type StaffAccount = { kycLevel: number; accountType?: string; organization?: unknown };

// The permissions of a mocked GET support/:id answer with the staff actions of the role on the account of the fixture
// added; permissions the mock already names stay and win over the role's. As the API decides it, a provisional
// approval or VIP granted now takes effect only while the account's onboarding is incomplete (KYC level 0 to 49,
// accountAccessApplies), and organization fields are offered only on an Organization or SoleProprietorship account
// with a linked organization.
export function withAccountPermissions<T extends object>(
  permissions: T,
  role: string | undefined,
  account: StaffAccount,
): T {
  const forRole = accountPermissionsForRole(role);
  const onboardingIncomplete = account.kycLevel >= 0 && account.kycLevel < ONBOARDING_COMPLETE_KYC_LEVEL;
  const linkedOrganization =
    account.accountType !== undefined &&
    ORGANIZATION_ACCOUNT_TYPES.includes(account.accountType) &&
    !!account.organization;
  return {
    ...forRole,
    accountAccessApplies: forRole.accountAccessApplies === true && onboardingIncomplete,
    editableOrganizationFields: linkedOrganization ? forRole.editableOrganizationFields : [],
    ...permissions,
  };
}
