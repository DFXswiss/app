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
 * (`waystone-request-failed`). `waitMs` is how long `waystone-read-budget`, which the app answers itself, would hold as
 * things stand: nobody waits by it, a held call listens with `whenWaystoneRoom`. `backoff`: it is held only because the
 * last reads for pushed changes got no answer, not because the hour is used up.
 */
export type WaystoneResult<T> =
  | { kind: 'ok'; value: T }
  | {
      kind: 'error';
      code: WaystoneErrorCode;
      retryAfter?: number;
      statusCode?: number;
      waitMs?: number;
      backoff?: boolean;
    };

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
 * | Call                                             | Caused by     | Calls             | Goes out up to                  | Attempts and pace                        | While it is held the user sees |
 * | ------------------------------------------------ | ------------- | ----------------- | ------------------------------- | ---------------------------------------- | ------------------------------ |
 * | `push` read for a pushed change                  | pushed change | 1 read            | 590 used reads                  | 590 pushed reads, backoff                | last state, updates delayed    |
 * | `pushStart` start while a pushed change is owed  | pushed change | 3 reads, 1 write  | 590 used reads, 113 used writes | 590 pushed reads, backoff, start pace    | updates delayed, Try again     |
 * | `open` view opens, Send, Try again               | user          | 3 reads, 1 write  | 600 used reads, 120 used writes | no bound, start pace for its one repeat  | read too often, the wait       |
 * | `user` Try again of a ready wallet               | user          | 1 read            | 600 used reads                  | no bound                                 | last state, updates delayed    |
 * | `payment` read after a payment                   | user          | 1 read            | 600 used reads                  | no bound                                 | last state, updates delayed    |
 * | prepare, 2 reads, submit                         | user          | 2 reads, 2 writes | never held by the app           | no bound                                 | wallet-api's 429, if it comes  |
 * | `startEnd` last read of a start                  | as its start  | in the start's 3  | never held by the app           | as its start                             | wallet-api's 429, if it comes  |
 * | `focus` focus or return of the tab               | app by itself | 1 read            | 590 sent reads                  | 350 own reads                            | last state, updates delayed    |
 * | `timer` fallback timer, safety poll              | app by itself | 1 read            | 590 sent reads                  | 350 own reads                            | last state, updates delayed    |
 * | `repeat` the app repeats a start, no change owed | app by itself | 3 reads, 1 write  | 590 sent reads, 113 sent writes | start pace, 20 an hour, then every 5 min | updates delayed, Try again     |
 *
 * - Calls: a start reads first, inside the package's `address()` and at its end, and writes the registration, which costs
 *   nothing where the page still holds the one of the same address (`keptRegistrations`), and is not sent while wallet-api
 *   names its node as down, which would refuse it. A start goes out only where all its calls fit. One that counted on the
 *   kept registration asks for the room of its write again right before it registers all the same (`writeHoldOf`).
 * - Used: the calls that may count at wallet-api, those it answered and those still running. Not one that ended without any
 *   answer (`mayCount`): a call lost offline never arrived, and of one that timed out the browser cannot tell. It may have
 *   arrived, but that is no proof that the hour is used up; if it has, wallet-api's own 429 is the bound, and the page shows
 *   it as such. Nor one wallet-api refused before or by its count: 401, 429, 400 `BadRequest` (the JSON types) and every 403
 *   but `WaystoneRegtestUnavailable`, which it answers after it has counted.
 * - Sent: every call, lost ones too, so that a broken network never makes the app's own work faster.
 * - 590 and 113 (`sharedReads`, `sharedWrites`) leave one start of the user and one payment, 6 reads and 3 writes, and 4
 *   calls of each kind. Those cover one read, and one registration, of each of the 4 other windows wallet-api keeps a stream
 *   for (five per account), where they run on another device or browser: what a change costs a window that is ready. They do
 *   not cover a whole start (3 reads) in all 4 at once; then wallet-api's 429 is the bound. Windows of this browser need no
 *   reserve, they share this count.
 * - Pushed reads: those of the first two rows, answered or not (`pushedReads`). Backoff: while the last of them got no answer
 *   (none at all, or a gateway's), the next one waits 0.5 s, 1, 2, 4, 8 and then 15 s after it (`unansweredMs`), at most 245
 *   an hour, however many events come; the registration of a `pushStart` likewise. Any answer of wallet-api, to whatever
 *   read, ends it, and the next change is read at once. What the user asks for has no bound on attempts.
 * - Start pace: a refused start is repeated 15 s, 30 s, 1, 2 and then 5 minutes after it ended (`startRepeatMs`). One that is
 *   owed an answer (a change, the focus, Try again) is repeated with the delays of every live read instead, 1 s to 30 s, and
 *   after 5 that registered (`quickStartRepeats`) with the same pace. So one view that nobody is owed an answer in repeats
 *   15 starts in the first hour and 12 in each later one. Over all views and windows 20 of the row `repeat` run in an hour
 *   (`quickRepeats`), further ones 5 minutes after the last, so that no view stays unstarted: at most 32.
 * - Own: the reads of the last three rows. 350 of them stop `focus` and `timer` (`ownReads`), whoever else has read. All the
 *   app does by itself is at most 350 + 32 * 3 = 446 reads and 32 writes an hour: alone it never meets a 429, and it always
 *   leaves room for pushed changes.
 * - The repeat of a refused call keeps the row of what caused it, until an answer shows; only a start of the user becomes a
 *   `repeat` after two tries, and the read after a payment `user` for one more. With an event stream too a start is a
 *   `repeat` only while no pushed change is owed: from the first event on it is a `pushStart`.
 * - What is held goes out by itself as soon as there is room (`whenWaystoneRoom`): in the moment a running call, of any view
 *   or window, turns out not to count, and else in the millisecond the oldest counted call is an hour old. Changes that came
 *   meanwhile share that one read. The event names only a kind and carries no data, so no read can be saved by it.
 */
export const WAYSTONE_CALL_BUDGET = {
  windowMs: 3_600_000,
  reads: 600,
  writes: 120,
  sharedReads: 590,
  sharedWrites: 113,
  ownReads: 350,
  pushedReads: 590,
  unansweredMs: [500, 1_000, 2_000, 4_000, 8_000, 15_000],
  readsPerStart: 3,
  startRepeatMs: [15_000, 30_000, 60_000, 120_000, 300_000],
  quickStartRepeats: 5,
  quickRepeats: 20,
} as const;

// `start`: a whole start with its registration, else one read. `upTo`: wallet-api's own limit, or the one that leaves a
// start of the user and a payment; without it the app never holds the call. `by`: whom it is made for. What the app makes
// by itself keeps to the calls sent, and what a pushed change causes has a bound on its attempts.
interface CallRule {
  start: boolean;
  upTo?: 'limit' | 'shared';
  by: 'change' | 'user' | 'app' | 'start';
}

const WAYSTONE_CALLS: Readonly<Record<WaystoneReadFor, CallRule>> = {
  push: { start: false, upTo: 'shared', by: 'change' },
  pushStart: { start: true, upTo: 'shared', by: 'change' },
  open: { start: true, upTo: 'limit', by: 'user' },
  user: { start: false, upTo: 'limit', by: 'user' },
  payment: { start: false, upTo: 'limit', by: 'user' },
  startEnd: { start: false, by: 'start' },
  focus: { start: false, upTo: 'shared', by: 'app' },
  timer: { start: false, upTo: 'shared', by: 'app' },
  repeat: { start: true, upTo: 'shared', by: 'app' },
};

// `write`: a registration, a prepare or a submit. `lostRead` and `lostWrite`: one that cannot count at wallet-api
// (`mayCount`). The others are no calls but marks beside them: `own` and `pushed` a read the app makes by itself or for a
// pushed change, `repeat` a start it repeats, `unansweredRead` and `unansweredWrite` the end of one for a pushed change
// that got no answer, `readAnswer` and `writeAnswer` the newest answer of wallet-api to this window.
interface CountedCall {
  id: string;
  kind:
    | 'read'
    | 'write'
    | 'lostRead'
    | 'lostWrite'
    | 'own'
    | 'pushed'
    | 'repeat'
    | 'unansweredRead'
    | 'unansweredWrite'
    | 'readAnswer'
    | 'writeAnswer';
  at: number;
}

const USED_READS: readonly CountedCall['kind'][] = ['read'];
const USED_WRITES: readonly CountedCall['kind'][] = ['write'];
const SENT_READS: readonly CountedCall['kind'][] = ['read', 'lostRead'];
const SENT_WRITES: readonly CountedCall['kind'][] = ['write', 'lostWrite'];
const OWN_READS: readonly CountedCall['kind'][] = ['own'];
const PUSHED_READS: readonly CountedCall['kind'][] = ['pushed'];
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
  if (data.calls) {
    data.calls.forEach((call) => known.set(call.id, call));
    wakeHeld(data.account);
  } else if (known.size > 0) windows?.postMessage({ account: data.account, calls: [...known.values()] });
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
  wakeHeld(account);
}

