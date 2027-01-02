const mockSender = {
  send: jest.fn(),
  cancelPayment: jest.fn(),
  fees: jest.fn(),
  submit: jest.fn(),
  outcome: jest.fn(),
  receiveAccount: jest.fn(),
};
const mockParams = jest.fn();
const mockOpenCryptoPaySend = jest.fn();
const mockOpenCryptoPayRecovery = jest.fn();
const mockRoutes = { create: jest.fn(), read: jest.fn(), renew: jest.fn(), select: jest.fn() };
const mockOpenCryptoPay = jest.fn();
const mockRelease = jest.fn();
const mockHold = jest.fn();

jest.mock('../components/home/wallet/wallet-client', () => ({
  createWalletClient: () => ({
    openCryptoPay: (session: unknown) => {
      mockOpenCryptoPay(session);
      return mockRoutes;
    },
    openCryptoPaySend: (...args: unknown[]) => {
      mockOpenCryptoPaySend(...args);
      return { sender: mockSender, params: mockParams };
    },
    bitcoinSend: () => mockSender,
    openCryptoPayRecovery: (...args: unknown[]) => {
      mockOpenCryptoPayRecovery(...args);
      return mockSender;
    },
  }),
}));
jest.mock('../components/home/wallet/passkey-guard', () => ({
  holdWalletLock: () => {
    mockHold();
    return mockRelease;
  },
}));
jest.mock('@dfx.swiss/wallet', () => ({ RP_IDS: {} }));

import type { WalletOpenCryptoPayPayment } from '@dfx.swiss/core';
import { RECEIVE_PENDING } from '../components/home/wallet/passkey-bitcoin';
import {
  forgetOpenCryptoPay,
  keepOpenCryptoPay,
  keepOpenCryptoPayOut,
  keptOpenCryptoPay,
  openCryptoPayClient,
  openCryptoPayOut,
} from '../components/home/wallet/passkey-open-crypto-pay-send';
import { PASSKEY_LOCKED, PASSKEY_PAYMENT_IN_FLIGHT } from '../components/home/wallet/passkey-payment';
import { FEE_RATE_TOO_HIGH, PAYMENT_MISMATCH } from '../components/home/wallet/passkey-send-review';
import {
  clearDeskSendProgress,
  getDeskSend,
  reserveDeskSend,
  setOpenPasskey,
  settleDeskSend,
  settleSellPayment,
  type OpenPasskey,
} from '../components/home/wallet/passkey-session';

const MERCHANT = `bcrt1q${'m'.repeat(38)}`;
const own = (index: number) => `bcrt1q${'o'.repeat(37)}${index}`;
const keys = {
  bitcoinAddress: (_account: number, index: number) => ({ address: own(index) }),
} as unknown as NonNullable<OpenPasskey['keys']>;
const session: OpenPasskey = { token: 'wallet-token', credentialId: 'cred', keys, bitcoinNetwork: 'regtest' };
const payment = { id: 'p-1', bitcoin: { txid: 'tx-1' } } as WalletOpenCryptoPayPayment;

const account = (receiveIndex?: number) => ({
  addresses: Array.from({ length: 5 }, (_, index) => ({ address: own(index), used: false })),
  ...(receiveIndex === undefined ? {} : { receiveIndex, receiveAddress: own(receiveIndex) }),
});

// What BitcoinSend hands to confirm(): the payment and the change back to the own change address.
const prepared = (destination = MERCHANT) => ({
  prepare: { feeRate: 2 },
  summary: {
    inputs: [{ amount: BigInt(30000) }],
    outputs: [
      { address: destination, amount: BigInt(21000) },
      { address: own(0), amount: BigInt(8718) },
    ],
    fee: BigInt(282),
  },
});

// What BitcoinSend hands to the confirm of a cancellation: every coin back to the own address.
const recovery = (fee: number) => ({
  prepare: { feeRate: fee / 110, originalFee: 282 },
  summary: {
    inputs: [{ amount: BigInt(30000) }],
    outputs: [{ address: own(0), amount: BigInt(30000 - fee) }],
    fee: BigInt(fee),
  },
});

