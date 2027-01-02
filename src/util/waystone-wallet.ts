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
// Which rules: the standard waystone.info alone defines (https://waystone.info/standard/, harness/sources.json of
// waystoneinfo/waystone.info), rules generation 3. This file only follows it: WAYSTONE_RULES_VERSION and the address
// prefix in WAYSTONE_DESTINATION are copies of its values, held to the commit pinned in src/__fixtures__/waystone-standard
// (waystone-standard.test.ts). Its rules are drafts, not active on any Bitcoin network, and the test coins have no value.
// wallet-api of that generation says so with `rulesVersion: 3` in its answers. An answer
// without it, of a wallet-api that is not there yet, means that Waystone is not available: nothing is registered,
// prepared or signed, and no error shows (`ofGeneration`, `waystone-generation-unavailable`). While wallet-api names its node as anything but `ok`, nothing is
// signed either (`nodeWatch`).
//
// Whose keys: the wallet's own, from its unlocked key ring, through `WaystoneTripleWallet` of @dfx.swiss/wallet: one
// identity, the triple key of the wallet profile of waystone.info, every payment signed by all three keys. The
// package derives the keys from the ring's seed, may take its time for it (`WaystoneTripleWallet.open`,
// cancelled when the session ends), and wipes them; the app never sees a key or a secret and does no cryptography of its
// own.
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

// The environments in which the Waystone wallet may open its regtest network: DEV only (waystoneEnvironmentAllowed).
export const WAYSTONE_REGTEST_ENVS: readonly WalletEnv[] = Object.freeze(['dev'] as const);

/**
 * The rules generation this app speaks: a copy of `rulesVersion` in harness/sources.json of waystoneinfo/waystone.info.
 */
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

/** wallet-api's account answer, amounts in sats, with the grant where there is one. */
export type WaystoneAccount = WaystoneLiveAccount;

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
  | 'waystone-read-budget'
  | 'waystone-rate-limited'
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

/**
 * One call of the Waystone wallet: its answer, or the code of its refusal (with wallet-api's `retryAfter`). `statusCode` is
 * wallet-api's HTTP status where the code alone does not say whether the same call can succeed later
 * (`waystone-request-failed`). `waitMs` is the exact wait of `waystone-read-budget`, which the app answers itself.
 */
export type WaystoneResult<T> =
  | { kind: 'ok'; value: T }
  | { kind: 'error'; code: WaystoneErrorCode; retryAfter?: number; statusCode?: number; waitMs?: number };

/** What an account read is for: a row of the table at WAYSTONE_CALL_BUDGET, which says what each may use. */
export type WaystoneReadFor =
  'push' | 'pushStart' | 'open' | 'user' | 'payment' | 'startEnd' | 'focus' | 'timer' | 'repeat';

/**
 * The Waystone wallet of one unlocked wallet session. No call throws. Its keys are made once, when it opens; every call
 * waits for them, and a refusal of the key generation is the answer of each call (the package's code).
 */
