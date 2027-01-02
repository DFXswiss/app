// An offline start of the app (bug of the installable app, CONTRIBUTING.md "Installable app"): every load of the start
// from the DFX API fails with "Failed to fetch". The start page of the feature tree (what HomeScreen shows on / and on
// /wallet) must come without the languages instead of a loading circle that never ends, and once the browser is online
// again the languages, the countries and the info banner load by themselves, without a reload. An online start keeps
// its behaviour: no request of its own for the languages, and the page waits for them as before.
//
// The real SettingsContextProvider and useFeatureTree; the package @dfx.swiss/react is replaced by its answers.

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

const mockGetLanguages = jest.fn();
const mockGetCountries = jest.fn();
const mockGetInfoBanner = jest.fn();
const mockStoredBannerGet = jest.fn();
const mockStoredBannerRemove = jest.fn();
let mockContextLanguages: { id: number; symbol: string; enable: boolean }[] | undefined;

jest.mock('@dfx.swiss/react', () => ({
  Blockchain: {
    ARBITRUM: 'Arbitrum',
    ARKADE: 'Arkade',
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
  useUserContext: () => ({
    user: undefined,
    updateLanguage: jest.fn(),
    updateMail: jest.fn(),
    updatePhone: jest.fn(),
    updateCurrency: jest.fn(),
    addSpecialCode: () => undefined,
    reloadUser: () => undefined,
  }),
  useCountry: () => ({ getCountries: mockGetCountries }),
  useFiatContext: () => ({ currencies: undefined }),
  useLanguage: () => ({
    getLanguages: mockGetLanguages,
    getDefaultLanguage: (languages: { symbol: string }[] = []) => languages.find((l) => l.symbol === 'EN'),
  }),
  // The package's own load of the languages: in an offline start it failed once and stays without languages.
  useLanguageContext: () => ({ languages: mockContextLanguages }),
  useSettings: () => ({ getInfoBanner: mockGetInfoBanner }),
}));

jest.mock('../util/test-network', () => ({ isTestNetwork: () => false }));

jest.mock('../hooks/wallets/metamask.hook', () => ({
  WalletType: { META_MASK: 'MetaMask', RABBY: 'Rabby', IN_APP_BROWSER: 'InAppBrowser' },
  useMetaMask: () => ({ getWalletType: () => undefined }),
}));

jest.mock('../hooks/store.hook', () => ({
  useStore: () => ({
    activeWallet: { get: () => undefined, set: () => undefined, remove: () => undefined },
    language: { get: () => undefined, set: () => undefined, remove: () => undefined },
    infoBanner: { get: mockStoredBannerGet, set: () => undefined, remove: mockStoredBannerRemove },
  }),
}));

jest.mock('../contexts/balance.context', () => ({
  useBalanceContext: () => ({ readBalances: () => undefined }),
}));

jest.mock('browser-lang', () => ({ __esModule: true, default: () => 'en' }));
jest.mock('jwt-decode', () => ({ jwtDecode: () => ({}) }));
jest.mock('i18next', () => ({ __esModule: true, default: { changeLanguage: () => undefined } }));
jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (_key: string, defaultValue: string) => defaultValue }),
}));

// wallet.context renders the link-login gate, which loads the ESM-only component library (url-login-gate.test.tsx).
jest.mock('../components/url-login-gate', () => ({
  UrlLoginGate: ({ children }: { children?: unknown }) => children,
}));

jest.mock('../hooks/feature-flag.hook', () => ({
  useFeatureFlags: () => ({ isEnabled: () => false }),
}));

jest.mock('../hooks/app-params.hook', () => ({
  useAppParams: () => ({ lang: undefined, setParams: () => undefined }),
}));

jest.mock('../contexts/app-handling.context', () => ({
  useAppHandlingContext: () => ({ setRedirectPath: () => undefined }),
}));

import { act, render, waitFor } from '@testing-library/react';
import type { JSX } from 'react';
import { FeatureTree } from '../config/feature-tree';
import { LANGUAGES_OVERDUE_MS, SettingsContextProvider, useSettingsContext } from '../contexts/settings.context';
import { Page, useFeatureTree } from '../hooks/feature-tree.hook';
import { RETRY_DELAYS_MS } from '../hooks/retried-load.hook';

