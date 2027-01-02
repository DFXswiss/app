// The send of a device account (one BitBox02) as wallet-client.ts builds it: the public keys and the device in place of
// a key ring, the same payment gate and the same check before the signature as every other send, and an end at once when
// the wallet is locked or the internet is gone, whatever the device still shows. The package is mocked: `BitcoinSend`
// keeps its options.
const mockEnd = jest.fn();
const mockSubmit = jest.fn();
const mockPay = jest.fn();
const mockCancel = jest.fn();
const mockKeep = jest.fn();
const mockConfig = jest.fn();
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
  BitcoinSend: function BitcoinSend(options: unknown) {
    return {
      options,
      end: mockEnd,
      cancel: mockCancel,
      send: (...args: unknown[]) => mockPay(...args),
      submit: (...args: unknown[]) => mockSubmit(...args),
    };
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
    return { config: () => mockConfig() };
  },
  isConfirmationKeyMissing: () => false,
}));

jest.mock('../components/home/wallet/passkey-host', () => ({
  PASSKEY_SEED_MISMATCH: 'seed mismatch',
  walletEnvForHost: () => 'stg',
}));

import { forgetTransactionConfirmationState } from '../components/home/wallet/passkey-transaction-gate';
import { setOpenPasskey, updateOpenPasskey, type OpenPasskey } from '../components/home/wallet/passkey-session';
import {
  createWalletClient,
  type BitcoinAccountKeys,
  type BitcoinPsbtSigner,
  type DeviceSend,
} from '../components/home/wallet/wallet-client';

const ACCOUNT = { bitcoinNetwork: 'regtest' } as unknown as BitcoinAccountKeys;
const SIGNER = { signPsbt: jest.fn() } as unknown as BitcoinPsbtSigner;
const PAYMENT = { blockchain: 'BitcoinRegtest', prepareId: 'prep-1', txid: 'a'.repeat(64) };

const PREPARED = { prepare: { prepareId: 'prep-1' } } as never;
const SIGNED = { hex: '00', txid: 'a'.repeat(64) } as never;

interface Options {
  token: string;
  account: unknown;
  signer: unknown;
  keys?: unknown;
  beforeSign: () => boolean;
  confirmTransaction: (payment: unknown) => Promise<unknown>;
}

function session(token = 'token'): OpenPasskey {
  return { token, credentialId: 'AQID', bitcoinNetwork: 'regtest' };
}

function build(open: OpenPasskey): DeviceSend & { options: Options } {
  const send = createWalletClient().deviceSend(open, { account: ACCOUNT, signer: SIGNER }, mockKeep);
  return Object.assign(send, { options: (send.sender as unknown as { options: Options }).options });
}

function online(value: boolean): void {
  Object.defineProperty(navigator, 'onLine', { configurable: true, value });
}

beforeEach(() => {
  jest.clearAllMocks();
  forgetTransactionConfirmationState('token');
  mockConfig.mockResolvedValue({ features: {} });
  mockKeep.mockResolvedValue(undefined);
  mockCancel.mockResolvedValue(undefined);
});

afterEach(() => {
  setOpenPasskey(undefined);
  online(true);
});

