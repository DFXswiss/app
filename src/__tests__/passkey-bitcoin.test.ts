import type { KeyRing } from '@dfx.swiss/wallet';
import {
  MAX_ADDRESSES,
  RECEIVE_MISMATCH,
  answeredReceiveIndex,
  bitcoinAddressHint,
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
    expect(bitcoinLabel('mainnet')).toBe('Bitcoin');
    expect(bitcoinLabel('testnet4')).toBe('Bitcoin Testnet4');
    expect(bitcoinLabel('regtest')).toBe('Bitcoin Regtest');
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
    expect(items[2]).toMatchObject({ txid: 'c', type: 'send', title: 't:Sent to yourself', date: '', pending: false });
  });

  it('links a transaction to a public explorer only where one exists and builds its wallet route', () => {
    expect(bitcoinExplorerTxUrl('mainnet', 'abc')).toBe('https://mempool.space/tx/abc');
    expect(bitcoinExplorerTxUrl('testnet4', 'abc')).toBe('https://mempool.space/testnet4/tx/abc');
    expect(bitcoinExplorerTxUrl('regtest', 'abc')).toBeUndefined();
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
  });

  it('shortens a long value in the middle and keeps a short one whole', () => {
    expect(shortMiddle('a'.repeat(20))).toBe('a'.repeat(20));
    expect(shortMiddle('a'.repeat(21))).toBe(`${'a'.repeat(10)}…${'a'.repeat(8)}`);
    expect(shortMiddle('abcdef', 2, 2)).toBe('abcdef');
    expect(shortMiddle('abcdefg', 2, 2)).toBe('ab…fg');
  });
});
