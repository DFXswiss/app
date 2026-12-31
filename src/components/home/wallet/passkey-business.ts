import type {
  WalletFiatMovement,
  WalletFiatMovementType,
  WalletHistoryDirection,
  WalletHistoryEntryDetail,
  WalletHistoryKind,
  WalletHistoryPage,
  WalletHistoryState,
} from '@dfx.swiss/core';
import { bitcoinExplorerTxUrl, type PasskeyBitcoinNetwork } from './passkey-bitcoin';
import { SALE_STATES } from './passkey-sale';
import type { KnownTransaction } from './passkey-tx-pending';
import type { PasskeyTx } from './passkey-wallet-history';

// The merged business history of wallet-api (DFXswiss/wallet-api#96: GET wallet/history and
// GET wallet/history/:id) with its receipts and the CoinTracking export (DFXswiss/wallet-api#97).
// wallet-api merges buys, sells, swaps, bank deposits and payouts with their chain transactions and
// answers every value shown here; the app only renders the answer and sends the user's choice.
// The shapes follow the client API of @dfx.swiss/core (WalletHistoryPage, WalletHistoryEntryDetail,
// WalletHistoryReceiptQuery, WalletCoinTrackingQuery of DFXswiss/packages#310, the fiat balance entries of #319).

// The kinds and states of the client (wallet-api#96, src/dfx-history/history-entry.ts there); `payout` is a bank payout
// from the fiat balance of the linked DFX account (wallet-api#120; the payout of a sale stays part of its `sell`), and
// `deposit`, `buy` and `sell` may also be a deposit to, a buy from and a sale into that balance. The entries of that
// balance have the opaque id `f-<hash>`; no id is parsed, every id is only a key and a route. Their `dfxReference` is
// the DFX order id (else a transaction uid), so it is shown as a reference and never made into a link.
export type BusinessKind = WalletHistoryKind;
export type BusinessState = WalletHistoryState;
export type BusinessDirection = WalletHistoryDirection;

export interface BusinessLeg {
  // '<network id>:<symbol>', for example 'bitcoin:BTC'.
  assetId: string;
  // Positive decimal string; the direction carries the sign.
  amount: string;
  direction: BusinessDirection;
}

export interface BusinessFiatLeg {
  currency: string;
  amount: string;
  direction: BusinessDirection;
  // The proceeds DFX quoted for a sale the wallet paid that DFX has not processed yet (wallet-api README "Sales").
  estimated?: true;
}

export interface BusinessChainRef {
  networkId: string;
  txId: string;
}

export interface BusinessEntry {
  id: string;
  kind: BusinessKind;
  state: BusinessState;
  time: string;
  // wallet-api may leave a list out; the app reads a missing list as empty.
  legs?: BusinessLeg[];
  fiatLegs?: BusinessFiatLeg[];
  chainTxIds?: BusinessChainRef[];
  dfxReference?: string | null;
}

export interface BusinessHistoryPage {
  entries: BusinessEntry[];
  nextCursor?: string | null;
}

// `network`: the fee the wallet paid on its own chain transaction; `dfx`, `payoutNetwork`, `bank` and `platform`:
// the fees DFX charged.
export interface BusinessFee {
  kind: 'network' | 'dfx' | 'payoutNetwork' | 'bank' | 'platform';
  assetId?: string;
  currency?: string;
  amount: string;
}

export interface BusinessRate {
  from: string;
  to: string;
  rate: string;
  kind?: 'exchange' | 'final';
}

export interface BusinessChainTransaction {
  networkId: string;
  txId: string;
  // 'self': the wallet sent to itself.
  direction: BusinessDirection | 'self';
  // null while the wallet's own chain data does not hold the transaction (only DFX reported it).
  amount?: string | null;
  assetId: string;
  confirmed?: boolean;
  blockTime?: string | null;
}

// One movement of the fiat balance of the linked DFX account that makes up or belongs to an entry (wallet-api#120):
// `in` adds to the available balance, `out` takes from it; the amount is a positive decimal string with two places. Its
// type may be one a later wallet-api adds.
export type BusinessFiatMovement = WalletFiatMovement;

