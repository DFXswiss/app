import i18n from 'i18next';
import LanguageDetector from 'i18next-browser-languagedetector';
import { initReactI18next } from 'react-i18next';
import { FeatureFlags } from '../config/feature-flags';
import { storageRemove } from '../util/safe-storage';
import de from './languages/de.json';
import fr from './languages/fr.json';
import it from './languages/it.json';

// The key in which the language detector caches the language by default.
export const DETECTOR_LANGUAGE_KEY = 'i18nextLng';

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
    .use(initReactI18next)
    .use(LanguageDetector)
    .init({
      resources: {
        de: { translation: de },
        fr: { translation: fr },
        it: { translation: it },
      },
      interpolation: {
        escapeValue: false,
      },
      nsSeparator: '>',
      ...(FeatureFlags.languageFromAccount && { detection: { order: ['navigator', 'htmlTag'], caches: [] } }),
    });
}
