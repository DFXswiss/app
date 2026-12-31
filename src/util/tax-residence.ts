import {
  ControllingPersonRole,
  Country,
  KycTaxControllingPerson,
  KycTaxResidenceData,
  KycTaxResidenceEntry,
  MaxControllingPersons,
  MaxTaxResidences,
  TaxEntityCriteria,
  TaxEntityCriterion,
  TaxEntityType,
  TaxTinRequirement,
} from '@dfx.swiss/react';

// The tax self-certification (KYC step TaxResidence, crypto AEOI / CARF): which fields the form shows, whether the
// mandatory ones are filled, the request it sends and the findings the API answers. The DFX API validates the content
// (DFXswiss/backend, KycTaxResidenceService) and refuses a wrong entry with a finding the form shows. Which country
// takes a TIN, for which person type, is data of the country list (Country.tinIndividual, tinEntity); its format is
// shown as the hint tinFormatDescription. No country is special-cased here.

// --- TIN OF A ROW --- //

export enum TinError {
  REQUIRED = 'Required',
  // an optional TIN: neither a TIN nor "no TIN received"
  TIN_OR_NO_TIN = 'TinOrNoTin',
}

// A TIN as the API takes it: without whitespace.
export function normalizeTin(tin: string | undefined): string {
  return (tin ?? '').replace(/\s+/g, '');
}

// The one rule of the TIN of a tax residence, per country and person type, from the
// country list of the API: tinEntity for the residences of an organization account itself, tinIndividual for those of
// an individual and of every controlling person. Required: a TIN must be given. Optional: a TIN, or the declaration
// that none was received (noTin), which the API sends to manual review. NotIssued: neither is asked. A country list
// without these fields, which comes from an API without the TaxResidence step, or with another value asks no TIN for
// the row; should an API ever ask one there, it refuses the missing TIN with a finding the form shows.
export function tinRequirement(country: Country | undefined, isEntity: boolean): TaxTinRequirement {
  const value = isEntity ? country?.tinEntity : country?.tinIndividual;
  const levels: string[] = Object.values(TaxTinRequirement);
  return value && levels.includes(value) ? value : TaxTinRequirement.NOT_ISSUED;
}

// Whether the TIN field of a tax residence is filled as its level asks, or undefined when it is or no TIN is asked:
// Required needs a TIN, Optional a TIN or "no TIN received", NotIssued nothing. Only the presence is checked here; the
// API validates the TIN itself (length and the country's format) and refuses a wrong one with a finding for the row.
export function checkTin(
  country: Country | undefined,
  tin: string | undefined,
  isEntity: boolean,
  noTin = false,
): TinError | undefined {
  const level = tinRequirement(country, isEntity);
  if (level === TaxTinRequirement.NOT_ISSUED || (level === TaxTinRequirement.OPTIONAL && noTin)) return undefined;
  if (normalizeTin(tin)) return undefined;

  return level === TaxTinRequirement.REQUIRED ? TinError.REQUIRED : TinError.TIN_OR_NO_TIN;
}

// A date of birth as the form takes it: YYYY-MM-DD, a real calendar date, not in the future.
export function isValidBirthday(value: string | undefined, now: Date = new Date()): boolean {
  const day = value?.trim() ?? '';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return false;

  // Read as the API reads it (parseCalendarDay of DFXswiss/backend), so every year from 0000 to 9999 is a year: the
  // date parser moves a day the calendar does not have (30 February) into the next month instead of refusing it, so
  // the date is compared with the day it was written as.
  const date = new Date(`${day}T00:00:00.000Z`);
  const isCalendarDate = !isNaN(date.getTime()) && date.toISOString().split('T')[0] === day;

  return isCalendarDate && date.getTime() <= now.getTime();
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
  // "I have not received a TIN from this country", offered where the TIN is optional
  noTin?: boolean;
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
  noTaxResidence?: boolean;
}

