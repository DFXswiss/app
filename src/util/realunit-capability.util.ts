// The API decides what the session may do on the RealUnit staff dashboard and returns it in the capabilities of every
// UserV2 answer (GET /v2/user; DFXswiss/backend, src/shared/auth/realunit-staff-capabilities.ts). The app renders the
// dashboard, its menu entry, its tabs, the landing after the staff sign-in, the payment confirmation, the manual prize
// and the transfer cost limits from these values alone and keeps no role list, switch or prerequisite of its own. The
// SDK's User type does not declare the fields yet, and an older API leaves them out: the reader below treats a missing
// or malformed value as "not available, nothing to show" (fail closed). The API's routes stay the authority: a value
// the app renders too generously still meets the route's 403.

// The prerequisite the API names for a staff area whose role is admitted: the staff KYC clearance of the own account,
// which /staff-kyc-required explains and starts. A value the app does not know is treated like no prerequisite.
export enum RealunitStaffPrerequisite {
  STAFF_KYC = 'StaffKyc',
}

export interface RealunitStaffArea {
  available: boolean;
  missingPrerequisite?: RealunitStaffPrerequisite;
}

export interface RealunitCapabilities {
  // the dashboard: overview, treasury, insights, holders, received transactions, support, compliance, promo codes and
  // referrals
  dashboard: RealunitStaffArea;
  // the pending transactions (quotes)
  quotes: RealunitStaffArea;
  // the payment confirmation of a quote
  canConfirmPayment: boolean;
  // the manual prize of a referral relation
  canGrantManualPrize: boolean;
  // reading and setting the transfer cost limits of the treasury
  canManageTransferCostLimits: boolean;
}

export type RealunitArea = 'dashboard' | 'quotes';

const KNOWN_PREREQUISITES: readonly string[] = Object.values(RealunitStaffPrerequisite);

function readArea(value: unknown): RealunitStaffArea {
  const area = value as { available?: unknown; missingPrerequisite?: unknown } | null | undefined;
  if (area?.available === true) return { available: true };
  const prerequisite = area?.missingPrerequisite;
  return typeof prerequisite === 'string' && KNOWN_PREREQUISITES.includes(prerequisite)
    ? { available: false, missingPrerequisite: prerequisite as RealunitStaffPrerequisite }
    : { available: false };
}

export function realunitCapabilities(user: object | undefined): RealunitCapabilities {
  const capabilities = (user as { capabilities?: Record<string, unknown> } | undefined)?.capabilities;
  return {
    dashboard: readArea(capabilities?.realUnitStaffDashboard),
    quotes: readArea(capabilities?.realUnitQuotes),
    canConfirmPayment: capabilities?.canConfirmRealUnitPayment === true,
    canGrantManualPrize: capabilities?.canGrantRealUnitManualPrize === true,
    canManageTransferCostLimits: capabilities?.canManageRealUnitTransferCostLimits === true,
  };
}

// Whether the area belongs in the navigation: available, or held back only by a prerequisite the person can complete
// (the area stays discoverable and leads there).
export function isRealunitAreaVisible(area: RealunitStaffArea): boolean {
  return area.available || area.missingPrerequisite !== undefined;
}
