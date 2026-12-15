// The rules of the tax self-certification (KYC step TaxResidence) that the form applies before it sends.

jest.mock('@dfx.swiss/react', () => {
  const TaxEntityType = {
    ACTIVE_ENTITY: 'ActiveEntity',
    EXCLUDED_PERSON: 'ExcludedPerson',
    PASSIVE_ENTITY: 'PassiveEntity',
  };
  return {
    MaxTaxResidences: 10,
    MaxControllingPersons: 20,
    MaxTinLength: 64,
    TaxEntityType,
    TaxEntityCriterion: { START_UP: 'StartUp', CENTRAL_BANK: 'CentralBank' },
    TaxEntityCriteria: {
      [TaxEntityType.ACTIVE_ENTITY]: ['StartUp'],
      [TaxEntityType.EXCLUDED_PERSON]: ['CentralBank'],
      [TaxEntityType.PASSIVE_ENTITY]: [],
    },
    ControllingPersonRole: { OWNERSHIP: 'Ownership' },
  };
});

import { Country, TaxEntityCriterion, TaxEntityType } from '@dfx.swiss/react';
import {
  ControllingPersonForm,
  TaxResidenceForm,
  TinError,
  TinRequirement,
  checkTin,
  chosenCountryIds,
  compileTinFormat,
  criteriaOf,
  emptyControllingPerson,
  emptyResidence,
  emptyTaxResidenceForm,
  getApiFindings,
  isTaxResidenceFormComplete,
  isTinAccepted,
  isTinRequired,
  isValidBirthday,
  locateFinding,
  needsCriterion,
  normalizeTin,
  tinFormatPaths,
  tinRequirement,
  toTaxResidenceData,
} from '../util/tax-residence';

function country(id: number, symbol: string, tin: Partial<Country> = {}): Country {
  return {
    id,
    symbol,
    name: symbol,
    locationAllowed: true,
    kycAllowed: true,
    nationalityAllowed: true,
    bankAllowed: true,
    cardAllowed: true,
    cryptoAllowed: true,
    kycOrganizationAllowed: true,
    tinRequired: false,
    tinFormat: null,
    tinFormatDescription: null,
    ...tin,
  } as Country;
}

// Switzerland takes no TIN (a country setting, not a rule of the app); Germany one of 11 digits; France one without a
// format; a country with a rule that cannot be used
const CH = country(1, 'CH');
const DE = country(2, 'DE', { tinRequired: true, tinFormat: '\\d{11}', tinFormatDescription: '11 digits' });
const FR = country(3, 'FR', { tinRequired: true });
const XX = country(4, 'XX', { tinRequired: true, tinFormat: '(a+)+' });

// the three states of an API with tinAccepted (a country setting of the API, not a rule of the app): a voluntary TIN
// with a format, a required one, and none asked; tinAccepted is not in the Country type of the package yet
const withAccepted = (id: number, symbol: string, tin: Partial<Country> & { tinAccepted: boolean }) =>
  country(id, symbol, tin as Partial<Country>);
const VOL = withAccepted(5, 'VO', {
  tinRequired: false,
  tinAccepted: true,
  tinFormat: '\\d{9}',
  tinFormatDescription: '9 digits',
});
const REQ = withAccepted(6, 'RQ', { tinRequired: true, tinAccepted: true, tinFormat: '\\d{9}' });
const NONE = withAccepted(7, 'NO', { tinRequired: false, tinAccepted: false });

const person = (override: Partial<ControllingPersonForm> = {}): ControllingPersonForm => ({
  firstName: ' Ada ',
  lastName: ' Lovelace ',
  street: ' Main Street ',
  houseNumber: ' 1 ',
  zip: ' 8000 ',
  city: ' Zurich ',
  country: CH,
  birthday: '1980-02-29',
  roles: ['Ownership' as never],
  taxResidences: [{ country: DE, tin: '123 456 789 01' }],
  ...override,
});

const individual = (override: Partial<TaxResidenceForm> = {}): TaxResidenceForm => ({
  ...emptyTaxResidenceForm(),
  taxResidences: [{ country: CH }],
  confirmed: true,
  ...override,
});

const INDIVIDUAL = { isOrganization: false, birthdayRequired: false };
const NEEDS_BIRTHDAY = { isOrganization: false, birthdayRequired: true };
const ORGANIZATION = { isOrganization: true, birthdayRequired: false };

