// Covers only the screens/error keys of the backend texts the error screen accepts from its URL.

import de from 'src/translations/languages/de.json';
import fr from 'src/translations/languages/fr.json';
import itLang from 'src/translations/languages/it.json';

type Lang = 'de' | 'fr' | 'it';

const languages: Record<Lang, { 'screens/error': Record<string, string> }> = {
  de: de as { 'screens/error': Record<string, string> },
  fr: fr as { 'screens/error': Record<string, string> },
  it: itLang as { 'screens/error': Record<string, string> },
};

const EXPECTED: Record<string, Record<Lang, string>> = {
  'Login link expired': {
    de: 'Der Login-Link ist abgelaufen',
    fr: 'Le lien de connexion a expiré',
    it: 'Il link di accesso è scaduto',
  },
  'User data is merged': {
    de: 'Die Benutzerdaten wurden zusammengeführt',
    fr: 'Les données utilisateur ont été fusionnées',
    it: 'I dati utente sono stati uniti',
  },
  'The country of IP address is not allowed': {
    de: 'Das Land der IP-Adresse ist nicht zugelassen',
    fr: "Le pays de l'adresse IP n'est pas autorisé",
    it: "Il paese dell'indirizzo IP non è consentito",
  },
};

const cases = Object.entries(EXPECTED).flatMap(([key, values]) =>
  (Object.keys(values) as Lang[]).map((lang) => [lang, key, values[lang]] as const),
);

describe('error screen backend text translations', () => {
  it.each(cases)('defines the %s sentence for "%s" in screens/error', (lang, key, expected) => {
    expect(languages[lang]['screens/error'][key]).toBe(expected);
  });
});
