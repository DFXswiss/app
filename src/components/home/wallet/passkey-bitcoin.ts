import type { KeyRing } from '@dfx.swiss/wallet';
import BigNumber from 'bignumber.js';
import { FeatureFlags } from '../../../config/feature-flags';
import { SALE_ROW_TITLE, SALE_UNCONFIRMED, saleProceedsText, type PasskeySale } from './passkey-sale';
import type { PasskeyTx } from './passkey-wallet-history';
import { isWalletFeatureEnabled } from './passkey-wallet-features';

// Display and request helpers for the passkey Bitcoin account. Balances, fees, input selection,
// destination checks and the unsigned payment come from wallet-api; nothing here computes them.

// Mutinynet: the test network of the wallet's Testnet (switch walletExpertMode), its sibling key ring of the session's seed.
export type PasskeyBitcoinNetwork = 'mainnet' | 'testnet4' | 'regtest' | 'mutinynet';
export type PasskeyBitcoinBlockchain = 'Bitcoin' | 'BitcoinTestnet4' | 'BitcoinRegtest' | 'BitcoinMutinynet';

const BLOCKCHAINS: Record<PasskeyBitcoinNetwork, PasskeyBitcoinBlockchain> = {
  mainnet: 'Bitcoin',
  testnet4: 'BitcoinTestnet4',
  regtest: 'BitcoinRegtest',
  mutinynet: 'BitcoinMutinynet',
};

const LABELS: Record<PasskeyBitcoinNetwork, string> = {
  mainnet: 'Bitcoin',
  testnet4: 'Bitcoin Testnet4',
  regtest: 'Bitcoin Regtest',
  mutinynet: 'Bitcoin Testnet (Mutinynet)',
};

// The `:blockchain` path segment of /v1/wallet/bitcoin/:blockchain for the ring's network.
export function bitcoinBlockchain(network: PasskeyBitcoinNetwork): PasskeyBitcoinBlockchain {
  return BLOCKCHAINS[network];
}

export function bitcoinLabel(network: PasskeyBitcoinNetwork): string {
  return LABELS[network];
}

// The receive addresses BitcoinSend.receiveAccount() sends (RECEIVE_ADDRESS_COUNT of the package); wallet-api answers
// a receive index below it.
export const MAX_ADDRESSES = 50;
// wallet-api named no usable receive index yet (an answer without it, or none so far): no address is guessed.
export const RECEIVE_PENDING = 'The receive address is not known yet. Please try again in a few seconds.';
// wallet-api named a receive index this device does not accept, or an address it does not derive there.
export const RECEIVE_MISMATCH = 'This wallet could not be loaded. Please try again.';

// BIP-84 receive chain, account 0. The wallet package derives the address on the ring's network.
export function receiveAddress(keys: KeyRing, index: number): string {
  return keys.bitcoinAddress(0, index).address;
}

// What the account answer of BitcoinSend.receiveAccount() names about receiving. All three fields are optional in the
// package type (a wallet-api without the receive scan leaves them out).
export interface ReceiveAnswer {
  addresses: { address: string }[];
  receiveIndex?: number;
  receiveAddress?: string;
  receiveAddressReused?: boolean;
}

// wallet-api chooses the receive index (its gap-limit scan); the address stays this device's. The index is accepted
// only as a whole number below MAX_ADDRESSES whose derived address is the one wallet-api names, so a wrong answer can
// never put a foreign address on the receive screen or into the change. Undefined when wallet-api named no index.
export function answeredReceiveIndex(keys: KeyRing, answer: ReceiveAnswer): number | undefined {
  const index = answer.receiveIndex;
  if (index === undefined) return undefined;
  if (!Number.isInteger(index) || index < 0 || index >= MAX_ADDRESSES) throw new Error(RECEIVE_MISMATCH);
  if (answer.receiveAddress !== undefined && answer.receiveAddress !== receiveAddress(keys, index)) {
    throw new Error(RECEIVE_MISMATCH);
  }
  return index;
}

// Own addresses offered to POST /prepare and the change address: exactly the addresses wallet-api watches (the
// `addresses` of its answer) and the receive address at the answered index. BitcoinSend still checks every input and
// the change against this device's keys before anything is signed.
export function sendAddresses(
  keys: KeyRing,
  answer: ReceiveAnswer,
  receiveIndex: number,
): { addresses: string[]; changeAddress: string } {
  return {
    addresses: answer.addresses.map((row) => row.address).slice(0, MAX_ADDRESSES),
    changeAddress: receiveAddress(keys, receiveIndex),
  };
}

