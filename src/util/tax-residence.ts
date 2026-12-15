import {
  ControllingPersonRole,
  Country,
  KycTaxControllingPerson,
  KycTaxResidenceData,
  KycTaxResidenceEntry,
  MaxControllingPersons,
  MaxTaxResidences,
  MaxTinLength,
  TaxEntityCriteria,
  TaxEntityCriterion,
  TaxEntityType,
} from '@dfx.swiss/react';

// The tax self-certification (KYC step TaxResidence, crypto AEOI / CARF): the rules the form checks before it sends,
// kept in the shape the DFX API checks them (DFXswiss/backend, KycTaxResidenceService and tin-format.ts), so a form
// that passes here is not refused for the same reason there. Which country takes a TIN, and its format, is data of
// the country list (Country.tinRequired, tinFormat, tinFormatDescription); no country is special-cased here.

// The longest TIN format rule the API compiles; a longer one is not used.
export const MaxTinFormatLength = 256;

// Constructs that can backtrack catastrophically disable a rule, as in the API: backreferences, lookarounds and a
// quantified group that itself contains a quantifier.
const UnsafeTinFormatConstructs = [/\\[1-9]|\\k</, /\(\?<?[=!]/, /\([^()]*[+*}][^()]*\)[+*{]/];

export enum TinError {
  REQUIRED = 'Required',
  TOO_LONG = 'TooLong',
  FORMAT = 'Format',
}

// A TIN as the API checks it: without whitespace. Case is kept; the format check ignores it.
export function normalizeTin(tin: string | undefined): string {
  return (tin ?? '').replace(/\s+/g, '');
}

// The format rule of a country as a whole-string, case-insensitive regular expression, or undefined when the country
// has none or the rule cannot be used safely (then the TIN is not format-checked, as in the API).
export function compileTinFormat(format: string | null | undefined): RegExp | undefined {
  if (!format || format.length > MaxTinFormatLength || UnsafeTinFormatConstructs.some((c) => c.test(format))) {
    return undefined;
  }

  try {
    new RegExp(format); // an unbalanced rule like 'a)|(b' would escape the anchors below
    return new RegExp(`^(?:${format})$`, 'i');
  } catch {
    return undefined;
  }
}

// Whether a tax residence in this country is declared with a TIN.
export function isTinRequired(country: Country | undefined): boolean {
  return country?.tinRequired === true;
}

// The finding for the TIN of a tax residence in this country, or undefined when it is fine or not taken.
export function checkTin(country: Country | undefined, tin: string | undefined): TinError | undefined {
  if (!isTinRequired(country)) return undefined;

  const value = normalizeTin(tin);
  if (!value) return TinError.REQUIRED;
  if (value.length > MaxTinLength) return TinError.TOO_LONG;

  const rule = compileTinFormat(country?.tinFormat);
  return rule && !rule.test(value) ? TinError.FORMAT : undefined;
}

// A date of birth as the form takes it: YYYY-MM-DD, a real calendar date, from 1900 on and not in the future.
export function isValidBirthday(value: string | undefined, now: Date = new Date()): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value?.trim() ?? '');
  if (!match) return false;

  const [year, month, day] = match.slice(1).map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  const isCalendarDate =
    date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;

  return isCalendarDate && year >= 1900 && date.getTime() <= now.getTime();
}

// The criteria a classification offers; a passive entity names controlling persons instead.
export function criteriaOf(entityType: TaxEntityType | undefined): TaxEntityCriterion[] {
  return entityType ? TaxEntityCriteria[entityType] : [];
}

export function needsCriterion(entityType: TaxEntityType | undefined): boolean {
  return criteriaOf(entityType).length > 0;
}

// --- FORM DATA --- //

export interface TaxResidenceRow {
  country?: Country;
  tin?: string;
}

export interface ControllingPersonForm {
  firstName?: string;
  lastName?: string;
  street?: string;
  houseNumber?: string;
  zip?: string;
  city?: string;
  country?: Country;
  birthday?: string;
  roles?: ControllingPersonRole[];
  taxResidences: TaxResidenceRow[];
}

export interface TaxResidenceForm {
  taxResidences: TaxResidenceRow[];
  birthday?: string;
  entityType?: TaxEntityType;
  entityCriterion?: TaxEntityCriterion;
  controllingPersons: ControllingPersonForm[];
  confirmed: boolean;
}

export interface TaxResidenceFormContext {
  isOrganization: boolean;
  birthdayRequired: boolean;
}

export function emptyResidence(): TaxResidenceRow {
  return { country: undefined, tin: '' };
}

export function emptyControllingPerson(): ControllingPersonForm {
  return {
    firstName: '',
    lastName: '',
    street: '',
    houseNumber: '',
    zip: '',
    city: '',
    country: undefined,
    birthday: '',
    roles: [],
    taxResidences: [emptyResidence()],
  };
}

export function emptyTaxResidenceForm(): TaxResidenceForm {
  return { taxResidences: [emptyResidence()], controllingPersons: [], confirmed: false };
}

