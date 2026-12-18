import type {
  KeyRing,
  WalletEnv,
  WaystoneLiveAccount as PackageWaystoneLiveAccount,
  WaystoneLiveErrorCode as PackageWaystoneLiveErrorCode,
  WaystoneLivePayment as PackageWaystoneLivePayment,
  WaystoneLiveUtxo as PackageWaystoneLiveUtxo,
} from '@dfx.swiss/wallet';
import * as walletPackage from '@dfx.swiss/wallet';
import { walletEnvForHost } from '../components/home/wallet/passkey-host';
import { isWalletFeatureEnabled } from '../components/home/wallet/passkey-wallet-feature-switch';
import { FEATURE_ENVIRONMENT } from '../config/feature-flags';

// The one module of the Waystone network of the passkey wallet (owner decision of 2026-12-18): Waystone is a network of
// the main wallet (/wallet), with the wallet's own stable Waystone address, its balance from the coins wallet-api reports
// from the chain, Receive, Send with the fee review and the wallet's standard payment confirmation, and its payments. It
// replaces the separate page /wallet/waystone, its experiment and its offline demo, which the app no longer offers.
//
// Where it runs: only on DEV (build and page), never on LOC, STG or PRD, only while wallet-api's switch `waystoneRegtest`
// reads exactly true, only while the wallet is unlocked (its key ring), and only while wallet-api's account answer names
// the shared mode (`mode: 'shared'`), the official public test network of waystone.info. The section decides the mode.
//
// Whose keys: the wallet's own, from its unlocked key ring, through `WaystoneSharedWallet` of @dfx.swiss/wallet
// (DFXswiss/packages#387): the package derives the stable Waystone key from the ring's seed inside a synchronous call and
// wipes it; the app never sees a key or a secret. The pinned @dfx.swiss/wallet 1.2.0-beta.1 has no such class: then
// `openWaystoneWallet` answers `package` and the wallet shows no Waystone network. There is no fallback to disposable
// keys: the package's live wallet class with disposable keys is not used anywhere in the app.
//
// The payment confirmation (DFXswiss/wallet-api#224 with the owner's correction of 2026-12-18): the package prepares and
// checks a payment, then calls `confirmPayment` with what it computed on the device (prepareId, txid, destination, amount,
// fee, change). The caller's `confirm` shows that as the fee review, and after the user's confirmation runs the wallet's
// existing transaction gate for `BitcoinRegtest` (wallet-client.ts `waystoneConfirmation`: the passkey ceremony, for an
// e-mail account its password) and answers its confirmation object, which the package hands to wallet-api's submit;
// `undefined` only while wallet-api's feature transactionPasskeyConfirmation is off. A cancelled review or a failed gate
// rejects, and the package signs nothing.
//
// The wallet files may import the names of this module (CONTRIBUTING.md, "Wallet client rule"). It calls no service
// itself: only the session's own wallet-api calls reach the package.

/** wallet-api's switch of the Waystone network, in `features` of `GET /v1/wallet/config`. */
export const WAYSTONE_FEATURE = 'waystoneRegtest';

export type WaystonePayment = PackageWaystoneLivePayment;
export type WaystoneUtxo = PackageWaystoneLiveUtxo;

/**
 * The once-only welcome grant of a newly registered wallet (DFXswiss/wallet-api#224, switch `waystoneWelcomeGrant`): a
 * real payment of the operator's reserve to the stable address, signed by wallet-api's sync service. The wallet only
 * shows its state; its coins count only once they are coins of the account (`utxos`).
 */
export interface WaystoneWelcomeGrant {
  status: 'pending' | 'queued' | 'confirmed' | 'failed';
  amountSats: number;
  address: string;
  txid: string | null;
  height: number | null;
  confirmations: number | null;
  reason: string | null;
}

/** `address()`: the registered stable address, and the grant where there is one. */
export interface WaystoneAddress {
  address: string;
  scriptPubKey: string;
  keyType: string;
  welcomeGrant?: WaystoneWelcomeGrant | null;
}

/** wallet-api's account answer, amounts in sats, with the grant where there is one. */
export type WaystoneAccount = PackageWaystoneLiveAccount & { welcomeGrant?: WaystoneWelcomeGrant | null };

