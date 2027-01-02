// The send of a 2-of-3 wallet of own keys and wallet-api's routes of a key set as wallet-client.ts builds them: the same
// payment gate and the same check before each signature as every other send, and an end at once when the wallet is locked
// or the internet is gone, whatever a device still shows. The package is mocked: `MultisigSend` keeps its options.
const mockEnd = jest.fn();
const mockSubmit = jest.fn();
const mockConfig = jest.fn();
const mockUltra = jest.fn();
const mockPasskeyConfirm = jest.fn();
const mockPasswordConfirm = jest.fn();
const mockCancel = jest.fn();
const mockPayment = { blockchain: 'BitcoinRegtest', prepareId: 'prep-1', txid: 'a'.repeat(64) };
const mockPrepared = { prepare: { preparedId: 'prep-1' } };
const mockSigned = { psbt: 'signed' };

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
  // The confirmations of the package's send: once before the first key signs, and once more where wallet-api refuses the
  // confirmation of the signed payment. Prepare and signatures have their tests in the package.
  MultisigSend: function MultisigSend(options: { confirmTransaction: (payment: unknown) => Promise<unknown> }) {
    const sender = {
      options,
      end: mockEnd,
      cancel: async (...args: unknown[]): Promise<unknown> => mockCancel(...args),
      submit: (...args: unknown[]): Promise<unknown> => mockSubmit(...args),
      send: async (): Promise<unknown> => {
        const confirmation = await options.confirmTransaction(mockPayment);
        try {
          return await sender.submit(mockPrepared, mockSigned, { confirmation });
        } catch (error) {
          const { refusal } = error as { refusal?: { code: string } };
          if (refusal?.code !== 'TransactionConfirmationInvalid') throw error;
          return sender.confirmAndSubmit();
        }
      },
      confirmAndSubmit: async (): Promise<unknown> => {
        const confirmation = await options.confirmTransaction(mockPayment).catch((cause: unknown) => {
          const failed = { code: 'confirmation-failed', prepared: mockPrepared, signed: mockSigned, cause };
          throw Object.assign(new Error('confirmation-failed'), failed);
        });
        return sender.submit(mockPrepared, mockSigned, { confirmation });
      },
    };
    return sender;
  },
  PasswordWallet: function PasswordWallet() {
    return {};
  },
  EmailPasswordWallet: function EmailPasswordWallet() {
    return {};
  },
  emailPasswordConfirmer: (input: unknown) => (payment: unknown) => mockPasswordConfirm(input, payment),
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

import {
  answerConfirmationPassword,
  cancelConfirmationPassword,
  currentConfirmationRequest,
  subscribeConfirmationRequest,
} from '../components/home/wallet/passkey-confirm-request';
import { passkeyErrorMessage } from '../components/home/wallet/passkey-error-text';
import { sendFromKeySet } from '../components/home/wallet/passkey-hardware-multisig-payment';
import { forgetTransactionConfirmationState } from '../components/home/wallet/passkey-transaction-gate';
import { setOpenPasskey, updateOpenPasskey, type OpenPasskey } from '../components/home/wallet/passkey-session';
import { createWalletClient, type MultisigPayment } from '../components/home/wallet/wallet-client';

