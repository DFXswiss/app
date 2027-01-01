import { webWalletType } from '../util/wallet-type-capability.util';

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
