const mockAuth = {
  login: jest.fn(),
  register: jest.fn(),
  syncAddresses: jest.fn(),
  revoke: jest.fn(),
  credentials: jest.fn(),
  exportMnemonic: jest.fn(),
  seedPasswordAssertion: jest.fn(),
  transactionConfirmation: jest.fn(),
  sparkSendConfirmer: jest.fn(),
};
const mockPasswordWallet = {
  state: jest.fn(),
  create: jest.fn(),
  unlock: jest.fn(),
  changePassword: jest.fn(),
  lock: jest.fn(),
  rememberOnDevice: jest.fn(),
  forgetOnDevice: jest.fn(),
  unlockOnDevice: jest.fn(),
  deviceUnlockUntil: jest.fn(),
  slotKey: jest.fn(),
  slotKeyFromPassword: jest.fn(),
};
const mockDeviceStore = { deviceStore: true };
// A plain counter, not a jest.fn: the app's Jest setup resets mock implementations before every test.
let mockStoresCreated = 0;
const mockPasswordWalletCreated = jest.fn((_deps: unknown, _session: unknown) => undefined);
const mockDiagnostics = jest.fn();
const mockApiLogout = jest.fn();
const mockReloadSecret = jest.fn();
const mockBitcoinAccount = jest.fn();
const mockWalletSeed = jest.fn();
// WalletApi.sparkLightningAddress of @dfx.swiss/core and lightningAddressOf of @dfx.swiss/wallet (DFXswiss/packages#372).
const mockSparkLightningAddress = jest.fn();
const mockLightningAddressOf = jest.fn((_domain: string, _identity: string): string | undefined => undefined);
const mockManagementCreated = jest.fn((_deps: unknown, _session: unknown) => undefined);
// Set by the cases that follow what happens to further wallets the client builds and then drops (`wipe`).
let mockManagementWipe: jest.Mock | undefined;
const mockHttpCreated = jest.fn((_options: unknown, _instance: unknown) => undefined);
const mockHttpRequest = jest.fn();
const mockWalletApiCreated = jest.fn((_http: unknown, _instance: unknown) => undefined);
const mockCacheCreated = jest.fn((_storage: unknown, _key: unknown, _rpId: unknown) => undefined);
const mockAuthCreated = jest.fn((_deps: unknown) => undefined);
const mockEmailSparkConfirmer = jest.fn((_input: unknown): unknown => ({ emailSparkConfirmer: true }));
const mockRequestPassword = jest.fn(async (_options: unknown): Promise<{ password: string }> => ({ password: '' }));
const mockCeremoniesCreated = jest.fn((_env: unknown) => undefined);
const mockSendCreated = jest.fn((_deps: unknown) => undefined);
// BitcoinSend.submit of the sends the client builds, and wallet-api's GET /v1/wallet/config.
const mockSendSubmit = jest.fn();
// BitcoinSend.receiveAccount (the account read of a ring) and WalletApi.saveWalletSettings (DFXswiss/packages#393).
const mockReceiveAccount = jest.fn();
const mockSaveSettings = jest.fn();
const mockConfig = jest.fn();
// WalletApi.addresses: wallet-api's GET /v1/wallet/addresses.
const mockStoredAddresses = jest.fn();
const mockImportsCreated = jest.fn((_deps: unknown, _session: unknown) => undefined);
const mockSparkCreated = jest.fn((_options: unknown) => undefined);
const mockForgetSparkSendRecords = jest.fn(async (_store: unknown) => undefined);
const mockFetchPayRequest = jest.fn((..._args: unknown[]): unknown => 'pay request');
const mockFetchInvoice = jest.fn((..._args: unknown[]): unknown => 'invoice');
const mockSparkNetworkOf = jest.fn((_config: unknown, _gate: unknown): unknown => 'regtest');
const mockNetwork = jest.fn((_env: unknown) => 'regtest');
const mockWalletEnvForHost = jest.fn((_hostname: unknown) => 'stg');
const mockRpIdFor = jest.fn((_env: unknown, _hostname: unknown) => 'stg-app.dfx.swiss');

const mockFromMnemonic = jest.fn();

jest.mock('@dfx.swiss/wallet', () => ({
  KeyRing: { fromMnemonic: (words: unknown, options: unknown) => mockFromMnemonic(words, options) },
  RP_IDS: { stg: 'stg-app.dfx.swiss', prd: 'app.dfx.swiss', loc: 'localhost' },
  rpIdFor: (env: unknown, hostname: unknown) => mockRpIdFor(env, hostname),
  // Stand-in domains, not the package's table: one environment with an address domain and the others without one, so
  // the tests cover both paths.
  LIGHTNING_ADDRESS_DOMAINS: { prd: 'example.org', stg: null, dev: null, loc: null },
  lightningAddressOf: (domain: string, identity: string) => mockLightningAddressOf(domain, identity),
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
    return {
      deps,
      submit: (...args: unknown[]) => mockSendSubmit(...args),
      receiveAccount: () => mockReceiveAccount(deps),
    };
  },
  PasswordWallet: function PasswordWallet(deps: unknown, session: unknown) {
    mockPasswordWalletCreated(deps, session);
    return mockPasswordWallet;
  },
  walletApiBitcoinNetwork: (env: unknown) => mockNetwork(env),
  IMPORT_SEND_SCAN: 1000,
  ImportedWallets: function ImportedWallets(deps: unknown, session: unknown) {
    mockImportsCreated(deps, session);
    return { imported: true };
  },
  WalletManagement: function WalletManagement(deps: unknown, session: unknown) {
    mockManagementCreated(deps, session);
    return mockManagementWipe ? { management: true, wipe: mockManagementWipe } : { management: true };
  },
  createDefaultKeyValueStore: () => {
    mockStoresCreated += 1;
    return mockDeviceStore;
  },
  SparkDeviceSession: function SparkDeviceSession(options: unknown) {
    mockSparkCreated(options);
    return { spark: true };
  },
  sparkNetworkOf: (config: unknown, gate: unknown) => mockSparkNetworkOf(config, gate),
  forgetSparkSendRecords: (store: unknown) => mockForgetSparkSendRecords(store),
  fetchSparkLnurlPayRequest: (...args: unknown[]) => mockFetchPayRequest(...args),
  fetchSparkLnurlInvoice: (...args: unknown[]) => mockFetchInvoice(...args),
  emailSparkSendConfirmer: (input: unknown) => mockEmailSparkConfirmer(input),
}));

jest.mock('../components/home/wallet/passkey-confirm-request', () => ({
  requestConfirmationPassword: (options: unknown) => mockRequestPassword(options),
}));

jest.mock('@dfx.swiss/core', () => ({
  DfxHttpClient: function DfxHttpClient(options: unknown) {
    const http = { http: true, request: (config: unknown) => mockHttpRequest(config) };
    mockHttpCreated(options, http);
    return http;
  },
  WalletApi: function WalletApi(http: unknown) {
    const api = {
      diagnostics: mockDiagnostics,
      logout: mockApiLogout,
      sessionReloadSecret: mockReloadSecret,
      bitcoinAccount: mockBitcoinAccount,
      sparkLightningAddress: mockSparkLightningAddress,
      walletSeed: mockWalletSeed,
      config: mockConfig,
      saveWalletSettings: mockSaveSettings,
      addresses: mockStoredAddresses,
    };
    mockWalletApiCreated(http, api);
    return api;
  },
}));

jest.mock('../components/home/wallet/passkey-host', () => ({
  PASSKEY_SEED_MISMATCH: 'seed mismatch',
  walletEnvForHost: (hostname: unknown) => mockWalletEnvForHost(hostname),
}));

import { credentialBytes } from '../components/home/wallet/passkey-bytes';
import { knownWalletCurrency } from '../components/home/wallet/passkey-price';
import { getOpenPasskey, setOpenPasskey, type OpenPasskey } from '../components/home/wallet/passkey-session';
import {
  forgetTransactionConfirmationState,
  PASSKEY_CONFIRMATION_FAILED,
  PASSKEY_CONFIRMATION_NO_PASSKEY,
  rememberWalletConfig,
} from '../components/home/wallet/passkey-transaction-gate';
import {
  createWalletApi,
  createWalletClient,
  forgetSparkPayments,
  reloadDevice,
  requestLoginProof,
  requestLoginProofChallenge,
  requestSparkRefresh,
  walletDataRoutes,
} from '../components/home/wallet/wallet-client';
import { Api } from '../config/api';
import { FeatureFlags } from '../config/feature-flags';

