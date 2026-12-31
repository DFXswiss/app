// What the form of the tax self-certification takes over from the API (`prefill` of the form info of an organization):
// the fail-closed reader, which drops each malformed part on its own, and the form as it opens.

import { Country, MaxControllingPersons, MaxTaxResidences } from '@dfx.swiss/react';
import {
  TaxPrefillSource,
  hasResidenceCountry,
  hasTaxResidencePrefill,
  initialTaxResidenceForm,
  isConfirmationRequired,
  isNoTaxResidenceAllowed,
  readResidenceCountry,
  readTaxResidencePrefill,
} from '../util/tax-residence-prefill';
import { emptyControllingPerson, emptyResidence, emptyTaxResidenceForm } from '../util/tax-residence';
import de from '../translations/languages/de.json';
import fr from '../translations/languages/fr.json';
import it_ from '../translations/languages/it.json';

const country = (id: number, symbol: string, tinIndividual: string, tinEntity = tinIndividual) =>
  ({ id, symbol, name: symbol, tinIndividual, tinEntity }) as unknown as Country;

const CH = country(1, 'CH', 'NotIssued');
const DE = country(2, 'DE', 'Required');
const OP = country(3, 'OP', 'Optional');
// optional for an organization, required for its controlling persons
const EO = country(4, 'EO', 'Required', 'Optional');
const MANY = Array.from({ length: 12 }, (_, i) => country(100 + i, `C${i}`, 'NotIssued'));
const COUNTRIES = [CH, DE, OP, EO, ...MANY];

const ref = ({ id, symbol }: Country) => ({ id, symbol });

const info = (prefill?: unknown) => ({ accountType: 'Organization', birthdayRequired: false, prefill });
const read = (prefill: unknown) => readTaxResidencePrefill(info(prefill), COUNTRIES);
const onboarding = (fields: object) => read({ source: 'Onboarding', ...fields });
const declared = (fields: object) => read({ source: 'SelfCertification', ...fields });

const OWNER = {
  origin: 'BeneficialOwner',
  firstName: ' Ada ',
  lastName: 'Lovelace',
  address: { street: 'Main Street', houseNumber: '1', zip: '8000', city: 'Zurich', country: ref(CH) },
  roles: ['Ownership'],
};
const OWNER_FORM = {
  firstName: 'Ada',
  lastName: 'Lovelace',
  street: 'Main Street',
  houseNumber: '1',
  zip: '8000',
  city: 'Zurich',
  country: CH,
  birthday: '',
  roles: ['Ownership'],
  taxResidences: [emptyResidence()],
  noTaxResidence: false,
};

describe('a form info without a usable prefill', () => {
  it.each([
    ['no form info', undefined],
    ['an API without the field', { accountType: 'Organization', birthdayRequired: false }],
    ['a null prefill', info(null)],
    ['a prefill that is no object', info('Onboarding')],
    ['a prefill without a source', info({ entityType: 'ActiveEntity' })],
    ['an unknown source', info({ source: 'Register', entityType: 'ActiveEntity' })],
    ['an individual', { ...info({ source: 'Onboarding', entityType: 'ActiveEntity' }), accountType: 'Personal' }],
    [
      'a sole proprietorship',
      { ...info({ source: 'Onboarding', entityType: 'ActiveEntity' }), accountType: 'SoleProprietorship' },
    ],
  ])('takes nothing over for %s', (_case, value) => {
    expect(hasTaxResidencePrefill(value)).toBe(false);
    expect(readTaxResidencePrefill(value, COUNTRIES)).toBeUndefined();
  });

  it('takes nothing over when no part of the prefill is usable', () => {
    expect(hasTaxResidencePrefill(info({ source: 'Onboarding' }))).toBe(true);
    expect(onboarding({})).toBeUndefined();
    expect(onboarding({ entityType: 'Unknown', controllingPersons: 'none' })).toBeUndefined();
    expect(declared({ entityType: 7, taxResidences: {}, controllingPersons: [null, 'x', 5, {}] })).toBeUndefined();
  });

  it('opens the empty form', () => {
    expect(initialTaxResidenceForm(undefined)).toEqual(emptyTaxResidenceForm());
  });
});