/** What the user confirms: computed by the package from the transaction it checked, not wallet-api's word. */
export interface WaystoneConfirmable {
  version: string;
  prepareId: string;
  /** Lower-case hex txid of the transaction the device is about to sign. */
  txid: string;
  from: string;
  destination: string;
  amountSats: number;
  feeSats: number;
  changeSats: number;
}

/**
 * The fee review and the wallet's confirmation of one payment: resolves with the confirmation for wallet-api's submit
 * (the gate's `WalletSubmitConfirmation` of @dfx.swiss/core, handed to the package unchanged; `undefined` only while the
 * confirmation feature is off), rejects when the user cancels or the gate fails. This module passes it on without
 * reading it, so it names no type of @dfx.swiss/core.
 */
export type WaystoneConfirm = (payment: WaystoneConfirmable) => Promise<unknown>;

/** `send()`: the queued payment and the txid the user confirmed. */
export interface WaystoneSent {
  paymentId: string;
  txid: string;
  status: string;
  confirmedTxid: string;
}

/** The codes of `WaystoneSharedWallet` (DFXswiss/packages#387), and `failed` for any other error. */
export type WaystoneErrorCode =
  | Exclude<PackageWaystoneLiveErrorCode, 'waystone-faucet-limited' | 'waystone-live-disposed'>
  | 'waystone-shared-unavailable'
  | 'waystone-shared-key-type'
  | 'waystone-shared-locked'
  | 'waystone-shared-confirmation-refused'
  | 'waystone-shared-confirmation-rejected'
  | 'waystone-shared-txid-mismatch'
  // The app's own code for wallet-api's 409 WaystoneStableAddressLocked, which the package does not map (errorCode).
  | 'waystone-stable-address-locked'
  | 'failed';

export const WAYSTONE_ERROR_CODES: readonly WaystoneErrorCode[] = [
  'waystone-feature-disabled',
  'waystone-regtest-unavailable',
  'waystone-node-unavailable',
  'waystone-live-address-mismatch',
  'waystone-live-no-address',
  'waystone-live-destination-invalid',
  'waystone-live-amount-invalid',
  'waystone-live-insufficient-funds',
  'waystone-live-utxo-locked',
  'waystone-live-prepare-expired',
  'waystone-live-prepare-used',
  'waystone-live-submit-refused',
  'waystone-live-prepare-mismatch',
  'waystone-request-failed',
  'waystone-shared-unavailable',
  'waystone-shared-key-type',
  'waystone-shared-locked',
  'waystone-shared-confirmation-refused',
  // wallet-api refused the submit for its confirmation (TransactionConfirmationRequired or ...Invalid); nothing queued.
  'waystone-shared-confirmation-rejected',
  'waystone-shared-txid-mismatch',
];

/** One call of the Waystone wallet: its answer, or the code of its refusal (with wallet-api's `retryAfter`). */
export type WaystoneResult<T> =
  { kind: 'ok'; value: T } | { kind: 'error'; code: WaystoneErrorCode; retryAfter?: number };

/** The Waystone wallet of one unlocked wallet session. No call throws. */
export interface WaystoneWallet {
  /** The wallet's stable address on the shared network, known before any request. */
  readonly ownAddress: string;
  /** Registers the stable address at wallet-api (`stableAddress: true`); on every open of the unlocked wallet. */
  address(): Promise<WaystoneResult<WaystoneAddress>>;
  account(): Promise<WaystoneResult<WaystoneAccount>>;
  /** Prepares, checks, has the user confirm (the `confirm` of `openWaystoneWallet`), signs and submits a payment. */
  send(request: { destination: string; amountSats: number }): Promise<WaystoneResult<WaystoneSent>>;
  /** Ends this session's use; the key ring itself stays with the wallet. */
  dispose(): void;
}

/** Why the wallet offers no Waystone network. */
export type WaystoneUnavailable = 'environment' | 'switch-off' | 'locked' | 'client' | 'package';

export type WaystoneOpen =
  { kind: 'open'; wallet: WaystoneWallet } | { kind: 'unavailable'; reason: WaystoneUnavailable };