describe('TIN rules', () => {
  it('normalises a TIN as the API checks it, without whitespace and keeping the case', () => {
    expect(normalizeTin(' 12 34\t5ab ')).toBe('12345ab');
    expect(normalizeTin(undefined)).toBe('');
  });

  it('compiles a country rule as a whole, case-insensitive pattern', () => {
    const rule = compileTinFormat('[A-Z]{2}\\d{2}') as RegExp;
    expect(rule.test('ab12')).toBe(true);
    expect(rule.test('xab12')).toBe(false);
    expect(compileTinFormat('a|b')?.test('ab')).toBe(false);
  });

  it.each([
    ['digits', '\\d{11}', '12345678901', '1234567890'],
    ['a class with an escape and a range', '[A-Z\\d]{2}\\-\\d', 'a1-2', 'a1_2'],
    ['a negated class', '[^0]\\d', '10', '01'],
    ['an optional group and alternation', '(?:CHE)?\\d{3}|[a-c]+', 'che123', 'chf123'],
    ['a capturing optional group', '(DE)?\\d{2}', '12', 'D12'],
    ['an open count, a lazy quantifier and any character', '\\d{2,}?.\\w*?\\s?\\S\\D\\W', '12x ab-', '1x'],
    ['an escaped slash and dot', '\\d\\/\\d\\.', '1/2.', '1/2x'],
  ])('uses a rule of the grammar of the API: %s', (_case, format, match, mismatch) => {
    const rule = compileTinFormat(format) as RegExp;
    expect(rule).toBeInstanceOf(RegExp);
    expect(rule.test(match)).toBe(true);
    expect(rule.test(mismatch)).toBe(false);
  });

  it('counts the ways a rule can match', () => {
    expect(tinFormatPaths('\\d{11}')).toBe(1);
    expect(tinFormatPaths('a?b|c')).toBe(3);
    expect(tinFormatPaths('(a|b)?c{1,3}')).toBe(12);
    expect(tinFormatPaths('a*')).toBe(65);
    expect(tinFormatPaths('a{2,}')).toBe(65);
    expect(tinFormatPaths('a{1,9999}')).toBe(65);
  });

  it.each([
    ['no rule', null],
    ['an empty rule', ''],
    ['a rule that is no text', 42],
    ['a rule longer than the API takes', 'a'.repeat(257)],
    ['a backreference', '(a)\\1'],
    ['a lookahead', '(?=a)a'],
    ['a lookbehind', '(?<=a)a'],
    ['a named group', '(?<x>a)'],
    ['a repeated group', '(a+)+'],
    ['a repeated group of alternatives', '(a|a)*'],
    ['a repeated group nested deeper', '((a)b)+'],
    ['a counted group', '(ab){2}'],
    ['an anchor', '^\\d+$'],
    ['a word boundary', '\\bA'],
    ['a unicode escape', '\\u0041'],
    ['a quantifier without an item', '*a'],
    ['a quantifier after a quantifier', 'a**'],
    ['an incomplete count', 'a{2'],
    ['a count out of order', 'a{3,2}'],
    ['a count with more than 4 digits', 'a{12345}'],
    ['an unbalanced rule', 'a)|(b'],
    ['an open group', '(a'],
    ['an open class', '['],
    ['an empty class', '[]'],
    ['a range out of order', '[z-a]'],
    ['too many ways to match', '\\d*\\d*\\d*'],
  ])('does not use %s', (_case, format) => {
    expect(compileTinFormat(format as string)).toBeUndefined();
  });

  it('checks a long TIN against a usable rule at once', () => {
    const started = Date.now();
    const rule = compileTinFormat('a*a*b?') as RegExp;
    expect(rule.test('a'.repeat(64) + 'c')).toBe(false);
    expect(Date.now() - started).toBeLessThan(1000);
  });

  it('asks a TIN only where the country takes one', () => {
    expect(isTinRequired(CH)).toBe(false);
    expect(isTinRequired(undefined)).toBe(false);
    expect(isTinRequired(DE)).toBe(true);
  });

  it('checks the TIN of each country by its setting and format', () => {
    expect(checkTin(CH, 'anything')).toBeUndefined();
    expect(checkTin(undefined, undefined)).toBeUndefined();
    expect(checkTin(DE, undefined)).toBe(TinError.REQUIRED);
    expect(checkTin(DE, '   ')).toBe(TinError.REQUIRED);
    expect(checkTin(DE, '1'.repeat(65))).toBe(TinError.TOO_LONG);
    expect(checkTin(DE, '1234567890')).toBe(TinError.FORMAT);
    expect(checkTin(DE, ' 123 456 789 01 ')).toBeUndefined();
    expect(checkTin(FR, 'any value')).toBeUndefined();
    // a rule that cannot be used does not refuse the TIN, as in the API
    expect(checkTin(XX, 'whatever')).toBeUndefined();
  });

  it('tells the three states of a country apart', () => {
    expect(tinRequirement(REQ)).toBe(TinRequirement.REQUIRED);
    expect(tinRequirement(VOL)).toBe(TinRequirement.VOLUNTARY);
    expect(tinRequirement(NONE)).toBe(TinRequirement.NOT_ASKED);
    expect(tinRequirement(undefined)).toBe(TinRequirement.NOT_ASKED);
    expect([isTinAccepted(REQ), isTinAccepted(VOL), isTinAccepted(NONE)]).toEqual([true, true, false]);
    expect([isTinRequired(REQ), isTinRequired(VOL), isTinRequired(NONE)]).toEqual([true, false, false]);
  });

  it('falls back to tinRequired when the API sends no tinAccepted', () => {
    // CH and DE have no tinAccepted: a TIN is taken exactly where it is required, as before
    expect(tinRequirement(CH)).toBe(TinRequirement.NOT_ASKED);
    expect(tinRequirement(DE)).toBe(TinRequirement.REQUIRED);
    expect(isTinAccepted(CH)).toBe(false);
    expect(isTinAccepted(DE)).toBe(true);
    // a required TIN stays required even if an API ever sent tinAccepted false with it
    expect(tinRequirement(withAccepted(8, 'ZZ', { tinRequired: true, tinAccepted: false }))).toBe(
      TinRequirement.REQUIRED,
    );
  });

  it('takes an empty voluntary TIN and checks an entered one by the format', () => {
    expect(checkTin(VOL, undefined)).toBeUndefined();
    expect(checkTin(VOL, '  ')).toBeUndefined();
    expect(checkTin(VOL, '123 456 789')).toBeUndefined();
    expect(checkTin(VOL, '12345678')).toBe(TinError.FORMAT);
    expect(checkTin(VOL, '1'.repeat(65))).toBe(TinError.TOO_LONG);
    expect(checkTin(REQ, '')).toBe(TinError.REQUIRED);
    expect(checkTin(REQ, '12345678')).toBe(TinError.FORMAT);
    expect(checkTin(NONE, 'anything')).toBeUndefined();
  });
});

