// The send of a 2-of-3 wallet of own keys and wallet-api's routes of a key set as wallet-client.ts builds them: the same
// payment gate and the same check before each signature as every other send, and an end at once when the wallet is locked
// or the internet is gone, whatever a device still shows. The package is mocked: `MultisigSend` keeps its options.
const mockEnd = jest.fn();
const mockSubmit = jest.fn();
const mockConfig = jest.fn();
const mockUltra = jest.fn();
const mockPasskeyConfirm = jest.fn();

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
  MultisigSend: function MultisigSend(options: unknown) {
    return { options, end: mockEnd, submit: (...args: unknown[]) => mockSubmit(...args) };
  },
  PasswordWallet: function PasswordWallet() {
    return {};
  },
  EmailPasswordWallet: function EmailPasswordWallet() {
    return {};
  },
  emailPasswordConfirmer: () => () => Promise.resolve(undefined),
  emailSparkSendConfirmer: () => () => Promise.resolve(undefined),
  SparkDeviceSession: function SparkDeviceSession() {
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
    const ultra =
      (name: string) =>
      (...args: unknown[]) =>
        mockUltra(name, ...args);
    return {
      config: () => mockConfig(),
      ultraAccount: ultra('account'),
      ultraDescriptorChallenge: ultra('challenge'),
      ultraRegisterDescriptor: ultra('register'),
      ultraDeleteDescriptor: ultra('remove'),
      bitcoinCancelPrepare: ultra('discard'),
    };
  },
  isConfirmationKeyMissing: () => false,
}));

jest.mock('../components/home/wallet/passkey-host', () => ({
  PASSKEY_SEED_MISMATCH: 'seed mismatch',
  walletEnvForHost: () => 'stg',
}));

import { forgetTransactionConfirmationState } from '../components/home/wallet/passkey-transaction-gate';
import { setOpenPasskey, updateOpenPasskey, type OpenPasskey } from '../components/home/wallet/passkey-session';
import { createWalletClient, type MultisigPayment } from '../components/home/wallet/wallet-client';

const PAYMENT = { blockchain: 'BitcoinRegtest', prepareId: 'prep-1', txid: 'a'.repeat(64) };

interface Options {
  token: string;
  account: unknown;
  keys?: unknown;
  beforeSign: () => boolean;
  confirmTransaction: (payment: unknown) => Promise<unknown>;
}

function session(token = 'token'): OpenPasskey {
  return { token, credentialId: 'AQID', bitcoinNetwork: 'regtest' };
}

function online(value: boolean): void {
  Object.defineProperty(navigator, 'onLine', { configurable: true, value });
}

beforeEach(() => {
  jest.clearAllMocks();
  forgetTransactionConfirmationState('token');
  mockConfig.mockResolvedValue({ features: {} });
});

afterEach(() => {
  setOpenPasskey(undefined);
  online(true);
});