describe('the confirmation', () => {
  it.each([undefined, null, {}, info(), { confirmationRequired: true }, { confirmationRequired: 'false' }])(
    'is required for the form info %j',
    (value) => {
      expect(isConfirmationRequired(value)).toBe(true);
    },
  );

  it('is not required when the API says so', () => {
    expect(isConfirmationRequired({ ...info(), confirmationRequired: false })).toBe(false);
  });
});

describe('the residence country', () => {
  it('is the country of the list with its id', () => {
    const value = { ...info(), residenceCountry: ref(DE) };
    expect(hasResidenceCountry(value)).toBe(true);
    expect(readResidenceCountry(value, COUNTRIES)).toBe(DE);
    expect(readResidenceCountry({ residenceCountry: { id: 999 } }, COUNTRIES)).toBeUndefined();
  });

  it.each([undefined, {}, { residenceCountry: null }, { residenceCountry: 'CH' }, { residenceCountry: {} }])(
    'is unknown for the form info %j',
    (value) => {
      expect(hasResidenceCountry(value)).toBe(false);
      expect(readResidenceCountry(value, COUNTRIES)).toBeUndefined();
    },
  );

  it('opens the form as the first tax residence, unless an earlier self-certification names one', () => {
    const selected = [{ country: DE, tin: '', noTin: false }];
    expect(initialTaxResidenceForm(undefined, DE)).toEqual({ ...emptyTaxResidenceForm(), taxResidences: selected });
    expect(initialTaxResidenceForm(onboarding({ entityType: 'ActiveEntity' }), DE).taxResidences).toEqual(selected);
    const earlier = declared({ taxResidences: [{ country: ref(CH) }] });
    expect(initialTaxResidenceForm(earlier, DE).taxResidences).toEqual([{ country: CH, tin: '', noTin: false }]);
  });
});

describe('a prefill from the onboarding', () => {
  it.each(['ActiveEntity', 'PassiveEntity'])('suggests %s', (entityType) => {
    expect(onboarding({ entityType })).toEqual({
      source: TaxPrefillSource.ONBOARDING,
      entityType,
      entityCriterion: undefined,
      taxResidences: [],
      noTaxResidence: false,
      controllingPersons: [],
    });
  });

  it('never takes an excluded person, a criterion or a tax residence from the onboarding', () => {
    expect(onboarding({ entityType: 'ExcludedPerson' })).toBeUndefined();
    expect(
      onboarding({
        entityType: 'ActiveEntity',
        entityCriterion: 'StartUp',
        taxResidences: [{ country: ref(CH) }],
        controllingPersons: [{ ...OWNER, taxResidences: [{ country: ref(CH) }] }],
      }),
    ).toMatchObject({ entityCriterion: undefined, taxResidences: [], controllingPersons: [OWNER_FORM] });
  });

  it('takes the persons over without an entity type', () => {
    expect(onboarding({ controllingPersons: [OWNER] })).toEqual({
      source: TaxPrefillSource.ONBOARDING,
      entityType: undefined,
      entityCriterion: undefined,
      taxResidences: [],
      noTaxResidence: false,
      controllingPersons: [OWNER_FORM],
    });
  });

  it('takes the date of birth of the account holder', () => {
    const [holder] =
      onboarding({ controllingPersons: [{ ...OWNER, origin: 'AccountHolder', birthday: '1980-01-31' }] })
        ?.controllingPersons ?? [];
    expect(holder).toEqual({ ...OWNER_FORM, birthday: '1980-01-31' });
  });

  it('opens the form with it, unconfirmed and with the tax residences still to be entered', () => {
    expect(initialTaxResidenceForm(onboarding({ entityType: 'PassiveEntity', controllingPersons: [OWNER] }))).toEqual({
      taxResidences: [emptyResidence()],
      noTaxResidence: false,
      entityType: 'PassiveEntity',
      entityCriterion: undefined,
      controllingPersons: [OWNER_FORM],
      confirmed: false,
    });
  });
});

