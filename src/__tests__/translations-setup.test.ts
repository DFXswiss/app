// setupLanguages and removeCachedLanguage: the language detector of i18next caches the language in localStorage
// (i18nextLng) unless the switch languageFromAccount is on, which keeps the language off the device. setupLanguages
// runs in every build (App.tsx), the widget's included, so it never touches storage; only the standalone start
// removes a cached value (boot-standalone.ts).

const mockFeatureFlags = { languageFromAccount: true };
const mockInit = jest.fn();

jest.mock('../config/feature-flags', () => ({
  get FeatureFlags() {
    return mockFeatureFlags;
  },
}));
jest.mock('i18next', () => {
  const chain = { use: () => chain, init: (options: unknown) => mockInit(options) };
  return { __esModule: true, default: chain };
});
// safe-storage reports failures through client-error, whose imports Jest cannot load here
jest.mock('../util/client-error', () => ({ reportClientError: jest.fn() }));

import { DETECTOR_LANGUAGE_KEY, removeCachedLanguage, setupLanguages } from '../translations';

describe('translations', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    localStorage.clear();
    localStorage.setItem(DETECTOR_LANGUAGE_KEY, 'de');
    localStorage.setItem('other', '1');
  });

  it('names the key the detector caches in by default', () => {
    expect(DETECTOR_LANGUAGE_KEY).toBe('i18nextLng');
  });

  describe('setupLanguages', () => {
    it('lets the detector read only the browser and cache nothing, and leaves storage alone, while on', () => {
      mockFeatureFlags.languageFromAccount = true;

      setupLanguages();

      expect(localStorage.getItem(DETECTOR_LANGUAGE_KEY)).toBe('de');
      expect(mockInit).toHaveBeenCalledWith(
        expect.objectContaining({ detection: { order: ['navigator', 'htmlTag'], caches: [] }, nsSeparator: '>' }),
      );
    });

    it('keeps the default detection while languageFromAccount is off', () => {
      mockFeatureFlags.languageFromAccount = false;

      setupLanguages();

      expect(localStorage.getItem(DETECTOR_LANGUAGE_KEY)).toBe('de');
      expect(mockInit).toHaveBeenCalledWith(expect.not.objectContaining({ detection: expect.anything() }));
      expect(mockInit.mock.calls[0][0]).toEqual(
        expect.objectContaining({ initImmediate: false, interpolation: { escapeValue: false } }),
      );
      // the catalogs come from the backend, chunk by chunk, never inline in the entry chunk (#1181)
      expect(mockInit.mock.calls[0][0]).not.toHaveProperty('resources');
    });
  });

  describe('removeCachedLanguage', () => {
    it('removes the cached language, and nothing else, while languageFromAccount is on', () => {
      mockFeatureFlags.languageFromAccount = true;

      removeCachedLanguage();

      expect(localStorage.getItem(DETECTOR_LANGUAGE_KEY)).toBeNull();
      expect(localStorage.getItem('other')).toBe('1');
    });

    it('keeps the cached language while languageFromAccount is off', () => {
      mockFeatureFlags.languageFromAccount = false;

      removeCachedLanguage();

      expect(localStorage.getItem(DETECTOR_LANGUAGE_KEY)).toBe('de');
    });
  });
});
