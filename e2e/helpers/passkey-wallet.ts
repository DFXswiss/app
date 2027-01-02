import { expect, type Page, type Route } from '@playwright/test';
// No import of @dfx.swiss/wallet here: Playwright loads this helper in Node, which cannot resolve the extensionless
// relative imports of the package's ESM build, so every spec that imports this helper would fail to load.
import { HDKey } from '@scure/bip32';
import { entropyToMnemonic, mnemonicToSeedSync } from '@scure/bip39';
import { wordlist } from '@scure/bip39/wordlists/english.js';
import * as bitcoin from 'bitcoinjs-lib';
import { createHash, hkdfSync } from 'node:crypto';
import {
  DESK_CREDENTIAL_BYTES,
  DESK_PRF_BYTES,
  DESK_PRF_SECOND_BYTES,
  deskBase64Url,
  installDeskAuthenticator,
} from '../passkey-desk-authenticator';
import { portfolioRoute, type PortfolioFixture } from './passkey-portfolio';

// Fixtures of the passkey wallet state screenshots (passkey-wallet-states.spec.ts; passkey-login.spec.ts and
// passkey-wallet.spec.ts use helpers/passkey-spec.ts).
// Bootstrap calls are mocked so the login screen renders without a live API. The desk uses a fixed
// in-page authenticator and these wallet-api answers (config, passkey, Bitcoin account, fees, balance
// history, prepare and submit). They do not prove a real signature, a real wallet-api answer or a
// broadcast; the full-stack harness covers those.

export const WALLET_TOKEN = 'visual-wallet-token';

export const LANGUAGES = [
  { id: 1, name: 'Deutsch', symbol: 'DE', enable: true },
  { id: 2, name: 'English', symbol: 'EN', enable: true },
  { id: 3, name: 'Français', symbol: 'FR', enable: true },
  { id: 4, name: 'Italiano', symbol: 'IT', enable: true },
];

export async function fulfillJson(route: Route, body: unknown, status = 200): Promise<void> {
  await route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
}

// wallet-api's refusal of a feature that is switched off (WalletFeatureGuard).
export const WALLET_FEATURE_DISABLED = {
  statusCode: 403,
  code: 'WalletFeatureDisabled',
  message: 'This wallet feature is disabled',
};

// The fiat currencies the app loads at its start (GET /v1/fiat); a case of the wallet's bank purchase names more.
const LOGIN_FIAT: unknown[] = [{ id: 1, name: 'CHF', buyable: true, sellable: true }];

export async function installLoginRoutes(page: Page, fiat: unknown[] = LOGIN_FIAT): Promise<void> {
  await page.route('https://geolocation-db.com/**', (route) => fulfillJson(route, { country_code: 'CH' }));

  await page.route('**/v1/**', async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (request.method() === 'GET' && path === '/v1/language') return fulfillJson(route, LANGUAGES);
    if (request.method() === 'GET' && path === '/v1/fiat') return fulfillJson(route, fiat);
    if (request.method() === 'GET' && path === '/v1/setting/infoBanner') return fulfillJson(route, null);
    // the switches of the invitation flow, which the app takes from the DFX API: both on, as the API of the full-stack
    // harness has them (its loc environment)
    if (request.method() === 'GET' && path === '/v1/auth/invite/config') {
      return fulfillJson(route, { invitation: true, pendingInvite: true });
    }
    // pending invites: only a page that keeps the key of a pending invite asks for its status
    if (request.method() === 'GET' && path === '/v1/auth/invite') return fulfillJson(route, { status: 'Pending' });
    if (request.method() === 'GET' && ['/v1/country', '/v1/asset', '/v1/bankAccount'].includes(path)) {
      return fulfillJson(route, []);
    }
    return fulfillJson(route, []);
  });

  await page.route('**/v2/**', async (route) => {
    // All account requests receive 401 so the login screen stays signed out.
    await route.fulfill({
      status: 401,
      contentType: 'application/json',
      body: JSON.stringify({ message: 'Unauthorized' }),
    });
  });
}

export async function waitForPlatform(page: Page): Promise<void> {
  await page.waitForFunction(
    () => (window as unknown as { __passkeyPlatformReady?: boolean }).__passkeyPlatformReady === true,
  );
}

export const DESK_CHALLENGE = {
  challengeId: '11111111-1111-4111-8111-111111111111',
  challenge: deskBase64Url(Array.from({ length: 32 }, (_, index) => index + 1)),
  rpId: 'localhost',
  timeout: 600000,
};

// The answer of `POST prepare/:prepareId/confirm/begin` (wallet-api feature transactionPasskeyConfirmation): request
// options for the session's passkey with a challenge of 64 bytes, 32 fixed bytes and the digest wallet-api binds to the
// payment (SHA-256 of `dfx-wallet-transaction-confirmation:v1`, blockchain, lower-case prepareId and txid, one per
// line), which the device checks before the ceremony; the prepared payment it is bound to.
export function deskConfirmationChallenge(prepareId: string, txid: string, session: { credentialId: string }) {
  const digest = createHash('sha256')
    .update(
      ['dfx-wallet-transaction-confirmation:v1', 'BitcoinRegtest', prepareId.toLowerCase(), txid.toLowerCase()].join(
        '\n',
      ),
    )
    .digest();
  return {
    challengeId: '22222222-2222-4222-8222-222222222222',
    challenge: deskBase64Url([...Array.from({ length: 32 }, (_, index) => 64 - index), ...digest]),
    rpId: 'localhost',
    timeout: 600000,
    userVerification: 'required',
    allowCredentials: [{ id: session.credentialId, type: 'public-key' }],
    prepareId,
    txid,
  };
}

export interface WalletConfigFixture {
  // wallet-api's networks by registry identifier; a network it does not name is not offered.
  networks?: Record<string, boolean>;
  families: { bitcoin: boolean; evm: boolean; spark: boolean };
  // The Spark network wallet-api's sync service runs on (`mainnet` or `regtest`); absent means mainnet. Any other
  // value is one the wallet package refuses at the sign-in, also with the spark family off.
  sparkNetwork?: string;
  // wallet-api's switches (`features`); a switch it does not report counts as off, and the app follows those it has no
  // switch of its own for.
  features?: Record<string, boolean>;
}

// The registry networks of wallet-api's `networks` (GET /v1/wallet/config), every one a case may switch.
export const WALLET_NETWORK_IDS = [
  'Bitcoin',
  'BitcoinMutinynet',
  'BitcoinTestnet4',
  'BitcoinRegtest',
  'Spark',
  'Lightning',
  'Ethereum',
  'Waystone',
] as const;
export type WalletNetworkFixtureId = (typeof WALLET_NETWORK_IDS)[number];

/**
 * wallet-api's `networks` of a case, naming every one of the eight networks: those of `on` exactly true, every other one
 * false. On the gate's local host the session runs on BitcoinRegtest, so its Bitcoin Onchain needs that entry.
 */
export function walletNetworks(...on: WalletNetworkFixtureId[]): Record<WalletNetworkFixtureId, boolean> {
  return Object.fromEntries(WALLET_NETWORK_IDS.map((id) => [id, on.includes(id)])) as Record<
    WalletNetworkFixtureId,
    boolean
  >;
}

// The launch configuration: Bitcoin on-chain only. The app renders what GET /v1/wallet/config enables. wallet-api's
// transactionPasskeyConfirmation is on, so every payment state passes the passkey gate (its only switch is wallet-api's).
// Testnet4, Mutinynet and Waystone are off: they carry Regtest's test asset too, and while wallet-api offers one of them
// beside Regtest, the home shows no amount of the Regtest account alone (sharesTestAsset in passkey-network-mode.ts).
export const BITCOIN_ONLY: WalletConfigFixture = {
  networks: {
    Bitcoin: true,
    BitcoinMutinynet: false,
    BitcoinTestnet4: false,
    BitcoinRegtest: true,
    Spark: true,
    Lightning: true,
    Ethereum: true,
    Waystone: false,
  },
  families: { bitcoin: true, evm: false, spark: false },
  features: { transactionPasskeyConfirmation: true },
};

// The config of the speed-up states (the desk routes answer BITCOIN_ONLY by default; a state passes this one to
// openWallet): the launch configuration (with wallet-api's passkey confirmation on) and wallet-api's switch
// bitcoinSpeedUp on, which the app follows (it has no switch of its own). A row without wallet-api's speed-up fields
// shows as without the feature.
export const DESK_CONFIG: WalletConfigFixture = {
  ...BITCOIN_ONLY,
  features: { ...BITCOIN_ONLY.features, bitcoinSpeedUp: true },
};

// The features every config of the mocked wallet-api answers unless the fixture names its own: portfolioHistory on,
// as its portfolio routes answer (portfolioRoute). A case that needs the balance chart switches the portfolio off with
// the handbook override.
export const DESK_FEATURES: Record<string, boolean> = { portfolioHistory: true };

export function deskConfig(config: WalletConfigFixture = BITCOIN_ONLY): WalletConfigFixture {
  return { ...config, features: { ...DESK_FEATURES, ...config.features } };
}