function countCall(account: string, kind: CountedCall['kind']): CountedCall {
  callsCounted += 1;
  const call = { id: `${PAGE_ID}-${callsCounted}`, kind, at: Date.now() };
  noteCall(account, call);
  return call;
}

// Whether wallet-api may have counted a call that failed: not without an answer (no status, or the client's 0 for a
// request the browser could not complete), and not where it refused the call before its count or by it. It checks the
// session and the switches (401, 403), then the JSON types (400 `BadRequest`), then counts (429), and only after that its
// regtest (403 `WaystoneRegtestUnavailable`): admitWaystone in its src/waystone/waystone-regtest.controller.ts.
function mayCount(error: unknown): boolean {
  const { statusCode, code } = (error ?? {}) as { statusCode?: unknown; code?: unknown };
  if (typeof statusCode !== 'number' || statusCode <= 0) return false;
  if (statusCode === 400) return code !== 'BadRequest';
  if (statusCode === 403) return code === 'WaystoneRegtestUnavailable';
  return statusCode !== 401 && statusCode !== 429;
}

// Whether wallet-api itself answered a call that failed: not where nothing came back or the request timed out (408), and
// of a 5xx only with a code of its own; without one it is the gateway's.
function wasAnswered(error: unknown): boolean {
  const { statusCode, code } = (error ?? {}) as { statusCode?: unknown; code?: unknown };
  if (typeof statusCode !== 'number' || statusCode <= 0 || statusCode === 408) return false;
  return statusCode < 500 || (typeof code === 'string' && code.startsWith('Waystone'));
}

