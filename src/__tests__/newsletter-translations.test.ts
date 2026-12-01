// Every text the newsletter screens translate exists in each maintained language, and no language keeps a text the
// screens no longer use.

import { readFileSync } from 'fs';
import { join } from 'path';
import de from 'src/translations/languages/de.json';
import fr from 'src/translations/languages/fr.json';
import itLang from 'src/translations/languages/it.json';
import { NEWSLETTER_STATUS_LABELS } from 'src/util/newsletter.util';

const SCREENS = ['dashboard-newsletter.screen.tsx', 'dashboard-newsletter-detail.screen.tsx'];

function translatedTexts(): string[] {
  const texts = SCREENS.flatMap((file) => {
    const source = readFileSync(join(__dirname, '../screens', file), 'utf8');
    return Array.from(source.matchAll(/translate\(\s*(?:T|'screens\/newsletter'),\s*'([^']+)'/g), (m) => m[1]);
  });
  return Array.from(new Set([...texts, ...Object.values(NEWSLETTER_STATUS_LABELS)])).sort();
}

const languages = { de, fr, it: itLang } as unknown as Record<string, Record<string, Record<string, string>>>;

describe('newsletter translations', () => {
  it('finds the texts of both screens', () => {
    const texts = translatedTexts();

    expect(texts).toContain('Newsletters');
    expect(texts).toContain('Not measured');
    expect(texts).toContain('Not started');
    expect(texts.length).toBeGreaterThan(50);
  });

  it.each(Object.keys(languages))('has exactly the texts of the screens in %s', (lang) => {
    const section = languages[lang]['screens/newsletter'];

    expect(Object.keys(section).sort()).toEqual(translatedTexts());
    for (const [text, translation] of Object.entries(section)) {
      expect(translation.trim()).not.toBe('');
      expect(translation.match(/{{\w+}}/g)?.sort()).toEqual(text.match(/{{\w+}}/g)?.sort());
    }
  });
});