// Whole sats as the decimal string wallet-api expects, or undefined for anything that is no whole number. Which
// amounts can be paid (more than the wallet holds, more than 21 million BTC) is wallet-api's answer; only an amount
// below the dust limit of the recipient is refused on this device, at the amount step (passkey-send-recipient).
export function parseSats(input: string): string | undefined {
  const trimmed = input.trim();
  if (!/^\d+$/.test(trimmed)) return undefined;
  return new BigNumber(trimmed).toFixed(0);
}

// The unit the user types the send amount in (switch walletBtcAmount). wallet-api always receives whole sats.
export type AmountUnit = 'btc' | 'sats';

// The decimal separator of the app's language, as Intl writes it ('.' for en-US, ',' for de-DE, fr-FR and it-IT).
export function decimalSeparator(locale: string): string {
  const part = new Intl.NumberFormat(locale).formatToParts(1.5).find((item) => item.type === 'decimal');
  return part?.value ?? '.';
}

// The decimal separator the user may type besides '.': ',' when the app language or any language of the browser
// (navigator.languages) writes a comma. A decimal keypad shows the separator of the device's region, not of the app,
// so an app in English on a phone set to German offers only ','. A tag Intl does not know counts as no comma.
export function typedSeparator(locales: readonly string[]): string {
  const comma = locales.some((locale) => {
    try {
      return decimalSeparator(locale) === ',';
    } catch {
      return false;
    }
  });
  return comma ? ',' : '.';
}

// The languages of the browser, for typedSeparator; none where the browser names none.
export function browserLanguages(
  browser: Partial<Pick<Navigator, 'languages' | 'language'>> | null = globalThis.navigator ?? null,
): readonly string[] {
  if (browser === null) return [];
  if (browser.languages?.length) return browser.languages;
  return browser.language ? [browser.language] : [];
}

// The user's BTC text as whole sats, or undefined for anything that is no BTC amount: digits with at most one decimal
// separator and at most 8 decimals. '.' is always a separator, ',' only where the language writes it so. No sign,
// exponent, thousands separator, rounding or truncation; the conversion is on the digits only, never a float. Which
// amounts can be paid is decided as for parseSats.
export function parseBtc(input: string, separator = '.'): string | undefined {
  const trimmed = input.trim();
  const pattern = separator === ',' ? /^(\d*)(?:[.,](\d{0,8}))?$/ : /^(\d*)(?:\.(\d{0,8}))?$/;
  const match = pattern.exec(trimmed);
  if (!match || !/\d/.test(trimmed)) return undefined;
  const digits = `${match[1]}${(match[2] ?? '').padEnd(8, '0')}`.replace(/^0+(?=\d)/, '');
  return digits;
}

// Whole sats as exact BTC text without trailing zeros ('150000' -> '0.0015'), with the given decimal separator.
// Undefined for anything that is no whole number of sats.
export function btcText(sats: number | string, separator = '.'): string | undefined {
  const text = String(sats);
  if (!/^\d+$/.test(text)) return undefined;
  const padded = text.padStart(9, '0');
  const whole = padded.slice(0, -8).replace(/^0+(?=\d)/, '');
  const fraction = padded.slice(-8).replace(/0+$/, '');
  return fraction === '' ? whole : `${whole}${separator}${fraction}`;
}

// The user's text in `unit` as whole sats (see parseSats and parseBtc).
export function amountSats(input: string, unit: AmountUnit, separator = '.'): string | undefined {
  return unit === 'btc' ? parseBtc(input, separator) : parseSats(input);
}

// The text the amount field shows for whole sats in `unit`.
export function amountText(sats: string, unit: AmountUnit, separator = '.'): string {
  return unit === 'btc' ? (btcText(sats, separator) as string) : sats;
}

// Switching the unit converts the text exactly. An empty text stays empty; a text that is no amount in the old unit
// is cleared, because read in the new unit it would name another amount than the one the user meant. `separator`
// writes the new text (the app language's), `typed` is what the old text may use (see typedSeparator).
export function switchAmountUnit(
  input: string,
  from: AmountUnit,
  to: AmountUnit,
  separator = '.',
  typed = separator,
): string {
  if (from === to) return input;
  const sats = amountSats(input, from, typed);
  return sats === undefined ? '' : amountText(sats, to, separator);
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
  // wallet-api's opaque id of the entry while its feature `opaqueHistoryIds` is on; absent while it is off.
  historyId?: string;
  // Only on a transaction the wallet sent for a DFX sale (wallet-api README "Sales"): the sale it pays.
  sale?: PasskeySale;
}

// Public explorers know mainnet, testnet4 and Mutinynet. A regtest chain is local, so it gets no link.
const EXPLORER_TX: Record<PasskeyBitcoinNetwork, string | undefined> = {
  mainnet: 'https://mempool.space/tx/',
  testnet4: 'https://mempool.space/testnet4/tx/',
  regtest: undefined,
  mutinynet: 'https://mutinynet.com/tx/',
};

