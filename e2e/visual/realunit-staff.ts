// The RealUnit staff capabilities a mocked `GET /v2/user` answer carries in the RealUnit visual specs. Every /realunit
// route opens only through RealunitAccessGate on these capabilities (CONTRIBUTING.md, "RealUnit staff access comes
// from the API"); a mocked user without them is sent to the root, so the screen under test never renders. The values
// follow what DFXswiss/backend (src/shared/auth/realunit-staff-capabilities.ts) answers a proven staff session with
// its staff KYC clearance, as e2e-stack/specs/realunit.spec.ts and docs/test-architecture.md describe them: Admin is
// granted the dashboard, the pending transactions, the payment confirmation, the manual prize and, as from an API with
// its product switch realUnit on, the transfer cost limits; Support only the pending transactions, without the payment
// confirmation.

export type RealunitStaffRole = 'Admin' | 'Support';

export interface RealunitStaffCapabilities {
  realUnitStaffDashboard: { available: boolean };
  realUnitQuotes: { available: boolean };
  canConfirmRealUnitPayment: boolean;
  canGrantRealUnitManualPrize: boolean;
  canManageRealUnitTransferCostLimits: boolean;
}

export function realunitStaffCapabilities(role: RealunitStaffRole): RealunitStaffCapabilities {
  const admin = role === 'Admin';
  return {
    realUnitStaffDashboard: { available: admin },
    realUnitQuotes: { available: true },
    canConfirmRealUnitPayment: admin,
    canGrantRealUnitManualPrize: admin,
    canManageRealUnitTransferCostLimits: admin,
  };
}
