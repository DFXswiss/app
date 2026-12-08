const mockAuth = {
  login: jest.fn(),
  register: jest.fn(),
  syncAddresses: jest.fn(),
  revoke: jest.fn(),
  credentials: jest.fn(),
  exportMnemonic: jest.fn(),
};
const mockDiagnostics = jest.fn();
const mockBitcoinAccount = jest.fn();
const mockManagementCreated = jest.fn((_deps: unknown, _session: unknown) => undefined);
const mockHttpCreated = jest.fn((_options: unknown, _instance: unknown) => undefined);
const mockWalletApiCreated = jest.fn((_http: unknown, _instance: unknown) => undefined);
const mockCacheCreated = jest.fn((_storage: unknown, _key: unknown, _rpId: unknown) => undefined);
const mockAuthCreated = jest.fn((_deps: unknown) => undefined);
const mockCeremoniesCreated = jest.fn((_env: unknown) => undefined);
const mockSendCreated = jest.fn((_deps: unknown) => undefined);
const mockNetwork = jest.fn((_env: unknown) => 'regtest');
const mockWalletEnvForHost = jest.fn((_hostname: unknown) => 'stg');

jest.mock('@dfx.swiss/wallet', () => ({
  RP_IDS: { stg: 'stg-app.dfx.swiss', prd: 'app.dfx.swiss' },
  CredentialCache: function CredentialCache(storage: unknown, key: unknown, rpId: unknown) {
    mockCacheCreated(storage, key, rpId);
    return { cache: true };
  },
  PasskeyCeremonies: function PasskeyCeremonies(env: unknown) {
    mockCeremoniesCreated(env);
    return { ceremonies: true };
  },
  WalletApiAuth: function WalletApiAuth(deps: unknown) {
    mockAuthCreated(deps);
    return mockAuth;
  },
  BitcoinSend: function BitcoinSend(deps: unknown) {
    mockSendCreated(deps);
    return { deps };
  },
  walletApiBitcoinNetwork: (env: unknown) => mockNetwork(env),
  WalletManagement: function WalletManagement(deps: unknown, session: unknown) {
    mockManagementCreated(deps, session);
    return { management: true };
  },
}));

jest.mock('@dfx.swiss/core', () => ({
  DfxHttpClient: function DfxHttpClient(options: unknown) {
    const http = { http: true };
    mockHttpCreated(options, http);
    return http;
  },
  WalletApi: function WalletApi(http: unknown) {
    const api = { diagnostics: mockDiagnostics, bitcoinAccount: mockBitcoinAccount };
    mockWalletApiCreated(http, api);
    return api;
  },
}));

jest.mock('../components/home/wallet/passkey-host', () => ({
  PASSKEY_SEED_MISMATCH: 'seed mismatch',
  walletEnvForHost: (hostname: unknown) => mockWalletEnvForHost(hostname),
}));

import { credentialBytes } from '../components/home/wallet/passkey-bytes';
import type { OpenPasskey } from '../components/home/wallet/passkey-session';
import { createWalletApi, createWalletClient } from '../components/home/wallet/wallet-client';
import { Api } from '../config/api';
import { FeatureFlags } from '../config/feature-flags';

const switchedOn = FeatureFlags.walletManagement;
const apiConfig = Api as { url: string };
const originalApiUrl = apiConfig.url;
const keys = { wipe: jest.fn() } as unknown as NonNullable<OpenPasskey['keys']>;
const session: OpenPasskey = { token: 'wallet-token', credentialId: 'AQID', keys, bitcoinNetwork: 'regtest' };

function storageEntries(): Array<[string, string | null]> {
  return Array.from({ length: window.localStorage.length }, (_, i) => {
    const key = window.localStorage.key(i) as string;
    return [key, window.localStorage.getItem(key)];
  });
}

