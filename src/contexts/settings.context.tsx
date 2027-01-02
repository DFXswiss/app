import {
  Country,
  Fiat,
  InfoBanner,
  Language,
  useCountry,
  useFiatContext,
  useLanguage,
  useLanguageContext,
  useSettings,
  useUserContext,
} from '@dfx.swiss/react';
import browserLang from 'browser-lang';
import i18n from 'i18next';
import { createContext, PropsWithChildren, useContext, useEffect, useMemo, useRef, useState, type JSX } from 'react';
import { useTranslation } from 'react-i18next';
import { FeatureFlags } from '../config/feature-flags';
import { useAppParams } from '../hooks/app-params.hook';
import { useBrowserOnline, useRetriedLoad } from '../hooks/retried-load.hook';
import { useStore } from '../hooks/store.hook';

const ValidationErrors: Record<string, string> = {
  required: 'Mandatory field',
  pattern: 'Invalid pattern',
  message_length: 'Maximum allowed characters: 4000',
  code_and_number: 'Area code and number required',
  iban_blocked: 'IBAN not allowed',
  iban_country_blocked: 'IBAN country not allowed',
  xml_file: 'Only XML files are allowed',
  json_file: 'Only JSON files are allowed',
  file_type: 'Allowed formats: PDF, JPG, JPEG, PNG',
  date_format: 'Invalid date format',
  unsupported_characters: 'Contains unsupported characters. Use simple letters, e.g. l instead of ł.',
};

const languageToLocale: { [language: string]: string } = {
  en: 'en-US',
  de: 'de-DE',
  fr: 'fr-FR',
  it: 'it-IT',
};

// A language chosen on this page (languageFromAccount on), with the account's language at that moment (undefined
// before sign-in). It is kept in memory only.
interface LanguageChoice {
  symbol: string;
  userLanguage?: string;
}

// The languages of the app, in the order every language choice offers them (owner order of 2026-12-15): English,
// Deutsch, Français, Italiano, whatever order the API answers.
const appLanguages = ['EN', 'DE', 'FR', 'IT'];
const stickerLanguages = ['DE', 'EN', 'FR', 'IT', 'SQ'];

// How long the page waits, online, for the languages of the package before it loads them itself. The package's request
// has the default maximum response time of 500 ms, so after this wait its load has failed or is far over its maximum.
export const LANGUAGES_OVERDUE_MS = 3_000;

interface SettingsInterface {
  availableLanguages: Language[];
  availableStickerLanguages: Language[];
  // true while the app has no language because the DFX API could not give the languages (an offline start): the app
  // starts without them, in the browser's language, and takes them once a retry succeeds
  languagesUnavailable: boolean;
  countries: Country[];
  // true while the DFX API could not give the countries; they are loaded again by themselves (retried-load.hook.ts) and
  // at once with reloadCountries
  countriesFailed: boolean;
  reloadCountries: () => void;
  allowedCountries: Country[];
  nationalityCountries: Country[];
  allowedOrganizationCountries: Country[];
  locale: string;
  language?: Language;
  currency?: Fiat;
  changeLanguage: (language: Language) => void;
  changeCurrency: (currency: Fiat) => void;
  changeMail: (mail: string) => void;
  changePhone: (phone: string) => void;
  translate: (key: string, defaultValue: string, interpolation?: Record<string, string | number>) => string;
  translateError: (key: string) => string;
  infoBanner?: InfoBanner;
  closeInfoBanner: () => void;
  // generic storage
  get: <T>(key: string) => T | undefined;
  put: <T>(key: string, value: T | undefined) => void;
}

const SettingsContext = createContext<SettingsInterface>(undefined as any);

export function useSettingsContext(): SettingsInterface {
  return useContext(SettingsContext);
}

