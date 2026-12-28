import { readFileSync } from 'fs';
import i18n from 'i18next';
import { join } from 'path';
import { setupLanguages } from '../translations';
import de from '../translations/languages/de.json';
import fr from '../translations/languages/fr.json';
import italian from '../translations/languages/it.json';

const WATCH_HINT =
  'If an app does not accept {{multipath}}, use the two single descriptors. Electrum and BlueWallet need the SegWit account public key; with the plain account public key they show other addresses.';
const ADDRESS_LIST_HINT =
  "The first address in the other wallet's address list must be the same as this one. Its receive screen may show a later address.";

// The texts of the "Open your wallet outside DFX" sheet (M-04).
const exitKeys = [
  'Open your wallet outside DFX',
  'Standard wallets and watch-only',
  'Your wallet follows open standards. With your 12 recovery words you can open it in another Bitcoin wallet such as Sparrow, BlueWallet, Electrum or Blockstream App, also without DFX.',
  'Read the step-by-step guide',
  'Never type your 12 words into a website. DFX will never ask for them.',
  'Restore with your 12 words',
  'Wallet type',
  'Native SegWit (BIP84)',
  'Derivation path',
  'Passphrase',
  'None',
  'First receive address',
  ADDRESS_LIST_HINT,
  'Ethereum & EVM (MetaMask)',
  'Watch-only wallet',
  'With this, another app sees your balance but cannot spend anything.',
  'Master fingerprint',
  'Descriptor',
  'Descriptor, receive addresses only',
  'Descriptor, change addresses only',
  'SegWit account public key (Electrum, BlueWallet)',
  'Account public key',
  'Copy',
  'Show QR code',
  'QR code: {{label}}',
  WATCH_HINT,
];

// Product and standard names read the same: "Native SegWit (BIP84)" is the term the other wallets show, so a user
// finds it there. German keeps "Passphrase" and "Descriptor", Italian "Passphrase".
const unchanged: Record<string, string[]> = {
  de: ['Native SegWit (BIP84)', 'Ethereum & EVM (MetaMask)', 'Passphrase', 'Descriptor'],
  fr: ['Native SegWit (BIP84)', 'Ethereum & EVM (MetaMask)'],
  it: ['Native SegWit (BIP84)', 'Ethereum & EVM (MetaMask)', 'Passphrase'],
};

const catalogs = [
  ['de', de['screens/home']],
  ['fr', fr['screens/home']],
  ['it', italian['screens/home']],
] as const;

it('translates every text of the exit sheet in German, French and Italian', () => {
  for (const [language, catalog] of catalogs) {
    const messages = catalog as Record<string, string>;
    for (const key of exitKeys) {
      const value = messages[key];
      expect(typeof value).toBe('string');
      expect(value.trim()).toBe(value);
      expect(value).not.toBe('');
      if (!unchanged[language].includes(key)) expect(value).not.toBe(key);
    }
    expect(messages['QR code: {{label}}']).toContain('{{label}}');
    expect(messages[WATCH_HINT]).toContain('{{multipath}}');
    expect(messages[WATCH_HINT]).toContain('Electrum');
  }
});

// The app resolves texts as t('screens/home.<key>') with nsSeparator '>': a key holding '>' is cut there and falls
// back to English. Resolving through the real setup catches that, which a check of the JSON files cannot.
it('resolves every text of the exit sheet through the app i18next setup', async () => {
  setupLanguages();
  try {
    for (const [language, catalog] of catalogs) {
      await i18n.changeLanguage(language);
      for (const key of exitKeys) {
        expect(key).not.toContain('>');
        const expected = (catalog as Record<string, string>)[key]
          .replace('{{multipath}}', '<0;1>')
          .replace('{{label}}', 'X');
        expect(i18n.t(`screens/home.${key}`, key, { multipath: '<0;1>', label: 'X' })).toBe(expected);
      }
    }
  } finally {
    await i18n.changeLanguage('en');
  }
});

// JSON.parse keeps the last of two equal keys, so a text added twice would silently replace the earlier
// translation of another screen. The catalogs are read as text to see every key of `screens/home`.
it('adds no text twice to the screens/home catalog', () => {
  for (const language of ['de', 'fr', 'it']) {
    const text = readFileSync(join(__dirname, '../translations/languages', `${language}.json`), 'utf8');
    const start = text.indexOf('\n  "screens/home": {');
    const end = text.indexOf('\n  },', start);
    expect(start).toBeGreaterThan(-1);
    const keys = Array.from(text.slice(start, end).matchAll(/^ {4}"((?:[^"\\]|\\.)*)":/gm), (match) => match[1]);
    expect(keys.length).toBeGreaterThan(exitKeys.length);
    expect(keys.filter((key, index) => keys.indexOf(key) !== index)).toEqual([]);
  }
});

it('keeps the wallet type as the other wallets name it', () => {
  for (const [, catalog] of catalogs) {
    expect((catalog as Record<string, string>)['Native SegWit (BIP84)']).toBe('Native SegWit (BIP84)');
  }
});

it('names the page in German as the measure does', () => {
  expect((de['screens/home'] as Record<string, string>)['Open your wallet outside DFX']).toBe(
    'Wallet ausserhalb von DFX öffnen',
  );
});
