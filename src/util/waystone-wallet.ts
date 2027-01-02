import { isWalletNetworkEnabled } from '@dfx.swiss/core';
import {
  WaystoneTripleWallet,
  type KeyRing,
  type WalletEnv,
  type WaystoneLiveAccount,
  type WaystoneLivePayment,
  type WaystoneLiveUtxo,
  type WaystoneTripleAddress,
  type WaystoneTripleApi,
  type WaystoneTripleConfirmer,
  type WaystoneTripleErrorCode,
  type WaystoneTriplePayment,
  type WaystoneTripleSendResult,
  type WaystoneTripleWalletOptions,
} from '@dfx.swiss/wallet';
import { hostedWalletEnv, walletEnvForHost } from '../components/home/wallet/passkey-host';
import { isWalletFeatureEnabled } from '../components/home/wallet/passkey-wallet-feature-switch';
import { FEATURE_ENVIRONMENT } from '../config/feature-flags';

// The one module of the Waystone network of the passkey wallet (owner decision of 2026-12-18): Waystone is a network of
// the main wallet (/wallet), with the wallet's own stable Waystone address, its balance from the coins wallet-api reports
// from the chain, Receive, Send with the fee review and the wallet's standard payment confirmation, and its payments. It
// replaces the separate page /wallet/waystone, its experiment and its offline demo, which the app no longer offers.
//
// Where it runs: on DEV, STG and PRD, each build only on its own host, never on LOC, only while wallet-api's switch
// `waystoneRegtest` reads exactly true and it offers the network `Waystone`, only while the wallet is unlocked (its key ring), and only while wallet-api's account answer names
// the shared mode (`mode: 'shared'`), the official public test network of waystone.info. The section decides the mode.
//
// Which rules: the published Waystone BIP drafts (their pinned commits: docs/passkey-wallet.md), rules generation 3, on
// the chain "DFX test network v3". The drafts are not active on any Bitcoin network, and the test coins have no value.
// wallet-api of that generation says so with `rulesVersion: 3` in its answers. An answer without it, of a wallet-api that
// is not there yet, means that Waystone is not available: nothing is registered, prepared or signed, and no error shows
// (`ofGeneration`, `waystone-generation-unavailable`). While wallet-api names its node as anything but `ok`, nothing is
// signed either (`nodeWatch`). A call wallet-api leaves without an answer ends by itself (`WAYSTONE_CALL_TIMEOUT_MS`).
//
// Whose keys: the wallet's own, from its unlocked key ring, through `WaystoneTripleWallet` of @dfx.swiss/wallet: one
// identity of three keys, secp256k1 + secp521r1 + SHRINCS (stateless), key type 0x43, in one P2MR leaf, and every payment
// signed by all three. The package derives the keys from the ring's seed, may take its time for it
// (`WaystoneTripleWallet.open`, cancelled when the session ends), and wipes them; the app never sees a key or a secret
// and does no cryptography of its own.
//
// This is the only Waystone identity of the wallet. There is no other key type, no option and no fallback: not an
// identity of an earlier generation, not the disposable keys of the package's live wallet, whatever address wallet-api
// still holds for the account (src/__tests__/waystone-hard-cut). Coins of an earlier generation stay on its old chain;
// nothing is migrated or swept.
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

// The hosted environments in which the Waystone wallet may open its regtest network (waystoneEnvironmentAllowed). It goes
// to the package's WaystoneTripleWallet and to nothing else, so it is not exported: another consumer of the package (key
// ring, Esplora, Spark) would open Bitcoin or Spark regtest on DEV and STG with it (waystone-hard-cut.test.ts checks it).
const WAYSTONE_REGTEST_ENVS: readonly WalletEnv[] = Object.freeze(['dev', 'stg', 'prd'] as const);

/** The longest a call to wallet-api's Waystone routes may stay without an answer before it counts as failed. */
export const WAYSTONE_CALL_TIMEOUT_MS = 30_000;

/** The rules generation this app speaks: the published BIP drafts on the DFX test network v3. */
export const WAYSTONE_RULES_VERSION = 3;