// wallet-api session answer of register/finish and authenticate/finish (wallet session, not a DFX token).
export const DESK_SESSION = { token: WALLET_TOKEN, credentialId: deskBase64Url(DESK_CREDENTIAL_BYTES) };

export const DESK_FEES = {
  blockchain: 'BitcoinRegtest',
  source: 'fallback',
  unit: 'sat/vB',
  rates: { fast: 3, normal: 2, slow: 1 },
};

// `custom` of GET fees as wallet-api answers it for DESK_FEES while its features customFeeRate and nextBlockFee are both
// on, as in its dev, stg and prd environments (customFeeRateLimits: from the relay minimum, 0.1, to 1000 whatever
// `fast` is). Without a stored mempool histogram, as here, that answer carries no `nextBlock`. A speed-up refusal names
// no bounds (InsufficientFunds and ParentFeeSufficient carry none), so a review refused at its first prepare takes
// these (DeskRouteOptions.feeRateBounds).
export const WIDE_FEE_RATE_BOUNDS = { min: 0.1, max: 1000 };

// The fiat value wallet-api names for the account's 150 000 sats per currency (the SDK asks in lower
// case). The app shows it as it is and converts nothing. Placeholder values, not real prices.
export const DESK_FIAT: Record<string, number> = { chf: 120, eur: 105, usd: 135 };

const DESK_BALANCE_SATS = 150000;

