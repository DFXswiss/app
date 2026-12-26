jest.mock('@dfx.swiss/react', () => ({}));

import { AppParams, removeNonStorageParams } from '../contexts/app-handling.context';
import { ACCOUNT_MUTATION_PARAMS, removeAccountMutationParams } from '../util/account-mutation-params';
import { APP_PARAM_URL_NAMES } from '../util/app-param-names';

const ACCOUNT_DATA: AppParams = {
  mail: 'a@example.com',
  accountType: 'Personal',
  firstName: 'Eve',
  lastName: 'Mallory',
  street: 'Main',
  houseNumber: '1',
  zip: '8000',
  city: 'Zurich',
  country: 'CH',
  organizationName: 'Evil AG',
  organizationStreet: 'Side',
  organizationHouseNumber: '2',
  organizationZip: '8001',
  organizationCity: 'Zug',
  organizationCountry: 'CH',
  phone: '+41790000000',
  specialCode: 'FEE0',
};

describe('account-changing link parameters (SEC-075, SEC-082)', () => {
  it('names the mail, every KYC field and the special code, all of them link parameters', () => {
    expect([...ACCOUNT_MUTATION_PARAMS].sort()).toEqual(Object.keys(ACCOUNT_DATA).sort());
    ACCOUNT_MUTATION_PARAMS.forEach((key) => expect(APP_PARAM_URL_NAMES).toHaveProperty(key));
  });

  it('removes them from a copy and keeps every other parameter', () => {
    const params: AppParams = { ...ACCOUNT_DATA, wallet: 'Partner', assetOut: 'BTC' };

    expect(removeAccountMutationParams(params)).toEqual({ wallet: 'Partner', assetOut: 'BTC' });
    expect(params.mail).toBe('a@example.com');
  });

  it('keeps them out of the stored parameters', () => {
    expect(removeNonStorageParams({ ...ACCOUNT_DATA, session: 'jwt', refcode: '000-111' })).toEqual({
      refcode: '000-111',
    });
  });
});
