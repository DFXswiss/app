// The e-mail account of the wallet client (wallet-api feature emailPasswordLogin): the calls of @dfx.swiss/wallet's EmailPasswordWallet
// and what the client makes of their answers. The package itself (proof derivation, routes) is tested in DFXswiss/packages.
const mockSyncAddresses = jest.fn();
const mockApiLogout = jest.fn();
const mockConfig = jest.fn();
const mockAccountCreated = jest.fn((_deps: unknown) => undefined);
const mockAccount = { register: jest.fn(), login: jest.fn(), changePassword: jest.fn() };
const mockImportsCreated = jest.fn((_deps: unknown, _session: unknown) => undefined);
const mockManagementCreated = jest.fn((_deps: unknown, _session: unknown) => undefined);
const mockDeviceStore = { deviceStore: true };
let mockLastManagement: { management: true; wipe: jest.Mock } | undefined;

jest.mock('@dfx.swiss/wallet', () => ({
  KeyRing: { fromMnemonic: jest.fn() },
  RP_IDS: { stg: 'stg-app.dfx.swiss', prd: 'app.dfx.swiss', loc: 'localhost' },
  rpIdFor: () => 'stg-app.dfx.swiss',
  CredentialCache: function CredentialCache() {
    return { cache: true };
  },
  PasskeyCeremonies: function PasskeyCeremonies() {
    return { ceremonies: true };
  },
  WalletApiAuth: function WalletApiAuth() {
    return { syncAddresses: (...args: unknown[]) => mockSyncAddresses(...args) };
  },
  BitcoinSend: function BitcoinSend() {
    return {};
  },
  PasswordWallet: function PasswordWallet() {
    return {};
  },
  EmailPasswordWallet: function EmailPasswordWallet(deps: unknown) {
    mockAccountCreated(deps);
    return mockAccount;
  },
  walletApiBitcoinNetwork: () => 'regtest',
  IMPORT_SEND_SCAN: 1000,
  ImportedWallets: function ImportedWallets(deps: unknown, session: unknown) {
    mockImportsCreated(deps, session);
    return { imported: true };
  },
  WalletManagement: function WalletManagement(deps: unknown, session: unknown) {
    mockManagementCreated(deps, session);
    mockLastManagement = { management: true, wipe: jest.fn() };
    return mockLastManagement;
  },
  createDefaultKeyValueStore: () => mockDeviceStore,
}));

jest.mock('@dfx.swiss/core', () => ({
  DfxHttpClient: function DfxHttpClient() {
    return { http: true };
  },
  WalletApi: function WalletApi() {
    return { logout: (...args: unknown[]) => mockApiLogout(...args), config: () => mockConfig() };
  },
}));

jest.mock('../components/home/wallet/passkey-host', () => ({
  PASSKEY_SEED_MISMATCH: 'seed mismatch',
  walletEnvForHost: () => 'stg',
}));

import { getOpenPasskey, setOpenPasskey, type OpenPasskey } from '../components/home/wallet/passkey-session';
import { loadWalletFeatures, resetWalletFeatures } from '../components/home/wallet/passkey-wallet-features';
import { createWalletClient, EMAIL_LOGIN_SWITCHED_OFF } from '../components/home/wallet/wallet-client';
import { FeatureFlags } from '../config/feature-flags';

const flags = { ...FeatureFlags };

function passwordWallet(withKey = true) {
  return {
    lock: jest.fn(),
    slotKey: jest.fn(() => (withKey ? { key: 'password' } : undefined)),
    rememberOnDevice: jest.fn().mockResolvedValue(new Date()),
    forgetOnDevice: jest.fn().mockResolvedValue(undefined),
  };
}

function signedIn(wallet = passwordWallet()) {
  return { token: 'email-token', accountId: 'account-1', wallet, keys: { wipe: jest.fn() } };
}

