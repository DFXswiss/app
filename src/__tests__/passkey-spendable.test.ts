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
  loadPasskeyPayment,
  loadPasskeySpendable,
  readPasskeySpendable,
  readPasskeySwapPayments,
  spendableSats,
} from '../components/home/wallet/passkey-spendable';

const keys = { wipe: jest.fn() } as unknown as NonNullable<OpenPasskey['keys']>;
const prfWallet: OpenPasskey = { token: 'wallet-token', credentialId: 'cred', keys, bitcoinNetwork: 'testnet4' };
const password = { lock: jest.fn() } as unknown as NonNullable<OpenPasskey['password']>;

it('spendableSats is the total of the account answer, the amount the send panel offers', () => {
  expect(spendableSats({ balance: { confirmed: 30000, unconfirmed: 8181, total: 38181 } })).toBe(38181);
});

// The same reads for each way an account keeps its seed.
describe.each<[string, OpenPasskey]>([
  ['a PRF session', prfWallet],
  ['a password session', { ...prfWallet, password }],
  ['an e-mail session', { ...prfWallet, credentialId: undefined, password, email: {} }],
])('passkey-spendable in %s', (_name, wallet) => {
  afterEach(() => {
    setOpenPasskey(undefined);
    jest.clearAllMocks();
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

  it("reads a submitted payment's row from the account answer: its outgoing row or the unresolved payment", async () => {
    setOpenPasskey(wallet);
    const sent = { txid: 'a', status: 'broadcast', broadcastAt: '2026-12-30T10:00:00.000Z' };
    const queued = { txid: 'b', status: 'queued', broadcastAt: null };
    mockReceiveAccount.mockResolvedValue({ outgoing: [sent], unresolvedPayment: queued });
    await expect(loadPasskeyPayment('a')).resolves.toEqual(sent);
    await expect(loadPasskeyPayment('b')).resolves.toEqual(queued);
    await expect(loadPasskeyPayment('c')).resolves.toBeUndefined();
    expect(mockBitcoinSend).toHaveBeenCalledWith(wallet, keys);

    // An older wallet-api names neither.
    mockReceiveAccount.mockResolvedValue({ unresolvedPayment: null });
    await expect(loadPasskeyPayment('a')).resolves.toBeUndefined();
  });

  it('names no payment while no wallet is open or without keys, and rejects without an account answer', async () => {
    await expect(loadPasskeyPayment('a')).resolves.toBeUndefined();
    setOpenPasskey({ ...wallet, keys: undefined });
    await expect(loadPasskeyPayment('a')).resolves.toBeUndefined();
    expect(mockBitcoinSend).not.toHaveBeenCalled();
    setOpenPasskey(wallet);
    mockReceiveAccount.mockRejectedValue(new Error('down'));
    await expect(loadPasskeyPayment('a')).rejects.toThrow('down');
  });

  // The payments of a swap through DFX are found at wallet-api, which marks them; the device stores nothing of them.
  it('lists the payments the wallet sent for a swap, the unresolved one first and each once', async () => {
    const swap = { orderUid: 'Q1', targetAssetId: 'BTC', targetAmount: '0.001' };
    setOpenPasskey(wallet);
    mockReceiveAccount.mockResolvedValue({
      outgoing: [
        { txid: 'b', status: 'queued', swap },
        { txid: 'a', status: 'broadcast', swap },
        { txid: 'c', status: 'broadcast' },
        { txid: 'd', status: 'confirmed', swap: null },
      ],
      unresolvedPayment: { txid: 'b', status: 'queued', swap },
    });
    await expect(readPasskeySwapPayments()).resolves.toEqual([
      { txid: 'b', status: 'queued', swap },
      { txid: 'a', status: 'broadcast', swap },
    ]);
    expect(mockBitcoinSend).toHaveBeenCalledWith(wallet, keys);

    // An older wallet-api names neither list.
    mockReceiveAccount.mockResolvedValue({ unresolvedPayment: null });
    await expect(readPasskeySwapPayments()).resolves.toEqual([]);
  });

  it('lists none while no wallet is open or without keys, and throws a read wallet-api did not answer', async () => {
    await expect(readPasskeySwapPayments()).resolves.toEqual([]);
    setOpenPasskey({ ...wallet, keys: undefined });
    await expect(readPasskeySwapPayments()).resolves.toEqual([]);
    expect(mockBitcoinSend).not.toHaveBeenCalled();
    setOpenPasskey(wallet);
    const down = new Error('down');
    mockReceiveAccount.mockRejectedValue(down);
    await expect(readPasskeySwapPayments()).rejects.toBe(down);
  });
});
