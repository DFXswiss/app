// SettingsContextProvider: language and currency selection, the info banner, translations and the generic store.
// The link parameters that changed the account (SEC-082) are covered in mail-parameter-retry.test.tsx and
// settings-organization-country-prefill.test.tsx.

const mockUpdateLanguage = jest.fn();
const mockUpdateCurrency = jest.fn();
const mockSetParams = jest.fn();
const mockI18nChangeLanguage = jest.fn();
const mockStoredLanguageGet = jest.fn();
const mockStoredLanguageSet = jest.fn();
const mockStoredLanguageRemove = jest.fn();
const mockFeatureFlags = { languageFromAccount: false };
const mockStoredBannerGet = jest.fn();
const mockStoredBannerSet = jest.fn();
const mockStoredBannerRemove = jest.fn();
const mockGetInfoBanner = jest.fn();
const mockGetCountries = jest.fn();
const mockGetDefaultLanguage = jest.fn();
const mockBrowserLang = jest.fn();

const de = { id: 1, symbol: 'DE' };
const en = { id: 2, symbol: 'EN' };
const fr = { id: 3, symbol: 'FR' };
const sq = { id: 4, symbol: 'SQ' };
const chf = { id: 10, name: 'CHF' };
const eur = { id: 11, name: 'EUR' };

let mockLanguages: { id: number; symbol: string }[] | undefined;
let mockCurrencies: { id: number; name: string }[] | undefined;
let mockUser: { language: { id: number; symbol: string }; currency?: { id: number; name: string } } | undefined;
let mockLang: string | undefined;

jest.mock('@dfx.swiss/react', () => ({
  useCountry: () => ({ getCountries: mockGetCountries }),
  useFiatContext: () => ({ currencies: mockCurrencies }),
  useLanguage: () => ({ getDefaultLanguage: mockGetDefaultLanguage }),
  useLanguageContext: () => ({ languages: mockLanguages }),
  useSettings: () => ({ getInfoBanner: mockGetInfoBanner }),
  useUserContext: () => ({
    user: mockUser,
    updateLanguage: mockUpdateLanguage,
    updateMail: jest.fn(),
    updatePhone: jest.fn(),
    updateCurrency: mockUpdateCurrency,
  }),
}));

jest.mock('browser-lang', () => (options: unknown) => mockBrowserLang(options));
jest.mock('i18next', () => ({ changeLanguage: (lang: string) => mockI18nChangeLanguage(lang) }));
jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, defaultValue: string, interpolation?: Record<string, unknown>) =>
      `${key}|${defaultValue}|${JSON.stringify(interpolation ?? {})}`,
  }),
}));

jest.mock('../hooks/app-params.hook', () => ({
  useAppParams: () => ({ lang: mockLang, setParams: mockSetParams }),
}));

jest.mock('../hooks/store.hook', () => ({
  useStore: () => ({
    language: { get: mockStoredLanguageGet, set: mockStoredLanguageSet, remove: mockStoredLanguageRemove },
    infoBanner: { get: mockStoredBannerGet, set: mockStoredBannerSet, remove: mockStoredBannerRemove },
  }),
}));

jest.mock('../config/feature-flags', () => ({
  get FeatureFlags() {
    return mockFeatureFlags;
  },
}));

import { act, render, renderHook, waitFor } from '@testing-library/react';
import { SettingsContextProvider, useSettingsContext } from '../contexts/settings.context';

let settings: ReturnType<typeof useSettingsContext>;

function Probe(): null {
  settings = useSettingsContext();
  return null;
}

function tree(): JSX.Element {
  return (
    <SettingsContextProvider>
      <Probe />
    </SettingsContextProvider>
  );
}

async function renderSettings() {
  let view: ReturnType<typeof render> | undefined;
  await act(async () => {
    view = render(tree());
  });
  return view as ReturnType<typeof render>;
}

