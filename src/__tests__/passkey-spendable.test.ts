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
import { loadPasskeyPayment, loadPasskeySpendable, spendableSats } from '../components/home/wallet/passkey-spendable';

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
});
