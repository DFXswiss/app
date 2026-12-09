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
import { createContext, PropsWithChildren, useContext, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useAppParams } from '../hooks/app-params.hook';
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

const appLanguages = ['DE', 'EN', 'FR', 'IT'];
const stickerLanguages = ['DE', 'EN', 'FR', 'IT', 'SQ'];

interface SettingsInterface {
  availableLanguages: Language[];
  availableStickerLanguages: Language[];
  countries: Country[];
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
  const { languages } = useLanguageContext();
  const { currencies } = useFiatContext();
  const { getDefaultLanguage } = useLanguage();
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
  const [countries, setCountries] = useState<Country[]>([]);
  const [store, setStore] = useState<Record<string, any>>({});
  const [infoBanner, setInfoBanner] = useState<InfoBanner>();

  const availableLanguages = useMemo(
    () => languages?.filter((l) => appLanguages.includes(l.symbol)) ?? [],
    [languages],
  );
  const availableStickerLanguages = useMemo(
    () => languages?.filter((l) => stickerLanguages.includes(l.symbol)) ?? [],
    [languages],
  );

  useEffect(() => {
    getInfoBanner().then((infoBanner) => {
      if (JSON.stringify(infoBanner) === JSON.stringify(storedInfoBanner.get())) return;
      setInfoBanner(infoBanner);
      storedInfoBanner.remove();
    });
  }, []);

  useEffect(() => {
    getCountries().then((countries) => setCountries(countries.sort((a, b) => a.name.localeCompare(b.name))));
  }, []);

  useEffect(() => {
    const browserLanguage = browserLang({ languages: appLanguages.map((l) => l.toLowerCase()), fallback: 'en' });
    const customLanguage =
      lang?.toUpperCase() ?? user?.language.symbol ?? storedLanguage.get() ?? browserLanguage.toUpperCase();
    const customCurrency = user?.currency;
    const newAppLanguage =
      availableLanguages.find((l) => l.symbol === customLanguage) ?? getDefaultLanguage(availableLanguages);

    newAppLanguage && newAppLanguage.id !== language?.id && changeAppLanguage(newAppLanguage);
    customCurrency && customCurrency.id !== currency?.id && setCurrency(customCurrency);
  }, [user, lang, language, currencies, availableLanguages]);

  // The mail, KYC data and special code of a link are never sent for the signed-in account by themselves: a link is
  // written by whoever sent it (SEC-082). They pre-fill the mail and KYC forms (kyc-prefill.hook.ts), and the
  // customer submits them there; the special code waits for a confirmation (special-code-confirmation.tsx).

  function closeInfoBanner() {
    setInfoBanner(undefined);
    infoBanner && storedInfoBanner.set(infoBanner);
  }

  function changeAppLanguage(lang: Language) {
    setLanguage(lang);
    i18n.changeLanguage(lang.symbol.toLowerCase());
    storedLanguage.set(lang.symbol);
  }

  function changeLanguage(lang: Language) {
    if (!availableLanguages.some((l) => l.id === lang.id) || language?.id === lang.id) return;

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
      countries,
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
      countries,
      language,
      languageToLocale,
      currency,
      store,
      infoBanner,
      languages,
    ],
  );

  return <SettingsContext.Provider value={context}>{props.children}</SettingsContext.Provider>;
}