type Confirm = (value: unknown) => Promise<boolean>;

beforeEach(() => {
  const pending = getDeskSend();
  if (pending?.operation) {
    if (pending.kind === 'desk') settleDeskSend(pending.session, pending.operation, undefined);
    else settleSellPayment(pending.session, pending.operation);
  }
  setOpenPasskey(session);
  // A finished outcome in the slot comes back after a payment: none is left from the case before.
  clearDeskSendProgress(session);
  mockSender.receiveAccount.mockResolvedValue(account(0));
  mockSender.fees.mockResolvedValue({ rates: { fast: 2, normal: 1, slow: 1 } });
  mockParams.mockImplementation((options: object) => ({ ...options, destination: MERCHANT, amount: BigInt(21000) }));
});

describe('openCryptoPayClient', () => {
  // A passkey with PRF, a password account and an e-mail account pay the same way; only the gate of the wallet client
  // differs (wallet-client.ts transactionGate).
  it.each([
    ['a PRF session', session],
    ['a password session', { ...session, password: {} as NonNullable<OpenPasskey['password']> }],
    [
      'an e-mail session',
      {
        ...session,
        credentialId: undefined,
        email: {} as NonNullable<OpenPasskey['email']>,
        password: {} as NonNullable<OpenPasskey['password']>,
      },
    ],
  ])('pays with %s: the payment of wallet-api, a review, then one held payment', async (_name, open) => {
    setOpenPasskey(open as OpenPasskey);
    mockSender.send.mockImplementation(async (_params: unknown, confirm: Confirm) => {
      expect(getDeskSend()).toBeUndefined();
      expect(await confirm(prepared())).toBe(true);
      expect(getDeskSend()?.operation).toBeDefined();
      expect(mockRelease).not.toHaveBeenCalled();
      return { txid: 'tx-1' };
    });
    const confirm = jest.fn().mockResolvedValue(true);
    await openCryptoPayClient.send(payment, 'pay', confirm);
    expect(mockOpenCryptoPaySend).toHaveBeenCalledWith(open, keys, payment);
    expect(mockSender.send.mock.calls[0][0]).toEqual({
      addresses: [own(0), own(1), own(2), own(3), own(4)],
      changeAddress: own(0),
      feeRate: 'fast',
      includeUnconfirmed: true,
      destination: MERCHANT,
      amount: BigInt(21000),
    });
    expect(confirm).toHaveBeenCalledWith(
      expect.objectContaining({ destination: MERCHANT, amount: '21000', fee: '282', change: '8718' }),
    );
    expect(mockHold).toHaveBeenCalledTimes(1);
    expect(mockRelease).toHaveBeenCalledTimes(1);
    expect(getDeskSend()).toBeUndefined();
  });

  it('shows no review for a transaction that pays anybody else, and holds nothing', async () => {
    mockSender.send.mockImplementation(async (_params: unknown, confirm: Confirm) => confirm(prepared(own(3))));
    const confirm = jest.fn();
    await expect(openCryptoPayClient.send(payment, 'pay', confirm)).rejects.toThrow(PAYMENT_MISMATCH);
    expect(confirm).not.toHaveBeenCalled();
    expect(mockHold).not.toHaveBeenCalled();
  });

  it('holds nothing for a declined review', async () => {
    mockSender.send.mockImplementation(async (_params: unknown, confirm: Confirm) => {
      expect(await confirm(prepared())).toBe(false);
    });
    await openCryptoPayClient.send(payment, 'pay', async () => false);
    expect(mockHold).not.toHaveBeenCalled();
  });

  it('starts no second payment while one is sent, before the review and at the yes', async () => {
    const operation = Promise.resolve();
    const progress = { review: {}, input: {} } as unknown as Parameters<typeof reserveDeskSend>[2];
    mockSender.send.mockImplementation(async (_params: unknown, confirm: Confirm) => {
      expect(reserveDeskSend(session, operation, progress)).toBe(true);
      return confirm(prepared());
    });
    await expect(openCryptoPayClient.send(payment, 'pay', async () => true)).rejects.toThrow(PASSKEY_PAYMENT_IN_FLIGHT);
    expect(mockHold).not.toHaveBeenCalled();
    // The payment that is on its way keeps its slot.
    expect(getDeskSend()?.operation).toBe(operation);
    mockSender.send.mockClear();
    await expect(openCryptoPayClient.send(payment, 'pay', async () => true)).rejects.toThrow(PASSKEY_PAYMENT_IN_FLIGHT);
    expect(mockSender.send).not.toHaveBeenCalled();
  });

  it('takes the receive index of the session when the account names none, and refuses without any', async () => {
    mockSender.receiveAccount.mockResolvedValue(account());
    await expect(openCryptoPayClient.send(payment, 'pay', async () => true)).rejects.toThrow(RECEIVE_PENDING);
    setOpenPasskey({ ...session, receiveIndex: 1 });
    mockSender.send.mockResolvedValue({ txid: 'tx-1' });
    await openCryptoPayClient.send(payment, 'pay', async () => true);
    expect(mockSender.send.mock.calls[0][0]).toMatchObject({ changeAddress: own(1) });
  });

  it('takes the coins back as a cancellation of the payment, to an own address, after a review', async () => {
    mockSender.cancelPayment.mockImplementation(async (_txid: string, confirm: Confirm) => {
      expect(await confirm(recovery(330))).toBe(true);
      expect(getDeskSend()?.operation).toBeDefined();
    });
    const confirm = jest.fn().mockResolvedValue(true);
    await openCryptoPayClient.send(payment, 'recover', confirm);
    expect(mockOpenCryptoPayRecovery).toHaveBeenCalledWith(session, keys, payment, {
      changeAddress: own(0),
      feeRate: 'fast',
    });
    expect(mockSender.cancelPayment).toHaveBeenCalledWith('tx-1', expect.any(Function));
    expect(confirm).toHaveBeenCalledWith({ destination: own(0), amount: '29670', fee: '330', feeRate: 3, change: '0' });
    expect(mockSender.send).not.toHaveBeenCalled();
    expect(mockRelease).toHaveBeenCalledTimes(1);
    expect(getDeskSend()).toBeUndefined();
  });

  it('shows no review of a recovery whose fee is above the limit of a cancellation', async () => {
    mockSender.cancelPayment.mockImplementation(async (_txid: string, confirm: Confirm) => confirm(recovery(11000)));
    const confirm = jest.fn();
    await expect(openCryptoPayClient.send(payment, 'recover', confirm)).rejects.toThrow(FEE_RATE_TOO_HIGH);
    expect(confirm).not.toHaveBeenCalled();
    expect(mockHold).not.toHaveBeenCalled();
  });

  it('holds nothing for a declined recovery, and starts none while a payment is sent', async () => {
    mockSender.cancelPayment.mockImplementation(async (_txid: string, confirm: Confirm) => {
      expect(await confirm(recovery(330))).toBe(false);
    });
    await openCryptoPayClient.send(payment, 'recover', async () => false);
    expect(mockHold).not.toHaveBeenCalled();
    mockSender.cancelPayment.mockClear();
    const progress = { review: {}, input: {} } as unknown as Parameters<typeof reserveDeskSend>[2];
    reserveDeskSend(session, Promise.resolve(), progress);
    await expect(openCryptoPayClient.send(payment, 'recover', async () => true)).rejects.toThrow(
      PASSKEY_PAYMENT_IN_FLIGHT,
    );
    expect(mockSender.cancelPayment).not.toHaveBeenCalled();
  });

  it('hands the kept transaction in again and prepares nothing', async () => {
    const failure = {
      code: 'submit-unknown',
      prepared: { prepare: { prepareId: 'prep-1' } },
      signed: { txid: 'tx-1' },
    };
    mockSender.submit.mockResolvedValue({ txid: 'tx-1' });
    await openCryptoPayClient.resubmit(payment, 'pay', failure);
    expect(mockSender.submit).toHaveBeenCalledWith(failure.prepared, failure.signed, { outcomeUnknown: true });
    expect(mockSender.send).not.toHaveBeenCalled();
    expect(mockRelease).toHaveBeenCalledTimes(1);
    expect(getDeskSend()).toBeUndefined();

    const recovered = { ...failure, prepared: { prepare: { prepareId: 'prep-2', refundAddress: own(3) } } };
    await openCryptoPayClient.resubmit(payment, 'recover', recovered);
    expect(mockOpenCryptoPayRecovery).toHaveBeenCalledWith(session, keys, payment, { changeAddress: own(3) });
    expect(mockSender.submit).toHaveBeenLastCalledWith(recovered.prepared, failure.signed, { outcomeUnknown: true });
    expect(mockSender.cancelPayment).not.toHaveBeenCalled();
  });

  it('hands nothing in again after a refused confirmation: the failure stays for the view to read the payment', async () => {
    const failure = {
      code: 'submit-unknown',
      prepared: { prepare: { prepareId: 'prep-1', refundAddress: own(3) } },
      signed: { txid: 'tx-1' },
      refusal: { code: 'TransactionConfirmationRequired' },
    };
    for (const step of ['pay', 'recover'] as const) {
      await expect(openCryptoPayClient.resubmit(payment, step, failure)).rejects.toBe(failure);
    }
    expect(mockSender.submit).not.toHaveBeenCalled();
    expect(mockSender.outcome).not.toHaveBeenCalled();
    expect(mockHold).not.toHaveBeenCalled();
  });

  it.each([
    [
      'a pending recovery',
      { unresolvedPayment: { openCryptoPayId: 'p-1', cancellation: { state: 'pending' } } },
      'returning',
    ],
    [
      'a recovery in a block',
      { outgoing: [{ openCryptoPayId: 'p-1', cancellation: { state: 'cancelled' } }] },
      'returning',
    ],
    [
      'the recovery itself without its payment',
      { outgoing: [{ openCryptoPayId: 'p-1', replacesTxid: 'tx-1', status: 'broadcast', cancellation: null }] },
      'returning',
    ],
    ['a failed recovery', { outgoing: [{ openCryptoPayId: 'p-1', cancellation: { state: 'failed' } }] }, 'none'],
    [
      'a payment without one',
      { unresolvedPayment: null, outgoing: [{ openCryptoPayId: 'p-1', cancellation: null }] },
      'none',
    ],
    // The answer holds only the newest transactions: what it does not list, it says nothing about.
    [
      'the recovery of another payment',
      { outgoing: [{ openCryptoPayId: 'p-2', cancellation: { state: 'pending' } }] },
      'unlisted',
    ],
    [
      'a refused recovery without its payment',
      { outgoing: [{ openCryptoPayId: 'p-1', replacesTxid: 'tx-1', status: 'rejected', cancellation: null }] },
      'unlisted',
    ],
    ['a payment that names no state of it', { outgoing: [{ openCryptoPayId: 'p-1' }] }, 'unlisted'],
    ['no payment at all', {}, 'unlisted'],
  ])('reads from the account answer whether the coins are on their way back: %s', async (_what, rows, expected) => {
    mockSender.receiveAccount.mockResolvedValue({ ...account(0), ...rows });
    await expect(openCryptoPayClient.recovering('p-1')).resolves.toBe(expected);
  });

  // wallet-api lists the newest transactions only: newer ones of the wallet push the payment and its recovery out.
  it('proves nothing with an account answer that was cut off before the payment', async () => {
    const newer = Array.from({ length: 50 }, (_, index) => ({
      txid: `newer-${index}`,
      openCryptoPayId: index % 2 ? `q-${index}` : null,
      status: 'broadcast',
      cancellation: null,
    }));
    const original = { txid: 'tx-1', openCryptoPayId: 'p-1', status: 'broadcast', cancellation: { state: 'pending' } };
    const all = [...newer, original];
    mockSender.receiveAccount.mockResolvedValue({ ...account(0), unresolvedPayment: null, outgoing: all.slice(0, 50) });
    await expect(openCryptoPayClient.recovering('p-1')).resolves.toBe('unlisted');
    mockSender.receiveAccount.mockResolvedValue({ ...account(0), unresolvedPayment: null, outgoing: all });
    await expect(openCryptoPayClient.recovering('p-1')).resolves.toBe('returning');
  });

  it('tells a failed account read from an answer without the payment', async () => {
    mockSender.receiveAccount.mockRejectedValue(new Error('offline'));
    await expect(openCryptoPayClient.recovering('p-1')).rejects.toThrow('offline');
  });

  it("asks wallet-api's routes of the payment with the open session, and refuses a locked wallet", async () => {
    Object.entries(mockRoutes).forEach(([name, route]) => route.mockResolvedValue(name));
    await expect(openCryptoPayClient.create('link')).resolves.toBe('create');
    await expect(openCryptoPayClient.read('p-1', 20)).resolves.toBe('read');
    await expect(openCryptoPayClient.renew('p-1')).resolves.toBe('renew');
    await expect(openCryptoPayClient.select('p-1', 'm-1')).resolves.toBe('select');
    expect(mockRoutes.create).toHaveBeenCalledWith('link');
    expect(mockRoutes.read).toHaveBeenCalledWith('p-1', 20);
    expect(mockRoutes.select).toHaveBeenCalledWith('p-1', 'm-1');
    expect(mockOpenCryptoPay).toHaveBeenCalledWith(session);
    setOpenPasskey({ ...session, keys: undefined });
    await expect(openCryptoPayClient.create('link')).rejects.toThrow(PASSKEY_LOCKED);
    await expect(openCryptoPayClient.send(payment, 'pay', async () => true)).rejects.toThrow(PASSKEY_LOCKED);
  });
});

