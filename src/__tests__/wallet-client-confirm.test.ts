// The payment confirmation of an e-mail session (wallet-api#176, packages#358, packages#356), inside the transaction
// gate of DFXswiss/app#2035: every send carries the gate; a passkey session confirms with its passkey ceremony, an
// e-mail session never reaches that ceremony and confirms with the package's `emailPasswordConfirmer` and its password
// wallet, on the same state of wallet-api's switch transactionPasskeyConfirmation. The client answers the password
// requests through the prompt's request (again after a wrong password, with the refusal), and on 409
// ConfirmationKeyMissing signs the account in again (which sends the key) and confirms once more with the password just
// entered. The package is mocked: each run of the e-mail gate is `mockRun`, the passkey ceremony `mockPasskeyConfirm`.
const mockSendCreated = jest.fn((_options: unknown) => undefined);
const mockApiLogout = jest.fn();
const mockConfig = jest.fn();
const mockLogin = jest.fn();
const mockConfirmer = jest.fn();
const mockRun = jest.fn();
const mockPasskeyConfirm = jest.fn();
const mockSubmit = jest.fn();
const mockPay = jest.fn();
const mockCancel = jest.fn();
const mockSparkCreated = jest.fn((_options: unknown) => undefined);
const mockSparkRun = jest.fn();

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
    return { transactionConfirmation: (...args: unknown[]) => mockPasskeyConfirm(...args) };
  },
  BitcoinSend: function BitcoinSend(options: unknown) {
    mockSendCreated(options);
    const pay = (...args: unknown[]) => mockPay(...args);
    return {
      options,
      submit: (...args: unknown[]) => mockSubmit(...args),
      send: pay,
      cancelPayment: pay,
      speedUp: pay,
      cancel: async (...args: unknown[]) => mockCancel(...args),
    };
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
  emailSparkSendConfirmer: (input: unknown) => (send: unknown) => mockSparkRun(input, send),
  SparkDeviceSession: function SparkDeviceSession(options: unknown) {
    mockSparkCreated(options);
    return {};
  },
  sparkNetworkOf: () => 'regtest',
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
import {
  PASSKEY_ERROR_CONFIRMATION_FAILED,
  PASSKEY_ERROR_CONFIRMATION_REQUIRED,
  PASSKEY_ERROR_PASSWORD_CONFIRMATION_FAILED,
  PASSKEY_ERROR_PASSWORD_CONFIRMATION_UNAVAILABLE,
  passkeyErrorMessage,
} from '../components/home/wallet/passkey-error-text';
import { paymentFailure, refusalDetail } from '../components/home/wallet/passkey-submit';
import type { OpenPasskey } from '../components/home/wallet/passkey-session';
import {
  forgetTransactionConfirmationState,
  rememberWalletConfig,
} from '../components/home/wallet/passkey-transaction-gate';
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
const ON = { features: { emailPasswordLogin: true, transactionPasskeyConfirmation: true } };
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
    mockSparkRun.mockReset();
    mockLogin.mockReset();
    mockPasskeyConfirm.mockReset();
    Object.assign(FeatureFlags, flags, { passwordWallet: true });
    cancelConfirmationPassword();
    resetWalletFeatures();
    forgetTransactionConfirmationState('email-token');
    forgetTransactionConfirmationState('passkey-token');
    mockConfig.mockResolvedValue(ON);
    await loadWalletFeatures();
    mockApiLogout.mockResolvedValue(undefined);
  });

  afterAll(() => {
    Object.assign(FeatureFlags, flags);
    forgetTransactionConfirmationState('email-token');
    forgetTransactionConfirmationState('passkey-token');
  });

  it('confirms a passkey session with its passkey and an e-mail session with its password, never the other way', async () => {
    const client = createWalletClient();
    const passkey: OpenPasskey = { token: 'passkey-token', credentialId: 'AQID', bitcoinNetwork: 'regtest' };
    mockPasskeyConfirm.mockResolvedValue({ challengeId: 'p-1', response: {} });
    await expect(confirmerOf(client.bitcoinSend(passkey, keys))(PAYMENT)).resolves.toEqual({
      challengeId: 'p-1',
      response: {},
    });
    expect(mockPasskeyConfirm).toHaveBeenCalledWith('passkey-token', PAYMENT, expect.any(Uint8Array));
    expect(mockConfirmer).not.toHaveBeenCalled();
    mockPasskeyConfirm.mockClear();
    mockRun.mockImplementation(runAsking(() => CONFIRMATION));
    for (const send of [
      client.bitcoinSend(emailSession(), keys),
      client.importSend(emailSession(), { keys } as never),
    ]) {
      const result = confirmerOf(send)(PAYMENT);
      await settle();
      answerConfirmationPassword({ password: 'correct horse battery' });
      await expect(result).resolves.toBe(CONFIRMATION);
    }
    expect(mockPasskeyConfirm).not.toHaveBeenCalled();
    expect(mockConfirmer).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['off', { emailPasswordLogin: true, transactionPasskeyConfirmation: false }],
    ['not named', { emailPasswordLogin: true }],
  ])(
    "answers no confirmation while wallet-api's payment confirmation is %s: the payment goes out as before",
    async (_state, features) => {
      mockConfig.mockResolvedValue({ features });
      const client = createWalletClient();
      for (const send of [
        client.bitcoinSend(emailSession(), keys),
        client.importSend(emailSession(), { keys } as never),
      ]) {
        await expect(confirmerOf(send)(PAYMENT)).resolves.toBeUndefined();
      }
      expect(mockConfirmer).not.toHaveBeenCalled();
      expect(mockRun).not.toHaveBeenCalled();
      expect(mockPasskeyConfirm).not.toHaveBeenCalled();
      expect(currentConfirmationRequest()).toBeUndefined();
    },
  );

  it('reads the state the desk handed over, without a request of its own', async () => {
    rememberWalletConfig('email-token', { features: { transactionPasskeyConfirmation: false } } as never);
    mockConfig.mockClear();
    await expect(confirmerOf(createWalletClient().bitcoinSend(emailSession(), keys))(PAYMENT)).resolves.toBeUndefined();
    expect(mockConfig).not.toHaveBeenCalled();
  });

  it('reads the switch for each payment, not when the send was built', async () => {
    mockConfig.mockResolvedValue({ features: { emailPasswordLogin: true } });
    const send = createWalletClient().bitcoinSend(emailSession(), keys);
    await expect(confirmerOf(send)(PAYMENT)).resolves.toBeUndefined();
    // wallet-api switched it on; the kept state is forgotten (as after its refusal of a submit), the next payment reads
    // the config again.
    forgetTransactionConfirmationState('email-token');
    mockConfig.mockResolvedValue(ON);
    mockRun.mockImplementation(runAsking(() => CONFIRMATION));
    const result = confirmerOf(send)(PAYMENT);
    await settle();
    answerConfirmationPassword({ password: 'correct horse battery' });
    await expect(result).resolves.toBe(CONFIRMATION);
  });

  it('refuses the payment while the config cannot be read, asks nothing, and reads it again for the next', async () => {
    mockConfig.mockRejectedValueOnce(new Error('network'));
    const send = createWalletClient().bitcoinSend(emailSession(), keys);
    await expect(confirmerOf(send)(PAYMENT)).rejects.toThrow(PASSKEY_ERROR_PASSWORD_CONFIRMATION_UNAVAILABLE);
    expect(mockRun).not.toHaveBeenCalled();
    expect(mockPasskeyConfirm).not.toHaveBeenCalled();
    expect(currentConfirmationRequest()).toBeUndefined();
    mockConfig.mockResolvedValue(ON);
    mockRun.mockImplementation(runAsking(() => CONFIRMATION));
    const result = confirmerOf(send)(PAYMENT);
    await settle();
    expect(currentConfirmationRequest()).toEqual(expect.objectContaining({ askAddress: false }));
    answerConfirmationPassword({ password: 'correct horse battery' });
    await expect(result).resolves.toBe(CONFIRMATION);
  });

  it('refuses the payment of an e-mail session without its password wallet while the switch is on', async () => {
    const send = createWalletClient().bitcoinSend({ ...emailSession(), password: undefined }, keys);
    await expect(confirmerOf(send)(PAYMENT)).rejects.toThrow(PASSKEY_ERROR_PASSWORD_CONFIRMATION_UNAVAILABLE);
    expect(mockRun).not.toHaveBeenCalled();
    expect(mockPasskeyConfirm).not.toHaveBeenCalled();
  });

  it.each(['confirmation-mismatch', 'confirmation-required', 'confirmation-unavailable', 'credential-required'])(
    'shows the refusal %s of the package in words without a passkey, and keeps its code',
    async (code) => {
      const refusal = Object.assign(new Error(code), { code });
      mockRun.mockRejectedValue(refusal);
      const send = createWalletClient().bitcoinSend(emailSession(), keys);
      await expect(confirmerOf(send)(PAYMENT)).rejects.toBe(refusal);
      expect(passkeyErrorMessage(refusal)).toBe(PASSKEY_ERROR_PASSWORD_CONFIRMATION_FAILED);
      // The same code of a passkey session keeps develop's text.
      expect(passkeyErrorMessage(Object.assign(new Error(code), { code }))).not.toBe(
        PASSKEY_ERROR_PASSWORD_CONFIRMATION_FAILED,
      );
    },
  );

  it('forgets the kept state when wallet-api says its switch is off now', async () => {
    const off = Object.assign(new Error('off'), { code: 'confirmation-unavailable' });
    mockRun.mockRejectedValueOnce(off);
    const send = createWalletClient().bitcoinSend(emailSession(), keys);
    await expect(confirmerOf(send)(PAYMENT)).rejects.toBe(off);
    expect(passkeyErrorMessage(off)).toBe(PASSKEY_ERROR_PASSWORD_CONFIRMATION_FAILED);
    const asked = mockConfig.mock.calls.length;
    mockConfig.mockResolvedValue({ features: { emailPasswordLogin: true } });
    await expect(confirmerOf(send)(PAYMENT)).resolves.toBeUndefined();
    expect(mockConfig.mock.calls.length).toBe(asked + 1);
  });

  // wallet-api's refusals of the confirmation at submit, as BitcoinSend reports them: a BitcoinSubmitError with
  // wallet-api's refusal and its ApiException as the cause.
  function refusedSubmit(code: string) {
    return Object.assign(new Error('wallet-api refused the transaction'), {
      code: 'submit-refused',
      prepared: { prepare: { prepareId: 'prepare-1' } },
      signed: { hex: '00' },
      refusal: { code, userMessage: 'Please confirm this payment. Nothing was sent.', retryable: false },
      cause: Object.assign(new Error(code), { statusCode: 403, code }),
    });
  }

  it.each(['TransactionConfirmationRequired', 'TransactionConfirmationInvalid'])(
    "shows wallet-api's refusal %s of an e-mail session's submit without a passkey, and keeps its code",
    async (code) => {
      const refused = refusedSubmit(code);
      mockSubmit.mockRejectedValueOnce(refused);
      const send = createWalletClient().bitcoinSend(emailSession(), keys);
      await expect(send.submit('prepared' as never, 'signed' as never)).rejects.toBe(refused);
      expect(paymentFailure(refused)).toEqual({ text: PASSKEY_ERROR_PASSWORD_CONFIRMATION_FAILED, retry: false });
      expect(passkeyErrorMessage(refused)).toBe(PASSKEY_ERROR_PASSWORD_CONFIRMATION_FAILED);
      expect(refusalDetail(refused)).toBe(PASSKEY_ERROR_PASSWORD_CONFIRMATION_FAILED);
      // The code stays: the retry of a kept payment and the state of the switch decide by it.
      expect(refused.refusal.code).toBe(code);
    },
  );

  it.each([
    ['TransactionConfirmationRequired', PASSKEY_ERROR_CONFIRMATION_REQUIRED],
    ['TransactionConfirmationInvalid', PASSKEY_ERROR_CONFIRMATION_FAILED],
  ])("keeps develop's text of wallet-api's refusal %s for a passkey session", async (code, text) => {
    const refused = refusedSubmit(code);
    mockSubmit.mockRejectedValueOnce(refused);
    const passkey: OpenPasskey = { token: 'passkey-token', credentialId: 'AQID', bitcoinNetwork: 'regtest' };
    const send = createWalletClient().bitcoinSend(passkey, keys);
    await expect(send.submit('prepared' as never, 'signed' as never)).rejects.toBe(refused);
    expect(paymentFailure(refused).text).toBe('Please confirm this payment. Nothing was sent.');
    expect(passkeyErrorMessage(refused)).toBe(text);
    expect(refusalDetail(refused)).toBe(text);
  });

  it('marks no other failure of a submit for its text, and leaves its sentence', async () => {
    const other = refusedSubmit('PrepareExpired');
    mockSubmit.mockRejectedValueOnce(other);
    const send = createWalletClient().bitcoinSend(emailSession(), keys);
    await expect(send.submit('prepared' as never, 'signed' as never)).rejects.toBe(other);
    expect(other.refusal.userMessage).toBe('Please confirm this payment. Nothing was sent.');
    expect(passkeyErrorMessage(other)).toBe(
      'This payment can no longer be sent. Nothing was sent. Please start it again.',
    );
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

  // The same for a Lightning send, but only in the click: the begin of its confirmation answers 409 before the user is
  // asked, and nothing is asked then, nor at a refresh of the challenge while the confirm step shows. The confirming click
  // signs the account in again, the begin runs again, and the password just entered confirms, without a second prompt.
  it('asks nothing on ConfirmationKeyMissing at the begin of a Lightning send or its refresh, and signs in again in the click', async () => {
    type Prepared = { expiresAt: number; confirm: () => Promise<unknown> };
    mockSparkRun
      .mockRejectedValueOnce(KEY_MISSING)
      .mockRejectedValueOnce(KEY_MISSING)
      .mockImplementation(async (input: RunInput) => ({
        expiresAt: 1,
        confirm: async () => ({ ...CONFIRMATION, password: await input.askPassword() }),
      }));
    const signedIn = loginSucceeds();
    createWalletClient().sparkSession(emailSession(), { families: { spark: true }, sparkNetwork: 'regtest' });
    const gate = (mockSparkCreated.mock.calls[0][0] as { confirmTransaction: (send: unknown) => Promise<Prepared> })
      .confirmTransaction;
    // The begin, before the payment is shown: a confirmation for the click, and no prompt.
    const prepared = await gate({ id: 's-1' });
    await settle();
    expect(prepared.expiresAt).toBeGreaterThan(Date.now());
    expect(currentConfirmationRequest()).toBeUndefined();
    // The refresh of the challenge while the confirm step shows: no prompt either.
    const refreshed = await gate({ id: 's-1' });
    await settle();
    expect(currentConfirmationRequest()).toBeUndefined();
    expect(mockLogin).not.toHaveBeenCalled();
    expect(mockSparkRun).toHaveBeenCalledTimes(2);
    // The confirming click: the prompt of the sign-in, then the confirmation with that password.
    const result = refreshed.confirm();
    await settle();
    expect(currentConfirmationRequest()).toEqual(expect.objectContaining({ askAddress: false, error: undefined }));
    answerConfirmationPassword({ password: 'correct horse battery' });
    await expect(result).resolves.toEqual({ ...CONFIRMATION, password: 'correct horse battery' });
    expect(mockLogin).toHaveBeenCalledWith({ email: 'person@example.com', password: 'correct horse battery' });
    expect(signedIn.keys.wipe).toHaveBeenCalled();
    expect(signedIn.wallet.lock).toHaveBeenCalled();
    expect(mockApiLogout).toHaveBeenCalledWith('second-token');
    expect(mockSparkRun).toHaveBeenCalledTimes(3);
    expect(currentConfirmationRequest()).toBeUndefined();
  });

  it('keeps the refusal of the begin when wallet-api switched the confirmation off before the click', async () => {
    type Prepared = { confirm: () => Promise<unknown> };
    mockSparkRun.mockRejectedValueOnce(KEY_MISSING).mockResolvedValueOnce(undefined);
    loginSucceeds();
    createWalletClient().sparkSession(emailSession(), { families: { spark: true }, sparkNetwork: 'regtest' });
    const gate = (mockSparkCreated.mock.calls[0][0] as { confirmTransaction: (send: unknown) => Promise<Prepared> })
      .confirmTransaction;
    const prepared = await gate({ id: 's-1' });
    const result = prepared.confirm();
    await settle();
    answerConfirmationPassword({ password: 'correct horse battery' });
    await expect(result).rejects.toBe(KEY_MISSING);
  });

  it('passes on every other refusal of the begin of a Lightning send without a sign-in', async () => {
    const busy = Object.assign(new Error('ChallengeLockBusy'), { statusCode: 503, code: 'ChallengeLockBusy' });
    mockSparkRun.mockRejectedValueOnce(busy);
    createWalletClient().sparkSession(emailSession(), { families: { spark: true }, sparkNetwork: 'regtest' });
    const gate = (mockSparkCreated.mock.calls[0][0] as { confirmTransaction: (send: unknown) => Promise<unknown> })
      .confirmTransaction;
    await expect(gate({ id: 's-1' })).rejects.toBe(busy);
    expect(mockLogin).not.toHaveBeenCalled();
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

// The package keeps a payment prepared after a second confirmation that failed (BitcoinConfirmationError of
// DFXswiss/packages#451) and after 409 PaymentUnresolved or AccountSyncPending before the signature. The wallet client
// gives it up, as the package does after a failed first confirmation.
describe('a payment the package ends and keeps prepared', () => {
  type Pay = (...args: unknown[]) => Promise<unknown>;
  const METHODS = ['send', 'cancelPayment', 'speedUp'];
  const passkey: OpenPasskey = { token: 'passkey-token', credentialId: 'AQID', bitcoinNetwork: 'regtest' };
  const failure = (code: string, prepareId: unknown = 'prepare-1') =>
    Object.assign(new Error(code), { code, prepared: { prepare: { prepareId } }, signed: { hex: '00' } });
  const sendOf = () => createWalletClient().bitcoinSend(passkey, keys) as unknown as Record<string, Pay>;

  beforeEach(() => {
    mockPay.mockReset();
    mockSubmit.mockReset();
    mockCancel.mockReset().mockResolvedValue(undefined);
  });

  it.each(METHODS)('is given up on wallet-api and the failure handed on (%s)', async (method) => {
    const failed = failure('confirmation-failed');
    mockPay.mockRejectedValue(failed);
    await expect(sendOf()[method]('params', () => true, 'options')).rejects.toBe(failed);
    expect(mockPay).toHaveBeenCalledWith('params', expect.any(Function), 'options');
    expect(mockCancel.mock.calls).toEqual([['prepare-1']]);
  });

  // 409 PaymentUnresolved before the signature: the package keeps the reviewed payment prepared, and the refusal's own
  // prepareId names the other payment, which is still being sent.
  const unresolved = () =>
    Object.assign(new Error('PaymentUnresolved'), {
      statusCode: 409,
      code: 'PaymentUnresolved',
      prepareId: 'other-payment',
    });

  it.each(METHODS)('releases the reviewed payment, never the unresolved one that stopped it (%s)', async (method) => {
    const refused = unresolved();
    mockPay.mockImplementation(async (_what: unknown, confirm: (prepared: unknown) => Promise<boolean>) => {
      expect(await confirm({ prepare: { prepareId: 'prepare-1' } })).toBe(true);
      throw refused;
    });
    const confirm = jest.fn(async () => true);
    await expect(sendOf()[method]('params', confirm)).rejects.toBe(refused);
    expect(confirm).toHaveBeenCalledWith({ prepare: { prepareId: 'prepare-1' } });
    expect(mockCancel.mock.calls).toEqual([['prepare-1']]);
  });

  it('releases nothing when wallet-api refuses the prepare itself for an unresolved payment', async () => {
    const refused = unresolved();
    mockPay.mockRejectedValue(refused);
    await expect(sendOf().send('params', () => true)).rejects.toBe(refused);
    expect(mockCancel).not.toHaveBeenCalled();
  });

  // 409 AccountSyncPending of the check or the begin of the confirmation (DFXswiss/wallet-api#430): the package keeps the
  // reviewed payment prepared, nothing is signed, and the page ended it.
  it.each(METHODS)('releases the reviewed payment whose address is not synced yet (%s)', async (method) => {
    const pending = Object.assign(new Error('AccountSyncPending'), {
      statusCode: 409,
      code: 'AccountSyncPending',
      retryable: true,
    });
    mockPay.mockImplementationOnce(async (_what: unknown, confirm: (prepared: unknown) => Promise<boolean>) => {
      await confirm({ prepare: { prepareId: 'prepare-1' } });
      throw pending;
    });
    await expect(sendOf()[method]('params', () => true)).rejects.toBe(pending);
    expect(mockCancel.mock.calls).toEqual([['prepare-1']]);
    // The prepare itself refused for it: there is nothing to release.
    mockPay.mockRejectedValueOnce(pending);
    await expect(sendOf()[method]('params', () => true)).rejects.toBe(pending);
    expect(mockCancel).toHaveBeenCalledTimes(1);
  });

  it('keeps a signed payment whose submit was refused for it', async () => {
    const refused = Object.assign(failure('submit-refused'), {
      refusal: { statusCode: 409, code: 'AccountSyncPending', retryable: true },
    });
    mockPay.mockImplementation(async (_what: unknown, confirm: (prepared: unknown) => Promise<boolean>) => {
      await confirm({ prepare: { prepareId: 'prepare-1' } });
      throw refused;
    });
    await expect(sendOf().send('params', () => true)).rejects.toBe(refused);
    expect(mockCancel).not.toHaveBeenCalled();
  });

  it('hands on the same failure when it cannot be given up', async () => {
    const failed = failure('confirmation-failed');
    mockPay.mockRejectedValue(failed);
    mockCancel.mockRejectedValue(new Error('offline'));
    await expect(sendOf().send()).rejects.toBe(failed);
  });

  // wallet-api refused the confirmation, the package asked for a new one, and wallet-api refused that one as well: the
  // package keeps the signed payment and asks no third time.
  const SESSIONS: [string, OpenPasskey][] = [
    ['a passkey session', passkey],
    ['a password session', { ...passkey, token: 'password-token', password: wallet }],
    ['an e-mail session', emailSession()],
  ];
  const refusedWith = (code: string, outcome = 'submit-refused') =>
    Object.assign(failure(outcome), { refusal: { code, userMessage: 'Nothing was sent.', retryable: false } });
  const paymentsOf = (session: OpenPasskey) =>
    createWalletClient().bitcoinSend(session, keys) as unknown as Record<string, Pay>;

  describe.each(SESSIONS)('whose confirmation wallet-api refused, in %s', (_name, session) => {
    it.each(METHODS)('is given up once and the refusal handed on (%s)', async (method) => {
      const refused = refusedWith('TransactionConfirmationInvalid');
      mockPay.mockRejectedValue(refused);
      await expect(paymentsOf(session)[method]('params', () => true)).rejects.toBe(refused);
      expect(mockPay).toHaveBeenCalledTimes(1);
      expect(mockSubmit).not.toHaveBeenCalled();
      expect(mockCancel.mock.calls).toEqual([['prepare-1']]);
    });

    it('is given up after Try again of a kept payment, which asks for no new confirmation', async () => {
      const refused = refusedWith('TransactionConfirmationInvalid');
      mockSubmit.mockRejectedValue(refused);
      await expect(paymentsOf(session).submit('prepared', 'signed')).rejects.toBe(refused);
      expect(mockSubmit).toHaveBeenCalledTimes(1);
      expect(mockCancel.mock.calls).toEqual([['prepare-1']]);
    });

    it('hands on the refusal, which offers no retry, when the payment cannot be given up', async () => {
      const refused = refusedWith('TransactionConfirmationInvalid');
      mockCancel.mockRejectedValue(new Error('offline'));
      mockPay.mockRejectedValue(refused);
      mockSubmit.mockRejectedValue(refused);
      const send = paymentsOf(session);
      await expect(send.send('params', () => true)).rejects.toBe(refused);
      await expect(send.submit('prepared', 'signed')).rejects.toBe(refused);
      expect(paymentFailure(refused).retry).toBe(false);
      expect(mockCancel).toHaveBeenCalledTimes(2);
    });
  });

  it('stays prepared after the first refusal, while the package asks for the new confirmation', async () => {
    const refused = refusedWith('TransactionConfirmationInvalid');
    mockSubmit.mockRejectedValueOnce(refused).mockResolvedValueOnce({ txid: 't' });
    const send = sendOf();
    mockPay.mockImplementation(async () => {
      // As the package does: its submits go through the public submit of the instance.
      await expect(send.submit('prepared', 'signed', { confirmation: 'first' })).rejects.toBe(refused);
      expect(mockCancel).not.toHaveBeenCalled();
      return send.submit('prepared', 'signed', { confirmation: 'new' });
    });
    await expect(send.send('params', () => true)).resolves.toEqual({ txid: 't' });
    expect(mockCancel).not.toHaveBeenCalled();
    // The payment is over: from here on a refused submit is one of the app again.
    mockSubmit.mockRejectedValueOnce(refused);
    await expect(send.submit('prepared', 'signed')).rejects.toBe(refused);
    expect(mockCancel.mock.calls).toEqual([['prepare-1']]);
  });

  it.each([
    ['an unknown outcome', refusedWith('TransactionConfirmationInvalid', 'submit-unknown')],
    ['a refusal the package released the payment for', refusedWith('TransactionConfirmationRequired')],
    ['another final refusal', refusedWith('BroadcastRejected')],
  ])('gives nothing up for %s of a submit', async (_case, error) => {
    mockPay.mockRejectedValue(error);
    mockSubmit.mockRejectedValue(error);
    await expect(sendOf().send()).rejects.toBe(error);
    await expect(sendOf().submit('prepared', 'signed')).rejects.toBe(error);
    expect(mockCancel).not.toHaveBeenCalled();
  });

  it.each([
    ['an unknown outcome', failure('submit-unknown')],
    ['a refused submit', failure('submit-refused')],
    ['a declined review', failure('send-cancelled')],
    ['a failure that names no payment', failure('confirmation-failed', null)],
    ['no error at all', undefined],
  ])('gives nothing up for %s', async (_case, error) => {
    mockPay.mockRejectedValue(error);
    await expect(sendOf().send()).rejects.toBe(error);
    expect(mockCancel).not.toHaveBeenCalled();
  });

  it('answers a sent payment as before', async () => {
    mockPay.mockResolvedValue({ txid: 't' });
    await expect(sendOf().send()).resolves.toEqual({ txid: 't' });
    expect(mockCancel).not.toHaveBeenCalled();
  });
});

// The confirmation of a Waystone payment (passkey-waystone.tsx, DFXswiss/wallet-api#224): the same gate as every
// Bitcoin payment, for the confirmation target BitcoinRegtest with the prepareId and txid the package computed.
describe('the confirmation of a Waystone payment', () => {
  const WAYSTONE_PAYMENT = {
    blockchain: 'BitcoinRegtest',
    version: 'waystone-triple/v2',
    prepareId: 'waystone-prepare-1',
    txid: 'b'.repeat(64),
    from: 'bcrt1zown',
    destination: 'bcrt1zdest',
    amountSats: 2000,
    feeSats: 1000,
    changeSats: 7000,
  };
  const TARGET = { blockchain: 'BitcoinRegtest', prepareId: 'waystone-prepare-1', txid: 'b'.repeat(64) };
  const passkey: OpenPasskey = { token: 'passkey-token', credentialId: 'AQID', bitcoinNetwork: 'regtest' };

  beforeEach(async () => {
    jest.clearAllMocks();
    mockRun.mockReset();
    mockPasskeyConfirm.mockReset();
    Object.assign(FeatureFlags, flags, { passwordWallet: true });
    cancelConfirmationPassword();
    resetWalletFeatures();
    forgetTransactionConfirmationState('email-token');
    forgetTransactionConfirmationState('passkey-token');
    mockConfig.mockResolvedValue(ON);
    await loadWalletFeatures();
  });

  afterAll(() => {
    Object.assign(FeatureFlags, flags);
    forgetTransactionConfirmationState('email-token');
    forgetTransactionConfirmationState('passkey-token');
  });

  it("confirms with the session's passkey for BitcoinRegtest, this prepareId and this txid only", async () => {
    mockPasskeyConfirm.mockResolvedValue({ challengeId: 'w-1', response: {} });
    await expect(createWalletClient().waystoneConfirmation(passkey)(WAYSTONE_PAYMENT)).resolves.toEqual({
      challengeId: 'w-1',
      response: {},
    });
    expect(mockPasskeyConfirm).toHaveBeenCalledWith('passkey-token', TARGET, expect.any(Uint8Array));
    expect(mockConfirmer).not.toHaveBeenCalled();
  });

  it('confirms an e-mail session with its password, never with a passkey', async () => {
    mockRun.mockImplementation(runAsking(() => CONFIRMATION));
    const result = createWalletClient().waystoneConfirmation(emailSession())(WAYSTONE_PAYMENT);
    await settle();
    answerConfirmationPassword({ password: 'correct horse battery' });
    await expect(result).resolves.toBe(CONFIRMATION);
    expect(mockRun).toHaveBeenCalledWith(expect.anything(), TARGET);
    expect(mockPasskeyConfirm).not.toHaveBeenCalled();
  });

  it("answers no confirmation while wallet-api's payment confirmation is off", async () => {
    mockConfig.mockResolvedValue({ features: { transactionPasskeyConfirmation: false } });
    await expect(createWalletClient().waystoneConfirmation(passkey)(WAYSTONE_PAYMENT)).resolves.toBeUndefined();
    expect(mockPasskeyConfirm).not.toHaveBeenCalled();
  });

  it('refuses when the ceremony fails, so the package signs nothing', async () => {
    mockPasskeyConfirm.mockRejectedValue(Object.assign(new Error('boom'), { code: 'confirmation-mismatch' }));
    await expect(createWalletClient().waystoneConfirmation(passkey)(WAYSTONE_PAYMENT)).rejects.toThrow(
      PASSKEY_ERROR_CONFIRMATION_FAILED,
    );
  });

  it('reads the switch again after wallet-api did not take a Waystone confirmation', async () => {
    rememberWalletConfig('passkey-token', { features: { transactionPasskeyConfirmation: false } } as never);
    mockConfig.mockClear();
    const client = createWalletClient();
    await expect(client.waystoneConfirmation(passkey)(WAYSTONE_PAYMENT)).resolves.toBeUndefined();
    expect(mockConfig).not.toHaveBeenCalled();

    client.waystoneConfirmationRejected(passkey);
    mockPasskeyConfirm.mockResolvedValue({ challengeId: 'w-2', response: {} });
    await expect(client.waystoneConfirmation(passkey)(WAYSTONE_PAYMENT)).resolves.toEqual({
      challengeId: 'w-2',
      response: {},
    });
    expect(mockConfig).toHaveBeenCalledTimes(1);
    expect(mockPasskeyConfirm).toHaveBeenCalledWith('passkey-token', TARGET, expect.any(Uint8Array));
  });

  it('refuses a session without its passkey while the confirmation is on', async () => {
    const withoutPasskey: OpenPasskey = { token: 'passkey-token', bitcoinNetwork: 'regtest' };
    await expect(createWalletClient().waystoneConfirmation(withoutPasskey)(WAYSTONE_PAYMENT)).rejects.toThrow();
    expect(mockPasskeyConfirm).not.toHaveBeenCalled();
  });
});
