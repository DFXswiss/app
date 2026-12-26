import {
  apiRejectionCode,
  BankAccountRejectionCode,
  BlockedBankRejection,
  findKnownRejection,
  isApiRejection,
  KnownRejectionType,
} from '../util/known-rejections';

describe('apiRejectionCode', () => {
  it('reads the code of a thrown API refusal', () => {
    expect(apiRejectionCode(Object.assign(new Error('BIC not allowed'), { code: 'BIC_NOT_ALLOWED' }))).toBe(
      'BIC_NOT_ALLOWED',
    );
    expect(apiRejectionCode({ statusCode: 400, message: 'x', code: 'MULTI_ACCOUNT_IBAN' })).toBe('MULTI_ACCOUNT_IBAN');
  });

  it.each([new Error('BIC not allowed'), { code: 7 }, {}, null, undefined, 'offline', 42])(
    'reads no code from %p',
    (error) => {
      expect(apiRejectionCode(error)).toBeUndefined();
    },
  );
});

describe('findKnownRejection', () => {
  it('matches the character-set validation error inside a comma-joined message', () => {
    expect(
      findKnownRejection(
        'firstName must only contain characters permitted in Swiss payment systems,lastName must only contain characters permitted in Swiss payment systems',
      )?.hint,
    ).toMatch(/^Your name or address contains characters/);
  });

  it('matches the blocked bank of the IBAN validation error, which carries no code', () => {
    expect(findKnownRejection('iban BIC not allowed')).toBe(BlockedBankRejection);
    expect(findKnownRejection('beneficiaryIban BIC not allowed')).toBe(BlockedBankRejection);
  });

  it('matches the blocked bank by the code BIC_NOT_ALLOWED, whatever the message says', () => {
    expect(findKnownRejection('reworded', 'BIC_NOT_ALLOWED')).toBe(BlockedBankRejection);
  });

  it('does not match the coded blocked-bank refusal by its message when the code is missing', () => {
    expect(findKnownRejection('BIC not allowed')).toBeUndefined();
  });

  it('does not match a validation text when the refusal has a code', () => {
    expect(findKnownRejection('iban BIC not allowed', 'MULTI_ACCOUNT_IBAN')).toBeUndefined();
    expect(
      findKnownRejection('name must only contain characters permitted in Swiss payment systems', 'Other'),
    ).toBeUndefined();
  });

  it('returns undefined for unknown messages', () => {
    expect(findKnownRejection('boom')).toBeUndefined();
    expect(findKnownRejection('')).toBeUndefined();
    expect(findKnownRejection('boom', 'Other')).toBeUndefined();
  });

  it('names the report type', () => {
    expect(KnownRejectionType).toBe('KnownRejection');
  });
});

describe('isApiRejection', () => {
  const code = BankAccountRejectionCode.MULTI_ACCOUNT_IBAN;

  it('decides on the code only', () => {
    expect(isApiRejection({ code, message: 'reworded' }, code)).toBe(true);
    expect(isApiRejection({ code: 'Other', message: 'Multi-account IBANs not allowed' }, code)).toBe(false);
  });

  it('is false for a refusal without a code, whatever its message says', () => {
    expect(isApiRejection({ message: 'Multi-account IBANs not allowed' }, code)).toBe(false);
    expect(isApiRejection({ code: '', message: 'MultiAccountIban not allowed' }, code)).toBe(false);
    expect(isApiRejection({}, code)).toBe(false);
    expect(isApiRejection(undefined, code)).toBe(false);
  });

  it('names the codes of the API', () => {
    expect(BankAccountRejectionCode).toEqual({
      MULTI_ACCOUNT_IBAN: 'MULTI_ACCOUNT_IBAN',
      KYC_ONLY_ACCOUNT: 'KYC_ONLY_ACCOUNT',
      BIC_NOT_ALLOWED: 'BIC_NOT_ALLOWED',
    });
  });
});