describe('createWalletClient', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockNetwork.mockReturnValue('regtest');
    mockWalletEnvForHost.mockReturnValue('stg');
    apiConfig.url = originalApiUrl;
    window.localStorage.clear();
    // The sessions below are the ones without further wallets; the switch's own cases are at the end.
    FeatureFlags.walletManagement = false;
  });

  afterAll(() => {
    apiConfig.url = originalApiUrl;
    FeatureFlags.walletManagement = switchedOn;
  });

  it('builds the wallet-api client on <api>/<version> without a customer token', () => {
    apiConfig.url = 'https://api.example.test/';
    const api = createWalletApi();
    expect(mockHttpCreated.mock.calls[0][0]).toEqual({ apiUrl: `https://api.example.test/${Api.version}` });
    expect(mockWalletApiCreated.mock.calls[0][0]).toBe(mockHttpCreated.mock.calls[0][1]);
    expect(api).toBe(mockWalletApiCreated.mock.calls[0][1]);
  });

  it('wires WalletApiAuth with the host environment, its relying party and the regtest network', () => {
    const client = createWalletClient();
    expect(mockWalletEnvForHost).toHaveBeenCalledWith(window.location.hostname);
    expect(mockCacheCreated).toHaveBeenCalledWith(undefined, 'dfx.wallet.credentials.v1', 'stg-app.dfx.swiss');
    expect(mockCeremoniesCreated).toHaveBeenCalledWith('stg');
    expect(mockAuthCreated).toHaveBeenCalledWith({
      api: mockWalletApiCreated.mock.calls[0][1],
      ceremonies: { ceremonies: true },
      env: 'stg',
      cache: { cache: true },
    });
    expect(mockNetwork).toHaveBeenCalledWith('stg');
    expect(client.bitcoinNetwork).toBe('regtest');
  });

  it('moves the old backend-passkey app entry out of the cache key before the CredentialCache is built', () => {
    const key = 'dfx.wallet.credentials.v1.stg-app.dfx.swiss';
    const oldApp = JSON.stringify([
      {
        credentialId: 'b2xk',
        rpId: 'stg-app.dfx.swiss',
        state: 'active',
        seedCheckAddress: '0x1',
        publicData: { seedCheckAddress: '0x1', evm: [{ index: 0, address: '0x1' }], bitcoin: { network: 'testnet4' } },
      },
    ]);
    window.localStorage.setItem(key, oldApp);
    let seenByCache: string | null = 'not built';
    mockCacheCreated.mockImplementationOnce(() => {
      seenByCache = window.localStorage.getItem(key);
      return undefined;
    });

    createWalletClient();

    expect(seenByCache).toBeNull();
    const archived = storageEntries()
      .map(([stored]) => stored)
      .filter((stored) => stored.startsWith(`${key}.legacy-`));
    expect(archived).toHaveLength(1);
    expect(window.localStorage.getItem(archived[0])).toBe(oldApp);
  });

  it('opens a session from login and register with the wallet token, never a customer token', async () => {
    mockAuth.login.mockResolvedValue({
      token: 'login-token',
      credentialId: 'cred-1',
      keys,
      state: 'unlocked',
      extra: 1,
    });
    mockAuth.register.mockResolvedValue({ token: 'register-token', credentialId: 'cred-2', state: 'locked' });
    const client = createWalletClient();

    await expect(client.login()).resolves.toEqual({
      token: 'login-token',
      credentialId: 'cred-1',
      keys,
      bitcoinNetwork: 'regtest',
    });
    await expect(client.register('My wallet')).resolves.toEqual({
      token: 'register-token',
      credentialId: 'cred-2',
      keys: undefined,
      bitcoinNetwork: 'regtest',
    });
    expect(mockAuth.login).toHaveBeenCalledWith();
    // The chosen wallet name becomes the WebAuthn user name and display name of the passkey.
    expect(mockAuth.register).toHaveBeenCalledWith({ walletName: 'My wallet' });
  });

  it('opens the wallet only for an unlocked result and wipes the keys of every other one', async () => {
    const otherKeys = () => ({ wipe: jest.fn() }) as unknown as NonNullable<OpenPasskey['keys']> & { wipe: jest.Mock };
    const client = createWalletClient();

    // The account holds addresses of another seed: the SDK still hands back the derived keys.
    const mismatch = otherKeys();
    mockAuth.login.mockResolvedValueOnce({ token: 'login-token', keys: mismatch, state: 'seed-mismatch' });
    await expect(client.login()).rejects.toThrow('seed mismatch');
    expect(mismatch.wipe).toHaveBeenCalledTimes(1);
    const registered = otherKeys();
    mockAuth.register.mockResolvedValueOnce({ token: 'register-token', keys: registered, state: 'seed-mismatch' });
    await expect(client.register('My wallet')).rejects.toThrow('seed mismatch');
    expect(registered.wipe).toHaveBeenCalledTimes(1);

    // Any other state opens a session without keys, so the form reports that the wallet did not unlock.
    for (const state of ['locked', 'compromised', 'open-elsewhere']) {
      const ring = otherKeys();
      mockAuth.login.mockResolvedValueOnce({ token: 'login-token', keys: ring, state });
      await expect(client.login()).resolves.toEqual({
        token: 'login-token',
        credentialId: undefined,
        bitcoinNetwork: 'regtest',
      });
      expect(ring.wipe).toHaveBeenCalledTimes(1);
    }
  });

  it('refuses a result without a session token and wipes its keys', async () => {
    const client = createWalletClient();
    for (const token of [undefined, '', 42]) {
      const ring = { wipe: jest.fn() } as unknown as NonNullable<OpenPasskey['keys']> & { wipe: jest.Mock };
      mockAuth.login.mockResolvedValueOnce({ token, keys: ring, state: 'unlocked' });
      await expect(client.login()).rejects.toThrow('wallet-api returned no session token');
      expect(ring.wipe).toHaveBeenCalledTimes(1);
    }
    mockAuth.login.mockResolvedValueOnce({ state: 'unlocked' });
    await expect(client.login()).rejects.toThrow('wallet-api returned no session token');
  });

  it('passes the invalid-name error of the SDK on unchanged', async () => {
    const invalid = Object.assign(new Error('invalid wallet name'), { code: 'invalid-wallet-name' });
    mockAuth.register.mockRejectedValue(invalid);
    const client = createWalletClient();

    await expect(client.register('bad')).rejects.toBe(invalid);
    expect(mockAuth.register).toHaveBeenCalledWith({ walletName: 'bad' });
  });

  it('opens a session from the real wallet-api answer, which names no passkey credential id', async () => {
    // register/finish and authenticate/finish answer { token, accountId } only.
    mockAuth.login.mockResolvedValue({ token: 'login-token', accountId: 'account-1', keys, state: 'unlocked' });
    mockAuth.register.mockResolvedValue({ token: 'register-token', accountId: 'account-2', keys, state: 'unlocked' });
    const client = createWalletClient();

    const login = await client.login();
    expect(login).toEqual({ token: 'login-token', credentialId: undefined, keys, bitcoinNetwork: 'regtest' });
    expect(login.credentialId).toBeUndefined();
    const register = await client.register('My wallet');
    expect(register).toEqual({ token: 'register-token', credentialId: undefined, keys, bitcoinNetwork: 'regtest' });
    expect(register.credentialId).toBeUndefined();
  });

  it('leaves the credential id unset when the answer carries an empty or non-string id', async () => {
    mockAuth.login.mockResolvedValue({ token: 'login-token', credentialId: 42, keys, state: 'unlocked' });
    mockAuth.register.mockResolvedValue({ token: 'register-token', credentialId: '', state: 'locked' });
    const client = createWalletClient();

    await expect(client.login()).resolves.toEqual({
      token: 'login-token',
      credentialId: undefined,
      keys,
      bitcoinNetwork: 'regtest',
    });
    await expect(client.register('My wallet')).resolves.toEqual({
      token: 'register-token',
      credentialId: undefined,
      keys: undefined,
      bitcoinNetwork: 'regtest',
    });
  });

  it('lets the SDK pin the credential when the session has no credential id', async () => {
    mockAuth.revoke.mockResolvedValue('revoked');
    mockAuth.exportMnemonic.mockResolvedValue(['word']);
    const client = createWalletClient();
    const withoutId: OpenPasskey = { token: 'wallet-token', keys, bitcoinNetwork: 'regtest' };

    await expect(client.revoke(withoutId)).resolves.toBe('revoked');
    expect(mockAuth.revoke).toHaveBeenCalledWith('wallet-token', undefined);
    await expect(client.exportMnemonic(withoutId)).resolves.toEqual(['word']);
    expect(mockAuth.exportMnemonic).toHaveBeenCalledWith(undefined);
  });

  it('passes the wallet token and the credential bytes to the session routes', async () => {
    mockAuth.syncAddresses.mockResolvedValue('synced');
    mockAuth.revoke.mockResolvedValue('revoked');
    mockAuth.credentials.mockResolvedValue(['one']);
    mockAuth.exportMnemonic.mockResolvedValue(['word']);
    mockDiagnostics.mockResolvedValue(undefined);
    const client = createWalletClient();

    await expect(client.syncAddresses(session, keys)).resolves.toBe('synced');
    expect(mockAuth.syncAddresses).toHaveBeenCalledWith('wallet-token', keys);
    await expect(client.revoke(session)).resolves.toBe('revoked');
    expect(mockAuth.revoke).toHaveBeenCalledWith('wallet-token', credentialBytes('AQID'));
    await expect(client.credentials(session)).resolves.toEqual(['one']);
    expect(mockAuth.credentials).toHaveBeenCalledWith('wallet-token');
    await expect(client.exportMnemonic(session)).resolves.toEqual(['word']);
    expect(mockAuth.exportMnemonic).toHaveBeenCalledWith(credentialBytes('AQID'));
    await client.diagnostics(session, { stage: 'Capability' } as never);
    expect(mockDiagnostics).toHaveBeenCalledWith({ stage: 'Capability' }, 'wallet-token');
  });

  it('creates BitcoinSend on the same wallet api with the session token and ring', () => {
    const client = createWalletClient();
    client.bitcoinSend(session, keys);
    expect(mockSendCreated).toHaveBeenCalledWith({
      api: mockWalletApiCreated.mock.calls[0][1],
      keys,
      token: 'wallet-token',
    });
  });

  describe('with the switch walletManagement on', () => {
    beforeEach(() => {
      FeatureFlags.walletManagement = true;
    });

    it('opens an unlocked session with its further wallets on the same api, account and slot key', async () => {
      const slotKey = { credentialId: 'cred', key: {} };
      mockAuth.login.mockResolvedValue({ token: 'login-token', accountId: 'account-1', slotKey, keys, state: 'unlocked' });
      const client = createWalletClient();

      await expect(client.login()).resolves.toEqual({
        token: 'login-token',
        credentialId: undefined,
        keys,
        bitcoinNetwork: 'regtest',
        wallets: { management: true },
      });
      expect(mockManagementCreated).toHaveBeenCalledWith(
        { api: mockWalletApiCreated.mock.calls[0][1], blockchain: 'BitcoinRegtest', bitcoinNetwork: 'regtest' },
        { token: 'login-token', walletAccountId: 'account-1', slotKey },
      );
    });

    it('builds no further wallets for a session that did not unlock', async () => {
      mockAuth.login.mockResolvedValue({ token: 'login-token', accountId: 'account-1', state: 'locked' });
      const client = createWalletClient();

      await expect(client.login()).resolves.toEqual({
        token: 'login-token',
        credentialId: undefined,
        bitcoinNetwork: 'regtest',
      });
      expect(mockManagementCreated).not.toHaveBeenCalled();
    });

    it('asks wallet-api for the balance of one wallet by its id', async () => {
      mockBitcoinAccount.mockResolvedValue({ balance: { total: 5 } });
      const client = createWalletClient();

      await expect(client.walletAccount(session, 'wallet-1')).resolves.toEqual({ balance: { total: 5 } });
      expect(mockBitcoinAccount).toHaveBeenCalledWith(
        'BitcoinRegtest',
        { importId: 'wallet-1', historyLimit: 1 },
        'wallet-token',
      );
    });
  });
});
