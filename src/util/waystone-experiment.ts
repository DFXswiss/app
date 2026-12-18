import {
  runWaystoneOfflineDemo,
  WAYSTONE_DEMO_ASSUMPTIONS,
  WAYSTONE_DEMO_KEY_TYPES,
  WaystoneLiveWallet,
  WaystoneRegtestExperiment,
  type WalletEnv,
  type WaystoneCheck as PackageWaystoneCheck,
  type WaystoneDemoKeyType as PackageWaystoneDemoKeyType,
  type WaystoneDemoOptions,
  type WaystoneDemoReport as PackageWaystoneDemoReport,
  type WaystoneLiveAccount as PackageWaystoneLiveAccount,
  type WaystoneLiveAddress as PackageWaystoneLiveAddress,
  type WaystoneLiveApi as PackageWaystoneLiveApi,
  type WaystoneLiveErrorCode as PackageWaystoneLiveErrorCode,
  type WaystoneLiveFaucet,
  type WaystoneLiveFaucetEntry,
  type WaystoneLivePayment as PackageWaystoneLivePayment,
  type WaystoneLiveSendResult,
  type WaystoneLiveUtxo as PackageWaystoneLiveUtxo,
  type WaystoneRegtestApi,
  type WaystoneRegtestReport as PackageWaystoneRegtestReport,
  type WaystoneUnsupportedPart as PackageWaystoneUnsupportedPart,
} from '@dfx.swiss/wallet';
import { walletEnvForHost } from '../components/home/wallet/passkey-host';
import { isLoadedWalletFeatureEnabled, loadWalletFeatures } from '../components/home/wallet/passkey-wallet-features';
import { FEATURE_ENVIRONMENT } from '../config/feature-flags';

// The one module of the Waystone regtest experiment of the passkey wallet (a P2MR, BIP-360, test on Bitcoin regtest
// with a disposable key; DFXswiss/wallet-api#210, DFXswiss/packages#376).
//
// The experiment lives in @dfx.swiss/wallet (`WaystoneRegtestExperiment`) and talks to wallet-api through two calls
// of @dfx.swiss/core and @dfx.swiss/react (`waystoneRegtestPrepare`, `waystoneRegtestVerify`). The pinned versions
// (@dfx.swiss/wallet 1.2.0-beta.1, @dfx.swiss/core 1.2.0-beta.2, @dfx.swiss/react 1.14.0-beta.3) have all of it, so
// this module imports the class, the demo, the live wallet and their types by name. It keeps the page's rules in one
// place: nothing in production (build or page), only the session's own wallet-api calls reach the package, and every
// refusal of the package becomes a code the screen has a sentence for.
//
// The switch is wallet-api's `waystoneRegtest` (CONTRIBUTING.md, "A feature switch exists only once"); this app has no
// switch of its own for it. A production build and a page of the production wallet never offer it, like the package,
// which refuses production itself.
//
// The same package also exports an experimental offline signing demo (`runWaystoneOfflineDemo`, with
// `WAYSTONE_DEMO_ASSUMPTIONS`): synthetic keys and assumed values where Waystone has no rules yet, synchronous and
// without any request. It is no Waystone, agrees only with itself and claims no interoperability and no consensus.
//
// Dependency boundary: the app reads all of this only from @dfx.swiss/wallet. The P2MR, spend and signing logic lives in
// @dfx.swiss/waystone, which the wallet package depends on and re-exports; the app never imports it and does not list it
// in its package.json (it comes with the wallet version that contains it).
//
// Contract v2 adds the live regtest wallet (`WaystoneLiveWallet`) with five wallet-api calls (`waystoneLive*`).
//
// The wallet files may import the names of this module (CONTRIBUTING.md, "Wallet client rule"). It calls no service
// itself: the experiment gets only the two wallet-api calls of the session the screen hands over, the live wallet only
// its five, the demo none.

/** wallet-api's switch of the experiment, in `features` of `GET /v1/wallet/config`. */
export const WAYSTONE_FEATURE = 'waystoneRegtest';

/** The result of one check of the signature: whether it held, and the reason when it did not. */
export type WaystoneCheck = PackageWaystoneCheck;