export interface BusinessDetail extends BusinessEntry {
  // Absent on an entry without movements of the fiat balance; oldest first.
  fiatMovements?: BusinessFiatMovement[];
  fees?: BusinessFee[];
  rates?: BusinessRate[];
  paymentMethod?: 'bank' | 'card' | 'instant' | 'crypto' | null;
  times?: { created?: string; updated?: string; completed?: string | null };
  chainTransactions?: BusinessChainTransaction[];
  // The state the DFX API reports for its business transaction (TransactionState, for example `KycRequired`) and its
  // reason (TransactionFailureReason); null for a chain transaction of the wallet.
  dfx?: { uid?: string; state: string; reason?: string | null } | null;
  // A sale the wallet paid: the payout account, masked (`CH…2957`), or null; absent on every other entry.
  payoutAccount?: string | null;
  // An entry of a payment of the Spark wallet (wallet-api, "DFX history"): how it was paid and what it names; absent on
  // every other entry.
  spark?: {
    paymentId: string;
    method: 'lightning' | 'spark';
    invoice: string | null;
    address: string | null;
    description: string | null;
  };
}

// The words of the wallet for how a Spark payment was paid (`spark.method` of wallet-api's entry).
export const SPARK_PAYMENT_METHODS: Record<NonNullable<BusinessDetail['spark']>['method'], string> = {
  lightning: 'Lightning',
  spark: 'Spark',
};

// The app reads the answers more loosely than the client types them (a list may be left out); this fails the type check
// when a release of @dfx.swiss/core types an answer these screens cannot read.
type ReadableBy<Answer extends Shape, Shape> = Answer;
export type ClientHistoryPage = ReadableBy<WalletHistoryPage, BusinessHistoryPage>;
export type ClientHistoryEntryDetail = ReadableBy<WalletHistoryEntryDetail, BusinessDetail>;

// The texts of the DFX states and reasons, as the app's transaction screen names them (PaymentStateLabels and
// PaymentFailureReasons of src/config/labels.ts, translated in screens/payment). The wallet may not import that module
// (passkey-wallet-api-only.test.ts), so the same texts stand here; a state or reason not listed is left out.
export const DFX_STATE_TEXTS: Record<string, string> = {
  Unassigned: 'Unassigned',
  WaitingForPayment: 'Waiting for payment',
  Created: 'Created',
  Processing: 'Processing',
  CheckPending: 'DFX check pending',
  KycRequired: 'KYC required',
  FeeTooHigh: 'Fee to high',
  Completed: 'Completed',
  Failed: 'Failed',
  Returned: 'Refunded',
  ReturnPending: 'Refund pending',
  LimitExceeded: 'Limit exceeded',
  LiquidityPending: 'Liquidity pending',
  PayoutInProgress: 'Payout in progress',
  PriceUndeterminable: 'Price undeterminable',
  Stopped: 'Stopped',
};

export const DFX_REASON_TEXTS: Record<string, string> = {
  DailyLimitExceeded: 'Daily limit exceeded',
  MonthlyLimitExceeded: 'Monthly limit exceeded',
  AnnualLimitExceeded: 'Annual limit exceeded',
  AccountHolderMismatch: 'Account holder mismatch',
  KycRejected: 'KYC rejected',
  FraudSuspicion: 'Regulatory requirements',
  SanctionSuspicion: 'Name corresponds to a PEP or sanctioned person',
  MinDepositNotReached: 'Minimum deposit not reached',
  AssetNotAvailable: 'Asset not available',
  AssetNotAvailableWithChosenBank: 'Asset not available with chosen bank',
  StakingDiscontinued: 'Staking discontinued',
  BankNotAllowed: 'Bank not allowed',
  PaymentAccountNotAllowed: 'Payment account not allowed',
  CountryNotAllowed: 'Country not allowed',
  InstantPayment: 'Instant payment',
  FeeTooHigh: 'Network fee too high',
  ReceiverRejected: 'Payment rejected by receiver node',
  ChfAbroadNotAllowed: 'CHF abroad not allowed',
  AssetKycNeeded: 'Asset requires KYC',
  CardNameMismatch: 'Card name mismatch',
  UserDeleted: 'Address deleted',
  VideoIdentNeeded: 'Video identification required',
  MissingLiquidity: 'Missing liquidity',
  KycDataNeeded: 'KYC data needed',
  BankTxNeeded: 'Bank transaction needed',
  MergeIncomplete: 'Email confirmation incomplete',
  PhoneVerificationNeeded: 'Verification by phone required',
  BankReleasePending: 'Bank release pending',
  InputNotConfirmed: 'Input not yet confirmed',
  TaxResidenceNeeded: 'Tax self-certification required',
};

