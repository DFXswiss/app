jest.mock('@dfx.swiss/react/dist/definitions/auth', () => ({
  AuthWalletType: {
    METAMASK: 'MetaMask',
    LEDGER: 'Ledger',
    BIT_BOX: 'BitBox',
    TREZOR: 'Trezor',
    CLI: 'Cli',
    DFX_TARO: 'DfxTaro',
    WALLET_CONNECT: 'WalletConnect',
    PHANTOM: 'Phantom',
    TRUST: 'Trust',
    TRON_LINK: 'TronLink',
    RABBY: 'Rabby',
    WALLET_BROWSER: 'WalletBrowser',
  },
}));

jest.mock('@dfx.swiss/react', () => ({
  Blockchain: {
    ARBITRUM: 'Arbitrum',
    ARKADE: 'Arkade',
    ARWEAVE: 'Arweave',
    BASE: 'Base',
    BINANCE_SMART_CHAIN: 'Bsc',
    BITCOIN: 'Bitcoin',
    CARDANO: 'Cardano',
    CITREA: 'Citrea',
    CITREA_TESTNET: 'CitreaTestnet',
    ETHEREUM: 'Ethereum',
    FIRO: 'Firo',
    GNOSIS: 'Gnosis',
    HAQQ: 'Haqq',
    INTERNET_COMPUTER: 'Icp',
    LIGHTNING: 'Lightning',
    MONERO: 'Monero',
    OPTIMISM: 'Optimism',
    POLYGON: 'Polygon',
    SEPOLIA: 'Sepolia',
    SOLANA: 'Solana',
    SPARK: 'Spark',
    TRON: 'Tron',
    ZANO: 'Zano',
  },
  Language: {},
  Utils: { isJwt: () => false },
  useApiSession: () => ({ updateSession: () => undefined }),
  useAuth: () => ({ getSignMessage: () => undefined }),
  useSessionContext: () => ({
    isInitialized: false,
    isLoggedIn: false,
    logout: () => undefined,
    authenticate: () => undefined,
  }),
  useUserContext: () => ({ addSpecialCode: () => undefined, reloadUser: () => undefined }),
}));

const mockSetParams = jest.fn();
const mockSetRedirectPath = jest.fn();

const mockState: { language: { symbol: string } | undefined; enabled: Set<string>; testNetwork: boolean } = {
  language: { symbol: 'DE' },
  enabled: new Set<string>(),
  testNetwork: false,
};

jest.mock('../util/test-network', () => ({
  isTestNetwork: () => mockState.testNetwork,
}));

jest.mock('../hooks/wallets/metamask.hook', () => ({
  WalletType: { META_MASK: 'MetaMask', RABBY: 'Rabby', IN_APP_BROWSER: 'InAppBrowser' },
  useMetaMask: () => ({ getWalletType: () => undefined }),
}));

jest.mock('../hooks/store.hook', () => ({
  useStore: () => ({
    activeWallet: { get: () => undefined, set: () => undefined, remove: () => undefined },
  }),
}));

jest.mock('../contexts/balance.context', () => ({
  useBalanceContext: () => ({ readBalances: () => undefined }),
}));

jest.mock('browser-lang', () => ({
  __esModule: true,
  default: () => 'en',
}));

jest.mock('jwt-decode', () => ({
  jwtDecode: () => ({}),
}));

jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({ language: mockState.language }),
}));

jest.mock('../hooks/feature-flag.hook', () => ({
  useFeatureFlags: () => ({
    isEnabled: (feature: string) => mockState.enabled.has(feature),
  }),
}));

jest.mock('../hooks/app-params.hook', () => ({
  useAppParams: () => ({ setParams: mockSetParams }),
}));

jest.mock('../contexts/app-handling.context', () => ({
  useAppHandlingContext: () => ({ setRedirectPath: mockSetRedirectPath }),
}));

import { Blockchain } from '@dfx.swiss/react';
import { renderHook } from '@testing-library/react';
import { FeatureTree } from '../config/feature-tree';
import type { AppParams } from '../contexts/app-handling.context';
import { WalletType } from '../contexts/wallet.context';
import { isWallet, Page, Tile, useFeatureTree, WalletTile } from '../hooks/feature-tree.hook';

function definedPage(page: Page | undefined): Page {
  if (!page) throw new Error('expected a page');
  return page;
}