export interface TaxResidenceForm {
  taxResidences: TaxResidenceRow[];
  // "I have no tax residence": it replaces the rows, which stay in the form (not shown, not sent) until it is taken back
  noTaxResidence?: boolean;
  birthday?: string;
  entityType?: TaxEntityType;
  entityCriterion?: TaxEntityCriterion;
  controllingPersons: ControllingPersonForm[];
  confirmed: boolean;
}

export interface TaxResidenceFormContext {
  isOrganization: boolean;
  birthdayRequired: boolean;
  confirmationRequired: boolean;
}

export function emptyResidence(): TaxResidenceRow {
  return { country: undefined, tin: '', noTin: false };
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
    noTaxResidence: false,
  };
}

export function emptyTaxResidenceForm(): TaxResidenceForm {
  return { taxResidences: [emptyResidence()], noTaxResidence: false, controllingPersons: [], confirmed: false };
}

// The request with the declaration "no tax residence" (noTaxResidence), which the SDK's types do not declare yet: it is
// sent instead of the list `taxResidences`, never with it, for the account and for each controlling person.
type Declaration = { taxResidences: KycTaxResidenceEntry[] } | { noTaxResidence: true };

export type TaxControllingPersonRequest = Omit<KycTaxControllingPerson, 'taxResidences'> & Declaration;

// The SDK type declares the confirmation as mandatory; an API that answers confirmationRequired false takes the request
// without it.
export type TaxResidenceRequest = Omit<KycTaxResidenceData, 'taxResidences' | 'controllingPersons' | 'confirmed'> &
  Declaration & { controllingPersons?: TaxControllingPersonRequest[]; confirmed?: boolean };

// The countries chosen in a list of tax residences, except the one of the row `except`, so each country is chosen once.
export function chosenCountryIds(rows: TaxResidenceRow[] | undefined, except?: number): number[] {
  return (rows ?? []).flatMap((row, i) => (i !== except && row.country ? [row.country.id] : []));
}

// The entries of a validated list: a TIN where the level asks one, noTin instead where an optional TIN was declared as
// not received, neither where the country issues none (a TIN or tick left from an earlier country is not sent).
function toEntries(rows: TaxResidenceRow[], isEntity: boolean): KycTaxResidenceEntry[] {
  return rows.map(({ country, tin, noTin }): KycTaxResidenceEntry => {
    const entry = { country: { id: (country as Country).id } };

    switch (tinRequirement(country, isEntity)) {
      case TaxTinRequirement.NOT_ISSUED:
        return entry;

      case TaxTinRequirement.OPTIONAL:
        if (noTin) return { ...entry, noTin: true };
        break;
    }

    return { ...entry, tin: normalizeTin(tin) };
  });
}

interface Declarant {
  taxResidences: TaxResidenceRow[];
  noTaxResidence?: boolean;
}

function toDeclaration({ taxResidences, noTaxResidence }: Declarant, isEntity: boolean): Declaration {
  return noTaxResidence ? { noTaxResidence: true } : { taxResidences: toEntries(taxResidences, isEntity) };
}

function toControllingPerson(person: ControllingPersonForm): TaxControllingPersonRequest {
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
    // a controlling person is a natural person: the individuals setting applies
    ...toDeclaration(person, false),
  };
}

