import { Country } from '@dfx.swiss/react';
import { useMemo } from 'react';
import { useSettingsContext } from 'src/contexts/settings.context';
import { countryFilter, countryLabel, countryMatches, sortCountries } from 'src/util/country.util';

export interface CountryField<T extends Country> {
  items: T[];
  labelFunc: (item: T) => string;
  filterFunc: (item: T, search?: string) => boolean;
  matchFunc: (item: T, search?: string) => boolean;
  unmatchedMessage: string;
}

/**
 * The props of a country `StyledSearchDropdown`: the countries in the order of the app language, their label in that
 * language, a search and an exact match over every name of a country (see `src/util/country.util.ts`), and the hint
 * the field shows when its text names no country of the list. Such a text leaves the field's value `null`.
 */
export function useCountryField<T extends Country>(countries: T[] | undefined): CountryField<T> {
  const { language, translate } = useSettingsContext();
  const lang = language?.symbol?.toLowerCase() ?? 'en';
  const unmatchedMessage = translate('screens/kyc', 'Please select a country from the list');

  return useMemo(() => {
    const list = countries ?? [];
    return {
      items: sortCountries(list, lang),
      labelFunc: (item: T) => countryLabel(item, lang),
      filterFunc: (item: T, search?: string) => countryFilter(list, item, search),
      matchFunc: (item: T, search?: string) => countryMatches(list, item, search),
      unmatchedMessage,
    };
  }, [countries, lang, unmatchedMessage]);
}
