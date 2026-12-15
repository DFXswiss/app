// The payment confirmation of an e-mail session (wallet-api#176, packages#358, packages#356): the wallet client hands
// BitcoinSend the package's password gate, answers its password requests through the prompt's request, and on 409
// ConfirmationKeyMissing signs the account in again (which sends the key) and confirms once more. The gate itself is a
// stand-in here: the installed @dfx.swiss/wallet has none yet (provideEmailConfirmationGate).
const mockSendCreated = jest.fn((_options: unknown) => undefined);
const mockApiLogout = jest.fn();
const mockConfig = jest.fn();
const mockLogin = jest.fn();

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
import {
  confirmationKeyMissing,
  createWalletClient,
  provideEmailConfirmationGate,
  type BitcoinConfirmer,
  type EmailConfirmationGate,
} from '../components/home/wallet/wallet-client';
import { FeatureFlags } from '../config/feature-flags';

const PAYMENT = { blockchain: 'BitcoinRegtest', prepareId: 'prepare-1', txid: 'a'.repeat(64) };
const KEY_MISSING = Object.assign(new Error('ConfirmationKeyMissing'), {
  statusCode: 409,
  code: 'ConfirmationKeyMissing',
});
const keys = { wipe: jest.fn() } as unknown as NonNullable<OpenPasskey['keys']>;
const flags = { ...FeatureFlags };

function emailSession(address: string | undefined = 'person@example.com'): OpenPasskey {
  return { token: 'email-token', accountId: 'account-1', bitcoinNetwork: 'regtest', email: { address } };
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

// A stand-in for the package's gate: asks the password per run through `password` and answers what `answer` gives.
function fakeGate(answer: (password: string, run: number) => unknown): {
  gate: EmailConfirmationGate;
  calls: jest.Mock;
} {
  const calls = jest.fn();
  let run = 0;
  const gate: EmailConfirmationGate = (deps, session) => async (payment) => {
    run += 1;
    calls(deps, session.token, payment);
    const password = await session.password();
    const result = answer(password, run);
    if (result instanceof Error) throw result;
    return result;
  };
  return { gate, calls };
}

async function settle(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0));
}