export function bitcoinExplorerTxUrl(network: PasskeyBitcoinNetwork, txid: string): string | undefined {
  const base = EXPLORER_TX[network];
  return base === undefined ? undefined : `${base}${encodeURIComponent(txid)}`;
}

// Route of one history entry; HomeScreen opens the wallet unlock flow on it. `id` is the page id of txPageId below.
export function walletTxPath(id: string): string {
  return `/wallet/tx/${encodeURIComponent(id)}`;
}

// wallet-api's opaque id of a history entry (feature `opaqueHistoryIds`): `h-` and 22 base64url characters, random per
// account. It does not reveal the txid.
const HISTORY_ID = /^h-[A-Za-z0-9_-]{22}$/;

export function isHistoryId(value: unknown): value is string {
  return typeof value === 'string' && HISTORY_ID.test(value);
}

// The part of GET /v1/wallet/config this reads; `features` is absent from an older wallet-api.
export interface TxLinkConfig {
  families: unknown;
  features?: Partial<Record<string, boolean>>;
}

// Transaction pages carry wallet-api's opaque history id instead of the txid only while both switches are on: the app's
// `walletOpaqueTxIds` and wallet-api's `opaqueHistoryIds` (passkey-wallet-features.ts). Either one off keeps the txid
// in the URL as before.
export function opaqueTxLinks(config: TxLinkConfig): boolean {
  return FeatureFlags.walletOpaqueTxIds && isWalletFeatureEnabled(config, 'opaqueHistoryIds');
}

// The id of the page /wallet/tx/<id> of a transaction, or undefined for one that opens no page. With opaque links only
// a well-formed historyId opens a page: an entry without one (an older wallet-api answer) is shown without a link, so
// no URL and no history state of this browser ever holds its txid. Without opaque links it is the txid, as before.
export function txPageId(entry: { txid?: string; historyId?: string }, opaque: boolean): string | undefined {
  if (opaque) return isHistoryId(entry.historyId) ? entry.historyId : undefined;
  return entry.txid || undefined;
}

// Static hint for the address field. wallet-api is the authority on whether a destination is payable.
const ADDRESS_HINT: Record<PasskeyBitcoinNetwork, string> = {
  mainnet: 'Starts with bc1, 1 or 3.',
  testnet4: 'Starts with tb1, m, n or 2.',
  regtest: 'Starts with bcrt1.',
  mutinynet: 'Starts with tb1, m, n or 2.',
};

export function bitcoinAddressHint(network: PasskeyBitcoinNetwork): string {
  return ADDRESS_HINT[network];
}

// An address in groups of four.
export function addressGroups(address: string): string[] {
  return address.match(/.{1,4}/g) ?? [];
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

// What the history list reads of a row: its direction, the date of its time, its amount and whether it is confirmed;
// the txid and the history id only to open the row, which the offline view does not offer (its display copy keeps
// neither).
export type ShownHistoryRow = Pick<PasskeyBitcoinHistoryRow, 'confirmed' | 'time' | 'netAmount' | 'direction'> & {
  txid?: string;
  historyId?: string;
  // The sale of a transaction the wallet sent for a DFX sale: its currency and quoted proceeds, as the row shows them.
  sale?: Pick<PasskeySale, 'currency' | 'amount'>;
};

// wallet-api returns the history already merged and capped; this only maps rows to the list layout.
// wallet-api names no fiat value per row, so the app shows none rather than pricing the row itself. A transaction of a
// sale is a row of a sale (passkey-sale.ts): «Sold», with the proceeds DFX quoted, waiting for its confirmation.
export function historyItems(rows: ShownHistoryRow[], translate: (key: string) => string, locale: string): PasskeyTx[] {
  return rows.map((row) => {
    const sale = row.direction === 'outgoing' ? row.sale : undefined;
    return {
      txid: row.txid,
      historyId: row.historyId,
      type: sale ? 'sell' : row.direction === 'incoming' ? 'receive' : 'send',
      title: translate(sale ? SALE_ROW_TITLE : HISTORY_TITLES[row.direction]),
      ...(row.direction === 'self' && { ownTitle: true as const }),
      // Without a block time there is no date to show; a pending row says "Unconfirmed" through its pending label.
      date: typeof row.time === 'number' ? new Date(row.time * 1000).toLocaleDateString(locale) : '',
      amount: formatSignedBtc(row.netAmount),
      direction: row.direction === 'incoming' ? 'in' : 'out',
      fiatValue: sale ? saleProceedsText(sale) : '',
      pending: !row.confirmed,
      pendingLabel: sale ? SALE_UNCONFIRMED : 'Unconfirmed',
      // Every row of the Bitcoin history is a transaction of the wallet on the blockchain.
      onchain: true,
    };
  });
}