function parseBody(body: string | null): Record<string, unknown> {
  try {
    const parsed = JSON.parse(body ?? '{}') as unknown;
    return typeof parsed === 'object' && parsed !== null ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

// POST bitcoin/BitcoinRegtest/balance-history with { addresses, currency, period } (@dfx.swiss/core): two points,
// the last one holding the account's 150 000 sats, marked as a test value as wallet-api does for regtest. An
// empty wallet answers zero points, so the desk shows the BTC price history instead.
export function deskBalanceHistory(body: string | null, empty = false): Record<string, unknown> {
  const request = parseBody(body);
  const currency = typeof request.currency === 'string' ? request.currency.toLowerCase() : 'chf';
  const fiat = DESK_FIAT[currency] ?? DESK_FIAT.chf;
  return {
    blockchain: 'BitcoinRegtest',
    currency,
    period: typeof request.period === 'string' ? request.period : '1w',
    points: [
      { time: 1764201600, btc: '0', fiat: 0 },
      { time: 1764288000, btc: empty ? '0' : String(DESK_BALANCE_SATS), fiat: empty ? 0 : fiat },
    ],
    complete: true,
    testValue: true,
  };
}

// The BTC price history an empty wallet charts (placeholder prices, not real ones).
export function deskPriceHistory(): Record<string, unknown>[] {
  return [
    { timestamp: '2026-11-21T00:00:00.000Z', price: 78000 },
    { timestamp: '2026-11-24T00:00:00.000Z', price: 80500 },
    { timestamp: '2026-11-28T00:00:00.000Z', price: 79250 },
  ];
}

export interface DeskHistoryRow {
  txid: string;
  confirmed: boolean;
  height?: number;
  time?: number;
  confirmations?: number;
  netAmount: number;
  fee?: number;
  direction: 'incoming' | 'outgoing' | 'self';
  // wallet-api's word on a speed-up of the row (feature bitcoinSpeedUp).
  speedUp?: { possible: boolean; reason?: string };
}

// The one confirmed transaction the account holds: 0.0015 BTC received.
export const DESK_RECEIVED: DeskHistoryRow = {
  txid: 'f'.repeat(64),
  confirmed: true,
  height: 205,
  time: 1764288000,
  confirmations: 6,
  netAmount: DESK_BALANCE_SATS,
  fee: 141,
  direction: 'incoming',
};

// An outgoing payment of this wallet that has a fee.
export const DESK_SENT: DeskHistoryRow = {
  txid: 'e'.repeat(64),
  confirmed: true,
  height: 207,
  time: 1764374400,
  confirmations: 4,
  netAmount: -50282,
  fee: 282,
  direction: 'outgoing',
};

// A payment the network has not put into a block yet.
export const DESK_UNCONFIRMED: DeskHistoryRow = {
  txid: 'd'.repeat(64),
  confirmed: false,
  netAmount: 25000,
  direction: 'incoming',
};

export interface DeskAccountOptions {
  history?: DeskHistoryRow[];
  historyComplete?: boolean;
  empty?: boolean;
  // Every sent address is used, so wallet-api's scan names the last one as reused.
  allUsed?: boolean;
  // The payments wallet-api still sends (`unresolvedPayment`, `outgoing` of the account answer).
  unresolvedPayment?: Record<string, unknown>;
  outgoing?: Record<string, unknown>[];
  // An answer without the receive fields (a wallet-api without the receive scan).
  noReceiveIndex?: boolean;
}

// A payment wallet-api received, as its account answer lists it.
export function deskOutgoing(txid: string, status: string): Record<string, unknown> {
  return {
    txid,
    prepareId: `prep-${txid.slice(0, 8)}`,
    status,
    amount: SEND_AMOUNT,
    fee: 282,
    destination: SEND_DESTINATION,
    createdAt: '2026-11-28T10:00:00.000Z',
    broadcastAt: null,
    confirmedAt: null,
    blockHeight: null,
    attempts: status === 'queued' ? 0 : 1,
    reason: status === 'rejected' ? 'txn-mempool-conflict' : null,
  };
}

// POST /account echoes the asked addresses; the first one received the account's balance.
export function deskAccount(addresses: string[], options: DeskAccountOptions = {}): Record<string, unknown> {
  const balance = options.empty ? 0 : DESK_BALANCE_SATS;
  const used = (index: number) => options.allUsed === true || (index === 0 && !options.empty);
  return {
    blockchain: 'BitcoinRegtest',
    tipHeight: 210,
    balance: { confirmed: balance, unconfirmed: 0, total: balance },
    addresses: addresses.map((address, index) => ({
      address,
      confirmed: index === 0 ? balance : 0,
      unconfirmed: 0,
      total: index === 0 ? balance : 0,
      txCount: used(index) ? 1 : 0,
      used: used(index),
    })),
    utxos: [],
    history: options.empty ? [] : (options.history ?? [DESK_RECEIVED]),
    historyLimit: 50,
    historyComplete: options.historyComplete ?? true,
    ...(options.unresolvedPayment ? { unresolvedPayment: options.unresolvedPayment } : {}),
    ...(options.outgoing ? { outgoing: options.outgoing } : {}),
  };
}

export function postedAddresses(raw: string | null): string[] {
  const body = parseBody(raw);
  return Array.isArray(body.addresses) ? body.addresses.filter((item): item is string => typeof item === 'string') : [];
}

// wallet-api's receive scan (POST account with `receiveAddresses`): of the addresses the device sends it watches
// max(5, used + 5), at most all of them, and names the receive index after the last used one (at most the last sent)
// and whether every address sent is used. `used` is how many addresses from index 0 hold a transaction.
export function receiveScan(
  sent: string[],
  used: number,
): { watched: string[]; receiveIndex: number; receiveAddress: string; receiveAddressReused: boolean } {
  const watched = sent.slice(0, Math.min(sent.length, Math.max(5, used + 5)));
  const receiveIndex = Math.min(used, sent.length - 1);
  return { watched, receiveIndex, receiveAddress: sent[receiveIndex], receiveAddressReused: used >= sent.length };
}

function postedReceiveAddresses(raw: string | null): string[] | undefined {
  const body = parseBody(raw);
  return Array.isArray(body.receiveAddresses)
    ? body.receiveAddresses.filter((item): item is string => typeof item === 'string')
    : undefined;
}

// The account answer of the desk: the receive scan for `receiveAddresses` (BitcoinSend.receiveAccount), or the
// asked `addresses` as they are.
export function deskAccountAnswer(raw: string | null, options: DeskAccountOptions = {}): Record<string, unknown> {
  const sent = postedReceiveAddresses(raw);
  if (!sent) return deskAccount(postedAddresses(raw), options);
  const used = options.empty ? 0 : options.allUsed === true ? sent.length : 1;
  const scan = receiveScan(sent, used);
  if (options.noReceiveIndex) return deskAccount(scan.watched, options);
  return {
    ...deskAccount(scan.watched, options),
    receiveIndex: scan.receiveIndex,
    receiveAddress: scan.receiveAddress,
    receiveAddressReused: scan.receiveAddressReused,
  };
}

// The payment of the send flow shots: 50 000 sats to SEND_DESTINATION at the `normal` rate of 2 sat/vB.
export const SEND_DESTINATION = 'bcrt1qw508d6qejxtdg4y5r3zarvary0c5xw7kygt080';
export const SEND_AMOUNT = 50000;
const SEND_FEE = 282; // 2 sat/vB × 141 vB: one P2WPKH input, two P2WPKH outputs.
const SEND_VSIZE = 141;
const REGTEST = bitcoin.networks.regtest;

// The transaction that paid the account's balance to `from`. Since @dfx.swiss/wallet 1.x the SDK proves every
// input amount with the input's previous transaction (nonWitnessUtxo hashed to the input's txid) and refuses a
// PSBT without it (`missing-previous-transaction`), so the input below spends output 0 of this transaction. Its
// own input is a fixed outpoint, so the txids, and with them the shots, stay the same from run to run.
function fundingTransaction(from: string): bitcoin.Transaction {
  const funding = new bitcoin.Transaction();
  funding.version = 2;
  funding.addInput(new Uint8Array(32).fill(0xf0), 0);
  funding.addOutput(bitcoin.address.toOutputScript(from, REGTEST), BigInt(DESK_BALANCE_SATS));
  return funding;
}

// A wallet-api prepare answer the SDK verifies: one input of the first offered address holding the
// account's balance (with its previous transaction), the destination and the change to the requested change address.
export function preparedPayment(raw: string | null): Record<string, unknown> {
  const request = parseBody(raw);
  const addresses = Array.isArray(request.addresses) ? (request.addresses as string[]) : [];
  const from = addresses[0];
  const changeAddress = String(request.changeAddress);
  const destination = String(request.destination);
  const change = DESK_BALANCE_SATS - SEND_AMOUNT - SEND_FEE;
  const funding = fundingTransaction(from);
  const inputTxid = funding.getId();
  const psbt = new bitcoin.Psbt({ network: REGTEST });
  psbt.addInput({
    hash: inputTxid,
    index: 0,
    witnessUtxo: { script: bitcoin.address.toOutputScript(from, REGTEST), value: BigInt(DESK_BALANCE_SATS) },
    nonWitnessUtxo: funding.toBuffer(),
  });
  psbt.addOutput({ address: destination, value: BigInt(SEND_AMOUNT) });
  psbt.addOutput({ address: changeAddress, value: BigInt(change) });
  const txid = bitcoin.Transaction.fromBuffer(psbt.data.globalMap.unsignedTx.toBuffer()).getId();
  return {
    blockchain: 'BitcoinRegtest',
    prepareId: '22222222-2222-4222-8222-222222222222',
    psbt: psbt.toBase64(),
    txid,
    destination,
    amount: String(SEND_AMOUNT),
    inputs: [{ txid: inputTxid, vout: 0, value: String(DESK_BALANCE_SATS), address: from }],
    outputs: [
      { address: destination, value: String(SEND_AMOUNT), kind: 'destination' },
      { address: changeAddress, value: String(change), kind: 'change' },
    ],
    totalInput: String(DESK_BALANCE_SATS),
    fee: String(SEND_FEE),
    change: String(change),
    feeRate: 2,
    vsize: SEND_VSIZE,
    changeAddedToFee: 0,
    expiresAt: '2099-01-01T00:00:00.000Z',
  };
}

// 392 sats for a reported 110 vB (one P2WPKH input, one P2WPKH output): 3.56 sat/vB, which wallet-api reports rounded
// up to 0.1 sat/vB as 3.6. The SDK refuses a reported rate the fee does not pay (rate − 0.1 < fee / vsize ≤ rate).
const CANCEL_FEE = 392;
const CANCEL_FEE_RATE = 3.6;

// The desk's wallet: the seed the device derives from the desk passkey's PRF output (DESK_PRF_BYTES; derivation v1 of
// @dfx.swiss/wallet: HKDF-SHA-256 → 16 bytes of BIP-39 entropy → 12 words, empty passphrase), BIP-84 regtest account
// m/84'/1'/0'. Test code only, never in the app.
function deskWalletAccount(): HDKey {
  const entropy = new Uint8Array(
    hkdfSync('sha256', Uint8Array.from(DESK_PRF_BYTES), 'dfx.swiss/passkey-seed/hkdf/v1', 'bip39-entropy-128', 16),
  );
  return HDKey.fromMasterSeed(mnemonicToSeedSync(entropyToMnemonic(entropy, wordlist))).derive("m/84'/1'/0'");
}

// The key of `address` in the desk's wallet, searched on the receive chain of its account.
function deskKey(address: string): HDKey {
  const account = deskWalletAccount();
  for (let index = 0; index < 20; index++) {
    const key = account.deriveChild(0).deriveChild(index);
    if (bitcoin.payments.p2wpkh({ pubkey: key.publicKey as Uint8Array, network: REGTEST }).address === address) {
      return key;
    }
  }
  throw new Error(`${address} is no receive address of the desk wallet`);
}

// The payment a cancellation replaces, as wallet-api sends it signed (`originalTransaction`): the input of the
// cancellation below, SEND_AMOUNT to SEND_DESTINATION and the change back to `own`, at SEND_FEE, signed with the key
// of `own` (SIGHASH_ALL, a deterministic low-S signature, so the shots stay the same). @dfx.swiss/wallet proves the
// payment from it (`replaced`, SEC-276): its txid, its inputs, its fee and the signature of each input. `broken` gives
// it a signature that does not verify, as of a payment this wallet did not sign: the same txid, refused on the device.
export function cancelledPayment(own: string, broken = false): bitcoin.Transaction {
  const funding = fundingTransaction(own);
  const key = deskKey(own);
  const psbt = new bitcoin.Psbt({ network: REGTEST });
  psbt.addInput({
    hash: funding.getId(),
    index: 0,
    sequence: 0xfffffffd,
    witnessUtxo: { script: bitcoin.address.toOutputScript(own, REGTEST), value: BigInt(DESK_BALANCE_SATS) },
  });
  psbt.addOutput({ address: SEND_DESTINATION, value: BigInt(SEND_AMOUNT) });
  psbt.addOutput({ address: own, value: BigInt(DESK_BALANCE_SATS - SEND_AMOUNT - SEND_FEE) });
  psbt.signInput(0, {
    publicKey: key.publicKey as Uint8Array,
    sign: (hash: Uint8Array) => key.sign(hash),
  });
  psbt.finalizeAllInputs();
  const payment = psbt.extractTransaction();
  if (broken) {
    // One byte of r changed: still a DER signature with SIGHASH_ALL, but not one of this digest.
    const [signature, publicKey] = payment.ins[0].witness;
    const forged = Uint8Array.from(signature);
    forged[10] ^= 0x01;
    payment.setWitness(0, [forged, publicKey]);
  }
  return payment;
}

// A wallet-api cancellation (`POST outgoing/:txid/cancel`, feature bitcoinCancel) the SDK verifies: the input of the
// payment, the account's balance on the wallet's first receive address (with its previous transaction), paid back to
// that address, and, when given, the signed payment it replaces (`originalTransaction`). A fixture: no wallet-api
// decided it and no node will see it.
export function preparedCancel(
  txid: string,
  own: string,
  originalTransaction?: string,
  price = { fee: CANCEL_FEE, feeRate: CANCEL_FEE_RATE },
): Record<string, unknown> {
  const funding = fundingTransaction(own);
  const inputTxid = funding.getId();
  const refund = DESK_BALANCE_SATS - price.fee;
  const psbt = new bitcoin.Psbt({ network: REGTEST });
  psbt.addInput({
    hash: inputTxid,
    index: 0,
    sequence: 0xfffffffd,
    witnessUtxo: { script: bitcoin.address.toOutputScript(own, REGTEST), value: BigInt(DESK_BALANCE_SATS) },
    nonWitnessUtxo: funding.toBuffer(),
  });
  psbt.addOutput({ address: own, value: BigInt(refund) });
  return {
    prepareId: '33333333-3333-4333-8333-333333333333',
    expiresAt: '2099-01-01T00:00:00.000Z',
    blockchain: 'BitcoinRegtest',
    replacesTxid: txid,
    psbt: psbt.toBase64(),
    txid: bitcoin.Transaction.fromBuffer(psbt.data.globalMap.unsignedTx.toBuffer()).getId(),
    refundAddress: own,
    refund,
    ...price,
    vsize: 110,
    originalFee: SEND_FEE,
    ...(originalTransaction === undefined ? {} : { originalTransaction }),
    originalAmount: SEND_AMOUNT,
    totalInput: DESK_BALANCE_SATS,
    inputs: [{ txid: inputTxid, vout: 0, value: DESK_BALANCE_SATS, address: own }],
    outputs: [{ address: own, value: refund, kind: 'destination' }],
  };
}

// An OpenCryptoPay payment whose bitcoin can be taken back: the signed payment of the wallet and wallet-api's recovery
// of it. @dfx.swiss/wallet signs a recovery only with the signed payment in the answer, the one of the payment's txid,
// and at most the fee of the asked rate: the fast rate of DESK_FEES (3 sat/vB, preselected) for 110 vB. The coins lie on
// the wallet's current receive address, index 1 after the one used address of DESK_RECEIVED, and go back to it.
export function recoverableOcpPayment(): { txid: string; prepare: () => Record<string, unknown> } {
  const { publicKey } = deskWalletAccount().deriveChild(0).deriveChild(1);
  const own = bitcoin.payments.p2wpkh({ pubkey: publicKey as Uint8Array, network: REGTEST }).address as string;
  const payment = cancelledPayment(own);
  const txid = payment.getId();
  return { txid, prepare: () => preparedCancel(txid, own, payment.toHex(), { fee: 330, feeRate: 3 }) };
}

// Speed up (wallet-api's switch bitcoinSpeedUp, which the app follows): fixtures the SDK of DFXswiss/packages#350
// verifies. A fixture: no wallet-api decided it and no node will see it.
const SPEED_UP_VSIZE = 141; // one P2WPKH input, two P2WPKH outputs, as wallet-api prices a replacement
const CHILD_VSIZE = 110; // one P2WPKH input, one P2WPKH output
// The bounds of a speed-up's rate wallet-api answers (`feeRateLimits`, customFeeRateLimits) for DESK_CONFIG of the
// speed-up states (nextBlockFee off) and DESK_FEES (fast 3 sat/vB): from the relay minimum to 5 × fast, at least 10.
const SPEED_UP_RATE_LIMITS = { min: 0.1, max: 15 };
export const SPEED_UP_INCOMING_SATS = 60_000;

// The fee at `rate` sat/vB for `vsize` as wallet-api prices it (feeForVsize): rate × vsize in 0.1 steps, rounded up.
// The speed-up states ask the suggested fast rate of DESK_FEES (3 sat/vB) and, in the high-fee state, 15 sat/vB, where
// every fee is a whole number already.
function feeAtRate(rate: number, vsize: number): number {
  return Math.ceil((Math.round(rate * 10) * vsize) / 10);
}

// The rate a fee pays for `vsize` as wallet-api reports it (feeRateOf): rounded up to 0.1 sat/vB.
function rateOfFee(fee: number, vsize: number): number {
  return Math.ceil((fee * 10) / vsize) / 10;
}

// The desk wallet's first receive address (BIP-84 receive index 0), which the app posts first.
export function deskReceiveAddress(): string {
  const key = deskWalletAccount().deriveChild(0).deriveChild(0);
  const { address } = bitcoin.payments.p2wpkh({ pubkey: key.publicKey as Uint8Array, network: REGTEST });
  if (address === undefined) throw new Error('the desk wallet has no first receive address');
  return address;
}

// The payment the speed-up replaces as wallet-api stores it (`originalTransactionHex`, the one element of
// `versionTransactionsHex` of a first speed-up): the account's balance on `own` pays SEND_AMOUNT to SEND_DESTINATION at
// 2 sat/vB, the change back to `own`, signed by the desk wallet (the device proves recipient and amount from it, and
// accepts a speed-up only of a version this wallet signed): SIGHASH_ALL, a deterministic low-S signature.
function speedUpOriginal(own: string): bitcoin.Transaction {
  const funding = fundingTransaction(own);
  const psbt = new bitcoin.Psbt({ network: REGTEST });
  psbt.addInput({
    hash: funding.getId(),
    index: 0,
    sequence: 0xfffffffd,
    witnessUtxo: { script: bitcoin.address.toOutputScript(own, REGTEST), value: BigInt(DESK_BALANCE_SATS) },
    nonWitnessUtxo: funding.toBuffer(),
  });
  psbt.addOutput({ address: SEND_DESTINATION, value: BigInt(SEND_AMOUNT) });
  psbt.addOutput({ address: own, value: BigInt(DESK_BALANCE_SATS - SEND_AMOUNT - SEND_FEE) });
  const key = deskKey(own);
  psbt.signInput(0, {
    publicKey: key.publicKey as Uint8Array,
    sign: (hash: Uint8Array) => key.sign(hash),
  });
  psbt.finalizeAllInputs();
  return psbt.extractTransaction();
}

// The txid of the payment a first speed-up of the desk wallet replaces: the account answer of the speed-up states names
// it, as the device demands the payment the app names to be the first of `versionTransactionsHex`.
export function deskSpeedUpPaymentTxid(): string {
  return speedUpOriginal(deskReceiveAddress()).getId();
}

// A wallet-api speed-up of the payment `txid` (`POST outgoing/:txid/speed-up`) at `rate`: the same input, the same
// recipient and amount, the change back to `own`, a higher fee.
export function preparedSpeedUp(txid: string, own: string, rate: number): Record<string, unknown> {
  const funding = fundingTransaction(own);
  const original = speedUpOriginal(own);
  // At least the payment's fee plus 0.1 sat/vB (BIP 125), as wallet-api's planSpeedUp.
  // wallet-api refuses a rate below the payment's own plus 0.1 sat/vB (FeeRateTooLow): no state asks one.
  if (rate < rateOfFee(SEND_FEE, SPEED_UP_VSIZE) + 0.1) throw new Error(`wallet-api refuses ${rate} sat/vB here`);
  const fee = Math.max(feeAtRate(rate, SPEED_UP_VSIZE), SEND_FEE + feeAtRate(0.1, SPEED_UP_VSIZE));
  const change = DESK_BALANCE_SATS - SEND_AMOUNT - fee;
  const psbt = new bitcoin.Psbt({ network: REGTEST });
  psbt.addInput({
    hash: funding.getId(),
    index: 0,
    sequence: 0xfffffffd,
    witnessUtxo: { script: bitcoin.address.toOutputScript(own, REGTEST), value: BigInt(DESK_BALANCE_SATS) },
    nonWitnessUtxo: funding.toBuffer(),
  });
  psbt.addOutput({ address: SEND_DESTINATION, value: BigInt(SEND_AMOUNT) });
  psbt.addOutput({ address: own, value: BigInt(change) });
  return {
    prepareId: '44444444-4444-4444-8444-444444444444',
    expiresAt: '2099-01-01T00:00:00.000Z',
    blockchain: 'BitcoinRegtest',
    kind: 'speedUp',
    psbt: psbt.toBase64(),
    txid: bitcoin.Transaction.fromBuffer(psbt.data.globalMap.unsignedTx.toBuffer()).getId(),
    replacesTxid: txid,
    currentTxid: original.getId(),
    originalTransactionHex: original.toHex(),
    // The chain of versions of the payment: a first speed-up replaces the payment itself.
    versionTransactionsHex: [original.toHex()],
    destination: SEND_DESTINATION,
    amount: SEND_AMOUNT,
    currentFee: SEND_FEE,
    currentFeeRate: rateOfFee(SEND_FEE, SPEED_UP_VSIZE),
    fee,
    feeRate: rateOfFee(fee, SPEED_UP_VSIZE),
    additionalFee: fee - SEND_FEE,
    remaining: change,
    change,
    changeAddress: own,
    changeAddedToFee: 0,
    addedInputs: 0,
    vsize: SPEED_UP_VSIZE,
    totalInput: DESK_BALANCE_SATS,
    inputs: [{ txid: funding.getId(), vout: 0, value: DESK_BALANCE_SATS, address: own }],
    outputs: [
      { address: SEND_DESTINATION, value: SEND_AMOUNT, kind: 'destination' },
      { address: own, value: change, kind: 'change' },
    ],
    feeRateLimits: SPEED_UP_RATE_LIMITS,
  };
}

// An unconfirmed incoming payment of SPEED_UP_INCOMING_SATS to `own` at 1 sat/vB from a fixed outpoint, so its txid is
// the same from run to run for the same address.
export function incomingParent(own: string): bitcoin.Transaction {
  const parent = new bitcoin.Transaction();
  parent.version = 2;
  parent.addInput(new Uint8Array(32).fill(0xf1), 0, 0xfffffffd);
  parent.addOutput(bitcoin.address.toOutputScript(own, REGTEST), BigInt(SPEED_UP_INCOMING_SATS));
  return parent;
}

// A wallet-api child of that incoming payment (`POST incoming/:txid/speed-up`) at `rate`: it spends the parent's output
// back to `own` and carries what the parent lacks for the rate (`packageFee`, wallet-api's packageFeeDeficit: the
// parent's own vsize at the rate less what it pays, 1 sat/vB).
export function preparedChildPaysForParent(own: string, rate: number): Record<string, unknown> {
  const parent = incomingParent(own);
  const parentVsize = parent.virtualSize();
  const parentFee = parentVsize;
  const packageFee = feeAtRate(rate, parentVsize) - parentFee;
  // wallet-api refuses a rate the parent pays already (ParentFeeSufficient): no state asks one.
  if (packageFee <= 0) throw new Error(`wallet-api refuses ${rate} sat/vB here`);
  const fee = feeAtRate(rate, CHILD_VSIZE) + packageFee;
  const amount = SPEED_UP_INCOMING_SATS - fee;
  const psbt = new bitcoin.Psbt({ network: REGTEST });
  psbt.addInput({
    hash: parent.getId(),
    index: 0,
    sequence: 0xfffffffd,
    witnessUtxo: { script: bitcoin.address.toOutputScript(own, REGTEST), value: BigInt(SPEED_UP_INCOMING_SATS) },
    nonWitnessUtxo: parent.toBuffer(),
  });
  psbt.addOutput({ address: own, value: BigInt(amount) });
  return {
    prepareId: '55555555-5555-4555-8555-555555555555',
    expiresAt: '2099-01-01T00:00:00.000Z',
    blockchain: 'BitcoinRegtest',
    kind: 'childPaysForParent',
    psbt: psbt.toBase64(),
    txid: bitcoin.Transaction.fromBuffer(psbt.data.globalMap.unsignedTx.toBuffer()).getId(),
    parentTxid: parent.getId(),
    originalTransactionHex: parent.toHex(),
    destination: own,
    amount,
    currentFee: parentFee,
    currentFeeRate: rateOfFee(parentFee, parentVsize),
    fee,
    // wallet-api develop reports the package rate of parent and child, rounded up.
    feeRate: rateOfFee(parentFee + fee, parentVsize + CHILD_VSIZE),
    additionalFee: fee,
    remaining: amount,
    vsize: CHILD_VSIZE,
    totalInput: SPEED_UP_INCOMING_SATS,
    inputs: [{ txid: parent.getId(), vout: 0, value: SPEED_UP_INCOMING_SATS, address: own }],
    outputs: [{ address: own, value: amount, kind: 'destination' }],
    feeRateLimits: SPEED_UP_RATE_LIMITS,
    packageFee: { fee: packageFee, ancestorCount: 1, ancestorVsize: parentVsize },
  };
}

export interface DeskRouteOptions {
  // How the speed-up routes (`POST outgoing/:txid/speed-up`, `POST incoming/:txid/speed-up`) answer: a speed-up the SDK
  // accepts, no answer at all (the review stays at "Preparing the speed-up…"), or a refusal of wallet-api.
  speedUp?: 'ok' | 'hold' | Record<string, unknown>;
  // When set, the account answer holds an unconfirmed incoming payment to the wallet's first receive address
  // (incomingParent) with this `speedUp` of wallet-api (`OutputAlreadySpent` once its child was sent); unset, it holds none.
  incomingSpeedUp?: { possible: boolean; reason?: string };
  // How `POST outgoing/:txid/cancel` answers: a cancellation the SDK accepts, no answer at all (the review stays at
  // "Preparing the cancellation…"), or a refusal of wallet-api. `proven` adds the signed payment it replaces
  // (cancelledPayment), and every outgoing payment of the account takes that payment's txid, so the device proves its
  // fee; `unproven` does the same with a signature that does not verify, which the device refuses (SEC-276).
  cancel?: 'ok' | 'proven' | 'unproven' | 'hold' | Record<string, unknown>;
  // wallet-api error answer of prepare (status in `statusCode`).
  prepareError?: Record<string, unknown>;
  // Answer prepare with a payment the SDK accepts (see preparedPayment).
  prepare?: boolean;
  // How submit answers: the txid of the signed payment, the same marked as already submitted, a refusal,
  // or no answer at all (the payment stays at "Sending…"); for a cancellation also another txid (the outcome stays
  // unknown), a refusal wallet-api calls retryable, and the refusal of a prepare that can no longer be sent; and wallet-api's
  // refusals of the passkey confirmation: a confirmation it refused, and a submit without one while its feature is on.
  submit?:
    | 'ok'
    | 'already'
    | 'refused'
    | 'hold'
    | 'other-txid'
    | 'retryable'
    | 'expired'
    | 'broadcast-rejected'
    | 'confirmation-invalid'
    | 'confirmation-required';
  // How `POST prepare/:prepareId/confirm/begin` answers (the passkey confirmation of every transaction, wallet-api's
  // transactionPasskeyConfirmation, on in BITCOIN_ONLY): by default the challenge of the prepared payment, which the desk
  // authenticator confirms; otherwise this refusal of wallet-api (status in `statusCode`).
  confirmBegin?: Record<string, unknown>;
  config?: WalletConfigFixture;
  account?: DeskAccountOptions;
  // Fee estimates fail.
  feesFail?: boolean;
  // GET fees adds these bounds of a custom fee rate as `custom` (wallet-api's feature customFeeRate on, for example
  // WIDE_FEE_RATE_BOUNDS). Without it the answer is DESK_FEES, as while that feature is off.
  feeRateBounds?: { min: number; max: number };
  // The account holds an address of another seed.
  foreignAddress?: boolean;
  // How the pre-computed portfolio answers (default `synced`; `empty` with account.empty).
  portfolio?: PortfolioFixture;
  // The passkey answers its second PRF output and the session names its account, so the device holds the slot key
  // that encrypts private keys of the wallet list (see openDesk).
  slotKey?: boolean;
  // The answer of GET /v1/wallet/fiat: balances, a failure, or no answer at all; GET /v1/wallet/config then reports
  // wallet-api's switch fiatBalances on (the app has no switch of its own for the balances). Without it the config
  // does not report the switch, GET /v1/wallet/fiat answers that it is off, and the desk shows no balance section.
  fiatBalances?: Record<string, unknown> | 'fail' | 'hold';
  // wallet-api's feature fiatValues is on: GET prices/btc/value answers SEND_FIAT_VALUE and prepare carries
  // SEND_PREPARE_FIAT. Without it the value route answers 403 WalletFeatureDisabled and prepare carries no `fiat`, as
  // wallet-api does while the feature is off.
  fiat?: boolean;
  // With `fiat`: what the value route answers instead of SEND_FIAT_VALUE, for a page that asks for one whole bitcoin.
  bitcoinPrice?: string;
  // With `fiat`: wallet-api's stored price is older than its freshness limit, so the value route and prepare's `fiat`
  // answer `stale: true` (DFXswiss/app#2106).
  fiatStale?: boolean;
  // The session names its wallet account, as wallet-api does, and wallet-api answers the challenge for the proof of
  // the Spark identity of that account. A wallet with the spark family on then stores its Spark address without an
  // error (the package signs the proof with the device's Spark signer).
  sparkAccount?: boolean;
  // How POST /v1/wallet/destination answers: wallet-api's answer, its refusal (with `statusCode`), or no answer at
  // all ('hold': the page stays at "Checking the destination…"). Absent, the route is not mocked (404).
  destination?: Record<string, unknown> | 'hold';
  // GET /v1/wallet/prices names a price of every display currency, so a Lightning amount can be entered in fiat.
  prices?: boolean;
  // Scan to pay (wallet-api's /v1/wallet/lnurl/lookups): what POST answers (a lookup, a refusal with `statusCode`, or
  // 'hold': no answer, the page stays at the lookup's progress), what GET …/:id answers (the created lookup unless
  // named) and what POST …/:id/renew answers (the created lookup unless named). Absent, the routes are not mocked.
  lnurl?: {
    create: Record<string, unknown> | 'hold';
    read?: Record<string, unknown>;
    renew?: Record<string, unknown>;
  };
  // The origin the page is opened on (default the dev server, `localhost`). A passkey challenge names the page host as
  // its RP ID, as wallet-api does for its relying party (helpers/passkey-waystone.ts opens the DEV host this way).
  origin?: string;
  // Parameters added to the address the wallet is opened with (`&name=value`), which the app keeps for this visit, as
  // those of a partner's link (wallet-sell-flow.spec.ts opens /sell/info with them later).
  search?: string;
  // The account's settings of GET and POST /v1/wallet/settings with Expert mode and the network mode (switch
  // walletExpertMode, DFXswiss/wallet-api#232): a POST changes only the fields it names and answers the settings after
  // it. Without it the route is not answered, as before (passkey-expert-mode.spec.ts names it).
  settings?: Record<string, unknown>;
  // Bitcoin Testnet (Mutinynet) of the Testnet (switch walletExpertMode, DFXswiss/wallet-api#232): POST
  // bitcoin/BitcoinMutinynet/account answers the receive scan of the addresses the device sends, with this balance on
  // the first one. Without it the route answers 404 EsploraNotConfigured, as a wallet-api without Mutinynet does.
  mutinynet?: { balanceSats: number };
}

/** The passkey challenge of wallet-api for the page's origin: its host is the RP ID (localhost by default). */
function deskChallenge(options: DeskRouteOptions): typeof DESK_CHALLENGE {
  return options.origin ? { ...DESK_CHALLENGE, rpId: new URL(options.origin).hostname } : DESK_CHALLENGE;
}

// Placeholder values in the display currency (CHF by default), not real prices: the amount step shows
// SEND_FIAT_VALUE, review and confirmation the values of the prepare answer. Each fee value is SEND_FEE sats at the
// price its amount value names for SEND_AMOUNT sats, rounded to 2 decimals (282 × 108.77 ÷ 50 000 = 0.6135 → 0.61),
// because the review keeps a currency's values only while they fit the verified sats (withPrepareFiat).
export const SEND_FIAT_VALUE = '108.77';
export const SEND_PREPARE_FIAT = {
  chf: { amount: '108.77', fee: '0.61' },
  eur: { amount: '116.68', fee: '0.66' },
  usd: { amount: '135.35', fee: '0.76' },
  sourceTime: '2026-12-11T12:00:00.000Z',
  stale: false,
  // The desk pays on BitcoinRegtest: wallet-api marks its values as test values.
  testValue: true,
};

// The wallet account of a session with a slot key (DeskRouteOptions.slotKey).
export const DESK_ACCOUNT_ID = '0b5c6f3e-2b1d-4c58-9d4c-0f4f8f5f7a11';

// wallet-api's answer while its fiatBalances switch is off.
export const FIAT_BALANCES_OFF = {
  statusCode: 403,
  code: 'WalletFeatureDisabled',
  message: 'WalletFeatureDisabled',
};

// The answer of GET /v1/wallet/config: the case's config with the desk's features (deskConfig), with wallet-api's
// switch fiatBalances on where the case answers the fiat balances.
function walletConfig(options: DeskRouteOptions): WalletConfigFixture {
  const config = deskConfig(options.config);
  if (!options.fiatBalances) return config;
  return { ...config, features: { ...config.features, fiatBalances: true } };
}

// Every wallet-api route the desk calls, matched by path suffix so the spec does not pin the
// passkey route prefix of the SDK. The answers follow the wallet-api HTTP contract.
export async function installDeskRoutes(page: Page, options: DeskRouteOptions = {}): Promise<void> {
  let preparedTxid = '';
  // The EVM address PUT /v1/wallet/addresses stored, as GET lists it from then on.
  let storedEvm: { chain: unknown; address: unknown } | undefined;
  // The wallet's first receive address, as the device sent it with the account request.
  let firstReceive = '';
  // The prepared cancellation, and the same once its submit was answered.
  let cancelPrepared: { txid: string; replaces: string; refund: number } | undefined;
  let cancelled: { txid: string; replaces: string; refund: number } | undefined;
  // The prepared speed-up, and the same once its submit was answered.
  type SpeedUpFixture = {
    direction: 'outgoing' | 'incoming';
    txid: string;
    target: string;
    fee: number;
    amount: number;
  };
  let speedUpPrepared: SpeedUpFixture | undefined;
  let spedUp: SpeedUpFixture | undefined;
  const session =
    options.slotKey || options.sparkAccount ? { ...DESK_SESSION, accountId: DESK_ACCOUNT_ID } : DESK_SESSION;
  const settings = options.settings && { ...options.settings };
  // The account answer with the incoming payment of `incomingSpeedUp` and, after a submitted speed-up, what wallet-api
  // reports then: the faster version of the payment, or the child of the incoming payment.
  function withSpeedUp(account: DeskAccountOptions | undefined): DeskAccountOptions | undefined {
    if (!options.incomingSpeedUp && !spedUp) return account;
    const done = spedUp;
    const parentTxid = firstReceive ? incomingParent(firstReceive).getId() : '';
    const history = [
      ...(options.incomingSpeedUp && parentTxid
        ? [
            {
              txid: parentTxid,
              confirmed: false,
              netAmount: SPEED_UP_INCOMING_SATS,
              direction: 'incoming',
              speedUp:
                done?.direction === 'incoming'
                  ? { possible: false, reason: 'OutputAlreadySpent' }
                  : options.incomingSpeedUp,
            } satisfies DeskHistoryRow,
          ]
        : []),
      ...(account?.history ?? [DESK_RECEIVED]),
    ];
    const outgoing = (account?.outgoing ?? []).map((row) =>
      done?.direction === 'outgoing' && row.txid === done.target ? { ...row, currentTxid: done.txid } : row,
    );
    if (done) {
      outgoing.push({
        ...deskOutgoing(done.txid, 'broadcast'),
        createdAt: '2026-11-28T10:05:00.000Z',
        broadcastAt: '2026-11-28T10:05:01.000Z',
        fee: done.fee,
        cancellable: false,
        cancellation: null,
        currentTxid: done.txid,
        // As wallet-api's `outgoingView` answers them: a faster version is a replacement (neither cancellable nor sped
        // up itself); a broadcast child is a payment of the account like any other, cancellable and sped up.
        ...(done.direction === 'outgoing'
          ? {
              replacesTxid: done.target,
              replacementKind: 'speedUp',
              parentTxid: null,
              speedUp: { possible: false, reason: 'SpeedUpNotPossible' },
            }
          : {
              replacesTxid: null,
              replacementKind: null,
              parentTxid: done.target,
              destination: firstReceive,
              amount: done.amount,
              cancellable: true,
              speedUp: { possible: true },
            }),
      });
    }
    return { ...account, history, outgoing };
  }
  await page.route('**/v1/wallet/**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    const method = request.method();
    if (method === 'POST' && path.endsWith('/wallet/destination') && options.destination) {
      if (options.destination === 'hold') return;
      const status = Number(options.destination.statusCode ?? 200);
      return fulfillJson(route, options.destination, status);
    }
    const lnurl = options.lnurl;
    if (lnurl && /\/wallet\/lnurl\/lookups(?:\/[^/]+(?:\/renew)?)?$/.test(path)) {
      if (lnurl.create === 'hold') return;
      const created = lnurl.create;
      if (method === 'POST' && path.endsWith('/renew')) return fulfillJson(route, lnurl.renew ?? created);
      if (method === 'POST') return fulfillJson(route, created, Number(created.statusCode ?? 201));
      return fulfillJson(route, lnurl.read ?? created);
    }
    if (method === 'GET' && path.endsWith('/wallet/prices') && options.prices) {
      return fulfillJson(route, {
        bitcoin: { chf: 72514.31, eur: 77810.2, usd: 90233.5 },
        sourceTime: '2026-12-01T10:00:00.000Z',
        syncedAt: '2026-12-01T10:00:05.000Z',
        ageSeconds: 12,
        stale: false,
      });
    }
    if (method === 'POST' && path.endsWith('/spark/identity-challenge') && options.sparkAccount) {
      // wallet-api's challenge for the account of the session: the text the device builds itself and compares.
      const asked = JSON.parse(request.postData() ?? '{}') as { identityPublicKey?: string; purpose?: string };
      const challenge = '5a'.repeat(32);
      return fulfillJson(route, {
        purpose: asked.purpose,
        identityPublicKey: asked.identityPublicKey,
        challenge,
        message: [
          'DFX wallet: prove Spark identity',
          `purpose: ${asked.purpose}`,
          `account: ${DESK_ACCOUNT_ID}`,
          `identity: ${asked.identityPublicKey}`,
          `challenge: ${challenge}`,
        ].join('\n'),
        expiresAt: '2099-01-01T00:00:00.000Z',
      });
    }
    if (method === 'GET' && path.endsWith('/wallet/config')) return fulfillJson(route, walletConfig(options));
    if (settings && path.endsWith('/wallet/settings')) {
      if (method === 'POST') Object.assign(settings, parseBody(request.postData()));
      return fulfillJson(route, settings);
    }
    const portfolio = portfolioRoute(url, method, options.portfolio ?? (options.account?.empty ? 'empty' : 'synced'));
    if (portfolio) return fulfillJson(route, portfolio.body, portfolio.status);
    if (method === 'POST' && path.endsWith('/register/begin')) return fulfillJson(route, deskChallenge(options));
    if (method === 'POST' && path.endsWith('/register/finish')) return fulfillJson(route, session);
    if (method === 'POST' && path.endsWith('/authenticate/begin')) return fulfillJson(route, deskChallenge(options));
    if (method === 'POST' && path.endsWith('/authenticate/finish')) return fulfillJson(route, session);
    if (method === 'POST' && path.endsWith('/revoke/begin')) return fulfillJson(route, deskChallenge(options));
    if (method === 'POST' && path.endsWith('/revoke/finish')) return fulfillJson(route, {});
    if (method === 'GET' && path.endsWith('/credentials')) {
      // wallet-api's answer for an account with one active passkey: it marks that one as the last active passkey.
      return fulfillJson(route, [
        {
          id: DESK_SESSION.credentialId,
          backupEligible: true,
          backedUp: true,
          revokedAt: null,
          createdAt: '2026-12-01T00:00:00.000Z',
          lastActive: true,
        },
      ]);
    }
    if (path.endsWith('/addresses')) {
      if (method !== 'GET') {
        // wallet-api stores the EVM address and answers the stored record; the desk shows it only once GET lists it. The
        // other families are answered without being stored: no page depends on their list.
        const { chain, address } = parseBody(request.postData());
        if (method !== 'PUT' || chain !== 'ethereum') return fulfillJson(route, {});
        storedEvm = { chain, address };
        return fulfillJson(route, storedEvm);
      }
      // An address of another seed on the account: the SDK refuses the login as a seed mismatch.
      const foreign = options.foreignAddress ? [{ chain: 'bitcoin', address: SEND_DESTINATION }] : [];
      return fulfillJson(route, storedEvm ? [...foreign, storedEvm] : foreign);
    }
    if (method === 'POST' && path.endsWith('/diagnostics')) return fulfillJson(route, {});
    if (method === 'POST' && path.endsWith('/bitcoin/BitcoinMutinynet/account')) {
      if (!options.mutinynet) {
        return fulfillJson(route, { statusCode: 404, code: 'EsploraNotConfigured', message: 'Not configured' }, 404);
      }
      const answer = deskAccountAnswer(request.postData(), { empty: true });
      const sats = options.mutinynet.balanceSats;
      return fulfillJson(route, {
        ...answer,
        blockchain: 'BitcoinMutinynet',
        balance: { confirmed: sats, unconfirmed: 0, total: sats },
      });
    }
    // The desk's own Bitcoin account: BitcoinRegtest on the gate's local host, Bitcoin on the DEV host (DFXswiss/packages#393:
    // a hosted build is Bitcoin mainnet), answered alike and named by the chain it was asked for.
    const deskChain = /\/bitcoin\/(BitcoinRegtest|Bitcoin)\/account$/.exec(path)?.[1];
    if (method === 'POST' && deskChain) {
      firstReceive = postedReceiveAddresses(request.postData())?.[0] ?? firstReceive;
      // A cancellation with a signed payment replaces the payment of cancelledPayment: the outgoing payments, and their
      // rows in the history, carry its txid.
      const signed = options.cancel === 'proven' || options.cancel === 'unproven';
      const provenTxid = signed && firstReceive ? cancelledPayment(firstReceive).getId() : '';
      const outgoingTxids = new Set(options.account?.outgoing?.map((row) => row.txid));
      const listed =
        provenTxid && options.account
          ? {
              ...options.account,
              outgoing: options.account.outgoing?.map((row) => ({ ...row, txid: provenTxid })),
              history: options.account.history?.map((row) =>
                outgoingTxids.has(row.txid) ? { ...row, txid: provenTxid } : row,
              ),
            }
          : options.account;
      // After a cancellation was submitted, wallet-api reports it pending on its payment, which it no longer offers.
      const done = cancelled;
      const account =
        done && listed?.outgoing
          ? {
              ...listed,
              outgoing: listed.outgoing.map((row) =>
                row.txid === done.replaces
                  ? {
                      ...row,
                      cancellable: false,
                      cancellation: {
                        txid: done.txid,
                        state: 'pending',
                        fee: CANCEL_FEE,
                        refund: done.refund,
                        reason: null,
                      },
                    }
                  : row,
              ),
            }
          : listed;
      return fulfillJson(route, {
        ...deskAccountAnswer(request.postData(), withSpeedUp(account)),
        blockchain: deskChain,
      });
    }
    const speedUp = /\/bitcoin\/BitcoinRegtest\/(outgoing|incoming)\/([0-9a-f]{64})\/speed-up$/.exec(path);
    if (method === 'POST' && speedUp && options.speedUp) {
      if (options.speedUp === 'hold') return;
      if (options.speedUp !== 'ok') return fulfillJson(route, options.speedUp, Number(options.speedUp.statusCode));
      const rate = Number(parseBody(request.postData()).feeRateSatPerVb);
      const prepared =
        speedUp[1] === 'outgoing'
          ? preparedSpeedUp(speedUp[2], firstReceive, rate)
          : preparedChildPaysForParent(firstReceive, rate);
      preparedTxid = String(prepared.txid);
      speedUpPrepared = {
        direction: speedUp[1] as 'outgoing' | 'incoming',
        txid: preparedTxid,
        target: speedUp[2],
        fee: Number(prepared.fee),
        amount: Number(prepared.amount),
      };
      return fulfillJson(route, prepared, 201);
    }
    if (
      method === 'POST' &&
      path.endsWith('/bitcoin/BitcoinRegtest/submit') &&
      speedUpPrepared &&
      options.submit === 'ok'
    ) {
      spedUp = speedUpPrepared;
    }
    const cancel = /\/bitcoin\/BitcoinRegtest\/outgoing\/([0-9a-f]{64})\/cancel$/.exec(path);
    if (method === 'POST' && cancel && options.cancel) {
      if (options.cancel === 'hold') return;
      if (typeof options.cancel === 'object') {
        return fulfillJson(route, options.cancel, Number(options.cancel.statusCode));
      }
      const original =
        options.cancel === 'ok' ? undefined : cancelledPayment(firstReceive, options.cancel === 'unproven').toHex();
      const prepared = preparedCancel(cancel[1], firstReceive, original);
      preparedTxid = String(prepared.txid);
      cancelPrepared = { txid: preparedTxid, replaces: cancel[1], refund: Number(prepared.refund) };
      return fulfillJson(route, prepared, 201);
    }
    if (
      method === 'POST' &&
      path.endsWith('/bitcoin/BitcoinRegtest/submit') &&
      cancelPrepared &&
      options.submit === 'ok'
    ) {
      cancelled = cancelPrepared;
    }
    // The passkey confirmation of a prepared payment or cancellation (wallet-api feature transactionPasskeyConfirmation):
    // the challenge wallet-api binds to it, for the session's passkey, which the desk authenticator answers.
    const confirmBegin = /\/bitcoin\/BitcoinRegtest\/prepare\/([^/]+)\/confirm\/begin$/.exec(path);
    if (method === 'POST' && confirmBegin) {
      if (options.confirmBegin) {
        return fulfillJson(route, options.confirmBegin, Number(options.confirmBegin.statusCode));
      }
      return fulfillJson(route, deskConfirmationChallenge(decodeURIComponent(confirmBegin[1]), preparedTxid, session));
    }
    if (method === 'GET' && path.endsWith('/bitcoin/BitcoinRegtest/fees')) {
      if (options.feesFail) {
        return fulfillJson(route, { statusCode: 502, code: 'OutboundRequestFailed', message: 'No fee estimate' }, 502);
      }
      return fulfillJson(route, options.feeRateBounds ? { ...DESK_FEES, custom: options.feeRateBounds } : DESK_FEES);
    }
    if (method === 'POST' && path.endsWith('/bitcoin/BitcoinRegtest/balance-history')) {
      return fulfillJson(route, deskBalanceHistory(request.postData(), options.account?.empty));
    }
    if (method === 'POST' && path.endsWith('/bitcoin/BitcoinRegtest/prepare') && options.prepareError) {
      return fulfillJson(route, options.prepareError, Number(options.prepareError.statusCode));
    }
    if (method === 'POST' && path.endsWith('/bitcoin/BitcoinRegtest/prepare') && options.prepare) {
      const prepared: Record<string, unknown> = {
        ...preparedPayment(request.postData()),
      };
      preparedTxid = String(prepared.txid);
      const fiat = { ...SEND_PREPARE_FIAT, stale: options.fiatStale === true };
      return fulfillJson(route, options.fiat ? { ...prepared, fiat } : prepared);
    }
    if (method === 'POST' && path.endsWith('/bitcoin/BitcoinRegtest/submit') && options.submit) {
      if (options.submit === 'hold') return;
      if (options.submit === 'refused') {
        return fulfillJson(route, { statusCode: 400, code: 'TransactionRejected', message: 'Rejected' }, 400);
      }
      if (options.submit === 'other-txid') return fulfillJson(route, { txid: '0'.repeat(64) });
      if (options.submit === 'retryable') {
        const body = { statusCode: 409, code: 'PaymentUnresolved', message: 'PaymentUnresolved' };
        return fulfillJson(
          route,
          { ...body, userMessage: 'Another payment is still being sent.', retryable: true },
          409,
        );
      }
      if (options.submit === 'broadcast-rejected') {
        // wallet-api's answer when the node refuses the signed transaction (bitcoin-send.service.ts, 422).
        const body = { statusCode: 422, code: 'BroadcastRejected', message: 'BroadcastRejected' };
        const userMessage =
          'The Bitcoin network refused this payment. Nothing left your wallet. Please start a new payment.';
        return fulfillJson(route, { ...body, userMessage, retryable: false }, 422);
      }
      if (options.submit === 'confirmation-invalid') {
        const body = {
          statusCode: 400,
          code: 'TransactionConfirmationInvalid',
          message: 'TransactionConfirmationInvalid',
        };
        const userMessage = 'The confirmation of this payment is not valid. Nothing was sent.';
        return fulfillJson(route, { ...body, userMessage, retryable: false }, 400);
      }
      // A signed submit without a confirmation while wallet-api has the feature on (the tab read it as off).
      if (options.submit === 'confirmation-required') {
        const body = {
          statusCode: 403,
          code: 'TransactionConfirmationRequired',
          message: 'TransactionConfirmationRequired',
        };
        const userMessage = 'Please confirm this payment. Nothing was sent.';
        return fulfillJson(route, { ...body, userMessage, retryable: false }, 403);
      }
      if (options.submit === 'expired') {
        const body = { statusCode: 410, code: 'PrepareExpired', message: 'PrepareExpired' };
        return fulfillJson(route, { ...body, userMessage: 'Please prepare it again.', retryable: false }, 410);
      }
      return fulfillJson(route, {
        txid: preparedTxid,
        ...(options.submit === 'already' ? { alreadySubmitted: true } : {}),
      });
    }
    if (method === 'GET' && path.endsWith('/wallet/fiat')) {
      if (options.fiatBalances === 'hold') return;
      if (options.fiatBalances === 'fail') {
        return fulfillJson(route, { statusCode: 500, code: 'InternalError', message: 'Internal error' }, 500);
      }
      return options.fiatBalances
        ? fulfillJson(route, options.fiatBalances)
        : fulfillJson(route, FIAT_BALANCES_OFF, 403);
    }
    if (method === 'GET' && path.endsWith('/prices/btc/value')) {
      if (!options.fiat) {
        const off = { statusCode: 403, code: 'WalletFeatureDisabled', message: 'WalletFeatureDisabled' };
        return fulfillJson(route, off, 403);
      }
      return fulfillJson(route, {
        sats: url.searchParams.get('sats'),
        currency: url.searchParams.get('currency'),
        value: options.bitcoinPrice ?? SEND_FIAT_VALUE,
        sourceTime: SEND_PREPARE_FIAT.sourceTime,
        stale: options.fiatStale === true,
        // As wallet-api: a test network named in `blockchain` is a test value.
        testValue: (url.searchParams.get('blockchain') ?? 'Bitcoin') !== 'Bitcoin',
      });
    }
    if (method === 'GET' && /price/i.test(path)) return fulfillJson(route, deskPriceHistory());
    // The merged history of wallet-api#96 is off here, as in wallet-api's loc environment: the desk keeps its Bitcoin
    // history. passkey-wallet-states.spec.ts answers these routes with a handler of its own for its business shots.
    if (path.includes('/wallet/history') || path.includes('/wallet/dfx-link')) {
      return fulfillJson(route, WALLET_FEATURE_DISABLED, 403);
    }
    return fulfillJson(route, { statusCode: 404, code: 'NotFound', message: 'Not mocked' }, 404);
  });
}

/**
 * A group of the passkey wallet settings that opens in place while the switch walletSettingsGroups is on, or in the
 * glass design (Display only there).
 */
export type SettingsGroup = 'Display' | 'Security' | 'Export' | 'Help';

/**
 * Waits until every row that unfolds has its full height (`passkey-reveal` of src/wallet-glass.css) and every sheet has
 * slid up. Before that, a click or a scroll in it ends at a place that depends on the speed of the machine.
 */
export async function waitForFolds(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const moving = Array.from(document.querySelectorAll('[role="dialog"], .passkey-reveal'));
    await Promise.allSettled(moving.flatMap((node) => node.getAnimations().map((animation) => animation.finished)));
  });
}

