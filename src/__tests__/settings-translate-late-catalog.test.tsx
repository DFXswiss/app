// The settings context with the real i18next, the real react-i18next and the real catalog backend of
// translations/index.ts. Since the catalogs load on demand (#2177), a language change finishes only when the catalog
// of the new language has arrived, after the app language itself changed. Every screen must then show the new
// language without any further change: the translate of the context has to follow the catalog, whichever language
// the browser has. The other tests of the context replace useTranslation and cannot see this.

const mockFeatureFlags = { languageFromAccount: true };
const mockUpdateLanguage = jest.fn();
const mockSetParams = jest.fn();

const en = { id: 1, symbol: 'EN', enable: true };
const de = { id: 2, symbol: 'DE', enable: true };
const fr = { id: 3, symbol: 'FR', enable: true };
const it_ = { id: 4, symbol: 'IT', enable: true };
// one list, like the package's language context, so a render of the provider alone renews nothing
const mockLanguages = [en, de, fr, it_];
const mockCurrencies: unknown[] = [];

let mockUser: { language: { id: number; symbol: string } } | undefined;
let mockLang: string | undefined;
// a fresh i18next instance per test, behind the default export every module imports
let mockI18n: any;

jest.mock('i18next', () => {
  const actual = jest.requireActual('i18next');
  const instance = new Proxy(
    {},
    {
      get: (_target, property) => {
        const value = mockI18n[property];
        return typeof value === 'function' ? value.bind(mockI18n) : value;
      },
    },
  );
  return { __esModule: true, ...actual, default: instance };
});

jest.mock('@dfx.swiss/react', () => ({
  useCountry: () => ({ getCountries: () => Promise.resolve([]) }),
  useFiatContext: () => ({ currencies: mockCurrencies }),
  useLanguage: () => ({ getDefaultLanguage: (languages: unknown[]) => languages[0] }),
  useLanguageContext: () => ({ languages: mockLanguages }),
  useSettings: () => ({ getInfoBanner: () => Promise.resolve(undefined) }),
  useUserContext: () => ({
    user: mockUser,
    updateLanguage: mockUpdateLanguage,
    updateMail: jest.fn(),
    updatePhone: jest.fn(),
    updateCurrency: jest.fn(),
  }),
}));

jest.mock('../hooks/app-params.hook', () => ({
  useAppParams: () => ({ lang: mockLang, setParams: mockSetParams }),
}));

jest.mock('../config/feature-flags', () => ({
  get FeatureFlags() {
    return mockFeatureFlags;
  },
}));

// client-error reports a failed catalog chunk; its imports Jest cannot load here
jest.mock('../util/client-error', () => ({
  isChunkLoadError: () => false,
  reloadOnceForChunkError: jest.fn(),
  reportClientError: jest.fn(),
}));

import { act, render, screen } from '@testing-library/react';
import { ResourceKey } from 'i18next';
import { SettingsContextProvider, useSettingsContext } from '../contexts/settings.context';
import { languageCatalogs, setupLanguages } from '../translations';

type CatalogLanguage = 'de' | 'fr' | 'it';
type Catalog = Record<string, Record<string, string>>;

const realCatalogs: Record<CatalogLanguage, Catalog> = {
  de: jest.requireActual('../translations/languages/de.json'),
  fr: jest.requireActual('../translations/languages/fr.json'),
  it: jest.requireActual('../translations/languages/it.json'),
};
const originalLoaders = { ...languageCatalogs };

const HEADING = 'Log in to DFX';
const FIELD_ERROR = 'Mandatory field';

function heading(language: CatalogLanguage | 'en'): string {
  return language === 'en' ? HEADING : realCatalogs[language]['screens/home'][HEADING];
}

function fieldError(language: CatalogLanguage | 'en'): string {
  return language === 'en' ? FIELD_ERROR : realCatalogs[language]['general/errors'][FIELD_ERROR];
}

// Every catalog request waits here until the test lets it arrive or fail.
let waiting: { language: CatalogLanguage; arrive: () => void; fail: () => void }[];
let requests: CatalogLanguage[];

function holdCatalogs(): void {
  for (const language of Object.keys(realCatalogs) as CatalogLanguage[]) {
    languageCatalogs[language] = () =>
      new Promise<{ default: ResourceKey }>((resolve, reject) => {
        requests.push(language);
        waiting.push({
          language,
          arrive: () => resolve({ default: realCatalogs[language] }),
          fail: () => reject(new Error(`catalog ${language} not loaded`)),
        });
      });
  }
}

