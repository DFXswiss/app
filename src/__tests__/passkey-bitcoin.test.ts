import type { KeyRing } from '@dfx.swiss/wallet';
import {
  ADDRESS_GAP,
  MAX_ADDRESSES,
  bitcoinAddressHint,
  bitcoinBlockchain,
  bitcoinExplorerTxUrl,
  bitcoinLabel,
  coveredIndex,
  discoverAccount,
  discoveryCount,
  formatBtc,
  formatSignedBtc,
  historyItems,
  needsMoreAddresses,
  nextReceiveIndex,
  parseSats,
  receiveAddress,
  receiveAddresses,
  satsFromBtc,
  sendAddresses,
  shortMiddle,
  walletTxPath,
} from '../components/home/wallet/passkey-bitcoin';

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

  it('derives receive addresses on account 0 and clamps the count to 1..50', () => {
    const keys = ring();
    expect(receiveAddress(keys, 3)).toBe('bcrt1qaddr3');
    expect(keys.bitcoinAddress).toHaveBeenLastCalledWith(0, 3);
    expect(receiveAddresses(keys, 0)).toEqual(['bcrt1qaddr0']);
    expect(receiveAddresses(keys, 2)).toEqual(['bcrt1qaddr0', 'bcrt1qaddr1']);
    expect(receiveAddresses(keys, 80)).toHaveLength(MAX_ADDRESSES);
  });

  it('finds the receive index after the highest used address', () => {
    const addresses = ['a0', 'a1', 'a2', 'a3'];
    expect(nextReceiveIndex(addresses, [])).toBe(0);
    expect(
      nextReceiveIndex(addresses, [
        { address: 'a0', used: true },
        { address: 'a1', used: false },
        { address: 'a2', used: true },
        { address: 'other', used: true },
      ]),
    ).toBe(3);
  });

  it('asks for more addresses only while the unused tail is shorter than the gap', () => {
    expect(needsMoreAddresses(ADDRESS_GAP, 0)).toBe(false);
    expect(needsMoreAddresses(ADDRESS_GAP, 1)).toBe(true);
    expect(needsMoreAddresses(MAX_ADDRESSES, MAX_ADDRESSES)).toBe(false);
    expect(discoveryCount(0)).toBe(ADDRESS_GAP);
    expect(discoveryCount(MAX_ADDRESSES)).toBe(MAX_ADDRESSES);
  });

  it('grows the request until the gap is reached and keeps a known receive index', async () => {
    const keys = ring();
    const load = jest.fn(async (addresses: string[]) => ({
      addresses: addresses.map((address, index) => ({ address, used: index < 3 })),
      id: addresses.length,
    }));
    const found = await discoverAccount(keys, 0, load);
    expect(load.mock.calls.map(([addresses]) => addresses.length)).toEqual([5, 8]);
    expect(found.receiveIndex).toBe(3);
    expect(found.addressLimitReached).toBe(false);
    expect(found.addresses).toHaveLength(8);
    expect(found.account.id).toBe(8);

    const none = jest.fn(async (addresses: string[]) => ({
      addresses: addresses.map((a) => ({ address: a, used: false })),
    }));
    const kept = await discoverAccount(keys, 2, none);
    expect(none).toHaveBeenCalledTimes(1);
    expect(kept.receiveIndex).toBe(2);
    expect(kept.addressLimitReached).toBe(false);
  });

  it('stops at the 50-address limit and keeps the receive index on the last queried address', async () => {
    const keys = ring();
    const load = jest.fn(async (addresses: string[]) => ({
      addresses: addresses.map((a) => ({ address: a, used: true })),
    }));
    const found = await discoverAccount(keys, 0, load);
    // Index 50 is neither queried nor offered to /prepare, so the app never shows it.
    expect(found.receiveIndex).toBe(MAX_ADDRESSES - 1);
    expect(found.addressLimitReached).toBe(true);
    expect(found.addresses).toHaveLength(MAX_ADDRESSES);
    expect(found.addresses).toContain(receiveAddress(keys, found.receiveIndex));
    expect(sendAddresses(keys, found.receiveIndex)).toEqual({
      addresses: found.addresses,
      changeAddress: `bcrt1qaddr${MAX_ADDRESSES - 1}`,
    });

    // A later discovery from the clamped index finds the same limit; an unused last address is no reuse.
    const again = await discoverAccount(keys, found.receiveIndex, load);
    expect(again).toMatchObject({ receiveIndex: MAX_ADDRESSES - 1, addressLimitReached: true });
    const lastUnused = jest.fn(async (addresses: string[]) => ({
      addresses: addresses.map((a, index) => ({ address: a, used: index < MAX_ADDRESSES - 1 })),
    }));
    const free = await discoverAccount(keys, 0, lastUnused);
    expect(free).toMatchObject({ receiveIndex: MAX_ADDRESSES - 1, addressLimitReached: false });
  });

  it('clamps an index to the last covered address', () => {
    expect(coveredIndex(0)).toBe(0);
    expect(coveredIndex(MAX_ADDRESSES - 1)).toBe(MAX_ADDRESSES - 1);
    expect(coveredIndex(MAX_ADDRESSES)).toBe(MAX_ADDRESSES - 1);
  });

  it('offers the discovered addresses and the unused receive address as change', () => {
    const keys = ring();
    expect(sendAddresses(keys, 2)).toEqual({
      addresses: receiveAddresses(keys, 7),
      changeAddress: 'bcrt1qaddr2',
    });
    expect(sendAddresses(keys, MAX_ADDRESSES).changeAddress).toBe(`bcrt1qaddr${MAX_ADDRESSES - 1}`);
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