describe('the confirmed payments of this tab', () => {
  it('knows a payment of the open session only, until it is forgotten', () => {
    keepOpenCryptoPay('link', 'p-1');
    keepOpenCryptoPay('other', 'p-2');
    expect(keptOpenCryptoPay('link')).toBe('p-1');
    forgetOpenCryptoPay('link');
    expect(keptOpenCryptoPay('link')).toBeUndefined();
    expect(keptOpenCryptoPay('other')).toBe('p-2');
    setOpenPasskey({ ...session, token: 'another-token' });
    expect(keptOpenCryptoPay('other')).toBeUndefined();
    keepOpenCryptoPay('third', 'p-3');
    expect(keptOpenCryptoPay('third')).toBe('p-3');
    setOpenPasskey(undefined);
    keepOpenCryptoPay('link', 'p-1');
    expect(keptOpenCryptoPay('third')).toBeUndefined();
  });

  it('keeps the sentence of a payment that is or may be out, for the open session only', () => {
    keepOpenCryptoPay('link', 'p-1');
    expect(openCryptoPayOut('p-1')).toBeUndefined();
    keepOpenCryptoPayOut('link', 'p-1', 'It may be out.');
    expect(keptOpenCryptoPay('link')).toBe('p-1');
    expect(openCryptoPayOut('p-1')).toBe('It may be out.');
    expect(openCryptoPayOut('p-2')).toBeUndefined();
    setOpenPasskey({ ...session, token: 'another-token' });
    expect(openCryptoPayOut('p-1')).toBeUndefined();
    setOpenPasskey(undefined);
    keepOpenCryptoPayOut('link', 'p-1', 'It may be out.');
    expect(openCryptoPayOut('p-1')).toBeUndefined();
  });
});
