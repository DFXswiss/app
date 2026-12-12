// setupLanguages: the language detector of i18next caches the language in localStorage (i18nextLng) unless the
// switch languageFromAccount is on, which keeps the language off the device.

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

import { DETECTOR_LANGUAGE_KEY, setupLanguages } from '../translations';

describe('setupLanguages', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    localStorage.clear();
    localStorage.setItem(DETECTOR_LANGUAGE_KEY, 'de');
    localStorage.setItem('other', '1');
  });

  it('names the key the detector caches in by default', () => {
    expect(DETECTOR_LANGUAGE_KEY).toBe('i18nextLng');
  });

  it('removes the cached language and lets the detector read only the browser while languageFromAccount is on', () => {
    mockFeatureFlags.languageFromAccount = true;

    setupLanguages();

    expect(localStorage.getItem(DETECTOR_LANGUAGE_KEY)).toBeNull();
    expect(localStorage.getItem('other')).toBe('1');
    expect(mockInit).toHaveBeenCalledWith(
      expect.objectContaining({ detection: { order: ['navigator', 'htmlTag'], caches: [] }, nsSeparator: '>' }),
    );
  });

  it('keeps the cached language and the default detection while languageFromAccount is off', () => {
    mockFeatureFlags.languageFromAccount = false;

    setupLanguages();

    expect(localStorage.getItem(DETECTOR_LANGUAGE_KEY)).toBe('de');
    expect(mockInit).toHaveBeenCalledWith(expect.not.objectContaining({ detection: expect.anything() }));
    expect(mockInit.mock.calls[0][0]).toEqual(
      expect.objectContaining({ resources: expect.any(Object), interpolation: { escapeValue: false } }),
    );
  });
});