// The package's own types of the triple wallet, under the names the wallet files use.
export type WaystonePayment = WaystoneLivePayment;
export type WaystoneUtxo = WaystoneLiveUtxo;

/** `address()`: the registered stable address and the account's welcome grant (`null` without one). */
export type WaystoneAddress = WaystoneTripleAddress;

/**
 * The once-only welcome grant of a newly registered wallet (DFXswiss/wallet-api#224, switch `waystoneWelcomeGrant`): a
 * real payment of the operator's reserve to the stable address, signed by wallet-api's sync service. The wallet only
 * shows its state; its coins count only once they are coins of the account (`utxos`).
 */
export type WaystoneWelcomeGrant = NonNullable<WaystoneTripleAddress['welcomeGrant']>;

/**
 * wallet-api's account answer, amounts in sats, with the grant where there is one. The package hands the answer on
 * unchanged, but the types of its pinned version do not name the two fields on the age of the balance yet
 * (DFXswiss/wallet-api#475); an older wallet-api answers without them.
 */
export type WaystoneAccount = WaystoneLiveAccount & { balanceStale?: boolean; balanceSyncedAt?: string | null };

/** What the user confirms: computed by the package from the transaction it checked, not wallet-api's word. */
export type WaystoneConfirmable = WaystoneTriplePayment;

/**
 * The fee review and the wallet's confirmation of one payment: resolves with the confirmation for wallet-api's submit
 * (the gate's `WalletSubmitConfirmation`, handed to the package unchanged; `undefined` only while the confirmation
 * feature is off), rejects when the user cancels or the gate fails.
 */
export type WaystoneConfirm = WaystoneTripleConfirmer;

/** `send()`: the queued payment and the txid the user confirmed. */
export type WaystoneSent = WaystoneTripleSendResult;

/**
 * The codes of `WaystoneTripleWallet`, the app's own codes for refusals the package does not map (see CAUSE_CODES), and
 * `failed` for any other error. `waystone-generation-unavailable` is no failure: wallet-api does not offer this
 * generation, so Waystone is not available.
 */
export type WaystoneErrorCode =
  | WaystoneTripleErrorCode
  | 'waystone-generation-unavailable'
  | 'waystone-stable-address-locked'
  | 'waystone-prepare-stale'
  | 'waystone-key-refused'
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
  'waystone-live-submit-refused',
  // The signed payment went out without a clear refusal of wallet-api: it may be queued, and only the payments of the
  // account say whether it is. Never an answer that nothing was sent.
  'waystone-live-submit-unknown',
  'waystone-live-prepare-mismatch',
  'waystone-request-failed',
  'waystone-triple-unavailable',
  'waystone-triple-key-type',
  'waystone-triple-locked',
  // The key generation ended by its signal: only the end of the session aborts it, which answers locked (openWaystoneWallet).
  'waystone-triple-aborted',
  // The package's embedded SHRINCS module did not start in this browser; the next call tries the key generation again.
  'waystone-triple-shrincs-unavailable',
  'waystone-triple-confirmation-refused',
  // wallet-api refused the submit for its confirmation (TransactionConfirmationRequired or ...Invalid); nothing queued.
  'waystone-triple-confirmation-rejected',
];

/** One call of the Waystone wallet: its answer, or the code of its refusal (with wallet-api's `retryAfter`). */
export type WaystoneResult<T> =
  { kind: 'ok'; value: T } | { kind: 'error'; code: WaystoneErrorCode; retryAfter?: number };

/**
 * The Waystone wallet of one unlocked wallet session. No call throws. Its keys are made once, when it opens; every call
 * waits for them, and a refusal of the key generation is the answer of each call (the package's code).
 */
export interface WaystoneWallet {
  /** Registers the stable address at wallet-api (`stableAddress: true`); on every open of the unlocked wallet. */
  address(): Promise<WaystoneResult<WaystoneAddress>>;
  account(): Promise<WaystoneResult<WaystoneAccount>>;
  /** Prepares, checks, has the user confirm (the `confirm` of `openWaystoneWallet`), signs and submits a payment. */
  send(request: { destination: string; amountSats: number }): Promise<WaystoneResult<WaystoneSent>>;
  /**
   * Ends this session's use: a key generation still running is cancelled, and a wallet it still answers is disposed at
   * once; every later call answers `waystone-triple-locked`. The key ring itself stays with the wallet.
   */
  dispose(): void;
}