/**
 * Opens a group of the open Settings sheet, as a visitor does before using one of its entries. A group that is open
 * already, or that is an open group because the switch walletSettingsGroups is off, stays as it is.
 */
export async function openSettingsGroup(page: Page, group: SettingsGroup): Promise<void> {
  const sheet = page.getByRole('dialog', { name: 'Settings' });
  await expect(sheet).toBeVisible();
  await waitForFolds(page);
  const toggle = sheet.getByRole('button', { name: group, exact: true });
  if ((await toggle.count()) === 0) return;
  if ((await toggle.getAttribute('aria-expanded')) !== 'true') await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await waitForFolds(page);
}

// How long the page follows a history that unfolds (FOLLOW_MS of passkey-history-fold.tsx).
const HISTORY_FOLLOW_MS = 500;

/** Scrolls the home page to its end, where the open history stands above the dock. */
export async function scrollToHistoryEnd(page: Page): Promise<void> {
  await page.locator('.dfx-wallet-scroll').evaluate((box) => {
    box.scrollTop = box.scrollHeight;
  });
}

/**
 * Waits until the page no longer follows the open history, then scrolls to its end. The page follows in leaps, so where
 * it stops, a few pixels before the end, depends on the frames of the machine.
 */
export async function settleHistory(page: Page): Promise<void> {
  await waitForFolds(page);
  await page.evaluate(async (follow) => {
    const start = performance.now();
    while (performance.now() - start < follow) await new Promise((frame) => requestAnimationFrame(frame));
  }, HISTORY_FOLLOW_MS);
  await scrollToHistoryEnd(page);
}

