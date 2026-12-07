import type { KeyRing } from '@dfx.swiss/wallet';
import BigNumber from 'bignumber.js';
import type { PasskeyTx } from './passkey-wallet-history';

// Display and request helpers for the passkey Bitcoin account. Balances, fees, input selection,
// destination checks and the unsigned payment come from wallet-api; nothing here computes them.

export type PasskeyBitcoinNetwork = 'mainnet' | 'testnet4' | 'regtest';
export type PasskeyBitcoinBlockchain = 'Bitcoin' | 'BitcoinTestnet4' | 'BitcoinRegtest';

const BLOCKCHAINS: Record<PasskeyBitcoinNetwork, PasskeyBitcoinBlockchain> = {
  mainnet: 'Bitcoin',
  testnet4: 'BitcoinTestnet4',
  regtest: 'BitcoinRegtest',
};

const LABELS: Record<PasskeyBitcoinNetwork, string> = {
  mainnet: 'Bitcoin',
  testnet4: 'Bitcoin Testnet4',
  regtest: 'Bitcoin Regtest',
};

// The `:blockchain` path segment of /v1/wallet/bitcoin/:blockchain for the ring's network.
export function bitcoinBlockchain(network: PasskeyBitcoinNetwork): PasskeyBitcoinBlockchain {
  return BLOCKCHAINS[network];
}

export function bitcoinLabel(network: PasskeyBitcoinNetwork): string {
  return LABELS[network];
}

// Gap limit for the device's own address discovery (BIP-44 style). wallet-api reports `used` per
// address; the device decides which addresses it asks about.
export const ADDRESS_GAP = 5;
// POST /account accepts at most 50 addresses.
export const MAX_ADDRESSES = 50;

// BIP-84 receive chain, account 0. The wallet package derives the address on the ring's network.
export function receiveAddress(keys: KeyRing, index: number): string {
  return keys.bitcoinAddress(0, index).address;
}

export function receiveAddresses(keys: KeyRing, count: number): string[] {
  const size = Math.min(Math.max(count, 1), MAX_ADDRESSES);
  return Array.from({ length: size }, (_, index) => receiveAddress(keys, index));
}

// First receive index after the highest used one. Addresses wallet-api did not return count as unused.
export function nextReceiveIndex(addresses: string[], rows: { address: string; used: boolean }[]): number {
  const used = new Set(rows.filter((row) => row.used).map((row) => row.address));
  let next = 0;
  addresses.forEach((address, index) => {
    if (used.has(address)) next = index + 1;
  });
  return next;
}

// True while the unused tail after the receive index is shorter than the gap and the request may grow.
export function needsMoreAddresses(count: number, receiveIndex: number): boolean {
  return receiveIndex + ADDRESS_GAP > count && count < MAX_ADDRESSES;
}

export function discoveryCount(receiveIndex: number): number {
  return Math.min(receiveIndex + ADDRESS_GAP, MAX_ADDRESSES);
}

// The highest index the account query and POST /prepare cover is MAX_ADDRESSES - 1. The app never
// shows, nor uses as change, an address beyond it: funds there would be missing from the balance
// and could not be spent from the app.
export function coveredIndex(index: number): number {
  return Math.min(index, MAX_ADDRESSES - 1);
}

// Asks wallet-api about the receive addresses until the unused tail reaches the gap limit (or the
// 50-address request limit). Returns the last account answer and the receive index, clamped to the
// last covered address. `addressLimitReached` is true when that last address is used already, so
// the shown receive address is a reused one.
export async function discoverAccount<T extends { addresses: { address: string; used: boolean }[] }>(
  keys: KeyRing,
  startIndex: number,
  load: (addresses: string[]) => Promise<T>,
): Promise<{ account: T; addresses: string[]; receiveIndex: number; addressLimitReached: boolean }> {
  let count = discoveryCount(startIndex);
  for (;;) {
    const addresses = receiveAddresses(keys, count);
    const account = await load(addresses);
    const next = Math.max(nextReceiveIndex(addresses, account.addresses), startIndex);
    if (!needsMoreAddresses(addresses.length, next)) {
      return { account, addresses, receiveIndex: coveredIndex(next), addressLimitReached: next >= MAX_ADDRESSES };
    }
    count = discoveryCount(next);
  }
}