// The contract of `WaystoneSharedWallet` (DFXswiss/packages#387) as far as the app uses it. The pinned package does not
// export the class yet, so the app reads it from the package as a whole and finds none until it is pinned.
interface SharedWallet {
  readonly ownAddress: string;
  address(): Promise<WaystoneAddress>;
  account(): Promise<WaystoneAccount>;
  send(request: { destination: string; amountSats: number }): Promise<WaystoneSent>;
  dispose(): void;
}
interface SharedApi {
  waystoneLiveAddress(request: unknown): Promise<unknown>;
  waystoneLiveAccount(): Promise<unknown>;
  waystoneLivePrepare(request: unknown): Promise<unknown>;
  waystoneLiveSubmit(request: unknown): Promise<unknown>;
}
type SharedWalletClass = new (options: {
  api: SharedApi;
  keys: KeyRing;
  env: WalletEnv;
  config: unknown;
  confirmPayment: (payment: WaystoneConfirmable) => Promise<unknown>;
}) => SharedWallet;

/** The class of the pinned package, or undefined where it has none. */
export function sharedWalletClass(pkg: unknown = walletPackage): SharedWalletClass | undefined {
  const found = (pkg as { WaystoneSharedWallet?: unknown } | undefined)?.WaystoneSharedWallet;
  return typeof found === 'function' ? (found as SharedWalletClass) : undefined;
}

/** The wallet environment of this page, as the passkey wallet derives it from the host. */
function pageEnv(): WalletEnv {
  return walletEnvForHost(window.location.hostname);
}

/**
 * Whether this build and page may offer the Waystone network at all: DEV only, on the DEV host itself. The build is
 * the DEV build, or the test build the full-stack harness serves on that host against wallet-api of DEV (so a real
 * test reaches it); never LOC (also a local build whose page counts as DEV because it talks to the DEV API), STG or PRD.
 */
export function waystoneEnvironmentAllowed(): boolean {
  const build: string = FEATURE_ENVIRONMENT;
  // The page's own host, without the mapping of a local page onto the API it talks to (an empty API URL): only the DEV
  // host itself counts as DEV here.
  return (build === 'dev' || build === 'test') && walletEnvForHost(window.location.hostname, '') === 'dev';
}

/** Whether the switch reads exactly `true` in wallet-api's config the wallet loaded, by the wallet's one switch reader. */
export function waystoneSwitchOn(config: unknown): boolean {
  return isWalletFeatureEnabled(config, WAYSTONE_FEATURE);
}

const SHARED_CALLS: readonly (keyof SharedApi)[] = [
  'waystoneLiveAddress',
  'waystoneLiveAccount',
  'waystoneLivePrepare',
  'waystoneLiveSubmit',
];

/** The four calls of a `useWalletApi` answer (or a `WalletApi`), or undefined when the client lacks one. No faucet. */
function sharedCalls(api: unknown): SharedApi | undefined {
  if (typeof api !== 'object' || api === null) return undefined;
  const record = api as Record<string, unknown>;
  if (SHARED_CALLS.some((name) => typeof record[name] !== 'function')) return undefined;
  // Only these four calls reach the package, each called on its own object.
  const call =
    (name: keyof SharedApi) =>
    (...args: unknown[]) =>
      (record[name] as (...given: unknown[]) => Promise<unknown>).apply(api, args);
  return Object.fromEntries(SHARED_CALLS.map((name) => [name, call(name)])) as unknown as SharedApi;
}

// wallet-api's refusal of the registration where the account already has another stable address (409, DFXswiss/wallet-api
// #224). The package (DFXswiss/packages#387) has no code of its own for it: it answers `waystone-request-failed` with
// wallet-api's error as the `cause`, whose code names it.
const STABLE_ADDRESS_LOCKED = 'WaystoneStableAddressLocked';

