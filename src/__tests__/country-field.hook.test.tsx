import { Country } from '@dfx.swiss/react';
import { renderHook } from '@testing-library/react';
import { useCountryField } from 'src/hooks/country-field.hook';

const mockSettings: { language?: { symbol?: string }; translate: (namespace: string, text: string) => string } = {
  translate: (namespace: string, text: string) => `${namespace}:${text}`,
};

jest.mock('src/contexts/settings.context', () => ({
  useSettingsContext: () => mockSettings,
}));

const CH = { id: 1, symbol: 'CH', name: 'Switzerland', foreignName: 'Schweiz', symbol3: 'CHE' } as unknown as Country;
const AT = { id: 2, symbol: 'AT', name: 'Austria', foreignName: 'Österreich', symbol3: 'AUT' } as unknown as Country;
const DE = { id: 3, symbol: 'DE', name: 'Germany', foreignName: 'Deutschland', symbol3: 'DEU' } as unknown as Country;
const COUNTRIES = [AT, DE, CH];

describe('useCountryField', () => {
  beforeEach(() => {
    delete mockSettings.language;
    mockSettings.translate = (namespace: string, text: string) => `${namespace}:${text}`;
  });

  it('labels and sorts by the English name without an app language, whatever the list order', () => {
    const { result } = renderHook(() => useCountryField([CH, DE, AT]));

    expect(result.current.items.map((c) => c.symbol)).toEqual(['AT', 'DE', 'CH']);
    expect(result.current.labelFunc(CH)).toBe('Switzerland');
  });

  it('labels and sorts the countries in Italian', () => {
    mockSettings.language = { symbol: 'IT' };
    const { result } = renderHook(() => useCountryField(COUNTRIES));

    expect(result.current.items.map((c) => c.symbol)).toEqual(['AT', 'DE', 'CH']);
    expect(result.current.items.map((c) => result.current.labelFunc(c))).toEqual(['Austria', 'Germania', 'Svizzera']);
  });

  it('labels and sorts the countries in the app language', () => {
    mockSettings.language = { symbol: 'DE' };
    const { result } = renderHook(() => useCountryField(COUNTRIES));

    expect(result.current.items.map((c) => c.symbol)).toEqual(['DE', 'AT', 'CH']);
    expect(result.current.labelFunc(CH)).toBe('Schweiz');
  });

  it('treats a language without a symbol as English', () => {
    mockSettings.language = {};
    const { result } = renderHook(() => useCountryField(COUNTRIES));

    expect(result.current.labelFunc(AT)).toBe('Austria');
  });

  it('matches and filters every name of a country', () => {
    const { result } = renderHook(() => useCountryField(COUNTRIES));
    const { matchFunc, filterFunc } = result.current;

    expect(COUNTRIES.filter((c) => matchFunc(c, 'Schweiz'))).toEqual([CH]);
    expect(COUNTRIES.filter((c) => matchFunc(c, 'Schwei'))).toEqual([]);
    expect(COUNTRIES.filter((c) => filterFunc(c, 'schw'))).toEqual([CH]);
    expect(COUNTRIES.filter((c) => filterFunc(c, undefined))).toEqual(COUNTRIES);
  });

  it('keeps the same props while the list and the language stay', () => {
    const { result, rerender } = renderHook(({ list }) => useCountryField(list), {
      initialProps: { list: COUNTRIES },
    });
    const first = result.current;

    rerender({ list: COUNTRIES });
    expect(result.current).toBe(first);

    rerender({ list: [CH] });
    expect(result.current).not.toBe(first);
    expect(result.current.items).toEqual([CH]);
  });

  it('gives the translated hint for a text that names no country of the list', () => {
    const { result } = renderHook(() => useCountryField(COUNTRIES));

    expect(result.current.unmatchedMessage).toBe('screens/kyc:Please select a country from the list');
  });

  it('gives new props when the language changes the hint', () => {
    const { result, rerender } = renderHook(() => useCountryField(COUNTRIES));
    const first = result.current;

    mockSettings.translate = (_namespace: string, text: string) => `de:${text}`;
    rerender();

    expect(result.current).not.toBe(first);
    expect(result.current.unmatchedMessage).toBe('de:Please select a country from the list');
  });

  it('gives an empty list while the countries are not loaded', () => {
    const { result } = renderHook(() => useCountryField(undefined));

    expect(result.current.items).toEqual([]);
    expect(result.current.matchFunc(CH, 'Schweiz')).toBe(false);
  });
});