const de = { id: 1, symbol: 'DE', enable: true };
const en = { id: 2, symbol: 'EN', enable: true };
const sq = { id: 4, symbol: 'SQ', enable: false };
const banner = { de: 'Wartung', en: 'Maintenance', fr: 'Maintenance', it: 'Manutenzione' };

let online = true;
let settings: ReturnType<typeof useSettingsContext>;
// The start page of every render, so a test sees whether the loading circle came back in between.
let pages: (Page | undefined)[] = [];

function setOnline(value: boolean): void {
  online = value;
  act(() => {
    window.dispatchEvent(new Event(value ? 'online' : 'offline'));
  });
}

function Probe(): null {
  settings = useSettingsContext();
  pages.push(useFeatureTree().getPage(undefined));
  return null;
}

function tree(): JSX.Element {
  return (
    <SettingsContextProvider>
      <Probe />
    </SettingsContextProvider>
  );
}

async function start() {
  let view: ReturnType<typeof render> | undefined;
  await act(async () => {
    view = render(tree());
  });
  return view as ReturnType<typeof render>;
}

function failedToFetch(): Promise<never> {
  return Promise.reject(new TypeError('Failed to fetch'));
}

beforeAll(() => {
  Object.defineProperty(window.navigator, 'onLine', { configurable: true, get: () => online });
});

beforeEach(() => {
  jest.clearAllMocks();
  pages = [];
  mockContextLanguages = undefined;
  mockStoredBannerGet.mockReturnValue(undefined);
});

