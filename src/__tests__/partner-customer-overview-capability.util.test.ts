// The reader of the API's partner customer overview capability: it passes the API's boolean on and treats a missing
// user, a missing capabilities object, a missing flag or a non-boolean value as false.

import { partnerCustomerOverviewCapability } from 'src/util/partner-customer-overview-capability.util';

describe('partnerCustomerOverviewCapability', () => {
  it('passes on a granted capability', () => {
    expect(partnerCustomerOverviewCapability({ capabilities: { canViewPartnerCustomerOverview: true } })).toBe(true);
  });

  it('passes on a refused capability', () => {
    expect(partnerCustomerOverviewCapability({ capabilities: { canViewPartnerCustomerOverview: false } })).toBe(false);
  });

  it('does not derive the overview from the onboarding-fee capabilities', () => {
    const user = {
      capabilities: { canManagePartnerOnboardingFee: true, partnerOnboardingFeeAttributesToCaller: true },
    };
    expect(partnerCustomerOverviewCapability(user)).toBe(false);
  });

  it.each([
    ['no user', undefined],
    ['a user without capabilities (older API)', { accountId: 1 }],
    ['capabilities without the flag', { capabilities: {} }],
    ['a flag that is not a boolean', { capabilities: { canViewPartnerCustomerOverview: 'true' } }],
    ['a flag that is a number', { capabilities: { canViewPartnerCustomerOverview: 1 } }],
  ])('treats %s as false', (_label, user) => {
    expect(partnerCustomerOverviewCapability(user)).toBe(false);
  });
});
