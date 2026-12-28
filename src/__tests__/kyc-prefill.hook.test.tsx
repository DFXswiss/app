// The values a link brings for the mail and KYC forms (SEC-082): they only pre-fill those forms.

let mockAppParams: Record<string, string | undefined> = {};

jest.mock('@dfx.swiss/react', () => ({
  AccountType: { PERSONAL: 'Personal', ORGANIZATION: 'Organization', SOLE_PROPRIETORSHIP: 'SoleProprietorship' },
}));

jest.mock('../hooks/app-params.hook', () => ({
  useAppParams: () => mockAppParams,
}));

const CH = { id: 1, symbol: 'CH', name: 'Schweiz' };
const DE = { id: 2, symbol: 'DE', name: 'Deutschland' };
const US = { id: 3, symbol: 'US', name: 'Vereinigte Staaten' };

jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({ allowedCountries: [CH, DE], allowedOrganizationCountries: [US, DE] }),
}));

import { renderHook } from '@testing-library/react';
import {
  EMPTY_KYC_ADDRESS,
  kycPrefill,
  kycPrefillForAccountType,
  showsOrganization,
  useKycPrefill,
  useMailPrefill,
} from '../hooks/kyc-prefill.hook';

describe('kycPrefill', () => {
  it('takes the account type, names, phone and both addresses of the link', () => {
    const prefill = kycPrefill(
      {
        accountType: 'Organization',
        firstName: 'Eva',
        lastName: 'Muster',
        phone: '+41790000000',
        street: 'Bahnhofstrasse',
        houseNumber: '1',
        zip: '8000',
        city: 'Zürich',
        country: 'CH',
        organizationName: 'Muster AG',
        organizationStreet: 'Hauptstrasse',
        organizationHouseNumber: '2',
        organizationZip: '10115',
        organizationCity: 'Berlin',
        organizationCountry: 'Deutschland',
      },
      [CH, DE],
      [US, DE],
    );

    expect(prefill).toEqual({
      accountType: 'Organization',
      personalData: { firstName: 'Eva', lastName: 'Muster', phone: '+41790000000' },
      address: { street: 'Bahnhofstrasse', houseNumber: '1', zip: '8000', city: 'Zürich', country: CH },
      organizationName: 'Muster AG',
      organizationAddress: { street: 'Hauptstrasse', houseNumber: '2', zip: '10115', city: 'Berlin', country: DE },
    });
  });

  it('takes each country only from its own list, by symbol or name', () => {
    expect(kycPrefill({ country: 'Vereinigte Staaten', organizationCountry: 'CH' }, [CH, DE], [US, DE])).toMatchObject({
      address: { country: undefined },
      organizationAddress: { country: undefined },
    });
    expect(kycPrefill({ country: 'Schweiz', organizationCountry: 'US' }, [CH, DE], [US, DE])).toMatchObject({
      address: { country: CH },
      organizationAddress: { country: US },
    });
  });

  it('ignores an unknown account type and works without any value', () => {
    expect(kycPrefill({ accountType: 'Admin' }, [CH], [US]).accountType).toBeUndefined();
    expect(kycPrefill({}, [CH], [US])).toEqual({
      accountType: undefined,
      personalData: { firstName: undefined, lastName: undefined, phone: undefined },
      address: { street: undefined, houseNumber: undefined, zip: undefined, city: undefined, country: undefined },
      organizationName: undefined,
      organizationAddress: {
        street: undefined,
        houseNumber: undefined,
        zip: undefined,
        city: undefined,
        country: undefined,
      },
    });
  });
});

describe('showsOrganization', () => {
  it('is true only for a chosen account type other than Personal', () => {
    expect(showsOrganization('Organization' as never)).toBe(true);
    expect(showsOrganization('SoleProprietorship' as never)).toBe(true);
    expect(showsOrganization('Personal' as never)).toBe(false);
    expect(showsOrganization(undefined)).toBe(false);
  });
});