/** A part of Waystone the experiment does not run, with the package's reason. */
export type WaystoneUnsupportedPart = PackageWaystoneUnsupportedPart;

/** The report of one run, as `WaystoneRegtestExperiment.run()` answers it. */
export type WaystoneRegtestReport = PackageWaystoneRegtestReport;

/** The two wallet-api calls the experiment uses, bound to the session of the screen. */
export type WaystoneApi = WaystoneRegtestApi;

/** The error codes of the package, each with a sentence of its own on the screen. */
export const WAYSTONE_ERROR_CODES = [
  'waystone-regtest-unavailable',
  'waystone-feature-disabled',
  'waystone-prepare-mismatch',
  'waystone-request-failed',
] as const;

/**
 * What a run can end with besides a report: a code of the package, `unavailable-in-app` (the session's client lacks
 * the calls, or the page is production) or `failed` (any other error).
 */
export type WaystoneErrorCode = (typeof WAYSTONE_ERROR_CODES)[number] | 'unavailable-in-app' | 'failed';

export type WaystoneOutcome =
  { kind: 'report'; report: WaystoneRegtestReport } | { kind: 'error'; code: WaystoneErrorCode };

/** The wallet environment of this page, as the passkey wallet derives it from the host. */
function pageEnv(): WalletEnv {
  return walletEnvForHost(window.location.hostname);
}

function production(env: WalletEnv): boolean {
  return FEATURE_ENVIRONMENT === 'prd' || env === 'prd';
}

/** Whether this app version can offer the experiment: neither build nor page is PRD. */
export function waystoneExperimentAvailable(): boolean {
  return !production(pageEnv());
}

/** The two calls of a `useWalletApi` answer (or a `WalletApi`), or undefined when the client lacks either. */
function waystoneCalls(api: unknown): WaystoneApi | undefined {
  if (typeof api !== 'object' || api === null) return undefined;
  const calls = api as Partial<Record<keyof WaystoneApi, unknown>>;
  const { waystoneRegtestPrepare: prepare, waystoneRegtestVerify: verify } = calls;
  if (typeof prepare !== 'function' || typeof verify !== 'function') return undefined;
  // Only these two calls reach the experiment, each called on its own object.
  return {
    waystoneRegtestPrepare: (request) => prepare.call(api, request),
    waystoneRegtestVerify: (request) => verify.call(api, request),
  };
}

/** Whether the wallet-api client of the screen has both calls of the experiment. */
export function waystoneApiAvailable(api: unknown): boolean {
  return waystoneCalls(api) !== undefined;
}

// The code of a package error when it is one of `known`, otherwise `failed`.
function errorCode<T extends string>(error: unknown, known: readonly T[]): T | 'failed' {
  const code = typeof error === 'object' && error !== null ? (error as { code?: unknown }).code : undefined;
  return (known as readonly unknown[]).includes(code) ? (code as T) : 'failed';
}

/**
 * Runs the experiment once with the session's wallet-api calls. It needs no key of the wallet: the package makes a
 * disposable key for the run, so every session (passkey with PRF, password, e-mail) runs it alike. Never rejects.
 */
