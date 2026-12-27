import de from '../translations/languages/de.json';
import fr from '../translations/languages/fr.json';
import italian from '../translations/languages/it.json';

// The passkey confirmation of a Lightning payment names the passkey in each language the app ships with one name and
// one grammatical gender, the ones the rest of the app uses most: German «Passkey» (masculine: der, dein, dem),
// French «clé d’accès» (feminine), Italian «passkey» (feminine: la, tua, della). English is the key itself.
const LIGHTNING_PASSKEY_TEXTS = [
  'Your passkey could not be verified. Nothing was sent or changed. Please try again with the passkey of this wallet.',
  'The passkey request has run out. Nothing was sent. Please start again.',
  'The passkey was not asked. Nothing was sent. Please try again.',
  'Your account asks for your passkey to confirm this payment. Nothing was sent. Please start the payment again.',
  'Nothing was sent yet. Confirm this payment with your passkey.',
  'Your passkey is asked when you confirm.',
  'Confirm with your passkey…',
  'The passkey was not confirmed',
  'The passkey was not confirmed. Nothing was sent.',
];

type Catalog = { 'screens/home': Record<string, string> };
const text = (catalog: unknown, key: string): string => (catalog as Catalog)['screens/home'][key];

describe('the name of the passkey in the texts of the Lightning passkey confirmation', () => {
  it.each(LIGHTNING_PASSKEY_TEXTS)('is «clé d’accès», feminine, in French: %s', (key) => {
    const value = text(fr, key);
    expect(value).toMatch(/clé d’accès/);
    expect(value).not.toMatch(/passkey/i);
    expect(value).not.toMatch(/\b(le|un|du|au)\s+clé/i);
    expect(value).not.toMatch(/clé d’accès n’a pas été (demandé|confirmé)(?!e)/);
  });

  it.each(LIGHTNING_PASSKEY_TEXTS)('is «Passkey», masculine, in German: %s', (key) => {
    const value = text(de, key);
    expect(value).toMatch(/Passkey/);
    expect(value).not.toMatch(/\b(die|eine|deine|keine|diese)\s+Passkey(?![-s])/i);
  });

  it.each(LIGHTNING_PASSKEY_TEXTS)('is «passkey», feminine, in Italian: %s', (key) => {
    const value = text(italian, key);
    expect(value).toMatch(/passkey/i);
    expect(value).not.toMatch(/\b(il|un|del|al|dal|nel|sul|lo|tuo|questo)\s+passkey/i);
    expect(value).not.toMatch(/passkey non è stato/i);
  });
});
