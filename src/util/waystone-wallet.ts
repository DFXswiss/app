import type {
  WalletEnv,
  WaystoneLiveAccount as PackageWaystoneLiveAccount,
  WaystoneLiveAddress as PackageWaystoneLiveAddress,
  WaystoneLiveApi as PackageWaystoneLiveApi,
  WaystoneLiveErrorCode as PackageWaystoneLiveErrorCode,
  WaystoneLivePayment as PackageWaystoneLivePayment,
  WaystoneLiveSendResult,
  WaystoneLiveUtxo as PackageWaystoneLiveUtxo,
} from '@dfx.swiss/wallet';
import { walletEnvForHost } from '../components/home/wallet/passkey-host';
import { FEATURE_ENVIRONMENT } from '../config/feature-flags';

// The one module of the Waystone network of the passkey wallet (owner decision of 2026-12-18): Waystone is a network of
// the main wallet (/wallet), with the wallet's own stable Waystone address, its balance from the chain state wallet-api
// reports, receive, send with a fee review and the wallet's standard confirmation, and its payments. It replaces the
// separate page /wallet/waystone, its experiment and its offline demo, which the app no longer offers.
//
// Where it runs: only on DEV (and a local run), never on STG or PRD (build or page), only while wallet-api's switch
// `waystoneRegtest` reads on, and only while wallet-api's account answer names the shared mode (`mode: 'shared'`,
// DFXswiss/wallet-api#211), which is the official public test network of waystone.info. Any other mode, a missing or
// unknown mode, or an answer that is not there yet shows no network name and offers nothing to send.
//
// Whose keys: the wallet's own, stable across navigation and reload, made and kept by @dfx.swiss/wallet behind its
// protected API; the app never sees a key or a secret. The pinned @dfx.swiss/wallet 1.2.0-beta.1 has no such API: its
// live wallet class makes disposable keys from the CSPRNG for one tab and signs and submits in one call. The app does
// not use it, so on this pin `openWaystoneWallet` answers `package` and the wallet shows no Waystone network: there is
// no fallback to disposable keys. `stableWaystoneWallet` below is the one place the package's stable API is connected
// once its version is pinned.
//
// What the package must provide (the interface `WaystoneWallet` below, DFXswiss/packages#387): the stable address
// registered at wallet-api (`POST /wallet/waystone/regtest/live/address` with `stableAddress: true`; for a newly
// registered wallet wallet-api pays a once-only welcome grant of 10,000 test sats on the chain, DFXswiss/wallet-api#224), the account (`GET …/live/account`), a prepared payment that the package
// checked and that names its fee before anything is signed (`POST …/live/prepare`), and the confirmation of that
// payment: the wallet's standard confirmation (passkey or password), the signature on the device and the submission
// (`POST …/live/submit`).
//
// The wallet files may import the names of this module (CONTRIBUTING.md, "Wallet client rule"). It calls no service
// itself: only the session's own wallet-api calls reach the package.

/** wallet-api's switch of the Waystone network, in `features` of `GET /v1/wallet/config`. */
export const WAYSTONE_FEATURE = 'waystoneRegtest';

/** The five wallet-api calls of the Waystone account, bound to the session of the wallet. */
export type WaystoneApi = PackageWaystoneLiveApi;

const WAYSTONE_CALLS: readonly (keyof WaystoneApi)[] = [
  'waystoneLiveAddress',
  'waystoneLiveFaucet',
  'waystoneLiveAccount',
  'waystoneLivePrepare',
  'waystoneLiveSubmit',
];

export type WaystonePayment = PackageWaystoneLivePayment;
export type WaystoneUtxo = PackageWaystoneLiveUtxo;
export type WaystoneSent = WaystoneLiveSendResult;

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

/** `POST live/address` with `stableAddress: true`: the registered address, and the grant where there is one. */
export type WaystoneAddress = PackageWaystoneLiveAddress & { welcomeGrant?: WaystoneWelcomeGrant | null };

/** wallet-api's account answer, amounts in sats, with the grant where there is one. */
export type WaystoneAccount = PackageWaystoneLiveAccount & { welcomeGrant?: WaystoneWelcomeGrant | null };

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
 * yet confirmed apart. Nothing else counts: no grant, payment or other field is added.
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

/** A payment wallet-api prepared and the package checked: what the review shows before anything is signed. */
export interface WaystonePrepared {
  prepareId: string;
  destination: string;
  amountSats: number;
  feeSats: number;
  /** ISO 8601. */
  expiresAt: string;
}

/** The refusals of the package (contract v2), `confirmation-cancelled` when the user cancels the confirmation. */
export type WaystoneErrorCode = PackageWaystoneLiveErrorCode | 'confirmation-cancelled' | 'failed';