export interface WaystoneWallet {
  /**
   * Registers the stable address at wallet-api (`stableAddress: true`), on every open of the unlocked wallet, or takes the
   * answer of the registration this page made within the last hour (`keptRegistrations`).
   */
  address(): Promise<WaystoneResult<WaystoneAddress>>;
  /** Reads the account, or answers `waystone-read-budget` without a call (WAYSTONE_CALL_BUDGET). */
  account(readFor?: WaystoneReadFor): Promise<WaystoneResult<WaystoneAccount>>;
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

// Named by CAUSE_CODES below: the package keeps the error of a call as the `cause` of its own.
const GENERATION_MISSING = 'WaystoneGenerationMissing';
const NODE_UNAVAILABLE = 'WaystoneNodeUnavailable';
const READ_BUDGET = 'WaystoneReadBudget';
// wallet-api's own code of its 429.
const RATE_LIMITED = 'WaystoneRateLimited';

const refuse = (code: string) => Object.assign(new Error(code), { code });

/**
 * Every call the Waystone wallet makes, who caused it and what it may use. The limits are wallet-api's, not rules of this
 * app: 600 account reads (WAYSTONE_LIVE_READS_PER_HOUR) and 120 live writes (WAYSTONE_LIVE_WRITES_PER_HOUR: registration,
 * prepare, submit) per wallet account in a sliding hour, src/waystone/waystone-regtest.limiter.ts of DFXswiss/wallet-api.
 * Beyond them it answers 429. The same table stands in docs/passkey-wallet.md; WAYSTONE_CALLS below is its code, and
 * `holdOf` the one place that decides by it.
 *
 * | Call                                | Caused by     | Calls             | Goes out up to              | Counts   | While it is held the user sees |
 * | ----------------------------------- | ------------- | ----------------- | --------------------------- | -------- | ------------------------------ |
 * | `push` read for a pushed change     | pushed change | 1 read            | 590 reads                   | used     | last state, updates delayed    |
 * | `pushStart` start for such a change | pushed change | 3 reads, 1 write  | 590 reads, 113 writes       | used     | updates delayed, Try again     |
 * | `open` view opens, Send, Try again  | user          | 3 reads, 1 write  | 600 reads, 120 writes       | used     | read too often, the wait       |
 * | `user` Try again of a ready wallet  | user          | 1 read            | 600 reads                   | used     | last state, updates delayed    |
 * | `payment` read after a payment      | user          | 1 read            | 600 reads                   | used     | last state, updates delayed    |
 * | prepare, 2 reads, submit            | user          | 2 reads, 2 writes | never held by the app       | used     | wallet-api's 429, if it comes  |
 * | `startEnd` last read of a start     | as its start  | in the start's 3  | never held by the app       | used     | wallet-api's 429, if it comes  |
 * | `focus` focus or return of the tab  | app by itself | 1 read            | 350 own, 590 reads          | attempts | last state, updates delayed    |
 * | `timer` fallback timer, safety poll | app by itself | 1 read            | 350 own, 590 reads          | attempts | last state, updates delayed    |
 * | `repeat` the app repeats a start    | app by itself | 3 reads, 1 write  | 590 reads, 113 writes, pace | attempts | updates delayed, Try again     |
 *
 * - Calls: a start reads first, inside the package's `address()` and at its end, and writes the registration, which costs
 *   nothing where the page still holds the one of the same address (`keptRegistrations`), and is not sent while wallet-api
 *   names its node as down, which would refuse it. A start goes out only where all its calls fit. One that counted on the
 *   kept registration asks for the room of its write again right before it registers all the same (`writeHoldOf`).
 * - Used: the calls that may count at wallet-api, those it answered and those still running. Not one that ended without any
 *   answer (`mayCount`): a call lost offline never arrived, and of one that timed out the browser cannot tell. It may have
 *   arrived, but that is no proof that the hour is used up; if it has, wallet-api's own 429 is the bound, and the page shows
 *   it as such. Nor one wallet-api refused before or by its count (401, 403, 429).
 * - Attempts: every call sent, lost ones too, so that a broken network never makes the app's own work faster.
 * - 590 and 113 (`sharedReads`, `sharedWrites`) leave one start of the user and one payment, 6 reads and 3 writes, and one
 *   call of each of the 4 other windows wallet-api keeps a stream for (five per account), which see the same change in the
 *   same moment.
 * - Own: the reads of the last three rows. 350 of them stop `focus` and `timer` (`ownReads`), whoever else has read. Pace: 20
 *   repeated starts in an hour run at once, further ones 5 minutes after the last (`quickRepeats`, `repeatEveryMs`), so that
 *   no view stays unstarted. All the app does by itself is at most 350 + 32 * 3 = 446 reads and 32 writes an hour: alone it
 *   never meets a 429, and it always leaves room for pushed changes.
 * - The repeat of a refused call keeps the row of what caused it, until an answer shows; only a start of the user becomes a
 *   `repeat` after two tries, and the read after a payment `user` for one more.
 * - What a change, the user or the focus asked for and is held goes out by itself in the millisecond the oldest counted call
 *   is an hour old; changes that came meanwhile share that one read. What only a timer asked for comes with its next tick.
 *   The event names only a kind and carries no data, so no read can be saved by it.
 */
export const WAYSTONE_CALL_BUDGET = {
  windowMs: 3_600_000,
  reads: 600,
  writes: 120,
  sharedReads: 590,
  sharedWrites: 113,
  ownReads: 350,
  readsPerStart: 3,
  quickRepeats: 20,
  repeatEveryMs: 300_000,
} as const;

// `start`: a whole start with its registration, else one read. `upTo`: wallet-api's own limit, or the one that leaves a
// start of the user and a payment; without it the app never holds the call. `own`: the app does it by itself.
interface CallRule {
  start: boolean;
  upTo?: 'limit' | 'shared';
  own: boolean;
}

const WAYSTONE_CALLS: Readonly<Record<WaystoneReadFor, CallRule>> = {
  push: { start: false, upTo: 'shared', own: false },
  pushStart: { start: true, upTo: 'shared', own: false },
  open: { start: true, upTo: 'limit', own: false },
  user: { start: false, upTo: 'limit', own: false },
  payment: { start: false, upTo: 'limit', own: false },
  startEnd: { start: false, own: false },
  focus: { start: false, upTo: 'shared', own: true },
  timer: { start: false, upTo: 'shared', own: true },
  repeat: { start: true, upTo: 'shared', own: true },
};

// `write`: a registration, a prepare or a submit. `lostRead` and `lostWrite`: one that cannot count at wallet-api
// (`mayCount`). `own` and `repeat` are no calls but marks beside them: a read the app makes by itself, a start it repeats.
interface CountedCall {
  id: string;
  kind: 'read' | 'write' | 'lostRead' | 'lostWrite' | 'own' | 'repeat';
  at: number;
}

const USED_READS: readonly CountedCall['kind'][] = ['read'];
const USED_WRITES: readonly CountedCall['kind'][] = ['write'];
const SENT_READS: readonly CountedCall['kind'][] = ['read', 'lostRead'];
const SENT_WRITES: readonly CountedCall['kind'][] = ['write', 'lostWrite'];
const OWN_READS: readonly CountedCall['kind'][] = ['own'];
const REPEATS: readonly CountedCall['kind'][] = ['repeat'];

// The calls of the last hour by wallet account, of every wallet this page opened and of its other windows. They live in
// memory only ("The device never stores wallet data", CONTRIBUTING.md), and the open windows tell each other over a
// BroadcastChannel, which stays on this origin. Another device or browser, and a reload without a second window, start
// without them: then wallet-api's own refusal with its `retryAfter` is the bound.
const countedCalls = new Map<string, Map<string, CountedCall>>();
const PAGE_ID = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
let callsCounted = 0;
let windows: BroadcastChannel | undefined;

// A message without `calls` asks the other windows for theirs.
interface WindowMessage {
  account: string;
  calls?: CountedCall[];
}

function onWindowMessage({ data }: MessageEvent<WindowMessage>): void {
  const known = countedCalls.get(data.account);
  if (!known) return;
  if (data.calls) data.calls.forEach((call) => known.set(call.id, call));
  else if (known.size > 0) windows?.postMessage({ account: data.account, calls: [...known.values()] });
}

function countAccount(account: string): void {
  if (countedCalls.has(account)) return;
  countedCalls.set(account, new Map());
  if (typeof BroadcastChannel === 'undefined') return;
  if (!windows) {
    windows = new BroadcastChannel('dfx.waystone.calls');
    windows.onmessage = onWindowMessage;
  }
  windows.postMessage({ account });
}

function noteCall(account: string, call: CountedCall): void {
  countedCalls.get(account)?.set(call.id, call);
  windows?.postMessage({ account, calls: [call] });
}

function countCall(account: string, kind: CountedCall['kind']): CountedCall {
  callsCounted += 1;
  const call = { id: `${PAGE_ID}-${callsCounted}`, kind, at: Date.now() };
  noteCall(account, call);
  return call;
}

// Whether wallet-api may have counted a call that failed: not without an answer (no status, or the client's 0 for a
// request the browser could not complete), and not where it refused the call before its count (401, 403) or by it (429).
function mayCount(error: unknown): boolean {
  const status = (error as { statusCode?: unknown } | null | undefined)?.statusCode;
  return typeof status === 'number' && status > 0 && ![401, 403, 429].includes(status);
}

// Sends one call and counts it, from the moment it goes out (WAYSTONE_CALL_BUDGET, used and attempts).
async function counted<T>(account: string, kind: 'read' | 'write', send: () => Promise<T>): Promise<T> {
  const call = countCall(account, kind);
  try {
    return await send();
  } catch (error) {
    if (!mayCount(error)) noteCall(account, { ...call, kind: kind === 'read' ? 'lostRead' : 'lostWrite' });
    throw error;
  }
}

type AddressRequest = Parameters<WaystoneTripleApi['waystoneLiveAddress']>[0];
type AddressAnswer = Awaited<ReturnType<WaystoneTripleApi['waystoneLiveAddress']>>;

// The last registration of each wallet account wallet-api answered, in memory only and public data only (the request names
// the public key and the address). Every view opens a wallet of its own, which registers the same address; within the hour
// such a start takes this answer instead of a live write, as long as wallet-api's account names the address
// (`sharedCalls`). After an hour it is registered again.
const keptRegistrations = new Map<string, { request: string; answer: AddressAnswer; at: number }>();

function keptRegistration(account: string): { request: string; answer: AddressAnswer } | undefined {
  const kept = keptRegistrations.get(account);
  return kept && Math.abs(Date.now() - kept.at) < WAYSTONE_CALL_BUDGET.windowMs ? kept : undefined;
}

// How long until `needed` more calls of the kinds keep to `limit` in the sliding window; 0 when they do now.
function waitForRoom(
  account: string,
  kinds: readonly CountedCall['kind'][],
  limit: number,
  needed: number,
  windowMs: number = WAYSTONE_CALL_BUDGET.windowMs,
): number {
  const now = Date.now();
  const known = countedCalls.get(account) ?? new Map<string, CountedCall>();
  const times: number[] = [];
  known.forEach((call, id) => {
    // Also a time an hour ahead, after the device's clock was set back.
    const age = Math.abs(now - call.at);
    if (age >= WAYSTONE_CALL_BUDGET.windowMs) known.delete(id);
    else if (age < windowMs && kinds.includes(call.kind)) times.push(call.at);
  });
  const tooMany = times.length + needed - limit;
  if (tooMany <= 0) return 0;
  times.sort((a, b) => a - b);
  return times[tooMany - 1] + windowMs - now;
}

// How long the app holds back a read, or the start it begins; 0 when it may go out now. The one place that decides, by the
// row of the table (WAYSTONE_CALL_BUDGET).
function holdOf(account: string, readFor: WaystoneReadFor): number {
  const { start, upTo, own } = WAYSTONE_CALLS[readFor];
  if (upTo === undefined) return 0;
  const { reads, sharedReads, ownReads, readsPerStart, quickRepeats, repeatEveryMs } = WAYSTONE_CALL_BUDGET;
  const readLimit = upTo === 'limit' ? reads : sharedReads;
  const waits = [waitForRoom(account, own ? SENT_READS : USED_READS, readLimit, start ? readsPerStart : 1)];
  if (start && keptRegistration(account) === undefined) waits.push(writeHoldOf(account, readFor));
  if (own && start) {
    waits.push(
      Math.min(waitForRoom(account, REPEATS, quickRepeats, 1), waitForRoom(account, REPEATS, 1, 1, repeatEveryMs)),
    );
  }
  if (own && !start) waits.push(waitForRoom(account, OWN_READS, ownReads, 1));
  return Math.max(...waits);
}

// Its part for the registration of a start: asked before the start where no registration is kept, and right before every
// registration, because the kept one may be gone since (`sharedCalls`).
function writeHoldOf(account: string, readFor: WaystoneReadFor): number {
  const { upTo, own } = WAYSTONE_CALLS[readFor];
  const { writes, sharedWrites } = WAYSTONE_CALL_BUDGET;
  return waitForRoom(account, own ? SENT_WRITES : USED_WRITES, upTo === 'limit' ? writes : sharedWrites, 1);
}

// The answer to a call the app holds back for `waitMs`.
const heldFor = (waitMs: number) =>
  Object.assign(refuse(READ_BUDGET), { retryAfter: Math.ceil(waitMs / 1000), waitMs });

// Marks a read, or the reads of a start, that the app makes by itself.
function markOwn(account: string, readFor: WaystoneReadFor): void {
  const { start, own } = WAYSTONE_CALLS[readFor];
  if (!own) return;
  for (let read = 0; read < (start ? WAYSTONE_CALL_BUDGET.readsPerStart : 1); read += 1) countCall(account, 'own');
  if (start) countCall(account, 'repeat');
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
 * After the confirmation the check makes a read of its own: an event that came while the user confirmed may still wait
 * for its read (the debounce of passkey-live.ts, the gap between two event reads, a running read, wallet-api's wait), and
 * an earlier `ok` would stand until then.
 */
interface NodeWatch {
  up: Promise<boolean>;
}

/** Whether an account answer names its node as answering. An answer without a node, whatever its type promises, does not. */
export function waystoneNodeUp(account: WaystoneAccount): boolean {
  return (account.node as WaystoneAccount['node'] | null | undefined)?.status === 'ok';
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
 * each called on its own object. Here every account read and live write of `account` is counted (WAYSTONE_CALL_BUDGET),
 * also those the package makes by itself, and a registration the page made within the hour is not made again
 * (`keptRegistrations`): only for exactly the same request, and only while the newest account answer, which the package
 * reads right before it, names that address. Where wallet-api holds another address or none, it is registered, but not
 * while that answer names the node as down: wallet-api refuses a registration then (503), and it would cost a live write.
 * Nor where the row of the running start (`startFor`) has no write left.
 */
function sharedCalls(
  api: unknown,
  node: NodeWatch,
  account: string,
  startFor: { current: WaystoneReadFor },
): WaystoneTripleApi | undefined {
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
  // The address the newest account answer names.
  let named: string | null | undefined;
  // Whether that answer names the node as down.
  let nodeDown = false;
  return {
    waystoneLiveAddress: async (request: AddressRequest) => {
      const asked = JSON.stringify(request);
      const kept = keptRegistration(account);
      if (named && kept?.request === asked && kept.answer.address === named) return kept.answer;
      if (nodeDown) throw refuse(NODE_UNAVAILABLE);
      const waitMs = writeHoldOf(account, startFor.current);
      if (waitMs > 0) throw heldFor(waitMs);
      const answer = ofGeneration(await counted(account, 'write', () => waystoneLiveAddress.call(client, request)));
      keptRegistrations.set(account, { request: asked, answer, at: Date.now() });
      return answer;
    },
    waystoneLiveAccount: () => {
      const read = (async () => {
        const answer = ofGeneration(await counted(account, 'read', () => waystoneLiveAccount.call(client)));
        named = answer.address;
        nodeDown = !waystoneNodeUp(answer);
        // The next start registers again, and the budget counts on it.
        if (keptRegistrations.get(account)?.answer.address !== named) keptRegistrations.delete(account);
        return answer;
      })();
      node.up = read.then(waystoneNodeUp, () => false);
      return read;
    },
    waystoneLivePrepare: async (request) =>
      ofGeneration(await counted(account, 'write', () => waystoneLivePrepare.call(client, request))),
    // Not checked here: the payment is already submitted. The package reads the answer: whatever does not show the
    // payment as queued under these rules leaves its outcome open (`waystone-live-submit-unknown`).
    waystoneLiveSubmit: (request) => counted(account, 'write', () => waystoneLiveSubmit.call(client, request)),
  };
}

// wallet-api's refusal of the registration where the account already has another stable address it does not replace
// (409; an address of an earlier generation is replaced once). The package has no code of its own for it: it answers
// `waystone-request-failed` with wallet-api's error as the `cause`, whose code names it.
//
// Four more refusals of wallet-api whose cause says more than the package's code:
// - 429 WaystoneRateLimited: the account has used its calls of the hour (`waystone-rate-limited`).
// - 409 WaystonePrepareStale (under `waystone-live-prepare-expired`): the payment was prepared before the account's
//   current address replaced an earlier one; nothing was sent, and a new payment works (`waystone-prepare-stale`).
// - 400 WaystoneKeyTypeRetired and 400 WaystoneStableAddressRequired (under `waystone-request-failed`): wallet-api
//   refused the key this wallet registered. The triple wallet sends only its triple key with `stableAddress: true`, so
//   no retry changes it (`waystone-key-refused`).
//
// GENERATION_MISSING (ofGeneration), NODE_UNAVAILABLE (requireNode) and READ_BUDGET (`account`) are the adapter's own;
// wallet-api refuses a call with the second too.
const CAUSE_CODES: Readonly<Record<string, WaystoneErrorCode>> = {
  [GENERATION_MISSING]: 'waystone-generation-unavailable',
  [NODE_UNAVAILABLE]: 'waystone-node-unavailable',
  [READ_BUDGET]: 'waystone-read-budget',
  [RATE_LIMITED]: 'waystone-rate-limited',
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

// A number of wallet-api's refusal, which the package keeps as the error's `cause`: its `retryAfter` (seconds) or its
// HTTP status; `waitMs` is the one of READ_BUDGET.
function causeNumber(error: unknown, name: 'retryAfter' | 'statusCode' | 'waitMs'): number | undefined {
  const cause = typeof error === 'object' && error !== null ? (error as { cause?: unknown }).cause : undefined;
  const value =
    typeof cause === 'object' && cause !== null ? (cause as Partial<Record<typeof name, unknown>>)[name] : undefined;
  return typeof value === 'number' ? value : undefined;
}

async function result<T>(run: () => Promise<T>): Promise<WaystoneResult<T>> {
  try {
    return { kind: 'ok', value: await run() };
  } catch (error) {
    const retryAfter = causeNumber(error, 'retryAfter');
    const code = errorCode(error);
    const statusCode = code === 'waystone-request-failed' ? causeNumber(error, 'statusCode') : undefined;
    const waitMs = code === 'waystone-read-budget' ? causeNumber(error, 'waitMs') : undefined;
    return {
      kind: 'error',
      code,
      ...(retryAfter === undefined ? {} : { retryAfter }),
      ...(statusCode === undefined ? {} : { statusCode }),
      ...(waitMs === undefined ? {} : { waitMs }),
    };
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
 * fallback. `accountId` names the wallet-api account whose calls are counted together (WAYSTONE_CALL_BUDGET); sessions
 * that do not know theirs are counted as one account, which can only hold them back earlier.
 */
export function openWaystoneWallet(options: {
  api: unknown;
  config: WaystoneConfig;
  keys: KeyRing | undefined;
  accountId?: string;
  confirm: WaystoneConfirm;
}): WaystoneOpen {
  const account = options.accountId ?? '';
  if (!waystoneEnvironmentAllowed()) return { kind: 'unavailable', reason: 'environment' };
  // wallet-api's own switch of the function and its entry of the network Waystone (`networks`): both must be on.
  if (!waystoneSwitchOn(options.config) || !isWalletNetworkEnabled(options.config, 'Waystone')) {
    return { kind: 'unavailable', reason: 'switch-off' };
  }
  if (!options.keys || options.keys.wiped) return { kind: 'unavailable', reason: 'locked' };
  const node: NodeWatch = { up: Promise.resolve(false) };
  // The row of the newest start: its registration belongs to it.
  const startFor: { current: WaystoneReadFor } = { current: 'open' };
  const calls = sharedCalls(options.api, node, account, startFor);
  if (!calls) return { kind: 'unavailable', reason: 'client' };
  countAccount(account);
  // Nothing is signed while the node does not answer: neither shown for a review, nor signed when the node went away
  // while the user confirmed, which only a read made after the confirmation tells. The package signs only after this
  // answered.
  const confirm: WaystoneConfirm = async (payment) => {
    await requireNode(node);
    const confirmation = await options.confirm(payment);
    // Its answer or refusal reaches the check through `node`; wallet-api's 429 is named as such, not as a node that is down.
    let limited: unknown;
    calls.waystoneLiveAccount().catch((error: { code?: unknown } | undefined) => {
      if (error?.code === RATE_LIMITED) limited = error;
    });
    await requireNode(node).catch((error: unknown) => {
      throw limited ?? error;
    });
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
          // Waystone wallet alone names DEV. The wallet's onchain ring never gets this list (no hosted Regtest).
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
      account: (readFor = 'user') =>
        call(async (wallet) => {
          // Checked in the same step in which the package sends the read, which counts it. `node` keeps what it knows.
          const waitMs = holdOf(account, readFor);
          if (waitMs > 0) throw Object.assign(new Error(READ_BUDGET), { cause: heldFor(waitMs) });
          if (WAYSTONE_CALLS[readFor].start) startFor.current = readFor;
          markOwn(account, readFor);
          return wallet.account();
        }),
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

/**
 * A Waystone address as the form checks it before the package decodes it: its prefix and bech32 characters. The prefix is
 * a copy of `output.addressPrefix` in harness/sources.json of waystoneinfo/waystone.info.
 */
export const WAYSTONE_DESTINATION = /^bcrt1z[02-9ac-hj-np-z]{8,}$/;

/** The smallest amount the package sends (contract v2). */
export const WAYSTONE_MIN_SATS = 1_000;