/**
 * Unfolds the history of the home page, as a visitor does before reading or opening an entry, and leaves the page at its
 * end. The glass design folds it behind one line; without that line (the look with walletGlassDesign off) nothing happens.
 * A case that needs its entries in the picture waits for them first: a row that grows later moves the end.
 */
export async function openHistory(page: Page): Promise<void> {
  const history = page.getByRole('region', { name: 'History' });
  await expect(history).toBeVisible();
  const line = history.getByRole('button', { name: 'History', exact: true });
  if ((await line.count()) === 0) return;
  await waitForFolds(page);
  if ((await line.getAttribute('aria-expanded')) !== 'true') await line.click();
  await expect(line).toHaveAttribute('aria-expanded', 'true');
  await settleHistory(page);
}

export async function openDesk(
  page: Page,
  mode: 'unlocked' | 'locked',
  dismissFirstGet = false,
  options: DeskRouteOptions = {},
  // The fiat currencies the app loads at its start; the login routes' CHF without.
  loginFiat?: unknown[],
): Promise<void> {
  await installDeskAuthenticator(
    page,
    mode !== 'locked',
    dismissFirstGet,
    options.slotKey ? DESK_PRF_SECOND_BYTES : undefined,
  );
  await installLoginRoutes(page, loginFiat);
  await installDeskRoutes(page, options);
  // /wallet opened directly opens the passkey prompt by itself, which the in-page authenticator refuses before the first
  // click: the wallet rests on the choice, whose Log in with existing wallet the cases press themselves. The prompt that
  // opens by itself is the subject of passkey-login.spec.ts ("/wallet opened directly").
  await page.goto(`${options.origin ?? ''}/wallet?feature=Passkey&lang=en${options.search ?? ''}`);
  await waitForPlatform(page);
}