// Own addresses offered to POST /prepare and the change address. The change goes to the unused
// receive address, which discovery then reports as used and moves past; at the limit it is the
// same last covered address the receive screen shows.
export function sendAddresses(keys: KeyRing, receiveIndex: number): { addresses: string[]; changeAddress: string } {
  return {
    addresses: receiveAddresses(keys, discoveryCount(receiveIndex)),
    changeAddress: receiveAddress(keys, coveredIndex(receiveIndex)),
  };
}

// Whole sats as the decimal string wallet-api expects, or undefined for anything that is no whole number. Which
// amounts can be paid (zero, dust, more than the wallet holds) is wallet-api's answer, not a check of this device.
export function parseSats(input: string): string | undefined {
  const trimmed = input.trim();
  if (!/^\d+$/.test(trimmed)) return undefined;
  return new BigNumber(trimmed).toFixed(0);
}

// A sell quote is in BTC with at most 8 decimals; wallet-api takes whole sats.
export function satsFromBtc(amount: number | string): string {
  return new BigNumber(amount).shiftedBy(8).integerValue(BigNumber.ROUND_DOWN).toFixed(0);
}

export function formatBtc(sats: number | string): string {
  return `${new BigNumber(sats).shiftedBy(-8).toFixed()} BTC`;
}

export function formatSignedBtc(sats: number): string {
  if (sats > 0) return `+${formatBtc(sats)}`;
  if (sats < 0) return `-${formatBtc(-sats)}`;
  return formatBtc(0);
}

export interface PasskeyBitcoinHistoryRow {
  txid: string;
  confirmed: boolean;
  height?: number | null;
  time?: number | null;
  confirmations?: number | null;
  netAmount: number;
  fee?: number | null;
  direction: 'incoming' | 'outgoing' | 'self';
}

// Public explorers know mainnet and testnet4. A regtest chain is local, so it gets no link.
const EXPLORER_TX: Record<PasskeyBitcoinNetwork, string | undefined> = {
  mainnet: 'https://mempool.space/tx/',
  testnet4: 'https://mempool.space/testnet4/tx/',
  regtest: undefined,
};

export function bitcoinExplorerTxUrl(network: PasskeyBitcoinNetwork, txid: string): string | undefined {
  const base = EXPLORER_TX[network];
  return base === undefined ? undefined : `${base}${encodeURIComponent(txid)}`;
}

// Route of one history entry; HomeScreen opens the wallet unlock flow on it.
export function walletTxPath(txid: string): string {
  return `/wallet/tx/${encodeURIComponent(txid)}`;
}

// Static hint for the address field. wallet-api is the authority on whether a destination is payable.
const ADDRESS_HINT: Record<PasskeyBitcoinNetwork, string> = {
  mainnet: 'Starts with bc1, 1 or 3.',
  testnet4: 'Starts with tb1, m, n or 2.',
  regtest: 'Starts with bcrt1.',
};

export function bitcoinAddressHint(network: PasskeyBitcoinNetwork): string {
  return ADDRESS_HINT[network];
}

// First and last characters, with an ellipsis once the value is longer than both ends plus two.
export function shortMiddle(value: string, head = 10, tail = 8): string {
  if (value.length <= head + tail + 2) return value;
  return `${value.slice(0, head)}…${value.slice(-tail)}`;
}

export const HISTORY_TITLES: Record<PasskeyBitcoinHistoryRow['direction'], string> = {
  incoming: 'Received Bitcoin',
  outgoing: 'Sent Bitcoin',
  self: 'Sent to yourself',
};

// wallet-api returns the history already merged and capped; this only maps rows to the list layout.
// wallet-api names no fiat value per row, so the app shows none rather than pricing the row itself.
export function historyItems(
  rows: PasskeyBitcoinHistoryRow[],
  translate: (key: string) => string,
  locale: string,
): PasskeyTx[] {
  return rows.map((row) => ({
    txid: row.txid,
    type: row.direction === 'incoming' ? 'receive' : 'send',
    title: translate(HISTORY_TITLES[row.direction]),
    // Without a block time there is no date to show; a pending row says "Unconfirmed" through its pending label.
    date: typeof row.time === 'number' ? new Date(row.time * 1000).toLocaleDateString(locale) : '',
    amount: formatSignedBtc(row.netAmount),
    direction: row.direction === 'incoming' ? 'in' : 'out',
    fiatValue: '',
    pending: !row.confirmed,
    pendingLabel: 'Unconfirmed',
  }));
}
