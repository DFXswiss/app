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

// On the audited operatorMutation route the organization fields are Admin-only: the API refuses them for
// Compliance and Support with 403.
export function canEditOrganization(role: UserRole | undefined, accountType: string | undefined): boolean {
  return role === UserRole.ADMIN && accountType !== undefined && ORGANIZATION_ACCOUNT_TYPES.includes(accountType);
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
 * Compares the edited values against the initial ones and builds the operatorMutation body (changed
 * fields only, under their organization keys) and any validation errors. A non-empty `errors` means the
 * caller must not save.
 */
export function planOrganizationEdit(
  initial: OrganizationEditValues,
  edited: OrganizationEditValues,
): OrganizationEditPlan {
  const payload: Record<string, string | number> = {};
  const errors: string[] = [];

  for (const field of EDITABLE_ORGANIZATION_FIELDS) {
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