// The DFX state and reason texts of an entry (untranslated), when the DFX API reported a known state.
export function dfxStatusTexts(detail: BusinessDetail): { state: string; reason?: string } | undefined {
  const state = listedText(DFX_STATE_TEXTS, detail.dfx?.state);
  if (!state) return undefined;
  return { state, reason: listedText(DFX_REASON_TEXTS, detail.dfx?.reason) };
}

// Only a key the map itself lists (never an inherited one such as `constructor`).
function listedText(texts: Record<string, string>, key: string | null | undefined): string | undefined {
  return typeof key === 'string' && Object.prototype.hasOwnProperty.call(texts, key) ? texts[key] : undefined;
}

// wallet-api names the chain of a chain transaction by its DFX blockchain (`blockchain` of src/bitcoin/bitcoin-network.ts
// there, or the input or output blockchain the DFX API reports). Only the Bitcoin chains have an explorer the wallet
// knows (bitcoinExplorerTxUrl, Mutinynet's included); any other chain, and a regtest one, gets no link.
const EXPLORER_NETWORKS: Record<string, PasskeyBitcoinNetwork> = {
  Bitcoin: 'mainnet',
  BitcoinTestnet4: 'testnet4',
  BitcoinRegtest: 'regtest',
  BitcoinMutinynet: 'mutinynet',
};

// The block-explorer address of a chain transaction of an entry, or undefined when its chain has no public explorer.
export function businessExplorerTxUrl(networkId: string, txId: string): string | undefined {
  if (!Object.prototype.hasOwnProperty.call(EXPLORER_NETWORKS, networkId)) return undefined;
  return bitcoinExplorerTxUrl(EXPLORER_NETWORKS[networkId], txId);
}

// 'all': every completed entry; 'withoutDfxExport': only what the CoinTracking connection of the DFX account leaves
// out, so both together count nothing twice (wallet-api#97, src/business-receipts/cointracking-export.ts).
export type CoinTrackingScope = 'all' | 'withoutDfxExport';

export type ReceiptLanguage = 'de' | 'en' | 'fr' | 'it';

// A file answer of the wallet-api client (CustomFile of @dfx.swiss/core).
export interface BusinessFile {
  data: Blob;
  headers?: Record<string, string>;
}

// The link of the DFX account to this wallet (GET and PUT wallet/dfx-link of wallet-api#96). Only an active link brings the
// buys, sells, swaps and bank deposits of the DFX account into the history; without it wallet-api answers the wallet's
// own chain transactions only.
export type DfxLinkState = 'none' | 'active' | 'revoking' | 'refused' | 'revoked';

export interface DfxLink {
  state: DfxLinkState;
}

const DFX_LINK_STATES: DfxLinkState[] = ['none', 'active', 'revoking', 'refused', 'revoked'];

// The link state of a wallet-api answer; anything else (an older or newer wallet-api, a proxy's answer) is none known.
export function dfxLinkState(link: unknown): DfxLinkState | undefined {
  const state = typeof link === 'object' && link !== null ? (link as { state?: unknown }).state : undefined;
  return DFX_LINK_STATES.find((known) => known === state);
}

// A history grant of the DFX API (HistoryGrant of passkey-dfx-account): the credential and its own revocation.
export interface IssuedHistoryGrant {
  credential: string;
  revoke: () => Promise<void>;
}

// The links that run now, one per wallet session (its wallet-api token): a second DFX login of the same wallet session
// while its link runs joins it instead of asking DFX for a second grant; another wallet session runs its own.
const linking = new Map<string, Promise<DfxLinkState | undefined>>();