// The code of a package error when it is one of WAYSTONE_ERROR_CODES, `waystone-stable-address-locked` for wallet-api's
// locked stable address, otherwise `failed`.
function errorCode(error: unknown): WaystoneErrorCode {
  const code = typeof error === 'object' && error !== null ? (error as { code?: unknown }).code : undefined;
  const cause = typeof error === 'object' && error !== null ? (error as { cause?: unknown }).cause : undefined;
  const causeCode = typeof cause === 'object' && cause !== null ? (cause as { code?: unknown }).code : undefined;
  if (causeCode === STABLE_ADDRESS_LOCKED) return 'waystone-stable-address-locked';
  return (WAYSTONE_ERROR_CODES as readonly unknown[]).includes(code) ? (code as WaystoneErrorCode) : 'failed';
}

// wallet-api's `retryAfter` (seconds) of a refusal, which the package keeps as the error's `cause`.
function retryAfterOf(error: unknown): number | undefined {
  const cause = typeof error === 'object' && error !== null ? (error as { cause?: unknown }).cause : undefined;
  const value =
    typeof cause === 'object' && cause !== null ? (cause as { retryAfter?: unknown }).retryAfter : undefined;
  return typeof value === 'number' ? value : undefined;
}

async function result<T>(run: () => Promise<T>): Promise<WaystoneResult<T>> {
  try {
    return { kind: 'ok', value: await run() };
  } catch (error) {
    const retryAfter = retryAfterOf(error);
    const code = errorCode(error);
    return retryAfter === undefined ? { kind: 'error', code } : { kind: 'error', code, retryAfter };
  }
}

const UNAVAILABLE_BY_CODE: Partial<Record<WaystoneErrorCode, WaystoneUnavailable>> = {
  'waystone-shared-unavailable': 'environment',
  'waystone-regtest-unavailable': 'environment',
  'waystone-feature-disabled': 'switch-off',
  'waystone-shared-locked': 'locked',
};

/**
 * Opens the Waystone wallet of the unlocked session: its wallet-api client, wallet-api's config the wallet loaded, the
 * session's key ring and the confirmation of each payment. It answers why not where the environment, the switch, the
 * lock, the client or the package does not allow it; it never falls back to disposable keys.
 */
export function openWaystoneWallet(options: {
  api: unknown;
  config: unknown;
  keys: KeyRing | undefined;
  confirm: WaystoneConfirm;
  pkg?: unknown;
}): WaystoneOpen {
  if (!waystoneEnvironmentAllowed()) return { kind: 'unavailable', reason: 'environment' };
  if (!waystoneSwitchOn(options.config)) return { kind: 'unavailable', reason: 'switch-off' };
  if (!options.keys || options.keys.wiped) return { kind: 'unavailable', reason: 'locked' };
  const calls = sharedCalls(options.api);
  if (!calls) return { kind: 'unavailable', reason: 'client' };
  const Shared = sharedWalletClass(options.pkg);
  if (!Shared) return { kind: 'unavailable', reason: 'package' };
  let shared: SharedWallet;
  try {
    shared = new Shared({
      api: calls,
      keys: options.keys,
      env: pageEnv(),
      config: options.config,
      confirmPayment: (payment) => options.confirm(payment),
    });
  } catch (error) {
    return { kind: 'unavailable', reason: UNAVAILABLE_BY_CODE[errorCode(error)] ?? 'package' };
  }
  return {
    kind: 'open',
    wallet: {
      ownAddress: shared.ownAddress,
      address: () => result(() => shared.address()),
      account: () => result(() => shared.account()),
      send: (request) => result(() => shared.send(request)),
      dispose: () => {
        // Leaving never breaks the page that leaves.
        try {
          shared.dispose();
        } catch {
          // nothing left to drop
        }
      },
    },
  };
}

/**
 * The mode wallet-api's account answer names (`mode`, DFXswiss/wallet-api#211): `shared`, the official public test
 * network of waystone.info, or `isolated`, a local test network of an environment. Any other or a missing value is no
 * mode. The installed types of @dfx.swiss/core do not name the field yet, so it is read from the answer as it is.
 */
export type WaystoneMode = 'isolated' | 'shared';

export function waystoneMode(account: WaystoneAccount | undefined): WaystoneMode | undefined {
  const mode: unknown = (account as { mode?: unknown } | undefined)?.mode;
  return mode === 'isolated' || mode === 'shared' ? mode : undefined;
}

