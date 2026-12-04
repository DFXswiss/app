jest.mock('@dfx.swiss/react', () => ({
  useSessionContext: () => ({ isLoggedIn: false, isInitialized: true, availableBlockchains: [] }),
}));

import { AppParams, removeNonStorageParams } from '../contexts/app-handling.context';

describe('removeNonStorageParams', () => {
  it('still excludes the pre-existing transient params (regression guard)', () => {
    const params: AppParams = {
      address: 'addr',
      signature: 'sig',
      pubkey: 'pk',
      session: 'jwt',
      autoStart: 'true',
      assetIn: 'EUR',
    };
    const result = removeNonStorageParams(params);
    expect(result.address).toBeUndefined();
    expect(result.signature).toBeUndefined();
    expect(result.pubkey).toBeUndefined();
    expect(result.session).toBeUndefined();
    expect(result.autoStart).toBeUndefined();
  });

  // The widget rebuilds its parameters with this function after a forced logout; its `bank-account` attribute is host
  // configuration and stays. The storage paths drop the parameter themselves (SEC-077, app-handling-context.test.tsx).
  it('keeps the bank-account parameter for the widget attributes', () => {
    const params: AppParams = { assetIn: 'ETH', bankAccount: 'DE89370400440532013000' };
    const result = removeNonStorageParams(params);
    expect(result.bankAccount).toBe('DE89370400440532013000');
    expect(result.assetIn).toBe('ETH');
  });

  it('leaves legitimately storable params untouched', () => {
    const params: AppParams = { assetIn: 'EUR', blockchain: 'Ethereum' };
    const result = removeNonStorageParams(params);
    expect(result.assetIn).toBe('EUR');
    expect(result.blockchain).toBe('Ethereum');
  });
});