const switchedOn = FeatureFlags.walletManagement;
const dataCentralDefault = FeatureFlags.walletDataCentral;
const configuredSeedImport = FeatureFlags.walletSeedImport;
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
    mockSparkNetworkOf.mockReturnValue('regtest');
    // The Spark cases set their own position of the switch; every other case runs with it on.
    mockWalletEnvForHost.mockReturnValue('stg');
    mockRpIdFor.mockReturnValue('stg-app.dfx.swiss');
    apiConfig.url = originalApiUrl;
    window.localStorage.clear();
    // The sessions below are the ones without further wallets; the switch's own cases are at the end.
    FeatureFlags.walletManagement = false;
    // The cases below keep the device data of a build with walletDataCentral off; its own cases switch it on.
    FeatureFlags.walletDataCentral = false;
    // They open the imported wallets (switch walletSeedImport on, whatever src/config/features/ holds); the case of the
    // switch off sets it itself.
    FeatureFlags.walletSeedImport = true;
    // No state of wallet-api's transactionPasskeyConfirmation is known before a case sets one.
    forgetTransactionConfirmationState('wallet-token');
  });

  afterAll(() => {
    apiConfig.url = originalApiUrl;
    FeatureFlags.walletManagement = switchedOn;
    FeatureFlags.walletDataCentral = dataCentralDefault;
    FeatureFlags.walletSeedImport = configuredSeedImport;
  });

  describe('switch walletDataCentral on', () => {
    beforeEach(() => {
      FeatureFlags.walletDataCentral = true;
    });

    it.each([
      ['prices', 'reloadPrices', 'priceReload'],
      ['balances', 'reloadBalances', 'balanceReload'],
    ] as const)(
      'asks wallet-api for a reload of the %s and follows it below wallet/',
      async (what, order, progress) => {
        apiConfig.url = 'https://api.example.test/';
        const asked = { requestedAt: '2027-01-01T06:00:00.000Z', doneAt: null };
        const done = { ...asked, doneAt: '2027-01-01T06:00:01.000Z' };
        mockHttpRequest.mockResolvedValueOnce(asked).mockResolvedValueOnce(done);
        const routes = walletDataRoutes();

        await expect(routes[order]('wallet-token')).resolves.toEqual(asked);
        await expect(routes[progress]('wallet-token')).resolves.toEqual(done);

        expect(mockHttpRequest.mock.calls.map(([config]) => config)).toEqual([
          { url: `wallet/${what}/reload`, method: 'POST', token: 'wallet-token' },
          { url: `wallet/${what}/reload`, method: 'GET', token: 'wallet-token' },
        ]);
        expect(mockHttpCreated.mock.calls.map(([options]) => options)).toEqual([
          { apiUrl: `https://api.example.test/${Api.version}` },
        ]);
      },
    );

    it('reads the settings as answered and renames a wallet below wallet/, and saves the currency with WalletApi', async () => {
      apiConfig.url = 'https://api.example.test/';
      // The read keeps an answer as it came: one without expertMode (a wallet-api before DFXswiss/wallet-api#232) stays
      // without it, which WalletApi.walletSettings would fill with false.
      mockHttpRequest.mockResolvedValueOnce({ currency: 'EUR' });
      mockHttpRequest.mockResolvedValueOnce({ id: 'xpub/1', name: 'Vault' }).mockResolvedValueOnce({ id: 'a' });
      mockSaveSettings.mockResolvedValueOnce({ currency: 'USD', expertMode: false, networkMode: 'mainnet' });
      const client = createWalletClient();

      await expect(client.walletSettings(session)).resolves.toEqual({ currency: 'EUR' });
      await expect(client.saveWalletSettings(session, 'USD')).resolves.toEqual({
        currency: 'USD',
        expertMode: false,
        networkMode: 'mainnet',
      });
      await expect(client.renameWallet(session, 'xpub/1', 'Vault')).resolves.toEqual({ id: 'xpub/1', name: 'Vault' });
      await client.renameWallet(session, 'a', null);

      expect(mockHttpRequest.mock.calls.map(([config]) => config)).toEqual([
        { url: 'wallet/settings', method: 'GET', token: 'wallet-token' },
        { url: 'wallet/wallets/xpub%2F1/name', method: 'POST', data: { name: 'Vault' }, token: 'wallet-token' },
        { url: 'wallet/wallets/a/name', method: 'POST', data: { name: null }, token: 'wallet-token' },
      ]);
      // The save names only the currency, with the session token.
      expect(mockSaveSettings.mock.calls).toEqual([[{ currency: 'USD' }, 'wallet-token']]);
      // Each on a DfxHttpClient on the versioned DFX API URL, the one WalletApi uses.
      for (const [options] of mockHttpCreated.mock.calls) {
        expect(options).toEqual({ apiUrl: `https://api.example.test/${Api.version}` });
      }
    });

    // A page of the same session reads its values in the known currency without waiting for the settings.
    it('notes the currency of a settings answer for the open session alone', async () => {
      const client = createWalletClient();
      try {
        // The session was closed, or another one opened, before the answer came.
        mockHttpRequest.mockResolvedValueOnce({ currency: 'EUR' });
        await client.walletSettings(session);
        expect(knownWalletCurrency('wallet-token')).toBeUndefined();

        setOpenPasskey(session);
        mockHttpRequest.mockResolvedValueOnce({ currency: 'EUR' });
        await client.walletSettings(session);
        expect(knownWalletCurrency('wallet-token')).toBe('EUR');
        mockSaveSettings.mockResolvedValueOnce({ currency: 'USD', expertMode: false, networkMode: 'mainnet' });
        await client.saveWalletSettings(session, 'USD');
        expect(knownWalletCurrency('wallet-token')).toBe('USD');

        // An answer without a currency the app knows, and a failed one, change nothing.
        mockHttpRequest.mockResolvedValueOnce({ currency: 'GBP' }).mockResolvedValueOnce(undefined);
        await client.walletSettings(session);
        await client.walletSettings(session);
        mockHttpRequest.mockRejectedValueOnce(new Error('offline'));
        await expect(client.walletSettings(session)).rejects.toThrow('offline');
        expect(knownWalletCurrency('wallet-token')).toBe('USD');
      } finally {
        setOpenPasskey(undefined);
      }
      expect(knownWalletCurrency('wallet-token')).toBeUndefined();
    });

    // Switch walletExpertMode: a save names exactly the one field that changed, never the whole settings, so the currency
    // and a concurrent change of another field stay as wallet-api stores them.
    it('saves Expert mode and the network mode one field at a time with WalletApi', async () => {
      const stored = { currency: 'CHF', expertMode: true, networkMode: 'testnet' };
      mockSaveSettings.mockReset().mockResolvedValue(stored);
      const client = createWalletClient();
      await expect(client.saveWalletMode(session, { expertMode: true })).resolves.toEqual(stored);
      await client.saveWalletMode(session, { networkMode: 'testnet' });
      await client.saveWalletMode(session, { expertMode: false });
      expect(mockSaveSettings.mock.calls).toEqual([
        [{ expertMode: true }, 'wallet-token'],
        [{ networkMode: 'testnet' }, 'wallet-token'],
        [{ expertMode: false }, 'wallet-token'],
      ]);
      expect(mockHttpRequest).not.toHaveBeenCalled();
      mockSaveSettings.mockReset();
    });

    it('hands a refusal of wallet-api on as it is', async () => {
      const refused = Object.assign(new Error('off'), { code: 'WalletFeatureDisabled', statusCode: 403 });
      mockHttpRequest.mockRejectedValueOnce(refused);
      await expect(createWalletClient().walletSettings(session)).rejects.toBe(refused);
    });

    it('deletes the names, the currency and every archived passkey copy an earlier build kept, nothing else', () => {
      const store = window.localStorage;
      store.setItem('dfx.wallet.labels.v1', JSON.stringify({ 'xpub-1': 'Cold storage' }));
      store.setItem('dfx.wallet.currency', 'EUR');
      store.setItem('dfx.wallet.credentials.v1.stg-app.dfx.swiss.legacy-1700000000000', '[]');
      store.setItem('dfx.wallet.credentials.v1.stg.localhost.legacy-1700000000001', 'not json');
      store.setItem('dfx.wallet.credentials.v1.app.dfx.swiss.legacy-1', '[]');
      const kept = JSON.stringify([{ credentialId: 'a2VwdA', rpId: 'stg-app.dfx.swiss', state: 'active' }]);
      store.setItem('dfx.wallet.credentials.v1.stg-app.dfx.swiss', kept);
      store.setItem('dfx.wallet.reload.v1', '1');
      store.setItem('other.legacy-1700000000000', 'not ours');
      store.setItem('dfx.wallet.credentials.v1.stg-app.dfx.swiss.legacy-draft', 'no timestamp');

      createWalletClient();

      expect(storageEntries().sort()).toEqual(
        [
          ['dfx.wallet.credentials.v1.stg-app.dfx.swiss', kept],
          ['dfx.wallet.credentials.v1.stg-app.dfx.swiss.legacy-draft', 'no timestamp'],
          ['dfx.wallet.reload.v1', '1'],
          ['other.legacy-1700000000000', 'not ours'],
        ].sort(),
      );
    });

    it('drops the old backend-passkey app entry without archiving a copy', () => {
      const key = 'dfx.wallet.credentials.v1.stg-app.dfx.swiss';
      const current = { credentialId: 'bmV3', rpId: 'stg-app.dfx.swiss', state: 'active' };
      window.localStorage.setItem(
        key,
        JSON.stringify([current, { credentialId: 'b2xk', publicData: { evm: [{ index: 0, address: '0x1' }] } }]),
      );
      let seenByCache: string | null = 'not built';
      mockCacheCreated.mockImplementationOnce(() => {
        seenByCache = window.localStorage.getItem(key);
        return undefined;
      });

      createWalletClient();

      expect(seenByCache).toBe(JSON.stringify([current]));
      expect(storageEntries().map(([stored]) => stored)).toEqual([key]);
    });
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
    expect(mockRpIdFor).toHaveBeenCalledWith('stg', window.location.hostname);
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

  it('keeps the cache of a STG build on localhost under localhost, apart from the loc app on the same address', () => {
    mockRpIdFor.mockReturnValue('localhost');
    const key = 'dfx.wallet.credentials.v1.stg.localhost';
    const locKey = 'dfx.wallet.credentials.v1.localhost';
    const locEntries = JSON.stringify([
      { credentialId: 'bG9j', rpId: 'localhost', state: 'active', seedCheckAddress: '0x2', createdAt: 1 },
    ]);
    window.localStorage.setItem(locKey, locEntries);
    const oldApp = JSON.stringify([
      {
        credentialId: 'b2xk',
        rpId: 'localhost',
        state: 'active',
        seedCheckAddress: '0x1',
        publicData: { seedCheckAddress: '0x1', evm: [{ index: 0, address: '0x1' }], bitcoin: { network: 'testnet4' } },
      },
    ]);
    window.localStorage.setItem(key, oldApp);

    createWalletClient();

    expect(mockCacheCreated).toHaveBeenCalledWith(undefined, 'dfx.wallet.credentials.v1.stg', 'localhost');
    expect(window.localStorage.getItem(key)).toBeNull();
    expect(storageEntries().filter(([stored]) => stored.startsWith(`${key}.legacy-`))).toHaveLength(1);
    expect(window.localStorage.getItem(locKey)).toBe(locEntries);
  });

  it('moves the cache a STG build on localhost kept under the app host key to its own key', () => {
    mockRpIdFor.mockReturnValue('localhost');
    const oldKey = 'dfx.wallet.credentials.v1.stg-app.dfx.swiss';
    const entries = JSON.stringify([
      { credentialId: 'bW92ZWQ', rpId: 'localhost', state: 'active', seedCheckAddress: '0x3', createdAt: 1 },
    ]);
    window.localStorage.setItem(oldKey, entries);
    let seenByCache: string | null = null;
    mockCacheCreated.mockImplementationOnce(() => {
      seenByCache = window.localStorage.getItem('dfx.wallet.credentials.v1.stg.localhost');
      return undefined;
    });

    createWalletClient();

    expect(seenByCache).toBe(entries);
    expect(window.localStorage.getItem(oldKey)).toBeNull();
  });

  it('leaves the app host key alone on the hosted page', () => {
    const key = 'dfx.wallet.credentials.v1.stg-app.dfx.swiss';
    const entries = JSON.stringify([
      { credentialId: 'aG9zdGVk', rpId: 'stg-app.dfx.swiss', state: 'active', createdAt: 1 },
    ]);
    window.localStorage.setItem(key, entries);

    createWalletClient();

    expect(window.localStorage.getItem(key)).toBe(entries);
    expect(storageEntries().map(([stored]) => stored)).toEqual([key]);
  });

  it('keeps the cache of the loc app on localhost under the plain key', () => {
    mockWalletEnvForHost.mockReturnValue('loc');
    mockRpIdFor.mockReturnValue('localhost');

    createWalletClient();

    expect(mockRpIdFor).toHaveBeenCalledWith('loc', window.location.hostname);
    expect(mockCacheCreated).toHaveBeenCalledWith(undefined, 'dfx.wallet.credentials.v1', 'localhost');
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
      imports: { imported: true },
    });
    await expect(client.register('My wallet')).resolves.toEqual({
      token: 'register-token',
      credentialId: 'cred-2',
      keys: undefined,
      bitcoinNetwork: 'regtest',
    });
    expect(mockAuth.login).toHaveBeenCalledWith();
    // The sign-in /wallet starts by itself has no click before it: only that one asks the package to do without.
    await client.login(true);
    expect(mockAuth.login).toHaveBeenLastCalledWith(undefined, { withoutUserActivation: true });
    await client.login(false);
    expect(mockAuth.login).toHaveBeenLastCalledWith();
    // The chosen wallet name becomes the WebAuthn user name and display name of the passkey.
    expect(mockAuth.register).toHaveBeenCalledWith({ walletName: 'My wallet' });
  });

  it('opens the wallet only for an unlocked result and wipes the keys of every other one', async () => {
    const otherKeys = () => ({ wipe: jest.fn() }) as unknown as NonNullable<OpenPasskey['keys']> & { wipe: jest.Mock };
    const client = createWalletClient();

    // The account holds addresses of another seed: the SDK still hands back the derived keys. The session that
    // wallet-api issued opens nothing, so it is ended there at once; a failure of that call changes nothing.
    const mismatch = otherKeys();
    mockApiLogout.mockResolvedValueOnce(undefined);
    mockAuth.login.mockResolvedValueOnce({ token: 'login-token', keys: mismatch, state: 'seed-mismatch' });
    await expect(client.login()).rejects.toThrow('seed mismatch');
    expect(mismatch.wipe).toHaveBeenCalledTimes(1);
    expect(mockApiLogout).toHaveBeenLastCalledWith('login-token');
    const registered = otherKeys();
    mockApiLogout.mockRejectedValueOnce(new Error('offline'));
    mockAuth.register.mockResolvedValueOnce({ token: 'register-token', keys: registered, state: 'seed-mismatch' });
    await expect(client.register('My wallet')).rejects.toThrow('seed mismatch');
    expect(registered.wipe).toHaveBeenCalledTimes(1);
    expect(mockApiLogout).toHaveBeenLastCalledWith('register-token');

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
    expect(login).toEqual({
      token: 'login-token',
      credentialId: undefined,
      accountId: 'account-1',
      keys,
      bitcoinNetwork: 'regtest',
      imports: { imported: true },
    });
    expect(login.credentialId).toBeUndefined();
    const register = await client.register('My wallet');
    expect(register).toEqual({
      token: 'register-token',
      credentialId: undefined,
      accountId: 'account-2',
      keys,
      bitcoinNetwork: 'regtest',
      imports: { imported: true },
    });
    expect(register.credentialId).toBeUndefined();
  });

  it('opens the imported wallets of an unlocked session with its account and the passkey slot key (M-03 part B)', async () => {
    const slotKey = { kind: 'passkey-prf', credentialId: 'c2xvdA', walletAccountId: 'account-1', key: {} };
    mockAuth.login.mockResolvedValue({
      token: 'login-token',
      accountId: 'account-1',
      keys,
      state: 'unlocked',
      slotKey,
    });
    const client = createWalletClient();

    const login = await client.login();
    expect(login.slotCredentialId).toBe('c2xvdA');
    expect(mockImportsCreated).toHaveBeenCalledWith(
      expect.objectContaining({ blockchain: 'BitcoinRegtest', bitcoinNetwork: 'regtest', env: 'stg' }),
      { token: 'login-token', walletAccountId: 'account-1', slotKey },
    );
    const opened = { keys: { opened: true } } as never;
    client.importSend(login, opened);
    expect(mockSendCreated).toHaveBeenLastCalledWith(
      expect.objectContaining({ keys: { opened: true }, token: 'login-token', scan: 1000 }),
    );
  });

  it('builds no imported wallets and sends none of their requests while the switch walletSeedImport is off', async () => {
    const original = FeatureFlags.walletSeedImport;
    FeatureFlags.walletSeedImport = false;
    try {
      const slotKey = { kind: 'passkey-prf', credentialId: 'c2xvdA', walletAccountId: 'account-1', key: {} };
      mockAuth.login.mockResolvedValue({
        token: 'login-token',
        accountId: 'account-1',
        keys,
        state: 'unlocked',
        slotKey,
      });
      const client = createWalletClient();
      const login = await client.login();
      expect(login.imports).toBeUndefined();
      expect('imports' in login).toBe(false);

      // A password account neither: not after its password, and not after a password change.
      const passwordKey = { kind: 'passphrase', walletAccountId: 'account-1', key: {} };
      mockPasswordWallet.slotKey.mockReturnValue(passwordKey);
      mockPasswordWallet.unlock.mockResolvedValue({ wipe: jest.fn() });
      mockPasswordWallet.forgetOnDevice.mockResolvedValue(undefined);
      mockAuth.syncAddresses.mockResolvedValue([]);
      const locked: OpenPasskey = { token: 'wallet-token', accountId: 'account-1', bitcoinNetwork: 'regtest' };
      const unlocked = await client.unlockWithPassword(locked, 'correct horse battery', false);
      expect('imports' in unlocked).toBe(false);
      expect(client.renewImports({ ...unlocked, password: mockPasswordWallet as never })).toBeUndefined();
      expect(mockImportsCreated).not.toHaveBeenCalled();
    } finally {
      FeatureFlags.walletSeedImport = original;
    }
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
      imports: { imported: true },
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

    await expect(client.revoke(withoutId, { confirmLast: true })).resolves.toBe('revoked');
    expect(mockAuth.revoke).toHaveBeenCalledWith('wallet-token', undefined, { confirmLast: true });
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
    expect(mockAuth.syncAddresses).toHaveBeenCalledWith('wallet-token', keys, undefined, undefined);
    // The account id of the session goes along: the proof of a Spark identity names the account.
    await client.syncAddresses({ ...session, accountId: 'account-1' }, keys);
    expect(mockAuth.syncAddresses).toHaveBeenLastCalledWith('wallet-token', keys, undefined, 'account-1');
    // A caller may name the families: the confirmation of the EVM address registers this one alone.
    const evmOnly = { bitcoin: false, spark: false, evm: true };
    await client.syncAddresses(session, keys, evmOnly);
    expect(mockAuth.syncAddresses).toHaveBeenLastCalledWith('wallet-token', keys, evmOnly, undefined);
    // The stored addresses come from wallet-api itself, not from the package's registration.
    const calls = mockAuth.syncAddresses.mock.calls.length;
    mockStoredAddresses.mockResolvedValue(['stored']);
    await expect(client.storedAddresses(session)).resolves.toEqual(['stored']);
    expect(mockStoredAddresses).toHaveBeenCalledWith('wallet-token');
    expect(mockAuth.syncAddresses).toHaveBeenCalledTimes(calls);
    await expect(client.revoke(session, { confirmLast: false })).resolves.toBe('revoked');
    expect(mockAuth.revoke).toHaveBeenCalledWith('wallet-token', credentialBytes('AQID'), { confirmLast: false });
    await expect(client.credentials(session)).resolves.toEqual(['one']);
    expect(mockAuth.credentials).toHaveBeenCalledWith('wallet-token');
    await expect(client.exportMnemonic(session)).resolves.toEqual(['word']);
    expect(mockAuth.exportMnemonic).toHaveBeenCalledWith(credentialBytes('AQID'));
    await client.diagnostics(session, { stage: 'Capability' } as never);
    expect(mockDiagnostics).toHaveBeenCalledWith({ stage: 'Capability' }, 'wallet-token');
  });

  it('signs out with the wallet token through the wallet-api client', async () => {
    mockApiLogout.mockResolvedValue(undefined);
    const client = createWalletClient();
    await expect(
      client.logout({ token: 'wallet-token', credentialId: 'AQID', bitcoinNetwork: 'regtest' }),
    ).resolves.toBeUndefined();
    expect(mockApiLogout).toHaveBeenCalledWith('wallet-token');
  });

  // Where the package pins no address domain for the environment, nothing is requested and the address is off; otherwise
  // it is read through WalletApi.sparkLightningAddress and checked with lightningAddressOf.
  describe('Lightning address', () => {
    // The Spark identity of the ring: a compressed public key.
    const identity = Uint8Array.from([0x02, ...Array.from({ length: 32 }, () => 0xab)]);
    const sparkKeys = { ...keys, sparkIdentity: () => ({ publicKey: identity, address: 'spark1x' }) } as never;
    const passwordSession: OpenPasskey = { ...session, password: mockPasswordWallet as never };

    it('keeps the address off and requests nothing where the package pins no address domain', async () => {
      const client = createWalletClient();
      await expect(client.lightningAddress(session, sparkKeys)).resolves.toEqual({ status: 'off' });
      // A password session takes the same path with the key ring its password opened.
      await expect(client.lightningAddress(passwordSession, sparkKeys)).resolves.toEqual({ status: 'off' });
      expect(mockSparkLightningAddress).not.toHaveBeenCalled();
      expect(mockHttpRequest).not.toHaveBeenCalled();
    });

    it("reads it through WalletApi and checks it against the device's own address on the pinned domain", async () => {
      mockWalletEnvForHost.mockReturnValue('prd');
      const client = createWalletClient();
      mockSparkLightningAddress.mockResolvedValue({ status: 'registered', address: 'own@example.org' });
      mockLightningAddressOf.mockReturnValue('own@example.org');
      await expect(client.lightningAddress(session, sparkKeys)).resolves.toEqual({
        status: 'registered',
        address: 'own@example.org',
      });
      expect(mockSparkLightningAddress).toHaveBeenLastCalledWith('wallet-token');
      expect(mockLightningAddressOf).toHaveBeenLastCalledWith('example.org', `02${'ab'.repeat(32)}`);
      // A password session reads it with its own token and the key ring its password opened.
      await expect(
        client.lightningAddress({ ...passwordSession, token: 'password-token' }, sparkKeys),
      ).resolves.toEqual({ status: 'registered', address: 'own@example.org' });
      expect(mockSparkLightningAddress).toHaveBeenLastCalledWith('password-token');
    });
  });

  // Switch walletExpertMode, Testnet: Bitcoin Testnet (Mutinynet) of the session's own seed (DFXswiss/packages#393).
  describe('Mutinynet', () => {
    function rings() {
      const sibling = {
        wiped: false,
        bitcoinNetwork: 'mutinynet',
        bitcoinAddress: (_chain: number, index: number) => ({ address: `tb1qmutinynet${index}` }),
      };
      const withBitcoinNetwork = jest.fn((_network: string) => sibling);
      const parent = { ...keys, withBitcoinNetwork } as unknown as NonNullable<OpenPasskey['keys']>;
      return { sibling, parent, withBitcoinNetwork };
    }
    const sessionWith = (parent: NonNullable<OpenPasskey['keys']>): OpenPasskey => ({
      ...session,
      keys: parent,
      accountId: 'account-1',
    });

    const MUTINYNET_ROW = { txid: 'ab'.repeat(32), confirmed: true, time: 1, netAmount: 5000, direction: 'incoming' };

    // CONTRIBUTING.md "Password wallets are equal to PRF wallets": the Mutinynet ring comes from the seed the session
    // opened, whatever opened it (the PRF of the passkey, the password of a passkey without PRF, the password of an
    // e-mail account); the read and its gate are the session's own.
    it.each([
      ['a PRF wallet', {}],
      ['a password wallet', { password: { id: 'password-wallet' } }],
      [
        'an e-mail and password account',
        { password: { id: 'email-wallet' }, email: { address: 'person@example.com' } },
      ],
    ] as const)('derives Mutinynet from the seed of %s and reads it with that session', async (_kind, fields) => {
      const { sibling, parent, withBitcoinNetwork } = rings();
      mockAuth.syncAddresses.mockResolvedValue([]);
      mockReceiveAccount.mockResolvedValue({
        addresses: [],
        receiveIndex: 1,
        receiveAddress: 'tb1qmutinynet1',
        balance: { confirmed: 1000, unconfirmed: 0, total: 1000 },
        history: [],
      });
      const open = { ...sessionWith(parent), ...fields } as unknown as OpenPasskey;
      await expect(createWalletClient().mutinynetAccount(open, parent)).resolves.toEqual({
        address: 'tb1qmutinynet1',
        balanceSats: 1000,
        history: [],
      });
      expect(withBitcoinNetwork).toHaveBeenCalledWith('mutinynet');
      expect(mockAuth.syncAddresses).toHaveBeenCalledWith(
        'wallet-token',
        sibling,
        { bitcoin: true, spark: false, evm: false },
        'account-1',
      );
      expect(mockReceiveAccount).toHaveBeenCalledWith(
        expect.objectContaining({ keys: sibling, token: 'wallet-token' }),
      );
    });

    it("reads the account of the seed's Mutinynet ring and registers its Bitcoin addresses once", async () => {
      const { sibling, parent, withBitcoinNetwork } = rings();
      mockAuth.syncAddresses.mockResolvedValue([]);
      mockReceiveAccount.mockResolvedValue({
        addresses: [],
        receiveIndex: 3,
        receiveAddress: 'tb1qmutinynet3',
        balance: { confirmed: 4000, unconfirmed: 1000, total: 5000 },
        history: [MUTINYNET_ROW],
      });
      const client = createWalletClient();
      const open = sessionWith(parent);
      await expect(client.mutinynetAccount(open, parent)).resolves.toEqual({
        address: 'tb1qmutinynet3',
        balanceSats: 5000,
        // Its transactions, for the common history of Testnet.
        history: [MUTINYNET_ROW],
      });
      expect(withBitcoinNetwork).toHaveBeenCalledWith('mutinynet');
      // Bitcoin only: no Spark proof or EVM address is registered again for the sibling ring.
      expect(mockAuth.syncAddresses).toHaveBeenCalledWith(
        'wallet-token',
        sibling,
        { bitcoin: true, spark: false, evm: false },
        'account-1',
      );
      // The read runs on the sibling ring, with the session's token and gate.
      expect(mockReceiveAccount).toHaveBeenCalledWith(
        expect.objectContaining({ keys: sibling, token: 'wallet-token' }),
      );
      // The same ring again: no new sibling, no second registration.
      await client.mutinynetAccount(open, parent);
      expect(withBitcoinNetwork).toHaveBeenCalledTimes(1);
      expect(mockAuth.syncAddresses).toHaveBeenCalledTimes(1);
      // A sibling the lock wiped is made anew and registered again.
      sibling.wiped = true;
      await client.mutinynetAccount(open, parent);
      expect(withBitcoinNetwork).toHaveBeenCalledTimes(2);
      expect(mockAuth.syncAddresses).toHaveBeenCalledTimes(1);
    });

    it("waits for the index wallet-api names and refuses an address that is not the ring's", async () => {
      const { parent } = rings();
      mockAuth.syncAddresses.mockResolvedValue([]);
      const client = createWalletClient();
      mockReceiveAccount.mockResolvedValueOnce({ addresses: [], balance: { confirmed: 0, unconfirmed: 0, total: 0 } });
      await expect(client.mutinynetAccount(sessionWith(parent), parent)).rejects.toThrow(
        'The receive address is not known yet. Please try again in a few seconds.',
      );
      mockReceiveAccount.mockResolvedValueOnce({
        addresses: [],
        receiveIndex: 1,
        receiveAddress: 'tb1qforeign',
        balance: { confirmed: 0, unconfirmed: 0, total: 0 },
      });
      await expect(client.mutinynetAccount(sessionWith(parent), parent)).rejects.toThrow(
        'This wallet could not be loaded. Please try again.',
      );
    });

    it.each([
      ['404 EsploraNotConfigured (no Mutinynet on this wallet-api)', { statusCode: 404, code: 'EsploraNotConfigured' }],
      ['403 WalletFamilyDisabled (Bitcoin off)', { statusCode: 403, code: 'WalletFamilyDisabled' }],
      ['403 WalletNetworkDisabled (BitcoinMutinynet off)', { statusCode: 403, code: 'WalletNetworkDisabled' }],
    ])('answers not available on %s', async (_case, refusal) => {
      const { parent } = rings();
      mockAuth.syncAddresses.mockResolvedValue([]);
      mockReceiveAccount.mockRejectedValueOnce(Object.assign(new Error('refused'), refusal));
      await expect(createWalletClient().mutinynetAccount(sessionWith(parent), parent)).resolves.toBeUndefined();
    });

    it('hands every other failure on, for Try again, and registers again on the next read', async () => {
      const { parent } = rings();
      const failure = new Error('offline');
      mockAuth.syncAddresses.mockRejectedValueOnce(failure).mockResolvedValue([]);
      mockReceiveAccount.mockResolvedValue({
        addresses: [],
        receiveIndex: 0,
        balance: { confirmed: 0, unconfirmed: 0, total: 0 },
      });
      const client = createWalletClient();
      await expect(client.mutinynetAccount(sessionWith(parent), parent)).rejects.toBe(failure);
      await expect(client.mutinynetAccount(sessionWith(parent), parent)).resolves.toEqual({
        address: 'tb1qmutinynet0',
        balanceSats: 0,
        history: [],
      });
      expect(mockAuth.syncAddresses).toHaveBeenCalledTimes(2);
    });
  });

  describe('password wallet', () => {
    const locked: OpenPasskey = { token: 'wallet-token', accountId: 'account-1', bitcoinNetwork: 'regtest' };
    const ring = () => ({ wipe: jest.fn() }) as unknown as NonNullable<OpenPasskey['keys']> & { wipe: jest.Mock };

    beforeEach(() => {
      mockPasswordWallet.rememberOnDevice.mockResolvedValue(new Date('2026-12-15T10:00:00Z'));
      mockPasswordWallet.forgetOnDevice.mockResolvedValue(undefined);
    });

    it('registers a passkey without PRF as a password account only when asked to', async () => {
      mockAuth.register.mockResolvedValue({ token: 'register-token', accountId: 'account-3', state: 'locked' });
      const client = createWalletClient();

      await expect(client.register('My wallet', true)).resolves.toEqual({
        token: 'register-token',
        credentialId: undefined,
        accountId: 'account-3',
        bitcoinNetwork: 'regtest',
      });
      expect(mockAuth.register).toHaveBeenCalledWith({ walletName: 'My wallet', allowPassword: true });
      await client.register('My wallet', false);
      expect(mockAuth.register).toHaveBeenLastCalledWith({ walletName: 'My wallet' });
    });

    it('builds the password wallet on the same wallet api, network and environment for the session account', async () => {
      mockPasswordWallet.state.mockResolvedValue({ seedProtection: 'password', walletSeed: null });
      const client = createWalletClient();

      await expect(client.seedState(locked)).resolves.toEqual({ seedProtection: 'password', walletSeed: null });
      expect(mockPasswordWalletCreated).toHaveBeenCalledWith(
        { api: mockWalletApiCreated.mock.calls[0][1], bitcoinNetwork: 'regtest', env: 'stg' },
        { token: 'wallet-token', walletAccountId: 'account-1' },
      );
    });

    it('refuses a session without an account id', () => {
      const client = createWalletClient();
      expect(() => client.seedState({ token: 'wallet-token', bitcoinNetwork: 'regtest' })).toThrow(
        'wallet-api returned no account id',
      );
    });

    it('opens the wallet with the ring the password wallet returns and registers its addresses', async () => {
      const created = ring();
      const unlocked = ring();
      mockPasswordWallet.create.mockResolvedValue(created);
      mockPasswordWallet.unlock.mockResolvedValue(unlocked);
      mockAuth.syncAddresses.mockResolvedValue([]);
      const passwordKey = { kind: 'passphrase', walletAccountId: locked.accountId, key: {} };
      mockPasswordWallet.slotKey.mockReturnValue(passwordKey);
      const client = createWalletClient();

      // The password key opens the imported seeds, as the passkey's slot key does after a PRF sign-in.
      await expect(client.createPasswordWallet(locked, 'correct horse battery', true)).resolves.toEqual({
        ...locked,
        keys: created,
        password: mockPasswordWallet,
        imports: { imported: true },
      });
      expect(mockImportsCreated).toHaveBeenLastCalledWith(expect.objectContaining({ bitcoinNetwork: 'regtest' }), {
        token: 'wallet-token',
        walletAccountId: locked.accountId,
        slotKey: passwordKey,
      });
      expect(mockPasswordWallet.create).toHaveBeenCalledWith('correct horse battery');
      expect(mockAuth.syncAddresses).toHaveBeenCalledWith('wallet-token', created, undefined, 'account-1');
      await expect(client.unlockWithPassword(locked, 'correct horse battery', true)).resolves.toEqual({
        ...locked,
        keys: unlocked,
        password: mockPasswordWallet,
        imports: { imported: true },
      });
      expect(mockPasswordWallet.unlock).toHaveBeenCalledWith('correct horse battery');
      expect(mockAuth.syncAddresses).toHaveBeenLastCalledWith('wallet-token', unlocked, undefined, 'account-1');
      expect(created.wipe).not.toHaveBeenCalled();
      expect(mockPasswordWallet.lock).not.toHaveBeenCalled();
    });

    it('passes a failure of the password wallet on and opens nothing', async () => {
      const wrong = Object.assign(new Error('unreadable'), { code: 'encrypted-secret-unreadable' });
      mockPasswordWallet.unlock.mockRejectedValue(wrong);
      const client = createWalletClient();

      await expect(client.unlockWithPassword(locked, 'wrong password', true)).rejects.toBe(wrong);
      expect(mockAuth.syncAddresses).not.toHaveBeenCalled();
      expect(mockPasswordWallet.rememberOnDevice).not.toHaveBeenCalled();
    });

    it('keeps the data key on this device for seven days after the password, or forgets it when not asked to', async () => {
      mockPasswordWallet.create.mockResolvedValue(ring());
      mockPasswordWallet.unlock.mockResolvedValue(ring());
      mockAuth.syncAddresses.mockResolvedValue([]);
      const client = createWalletClient();

      await client.createPasswordWallet(locked, 'correct horse battery', true);
      expect(mockPasswordWallet.rememberOnDevice).toHaveBeenCalledWith({ store: mockDeviceStore, days: 7 });
      expect(mockPasswordWallet.forgetOnDevice).not.toHaveBeenCalled();

      await client.unlockWithPassword(locked, 'correct horse battery', false);
      expect(mockPasswordWallet.forgetOnDevice).toHaveBeenCalledWith(mockDeviceStore);
      expect(mockPasswordWallet.rememberOnDevice).toHaveBeenCalledTimes(1);
      // One device store for the tab, whatever client asks for it.
      expect(mockStoresCreated).toBe(1);
    });

    it('opens the wallet also when the device store refuses to keep or drop the data key', async () => {
      const opened = ring();
      mockPasswordWallet.unlock.mockResolvedValue(opened);
      mockAuth.syncAddresses.mockResolvedValue([]);
      mockPasswordWallet.rememberOnDevice.mockRejectedValueOnce(new Error('quota'));
      mockPasswordWallet.forgetOnDevice.mockRejectedValueOnce(new Error('blocked'));
      const client = createWalletClient();

      await expect(client.unlockWithPassword(locked, 'correct horse battery', true)).resolves.toMatchObject({
        keys: opened,
      });
      await expect(client.unlockWithPassword(locked, 'correct horse battery', false)).resolves.toMatchObject({
        keys: opened,
      });
      expect(opened.wipe).not.toHaveBeenCalled();
    });

    it('opens a password wallet from the data key of this device without the password', async () => {
      const fromDevice = ring();
      mockPasswordWallet.unlockOnDevice.mockResolvedValueOnce(fromDevice);
      mockAuth.syncAddresses.mockResolvedValue([]);
      const client = createWalletClient();

      await expect(client.unlockFromDevice(locked)).resolves.toEqual({
        ...locked,
        keys: fromDevice,
        password: mockPasswordWallet,
      });
      expect(mockPasswordWallet.unlockOnDevice).toHaveBeenCalledWith(mockDeviceStore);
      expect(mockAuth.syncAddresses).toHaveBeenCalledWith('wallet-token', fromDevice, undefined, 'account-1');
      expect(mockPasswordWallet.unlock).not.toHaveBeenCalled();
      expect(mockPasswordWallet.rememberOnDevice).not.toHaveBeenCalled();
    });

    // DFXswiss/app#2088: the sign-in of a kept password wallet reads the seed state and then opens the wallet from the
    // device; the device unlock gets the state already read, so a load spends one of wallet-api's seed reads, not two.
    describe('one seed read per sign-in of a kept password wallet', () => {
      const stored = { seedProtection: 'password', walletSeed: { id: 'seed-1' } };
      const apiOfLastWallet = () => {
        const calls = mockPasswordWalletCreated.mock.calls;
        return (calls[calls.length - 1][0] as { api: { walletSeed: (token: string) => Promise<unknown> } }).api;
      };

      it('hands the state the sign-in read to the device unlock once, and asks wallet-api for every later read', async () => {
        const fresh = { seedProtection: 'password', walletSeed: { id: 'seed-2' } };
        mockPasswordWallet.state.mockResolvedValueOnce(stored);
        mockWalletSeed.mockResolvedValueOnce(fresh);
        mockPasswordWallet.unlockOnDevice.mockResolvedValueOnce(undefined);
        const client = createWalletClient();
        const realApi = mockWalletApiCreated.mock.calls[0][1] as { walletSeed: jest.Mock };

        await expect(client.seedState(locked)).resolves.toBe(stored);
        await expect(client.unlockFromDevice(locked)).resolves.toBeUndefined();
        const deviceApi = apiOfLastWallet();
        expect(deviceApi).not.toBe(realApi);
        // The device unlock's first read answers the state already read, without a request.
        await expect(deviceApi.walletSeed('wallet-token')).resolves.toBe(stored);
        expect(mockWalletSeed).not.toHaveBeenCalled();
        // Every later read of that wallet goes to wallet-api with its token.
        await expect(deviceApi.walletSeed('wallet-token')).resolves.toBe(fresh);
        expect(mockWalletSeed).toHaveBeenCalledTimes(1);
        expect(mockWalletSeed).toHaveBeenCalledWith('wallet-token');

        // The state is used up: the next device unlock of the session reads from wallet-api.
        mockPasswordWallet.unlockOnDevice.mockResolvedValueOnce(undefined);
        await client.unlockFromDevice(locked);
        expect(apiOfLastWallet()).toBe(realApi);
      });

      it('reads from wallet-api in a device unlock without a state read before it, or of another session', async () => {
        mockPasswordWallet.state.mockResolvedValueOnce(stored);
        for (let call = 0; call < 3; call += 1) mockPasswordWallet.unlockOnDevice.mockResolvedValueOnce(undefined);
        const client = createWalletClient();
        const realApi = mockWalletApiCreated.mock.calls[0][1];

        await client.unlockFromDevice(locked);
        expect(apiOfLastWallet()).toBe(realApi);
        await client.seedState(locked);
        await client.unlockFromDevice({ ...locked });
        expect(apiOfLastWallet()).toBe(realApi);
        // Another client of the page keeps no state of this one: its wallet gets a plain wallet api.
        await createWalletClient().unlockFromDevice(locked);
        expect(Object.getPrototypeOf(apiOfLastWallet())).toBe(Object.prototype);
      });

      it('keeps no state when wallet-api refuses the read, and passes the refusal on', async () => {
        const limited = Object.assign(new Error('rate limited'), { statusCode: 429 });
        mockPasswordWallet.state.mockRejectedValueOnce(limited);
        mockPasswordWallet.unlockOnDevice.mockResolvedValueOnce(undefined);
        const client = createWalletClient();

        await expect(client.seedState(locked)).rejects.toBe(limited);
        await client.unlockFromDevice(locked);
        expect(apiOfLastWallet()).toBe(mockWalletApiCreated.mock.calls[0][1]);
      });
    });

    it('answers undefined when this device keeps no usable data key', async () => {
      mockPasswordWallet.unlockOnDevice.mockResolvedValueOnce(undefined);
      const client = createWalletClient();

      await expect(client.unlockFromDevice(locked)).resolves.toBeUndefined();
      expect(mockAuth.syncAddresses).not.toHaveBeenCalled();
    });

    it('wipes a ring from the device and locks when its addresses belong to another seed', async () => {
      const foreign = ring();
      mockPasswordWallet.unlockOnDevice.mockResolvedValueOnce(foreign);
      mockAuth.syncAddresses.mockRejectedValueOnce(Object.assign(new Error('foreign'), { code: 'seed-mismatch' }));
      const client = createWalletClient();

      await expect(client.unlockFromDevice(locked)).rejects.toThrow('seed mismatch');
      expect(foreign.wipe).toHaveBeenCalledTimes(1);
      expect(mockPasswordWallet.lock).toHaveBeenCalledTimes(1);
      // The locked session stays the caller's: the login screen ends it on wallet-api (connect-passkey.tsx).
      expect(mockApiLogout).not.toHaveBeenCalled();
    });

    it('gives the words of a password wallet after its password and wipes and locks what it opened', async () => {
      const opened = Object.assign(ring(), { mnemonic: () => 'alpha beta gamma' });
      mockPasswordWallet.unlock.mockResolvedValueOnce(opened);
      const client = createWalletClient();

      await expect(client.passwordWords(locked, 'correct horse battery')).resolves.toEqual(['alpha', 'beta', 'gamma']);
      expect(mockPasswordWallet.unlock).toHaveBeenCalledWith('correct horse battery');
      expect(opened.wipe).toHaveBeenCalledTimes(1);
      expect(mockPasswordWallet.lock).toHaveBeenCalledTimes(1);
      expect(mockAuth.syncAddresses).not.toHaveBeenCalled();

      const wrong = Object.assign(new Error('unreadable'), { code: 'encrypted-secret-unreadable' });
      mockPasswordWallet.unlock.mockRejectedValueOnce(wrong);
      await expect(client.passwordWords(locked, 'wrong password')).rejects.toBe(wrong);
    });

    it('reads and forgets the device unlock only of a password wallet', async () => {
      const until = new Date('2026-12-15T10:00:00Z');
      mockPasswordWallet.deviceUnlockUntil.mockResolvedValueOnce(until);
      const client = createWalletClient();
      const open: OpenPasskey = { ...locked, keys, password: mockPasswordWallet as never };

      await expect(client.deviceUnlockUntil(open)).resolves.toBe(until);
      expect(mockPasswordWallet.deviceUnlockUntil).toHaveBeenCalledWith(mockDeviceStore);
      await client.forgetOnDevice(open);
      expect(mockPasswordWallet.forgetOnDevice).toHaveBeenCalledWith(mockDeviceStore);

      mockPasswordWallet.deviceUnlockUntil.mockClear();
      mockPasswordWallet.forgetOnDevice.mockClear();
      await expect(client.deviceUnlockUntil(session)).resolves.toBeUndefined();
      await expect(client.forgetOnDevice(session)).resolves.toBeUndefined();
      expect(mockPasswordWallet.deviceUnlockUntil).not.toHaveBeenCalled();
      expect(mockPasswordWallet.forgetOnDevice).not.toHaveBeenCalled();
    });

    it('wipes the ring and locks the password wallet when the addresses cannot be registered', async () => {
      const client = createWalletClient();
      const foreign = ring();
      mockPasswordWallet.unlock.mockResolvedValueOnce(foreign);
      mockAuth.syncAddresses.mockRejectedValueOnce(Object.assign(new Error('foreign'), { code: 'seed-mismatch' }));
      await expect(client.unlockWithPassword(locked, 'correct horse battery', true)).rejects.toThrow('seed mismatch');
      expect(foreign.wipe).toHaveBeenCalledTimes(1);
      expect(mockPasswordWallet.lock).toHaveBeenCalledTimes(1);

      const offline = ring();
      const failure = new Error('offline');
      mockPasswordWallet.create.mockResolvedValueOnce(offline);
      mockAuth.syncAddresses.mockRejectedValueOnce(failure);
      await expect(client.createPasswordWallet(locked, 'correct horse battery', true)).rejects.toBe(failure);
      expect(mockPasswordWallet.rememberOnDevice).not.toHaveBeenCalled();
      expect(offline.wipe).toHaveBeenCalledTimes(1);
      expect(mockPasswordWallet.lock).toHaveBeenCalledTimes(2);
      expect(mockApiLogout).not.toHaveBeenCalled();
    });

    // Review 2 of #2296, defect 2: a password ring is held to what a PRF sign-in gets. The seed check comes first and
    // registers nothing (every family narrowed off); a failure there, or a seed mismatch at any step, wipes and locks.
    // A failure of the registration after it (a Spark identity proof wallet-api refuses, say) is what the package
    // returns as `addressSyncError` for a PRF sign-in: the wallet opens and the desk's own sync tries again and shows
    // the error (passkey-desk.tsx).
    describe('a failed registration after the seed check, as for a PRF sign-in', () => {
      type WalletClient = ReturnType<typeof createWalletClient>;
      const SEED_CHECK = { bitcoin: false, spark: false, evm: false };
      const refused = () => Object.assign(new Error('refused'), { code: 'spark-identity-challenge-invalid' });

      it.each([
        [
          'opened with its password',
          (client: WalletClient) => client.unlockWithPassword(locked, 'correct horse', true),
        ],
        [
          'created with a password',
          (client: WalletClient) => client.createPasswordWallet(locked, 'correct horse', true),
        ],
        ['opened from this device', (client: WalletClient) => client.unlockFromDevice(locked)],
      ])('opens a password wallet %s and keeps its ring', async (_label, open) => {
        const opened = ring();
        mockPasswordWallet.unlock.mockResolvedValueOnce(opened);
        mockPasswordWallet.create.mockResolvedValueOnce(opened);
        mockPasswordWallet.unlockOnDevice.mockResolvedValueOnce(opened);
        mockAuth.syncAddresses.mockResolvedValueOnce([]).mockRejectedValueOnce(refused());
        const client = createWalletClient();

        await expect(open(client)).resolves.toMatchObject({ ...locked, keys: opened, password: mockPasswordWallet });
        expect(mockAuth.syncAddresses.mock.calls).toEqual([
          ['wallet-token', opened, SEED_CHECK, locked.accountId],
          ['wallet-token', opened, undefined, locked.accountId],
        ]);
        expect(opened.wipe).not.toHaveBeenCalled();
        expect(mockPasswordWallet.lock).not.toHaveBeenCalled();
        expect(mockApiLogout).not.toHaveBeenCalled();
      });

      it('still wipes and locks when the seed check cannot run or finds another seed', async () => {
        const client = createWalletClient();
        const unreachable = new Error('offline');
        const first = ring();
        mockPasswordWallet.unlock.mockResolvedValueOnce(first);
        mockAuth.syncAddresses.mockRejectedValueOnce(unreachable);
        await expect(client.unlockWithPassword(locked, 'correct horse', true)).rejects.toBe(unreachable);
        expect(mockAuth.syncAddresses).toHaveBeenCalledTimes(1);
        expect(mockAuth.syncAddresses).toHaveBeenLastCalledWith('wallet-token', first, SEED_CHECK, locked.accountId);
        expect(first.wipe).toHaveBeenCalledTimes(1);

        // A stored address of another seed that shows only at the registration (it came in between) still locks.
        const second = ring();
        mockPasswordWallet.unlock.mockResolvedValueOnce(second);
        mockAuth.syncAddresses
          .mockResolvedValueOnce([])
          .mockRejectedValueOnce(Object.assign(new Error('foreign'), { code: 'seed-mismatch' }));
        await expect(client.unlockWithPassword(locked, 'correct horse', true)).rejects.toThrow('seed mismatch');
        expect(second.wipe).toHaveBeenCalledTimes(1);
        expect(mockPasswordWallet.lock).toHaveBeenCalledTimes(2);
        expect(mockPasswordWallet.rememberOnDevice).not.toHaveBeenCalled();
      });
    });

    it('changes the password with the passkey step-up of the wallet package', async () => {
      mockAuth.seedPasswordAssertion.mockResolvedValue({ id: 'assertion' });
      mockPasswordWallet.changePassword.mockImplementation(
        async ({ assert }: { assert: (options: unknown) => Promise<unknown> }) => {
          await expect(assert({ challengeId: 'challenge' })).resolves.toEqual({ id: 'assertion' });
        },
      );
      const client = createWalletClient();
      const open: OpenPasskey = { ...locked, keys, password: mockPasswordWallet as never };

      await client.changePassword(open, 'old password 1', 'new password 2');
      expect(mockPasswordWallet.changePassword).toHaveBeenCalledWith({
        currentPassword: 'old password 1',
        newPassword: 'new password 2',
        assert: expect.any(Function),
      });
      expect(mockAuth.seedPasswordAssertion).toHaveBeenCalledWith({ challengeId: 'challenge' });
      // A session without further wallets builds none after the change.
      expect(mockManagementCreated).not.toHaveBeenCalled();
      await expect(client.changePassword(session, 'old password 1', 'new password 2')).rejects.toThrow(
        'The wallet is not a password wallet',
      );
    });

    it('renews the imported seeds with the password key the password wallet holds, and none without it', () => {
      const client = createWalletClient();
      const open: OpenPasskey = { ...locked, keys, password: mockPasswordWallet as never };
      const passwordKey = { kind: 'passphrase', walletAccountId: locked.accountId, key: {} };

      mockPasswordWallet.slotKey.mockReturnValueOnce(passwordKey);
      expect(client.renewImports(open)).toEqual({ imported: true });
      expect(mockImportsCreated).toHaveBeenLastCalledWith(expect.anything(), {
        token: 'wallet-token',
        walletAccountId: locked.accountId,
        slotKey: passwordKey,
      });
      // Opened from the device, the password wallet holds no password key; a PRF session has no password wallet.
      mockPasswordWallet.slotKey.mockReturnValueOnce(undefined);
      expect(client.renewImports(open)).toBeUndefined();
      expect(client.renewImports(session)).toBeUndefined();
    });

    it('brings the password key back with the password on the imports screen and wipes the extra ring', async () => {
      const client = createWalletClient();
      const open: OpenPasskey = { ...locked, keys, password: mockPasswordWallet as never };
      const again = ring();
      const passwordKey = { kind: 'passphrase', walletAccountId: locked.accountId, key: {} };
      mockPasswordWallet.unlock.mockResolvedValueOnce(again);
      mockPasswordWallet.slotKey.mockReturnValueOnce(passwordKey);

      await expect(client.openImportsWithPassword(open, 'correct horse battery')).resolves.toEqual({ imported: true });
      expect(mockPasswordWallet.unlock).toHaveBeenCalledWith('correct horse battery');
      expect(again.wipe).toHaveBeenCalledTimes(1);
      expect(mockImportsCreated).toHaveBeenLastCalledWith(expect.anything(), {
        token: 'wallet-token',
        walletAccountId: locked.accountId,
        slotKey: passwordKey,
      });
      // The session keeps its own ring and stays unlocked.
      expect(keys.wipe).not.toHaveBeenCalled();
      expect(mockPasswordWallet.lock).not.toHaveBeenCalled();

      const wrong = Object.assign(new Error('unreadable'), { code: 'encrypted-secret-unreadable' });
      mockPasswordWallet.unlock.mockRejectedValueOnce(wrong);
      await expect(client.openImportsWithPassword(open, 'wrong password')).rejects.toBe(wrong);
      await expect(client.openImportsWithPassword(session, 'any')).rejects.toThrow(
        'The wallet is not a password wallet',
      );
    });
  });

  it('creates BitcoinSend on the same wallet api with the session token and ring', () => {
    const client = createWalletClient();
    client.bitcoinSend(session, keys);
    // The passkey gate and the app's check before the signature (wallet-client-before-sign.test.ts).
    expect(mockSendCreated).toHaveBeenCalledWith({
      api: mockWalletApiCreated.mock.calls[0][1],
      keys,
      token: 'wallet-token',
      confirmTransaction: expect.any(Function),
      beforeSign: expect.any(Function),
    });
  });

  // The only switch is wallet-api's feature transactionPasskeyConfirmation (features of GET /v1/wallet/config); the
  // app has none of its own. Every case sets the config answer itself.
  describe('the passkey gate of every transaction (wallet-api transactionPasskeyConfirmation)', () => {
    // What BitcoinSend hands its gate: the prepared payment and the txid computed from the checked PSBT.
    const payment = { blockchain: 'BitcoinRegtest', prepareId: 'p-1', txid: 'ab'.repeat(32) };
    const confirmation = { challengeId: 'c', response: { id: 'AQID' } };
    const families = { bitcoin: true, spark: false, evm: false };
    const configOf = (on?: boolean) =>
      on === undefined ? { families } : { families, features: { transactionPasskeyConfirmation: on } };
    const gateOf = (call: number) =>
      (mockSendCreated.mock.calls[call][0] as { confirmTransaction: (payment: unknown) => Promise<unknown> })
        .confirmTransaction;

    it.each([
      ['off', false],
      ['absent (an older wallet-api)', undefined],
    ])('changes nothing while the feature is %s: no ceremony, no confirmation', async (_name, on) => {
      mockConfig.mockResolvedValue(configOf(on));
      const client = createWalletClient();
      client.bitcoinSend(session, keys);
      client.importSend(session, { keys: { opened: true } } as never);
      for (const call of [0, 1]) await expect(gateOf(call)(payment)).resolves.toBeUndefined();
      expect(mockAuth.transactionConfirmation).not.toHaveBeenCalled();
      // The state is kept for the session: the second payment asked no config again.
      expect(mockConfig).toHaveBeenCalledTimes(1);
      // A session without its passkey pays as before while the feature is off.
      client.bitcoinSend({ ...session, credentialId: undefined }, keys);
      await expect(gateOf(2)(payment)).resolves.toBeUndefined();
    });

    it('adds no request while the desk has loaded the config already', async () => {
      rememberWalletConfig('wallet-token', configOf(false) as never);
      createWalletClient().bitcoinSend(session, keys);
      await expect(gateOf(0)(payment)).resolves.toBeUndefined();
      expect(mockConfig).not.toHaveBeenCalled();
    });

    it('gates every BitcoinSend with the session passkey bound to the prepared payment while the feature is on', async () => {
      mockConfig.mockResolvedValue(configOf(true));
      mockAuth.transactionConfirmation.mockResolvedValue(confirmation);
      const client = createWalletClient();
      client.bitcoinSend(session, keys);
      client.importSend(session, { keys: { opened: true } } as never);
      for (const call of [0, 1]) {
        await expect(gateOf(call)(payment)).resolves.toBe(confirmation);
      }
      expect(mockAuth.transactionConfirmation).toHaveBeenCalledWith(
        'wallet-token',
        { blockchain: 'BitcoinRegtest', prepareId: 'p-1', txid: 'ab'.repeat(32) },
        credentialBytes('AQID'),
      );
      expect(mockPasswordWallet.unlock).not.toHaveBeenCalled();
    });

    // CONTRIBUTING.md, "Password wallets are equal to PRF wallets", items 5 and 6: a password session (a passkey without
    // PRF) confirms with the same passkey ceremony as a PRF session; no password is asked for it while the wallet is open.
    describe('with a password session', () => {
      const locked: OpenPasskey = {
        token: 'wallet-token',
        accountId: 'account-1',
        credentialId: 'AQID',
        bitcoinNetwork: 'regtest',
      };
      const ring = () => ({ wipe: jest.fn() }) as unknown as NonNullable<OpenPasskey['keys']>;
      const opened: [string, (client: ReturnType<typeof createWalletClient>) => Promise<OpenPasskey | undefined>][] = [
        ['opened with its password', (client) => client.unlockWithPassword(locked, 'correct horse battery', false)],
        ['created with its password', (client) => client.createPasswordWallet(locked, 'correct horse battery', false)],
        ['opened with the key this device kept', (client) => client.unlockFromDevice(locked)],
        [
          'restored with its password wallet',
          async () => ({ ...locked, keys: ring(), password: mockPasswordWallet as never }),
        ],
      ];

      beforeEach(() => {
        mockPasswordWallet.unlock.mockResolvedValue(ring());
        mockPasswordWallet.create.mockResolvedValue(ring());
        mockPasswordWallet.unlockOnDevice.mockResolvedValue(ring());
        mockPasswordWallet.forgetOnDevice.mockResolvedValue(undefined);
        mockAuth.syncAddresses.mockResolvedValue([]);
      });

      it.each(opened)(
        'confirms every payment of a session %s with the session passkey, without its password',
        async (_name, openSession) => {
          mockConfig.mockResolvedValue(configOf(true));
          mockAuth.transactionConfirmation.mockResolvedValue(confirmation);
          const client = createWalletClient();
          const passwordSession = (await openSession(client)) as OpenPasskey;
          expect(passwordSession.password).toBe(mockPasswordWallet);
          const passwordCalls = [
            mockPasswordWallet.unlock.mock.calls.length,
            mockPasswordWallet.create.mock.calls.length,
            mockPasswordWallet.unlockOnDevice.mock.calls.length,
          ];
          const created = mockSendCreated.mock.calls.length;
          client.bitcoinSend(passwordSession, passwordSession.keys as NonNullable<OpenPasskey['keys']>);
          client.importSend(passwordSession, { keys: { opened: true } } as never);
          for (const call of [created, created + 1]) {
            await expect(gateOf(call)(payment)).resolves.toBe(confirmation);
          }
          expect(mockAuth.transactionConfirmation).toHaveBeenCalledTimes(2);
          expect(mockAuth.transactionConfirmation).toHaveBeenCalledWith(
            'wallet-token',
            { blockchain: 'BitcoinRegtest', prepareId: 'p-1', txid: 'ab'.repeat(32) },
            credentialBytes('AQID'),
          );
          expect([
            mockPasswordWallet.unlock.mock.calls.length,
            mockPasswordWallet.create.mock.calls.length,
            mockPasswordWallet.unlockOnDevice.mock.calls.length,
          ]).toEqual(passwordCalls);
        },
      );

      it.each(opened)('changes nothing for a session %s while the feature is off', async (_name, openSession) => {
        mockConfig.mockResolvedValue(configOf(false));
        const client = createWalletClient();
        const passwordSession = (await openSession(client)) as OpenPasskey;
        const created = mockSendCreated.mock.calls.length;
        client.bitcoinSend(passwordSession, passwordSession.keys as NonNullable<OpenPasskey['keys']>);
        await expect(gateOf(created)(payment)).resolves.toBeUndefined();
        expect(mockAuth.transactionConfirmation).not.toHaveBeenCalled();
      });

      it('refuses a password session without its passkey like a PRF session, while the feature is on', async () => {
        mockConfig.mockResolvedValue(configOf(true));
        const client = createWalletClient();
        client.bitcoinSend(
          { ...locked, credentialId: undefined, keys: ring(), password: mockPasswordWallet as never },
          keys,
        );
        await expect(gateOf(0)(payment)).rejects.toThrow(PASSKEY_CONFIRMATION_NO_PASSKEY);
        expect(mockAuth.transactionConfirmation).not.toHaveBeenCalled();
      });
    });

    it('signs nothing while the config cannot be loaded, and loads it again for the next payment', async () => {
      mockConfig.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(configOf(true));
      mockAuth.transactionConfirmation.mockResolvedValue(confirmation);
      const client = createWalletClient();
      client.bitcoinSend(session, keys);
      await expect(gateOf(0)(payment)).rejects.toThrow(PASSKEY_CONFIRMATION_FAILED);
      expect(mockAuth.transactionConfirmation).not.toHaveBeenCalled();
      await expect(gateOf(0)(payment)).resolves.toBe(confirmation);
      expect(mockConfig).toHaveBeenCalledTimes(2);
    });

    it('fails closed when wallet-api refuses the begin because the feature went off, and reads it again next time', async () => {
      rememberWalletConfig('wallet-token', configOf(true) as never);
      mockAuth.transactionConfirmation.mockRejectedValueOnce({ code: 'confirmation-unavailable' });
      mockConfig.mockResolvedValue(configOf(false));
      const client = createWalletClient();
      client.bitcoinSend(session, keys);
      await expect(gateOf(0)(payment)).rejects.toThrow(PASSKEY_CONFIRMATION_FAILED);
      // The next payment reads the config again and, with the feature off now, goes as before.
      await expect(gateOf(0)(payment)).resolves.toBeUndefined();
      expect(mockConfig).toHaveBeenCalledTimes(1);
    });

    it('reads the config again after wallet-api refused a submit without a confirmation', async () => {
      rememberWalletConfig('wallet-token', configOf(false) as never);
      const refused = { code: 'submit-refused', refusal: { code: 'TransactionConfirmationRequired' } };
      mockSendSubmit.mockRejectedValueOnce(refused).mockRejectedValueOnce({ code: 'submit-refused' });
      mockSendSubmit.mockResolvedValueOnce({ txid: 't' });
      mockConfig.mockResolvedValue(configOf(true));
      mockAuth.transactionConfirmation.mockResolvedValue(confirmation);
      const client = createWalletClient();
      const send = client.bitcoinSend(session, keys);
      await expect(send.submit('prepared' as never, 'signed' as never)).rejects.toBe(refused);
      expect(mockSendSubmit).toHaveBeenCalledWith('prepared', 'signed');
      await expect(gateOf(0)(payment)).resolves.toBe(confirmation);
      expect(mockConfig).toHaveBeenCalledTimes(1);
      // Any other failure keeps the state; a success passes through.
      await expect(send.submit('prepared' as never, 'signed' as never)).rejects.toEqual({ code: 'submit-refused' });
      await expect(send.submit('prepared' as never, 'signed' as never)).resolves.toEqual({ txid: 't' });
      await gateOf(0)(payment);
      expect(mockConfig).toHaveBeenCalledTimes(1);
    });

    it('refuses every payment of a session that does not know its passkey while the feature is on', async () => {
      mockConfig.mockResolvedValue(configOf(true));
      const client = createWalletClient();
      client.bitcoinSend({ ...session, credentialId: undefined }, keys);
      client.importSend({ ...session, credentialId: undefined }, { keys: { opened: true } } as never);
      for (const call of [0, 1]) {
        await expect(gateOf(call)(payment)).rejects.toThrow(PASSKEY_CONFIRMATION_NO_PASSKEY);
      }
      expect(mockAuth.transactionConfirmation).not.toHaveBeenCalled();
    });

    it('keeps the passkey the package names in its result for the session', async () => {
      mockAuth.login.mockResolvedValue({
        token: 'wallet-token',
        accountId: 'account-1',
        credentialId: 'AQID',
        families: { bitcoin: true, evm: false, spark: false },
        state: 'locked',
        addresses: [],
      });
      expect((await createWalletClient().login()).credentialId).toBe('AQID');
    });
  });

  describe('Spark session (spark family of wallet-api)', () => {
    const unlocked: OpenPasskey = { token: 'wallet-token', accountId: 'account-1', keys, bitcoinNetwork: 'regtest' };

    it('builds the session on the same wallet api, for the account and on the network wallet-api names', () => {
      const client = createWalletClient();
      const config = { families: { spark: true }, sparkNetwork: 'regtest' };

      const built = client.sparkSession(unlocked, config);

      expect(mockSparkNetworkOf).toHaveBeenCalledWith(config, { env: 'stg' });
      expect(mockSparkCreated).toHaveBeenCalledTimes(1);
      expect(mockSparkCreated).toHaveBeenCalledWith({
        enabled: true,
        api: expect.anything(),
        token: 'wallet-token',
        accountId: 'account-1',
        network: 'regtest',
        env: 'stg',
        lnurlDirectCheck: { get: expect.any(Function) },
        sendRecords: mockDeviceStore,
      });
      expect(built).toEqual({ spark: true });
    });

    // While the browser is offline no call of the session's wallet api leaves the device, so neither does its end
    // (DELETE session, sent by `disconnect` when the offline view unmounts the Spark scope, and by the package's pause
    // for offline). Online, every call reaches the same wallet api.
    it('gives the session the same wallet api, which sends nothing while the browser is offline', async () => {
      const onLine = jest.spyOn(window.navigator, 'onLine', 'get');
      try {
        const client = createWalletClient();
        client.sparkSession(unlocked, { families: { spark: true }, sparkNetwork: 'regtest' });
        const api = (mockSparkCreated.mock.calls[0][0] as { api: { walletSeed: (token: string) => Promise<unknown> } })
          .api;
        const instance = mockWalletApiCreated.mock.calls[0][1] as unknown as { walletSeed: unknown };
        expect(api.walletSeed).not.toBe(instance.walletSeed);

        mockWalletSeed.mockResolvedValue('seed');
        onLine.mockReturnValue(true);
        await expect(api.walletSeed('wallet-token')).resolves.toBe('seed');
        expect(mockWalletSeed).toHaveBeenCalledTimes(1);
        expect(mockWalletSeed).toHaveBeenCalledWith('wallet-token');

        onLine.mockReturnValue(false);
        await expect(api.walletSeed('wallet-token')).rejects.toEqual(
          expect.objectContaining({ statusCode: 0, message: expect.stringMatching(/^Network error/) }),
        );
        expect(mockWalletSeed).toHaveBeenCalledTimes(1);
      } finally {
        onLine.mockRestore();
      }
    });

    // wallet-api's transactionPasskeyConfirmation of a Lightning send: the session gets the package's confirmer of the
    // session's passkey; an e-mail account has no passkey and gets none (wallet-api decides for it).
    it("gives the Spark session the package's confirmer of the session passkey, and none to an e-mail account", () => {
      const confirmer = { confirmer: true };
      mockAuth.sparkSendConfirmer.mockReturnValue(confirmer);
      const client = createWalletClient();
      const config = { families: { spark: true }, sparkNetwork: 'regtest' };

      client.sparkSession({ ...unlocked, credentialId: 'AQID' }, config);
      client.sparkSession({ ...unlocked, credentialId: 'AQID', email: 'a@example.com' } as OpenPasskey, config);

      expect(mockAuth.sparkSendConfirmer).toHaveBeenCalledTimes(1);
      expect(mockAuth.sparkSendConfirmer).toHaveBeenCalledWith('wallet-token', credentialBytes('AQID'));
      expect((mockSparkCreated.mock.calls[0][0] as { confirmTransaction?: unknown }).confirmTransaction).toBe(
        confirmer,
      );
      expect(mockSparkCreated.mock.calls[1][0]).not.toHaveProperty('confirmTransaction');
    });

    // An e-mail account has no passkey: its sends are confirmed with its wallet password (emailSparkSendConfirmer), the
    // password checked on the device before the package signs with it, a wrong one asked again with the refusal.
    it('gives an e-mail session the confirmation with its wallet password, and asks again after a wrong one', async () => {
      const slotKeyFromPassword = jest
        .fn()
        .mockRejectedValueOnce(
          Object.assign(new Error('wrong'), { code: 'encrypted-secret-unreadable', reason: 'slot-auth-failed' }),
        )
        .mockResolvedValueOnce({ key: true });
      const password = { slotKeyFromPassword } as unknown as NonNullable<OpenPasskey['password']>;
      // The app's Jest setup resets implementations before every test.
      mockEmailSparkConfirmer.mockReturnValue(async () => ({ prepared: true }));
      const client = createWalletClient();
      const config = { families: { spark: true }, sparkNetwork: 'regtest' };
      client.sparkSession({ ...unlocked, email: { address: 'a@example.com' }, password } as OpenPasskey, config);

      const gate = (mockSparkCreated.mock.calls[0][0] as { confirmTransaction: (send: unknown) => Promise<unknown> })
        .confirmTransaction;
      await expect(gate({ id: 's-1' })).resolves.toEqual({ prepared: true });
      const input = mockEmailSparkConfirmer.mock.calls[0][0] as {
        wallet: unknown;
        token: string;
        askPassword: () => Promise<string>;
      };
      expect(input.wallet).toBe(password);
      expect(input.token).toBe('wallet-token');
      mockRequestPassword
        .mockResolvedValueOnce({ password: 'wrong one' })
        .mockResolvedValueOnce({ password: 'right one' });
      await expect(input.askPassword()).resolves.toBe('right one');
      expect(mockRequestPassword).toHaveBeenNthCalledWith(1, { error: undefined });
      expect(mockRequestPassword).toHaveBeenNthCalledWith(2, {
        error: expect.objectContaining({ reason: 'slot-auth-failed' }),
      });
      // Another failure of the check is not asked again.
      const broken = new Error('wallet-locked');
      slotKeyFromPassword.mockRejectedValueOnce(broken);
      mockRequestPassword.mockResolvedValueOnce({ password: 'any' });
      await expect(input.askPassword()).rejects.toBe(broken);
      // An e-mail session without its password wallet passes no confirmation.
      client.sparkSession({ ...unlocked, email: { address: 'a@example.com' } } as OpenPasskey, config);
      expect(mockSparkCreated.mock.calls[1][0]).not.toHaveProperty('confirmTransaction');
    });

    // Security review A3: the records live in the page's one device store and go at the sign-out; a failure leaves
    // them to their own end and is not the caller's.
    it('removes the records of the Lightning payments from the same device store, and swallows a failure', async () => {
      const pageStore = reloadDevice().store;
      const created = mockStoresCreated;
      createWalletClient().sparkSession(unlocked, { families: { spark: true }, sparkNetwork: 'regtest' });
      const store = (mockSparkCreated.mock.calls[0][0] as { sendRecords: unknown }).sendRecords;
      expect(store).toBe(pageStore);
      mockForgetSparkSendRecords.mockResolvedValueOnce(undefined);
      await expect(forgetSparkPayments()).resolves.toBeUndefined();
      expect(mockForgetSparkSendRecords).toHaveBeenCalledWith(store);
      mockForgetSparkSendRecords.mockRejectedValueOnce(new Error('storage gone'));
      await expect(forgetSparkPayments()).resolves.toBeUndefined();
      expect(mockForgetSparkSendRecords).toHaveBeenCalledTimes(2);
      // No store of their own: the session and the sign-out use the page's one device store.
      expect(mockStoresCreated).toBe(created);
    });

    // Owner decision D1 of 17.12.: the device's direct check of a payment link is wired to this page's one GET
    // (passkey-lnurl-direct.ts); the package chooses the URL.
    it("gives the session the page's GET for the device's direct check of a payment link", async () => {
      createWalletClient().sparkSession(unlocked, { families: { spark: true }, sparkNetwork: 'regtest' });
      const { get } = (mockSparkCreated.mock.calls[0][0] as { lnurlDirectCheck: { get: (url: string) => unknown } })
        .lnurlDirectCheck;
      const fetchDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'fetch');
      const asked: string[] = [];
      Object.defineProperty(globalThis, 'fetch', {
        configurable: true,
        writable: true,
        value: async (url: string) => {
          asked.push(url);
          return { status: 200, body: streamOf('{"pr":"lnbc1"}') };
        },
      });
      try {
        await expect(get('https://api.dfx.swiss/v1/lnurlp/cb/pl_1?amount=1000')).resolves.toEqual({ pr: 'lnbc1' });
      } finally {
        if (fetchDescriptor) Object.defineProperty(globalThis, 'fetch', fetchDescriptor);
        else delete (globalThis as { fetch?: unknown }).fetch;
      }
      expect(asked).toEqual(['https://api.dfx.swiss/v1/lnurlp/cb/pl_1?amount=1000']);
    });

    // Owner decision D2, reversed flow: the device fetches the pay request and the invoice of a third-party server
    // itself, with this page's GET, for the environment and the Spark network of the session's config.
    it("gives the device's own fetch of a third-party server the page's GET, the environment and the network", async () => {
      mockFetchPayRequest.mockReturnValue('pay request');
      mockFetchInvoice.mockReturnValue('invoice');
      const config = { families: { spark: true }, sparkNetwork: 'regtest' };
      const lnurl = createWalletClient().sparkLnurl(config);
      expect(mockSparkNetworkOf).toHaveBeenCalledWith(config, { env: 'stg' });
      expect(await lnurl.payRequest('alice@pay.example.com')).toBe('pay request');
      const payRequest = { minSats: 1 } as never;
      expect(await lnurl.invoice(payRequest, 21)).toBe('invoice');
      const [scanned, direct, env] = mockFetchPayRequest.mock.calls[0] as [
        string,
        { get: (url: string) => unknown },
        string,
      ];
      expect([scanned, env]).toEqual(['alice@pay.example.com', 'stg']);
      const [asked, amount, invoiceDirect, options] = mockFetchInvoice.mock.calls[0] as [
        unknown,
        number,
        { get: unknown },
        unknown,
      ];
      expect([asked, amount, options]).toEqual([payRequest, 21, { env: 'stg', network: 'regtest' }]);
      expect(invoiceDirect).toBe(direct);
      const fetchDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'fetch');
      const urls: string[] = [];
      Object.defineProperty(globalThis, 'fetch', {
        configurable: true,
        writable: true,
        value: async (url: string) => {
          urls.push(url);
          return { status: 200, body: streamOf('{"tag":"payRequest"}') };
        },
      });
      try {
        await expect(direct.get('https://pay.example.com/.well-known/lnurlp/alice')).resolves.toEqual({
          tag: 'payRequest',
        });
      } finally {
        if (fetchDescriptor) Object.defineProperty(globalThis, 'fetch', fetchDescriptor);
        else delete (globalThis as { fetch?: unknown }).fetch;
      }
      expect(urls).toEqual(['https://pay.example.com/.well-known/lnurlp/alice']);
    });

    it('keeps the session switched off while wallet-api has the spark family off', () => {
      const client = createWalletClient();

      client.sparkSession(unlocked, { families: { spark: false } });
      client.sparkSession(unlocked, { families: {} });

      expect(mockSparkCreated.mock.calls.map(([options]) => (options as { enabled: boolean }).enabled)).toEqual([
        false,
        false,
      ]);
    });

    it('passes the refusal of a Spark network this environment does not allow on', () => {
      const refused = Object.assign(new Error('not allowed'), { code: 'network-not-allowed' });
      mockSparkNetworkOf.mockImplementationOnce(() => {
        throw refused;
      });
      const client = createWalletClient();

      expect(() => client.sparkSession(unlocked, { families: { spark: true }, sparkNetwork: 'regtest' })).toThrow(
        refused,
      );
      expect(mockSparkCreated).not.toHaveBeenCalled();
    });

    it('builds the session with the network the package read, and with no SSP or operators of a server', () => {
      const client = createWalletClient();
      const config = { families: { spark: true }, sparkNetwork: 'regtest' };

      client.sparkSession(unlocked, config);

      // The package reads the network for the environment of the build; the SSP and the operators are its own pins.
      expect(mockSparkNetworkOf).toHaveBeenCalledWith(config, { env: 'stg' });
      expect(mockSparkCreated).toHaveBeenCalledWith({
        enabled: true,
        api: expect.anything(),
        token: 'wallet-token',
        accountId: 'account-1',
        network: 'regtest',
        env: 'stg',
        lnurlDirectCheck: { get: expect.any(Function) },
        sendRecords: mockDeviceStore,
      });
    });

    it('syncs the addresses of every enabled family for the account with the switch on', async () => {
      mockAuth.syncAddresses.mockResolvedValue([]);
      const client = createWalletClient();

      await client.syncAddresses(unlocked, keys);

      expect(mockAuth.syncAddresses).toHaveBeenCalledWith('wallet-token', keys, undefined, 'account-1');
    });
  });

  // passkey-reload.ts keeps the open session in the device store and derives the ring of its words again.
  it('hands the reload the one device store of this tab and derives its ring as the sign-in does', () => {
    const client = createWalletClient();
    const before = mockStoresCreated;
    const store = client.reloadStore();
    expect(client.reloadStore()).toBe(store);
    expect(createWalletClient().reloadStore()).toBe(store);
    expect(mockStoresCreated - before).toBeLessThanOrEqual(1);

    const ring = { ring: true };
    mockFromMnemonic.mockReturnValue(ring);
    expect(client.keysFromWords('abandon ability')).toBe(ring);
    expect(mockFromMnemonic).toHaveBeenCalledWith('abandon ability', { bitcoinNetwork: 'regtest', env: 'stg' });
  });

  // The reload opens the kept words only with the session's reload secret (wallet-api sessionReloadSecret).
  it('asks wallet-api for the reload secret of the session it restores, with its token', async () => {
    mockReloadSecret.mockResolvedValue({ secret: 's' });
    const client = createWalletClient();
    await expect(client.reloadSecret({ token: 'kept-token', bitcoinNetwork: 'regtest' })).resolves.toEqual({
      secret: 's',
    });
    expect(mockReloadSecret).toHaveBeenCalledWith('kept-token');
  });

  // Removing the reload entry needs only the device store and the sign-out, not the whole client.
  it('hands the reload the same device store and ends a session on wallet-api, without building the client', async () => {
    const store = createWalletClient().reloadStore();
    jest.clearAllMocks();
    const device = reloadDevice();
    expect(device.store).toBe(store);
    expect(mockAuthCreated).not.toHaveBeenCalled();
    expect(mockCacheCreated).not.toHaveBeenCalled();

    mockApiLogout.mockResolvedValue(undefined);
    await device.logout('kept-token');
    expect(mockApiLogout).toHaveBeenCalledWith('kept-token');
    expect(mockHttpCreated.mock.calls[0][0]).toEqual({ apiUrl: `${Api.url.replace(/\/$/, '')}/${Api.version}` });

    mockReloadSecret.mockResolvedValue({ secret: 's' });
    await expect(device.reloadSecret('new-token')).resolves.toEqual({ secret: 's' });
    expect(mockReloadSecret).toHaveBeenCalledWith('new-token');
    expect(mockAuthCreated).not.toHaveBeenCalled();
  });

  // SEC-260: the activity signal goes to wallet-api with the session token, below wallet/ of the versioned URL.
  it('sends the activity signal of a session to wallet-api with its token', async () => {
    mockHttpRequest.mockResolvedValueOnce(undefined);
    await reloadDevice().activity('kept-token');
    expect(mockHttpRequest).toHaveBeenCalledWith({
      url: 'wallet/session/activity',
      method: 'POST',
      token: 'kept-token',
    });
    expect(mockAuthCreated).not.toHaveBeenCalled();
  });

  // The comparison of the Spark wallet with the Spark network: a request of the session without a body.
  it('asks wallet-api for the comparison with the Spark network with the token of the session', async () => {
    const answer = { refresh: { id: 'r1', status: 'running' }, joined: false };
    mockHttpRequest.mockResolvedValueOnce(answer);
    await expect(requestSparkRefresh('kept-token')).resolves.toBe(answer);
    expect(mockHttpRequest).toHaveBeenCalledWith({
      url: 'wallet/spark/refresh',
      method: 'POST',
      token: 'kept-token',
    });
    expect(mockAuthCreated).not.toHaveBeenCalled();
  });

  it("asks wallet-api to confirm the address of the DFX sign-in with the session's token", async () => {
    const challenge = { challenge: 'ab', message: 'text', expiresAt: '2027-01-02T12:05:00.000Z' };
    const answer = { signature: '0x1af9' };
    const signed = { address: 'bc1q-login', challenge: 'ab', signature: 'c2ln' };
    const { signal } = new AbortController();
    mockHttpRequest.mockResolvedValueOnce(challenge).mockResolvedValueOnce(answer);
    await expect(requestLoginProofChallenge('kept-token', 'bc1q-login', signal)).resolves.toBe(challenge);
    await expect(requestLoginProof('kept-token', signed, signal)).resolves.toBe(answer);
    const call = { method: 'POST', token: 'kept-token', signal };
    expect(mockHttpRequest.mock.calls).toEqual([
      [{ ...call, url: 'wallet/dfx-proof/challenge', data: { address: 'bc1q-login' } }],
      [{ ...call, url: 'wallet/dfx-proof', data: signed }],
    ]);
    expect(mockHttpCreated.mock.calls[0][0]).toEqual({ apiUrl: `${Api.url.replace(/\/$/, '')}/${Api.version}` });
    expect(mockAuthCreated).not.toHaveBeenCalled();
  });

  // The offline view of a kept password wallet needs to know, without wallet-api, whether "Keep the wallet unlocked" is
  // kept on this device: the package reads its device unlock entry of the account from the same store.
  it('reads until when a password account stays unlocked on this device from the device store, without a request', async () => {
    const until = new Date(1_800_000_000_000);
    mockPasswordWallet.deviceUnlockUntil.mockResolvedValue(until);
    const device = reloadDevice();
    await expect(device.deviceUnlockUntil('kept-token', 'account-1')).resolves.toBe(until);
    expect(mockPasswordWallet.deviceUnlockUntil).toHaveBeenCalledWith(device.store);
    const [deps, session] = mockPasswordWalletCreated.mock.calls[0] as [Record<string, unknown>, unknown];
    expect(session).toEqual({ token: 'kept-token', walletAccountId: 'account-1' });
    expect(deps).toMatchObject({ bitcoinNetwork: 'regtest', env: 'stg' });
    expect(mockAuthCreated).not.toHaveBeenCalled();
    expect(mockApiLogout).not.toHaveBeenCalled();
    expect(mockReloadSecret).not.toHaveBeenCalled();
  });

  describe('with the switch walletManagement on', () => {
    beforeEach(() => {
      FeatureFlags.walletManagement = true;
    });

    it('opens an unlocked session with its further wallets on the same api, account and slot key', async () => {
      const slotKey = { credentialId: 'cred', key: {} };
      mockAuth.login.mockResolvedValue({
        token: 'login-token',
        accountId: 'account-1',
        slotKey,
        keys,
        state: 'unlocked',
      });
      const client = createWalletClient();

      await expect(client.login()).resolves.toEqual({
        token: 'login-token',
        credentialId: undefined,
        accountId: 'account-1',
        keys,
        bitcoinNetwork: 'regtest',
        // The imported seeds (M-03 part B) open with the same slot key.
        imports: { imported: true },
        slotCredentialId: 'cred',
        wallets: { management: true },
      });
      expect(mockManagementCreated).toHaveBeenCalledWith(
        {
          api: mockWalletApiCreated.mock.calls[0][1],
          blockchain: 'BitcoinRegtest',
          bitcoinNetwork: 'regtest',
          env: 'stg',
        },
        { token: 'login-token', walletAccountId: 'account-1', slotKey },
      );
    });

    it('builds no further wallets for an unlocked session without an account id', async () => {
      mockAuth.login.mockResolvedValue({ token: 'login-token', keys, state: 'unlocked' });
      const client = createWalletClient();

      const opened = await client.login();
      expect(opened).toEqual({
        token: 'login-token',
        credentialId: undefined,
        keys,
        bitcoinNetwork: 'regtest',
        imports: { imported: true },
        slotCredentialId: undefined,
      });
      expect(opened).not.toHaveProperty('wallets');
      expect(mockManagementCreated).not.toHaveBeenCalled();
    });

    it('builds no further wallets for a session that did not unlock', async () => {
      mockAuth.login.mockResolvedValue({ token: 'login-token', accountId: 'account-1', state: 'locked' });
      const client = createWalletClient();

      await expect(client.login()).resolves.toEqual({
        token: 'login-token',
        credentialId: undefined,
        accountId: 'account-1',
        bitcoinNetwork: 'regtest',
      });
      expect(mockManagementCreated).not.toHaveBeenCalled();
    });

    // A password wallet is equal to a PRF wallet: its further wallets and its imported seeds use the key of its password.
    it('opens a password session with its further wallets and imported seeds under the key of the password', async () => {
      const passwordKey = { kind: 'passphrase' };
      const ring = { wipe: jest.fn() } as unknown as NonNullable<OpenPasskey['keys']>;
      const locked: OpenPasskey = { token: 'wallet-token', accountId: 'account-1', bitcoinNetwork: 'regtest' };
      mockPasswordWallet.unlock.mockResolvedValue(ring);
      mockPasswordWallet.forgetOnDevice.mockResolvedValue(undefined);
      mockPasswordWallet.slotKey.mockReturnValue(passwordKey);
      mockAuth.syncAddresses.mockResolvedValue([]);
      const client = createWalletClient();

      await expect(client.unlockWithPassword(locked, 'correct horse battery', false)).resolves.toEqual({
        ...locked,
        keys: ring,
        password: mockPasswordWallet,
        imports: { imported: true },
        wallets: { management: true },
      });
      expect(mockManagementCreated).toHaveBeenLastCalledWith(expect.objectContaining({ env: 'stg' }), {
        token: 'wallet-token',
        walletAccountId: 'account-1',
        slotKey: passwordKey,
      });
      expect(mockImportsCreated).toHaveBeenLastCalledWith(expect.anything(), {
        token: 'wallet-token',
        walletAccountId: 'account-1',
        slotKey: passwordKey,
      });
    });

    it('opens a password session from the key of this device with further wallets but no password key', async () => {
      const ring = { wipe: jest.fn() } as unknown as NonNullable<OpenPasskey['keys']>;
      const locked: OpenPasskey = { token: 'wallet-token', accountId: 'account-1', bitcoinNetwork: 'regtest' };
      mockPasswordWallet.unlockOnDevice.mockResolvedValueOnce(ring);
      mockPasswordWallet.slotKey.mockReturnValue(undefined);
      mockAuth.syncAddresses.mockResolvedValue([]);
      const client = createWalletClient();

      // The session says that its further wallets hold no password key: the wallets sheet asks for the password.
      await expect(client.unlockFromDevice(locked)).resolves.toMatchObject({
        wallets: { management: true },
        walletsWithoutKey: true,
      });
      expect(mockManagementCreated).toHaveBeenLastCalledWith(expect.anything(), {
        token: 'wallet-token',
        walletAccountId: 'account-1',
        slotKey: undefined,
      });
    });

    it('opens a password session from the key of this device that still holds the password key without the mark', async () => {
      const ring = { wipe: jest.fn() } as unknown as NonNullable<OpenPasskey['keys']>;
      const locked: OpenPasskey = { token: 'wallet-token', accountId: 'account-1', bitcoinNetwork: 'regtest' };
      mockPasswordWallet.unlockOnDevice.mockResolvedValueOnce(ring);
      mockPasswordWallet.slotKey.mockReturnValue({ kind: 'passphrase' });
      mockAuth.syncAddresses.mockResolvedValue([]);
      const opened = await createWalletClient().unlockFromDevice(locked);
      expect(opened).toMatchObject({ wallets: { management: true } });
      expect(opened).not.toHaveProperty('walletsWithoutKey');
    });

    describe('a password change', () => {
      const wipe = jest.fn();
      const open = {
        token: 'wallet-token',
        accountId: 'account-1',
        bitcoinNetwork: 'regtest',
        password: mockPasswordWallet,
        wallets: { wipe },
      } as unknown as OpenPasskey;

      beforeEach(() => {
        wipe.mockClear();
        mockManagementWipe = jest.fn();
        mockPasswordWallet.changePassword.mockResolvedValue(undefined);
      });

      afterEach(() => {
        mockManagementWipe = undefined;
        setOpenPasskey(undefined);
      });

      // The package's password wallet keeps the key of the new password while it is unlocked (`slotKey()` returns it).
      it('drops the old password key and puts further wallets with the new password key into the open session', async () => {
        const newKey = { kind: 'passphrase', generation: 'new' };
        mockPasswordWallet.slotKey.mockReturnValue(newKey);
        setOpenPasskey({ ...open, walletsWithoutKey: true });
        await createWalletClient().changePassword(open, 'old password 1', 'new password 2');
        expect(wipe).toHaveBeenCalledTimes(1);
        expect(mockManagementCreated).toHaveBeenLastCalledWith(expect.objectContaining({ env: 'stg' }), {
          token: 'wallet-token',
          walletAccountId: 'account-1',
          slotKey: newKey,
        });
        const now = getOpenPasskey() as OpenPasskey;
        expect(now.wallets).toEqual({ management: true, wipe: mockManagementWipe });
        // The names show without asking for the password again.
        expect(now.walletsWithoutKey).toBe(false);
        expect(mockManagementWipe).not.toHaveBeenCalled();
      });

      it('marks the further wallets without a key when the password wallet holds none after the change', async () => {
        mockPasswordWallet.slotKey.mockReturnValue(undefined);
        setOpenPasskey(open);
        await createWalletClient().changePassword(open, 'old password 1', 'new password 2');
        expect(wipe).toHaveBeenCalledTimes(1);
        expect(mockManagementCreated).toHaveBeenLastCalledWith(expect.anything(), {
          token: 'wallet-token',
          walletAccountId: 'account-1',
          slotKey: undefined,
        });
        expect(getOpenPasskey()?.walletsWithoutKey).toBe(true);
      });

      it('wipes the new further wallets as well when the session is no longer the open one', async () => {
        mockPasswordWallet.slotKey.mockReturnValue({ kind: 'passphrase' });
        setOpenPasskey({ ...open, token: 'another-token' });
        await createWalletClient().changePassword(open, 'old password 1', 'new password 2');
        expect(wipe).toHaveBeenCalledTimes(1);
        expect(mockManagementWipe).toHaveBeenCalledTimes(1);
        expect(getOpenPasskey()?.walletsWithoutKey).toBeUndefined();
      });

      it('keeps the further wallets when the change fails', async () => {
        setOpenPasskey(open);
        mockPasswordWallet.changePassword.mockRejectedValueOnce(new Error('slot-auth-failed'));
        await expect(createWalletClient().changePassword(open, 'wrong', 'new password 2')).rejects.toThrow(
          'slot-auth-failed',
        );
        expect(wipe).not.toHaveBeenCalled();
        expect(mockManagementCreated).not.toHaveBeenCalled();
        expect(getOpenPasskey()).toBe(open);
      });

      it('builds no new further wallets once the switch is off', async () => {
        setOpenPasskey(open);
        FeatureFlags.walletManagement = false;
        await createWalletClient().changePassword(open, 'old password 1', 'new password 2');
        expect(wipe).toHaveBeenCalledTimes(1);
        expect(mockManagementCreated).not.toHaveBeenCalled();
        expect(getOpenPasskey()).toBe(open);
      });
    });

    describe('the further wallets of a password entered for an add', () => {
      const wipe = jest.fn();
      const open = {
        token: 'wallet-token',
        accountId: 'account-1',
        bitcoinNetwork: 'regtest',
        password: mockPasswordWallet,
        wallets: { wipe },
      } as unknown as OpenPasskey;

      it('derives the key of the password and replaces the further wallets with ones that hold it', async () => {
        const passwordKey = { kind: 'passphrase' };
        mockPasswordWallet.slotKeyFromPassword.mockResolvedValue(passwordKey);
        const client = createWalletClient();

        await expect(client.passwordWallets(open, 'correct horse battery')).resolves.toEqual({ management: true });
        expect(mockPasswordWallet.slotKeyFromPassword).toHaveBeenCalledWith('correct horse battery');
        expect(mockManagementCreated).toHaveBeenLastCalledWith(expect.objectContaining({ env: 'stg' }), {
          token: 'wallet-token',
          walletAccountId: 'account-1',
          slotKey: passwordKey,
        });
        expect(wipe).toHaveBeenCalledTimes(1);
      });

      it('keeps the further wallets when the password is wrong', async () => {
        wipe.mockClear();
        const wrong = { code: 'encrypted-secret-unreadable', reason: 'slot-auth-failed' };
        mockPasswordWallet.slotKeyFromPassword.mockRejectedValue(wrong);
        const client = createWalletClient();

        await expect(client.passwordWallets(open, 'wrong password')).rejects.toBe(wrong);
        expect(wipe).not.toHaveBeenCalled();
      });

      it('refuses a session without a password wallet and a session without further wallets', async () => {
        wipe.mockClear();
        mockPasswordWallet.slotKeyFromPassword.mockResolvedValue({ kind: 'passphrase' });
        const client = createWalletClient();

        await expect(client.passwordWallets(session, 'correct horse battery')).rejects.toThrow(
          'The wallet is not a password wallet',
        );
        FeatureFlags.walletManagement = false;
        await expect(client.passwordWallets(open, 'correct horse battery')).rejects.toThrow(
          'Further wallets are not available',
        );
        expect(wipe).not.toHaveBeenCalled();
      });
    });

    // A password session opened with the key this device kept: the password entered on the wallets sheet or on the
    // imports screen brings the password key back for both, so the person enters it once.
    describe('the password entered once for the further wallets and the imported seeds', () => {
      const wipe = jest.fn();
      const passwordKey = { kind: 'passphrase', walletAccountId: 'account-1' };
      const open = {
        token: 'wallet-token',
        accountId: 'account-1',
        bitcoinNetwork: 'regtest',
        password: mockPasswordWallet,
        wallets: { wipe },
        walletsWithoutKey: true,
      } as unknown as OpenPasskey;

      beforeEach(() => {
        wipe.mockClear();
        mockPasswordWallet.slotKeyFromPassword.mockResolvedValue(passwordKey);
        mockPasswordWallet.unlock.mockResolvedValue({ wipe: jest.fn() });
        mockPasswordWallet.slotKey.mockReturnValue(passwordKey);
      });

      afterEach(() => {
        mockManagementWipe = undefined;
        setOpenPasskey(undefined);
      });

      it('gives the imported seeds the key the wallets sheet derived from the password', async () => {
        setOpenPasskey(open);
        await createWalletClient().passwordWallets(open, 'correct horse battery');
        expect(mockImportsCreated).toHaveBeenLastCalledWith(expect.objectContaining({ env: 'stg' }), {
          token: 'wallet-token',
          walletAccountId: 'account-1',
          slotKey: passwordKey,
        });
        expect(getOpenPasskey()?.imports).toEqual({ imported: true });
      });

      it('keeps imported seeds the session already holds, and builds none with the switch off or for another session', async () => {
        const held = { held: true } as unknown as NonNullable<OpenPasskey['imports']>;
        const client = createWalletClient();
        setOpenPasskey({ ...open, imports: held });
        await client.passwordWallets(open, 'correct horse battery');
        expect(getOpenPasskey()?.imports).toBe(held);

        setOpenPasskey({ ...open, token: 'another-token' });
        await client.passwordWallets(open, 'correct horse battery');
        expect(getOpenPasskey()?.imports).toBeUndefined();

        setOpenPasskey(undefined);
        await client.passwordWallets(open, 'correct horse battery');
        expect(getOpenPasskey()).toBeUndefined();

        FeatureFlags.walletSeedImport = false;
        setOpenPasskey(open);
        await client.passwordWallets(open, 'correct horse battery');
        expect(getOpenPasskey()?.imports).toBeUndefined();
        expect(mockImportsCreated).not.toHaveBeenCalled();
      });

      it('gives the further wallets the key the imports screen brought back and drops the mark', async () => {
        mockManagementWipe = jest.fn();
        setOpenPasskey(open);
        await expect(createWalletClient().openImportsWithPassword(open, 'correct horse battery')).resolves.toEqual({
          imported: true,
        });
        expect(mockManagementCreated).toHaveBeenLastCalledWith(expect.objectContaining({ env: 'stg' }), {
          token: 'wallet-token',
          walletAccountId: 'account-1',
          slotKey: passwordKey,
        });
        const now = getOpenPasskey() as OpenPasskey;
        expect(now.wallets).toEqual({ management: true, wipe: mockManagementWipe });
        expect(now.walletsWithoutKey).toBe(false);
        // The wallets without the key are wiped; the new ones stay.
        expect(wipe).toHaveBeenCalledTimes(1);
        expect(mockManagementWipe).not.toHaveBeenCalled();
      });

      it('leaves further wallets alone that hold the key, sessions without them and sessions no longer open', async () => {
        const client = createWalletClient();
        for (const state of [
          { ...open, walletsWithoutKey: false },
          { ...open, wallets: undefined },
          { ...open, token: 'another-token' },
        ]) {
          setOpenPasskey(state);
          await client.openImportsWithPassword(open, 'correct horse battery');
          expect(getOpenPasskey()).toBe(state);
        }
        setOpenPasskey(undefined);
        await client.openImportsWithPassword(open, 'correct horse battery');
        expect(getOpenPasskey()).toBeUndefined();
        expect(mockManagementCreated).not.toHaveBeenCalled();
        expect(wipe).not.toHaveBeenCalled();
      });

      it('shares no key the password wallet does not hold, and builds no further wallets once the switch is off', async () => {
        const client = createWalletClient();
        setOpenPasskey(open);
        mockPasswordWallet.slotKey.mockReturnValueOnce(undefined);
        await client.openImportsWithPassword(open, 'correct horse battery');
        expect(getOpenPasskey()).toBe(open);

        FeatureFlags.walletManagement = false;
        await client.openImportsWithPassword(open, 'correct horse battery');
        expect(getOpenPasskey()).toBe(open);
        expect(mockManagementCreated).not.toHaveBeenCalled();
        expect(wipe).not.toHaveBeenCalled();
      });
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

/** The body of an answer as the page's fetch gives it: a stream read chunk by chunk (passkey-lnurl-direct.ts). */
function streamOf(text: string) {
  let sent = false;
  return {
    getReader: () => ({
      read: async () => {
        if (sent) return { done: true, value: undefined };
        sent = true;
        return { done: false, value: new TextEncoder().encode(text) };
      },
      cancel: async () => undefined,
    }),
  };
}
