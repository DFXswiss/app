// knownPasskeyOnDevice (#2225): whether the login card of the passkey wallet shows as for a first visit. It reads the
// wallet package's own credential cache (the real CredentialCache of @dfx.swiss/wallet on jsdom's localStorage), under
// the key createWalletClient gives it, and stores nothing itself.
const mockWalletEnvForHost = jest.fn((_hostname: unknown) => 'loc');

jest.mock('../components/home/wallet/passkey-host', () => ({
  ...jest.requireActual('../components/home/wallet/passkey-host'),
  walletEnvForHost: (hostname: unknown) => mockWalletEnvForHost(hostname),
}));

import { knownPasskeyOnDevice } from '../components/home/wallet/wallet-client';

// jsdom serves the page from localhost: the loc app keeps its cache under the plain prefix, a STG build on localhost
// under a prefix of its own.
const LOC_KEY = 'dfx.wallet.credentials.v1.localhost';
const STG_ON_LOCALHOST_KEY = 'dfx.wallet.credentials.v1.stg.localhost';

function entry(credentialId: string, state: 'pending' | 'active' | 'revoked') {
  return { credentialId, rpId: 'localhost', state, createdAt: 1 };
}

describe('knownPasskeyOnDevice', () => {
  beforeEach(() => {
    window.localStorage.clear();
    mockWalletEnvForHost.mockReturnValue('loc');
  });

  afterEach(() => {
    jest.restoreAllMocks();
    window.localStorage.clear();
  });

  it('answers false for a browser without a cached passkey and writes nothing', () => {
    expect(knownPasskeyOnDevice()).toBe(false);
    expect(window.localStorage.length).toBe(0);
  });

  it('answers true once the cache holds a passkey of this page that is not revoked', () => {
    window.localStorage.setItem(LOC_KEY, JSON.stringify([entry('YQ', 'active')]));
    expect(knownPasskeyOnDevice()).toBe(true);
    window.localStorage.setItem(LOC_KEY, JSON.stringify([entry('Yg', 'pending')]));
    expect(knownPasskeyOnDevice()).toBe(true);
  });

  it('answers false when every cached passkey is revoked', () => {
    window.localStorage.setItem(LOC_KEY, JSON.stringify([entry('YQ', 'revoked')]));
    expect(knownPasskeyOnDevice()).toBe(false);
  });

  it('ignores an entry the package does not count and a value that is no list', () => {
    window.localStorage.setItem(LOC_KEY, JSON.stringify([{ credentialId: 'YQ', publicData: { evm: {} } }]));
    expect(knownPasskeyOnDevice()).toBe(false);
    window.localStorage.setItem(LOC_KEY, 'not json');
    expect(knownPasskeyOnDevice()).toBe(false);
  });

  it('reads the key of the environment the page runs against', () => {
    window.localStorage.setItem(LOC_KEY, JSON.stringify([entry('YQ', 'active')]));
    mockWalletEnvForHost.mockReturnValue('stg');
    expect(knownPasskeyOnDevice()).toBe(false);
    window.localStorage.setItem(STG_ON_LOCALHOST_KEY, JSON.stringify([entry('Yg', 'active')]));
    expect(knownPasskeyOnDevice()).toBe(true);
  });

  it('answers false when the storage cannot be read', () => {
    jest.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('SecurityError');
    });
    expect(knownPasskeyOnDevice()).toBe(false);
  });

  it('answers false when the cache cannot be located', () => {
    mockWalletEnvForHost.mockImplementation(() => {
      throw new Error('no environment');
    });
    expect(knownPasskeyOnDevice()).toBe(false);
  });
});