describe('a prefill from the last self-certification', () => {
  it('takes every field over', () => {
    const prefill = declared({
      entityType: 'ActiveEntity',
      entityCriterion: 'StartUp',
      taxResidences: [
        { country: ref(DE), tin: ' 12 ' },
        { country: ref(EO), noTin: true },
      ],
      controllingPersons: [
        {
          ...OWNER,
          origin: 'SelfCertification',
          birthday: '1980-01-31',
          taxResidences: [{ country: ref(OP), noTin: true }],
        },
      ],
    });

    expect(initialTaxResidenceForm(prefill)).toEqual({
      entityType: 'ActiveEntity',
      entityCriterion: 'StartUp',
      taxResidences: [
        { country: DE, tin: '12', noTin: false },
        { country: EO, tin: '', noTin: true },
      ],
      noTaxResidence: false,
      controllingPersons: [
        { ...OWNER_FORM, birthday: '1980-01-31', taxResidences: [{ country: OP, tin: '', noTin: true }] },
      ],
      confirmed: false,
    });
  });

  it('takes an excluded person with its criterion', () => {
    expect(declared({ entityType: 'ExcludedPerson', entityCriterion: 'CentralBank' })).toMatchObject({
      entityType: 'ExcludedPerson',
      entityCriterion: 'CentralBank',
    });
  });

  it.each([
    ['a criterion of another classification', { entityType: 'ActiveEntity', entityCriterion: 'CentralBank' }],
    ['an unknown criterion', { entityType: 'ActiveEntity', entityCriterion: 'Unknown' }],
    ['a criterion of a passive entity', { entityType: 'PassiveEntity', entityCriterion: 'StartUp' }],
  ])('drops %s and keeps the classification', (_case, fields) => {
    expect(declared(fields)).toMatchObject({ entityType: fields.entityType, entityCriterion: undefined });
  });

  it('takes the tax residences over without a classification', () => {
    expect(declared({ taxResidences: [{ country: ref(CH) }] })).toMatchObject({
      entityType: undefined,
      taxResidences: [{ country: CH, tin: '', noTin: false }],
    });
  });

  it('keeps a TIN or "no TIN received" only where the present level of the country takes it', () => {
    const rows = [
      { country: ref(CH), tin: '1', noTin: true },
      { country: ref(DE), noTin: true },
      { country: ref(OP), tin: '2', noTin: true },
      { country: ref(EO), tin: 3, noTin: 'yes' },
    ];
    const organization = declared({ taxResidences: rows });
    const person = declared({ controllingPersons: [{ origin: 'SelfCertification', taxResidences: rows.slice(3) }] });

    expect(organization?.taxResidences).toEqual([
      { country: CH, tin: '', noTin: false },
      { country: DE, tin: '', noTin: false },
      { country: OP, tin: '2', noTin: false },
      { country: EO, tin: '', noTin: false },
    ]);
    // a controlling person follows the level of individuals
    expect(person?.controllingPersons[0].taxResidences).toEqual([{ country: EO, tin: '', noTin: false }]);
  });
});

describe('the declaration "no tax residence"', () => {
  const person = { origin: 'SelfCertification', lastName: 'Lovelace', taxResidences: [], noTaxResidence: true };
  const prefill = {
    source: 'SelfCertification',
    taxResidences: [],
    noTaxResidence: true,
    controllingPersons: [person],
  };
  const readWith = (noTaxResidenceAllowed: unknown, value: object = prefill) =>
    readTaxResidencePrefill({ ...info(value), noTaxResidenceAllowed }, COUNTRIES);

  it('is offered only when the API says that it takes it', () => {
    expect(isNoTaxResidenceAllowed({ noTaxResidenceAllowed: true })).toBe(true);
    for (const value of [undefined, {}, { noTaxResidenceAllowed: false }, { noTaxResidenceAllowed: 'yes' }])
      expect(isNoTaxResidenceAllowed(value)).toBe(false);
  });

  it('is taken over from the last self-certification, with an empty row to go back to', () => {
    expect(initialTaxResidenceForm(readWith(true))).toMatchObject({
      noTaxResidence: true,
      taxResidences: [emptyResidence()],
      controllingPersons: [{ lastName: 'Lovelace', noTaxResidence: true, taxResidences: [emptyResidence()] }],
    });
    // the declaration alone is something known
    expect(readWith(true, { ...prefill, controllingPersons: [] })).toMatchObject({ noTaxResidence: true });
  });

  it('is not taken over where the form offers no tick for it, from the onboarding, or as another value', () => {
    expect(readWith(undefined)).toMatchObject({
      noTaxResidence: false,
      controllingPersons: [{ lastName: 'Lovelace', noTaxResidence: false }],
    });
    expect(
      readWith(true, {
        ...prefill,
        source: 'Onboarding',
        controllingPersons: [{ ...person, origin: 'BeneficialOwner' }],
      }),
    ).toMatchObject({ noTaxResidence: false, controllingPersons: [{ noTaxResidence: false }] });
    expect(
      readWith(true, {
        ...prefill,
        noTaxResidence: 'true',
        controllingPersons: [{ ...person, noTaxResidence: 1 }],
      }),
    ).toMatchObject({ noTaxResidence: false, controllingPersons: [{ noTaxResidence: false }] });
  });
});

