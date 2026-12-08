import type { OpenDevice } from '../hardware/device-transport';
import {
  HARDWARE_SIGNER_MISSING,
  HardwareSignerMissing,
  NOT_A_PUBLIC_ACCOUNT,
  accountKey,
  hardwareSigner,
  hardwareSignersAvailable,
  installHardwareSigners,
  type BitcoinPsbtSigner,
  type HardwareAccount,
} from '../hardware/hardware-signer';

const device = { device: 'ledger', transport: 'webhid', ledger: {} } as unknown as OpenDevice;

// Public test keys of the BIP-32 and BIP-84 documents (no funds). The check reads the form of a key, so these stand
// for every public account key and every private key a signer could answer.
const XPUB =
  'xpub6CatWdiZiodmUeTDp8LT5or8nmbKNcuyvz7WyksVFkKB4RHwCD3XyuvPEbvqAQY3rAPshWcMLoP2fMFMKHPJ4ZeZXYVUhLv1VMrjPC7PW6V';
const TPUB =
  'tpubDC8msFGeGuwnKG9Upg7DM2b4DaRqg3CUZa5g8v2SRQ6K4NSkxUgd7HsL2XVWbVm39yBA4LAxysQAm397zwQSQoQgewGiYZqrA9DsP4zbQ1M';
const XPRV =
  'xprv9s21ZrQH143K3QTDL4LXw2F7HEK3wJUD2nW2nRk4stbPy6cq3jPPqjiChkVvvNKmPGJxWUtg6LnF5kejMRNNU3TGtRBeJgk33yuGBxrMPHi';
const TPRV =
  'tprv8ZgxMBicQKsPd7Uf69XL1XwhmjHopUGep8GuEiJDZmbQz6o58LninorQAfcKZWARbtRtfnLcJ5MQ2AtHcQJCCRUcMRvmDUjyEmNUWwx8UbK';

function account(patch: Partial<HardwareAccount> = {}): HardwareAccount {
  return { xpub: XPUB, fingerprint: 'F23A9C01', path: "m/84'/0'/0'", scriptType: 'wpkh', ...patch };
}

describe('hardware signer adapter', () => {
  afterEach(() => installHardwareSigners(undefined));

  it('refuses every signer while the wallet package has not installed its signers', () => {
    expect(hardwareSignersAvailable()).toBe(false);
    expect(() => hardwareSigner(device, 'mainnet')).toThrow(HardwareSignerMissing);
    expect(() => hardwareSigner(device, 'mainnet')).toThrow(HARDWARE_SIGNER_MISSING);
    expect(new HardwareSignerMissing().name).toBe('HardwareSignerMissing');
  });

  it('hands the device and the network to the installed signers', () => {
    const signer = {} as BitcoinPsbtSigner;
    const factory = jest.fn(() => signer);
    installHardwareSigners(factory);

    expect(hardwareSignersAvailable()).toBe(true);
    expect(hardwareSigner(device, 'testnet')).toBe(signer);
    expect(factory).toHaveBeenCalledWith(device, 'testnet');
  });

  it('writes the account key with its origin for wallet-api', () => {
    expect(accountKey(account())).toBe(`[f23a9c01/84h/0h/0h]${XPUB}`);
    expect(accountKey(account({ xpub: TPUB, path: "m/84'/1'/0'" }))).toBe(`[f23a9c01/84h/1h/0h]${TPUB}`);
  });

  // The device keeps its keys: whatever a signer answers, only a public account key with its origin leaves the app.
  it.each([
    ['a private extended key', { xpub: XPRV }],
    ['a private test network key', { xpub: TPRV }],
    [
      'a seed phrase',
      { xpub: 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about' },
    ],
    ['a raw private key', { xpub: 'L1aW4aubDFB7yfras2S1mN3bqg9nwySY8nkoLmJebSLD5BWv3ENZ' }],
    ['an empty key', { xpub: '' }],
    ['a public key with an appended private key', { xpub: `${XPUB}${XPRV}` }],
    ['a fingerprint that is not 4 bytes', { fingerprint: 'F23A9C' }],
    ['a fingerprint with other characters', { fingerprint: 'F23A9C0Z' }],
    ['an unhardened account path', { path: 'm/84/0/0' }],
    ['a path that is not an account path', { path: "84'/0'/0'" }],
  ])('refuses %s', (_name, patch) => {
    expect(() => accountKey(account(patch))).toThrow(NOT_A_PUBLIC_ACCOUNT);
  });
});
