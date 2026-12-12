import { Country } from '@dfx.swiss/react';
import { useMemo } from 'react';
import { useSettingsContext } from 'src/contexts/settings.context';
import { countryFilter, countryLabel, countryMatches, sortCountries } from 'src/util/country.util';

export interface CountryField<T extends Country> {
  items: T[];
  labelFunc: (item: T) => string;
  filterFunc: (item: T, search?: string) => boolean;
  matchFunc: (item: T, search?: string) => boolean;
}

/**
 * The props of a country `StyledSearchDropdown`: the countries in the order of the app language, their label in that
 * language, and a search and an exact match over every name of a country (see `src/util/country.util.ts`).
 */
export function useCountryField<T extends Country>(countries: T[] | undefined): CountryField<T> {
  const { language } = useSettingsContext();
  const lang = language?.symbol?.toLowerCase() ?? 'en';

  return useMemo(() => {
    const list = countries ?? [];
    return {
      items: sortCountries(list, lang),
      labelFunc: (item: T) => countryLabel(item, lang),
      filterFunc: (item: T, search?: string) => countryFilter(list, item, search),
      matchFunc: (item: T, search?: string) => countryMatches(list, item, search),
    };
  }, [countries, lang]);
}
