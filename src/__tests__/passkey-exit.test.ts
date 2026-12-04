// The wallet bundle is ESM and is mocked like in the other passkey specs. The descriptor and its BIP-380
// checksum are tested against the BIP-84 vector in DFXswiss/packages (packages/wallet descriptor.test.ts); here
// the app only puts the key ring's public data together.
const mockDescriptor = jest.fn();
const mockSegwitKey = jest.fn();
jest.mock('@dfx.swiss/wallet', () => ({
  bitcoinAccountDescriptor: (keys: unknown) => mockDescriptor(keys),
  bitcoinSegwitAccountKey: (keys: unknown) => mockSegwitKey(keys),
}));

import type { KeyRing } from '@dfx.swiss/wallet';
import { EVM_EXIT_PATH, exitDetails, exitGuideUrl } from '../components/home/wallet/passkey-exit';

const XPUB =
  'xpub6CatWdiZiodmUeTDp8LT5or8nmbKNcuyvz7WyksVFkKB4RHwCD3XyuvPEbvqAQY3rAPshWcMLoP2fMFMKHPJ4ZeZXYVUhLv1VMrjPC7PW6V';
const KEY = `[73c5da0a/84h/0h/0h]${XPUB}`;
const ZPUB =
  'zpub6rFR7y4Q2AijBEqTUquhVz398htDFrtymD9xYYfG1m4wAcvPhXNfE3EfH1r1ADqtfSdVCToUG868RvUUkgDKf31mGDtKsAYz2oz2AGutZYs';

function ring() {
  return {
    bitcoinAccount: jest.fn(() => ({ path: "m/84'/0'/0'", xpub: XPUB, fingerprint: '73c5da0a' })),
    bitcoinAddress: jest.fn((chain: number, index: number) => ({
      address: chain === 0 && index === 0 ? 'bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu' : 'bc1qother',
    })),
    mnemonic: jest.fn(),
  };
}

describe('exitDetails', () => {
  beforeEach(() => {
    mockDescriptor.mockReset();
    mockDescriptor.mockReturnValue({
      multipath: `wpkh(${KEY}/<0;1>/*)#qf45pmyh`,
      receive: `wpkh(${KEY}/0/*)#afwvtk2s`,
      change: `wpkh(${KEY}/1/*)#vatdkr6g`,
    });
    mockSegwitKey.mockReset();
    mockSegwitKey.mockReturnValue(ZPUB);
  });

  it('puts the restore settings and the watch-only data of the key ring together', () => {
    const keys = ring();
    expect(exitDetails(keys as unknown as KeyRing)).toEqual({
      path: "m/84'/0'/0'",
      fingerprint: '73c5da0a',
      xpub: XPUB,
      zpub: ZPUB,
      firstAddress: 'bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu',
      multipath: `wpkh(${KEY}/<0;1>/*)#qf45pmyh`,
      receive: `wpkh(${KEY}/0/*)#afwvtk2s`,
      change: `wpkh(${KEY}/1/*)#vatdkr6g`,
    });
    // The first receive address is index 0 of the receive chain; the descriptor comes from the package.
    expect(keys.bitcoinAddress).toHaveBeenCalledWith(0, 0);
    expect(mockDescriptor).toHaveBeenCalledWith(keys);
    expect(mockSegwitKey).toHaveBeenCalledWith(keys);
    // No secret is read.
    expect(keys.mnemonic).not.toHaveBeenCalled();
  });

  it('names the MetaMask EVM path', () => {
    expect(EVM_EXIT_PATH).toBe("m/44'/60'/0'/0/i");
  });
});

describe('exitGuideUrl', () => {
  it('opens the guide in the app language when docs.dfx.swiss has it', () => {
    expect(exitGuideUrl('DE')).toBe('https://docs.dfx.swiss/de/wallet-exit.html');
    expect(exitGuideUrl('FR')).toBe('https://docs.dfx.swiss/fr/wallet-exit.html');
    expect(exitGuideUrl('IT')).toBe('https://docs.dfx.swiss/it/wallet-exit.html');
    expect(exitGuideUrl('en')).toBe('https://docs.dfx.swiss/en/wallet-exit.html');
  });

  it('falls back to English for another or no language', () => {
    expect(exitGuideUrl('ES')).toBe('https://docs.dfx.swiss/en/wallet-exit.html');
    expect(exitGuideUrl(undefined)).toBe('https://docs.dfx.swiss/en/wallet-exit.html');
  });
});
