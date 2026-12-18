import * as walletPackage from '@dfx.swiss/wallet';
import { walletEnvForHost } from '../components/home/wallet/passkey-host';
import { isLoadedWalletFeatureEnabled, loadWalletFeatures } from '../components/home/wallet/passkey-wallet-features';
import { FEATURE_ENVIRONMENT } from '../config/feature-flags';

// The one adapter of the Waystone regtest experiment of the passkey wallet (a P2MR, BIP-360, test on Bitcoin regtest
// with a disposable key; DFXswiss/wallet-api#210, DFXswiss/packages#376).
//
// The experiment lives in @dfx.swiss/wallet (`WaystoneRegtestExperiment`) and talks to wallet-api through two calls
// of @dfx.swiss/core and @dfx.swiss/react (`waystoneRegtestPrepare`, `waystoneRegtestVerify`). The versions this app
// pins do not have them yet, so this module reads them at run time instead of importing them by name: a named import
// of an export the installed package lacks fails the type check and the build. Where either is missing, the experiment
// is unavailable in this app version: no entry, no route and no request. Once a beta with packages#376 is pinned, the
// screen imports the class and calls directly and this module goes away.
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
// The wallet files may import the names of this module (CONTRIBUTING.md, "Wallet client rule"). It calls no service
// itself: the experiment gets only the two wallet-api calls of the session the screen hands over, the demo none.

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

/** The wallet environment of this page, as the passkey wallet derives it from the host. */
function pageEnv(): string {
  return walletEnvForHost(window.location.hostname);
}

function production(env: string): boolean {
  return FEATURE_ENVIRONMENT === 'prd' || env === 'prd';
}

/** Whether this app version can offer the experiment at all: the package has it and neither build nor page is PRD. */
export function waystoneExperimentAvailable(): boolean {
  return !production(pageEnv()) && experimentClass() !== undefined;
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
  return !production(pageEnv()) && demoRunner() !== undefined;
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

/** Whether this app version offers anything of the page: the experiment or the offline demo. */
export function waystoneAvailable(): boolean {
  return waystoneExperimentAvailable() || waystoneDemoAvailable();
}

/**
 * The loader of /wallet/waystone: the route exists only while this app version can offer the experiment or the demo and
 * wallet-api's config names its switch as on. Otherwise, and when the config cannot be loaded, it answers 404 like an
 * unknown path; without either in this version it does not even load the config.
 */
export async function waystoneRoute(): Promise<null> {
  if (waystoneAvailable()) {
    await loadWalletFeatures();
    if (isLoadedWalletFeatureEnabled(WAYSTONE_FEATURE)) return null;
  }
  throw new Response('Not Found', { status: 404, statusText: 'Not Found' });
}