describe('the payment confirmation of an e-mail session', () => {
  beforeEach(async () => {
    jest.clearAllMocks();
    Object.assign(FeatureFlags, flags, { passwordWallet: true });
    provideEmailConfirmationGate(undefined);
    cancelConfirmationPassword();
    resetWalletFeatures();
    mockConfig.mockResolvedValue({ features: { emailPasswordLogin: true } });
    await loadWalletFeatures();
    mockApiLogout.mockResolvedValue(undefined);
  });

  afterAll(() => {
    Object.assign(FeatureFlags, flags);
    provideEmailConfirmationGate(undefined);
  });

  it('gives no gate to a passkey session, nor to an e-mail session before the package offers one', () => {
    const { gate } = fakeGate(() => ({}));
    const client = createWalletClient();
    expect(gateOf(client.bitcoinSend(emailSession(), keys))).toBeUndefined();
    provideEmailConfirmationGate(gate);
    const passkey: OpenPasskey = { token: 't', bitcoinNetwork: 'regtest' };
    expect(gateOf(client.bitcoinSend(passkey, keys))).toBeUndefined();
    expect(gateOf(client.importSend(passkey, { keys } as never))).toBeUndefined();
  });

  it('confirms with the password the prompt answers, for a send and an import', async () => {
    const confirmation = { challengeId: 'c-1', signature: 'sig' };
    const { gate, calls } = fakeGate((password) =>
      password === 'correct horse battery' ? confirmation : new Error('x'),
    );
    provideEmailConfirmationGate(gate);
    const client = createWalletClient();
    for (const send of [
      client.bitcoinSend(emailSession(), keys),
      client.importSend(emailSession(), { keys } as never),
    ]) {
      const result = confirmerOf(send)(PAYMENT);
      await settle();
      expect(currentConfirmationRequest()).toEqual(expect.objectContaining({ askAddress: false }));
      answerConfirmationPassword({ password: 'correct horse battery' });
      await expect(result).resolves.toBe(confirmation);
    }
    expect(calls).toHaveBeenCalledWith(
      expect.objectContaining({ bitcoinNetwork: 'regtest', env: 'stg' }),
      'email-token',
      PAYMENT,
    );
  });

  it('passes the refusal of a wrong password to the next prompt', async () => {
    const wrong = { code: 'encrypted-secret-unreadable', reason: 'slot-auth-failed' };
    const gate: EmailConfirmationGate = (_deps, session) => async () => {
      await session.password();
      return session.password(wrong).then(() => ({ ok: true }));
    };
    provideEmailConfirmationGate(gate);
    const result = confirmerOf(createWalletClient().bitcoinSend(emailSession(), keys))(PAYMENT);
    await settle();
    answerConfirmationPassword({ password: 'wrong password 0' });
    await settle();
    expect(currentConfirmationRequest()?.error).toBe(wrong);
    answerConfirmationPassword({ password: 'correct horse battery' });
    await expect(result).resolves.toEqual({ ok: true });
  });

  it('rejects when the visitor cancels the prompt: the package then releases the payment', async () => {
    const { gate } = fakeGate(() => ({}));
    provideEmailConfirmationGate(gate);
    const result = confirmerOf(createWalletClient().bitcoinSend(emailSession(), keys))(PAYMENT);
    await settle();
    cancelConfirmationPassword();
    await expect(result).rejects.toMatchObject({ code: 'send-cancelled' });
    expect(mockLogin).not.toHaveBeenCalled();
  });

  it('signs the account in again on ConfirmationKeyMissing, ends that session and confirms once more', async () => {
    const confirmation = { challengeId: 'c-2', signature: 'sig' };
    const { gate, calls } = fakeGate((_password, run) => (run === 1 ? KEY_MISSING : confirmation));
    provideEmailConfirmationGate(gate);
    const signedIn = { token: 'second-token', keys: { wipe: jest.fn() }, wallet: { lock: jest.fn() } };
    mockLogin.mockResolvedValue(signedIn);
    const result = confirmerOf(createWalletClient().bitcoinSend(emailSession(), keys))(PAYMENT);
    await settle();
    answerConfirmationPassword({ password: 'correct horse battery' });
    await expect(result).resolves.toBe(confirmation);
    expect(mockLogin).toHaveBeenCalledWith({ email: 'person@example.com', password: 'correct horse battery' });
    expect(signedIn.keys.wipe).toHaveBeenCalled();
    expect(signedIn.wallet.lock).toHaveBeenCalled();
    expect(mockApiLogout).toHaveBeenCalledWith('second-token');
    // The second run uses the password just entered: no second prompt.
    expect(calls).toHaveBeenCalledTimes(2);
    expect(currentConfirmationRequest()).toBeUndefined();
  });

  it('asks for the address when the session knows none, and signs in with what was typed then', async () => {
    const { gate } = fakeGate((_password, run) => (run === 1 ? KEY_MISSING : { ok: true }));
    provideEmailConfirmationGate(gate);
    mockLogin.mockResolvedValue({ token: 'second-token', keys: { wipe: jest.fn() }, wallet: { lock: jest.fn() } });
    mockApiLogout.mockRejectedValue(new Error('offline'));
    const result = confirmerOf(createWalletClient().bitcoinSend({ ...emailSession(), email: {} }, keys))(PAYMENT);
    await settle();
    answerConfirmationPassword({ password: 'first try 000' });
    await settle();
    expect(currentConfirmationRequest()).toEqual(expect.objectContaining({ askAddress: true }));
    answerConfirmationPassword({ password: 'correct horse battery', address: 'person@example.com' });
    await expect(result).resolves.toEqual({ ok: true });
    expect(mockLogin).toHaveBeenCalledWith({ email: 'person@example.com', password: 'correct horse battery' });
  });

  it('hands on every other failure, and ConfirmationKeyMissing before any password was entered', async () => {
    const other = Object.assign(new Error('PrepareExpired'), { statusCode: 410, code: 'PrepareExpired' });
    provideEmailConfirmationGate(() => async () => {
      throw other;
    });
    await expect(confirmerOf(createWalletClient().bitcoinSend(emailSession(), keys))(PAYMENT)).rejects.toBe(other);
    provideEmailConfirmationGate(() => async () => {
      throw KEY_MISSING;
    });
    await expect(confirmerOf(createWalletClient().bitcoinSend(emailSession(), keys))(PAYMENT)).rejects.toBe(
      KEY_MISSING,
    );
    expect(mockLogin).not.toHaveBeenCalled();
  });

  it("knows wallet-api's refusal for a missing confirmation key", () => {
    expect(confirmationKeyMissing(KEY_MISSING)).toBe(true);
    expect(confirmationKeyMissing({ statusCode: 409, code: 'EmailTaken' })).toBe(false);
  });
});
