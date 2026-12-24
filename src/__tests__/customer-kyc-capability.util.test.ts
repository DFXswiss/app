import {
  customerKycCapabilities,
  isMissing,
  kycDataFacts,
  MissingPrerequisite,
  sessionCustomer,
} from 'src/util/customer-kyc-capability.util';

describe('customerKycCapabilities', () => {
  it('reads every capability the API sends', () => {
    const user = {
      kyc: { level: 0 },
      capabilities: {
        screeningNoticeRequired: true,
        canRecommend: true,
        createSupportTicket: { available: true },
        requestLimitIncrease: { available: true },
      },
    };

    expect(customerKycCapabilities(user)).toEqual({
      screeningNoticeRequired: true,
      canRecommend: true,
      createSupportTicket: { available: true },
      requestLimitIncrease: { available: true },
    });
  });

  it('keeps the prerequisite the API names for a blocked action', () => {
    const user = {
      capabilities: {
        screeningNoticeRequired: false,
        canRecommend: false,
        createSupportTicket: { available: false, missingPrerequisite: 'Email' },
        requestLimitIncrease: { available: false, missingPrerequisite: 'Kyc' },
      },
    };

    expect(customerKycCapabilities(user)).toEqual({
      screeningNoticeRequired: false,
      canRecommend: false,
      createSupportTicket: { available: false, missingPrerequisite: MissingPrerequisite.EMAIL },
      requestLimitIncrease: { available: false, missingPrerequisite: MissingPrerequisite.KYC },
    });
  });

  it('keeps a blocked action without a prerequisite blocked', () => {
    const result = customerKycCapabilities({ capabilities: { createSupportTicket: { available: false } } });

    expect(result.createSupportTicket).toEqual({ available: false });
  });

  // An API without the fields (rolled back) or a user not loaded yet: no notice, no recommendation section, neither
  // the ticket nor the limit request available, and no prerequisite the API did not name. None of them derives
  // anything from the KYC level.
  it.each([
    ['no user', undefined],
    ['no capabilities', { kyc: { level: 50 } }],
    ['empty capabilities', { kyc: { level: 50 }, capabilities: {} }],
  ])('answers the safe defaults for %s', (_, user) => {
    expect(customerKycCapabilities(user)).toEqual({
      screeningNoticeRequired: false,
      canRecommend: false,
      createSupportTicket: { available: false },
      requestLimitIncrease: { available: false },
    });
  });

  it.each([
    ['a string flag', { screeningNoticeRequired: 'true', canRecommend: 1 }],
    ['null discoverables', { createSupportTicket: null, requestLimitIncrease: null }],
    ['non-boolean availability', { createSupportTicket: { available: 'yes' }, requestLimitIncrease: { available: 1 } }],
  ])('treats %s as missing', (_, capabilities) => {
    expect(customerKycCapabilities({ capabilities })).toEqual({
      screeningNoticeRequired: false,
      canRecommend: false,
      createSupportTicket: { available: false },
      requestLimitIncrease: { available: false },
    });
  });

  it('drops a prerequisite that is no string', () => {
    const result = customerKycCapabilities({
      capabilities: { requestLimitIncrease: { available: false, missingPrerequisite: 3 } },
    });

    expect(result.requestLimitIncrease).toEqual({ available: false });
  });
});

describe('isMissing', () => {
  it('is true only for a blocked action with exactly that prerequisite', () => {
    expect(isMissing({ available: false, missingPrerequisite: 'Email' }, MissingPrerequisite.EMAIL)).toBe(true);
    expect(isMissing({ available: false, missingPrerequisite: 'Kyc' }, MissingPrerequisite.EMAIL)).toBe(false);
    expect(isMissing({ available: false }, MissingPrerequisite.EMAIL)).toBe(false);
    expect(isMissing({ available: true }, MissingPrerequisite.EMAIL)).toBe(false);
  });
});

describe('sessionCustomer', () => {
  const user = { accountId: 7, capabilities: { createSupportTicket: { available: true } } };

  it('hands out the user of the session account', () => {
    expect(sessionCustomer(user, 7)).toBe(user);
  });

  it.each([
    ['of another account', user, 8],
    ['for a session without an account', user, undefined],
    ['without an account id', { capabilities: {} }, 7],
    ['when there is none', undefined, 7],
  ])('hands out no user %s', (_, held, sessionAccount) => {
    expect(sessionCustomer(held, sessionAccount)).toBeUndefined();
  });
});

describe('kycDataFacts', () => {
  it('reads the facts of a KYC answer', () => {
    expect(kycDataFacts({ kycLevel: 0, contactDataComplete: true, personalDataComplete: false })).toEqual({
      contactDataComplete: true,
      personalDataComplete: false,
    });
    expect(kycDataFacts({ contactDataComplete: true, personalDataComplete: true })).toEqual({
      contactDataComplete: true,
      personalDataComplete: true,
    });
  });

  it.each([
    ['no answer', undefined],
    ['an answer of an older API', { kycLevel: 50 }],
    ['non-boolean facts', { contactDataComplete: 'true', personalDataComplete: 1 }],
  ])('counts %s as not complete, whatever the level', (_, info) => {
    expect(kycDataFacts(info)).toEqual({ contactDataComplete: false, personalDataComplete: false });
  });
});
