// The form logic of the tax self-certification (KYC step TaxResidence): which TIN a row asks, whether the mandatory
// fields are filled, the request it sends and the findings of the API.

jest.mock('@dfx.swiss/react', () => {
  const TaxEntityType = {
    ACTIVE_ENTITY: 'ActiveEntity',
    EXCLUDED_PERSON: 'ExcludedPerson',
    PASSIVE_ENTITY: 'PassiveEntity',
  };
  return {
    MaxTaxResidences: 10,
    MaxControllingPersons: 20,
    TaxEntityType,
    TaxTinRequirement: { REQUIRED: 'Required', OPTIONAL: 'Optional', NOT_ISSUED: 'NotIssued' },
    TaxEntityCriterion: { START_UP: 'StartUp', CENTRAL_BANK: 'CentralBank' },
    TaxEntityCriteria: {
      [TaxEntityType.ACTIVE_ENTITY]: ['StartUp'],
      [TaxEntityType.EXCLUDED_PERSON]: ['CentralBank'],
      [TaxEntityType.PASSIVE_ENTITY]: [],
    },
    ControllingPersonRole: { OWNERSHIP: 'Ownership' },
  };
});

import { Country, TaxEntityCriterion, TaxEntityType, TaxTinRequirement } from '@dfx.swiss/react';
import {
  ControllingPersonForm,
  TaxResidenceForm,
  TinError,
  checkTin,
  chosenCountryIds,
  criteriaOf,
  currentFindings,
  emptyControllingPerson,
  emptyResidence,
  emptyTaxResidenceForm,
  getApiFindings,
  isTaxResidenceFormComplete,
  isValidBirthday,
  locateFinding,
  needsCriterion,
  normalizeTin,
  tinRequirement,
  toShownFindings,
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
    tinIndividual: TaxTinRequirement.NOT_ISSUED,
    tinEntity: TaxTinRequirement.NOT_ISSUED,
    tinFormat: null,
    tinFormatDescription: null,
    ...tin,
  };
}

// the TIN levels per person type are country settings of the API, not rules of the app
type Tin = Partial<Country>;
const both = (level: TaxTinRequirement): Tin => ({ tinIndividual: level, tinEntity: level });
const { REQUIRED, OPTIONAL, NOT_ISSUED } = TaxTinRequirement;

// Switzerland takes no TIN; Germany one of 11 digits; France one without a format; a country where a TIN is optional
// for both person types; two where it is optional for one person type only
const CH = country(1, 'CH', both(NOT_ISSUED));
const DE = country(2, 'DE', { ...both(REQUIRED), tinFormat: '\\d{11}', tinFormatDescription: '11 digits' });
const FR = country(3, 'FR', both(REQUIRED));
const OP = country(5, 'OP', { ...both(OPTIONAL), tinFormat: '\\d{9}', tinFormatDescription: '9 digits' });
const ENTITY_OPTIONAL = country(6, 'EO', { tinIndividual: REQUIRED, tinEntity: OPTIONAL });
const INDIVIDUAL_OPTIONAL = country(7, 'IO', { tinIndividual: OPTIONAL, tinEntity: REQUIRED });
// a country of an API before the tax self-certification: none of the TIN fields
const OLD = { id: 8, symbol: 'OL', name: 'OL' } as Country;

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

const INDIVIDUAL = { isOrganization: false, birthdayRequired: false, confirmationRequired: true };
const NEEDS_BIRTHDAY = { isOrganization: false, birthdayRequired: true, confirmationRequired: true };
const ORGANIZATION = { isOrganization: true, birthdayRequired: false, confirmationRequired: true };