describe('SettingsContextProvider', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockStoredLanguageSet.mockReset();
    mockFeatureFlags.languageFromAccount = false;
    mockLanguages = [de, en, fr, sq];
    mockCurrencies = [chf, eur];
    mockUser = undefined;
    mockLang = undefined;
    mockStoredLanguageGet.mockReturnValue(undefined);
    mockStoredBannerGet.mockReturnValue(undefined);
    mockGetInfoBanner.mockResolvedValue(undefined);
    mockGetCountries.mockReset().mockResolvedValue([]);
    mockBrowserLang.mockReturnValue('fr');
    mockGetDefaultLanguage.mockImplementation((languages: unknown[]) => languages[0]);
  });

  it('is undefined outside the provider', () => {
    const { result } = renderHook(() => useSettingsContext());
    expect(result.current).toBeUndefined();
  });

  describe('language and currency (languageFromAccount off)', () => {
    it('neither removes nor ignores the stored language at the start', async () => {
      mockStoredLanguageGet.mockReturnValue('DE');

      await renderSettings();

      expect(mockStoredLanguageRemove).not.toHaveBeenCalled();
      expect(settings.language).toBe(de);
    });

    it('takes the language of the link before every other source', async () => {
      mockLang = 'de';
      mockUser = { language: en, currency: chf };
      mockStoredLanguageGet.mockReturnValue('FR');

      await renderSettings();

      expect(settings.language).toBe(de);
      expect(settings.locale).toBe('de-DE');
      expect(settings.currency).toBe(chf);
      expect(mockI18nChangeLanguage).toHaveBeenCalledWith('de');
      expect(mockStoredLanguageSet).toHaveBeenCalledWith('DE');
      expect(settings.availableLanguages).toEqual([en, de, fr]);
      expect(settings.availableStickerLanguages).toEqual([de, en, fr, sq]);
    });

    it('offers the app languages as English, Deutsch, Français, Italiano, whatever order the API answers', async () => {
      const italian = { id: 5, symbol: 'IT' };
      // The order DEV showed: Français, Italiano, Deutsch, English.
      mockLanguages = [fr, italian, sq, de, en];

      await renderSettings();

      expect(settings.availableLanguages.map((l) => l.symbol)).toEqual(['EN', 'DE', 'FR', 'IT']);
      // The list of the API is left as it is.
      expect(mockLanguages.map((l) => l.symbol)).toEqual(['FR', 'IT', 'SQ', 'DE', 'EN']);
      // The sticker languages (five, with Albanian) keep the order of the API.
      expect(settings.availableStickerLanguages.map((l) => l.symbol)).toEqual(['FR', 'IT', 'SQ', 'DE', 'EN']);
    });

    it('takes the language of the user, then the stored one, then the browser one', async () => {
      mockUser = { language: en };
      (await renderSettings()).unmount();
      expect(settings.language).toBe(en);
      expect(settings.currency).toBeUndefined();

      mockUser = undefined;
      mockStoredLanguageGet.mockReturnValue('DE');
      (await renderSettings()).unmount();
      expect(settings.language).toBe(de);

      mockStoredLanguageGet.mockReturnValue(undefined);
      await renderSettings();
      expect(settings.language).toBe(fr);
      expect(mockBrowserLang).toHaveBeenCalledWith({ languages: ['en', 'de', 'fr', 'it'], fallback: 'en' });
    });

    it('falls back to the default language for a language the app does not offer', async () => {
      mockLang = 'sq';

      await renderSettings();

      expect(mockGetDefaultLanguage).toHaveBeenCalledWith([en, de, fr]);
      expect(settings.language).toBe(en);
    });

    it('keeps no language and the English locale while no language is known', async () => {
      mockLanguages = undefined;
      mockGetDefaultLanguage.mockReturnValue(undefined);

      await renderSettings();

      expect(settings.language).toBeUndefined();
      expect(settings.locale).toBe('en-US');
      expect(settings.availableLanguages).toEqual([]);
      expect(settings.availableStickerLanguages).toEqual([]);
      expect(mockI18nChangeLanguage).not.toHaveBeenCalled();
    });

    it('does not set the same language or currency again', async () => {
      mockUser = { language: en, currency: chf };
      const view = await renderSettings();
      mockI18nChangeLanguage.mockClear();

      mockUser = { language: en, currency: chf };
      await act(async () => {
        view.rerender(tree());
      });

      expect(mockI18nChangeLanguage).not.toHaveBeenCalled();
      expect(settings.currency).toBe(chf);
    });

    it('changes the language only to another offered one', async () => {
      // without a user, the stored language decides, as after a change in the real app
      mockStoredLanguageSet.mockImplementation((symbol: string) => mockStoredLanguageGet.mockReturnValue(symbol));
      await renderSettings();
      expect(settings.language).toBe(fr);

      act(() => settings.changeLanguage(sq as never));
      act(() => settings.changeLanguage(fr as never));
      expect(mockUpdateLanguage).not.toHaveBeenCalled();

      act(() => settings.changeLanguage(de as never));

      expect(mockSetParams).toHaveBeenCalledWith({ lang: undefined });
      expect(mockI18nChangeLanguage).toHaveBeenLastCalledWith('de');
      expect(mockStoredLanguageSet).toHaveBeenLastCalledWith('DE');
      expect(mockUpdateLanguage).toHaveBeenCalledWith(de);
    });

    it('changes the currency only to another known one', async () => {
      mockUser = { language: en, currency: chf };
      await renderSettings();

      act(() => settings.changeCurrency({ id: 99, name: 'XYZ' } as never));
      act(() => settings.changeCurrency(chf as never));
      expect(mockUpdateCurrency).not.toHaveBeenCalled();

      act(() => settings.changeCurrency(eur as never));
      expect(mockUpdateCurrency).toHaveBeenCalledWith(eur);
    });

    it('changes no currency while the currencies are not loaded', async () => {
      mockCurrencies = undefined;
      await renderSettings();

      act(() => settings.changeCurrency(eur as never));

      expect(mockUpdateCurrency).not.toHaveBeenCalled();
    });
  });

  describe('language (languageFromAccount on)', () => {
    beforeEach(() => {
      mockFeatureFlags.languageFromAccount = true;
    });

    async function rerender(view: ReturnType<typeof render>) {
      await act(async () => {
        view.rerender(tree());
      });
    }

    it('removes a stored language at the start and never reads or writes it', async () => {
      mockStoredLanguageGet.mockReturnValue('DE');

      await renderSettings();

      expect(mockStoredLanguageRemove).toHaveBeenCalledTimes(1);
      expect(mockStoredLanguageGet).not.toHaveBeenCalled();
      expect(mockStoredLanguageSet).not.toHaveBeenCalled();
      expect(settings.language).toBe(fr);
      expect(mockI18nChangeLanguage).toHaveBeenCalledWith('fr');
    });

    it('takes the language of the link before the account and the browser', async () => {
      mockLang = 'de';
      mockUser = { language: en };

      await renderSettings();

      expect(settings.language).toBe(de);
      expect(mockStoredLanguageSet).not.toHaveBeenCalled();
    });

    it('skips a link language the app does not offer', async () => {
      mockLang = 'sq';
      mockUser = { language: en };
      (await renderSettings()).unmount();
      expect(settings.language).toBe(en);

      mockUser = undefined;
      await renderSettings();
      expect(settings.language).toBe(fr);
      expect(mockGetDefaultLanguage).not.toHaveBeenCalled();
    });

    it("takes the account's language, then the browser's", async () => {
      mockUser = { language: en };
      (await renderSettings()).unmount();
      expect(settings.language).toBe(en);

      mockUser = undefined;
      await renderSettings();
      expect(settings.language).toBe(fr);
      expect(mockBrowserLang).toHaveBeenCalledWith({ languages: ['en', 'de', 'fr', 'it'], fallback: 'en' });
    });

    it("applies a choice before sign-in on this page only, until the account's language takes over", async () => {
      const view = await renderSettings();
      expect(settings.language).toBe(fr);

      act(() => settings.changeLanguage(de as never));

      expect(settings.language).toBe(de);
      expect(mockI18nChangeLanguage).toHaveBeenLastCalledWith('de');
      expect(mockSetParams).toHaveBeenCalledWith({ lang: undefined });
      expect(mockStoredLanguageSet).not.toHaveBeenCalled();

      // the choice outlives a render that changes nothing
      await rerender(view);
      expect(settings.language).toBe(de);

      // after sign-in the account's language wins
      mockUser = { language: en };
      await rerender(view);
      expect(settings.language).toBe(en);

      // after logout the browser's language applies again, not the earlier choice
      mockUser = undefined;
      await rerender(view);
      expect(settings.language).toBe(fr);
      expect(mockStoredLanguageSet).not.toHaveBeenCalled();
    });

    it('keeps a choice made after a logout that changed neither language nor currency', async () => {
      mockBrowserLang.mockReturnValue('en');
      mockUser = { language: en };
      const view = await renderSettings();
      expect(settings.language).toBe(en);

      // the logout leaves the language as it was (account and browser both English)
      mockUser = undefined;
      await rerender(view);
      expect(settings.language).toBe(en);

      act(() => settings.changeLanguage(de as never));
      await rerender(view);

      expect(settings.language).toBe(de);
      expect(mockStoredLanguageSet).not.toHaveBeenCalled();
    });

    it('keeps a choice made right after a sign-in that changed neither language nor currency', async () => {
      mockBrowserLang.mockReturnValue('en');
      const view = await renderSettings();
      expect(settings.language).toBe(en);

      mockUser = { language: en };
      await rerender(view);
      expect(settings.language).toBe(en);

      act(() => settings.changeLanguage(de as never));
      await rerender(view);

      expect(settings.language).toBe(de);
      expect(mockUpdateLanguage).toHaveBeenCalledWith(de);
    });

    it('sends a choice while signed in to the account and keeps it until the account has it', async () => {
      mockUser = { language: en };
      const view = await renderSettings();

      act(() => settings.changeLanguage(de as never));

      expect(mockUpdateLanguage).toHaveBeenCalledWith(de);
      expect(settings.language).toBe(de);

      // the account still answers with its earlier language until the update arrived
      await rerender(view);
      expect(settings.language).toBe(de);

      mockUser = { language: de };
      await rerender(view);
      expect(settings.language).toBe(de);

      // a later change of the account's language elsewhere applies
      mockUser = { language: fr };
      await rerender(view);
      expect(settings.language).toBe(fr);
      expect(mockStoredLanguageSet).not.toHaveBeenCalled();
    });
  });

  describe('info banner', () => {
    const banner = { de: 'Hinweis', en: 'Notice' };

    it('shows a new banner, forgets the closed one, and stores it on close', async () => {
      mockStoredBannerGet.mockReturnValue({ en: 'Old' });
      mockGetInfoBanner.mockResolvedValue(banner);

      await renderSettings();

      await waitFor(() => expect(settings.infoBanner).toEqual(banner));
      expect(mockStoredBannerRemove).toHaveBeenCalled();

      act(() => settings.closeInfoBanner());

      expect(settings.infoBanner).toBeUndefined();
      expect(mockStoredBannerSet).toHaveBeenCalledWith(banner);
    });

    it('does not show a banner the customer already closed', async () => {
      mockStoredBannerGet.mockReturnValue(banner);
      mockGetInfoBanner.mockResolvedValue(banner);

      await renderSettings();

      expect(settings.infoBanner).toBeUndefined();
      expect(mockStoredBannerRemove).not.toHaveBeenCalled();

      act(() => settings.closeInfoBanner());
      expect(mockStoredBannerSet).not.toHaveBeenCalled();
    });
  });

  it('says that the countries did not load and loads them again on request', async () => {
    const country = { id: 1, symbol: 'CH', name: 'Switzerland' };
    mockGetCountries.mockRejectedValueOnce(new TypeError('Failed to fetch')).mockResolvedValue([country]);
    await renderSettings();
    expect(settings.countriesFailed).toBe(true);
    expect(settings.countries).toEqual([]);

    await act(async () => settings.reloadCountries());

    expect(mockGetCountries).toHaveBeenCalledTimes(2);
    expect(settings.countriesFailed).toBe(false);
    expect(settings.countries).toEqual([country]);
  });

  it('translates with the key and the default text, and translates validation errors', async () => {
    await renderSettings();

    expect(settings.translate('screens/kyc', 'Name', { n: 1 })).toBe('screens/kyc.Name|Name|{"n":1}');
    expect(settings.translateError('required')).toBe('general/errors.Mandatory field|Mandatory field|{}');
  });
});