describe('date of birth', () => {
  const now = new Date('2026-12-15T12:00:00Z');

  it.each(['1900-01-01', '1980-02-29', ' 2026-12-15 '])('takes %s', (value) => {
    expect(isValidBirthday(value, now)).toBe(true);
  });

  it.each([undefined, '', '1980-2-1', '01.02.1980', '1981-02-29', '1980-13-01', '1899-12-31', '2026-12-16'])(
    'refuses %s',
    (value) => {
      expect(isValidBirthday(value, now)).toBe(false);
    },
  );

  it('compares with the current date by default', () => {
    expect(isValidBirthday('1990-05-05')).toBe(true);
  });
});

describe('classification', () => {
  it('offers the criteria of a classification and none for a passive entity', () => {
    expect(criteriaOf(undefined)).toEqual([]);
    expect(criteriaOf(TaxEntityType.ACTIVE_ENTITY)).toEqual(['StartUp']);
    expect(needsCriterion(TaxEntityType.EXCLUDED_PERSON)).toBe(true);
    expect(needsCriterion(TaxEntityType.PASSIVE_ENTITY)).toBe(false);
    expect(needsCriterion(undefined)).toBe(false);
  });
});

describe('lists', () => {
  it('starts empty: one row without a country, no controlling person, not confirmed', () => {
    expect(emptyTaxResidenceForm()).toEqual({
      taxResidences: [{ country: undefined, tin: '' }],
      controllingPersons: [],
      confirmed: false,
    });
    expect(emptyResidence()).toEqual({ country: undefined, tin: '' });
    expect(emptyControllingPerson()).toMatchObject({
      country: undefined,
      roles: [],
      taxResidences: [emptyResidence()],
    });
  });

  it('names the countries chosen in the other rows', () => {
    const rows = [{ country: CH }, {}, { country: DE }];
    expect(chosenCountryIds(rows)).toEqual([1, 2]);
    expect(chosenCountryIds(rows, 2)).toEqual([1]);
    expect(chosenCountryIds(undefined)).toEqual([]);
  });
});