export const WAYSTONE_ERROR_CODES: readonly WaystoneErrorCode[] = [
  'waystone-feature-disabled',
  'waystone-regtest-unavailable',
  'waystone-node-unavailable',
  'waystone-faucet-limited',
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
  'waystone-live-disposed',
  'waystone-request-failed',
  'confirmation-cancelled',
];

/** One call of the Waystone wallet: its answer, or the code of its refusal (with wallet-api's `retryAfter`). */
export type WaystoneResult<T> =
  { kind: 'ok'; value: T } | { kind: 'error'; code: WaystoneErrorCode; retryAfter?: number };

/** The Waystone wallet of one open wallet session. No call throws. */
export interface WaystoneWallet {
  /**
   * Registers the wallet's stable address at wallet-api (`POST live/address` with `stableAddress: true`); called on
   * every open of the unlocked wallet, wallet-api answers the same address and, for a new wallet, its grant.
   */
  address(): Promise<WaystoneResult<WaystoneAddress>>;
  account(): Promise<WaystoneResult<WaystoneAccount>>;
  prepare(request: { destination: string; amountSats: number }): Promise<WaystoneResult<WaystonePrepared>>;
  /** The wallet's standard confirmation, the signature on the device and the submission of a prepared payment. */
  confirm(prepared: WaystonePrepared): Promise<WaystoneResult<WaystoneSent>>;
  /** Ends this session's use; the stable keys stay with the package. */
  dispose(): void;
}

/** Why the wallet offers no Waystone network. */
export type WaystoneUnavailable = 'environment' | 'switch-off' | 'client' | 'package';

export type WaystoneOpen =
  { kind: 'open'; wallet: WaystoneWallet } | { kind: 'unavailable'; reason: WaystoneUnavailable };

/** The wallet environment of this page, as the passkey wallet derives it from the host. */
function pageEnv(): WalletEnv {
  return walletEnvForHost(window.location.hostname);
}

/** Whether this build and page may offer the Waystone network at all: never on STG or PRD, build or page. */
export function waystoneEnvironmentAllowed(): boolean {
  const build: string = FEATURE_ENVIRONMENT;
  const env = pageEnv();
  return build !== 'prd' && build !== 'stg' && env !== 'prd' && env !== 'stg';
}

/** Whether the switch reads exactly `true` in wallet-api's config the wallet loaded. */
export function waystoneSwitchOn(config: unknown): boolean {
  const features =
    typeof config === 'object' && config !== null ? (config as { features?: unknown }).features : undefined;
  return (
    typeof features === 'object' &&
    features !== null &&
    (features as Record<string, unknown>)[WAYSTONE_FEATURE] === true
  );
}

/** The five calls of a `useWalletApi` answer (or a `WalletApi`), or undefined when the client lacks one. */
function waystoneCalls(api: unknown): WaystoneApi | undefined {
  if (typeof api !== 'object' || api === null) return undefined;
  const record = api as Record<string, unknown>;
  if (WAYSTONE_CALLS.some((name) => typeof record[name] !== 'function')) return undefined;
  // Only these five calls reach the package, each called on its own object.
  const call =
    (name: keyof WaystoneApi) =>
    (...args: unknown[]) =>
      (record[name] as (...given: unknown[]) => Promise<unknown>).apply(api, args);
  return Object.fromEntries(WAYSTONE_CALLS.map((name) => [name, call(name)])) as unknown as WaystoneApi;
}

/**
 * The package's Waystone wallet over the wallet's stable keys, or undefined where the pinned package has none. The
 * pinned @dfx.swiss/wallet 1.2.0-beta.1 offers only disposable keys, which the wallet must not use, so this answers
 * undefined until the package's stable API is pinned and connected here.
 */
export function stableWaystoneWallet(
  _calls: WaystoneApi,
  _env: WalletEnv,
  _config: unknown,
): WaystoneWallet | undefined {
  return undefined;
}

/**
 * Opens the Waystone wallet of the open session with wallet-api's config the wallet loaded. It answers why not where the
 * environment, the switch, the client or the package does not allow it; it never falls back to disposable keys.
 */
export function openWaystoneWallet(api: unknown, config: unknown): WaystoneOpen {
  if (!waystoneEnvironmentAllowed()) return { kind: 'unavailable', reason: 'environment' };
  if (!waystoneSwitchOn(config)) return { kind: 'unavailable', reason: 'switch-off' };
  const calls = waystoneCalls(api);
  if (!calls) return { kind: 'unavailable', reason: 'client' };
  const wallet = stableWaystoneWallet(calls, pageEnv(), config);
  return wallet ? { kind: 'open', wallet } : { kind: 'unavailable', reason: 'package' };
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

/** The explorer of the official public test network of waystone.info, the only one the wallet links. */
export const WAYSTONE_EXPLORER_URL = 'https://waystone.info/';

// A txid or block hash as an explorer path takes it: 64 hexadecimal characters, nothing else.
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