/**
 * One output to the wallet's address that wallet-api's sync service saw in a block of the best chain
 * (DFXswiss/wallet-api#224, account answer `incoming`, shared mode, newest first): `received` a payment of another
 * wallet, `change` the change of an own payment, `welcomeGrant` the grant. It stays in the history after it was spent.
 */
export interface WaystoneIncoming {
  txid: string;
  vout: number;
  amountSats: number;
  height: number;
  confirmations: number;
  kind: 'received' | 'change' | 'welcomeGrant';
}

const INCOMING_KINDS: readonly unknown[] = ['received', 'change', 'welcomeGrant'];

/**
 * The incoming outputs of the account answer, each only in its known shape. The installed types of @dfx.swiss/core do
 * not name the field yet, so it is read from the answer as it is; a wallet-api without it lists none.
 */
export function waystoneIncoming(account: WaystoneAccount | undefined): WaystoneIncoming[] {
  const list: unknown = (account as { incoming?: unknown } | undefined)?.incoming;
  if (!Array.isArray(list)) return [];
  return list.filter((row): row is WaystoneIncoming => {
    if (typeof row !== 'object' || row === null) return false;
    const item = row as Record<string, unknown>;
    return (
      typeof item.txid === 'string' &&
      typeof item.vout === 'number' &&
      typeof item.amountSats === 'number' &&
      typeof item.height === 'number' &&
      typeof item.confirmations === 'number' &&
      INCOMING_KINDS.includes(item.kind)
    );
  });
}

const GRANT_STATUSES: readonly unknown[] = ['pending', 'queued', 'confirmed', 'failed'];

/** The grant of an answer as the wallet shows it, or undefined for `null`, a missing field or an unknown shape. */
export function waystoneWelcomeGrant(answer: { welcomeGrant?: unknown } | undefined): WaystoneWelcomeGrant | undefined {
  const grant = answer?.welcomeGrant;
  if (typeof grant !== 'object' || grant === null) return undefined;
  const { status, amountSats } = grant as { status?: unknown; amountSats?: unknown };
  if (!GRANT_STATUSES.includes(status) || typeof amountSats !== 'number') return undefined;
  return grant as WaystoneWelcomeGrant;
}

/**
 * The balance the wallet shows: the coins of the account as wallet-api reports them from the chain, confirmed and not
 * yet confirmed apart. Nothing else counts: no grant, payment or other field is added (owner's order of 2026-12-18).
 */
export function waystoneBalance(account: WaystoneAccount): { confirmedSats: number; unconfirmedSats: number } {
  let confirmedSats = 0;
  let unconfirmedSats = 0;
  for (const utxo of account.utxos) {
    if (utxo.confirmations > 0) confirmedSats += utxo.amountSats;
    else unconfirmedSats += utxo.amountSats;
  }
  return { confirmedSats, unconfirmedSats };
}

/** The explorer of the official public test network of waystone.info, the only one the wallet links. */
export const WAYSTONE_EXPLORER_URL = 'https://waystone.info/';

// A txid as an explorer path takes it: 64 hexadecimal characters, nothing else.
const HASH = /^[0-9a-f]{64}$/i;

/**
 * The explorer link of a transaction or block: only in the shared mode, only where wallet-api names exactly
 * https://waystone.info/ as its explorer, and only for a hash of 64 hexadecimal characters.
 */
export function waystoneExplorerLink(
  account: WaystoneAccount | undefined,
  kind: 'tx' | 'block',
  hash: string | null | undefined,
): string | undefined {
  if (waystoneMode(account) !== 'shared' || account?.explorerUrl !== WAYSTONE_EXPLORER_URL) return undefined;
  if (!hash || !HASH.test(hash)) return undefined;
  return `${WAYSTONE_EXPLORER_URL}${kind}/${hash}`;
}

/** A P2MR test address as the form checks it before the package decodes it: the prefix bcrt1z and bech32 characters. */
export const WAYSTONE_DESTINATION = /^bcrt1z[02-9ac-hj-np-z]{8,}$/;

/** The smallest amount the package sends (contract v2). */
export const WAYSTONE_MIN_SATS = 1_000;
