import {
  isWalletPath,
  openedFromParent,
  walletPage,
  WALLET_PARENT,
  WALLET_PATHS,
  WALLET_TITLES,
} from '../components/home/wallet/passkey-wallet-routes';

describe('passkey wallet routes', () => {
  it('gives every page its own route below /wallet', () => {
    expect(WALLET_PATHS).toEqual({
      home: '/wallet',
      receive: '/wallet/receive',
      'receive-address': '/wallet/receive/address',
      buy: '/wallet/buy',
      send: '/wallet/send',
      'send-address': '/wallet/send/address',
      pay: '/wallet/pay',
      sell: '/wallet/sell',
    });
    expect(new Set(Object.values(WALLET_PATHS)).size).toBe(Object.keys(WALLET_PATHS).length);
  });

  it('returns each flow to its choice page and each choice page to /wallet', () => {
    expect(WALLET_PARENT).toEqual({
      receive: 'home',
      'receive-address': 'receive',
      buy: 'receive',
      send: 'home',
      'send-address': 'send',
      pay: 'send',
      sell: 'send',
    });
    // Distinct titles, so every page names itself differently in the document title.
    expect(new Set(Object.values(WALLET_TITLES)).size).toBe(Object.keys(WALLET_TITLES).length);
  });

  it('reads the page from the path, with or without a trailing slash', () => {
    for (const [page, path] of Object.entries(WALLET_PATHS)) {
      expect(walletPage(path)).toBe(page);
      expect(walletPage(`${path}/`)).toBe(page);
    }
    expect(walletPage('/wallet/unknown')).toBe('home');
    expect(walletPage('/')).toBe('home');
  });

  it('tells wallet paths from other routes', () => {
    expect(isWalletPath('/wallet')).toBe(true);
    expect(isWalletPath('/wallet/')).toBe(true);
    expect(isWalletPath('/wallet/send/address')).toBe(true);
    expect(isWalletPath('/wallet/tx/abc')).toBe(true);
    expect(isWalletPath('/walletconnect')).toBe(false);
    expect(isWalletPath('/login/wallet')).toBe(false);
    expect(isWalletPath('/')).toBe(false);
  });

  it('knows a page was opened by its parent only from the parent marker', () => {
    expect(openedFromParent({ walletParent: '/wallet/send' }, 'pay')).toBe(true);
    expect(openedFromParent({ walletParent: '/wallet' }, 'pay')).toBe(false);
    expect(openedFromParent({ walletParent: '/wallet' }, 'send')).toBe(true);
    expect(openedFromParent({}, 'send')).toBe(false);
    expect(openedFromParent(null, 'send')).toBe(false);
    expect(openedFromParent(undefined, 'send')).toBe(false);
    expect(openedFromParent('/wallet', 'send')).toBe(false);
  });
});
