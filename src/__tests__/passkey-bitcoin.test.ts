import type { KeyRing } from '@dfx.swiss/wallet';
import {
  MAX_ADDRESSES,
  RECEIVE_MISMATCH,
  amountSats,
  amountText,
  answeredReceiveIndex,
  bitcoinAddressHint,
  browserLanguages,
  btcText,
  decimalSeparator,
  typedSeparator,
  parseBtc,
  switchAmountUnit,
  bitcoinBlockchain,
  bitcoinExplorerTxUrl,
  bitcoinLabel,
  formatBtc,
  formatSignedBtc,
  historyItems,
  parseSats,
  receiveAddress,
  satsFromBtc,
  sendAddresses,
  shortMiddle,
  isHistoryId,
  opaqueTxLinks,
  txPageId,
  walletTxPath,
} from '../components/home/wallet/passkey-bitcoin';
import { FeatureFlags } from '../config/feature-flags';

// wallet-api's opaque id of a history entry: h- and 22 base64url characters.
const HISTORY_ID = 'h-Ab3_xY9-Qr7tUv1wZk2mNo';

function ring(): KeyRing & { bitcoinAddress: jest.Mock } {
  return {
    bitcoinAddress: jest.fn((_account: number, index: number) => ({ address: `bcrt1qaddr${index}` })),
  } as unknown as KeyRing & { bitcoinAddress: jest.Mock };
}

