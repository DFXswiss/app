jest.mock('@dfx.swiss/react', () => ({
  useSessionContext: () => ({ isLoggedIn: false, isInitialized: true, availableBlockchains: [] }),
}));

import { AppParams, removeNonStorageParams } from '../contexts/app-handling.context';
import { APP_PARAM_URL_NAMES, walletParam } from '../util/app-param-names';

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

describe('invitation link', () => {
  it('reads invite from the URL and keeps it in the stored params', () => {
    expect(APP_PARAM_URL_NAMES.invite).toBe('invite');
    expect(removeNonStorageParams({ invite: 'Partner' }).invite).toBe('Partner');
  });

  it('signs in with the invitation wallet before the wallet param', () => {
    expect(walletParam({ invite: 'Partner', wallet: 'DFX' })).toBe('Partner');
    expect(walletParam({ wallet: 'DFX' })).toBe('DFX');
    expect(walletParam({})).toBeUndefined();
    // an empty invite is no invitation: the wallet stays
    expect(walletParam({ invite: '', wallet: 'DFX' })).toBe('DFX');
  });
});
