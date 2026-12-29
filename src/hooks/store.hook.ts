import { InfoBanner } from '@dfx.swiss/react';
import { FeatureFlags } from '../config/feature-flags';
import { AppParams } from '../contexts/app-handling.context';
import { WalletType } from '../contexts/wallet.context';
import { storageGet, storageGetJson, storageRemove, storageSet, storageSetJson } from '../util/safe-storage';

export interface StoreItem<T> {
  get: () => T | undefined;
  set: (item: T) => void;
  remove: () => void;
}

export interface RedirectUriStoreItem extends StoreItem<string> {
  /** Removes the redirect URI an older version kept in localStorage. */
  removeLegacy: () => void;
}

export interface StoreInterface {
  redirectUri: RedirectUriStoreItem;
  balances: StoreItem<string>;
  language: StoreItem<string>;
  activeWallet: StoreItem<WalletType>;
  infoBanner: StoreItem<InfoBanner>;
  queryParams: StoreItem<AppParams>;
  darkMode: StoreItem<boolean>;
}

enum StoreKey {
  REDIRECT_URI = 'dfx.srv.redirectUri',
  BALANCES = 'dfx.srv.balances',
  LANGUAGE = 'dfx.srv.language',
  ACTIVE_WALLET = 'dfx.srv.activeWallet',
  INFO_BANNER = 'dfx.srv.infoBanner',
  QUERY_PARAMS = 'dfx.srv.queryParams',
  DARK_MODE = 'dfx.srv.darkMode',
}

function removeHideTargetSelection(params: AppParams): AppParams {
  const copy = { ...params };

  delete copy.hideTargetSelection;

  return copy;
}

// While languageFromAccount is on, the `lang` link parameter applies to the visit that brought it, never to a later
// one: the language of a later visit comes from the DFX account or the browser (settings.context.tsx).
function storableParams(params: AppParams): AppParams {
  const copy = removeHideTargetSelection(params);

  if (FeatureFlags.languageFromAccount) delete copy.lang;

  return copy;
}

export function useStore(): StoreInterface {
  function set(key: StoreKey, value: string) {
    storageSet('localStorage', key, value);
  }

  function get(key: StoreKey): string | undefined {
    return storageGet('localStorage', key);
  }

  function remove(key: StoreKey) {
    storageRemove('localStorage', key);
  }

  function getJson<T>(key: StoreKey): T | undefined {
    return storageGetJson<T>('localStorage', key);
  }

  function setJson<T>(key: StoreKey, value: T) {
    storageSetJson('localStorage', key, value);
  }

  return {
    // kept for the current browser session only, so a new tab or WebView does not redirect
    redirectUri: {
      get: () => storageGet('sessionStorage', StoreKey.REDIRECT_URI),
      set: (value: string) => storageSet('sessionStorage', StoreKey.REDIRECT_URI, value),
      remove: () => storageRemove('sessionStorage', StoreKey.REDIRECT_URI),
      removeLegacy: () => remove(StoreKey.REDIRECT_URI),
    },
    balances: {
      get: () => get(StoreKey.BALANCES),
      set: (value: string) => set(StoreKey.BALANCES, value),
      remove: () => remove(StoreKey.BALANCES),
    },
    // read and written only while languageFromAccount is off; while it is on, the app removes it at the start
    language: {
      get: () => get(StoreKey.LANGUAGE),
      set: (value: string) => set(StoreKey.LANGUAGE, value),
      remove: () => remove(StoreKey.LANGUAGE),
    },
    activeWallet: {
      get: () => get(StoreKey.ACTIVE_WALLET) as WalletType,
      set: (value: WalletType) => set(StoreKey.ACTIVE_WALLET, value),
      remove: () => remove(StoreKey.ACTIVE_WALLET),
    },
    infoBanner: {
      get: () => getJson(StoreKey.INFO_BANNER),
      set: (value: InfoBanner) => setJson(StoreKey.INFO_BANNER, value),
      remove: () => remove(StoreKey.INFO_BANNER),
    },
    // `hideTargetSelection` is never stored: it hides the receiving address and is accepted only from the
    // embedding partner of the current page (SEC-074); a value an older version stored is dropped when read
    queryParams: {
      // Older versions stored the unsigned `bank-account` link parameter (SEC-077) and `hide-target-selection`
      // (SEC-074) here; neither applies to a later visit, so a stored one is dropped from the store when it is read.
      // The same holds for a stored `lang` while languageFromAccount is on.
      get: () => {
        const params = getJson<AppParams>(StoreKey.QUERY_PARAMS);
        const storedLanguage = FeatureFlags.languageFromAccount && params?.lang !== undefined;
        if (params?.hideTargetSelection === undefined && params?.bankAccount === undefined && !storedLanguage)
          return params;

        const storable = storableParams(params);
        delete storable.bankAccount;
        setJson(StoreKey.QUERY_PARAMS, storable);
        return storable;
      },
      set: (value: AppParams) => setJson(StoreKey.QUERY_PARAMS, storableParams(value)),
      remove: () => remove(StoreKey.QUERY_PARAMS),
    },
    // written by the link parameters `dark` and `theme` (util/theme-url.ts) and read by the theme context
    darkMode: {
      get: () => {
        const value = get(StoreKey.DARK_MODE);
        return value === undefined ? undefined : value === 'true';
      },
      set: (value: boolean) => set(StoreKey.DARK_MODE, value ? 'true' : 'false'),
      remove: () => remove(StoreKey.DARK_MODE),
    },
  };
}
