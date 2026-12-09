// SettingsContextProvider: language and currency selection, the info banner, translations and the generic store.
// The link parameters that changed the account (SEC-082) are covered in mail-parameter-retry.test.tsx and
// settings-organization-country-prefill.test.tsx.

const mockUpdateLanguage = jest.fn();
const mockUpdateCurrency = jest.fn();
const mockSetParams = jest.fn();
const mockI18nChangeLanguage = jest.fn();
const mockStoredLanguageGet = jest.fn();
const mockStoredLanguageSet = jest.fn();
const mockStoredBannerGet = jest.fn();
const mockStoredBannerSet = jest.fn();
const mockStoredBannerRemove = jest.fn();
const mockGetInfoBanner = jest.fn();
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
  useCountry: () => ({ getCountries: () => Promise.resolve([]) }),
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
    language: { get: mockStoredLanguageGet, set: mockStoredLanguageSet },
    infoBanner: { get: mockStoredBannerGet, set: mockStoredBannerSet, remove: mockStoredBannerRemove },
  }),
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
    mockLanguages = [de, en, fr, sq];
    mockCurrencies = [chf, eur];
    mockUser = undefined;
    mockLang = undefined;
    mockStoredLanguageGet.mockReturnValue(undefined);
    mockStoredBannerGet.mockReturnValue(undefined);
    mockGetInfoBanner.mockResolvedValue(undefined);
    mockBrowserLang.mockReturnValue('fr');
    mockGetDefaultLanguage.mockImplementation((languages: unknown[]) => languages[0]);
  });

  it('is undefined outside the provider', () => {
    const { result } = renderHook(() => useSettingsContext());
    expect(result.current).toBeUndefined();
  });

  describe('language and currency', () => {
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
      expect(settings.availableLanguages).toEqual([de, en, fr]);
      expect(settings.availableStickerLanguages).toEqual([de, en, fr, sq]);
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
      expect(mockBrowserLang).toHaveBeenCalledWith({ languages: ['de', 'en', 'fr', 'it'], fallback: 'en' });
    });

    it('falls back to the default language for a language the app does not offer', async () => {
      mockLang = 'sq';

      await renderSettings();

      expect(mockGetDefaultLanguage).toHaveBeenCalledWith([de, en, fr]);
      expect(settings.language).toBe(de);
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

  it('translates with the key and the default text, and translates validation errors', async () => {
    await renderSettings();

    expect(settings.translate('screens/kyc', 'Name', { n: 1 })).toBe('screens/kyc.Name|Name|{"n":1}');
    expect(settings.translateError('required')).toBe('general/errors.Mandatory field|Mandatory field|{}');
  });
});