describe('offline start of the app', () => {
  it('shows the start page instead of a loading circle and loads languages, countries and the banner back online', async () => {
    online = false;
    mockGetLanguages.mockImplementation(failedToFetch);
    mockGetCountries.mockImplementation(failedToFetch);
    mockGetInfoBanner.mockImplementation(failedToFetch);

    await start();

    // Offline: the start page shows without the languages, in the browser's language.
    await waitFor(() => expect(pages[pages.length - 1]?.id).toBe(FeatureTree[0].id));
    expect(settings.languagesUnavailable).toBe(true);
    expect(settings.language).toBeUndefined();
    expect(settings.countries).toEqual([]);
    expect(settings.infoBanner).toBeUndefined();
    const shownFrom = pages.findIndex((page) => page !== undefined);

    // Back online: the loads run again by themselves, without a reload.
    mockGetLanguages.mockResolvedValue([de, en, sq]);
    mockGetCountries.mockResolvedValue([{ name: 'Switzerland' }, { name: 'Germany' }]);
    mockGetInfoBanner.mockResolvedValue(banner);
    setOnline(true);

    await waitFor(() => expect(settings.language).toEqual(en));
    await waitFor(() => expect(settings.infoBanner).toEqual(banner));
    expect(settings.languagesUnavailable).toBe(false);
    // The app languages in the owner's order English, Deutsch, Français, Italiano, whatever order the API answers.
    expect(settings.availableLanguages).toEqual([en, de]);
    expect(settings.countries.map((country) => country.name)).toEqual(['Germany', 'Switzerland']);
    expect(mockStoredBannerRemove).toHaveBeenCalled();
    expect(mockGetLanguages).toHaveBeenCalledTimes(2);
    expect(mockGetCountries).toHaveBeenCalledTimes(2);
    expect(mockGetInfoBanner).toHaveBeenCalledTimes(2);

    // The page never went back to the loading circle (which would unmount the wallet screen).
    expect(pages.slice(shownFrom).every((page) => page?.id === FeatureTree[0].id)).toBe(true);
  });

  it('an online start sends no language request of its own and waits for the languages of the package', async () => {
    online = true;
    mockGetCountries.mockResolvedValue([]);
    mockGetInfoBanner.mockResolvedValue(undefined);

    const view = await start();

    expect(mockGetLanguages).not.toHaveBeenCalled();
    expect(settings.languagesUnavailable).toBeFalsy();
    expect(pages[pages.length - 1]).toBeUndefined();
    expect(mockGetCountries).toHaveBeenCalledTimes(1);
    expect(mockGetInfoBanner).toHaveBeenCalledTimes(1);

    mockContextLanguages = [de, en];
    await act(async () => {
      view.rerender(tree());
    });
    await waitFor(() => expect(settings.language).toEqual(en));
    expect(pages[pages.length - 1]?.id).toBe(FeatureTree[0].id);
    expect(mockGetLanguages).not.toHaveBeenCalled();
  });

  // The live check on dev of 2027-01-02: the API restarted while the page was reloaded and answered the package's one
  // request for the languages with 503. The browser stayed online, so nothing asked again and the loading circle stayed.
  describe('an online start whose package got no languages', () => {
    beforeEach(() => jest.useFakeTimers());
    afterEach(() => jest.useRealTimers());

    async function pass(ms: number): Promise<void> {
      await act(async () => {
        jest.advanceTimersByTime(ms);
        for (let i = 0; i < 10; i++) await Promise.resolve();
      });
    }

    it('loads the languages itself once the package is overdue, and again until they come', async () => {
      online = true;
      mockGetCountries.mockResolvedValue([]);
      mockGetInfoBanner.mockResolvedValue(undefined);
      // the page's own first try still meets the restarting API, the next one is answered
      mockGetLanguages.mockRejectedValueOnce({ statusCode: 503 }).mockResolvedValue([de, en, sq]);

      await start();
      await pass(LANGUAGES_OVERDUE_MS - 1);
      expect(mockGetLanguages).not.toHaveBeenCalled();
      expect(pages[pages.length - 1]).toBeUndefined();

      await pass(1);
      expect(mockGetLanguages).toHaveBeenCalledTimes(1);
      // no loading circle that never ends: the start page shows without the languages
      expect(settings.languagesUnavailable).toBe(true);
      expect(pages[pages.length - 1]?.id).toBe(FeatureTree[0].id);
      const shownFrom = pages.findIndex((page) => page !== undefined);

      await pass(RETRY_DELAYS_MS[0]);
      expect(mockGetLanguages).toHaveBeenCalledTimes(2);
      expect(settings.language).toEqual(en);
      expect(settings.availableLanguages).toEqual([en, de]);
      expect(settings.languagesUnavailable).toBe(false);
      expect(pages.slice(shownFrom).every((page) => page?.id === FeatureTree[0].id)).toBe(true);

      await pass(600_000);
      expect(mockGetLanguages).toHaveBeenCalledTimes(2);
    });

    it('sends no request of its own when the languages of the package come in time', async () => {
      online = true;
      mockGetCountries.mockResolvedValue([]);
      mockGetInfoBanner.mockResolvedValue(undefined);

      const view = await start();
      await pass(LANGUAGES_OVERDUE_MS - 1);
      mockContextLanguages = [de, en];
      await act(async () => {
        view.rerender(tree());
      });
      await pass(600_000);

      expect(settings.language).toEqual(en);
      expect(mockGetLanguages).not.toHaveBeenCalled();
    });

    it('does not ask again by itself after the API refused the request', async () => {
      online = true;
      mockGetCountries.mockResolvedValue([]);
      mockGetInfoBanner.mockResolvedValue(undefined);
      mockGetLanguages.mockRejectedValue({ statusCode: 403 });

      await start();
      await pass(LANGUAGES_OVERDUE_MS);
      expect(mockGetLanguages).toHaveBeenCalledTimes(1);

      await pass(600_000);
      setOnline(true);
      await pass(600_000);
      expect(mockGetLanguages).toHaveBeenCalledTimes(1);
      expect(pages[pages.length - 1]?.id).toBe(FeatureTree[0].id);
    });
  });

  it('keeps the stored banner closed when the retried banner is the one the visitor closed', async () => {
    online = false;
    mockGetLanguages.mockImplementation(failedToFetch);
    mockGetCountries.mockResolvedValue([]);
    mockGetInfoBanner.mockImplementation(failedToFetch);
    mockStoredBannerGet.mockReturnValue(banner);

    await start();
    await waitFor(() => expect(mockGetInfoBanner).toHaveBeenCalledTimes(1));

    mockGetInfoBanner.mockResolvedValue(banner);
    mockGetLanguages.mockResolvedValue([en]);
    setOnline(true);
    await waitFor(() => expect(settings.language).toEqual(en));
    await waitFor(() => expect(mockGetInfoBanner).toHaveBeenCalledTimes(2));
    expect(settings.infoBanner).toBeUndefined();
    expect(mockStoredBannerRemove).not.toHaveBeenCalled();
  });
});