describe('FeatureTree', () => {
  it('gates the login-with-passkey tile behind the passkey feature', () => {
    const login = FeatureTree.find((page) => page.id === 'login');
    expect(login).toBeDefined();
    const passkey = login?.tiles.find((tile) => tile.id === 'login-with-passkey');
    expect(passkey).toEqual(
      expect.objectContaining({ id: 'login-with-passkey', feature: 'passkey', img: '/images/login-passkey.jpg' }),
    );
  });

  it('ends the home toolbox with a passkey-gated Wallet tile that links to /wallet', () => {
    const home = FeatureTree.find((page) => page.id === 'home');
    expect(home?.tiles.map((tile) => tile.id)).toEqual(['buy', 'sell', 'swap', 'wallet']);
    expect(home?.tiles[3]).toEqual({
      id: 'wallet',
      img: '/images/wallet.jpg',
      title: 'Wallet',
      feature: 'passkey',
      link: '/wallet',
    });
  });

  it('opens the wallet selection with a DFX Wallet tile that links to /wallet', () => {
    const wallets = FeatureTree.find((page) => page.id === 'wallets');
    expect(wallets?.tiles[0]).toEqual({
      id: 'dfx-passkey-wallet',
      img: '/images/wallet.jpg',
      title: 'DFX Wallet',
      feature: 'passkey',
      openOnTestNetwork: true,
      link: '/wallet',
      walletType: WalletType.PASSKEY,
    });
    expect(wallets?.tiles.slice(1, 3).map((tile) => tile.id)).toEqual(['metamask', 'hw-wallet']);
  });

  it('no longer offers the DFX Bitcoin app in the shared wallet selection', () => {
    const wallets = FeatureTree.find((page) => page.id === 'wallets');
    expect(wallets?.tiles.map((tile) => tile.id)).not.toContain('dfx-wallet');
    expect(wallets?.tiles.map((tile) => tile.img)).not.toContain('bitcoinapp');
  });

  it('resolves every tile list that points at the wallet selection', () => {
    const walletIds = FeatureTree.find((page) => page.id === 'wallets')?.tiles.map((tile) => tile.id) ?? [];
    const lists = FeatureTree.flatMap((page) => page.tiles)
      .filter((tile) => tile.next?.page === 'wallets' && tile.next.tiles)
      .map((tile) => tile.next?.tiles ?? []);

    expect(lists.length).toBeGreaterThan(0);
    for (const list of lists) {
      expect(list.length).toBeGreaterThan(0);
      for (const id of list) expect(walletIds).toContain(id);
    }
  });

  it('puts the DFX Wallet first in the Bitcoin buy and sell wallet lists', () => {
    for (const pageId of ['buy', 'sell']) {
      const bitcoin = FeatureTree.find((page) => page.id === pageId)?.tiles.find((tile) => tile.id === 'bitcoin');
      expect(bitcoin?.next?.tiles).toEqual(['dfx-passkey-wallet', 'hw-wallet', 'cli']);
    }
  });

  it('has no Alby tile, page, image or wallet anywhere', () => {
    expect(FeatureTree.map((page) => page.id)).not.toContain('albyonly');
    for (const page of FeatureTree) {
      expect(JSON.stringify(page).toLowerCase()).not.toContain('alby');
      for (const tile of page.tiles) {
        if (tile.wallet && typeof tile.wallet !== 'function') expect(tile.wallet.type).not.toBe('Alby');
      }
    }
  });

  it('resolves every functional wallet selector for each blockchain and for undefined', () => {
    for (const page of FeatureTree) {
      for (const tile of page.tiles) {
        if (typeof tile.wallet !== 'function') continue;
        const select = tile.wallet;
        for (const chain of Object.values(Blockchain)) {
          const wallet = select({ blockchain: chain } as AppParams);
          expect(typeof wallet.type).toBe('string');
        }
        const unset = select({ blockchain: undefined } as AppParams);
        expect(typeof unset.type).toBe('string');
      }
    }
  });
});

