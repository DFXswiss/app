import {
  BankAccountRejectionCode,
  BlockedBankRejection,
  findKnownRejection,
  isApiRejection,
  KnownRejectionType,
} from '../util/known-rejections';

describe('findKnownRejection', () => {
  it('matches the character-set rejection inside a comma-joined message', () => {
    expect(
      findKnownRejection(
        'firstName must only contain characters permitted in Swiss payment systems,lastName must only contain characters permitted in Swiss payment systems',
      )?.hint,
    ).toMatch(/^Your name or address contains characters/);
  });

  it.each(['BIC not allowed', 'iban BIC not allowed'])('matches the blocked bank in "%s"', (message) => {
    expect(findKnownRejection(message)).toBe(BlockedBankRejection);
  });

  it('matches the blocked bank by the code BicNotAllowed, whatever the message says', () => {
    expect(findKnownRejection('reworded', 'BicNotAllowed')).toBe(BlockedBankRejection);
  });

  it('does not match the blocked bank by its message when another code is sent', () => {
    expect(findKnownRejection('BIC not allowed', 'MultiAccountIban')).toBeUndefined();
  });

  it('matches the character-set rejection by its message, which carries no code', () => {
    expect(findKnownRejection('name must only contain characters permitted in Swiss payment systems')?.hint).toMatch(
      /^Your name or address contains characters/,
    );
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

  it('decides on the code when the refusal has one', () => {
    expect(isApiRejection({ code, message: 'reworded' }, code, 'Multi-account IBAN')).toBe(true);
    expect(isApiRejection({ code: 'Other', message: 'Multi-account IBAN' }, code, 'Multi-account IBAN')).toBe(false);
  });

  it('reads the message of a refusal without a code', () => {
    expect(isApiRejection({ message: 'Multi-account IBANs not allowed' }, code, 'Multi-account IBAN')).toBe(true);
    expect(isApiRejection({ message: 'Invalid IBAN' }, code, 'Multi-account IBAN')).toBe(false);
    expect(isApiRejection({ code: '', message: 'Multi-account IBAN' }, code, 'Multi-account IBAN')).toBe(true);
  });

  it('is false for no refusal and for one without code and message', () => {
    expect(isApiRejection(undefined, code, 'Multi-account IBAN')).toBe(false);
    expect(isApiRejection({}, code, 'Multi-account IBAN')).toBe(false);
  });

  it('names the codes of the API', () => {
    expect(BankAccountRejectionCode).toEqual({
      MULTI_ACCOUNT_IBAN: 'MultiAccountIban',
      KYC_ONLY_ACCOUNT: 'KycOnlyAccount',
      BIC_NOT_ALLOWED: 'BicNotAllowed',
    });
  });
});
