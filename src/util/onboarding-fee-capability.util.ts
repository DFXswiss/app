// The API decides who may use the onboarding-fee endpoints and returns that decision as plain
// booleans in the capabilities of every UserV2 answer (GET /v2/user and the other UserV2 responses).
// The SDK's User type does not declare these optional fields yet, and an older API leaves them out;
// the reader below only reads them and treats a missing or non-boolean value as false. The app keeps
// no role list of its own for this feature.

export interface OnboardingFeeCapabilities {
  // The caller may use PUT/DELETE /v1/partner/onboardingFee.
  canManagePartnerOnboardingFee: boolean;
  // An assignment through those endpoints attributes the customer to the caller's own referral code.
  partnerOnboardingFeeAttributesToCaller: boolean;
  // The caller may use PUT/DELETE /v1/userData/:id/onboardingFee.
  canManageAccountOnboardingFee: boolean;
}

type CapabilityFlags = Partial<Record<keyof OnboardingFeeCapabilities, unknown>>;

export function onboardingFeeCapabilities(user: object | undefined): OnboardingFeeCapabilities {
  const capabilities = (user as { capabilities?: CapabilityFlags } | undefined)?.capabilities;
  return {
    canManagePartnerOnboardingFee: capabilities?.canManagePartnerOnboardingFee === true,
    partnerOnboardingFeeAttributesToCaller: capabilities?.partnerOnboardingFeeAttributesToCaller === true,
    canManageAccountOnboardingFee: capabilities?.canManageAccountOnboardingFee === true,
  };
}