describe('isWallet', () => {
  it('is true for a tile with a wallet and false otherwise', () => {
    expect(isWallet({ id: 'with', img: 'w', wallet: { type: WalletType.MAIL } } as Tile)).toBe(true);
    expect(isWallet({ id: 'next', img: 'n', next: { page: 'home' } } as Tile)).toBe(false);
    expect(isWallet(null as unknown as Tile)).toBe(false);
    expect(isWallet(undefined as unknown as Tile)).toBe(false);
    expect(isWallet({ id: 'null-wallet', img: 'n', wallet: null } as unknown as Tile)).toBe(false);
  });
});

describe('useFeatureTree', () => {
  beforeEach(() => {
    mockSetParams.mockClear();
    mockSetRedirectPath.mockClear();
    mockState.language = { symbol: 'DE' };
    mockState.enabled = new Set<string>();
    mockState.testNetwork = false;
  });

  it('shows the DFX Wallet on PRD only with the passkey flag', () => {
    const { result } = renderHook(() => useFeatureTree());

    const withoutFlag = definedPage(result.current.getPage('wallets')).tiles.map((tile) => tile.id);
    expect(withoutFlag).not.toContain('dfx-passkey-wallet');
    expect(withoutFlag.slice(0, 2)).toEqual(['metamask', 'hw-wallet']);

    mockState.enabled.add('passkey');
    const withFlag = definedPage(result.current.getPage('wallets'));
    expect(withFlag.tiles[0]).toEqual(
      expect.objectContaining({ id: 'dfx-passkey-wallet', img: '/images/wallet.jpg', link: '/wallet' }),
    );
  });

  it('always shows the DFX Wallet on a test network host, also in a restricted list', () => {
    mockState.testNetwork = true;
    const { result } = renderHook(() => useFeatureTree());

    const page = definedPage(result.current.getPage('wallets'));
    expect(page.tiles[0].id).toBe('dfx-passkey-wallet');
    expect(page.tiles[1].img).toBe('https://dfx.swiss/images/app/metamaskrabby_de.jpg');

    const bitcoin = definedPage(result.current.getPage('wallets', ['dfx-passkey-wallet', 'hw-wallet', 'cli']));
    expect(bitcoin.tiles.map((tile) => tile.id)).toEqual(['dfx-passkey-wallet', 'hw-wallet', 'cli']);
  });

  it('keeps flag-only tiles hidden on a test network host without the flag', () => {
    mockState.testNetwork = true;
    const { result } = renderHook(() => useFeatureTree());

    expect(definedPage(result.current.getPage('home')).tiles.map((tile) => tile.id)).toEqual(['buy', 'sell', 'swap']);
    expect(definedPage(result.current.getPage('login')).tiles.map((tile) => tile.id)).not.toContain(
      'login-with-passkey',
    );
  });

  it('returns undefined from getPage when language is missing', () => {
    mockState.language = undefined;
    const { result } = renderHook(() => useFeatureTree());
    expect(result.current.getPage('login')).toBeUndefined();
  });

  it('builds login image URLs with known language symbols and falls back to EN', () => {
    for (const symbol of ['EN', 'DE', 'IT', 'FR']) {
      mockState.language = { symbol };
      const { result, unmount } = renderHook(() => useFeatureTree());
      const page = definedPage(result.current.getPage('login'));
      const suffix = `_${symbol.toLowerCase()}.jpg`;
      for (const tile of page.tiles) {
        expect(tile.img.startsWith('https://dfx.swiss/images/app/')).toBe(true);
        expect(tile.img.endsWith(suffix)).toBe(true);
      }
      unmount();
    }

    mockState.language = { symbol: 'ES' };
    const { result } = renderHook(() => useFeatureTree());
    const page = definedPage(result.current.getPage('login'));
    for (const tile of page.tiles) {
      expect(tile.img.startsWith('https://dfx.swiss/images/app/')).toBe(true);
      expect(tile.img.endsWith('_en.jpg')).toBe(true);
    }
  });

  it('hides the passkey tile until the flag is enabled', () => {
    const { result } = renderHook(() => useFeatureTree());

    const withoutFlag = definedPage(result.current.getPage('login')).tiles.map((tile) => tile.id);
    expect(withoutFlag).toContain('login-with-crypto-wallet');
    expect(withoutFlag).toContain('login-with-mail');
    expect(withoutFlag).not.toContain('login-with-passkey');

    mockState.enabled.add('passkey');
    const withFlagPage = definedPage(result.current.getPage('login'));
    const withFlag = withFlagPage.tiles.map((tile) => tile.id);
    expect(withFlag).toContain('login-with-passkey');
    expect(withFlagPage.tiles.find((tile) => tile.id === 'login-with-passkey')?.img).toBe('/images/login-passkey.jpg');
    expect(withFlag).toContain('login-with-crypto-wallet');
    expect(withFlag).toContain('login-with-mail');
  });

  it('hides the home Wallet tile until the passkey flag is enabled', () => {
    const { result } = renderHook(() => useFeatureTree());

    const withoutFlag = definedPage(result.current.getPage('home')).tiles.map((tile) => tile.id);
    expect(withoutFlag).toEqual(['buy', 'sell', 'swap']);

    mockState.enabled.add('passkey');
    const withFlagPage = definedPage(result.current.getPage('home'));
    expect(withFlagPage.tiles.map((tile) => tile.id)).toEqual(['buy', 'sell', 'swap', 'wallet']);
    expect(withFlagPage.tiles[3]).toEqual(
      expect.objectContaining({ img: '/images/wallet.jpg', title: 'Wallet', link: '/wallet' }),
    );
    expect(withFlagPage.tiles[0].img).toBe('https://dfx.swiss/images/app/kaufen_de.jpg');
  });

  it('keeps every visible tile without allowedTiles and filters when the list is set', () => {
    const { result } = renderHook(() => useFeatureTree());

    const unrestricted = definedPage(result.current.getPage('login')).tiles.map((tile) => tile.id);
    expect(unrestricted.length).toBeGreaterThan(1);
    expect(unrestricted).toContain('login-with-crypto-wallet');
    expect(unrestricted).toContain('login-with-mail');

    const restricted = definedPage(result.current.getPage('login', ['login-with-mail'])).tiles.map((tile) => tile.id);
    expect(restricted).toEqual(['login-with-mail']);
  });

  it('returns a known page by id and falls back to home for an unknown id', () => {
    const { result } = renderHook(() => useFeatureTree());
    expect(definedPage(result.current.getPage('login')).id).toBe('login');
    expect(definedPage(result.current.getPage('no-such-page')).id).toBe('home');
    expect(FeatureTree[0].id).toBe('home');
  });

  it('returns an object wallet by reference and calls a function wallet with params.blockchain', () => {
    const { result } = renderHook(() => useFeatureTree());
    const objectTile = FeatureTree.flatMap((page) => page.tiles).find(
      (tile) => tile.wallet && typeof tile.wallet !== 'function',
    ) as WalletTile;
    const functionTile = FeatureTree.flatMap((page) => page.tiles).find(
      (tile) => typeof tile.wallet === 'function',
    ) as WalletTile;

    expect(objectTile).toBeDefined();
    expect(functionTile).toBeDefined();
    expect(result.current.getWallet(objectTile, {})).toBe(objectTile.wallet);

    const params = { blockchain: Blockchain.BITCOIN } as AppParams;
    const selected = result.current.getWallet(functionTile, params);
    expect(typeof selected.type).toBe('string');
  });

  it('applies setOptions service and query independently', () => {
    const { result } = renderHook(() => useFeatureTree());

    result.current.setOptions({ service: 'buy' });
    expect(mockSetRedirectPath).toHaveBeenCalledWith('/buy');
    expect(mockSetParams).not.toHaveBeenCalled();

    mockSetRedirectPath.mockClear();
    mockSetParams.mockClear();

    result.current.setOptions({ query: { blockchain: 'Bitcoin' } });
    expect(mockSetParams).toHaveBeenCalledWith({ blockchain: 'Bitcoin' });
    expect(mockSetRedirectPath).not.toHaveBeenCalled();

    mockSetRedirectPath.mockClear();
    mockSetParams.mockClear();

    result.current.setOptions({ service: 'sell', query: { blockchain: 'Bitcoin' } });
    expect(mockSetRedirectPath).toHaveBeenCalledWith('/sell');
    expect(mockSetParams).toHaveBeenCalledWith({ blockchain: 'Bitcoin' });

    mockSetRedirectPath.mockClear();
    mockSetParams.mockClear();

    result.current.setOptions({});
    expect(mockSetRedirectPath).not.toHaveBeenCalled();
    expect(mockSetParams).not.toHaveBeenCalled();
  });
});