describe('the e-mail account of the wallet client', () => {
  beforeEach(async () => {
    jest.clearAllMocks();
    Object.assign(FeatureFlags, flags, {
      passwordWallet: true,
      walletSeedImport: true,
      walletManagement: true,
    });
    mockSyncAddresses.mockResolvedValue(undefined);
    mockApiLogout.mockResolvedValue(undefined);
    setOpenPasskey(undefined);
    // wallet-api offers the e-mail account: `features.emailPasswordLogin` of its config.
    resetWalletFeatures();
    mockConfig.mockResolvedValue({ features: { emailPasswordLogin: true } });
    await loadWalletFeatures();
  });

  afterAll(() => {
    Object.assign(FeatureFlags, flags);
  });

  it('logs in with the address and the password and opens the session as a password wallet', async () => {
    const answer = signedIn();
    mockAccount.login.mockResolvedValue(answer);
    const opened = await createWalletClient().emailLogin('person@example.com', 'correct horse battery', true);
    expect(mockAccountCreated).toHaveBeenCalledWith(expect.objectContaining({ bitcoinNetwork: 'regtest', env: 'stg' }));
    expect(mockAccount.login).toHaveBeenCalledWith({ email: 'person@example.com', password: 'correct horse battery' });
    // With the account of the session, for the proof of the Spark identity; which families are registered is
    // wallet-api's config (the app has no Spark switch of its own).
    expect(mockSyncAddresses).toHaveBeenCalledWith('email-token', answer.keys, undefined, 'account-1');
    expect(answer.wallet.rememberOnDevice).toHaveBeenCalledWith({ store: mockDeviceStore, days: 7 });
    expect(opened).toEqual(
      expect.objectContaining({
        token: 'email-token',
        accountId: 'account-1',
        keys: answer.keys,
        password: answer.wallet,
        email: { address: 'person@example.com' },
        imports: { imported: true },
        wallets: expect.objectContaining({ management: true }),
      }),
    );
    expect(opened.credentialId).toBeUndefined();
  });

  it('registers with the wallet name and keeps nothing on the device without "keep unlocked"', async () => {
    const answer = signedIn();
    mockAccount.register.mockResolvedValue(answer);
    const opened = await createWalletClient().emailRegister(
      'person@example.com',
      'correct horse battery',
      'Main',
      false,
    );
    expect(mockAccount.register).toHaveBeenCalledWith({
      email: 'person@example.com',
      password: 'correct horse battery',
      walletName: 'Main',
    });
    expect(answer.wallet.forgetOnDevice).toHaveBeenCalledWith(mockDeviceStore);
    expect(answer.wallet.rememberOnDevice).not.toHaveBeenCalled();
    expect(opened.email).toEqual({ address: 'person@example.com' });
  });

  it('leaves out imported seeds and further wallets while their switches are off', async () => {
    FeatureFlags.walletSeedImport = false;
    FeatureFlags.walletManagement = false;
    mockAccount.login.mockResolvedValue(signedIn());
    const opened = await createWalletClient().emailLogin('person@example.com', 'correct horse battery', true);
    expect(opened.imports).toBeUndefined();
    expect(opened.wallets).toBeUndefined();
  });

  it('wipes the ring, locks the wallet and ends the session when it does not open (a seed mismatch)', async () => {
    const answer = signedIn();
    mockAccount.login.mockResolvedValue(answer);
    mockSyncAddresses.mockRejectedValue(Object.assign(new Error('mismatch'), { code: 'seed-mismatch' }));
    await expect(createWalletClient().emailLogin('person@example.com', 'pw', true)).rejects.toThrow('seed mismatch');
    expect(answer.keys.wipe).toHaveBeenCalled();
    expect(answer.wallet.lock).toHaveBeenCalled();
    expect(mockApiLogout).toHaveBeenCalledWith('email-token');
  });

  // Review 2 of #2296, defect 2: an e-mail account gets what a PRF sign-in gets. After the seed check (every family
  // narrowed off, nothing registered) a failed registration, such as a Spark identity proof wallet-api refuses, opens
  // the wallet; the desk's own sync tries again and shows the error. Nothing is wiped, locked or signed out.
  it.each(['spark-identity-challenge-invalid', 'spark-identity-signature-invalid', 'spark-account-missing'])(
    'opens the wallet when the registration after the seed check fails with %s',
    async (code) => {
      const answer = signedIn();
      mockAccount.login.mockResolvedValue(answer);
      mockSyncAddresses.mockResolvedValueOnce([]).mockRejectedValueOnce(Object.assign(new Error(code), { code }));
      const opened = await createWalletClient().emailLogin('person@example.com', 'correct horse battery', true);
      expect(mockSyncAddresses.mock.calls).toEqual([
        ['email-token', answer.keys, { bitcoin: false, spark: false, evm: false }, 'account-1'],
        ['email-token', answer.keys, undefined, 'account-1'],
      ]);
      expect(opened).toEqual(expect.objectContaining({ token: 'email-token', keys: answer.keys }));
      expect(answer.keys.wipe).not.toHaveBeenCalled();
      expect(answer.wallet.lock).not.toHaveBeenCalled();
      expect(mockApiLogout).not.toHaveBeenCalled();
      expect(answer.wallet.rememberOnDevice).toHaveBeenCalledWith({ store: mockDeviceStore, days: 7 });
    },
  );

  it('wipes, locks and ends the session when the seed check itself fails', async () => {
    const answer = signedIn();
    mockAccount.login.mockResolvedValue(answer);
    mockSyncAddresses.mockRejectedValueOnce(new Error('network'));
    await expect(createWalletClient().emailLogin('person@example.com', 'pw', true)).rejects.toThrow('network');
    expect(mockSyncAddresses).toHaveBeenCalledTimes(1);
    expect(answer.keys.wipe).toHaveBeenCalled();
    expect(answer.wallet.lock).toHaveBeenCalled();
    expect(mockApiLogout).toHaveBeenCalledWith('email-token');
  });

  it('ends the session also when the sign-out fails', async () => {
    mockAccount.login.mockResolvedValue(signedIn());
    mockSyncAddresses.mockRejectedValue(new Error('network'));
    mockApiLogout.mockRejectedValue(new Error('offline'));
    await expect(createWalletClient().emailLogin('person@example.com', 'pw', true)).rejects.toThrow('network');
    expect(mockApiLogout).toHaveBeenCalled();
  });

  it("hands on wallet-api's refusal of the sign-in without a session", async () => {
    const refusal = Object.assign(new Error('EmailLoginFailed'), { statusCode: 401, code: 'EmailLoginFailed' });
    mockAccount.login.mockRejectedValue(refusal);
    await expect(createWalletClient().emailLogin('person@example.com', 'wrong', true)).rejects.toBe(refusal);
    expect(mockApiLogout).not.toHaveBeenCalled();
  });

  it('reads the config through wallet-api', async () => {
    mockConfig.mockResolvedValue({ families: {} });
    await expect(createWalletClient().walletConfig()).resolves.toEqual({ families: {} });
  });

  it('loads a config that is not in yet before it refuses, and then signs in', async () => {
    resetWalletFeatures();
    mockConfig.mockResolvedValue({ features: { emailPasswordLogin: true } });
    mockAccount.login.mockResolvedValue(signedIn());
    const opened = await createWalletClient().emailLogin('person@example.com', 'correct horse battery', true);
    expect(mockConfig).toHaveBeenCalledTimes(2);
    expect(opened.email).toEqual({ address: 'person@example.com' });
  });

  it.each([
    ['wallet-api does not answer its config', 'emailLogin'],
    ['wallet-api has the feature off', 'emailLogin'],
    ['the password wallet is off', 'emailLogin'],
    ['wallet-api does not answer its config', 'emailRegister'],
  ] as const)('builds nothing and sends nothing while %s (%s)', async (reason, call) => {
    if (reason === 'wallet-api does not answer its config') {
      resetWalletFeatures();
      mockConfig.mockRejectedValue(new Error('offline'));
    }
    if (reason === 'wallet-api has the feature off') {
      resetWalletFeatures();
      mockConfig.mockResolvedValue({ features: { emailPasswordLogin: false } });
      await loadWalletFeatures();
    }
    if (reason === 'the password wallet is off') FeatureFlags.passwordWallet = false;
    const client = createWalletClient();
    const attempt =
      call === 'emailLogin'
        ? client.emailLogin('person@example.com', 'pw', true)
        : client.emailRegister('person@example.com', 'pw', 'Main', true);
    await expect(attempt).rejects.toThrow(EMAIL_LOGIN_SWITCHED_OFF);
    expect(mockAccountCreated).not.toHaveBeenCalled();
  });

  describe('the password change', () => {
    function openEmailSession(wallet = passwordWallet()): OpenPasskey {
      const open: OpenPasskey = {
        token: 'email-token',
        accountId: 'account-1',
        bitcoinNetwork: 'regtest',
        password: wallet as never,
        email: {},
        wallets: { wipe: jest.fn() } as never,
      };
      setOpenPasskey(open);
      return open;
    }

    it('changes it with the current password and the address, and renews the further wallets', async () => {
      const wallet = passwordWallet();
      const open = openEmailSession(wallet);
      const previous = open.wallets as unknown as { wipe: jest.Mock };
      mockAccount.changePassword.mockResolvedValue(undefined);
      await createWalletClient().changeEmailPassword(open, 'person@example.com', 'old password 1', 'new password 2');
      expect(mockAccount.changePassword).toHaveBeenCalledWith({
        wallet,
        email: 'person@example.com',
        currentPassword: 'old password 1',
        newPassword: 'new password 2',
      });
      expect(previous.wipe).toHaveBeenCalled();
      expect(getOpenPasskey()?.wallets).toEqual(expect.objectContaining({ management: true }));
      expect(getOpenPasskey()?.walletsWithoutKey).toBe(false);
    });

    it('keeps further wallets without a key when the password wallet holds none', async () => {
      const open = openEmailSession(passwordWallet(false));
      mockAccount.changePassword.mockResolvedValue(undefined);
      await createWalletClient().changeEmailPassword(open, 'person@example.com', 'old password 1', 'new password 2');
      expect(getOpenPasskey()?.walletsWithoutKey).toBe(true);
    });

    it('wipes the new further wallets when the session is no longer open', async () => {
      const open = openEmailSession();
      setOpenPasskey(undefined);
      mockAccount.changePassword.mockResolvedValue(undefined);
      await createWalletClient().changeEmailPassword(open, 'person@example.com', 'old password 1', 'new password 2');
      expect(mockManagementCreated).toHaveBeenCalledTimes(1);
      expect(mockLastManagement?.wipe).toHaveBeenCalled();
      expect(getOpenPasskey()).toBeUndefined();
    });

    it('needs no further wallets', async () => {
      const open = { ...openEmailSession(), wallets: undefined };
      mockAccount.changePassword.mockResolvedValue(undefined);
      await createWalletClient().changeEmailPassword(open, 'person@example.com', 'old password 1', 'new password 2');
      expect(mockManagementCreated).not.toHaveBeenCalled();
    });

    it('builds no further wallets while their switch is off', async () => {
      FeatureFlags.walletManagement = false;
      const open = openEmailSession();
      mockAccount.changePassword.mockResolvedValue(undefined);
      await createWalletClient().changeEmailPassword(open, 'person@example.com', 'old password 1', 'new password 2');
      expect(mockManagementCreated).not.toHaveBeenCalled();
    });

    it('refuses a session that is no e-mail account', async () => {
      const client = createWalletClient();
      const passwordOnly: OpenPasskey = { token: 't', bitcoinNetwork: 'regtest', password: passwordWallet() as never };
      await expect(client.changeEmailPassword(passwordOnly, 'a@b.ch', 'x', 'y')).rejects.toThrow(
        'The wallet is not an e-mail wallet',
      );
      const noWallet: OpenPasskey = { token: 't', bitcoinNetwork: 'regtest', email: {} };
      await expect(client.changeEmailPassword(noWallet, 'a@b.ch', 'x', 'y')).rejects.toThrow(
        'The wallet is not an e-mail wallet',
      );
      expect(mockAccount.changePassword).not.toHaveBeenCalled();
    });

    it("hands on wallet-api's refusal of the current password", async () => {
      const open = openEmailSession();
      const refusal = Object.assign(new Error('EmailLoginFailed'), { statusCode: 401, code: 'EmailLoginFailed' });
      mockAccount.changePassword.mockRejectedValue(refusal);
      await expect(createWalletClient().changeEmailPassword(open, 'a@b.ch', 'wrong', 'new password 2')).rejects.toBe(
        refusal,
      );
      expect((open.wallets as unknown as { wipe: jest.Mock }).wipe).not.toHaveBeenCalled();
    });
  });
});
