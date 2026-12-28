import {
  CountryWithNames,
  countryFilter,
  countryLabel,
  countryMatches,
  countryNames,
  findCountry,
  normalizeCountryText,
  regionName,
  sortCountries,
} from '../country.util';

function country(symbol: string, name: string, extra: Partial<CountryWithNames> = {}): CountryWithNames {
  return { id: symbol.charCodeAt(0), symbol, name, ...extra } as unknown as CountryWithNames;
}

const CH = country('CH', 'Switzerland', { foreignName: 'Schweiz', symbol3: 'CHE' });
const AT = country('AT', 'Austria', { foreignName: 'Österreich', symbol3: 'AUT' });
const DE = country('DE', 'Germany', { foreignName: 'Deutschland', symbol3: 'DEU' });
const CI = country('CI', "Cote d'Ivoire");
const LIST = [AT, DE, CH, CI];

describe('normalizeCountryText', () => {
  it('lowers the case, removes accents, unifies apostrophes and collapses blanks', () => {
    expect(normalizeCountryText('  Österreich  ')).toBe('osterreich');
    expect(normalizeCountryText('Côte’d‘Ivoire')).toBe("cote'd'ivoire");
    expect(normalizeCountryText('aʼb`c´d')).toBe("a'b'c'd");
    expect(normalizeCountryText('United \t  Kingdom')).toBe('united kingdom');
  });

  it('treats a missing text as empty', () => {
    expect(normalizeCountryText()).toBe('');
  });
});

describe('regionName', () => {
  it('names a region in a language and caches the answer', () => {
    expect(regionName('CH', 'de')).toBe('Schweiz');
    expect(regionName('CH', 'de')).toBe('Schweiz');
    expect(regionName('CH', 'fr')).toBe('Suisse');
    expect(regionName('CH', 'it')).toBe('Svizzera');
  });

  it('answers undefined for a code the browser does not know or refuses', () => {
    expect(regionName('QQ', 'en')).toBeUndefined();
    expect(regionName('not a code', 'en')).toBeUndefined();
  });
});

describe('countryNames', () => {
  it('lists every name of a country once', () => {
    expect(countryNames(CH)).toEqual(['switzerland', 'schweiz', 'ch', 'che', 'suisse', 'svizzera']);
  });

  it('leaves out names a country does not have', () => {
    expect(countryNames(country('QQ', 'Nowhere'))).toEqual(['nowhere', 'qq']);
  });
});

describe('findCountry and countryMatches', () => {
  it.each(['Switzerland', 'Schweiz', 'Suisse', 'Svizzera', 'CH', 'che', ' schweiz ', 'SCHWEIZ'])(
    'matches %p to Switzerland',
    (text) => {
      expect(findCountry(LIST, text)).toBe(CH);
      expect(countryMatches(LIST, CH, text)).toBe(true);
      expect(countryMatches(LIST, AT, text)).toBe(false);
    },
  );

  it.each(['Österreich', 'Osterreich', 'Autriche', 'Austria', 'aut'])('matches %p to Austria', (text) => {
    expect(findCountry(LIST, text)).toBe(AT);
    expect(countryMatches(LIST, AT, text)).toBe(true);
  });

  it('matches a name with a typographic apostrophe', () => {
    expect(findCountry(LIST, 'Cote d’Ivoire')).toBe(CI);
  });

  it.each(['Schwei', 'Sch', '', undefined, 'Atlantis'])('matches no country for %p', (text) => {
    expect(findCountry(LIST, text)).toBeUndefined();
    expect(LIST.some((c) => countryMatches(LIST, c, text))).toBe(false);
  });

  it('matches no country for a text that names two countries of the list', () => {
    const twin = country('XA', 'Twinland', { foreignName: 'Schweiz' });
    const list = [CH, twin];

    expect(findCountry(list, 'Schweiz')).toBeUndefined();
    expect(countryMatches(list, CH, 'Schweiz')).toBe(false);
    expect(countryMatches(list, twin, 'Schweiz')).toBe(false);
    expect(countryMatches(list, twin, 'Twinland')).toBe(true);
  });

  it('keeps one entry when the list holds a country twice', () => {
    expect(findCountry([CH, CH], 'Schweiz')).toBe(CH);
  });
});

describe('countryFilter', () => {
  it('keeps every country for an empty search', () => {
    expect(countryFilter(LIST, CH, undefined)).toBe(true);
    expect(countryFilter(LIST, CH, '  ')).toBe(true);
  });

  it('searches every name of the country', () => {
    expect(countryFilter(LIST, CH, 'schw')).toBe(true);
    expect(countryFilter(LIST, CH, 'Suis')).toBe(true);
    expect(countryFilter(LIST, CH, 'izzer')).toBe(true);
    expect(countryFilter(LIST, AT, 'Öster')).toBe(true);
    expect(countryFilter(LIST, DE, 'schw')).toBe(false);
  });

  it('searches a country that is not in the list by its own names', () => {
    expect(countryFilter([], CH, 'schweiz')).toBe(true);
    expect(countryFilter([], CH, 'austria')).toBe(false);
  });
});

describe('countryLabel', () => {
  it('keeps the name of the API in English or without a language', () => {
    expect(countryLabel(CH, 'en')).toBe('Switzerland');
    expect(countryLabel(CH, 'EN')).toBe('Switzerland');
    expect(countryLabel(CH)).toBe('Switzerland');
  });

  it('shows the name in the app language', () => {
    expect(countryLabel(CH, 'de')).toBe('Schweiz');
    expect(countryLabel(CH, 'FR')).toBe('Suisse');
    expect(countryLabel(CH, 'it')).toBe('Svizzera');
  });

  it('falls back to the name of the API when the browser does not know the country', () => {
    expect(countryLabel(country('QQ', 'Nowhere'), 'de')).toBe('Nowhere');
  });
});

describe('sortCountries', () => {
  it('sorts by the English name in English or without a language, whatever the list order', () => {
    const shuffled = [CH, DE, CI, AT];
    expect(sortCountries(shuffled, 'en').map((c) => c.symbol)).toEqual(['AT', 'CI', 'DE', 'CH']);
    expect(sortCountries(shuffled, 'EN').map((c) => c.symbol)).toEqual(['AT', 'CI', 'DE', 'CH']);
    expect(sortCountries(shuffled).map((c) => c.symbol)).toEqual(['AT', 'CI', 'DE', 'CH']);
    expect(sortCountries(shuffled, '').map((c) => c.symbol)).toEqual(['AT', 'CI', 'DE', 'CH']);
    expect(shuffled.map((c) => c.symbol)).toEqual(['CH', 'DE', 'CI', 'AT']);
  });

  it('sorts by the name in the app language', () => {
    expect(sortCountries([CH, AT, DE], 'de').map((c) => c.symbol)).toEqual(['DE', 'AT', 'CH']);
    expect(sortCountries([CH, AT, DE], 'fr').map((c) => c.symbol)).toEqual(['DE', 'AT', 'CH']);
    expect(sortCountries([CH, AT, DE], 'it').map((c) => c.symbol)).toEqual(['AT', 'DE', 'CH']);
  });
});
