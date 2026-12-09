import type { AppParams } from '../contexts/app-handling.context';

/**
 * Link parameters that would change the customer's account: the mail address, the KYC personal and organization
 * data, and the special code. A link is written by whoever sent it, so these values only pre-fill a form or wait
 * for an explicit confirmation (SEC-082), and they are never stored for a later visit (SEC-075).
 */
export const ACCOUNT_MUTATION_PARAMS: (keyof AppParams)[] = [
  'mail',
  'accountType',
  'firstName',
  'lastName',
  'street',
  'houseNumber',
  'zip',
  'city',
  'country',
  'organizationName',
  'organizationStreet',
  'organizationHouseNumber',
  'organizationZip',
  'organizationCity',
  'organizationCountry',
  'phone',
  'specialCode',
];

/** A copy of the parameters without the account-changing ones. */
export function removeAccountMutationParams(params: AppParams): AppParams {
  const copy = { ...params };
  ACCOUNT_MUTATION_PARAMS.forEach((key) => delete copy[key]);
  return copy;
}
