import i18n, { BackendModule, ReadCallback, ResourceKey } from 'i18next';
import LanguageDetector from 'i18next-browser-languagedetector';
import { initReactI18next } from 'react-i18next';
import { FeatureFlags } from '../config/feature-flags';
import { isChunkLoadError, reloadOnceForChunkError, reportClientError } from '../util/client-error';
import { storageRemove } from '../util/safe-storage';

// The key in which the language detector caches the language by default.
export const DETECTOR_LANGUAGE_KEY = 'i18nextLng';

// The catalogs of the translated languages, each in a chunk of its own: together they are about 600 kB, and a visitor
// needs at most one of them (English needs none, the keys are the English texts). Loading them on demand keeps them
// out of the entry chunk (#1181).
export const languageCatalogs: Record<string, () => Promise<{ default: ResourceKey }>> = {
  de: () => import(/* webpackChunkName: "lang-de" */ './languages/de.json'),
  fr: () => import(/* webpackChunkName: "lang-fr" */ './languages/fr.json'),
  it: () => import(/* webpackChunkName: "lang-it" */ './languages/it.json'),
};

// An i18next backend over languageCatalogs. A language without a catalog (English, the fallback `dev`, any other)
// answers an empty catalog at once, so i18next shows the keys, which are the English texts.
//
// A catalog chunk that fails to load (a deploy replaced it while the tab was open) is handled like every other chunk
// failure (client-error.ts): reported, and the standalone app reloads once to get the new chunks. i18next does not
// retry the read (it retries only a failure that comes with data): the namespace fails and the English texts show at
// once.
export const catalogBackend: BackendModule = {
  type: 'backend',
  init: () => undefined,
  read(language: string, _namespace: string, callback: ReadCallback) {
    const load = languageCatalogs[language];
    if (!load) {
      callback(null, {});
      return;
    }

    load().then(
      (catalog) => callback(null, catalog.default),
      (error: unknown) => {
        if (isChunkLoadError(error)) {
          reportClientError(error, window.location.pathname);
          reloadOnceForChunkError(error);
        }
        callback(error as Error, false);
      },
    );
  },
};

// While languageFromAccount is on, the standalone app removes the language the detector cached earlier. Only the
// standalone start calls it (boot-standalone.ts): the widget and the library run on the host page's origin, where
// the key may belong to the host page's own i18next, and leave its storage alone (SEC-076).
export function removeCachedLanguage(): void {
  if (FeatureFlags.languageFromAccount) storageRemove('localStorage', DETECTOR_LANGUAGE_KEY);
}

export function setupLanguages() {
  // While languageFromAccount is on, the detector reads only the browser and caches nothing on the device; the app
  // language itself comes from settings.context.tsx.
  i18n
    .use(catalogBackend)
    .use(initReactI18next)
    .use(LanguageDetector)
    .init({
      // Initialise at once rather than on the next tick: the catalog of the detected language starts loading while
      // the rest of the app boots, and a language without a catalog is ready before the first render.
      initImmediate: false,
      interpolation: {
        escapeValue: false,
      },
      nsSeparator: '>',
      ...(FeatureFlags.languageFromAccount && { detection: { order: ['navigator', 'htmlTag'], caches: [] } }),
    });
}

// True once the catalog of the current language is loaded (or failed to load, then the English texts show). A later
// language change keeps the current language until the new catalog is there, so this stays true across it.
export function isLanguageReady(): boolean {
  // isInitialized is undefined until init has run
  return Boolean(i18n.isInitialized) && i18n.hasLoadedNamespace('translation');
}

// Calls listener whenever the current language's catalog may have become ready; returns the unsubscribe.
export function onLanguageReady(listener: () => void): () => void {
  i18n.on('initialized', listener);
  i18n.on('loaded', listener);
  i18n.on('failedLoading', listener);
  i18n.on('languageChanged', listener);
  return () => {
    i18n.off('initialized', listener);
    i18n.off('loaded', listener);
    i18n.off('failedLoading', listener);
    i18n.off('languageChanged', listener);
  };
}
