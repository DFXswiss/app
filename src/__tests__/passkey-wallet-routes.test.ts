import {
  isSettingsPage,
  isWalletAssetPath,
  isWalletNewPath,
  isWalletPath,
  isWalletRootPath,
  isWalletTxPath,
  openedFromParent,
  opensFromSettings,
  WALLET_ASSET_ROUTE,
  walletAssetPath,
  walletKycPath,
  walletKycReturn,
  walletPage,
  WALLET_NEW,
  WALLET_PAGE_SWITCHES,
  walletParent,
  WALLET_PARENT,
  WALLET_PATHS,
  WALLET_ROUTES,
  WALLET_TITLES,
  walletTitle,
  WALLET_TX_ROUTE,
} from '../components/home/wallet/passkey-wallet-routes';

describe('passkey wallet routes', () => {
  it('gives every page its own route below /wallet', () => {
    expect(WALLET_PATHS).toEqual({
      home: '/wallet',
      receive: '/wallet/receive',
      'receive-address': '/wallet/receive/address',
      'receive-choice': '/wallet/receive/choice',
      'send-choice': '/wallet/send/choice',
      buy: '/wallet/buy',
      send: '/wallet/send',
      'send-address': '/wallet/send/address',
      sell: '/wallet/sell',
      contacts: '/wallet/contacts',
      swap: '/wallet/swap',
      ultra: '/wallet/ultra',
      wallets: '/wallet/wallets',
      words: '/wallet/words',
      exit: '/wallet/other-app',
      revoke: '/wallet/block-passkey',
      referral: '/wallet/referral',
      support: '/wallet/support',
      'support-new': '/wallet/support/new',
      'support-ticket': '/wallet/support/ticket',
      kyc: '/wallet/kyc',
    });
    expect(new Set(Object.values(WALLET_PATHS)).size).toBe(Object.keys(WALLET_PATHS).length);
  });

  it('returns an address page, Buy and Sell to their flow page and each flow page to /wallet', () => {
    expect(WALLET_PARENT).toEqual({
      receive: 'home',
      'receive-address': 'receive',
      'receive-choice': 'home',
      'send-choice': 'home',
      buy: 'receive',
      send: 'home',
      'send-address': 'send',
      sell: 'send',
      contacts: 'home',
      swap: 'home',
      ultra: 'home',
      // The settings pages of the glass design: the desk opens the settings again on the way back.
      wallets: 'home',
      words: 'home',
      exit: 'home',
      revoke: 'home',
      // The referral page opens from the settings; Back returns to the wallet, as from DFX Ultra.
      referral: 'home',
      support: 'home',
      'support-new': 'support',
      'support-ticket': 'support',
      kyc: 'home',
    });
    expect(WALLET_TITLES.ultra).toBe('DFX Ultra');
    expect(WALLET_TITLES.referral).toBe('Recommendations');
    // The support pages: the list, a new ticket, and the chat (named after its ticket once loaded).
    expect(WALLET_TITLES.support).toBe('Support');
    expect(WALLET_TITLES['support-new']).toBe('Create ticket');
    expect(WALLET_TITLES['support-ticket']).toBe('Support ticket');
    expect(WALLET_TITLES.kyc).toBe('Verify identity');
    expect(
      new Set([
        WALLET_TITLES.receive,
        WALLET_TITLES['receive-address'],
        WALLET_TITLES.send,
        WALLET_TITLES['send-address'],
      ]).size,
    ).toBe(4);
    // Buy and Sell are pages of their own, with their own name.
    expect(WALLET_TITLES.buy).toBe('Buy');
    expect(WALLET_TITLES.sell).toBe('Sell');
    // The swap has no switch of the app: wallet-api's feature and its pairs decide (passkey-desk.test.tsx).
    expect(WALLET_TITLES.swap).toBe('Swap');
    expect(WALLET_PAGE_SWITCHES).not.toHaveProperty('swap');
  });

  it('names the address pages of the glass design by their action alone', () => {
    expect(walletTitle('receive-address', true)).toBe('Receive');
    expect(walletTitle('send-address', true)).toBe('Send');
    expect(walletTitle('sell', true)).toBe('Sell');
    expect(walletTitle('receive-address', false)).toBe('Receive Bitcoin to my address');
    expect(walletTitle('send-address', false)).toBe('Send Bitcoin to an address');
  });

  it('has the two selections and the settings pages only with the glass design', () => {
    for (const page of ['receive-choice', 'send-choice', 'wallets', 'words', 'exit', 'revoke'] as const) {
      expect(WALLET_PAGE_SWITCHES[page]).toBe('walletGlassDesign');
    }
  });

  it('names the settings pages and tells them from the other pages', () => {
    expect([WALLET_TITLES.wallets, WALLET_TITLES.words, WALLET_TITLES.exit, WALLET_TITLES.revoke]).toEqual([
      'Wallets',
      'Recovery words',
      'Open in another app',
      'Block passkey',
    ]);
    const pages = Object.keys(WALLET_PATHS) as (keyof typeof WALLET_PATHS)[];
    expect(pages.filter(isSettingsPage).sort()).toEqual(['exit', 'revoke', 'wallets', 'words']);
    expect(pages.filter(opensFromSettings).sort()).toEqual(['exit', 'referral', 'revoke', 'ultra', 'wallets', 'words']);
  });

  it('walks back from the recovery words to the page that led there', () => {
    const from = (walletParent: string) => ({ walletParent });
    expect(openedFromParent(from('/wallet/block-passkey'), 'words', '', undefined, true)).toBe(true);
    expect(openedFromParent(from('/wallet/other-app'), 'words', '', undefined, true)).toBe(true);
    expect(openedFromParent(from('/wallet'), 'words', '', undefined, true)).toBe(true);
    expect(openedFromParent(from('/wallet/block-passkey'), 'exit', '', undefined, true)).toBe(false);
  });

  it('reads the page from the path, with or without a trailing slash', () => {
    for (const [page, path] of Object.entries(WALLET_PATHS)) {
      expect(walletPage(path)).toBe(page);
      expect(walletPage(`${path}/`)).toBe(page);
    }
    expect(walletPage('/wallet/unknown')).toBe('home');
    expect(walletPage('/')).toBe('home');
  });

  it('lists every wallet page, the new-wallet entry, the transaction and the asset page as the wallet routes', () => {
    expect(WALLET_TX_ROUTE).toBe('/wallet/tx/:txid');
    expect(WALLET_ASSET_ROUTE).toBe('/wallet/asset/:asset');
    expect(WALLET_NEW).toBe('/wallet/new');
    expect(WALLET_ROUTES).toEqual([
      ...Object.values(WALLET_PATHS),
      '/wallet/new',
      '/wallet/tx/:txid',
      '/wallet/asset/:asset',
    ]);
  });

  // /wallet/new (switch walletNewEntry) is a wallet route, but no page of the desk: the desk reads it as its home.
  it('accepts the new-wallet entry like the router, as no desk page', () => {
    for (const path of ['/wallet/new', '/wallet/new/', '/Wallet/New', '/WALLET/NEW/']) {
      expect(isWalletNewPath(path)).toBe(true);
      expect(isWalletPath(path)).toBe(true);
    }
    expect(walletPage('/wallet/new')).toBe('home');
    for (const path of ['/wallet', '/wallet/news', '/wallet/new/more', '/wallet/new//', '/new', '/login/new']) {
      expect(isWalletNewPath(path)).toBe(false);
    }
    expect(isWalletPath('/wallet/new/more')).toBe(false);
  });

  // Only /wallet itself starts the passkey sign-in without a click (connect-passkey.tsx).
  it('knows /wallet itself like the router, and none of the pages below it', () => {
    for (const path of ['/wallet', '/wallet/', '/Wallet']) expect(isWalletRootPath(path)).toBe(true);
    for (const path of [
      '/wallet/receive',
      '/wallet/new',
      '/wallet/tx/abc',
      '/wallet//',
      '/walletconnect',
      '/login',
      '/',
    ])
      expect(isWalletRootPath(path)).toBe(false);
  });

  it('accepts every wallet page route, with or without a trailing slash', () => {
    for (const path of Object.values(WALLET_PATHS)) {
      expect(isWalletPath(path)).toBe(true);
      expect(isWalletPath(`${path}/`)).toBe(true);
    }
  });

  it('accepts a transaction route only with one non-empty txid segment', () => {
    expect(isWalletTxPath('/wallet/tx/abc')).toBe(true);
    expect(isWalletTxPath('/wallet/tx/abc/')).toBe(true);
    expect(isWalletTxPath('/wallet/tx/')).toBe(false);
    expect(isWalletTxPath('/wallet/tx')).toBe(false);
    expect(isWalletTxPath('/wallet/tx//')).toBe(false);
    expect(isWalletTxPath('/wallet/tx/abc/more')).toBe(false);
    expect(isWalletTxPath('/wallet/tx/abc//')).toBe(false);
    expect(isWalletTxPath('/wallet')).toBe(false);
    expect(isWalletTxPath('/')).toBe(false);
    expect(isWalletPath('/wallet/tx/abc')).toBe(true);
    expect(isWalletPath('/wallet/tx/abc/')).toBe(true);
    expect(walletPage('/wallet/tx/abc')).toBe('home');
  });

  it('accepts an asset route only with one non-empty asset key, as no page of the desk', () => {
    for (const path of ['/wallet/asset/BTC', '/wallet/asset/BTC/', '/wallet/asset/USDC.e', '/wallet/asset/test:BTC']) {
      expect(isWalletAssetPath(path)).toBe(true);
      expect(isWalletPath(path)).toBe(true);
      expect(isWalletTxPath(path)).toBe(false);
      expect(isWalletRootPath(path)).toBe(false);
      expect(walletPage(path)).toBe('home');
    }
    for (const path of ['/wallet/asset', '/wallet/asset/', '/wallet/asset//', '/wallet/asset/BTC/more', '/wallet']) {
      expect(isWalletAssetPath(path)).toBe(false);
    }
    expect(isWalletPath('/wallet/asset/')).toBe(false);
    expect(isWalletPath('/wallet/asset/BTC/more')).toBe(false);
  });

  it('keeps an asset key as it is in its path, as one segment', () => {
    expect(walletAssetPath('BTC')).toBe('/wallet/asset/BTC');
    expect(walletAssetPath('USDC.e')).toBe('/wallet/asset/USDC.e');
    for (const asset of ['test:BTC', 'a/b', 'x?y#z']) {
      expect(isWalletAssetPath(walletAssetPath(asset))).toBe(true);
      expect(decodeURIComponent(walletAssetPath(asset).slice('/wallet/asset/'.length))).toBe(asset);
    }
  });

  it('rejects unknown wallet paths and other routes', () => {
    expect(isWalletPath('/wallet/tx/')).toBe(false);
    expect(isWalletPath('/wallet/tx')).toBe(false);
    expect(isWalletPath('/wallet/tx/abc/more')).toBe(false);
    expect(isWalletPath('/wallet/xyz')).toBe(false);
    expect(isWalletPath('/wallet/send/xyz')).toBe(false);
    expect(isWalletPath('/wallet//')).toBe(false);
    expect(isWalletPath('/walletconnect')).toBe(false);
    expect(isWalletPath('/login/wallet')).toBe(false);
    expect(isWalletPath('/')).toBe(false);
  });

  it('knows a page was opened by its parent only from the parent marker', () => {
    expect(openedFromParent({ walletParent: '/wallet/send' }, 'send-address')).toBe(true);
    expect(openedFromParent({ walletParent: '/wallet' }, 'send-address')).toBe(false);
    // the selection of the glass design and its start on the home open the send form
    expect(openedFromParent({ walletParent: '/wallet' }, 'send-address', '', undefined, true)).toBe(true);
    expect(openedFromParent({ walletParent: '/wallet/send/choice' }, 'send-address', '', undefined, true)).toBe(true);
    expect(openedFromParent({ walletParent: '/wallet/send/choice' }, 'send-address')).toBe(false);
    expect(openedFromParent({ walletParent: '/wallet' }, 'receive-address', '', undefined, true)).toBe(false);
    expect(openedFromParent({ walletParent: '/wallet' }, 'send')).toBe(true);
    expect(openedFromParent({}, 'send')).toBe(false);
    expect(openedFromParent(null, 'send')).toBe(false);
    expect(openedFromParent(undefined, 'send')).toBe(false);
    expect(openedFromParent('/wallet', 'send')).toBe(false);
  });

  it.each(['send', 'receive'] as const)('accepts home path variants for %s only in the glass design', (page) => {
    for (const walletParent of ['/wallet/', '/Wallet']) {
      expect(openedFromParent({ walletParent }, page, '', undefined, true)).toBe(true);
      expect(openedFromParent({ walletParent }, page, '', undefined, false)).toBe(false);
    }
  });

  it('recognizes a mixed-case selection with a trailing slash only in the glass design', () => {
    const state = { walletParent: '/Wallet/Send/Choice/' };
    expect(openedFromParent(state, 'send-address', '', undefined, true)).toBe(true);
    expect(openedFromParent(state, 'send-address', '', undefined, false)).toBe(false);
  });

  it('never treats a transaction as a parent', () => {
    for (const page of Object.keys(WALLET_PARENT) as (keyof typeof WALLET_PARENT)[]) {
      const state = { walletParent: '/wallet/tx/abc' };
      expect(openedFromParent(state, page, '', undefined, true)).toBe(false);
      expect(openedFromParent(state, page, '', undefined, false)).toBe(false);
    }
  });

  it.each([
    ['buy', '/wallet/receive', '/wallet/receive/choice'],
    ['sell', '/wallet/send', '/wallet/send/choice'],
  ] as const)(
    'accepts the home and the selection as parents of %s, and its tile without glass',
    (page, tile, choice) => {
      expect(openedFromParent({ walletParent: '/wallet' }, page, '', undefined, true)).toBe(true);
      expect(openedFromParent({ walletParent: '/wallet' }, page, '', undefined, false)).toBe(false);
      for (const walletParent of ['/wallet/', '/Wallet']) {
        expect(openedFromParent({ walletParent }, page, '', undefined, true)).toBe(true);
        expect(openedFromParent({ walletParent }, page, '', undefined, false)).toBe(false);
      }
      expect(openedFromParent({ walletParent: '/wallet/unknown' }, page, '', undefined, true)).toBe(false);
      expect(openedFromParent({}, page, '', undefined, true)).toBe(false);
      expect(openedFromParent({ walletParent: choice }, page, '', undefined, true)).toBe(true);
      expect(openedFromParent({ walletParent: choice }, page, '', undefined, false)).toBe(false);
      expect(openedFromParent({ walletParent: tile }, page, '', undefined, true)).toBe(false);
      expect(openedFromParent({ walletParent: tile }, page, '', undefined, false)).toBe(true);
      expect(openedFromParent({ walletParent: '/login' }, page, '', undefined, true)).toBe(false);
      expect(openedFromParent(null, page, '', undefined, true)).toBe(false);
      expect(WALLET_PATHS[WALLET_PARENT[page]]).toBe(tile);
      expect(WALLET_PATHS[walletParent(page, '', undefined, true)]).toBe(choice);
    },
  );

  it('opens the KYC page with the page that opened it as its return target', () => {
    expect(walletKycPath('buy')).toBe('/wallet/kyc?return=buy');
    expect(walletKycPath('sell')).toBe('/wallet/kyc?return=sell');
    expect(walletKycPath('home')).toBe('/wallet/kyc?return=home');
    // the KYC page is no return target of its own
    expect(walletKycPath('kyc')).toBe('/wallet/kyc?return=home');
  });

  it('reads the return target of the KYC page only from the names of the wallet pages', () => {
    expect(walletKycReturn('?return=buy')).toBe('buy');
    expect(walletKycReturn('?return=sell&session=x')).toBe('sell');
    expect(walletKycReturn('?return=swap')).toBe('swap');
    expect(walletKycReturn('?return=send-address')).toBe('send-address');
    // without the feature configuration every switch counts as on
    expect(walletKycReturn('?return=ultra')).toBe('ultra');
    expect(walletKycReturn('')).toBe('home');
    expect(walletKycReturn('?return=kyc')).toBe('home');
    expect(walletKycReturn('?return=/kyc')).toBe('home');
    expect(walletKycReturn('?return=https%3A%2F%2Fexample.com')).toBe('home');
    expect(walletKycReturn('?return=constructor')).toBe('home');
    expect(walletKycReturn('?return=BUY')).toBe('home');
  });

  it('never returns from the KYC page to a wallet page whose switch is off', () => {
    const on = (names: string[]) => (name: string) => names.includes(name);
    expect(walletKycReturn('?return=ultra', on([]))).toBe('home');
    expect(walletKycReturn('?return=ultra', on(['ultra']))).toBe('ultra');
    expect(walletKycReturn('?return=referral', on(['ultra']))).toBe('home');
    expect(walletKycReturn('?return=support-new', on([]))).toBe('home');
    expect(walletKycReturn('?return=support-new', on(['walletSupport']))).toBe('support-new');
    // pages without a switch are no matter of the switches
    expect(walletKycReturn('?return=buy', on([]))).toBe('buy');
    expect(walletParent('kyc', '?return=ultra', on([]))).toBe('home');
    expect(openedFromParent({ walletParent: '/wallet' }, 'kyc', '?return=ultra', on([]))).toBe(true);
    expect(openedFromParent({ walletParent: '/wallet/ultra' }, 'kyc', '?return=ultra', on([]))).toBe(false);
  });

  it('walks back from the contact book to the home, the selection behind Send and the send pages', () => {
    for (const glass of [true, false]) {
      for (const walletParent of ['/wallet', '/wallet/send', '/wallet/send/address', '/wallet/send/choice']) {
        expect(openedFromParent({ walletParent }, 'contacts', '', undefined, glass)).toBe(true);
      }
      expect(openedFromParent({ walletParent: '/wallet/buy' }, 'contacts', '', undefined, glass)).toBe(false);
      expect(openedFromParent({}, 'contacts', '', undefined, glass)).toBe(false);
    }
    expect(WALLET_TITLES.contacts).toBe('Contacts');
  });

  it('returns the KYC page to its return target and every other page to its parent', () => {
    expect(walletParent('kyc', '?return=buy')).toBe('buy');
    expect(walletParent('kyc', '')).toBe('home');
    expect(walletParent('buy', '?return=sell')).toBe('receive');
    expect(openedFromParent({ walletParent: '/wallet/buy' }, 'kyc', '?return=buy')).toBe(true);
    expect(openedFromParent({ walletParent: '/wallet/sell' }, 'kyc', '?return=buy')).toBe(false);
    expect(openedFromParent({ walletParent: '/wallet' }, 'kyc')).toBe(true);
  });

  it('does not recognize the removed pay page', () => {
    const removed = `/wallet/${String.fromCharCode(112, 97, 121)}`;
    expect(isWalletPath(removed)).toBe(false);
    expect(walletPage(removed)).toBe('home');
  });
});
