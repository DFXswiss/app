import { Country, UserRole } from '@dfx.swiss/react';
import type { OrganizationDetail } from 'src/hooks/compliance.hook';

export const EDITABLE_ORGANIZATION_FIELDS = ['name', 'street', 'houseNumber', 'zip', 'location'] as const;
export type EditableOrganizationField = (typeof EDITABLE_ORGANIZATION_FIELDS)[number];

// The operatorMutation keys that write the linked organization row of an organization account.
const ORGANIZATION_PAYLOAD_KEYS: Record<EditableOrganizationField, string> = {
  name: 'organizationName',
  street: 'organizationStreet',
  houseNumber: 'organizationHouseNumber',
  zip: 'organizationZip',
  location: 'organizationLocation',
};

export interface OrganizationEditValues {
  text: Record<EditableOrganizationField, string>;
  countryId?: number;
}

export interface OrganizationEditPlan {
  payload: Record<string, string | number>;
  errors: string[];
}

// The API writes the linked organization row only for these account types; on any other account the
// organization keys reach the account's own columns, which this section does not show.
const ORGANIZATION_ACCOUNT_TYPES = ['Organization', 'SoleProprietorship'];

// Same order as EDITABLE_ORGANIZATION_FIELDS, minus the name, which stays Admin-only.
const COMPLIANCE_ORGANIZATION_FIELDS = ['street', 'houseNumber', 'zip', 'location'] as const;

/** Organization text fields a role may edit through this form; undefined for a role without the form. */
export function editableOrganizationFields(
  role: UserRole | undefined,
): readonly EditableOrganizationField[] | undefined {
  switch (role) {
    case UserRole.ADMIN:
      return EDITABLE_ORGANIZATION_FIELDS;
    case UserRole.COMPLIANCE:
      return COMPLIANCE_ORGANIZATION_FIELDS;
    default:
      return undefined;
  }
}

// On the audited operatorMutation route Admin edits every organization field and Compliance the address
// and the country; the API refuses the name for Compliance and every organization key for other roles
// with 403.
export function canEditOrganization(role: UserRole | undefined, accountType: string | undefined): boolean {
  return (
    editableOrganizationFields(role) !== undefined &&
    accountType !== undefined &&
    ORGANIZATION_ACCOUNT_TYPES.includes(accountType)
  );
}

/** Values the form starts with: text fields from the organization (missing → ''), country by symbol. */
export function initialOrganizationEditValues(
  organization: OrganizationDetail,
  countries: Country[],
): OrganizationEditValues {
  const text = {} as Record<EditableOrganizationField, string>;
  for (const field of EDITABLE_ORGANIZATION_FIELDS) {
    text[field] = organization[field] ?? '';
  }

  const countrySymbol = organization.country?.symbol;
  return {
    text,
    countryId: countrySymbol ? countries.find((country) => country.symbol === countrySymbol)?.id : undefined,
  };
}

/**
 * Compares the edited values in `fields` against the initial ones and builds the operatorMutation body
 * (changed fields only, under their organization keys) and any validation errors. A field outside
 * `fields` never enters the payload and never produces an error. A non-empty `errors` means the caller
 * must not save.
 */
export function planOrganizationEdit(
  initial: OrganizationEditValues,
  edited: OrganizationEditValues,
  fields: readonly EditableOrganizationField[],
): OrganizationEditPlan {
  const payload: Record<string, string | number> = {};
  const errors: string[] = [];

  for (const field of fields) {
    const before = initial.text[field].trim();
    const after = edited.text[field].trim();
    if (before === after) continue;

    if (before && !after) {
      errors.push(`${field} cannot be cleared`);
      continue;
    }

    payload[ORGANIZATION_PAYLOAD_KEYS[field]] = after;
  }

  if (edited.countryId !== initial.countryId) {
    if (edited.countryId === undefined) {
      errors.push('country cannot be cleared');
    } else {
      payload.organizationCountryId = edited.countryId;
    }
  }

  return { payload, errors };
}
