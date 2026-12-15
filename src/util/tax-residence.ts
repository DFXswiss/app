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
// that passes here is not refused for the same reason there. Which country takes a TIN, for which person type, and its
// format, is data of the country list (Country.tinIndividual, tinEntity, tinFormat, tinFormatDescription); no country
// is special-cased here.

// --- TIN FORMAT RULES --- //

// The format rule of a country is data of the API, so the form compiles it as defensively as the API does
// (DFXswiss/backend, src/subdomains/generic/kyc/utils/tin-format.ts and docs/country-enablement.md): only rules of
// the small grammar below with at most MaxTinFormatPaths ways to match are used, matched as a whole and
// case-insensitively; any other rule checks no format, so it can neither crash nor hang the form.
//
// The grammar of a rule of at most MaxTinFormatLength characters:
// - a literal: any character except \ ^ $ . | ? * + ( ) [ ] { }
// - an escape: \d \D \w \W \s \S, or one of \ ^ $ . | ? * + ( ) [ ] { } / - after a backslash
// - . (any character)
// - a bracket class [...] or [^...] of at least one item: a character except \ [ ], or an escape as above
// - a quantifier after a literal, escape, . or class: ? * + {n} {n,} {n,m} (n, m up to 4 digits, n <= m), each
//   optionally lazy (?)
// - a group ( ... ) or (?: ... ), optionally followed by ? only
// - alternation |
// Everything else is refused: other (? forms (lookarounds, named groups), backreferences, every other escape,
// anchors, a { that is no complete quantifier, a quantifier without an item, an unbalanced group, an open class.

// The longest TIN format rule the API compiles; a longer one is not used.
export const MaxTinFormatLength = 256;

// The most ways to match a usable rule may have; without a repeated group this bounds the work of one check.
export const MaxTinFormatPaths = 10_000;

const ClassEscape = String.raw`\\[dDwWsS]`;
const EscapedMeta = String.raw`\\[\\^$.|?*+()[\]{}/-]`;

// One token of the grammar at the current position (sticky); every alternative consumes at least one character.
const TinFormatToken = new RegExp(
  String.raw`(\((?:\?:)?)|(\))|(\|)|${ClassEscape}|${EscapedMeta}|\[\^?(?:[^\\[\]]|${ClassEscape}|${EscapedMeta})+\]|\.|[^\\^$.|?*+()[\]{}]`,
  'y',
);
const TinFormatQuantifier = /(?:[?*+]|\{(\d{1,4})(?:(,)(\d{1,4})?)?\})\??/y;

function quantifierCounts([token, min, comma, max]: RegExpExecArray): number | undefined {
  const unbounded = MaxTinLength + 1; // the counts a quantifier can take on a TIN of at most MaxTinLength characters
  if (token.startsWith('?')) return 2;
  if (token.startsWith('*') || token.startsWith('+') || (comma && !max)) return unbounded;
  if (!comma) return 1;
  if (+max < +min) return undefined;

  return Math.min(+max - +min + 1, unbounded);
}

// The number of ways a rule of the grammar can match, or undefined for a rule outside it: a sequence multiplies the
// ways of its items, alternatives add up, a quantifier multiplies its item by the counts it can take.
export function tinFormatPaths(format: string): number | undefined {
  if (format.length > MaxTinFormatLength) return undefined;

  const frames = [{ sum: 0, product: 1 }];
  let i = 0;

  while (i < format.length) {
    TinFormatToken.lastIndex = i;
    const token = TinFormatToken.exec(format);
    if (!token) return undefined;
    i += token[0].length;

    const [, open, close, bar] = token;
    const frame = frames[frames.length - 1];

    if (open) {
      frames.push({ sum: 0, product: 1 });
      continue;
    }

    if (bar) {
      frame.sum += frame.product;
      frame.product = 1;
      continue;
    }

    let paths = 1;

    if (close) {
      if (frames.length === 1) return undefined;
      const group = frames.pop() as { sum: number; product: number };
      paths = group.sum + group.product;
    }

    TinFormatQuantifier.lastIndex = i;
    const quantifier = TinFormatQuantifier.exec(format);
    if (quantifier) {
      const counts = quantifierCounts(quantifier);
      // a group repeats at most once (?), so no group can backtrack catastrophically
      if (counts === undefined || (close && !quantifier[0].startsWith('?'))) return undefined;

      paths *= counts;
      i += quantifier[0].length;
    }

    frames[frames.length - 1].product *= paths;
  }

  return frames.length === 1 ? frames[0].sum + frames[0].product : undefined;
}