// The history grant at the existing DFX login (the sign-in for buy and sell, passkey-desk's openDfx), once: only while
// wallet-api has no link of this wallet (`none`). `grant` asks the DFX API for the read-only history grant with the DFX
// session that login opened (bound to that session's token, and refused once another DFX session is open);
// `walletSession` is the wallet-api session `client` belongs to. Only the credential goes to wallet-api (PUT
// wallet/dfx-link), which seals it for its sync
// service. A grant wallet-api did not store (any refusal, also a 409 DfxLinkActive) is revoked at once, so no unused
// grant stays active at DFX (the DFX API keeps at most 10 per account). A link that is active, being removed, removed or
// refused by DFX is left as it is: a revocation is never undone by a later login. A 409 DfxLinkActive (another device
// linked it meanwhile) counts as linked. Without the link calls nothing is asked for. Answers the link state afterwards.
export function linkDfxAccountAtLogin(
  client: BusinessHistoryClient | undefined,
  grant: () => Promise<IssuedHistoryGrant>,
  walletSession: string,
): Promise<DfxLinkState | undefined> {
  const getDfxLink = client?.getDfxLink;
  const saveDfxLink = client?.saveDfxLink;
  if (!getDfxLink || !saveDfxLink) return Promise.resolve(undefined);
  const running = linking.get(walletSession);
  if (running) return running;
  const started = link(getDfxLink, saveDfxLink, grant).finally(() => linking.delete(walletSession));
  linking.set(walletSession, started);
  return started;
}

async function link(
  getDfxLink: NonNullable<BusinessHistoryClient['getDfxLink']>,
  saveDfxLink: NonNullable<BusinessHistoryClient['saveDfxLink']>,
  grant: () => Promise<IssuedHistoryGrant>,
): Promise<DfxLinkState | undefined> {
  const state = dfxLinkState(await getDfxLink());
  if (state !== 'none') return state;
  const issued = await grant();
  try {
    return dfxLinkState(await saveDfxLink({ credential: issued.credential }));
  } catch (error) {
    // Revoked only when wallet-api surely did not store it: a refusal of wallet-api, or a failure without its answer
    // (a lost response may hide a stored link) after which the link still reads `none`. A grant that may be stored is
    // left alone: revoking it would turn the link into `refused`, which no later login undoes.
    if (walletApiRefusal(error) || (await stillUnlinked(getDfxLink))) await issued.revoke().catch(() => undefined);
    if ((error as { code?: unknown } | null)?.code !== 'DfxLinkActive') throw error;
    return 'active';
  }
}

// An answer of wallet-api that refuses the request (409 DfxLinkActive, 400 DfxCredentialInvalid, 503
// DfxLinkNotConfigured, ...): a status and wallet-api's code, unlike a network failure or a proxy's answer.
function walletApiRefusal(error: unknown): boolean {
  const answer = typeof error === 'object' && error !== null ? (error as { statusCode?: unknown; code?: unknown }) : {};
  return typeof answer.statusCode === 'number' && answer.statusCode >= 400 && typeof answer.code === 'string';
}

async function stillUnlinked(getDfxLink: NonNullable<BusinessHistoryClient['getDfxLink']>): Promise<boolean> {
  try {
    return dfxLinkState(await getDfxLink()) === 'none';
  } catch {
    return false;
  }
}

// The calls this screen needs from useWalletApi (DFXswiss/packages#310). A package without all four
// keeps the wallet's Bitcoin history, the same as while wallet-api keeps the switch off. getDfxLink and saveDfxLink are
// optional: without both the DFX login links no DFX account (linkDfxAccountAtLogin).
export interface BusinessHistoryClient {
  getDfxLink?: () => Promise<DfxLink>;
  // The body is the credential and nothing else (wallet-api#96, WalletDfxLinkRequest of @dfx.swiss/core).
  saveDfxLink?: (request: { credential: string }) => Promise<DfxLink>;
  getHistory: (query: { limit?: number; cursor?: string }) => Promise<BusinessHistoryPage>;
  getHistoryEntry: (id: string) => Promise<BusinessDetail>;
  getHistoryReceipt: (
    id: string,
    // wallet-api takes the currency in lower case (PRICE_CURRENCIES), else it answers 400 CurrencyInvalid.
    query: { currency: 'chf' | 'eur' | 'usd'; language: ReceiptLanguage },
  ) => Promise<BusinessFile>;
  getCoinTrackingExport: (query: { scope: CoinTrackingScope }) => Promise<BusinessFile>;
}

const CLIENT_CALLS: (keyof BusinessHistoryClient)[] = [
  'getHistory',
  'getHistoryEntry',
  'getHistoryReceipt',
  'getCoinTrackingExport',
];

