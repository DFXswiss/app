import {
  customerKycCapabilities,
  isMissing,
  kycConnectionCountry,
  kycDataFacts,
  MissingPrerequisite,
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
        canLinkVerifiedAccount: true,
        canCreateSecurityIssue: true,
      },
    };

    expect(customerKycCapabilities(user)).toEqual({
      screeningNoticeRequired: true,
      canRecommend: true,
      createSupportTicket: { available: true },
      requestLimitIncrease: { available: true },
      canLinkVerifiedAccount: true,
      canCreateSecurityIssue: true,
    });
  });

  it('keeps the prerequisite the API names for a blocked action', () => {
    const user = {
      capabilities: {
        screeningNoticeRequired: false,
        canRecommend: false,
        createSupportTicket: { available: false, missingPrerequisite: 'Email' },
        requestLimitIncrease: { available: false, missingPrerequisite: 'Kyc' },
        canLinkVerifiedAccount: false,
      },
    };

    expect(customerKycCapabilities(user)).toEqual({
      screeningNoticeRequired: false,
      canRecommend: false,
      createSupportTicket: { available: false, missingPrerequisite: MissingPrerequisite.EMAIL },
      requestLimitIncrease: { available: false, missingPrerequisite: MissingPrerequisite.KYC },
      canLinkVerifiedAccount: false,
      canCreateSecurityIssue: false,
    });
  });

  it('keeps a blocked action without a prerequisite blocked', () => {
    const result = customerKycCapabilities({ capabilities: { createSupportTicket: { available: false } } });

    expect(result.createSupportTicket).toEqual({ available: false });
  });

  // An API without the fields (rolled back) or a user not loaded yet: no notice, no recommendation section, neither
  // the ticket nor the limit request available, no prerequisite the API did not name, and no link to a verified
  // account. None of them derives anything from the KYC level.
  it.each([
    ['no user', undefined],
    ['no capabilities', { kyc: { level: 50 } }],
    ['no capabilities at level 0', { kyc: { level: 0 } }],
    ['empty capabilities', { kyc: { level: 50 }, capabilities: {} }],
  ])('answers the safe defaults for %s', (_, user) => {
    expect(customerKycCapabilities(user)).toStrictEqual({
      screeningNoticeRequired: false,
      canRecommend: false,
      createSupportTicket: { available: false },
      requestLimitIncrease: { available: false },
      canLinkVerifiedAccount: false,
      canCreateSecurityIssue: false,
    });
  });

  it.each([
    [
      'a string flag',
      {
        screeningNoticeRequired: 'true',
        canRecommend: 1,
        canLinkVerifiedAccount: 'true',
        canCreateSecurityIssue: 'true',
      },
    ],
    ['null discoverables', { createSupportTicket: null, requestLimitIncrease: null, canLinkVerifiedAccount: null }],
    ['non-boolean availability', { createSupportTicket: { available: 'yes' }, requestLimitIncrease: { available: 1 } }],
  ])('treats %s as missing', (_, capabilities) => {
    expect(customerKycCapabilities({ capabilities })).toStrictEqual({
      screeningNoticeRequired: false,
      canRecommend: false,
      createSupportTicket: { available: false },
      requestLimitIncrease: { available: false },
      canLinkVerifiedAccount: false,
      canCreateSecurityIssue: false,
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

describe('kycConnectionCountry', () => {
  it('reads the country of a KYC session answer', () => {
    expect(kycConnectionCountry({ kycLevel: 0, connectionCountry: 'CH' })).toBe('CH');
  });

  it.each([
    ['no answer', undefined],
    ['an answer without the field', { kycLevel: 0 }],
    ['a value that is no string', { connectionCountry: { symbol: 'CH' } }],
  ])('names no country for %s', (_, info) => {
    expect(kycConnectionCountry(info)).toBeUndefined();
  });
});