// Sends one call and counts it, from the moment it goes out (WAYSTONE_CALL_BUDGET, used and sent). `pushed`: for a pushed
// change, which waits longer while its calls get no answer.
async function counted<T>(
  account: string,
  kind: 'read' | 'write',
  pushed: boolean,
  send: () => Promise<T>,
): Promise<T> {
  const call = countCall(account, kind);
  // One mark per window: only the newest answer matters.
  const answered = () => noteCall(account, { id: `${PAGE_ID}-${kind}`, kind: `${kind}Answer`, at: Date.now() });
  try {
    const answer = await send();
    answered();
    return answer;
  } catch (error) {
    if (!mayCount(error)) noteCall(account, { ...call, kind: kind === 'read' ? 'lostRead' : 'lostWrite' });
    if (wasAnswered(error)) answered();
    else if (pushed) countCall(account, kind === 'read' ? 'unansweredRead' : 'unansweredWrite');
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

/** A start the page repeats: how many it has repeated before, and whether somebody is owed its answer. */
interface StartRepeat {
  earlier: number;
  asked: boolean;
}

// How long the app holds back a read, or the start it begins; 0 when it may go out now. The one place that decides, by the
// row of the table (WAYSTONE_CALL_BUDGET). `registers`: a start that was held right before its registration, which needs
// the room of its write whatever registration is kept.
function holdOf(account: string, readFor: WaystoneReadFor, registers = false): number {
  const { start, upTo, by } = WAYSTONE_CALLS[readFor];
  if (upTo === undefined) return 0;
  const { reads, sharedReads, ownReads, pushedReads, readsPerStart, quickRepeats, startRepeatMs } =
    WAYSTONE_CALL_BUDGET;
  const needed = start ? readsPerStart : 1;
  const readLimit = upTo === 'limit' ? reads : sharedReads;
  const waits = [waitForRoom(account, by === 'app' ? SENT_READS : USED_READS, readLimit, needed)];
  if (registers || (start && keptRegistration(account) === undefined)) waits.push(writeHoldOf(account, readFor));
  if (by === 'app' && start) {
    const slowest = startRepeatMs[startRepeatMs.length - 1];
    waits.push(Math.min(waitForRoom(account, REPEATS, quickRepeats, 1), waitForRoom(account, REPEATS, 1, 1, slowest)));
  }
  if (by === 'app' && !start) waits.push(waitForRoom(account, OWN_READS, ownReads, 1));
  if (by === 'change') {
    waits.push(waitForRoom(account, PUSHED_READS, pushedReads, needed), backoffOf(account, readFor));
  }
  return Math.max(...waits);
}

// Its part for the pace of a repeated start: how long after the refusal it is due. Whether there is room for it then, the
// start asks itself.
function repeatDue({ earlier, asked }: StartRepeat): number {
  const { startRepeatMs, quickStartRepeats } = WAYSTONE_CALL_BUDGET;
  const step = asked ? earlier - quickStartRepeats : earlier;
  return step < 0 ? 0 : startRepeatMs[Math.min(step, startRepeatMs.length - 1)];
}

// Its part for a pushed change whose last calls got no answer since wallet-api's newest one.
function backoffOf(account: string, readFor: WaystoneReadFor): number {
  const { start, by } = WAYSTONE_CALLS[readFor];
  if (by !== 'change') return 0;
  const calls = [...(countedCalls.get(account)?.values() ?? [])];
  const after = (lost: CountedCall['kind'], answer: CountedCall['kind']): number => {
    const times = (kind: CountedCall['kind']) => calls.filter((call) => call.kind === kind).map((call) => call.at);
    const answered = Math.max(0, ...times(answer));
    const since = times(lost).filter((at) => at > answered);
    if (since.length === 0) return 0;
    const { unansweredMs } = WAYSTONE_CALL_BUDGET;
    const step = unansweredMs[Math.min(since.length, unansweredMs.length) - 1];
    // Never longer than the step, also after the device's clock was set back.
    return Math.max(0, Math.min(step, Math.max(...since) + step - Date.now()));
  };
  return Math.max(after('unansweredRead', 'readAnswer'), start ? after('unansweredWrite', 'writeAnswer') : 0);
}

// Its part for the registration of a start: asked before the start where no registration is kept, and right before every
// registration, because the kept one may be gone since (`sharedCalls`).
function writeHoldOf(account: string, readFor: WaystoneReadFor): number {
  const { upTo, by } = WAYSTONE_CALLS[readFor];
  const { writes, sharedWrites } = WAYSTONE_CALL_BUDGET;
  return waitForRoom(account, by === 'app' ? SENT_WRITES : USED_WRITES, upTo === 'limit' ? writes : sharedWrites, 1);
}

// What waits for room, by wallet account, and the one timer of each account. Everything that may free room ends in
// `wakeHeld`: a call that changes its kind, here (`noteCall`) or in another window (`onWindowMessage`), a registration that
// is kept from now on, and the timer, set to the next moment in which one of them may go out as things stand.
interface HeldCall {
  hold: () => number;
  run: () => void;
}

const heldCalls = new Map<string, { waiting: Set<HeldCall>; timer?: ReturnType<typeof setTimeout> }>();

function wakeHeld(account: string): void {
  const held = heldCalls.get(account);
  if (!held) return;
  for (const call of [...held.waiting]) {
    // One that ran may have ended the wait of another.
    if (!held.waiting.has(call) || call.hold() > 0) continue;
    held.waiting.delete(call);
    call.run();
  }
  clearTimeout(held.timer);
  if (held.waiting.size === 0) return;
  held.timer = setTimeout(() => wakeHeld(account), Math.min(...[...held.waiting].map((call) => call.hold())));
}

/**
 * Runs `run` once, as soon as the table at WAYSTONE_CALL_BUDGET lets a call of the row `readFor` go out: at once where it
 * does now, else in the moment the count changes so, whatever changed it. Every wait for the budget is one of these; no
 * place reckons its own. With `repeat` it waits for the pace of a repeated start alone, from now on; `notBefore`
 * (Date.now()) is a wait wallet-api named. Returns the end of the wait.
 */
export function whenWaystoneRoom(
  accountId: string | undefined,
  readFor: WaystoneReadFor,
  run: () => void,
  options: { registers?: boolean; repeat?: StartRepeat; notBefore?: number } = {},
): () => void {
  const account = accountId ?? '';
  const { registers, repeat, notBefore = 0 } = options;
  const due = repeat ? Date.now() + repeatDue(repeat) : 0;
  const call: HeldCall = {
    hold: () => Math.max(0, due - Date.now(), notBefore - Date.now(), repeat ? 0 : holdOf(account, readFor, registers)),
    run,
  };
  const held = heldCalls.get(account) ?? { waiting: new Set<HeldCall>() };
  heldCalls.set(account, held);
  held.waiting.add(call);
  wakeHeld(account);
  return () => {
    held.waiting.delete(call);
    if (held.waiting.size === 0) clearTimeout(held.timer);
  };
}

// The answer to a call the app holds back for `waitMs`.
const heldFor = (waitMs: number, backoff = false) =>
  Object.assign(refuse(READ_BUDGET), { retryAfter: Math.ceil(waitMs / 1000), waitMs, backoff });

// Marks a read, or the reads of a start, that the app makes by itself or for a pushed change.
function markReads(account: string, readFor: WaystoneReadFor): void {
  const { start, by } = WAYSTONE_CALLS[readFor];
  if (by !== 'app' && by !== 'change') return;
  const kind = by === 'app' ? 'own' : 'pushed';
  for (let read = 0; read < (start ? WAYSTONE_CALL_BUDGET.readsPerStart : 1); read += 1) countCall(account, kind);
  if (by === 'app' && start) countCall(account, 'repeat');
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
 * Nor where the row of the running start (`running.start`) has no write left. `running.read` is the row of the newest read
 * the page asked for, or of the start it belongs to.
 */
function sharedCalls(
  api: unknown,
  node: NodeWatch,
  account: string,
  running: { start: WaystoneReadFor; read: WaystoneReadFor },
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
  const pushed = (readFor: WaystoneReadFor) => WAYSTONE_CALLS[readFor].by === 'change';
  return {
    waystoneLiveAddress: async (request: AddressRequest) => {
      const asked = JSON.stringify(request);
      const kept = keptRegistration(account);
      if (named && kept?.request === asked && kept.answer.address === named) return kept.answer;
      if (nodeDown) throw refuse(NODE_UNAVAILABLE);
      const waitMs = writeHoldOf(account, running.start);
      if (waitMs > 0) throw heldFor(waitMs);
      const answer = ofGeneration(
        await counted(account, 'write', pushed(running.start), () => waystoneLiveAddress.call(client, request)),
      );
      keptRegistrations.set(account, { request: asked, answer, at: Date.now() });
      // A held start may need no write any more.
      wakeHeld(account);
      return answer;
    },
    waystoneLiveAccount: () => {
      const read = (async () => {
        const answer = ofGeneration(
          await counted(account, 'read', pushed(running.read), () => waystoneLiveAccount.call(client)),
        );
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
      ofGeneration(await counted(account, 'write', false, () => waystoneLivePrepare.call(client, request))),
    // Not checked here: the payment is already submitted. The package reads the answer: whatever does not show the
    // payment as queued under these rules leaves its outcome open (`waystone-live-submit-unknown`).
    waystoneLiveSubmit: (request) => counted(account, 'write', false, () => waystoneLiveSubmit.call(client, request)),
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
    const backoff = waitMs !== undefined && (error as { cause: { backoff: boolean } }).cause.backoff;
    return {
      kind: 'error',
      code,
      ...(retryAfter === undefined ? {} : { retryAfter }),
      ...(statusCode === undefined ? {} : { statusCode }),
      ...(waitMs === undefined ? {} : { waitMs }),
      ...(backoff ? { backoff } : {}),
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
  // The row of the newest start, whose registration belongs to it, and the one of the newest read.
  const running: { start: WaystoneReadFor; read: WaystoneReadFor } = { start: 'open', read: 'open' };
  const calls = sharedCalls(options.api, node, account, running);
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
          if (waitMs > 0) {
            const cause = heldFor(waitMs, waitMs === backoffOf(account, readFor));
            throw Object.assign(new Error(READ_BUDGET), { cause });
          }
          if (WAYSTONE_CALLS[readFor].start) running.start = readFor;
          // The last read of a start stays one of its start.
          if (readFor !== 'startEnd') running.read = readFor;
          markReads(account, readFor);
          return wallet.account();
        }),
      send: (request) =>
        call((wallet) => {
          running.read = 'payment';
          return wallet.send(request);
        }),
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
