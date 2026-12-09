import { renderHook } from '@testing-library/react';
import { parseFeatures, PASSKEY_FLAG, useFeatureFlags } from '../hooks/feature-flag.hook';

// undefined: no provider around the hook; otherwise the provider's value
let mockAppHandling: { isWidget: boolean } | undefined;
jest.mock('../contexts/app-handling.context', () => ({
  useAppHandlingContext: () => mockAppHandling,
}));

function setSearch(search: string) {
  Object.defineProperty(window, 'location', {
    writable: true,
    configurable: true,
    value: { ...window.location, search },
  });
}

describe('parseFeatures (?feature= URL flag)', () => {
  it('reads a single case-insensitive feature', () => {
    expect(parseFeatures('?feature=Passkey')).toEqual(['passkey']);
    expect(parseFeatures('?feature=passkey')).toEqual(['passkey']);
  });

  it('reads a comma-separated list and trims blanks', () => {
    expect(parseFeatures('?feature=Passkey, Other ,third')).toEqual(['passkey', 'other', 'third']);
  });

  it('is empty without the parameter, on garbage and on empty values', () => {
    expect(parseFeatures(undefined)).toEqual([]);
    expect(parseFeatures('')).toEqual([]);
    expect(parseFeatures('?other=1')).toEqual([]);
    expect(parseFeatures('?feature=,,')).toEqual([]);
  });
});

describe('PASSKEY_FLAG', () => {
  it('is the passkey flag string', () => {
    expect(PASSKEY_FLAG).toBe('passkey');
  });
});

describe('useFeatureFlags', () => {
  beforeEach(() => {
    mockAppHandling = undefined;
  });

  it('enables flags in the standalone app', () => {
    setSearch('?feature=Passkey');
    mockAppHandling = { isWidget: false };
    const { result } = renderHook(() => useFeatureFlags());

    expect(result.current.isEnabled('passkey')).toBe(true);
  });

  it('ignores ?feature= of the host page URL in widget and library mode (SEC-076)', () => {
    setSearch('?feature=Passkey');
    mockAppHandling = { isWidget: true };
    const { result } = renderHook(() => useFeatureFlags());

    expect(result.current.isEnabled('passkey')).toBe(false);
  });

  it('enables flags from ?feature=Passkey, case-insensitive', () => {
    setSearch('?feature=Passkey');
    const { result } = renderHook(() => useFeatureFlags());

    expect(result.current.isEnabled('passkey')).toBe(true);
    expect(result.current.isEnabled('Passkey')).toBe(true);
    expect(result.current.isEnabled('other')).toBe(false);
  });

  it('does not enable passkey when the search has no feature parameter', () => {
    setSearch('?other=1');
    const { result } = renderHook(() => useFeatureFlags());

    expect(result.current.isEnabled('passkey')).toBe(false);
  });

  it('does not enable passkey on an empty search', () => {
    setSearch('');
    const { result } = renderHook(() => useFeatureFlags());

    expect(result.current.isEnabled('passkey')).toBe(false);
  });
});
