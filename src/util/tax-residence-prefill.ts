import {
  AccountType,
  ControllingPersonRole,
  Country,
  MaxControllingPersons,
  MaxTaxResidences,
  TaxEntityCriterion,
  TaxEntityType,
  TaxTinRequirement,
} from '@dfx.swiss/react';
import {
  ControllingPersonForm,
  TaxResidenceForm,
  TaxResidenceRow,
  criteriaOf,
  emptyResidence,
  emptyTaxResidenceForm,
  isValidBirthday,
  tinRequirement,
} from './tax-residence';

// What the API already knows for the tax self-certification of an organization, from its onboarding or from its last
// self-certification: the optional field `prefill` of the form info (GET data/tax/:id). The SDK's KycTaxResidenceInfo
// does not declare the field yet, and an older API leaves it out: the reader below treats a missing or malformed
// prefill as "nothing known", so the form asks everything, and drops each malformed part on its own (fail closed). The
// prefill only fills the form in advance: the customer sees and can correct every value, and the API validates what
// the form sends. It is personal data and is never logged or stored.

export enum TaxPrefillSource {
  ONBOARDING = 'Onboarding',
  SELF_CERTIFICATION = 'SelfCertification',
}

export interface TaxResidencePrefill {
  source: TaxPrefillSource;
  entityType?: TaxEntityType;
  entityCriterion?: TaxEntityCriterion;
  taxResidences: TaxResidenceRow[];
  noTaxResidence: boolean;
  controllingPersons: ControllingPersonForm[];
}

type Fields = Record<string, unknown>;

function toFields(value: unknown): Fields {
  return value && typeof value === 'object' ? (value as Fields) : {};
}