// The countries chosen in a list of tax residences, except the one of the row `except`, so each country is chosen once.
export function chosenCountryIds(rows: TaxResidenceRow[] | undefined, except?: number): number[] {
  return (rows ?? []).flatMap((row, i) => (i !== except && row.country ? [row.country.id] : []));
}

function toEntries(rows: TaxResidenceRow[]): KycTaxResidenceEntry[] {
  return rows.map(({ country, tin }) => ({
    country: { id: (country as Country).id },
    // a TIN only where the country takes one; a TIN typed before the country was changed is not sent
    ...(isTinRequired(country) ? { tin: normalizeTin(tin) } : {}),
  }));
}

function toControllingPerson(person: ControllingPersonForm): KycTaxControllingPerson {
  const trim = (value: string | undefined) => (value ?? '').trim();
  const houseNumber = trim(person.houseNumber);

  return {
    firstName: trim(person.firstName),
    lastName: trim(person.lastName),
    address: {
      street: trim(person.street),
      ...(houseNumber ? { houseNumber } : {}),
      zip: trim(person.zip),
      city: trim(person.city),
      country: { id: (person.country as Country).id },
    },
    birthday: trim(person.birthday),
    roles: person.roles ?? [],
    taxResidences: toEntries(person.taxResidences),
  };
}

// The request of a validated form: only the fields of the account type and of the chosen classification are sent.
export function toTaxResidenceData(form: TaxResidenceForm, context: TaxResidenceFormContext): KycTaxResidenceData {
  const data: KycTaxResidenceData = { taxResidences: toEntries(form.taxResidences), confirmed: true };

  if (context.isOrganization) {
    data.entityType = form.entityType;
    if (needsCriterion(form.entityType)) data.entityCriterion = form.entityCriterion;
    if (form.entityType === TaxEntityType.PASSIVE_ENTITY) {
      data.controllingPersons = form.controllingPersons.map(toControllingPerson);
    }
  } else if (context.birthdayRequired) {
    data.birthday = form.birthday?.trim();
  }

  return data;
}

function isResidenceListComplete(rows: TaxResidenceRow[] | undefined): boolean {
  return (
    !!rows?.length &&
    rows.length <= MaxTaxResidences &&
    rows.every((row) => !!row.country && !checkTin(row.country, row.tin)) &&
    new Set(rows.map((row) => row.country?.id)).size === rows.length
  );
}

function isFilled(value: string | undefined): boolean {
  return !!value?.trim();
}

function isControllingPersonComplete(person: ControllingPersonForm): boolean {
  return (
    isFilled(person.firstName) &&
    isFilled(person.lastName) &&
    isFilled(person.street) &&
    isFilled(person.zip) &&
    isFilled(person.city) &&
    !!person.country &&
    isValidBirthday(person.birthday) &&
    !!person.roles?.length &&
    isResidenceListComplete(person.taxResidences)
  );
}

// Whether every field the form shows is filled in as the API takes it; the submit button stays disabled until then.
// The field rules of the form (e.g. the characters of an address) still run on submit.
export function isTaxResidenceFormComplete(form: TaxResidenceForm, context: TaxResidenceFormContext): boolean {
  if (!form.confirmed || !isResidenceListComplete(form.taxResidences)) return false;

  if (!context.isOrganization) return !context.birthdayRequired || isValidBirthday(form.birthday);

  const { entityType, entityCriterion, controllingPersons } = form;
  if (!entityType) return false;
  if (needsCriterion(entityType) && !criteriaOf(entityType).includes(entityCriterion as TaxEntityCriterion)) {
    return false;
  }
  if (entityType !== TaxEntityType.PASSIVE_ENTITY) return true;

  return (
    !!controllingPersons?.length &&
    controllingPersons.length <= MaxControllingPersons &&
    controllingPersons.every(isControllingPersonComplete)
  );
}

// --- FINDINGS OF THE API --- //

// The findings of a refused submission: the API answers 400 with a list of messages; the SDK passes the list on, or
// one message.
export function getApiFindings(error: { message?: unknown } | undefined): string[] {
  const message = error?.message;
  if (Array.isArray(message)) return message.filter((m): m is string => typeof m === 'string' && m.trim() !== '');
  return typeof message === 'string' && message.trim() !== '' ? [message] : [];
}

export interface FindingLocation {
  // 1-based numbers of the controlling person and of the tax residence the finding is about, if any
  person?: number;
  residence?: number;
  // the rest of the message, e.g. "tin is required for a tax residence in Germany (DE)"
  text: string;
}

// Splits the field path the API puts in front of a finding ("controllingPersons.0.taxResidences.1.tin ...") into the
// row it is about, so the form can name the row in the user's words.
export function locateFinding(finding: string): FindingLocation {
  const match = /^(?:controllingPersons\.(\d+)\.)?(?:taxResidences\.(\d+)\.)?([\s\S]*)$/.exec(
    finding,
  ) as RegExpExecArray;
  const [, person, residence, text] = match;

  return {
    person: person != null ? Number(person) + 1 : undefined,
    residence: residence != null ? Number(residence) + 1 : undefined,
    text: text.trim(),
  };
}
