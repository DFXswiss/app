jest.mock('@dfx.swiss/react', () => ({
  UserRole: {
    USER: 'User',
    VIP: 'VIP',
    SUPPORT: 'Support',
    MARKETING: 'Marketing',
    COMPLIANCE: 'Compliance',
    ADMIN: 'Admin',
  },
}));

import type { Country } from '@dfx.swiss/react';
import type { OrganizationDetail } from 'src/hooks/compliance.hook';
import {
  EDITABLE_ORGANIZATION_FIELDS,
  initialOrganizationEditValues,
  OrganizationEditValues,
  planOrganizationEdit,
} from 'src/util/organization-edit.util';

const countries = [
  { id: 1, symbol: 'CH', name: 'Switzerland' },
  { id: 2, symbol: 'DE', name: 'Germany' },
] as Country[];

function values(overrides: Partial<OrganizationEditValues['text']> = {}, countryId?: number): OrganizationEditValues {
  return {
    text: { name: 'DFX AG', street: 'Bahnhofstrasse', houseNumber: '7', zip: '6300', location: 'Zug', ...overrides },
    countryId,
  };
}

describe('organization-edit.util', () => {
  it('lists the organization address fields in the order of the section', () => {
    expect(EDITABLE_ORGANIZATION_FIELDS).toEqual(['name', 'street', 'houseNumber', 'zip', 'location']);
  });

  describe('initialOrganizationEditValues', () => {
    it('takes the text fields and resolves the country by symbol', () => {
      const organization: OrganizationDetail = {
        name: 'DFX AG',
        street: 'Bahnhofstrasse',
        houseNumber: '7',
        zip: '6300',
        location: 'Zug',
        country: { symbol: 'DE', name: 'Germany' },
      };

      expect(initialOrganizationEditValues(organization, countries)).toEqual(values({}, 2));
    });

    it('uses an empty text for a missing field and no country without a symbol or a match', () => {
      expect(initialOrganizationEditValues({ country: { name: 'Nowhere' } }, countries)).toEqual({
        text: { name: '', street: '', houseNumber: '', zip: '', location: '' },
        countryId: undefined,
      });
      expect(initialOrganizationEditValues({ country: { symbol: 'XX' } }, countries).countryId).toBeUndefined();
    });
  });

  describe('planOrganizationEdit', () => {
    const all = EDITABLE_ORGANIZATION_FIELDS;
    const compliance = ['street', 'houseNumber', 'zip', 'location'] as const;

    it('sends nothing and reports nothing without a change', () => {
      expect(planOrganizationEdit(values({}, 1), values({ name: '  DFX AG  ' }, 1), all)).toEqual({
        payload: {},
        errors: [],
      });
    });

    it('sends only the changed fields, trimmed, under their organization keys', () => {
      const edited = values(
        { name: ' DFX Swiss AG ', street: 'Neugasse', houseNumber: '9', zip: '6301', location: 'Baar' },
        2,
      );

      expect(planOrganizationEdit(values({}, 1), edited, all)).toEqual({
        payload: {
          organizationName: 'DFX Swiss AG',
          organizationStreet: 'Neugasse',
          organizationHouseNumber: '9',
          organizationZip: '6301',
          organizationLocation: 'Baar',
          organizationCountryId: 2,
        },
        errors: [],
      });
    });

    it('fills an empty field and sets a first country', () => {
      expect(planOrganizationEdit(values({ zip: '' }), values({ zip: '6300' }, 1), all)).toEqual({
        payload: { organizationZip: '6300', organizationCountryId: 1 },
        errors: [],
      });
    });

    it('refuses to clear a field or the country', () => {
      expect(planOrganizationEdit(values({}, 1), values({ name: '   ', location: '' }), all)).toEqual({
        payload: {},
        errors: ['name cannot be cleared', 'location cannot be cleared', 'country cannot be cleared'],
      });
    });

    it('never sends or checks a field outside the given fields, but the address and the country', () => {
      const edited = values({ name: 'Other AG', street: 'Neugasse' }, 2);

      expect(planOrganizationEdit(values({}, 1), edited, compliance)).toEqual({
        payload: { organizationStreet: 'Neugasse', organizationCountryId: 2 },
        errors: [],
      });
      expect(planOrganizationEdit(values({}, 1), values({ name: '' }, 1), compliance)).toEqual({
        payload: {},
        errors: [],
      });
    });
  });
});
