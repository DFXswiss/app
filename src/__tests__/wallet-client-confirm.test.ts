// The payment confirmation of an e-mail session (wallet-api#176, packages#358, packages#356): the wallet client hands
// BitcoinSend the package's `emailPasswordConfirmer` with the session's password wallet, answers its password requests
// through the prompt's request (again after a wrong password, with the refusal), and on 409 ConfirmationKeyMissing signs
// the account in again (which sends the key) and confirms once more with the password just entered. The package is
// mocked: each run of the gate is `mockRun`.
const mockSendCreated = jest.fn((_options: unknown) => undefined);
const mockApiLogout = jest.fn();
const mockConfig = jest.fn();
const mockLogin = jest.fn();
const mockConfirmer = jest.fn();
const mockRun = jest.fn();

jest.mock('@dfx.swiss/wallet', () => ({
  KeyRing: { fromMnemonic: jest.fn() },
  RP_IDS: { stg: 'stg-app.dfx.swiss', prd: 'app.dfx.swiss', loc: 'localhost' },
  rpIdFor: () => 'stg-app.dfx.swiss',
  CredentialCache: function CredentialCache() {
    return {};
  },
  PasskeyCeremonies: function PasskeyCeremonies() {
    return {};
  },
  WalletApiAuth: function WalletApiAuth() {
    return {};
  },
  BitcoinSend: function BitcoinSend(options: unknown) {
    mockSendCreated(options);
    return { options };
  },
  PasswordWallet: function PasswordWallet() {
    return {};
  },
  EmailPasswordWallet: function EmailPasswordWallet() {
    return { login: (...args: unknown[]) => mockLogin(...args) };
  },
  emailPasswordConfirmer: (input: unknown) => {
    mockConfirmer(input);
    return (payment: unknown) => mockRun(input, payment);
  },
  walletApiBitcoinNetwork: () => 'regtest',
  IMPORT_SEND_SCAN: 1000,
  ImportedWallets: function ImportedWallets() {
    return {};
  },
  WalletManagement: function WalletManagement() {
    return {};
  },
  createDefaultKeyValueStore: () => ({}),
}));

jest.mock('@dfx.swiss/core', () => ({
  DfxHttpClient: function DfxHttpClient() {
    return {};
  },
  WalletApi: function WalletApi() {
    return { logout: (...args: unknown[]) => mockApiLogout(...args), config: () => mockConfig() };
  },
  isConfirmationKeyMissing: (error: unknown) => (error as { code?: unknown })?.code === 'ConfirmationKeyMissing',
}));

jest.mock('../components/home/wallet/passkey-host', () => ({
  PASSKEY_SEED_MISMATCH: 'seed mismatch',
  walletEnvForHost: () => 'stg',
}));

import {
  answerConfirmationPassword,
  cancelConfirmationPassword,
  currentConfirmationRequest,
} from '../components/home/wallet/passkey-confirm-request';
import type { OpenPasskey } from '../components/home/wallet/passkey-session';
import { loadWalletFeatures, resetWalletFeatures } from '../components/home/wallet/passkey-wallet-features';
import { createWalletClient, type BitcoinConfirmer } from '../components/home/wallet/wallet-client';
import { FeatureFlags } from '../config/feature-flags';

type Payment = Parameters<BitcoinConfirmer>[0];
type RunInput = { askPassword: () => Promise<string | undefined>; token: string; wallet: unknown; api: unknown };

const PAYMENT = { blockchain: 'BitcoinRegtest', prepareId: 'prepare-1', txid: 'a'.repeat(64) } as unknown as Payment;
const KEY_MISSING = Object.assign(new Error('ConfirmationKeyMissing'), {
  statusCode: 409,
  code: 'ConfirmationKeyMissing',
});
const WRONG = Object.assign(new Error('slot-auth-failed'), {
  code: 'encrypted-secret-unreadable',
  reason: 'slot-auth-failed',
});
const LOGIN_FAILED = Object.assign(new Error('EmailLoginFailed'), { statusCode: 401, code: 'EmailLoginFailed' });
const CONFIRMATION = { challengeId: 'c-1', signature: 'sig' };
const keys = { wipe: jest.fn() } as unknown as NonNullable<OpenPasskey['keys']>;
const wallet = { id: 'password-wallet' } as unknown as NonNullable<OpenPasskey['password']>;
const flags = { ...FeatureFlags };

