// The API decides who may use the onboarding-fee endpoints and returns that decision in the
// capabilities of every UserV2 answer (GET /v2/user and the other UserV2 responses). The SDK's User
// type does not declare these optional fields yet, and an older API leaves them out; the readers
// below only read them and treat a missing field as not available. The app keeps no role list of its
// own for this feature.

export interface PartnerOnboardingFeeCapability {
  // The caller may use PUT/DELETE /v1/partner/onboardingFee.
  available: boolean;
  // An assignment attributes the customer to the caller's own referral code.
  attributesCustomerToCaller: boolean;
}

export interface AccountOnboardingFeeCapability {
  // The caller may use PUT/DELETE /v1/userData/:id/onboardingFee.
  available: boolean;
}

interface OnboardingFeeCapabilities {
  partnerOnboardingFee?: Partial<PartnerOnboardingFeeCapability>;
  accountOnboardingFee?: Partial<AccountOnboardingFeeCapability>;
}

function capabilitiesOf(user: object | undefined): OnboardingFeeCapabilities | undefined {
  return (user as { capabilities?: OnboardingFeeCapabilities } | undefined)?.capabilities;
}

export function partnerOnboardingFeeCapability(user: object | undefined): PartnerOnboardingFeeCapability {
  const capability = capabilitiesOf(user)?.partnerOnboardingFee;
  return {
    available: capability?.available === true,
    attributesCustomerToCaller: capability?.attributesCustomerToCaller === true,
  };
}

export function accountOnboardingFeeCapability(user: object | undefined): AccountOnboardingFeeCapability {
  return { available: capabilitiesOf(user)?.accountOnboardingFee?.available === true };
}
