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
import { kycPrefill, kycPrefillAddresses, useKycPrefill, useMailPrefill } from '../hooks/kyc-prefill.hook';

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
      personalData: { firstName: 'Eva', lastName: 'Muster', phone: '+41790000000', organizationName: 'Muster AG' },
      address: { street: 'Bahnhofstrasse', houseNumber: '1', zip: '8000', city: 'Zürich', country: CH },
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
      personalData: { firstName: undefined, lastName: undefined, phone: undefined, organizationName: undefined },
      address: { street: undefined, houseNumber: undefined, zip: undefined, city: undefined, country: undefined },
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

describe('kycPrefillAddresses', () => {
  const prefill = kycPrefill(
    {
      accountType: 'Organization',
      street: 'Bahnhofstrasse',
      houseNumber: '1',
      zip: '8000',
      city: 'Zürich',
      country: 'CH',
      organizationStreet: 'Hauptstrasse',
      organizationHouseNumber: '2',
      organizationZip: '10115',
      organizationCity: 'Berlin',
      organizationCountry: 'DE',
    },
    [CH, DE],
    [US, DE],
  );

  it('fills the addresses for the account type of the link', () => {
    expect(kycPrefillAddresses(prefill, 'Organization' as never, DE as never)).toEqual({
      address: { street: 'Bahnhofstrasse', houseNumber: '1', zip: '8000', city: 'Zürich', country: CH },
      organizationAddress: { street: 'Hauptstrasse', houseNumber: '2', zip: '10115', city: 'Berlin', country: DE },
    });
  });

  it('leaves the addresses empty, with the country of the location, for another account type', () => {
    expect(kycPrefillAddresses(prefill, 'Personal' as never, DE as never)).toEqual({
      address: { street: undefined, houseNumber: undefined, zip: undefined, city: undefined, country: DE },
      organizationAddress: {
        street: undefined,
        houseNumber: undefined,
        zip: undefined,
        city: undefined,
        country: undefined,
      },
    });
  });

  it('fills the addresses for any account type when the link names none, falling back to the location', () => {
    const withoutType = kycPrefill({ street: 'Gasse' }, [CH], [US]);

    expect(kycPrefillAddresses(withoutType, 'Personal' as never, CH as never).address).toEqual({
      street: 'Gasse',
      houseNumber: undefined,
      zip: undefined,
      city: undefined,
      country: CH,
    });
    expect(kycPrefillAddresses(withoutType, 'Personal' as never).address.country).toBeUndefined();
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
