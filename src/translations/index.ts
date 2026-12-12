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

export function setupLanguages() {
  // While languageFromAccount is on, the detector reads only the browser and caches nothing on the device, and a value
  // it cached earlier is removed; the app language itself comes from settings.context.tsx.
  if (FeatureFlags.languageFromAccount) storageRemove('localStorage', DETECTOR_LANGUAGE_KEY);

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
