import { Country } from '@dfx.swiss/react';

/**
 * `GET /v1/country` also returns the native name (`foreignName`) and the ISO alpha-3 code (`symbol3`) of a country;
 * the SDK type `Country` does not declare them yet, so they are optional here.
 */
export type CountryWithNames = Country & { foreignName?: string; symbol3?: string };

/**
 * `GET /v1/country` also returns the CARF settings of a country (the automatic exchange of information on
 * crypto-assets): whether Switzerland exchanges with it, and whether the exchange goes both ways. The SDK type
 * `Country` does not declare them yet; null, or missing in the answer of an older API, means not set.
 */
export type CountryWithCarf = CountryWithNames & { carfEnable?: boolean | null; carfReciprocal?: boolean | null };

/**
 * The states that receive data from Switzerland, sorted by their name in the app language: only a state with both
 * settings on. A state that takes part without reciprocity sends data and receives none.
 */
export function carfReceivingStates(list: readonly CountryWithCarf[], language?: string): CountryWithCarf[] {
  return sortCountries(
    list.filter((country) => country.carfEnable === true && country.carfReciprocal === true),
    language,
  );
}

/** The languages of the app; a country field accepts the country name in each of them. */
export const COUNTRY_NAME_LANGUAGES = ['de', 'en', 'fr', 'it'];

/** Lower case, accents removed, typographic apostrophes unified, blanks collapsed and trimmed. */
export function normalizeCountryText(text?: string): string {
  return (text ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[\u2018\u2019\u02bc`\u00b4]/g, "'")
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

const regionNames = new Map<string, string | undefined>();

/** The name of a region in a language, or undefined when the browser does not know it. */
export function regionName(symbol: string, language: string): string | undefined {
  const key = `${language}:${symbol}`;
  if (!regionNames.has(key)) {
    let name: string | undefined;
    try {
      name = new Intl.DisplayNames([language], { type: 'region', fallback: 'none' }).of(symbol);
    } catch {
      name = undefined;
    }
    regionNames.set(key, name);
  }
  return regionNames.get(key);
}

/** Every normalized text that names the country exactly: names in all app languages, native name and ISO codes. */
export function countryNames(country: CountryWithNames): string[] {
  const names = [
    country.name,
    country.foreignName,
    country.symbol,
    country.symbol3,
    ...COUNTRY_NAME_LANGUAGES.map((language) => regionName(country.symbol, language)),
  ].map((name) => normalizeCountryText(name));
  return [...new Set(names.filter((name) => name))];
}

interface CountryIndex {
  names: Map<string, string[]>; // country symbol -> its names
  owners: Map<string, string[]>; // name -> symbols of the countries it names
}

const indexes = new WeakMap<readonly CountryWithNames[], CountryIndex>();

function countryIndex(list: readonly CountryWithNames[]): CountryIndex {
  let index = indexes.get(list);
  if (!index) {
    index = { names: new Map(), owners: new Map() };
    for (const country of list) {
      const names = countryNames(country);
      index.names.set(country.symbol, names);
      for (const name of names) {
        const owners = index.owners.get(name) ?? [];
        if (!owners.includes(country.symbol)) owners.push(country.symbol);
        index.owners.set(name, owners);
      }
    }
    indexes.set(list, index);
  }
  return index;
}

/** The country of the list the text names exactly, or undefined when it names none or several of them. */
export function findCountry<T extends CountryWithNames>(list: readonly T[], text?: string): T | undefined {
  const owners = countryIndex(list).owners.get(normalizeCountryText(text));
  return owners?.length === 1 ? list.find((country) => country.symbol === owners[0]) : undefined;
}

/** True when the text names this country of the list, and no other one of it. */
export function countryMatches(list: readonly CountryWithNames[], country: CountryWithNames, text?: string): boolean {
  return findCountry(list, text)?.symbol === country.symbol;
}

/** True when the text is part of a name of the country (an empty text keeps every country). */
export function countryFilter(list: readonly CountryWithNames[], country: CountryWithNames, text?: string): boolean {
  const search = normalizeCountryText(text);
  if (!search) return true;
  const names = countryIndex(list).names.get(country.symbol) ?? countryNames(country);
  return names.some((name) => name.includes(search));
}

/** The name of the country in the app language; English and unknown names keep the name of the API. */
export function countryLabel(country: CountryWithNames, language?: string): string {
  const lang = language?.toLowerCase();
  if (!lang || lang === 'en') return country.name;
  return regionName(country.symbol, lang) ?? country.name;
}

/** The countries sorted by their label in the app language (English without a language), whatever their list order. */
export function sortCountries<T extends CountryWithNames>(list: readonly T[], language?: string): T[] {
  const lang = language?.toLowerCase() || 'en';
  return [...list].sort((a, b) => countryLabel(a, lang).localeCompare(countryLabel(b, lang), lang));
}
