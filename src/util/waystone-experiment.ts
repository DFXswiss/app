import * as walletPackage from '@dfx.swiss/wallet';
import { walletEnvForHost } from '../components/home/wallet/passkey-host';
import { isLoadedWalletFeatureEnabled, loadWalletFeatures } from '../components/home/wallet/passkey-wallet-features';
import { FEATURE_ENVIRONMENT } from '../config/feature-flags';

// The one adapter of the Waystone regtest experiment of the passkey wallet (a P2MR, BIP-360, test on Bitcoin regtest
// with a disposable key; DFXswiss/wallet-api#210, DFXswiss/packages#376).
//
// The experiment lives in @dfx.swiss/wallet (`WaystoneRegtestExperiment`) and talks to wallet-api through two calls
// of @dfx.swiss/core and @dfx.swiss/react (`waystoneRegtestPrepare`, `waystoneRegtestVerify`). This module reads them at
// run time instead of importing them by name, so a version without them still builds: without the class, the demo and
// the live wallet there is no entry, no route and no request; without the calls on the page's client a run of the
// experiment is not offered. The pinned @dfx.swiss/wallet
// 1.2.0-beta.2 has the class, the demo and the live wallet, and the pinned @dfx.swiss/core 1.2.0-beta.3 the calls; but
// the page passes the client of useWalletApi, whose @dfx.swiss/react brings its own older core without them. So the
// entry, the route and the offline demo follow wallet-api's switch, while a run of the experiment and the live wallet
// stay unavailable until that client has the calls. None of it runs in production.
//
// The switch is wallet-api's `waystoneRegtest` (CONTRIBUTING.md, "A feature switch exists only once"); this app has no
// switch of its own for it. A production build and a page of the production wallet never offer it, like the package,
// which refuses production itself.
//
// The same package also exports an experimental offline signing demo (`runWaystoneOfflineDemo`, with
// `WAYSTONE_DEMO_ASSUMPTIONS`): synthetic keys and assumed values where Waystone has no rules yet, synchronous and
// without any request. It is no Waystone, agrees only with itself and claims no interoperability and no consensus. This
// module reads it the same way, by name at run time.
//
// Dependency boundary: the app reads all of this only from @dfx.swiss/wallet. The P2MR, spend and signing logic lives in
// @dfx.swiss/waystone, which the wallet package depends on and re-exports; the app never imports it and does not list it
// in its package.json (it comes with the wallet version that contains it).
//
// Contract v2 adds the live regtest wallet (`WaystoneLiveWallet`) with five wallet-api calls (`waystoneLive*`); this
// module reads it the same way.
//
// The wallet files may import the names of this module (CONTRIBUTING.md, "Wallet client rule"). It calls no service
// itself: the experiment gets only the two wallet-api calls of the session the screen hands over, the live wallet only
// its five, the demo none.

/** wallet-api's switch of the experiment, in `features` of `GET /v1/wallet/config`. */
export const WAYSTONE_FEATURE = 'waystoneRegtest';

const EXPERIMENT_EXPORT = 'WaystoneRegtestExperiment';

/** The result of one check of the signature: whether it held, and the reason when it did not. */
export interface WaystoneCheck {
  valid: boolean;
  error?: string;
}

/** A part of Waystone the experiment does not run, with the package's reason. */
export interface WaystoneUnsupportedPart {
  part: string;
  reason: string;
}

/** The report of one run, as `WaystoneRegtestExperiment.run()` answers it. */
export interface WaystoneRegtestReport {
  network: 'regtest';
  address: string;
  merkleRoot: string;
  scriptPubKey: string;
  leafCount: number;
  spentLeafIndex: number;
  controlBlock: string;
  sigHash: string;
  witness: string[];
  device: WaystoneCheck;
  walletApi: WaystoneCheck;
  tamperedSignature: { device: WaystoneCheck; walletApi: WaystoneCheck };
  broadcast: false;
  unsupported: WaystoneUnsupportedPart[];
}