export function SettingsContextProvider(props: PropsWithChildren): JSX.Element {
  const { languages: contextLanguages } = useLanguageContext();
  const { currencies } = useFiatContext();
  const { getDefaultLanguage, getLanguages } = useLanguage();
  const {
    user,
    updateLanguage: updateUserLanguage,
    updateMail: updateUserMail,
    updatePhone: updateUserPhone,
    updateCurrency: updateUserCurrency,
  } = useUserContext();
  const { language: storedLanguage, infoBanner: storedInfoBanner } = useStore();
  const { getCountries } = useCountry();
  const { lang, setParams } = useAppParams();
  const { t } = useTranslation();
  const { getInfoBanner } = useSettings();

  const [language, setLanguage] = useState<Language>();
  const [currency, setCurrency] = useState<Fiat>();
  const [store, setStore] = useState<Record<string, any>>({});
  const [infoBanner, setInfoBanner] = useState<InfoBanner>();
  const [choice, setChoice] = useState<LanguageChoice>();
  // the language last given to i18next; a catalog can arrive after the catalog of a newer change
  const i18nLanguage = useRef<string | undefined>(undefined);

  // The package loads the languages once at the start and never again after a failure, and it does not tell a failure.
  // While the package has none, this page loads them itself and repeats that until it succeeds: at once while the
  // browser is offline, and online once the package's own load is overdue (LANGUAGES_OVERDUE_MS), since one failed
  // answer of it (a network error or a 5xx) would otherwise leave the loading circle for good. An online start
  // whose package load answers in time sends no request of its own. As the package tells neither a failure nor its
  // kind nor that its load still runs, the page's own load starts in each of these cases: also once after an answer
  // that refused the package's load, and next to a load of the package that is slower than the wait. A refusal of
  // the page's own load ends its repeats (retried-load.hook.ts).
  const online = useBrowserOnline();
  const [languagesOverdue, setLanguagesOverdue] = useState(false);
  useEffect(() => {
    if (contextLanguages) return;
    const timer = setTimeout(() => setLanguagesOverdue(true), LANGUAGES_OVERDUE_MS);
    return () => clearTimeout(timer);
  }, [!contextLanguages]);
  const retriedLanguages = useRetriedLoad(getLanguages, !contextLanguages && (!online || languagesOverdue));
  const languages = useMemo(
    () => contextLanguages ?? retriedLanguages.value?.filter((l) => l.enable),
    [contextLanguages, retriedLanguages.value],
  );
  // Once that load failed, the app goes on without a language until one is set, so the screen does not fall back to
  // the loading circle between the languages' arrival and the language they set.
  const [languagesFailed, setLanguagesFailed] = useState(false);
  if (retriedLanguages.failed && !languagesFailed) setLanguagesFailed(true);
  const languagesUnavailable = !language && languagesFailed;

  const loadedCountries = useRetriedLoad(getCountries);
  const countries = useMemo(
    () => [...(loadedCountries.value ?? [])].sort((a, b) => a.name.localeCompare(b.name)),
    [loadedCountries.value],
  );
  const loadedInfoBanner = useRetriedLoad(getInfoBanner);

  const availableLanguages = useMemo(
    () =>
      languages
        ?.filter((l) => appLanguages.includes(l.symbol))
        .sort((a, b) => appLanguages.indexOf(a.symbol) - appLanguages.indexOf(b.symbol)) ?? [],
    [languages],
  );
  const availableStickerLanguages = useMemo(
    () => languages?.filter((l) => stickerLanguages.includes(l.symbol)) ?? [],
    [languages],
  );

  useEffect(() => {
    if (!loadedInfoBanner.loaded) return;
    const banner = loadedInfoBanner.value;
    if (JSON.stringify(banner) === JSON.stringify(storedInfoBanner.get())) return;
    setInfoBanner(banner);
    storedInfoBanner.remove();
  }, [loadedInfoBanner.loaded]);

  // While languageFromAccount is on, the device keeps no language: a value an earlier version stored is removed.
  useEffect(() => {
    if (FeatureFlags.languageFromAccount) storedLanguage.remove();
  }, []);

  useEffect(() => {
    const browserLanguage = browserLang({ languages: appLanguages.map((l) => l.toLowerCase()), fallback: 'en' });
    const customLanguage = FeatureFlags.languageFromAccount
      ? accountLanguage(browserLanguage.toUpperCase())
      : (lang?.toUpperCase() ?? user?.language.symbol ?? storedLanguage.get() ?? browserLanguage.toUpperCase());
    const customCurrency = user?.currency;
    const newAppLanguage =
      availableLanguages.find((l) => l.symbol === customLanguage) ?? getDefaultLanguage(availableLanguages);

    newAppLanguage && newAppLanguage.id !== language?.id && changeAppLanguage(newAppLanguage);
    customCurrency && customCurrency.id !== currency?.id && setCurrency(customCurrency);
  }, [user, lang, language, currencies, availableLanguages, choice]);

  // languageFromAccount on: the `lang` link parameter of this visit when the app offers it, else the language chosen
  // on this page while the account's language is still the one it had then, else the DFX account's language, else
  // the browser's. A choice ends when the account's language changes: on sign-in, on logout, and when the account
  // took the chosen language.
  function accountLanguage(browserLanguage: string): string {
    const urlLanguage = lang?.toUpperCase();
    if (urlLanguage && availableLanguages.some((l) => l.symbol === urlLanguage)) return urlLanguage;

    const userLanguage = user?.language.symbol;
    const validChoice = choice?.userLanguage === userLanguage ? choice : undefined;
    if (choice && !validChoice) setChoice(undefined);

    return validChoice?.symbol ?? userLanguage ?? browserLanguage;
  }

  // The mail, KYC data and special code of a link are never sent for the signed-in account by themselves: a link is
  // written by whoever sent it (SEC-082). They pre-fill the mail and KYC forms (kyc-prefill.hook.ts), and the
  // customer submits them there; the special code waits for a confirmation (special-code-confirmation.tsx).

  function closeInfoBanner() {
    setInfoBanner(undefined);
    infoBanner && storedInfoBanner.set(infoBanner);
  }

  function changeAppLanguage(lang: Language) {
    setLanguage(lang);
    const code = lang.symbol.toLowerCase();
    i18nLanguage.current = code;
    changeI18nLanguage(code);
    if (!FeatureFlags.languageFromAccount) storedLanguage.set(lang.symbol);
  }

  // i18next ends every change when its catalog has arrived or failed, and then sets the language of that change, also
  // an older one: the change whose catalog comes last wins. So every change this context makes, a correcting one
  // too, checks when it ends whether i18next now holds a language other than the newest one and sets the newest one
  // again. Only a change of an older language corrects, and a correction is a change of the newest language, so the
  // corrections end.
  function changeI18nLanguage(code: string) {
    const settled = () => {
      const newest = i18nLanguage.current;
      if (newest && code !== newest && i18n.language !== newest) changeI18nLanguage(newest);
    };
    void Promise.resolve(i18n.changeLanguage(code)).then(settled, settled);
  }

  // Signed in, the choice goes to the DFX account (PUT /v2/user); before sign-in it applies on this page only.
  function changeLanguage(lang: Language) {
    if (!availableLanguages.some((l) => l.id === lang.id) || language?.id === lang.id) return;

    if (FeatureFlags.languageFromAccount) setChoice({ symbol: lang.symbol, userLanguage: user?.language.symbol });
    setParams({ lang: undefined });
    changeAppLanguage(lang);
    updateUserLanguage(lang);
  }

  function changeCurrency(newCurrency: Fiat) {
    if (!currencies?.some((c) => c.id === newCurrency.id) || currency?.id === newCurrency.id) return;

    updateUserCurrency(newCurrency);
  }

  function changeMail(mail: string) {
    setParams({ mail });
    updateUserMail(mail);
  }

  function changePhone(phone: string) {
    setParams({ phone });
    updateUserPhone(phone);
  }

  function translate(key: string, defaultValue: string, interpolation?: Record<string, string | number>): string {
    return t([key, defaultValue].join('.'), defaultValue, interpolation);
  }

  function translateError(key: string): string {
    return translate('general/errors', ValidationErrors[key]);
  }

  function get<T>(key: string): T | undefined {
    return store[key];
  }

  function put<T>(key: string, value: T): void {
    setStore((s) => ({ ...s, [key]: value }));
  }

  const context = useMemo(
    () => ({
      availableLanguages,
      availableStickerLanguages,
      languagesUnavailable,
      countries,
      countriesFailed: loadedCountries.failed,
      reloadCountries: loadedCountries.retry,
      allowedCountries: countries.filter((c) => c.kycAllowed),
      allowedOrganizationCountries: countries.filter((c) => c.kycOrganizationAllowed),
      nationalityCountries: countries.filter((c) => c.nationalityAllowed),
      locale: languageToLocale[language?.symbol.toLowerCase() ?? 'en'],
      language,
      currency,
      changeLanguage,
      changeCurrency,
      changeMail,
      changePhone,
      translate,
      translateError,
      infoBanner,
      closeInfoBanner,
      get,
      put,
    }),
    [
      availableLanguages,
      availableStickerLanguages,
      languagesUnavailable,
      countries,
      loadedCountries.failed,
      language,
      languageToLocale,
      currency,
      store,
      infoBanner,
      languages,
      // changeLanguage keeps the account's language with a choice: a context made before a sign-in or a logout
      // would keep the earlier account's language, and the choice would end at once
      user,
      // the catalogs load on demand: a language change ends after the language above changed, when the catalog has
      // arrived and useTranslation gives a new t; translate and translateError must follow it
      t,
    ],
  );

  return <SettingsContext.Provider value={context}>{props.children}</SettingsContext.Provider>;
}
