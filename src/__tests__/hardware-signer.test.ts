import { NOT_A_PUBLIC_ACCOUNT, accountKey, holdsAccount, type DeviceSigner } from '../hardware/hardware-signer';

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
const ORIGIN = "[f23a9c01/84'/0'/0']";

describe('hardware signer adapter', () => {
  // The package's originKey() is the extendedKey wallet-api takes; it is passed on unchanged.
  it('passes on the account key with its origin as the package writes it', () => {
    expect(accountKey(`${ORIGIN}${XPUB}`)).toBe(`${ORIGIN}${XPUB}`);
    expect(accountKey(`[F23A9C01/84'/1'/0']${TPUB}`)).toBe(`[F23A9C01/84'/1'/0']${TPUB}`);
  });

  // The device keeps its keys: whatever a signer answers, only a public account key with its origin leaves the app.
  it.each([
    ['a private extended key', `${ORIGIN}${XPRV}`],
    ['a private test network key', `[f23a9c01/84'/1'/0']${TPRV}`],
    ['a seed phrase', 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'],
    ['a raw private key', 'L1aW4aubDFB7yfras2S1mN3bqg9nwySY8nkoLmJebSLD5BWv3ENZ'],
    ['a key without its origin', XPUB],
    ['an empty key', ''],
    ['a public key with an appended private key', `${ORIGIN}${XPUB}${XPRV}`],
    ['a fingerprint that is not 4 bytes', `[f23a9c/84'/0'/0']${XPUB}`],
    ['a fingerprint with other characters', `[f23a9c0z/84'/0'/0']${XPUB}`],
    ['an unhardened account path', `[f23a9c01/84/0/0]${XPUB}`],
    ['an origin without a path', `[f23a9c01]${XPUB}`],
  ])('refuses %s', (_name, key) => {
    expect(() => accountKey(key)).toThrow(NOT_A_PUBLIC_ACCOUNT);
  });

  it('refuses a signer that answered no account', () => {
    expect(() => accountKey(undefined)).toThrow(NOT_A_PUBLIC_ACCOUNT);
  });

  function connected(originKey: string | undefined): DeviceSigner {
    return { account: () => (originKey === undefined ? undefined : { originKey: () => originKey }) } as DeviceSigner;
  }

  it.each([
    ['the wallet-api form of the origin', `wpkh([f23a9c01/84h/0h/0h]${XPUB}/<0;1>/*)`],
    ['an origin with apostrophes and capitals', `wpkh([F23A9C01/84'/0'/0']${XPUB}/<0;1>/*)#abcdefgh`],
  ])('finds the account of a wallet on the device by %s', (_name, descriptor) => {
    expect(holdsAccount(connected(`${ORIGIN}${XPUB}`), descriptor)).toBe(true);
  });

  it.each([
    ['another key', `wpkh([f23a9c01/84h/0h/0h]${TPUB}/<0;1>/*)`],
    ['another origin', `wpkh([f23a9c02/84h/0h/0h]${XPUB}/<0;1>/*)`],
    // Base58 tells upper from lower case: a key that differs only there is another key.
    ['the same letters in another case', `wpkh([f23a9c01/84h/0h/0h]${XPUB.toLowerCase()}/<0;1>/*)`],
    ['a longer key', `wpkh([f23a9c01/84h/0h/0h]${XPUB}A/<0;1>/*)`],
    ['no descriptor', null],
  ])('does not take a wallet with %s for the account of the device', (_name, descriptor) => {
    expect(holdsAccount(connected(`${ORIGIN}${XPUB}`), descriptor)).toBe(false);
  });

  it('holds no account while the device answered none', () => {
    expect(holdsAccount(connected(undefined), `wpkh([f23a9c01/84h/0h/0h]${XPUB}/<0;1>/*)`)).toBe(false);
  });
});