export enum TinError {
  REQUIRED = 'Required',
  // an optional TIN: neither a TIN nor "no TIN received"
  TIN_OR_NO_TIN = 'TinOrNoTin',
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
  if (typeof format !== 'string' || !format) return undefined;

  const paths = tinFormatPaths(format);
  if (paths === undefined || paths > MaxTinFormatPaths) return undefined;

  try {
    return new RegExp(`^(?:${format})$`, 'i');
  } catch {
    return undefined; // e.g. a class range out of order like [z-a]
  }
}

// --- TIN LEVEL OF A ROW --- //

// TODO: remove this block and import TaxTinRequirement, Country.tinIndividual / tinEntity and
// KycTaxResidenceEntry.noTin from @dfx.swiss/react once DFXswiss/packages#359 is published and the pins of
// package.json are bumped to that version.
export enum TaxTinRequirement {
  REQUIRED = 'Required',
  OPTIONAL = 'Optional',
  NOT_ISSUED = 'NotIssued',
}
type TinCountry = Country & { tinIndividual?: TaxTinRequirement; tinEntity?: TaxTinRequirement };
type TinEntry = KycTaxResidenceEntry & { noTin?: true };

const TinLevels: string[] = Object.values(TaxTinRequirement);

// The one rule of the TIN of a tax residence (owner decision of 2026-12-14), per country and person type, from the
// country list of the API: tinEntity for the residences of an organization account itself, tinIndividual for those of
// an individual and of every controlling person. Required: a TIN must be given. Optional: a TIN, or the declaration
// that none was received (noTin), which the API sends to manual review. NotIssued: neither is asked. A country list
// without these fields (an API before the tax self-certification, which also has no TaxResidence step) or with another
// value asks no TIN, as the form did before for a country without tinRequired: should the two ever diverge, the API
// refuses a missing TIN with a finding the form shows.
export function tinRequirement(country: Country | undefined, isEntity: boolean): TaxTinRequirement {
  const value = isEntity ? (country as TinCountry)?.tinEntity : (country as TinCountry)?.tinIndividual;
  return value && TinLevels.includes(value) ? value : TaxTinRequirement.NOT_ISSUED;
}

// The finding for the TIN of a tax residence, or undefined when it is fine or not asked. An optional TIN is fine when
// "no TIN received" is declared instead; an entered TIN is checked against the country's format at every level.
export function checkTin(
  country: Country | undefined,
  tin: string | undefined,
  isEntity: boolean,
  noTin = false,
): TinError | undefined {
  const level = tinRequirement(country, isEntity);
  if (level === TaxTinRequirement.NOT_ISSUED || (level === TaxTinRequirement.OPTIONAL && noTin)) return undefined;

  const value = normalizeTin(tin);
  if (!value) return level === TaxTinRequirement.REQUIRED ? TinError.REQUIRED : TinError.TIN_OR_NO_TIN;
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
  };
}

export function emptyTaxResidenceForm(): TaxResidenceForm {
  return { taxResidences: [emptyResidence()], controllingPersons: [], confirmed: false };
}

// The countries chosen in a list of tax residences, except the one of the row `except`, so each country is chosen once.
export function chosenCountryIds(rows: TaxResidenceRow[] | undefined, except?: number): number[] {
  return (rows ?? []).flatMap((row, i) => (i !== except && row.country ? [row.country.id] : []));
}

// The entries of a validated list: a TIN where the level asks one, noTin instead where an optional TIN was declared as
// not received, neither where the country issues none (a TIN or tick left from an earlier country is not sent).
function toEntries(rows: TaxResidenceRow[], isEntity: boolean): KycTaxResidenceEntry[] {
  return rows.map(({ country, tin, noTin }): TinEntry => {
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
    // a controlling person is a natural person: the individuals setting applies
    taxResidences: toEntries(person.taxResidences, false),
  };
}

// The request of a validated form: only the fields of the account type and of the chosen classification are sent.
export function toTaxResidenceData(form: TaxResidenceForm, context: TaxResidenceFormContext): KycTaxResidenceData {
  const data: KycTaxResidenceData = {
    taxResidences: toEntries(form.taxResidences, context.isOrganization),
    confirmed: true,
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

function isResidenceListComplete(rows: TaxResidenceRow[] | undefined, isEntity: boolean): boolean {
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
    isResidenceListComplete(person.taxResidences, false)
  );
}

// Whether every field the form shows is filled in as the API takes it; the submit button stays disabled until then.
// The field rules of the form (e.g. the characters of an address) still run on submit.
export function isTaxResidenceFormComplete(form: TaxResidenceForm, context: TaxResidenceFormContext): boolean {
  if (!form.confirmed || !isResidenceListComplete(form.taxResidences, context.isOrganization)) return false;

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
