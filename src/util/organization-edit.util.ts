import { Country } from '@dfx.swiss/react';
import type { OrganizationDetail } from 'src/hooks/compliance.hook';

// The organization fields of the staff form, in form order. Which of them the session may edit is an answer of the API
// (permissions.editableOrganizationFields of GET support/:id); this file only builds the form values and the body.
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