// wallet-api registers without an e-mail. "Create a new wallet" opens the welcome step with the editable wallet
// name; its "Create wallet" button starts the passkey ceremony.
export async function registerThroughGuidance(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(page.getByText('Do you already have a DFX Web Wallet?')).toBeVisible();
  await page.getByRole('button', { name: 'Create a new wallet' }).click();
  await expect(page.getByRole('heading', { name: /^Welcome to (DFX|your DFX Web Wallet)$/ })).toBeVisible();
  await page.getByRole('button', { name: 'Create wallet' }).click();
}

// The first line of the Spark identity proof (SPARK_IDENTITY_PROOF_TITLE of @dfx.swiss/wallet, which Playwright's Node
// cannot import); a device that finds another title refuses the challenge, so a change of the package shows here.
const SPARK_IDENTITY_PROOF_TITLE = 'DFX wallet: prove Spark identity';

// The Spark session of the handbook (window.__dfxHandbookSpark, passkey-spark.tsx): running, with a balance, as the
// package's hook takes it; no device session runs. Spark's receive on the network page is then the Spark
// address of wallet-api's receive answer.
export async function installSparkSession(page: Page): Promise<void> {
  await page.addInitScript(() => {
    (window as unknown as { __dfxHandbookSpark?: unknown }).__dfxHandbookSpark = {
      sessionState: { status: 'running', attempt: 0 },
      on: () => () => undefined,
      state: () =>
        Promise.resolve({
          session: null,
          wallet: { status: 'idle', errorCode: null, balanceSats: 21000, syncedAt: '2026-12-01T10:00:00.000Z' },
        }),
      payments: () => Promise.resolve({ payments: [] }),
      sends: () => Promise.resolve({ sends: [] }),
      receive: (request: { method: string }) =>
        Promise.resolve({
          id: '5d0c7a52-7a0f-4a0e-9c53-2f1d8e3b6a11',
          method: request.method,
          amountSats: null,
          amountFiat: null,
          rate: null,
          description: null,
          status: 'ready',
          paymentRequest: `sparkrt1pgss${'9qxpqysgqumsaedlu'.repeat(3)}xk7sz8`,
          errorCode: null,
          invoiceExpiresAt: null,
          paid: null,
          paidAt: null,
          paymentId: null,
          createdAt: '2026-12-01T10:00:00.000Z',
          updatedAt: '2026-12-01T10:00:01.000Z',
        }),
    };
  });
}

/**
 * wallet-api's challenge of the Spark identity proof (`POST /v1/wallet/spark/identity-challenge`), which the device
 * signs before it stores its Spark address: the message of the session's account, as wallet-api builds it
 * (sparkIdentityProofMessage of @dfx.swiss/wallet), so the address sync of a wallet with Spark ends without a refusal (whose toast would otherwise race the
 * screenshot). The session must name its account (`slotKey`), and the route is installed after installDeskRoutes,
 * whose answers it then precedes.
 */
export async function answerSparkChallenge(page: Page, accountId: string = DESK_ACCOUNT_ID): Promise<void> {
  await page.route('**/v1/wallet/spark/identity-challenge', (route) => {
    const { identityPublicKey, purpose } = JSON.parse(route.request().postData() ?? '{}') as {
      identityPublicKey: string;
      purpose: string;
    };
    const challenge = 'c'.repeat(64);
    const message = [
      SPARK_IDENTITY_PROOF_TITLE,
      `purpose: ${purpose}`,
      `account: ${accountId}`,
      `identity: ${identityPublicKey}`,
      `challenge: ${challenge}`,
    ].join('\n');
    return fulfillJson(route, { challenge, message, purpose, identityPublicKey });
  });
}
