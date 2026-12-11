// The reader of the API's onboarding-fee capabilities: it passes the API's three booleans on and
// treats a missing user, a missing capabilities object, a missing flag or a non-boolean value as false.

import { onboardingFeeCapabilities } from 'src/util/onboarding-fee-capability.util';

const none = {
  canManagePartnerOnboardingFee: false,
  partnerOnboardingFeeAttributesToCaller: false,
  canManageAccountOnboardingFee: false,
};

describe('onboardingFeeCapabilities', () => {
  it('passes on the flags of a Partner-like caller', () => {
    const user = {
      capabilities: { canManagePartnerOnboardingFee: true, partnerOnboardingFeeAttributesToCaller: true },
    };
    expect(onboardingFeeCapabilities(user)).toEqual({
      ...none,
      canManagePartnerOnboardingFee: true,
      partnerOnboardingFeeAttributesToCaller: true,
    });
  });

  it('passes on the flags of an Admin-like caller', () => {
    const user = {
      capabilities: {
        canManagePartnerOnboardingFee: true,
        partnerOnboardingFeeAttributesToCaller: false,
        canManageAccountOnboardingFee: true,
      },
    };
    expect(onboardingFeeCapabilities(user)).toEqual({
      canManagePartnerOnboardingFee: true,
      partnerOnboardingFeeAttributesToCaller: false,
      canManageAccountOnboardingFee: true,
    });
  });

  it('passes on flags that are false', () => {
    const user = {
      capabilities: {
        canManagePartnerOnboardingFee: false,
        partnerOnboardingFeeAttributesToCaller: false,
        canManageAccountOnboardingFee: false,
      },
    };
    expect(onboardingFeeCapabilities(user)).toEqual(none);
  });

  it.each([
    ['no user', undefined],
    ['a user without capabilities (older API)', { accountId: 1 }],
    ['capabilities without the flags', { capabilities: {} }],
    [
      'flags that are not booleans',
      {
        capabilities: {
          canManagePartnerOnboardingFee: 'yes',
          partnerOnboardingFeeAttributesToCaller: 1,
          canManageAccountOnboardingFee: 'true',
        },
      },
    ],
    [
      'the former capability objects',
      {
        capabilities: {
          partnerOnboardingFee: { available: true, attributesCustomerToCaller: true },
          accountOnboardingFee: { available: true },
        },
      },
    ],
  ])('treats %s as false', (_label, user) => {
    expect(onboardingFeeCapabilities(user)).toEqual(none);
  });
});