export function businessHistoryClient(api: object | undefined): BusinessHistoryClient | undefined {
  if (!api) return undefined;
  const calls = api as Partial<Record<keyof BusinessHistoryClient, unknown>>;
  return CLIENT_CALLS.every((call) => typeof calls[call] === 'function') ? (api as BusinessHistoryClient) : undefined;
}

export const HISTORY_PAGE_SIZE = 20;

// wallet-api's refusals these screens tell apart, by their `code` (wallet-api's walletError body):
// - WalletFeatureDisabled (403): the switch dfxHistory or businessReceipts of wallet-api is off (wallet-api#96, #97);
// - HistoryEntryNotFound (404): the entry is not in this wallet's history (wallet-api#96);
// - the receipt of a send, receive or self entry is the chain receipt (wallet-api#88) with its refusals:
//   409 TransactionDropped (the transaction left the network) and 503 PricesNotSynced (no price stored yet);
// - ReceiptRateLimited (429): the per-account receipt budget, shared with the chain receipt (wallet-api#97).
// Every other code (for example DfxHistoryRateLimited, CurrencyInvalid) is a failure the screen offers to try again.
export type BusinessRefusal =
  'WalletFeatureDisabled' | 'HistoryEntryNotFound' | 'TransactionDropped' | 'PricesNotSynced' | 'ReceiptRateLimited';

const REFUSALS: BusinessRefusal[] = [
  'WalletFeatureDisabled',
  'HistoryEntryNotFound',
  'TransactionDropped',
  'PricesNotSynced',
  'ReceiptRateLimited',
];

export function businessRefusal(error: unknown): BusinessRefusal | undefined {
  const code = typeof error === 'object' && error !== null ? (error as { code?: unknown }).code : undefined;
  return REFUSALS.find((refusal) => refusal === code);
}

export type ReceiptRefusal = 'TransactionDropped' | 'PricesNotSynced' | 'ReceiptRateLimited';

export const RECEIPT_ERRORS: Record<ReceiptRefusal | 'other', string> = {
  TransactionDropped: 'This transaction was dropped by the network. There is no receipt for it.',
  PricesNotSynced: 'No exchange rate is stored for this receipt yet. Try again later.',
  ReceiptRateLimited: 'Too many receipts were requested. Try again in a minute.',
  other: 'The receipt could not be downloaded. Try again.',
};

export function receiptErrorText(error: unknown): string {
  const refusal = businessRefusal(error);
  return RECEIPT_ERRORS[
    refusal === 'TransactionDropped' || refusal === 'PricesNotSynced' || refusal === 'ReceiptRateLimited'
      ? refusal
      : 'other'
  ];
}

export const BUSINESS_TITLES: Record<BusinessKind, string> = {
  buy: 'Bought',
  sell: 'Sold',
  swap: 'Swapped',
  deposit: 'Bank deposit',
  send: 'Sent',
  receive: 'Received',
  self: 'Sent to yourself',
  referral: 'Referral reward',
  payout: 'Bank payout',
  adjustment: 'Balance adjustment',
};

// The movement types of the fiat balance (WalletFiatMovementType, wallet-api#120); a type not listed (a later one) shows
// the generic text, never the raw code.
export const FIAT_MOVEMENT_TYPES: Record<WalletFiatMovementType, string> = {
  DepositCredited: 'Deposit credited',
  BuyReserved: 'Reserved for a buy',
  BuyReservationReleased: 'Buy reservation released',
  BuySettled: 'Buy settled',
  SaleProceedsCredited: 'Sale proceeds credited',
  PayoutReserved: 'Reserved for a payout',
  PayoutSent: 'Payout sent',
  PayoutReturned: 'Payout returned',
};

export const FIAT_MOVEMENT_OTHER = 'Balance movement';

export function fiatMovementText(type: string): string {
  return listedText(FIAT_MOVEMENT_TYPES, type) ?? FIAT_MOVEMENT_OTHER;
}

export const BUSINESS_STATES: Record<BusinessState, string> = {
  pending: 'Pending',
  processing: 'Processing',
  completed: 'Completed',
  failed: 'Failed',
  returned: 'Returned',
  unassigned: 'Not yet assigned',
};

