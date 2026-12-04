import de from '../translations/languages/de.json';
import fr from '../translations/languages/fr.json';
import italian from '../translations/languages/it.json';

const WATCH_HINT =
  'If an app does not accept <0;1>, use the two single descriptors. Electrum and BlueWallet need the SegWit account public key; with the plain account public key they show other addresses.';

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
  'The first receive address in the other wallet must be the same as this one.',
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
    expect(messages[WATCH_HINT]).toContain('<0;1>');
    expect(messages[WATCH_HINT]).toContain('Electrum');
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