/** The two wallet-api calls the experiment uses, bound to the session of the screen. */
export interface WaystoneApi {
  waystoneRegtestPrepare: (request: unknown) => Promise<unknown>;
  waystoneRegtestVerify: (request: unknown) => Promise<unknown>;
}

interface WaystoneExperiment {
  run(): Promise<WaystoneRegtestReport>;
}

type WaystoneExperimentClass = new (options: { api: WaystoneApi; env: string }) => WaystoneExperiment;

/** The error codes of the package, each with a sentence of its own on the screen. */
export const WAYSTONE_ERROR_CODES = [
  'waystone-regtest-unavailable',
  'waystone-feature-disabled',
  'waystone-prepare-mismatch',
  'waystone-request-failed',
] as const;

/**
 * What a run can end with besides a report: a code of the package, `unavailable-in-app` (this app version has the
 * experiment or its calls not, or the page is production) or `failed` (any other error).
 */
export type WaystoneErrorCode = (typeof WAYSTONE_ERROR_CODES)[number] | 'unavailable-in-app' | 'failed';

export type WaystoneOutcome =
  { kind: 'report'; report: WaystoneRegtestReport } | { kind: 'error'; code: WaystoneErrorCode };

// The export by its name at run time: the module object is used as a whole, so the bundler expects no single name.
function namedExport(module: object, name: string): unknown {
  return Reflect.get(module, name);
}

function experimentClass(): WaystoneExperimentClass | undefined {
  const value = namedExport(walletPackage, EXPERIMENT_EXPORT);
  return typeof value === 'function' ? (value as WaystoneExperimentClass) : undefined;
}

/**
 * The wallet environment of this page, as the passkey wallet derives it from the host. The availability checks read it
 * only after the export is found, so a version without the experiment never reads the package's relying parties.
 */
function pageEnv(): string {
  return walletEnvForHost(window.location.hostname);
}

function production(env: string): boolean {
  return FEATURE_ENVIRONMENT === 'prd' || env === 'prd';
}

/** Whether this app version can offer the experiment at all: the package has it and neither build nor page is PRD. */
export function waystoneExperimentAvailable(): boolean {
  return experimentClass() !== undefined && !production(pageEnv());
}