/** Why the wallet offers no Waystone network. */
export type WaystoneUnavailable = 'environment' | 'switch-off' | 'locked' | 'client';

export type WaystoneOpen =
  { kind: 'open'; wallet: WaystoneWallet } | { kind: 'unavailable'; reason: WaystoneUnavailable };

/** `GET /v1/wallet/config` as the wallet loaded it, the type the package takes. */
export type WaystoneConfig = WaystoneTripleWalletOptions['config'];

/** The wallet environment of this page, as the passkey wallet derives it from the host. */
function pageEnv(): WalletEnv {
  return walletEnvForHost(window.location.hostname);
}

/**
 * Whether this build and page may offer the Waystone network at all: the build of DEV, STG or PRD on exactly its own
 * host, or the test build the full-stack harness serves on the DEV host against wallet-api of DEV (so a real test
 * reaches it). Never LOC (also a local page that talks to a hosted API), a build on the host of another environment, or
 * a host no environment names.
 */
export function waystoneEnvironmentAllowed(): boolean {
  const build: string = FEATURE_ENVIRONMENT;
  const host = hostedWalletEnv(window.location.hostname);
  if (!host || !WAYSTONE_REGTEST_ENVS.includes(host)) return false;
  return build === host || (build === 'test' && host === 'dev');
}

/** Whether the switch reads exactly `true` in wallet-api's config the wallet loaded, by the wallet's one switch reader. */
export function waystoneSwitchOn(config: unknown): boolean {
  return isWalletFeatureEnabled(config, WAYSTONE_FEATURE);
}

// Named by CAUSE_CODES below: the package keeps the error of a call as the `cause` of its own.
const GENERATION_MISSING = 'WaystoneGenerationMissing';
const NODE_UNAVAILABLE = 'WaystoneNodeUnavailable';
// Not in CAUSE_CODES: the package's own code of the call says what it means. A read, a registration or a prepare that got
// no answer failed (`waystone-request-failed`, Try again), and a submit without one stays open
// (`waystone-live-submit-unknown`), because the payment may have been queued.
const NO_ANSWER = 'WaystoneNoAnswer';

const refuse = (code: string) => Object.assign(new Error(code), { code });

/**
 * The answer of one wallet-api call, or a refusal once it stayed out for WAYSTONE_CALL_TIMEOUT_MS: a Waystone that
 * stalls never keeps a view loading or a payment waiting without end. A later answer of the call is dropped.
 */
function answered<T>(call: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(refuse(NO_ANSWER)), WAYSTONE_CALL_TIMEOUT_MS);
  });
  return Promise.race([call, timeout]).finally(() => clearTimeout(timer));
}

/**
 * wallet-api's answer, only where it names this app's rules generation. Checked before the package reads the answer, so
 * an address of an earlier generation in it is never taken for a cue to register, and an answer without the generation
 * is told apart from a node that does not answer (the package has one code for both).
 */
function ofGeneration<T extends { rulesVersion?: number }>(answer: T): T {
  if ((answer as T | null | undefined)?.rulesVersion !== WAYSTONE_RULES_VERSION) throw refuse(GENERATION_MISSING);
  return answer;
}

/**
 * Whether the node of wallet-api answers, as the newest account read of this wallet says (`node.status`). The package
 * reads the account right after it prepared a payment, so the check around the confirmation (`openWaystoneWallet`)
 * knows the state of that moment without a call of its own. Before any read, and after a read that failed (wallet-api's
 * 503, no network, another rules generation), it counts as not answering. A read under way is not known yet: the check
 * waits for it (the wallet reads again whenever an event or the window's focus comes, also while the user confirms).
 */
interface NodeWatch {
  up: Promise<boolean>;
}