export const PAYMENT_METHODS: Record<NonNullable<BusinessDetail['paymentMethod']>, string> = {
  bank: 'Bank transfer',
  card: 'Card',
  instant: 'Instant bank transfer',
  crypto: 'Crypto',
};

export const FEE_KINDS: Record<BusinessFee['kind'], string> = {
  network: 'Network fee',
  dfx: 'DFX fee',
  payoutNetwork: 'Payout network fee',
  bank: 'Bank fee',
  platform: 'Platform fee',
};

// An `adjustment` (a change of a balance on an EVM network without a transaction that explains it) has the icon of its
// direction.
const ICONS: Record<Exclude<BusinessKind, 'adjustment'>, PasskeyTx['type']> = {
  buy: 'buy',
  sell: 'sell',
  swap: 'swap',
  deposit: 'receive',
  send: 'send',
  receive: 'receive',
  self: 'send',
  referral: 'receive',
  payout: 'send',
};

// What an entry paid and, for a failed or returned entry, what came back: wallet-api answers such an entry with the
// `out` legs that were paid and `in` legs of what was released or returned (wallet-api#120, README "Fiat balances").
// An entry of an incoming kind is the other way round (a returned bank deposit: the deposit `in`, its chargeback to the
// sender `out`), so it is never split and shows all its legs as before. Every other entry shows all its legs as paid.
const INCOMING_KINDS: ReadonlySet<BusinessKind> = new Set<BusinessKind>(['deposit', 'receive', 'referral']);

export interface EntryLegs {
  legs: BusinessLeg[];
  fiatLegs: BusinessFiatLeg[];
  returnedLegs: BusinessLeg[];
  returnedFiatLegs: BusinessFiatLeg[];
}

export function entryLegs(entry: BusinessEntry): EntryLegs {
  const legs = entry.legs ?? [];
  const fiatLegs = entry.fiatLegs ?? [];
  const all: { direction: BusinessDirection }[] = [...legs, ...fiatLegs];
  const cameBack =
    businessFailed(entry.state) &&
    !INCOMING_KINDS.has(entry.kind) &&
    all.some((leg) => leg.direction === 'out') &&
    all.some((leg) => leg.direction === 'in');
  if (!cameBack) return { legs, fiatLegs, returnedLegs: [], returnedFiatLegs: [] };
  return {
    legs: legs.filter((leg) => leg.direction === 'out'),
    fiatLegs: fiatLegs.filter((leg) => leg.direction === 'out'),
    returnedLegs: legs.filter((leg) => leg.direction === 'in'),
    returnedFiatLegs: fiatLegs.filter((leg) => leg.direction === 'in'),
  };
}

// "+0.001 BTC / +50.00 EUR": what came back of a failed or returned entry; empty for every other entry.
export function returnedText(split: EntryLegs): string {
  return [legsText(split.returnedLegs), fiatLegsText(split.returnedFiatLegs)].filter(Boolean).join(' / ');
}

// The symbol of an asset id ('bitcoin:BTC' -> 'BTC'); an id without a network is shown as it is.
export function assetSymbol(assetId: string): string {
  const index = assetId.lastIndexOf(':');
  return index < 0 ? assetId : assetId.slice(index + 1);
}

// A transfer to the wallet itself ('self') carries no sign.
export function signedAmount(amount: string, direction: BusinessDirection | 'self', unit: string): string {
  const sign = direction === 'in' ? '+' : direction === 'out' ? '−' : '';
  return `${sign}${amount} ${unit}`;
}

// "−1 BTC / +22 ETH": the legs in the order wallet-api gave them.
export function legsText(legs: BusinessLeg[] | undefined): string {
  return (legs ?? []).map((leg) => signedAmount(leg.amount, leg.direction, assetSymbol(leg.assetId))).join(' / ');
}

// A quoted amount (the proceeds of a sale DFX has not processed yet) is marked «≈».
export function fiatLegsText(legs: BusinessFiatLeg[] | undefined): string {
  return (legs ?? [])
    .map((leg) => `${leg.estimated ? '≈ ' : ''}${signedAmount(leg.amount, leg.direction, leg.currency)}`)
    .join(' / ');
}

export function formatTime(iso: string | null | undefined, locale: string): string | undefined {
  if (!iso) return undefined;
  const date = new Date(iso);
  return Number.isNaN(date.getTime())
    ? undefined
    : date.toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' });
}

