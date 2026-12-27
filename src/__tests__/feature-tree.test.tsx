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

const mockState: {
  language: { symbol: string } | undefined;
  languagesUnavailable: boolean;
  enabled: Set<string>;
  testNetwork: boolean;
} = {
  language: { symbol: 'DE' },
  languagesUnavailable: false,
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

// wallet.context renders the link-login gate, which loads the ESM-only component library (url-login-gate.test.tsx).
jest.mock('../components/url-login-gate', () => ({
  UrlLoginGate: ({ children }: { children?: unknown }) => children,
}));

jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({ language: mockState.language, languagesUnavailable: mockState.languagesUnavailable }),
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

// Pre-existing data defect in the feature tree, reported in the pull request, not fixed here.
const KNOWN_DANGLING_ALLOW_LIST_IDS: string[] = [
  'shapeshift-buy-arbitrum-stable/shapeshift-dai -> shapeshift-wallets: cli',
  'shapeshift-buy-arbitrum-stable/shapeshift-dai -> shapeshift-wallets: hw-wallet',
  'shapeshift-buy-arbitrum-stable/shapeshift-other -> shapeshift-wallets: cli',
  'shapeshift-buy-arbitrum-stable/shapeshift-other -> shapeshift-wallets: hw-wallet',
  'shapeshift-buy-arbitrum-stable/shapeshift-usdc -> shapeshift-wallets: cli',
  'shapeshift-buy-arbitrum-stable/shapeshift-usdc -> shapeshift-wallets: hw-wallet',
  'shapeshift-buy-arbitrum-stable/shapeshift-usdt -> shapeshift-wallets: cli',
  'shapeshift-buy-arbitrum-stable/shapeshift-usdt -> shapeshift-wallets: hw-wallet',
  'shapeshift-buy-arbitrum/shapeshift-eth -> shapeshift-wallets: cli',
  'shapeshift-buy-arbitrum/shapeshift-eth -> shapeshift-wallets: hw-wallet',
  'shapeshift-buy-arbitrum/shapeshift-other -> shapeshift-wallets: cli',
  'shapeshift-buy-arbitrum/shapeshift-other -> shapeshift-wallets: hw-wallet',
  'shapeshift-buy-arbitrum/shapeshift-wbtc -> shapeshift-wallets: cli',
  'shapeshift-buy-arbitrum/shapeshift-wbtc -> shapeshift-wallets: hw-wallet',
  'shapeshift-buy-bsc-stable/shapeshift-dai -> shapeshift-wallets: cli',
  'shapeshift-buy-bsc-stable/shapeshift-other -> shapeshift-wallets: cli',
  'shapeshift-buy-bsc-stable/shapeshift-usdt -> shapeshift-wallets: cli',
  'shapeshift-buy-bsc/shapeshift-bnb -> shapeshift-wallets: cli',
  'shapeshift-buy-bsc/shapeshift-other -> shapeshift-wallets: cli',
  'shapeshift-buy-bsc/shapeshift-wbtc -> shapeshift-wallets: cli',
  'shapeshift-buy-ethereum-stable/shapeshift-dai -> shapeshift-wallets: cli',
  'shapeshift-buy-ethereum-stable/shapeshift-dai -> shapeshift-wallets: hw-wallet',
  'shapeshift-buy-ethereum-stable/shapeshift-other -> shapeshift-wallets: cli',
  'shapeshift-buy-ethereum-stable/shapeshift-other -> shapeshift-wallets: hw-wallet',
  'shapeshift-buy-ethereum-stable/shapeshift-usdc -> shapeshift-wallets: cli',
  'shapeshift-buy-ethereum-stable/shapeshift-usdc -> shapeshift-wallets: hw-wallet',
  'shapeshift-buy-ethereum-stable/shapeshift-usdt -> shapeshift-wallets: cli',
  'shapeshift-buy-ethereum-stable/shapeshift-usdt -> shapeshift-wallets: hw-wallet',
  'shapeshift-buy-ethereum/shapeshift-other -> shapeshift-wallets: cli',
  'shapeshift-buy-ethereum/shapeshift-other -> shapeshift-wallets: hw-wallet',
  'shapeshift-buy-ethereum/shapeshift-wbtc -> shapeshift-wallets: cli',
  'shapeshift-buy-ethereum/shapeshift-wbtc -> shapeshift-wallets: hw-wallet',
  'shapeshift-buy-optimism-stable/shapeshift-other -> shapeshift-wallets: cli',
  'shapeshift-buy-optimism-stable/shapeshift-other -> shapeshift-wallets: hw-wallet',
  'shapeshift-buy-optimism-stable/shapeshift-usdt -> shapeshift-wallets: cli',
  'shapeshift-buy-optimism-stable/shapeshift-usdt -> shapeshift-wallets: hw-wallet',
  'shapeshift-buy-optimism-stable/shapeshift-xchf -> shapeshift-wallets: cli',
  'shapeshift-buy-optimism-stable/shapeshift-xchf -> shapeshift-wallets: hw-wallet',
  'shapeshift-buy-optimism/shapeshift-eth -> shapeshift-wallets: cli',
  'shapeshift-buy-optimism/shapeshift-eth -> shapeshift-wallets: hw-wallet',
  'shapeshift-buy-optimism/shapeshift-other -> shapeshift-wallets: cli',
  'shapeshift-buy-optimism/shapeshift-other -> shapeshift-wallets: hw-wallet',
];

// Pre-existing data defect in the feature tree, reported in the pull request, not fixed here.
const KNOWN_DUPLICATE_PAGE_IDS: string[] = ['sunnydecree-buy', 'sunnydecree-sell'];

// Pre-existing data defect in the feature tree, reported in the pull request, not fixed here.
const KNOWN_MISSING_NEXT_PAGES: string[] = ['kevinsoell-sell/erc20 -> sell-erc20'];

const blockchainVariants: Blockchain[] = [
  Blockchain.BITCOIN,
  Blockchain.FIRO,
  Blockchain.MONERO,
  Blockchain.ZANO,
  Blockchain.INTERNET_COMPUTER,
  Blockchain.SOLANA,
  Blockchain.TRON,
  Blockchain.ETHEREUM,
];

interface WalletSelectorTest {
  pageId: string;
  tileId: string;
  select: (params: AppParams) => { type: string };
}

const walletSelectors: WalletSelectorTest[] = FeatureTree.flatMap((page) =>
  page.tiles
    .filter((tile) => typeof tile.wallet === 'function')
    .map((tile) => ({
      pageId: page.id,
      tileId: tile.id,
      select: tile.wallet as (params: AppParams) => { type: string },
    })),
);

function walletTypeOf(tile: Tile | undefined, blockchain: Blockchain | undefined): string | undefined {
  const wallet = tile?.wallet;
  if (typeof wallet === 'function') return wallet({ blockchain } as AppParams).type;
  return wallet?.type;
}

function tileOf(pageId: string, tileId: string): Tile | undefined {
  return FeatureTree.find((page) => page.id === pageId)?.tiles.find((tile) => tile.id === tileId);
}

describe('FeatureTree structure', () => {
  it('contains pages and tiles', () => {
    expect(FeatureTree.length).toBeGreaterThan(0);
    FeatureTree.forEach((page) => {
      expect(page.id).toEqual(expect.any(String));
      expect(page.tiles.length).toBeGreaterThan(0);
    });
  });

  it('resolves every page referenced by a tile allow-list', () => {
    for (const page of FeatureTree) {
      for (const tile of page.tiles) {
        if (tile.next?.tiles == null) continue;

        const target = FeatureTree.find((candidate) => candidate.id === tile.next?.page);
        expect({ page: page.id, tile: tile.id, targetPage: tile.next?.page, resolved: target != null }).toEqual({
          page: page.id,
          tile: tile.id,
          targetPage: tile.next?.page,
          resolved: true,
        });
      }
    }
  });

  it('keeps every tile allow-list non-empty and free of unknown tile ids on its target page', () => {
    const dangling: string[] = [];

    for (const page of FeatureTree) {
      for (const tile of page.tiles) {
        const allowed = tile.next?.tiles;
        if (allowed == null) continue;

        expect(allowed.length).toBeGreaterThan(0);
        const targetPage = FeatureTree.find((candidate) => candidate.id === tile.next?.page) ?? FeatureTree[0];
        const targetTileIds = new Set(targetPage.tiles.map((candidate) => candidate.id));
        for (const allowedId of allowed) {
          if (!targetTileIds.has(allowedId)) {
            dangling.push(`${page.id}/${tile.id} -> ${targetPage.id}: ${allowedId}`);
          }
        }
      }
    }

    expect(dangling.sort()).toEqual(KNOWN_DANGLING_ALLOW_LIST_IDS);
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

  it('has unique page ids except the known duplicates', () => {
    const ids = FeatureTree.map((page) => page.id);
    const duplicates = [...new Set(ids.filter((id, index) => ids.indexOf(id) !== index))].sort();

    expect(duplicates).toEqual(KNOWN_DUPLICATE_PAGE_IDS);
  });

  it('keeps no tile whose next page does not exist except the known one', () => {
    const knownPageIds = new Set(FeatureTree.map((page) => page.id));
    const missing: string[] = [];

    for (const page of FeatureTree) {
      for (const tile of page.tiles) {
        if (tile.next == null) continue;

        if (!knownPageIds.has(tile.next.page)) missing.push(`${page.id}/${tile.id} -> ${tile.next.page}`);
      }
    }

    expect(missing.sort()).toEqual(KNOWN_MISSING_NEXT_PAGES);
  });

  it('has no Alby tile, page, image or wallet anywhere, including the wallet selectors', () => {
    expect(FeatureTree.map((page) => page.id)).not.toContain('albyonly');
    const offenders: string[] = [];

    for (const page of FeatureTree) {
      // JSON.stringify drops the selector functions, so their results are checked per blockchain below.
      expect(JSON.stringify(page).toLowerCase()).not.toContain('alby');
      if (/alby/i.test(page.id)) offenders.push(`page ${page.id}`);
      for (const tile of page.tiles) {
        if (/alby/i.test(tile.id)) offenders.push(`tile ${tile.id}`);
        if (/alby/i.test(tile.img)) offenders.push(`img ${tile.img}`);
        for (const blockchain of [...blockchainVariants, undefined]) {
          const type = walletTypeOf(tile, blockchain);
          if (type != null && /alby/i.test(type)) offenders.push(`wallet ${type}`);
        }
      }
    }

    expect(offenders).toEqual([]);
  });
});

describe('FeatureTree wallet selectors', () => {
  it('defines selector functions', () => {
    expect(walletSelectors.length).toBeGreaterThan(0);
  });

  it('resolves every functional wallet selector to a known wallet type for each blockchain and for undefined', () => {
    const knownTypes: string[] = Object.values(WalletType);

    for (const selector of walletSelectors) {
      for (const chain of [...Object.values(Blockchain), undefined]) {
        const wallet = selector.select({ blockchain: chain } as AppParams);
        expect(typeof wallet.type).toBe('string');
        expect(knownTypes).toContain(wallet.type);
      }
    }
  });

  it('selects the command line wallet for the main wallets page', () => {
    const cli = tileOf('wallets', 'cli');
    expect(cli).toBeDefined();

    expect(walletTypeOf(cli, Blockchain.BITCOIN)).toBe(WalletType.CLI_BTC);
    expect(walletTypeOf(cli, Blockchain.FIRO)).toBe(WalletType.CLI_FIRO);
    expect(walletTypeOf(cli, Blockchain.MONERO)).toBe(WalletType.CLI_XMR);
    expect(walletTypeOf(cli, Blockchain.ZANO)).toBe(WalletType.CLI_ZANO);
    expect(walletTypeOf(cli, Blockchain.INTERNET_COMPUTER)).toBe(WalletType.CLI_ICP);
    expect(walletTypeOf(cli, Blockchain.SOLANA)).toBe(WalletType.CLI_SOL);
    expect(walletTypeOf(cli, Blockchain.TRON)).toBe(WalletType.CLI_TRX);
    expect(walletTypeOf(cli, Blockchain.ETHEREUM)).toBe(WalletType.CLI_ETH);
  });

  it('selects the Bitcoin and Ethereum hardware wallets', () => {
    const expected: [string, WalletType, WalletType][] = [
      ['bitbox', WalletType.BITBOX_BTC, WalletType.BITBOX_ETH],
      ['ledger', WalletType.LEDGER_BTC, WalletType.LEDGER_ETH],
      ['trezor', WalletType.TREZOR_BTC, WalletType.TREZOR_ETH],
    ];

    expected.forEach(([tileId, bitcoinType, ethereumType]) => {
      const tile = tileOf('hw-wallets', tileId);
      expect(walletTypeOf(tile, Blockchain.BITCOIN)).toBe(bitcoinType);
      expect(walletTypeOf(tile, Blockchain.ETHEREUM)).toBe(ethereumType);
    });
  });

  it('selects the command line wallet for the Cake wallet page', () => {
    const cli = tileOf('wallets-cake', 'cli');

    expect(walletTypeOf(cli, Blockchain.MONERO)).toBe(WalletType.CLI_XMR);
    expect(walletTypeOf(cli, Blockchain.ZANO)).toBe(WalletType.CLI_ZANO);
    expect(walletTypeOf(cli, Blockchain.ETHEREUM)).toBe(WalletType.CLI_ETH);
  });

  it('selects the command line wallet for the lightning page', () => {
    const cli = tileOf('lightning-wallets', 'cli');

    expect(walletTypeOf(cli, Blockchain.BITCOIN)).toBe(WalletType.CLI_BTC);
    expect(walletTypeOf(cli, Blockchain.ETHEREUM)).toBe(WalletType.CLI_ETH);
  });
});

describe('FeatureTree', () => {
  it('gates the login-with-passkey tile behind the passkey feature', () => {
    const login = FeatureTree.find((page) => page.id === 'login');
    expect(login).toBeDefined();
    const passkey = login?.tiles.find((tile) => tile.id === 'login-with-passkey');
    expect(passkey).toEqual(
      expect.objectContaining({ id: 'login-with-passkey', feature: 'passkey', img: '/images/login-passkey.jpg' }),
    );
  });

  it('gates the login-with-agent tile with its app picture to the test hosts or the agent feature', () => {
    const login = FeatureTree.find((page) => page.id === 'login');
    const agent = login?.tiles.find((tile) => tile.id === 'login-with-agent');
    expect(agent).toEqual({
      id: 'login-with-agent',
      title: 'Key pair (suitable for AI agents)',
      img: '/images/wallets/ai-agent.svg',
      feature: 'agent',
      openOnTestNetwork: true,
      wallet: { type: WalletType.CLI_ETH, blockchain: Blockchain.ETHEREUM, agentLogin: true },
      blockchains: [Blockchain.ETHEREUM],
    });
  });

  it('gives the login-with-passkey tile the link /wallet and no wallet of its own', () => {
    const login = FeatureTree.find((page) => page.id === 'login');
    const passkey = login?.tiles.find((tile) => tile.id === 'login-with-passkey');
    expect(passkey).toEqual({
      id: 'login-with-passkey',
      img: '/images/login-passkey.jpg',
      feature: 'passkey',
      link: '/wallet',
      walletType: WalletType.PASSKEY,
      blockchains: [Blockchain.BITCOIN],
    });
    // No wallet of its own: without a fresh sign-in target the tile is a link to /wallet; with one, handleNext of
    // home.screen.tsx signs in on /login through the passkey wallet (#2183), not through a wallet of this entry.
    expect(passkey && 'wallet' in passkey).toBe(false);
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
      title: 'DFX Web Wallet',
      feature: 'passkey',
      openOnTestNetwork: true,
      link: '/wallet',
      walletType: WalletType.PASSKEY,
      // The passkey wallet serves Bitcoin only; another selected blockchain hides the tile.
      blockchains: ['Bitcoin'],
    });
    expect(wallets?.tiles.slice(1, 3).map((tile) => tile.id)).toEqual(['metamask', 'hw-wallet']);
  });

  it('no longer offers the DFX Bitcoin app in the shared wallet selection', () => {
    const wallets = FeatureTree.find((page) => page.id === 'wallets');
    expect(wallets?.tiles.map((tile) => tile.id)).not.toContain('dfx-wallet');
    expect(wallets?.tiles.map((tile) => tile.img)).not.toContain('bitcoinapp');
  });

  it('puts the DFX Wallet first in the Bitcoin buy and sell wallet lists', () => {
    for (const pageId of ['buy', 'sell']) {
      const bitcoin = FeatureTree.find((page) => page.id === pageId)?.tiles.find((tile) => tile.id === 'bitcoin');
      expect(bitcoin?.next?.tiles).toEqual(['dfx-passkey-wallet', 'hw-wallet', 'cli']);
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
    mockState.languagesUnavailable = false;
    mockState.enabled = new Set<string>();
    mockState.testNetwork = false;
  });

  it('shows the DFX Wallet on PRD only with the passkey gate (walletEntryPoints or the flag)', () => {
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

  it('gives the page without a language while the languages could not be loaded (offline start), with EN images', () => {
    mockState.language = undefined;
    mockState.languagesUnavailable = true;
    const { result } = renderHook(() => useFeatureTree());
    const page = definedPage(result.current.getPage('login'));
    expect(page.id).toBe('login');
    const remote = page.tiles.filter((tile) => tile.img.startsWith('https://'));
    expect(remote.length).toBeGreaterThan(0);
    for (const tile of remote) expect(tile.img.endsWith('_en.jpg')).toBe(true);
  });

  it('keeps the agent tile with its own picture only on a test host or with the agent feature', () => {
    const ids = () => {
      const { result, unmount } = renderHook(() => useFeatureTree());
      const tiles = definedPage(result.current.getPage('login')).tiles;
      unmount();
      return tiles;
    };
    expect(ids().map((tile) => tile.id)).not.toContain('login-with-agent');
    mockState.testNetwork = true;
    expect(ids().find((tile) => tile.id === 'login-with-agent')?.img).toBe('/images/wallets/ai-agent.svg');
    mockState.testNetwork = false;
    mockState.enabled = new Set(['agent']);
    expect(ids().find((tile) => tile.id === 'login-with-agent')?.img).toBe('/images/wallets/ai-agent.svg');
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