async function requireNode(node: NodeWatch): Promise<void> {
  let newest: Promise<boolean>;
  let up: boolean;
  do {
    newest = node.up;
    up = await newest;
  } while (newest !== node.up);
  if (!up) throw refuse(NODE_UNAVAILABLE);
}

/**
 * The four calls of a `useWalletApi` answer (or a `WalletApi` of @dfx.swiss/core, whose methods have exactly the types
 * of `WaystoneTripleApi`), or undefined when the client lacks one. No faucet: only these four calls reach the package,
 * each called on its own object.
 */
function sharedCalls(api: unknown, node: NodeWatch): WaystoneTripleApi | undefined {
  if (typeof api !== 'object' || api === null) return undefined;
  const client = api as Partial<WaystoneTripleApi>;
  const { waystoneLiveAddress, waystoneLiveAccount, waystoneLivePrepare, waystoneLiveSubmit } = client;
  if (
    typeof waystoneLiveAddress !== 'function' ||
    typeof waystoneLiveAccount !== 'function' ||
    typeof waystoneLivePrepare !== 'function' ||
    typeof waystoneLiveSubmit !== 'function'
  ) {
    return undefined;
  }
  return {
    waystoneLiveAddress: async (request) => ofGeneration(await answered(waystoneLiveAddress.call(client, request))),
    waystoneLiveAccount: () => {
      const read = (async () => ofGeneration(await answered(waystoneLiveAccount.call(client))))();
      node.up = read.then(
        (account) => account.node?.status === 'ok',
        () => false,
      );
      return read;
    },
    waystoneLivePrepare: async (request) => ofGeneration(await answered(waystoneLivePrepare.call(client, request))),
    // Not checked here: the payment is already submitted. The package reads the answer: whatever does not show the
    // payment as queued under these rules leaves its outcome open (`waystone-live-submit-unknown`).
    waystoneLiveSubmit: (request) => answered(waystoneLiveSubmit.call(client, request)),
  };
}

// wallet-api's refusal of the registration where the account already has another stable address it does not replace
// (409; an address of an earlier generation is replaced once). The package has no code of its own for it: it answers
// `waystone-request-failed` with wallet-api's error as the `cause`, whose code names it.
//
// Three more refusals of wallet-api whose cause says more than the package's code:
// - 409 WaystonePrepareStale (under `waystone-live-prepare-expired`): the payment was prepared before the account's
//   current address replaced an earlier one; nothing was sent, and a new payment works (`waystone-prepare-stale`).
// - 400 WaystoneKeyTypeRetired and 400 WaystoneStableAddressRequired (under `waystone-request-failed`): wallet-api
//   refused the key this wallet registered. The triple wallet sends only its triple key with `stableAddress: true`, so
//   no retry changes it (`waystone-key-refused`).
//
// GENERATION_MISSING (ofGeneration) and NODE_UNAVAILABLE (requireNode) are the adapter's own; wallet-api refuses a call
// with the latter too.
const CAUSE_CODES: Readonly<Record<string, WaystoneErrorCode>> = {
  [GENERATION_MISSING]: 'waystone-generation-unavailable',
  [NODE_UNAVAILABLE]: 'waystone-node-unavailable',
  WaystoneStableAddressLocked: 'waystone-stable-address-locked',
  WaystonePrepareStale: 'waystone-prepare-stale',
  WaystoneKeyTypeRetired: 'waystone-key-refused',
  WaystoneStableAddressRequired: 'waystone-key-refused',
};