function emailSession(address: string | undefined = 'person@example.com'): OpenPasskey {
  return {
    token: 'email-token',
    accountId: 'account-1',
    bitcoinNetwork: 'regtest',
    email: { address },
    password: wallet,
  };
}

// The gate of the send BitcoinSend got.
function gateOf(send: unknown): BitcoinConfirmer | undefined {
  return (send as { options: { confirmTransaction?: BitcoinConfirmer } }).options.confirmTransaction;
}

// The gate, which the case expects to be there.
function confirmerOf(send: unknown): BitcoinConfirmer {
  const gate = gateOf(send);
  if (!gate) throw new Error('no confirmation gate');
  return gate;
}

// A run of the package's gate that asks the password once and answers what `answer` gives for it.
function runAsking(answer: (password: string | undefined) => unknown) {
  return async (input: RunInput) => {
    const result = answer(await input.askPassword());
    if (result instanceof Error) throw result;
    return result;
  };
}

function loginSucceeds(token = 'second-token', accountId = 'account-1') {
  const signedIn = { token, accountId, keys: { wipe: jest.fn() }, wallet: { lock: jest.fn() } };
  mockLogin.mockResolvedValueOnce(signedIn);
  return signedIn;
}

async function settle(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0));
}

describe('the payment confirmation of an e-mail session', () => {
  beforeEach(async () => {
    jest.clearAllMocks();
    mockRun.mockReset();
    mockLogin.mockReset();
    Object.assign(FeatureFlags, flags, { passwordWallet: true });
    cancelConfirmationPassword();
    resetWalletFeatures();
    mockConfig.mockResolvedValue({ features: { emailPasswordLogin: true, transactionPasskeyConfirmation: true } });
    await loadWalletFeatures();
    mockApiLogout.mockResolvedValue(undefined);
  });

  afterAll(() => {
    Object.assign(FeatureFlags, flags);
  });

  it('gives the gate only to an e-mail session with its password wallet', () => {
    const client = createWalletClient();
    const passkey: OpenPasskey = { token: 't', bitcoinNetwork: 'regtest' };
    expect(gateOf(client.bitcoinSend(passkey, keys))).toBeUndefined();
    expect(gateOf(client.importSend(passkey, { keys } as never))).toBeUndefined();
    expect(gateOf(client.bitcoinSend({ ...emailSession(), password: undefined }, keys))).toBeUndefined();
    expect(gateOf(client.bitcoinSend(emailSession(), keys))).toBeDefined();
    expect(gateOf(client.importSend(emailSession(), { keys } as never))).toBeDefined();
  });

  it.each([
    ['off', { emailPasswordLogin: true, transactionPasskeyConfirmation: false }],
    ['not named', { emailPasswordLogin: true }],
  ])(
    "answers no confirmation while wallet-api's payment confirmation is %s: the payment goes out as before",
    async (_state, features) => {
      resetWalletFeatures();
      mockConfig.mockResolvedValue({ features });
      await loadWalletFeatures();
      const client = createWalletClient();
      for (const send of [
        client.bitcoinSend(emailSession(), keys),
        client.importSend(emailSession(), { keys } as never),
      ]) {
        await expect(confirmerOf(send)(PAYMENT)).resolves.toBeUndefined();
      }
      expect(mockConfirmer).not.toHaveBeenCalled();
      expect(mockRun).not.toHaveBeenCalled();
      expect(currentConfirmationRequest()).toBeUndefined();
    },
  );

  it('reads the switch for each payment, not when the send was built', async () => {
    resetWalletFeatures();
    mockConfig.mockResolvedValue({ features: { emailPasswordLogin: true } });
    await loadWalletFeatures();
    const send = createWalletClient().bitcoinSend(emailSession(), keys);
    await expect(confirmerOf(send)(PAYMENT)).resolves.toBeUndefined();
    // wallet-api switches it on; the next page load of the config (here: a reset) brings it.
    resetWalletFeatures();
    mockConfig.mockResolvedValue({ features: { emailPasswordLogin: true, transactionPasskeyConfirmation: true } });
    mockRun.mockImplementation(runAsking(() => CONFIRMATION));
    const result = confirmerOf(send)(PAYMENT);
    await settle();
    answerConfirmationPassword({ password: 'correct horse battery' });
    await expect(result).resolves.toBe(CONFIRMATION);
  });

  it('loads the config that failed at page load before the payment, then asks for the password', async () => {
    resetWalletFeatures();
    mockConfig.mockRejectedValueOnce(new Error('network'));
    await loadWalletFeatures();
    mockConfig.mockResolvedValue({ features: { emailPasswordLogin: true, transactionPasskeyConfirmation: true } });
    mockRun.mockImplementation(runAsking(() => CONFIRMATION));
    const result = confirmerOf(createWalletClient().bitcoinSend(emailSession(), keys))(PAYMENT);
    await settle();
    expect(currentConfirmationRequest()).toEqual(expect.objectContaining({ askAddress: false }));
    answerConfirmationPassword({ password: 'correct horse battery' });
    await expect(result).resolves.toBe(CONFIRMATION);
  });

  it('refuses the payment while the config still cannot be read, and asks nothing', async () => {
    resetWalletFeatures();
    mockConfig.mockRejectedValue(new Error('network'));
    const result = confirmerOf(createWalletClient().bitcoinSend(emailSession(), keys))(PAYMENT);
    await expect(result).rejects.toMatchObject({ code: 'confirmation-unavailable' });
    expect(mockRun).not.toHaveBeenCalled();
    expect(currentConfirmationRequest()).toBeUndefined();
  });

  it('confirms with the password the prompt answers, for a send and an import', async () => {
    mockRun.mockImplementation(runAsking((password) => (password === 'correct horse battery' ? CONFIRMATION : WRONG)));
    const client = createWalletClient();
    for (const send of [
      client.bitcoinSend(emailSession(), keys),
      client.importSend(emailSession(), { keys } as never),
    ]) {
      const result = confirmerOf(send)(PAYMENT);
      await settle();
      expect(currentConfirmationRequest()).toEqual(expect.objectContaining({ askAddress: false, error: undefined }));
      answerConfirmationPassword({ password: 'correct horse battery' });
      await expect(result).resolves.toBe(CONFIRMATION);
    }
    expect(mockConfirmer).toHaveBeenCalledWith(expect.objectContaining({ token: 'email-token', wallet }));
    expect(mockRun).toHaveBeenCalledWith(expect.anything(), PAYMENT);
    expect(mockLogin).not.toHaveBeenCalled();
  });

  it('asks again after a wrong password, with the refusal on the prompt', async () => {
    mockRun.mockImplementation(runAsking((password) => (password === 'correct horse battery' ? CONFIRMATION : WRONG)));
    const result = confirmerOf(createWalletClient().bitcoinSend(emailSession(), keys))(PAYMENT);
    await settle();
    answerConfirmationPassword({ password: 'wrong password 0' });
    await settle();
    expect(currentConfirmationRequest()?.error).toBe(WRONG);
    answerConfirmationPassword({ password: 'correct horse battery' });
    await expect(result).resolves.toBe(CONFIRMATION);
    // Each try is a run of its own: a new challenge for every password.
    expect(mockRun).toHaveBeenCalledTimes(2);
  });

  it('rejects when the visitor cancels the prompt: the package then releases the payment', async () => {
    mockRun.mockImplementation(runAsking(() => CONFIRMATION));
    const result = confirmerOf(createWalletClient().bitcoinSend(emailSession(), keys))(PAYMENT);
    await settle();
    cancelConfirmationPassword();
    await expect(result).rejects.toMatchObject({ code: 'send-cancelled' });
    expect(mockLogin).not.toHaveBeenCalled();
  });

  it('signs the account in again on ConfirmationKeyMissing, ends that session and confirms with that password', async () => {
    mockRun.mockRejectedValueOnce(KEY_MISSING).mockImplementation(runAsking(() => CONFIRMATION));
    const signedIn = loginSucceeds();
    const result = confirmerOf(createWalletClient().bitcoinSend(emailSession(), keys))(PAYMENT);
    await settle();
    expect(currentConfirmationRequest()).toEqual(expect.objectContaining({ askAddress: false, error: undefined }));
    answerConfirmationPassword({ password: 'correct horse battery' });
    await expect(result).resolves.toBe(CONFIRMATION);
    expect(mockLogin).toHaveBeenCalledWith({ email: 'person@example.com', password: 'correct horse battery' });
    expect(signedIn.keys.wipe).toHaveBeenCalled();
    expect(signedIn.wallet.lock).toHaveBeenCalled();
    expect(mockApiLogout).toHaveBeenCalledWith('second-token');
    // The second run takes the password just entered: no second prompt.
    expect(mockRun).toHaveBeenCalledTimes(2);
    expect(currentConfirmationRequest()).toBeUndefined();
  });

  it('asks for the address when the session knows none, and again after a refused sign-in', async () => {
    mockRun.mockRejectedValueOnce(KEY_MISSING).mockImplementation(runAsking(() => CONFIRMATION));
    mockLogin.mockRejectedValueOnce(LOGIN_FAILED).mockRejectedValueOnce(WRONG);
    loginSucceeds();
    mockApiLogout.mockRejectedValue(new Error('offline'));
    const result = confirmerOf(createWalletClient().bitcoinSend({ ...emailSession(), email: {} }, keys))(PAYMENT);
    await settle();
    expect(currentConfirmationRequest()).toEqual(expect.objectContaining({ askAddress: true, error: undefined }));
    answerConfirmationPassword({ password: 'first try 000', address: 'person@example.com' });
    await settle();
    expect(currentConfirmationRequest()).toEqual(expect.objectContaining({ askAddress: true, error: LOGIN_FAILED }));
    answerConfirmationPassword({ password: 'second try 00', address: 'person@example.com' });
    await settle();
    expect(currentConfirmationRequest()?.error).toBe(WRONG);
    answerConfirmationPassword({ password: 'correct horse battery', address: 'person@example.com' });
    await expect(result).resolves.toBe(CONFIRMATION);
    expect(mockLogin).toHaveBeenLastCalledWith({ email: 'person@example.com', password: 'correct horse battery' });
  });

  it('refuses a sign-in into another account, ends that session and asks again', async () => {
    mockRun.mockRejectedValueOnce(KEY_MISSING).mockImplementation(runAsking(() => CONFIRMATION));
    const other = loginSucceeds('other-token', 'account-2');
    loginSucceeds();
    const result = confirmerOf(createWalletClient().bitcoinSend({ ...emailSession(), email: {} }, keys))(PAYMENT);
    await settle();
    answerConfirmationPassword({ password: 'other password 0', address: 'other@example.com' });
    await settle();
    expect(other.keys.wipe).toHaveBeenCalled();
    expect(other.wallet.lock).toHaveBeenCalled();
    expect(mockApiLogout).toHaveBeenCalledWith('other-token');
    expect(currentConfirmationRequest()).toEqual(
      expect.objectContaining({ askAddress: true, error: expect.objectContaining({ code: 'EmailLoginFailed' }) }),
    );
    answerConfirmationPassword({ password: 'correct horse battery', address: 'person@example.com' });
    await expect(result).resolves.toBe(CONFIRMATION);
    // The payment's run takes the password of this wallet's account, never the other one's.
    expect(mockRun).toHaveBeenCalledTimes(2);
    expect(mockLogin).toHaveBeenLastCalledWith({ email: 'person@example.com', password: 'correct horse battery' });
  });

  it('hands on any other failure of the sign-in', async () => {
    const limited = Object.assign(new Error('EmailLoginRateLimited'), {
      statusCode: 429,
      code: 'EmailLoginRateLimited',
    });
    mockRun.mockRejectedValueOnce(KEY_MISSING);
    mockLogin.mockRejectedValueOnce(limited);
    const result = confirmerOf(createWalletClient().bitcoinSend(emailSession(), keys))(PAYMENT);
    await settle();
    answerConfirmationPassword({ password: 'correct horse battery' });
    await expect(result).rejects.toBe(limited);
  });

  it('signs in again only once per payment, and hands on every other failure', async () => {
    mockRun.mockRejectedValue(KEY_MISSING);
    loginSucceeds();
    const result = confirmerOf(createWalletClient().bitcoinSend(emailSession(), keys))(PAYMENT);
    await settle();
    answerConfirmationPassword({ password: 'correct horse battery' });
    await expect(result).rejects.toBe(KEY_MISSING);
    expect(mockLogin).toHaveBeenCalledTimes(1);

    const other = Object.assign(new Error('PrepareExpired'), { statusCode: 410, code: 'PrepareExpired' });
    mockRun.mockReset().mockRejectedValue(other);
    await expect(confirmerOf(createWalletClient().bitcoinSend(emailSession(), keys))(PAYMENT)).rejects.toBe(other);
    expect(mockLogin).toHaveBeenCalledTimes(1);
  });
});
