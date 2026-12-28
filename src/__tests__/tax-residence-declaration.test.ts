// The account type a tax self-certification was made for, read from the result of the KYC step TaxResidence.

import { declaredAccountType } from 'src/util/tax-residence-declaration';

describe('declaredAccountType', () => {
  it.each([
    ['Personal', '{"accountType":"Personal","confirmed":true}'],
    ['Organization', '{"accountType":"Organization"}'],
    ['SoleProprietorship', '{"accountType":"SoleProprietorship"}'],
  ])('reads %s', (type, result) => {
    expect(declaredAccountType(result)).toBe(type);
  });

  it.each([
    ['no result', undefined],
    ['an empty result', ''],
    ['a result that is no JSON', 'not json'],
    ['a JSON null', 'null'],
    ['a result without an account type', '{"confirmed":true}'],
    ['an empty account type', '{"accountType":""}'],
    ['an account type that is no text', '{"accountType":3}'],
  ])('names none for %s', (_case, result) => {
    expect(declaredAccountType(result)).toBeUndefined();
  });
});