// The app's code for wallet-api's refusal named in the cause, else the code of a package error when it is one of
// WAYSTONE_ERROR_CODES, otherwise `failed`. An open outcome comes first: whatever its cause names, the payment may have
// been sent, and every code of a cause would say that nothing was.
function errorCode(error: unknown): WaystoneErrorCode {
  const code = typeof error === 'object' && error !== null ? (error as { code?: unknown }).code : undefined;
  if (code === 'waystone-live-submit-unknown') return code;
  const cause = typeof error === 'object' && error !== null ? (error as { cause?: unknown }).cause : undefined;
  const causeCode = typeof cause === 'object' && cause !== null ? (cause as { code?: unknown }).code : undefined;
  if (typeof causeCode === 'string' && Object.prototype.hasOwnProperty.call(CAUSE_CODES, causeCode)) {
    return CAUSE_CODES[causeCode];
  }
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

// The refusal of every call once the wallet was disposed: the session that opened it ended.
const DISPOSED_CODE = 'waystone-triple-locked';

// Disposes a package wallet; leaving never breaks the page that leaves.
function disposeQuietly(wallet: WaystoneTripleWallet): void {
  try {
    wallet.dispose();
  } catch {
    // nothing left to drop
  }
}

/**
 * Opens the Waystone wallet of the unlocked session: its wallet-api client, wallet-api's config the wallet loaded, the
 * session's key ring and the confirmation of each payment. It answers why not where the environment, the switch, the
 * lock or the client does not allow it; otherwise the package makes the wallet's triple identity from the ring
 * (`WaystoneTripleWallet.open`), which may take a moment: every call of the answered wallet waits for it, and a refusal
 * of the package is the answer of the calls that waited; the next call tries again. There is no other identity and no
 * fallback.
 */
export function openWaystoneWallet(options: {
  api: unknown;
  config: WaystoneConfig;
  keys: KeyRing | undefined;
  confirm: WaystoneConfirm;
}): WaystoneOpen {
  if (!waystoneEnvironmentAllowed()) return { kind: 'unavailable', reason: 'environment' };
  // wallet-api's own switch of the function and its entry of the network Waystone (`networks`): both must be on.
  if (!waystoneSwitchOn(options.config) || !isWalletNetworkEnabled(options.config, 'Waystone')) {
    return { kind: 'unavailable', reason: 'switch-off' };
  }
  if (!options.keys || options.keys.wiped) return { kind: 'unavailable', reason: 'locked' };
  const node: NodeWatch = { up: Promise.resolve(false) };
  const calls = sharedCalls(options.api, node);
  if (!calls) return { kind: 'unavailable', reason: 'client' };
  // Nothing is signed while the node does not answer: neither shown for a review, nor signed when the node went away
  // while the user confirmed. The package signs only after this answered.
  const confirm: WaystoneConfirm = async (payment) => {
    await requireNode(node);
    const confirmation = await options.confirm(payment);
    await requireNode(node);
    return confirmation;
  };

  const abort = new AbortController();
  let disposed = false;
  let opened: WaystoneTripleWallet | undefined;
  const ended = () => Object.assign(new Error(DISPOSED_CODE), { code: DISPOSED_CODE });
  const keys = options.keys;
  // Started at once; every call waits for the same generation, so the identity is made once per session. A refused
  // generation is the answer of the calls that waited for it, and the next call (Try again) starts a new one.
  let making: Promise<WaystoneTripleWallet> | undefined;
  const make = (): Promise<WaystoneTripleWallet> => {
    if (making) return making;
    // Only this function sets `making`, and only while it is unset, so the attempt that failed is the one it holds.
    const attempt = generate();
    making = attempt;
    attempt.catch(() => {
      making = undefined;
    });
    return attempt;
  };
  const generate = async (): Promise<WaystoneTripleWallet> => {
    let wallet: WaystoneTripleWallet;
    try {
      wallet = await WaystoneTripleWallet.open(
        {
          api: calls,
          keys,
          env: pageEnv(),
          // Waystone's own test network: the package admits regtest only on LOC by default (DFXswiss/packages#393), so the
          // Waystone wallet alone names the hosted environments. The wallet's onchain ring never gets this list (no
          // hosted Regtest).
          regtestEnvs: WAYSTONE_REGTEST_ENVS,
          config: options.config,
          confirmPayment: confirm,
        },
        { signal: abort.signal },
      );
    } catch (error) {
      // A generation the end of the session cancelled is that end, whatever the package threw for it.
      throw disposed ? ended() : error;
    }
    // The session ended while the keys were made: the wallet is dropped at once and never used.
    if (disposed) {
      disposeQuietly(wallet);
      throw ended();
    }
    opened = wallet;
    return wallet;
  };
  void make();

  const call = <T>(run: (wallet: WaystoneTripleWallet) => Promise<T>) =>
    result(async () => {
      if (disposed) throw ended();
      return run(await make());
    });

  return {
    kind: 'open',
    wallet: {
      address: () => call((wallet) => wallet.address()),
      account: () => call((wallet) => wallet.account()),
      send: (request) => call((wallet) => wallet.send(request)),
      dispose: () => {
        if (disposed) return;
        disposed = true;
        abort.abort();
        if (opened) disposeQuietly(opened);
      },
    },
  };
}

/**
 * The mode wallet-api's account answer names (`mode`, DFXswiss/wallet-api#211): `shared`, the official public test
 * network of waystone.info, or `isolated`, a local test network of an environment. Any other or a missing value is no
 * mode, whatever the type of the answer promises.
 */
export type WaystoneMode = WaystoneAccount['mode'];

export function waystoneMode(account: WaystoneAccount | undefined): WaystoneMode | undefined {
  const mode = account?.mode;
  return mode === 'isolated' || mode === 'shared' ? mode : undefined;
}

/**
 * One output to the wallet's address that wallet-api's sync service saw in a block of the best chain
 * (DFXswiss/wallet-api#224, account answer `incoming`, shared mode, newest first): `received` a payment of another
 * wallet, `change` the change of an own payment, `welcomeGrant` the grant. It stays in the history after it was spent.
 */
export type WaystoneIncoming = WaystoneAccount['incoming'][number];

const INCOMING_KINDS: readonly unknown[] = ['received', 'change', 'welcomeGrant'];

/** The incoming outputs of the account answer, each only in its known shape; a wallet-api without the field lists none. */
export function waystoneIncoming(account: WaystoneAccount | undefined): WaystoneIncoming[] {
  const list: unknown = account?.incoming;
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
 * Whether wallet-api names the grant as one of an earlier address of the account (`welcomeGrant.retired`): it was paid
 * once and stays consumed, but it is no receipt of the current address and is never shown as one. Only exactly `true`
 * counts.
 */
export function waystoneGrantRetired(grant: WaystoneWelcomeGrant): boolean {
  return grant.retired === true;
}

/**
 * Whether wallet-api names a payment as one of an earlier rules generation (`rulesVersion` of the entry, 2 or 3): it
 * stays listed, but its chain has ended, so nothing on the explorer shows it and it never confirms any more. An entry
 * without the field belongs to the generation of the answer.
 */
export function waystoneEarlierPayment(payment: WaystonePayment): boolean {
  return payment.rulesVersion !== undefined && payment.rulesVersion !== WAYSTONE_RULES_VERSION;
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

/** The age at which wallet-api no longer calls a balance current (`balanceStale`, GET .../live/account). */
export const WAYSTONE_BALANCE_MAX_AGE_MS = 60_000;

/**
 * Whether wallet-api names the balance of the account answer as one that may be old (`balanceStale`), and when its sync
 * service last read the chain for it (`balanceSyncedAt`, only a readable time). `currentForMs`: how much longer a balance
 * it calls current stays so by its age, of which wallet-api sends no event. An answer without the fields, of a wallet-api
 * that does not say how old its balance is, is no old one.
 */
export function waystoneBalanceSync(account: WaystoneAccount): {
  stale: boolean;
  syncedAt?: string;
  currentForMs?: number;
} {
  const stale = account.balanceStale === true;
  const synced = account.balanceSyncedAt ? Date.parse(account.balanceSyncedAt) : NaN;
  if (!account.balanceSyncedAt || !Number.isFinite(synced)) return { stale };
  const syncedAt = account.balanceSyncedAt;
  if (account.balanceStale !== false) return { stale, syncedAt };
  const left = synced + WAYSTONE_BALANCE_MAX_AGE_MS - Date.now();
  return { stale, syncedAt, currentForMs: Math.min(Math.max(left, 0), WAYSTONE_BALANCE_MAX_AGE_MS) };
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