type Translate = (key: string, values?: Record<string, string | number>) => string;

// The kinds that are a transaction of the wallet itself on the blockchain; a trade of DFX, a bank deposit or payout and a
// referral reward are not.
const ONCHAIN_KINDS: ReadonlySet<BusinessKind> = new Set<BusinessKind>(['send', 'receive', 'self']);

// One row of the history list. The row's key is the wallet-api entry id; it opens /wallet/tx/:id.
export function businessRow(entry: BusinessEntry, t: Translate, locale: string): PasskeyTx {
  // A failed or returned entry shows what it paid; what came back is in its detail.
  const { legs, fiatLegs } = entryLegs(entry);
  const crypto = legsText(legs);
  const fiat = fiatLegsText(fiatLegs);
  // The shown amount is the crypto legs, or the fiat legs of an entry without crypto; it is green when all come in.
  const shown: { direction: BusinessDirection }[] = legs.length > 0 ? legs : fiatLegs;
  const incoming = shown.length > 0 && shown.every((leg) => leg.direction === 'in');
  return {
    txid: entry.id,
    type: entry.kind === 'adjustment' ? (incoming ? 'receive' : 'send') : ICONS[entry.kind],
    title: t(entry.state === 'unassigned' ? 'Unassigned bank deposit' : BUSINESS_TITLES[entry.kind]),
    ...(['deposit', 'self', 'referral', 'payout', 'adjustment'].includes(entry.kind) && { ownTitle: true as const }),
    date: formatTime(entry.time, locale) ?? '',
    amount: crypto || fiat,
    direction: incoming ? 'in' : 'out',
    fiatValue: crypto ? fiat : '',
    pending: businessPending(entry.state),
    pendingLabel: businessStateText(entry),
    statusLabel: businessFailed(entry.state) ? BUSINESS_STATES[entry.state] : undefined,
    ...(ONCHAIN_KINDS.has(entry.kind) && { onchain: true }),
  };
}

// What the page of an entry shows at once when its history row opened it, exactly as that page shows it once loaded
// (passkey-business-detail.tsx): title, amount, status and date of the entry itself.
export function knownEntry(entry: BusinessEntry, t: Translate, locale: string): KnownTransaction {
  const { title, amount, date } = businessRow(entry, t, locale);
  const pending = businessPending(entry.state);
  return {
    title,
    amount,
    tone: pending ? 'pending' : undefined,
    status: t(businessStateText(entry)),
    statusTone: pending ? 'pending' : businessFailed(entry.state) ? 'failed' : undefined,
    date: date || undefined,
    // An entry with a DFX reference is a transaction of DFX, whose state the page names below its status.
    dfxStatus: Boolean(entry.dfxReference),
  };
}

// The state of an entry in words; a sale that waits for its confirmation or for DFX names the state of a sale
// (passkey-sale.ts).
export function businessStateText(entry: Pick<BusinessEntry, 'kind' | 'state'>): string {
  if (entry.kind === 'sell' && (entry.state === 'pending' || entry.state === 'processing')) {
    return SALE_STATES[entry.state];
  }
  return BUSINESS_STATES[entry.state];
}

// An entry that can still change (yellow, with its state); a completed, failed or returned one has ended.
export function businessPending(state: BusinessState): boolean {
  return state === 'pending' || state === 'processing' || state === 'unassigned';
}

// An entry that ended without success: its state is named in red.
export function businessFailed(state: BusinessState): boolean {
  return state === 'failed' || state === 'returned';
}

export function receiptLanguage(symbol: string | undefined): ReceiptLanguage {
  const value = symbol?.toLowerCase();
  return value === 'de' || value === 'fr' || value === 'it' ? value : 'en';
}

// The file name wallet-api sends (Content-Disposition), else one of our own.
export function fileName(file: BusinessFile, fallback: string): string {
  const header = Object.entries(file.headers ?? {}).find(([name]) => name.toLowerCase() === 'content-disposition')?.[1];
  const match = header && /filename="?([^";]+)"?/i.exec(header);
  return match ? match[1] : fallback;
}

// Saves a file wallet-api answered on this device: a blob: link the browser downloads, no request.
export function saveFile(file: BusinessFile, name: string): void {
  const url = URL.createObjectURL(file.data);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.rel = 'noopener';
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}
