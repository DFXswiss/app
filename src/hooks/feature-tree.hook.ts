import { Blockchain, Language } from '@dfx.swiss/react';
import { useMemo } from 'react';
import { FeatureTree } from '../config/feature-tree';
import { AppParams, useAppHandlingContext } from '../contexts/app-handling.context';
import { useFeatureFlags } from './feature-flag.hook';
import { useSettingsContext } from '../contexts/settings.context';
import { WalletType } from '../contexts/wallet.context';
import { isTestNetwork } from '../util/test-network';
import { useAppParams } from './app-params.hook';

// --- INTERFACES --- //
export interface Page {
  id: string;
  dfxStyle?: boolean;
  header?: string;
  description?: string;
  bottomImage?: string;
  /** Service ('buy', 'sell' or 'swap') a sign-in on this page continues to when no screen asked to be returned to */
  service?: 'buy' | 'sell' | 'swap';
  tiles: Tile[];
}

export type Tile = DefaultTile | DisabledTile | WalletTile | LinkTile;

export interface BaseTile {
  id: string;
  img: string;
  /** Translation key (namespace screens/home) for the image's alt text */
  title?: string;
  disabled?: boolean;
  /** URL feature flag that unlocks this tile (e.g. 'passkey' for ?feature=Passkey) */
  feature?: string;
  /** Shows a feature-gated tile without the flag on DEV/STG/localhost hosts (see util/test-network) */
  openOnTestNetwork?: boolean;
  next?: Next;
  wallet?: Wallet | WalletSelector;
  /** App route the tile navigates to (e.g. '/wallet'); the current query string is kept */
  link?: string;
  /** Wallet a non-wallet tile stands for (e.g. a link tile); the integrator's `wallets` allowlist filters it by this type */
  walletType?: WalletType;
  /** Blockchains the wallet of a link tile serves; with a selected blockchain the tile shows only for these */
  blockchains?: Blockchain[];
}

export interface DefaultTile extends BaseTile {
  next: Next;
}

export interface DisabledTile extends BaseTile {
  disabled: true;
}

export interface WalletTile extends BaseTile {
  wallet: Wallet | WalletSelector;
}

export interface LinkTile extends BaseTile {
  link: string;
}

export interface Next {
  page: string;
  tiles?: string[];
  options?: Options;
}

export interface Wallet {
  type: WalletType;
  blockchain?: Blockchain;
}

export type WalletSelector = (params: AppParams) => Wallet;

export interface Options {
  service?: string;
  query?: Query;
}

type Query = { [k in keyof AppParams]: string };

export function isWallet(tile: Tile): tile is WalletTile {
  return tile?.wallet != null;
}

// --- HOOK --- //

interface FeatureTreeInterface {
  getPage: (pageId?: string, allowedTiles?: string[]) => Page | undefined;
  getWallet: (tile: WalletTile, params: AppParams) => Wallet;
  setOptions: (options: Options) => void;
}

export function useFeatureTree(): FeatureTreeInterface {
  const { language, languagesUnavailable } = useSettingsContext();
  const { isEnabled } = useFeatureFlags();
  const { setParams } = useAppParams();
  const { setRedirectPath } = useAppHandlingContext();

  const supportedLanguages = ['EN', 'DE', 'IT', 'FR'];

  function getPage(pageId?: string, allowedTiles?: string[]): Page | undefined {
    // The pages wait for the app language, except while the DFX API could not give the languages (an offline start):
    // then they show with the images of the first supported language instead of a loading circle that never ends.
    if (!language && !languagesUnavailable) return;

    const nextPage = FeatureTree.find((p) => p.id === pageId) ?? FeatureTree[0];
    const tiles = nextPage.tiles
      .map((t) => ({ ...t, img: getImgUrl(t, language) }))
      .filter((t) => !t.feature || isEnabled(t.feature) || (t.openOnTestNetwork === true && isTestNetwork()))
      .filter((t) => !allowedTiles || allowedTiles.includes(t.id));
    return { ...nextPage, tiles };
  }

  function getWallet(tile: WalletTile, params: AppParams): Wallet {
    return typeof tile.wallet === 'function' ? tile.wallet(params) : tile.wallet;
  }

  function getImgUrl(tile: BaseTile, lang?: Language): string {
    // A leading slash is a file shipped with this app. Other tiles stay on the shared image host.
    if (tile.img.startsWith('/')) return tile.img;
    const language = supportedLanguages.find((l) => l === lang?.symbol) ?? supportedLanguages[0];
    return `https://dfx.swiss/images/app/${tile.img}_${language.toLowerCase()}.jpg`;
  }

  function setOptions(options: Options) {
    // service
    if (options.service) setRedirectPath(`/${options.service}`);

    // query
    if (options.query) {
      setParams(options.query);
    }
  }

  return useMemo(() => ({ getPage, getWallet, setOptions }), [language, languagesUnavailable, setParams]);
}