describe('completeness', () => {
  it('needs the confirmation and at least one country', () => {
    expect(isTaxResidenceFormComplete(individual(), INDIVIDUAL)).toBe(true);
    expect(isTaxResidenceFormComplete(individual({ confirmed: false }), INDIVIDUAL)).toBe(false);
    expect(isTaxResidenceFormComplete(individual({ taxResidences: [] }), INDIVIDUAL)).toBe(false);
    expect(isTaxResidenceFormComplete(individual({ taxResidences: [{}] }), INDIVIDUAL)).toBe(false);
  });

  it('takes several countries, each once, with their TINs', () => {
    expect(
      isTaxResidenceFormComplete(
        individual({ taxResidences: [{ country: CH }, { country: DE, tin: '12345678901' }] }),
        INDIVIDUAL,
      ),
    ).toBe(true);
    expect(
      isTaxResidenceFormComplete(individual({ taxResidences: [{ country: CH }, { country: DE }] }), INDIVIDUAL),
    ).toBe(false);
    expect(
      isTaxResidenceFormComplete(individual({ taxResidences: [{ country: CH }, { country: CH }] }), INDIVIDUAL),
    ).toBe(false);
    const eleven = Array.from({ length: 11 }, (_, i) => ({ country: country(100 + i, `C${i}`) }));
    expect(isTaxResidenceFormComplete(individual({ taxResidences: eleven }), INDIVIDUAL)).toBe(false);
  });

  it('completes a voluntary country without a TIN, but not with a TIN out of format', () => {
    const rows = (tin?: string) => individual({ taxResidences: [{ country: VOL, tin }] });
    expect(isTaxResidenceFormComplete(rows(undefined), INDIVIDUAL)).toBe(true);
    expect(isTaxResidenceFormComplete(rows(''), INDIVIDUAL)).toBe(true);
    expect(isTaxResidenceFormComplete(rows('123456789'), INDIVIDUAL)).toBe(true);
    expect(isTaxResidenceFormComplete(rows('12345'), INDIVIDUAL)).toBe(false);
    expect(isTaxResidenceFormComplete(individual({ taxResidences: [{ country: REQ }] }), INDIVIDUAL)).toBe(false);
    expect(isTaxResidenceFormComplete(individual({ taxResidences: [{ country: NONE, tin: 'x' }] }), INDIVIDUAL)).toBe(
      true,
    );
  });

  it('applies the three states to the tax residences of a controlling person', () => {
    const passive = (taxResidences: ControllingPersonForm['taxResidences']) =>
      individual({
        taxResidences: [{ country: VOL }],
        entityType: TaxEntityType.PASSIVE_ENTITY,
        controllingPersons: [person({ taxResidences })],
      });
    expect(isTaxResidenceFormComplete(passive([{ country: VOL }]), ORGANIZATION)).toBe(true);
    expect(isTaxResidenceFormComplete(passive([{ country: VOL, tin: 'abc' }]), ORGANIZATION)).toBe(false);
    expect(isTaxResidenceFormComplete(passive([{ country: REQ, tin: '' }]), ORGANIZATION)).toBe(false);
    expect(isTaxResidenceFormComplete(passive([{ country: NONE }]), ORGANIZATION)).toBe(true);
  });

  it('needs a valid date of birth only where it is asked', () => {
    expect(isTaxResidenceFormComplete(individual(), NEEDS_BIRTHDAY)).toBe(false);
    expect(isTaxResidenceFormComplete(individual({ birthday: '1980-01-01' }), NEEDS_BIRTHDAY)).toBe(true);
  });

  it('needs the classification of an organization and the criterion where it has one', () => {
    expect(isTaxResidenceFormComplete(individual(), ORGANIZATION)).toBe(false);
    expect(isTaxResidenceFormComplete(individual({ entityType: TaxEntityType.ACTIVE_ENTITY }), ORGANIZATION)).toBe(
      false,
    );
    expect(
      isTaxResidenceFormComplete(
        individual({ entityType: TaxEntityType.ACTIVE_ENTITY, entityCriterion: 'CentralBank' as TaxEntityCriterion }),
        ORGANIZATION,
      ),
    ).toBe(false);
    expect(
      isTaxResidenceFormComplete(
        individual({ entityType: TaxEntityType.EXCLUDED_PERSON, entityCriterion: 'CentralBank' as TaxEntityCriterion }),
        ORGANIZATION,
      ),
    ).toBe(true);
  });

  it('needs 1 to 20 complete controlling persons of a passive entity', () => {
    const passive = (controllingPersons: ControllingPersonForm[]) =>
      individual({ entityType: TaxEntityType.PASSIVE_ENTITY, controllingPersons });

    expect(isTaxResidenceFormComplete(passive([person()]), ORGANIZATION)).toBe(true);
    expect(isTaxResidenceFormComplete(passive([]), ORGANIZATION)).toBe(false);
    expect(isTaxResidenceFormComplete({ ...passive([]), controllingPersons: undefined as never }, ORGANIZATION)).toBe(
      false,
    );
    expect(isTaxResidenceFormComplete(passive(Array.from({ length: 21 }, () => person())), ORGANIZATION)).toBe(false);
    expect(isTaxResidenceFormComplete(passive([person({ houseNumber: undefined })]), ORGANIZATION)).toBe(true);

    for (const missing of [
      { firstName: ' ' },
      { lastName: undefined },
      { street: '' },
      { zip: '' },
      { city: '' },
      { country: undefined },
      { birthday: '1980-02-30' },
      { roles: [] },
      { roles: undefined },
      { taxResidences: [{ country: DE }] },
    ]) {
      expect(isTaxResidenceFormComplete(passive([person(missing)]), ORGANIZATION)).toBe(false);
    }
  });
});

