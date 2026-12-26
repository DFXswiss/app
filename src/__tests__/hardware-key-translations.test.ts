// The texts of the staff YubiKey screens are found in every catalog the way the app looks them up: translate() of
// settings.context.tsx joins the namespace and the English text with '.', and i18next splits that key at '.'. An
// English text whose part before a '.' is another text of the namespace (for example a title) stops at that text,
// and the English text shows in every language.

import i18n from 'i18next';
import de from '../translations/languages/de.json';
import fr from '../translations/languages/fr.json';
import itLang from '../translations/languages/it.json';

const NS = 'screens/hardware-key';

describe('translations of the staff YubiKey screens', () => {
  it.each([
    ['de', de],
    ['fr', fr],
    ['it', itLang],
  ])('finds every %s text the way the app looks it up', async (language, catalog) => {
    const instance = i18n.createInstance();
    await instance.init({
      lng: language,
      resources: { [language]: { translation: catalog } },
      interpolation: { escapeValue: false },
      nsSeparator: '>',
    });
    const texts = (catalog as Record<string, Record<string, string>>)[NS];

    const lost = Object.entries(texts)
      // the texts as the catalog holds them, placeholders included
      .filter(([key, text]) => instance.t([NS, key].join('.'), { defaultValue: key, skipInterpolation: true }) !== text)
      .map(([key]) => key);

    expect(lost).toEqual([]);
  });
});
