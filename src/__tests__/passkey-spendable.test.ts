const mockReceiveAccount = jest.fn();
const mockBitcoinSend = jest.fn();

jest.mock('../components/home/wallet/wallet-client', () => ({
  createWalletClient: () => ({
    bitcoinSend: (...args: unknown[]) => {
      mockBitcoinSend(...args);
      return { receiveAccount: () => mockReceiveAccount() };
    },
  }),
}));

import { setOpenPasskey, type OpenPasskey } from '../components/home/wallet/passkey-session';
import {
  loadPasskeyPaymentStatus,
  loadPasskeySpendable,
  readPasskeySpendable,
  spendableSats,
} from '../components/home/wallet/passkey-spendable';

const keys = { wipe: jest.fn() } as unknown as NonNullable<OpenPasskey['keys']>;
const wallet = { token: 'wallet-token', credentialId: 'cred', keys, bitcoinNetwork: 'testnet4' } as OpenPasskey;

describe('passkey-spendable', () => {
  afterEach(() => {
    setOpenPasskey(undefined);
    jest.clearAllMocks();
  });

  it('is the total of the account answer, the amount the send panel offers', () => {
    expect(spendableSats({ balance: { confirmed: 30000, unconfirmed: 8181, total: 38181 } })).toBe(38181);
  });

  it('reads the open wallet from its own account answer, with its chain', async () => {
    setOpenPasskey(wallet);
    mockReceiveAccount.mockResolvedValue({ balance: { confirmed: 38181, unconfirmed: 0, total: 38181 } });
    await expect(loadPasskeySpendable()).resolves.toEqual({ blockchain: 'BitcoinTestnet4', sats: 38181 });
    expect(mockBitcoinSend).toHaveBeenCalledWith(wallet, keys);
  });

  it('has none while no wallet is open, without keys, or without an account answer', async () => {
    await expect(loadPasskeySpendable()).resolves.toBeUndefined();
    setOpenPasskey({ ...wallet, keys: undefined });
    await expect(loadPasskeySpendable()).resolves.toBeUndefined();
    expect(mockBitcoinSend).not.toHaveBeenCalled();

    setOpenPasskey(wallet);
    mockReceiveAccount.mockRejectedValue(Object.assign(new Error('down'), { statusCode: 503 }));
    await expect(loadPasskeySpendable()).resolves.toBeUndefined();
  });

  // The read of a screen that repeats it: a read wallet-api did not answer says nothing about the balance.
  it('throws a read wallet-api did not answer to a screen that repeats it, and has none without an open wallet', async () => {
    await expect(readPasskeySpendable()).resolves.toBeUndefined();
    setOpenPasskey(wallet);
    const down = Object.assign(new Error('down'), { statusCode: 503 });
    mockReceiveAccount.mockRejectedValueOnce(down);
    await expect(readPasskeySpendable()).rejects.toBe(down);
    mockReceiveAccount.mockResolvedValue({ balance: { confirmed: 38181, unconfirmed: 0, total: 38181 } });
    await expect(readPasskeySpendable()).resolves.toEqual({ blockchain: 'BitcoinTestnet4', sats: 38181 });
  });

  it("reads a submitted payment's status from the account answer: its outgoing row or the unresolved payment", async () => {
    setOpenPasskey(wallet);
    mockReceiveAccount.mockResolvedValue({
      outgoing: [{ txid: 'a', status: 'broadcast' }],
      unresolvedPayment: { txid: 'b', status: 'queued' },
    });
    await expect(loadPasskeyPaymentStatus('a')).resolves.toBe('broadcast');
    await expect(loadPasskeyPaymentStatus('b')).resolves.toBe('queued');
    await expect(loadPasskeyPaymentStatus('c')).resolves.toBeUndefined();
    expect(mockBitcoinSend).toHaveBeenCalledWith(wallet, keys);

    // An older wallet-api names neither.
    mockReceiveAccount.mockResolvedValue({ unresolvedPayment: null });
    await expect(loadPasskeyPaymentStatus('a')).resolves.toBeUndefined();
  });

  it('names no status while no wallet is open, without keys, or without an account answer', async () => {
    await expect(loadPasskeyPaymentStatus('a')).resolves.toBeUndefined();
    setOpenPasskey({ ...wallet, keys: undefined });
    await expect(loadPasskeyPaymentStatus('a')).resolves.toBeUndefined();
    expect(mockBitcoinSend).not.toHaveBeenCalled();
    setOpenPasskey(wallet);
    mockReceiveAccount.mockRejectedValue(new Error('down'));
    await expect(loadPasskeyPaymentStatus('a')).resolves.toBeUndefined();
  });
});
