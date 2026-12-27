// The translation catalogs load on demand (#1181): catalogBackend reads each language's catalog from a chunk of its
// own, answers an empty catalog for a language without one, and handles a failed chunk like every other chunk failure.
// isLanguageReady and onLanguageReady tell the LanguageGate when the current language's catalog is there.

const mockReportClientError = jest.fn();
const mockReloadOnceForChunkError = jest.fn();

jest.mock('../config/feature-flags', () => ({ FeatureFlags: { languageFromAccount: true } }));
jest.mock('../util/client-error', () => ({
  isChunkLoadError: (error: unknown) => (error as { name?: string })?.name === 'ChunkLoadError',
  reportClientError: (...args: unknown[]) => mockReportClientError(...args),
  reloadOnceForChunkError: (...args: unknown[]) => mockReloadOnceForChunkError(...args),
}));

import i18n from 'i18next';
import de from '../translations/languages/de.json';
import fr from '../translations/languages/fr.json';
import itLang from '../translations/languages/it.json';
import {
  catalogBackend,
  isLanguageReady,
  languageCatalogs,
  onLanguageReady,
  setupLanguages,
} from '../translations';

function read(language: string): Promise<[unknown, unknown]> {
  return new Promise((resolve) => catalogBackend.read(language, 'translation', (err, data) => resolve([err, data])));
}

describe('translation catalogs', () => {
  beforeEach(() => jest.clearAllMocks());

  describe('catalogBackend', () => {
    it('is an i18next backend whose init does nothing', () => {
      expect(catalogBackend.type).toBe('backend');
      expect(catalogBackend.init({} as never, {}, {})).toBeUndefined();
    });

    it.each([
      ['de', de],
      ['fr', fr],
      ['it', itLang],
    ])('reads the %s catalog from its chunk', async (language, catalog) => {
      await expect(read(language)).resolves.toEqual([null, catalog]);
    });

    it('answers an empty catalog at once for a language without one', () => {
      const callback = jest.fn();

      for (const language of ['en', 'en-US', 'dev', 'es']) catalogBackend.read(language, 'translation', callback);

      expect(callback.mock.calls).toEqual([
        [null, {}],
        [null, {}],
        [null, {}],
        [null, {}],
      ]);
    });

    it('reports a failed catalog chunk and reloads once, like every chunk failure', async () => {
      const original = languageCatalogs.de;
      const error = Object.assign(new Error('Loading chunk lang-de failed.'), { name: 'ChunkLoadError' });
      languageCatalogs.de = () => Promise.reject(error);

      try {
        await expect(read('de')).resolves.toEqual([error, false]);
      } finally {
        languageCatalogs.de = original;
      }

      expect(mockReportClientError).toHaveBeenCalledWith(error, window.location.pathname);
      expect(mockReloadOnceForChunkError).toHaveBeenCalledWith(error);
    });

    it('passes any other failure to i18next without reporting or reloading', async () => {
      const original = languageCatalogs.fr;
      const error = new Error('broken');
      languageCatalogs.fr = () => Promise.reject(error);

      try {
        await expect(read('fr')).resolves.toEqual([error, false]);
      } finally {
        languageCatalogs.fr = original;
      }

      expect(mockReportClientError).not.toHaveBeenCalled();
      expect(mockReloadOnceForChunkError).not.toHaveBeenCalled();
    });
  });

  describe('readiness', () => {
    it('is not ready before i18next is set up', () => {
      expect(isLanguageReady()).toBe(false);
    });

    it('is ready at once in English, loads a catalog on a change and stays ready across it', async () => {
      setupLanguages();

      // jsdom's browser language is English, which has no catalog
      expect(i18n.isInitialized).toBe(true);
      expect(isLanguageReady()).toBe(true);

      const change = i18n.changeLanguage('de');
      // the current language stays until the new catalog is there
      expect(isLanguageReady()).toBe(true);
      await change;

      expect(i18n.language).toBe('de');
      expect(isLanguageReady()).toBe(true);
      expect(i18n.getResourceBundle('de', 'translation')).toEqual(de);

      await i18n.changeLanguage('en');
    });

    it('calls a listener on every event that can make the language ready, until it unsubscribes', () => {
      const listener = jest.fn();
      const unsubscribe = onLanguageReady(listener);

      for (const event of ['initialized', 'loaded', 'failedLoading', 'languageChanged']) i18n.emit(event);
      expect(listener).toHaveBeenCalledTimes(4);

      unsubscribe();
      for (const event of ['initialized', 'loaded', 'failedLoading', 'languageChanged']) i18n.emit(event);
      expect(listener).toHaveBeenCalledTimes(4);
    });
  });
});
