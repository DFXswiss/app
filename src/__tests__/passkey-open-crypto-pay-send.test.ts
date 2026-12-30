const mockSender = { send: jest.fn(), submit: jest.fn(), outcome: jest.fn(), receiveAccount: jest.fn() };
const mockParams = jest.fn();
const mockOpenCryptoPaySend = jest.fn();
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
  keptOpenCryptoPay,
  openCryptoPayClient,
} from '../components/home/wallet/passkey-open-crypto-pay-send';
import { PASSKEY_LOCKED, PASSKEY_PAYMENT_IN_FLIGHT } from '../components/home/wallet/passkey-payment';
import { PAYMENT_MISMATCH } from '../components/home/wallet/passkey-send-review';
import {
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
const payment = { id: 'p-1' } as WalletOpenCryptoPayPayment;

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

type Confirm = (value: unknown) => Promise<boolean>;

beforeEach(() => {
  const pending = getDeskSend();
  if (pending?.operation) {
    if (pending.kind === 'desk') settleDeskSend(pending.session, pending.operation, undefined);
    else settleSellPayment(pending.session, pending.operation);
  }
  setOpenPasskey(session);
  mockSender.receiveAccount.mockResolvedValue(account(0));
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
    expect(mockOpenCryptoPaySend).toHaveBeenCalledWith(open, keys, payment, 'pay');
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
    await openCryptoPayClient.send(payment, 'recover', async () => true);
    expect(mockOpenCryptoPaySend).toHaveBeenLastCalledWith(expect.anything(), keys, payment, 'recover');
    expect(mockSender.send.mock.calls[0][0]).toMatchObject({ changeAddress: own(1) });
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
});