describe('TIN rules', () => {
  it('normalises a TIN as the API takes it, without whitespace and keeping the case', () => {
    expect(normalizeTin(' 12 34\t5ab ')).toBe('12345ab');
    expect(normalizeTin(undefined)).toBe('');
  });

  it('takes the level of a row from the setting of its person type', () => {
    expect(tinRequirement(DE, false)).toBe(REQUIRED);
    expect(tinRequirement(OP, true)).toBe(OPTIONAL);
    expect(tinRequirement(CH, false)).toBe(NOT_ISSUED);
    // entities use tinEntity, individuals (and controlling persons) tinIndividual
    expect([tinRequirement(ENTITY_OPTIONAL, true), tinRequirement(ENTITY_OPTIONAL, false)]).toEqual([
      OPTIONAL,
      REQUIRED,
    ]);
    expect([tinRequirement(INDIVIDUAL_OPTIONAL, true), tinRequirement(INDIVIDUAL_OPTIONAL, false)]).toEqual([
      REQUIRED,
      OPTIONAL,
    ]);
  });

  it('asks no TIN where the API sends no level or an unknown one, and without a country', () => {
    expect(tinRequirement(OLD, false)).toBe(NOT_ISSUED);
    expect(tinRequirement(OLD, true)).toBe(NOT_ISSUED);
    expect(tinRequirement(undefined, false)).toBe(NOT_ISSUED);
    expect(tinRequirement(country(9, 'UK', { tinIndividual: 'Maybe' as TaxTinRequirement }), false)).toBe(NOT_ISSUED);
    expect(checkTin(OLD, undefined, false)).toBeUndefined();
  });

  it('checks a required TIN by its presence only', () => {
    expect(checkTin(CH, 'anything', false)).toBeUndefined();
    expect(checkTin(undefined, undefined, false)).toBeUndefined();
    expect(checkTin(DE, undefined, false)).toBe(TinError.REQUIRED);
    expect(checkTin(DE, '   ', true)).toBe(TinError.REQUIRED);
    // "no TIN received" does not replace a required TIN
    expect(checkTin(DE, '', false, true)).toBe(TinError.REQUIRED);
    expect(checkTin(DE, ' 123 456 789 01 ', false)).toBeUndefined();
    expect(checkTin(FR, 'any value', false)).toBeUndefined();
    // the length and the format of a TIN are the API's: the form takes any filled TIN and the API answers a finding
    expect(checkTin(DE, '1234567890', false)).toBeUndefined();
    expect(checkTin(DE, '1'.repeat(65), false)).toBeUndefined();
  });

  it('takes an optional TIN or "no TIN received", whatever its format', () => {
    expect(checkTin(OP, ' 123 456 789 ', false)).toBeUndefined();
    expect(checkTin(OP, undefined, false, true)).toBeUndefined();
    expect(checkTin(OP, '', true)).toBe(TinError.TIN_OR_NO_TIN);
    expect(checkTin(OP, '12345678', false)).toBeUndefined();
    expect(checkTin(OP, '1'.repeat(65), false)).toBeUndefined();
  });
});