describe('kycPrefillForAccountType', () => {
  const LINK = {
    street: 'Bahnhofstrasse',
    houseNumber: '1',
    zip: '8000',
    city: 'Zürich',
    country: 'CH',
    organizationName: 'Muster AG',
    organizationStreet: 'Hauptstrasse',
    organizationHouseNumber: '2',
    organizationZip: '10115',
    organizationCity: 'Berlin',
    organizationCountry: 'DE',
  };
  const prefill = kycPrefill({ ...LINK, accountType: 'Organization' }, [CH, DE], [US, DE]);

  it('fills the address and the organization for the account type of the link', () => {
    expect(kycPrefillForAccountType(prefill, 'Organization' as never, DE as never)).toEqual({
      address: { street: 'Bahnhofstrasse', houseNumber: '1', zip: '8000', city: 'Zürich', country: CH },
      organizationName: 'Muster AG',
      organizationAddress: { street: 'Hauptstrasse', houseNumber: '2', zip: '10115', city: 'Berlin', country: DE },
    });
  });

  it('leaves everything empty, with the country of the location, for another account type', () => {
    expect(kycPrefillForAccountType(prefill, 'Personal' as never, DE as never)).toEqual({
      address: { street: undefined, houseNumber: undefined, zip: undefined, city: undefined, country: DE },
      organizationName: undefined,
      organizationAddress: EMPTY_KYC_ADDRESS,
    });
    expect(kycPrefillForAccountType(prefill, 'SoleProprietorship' as never).organizationName).toBeUndefined();
  });

  it('never fills the organization for Personal, also when the link names Personal and an organization', () => {
    const personal = kycPrefill({ ...LINK, accountType: 'Personal' }, [CH, DE], [US, DE]);

    expect(kycPrefillForAccountType(personal, 'Personal' as never)).toEqual({
      address: { street: 'Bahnhofstrasse', houseNumber: '1', zip: '8000', city: 'Zürich', country: CH },
      organizationName: undefined,
      organizationAddress: EMPTY_KYC_ADDRESS,
    });
    // the organization of a Personal link describes no organization of this customer
    expect(kycPrefillForAccountType(personal, 'Organization' as never).organizationName).toBeUndefined();
  });

  it('fills the values for the chosen account type when the link names none, falling back to the location', () => {
    const withoutType = kycPrefill({ street: 'Gasse', organizationName: 'Gasse AG' }, [CH], [US]);

    expect(kycPrefillForAccountType(withoutType, 'Personal' as never, CH as never)).toEqual({
      address: { street: 'Gasse', houseNumber: undefined, zip: undefined, city: undefined, country: CH },
      organizationName: undefined,
      organizationAddress: EMPTY_KYC_ADDRESS,
    });
    expect(kycPrefillForAccountType(withoutType, 'Organization' as never).organizationName).toBe('Gasse AG');
    expect(kycPrefillForAccountType(withoutType, 'Personal' as never).address.country).toBeUndefined();
  });

  it('returns a new empty organization address each time', () => {
    const first = kycPrefillForAccountType(prefill, 'Personal' as never).organizationAddress;

    expect(first).not.toBe(EMPTY_KYC_ADDRESS);
    expect(first).not.toBe(kycPrefillForAccountType(prefill, 'Personal' as never).organizationAddress);
  });
});

describe('useMailPrefill and useKycPrefill', () => {
  it('trims the mail of the link and drops a blank one', () => {
    mockAppParams = { mail: '  link@example.com ' };
    expect(renderHook(() => useMailPrefill()).result.current).toBe('link@example.com');

    mockAppParams = { mail: '   ' };
    expect(renderHook(() => useMailPrefill()).result.current).toBeUndefined();

    mockAppParams = {};
    expect(renderHook(() => useMailPrefill()).result.current).toBeUndefined();
  });

  it('reads the link and the country lists of the settings', () => {
    mockAppParams = { accountType: 'Personal', country: 'DE', organizationCountry: 'US' };

    const { result } = renderHook(() => useKycPrefill());

    expect(result.current.accountType).toBe('Personal');
    expect(result.current.address.country).toBe(DE);
    expect(result.current.organizationAddress.country).toBe(US);
  });
});
