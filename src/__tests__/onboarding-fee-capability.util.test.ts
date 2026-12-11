// The readers of the API's onboarding-fee capabilities: they pass the API's decision on and treat a
// missing user, a missing capabilities object, a missing capability or a missing flag as not available.

import {
  accountOnboardingFeeCapability,
  partnerOnboardingFeeCapability,
} from 'src/util/onboarding-fee-capability.util';

describe('partnerOnboardingFeeCapability', () => {
  it('passes on a capability that attributes the customer to the caller', () => {
    const user = { capabilities: { partnerOnboardingFee: { available: true, attributesCustomerToCaller: true } } };
    expect(partnerOnboardingFeeCapability(user)).toEqual({ available: true, attributesCustomerToCaller: true });
  });

  it('passes on a capability that does not attribute the customer', () => {
    const user = { capabilities: { partnerOnboardingFee: { available: true, attributesCustomerToCaller: false } } };
    expect(partnerOnboardingFeeCapability(user)).toEqual({ available: true, attributesCustomerToCaller: false });
  });

  it('passes on a capability that is not available', () => {
    const user = { capabilities: { partnerOnboardingFee: { available: false, attributesCustomerToCaller: true } } };
    expect(partnerOnboardingFeeCapability(user)).toEqual({ available: false, attributesCustomerToCaller: true });
  });

  it.each([
    ['no user', undefined],
    ['a user without capabilities (older API)', { accountId: 1 }],
    ['capabilities without the field', { capabilities: {} }],
    ['a capability without flags', { capabilities: { partnerOnboardingFee: {} } }],
    ['flags that are not booleans', { capabilities: { partnerOnboardingFee: { available: 'yes', attributesCustomerToCaller: 1 } } }],
  ])('treats %s as not available', (_label, user) => {
    expect(partnerOnboardingFeeCapability(user)).toEqual({ available: false, attributesCustomerToCaller: false });
  });
});

describe('accountOnboardingFeeCapability', () => {
  it('passes on an available capability', () => {
    expect(accountOnboardingFeeCapability({ capabilities: { accountOnboardingFee: { available: true } } })).toEqual({
      available: true,
    });
  });

  it.each([
    ['a capability that is not available', { capabilities: { accountOnboardingFee: { available: false } } }],
    ['no user', undefined],
    ['a user without capabilities (older API)', { accountId: 1 }],
    ['capabilities without the field', { capabilities: { partnerOnboardingFee: { available: true } } }],
    ['a capability without the flag', { capabilities: { accountOnboardingFee: {} } }],
  ])('treats %s as not available', (_label, user) => {
    expect(accountOnboardingFeeCapability(user)).toEqual({ available: false });
  });
});
