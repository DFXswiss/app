import { takesWalletProof, webWalletType } from '../util/wallet-type-capability.util';

describe('takesWalletProof', () => {
  it('is true while the DFX API signals it', () => {
    expect(takesWalletProof({ message: 'sign this', webWalletProof: true })).toBe(true);
  });

  it.each([
    ['false', { webWalletProof: false }],
    ['no field', { message: 'sign this', walletTypes: ['WebWallet'] }],
    ['null', { webWalletProof: null }],
    ['a text', { webWalletProof: 'true' }],
    ['a number', { webWalletProof: 1 }],
    ['an object', { webWalletProof: {} }],
    ['no answer', undefined],
  ])('is false for %s', (_name, signInfo) => {
    expect(takesWalletProof(signInfo)).toBe(false);
  });
});

describe('webWalletType', () => {
  it('is the wallet type of the web wallet while the DFX API names it', () => {
    expect(webWalletType({ message: 'sign this', walletTypes: ['MetaMask', 'WebWallet'] })).toBe('WebWallet');
  });

  it.each([
    ['a list without it', { walletTypes: ['MetaMask', 'DfxTaro'] }],
    ['an empty list', { walletTypes: [] }],
    ['no list', { message: 'sign this' }],
    ['null', { walletTypes: null }],
    ['a text', { walletTypes: 'WebWallet' }],
    ['an object', { walletTypes: { WebWallet: true } }],
    ['no answer', undefined],
  ])('is none for %s', (_name, signInfo) => {
    expect(webWalletType(signInfo)).toBeUndefined();
  });
});