// The request of a validated form: only the fields of the account type and of the chosen classification are sent, and
// the confirmation only when the form asked for it.
export function toTaxResidenceData(form: TaxResidenceForm, context: TaxResidenceFormContext): TaxResidenceRequest {
  const data: TaxResidenceRequest = {
    ...toDeclaration(form, context.isOrganization),
    ...(context.confirmationRequired ? { confirmed: form.confirmed } : {}),
  };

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

// The declaration "no tax residence", or 1 to MaxTaxResidences complete rows with each country once.
function isDeclarationComplete({ taxResidences: rows, noTaxResidence }: Declarant, isEntity: boolean): boolean {
  if (noTaxResidence) return true;

  return (
    !!rows?.length &&
    rows.length <= MaxTaxResidences &&
    rows.every((row) => !!row.country && !checkTin(row.country, row.tin, isEntity, row.noTin)) &&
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
    isDeclarationComplete(person, false)
  );
}

// Whether every field the form shows is filled in as the API takes it; the submit button stays disabled until then.
// The field rules of the form (a mandatory field filled, the date format) still run on submit.
export function isTaxResidenceFormComplete(form: TaxResidenceForm, context: TaxResidenceFormContext): boolean {
  if (context.confirmationRequired && !form.confirmed) return false;
  if (!isDeclarationComplete(form, context.isOrganization)) return false;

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

// A finding the form shows: the API's message with the state of the submitted form it was given for. The API names
// rows by their position in the submission, so a finding is true only while the lists have the shape they were sent
// with (structure) and the part it names holds the value that was sent (scope).
export interface ShownFinding {
  text: string;
  structure: string;
  scope: string;
}

// The shape the row numbers of a submission depend on: the classification (it decides whether controlling persons are
// sent) and the number of rows of every list, which is 0 with the declaration "no tax residence".
function formStructure(form: TaxResidenceForm): string {
  const sentRows = ({ taxResidences, noTaxResidence }: Declarant) => (noTaxResidence ? 0 : taxResidences.length);
  return JSON.stringify([form.entityType ?? null, sentRows(form), form.controllingPersons.map(sentRows)]);
}

const FormFields = [
  'taxResidences',
  'noTaxResidence',
  'birthday',
  'entityType',
  'entityCriterion',
  'controllingPersons',
  'confirmed',
];
const PersonFields = Object.keys(emptyControllingPerson());
const ResidenceFields = Object.keys(emptyResidence());

// The value of the part of the form a finding names: the field of the row, person or form its message starts with
// ("taxResidences.1.tin must …" names the TIN of the second row), or that whole row, person or form when the message
// names no field of the form (the API's "address.street …" of a controlling person). A finding of a tax residence row
// holds for the country of that row as well: the API checks the TIN of a row against its country and names that
// country ("taxResidences.1.tin does not match the TIN format of Austria (AT): …").
function findingScope(form: TaxResidenceForm, finding: string): string {
  const { person, residence, text } = locateFinding(finding);

  let part: unknown = form;
  let fields = FormFields;
  let rowCountry: number | null = null;
  if (person != null) {
    part = form.controllingPersons[person - 1];
    fields = PersonFields;
  }
  if (residence != null) {
    const row = (part as { taxResidences?: TaxResidenceRow[] } | undefined)?.taxResidences?.[residence - 1];
    rowCountry = row?.country?.id ?? null;
    part = row;
    fields = ResidenceFields;
  }

  const field = (/^[A-Za-z]+/.exec(text) ?? [])[0];
  if (field && fields.includes(field)) part = (part as Record<string, unknown> | undefined)?.[field];

  return JSON.stringify(residence != null ? [rowCountry, part ?? null] : (part ?? null));
}

// The findings the API answered for the submission of `submitted`.
export function toShownFindings(findings: string[], submitted: TaxResidenceForm): ShownFinding[] {
  const structure = formStructure(submitted);
  return findings.map((text) => ({ text, structure, scope: findingScope(submitted, text) }));
}

// The findings that still hold for the form as it is now: a row or controlling person added or removed, or another
// classification, moves the positions the API named, so no finding of that submission is shown any more; a finding
// whose part was edited, or whose row got another country, is dropped as well. Returns the same list when every finding
// still holds.
export function currentFindings(shown: ShownFinding[], form: TaxResidenceForm): ShownFinding[] {
  const structure = formStructure(form);
  const kept = shown.filter(
    (finding) => finding.structure === structure && finding.scope === findingScope(form, finding.text),
  );
  return kept.length === shown.length ? shown : kept;
}