describe('request', () => {
  it('sends Switzerland without a TIN and the confirmation', () => {
    expect(
      toTaxResidenceData(individual({ taxResidences: [{ country: CH, tin: 'typed before' }] }), INDIVIDUAL),
    ).toEqual({
      taxResidences: [{ country: { id: 1 } }],
      confirmed: true,
    });
  });

  it('sends the TIN of a foreign country without whitespace, and no TIN where the country takes none', () => {
    const form = individual({ taxResidences: [{ country: CH }, { country: DE, tin: ' 123 456 789 01 ' }] });
    expect(toTaxResidenceData(form, INDIVIDUAL).taxResidences).toEqual([
      { country: { id: 1 } },
      { country: { id: 2 }, tin: '12345678901' },
    ]);
  });

  it('sends a voluntary TIN only when one is entered, never as an empty text', () => {
    const form = individual({
      taxResidences: [
        { country: VOL, tin: '  ' },
        { country: REQ, tin: '123 456 789' },
        { country: NONE, tin: 'typed before' },
      ],
    });
    expect(toTaxResidenceData(form, INDIVIDUAL).taxResidences).toEqual([
      { country: { id: 5 } },
      { country: { id: 6 }, tin: '123456789' },
      { country: { id: 7 } },
    ]);
    expect(
      toTaxResidenceData(individual({ taxResidences: [{ country: VOL, tin: ' 123 456 789 ' }] }), INDIVIDUAL),
    ).toEqual({ taxResidences: [{ country: { id: 5 }, tin: '123456789' }], confirmed: true });
  });

  it('sends the voluntary TINs of an entity and of its controlling persons the same way', () => {
    const passive = individual({
      taxResidences: [{ country: VOL, tin: '987654321' }],
      entityType: TaxEntityType.PASSIVE_ENTITY,
      controllingPersons: [person({ taxResidences: [{ country: VOL }, { country: REQ, tin: '123456789' }] })],
    });
    const data = toTaxResidenceData(passive, ORGANIZATION);
    expect(data.taxResidences).toEqual([{ country: { id: 5 }, tin: '987654321' }]);
    expect(data.controllingPersons?.[0].taxResidences).toEqual([
      { country: { id: 5 } },
      { country: { id: 6 }, tin: '123456789' },
    ]);
  });

  it('sends the date of birth only when it is asked', () => {
    expect(toTaxResidenceData(individual({ birthday: ' 1980-01-01 ' }), NEEDS_BIRTHDAY).birthday).toBe('1980-01-01');
    expect(toTaxResidenceData(individual({ birthday: '1980-01-01' }), INDIVIDUAL).birthday).toBeUndefined();
    expect(toTaxResidenceData(individual({ birthday: '1980-01-01' }), ORGANIZATION).birthday).toBeUndefined();
  });

  it('sends the classification of an organization and only the fields it has', () => {
    const active = individual({
      entityType: TaxEntityType.ACTIVE_ENTITY,
      entityCriterion: 'StartUp' as TaxEntityCriterion,
      controllingPersons: [person()],
    });
    expect(toTaxResidenceData(active, ORGANIZATION)).toEqual({
      taxResidences: [{ country: { id: 1 } }],
      entityType: 'ActiveEntity',
      entityCriterion: 'StartUp',
      confirmed: true,
    });
    // an individual sends no classification, even one left in the form
    expect(toTaxResidenceData(active, INDIVIDUAL)).toEqual({
      taxResidences: [{ country: { id: 1 } }],
      confirmed: true,
    });
  });

  it('sends the controlling persons of a passive entity, trimmed, without a criterion', () => {
    const passive = individual({
      entityType: TaxEntityType.PASSIVE_ENTITY,
      entityCriterion: 'StartUp' as TaxEntityCriterion,
      controllingPersons: [person(), person({ houseNumber: ' ', roles: undefined })],
    });
    const data = toTaxResidenceData(passive, ORGANIZATION);

    expect(data.entityCriterion).toBeUndefined();
    expect(data.controllingPersons).toEqual([
      {
        firstName: 'Ada',
        lastName: 'Lovelace',
        address: { street: 'Main Street', houseNumber: '1', zip: '8000', city: 'Zurich', country: { id: 1 } },
        birthday: '1980-02-29',
        roles: ['Ownership'],
        taxResidences: [{ country: { id: 2 }, tin: '12345678901' }],
      },
      {
        firstName: 'Ada',
        lastName: 'Lovelace',
        address: { street: 'Main Street', zip: '8000', city: 'Zurich', country: { id: 1 } },
        birthday: '1980-02-29',
        roles: [],
        taxResidences: [{ country: { id: 2 }, tin: '12345678901' }],
      },
    ]);
  });

  it('trims fields the form left undefined to empty texts', () => {
    const passive = individual({
      entityType: TaxEntityType.PASSIVE_ENTITY,
      controllingPersons: [{ country: CH, taxResidences: [{ country: CH }] }],
    });
    expect(toTaxResidenceData(passive, ORGANIZATION).controllingPersons?.[0]).toEqual({
      firstName: '',
      lastName: '',
      address: { street: '', zip: '', city: '', country: { id: 1 } },
      birthday: '',
      roles: [],
      taxResidences: [{ country: { id: 1 } }],
    });
  });
});

describe('findings of the API', () => {
  it('reads the list of findings, or one message', () => {
    expect(getApiFindings({ message: ['a', ' ', 2, 'b'] })).toEqual(['a', 'b']);
    expect(getApiFindings({ message: 'one' })).toEqual(['one']);
    expect(getApiFindings({ message: ' ' })).toEqual([]);
    expect(getApiFindings({})).toEqual([]);
    expect(getApiFindings(undefined)).toEqual([]);
  });

  it('names the row of a finding', () => {
    expect(locateFinding('taxResidences.1.tin is required for a tax residence in Germany (DE)')).toEqual({
      person: undefined,
      residence: 2,
      text: 'tin is required for a tax residence in Germany (DE)',
    });
    expect(locateFinding('controllingPersons.0.taxResidences.2.country not found')).toEqual({
      person: 1,
      residence: 3,
      text: 'country not found',
    });
    expect(locateFinding('controllingPersons.3.address.country not found')).toEqual({
      person: 4,
      residence: undefined,
      text: 'address.country not found',
    });
    expect(locateFinding(' birthday is required\nsecond line ')).toEqual({
      person: undefined,
      residence: undefined,
      text: 'birthday is required\nsecond line',
    });
  });
});
