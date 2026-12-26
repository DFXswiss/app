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
import { loadPasskeySpendable, spendableSats } from '../components/home/wallet/passkey-spendable';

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
});
