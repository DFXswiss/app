// The connection to a BitBox02 as one key of a 2-of-3 wallet, with the signer of the package replaced.
const mockMultisig = jest.fn();
const mockSigner = { connect: jest.fn(), disconnect: jest.fn() };
// Jest 27 does not read the package's `exports`; the subpath is virtual here.
jest.mock('@dfx.swiss/wallet/hardware/bitbox02', () => ({ BitBox02MultisigSigner: mockMultisig }), { virtual: true });

import type { DeviceTransportError } from '../hardware/device-transport';
import { NOT_A_PUBLIC_ACCOUNT } from '../hardware/hardware-signer';
import { closeMultisigTransport, multisigAccountKey, openMultisigTransport } from '../hardware/multisig-transport';

// Public test keys of the BIP-32 and BIP-84 documents (no funds).
const XPUB =
  'xpub6CatWdiZiodmUeTDp8LT5or8nmbKNcuyvz7WyksVFkKB4RHwCD3XyuvPEbvqAQY3rAPshWcMLoP2fMFMKHPJ4ZeZXYVUhLv1VMrjPC7PW6V';
const TPUB =
  'tpubDC8msFGeGuwnKG9Upg7DM2b4DaRqg3CUZa5g8v2SRQ6K4NSkxUgd7HsL2XVWbVm39yBA4LAxysQAm397zwQSQoQgewGiYZqrA9DsP4zbQ1M';
const XPRV =
  'xprv9s21ZrQH143K3QTDL4LXw2F7HEK3wJUD2nW2nRk4stbPy6cq3jPPqjiChkVvvNKmPGJxWUtg6LnF5kejMRNNU3TGtRBeJgk33yuGBxrMPHi';

const walletError = (code: string) => Object.assign(new Error(code), { code });
const failure = (promise: Promise<unknown>): Promise<DeviceTransportError> =>
  promise.then(
    () => Promise.reject(new Error('no failure')),
    (error) => error,
  );

describe('a BitBox02 as one key of a 2-of-3 wallet', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockSigner.connect.mockResolvedValue({});
    mockSigner.disconnect.mockResolvedValue(undefined);
    mockMultisig.mockImplementation(() => mockSigner);
  });

  it('is paired and stays connected with its key', async () => {
    const onPairingCode = jest.fn();
    const onClose = jest.fn();
    await expect(
      openMultisigTransport({ bitcoinNetwork: 'regtest', env: 'loc', onPairingCode, onClose }),
    ).resolves.toBe(mockSigner);
    expect(mockMultisig).toHaveBeenCalledWith({
      bitcoinNetwork: 'regtest',
      gate: { env: 'loc' },
      onPairingCode,
      onClose,
    });
    expect(mockSigner.connect).toHaveBeenCalledTimes(1);
  });

  it('is closed when it does not connect', async () => {
    mockSigner.connect.mockRejectedValueOnce(walletError('hardware-not-selected'));
    expect((await failure(openMultisigTransport({ bitcoinNetwork: 'mainnet' }))).code).toBe('cancelled');
    expect(mockSigner.disconnect).toHaveBeenCalledTimes(1);
  });

  it('reports a signer that cannot be built', async () => {
    mockMultisig.mockImplementationOnce(() => {
      throw walletError('network-not-allowed');
    });
    expect((await failure(openMultisigTransport({ bitcoinNetwork: 'mainnet' }))).code).toBe('failed');
    expect(mockSigner.disconnect).not.toHaveBeenCalled();
  });

  describe('whose connect is given up', () => {
    it('opens no device chooser when that was while the module loaded', async () => {
      const abort = new AbortController();
      const opening = failure(openMultisigTransport({ bitcoinNetwork: 'mainnet', signal: abort.signal }));
      abort.abort();
      expect((await opening).code).toBe('cancelled');
      expect(mockMultisig).not.toHaveBeenCalled();
    });

    it('is closed at once, not only when it answers', async () => {
      const abort = new AbortController();
      let answer!: (key: unknown) => void;
      const asked = new Promise<void>((resolve) => {
        mockSigner.connect.mockImplementationOnce(() => {
          resolve();
          return new Promise((connected) => (answer = connected));
        });
      });
      const opening = failure(openMultisigTransport({ bitcoinNetwork: 'mainnet', signal: abort.signal }));
      await asked;
      expect(mockSigner.disconnect).not.toHaveBeenCalled();
      abort.abort();
      expect(mockSigner.disconnect).toHaveBeenCalledTimes(1);
      answer({});
      expect((await opening).code).toBe('cancelled');
    });

    it('stays connected when the signal comes after its connect: whoever holds it closes it', async () => {
      const abort = new AbortController();
      await expect(openMultisigTransport({ bitcoinNetwork: 'mainnet', signal: abort.signal })).resolves.toBe(
        mockSigner,
      );
      abort.abort();
      expect(mockSigner.disconnect).not.toHaveBeenCalled();
    });
  });

  it('is closed without an error, also when it was unplugged', async () => {
    await closeMultisigTransport(mockSigner);
    expect(mockSigner.disconnect).toHaveBeenCalledTimes(1);
    mockSigner.disconnect.mockRejectedValueOnce(new Error('gone'));
    await expect(closeMultisigTransport(mockSigner)).resolves.toBeUndefined();
  });
});

describe('the key of a device for a 2-of-3 wallet', () => {
  const key = { fingerprint: 'f23a9c01', path: "m/48'/0'/0'/2'", xpub: XPUB };

  it('passes on a public BIP-48 account key', () => {
    expect(multisigAccountKey(key)).toBe(key);
    const test = { ...key, path: "m/48'/1'/3'/2'", xpub: TPUB };
    expect(multisigAccountKey(test)).toBe(test);
  });

  it.each([
    ['no key', undefined],
    ['a private key', { ...key, xpub: XPRV }],
    ['a key with anything after it', { ...key, xpub: `${XPUB}1` }],
    ['a key in another spelling', { ...key, xpub: ` ${XPUB}` }],
    ['a fingerprint in capitals', { ...key, fingerprint: 'F23A9C01' }],
    ['the account of another kind of wallet', { ...key, path: "m/84'/0'/0'" }],
    ['the account of another script type', { ...key, path: "m/48'/0'/0'/1'" }],
  ])('refuses %s', (_name, answered) => {
    expect(() => multisigAccountKey(answered)).toThrow(NOT_A_PUBLIC_ACCOUNT);
  });
});
