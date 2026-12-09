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
  organizationName?: string;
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
    },
    address: {
      street: params.street,
      houseNumber: params.houseNumber,
      zip: params.zip,
      city: params.city,
      country: findCountry(countries, params.country),
    },
    organizationName: params.organizationName,
    organizationAddress: {
      street: params.organizationStreet,
      houseNumber: params.organizationHouseNumber,
      zip: params.organizationZip,
      city: params.organizationCity,
      country: findCountry(organizationCountries, params.organizationCountry),
    },
  };
}

/** An organization address without any value: what the personal-data form holds where it shows none. */
export const EMPTY_KYC_ADDRESS = {
  street: undefined,
  houseNumber: undefined,
  zip: undefined,
  city: undefined,
  country: undefined,
} as unknown as KycAddress;

/** Whether the personal-data form shows the organization fields for this account type. */
export function showsOrganization(accountType?: AccountType): boolean {
  return accountType != null && accountType !== AccountType.PERSONAL;
}

/**
 * The values of the personal-data form that depend on the account type the customer chose: the address and, only
 * for an account type that shows them, the organization name and address. A value the form does not show is
 * never filled, so it cannot be submitted unseen.
 */
export function kycPrefillForAccountType(
  prefill: KycPrefill,
  accountType: AccountType,
  ipCountry?: Country,
): Pick<KycPersonalData, 'address' | 'organizationName'> & { organizationAddress: KycAddress } {
  // a link that names another account type describes another customer, so its addresses do not apply
  const applies = !prefill.accountType || prefill.accountType === accountType;
  const organization = applies && showsOrganization(accountType);

  return {
    address: {
      street: applies ? prefill.address.street : undefined,
      houseNumber: applies ? prefill.address.houseNumber : undefined,
      zip: applies ? prefill.address.zip : undefined,
      city: applies ? prefill.address.city : undefined,
      country: (applies && prefill.address.country) || ipCountry,
    } as KycAddress,
    organizationName: organization ? prefill.organizationName : undefined,
    organizationAddress: organization
      ? ({
          street: prefill.organizationAddress.street,
          houseNumber: prefill.organizationAddress.houseNumber,
          zip: prefill.organizationAddress.zip,
          city: prefill.organizationAddress.city,
          country: prefill.organizationAddress.country,
        } as KycAddress)
      : { ...EMPTY_KYC_ADDRESS },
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