describe('date of birth', () => {
  const now = new Date('2026-12-15T12:00:00Z');

  // every year the API takes (its parseCalendarDay reads 0000 to 9999), also one before 1900 or 1000
  it.each(['0000-01-01', '0099-12-31', '0999-06-30', '1899-12-31', '1900-01-01', '1980-02-29', ' 2026-12-15 '])(
    'takes %s',
    (value) => {
      expect(isValidBirthday(value, now)).toBe(true);
    },
  );

  it.each([
    undefined,
    '',
    '1980-2-1',
    '01.02.1980',
    '1981-02-29',
    '1980-02-30',
    '1980-04-31',
    '1980-13-01',
    '1980-00-10',
    '1980-01-00',
    '1980-01-32',
    '2026-12-16',
    '9999-12-31',
  ])('refuses %s', (value) => {
    expect(isValidBirthday(value, now)).toBe(false);
  });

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
      taxResidences: [{ country: undefined, tin: '', noTin: false }],
      noTaxResidence: false,
      controllingPersons: [],
      confirmed: false,
    });
    expect(emptyResidence()).toEqual({ country: undefined, tin: '', noTin: false });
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

  it('needs no confirmation where the API requires none', () => {
    const context = { ...INDIVIDUAL, confirmationRequired: false };
    expect(isTaxResidenceFormComplete(individual({ confirmed: false }), context)).toBe(true);
    expect(isTaxResidenceFormComplete(individual({ confirmed: false, taxResidences: [{}] }), context)).toBe(false);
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

  it('completes an optional TIN with a filled TIN or with "no TIN received", not with neither', () => {
    const rows = (row: Record<string, unknown>) => individual({ taxResidences: [{ country: OP, ...row }] });
    expect(isTaxResidenceFormComplete(rows({ tin: '123456789' }), INDIVIDUAL)).toBe(true);
    expect(isTaxResidenceFormComplete(rows({ noTin: true }), INDIVIDUAL)).toBe(true);
    expect(isTaxResidenceFormComplete(rows({ tin: '' }), INDIVIDUAL)).toBe(false);
    // a TIN out of the country's format completes the form: the API refuses it with a finding
    expect(isTaxResidenceFormComplete(rows({ tin: '12345' }), INDIVIDUAL)).toBe(true);
    // a country that issues no TIN completes with neither, whatever was left in the row
    expect(isTaxResidenceFormComplete(rows({ country: CH, tin: 'x', noTin: true }), INDIVIDUAL)).toBe(true);
  });

  it('uses the entity setting for the organization and the individual setting for its controlling persons', () => {
    const passive = (own: TaxResidenceForm['taxResidences'], persons: ControllingPersonForm['taxResidences']) =>
      individual({
        taxResidences: own,
        entityType: TaxEntityType.PASSIVE_ENTITY,
        controllingPersons: [person({ taxResidences: persons })],
      });

    // optional for entities, required for individuals: the organization may declare "no TIN received", its controlling
    // person in the same country must give the TIN
    const noTinOwn = [{ country: ENTITY_OPTIONAL, noTin: true }];
    expect(isTaxResidenceFormComplete(passive(noTinOwn, [{ country: ENTITY_OPTIONAL, tin: 'P1' }]), ORGANIZATION)).toBe(
      true,
    );
    expect(
      isTaxResidenceFormComplete(passive(noTinOwn, [{ country: ENTITY_OPTIONAL, noTin: true }]), ORGANIZATION),
    ).toBe(false);

    // and the reverse: the organization must give the TIN, its controlling person may declare "no TIN received"
    const noTinPerson = [{ country: INDIVIDUAL_OPTIONAL, noTin: true }];
    expect(
      isTaxResidenceFormComplete(passive([{ country: INDIVIDUAL_OPTIONAL, tin: 'E1' }], noTinPerson), ORGANIZATION),
    ).toBe(true);
    expect(
      isTaxResidenceFormComplete(passive([{ country: INDIVIDUAL_OPTIONAL, noTin: true }], noTinPerson), ORGANIZATION),
    ).toBe(false);

    // an individual account uses tinIndividual for its own residences
    expect(isTaxResidenceFormComplete(individual({ taxResidences: noTinOwn }), INDIVIDUAL)).toBe(false);
    expect(isTaxResidenceFormComplete(individual({ taxResidences: noTinPerson }), INDIVIDUAL)).toBe(true);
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

describe('the declaration "no tax residence"', () => {
  // the rows stay in the form, incomplete or filled, and are neither asked nor sent
  const none = { noTaxResidence: true, taxResidences: [{ country: DE }, {}] };

  it('completes the list of the account and of a controlling person, and nothing else', () => {
    expect(isTaxResidenceFormComplete(individual(none), INDIVIDUAL)).toBe(true);
    expect(isTaxResidenceFormComplete(individual({ ...none, noTaxResidence: false }), INDIVIDUAL)).toBe(false);
    expect(isTaxResidenceFormComplete(individual({ ...none, confirmed: false }), INDIVIDUAL)).toBe(false);
    expect(isTaxResidenceFormComplete(individual(none), NEEDS_BIRTHDAY)).toBe(false);
    expect(isTaxResidenceFormComplete(individual(none), ORGANIZATION)).toBe(false);

    const passive = (override: Partial<ControllingPersonForm>) =>
      individual({ ...none, entityType: TaxEntityType.PASSIVE_ENTITY, controllingPersons: [person(override)] });
    expect(isTaxResidenceFormComplete(passive(none), ORGANIZATION)).toBe(true);
    expect(isTaxResidenceFormComplete(passive({ ...none, city: '' }), ORGANIZATION)).toBe(false);
    expect(isTaxResidenceFormComplete(passive({ taxResidences: none.taxResidences }), ORGANIZATION)).toBe(false);
  });

  it('is sent instead of the list, for the account and for a controlling person', () => {
    expect(toTaxResidenceData(individual(none), INDIVIDUAL)).toEqual({ noTaxResidence: true, confirmed: true });

    const passive = individual({
      entityType: TaxEntityType.PASSIVE_ENTITY,
      controllingPersons: [person(none), person()],
    });
    const { controllingPersons, ...account } = toTaxResidenceData(passive, ORGANIZATION);
    expect(account).toMatchObject({ taxResidences: [{ country: { id: 1 } }] });
    expect(account).not.toHaveProperty('noTaxResidence');
    expect(controllingPersons?.[0]).toMatchObject({ lastName: 'Lovelace', noTaxResidence: true });
    expect(controllingPersons?.[0]).not.toHaveProperty('taxResidences');
    expect(controllingPersons?.[1]).toMatchObject({ taxResidences: [{ country: { id: 2 }, tin: '12345678901' }] });
    expect(controllingPersons?.[1]).not.toHaveProperty('noTaxResidence');
  });

  it('drops the findings of a submission when it is ticked or taken back', () => {
    const finding = ['confirmed must be true'];
    const rows = individual();
    const ticked = individual({ noTaxResidence: true });

    expect(currentFindings(toShownFindings(finding, rows), ticked)).toEqual([]);
    expect(currentFindings(toShownFindings(finding, ticked), rows)).toEqual([]);
    expect(currentFindings(toShownFindings(finding, ticked), ticked)).toHaveLength(1);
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

  it('sends no confirmation where the API requires none', () => {
    const data = toTaxResidenceData(individual(), { ...INDIVIDUAL, confirmationRequired: false });
    expect(data).toEqual({ taxResidences: [{ country: { id: 1 } }] });
    expect(data).not.toHaveProperty('confirmed');
  });

  it('sends the TIN of a foreign country without whitespace, and no TIN where the country takes none', () => {
    const form = individual({ taxResidences: [{ country: CH }, { country: DE, tin: ' 123 456 789 01 ' }] });
    expect(toTaxResidenceData(form, INDIVIDUAL).taxResidences).toEqual([
      { country: { id: 1 } },
      { country: { id: 2 }, tin: '12345678901' },
    ]);
  });

  it('sends an optional TIN, or noTin without a TIN, and neither where no TIN is issued', () => {
    const form = individual({
      taxResidences: [
        { country: OP, tin: ' 123 456 789 ' },
        { country: INDIVIDUAL_OPTIONAL, tin: 'typed before', noTin: true },
        { country: CH, tin: 'typed before', noTin: true },
        // a tick left from an earlier optional country is not sent for a required one
        { country: DE, tin: '12345678901', noTin: true },
      ],
    });
    expect(toTaxResidenceData(form, INDIVIDUAL).taxResidences).toEqual([
      { country: { id: 5 }, tin: '123456789' },
      { country: { id: 7 }, noTin: true },
      { country: { id: 1 } },
      { country: { id: 2 }, tin: '12345678901' },
    ]);
  });

  it('sends the organization by the entity setting and its controlling persons by the individual setting', () => {
    const passive = individual({
      taxResidences: [{ country: ENTITY_OPTIONAL, noTin: true }],
      entityType: TaxEntityType.PASSIVE_ENTITY,
      controllingPersons: [
        person({
          taxResidences: [
            { country: ENTITY_OPTIONAL, tin: 'P1' },
            { country: INDIVIDUAL_OPTIONAL, noTin: true },
          ],
        }),
      ],
    });
    const data = toTaxResidenceData(passive, ORGANIZATION);
    expect(data.taxResidences).toEqual([{ country: { id: 6 }, noTin: true }]);
    expect(data.controllingPersons?.[0].taxResidences).toEqual([
      { country: { id: 6 }, tin: 'P1' },
      { country: { id: 7 }, noTin: true },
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

// The API names a row by its position in the submission, so a finding holds only for the form it was answered for.
describe('the findings of a submission while the form changes', () => {
  const person = (lastName: string): ControllingPersonForm => ({
    ...emptyControllingPerson(),
    lastName,
    taxResidences: [
      { country: CH, tin: '', noTin: false },
      { country: DE, tin: '1', noTin: false },
    ],
  });
  const submitted = (): TaxResidenceForm => ({
    taxResidences: [
      { country: CH, tin: '', noTin: false },
      { country: DE, tin: '1', noTin: false },
      { country: FR, tin: 'x', noTin: false },
    ],
    entityType: TaxEntityType.PASSIVE_ENTITY,
    controllingPersons: [person('Lovelace'), person('Hopper')],
    confirmed: true,
  });
  const ROW = 'taxResidences.1.tin must match the format of Germany (DE)';
  const NESTED = 'controllingPersons.1.taxResidences.1.tin must match the format of Germany (DE)';
  const PERSON = 'controllingPersons.0.lastName should not be empty';
  const ADDRESS = 'controllingPersons.1.address.street should not be empty';
  const FORM = 'birthday must be a valid date';
  const GENERAL = '2 tax residences are not allowed';
  const ALL = [ROW, NESTED, PERSON, ADDRESS, FORM, GENERAL];
  const texts = (shown: { text: string }[]) => shown.map((f) => f.text);

  it('keeps every finding, as the same list, while the form is as it was sent', () => {
    const shown = toShownFindings(ALL, submitted());

    expect(texts(shown)).toEqual(ALL);
    expect(currentFindings(shown, submitted())).toBe(shown);
    expect(currentFindings([], submitted())).toEqual([]);
  });

  it.each<[string, (form: TaxResidenceForm) => void]>([
    ['a row before the named one is removed', (form) => form.taxResidences.splice(0, 1)],
    ['the named row is removed', (form) => form.taxResidences.splice(1, 1)],
    ['a row is added', (form) => form.taxResidences.push(emptyResidence())],
    ['a controlling person before the named one is removed', (form) => form.controllingPersons.splice(0, 1)],
    ['a controlling person is added', (form) => form.controllingPersons.push(emptyControllingPerson())],
    ['a tax residence of a controlling person is removed', (form) => form.controllingPersons[0].taxResidences.pop()],
    ['the classification changes', (form) => (form.entityType = TaxEntityType.ACTIVE_ENTITY)],
    ['the classification is taken back', (form) => (form.entityType = undefined)],
  ])('shows no finding of the submission once %s', (_case, change) => {
    const shown = toShownFindings(ALL, submitted());
    const form = submitted();
    change(form);

    expect(currentFindings(shown, form)).toEqual([]);
  });

  it.each<[string, (form: TaxResidenceForm) => void, string[]]>([
    ['the named TIN', (form) => (form.taxResidences[1].tin = '12345678901'), [ROW, GENERAL]],
    // the API checks a TIN against the country of its row: the finding names that country
    ['the country of the named row', (form) => (form.taxResidences[1].country = FR), [ROW, GENERAL]],
    [
      'the country of the named row of a controlling person',
      (form) => (form.controllingPersons[1].taxResidences[1].country = FR),
      [NESTED, ADDRESS, GENERAL],
    ],
    ['another field of the named row', (form) => (form.taxResidences[1].noTin = true), [GENERAL]],
    ['another row', (form) => (form.taxResidences[2].tin = 'y'), [GENERAL]],
    [
      'the named TIN of a controlling person',
      (form) => (form.controllingPersons[1].taxResidences[1].tin = '2'),
      [NESTED, ADDRESS, GENERAL],
    ],
    [
      'the named field of a controlling person',
      (form) => (form.controllingPersons[0].lastName = 'Byron'),
      [PERSON, GENERAL],
    ],
    // the API's address path names no field of the form: any edit of that person drops it
    [
      'a field of the person an address finding names',
      (form) => (form.controllingPersons[1].city = 'Bern'),
      [ADDRESS, GENERAL],
    ],
    ['the named field of the form', (form) => (form.birthday = '1980-01-31'), [FORM, GENERAL]],
    // a finding that names no field holds for the whole form as it was sent
    ['the confirmation', (form) => (form.confirmed = false), [GENERAL]],
  ])('drops only the findings about %s once it is edited', (_case, change, dropped) => {
    const shown = toShownFindings(ALL, submitted());
    const form = submitted();
    change(form);

    expect(texts(currentFindings(shown, form))).toEqual(ALL.filter((text) => !dropped.includes(text)));
  });

  it('keeps a finding about a row the submission did not hold until the form changes', () => {
    const missing = [
      'taxResidences.7.tin is required',
      'controllingPersons.5.lastName should not be empty',
      'controllingPersons.5.taxResidences.0.tin is required',
    ];
    const shown = toShownFindings(missing, submitted());

    expect(currentFindings(shown, submitted())).toBe(shown);
    const form = submitted();
    form.taxResidences.push(emptyResidence());
    expect(currentFindings(shown, form)).toEqual([]);
  });
});
