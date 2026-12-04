import { AccountType, Country, KycAddress, KycPersonalData } from '@dfx.swiss/react';
import { AppParams } from '../contexts/app-handling.context';
import { useSettingsContext } from '../contexts/settings.context';
import { useAppParams } from './app-params.hook';

/**
 * Values a link (`account-type`, `first-name`, ...) brings for the KYC personal-data form. They only pre-fill
 * those forms: the customer sees them and submits the form; nothing is sent for the account by itself (SEC-082).
 */
export interface KycPrefill {
  /** The account type of the link, when it names a known one. */
  accountType?: AccountType;
  /** Values that do not depend on the account type: names and phone number. */
  personalData: Partial<KycPersonalData>;
  address: Partial<KycAddress>;
  organizationAddress: Partial<KycAddress>;
}

function findCountry(countries: Country[], value?: string): Country | undefined {
  return value ? countries.find((c) => c.symbol === value || c.name === value) : undefined;
}

export function kycPrefill(params: AppParams, countries: Country[], organizationCountries: Country[]): KycPrefill {
  return {
    accountType: Object.values(AccountType).find((t) => t === params.accountType),
    personalData: {
      firstName: params.firstName,
      lastName: params.lastName,
      phone: params.phone,
      organizationName: params.organizationName,
    },
    address: {
      street: params.street,
      houseNumber: params.houseNumber,
      zip: params.zip,
      city: params.city,
      country: findCountry(countries, params.country),
    },
    organizationAddress: {
      street: params.organizationStreet,
      houseNumber: params.organizationHouseNumber,
      zip: params.organizationZip,
      city: params.organizationCity,
      country: findCountry(organizationCountries, params.organizationCountry),
    },
  };
}

/** The addresses of the personal-data form for the account type the customer chose. */
export function kycPrefillAddresses(
  prefill: KycPrefill,
  accountType: AccountType,
  ipCountry?: Country,
): Pick<KycPersonalData, 'address' | 'organizationAddress'> {
  // a link that names another account type describes another customer, so its addresses do not apply
  const applies = !prefill.accountType || prefill.accountType === accountType;

  return {
    address: {
      street: applies ? prefill.address.street : undefined,
      houseNumber: applies ? prefill.address.houseNumber : undefined,
      zip: applies ? prefill.address.zip : undefined,
      city: applies ? prefill.address.city : undefined,
      country: (applies && prefill.address.country) || ipCountry,
    } as KycAddress,
    organizationAddress: {
      street: applies ? prefill.organizationAddress.street : undefined,
      houseNumber: applies ? prefill.organizationAddress.houseNumber : undefined,
      zip: applies ? prefill.organizationAddress.zip : undefined,
      city: applies ? prefill.organizationAddress.city : undefined,
      country: applies ? prefill.organizationAddress.country : undefined,
    } as KycAddress,
  };
}

/** The mail address of a link, to pre-fill a mail field. */
export function useMailPrefill(): string | undefined {
  return useAppParams().mail?.trim() || undefined;
}

export function useKycPrefill(): KycPrefill {
  const params = useAppParams();
  const { allowedCountries, allowedOrganizationCountries } = useSettingsContext();

  return kycPrefill(params, allowedCountries, allowedOrganizationCountries);
}
