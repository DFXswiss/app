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