function toList(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function readText(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function readOneOf<T extends string>(known: T[], value: unknown): T | undefined {
  return known.find((item) => item === value);
}

// the country of the list the form offers, by its id
function readCountry(value: unknown, countries: Country[]): Country | undefined {
  const { id } = toFields(value);
  return countries.find((country) => country.id === id);
}

// The rows of a list of tax residences, each known country once. The TIN level of a country may have changed since the
// self-certification: a TIN or "no TIN received" the present level does not take is dropped, so the row asks it again.
function readResidences(value: unknown, countries: Country[], isEntity: boolean): TaxResidenceRow[] {
  const rows = toList(value).flatMap((entry) => {
    const fields = toFields(entry);
    const country = readCountry(fields.country, countries);
    if (!country) return [];

    const level = tinRequirement(country, isEntity);
    const tin = level === TaxTinRequirement.NOT_ISSUED ? '' : readText(fields.tin);
    return [{ country, tin, noTin: level === TaxTinRequirement.OPTIONAL && !tin && fields.noTin === true }];
  });

  return rows
    .filter((row, i) => rows.findIndex(({ country }) => country.id === row.country.id) === i)
    .slice(0, MaxTaxResidences);
}

// Whether the API takes the declaration "no tax residence": the optional field `noTaxResidenceAllowed` of the form info,
// which the SDK does not declare yet. An API that leaves it out does not take the declaration, and the form offers none.
export function isNoTaxResidenceAllowed(info: unknown): boolean {
  return toFields(info).noTaxResidenceAllowed === true;
}

// A controlling person, or none when no field of it is usable. Only a person of an earlier self-certification carries
// tax residences or the declaration "no tax residence": the onboarding does not ask them.
function readPerson(value: unknown, countries: Country[], canDeclareNone: boolean): ControllingPersonForm[] {
  const fields = toFields(value);
  const address = toFields(fields.address);
  const birthday = readText(fields.birthday);
  const roles = toList(fields.roles);
  const isDeclared = fields.origin === TaxPrefillSource.SELF_CERTIFICATION;

  const person: ControllingPersonForm = {
    firstName: readText(fields.firstName),
    lastName: readText(fields.lastName),
    street: readText(address.street),
    houseNumber: readText(address.houseNumber),
    zip: readText(address.zip),
    city: readText(address.city),
    country: readCountry(address.country, countries),
    birthday: isValidBirthday(birthday) ? birthday : '',
    // the CARF function of the person in the entity (ownership, trustee, ...), no access role of a user
    roles: Object.values(ControllingPersonRole).filter((carfFunction) => roles.includes(carfFunction)),
    taxResidences: isDeclared ? readResidences(fields.taxResidences, countries, false) : [],
    noTaxResidence: isDeclared && canDeclareNone && fields.noTaxResidence === true,
  };
  if (!Object.values(person).some((field) => (Array.isArray(field) ? field.length : field))) return [];

  return [{ ...person, taxResidences: person.taxResidences.length ? person.taxResidences : [emptyResidence()] }];
}

function readSource(info: unknown): TaxPrefillSource | undefined {
  const { accountType, prefill } = toFields(info);
  return accountType === AccountType.ORGANIZATION
    ? readOneOf(Object.values(TaxPrefillSource), toFields(prefill).source)
    : undefined;
}

// Whether the form info carries a prefill: its countries are ids, so the form needs the country list to read it.
export function hasTaxResidencePrefill(info: unknown): boolean {
  return readSource(info) !== undefined;
}

export function readTaxResidencePrefill(info: unknown, countries: Country[]): TaxResidencePrefill | undefined {
  const source = readSource(info);
  if (!source) return undefined;

  const fields = toFields(toFields(info).prefill);
  const isDeclared = source === TaxPrefillSource.SELF_CERTIFICATION;

  // the onboarding answers only whether the organization is operationally active: it suggests an active or a passive
  // entity, never an excluded person, a criterion or a tax residence
  const entityType = readOneOf(
    Object.values(TaxEntityType).filter((type) => isDeclared || type !== TaxEntityType.EXCLUDED_PERSON),
    fields.entityType,
  );
  const entityCriterion = isDeclared ? readOneOf(criteriaOf(entityType), fields.entityCriterion) : undefined;
  const taxResidences = isDeclared ? readResidences(fields.taxResidences, countries, true) : [];
  const canDeclareNone = isNoTaxResidenceAllowed(info);
  const noTaxResidence = isDeclared && canDeclareNone && fields.noTaxResidence === true;
  const controllingPersons = toList(fields.controllingPersons)
    .flatMap((person) => readPerson(person, countries, canDeclareNone))
    .slice(0, MaxControllingPersons);

  return entityType || taxResidences.length || noTaxResidence || controllingPersons.length
    ? { source, entityType, entityCriterion, taxResidences, noTaxResidence, controllingPersons }
    : undefined;
}

// The other optional fields of the form info the SDK's type does not declare.

// Whether the submission needs the confirmation: only an API that answers confirmationRequired false takes one without.
export function isConfirmationRequired(info: unknown): boolean {
  return toFields(info).confirmationRequired !== false;
}

// The country of the residence address (of an organization: of its address), a suggestion for the first tax residence.
export function hasResidenceCountry(info: unknown): boolean {
  return toFields(toFields(info).residenceCountry).id !== undefined;
}

export function readResidenceCountry(info: unknown, countries: Country[]): Country | undefined {
  return readCountry(toFields(info).residenceCountry, countries);
}

// The form as it opens: with what is known, else empty. The first tax residence is the residence country, unless an
// earlier self-certification names the tax residences itself. The confirmation is never set in advance.
export function initialTaxResidenceForm(prefill?: TaxResidencePrefill, residenceCountry?: Country): TaxResidenceForm {
  const form = {
    ...emptyTaxResidenceForm(),
    taxResidences: [{ ...emptyResidence(), country: residenceCountry }],
  };
  if (!prefill) return form;

  const { entityType, entityCriterion, taxResidences, noTaxResidence, controllingPersons } = prefill;
  return {
    ...form,
    entityType,
    entityCriterion,
    taxResidences: taxResidences.length ? taxResidences : form.taxResidences,
    noTaxResidence,
    controllingPersons,
  };
}
