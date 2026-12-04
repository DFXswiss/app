jest.mock('@dfx.swiss/wallet', () => ({
  RP_IDS: { prd: 'app.dfx.swiss', dev: 'dev-app.dfx.swiss', stg: 'stg-app.dfx.swiss', loc: 'localhost' },
}));

import { PASSKEY_NOW_ONLY_ONE, passkeyLastCredential } from '../components/home/wallet/passkey-host';

describe('passkeyLastCredential', () => {
  it('recognises the SDK refusal of the last passkey by its code only', () => {
    expect(passkeyLastCredential(Object.assign(new Error('last'), { code: 'last-credential' }))).toBe(true);
    expect(passkeyLastCredential({ code: 'last-credential' })).toBe(true);
    expect(passkeyLastCredential({ code: 'LastCredential' })).toBe(false);
    expect(passkeyLastCredential(new Error('last-credential'))).toBe(false);
    expect(passkeyLastCredential('last-credential')).toBe(false);
    expect(passkeyLastCredential(null)).toBe(false);
    expect(passkeyLastCredential(undefined)).toBe(false);
  });

  it('asks the user to read the warning again', () => {
    expect(PASSKEY_NOW_ONLY_ONE).toBe('This is now your only passkey. Read the warning and confirm again.');
  });
});