export async function runWaystoneExperiment(api: unknown): Promise<WaystoneOutcome> {
  const env = pageEnv();
  const calls = waystoneCalls(api);
  if (!calls || production(env)) return { kind: 'error', code: 'unavailable-in-app' };
  try {
    return { kind: 'report', report: await new WaystoneRegtestExperiment({ api: calls, env }).run() };
  } catch (error) {
    return { kind: 'error', code: errorCode(error, WAYSTONE_ERROR_CODES) };
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// The experimental offline signing demo (assumptions, not Waystone).

/** The key types of the demo, as the package names them. */
export type WaystoneDemoKeyType = PackageWaystoneDemoKeyType;

/** The report of one demo run, as `runWaystoneOfflineDemo` answers it. */
export type WaystoneDemoReport = PackageWaystoneDemoReport;

/** The error codes of the demo in the package. */
export const WAYSTONE_DEMO_ERROR_CODES = [
  'waystone-feature-disabled',
  'waystone-regtest-unavailable',
  'waystone-demo-invalid-key-type',
  'waystone-demo-failed',
] as const;

export type WaystoneDemoErrorCode = (typeof WAYSTONE_DEMO_ERROR_CODES)[number] | 'unavailable-in-app' | 'failed';

export type WaystoneDemoOutcome =
  { kind: 'report'; report: WaystoneDemoReport } | { kind: 'error'; code: WaystoneDemoErrorCode };

/** Whether this app version can offer the offline demo: neither build nor page is PRD. */
export function waystoneDemoAvailable(): boolean {
  return !production(pageEnv());
}

/** The assumptions of the demo as the package states them (English, technical). */
export function waystoneDemoAssumptions(): readonly string[] {
  return WAYSTONE_DEMO_ASSUMPTIONS;
}

/** The key types to choose from: the keys of the package's record `WAYSTONE_DEMO_KEY_TYPES`, in its order. */
export function waystoneDemoKeyTypes(): readonly WaystoneDemoKeyType[] {
  return Object.keys(WAYSTONE_DEMO_KEY_TYPES) as WaystoneDemoKeyType[];
}

/**
 * Runs the offline demo once on this device: synthetic keys, no request, nothing sent. `config` is wallet-api's config
 * the screen already loaded; the demo runs only while it names the switch as on (the package checks it, and refuses a
 * key type it does not know). Never throws.
 */
export function runWaystoneDemo(keyType: string, config: unknown): WaystoneDemoOutcome {
  const env = pageEnv();
  if (production(env)) return { kind: 'error', code: 'unavailable-in-app' };
  try {
    return {
      kind: 'report',
      report: runWaystoneOfflineDemo({
        env,
        keyType: keyType as WaystoneDemoKeyType,
        config: config as WaystoneDemoOptions['config'],
      }),
    };
  } catch (error) {
    return { kind: 'error', code: errorCode(error, WAYSTONE_DEMO_ERROR_CODES) };
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// The live regtest wallet (contract v2): a P2MR test wallet whose keys the package makes and keeps in memory on this
// device, funded by wallet-api's regtest faucet and sending through wallet-api, which hands the payment to its regtest
// node. Regtest only: no real coins.

/** The five wallet-api calls of the live wallet, bound to the session of the screen. */
export type WaystoneLiveApi = PackageWaystoneLiveApi;

const LIVE_CALLS: readonly (keyof WaystoneLiveApi)[] = [
  'waystoneLiveAddress',
  'waystoneLiveFaucet',
  'waystoneLiveAccount',
  'waystoneLivePrepare',
  'waystoneLiveSubmit',
];

export type WaystoneLiveAddress = PackageWaystoneLiveAddress;
export type WaystoneLiveFaucetRequest = WaystoneLiveFaucetEntry;
export type WaystoneLivePayment = PackageWaystoneLivePayment;
export type WaystoneLiveUtxo = PackageWaystoneLiveUtxo;

/** wallet-api's answer of the live account, amounts in sats. */
export type WaystoneLiveAccount = PackageWaystoneLiveAccount;

export type WaystoneLiveSent = WaystoneLiveSendResult;

/** The error codes of the live wallet in the package (contract v2). */
export const WAYSTONE_LIVE_ERROR_CODES = [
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
] as const;

/** A code of the package's live wallet, or `failed` for any other error. */
export type WaystoneLiveErrorCode = PackageWaystoneLiveErrorCode | 'failed';

/** One call of the live wallet: its answer, or the code of its refusal (with wallet-api's `retryAfter` in seconds). */
export type WaystoneLiveResult<T> =
  { kind: 'ok'; value: T } | { kind: 'error'; code: WaystoneLiveErrorCode; retryAfter?: number };

/** The live wallet of one session and key type. No call throws; `dispose` wipes its keys. */
export interface WaystoneLiveSession {
  address(): Promise<WaystoneLiveResult<WaystoneLiveAddress>>;
  faucet(): Promise<WaystoneLiveResult<WaystoneLiveFaucet>>;
  account(): Promise<WaystoneLiveResult<WaystoneLiveAccount>>;
  send(request: { destination: string; amountSats: number }): Promise<WaystoneLiveResult<WaystoneLiveSent>>;
  dispose(): void;
}

/** Whether this app version can offer the live wallet: neither build nor page is PRD. */
export function waystoneLiveAvailable(): boolean {
  return !production(pageEnv());
}

/** The five calls of a `useWalletApi` answer (or a `WalletApi`), or undefined when the client lacks one. */
function liveCalls(api: unknown): WaystoneLiveApi | undefined {
  if (typeof api !== 'object' || api === null) return undefined;
  const record = api as Record<string, unknown>;
  if (LIVE_CALLS.some((name) => typeof record[name] !== 'function')) return undefined;
  // Only these five calls reach the live wallet, each called on its own object.
  const call =
    (name: keyof WaystoneLiveApi) =>
    (...args: unknown[]) =>
      (record[name] as (...given: unknown[]) => Promise<unknown>).apply(api, args);
  return Object.fromEntries(LIVE_CALLS.map((name) => [name, call(name)])) as unknown as WaystoneLiveApi;
}

/** Whether the wallet-api client of the screen has all five calls of the live wallet. */
export function waystoneLiveApiAvailable(api: unknown): boolean {
  return liveCalls(api) !== undefined;
}

// wallet-api's `retryAfter` (seconds) of a refusal, which the package keeps as the error's `cause`.
function retryAfterOf(error: unknown): number | undefined {
  const cause = typeof error === 'object' && error !== null ? (error as { cause?: unknown }).cause : undefined;
  const value =
    typeof cause === 'object' && cause !== null ? (cause as { retryAfter?: unknown }).retryAfter : undefined;
  return typeof value === 'number' ? value : undefined;
}

async function liveCall<T>(run: () => Promise<T>): Promise<WaystoneLiveResult<T>> {
  try {
    return { kind: 'ok', value: await run() };
  } catch (error) {
    const retryAfter = retryAfterOf(error);
    const code = errorCode(error, WAYSTONE_LIVE_ERROR_CODES);
    return retryAfter === undefined ? { kind: 'error', code } : { kind: 'error', code, retryAfter };
  }
}

/**
 * Opens the live wallet of the package for one session and key type, with wallet-api's config the screen loaded (the
 * package checks the switch in it). Undefined where the client lacks a call, or in production.
 */
export function openWaystoneLiveWallet(
  api: unknown,
  keyType: string,
  config: unknown,
): WaystoneLiveSession | undefined {
  const env = pageEnv();
  const calls = liveCalls(api);
  if (!calls || production(env)) return undefined;
  let wallet: WaystoneLiveWallet;
  try {
    wallet = new WaystoneLiveWallet({
      api: calls,
      env,
      config: config as WaystoneDemoOptions['config'],
      keyType: keyType as WaystoneDemoKeyType,
    });
  } catch (error) {
    // A wallet the package refuses to make (for example the switch off in the config) answers every call with that
    // refusal and holds no key.
    const refused = async () => ({ kind: 'error' as const, code: errorCode(error, WAYSTONE_LIVE_ERROR_CODES) });
    return { address: refused, faucet: refused, account: refused, send: refused, dispose: () => undefined };
  }
  return {
    address: () => liveCall(() => wallet.address()),
    faucet: () => liveCall(() => wallet.faucet()),
    account: () => liveCall(() => wallet.account()),
    send: (request) => liveCall(() => wallet.send(request)),
    dispose: () => {
      // Wiping the keys never breaks the page that leaves.
      try {
        wallet.dispose();
      } catch {
        // nothing left to wipe
      }
    },
  };
}

/** Whether this app version offers anything of the page: the experiment, the offline demo or the live wallet. */
export function waystoneAvailable(): boolean {
  return waystoneExperimentAvailable() || waystoneDemoAvailable() || waystoneLiveAvailable();
}

/**
 * The loader of /wallet/waystone: the route exists only outside production and while wallet-api's config names its
 * switch as on. Otherwise, and when the config cannot be loaded, it answers 404 like an unknown path; in production it
 * does not even load the config.
 */
export async function waystoneRoute(): Promise<null> {
  if (waystoneAvailable()) {
    await loadWalletFeatures();
    if (isLoadedWalletFeatureEnabled(WAYSTONE_FEATURE)) return null;
  }
  throw new Response('Not Found', { status: 404, statusText: 'Not Found' });
}