describe('passkey bitcoin helpers', () => {
  it('maps each network to its wallet-api blockchain and label', () => {
    expect(bitcoinBlockchain('mainnet')).toBe('Bitcoin');
    expect(bitcoinBlockchain('testnet4')).toBe('BitcoinTestnet4');
    expect(bitcoinBlockchain('regtest')).toBe('BitcoinRegtest');
    expect(bitcoinBlockchain('mutinynet')).toBe('BitcoinMutinynet');
    expect(bitcoinLabel('mainnet')).toBe('Bitcoin');
    expect(bitcoinLabel('testnet4')).toBe('Bitcoin Testnet4');
    expect(bitcoinLabel('regtest')).toBe('Bitcoin Regtest');
    expect(bitcoinLabel('mutinynet')).toBe('Bitcoin Testnet (Mutinynet)');
  });

  it('derives a receive address on account 0', () => {
    const keys = ring();
    expect(receiveAddress(keys, 3)).toBe('bcrt1qaddr3');
    expect(keys.bitcoinAddress).toHaveBeenLastCalledWith(0, 3);
  });

  it("accepts wallet-api's receive index only as a whole number below 50 whose address this device derives", () => {
    const keys = ring();
    const addresses = [{ address: 'bcrt1qaddr0' }];
    expect(answeredReceiveIndex(keys, { addresses })).toBeUndefined();
    expect(answeredReceiveIndex(keys, { addresses, receiveIndex: 0 })).toBe(0);
    expect(answeredReceiveIndex(keys, { addresses, receiveIndex: 7, receiveAddress: 'bcrt1qaddr7' })).toBe(7);
    expect(answeredReceiveIndex(keys, { addresses, receiveIndex: MAX_ADDRESSES - 1 })).toBe(MAX_ADDRESSES - 1);
    for (const receiveIndex of [-1, 1.5, MAX_ADDRESSES, Number.NaN]) {
      expect(() => answeredReceiveIndex(keys, { addresses, receiveIndex })).toThrow(RECEIVE_MISMATCH);
    }
    expect(() => answeredReceiveIndex(keys, { addresses, receiveIndex: 2, receiveAddress: 'bc1qforeign' })).toThrow(
      RECEIVE_MISMATCH,
    );
  });

  it('offers the addresses wallet-api watches and the receive address at the answered index as change', () => {
    const keys = ring();
    const watched = Array.from({ length: 60 }, (_, index) => ({ address: `w${index}` }));
    expect(sendAddresses(keys, { addresses: watched.slice(0, 7) }, 2)).toEqual({
      addresses: ['w0', 'w1', 'w2', 'w3', 'w4', 'w5', 'w6'],
      changeAddress: 'bcrt1qaddr2',
    });
    expect(sendAddresses(keys, { addresses: watched }, 49).addresses).toHaveLength(MAX_ADDRESSES);
  });

  it('parses whole sats only; whether an amount can be paid, zero included, is wallet-api answer', () => {
    expect(parseSats(' 1500 ')).toBe('1500');
    expect(parseSats('0')).toBe('0');
    expect(parseSats('007')).toBe('7');
    expect(parseSats('1.5')).toBeUndefined();
    expect(parseSats('-1')).toBeUndefined();
    expect(parseSats('')).toBeUndefined();
  });

  it("takes the decimal separator from the app's language", () => {
    expect(decimalSeparator('en-US')).toBe('.');
    expect(decimalSeparator('de-DE')).toBe(',');
    expect(decimalSeparator('fr-FR')).toBe(',');
    expect(decimalSeparator('it-IT')).toBe(',');
  });

  it('falls back to a point when the language names no decimal separator', () => {
    const spy = jest
      .spyOn(Intl.NumberFormat.prototype, 'formatToParts')
      .mockReturnValue([{ type: 'integer', value: '2' }]);
    try {
      expect(decimalSeparator('de-DE')).toBe('.');
    } finally {
      spy.mockRestore();
    }
  });

  it.each([
    ['the app language', ['de-DE'], ','],
    ['a browser language after an English app', ['en-US', 'en-GB', 'de-CH', 'de-DE'], ','],
    ['French in the browser', ['en-US', 'fr-FR'], ','],
    ['only point languages', ['en-US', 'en-GB', 'de-CH', 'ja-JP'], '.'],
    ['no language', [], '.'],
    ['a tag Intl refuses beside a point language', ['en-US', 'not a tag!'], '.'],
    ['a tag Intl refuses beside a comma language', ['not a tag!', 'it-IT'], ','],
  ])('lets the user type a comma for %s', (_label, locales, separator) => {
    expect(typedSeparator(locales)).toBe(separator);
  });

  it("reads the browser's languages, else its language, else none", () => {
    expect(browserLanguages({ languages: ['en-US', 'de-DE'], language: 'en-US' })).toEqual(['en-US', 'de-DE']);
    expect(browserLanguages({ languages: [], language: 'de-DE' })).toEqual(['de-DE']);
    expect(browserLanguages({ language: 'fr-FR' })).toEqual(['fr-FR']);
    expect(browserLanguages({ languages: [], language: '' })).toEqual([]);
    expect(browserLanguages(null)).toEqual([]);
    expect(browserLanguages()).toEqual(navigator.languages);
    // Outside a browser (no navigator) there is no language either.
    const previous = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
    Object.defineProperty(globalThis, 'navigator', { configurable: true, value: undefined });
    try {
      expect(browserLanguages()).toEqual([]);
    } finally {
      Object.defineProperty(globalThis, 'navigator', previous as PropertyDescriptor);
    }
  });

  it.each([
    ['1', '100000000'],
    ['0', '0'],
    ['0.0015', '150000'],
    ['0.00000001', '1'],
    ['.5', '50000000'],
    ['0.5', '50000000'],
    ['5.', '500000000'],
    [' 0.1 ', '10000000'],
    ['00012.3', '1230000000'],
    ['0.12345678', '12345678'],
    ['21000000', '2100000000000000'],
    ['21000000.00000001', '2100000000000001'],
    ['123456789012345678901234567890', '12345678901234567890123456789000000000'],
    ['0.00000000', '0'],
  ])('reads the BTC text %s as %s sats with a point', (text, sats) => {
    expect(parseBtc(text)).toBe(sats);
    expect(parseBtc(text, '.')).toBe(sats);
    expect(parseBtc(text, ',')).toBe(sats);
  });

  it.each(['0,0015', '1,5', ',5'])('reads the comma of %s only where the language writes one', (text) => {
    expect(parseBtc(text, ',')).toBe(parseBtc(text.replace(',', '.')));
    expect(parseBtc(text, '.')).toBeUndefined();
    expect(parseBtc(text)).toBeUndefined();
  });

  it.each([
    ['nine decimals', '0.123456789'],
    ['nine decimals with a comma', '0,000000001'],
    ['nothing', ''],
    ['blanks', '   '],
    ['a point alone', '.'],
    ['a comma alone', ','],
    ['two points', '1.2.3'],
    ['a point and a comma', '1.2,3'],
    ['a thousands separator', '1,000.5'],
    ['a Swiss thousands separator', "1'000"],
    ['a blank inside', '1 000'],
    ['a minus sign', '-1'],
    ['a plus sign', '+1'],
    ['an exponent', '1e-8'],
    ['letters', 'abc'],
    ['a unit', '0.1 BTC'],
    ['Infinity', 'Infinity'],
    ['NaN', 'NaN'],
    ['a hexadecimal number', '0x10'],
    ['Arabic-Indic digits', '١'],
  ])('refuses %s without rounding or truncating', (_label, text) => {
    expect(parseBtc(text, ',')).toBeUndefined();
    expect(parseBtc(text, '.')).toBeUndefined();
  });

  it.each([
    [150000, '.', '0.0015'],
    ['1', '.', '0.00000001'],
    ['0', '.', '0'],
    ['100000000', '.', '1'],
    ['2100000000000000', '.', '21000000'],
    ['12345678901', ',', '123,45678901'],
    ['50000000', ',', '0,5'],
    ['000150000', '.', '0.0015'],
  ])('writes %s sats as exact BTC with %s', (sats, separator, text) => {
    expect(btcText(sats, separator)).toBe(text);
  });

  it('writes BTC with a point by default and nothing for what is no whole number of sats', () => {
    expect(btcText('150000')).toBe('0.0015');
    expect(btcText('1.5')).toBeUndefined();
    expect(btcText(-5)).toBeUndefined();
    expect(btcText('')).toBeUndefined();
    expect(btcText(1e21)).toBeUndefined();
  });

  it('reads and writes the amount in the unit the user chose', () => {
    expect(amountSats('0,0015', 'btc', ',')).toBe('150000');
    expect(amountSats('0.0015', 'btc')).toBe('150000');
    expect(amountSats('150000', 'sats')).toBe('150000');
    expect(amountSats('0.0015', 'sats')).toBeUndefined();
    expect(amountText('150000', 'btc', ',')).toBe('0,0015');
    expect(amountText('150000', 'btc')).toBe('0.0015');
    expect(amountText('150000', 'sats', ',')).toBe('150000');
  });

  it('converts the text exactly when the unit changes and clears a text that is no amount', () => {
    expect(switchAmountUnit('150000', 'sats', 'btc')).toBe('0.0015');
    expect(switchAmountUnit('150000', 'sats', 'btc', ',')).toBe('0,0015');
    expect(switchAmountUnit('0,0015', 'btc', 'sats', ',')).toBe('150000');
    expect(switchAmountUnit('0.00000001', 'btc', 'sats')).toBe('1');
    expect(switchAmountUnit('100000000', 'sats', 'btc')).toBe('1');
    expect(switchAmountUnit('007', 'sats', 'btc')).toBe('0.00000007');
    expect(switchAmountUnit('', 'sats', 'btc')).toBe('');
    expect(switchAmountUnit('', 'btc', 'sats')).toBe('');
    expect(switchAmountUnit('1.5', 'sats', 'btc')).toBe('');
    expect(switchAmountUnit('0.123456789', 'btc', 'sats')).toBe('');
    expect(switchAmountUnit('abc', 'btc', 'btc')).toBe('abc');
    // An English app on a German device: the typed comma is read, the new text is written with a point.
    expect(switchAmountUnit('0,0015', 'btc', 'sats', '.', ',')).toBe('150000');
    expect(switchAmountUnit('150000', 'sats', 'btc', '.', ',')).toBe('0.0015');
    expect(switchAmountUnit('0,0015', 'btc', 'sats', '.', '.')).toBe('');
  });

  it('converts and formats amounts', () => {
    expect(satsFromBtc(0.00012345)).toBe('12345');
    expect(satsFromBtc('0.123456789')).toBe('12345678');
    expect(formatBtc(12345)).toBe('0.00012345 BTC');
    expect(formatBtc('100000000')).toBe('1 BTC');
    expect(formatSignedBtc(5000)).toBe('+0.00005 BTC');
    expect(formatSignedBtc(-5000)).toBe('-0.00005 BTC');
    expect(formatSignedBtc(0)).toBe('0 BTC');
  });

  it('maps wallet-api history rows to the list layout', () => {
    const translate = (key: string) => `t:${key}`;
    const items = historyItems(
      [
        { txid: 'a', confirmed: true, time: 1764288000, netAmount: 1000, direction: 'incoming' },
        { txid: 'b', confirmed: false, time: null, netAmount: -2000, direction: 'outgoing' },
        { txid: 'c', confirmed: true, netAmount: -100, direction: 'self' },
      ],
      translate,
      'en-US',
    );
    expect(items[0]).toEqual({
      txid: 'a',
      type: 'receive',
      title: 't:Received Bitcoin',
      date: new Date(1764288000 * 1000).toLocaleDateString('en-US'),
      amount: '+0.00001 BTC',
      direction: 'in',
      fiatValue: '',
      pending: false,
      pendingLabel: 'Unconfirmed',
      onchain: true,
    });
    // No block time: no date, so a pending row reads "Unconfirmed" once (its pending label) and a confirmed row never.
    expect(items[1]).toMatchObject({
      type: 'send',
      title: 't:Sent Bitcoin',
      date: '',
      direction: 'out',
      pending: true,
      pendingLabel: 'Unconfirmed',
    });
    expect(items[2]).toMatchObject({
      txid: 'c',
      type: 'send',
      title: 't:Sent to yourself',
      ownTitle: true,
      date: '',
      pending: false,
    });
    expect(items[1]).not.toHaveProperty('ownTitle');
  });

  it('links a transaction to a public explorer only where one exists and builds its wallet route', () => {
    expect(bitcoinExplorerTxUrl('mainnet', 'abc')).toBe('https://mempool.space/tx/abc');
    expect(bitcoinExplorerTxUrl('testnet4', 'abc')).toBe('https://mempool.space/testnet4/tx/abc');
    expect(bitcoinExplorerTxUrl('regtest', 'abc')).toBeUndefined();
    expect(bitcoinExplorerTxUrl('mutinynet', 'abc')).toBe('https://mutinynet.com/tx/abc');
    expect(bitcoinExplorerTxUrl('mainnet', 'a/b')).toBe('https://mempool.space/tx/a%2Fb');
    expect(walletTxPath('abc')).toBe('/wallet/tx/abc');
    expect(walletTxPath('a/b?c')).toBe('/wallet/tx/a%2Fb%3Fc');
    expect(walletTxPath(HISTORY_ID)).toBe(`/wallet/tx/${HISTORY_ID}`);
  });

  it("keeps wallet-api's opaque history id on the list row", () => {
    const [row] = historyItems(
      [{ txid: 'a', confirmed: true, netAmount: 1, direction: 'incoming', historyId: HISTORY_ID }],
      (key: string) => key,
      'en-US',
    );
    expect(row).toMatchObject({ txid: 'a', historyId: HISTORY_ID });
  });

  it('accepts as history id only h- with 22 base64url characters', () => {
    expect(isHistoryId(HISTORY_ID)).toBe(true);
    expect(isHistoryId(`h-${'A'.repeat(21)}_`)).toBe(true);
    for (const value of [
      undefined,
      42,
      '',
      'a'.repeat(64),
      'h-',
      `h-${'A'.repeat(21)}`,
      `h-${'A'.repeat(23)}`,
      `H-${'A'.repeat(22)}`,
      `h-${'A'.repeat(21)}+`,
      `h-${'A'.repeat(21)}=`,
      `h-${'A'.repeat(21)}/`,
      ` ${HISTORY_ID}`,
      'c-1-abc',
      'd-123',
    ]) {
      expect(isHistoryId(value)).toBe(false);
    }
  });

  describe('opaque transaction links', () => {
    const original = FeatureFlags.walletOpaqueTxIds;
    afterEach(() => {
      FeatureFlags.walletOpaqueTxIds = original;
    });

    it("are on only while the app's walletOpaqueTxIds and wallet-api's opaqueHistoryIds are both on", () => {
      const families = { bitcoin: true };
      FeatureFlags.walletOpaqueTxIds = true;
      expect(opaqueTxLinks({ families, features: { opaqueHistoryIds: true } })).toBe(true);
      expect(opaqueTxLinks({ families, features: { opaqueHistoryIds: false } })).toBe(false);
      expect(opaqueTxLinks({ families, features: {} })).toBe(false);
      // An older wallet-api answers no features at all.
      expect(opaqueTxLinks({ families })).toBe(false);
      FeatureFlags.walletOpaqueTxIds = false;
      expect(opaqueTxLinks({ families, features: { opaqueHistoryIds: true } })).toBe(false);
      expect(opaqueTxLinks({ families })).toBe(false);
    });

    it('name the page of a row by its history id, and give a row without one no page', () => {
      expect(txPageId({ txid: 'a', historyId: HISTORY_ID }, true)).toBe(HISTORY_ID);
      expect(txPageId({ txid: 'a' }, true)).toBeUndefined();
      expect(txPageId({ txid: 'a', historyId: 'c-1-a' }, true)).toBeUndefined();
      expect(txPageId({ historyId: HISTORY_ID }, true)).toBe(HISTORY_ID);
    });

    it('keep the txid as page id while they are off', () => {
      expect(txPageId({ txid: 'a', historyId: HISTORY_ID }, false)).toBe('a');
      expect(txPageId({ txid: 'a' }, false)).toBe('a');
      expect(txPageId({ txid: '' }, false)).toBeUndefined();
      expect(txPageId({ historyId: HISTORY_ID }, false)).toBeUndefined();
    });
  });

  it('prices no row in the app: wallet-api names no fiat value per transaction', () => {
    const items = historyItems(
      [
        { txid: 'a', confirmed: true, time: 1764288000, netAmount: 150000, direction: 'incoming' },
        { txid: 'b', confirmed: true, time: 1764288000, netAmount: -25000, direction: 'outgoing' },
      ],
      (key: string) => key,
      'en-US',
    );
    expect(items.map((item) => item.fiatValue)).toEqual(['', '']);
  });

  it('names the address hint for each network', () => {
    expect(bitcoinAddressHint('mainnet')).toBe('Starts with bc1, 1 or 3.');
    expect(bitcoinAddressHint('testnet4')).toBe('Starts with tb1, m, n or 2.');
    expect(bitcoinAddressHint('regtest')).toBe('Starts with bcrt1.');
    expect(bitcoinAddressHint('mutinynet')).toBe('Starts with tb1, m, n or 2.');
  });

  it('shortens a long value in the middle and keeps a short one whole', () => {
    expect(shortMiddle('a'.repeat(20))).toBe('a'.repeat(20));
    expect(shortMiddle('a'.repeat(21))).toBe(`${'a'.repeat(10)}…${'a'.repeat(8)}`);
    expect(shortMiddle('abcdef', 2, 2)).toBe('abcdef');
    expect(shortMiddle('abcdefg', 2, 2)).toBe('ab…fg');
  });
});