describe('the send of a device account', () => {
  it('signs with the device and its public keys, never with a key ring', () => {
    const open = session();
    setOpenPasskey(open);
    const { options, release } = build(open);
    expect(options).toMatchObject({ token: 'token', account: ACCOUNT, signer: SIGNER });
    expect(options.keys).toBeUndefined();
    release();
  });

  it('carries the payment gate of the session', async () => {
    const open = session();
    setOpenPasskey(open);
    mockConfig.mockResolvedValue({ features: { transactionPasskeyConfirmation: true } });
    mockPasskeyConfirm.mockResolvedValue({ challengeId: 'c' });
    const { options, release } = build(open);
    await expect(options.confirmTransaction(PAYMENT)).resolves.toEqual({ challengeId: 'c' });
    release();
  });

  // Signed while this tab took the confirmation for off: the next payment reads the config again.
  it('forgets the state of the confirmation when wallet-api refuses a submit for the missing one', async () => {
    const open = session();
    setOpenPasskey(open);
    const { options, sender, release } = build(open);
    await expect(options.confirmTransaction(PAYMENT)).resolves.toBeUndefined();
    await options.confirmTransaction(PAYMENT);
    expect(mockConfig).toHaveBeenCalledTimes(1);

    const refused = Object.assign(new Error('refused'), { refusal: { code: 'TransactionConfirmationRequired' } });
    mockSubmit.mockRejectedValueOnce(refused);
    await expect(sender.submit(PREPARED, SIGNED)).rejects.toBe(refused);
    await options.confirmTransaction(PAYMENT);
    expect(mockConfig).toHaveBeenCalledTimes(2);
    release();
  });

  it('lets the device sign only while the same session is open and the browser is online', () => {
    const open = session();
    setOpenPasskey(open);
    const { options, release } = build(open);
    release();
    expect(options.beforeSign()).toBe(true);
    updateOpenPasskey(open, { receiveIndex: 3 });
    expect(options.beforeSign()).toBe(true);
    online(false);
    expect(options.beforeSign()).toBe(false);
    online(true);
    setOpenPasskey(session('other'));
    expect(options.beforeSign()).toBe(false);
    setOpenPasskey(undefined);
    expect(options.beforeSign()).toBe(false);
  });

  it.each([
    ['the wallet is locked', () => setOpenPasskey(undefined)],
    ['another session opens', () => setOpenPasskey(session('other'))],
    ['the internet is gone', () => window.dispatchEvent(new Event('offline'))],
  ])('ends at once when %s', (_name, happen) => {
    const open = session();
    setOpenPasskey(open);
    const send = build(open);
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
    const { ended, release } = build(session());
    expect(ended.aborted).toBe(true);
    expect(mockEnd).toHaveBeenCalledTimes(1);
    release();
  });

  it('ends when the page asks for it', () => {
    const open = session();
    setOpenPasskey(open);
    const send = build(open);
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
    const send = build(open);
    send.release();
    setOpenPasskey(undefined);
    send.end();
    expect(send.closed).toBe(true);
  });

  it('follows neither the session nor the connection once it is released', () => {
    const open = session();
    setOpenPasskey(open);
    const { ended, release } = build(open);
    release();
    window.dispatchEvent(new Event('offline'));
    setOpenPasskey(undefined);
    expect(ended.aborted).toBe(false);
    expect(mockEnd).not.toHaveBeenCalled();
  });

  // The view offers the confirmation again with the same signed payment and releases it itself when it is given up.
  it('keeps a signed payment prepared whose second confirmation failed', async () => {
    const open = session();
    setOpenPasskey(open);
    const { sender, release } = build(open);
    const failed = Object.assign(new Error('confirmation-failed'), {
      code: 'confirmation-failed',
      prepared: PREPARED,
      signed: SIGNED,
    });
    mockPay.mockRejectedValueOnce(failed);
    await expect(sender.send({} as never, async () => true)).rejects.toBe(failed);
    expect(mockCancel).not.toHaveBeenCalled();
    release();
  });

  // Refused before the signature: nothing is signed and the view ended it, as for every other send.
  it.each(['PaymentUnresolved', 'AccountSyncPending'])(
    'releases the reviewed payment that wallet-api refused before the signature (%s)',
    async (code) => {
      const open = session();
      setOpenPasskey(open);
      const { sender, release } = build(open);
      const refused = Object.assign(new Error(code), { statusCode: 409, code, prepareId: 'other-payment' });
      mockPay.mockImplementationOnce(async (_what: unknown, confirm: (prepared: unknown) => Promise<boolean>) => {
        await confirm(PREPARED);
        throw refused;
      });
      await expect(sender.send({} as never, async () => true)).rejects.toBe(refused);
      expect(mockCancel.mock.calls).toEqual([['prep-1']]);
      release();
    },
  );

  // Money: once the submit has started nobody may know its answer, so the payment is kept before it starts.
  it('keeps the signed payment before its submit, with its confirmation', async () => {
    const open = session();
    setOpenPasskey(open);
    const { sender, release } = build(open);
    let kept!: () => void;
    mockKeep.mockReturnValueOnce(new Promise<void>((resolve) => (kept = resolve)));
    mockSubmit.mockResolvedValueOnce({ txid: 'sent' });
    const confirmation = { challengeId: 'c' } as never;
    const sent = sender.submit(PREPARED, SIGNED, { confirmation });
    await Promise.resolve();
    expect(mockKeep).toHaveBeenCalledWith(PREPARED, SIGNED, confirmation, false);
    expect(mockSubmit).not.toHaveBeenCalled();
    kept();
    await expect(sent).resolves.toEqual({ txid: 'sent' });
    release();
  });

  it.each<[string, () => void, string]>([
    ['it cannot be kept', () => mockKeep.mockRejectedValueOnce(new Error('no space')), 'no space'],
    ['the wallet is locked while it is kept', () => setOpenPasskey(undefined), 'The send has ended'],
  ])('submits nothing and releases the payment when %s', async (_name, happen, message) => {
    const open = session();
    setOpenPasskey(open);
    const { sender, release } = build(open);
    happen();
    mockCancel.mockRejectedValueOnce(new Error('offline'));
    await expect(sender.submit(PREPARED, SIGNED)).rejects.toThrow(message);
    expect(mockSubmit).not.toHaveBeenCalled();
    expect(mockCancel).toHaveBeenCalledWith('prep-1');
    release();
  });

  it('submits a payment whose outcome is not known again once the device said that it keeps it, also after an end', async () => {
    const open = session();
    setOpenPasskey(open);
    const { sender, end, release } = build(open);
    end();
    let kept!: () => void;
    mockKeep.mockReturnValueOnce(new Promise<void>((resolve) => (kept = resolve)));
    mockSubmit.mockResolvedValueOnce({ txid: 'sent' });
    const sent = sender.submit(PREPARED, SIGNED, { outcomeUnknown: true });
    await Promise.resolve();
    expect(mockKeep).toHaveBeenCalledWith(PREPARED, SIGNED, undefined, true);
    expect(mockSubmit).not.toHaveBeenCalled();
    kept();
    await expect(sent).resolves.toEqual({ txid: 'sent' });
    release();
  });

  it('neither submits nor releases a payment whose outcome is not known when the device keeps it no more', async () => {
    const open = session();
    setOpenPasskey(open);
    const { sender, release } = build(open);
    mockKeep.mockRejectedValueOnce(new Error('gone'));
    await expect(sender.submit(PREPARED, SIGNED, { outcomeUnknown: true })).rejects.toThrow('gone');
    expect(mockSubmit).not.toHaveBeenCalled();
    expect(mockCancel).not.toHaveBeenCalled();
    release();
  });
});