/** The two calls of a `useWalletApi` answer (or a `WalletApi`), or undefined when this version lacks either. */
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
  const Experiment = experimentClass();
  const calls = waystoneCalls(api);
  if (!Experiment || !calls || production(env)) return { kind: 'error', code: 'unavailable-in-app' };
  try {
    return { kind: 'report', report: await new Experiment({ api: calls, env }).run() };
  } catch (error) {
    return { kind: 'error', code: errorCode(error, WAYSTONE_ERROR_CODES) };
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// The experimental offline signing demo (assumptions, not Waystone).

const DEMO_EXPORT = 'runWaystoneOfflineDemo';
const DEMO_ASSUMPTIONS_EXPORT = 'WAYSTONE_DEMO_ASSUMPTIONS';
const DEMO_KEY_TYPES_EXPORT = 'WAYSTONE_DEMO_KEY_TYPES';

/** The key types of the demo the contract names; the page has a label for each. */
export const WAYSTONE_DEMO_KNOWN_KEY_TYPES = ['secp521r1', 'secp256k1+secp521r1'] as const;

export type WaystoneDemoKeyType = (typeof WAYSTONE_DEMO_KNOWN_KEY_TYPES)[number];

/** One negative test of the demo: a changed input that its own check must refuse (`valid` false). */
export interface WaystoneDemoNegative {
  name: string;
  valid: boolean;
  error?: string;
}

/** The report of one demo run, as `runWaystoneOfflineDemo` answers it. */
export interface WaystoneDemoReport {
  label: 'experimental-offline-demo';
  interoperable: false;
  consensus: false;
  broadcast: false;
  network: 'regtest';
  keyType: string;
  flag: number;
  leafVersion: number;
  publicKeyBytes: number;
  signatureBytes: number;
  address: string;
  merkleRoot: string;
  sigHash: string;
  witness: string[];
  check: WaystoneCheck;
  negatives: WaystoneDemoNegative[];
  assumptions: readonly string[];
}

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

// The demo checks wallet-api's switch itself in `config` (`GET /v1/wallet/config`): it refuses with
// `waystone-feature-disabled` unless `config.features.waystoneRegtest` is true, before it makes a key.
type WaystoneDemoRunner = (options: { env: string; keyType: string; config: unknown }) => WaystoneDemoReport;

function demoRunner(): WaystoneDemoRunner | undefined {
  const value = namedExport(walletPackage, DEMO_EXPORT);
  return typeof value === 'function' ? (value as WaystoneDemoRunner) : undefined;
}

/** Whether this app version can offer the offline demo: the package has it and neither build nor page is PRD. */
export function waystoneDemoAvailable(): boolean {
  return demoRunner() !== undefined && !production(pageEnv());
}

/** The assumptions of the demo as the package states them (English, technical); empty without them. */
export function waystoneDemoAssumptions(): readonly string[] {
  const value = namedExport(walletPackage, DEMO_ASSUMPTIONS_EXPORT);
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
}

/**
 * The key types to choose from: the keys of the package's record `WAYSTONE_DEMO_KEY_TYPES`, in its order; the two the
 * contract names where the package has no such record.
 */
export function waystoneDemoKeyTypes(): readonly string[] {
  const value = namedExport(walletPackage, DEMO_KEY_TYPES_EXPORT);
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return WAYSTONE_DEMO_KNOWN_KEY_TYPES;
  const keys = Object.keys(value);
  return keys.length > 0 ? keys : WAYSTONE_DEMO_KNOWN_KEY_TYPES;
}

/**
 * Runs the offline demo once on this device: synthetic keys, no request, nothing sent. `config` is wallet-api's config
 * the screen already loaded; the demo runs only while it names the switch as on. Never throws.
 */
export function runWaystoneDemo(keyType: string, config: unknown): WaystoneDemoOutcome {
  const env = pageEnv();
  const run = demoRunner();
  if (!run || production(env)) return { kind: 'error', code: 'unavailable-in-app' };
  try {
    return { kind: 'report', report: run({ env, keyType, config }) };
  } catch (error) {
    return { kind: 'error', code: errorCode(error, WAYSTONE_DEMO_ERROR_CODES) };
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// The live regtest wallet (contract v2): a P2MR test wallet whose keys the package makes and keeps in memory on this
// device, funded by wallet-api's regtest faucet and sending through wallet-api, which hands the payment to its regtest
// node. Regtest only: no real coins.

const LIVE_EXPORT = 'WaystoneLiveWallet';

/** The five wallet-api calls of the live wallet, bound to the session of the screen. */
export interface WaystoneLiveApi {
  waystoneLiveAddress: (request: { keyType: string; publicKey: string; address: string }) => Promise<unknown>;
  waystoneLiveFaucet: () => Promise<unknown>;
  waystoneLiveAccount: () => Promise<unknown>;
  waystoneLivePrepare: (request: { destination: string; amountSats: number }) => Promise<unknown>;
  waystoneLiveSubmit: (request: { prepareId: string; signedTx: string }) => Promise<unknown>;
}

const LIVE_CALLS: readonly (keyof WaystoneLiveApi)[] = [
  'waystoneLiveAddress',
  'waystoneLiveFaucet',
  'waystoneLiveAccount',
  'waystoneLivePrepare',
  'waystoneLiveSubmit',
];

export interface WaystoneLiveAddress {
  address: string;
  scriptPubKey: string;
  keyType: string;
}

export interface WaystoneLiveFaucetRequest {
  id: string;
  status: 'queued' | 'paid' | 'failed';
  txid: string | null;
  blockHash: string | null;
  height: number | null;
  reason: string | null;
  createdAt: string;
}

export interface WaystoneLivePayment {
  id: string;
  txid: string;
  status: 'queued' | 'confirmed' | 'rejected';
  blockHash: string | null;
  height: number | null;
  reason: string | null;
  createdAt: string;
}

export interface WaystoneLiveUtxo {
  txid: string;
  vout: number;
  amountSats: number;
  height: number;
  confirmations: number;
}

/** wallet-api's answer of the live account, amounts in sats. */
export interface WaystoneLiveAccount {
  address: string | null;
  keyType: string | null;
  balanceSats: number;
  utxos: WaystoneLiveUtxo[];
  faucet: { remaining: number; nextAt: string | null; requests: WaystoneLiveFaucetRequest[] };
  payments: WaystoneLivePayment[];
  node: { status: 'ok' | 'unavailable'; height: number | null };
  explorerUrl: string | null;
}

export interface WaystoneLiveSent {
  paymentId: string;
  txid: string;
  status: 'queued';
}

interface WaystoneLiveWalletLike {
  address(): Promise<WaystoneLiveAddress>;
  faucet(): Promise<{ requestId: string; status: 'queued' }>;
  account(): Promise<WaystoneLiveAccount>;
  send(request: { destination: string; amountSats: number }): Promise<WaystoneLiveSent>;
  dispose(): void;
}

type WaystoneLiveWalletClass = new (options: {
  api: WaystoneLiveApi;
  env: string;
  config: unknown;
  keyType: string;
}) => WaystoneLiveWalletLike;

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

export type WaystoneLiveErrorCode = (typeof WAYSTONE_LIVE_ERROR_CODES)[number] | 'failed';

/** One call of the live wallet: its answer, or the code of its refusal (with wallet-api's `retryAfter` in seconds). */
export type WaystoneLiveResult<T> =
  { kind: 'ok'; value: T } | { kind: 'error'; code: WaystoneLiveErrorCode; retryAfter?: number };

/** The live wallet of one session and key type. No call throws; `dispose` wipes its keys. */
export interface WaystoneLiveSession {
  address(): Promise<WaystoneLiveResult<WaystoneLiveAddress>>;
  faucet(): Promise<WaystoneLiveResult<{ requestId: string; status: 'queued' }>>;
  account(): Promise<WaystoneLiveResult<WaystoneLiveAccount>>;
  send(request: { destination: string; amountSats: number }): Promise<WaystoneLiveResult<WaystoneLiveSent>>;
  dispose(): void;
}

function liveClass(): WaystoneLiveWalletClass | undefined {
  const value = namedExport(walletPackage, LIVE_EXPORT);
  return typeof value === 'function' ? (value as WaystoneLiveWalletClass) : undefined;
}

/** Whether this app version can offer the live wallet: the package has it and neither build nor page is PRD. */
export function waystoneLiveAvailable(): boolean {
  return liveClass() !== undefined && !production(pageEnv());
}

/** The five calls of a `useWalletApi` answer (or a `WalletApi`), or undefined when this version lacks one. */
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
 * package checks the switch in it). Undefined where this app version or the client lacks it, or in production.
 */
export function openWaystoneLiveWallet(
  api: unknown,
  keyType: string,
  config: unknown,
): WaystoneLiveSession | undefined {
  const env = pageEnv();
  const Live = liveClass();
  const calls = liveCalls(api);
  if (!Live || !calls || production(env)) return undefined;
  let wallet: WaystoneLiveWalletLike;
  try {
    wallet = new Live({ api: calls, env, config, keyType });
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
 * The loader of /wallet/waystone: the route exists only while this app version can offer the experiment, the demo or the
 * live wallet and wallet-api's config names its switch as on. Otherwise, and when the config cannot be loaded, it answers
 * 404 like an unknown path; without any of the three in this version it does not even load the config.
 */
export async function waystoneRoute(): Promise<null> {
  if (waystoneAvailable()) {
    await loadWalletFeatures();
    if (isLoadedWalletFeatureEnabled(WAYSTONE_FEATURE)) return null;
  }
  throw new Response('Not Found', { status: 404, statusText: 'Not Found' });
}