async function settleCatalog(language: CatalogLanguage, outcome: 'arrive' | 'fail'): Promise<void> {
  await act(async () => {
    const ready = waiting.filter((w) => w.language === language);
    waiting = waiting.filter((w) => w.language !== language);
    ready.forEach((w) => w[outcome]());
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

async function arrive(language: CatalogLanguage): Promise<void> {
  await settleCatalog(language, 'arrive');
}

function setBrowserLanguage(language: string): void {
  Object.defineProperty(window.navigator, 'language', { value: language, configurable: true });
  Object.defineProperty(window.navigator, 'languages', { value: [language], configurable: true });
}

// The browser's language is ready before the first screen (LanguageGate holds the app until then).
async function startI18n(browserLanguage: string): Promise<void> {
  setBrowserLanguage(browserLanguage);
  mockI18n = jest.requireActual('i18next').createInstance();
  setupLanguages();
  const base = browserLanguage.split('-')[0] as CatalogLanguage;
  if (realCatalogs[base]) await arrive(base);
}

let settings: ReturnType<typeof useSettingsContext>;

function Screen(): JSX.Element {
  settings = useSettingsContext();
  return (
    <>
      <h1>{settings.translate('screens/home', HEADING)}</h1>
      <p>{settings.translateError('required')}</p>
    </>
  );
}

function tree(): JSX.Element {
  return (
    <SettingsContextProvider>
      <Screen />
    </SettingsContextProvider>
  );
}

async function renderSettings(): Promise<ReturnType<typeof render>> {
  let view: ReturnType<typeof render> | undefined;
  await act(async () => {
    view = render(tree());
  });
  return view as ReturnType<typeof render>;
}

function expectTexts(language: CatalogLanguage | 'en'): void {
  expect(screen.getByRole('heading')).toHaveTextContent(heading(language));
  expect(screen.getByText(fieldError(language))).toBeInTheDocument();
}

describe('SettingsContextProvider with a catalog that arrives late', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    localStorage.clear();
    mockFeatureFlags.languageFromAccount = true;
    mockUser = undefined;
    mockLang = undefined;
    waiting = [];
    requests = [];
    holdCatalogs();
  });

  afterAll(() => {
    Object.assign(languageCatalogs, originalLoaders);
  });

  it('uses catalogs whose texts differ from English, so the checks below can tell the languages apart', () => {
    for (const language of ['de', 'fr', 'it'] as const) {
      expect(heading(language)).not.toBe(HEADING);
      expect(fieldError(language)).not.toBe(FIELD_ERROR);
    }
  });

  describe.each([true, false])('languageFromAccount %s', (languageFromAccount) => {
    beforeEach(() => {
      mockFeatureFlags.languageFromAccount = languageFromAccount;
    });

    it.each([
      ['en-US', 'fr'],
      ['en-US', 'de'],
      ['de-CH', 'fr'],
      ['fr-FR', 'it'],
    ] as const)('browser %s, ?lang=%s: shows the link language once its catalog arrives', async (browser, link) => {
      await startI18n(browser);
      const browserLanguage = browser.split('-')[0] as CatalogLanguage | 'en';
      mockLang = link;

      await renderSettings();

      // the app language is set, its catalog is still on the way: the texts stay in the browser's language
      expect(settings.language).toBe([en, de, fr, it_].find((l) => l.symbol === link.toUpperCase()));
      expectTexts(browserLanguage);

      await arrive(link);

      expectTexts(link);
      // one catalog request, no further language change and nothing sent to the account
      expect(requests.filter((l) => l === link)).toHaveLength(1);
      expect(mockUpdateLanguage).not.toHaveBeenCalled();
    });
  });

  it('shows the language of the account after sign-in once its catalog arrives', async () => {
    await startI18n('en-US');
    const view = await renderSettings();
    expectTexts('en');

    mockUser = { language: fr };
    await act(async () => {
      view.rerender(tree());
    });
    expect(settings.language).toBe(fr);
    expectTexts('en');

    await arrive('fr');

    expectTexts('fr');
    expect(mockUpdateLanguage).not.toHaveBeenCalled();
  });

  it('shows the language chosen on the page once its catalog arrives', async () => {
    await startI18n('en-US');
    await renderSettings();
    expectTexts('en');

    await act(async () => settings.changeLanguage(de));
    expect(settings.language).toBe(de);
    expectTexts('en');

    await arrive('de');

    expectTexts('de');
    expect(mockUpdateLanguage).toHaveBeenCalledTimes(1);
    expect(mockSetParams).toHaveBeenCalledWith({ lang: undefined });
    expect(requests).toEqual(['de']);
  });

  it('shows English again at once after a choice of English, which needs no catalog', async () => {
    await startI18n('de-CH');
    await renderSettings();
    expectTexts('de');

    await act(async () => settings.changeLanguage(en));

    expectTexts('en');
  });

  it('shows the last chosen language when the catalogs arrive in the other order', async () => {
    await startI18n('en-US');
    await renderSettings();

    await act(async () => settings.changeLanguage(fr));
    await act(async () => settings.changeLanguage(it_));
    await arrive('it');
    await arrive('fr');

    expect(settings.language).toBe(it_);
    expectTexts('it');
    // each catalog is requested once
    expect([...requests].sort()).toEqual(['fr', 'it']);
  });

  it('shows the last chosen language when the catalogs arrive in the order of the choices', async () => {
    await startI18n('en-US');
    await renderSettings();

    await act(async () => settings.changeLanguage(fr));
    await act(async () => settings.changeLanguage(it_));
    await arrive('fr');
    await arrive('it');

    expect(settings.language).toBe(it_);
    expectTexts('it');
    expect([...requests].sort()).toEqual(['fr', 'it']);
  });

  // French arrives while Italian still loads, so French is corrected to Italian; then a third language is chosen and
  // ready before Italian arrives or fails. Neither the late Italian change nor the correction to it may stay.
  describe.each(['arrive', 'fail'] as const)('a correction whose catalog then fails or arrives: %s', (outcome) => {
    it.each([
      ['de', de],
      ['en', en],
    ] as const)('keeps %s, chosen while the correction to Italian still loads', async (code, third) => {
      await startI18n('en-US');
      await renderSettings();

      await act(async () => settings.changeLanguage(fr));
      await act(async () => settings.changeLanguage(it_));
      await arrive('fr');
      // the correction to Italian waits for the same catalog
      expect(mockI18n.isLanguageChangingTo).toBe('it');

      await act(async () => settings.changeLanguage(third));
      if (code === 'de') await arrive('de');
      expectTexts(code);

      await settleCatalog('it', outcome);

      expect(settings.language).toBe(third);
      expect(mockI18n.language).toBe(code);
      expectTexts(code);
      // the correction loads no catalog of its own
      expect(requests.filter((l) => l === 'it')).toHaveLength(1);
    });

    it('ends on Italian, with its texts or the English ones, when nothing is chosen after the correction', async () => {
      await startI18n('en-US');
      await renderSettings();

      await act(async () => settings.changeLanguage(fr));
      await act(async () => settings.changeLanguage(it_));
      await arrive('fr');
      await settleCatalog('it', outcome);

      expect(settings.language).toBe(it_);
      expect(mockI18n.language).toBe('it');
      expectTexts(outcome === 'arrive' ? 'it' : 'en');
      expect(requests.filter((l) => l === 'it')).toHaveLength(1);
    });
  });

  // The cases above rely on the order in which i18next 22 ends changes that wait for the same catalog. This one does
  // not: every change of i18next ends when the test says so, and the correction to Italian ends last of all, after the
  // change to German has ended. The correction must not leave Italian.
  it('keeps the newest language whichever change of i18next ends last, a correction too', async () => {
    await startI18n('en-US');
    for (const language of Object.keys(realCatalogs) as CatalogLanguage[]) {
      mockI18n.addResourceBundle(language, 'translation', realCatalogs[language]);
    }
    const realChangeLanguage = mockI18n.changeLanguage.bind(mockI18n);
    const changes: { code: string; end: () => Promise<void> }[] = [];
    mockI18n.changeLanguage = (code: string) =>
      new Promise((resolve) => {
        changes.push({ code, end: () => realChangeLanguage(code).then(resolve) });
      });
    async function end(code: string): Promise<void> {
      const index = changes.findIndex((c) => c.code === code);
      expect(index).toBeGreaterThanOrEqual(0);
      const [change] = changes.splice(index, 1);
      await act(async () => {
        await change.end();
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
    }

    await renderSettings();
    await end('en'); // the browser's language, set at the start
    await act(async () => settings.changeLanguage(fr));
    await act(async () => settings.changeLanguage(it_));
    await end('fr');
    // the change to French ended after the choice of Italian: it is corrected to Italian
    expect(changes.map((c) => c.code)).toEqual(['it', 'it']);

    await act(async () => settings.changeLanguage(de));
    await end('de');
    await end('it'); // the choice of Italian ends: it is corrected to German
    await end('de');
    await end('it'); // the correction to Italian ends last
    while (changes.length) await end(changes[0].code);

    expect(settings.language).toBe(de);
    expect(mockI18n.language).toBe('de');
    expectTexts('de');
  });

  it('keeps English when the catalog of an earlier choice arrives after it', async () => {
    await startI18n('en-US');
    await renderSettings();

    await act(async () => settings.changeLanguage(fr));
    await act(async () => settings.changeLanguage(en));
    expectTexts('en');
    await arrive('fr');

    expect(settings.language).toBe(en);
    expectTexts('en');
  });
});