const PAYMENT = mockPayment;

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
    expect(send.open).toBe(true);
    expect(send.ended.aborted).toBe(false);
    expect(send.closed).toBe(false);
    expect(mockEnd).not.toHaveBeenCalled();
    happen();
    expect(send.ended.aborted).toBe(true);
    expect(send.closed).toBe(true);
    expect(mockEnd).toHaveBeenCalledTimes(1);
    send.release();
  });

  // `ended` stops what runs at that moment; a retry after it asks whether it may begin.
  it('is open as long as its session is, with its keys and the internet, also after it ended', () => {
    const keys = { wiped: false };
    const open = { ...session(), keys } as unknown as OpenPasskey;
    setOpenPasskey(open);
    const send = buildMultisig(open);
    send.end();
    expect(send.open).toBe(true);
    online(false);
    expect(send.open).toBe(false);
    online(true);
    keys.wiped = true;
    expect(send.open).toBe(false);
    keys.wiped = false;
    setOpenPasskey(session('other'));
    expect(send.open).toBe(false);
    setOpenPasskey(undefined);
    expect(send.open).toBe(false);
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

// CONTRIBUTING.md, password wallets, item 6: a passkey wallet, a wallet with a password beside its passkey and an e-mail
// wallet send alike. The first two confirm with their passkey, the last one with its password at the wallet's own prompt.
describe('a payment of a 2-of-3 wallet and its second confirmation', () => {
  const keys = { wiped: false } as never;
  const password = { id: 'password-wallet' } as never;
  const SENT = { txid: PAYMENT.txid };
  // What the visitor does at each password prompt: a password, or Cancel.
  let prompts: (string | undefined)[];
  let unsubscribe: () => void;

  interface Kind {
    open: OpenPasskey;
    asked: jest.Mock;
    other: jest.Mock;
    confirms: (challengeId: string) => void;
    refuses: () => void;
    declines: () => void;
    // How the page speaks of its confirmation.
    words: (text: string) => void;
  }

  const byPasskey = (open: OpenPasskey): Kind => ({
    open,
    asked: mockPasskeyConfirm,
    other: mockPasswordConfirm,
    confirms: (challengeId) => mockPasskeyConfirm.mockResolvedValueOnce({ challengeId }),
    refuses: () => mockPasskeyConfirm.mockRejectedValueOnce(coded('confirmation-mismatch')),
    declines: () => mockPasskeyConfirm.mockRejectedValueOnce(coded('ceremony-cancelled')),
    words: (text) => expect(text).toContain('passkey'),
  });
  const asking =
    (answer: () => unknown) =>
    async ({ askPassword }: { askPassword: () => Promise<string> }) => {
      expect(await askPassword()).toBe('correct horse battery');
      return answer();
    };
  const byPassword = (open: OpenPasskey): Kind => {
    const answers = (given: string | undefined, answer: () => unknown) => {
      prompts.push(given);
      mockPasswordConfirm.mockImplementationOnce(asking(answer));
    };
    return {
      open,
      asked: mockPasswordConfirm,
      other: mockPasskeyConfirm,
      confirms: (challengeId) => answers('correct horse battery', () => ({ challengeId })),
      refuses: () => answers('correct horse battery', () => Promise.reject(coded('confirmation-mismatch'))),
      declines: () => answers(undefined, () => undefined),
      words: (text) => expect(text).not.toMatch(/passkey/i),
    };
  };
  const coded = (code: string) => Object.assign(new Error(code), { code });
  const invalid = () =>
    Object.assign(coded('submit-refused'), { refusal: { code: 'TransactionConfirmationInvalid', retryable: false } });

  function pay({ open }: Kind, again: jest.Mock) {
    setOpenPasskey(open);
    const send = createWalletClient().multisigSend(open);
    const input = { destination: 'bcrt1qto', amount: '1000', feeRate: 'normal' } as const;
    const wallet = { id: 'set-1' } as never;
    return sendFromKeySet(send, wallet, input, async () => true, jest.fn(), again).finally(send.release);
  }

  const confirmedWith = () => mockSubmit.mock.calls.map(([, , options]) => options.confirmation.challengeId);

  beforeEach(() => {
    [mockSubmit, mockPasskeyConfirm, mockPasswordConfirm, mockCancel].forEach((mock) => mock.mockReset());
    mockConfig.mockResolvedValue({ features: { transactionPasskeyConfirmation: true } });
    prompts = [];
    unsubscribe = subscribeConfirmationRequest(() => {
      if (!currentConfirmationRequest()) return;
      const given = prompts.shift();
      void Promise.resolve().then(() =>
        given === undefined ? cancelConfirmationPassword() : answerConfirmationPassword({ password: given }),
      );
    });
  });
  afterEach(() => unsubscribe());

  describe.each<[string, () => Kind]>([
    ['a passkey wallet', () => byPasskey({ ...session(), keys })],
    ['a passkey wallet with a password', () => byPasskey({ ...session(), keys, password })],
    [
      'an e-mail wallet',
      () =>
        byPassword({ token: 'token', bitcoinNetwork: 'regtest', keys, password, email: { address: 'a@example.com' } }),
    ],
  ])('of %s', (_name, build) => {
    let kind: Kind;
    const again = jest.fn();
    beforeEach(() => {
      kind = build();
      again.mockReset();
    });
    afterEach(() => expect(kind.other).not.toHaveBeenCalled());

    it('is sent with its first confirmation when that is accepted', async () => {
      kind.confirms('c1');
      mockSubmit.mockResolvedValueOnce(SENT);
      await expect(pay(kind, again)).resolves.toEqual(SENT);
      expect(mockSubmit).toHaveBeenCalledWith(mockPrepared, mockSigned, { confirmation: { challengeId: 'c1' } });
      expect(kind.asked).toHaveBeenCalledTimes(1);
      expect(again).not.toHaveBeenCalled();
    });

    it.each(['refuses', 'declines'] as const)('is not sent when the first confirmation %s', async (fails) => {
      kind[fails]();
      const failure = await pay(kind, again).catch((error: unknown) => error);
      kind.words(passkeyErrorMessage(failure));
      expect(mockSubmit).not.toHaveBeenCalled();
      expect(again).not.toHaveBeenCalled();
    });

    it('is confirmed once more when the first confirmation has expired', async () => {
      kind.confirms('c1');
      kind.confirms('c2');
      mockSubmit.mockRejectedValueOnce(invalid()).mockResolvedValueOnce(SENT);
      await expect(pay(kind, again)).resolves.toEqual(SENT);
      expect(confirmedWith()).toEqual(['c1', 'c2']);
      expect(again).not.toHaveBeenCalled();
    });

    it.each(['refuses', 'declines'] as const)(
      'keeps its signatures when the second confirmation %s, and is sent with "Confirm again"',
      async (fails) => {
        kind.confirms('c1');
        kind[fails]();
        kind.confirms('c3');
        mockSubmit.mockRejectedValueOnce(invalid()).mockResolvedValueOnce(SENT);
        again.mockResolvedValueOnce(true);
        await expect(pay(kind, again)).resolves.toEqual(SENT);
        expect(again).toHaveBeenCalledTimes(1);
        kind.words(passkeyErrorMessage(again.mock.calls[0][0]));
        expect(confirmedWith()).toEqual(['c1', 'c3']);
        expect(mockCancel).not.toHaveBeenCalled();
      },
    );

    it.each(['refuses', 'declines'] as const)(
      'is released when the second confirmation %s and the visitor cancels',
      async (fails) => {
        kind.confirms('c1');
        kind[fails]();
        mockSubmit.mockRejectedValueOnce(invalid());
        again.mockResolvedValueOnce(false);
        await expect(pay(kind, again)).rejects.toMatchObject({ code: 'send-cancelled' });
        expect(mockCancel).toHaveBeenCalledWith('prep-1');
        expect(confirmedWith()).toEqual(['c1']);
      },
    );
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