describe('malformed parts', () => {
  it('drops a tax residence of an unknown country, without a country, or of a country named twice', () => {
    expect(
      declared({
        taxResidences: [
          { country: { id: 999, symbol: 'ZZ' }, tin: '1' },
          { country: { id: '2' }, tin: '1' },
          { tin: '1' },
          null,
          { country: ref(DE), tin: '1' },
          { country: ref(DE), tin: '2' },
        ],
      })?.taxResidences,
    ).toEqual([{ country: DE, tin: '1', noTin: false }]);
  });

  it('drops each malformed field of a person and keeps the others', () => {
    expect(
      onboarding({
        controllingPersons: [
          {
            origin: 'Unknown',
            firstName: 5,
            lastName: 'Lovelace',
            address: { street: null, city: 'Zurich', country: { id: 999 } },
            birthday: '1980-02-30',
            roles: ['Unknown', 'OtherMeans'],
          },
          { ...OWNER, address: 'Main Street', birthday: 19800131, roles: 'Ownership' },
        ],
      })?.controllingPersons,
    ).toEqual([
      { ...emptyControllingPerson(), lastName: 'Lovelace', city: 'Zurich', roles: ['OtherMeans'] },
      { ...emptyControllingPerson(), firstName: 'Ada', lastName: 'Lovelace' },
    ]);
  });

  it('drops a person without any usable field', () => {
    expect(
      onboarding({ controllingPersons: [{ origin: 'BeneficialOwner', firstName: ' ', address: {} }, OWNER] })
        ?.controllingPersons,
    ).toEqual([OWNER_FORM]);
  });

  it('takes at most as many persons and tax residences as the form offers', () => {
    const taxResidences = MANY.map((c) => ({ country: ref(c) }));
    const prefill = declared({
      taxResidences,
      controllingPersons: [
        {},
        ...Array.from({ length: MaxControllingPersons + 2 }, (_, i) => ({
          origin: 'SelfCertification',
          lastName: `Person ${i}`,
          taxResidences,
        })),
      ],
    });

    expect(prefill?.taxResidences.map((row) => row.country?.id)).toEqual(
      MANY.slice(0, MaxTaxResidences).map((c) => c.id),
    );
    expect(prefill?.controllingPersons).toHaveLength(MaxControllingPersons);
    expect(prefill?.controllingPersons[MaxControllingPersons - 1].lastName).toBe(`Person ${MaxControllingPersons - 1}`);
    expect(prefill?.controllingPersons[0].taxResidences).toHaveLength(MaxTaxResidences);
  });
});

describe('the hints of a prefilled form', () => {
  const HINTS = [
    /^Selected based on the answer in the onboarding/,
    /^Selected based on the last tax self-certification/,
    /^Persons known from earlier answers are already entered/,
  ];

  it.each([
    ['German', de],
    ['French', fr],
    ['Italian', it_],
  ])('are translated into %s', (_language, catalog) => {
    const texts = Object.entries((catalog as Record<string, Record<string, string>>)['screens/kyc']);
    for (const hint of HINTS) {
      const [entry] = texts.filter(([key]) => hint.test(key));
      expect(entry[1]).toBeTruthy();
      expect(entry[1]).not.toBe(entry[0]);
    }
  });
});
