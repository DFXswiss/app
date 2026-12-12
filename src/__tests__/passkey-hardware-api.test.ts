import {
  HARDWARE_ACCOUNT_REFUSED,
  HARDWARE_ACCOUNT_REGISTERED,
  descriptorFingerprint,
  deviceAccountQuery,
  hardwareBackend,
  registrationErrorText,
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
    await expect(backend?.getWallets({ kind: 'xpub', blockchain: 'Bitcoin' })).resolves.toEqual({ items: [] });
  });

  it('has none while the installed client lacks them', () => {
    expect(hardwareBackend({ getConfig: jest.fn() })).toBeUndefined();
    expect(hardwareBackend({ getWallets: jest.fn() })).toBeUndefined();
    expect(hardwareBackend({ getWallets: 'x', createXpubWallet: jest.fn() })).toBeUndefined();
  });

  it('asks wallet-api for the xpub wallets of the open blockchain as device accounts', async () => {
    expect(deviceAccountQuery('Bitcoin')).toEqual({ kind: 'xpub', blockchain: 'Bitcoin' });
    expect(deviceAccountQuery('BitcoinTestnet4')).toEqual({ kind: 'xpub', blockchain: 'BitcoinTestnet4' });

    const items = [entry({ id: 'a' })];
    const getWallets = jest.fn().mockResolvedValue({ items });
    const backend = hardwareBackend({ getWallets, createXpubWallet: jest.fn() });
    await expect(backend?.getWallets(deviceAccountQuery('BitcoinRegtest'))).resolves.toEqual({ items });
    expect(getWallets).toHaveBeenCalledWith({ kind: 'xpub', blockchain: 'BitcoinRegtest' });
  });

  it('shows wallet-api refusing an account key the wallet account holds already by its code', () => {
    expect(registrationErrorText({ statusCode: 409, code: 'DescriptorRegisteredInAccount' })).toBe(
      HARDWARE_ACCOUNT_REGISTERED,
    );
  });

  it.each([
    ['another refusal', { statusCode: 409, code: 'TooManyWallets' }],
    ['an error without a code', new Error('409')],
    ['no object', 'DescriptorRegisteredInAccount'],
    ['null', null],
  ])('shows the general text for %s', (_name, error) => {
    expect(registrationErrorText(error)).toBe(HARDWARE_ACCOUNT_REFUSED);
  });

  it('reads the fingerprint of an account descriptor', () => {
    expect(descriptorFingerprint('wpkh([F23A9C01/84h/0h/0h]xpub/<0;1>/*)')).toBe('f23a9c01');
    expect(descriptorFingerprint('wpkh(xpub/<0;1>/*)')).toBeUndefined();
    expect(descriptorFingerprint(null)).toBeUndefined();
  });
});
