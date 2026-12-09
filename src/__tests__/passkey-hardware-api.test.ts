import {
  descriptorFingerprint,
  deviceAccounts,
  hardwareBackend,
  registeredAccount,
  type HardwareWalletEntry,
} from '../components/home/wallet/passkey-hardware-api';

function entry(patch: Partial<HardwareWalletEntry>): HardwareWalletEntry {
  return {
    id: 'w',
    kind: 'xpub',
    blockchains: ['Bitcoin'],
    watchOnly: true,
    spendableScriptTypes: [],
    syncState: 'synced',
    descriptor: null,
    addresses: [],
    ...patch,
  };
}

describe('hardware wallet calls of wallet-api', () => {
  it('takes the wallet management calls from a client that has them', async () => {
    const getWallets = jest.fn().mockResolvedValue({ items: [] });
    const createXpubWallet = jest.fn();
    const backend = hardwareBackend({ getWallets, createXpubWallet, getConfig: jest.fn() });

    expect(backend).toEqual({ getWallets, createXpubWallet });
    await expect(backend?.getWallets()).resolves.toEqual({ items: [] });
  });

  it('has none while the installed client lacks them', () => {
    expect(hardwareBackend({ getConfig: jest.fn() })).toBeUndefined();
    expect(hardwareBackend({ getWallets: jest.fn() })).toBeUndefined();
    expect(hardwareBackend({ getWallets: 'x', createXpubWallet: jest.fn() })).toBeUndefined();
  });

  it('lists the xpub wallets of the blockchain as device accounts', () => {
    const wallets = [
      entry({ id: 'passkey', kind: 'passkey' }),
      entry({ id: 'a' }),
      entry({ id: 'b', blockchains: ['BitcoinTestnet4'] }),
      entry({ id: 'c', kind: 'address' }),
    ];

    expect(deviceAccounts(wallets, 'Bitcoin').map((wallet) => wallet.id)).toEqual(['a']);
    expect(deviceAccounts(wallets, 'BitcoinTestnet4').map((wallet) => wallet.id)).toEqual(['b']);
  });

  it('finds the wallet a device account is registered as, on its own blockchain only', () => {
    const wallets = [
      entry({ id: 'none', descriptor: null }),
      entry({ id: 'other', descriptor: 'wpkh([00000000/84h/0h/0h]xpubOTHER/<0;1>/*)' }),
      entry({ id: 'addr', kind: 'address', descriptor: 'xpubMINE' }),
      entry({ id: 'mine', descriptor: 'wpkh([f23a9c01/84h/0h/0h]xpubMINE/<0;1>/*)#abc' }),
      entry({
        id: 'regtest',
        blockchains: ['BitcoinRegtest'],
        descriptor: 'wpkh([f23a9c01/84h/1h/0h]tpubMINE/<0;1>/*)',
      }),
    ];

    expect(registeredAccount(wallets, "[f23a9c01/84'/0'/0']xpubMINE", 'Bitcoin')?.id).toBe('mine');
    expect(registeredAccount(wallets, "[f23a9c01/84'/0'/0']xpubNEW", 'Bitcoin')).toBeUndefined();
    // A test network key registered for another test network is not this account.
    expect(registeredAccount(wallets, "[f23a9c01/84'/1'/0']tpubMINE", 'BitcoinTestnet4')).toBeUndefined();
    expect(registeredAccount(wallets, "[f23a9c01/84'/1'/0']tpubMINE", 'BitcoinRegtest')?.id).toBe('regtest');
  });

  it('reads the fingerprint of an account descriptor', () => {
    expect(descriptorFingerprint('wpkh([F23A9C01/84h/0h/0h]xpub/<0;1>/*)')).toBe('f23a9c01');
    expect(descriptorFingerprint('wpkh(xpub/<0;1>/*)')).toBeUndefined();
    expect(descriptorFingerprint(null)).toBeUndefined();
  });
});