describe('the send of a 2-of-3 wallet of own keys', () => {
  function buildMultisig(open: OpenPasskey): MultisigPayment & { options: Options } {
    const send = createWalletClient().multisigSend(open);
    return Object.assign(send, { options: (send.sender as unknown as { options: Options }).options });
  }

  it('has the payment gate of the session and no key of its own', async () => {
    const open = session();
    setOpenPasskey(open);
    mockConfig.mockResolvedValue({ features: { transactionPasskeyConfirmation: true } });
    mockPasskeyConfirm.mockResolvedValue({ challengeId: 'c' });
    const { options, release } = buildMultisig(open);
    expect(options).toMatchObject({ token: 'token', bitcoinNetwork: 'regtest' });
    expect(options.keys).toBeUndefined();
    expect(options.account).toBeUndefined();
    await expect(options.confirmTransaction(PAYMENT)).resolves.toEqual({ challengeId: 'c' });
    release();
  });

  it('forgets the state of the confirmation when wallet-api refuses a submit for the missing one', async () => {
    const open = session();
    setOpenPasskey(open);
    const { options, sender, release } = buildMultisig(open);
    await options.confirmTransaction(PAYMENT);
    const refused = Object.assign(new Error('refused'), { refusal: { code: 'TransactionConfirmationRequired' } });
    mockSubmit.mockRejectedValueOnce(refused);
    await expect(sender.submit({} as never, {} as never)).rejects.toBe(refused);
    await options.confirmTransaction(PAYMENT);
    expect(mockConfig).toHaveBeenCalledTimes(2);
    release();
  });

  it('lets no key sign for another session, without internet or with a wiped key ring', () => {
    const keys = { wiped: false };
    const open = { ...session(), keys } as unknown as OpenPasskey;
    setOpenPasskey(open);
    const { options, release } = buildMultisig(open);
    expect(options.beforeSign()).toBe(true);
    online(false);
    expect(options.beforeSign()).toBe(false);
    online(true);
    keys.wiped = true;
    expect(options.beforeSign()).toBe(false);
    keys.wiped = false;
    setOpenPasskey(session('other'));
    expect(options.beforeSign()).toBe(false);
    release();
  });

  it('reads a refused password of an e-mail session as one of the password', async () => {
    const open = { ...session(), email: 'visitor@example.com' } as OpenPasskey;
    setOpenPasskey(open);
    const { sender, release } = buildMultisig(open);
    const refused = Object.assign(new Error('refused'), { code: 'TransactionConfirmationInvalid' });
    mockSubmit.mockRejectedValueOnce(refused);
    await expect(sender.submit({} as never, {} as never)).rejects.toBe(refused);
    // The mark of markPasswordConfirmation: no sentence of it names a passkey.
    expect(refused).toMatchObject({ passwordConfirmation: true });
    mockSubmit.mockResolvedValueOnce({ txid: 'a' });
    await expect(sender.submit({} as never, {} as never)).resolves.toEqual({ txid: 'a' });
    release();
  });

  it.each([
    ['the wallet is locked', () => setOpenPasskey(undefined)],
    ['another session opens', () => setOpenPasskey(session('other'))],
    ['the internet is gone', () => window.dispatchEvent(new Event('offline'))],
  ])('ends at once when %s', (_name, happen) => {
    const open = session();
    setOpenPasskey(open);
    const send = buildMultisig(open);
    updateOpenPasskey(open, { receiveIndex: 1 });
    expect(send.ended.aborted).toBe(false);
    expect(send.closed).toBe(false);
    expect(mockEnd).not.toHaveBeenCalled();
    happen();
    expect(send.ended.aborted).toBe(true);
    expect(send.closed).toBe(true);
    expect(mockEnd).toHaveBeenCalledTimes(1);
    send.release();
  });

  it('is over before it starts when the session it is for is no longer open', () => {
    const { ended, release } = buildMultisig(session());
    expect(ended.aborted).toBe(true);
    expect(mockEnd).toHaveBeenCalledTimes(1);
    release();
  });

  it('ends when the page asks for it', () => {
    const open = session();
    setOpenPasskey(open);
    const send = buildMultisig(open);
    send.end();
    expect(send.ended.aborted).toBe(true);
    expect(mockEnd).toHaveBeenCalledTimes(1);
    // The page gave it up: a lock that comes later is not what ended it.
    setOpenPasskey(undefined);
    expect(send.closed).toBe(false);
    send.release();
  });

  it('counts as ended by the lock when the page ends it because its view went with the session', () => {
    const open = session();
    setOpenPasskey(open);
    const send = buildMultisig(open);
    send.release();
    setOpenPasskey(undefined);
    send.end();
    expect(send.closed).toBe(true);
  });

  it('follows neither the session nor the connection once it is released', () => {
    const open = session();
    setOpenPasskey(open);
    const { ended, release } = buildMultisig(open);
    release();
    window.dispatchEvent(new Event('offline'));
    setOpenPasskey(undefined);
    expect(ended.aborted).toBe(false);
    expect(mockEnd).not.toHaveBeenCalled();
  });
});

describe('the routes of the own-key wallets', () => {
  it('names the blockchain and the session, and a proof only where there is one', () => {
    const client = createWalletClient();
    const open = session();
    void client.ultraAccount(open);
    void client.ultraChallenge(open, 'wsh');
    void client.ultraRegister(open, 'wsh');
    const proof = { challengeId: 'c', proofs: [{ fingerprint: 'f23a9c01', signature: 's' }] };
    void client.ultraRegister(open, 'wsh', proof);
    void client.ultraRemove(open, 'set-1');
    void client.ultraDiscard(open, 'prep-1');
    const chain = 'BitcoinRegtest';
    expect(mockUltra.mock.calls).toEqual([
      ['account', chain, undefined, 'token'],
      ['challenge', chain, { descriptor: 'wsh' }, 'token'],
      ['register', chain, { descriptor: 'wsh' }, 'token'],
      ['register', chain, { descriptor: 'wsh', ...proof }, 'token'],
      ['remove', chain, { id: 'set-1' }, 'token'],
      ['discard', chain, 'prep-1', 'token'],
    ]);
  });
});
