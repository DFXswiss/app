import {
  DfxHttpClient,
  isConfirmationKeyMissing,
  WalletApi,
  type WalletDisplayCurrency,
  type WalletEvmNetworkId,
  type WalletEvmPayment,
  type WalletNetworkMode,
  type WalletOpenCryptoPayPayment,
  type WalletSessionReloadSecret,
  type WalletSubmitConfirmation,
  type WalletTransactionConfirmation,
  type WalletUltraDescriptorProof,
} from '@dfx.swiss/core';
import {
  BitcoinSend,
  createDefaultKeyValueStore,
  CredentialCache,
  emailPasswordConfirmer,
  emailSparkSendConfirmer,
  emailEvmConfirmer,
  EmailPasswordWallet,
  type EmailWalletSignIn,
  EvmSend,
  fetchSparkLnurlInvoice,
  fetchSparkLnurlPayRequest,
  forgetSparkSendRecords,
  IMPORT_SEND_SCAN,
  ImportedWallets,
  KeyRing,
  LIGHTNING_ADDRESS_DOMAINS,
  lightningAddressOf,
  MultisigSend,
  openCryptoPayRecoveryApi,
  openCryptoPaySendApi,
  openCryptoPaySendParams,
  PasskeyCeremonies,
  PasswordWallet,
  RP_IDS,
  SparkDeviceSession,
  sparkNetworkOf,
  WalletApiAuth,
  rpIdFor,
  walletApiBitcoinNetwork,
  WalletManagement,
  type KeyValueStore,
  type BeforeSignCheck,
  type BitcoinSendKeyOptions,
  type ConfirmableBitcoinPayment,
  type ConfirmableEvmPayment,
  type EvmTransactionConfirmer,
  type OpenCryptoPayRecoveryOptions,
  type OpenCryptoPaySendOptions,
  type OpenedImportedWallet,
  type PreparedSparkConfirmation,
  type TransactionConfirmer,
  type SparkLnurlPayRequest,
} from '@dfx.swiss/wallet';
import { Api } from '../../../config/api';
import { FeatureFlags } from '../../../config/feature-flags';
import {
  answeredReceiveIndex,
  bitcoinBlockchain,
  RECEIVE_PENDING,
  receiveAddress,
  type PasskeyBitcoinNetwork,
  type ShownHistoryRow,
} from './passkey-bitcoin';
import { credentialBytes } from './passkey-bytes';
import {
  browserStorage,
  credentialCacheStorageKey,
  dropLegacyArchives,
  dropLegacyCredentialEntries,
  moveCredentialEntries,
} from './passkey-cache-legacy';
import { estimatedEvmPayment } from './passkey-evm-estimate';
import { PASSKEY_SEED_MISMATCH, walletEnvForHost } from './passkey-host';
import {
  readLightningAddress,
  type LightningAddressSource,
  type LightningAddressState,
} from './passkey-lightning-address';
import { forgetWalletCurrency, isWalletCurrency, noteWalletCurrency } from './passkey-price';
import { isOnline } from './passkey-offline';
import {
  getOpenPasskey,
  sameSession,
  subscribeOpenPasskey,
  updateOpenPasskey,
  whenSessionMayEnd,
  type OpenPasskey,
} from './passkey-session';
import {
  confirmEvmTransactionWithPasskey,
  confirmTransactionWithPasskey,
  forgetTransactionConfirmationState,
  transactionConfirmationOn,
  transactionGateFeatureOff,
  type TransactionGateAuth,
} from './passkey-transaction-gate';
import { EMAIL_LOGIN_FEATURE, isLoadedWalletFeatureEnabled, loadWalletFeatures } from './passkey-wallet-features';
import { requestConfirmationPassword } from './passkey-confirm-request';
import { markPasswordConfirmation, passkeyErrorCode, passkeyPasswordWrong } from './passkey-error-text';
import { forgetWalletLabels } from './passkey-wallet-labels';
import { lnurlDirectGet } from './passkey-lnurl-direct';
import type { SparkLnurlDevice } from './passkey-spark-device-lnurl';
import type { WalletSelector, WalletSlotKey } from './passkey-wallet-management';

// What WalletApiAuth.login() and register() hand back (WalletApiAuthResult). Taking the session fields
// from the SDK type makes a shape change in the package a compile error here instead of a silent
// undefined at runtime.
type WalletApiAuthResult = Awaited<ReturnType<WalletApiAuth['login']>> | Awaited<ReturnType<WalletApiAuth['register']>>;
// The slot key (unlocked login of a passkey with PRF) comes with the further wallets' types; the imported seeds use the
// same key.
type ImportedWalletsSession = ConstructorParameters<typeof ImportedWallets>[1];
type WalletApiLogin = Pick<WalletApiAuthResult, 'token' | 'accountId' | 'keys' | 'state'> & { slotKey?: WalletSlotKey };

// GET /v1/wallet/seed: how the account protects its seed (`prf` or `password`) and the stored ciphertext, null until
// a password account stored its seed.
export type WalletSeedState = Awaited<ReturnType<PasswordWallet['state']>>;

// wallet-api answers register/finish and authenticate/finish with only the session token and the account
// id; it does not name the passkey that opened the session. @dfx.swiss/wallet names it in `credentialId` of
// its result (the passkey it used in the ceremony), and the session keeps it: the passkey confirmation of a
// transaction is pinned to it. A result without a non-empty credentialId opens the session without one;
// revoke and the recovery-word export then pass no id and the SDK pins the only allowed (revoke) or only
// active (export) credential, and while wallet-api has its transaction confirmation on, the transaction gate refuses
// every payment (transactionGate).
function credentialIdOf(result: WalletApiAuthResult): string | undefined {
  const id: unknown = 'credentialId' in result ? result.credentialId : undefined;
  return typeof id === 'string' && id ? id : undefined;
}

function credentialBytesOf(session: OpenPasskey): Uint8Array | undefined {
  return session.credentialId ? credentialBytes(session.credentialId) : undefined;
}

const CREDENTIAL_CACHE_PREFIX = 'dfx.wallet.credentials.v1';

// Where a password wallet stays unlocked on this device: the package's IndexedDB store (an in-memory store where the
// browser has no IndexedDB). It holds the non-extractable data key of the wallet seed with its expiry, never the
// password, the password key, the seed or key bytes. One store per tab, made on first use. The same store keeps the
// open session for a reload (passkey-reload.ts): its token and, for a PRF wallet, its words encrypted under a
// non-extractable key of that session.
let deviceStore: KeyValueStore | undefined;

function passwordDeviceStore(): KeyValueStore {
  deviceStore ??= createDefaultKeyValueStore();
  return deviceStore;
}

// Removes the device's records of the Lightning payments of every wallet (`forgetSparkSendRecords` of the package):
// at the sign-out and when another passkey is used on this device, not at the idle lock (the same wallet resumes
// after it). A failure leaves the records to their own end, a week after the last activity.
export function forgetSparkPayments(): Promise<void> {
  return forgetSparkSendRecords(passwordDeviceStore()).catch(() => undefined);
}

// How long a password wallet stays unlocked on this device after the password was entered: the longest time the
// package allows (its DEVICE_UNLOCK_MAX_DAYS; rememberOnDevice refuses more). Opening it from the device still needs
// the passkey sign-in of the account first.
export const PASSWORD_DEVICE_UNLOCK_DAYS = 7;

// The confirmation gate of BitcoinSend for an e-mail session: the package's `emailPasswordConfirmer` (packages#356). It
// gets the prepared payment (`ConfirmableBitcoinPayment`) and answers the `confirmation` wallet-api checks at submit.
export type BitcoinConfirmer = ReturnType<typeof emailPasswordConfirmer>;

// Every send the wallet client builds: a passkey session's confirms with its passkey (WalletTransactionConfirmation),
// an e-mail session's with its password (WalletEmailTransactionConfirmation). wallet-api takes either at submit, so the
// app holds every send as one type, on @dfx.swiss/core's union of both (WalletSubmitConfirmation).
export type WalletBitcoinSend = BitcoinSend<WalletSubmitConfirmation>;

// The gate every send carries: the passkey ceremony of a passkey session, the password of an e-mail session.
type SendGate = { confirmTransaction: TransactionConfirmer<WalletSubmitConfirmation> };

// The payments on the EVM networks, in the same type of confirmation. Only the calls the app uses: each payment is
// prepared, checked, reviewed, confirmed, signed and submitted inside one call of the package.
export type WalletEvmSend = Pick<
  EvmSend<WalletSubmitConfirmation>,
  'account' | 'send' | 'speedUp' | 'cancelPayment' | 'submit' | 'outcome' | 'release'
>;

// What the package's password gates of an e-mail session take: the prompt is the app's.
type PasswordGateInput = {
  api: WalletApi;
  wallet: PasswordWallet;
  token: string;
  askPassword: () => Promise<string>;
};
type PasswordConfirmerOf<P> = (
  input: PasswordGateInput,
) => (payment: P) => Promise<WalletSubmitConfirmation | undefined>;

// The e-mail sign-in was asked for while wallet-api does not offer it: a mistake of the caller, never shown on a screen.
export const EMAIL_LOGIN_SWITCHED_OFF = 'The e-mail sign-in is switched off';

// The new sign-in of a payment confirmation reached another account than the open one: refused like wallet-api refuses a
// wrong address or password (401 EmailLoginFailed), so the prompt shows "The e-mail address or the password is not
// correct." and asks again.
function otherAccountRefusal(): Error {
  return Object.assign(new Error('EmailLoginFailed'), { statusCode: 401, code: 'EmailLoginFailed' });
}

// The refusal of the e-mail gate while the state of wallet-api's feature cannot be read (the gate fails closed): a text
// that names no passkey (an e-mail account has none), without a code, so the screen shows it itself
// (PASSKEY_APP_ERROR_TEXTS). Every other failure of an e-mail session's confirmation is marked
// (markPasswordConfirmation), so a code whose text speaks of the passkey reads without it. The text stands here as this
// module throws it; passkey-error-text.ts repeats it (PASSKEY_ERROR_PASSWORD_CONFIRMATION_UNAVAILABLE) and a test pins
// both.
export const PASSWORD_CONFIRMATION_UNAVAILABLE =
  'The payment cannot be confirmed right now. Nothing was sent. Please try again in a moment.';

// The send of a 2-of-3 multisig wallet of own keys (/wallet/ultra), with the gate of either session kind.
export type WalletMultisigSend = MultisigSend<WalletSubmitConfirmation>;

// One payment of such a wallet. A BitBox02 keeps a request on its screen for as long as it likes, so this send holds no
// lock off: `ended` aborts and the send rejects at once with `sign-check-refused` when its session ends, when the browser
// goes offline or on `end()`. `release` stops following the session once the payment is over.
export interface MultisigPayment {
  sender: WalletMultisigSend;
  ended: AbortSignal;
  // Whether the lock, a sign-out or the lost internet ended this send, and not the view that called `end()`.
  readonly closed: boolean;
  // Whether its session is open and the browser online now: `ended` stops what runs, and a retry begins after it.
  readonly open: boolean;
  end(): void;
  release(): void;
}

function passwordConfirmationUnavailable(): Error {
  return new Error(PASSWORD_CONFIRMATION_UNAVAILABLE);
}

type DiagnosticPayload = Parameters<WalletApi['diagnostics']>[0];
export type BitcoinSendParams = Parameters<BitcoinSend['send']>[0];
// A check between the confirmation and the signature: only exactly `true` signs (gatedSend).
export type BitcoinSignCheck = BeforeSignCheck;
export type BitcoinSendConfirm = NonNullable<Parameters<BitcoinSend['send']>[1]>;
// What BitcoinSend hands to confirm(): the wallet-api prepare response plus the verified summary.
export type PreparedBitcoinSend = Parameters<BitcoinSendConfirm>[0];
// What a BitcoinSubmitError keeps after a failed submit: its code and the payment to submit() again.
export interface BitcoinSubmitFailure {
  code: 'submit-unknown' | 'submit-refused';
  prepared: PreparedBitcoinSend;
  signed: Parameters<BitcoinSend['submit']>[1];
  /** wallet-api's refusal, when it sent one: show `userMessage`; submit again only when `retryable`. */
  refusal?: { userMessage: string; retryable: boolean };
  /**
   * The confirmation the payment was signed after (wallet-api transactionPasskeyConfirmation): the passkey assertion of a
   * passkey session or the password signature of an e-mail session; a retry sends it again.
   */
  confirmation?: WalletSubmitConfirmation;
}

// What the Spark session reads from GET /v1/wallet/config: the family switch and the network wallet-api's sync service
// runs on (`sparkNetwork`; absent means mainnet).
export interface SparkSessionConfig {
  families: { spark?: boolean };
  sparkNetwork?: unknown;
}

// wallet-api sits behind front-api at <api>/v1/wallet/*. The client carries no DFX customer token:
// WalletApi keeps the wallet session token itself and sends nothing on the public routes.
// The one DfxHttpClient of the wallet, on the versioned DFX API URL (wallet-api sits below <api>/v1/wallet/).
function walletHttp() {
  return new DfxHttpClient({ apiUrl: `${Api.url.replace(/\/$/, '')}/${Api.version}` });
}

export function createWalletApi(): WalletApi {
  return new WalletApi(walletHttp());
}

// The wallet-api of the Spark session (sparkSession): while the browser is offline every call fails here, like a
// request DfxHttpClient could not send (`statusCode` 0, `Network error: …`), and nothing leaves the device. Going
// offline shows the desk's offline view, which unmounts the Spark scope; its `disconnect`, like the package's own pause
// for offline, ends the session at wallet-api (`DELETE /v1/wallet/spark/session`), which the offline view must not send.
// The end fails here, the package takes that as done, and wallet-api ends a session it no longer sees by itself; online
// again the scope announces a new session.
export function offlineGuardedApi(api: WalletApi, online: () => boolean = () => navigator.onLine !== false): WalletApi {
  return new Proxy(api, {
    get(target, property, receiver) {
      const value = Reflect.get(target, property, receiver);
      if (typeof value !== 'function') return value;
      return (...args: unknown[]) =>
        online()
          ? value.apply(target, args)
          : Promise.reject(Object.assign(new Error('Network error: the device is offline'), { statusCode: 0 }));
    },
  });
}

// The display currency of the account (wallet-api feature walletSettings): CHF, EUR or USD, CHF until it is changed.
// With the switch walletExpertMode also the account's Expert mode and its network mode (DFXswiss/wallet-api#232); an older
// wallet-api answers neither, which counts as Expert mode off and Mainnet (passkey-network-mode.ts).
export interface WalletDataSettings {
  currency: string;
  expertMode?: boolean;
  networkMode?: string;
}

// Notes the display currency of a settings answer for the pages of the session, while that session is still open, and
// hands the answer on as it is.
async function notingCurrency<T>(session: OpenPasskey, asked: Promise<T>): Promise<T> {
  const settings = await asked;
  const answer: unknown = settings;
  const currency = (answer as { currency?: unknown } | undefined)?.currency;
  if (isWalletCurrency(currency) && getOpenPasskey()?.token === session.token) {
    noteWalletCurrency(session.token, currency);
  }
  return settings;
}

// The newest reload of the prices or of the balances an account asked wallet-api for; both times are ISO 8601, null while
// there is none.
export interface ReloadProgress {
  requestedAt: string | null;
  doneAt: string | null;
}

// One request of a wallet-api route of the switch walletDataCentral, with the wallet session token.
type WalletDataRequest = { url: string; method: 'GET' | 'POST'; data?: unknown };

// The wallet-api routes of the switch walletDataCentral (DFXswiss/wallet-api#145) for which the pinned @dfx.swiss/core
// has no WalletApi method yet; DFXswiss/packages#334 adds `walletSettings`, `saveWalletSettings` and `renameWallet`.
// Until a release of it is pinned they go through the same DfxHttpClient on the same versioned URL that WalletApi uses,
// with the wallet session token and only below `wallet/` (a declared deviation of the wallet client rule in the pull
// request); then they move to those WalletApi methods and this goes away.
//   GET  wallet/settings              -> { currency, expertMode?, networkMode? }   403 WalletFeatureDisabled,
//        429 WalletSettingsRateLimited. It stays here although WalletApi.walletSettings exists: that method fills an
//        answer without expertMode with false (normalizeWalletSettings), and the wallet must tell such an answer (a
//        wallet-api before DFXswiss/wallet-api#232, which cannot store the mode) from Expert mode off.
// The saves of the settings use WalletApi.saveWalletSettings (DFXswiss/packages#393): only the fields named, 400
// CurrencyInvalid, ExpertModeInvalid, NetworkModeInvalid, NetworkModeRequiresExpertMode, SettingsEmpty.
//   POST wallet/wallets/:id/name { name: string | null } -> the wallet   400 WalletNameInvalid, 404 WalletNotFound,
//        409 WalletNameNotSupported, 403 WalletFeatureDisabled
//
// The reload of the prices (DFXswiss/wallet-api#476,docs/asset-prices.md "Reload"), for which the pinned package has no
// method either, goes the same way until it has one:
//   POST wallet/prices/reload (no body) -> 202 { requestedAt, doneAt: null }: asks wallet-api for a fresh comparison of
//        the prices with their source   401, 429 PriceReloadRateLimited, 404 from a wallet-api without the route
//   GET  wallet/prices/reload -> { requestedAt, doneAt }: the newest reload of the account; `doneAt` is null while it runs
// The reload of the balances of the account (DFXswiss/wallet-api#480, README "Reload of the balances") has the same form:
//   POST wallet/balances/reload (no body) -> 202 { requestedAt, doneAt: null }: asks wallet-api for a fresh comparison of
//        the balances with their source   401, 429 BalanceReloadRateLimited, 404 from a wallet-api without the route
//   GET  wallet/balances/reload -> { requestedAt, doneAt }. `doneAt` does not say that every balance is fresh: a source
//        that cannot be asked, as Spark without a session of the device, is left out. The position says what is current.
export function walletDataRoutes() {
  const http = walletHttp();
  const call = <T>(token: string, request: WalletDataRequest): Promise<T> => http.request<T>({ ...request, token });
  return {
    reloadPrices: (token: string) => call<ReloadProgress>(token, { url: 'wallet/prices/reload', method: 'POST' }),
    priceReload: (token: string) => call<ReloadProgress>(token, { url: 'wallet/prices/reload', method: 'GET' }),
    reloadBalances: (token: string) => call<ReloadProgress>(token, { url: 'wallet/balances/reload', method: 'POST' }),
    balanceReload: (token: string) => call<ReloadProgress>(token, { url: 'wallet/balances/reload', method: 'GET' }),
    settings: (token: string) => call<WalletDataSettings>(token, { url: 'wallet/settings', method: 'GET' }),
    rename: (token: string, id: string, name: string | null) =>
      call<unknown>(token, { url: `wallet/wallets/${encodeURIComponent(id)}/name`, method: 'POST', data: { name } }),
  };
}

// The comparison of the Spark wallet with the Spark network (DFXswiss/wallet-api#444), for which @dfx.swiss/core has no
// WalletApi method yet; DFXswiss/packages has to add `sparkRefresh`, and the fields `refresh` and `wallet.incoming` to
// WalletSparkState and to useSparkWallet. Until a release with them is pinned it goes through the same DfxHttpClient on
// the same versioned URL that WalletApi uses, with the wallet session token and only below `wallet/` (a declared
// deviation of the wallet client rule in the pull request), and passkey-spark-refresh.ts reads the two fields from the
// state; then it moves to that WalletApi method and this goes away.
//   POST wallet/spark/refresh (no body) -> 202 { refresh: { id, status, requestedAt, finishedAt, errorCode }, joined }
//        at once, the comparison runs outside the request   404 from an older wallet-api, 409 while wallet-api does not
//        know the device's Spark session, 429 SparkRefreshRateLimited with retryAfter
export function requestSparkRefresh(token: string): Promise<unknown> {
  return walletHttp().request<unknown>({ url: 'wallet/spark/refresh', method: 'POST', token });
}

// What the reload entry (passkey-reload.ts) needs to be written and removed, without the whole client: the device store,
// the sign-out of a session (`POST wallet/logout`) and the session's reload secret (`POST wallet/session/reload-secret`,
// wallet-api switch `sessionReloadSecret`), which passkey-reload.ts holds in memory only, and until when a password
// account stays unlocked on this device ("Keep the wallet unlocked"), read from the device store without a request.
//
// The activity signal (`POST wallet/session/activity`, SEC-260, wallet-api README "What counts as use"): sent when a
// sign-in opens the wallet and after activity of the user (passkey-reload.ts), it is the only request besides the sign-in
// that keeps the session's reload secret and password seed within wallet-api's idle limit. The pinned @dfx.swiss/core has no WalletApi method for it, so it goes through
// the same DfxHttpClient on the same versioned URL, with the session token and below `wallet/`, like walletDataRoutes.
export function reloadDevice(): {
  store: KeyValueStore;
  logout: (token: string) => Promise<void>;
  activity: (token: string) => Promise<unknown>;
  reloadSecret: (token: string) => Promise<WalletSessionReloadSecret>;
  deviceUnlockUntil: (token: string, accountId: string) => Promise<Date | undefined>;
} {
  return {
    store: passwordDeviceStore(),
    logout: (token: string) => whenSessionMayEnd(token, () => createWalletApi().logout(token)),
    activity: (token: string) =>
      walletHttp().request<unknown>({ url: 'wallet/session/activity', method: 'POST', token }),
    reloadSecret: (token: string) => createWalletApi().sessionReloadSecret(token),
    deviceUnlockUntil: (token: string, accountId: string) => {
      const env = walletEnvForHost(window.location.hostname);
      return new PasswordWallet(
        { api: createWalletApi(), bitcoinNetwork: walletApiBitcoinNetwork(env), env },
        { token, walletAccountId: accountId },
      ).deviceUnlockUntil(passwordDeviceStore());
    },
  };
}

// Switch walletExpertMode, Testnet: Bitcoin Testnet (Mutinynet) of the session's own seed, the sibling key ring of the
// session's ring (KeyRing.withBitcoinNetwork, DFXswiss/packages#393). It is bound to that ring: locking the wallet wipes
// it, and a wiped sibling is made anew. One per ring, so its addresses are registered once.
const mutinynetRings = new WeakMap<KeyRing, KeyRing>();
const mutinynetRegistered = new WeakSet<KeyRing>();

export function mutinynetRing(keys: KeyRing): KeyRing {
  const known = mutinynetRings.get(keys);
  if (known && !known.wiped) return known;
  const ring = keys.withBitcoinNetwork('mutinynet');
  mutinynetRings.set(keys, ring);
  return ring;
}

// What the Testnet of the wallet shows of Mutinynet: the receive address wallet-api names (its gap-limit scan, the
// address this device derives at that index), the balance in sats and its transactions for the common history of
// Testnet (absent from an answer without them).
export interface MutinynetAccount {
  address: string;
  balanceSats: number;
  history?: ShownHistoryRow[];
}

// Where wallet-api does not answer Mutinynet (404 EsploraNotConfigured, a wallet-api before DFXswiss/wallet-api#232) or
// has the Bitcoin family off (403 WalletFamilyDisabled) or the network BitcoinMutinynet off (403 WalletNetworkDisabled,
// DFXswiss/wallet-api#233): Mutinynet is not available for this wallet.
const MUTINYNET_UNAVAILABLE: readonly string[] = [
  'EsploraNotConfigured',
  'WalletFamilyDisabled',
  'WalletNetworkDisabled',
];

// The app's check between the passkey confirmation and the signature (`beforeSign` of BitcoinSend, DFXswiss/packages#405):
// the package awaits it after the review and the passkey ceremony and signs only when it answers exactly `true`; anything
// else signs nothing, releases the prepared transaction and throws `sign-check-refused`. The ceremony can take long, and
// meanwhile the wallet can be locked (a lock that holds no payment off, such as the one of a page the browser keeps in
// its back/forward cache, or the idle lock during a cancellation), signed out, or another session opened. That is what
// this device knows without a request and without deciding anything of wallet-api's: the check answers `true` only
// while the session the send was built for is still the open one of this tab and the key ring that signs is not wiped.
// Whether the prepare changed the package checks on its own (`prepare-changed`), and whether the payment can still be sent
// wallet-api decides, never this device's clock: a prepared payment has no time limit.
function openSessionCheck(session: OpenPasskey, keys: KeyRing): BeforeSignCheck {
  return () => isStillOpen(session, keys);
}

function isStillOpen(session: OpenPasskey, keys: KeyRing): boolean {
  return !keys.wiped && sameSession(getOpenPasskey(), session);
}

// The EVM payments of an open wallet, one object per key ring: it has the prepared payment between the review and the
// submit, so the lock and the sign-out can end it (WalletClient.evmSend).
const evmSends = new WeakMap<KeyRing, WalletEvmSend>();

type UnconfirmedFailure = {
  code?: unknown;
  prepared?: { prepare?: { prepareId?: unknown } };
  refusal?: { code?: unknown } | null;
};

// The prepared payment of a confirmation that ended without a payment. When wallet-api refuses a confirmation
// (`TransactionConfirmationInvalid`), for example because it ran out during the signature, the package asks the person
// for a new one, once (DFXswiss/packages#451), and keeps the signed payment whatever comes of it: the new one is
// declined or fails (`confirmation-failed`), or wallet-api refuses it as well (`submit-refused`). Nothing was sent in
// either case. Undefined for every other failure, above all for an unknown outcome (`submit-unknown`).
function unconfirmedPrepareId(error: unknown): string | undefined {
  const failure = error as UnconfirmedFailure | null | undefined;
  const isUnconfirmed =
    failure?.code === 'confirmation-failed' ||
    (failure?.code === 'submit-refused' && failure.refusal?.code === 'TransactionConfirmationInvalid');
  const prepareId = isUnconfirmed ? failure.prepared?.prepare?.prepareId : undefined;
  return typeof prepareId === 'string' ? prepareId : undefined;
}

type PreparedReview = { prepare: { prepareId: string } };

// The package also keeps a payment that wallet-api refused before the signature with a refusal that passes: 409
// `PaymentUnresolved` (another payment of the account is still being sent) and 409 `AccountSyncPending` (an address of
// this payment is not synced yet). A submit that failed has a code of its own, so nothing signed is released here.
// `shown` is the payment the review showed: the `prepareId` of `PaymentUnresolved` names the other payment, which must
// never be released.
const KEPT_BEFORE_SIGNATURE: unknown[] = ['PaymentUnresolved', 'AccountSyncPending'];

function keptPrepareId(error: unknown, shown: PreparedReview | undefined): string | undefined {
  return KEPT_BEFORE_SIGNATURE.includes((error as { code?: unknown } | null | undefined)?.code)
    ? shown?.prepare.prepareId
    : undefined;
}

type ReviewedPayment = (
  what: unknown,
  confirm: (prepared: PreparedReview) => unknown,
  ...options: unknown[]
) => Promise<unknown>;

// Gives such a payment up, so a confirmation that did not count ends the same way whether it was the first or the
// second, and no payment stays prepared behind a page that ended it: the payment is released on wallet-api, its coins
// are free, and the person starts over. A release that fails changes nothing for the person: the payment is never
// submitted, and the next prepare takes its place.
// The package submits through the public `submit` of the instance. Inside a payment a refused confirmation there is not
// the end yet, because the package still asks for the new one; a `submit` the app calls itself (Try again of a kept
// payment) asks for none, so its refusal gives the payment up.
function giveUpUnsent(send: WalletBitcoinSend): void {
  const methods = send as unknown as Record<string, ReviewedPayment>;
  let paying = 0;
  const giveUp = async (prepareId: string | undefined): Promise<void> => {
    if (prepareId !== undefined) await send.cancel(prepareId).catch(() => undefined);
  };
  for (const name of ['send', 'cancelPayment', 'speedUp']) {
    const run = methods[name];
    methods[name] = async (what, confirm, ...options) => {
      let shown: PreparedReview | undefined;
      const review = (prepared: PreparedReview) => {
        shown = prepared;
        return confirm(prepared);
      };
      paying += 1;
      try {
        return await run.call(send, what, review, ...options);
      } catch (error) {
        await giveUp(unconfirmedPrepareId(error) ?? keptPrepareId(error, shown));
        throw error;
      } finally {
        paying -= 1;
      }
    };
  }
  const submit = send.submit.bind(send);
  send.submit = (async (...args: Parameters<WalletBitcoinSend['submit']>) => {
    try {
      return await submit(...args);
    } catch (error) {
      if (paying === 0) await giveUp(unconfirmedPrepareId(error));
      throw error;
    }
  }) as WalletBitcoinSend['submit'];
}

export function createWalletClient() {
  const env = walletEnvForHost(window.location.hostname);
  const api = createWalletApi();
  // The RP ID every ceremony of this page uses (PasskeyCeremonies asks rpIdFor too): `localhost` for a STG or DEV
  // build served from localhost, the environment's app host otherwise. A STG or DEV build on localhost shares that RP ID
  // with the loc app on the same address but not its wallet-api, so its cache gets a key of its own.
  const rpId = rpIdFor(env, window.location.hostname);
  const cachePrefix = rpId === RP_IDS[env] ? CREDENTIAL_CACHE_PREFIX : `${CREDENTIAL_CACHE_PREFIX}.${env}`;
  // Before that, such a build kept its cache under the key of the environment's app host; those entries move over.
  if (cachePrefix !== CREDENTIAL_CACHE_PREFIX) {
    moveCredentialEntries(
      browserStorage(),
      credentialCacheStorageKey(CREDENTIAL_CACHE_PREFIX, RP_IDS[env]),
      credentialCacheStorageKey(cachePrefix, rpId),
    );
  }
  // Switch walletDataCentral (owner decision of 2026-12-12): wallet names and the display currency live on wallet-api,
  // and the archived copies of the earlier app's passkey entries are not kept. Every wallet screen builds its client
  // here before it reads anything, so what an earlier build kept on this device is deleted first, not uploaded: the
  // names of watch-only wallets, the display currency and every `<credential key>.legacy-<timestamp>` copy. Off,
  // everything stays as it was.
  const dataCentral = FeatureFlags.walletDataCentral;
  if (dataCentral) {
    forgetWalletLabels();
    forgetWalletCurrency();
    dropLegacyArchives(browserStorage(), CREDENTIAL_CACHE_PREFIX);
  }
  // Entries the earlier backend-passkey app left under the same key break registration; they go first. With the switch
  // on they are dropped without a copy.
  dropLegacyCredentialEntries(browserStorage(), credentialCacheStorageKey(cachePrefix, rpId), Date.now, !dataCentral);
  const cache = new CredentialCache(undefined, cachePrefix, rpId);
  // Given up for good by cancelCeremony: from then on this client opens no passkey prompt, also not one whose
  // wallet-api request (the challenge) or whose create() of a registration was still running then. The ceremonies get
  // the browser's navigator.credentials through this gate; a browser without it keeps the package's own fallback.
  let givenUp = false;
  const browserCredentials: CredentialsContainer | undefined = window.navigator.credentials;
  const refuseGivenUp = (): Promise<never> =>
    Promise.reject(new DOMException('The passkey ceremony was given up', 'AbortError'));
  const ceremonies =
    typeof browserCredentials?.create === 'function' && typeof browserCredentials?.get === 'function'
      ? new PasskeyCeremonies(env, {
          create: (options) =>
            givenUp ? refuseGivenUp() : (browserCredentials.create(options) as Promise<PublicKeyCredential | null>),
          get: (options) =>
            givenUp ? refuseGivenUp() : (browserCredentials.get(options) as Promise<PublicKeyCredential | null>),
        })
      : new PasskeyCeremonies(env);
  const auth = new WalletApiAuth({ api, ceremonies, env, cache });
  const bitcoinNetwork: PasskeyBitcoinNetwork = walletApiBitcoinNetwork(env);
  const ultraBlockchain = bitcoinBlockchain(bitcoinNetwork);

  // Further wallets of the account (wallet-api walletManagement), only while the switch is on: off, nothing is built and
  // no request of it is sent. Keys and recovery words are encrypted with the session's slot key in memory only: the PRF
  // key of the passkey, or the key of the password (CONTRIBUTING.md, password wallets are equal to PRF wallets). A
  // session without that key (a password wallet opened with the key this device kept) adds watch-only wallets; a key
  // or recovery words then fail with `wallet-locked`. The wallets belong to the account wallet-api names; a session
  // without one gets none.
  function walletManagement(
    token: string,
    accountId: string | undefined,
    slotKey: () => WalletSlotKey | undefined,
  ): { wallets?: WalletManagement } {
    if (!FeatureFlags.walletManagement || !accountId) return {};
    return {
      wallets: new WalletManagement(
        { api, blockchain: bitcoinBlockchain(bitcoinNetwork), bitcoinNetwork, env },
        { token, walletAccountId: accountId, slotKey: slotKey() },
      ),
    };
  }

  // The imported seeds of a session (M-03 part B), in memory only. The slot key is the passkey's second PRF output for an
  // account with PRF, and the password key (`PasswordWallet.slotKey()`, a `passphrase` slot) for a password account:
  // both open the same feature (CONTRIBUTING.md, "Password wallets are equal to PRF wallets").
  function importedWallets(
    token: string,
    walletAccountId: ImportedWalletsSession['walletAccountId'],
    slotKey: ImportedWalletsSession['slotKey'],
  ): ImportedWallets {
    return new ImportedWallets(
      { api, blockchain: bitcoinBlockchain(bitcoinNetwork), bitcoinNetwork, env },
      { token, walletAccountId, slotKey },
    );
  }

  // The passkey gate of every transaction (passkey-transaction-gate.ts): BitcoinSend runs it after the final review and
  // before it signs. Its only switch is wallet-api's feature transactionPasskeyConfirmation, which the gate reads when
  // the payment reaches it (the state of the last wallet config this tab saw, else GET /v1/wallet/config; a config that
  // cannot be read signs nothing). Off, it answers no confirmation and the payment goes as before, with no further
  // request. On, the ceremony is the session's passkey, for a PRF wallet and a password wallet alike; no PRF output is
  // asked and no password. The ceremony is pinned to the passkey that opened the session. A session that does not know
  // it (kept over a reload by an earlier version) refuses every payment while the feature is on, with a text that says
  // how to open the wallet again. An e-mail session has no passkey (owner decision of 2026-12-15): it never reaches the
  // ceremony and confirms with its wallet password instead (emailTransactionGate), on the same feature state.
  function transactionGate(session: OpenPasskey): SendGate {
    if (session.email) {
      return {
        confirmTransaction: emailTransactionGate<ConfirmableBitcoinPayment>(session, session.email, (input) =>
          emailPasswordConfirmer(input),
        ),
      };
    }
    const gateAuth = passkeyGate(session, (payment: ConfirmableBitcoinPayment, credentialId) =>
      auth.transactionConfirmation(session.token, payment, credentialId),
    );
    return { confirmTransaction: (payment) => confirmTransactionWithPasskey(gateAuth, payment) };
  }

  // What the passkey gate needs of a session, with the ceremony of the payment's kind (Bitcoin or EVM).
  function passkeyGate<P>(
    session: OpenPasskey,
    ceremony: (payment: P, credentialId: Uint8Array) => Promise<WalletTransactionConfirmation>,
  ): TransactionGateAuth<P> {
    const credentialId = credentialBytesOf(session);
    return {
      featureOn: () => transactionConfirmationOn(session.token, () => api.config()),
      forgetFeature: () => forgetTransactionConfirmationState(session.token),
      ...(credentialId ? { confirmTransaction: (payment: P) => ceremony(payment, credentialId) } : {}),
    };
  }

  // The same gate for a payment on an EVM network: the session's passkey, or the wallet password of an e-mail session, on
  // the same feature state. The confirmation is bound to the signing hash of the transaction this device checked.
  function evmTransactionGate(session: OpenPasskey): EvmTransactionConfirmer<WalletSubmitConfirmation> {
    if (session.email) {
      return emailTransactionGate<ConfirmableEvmPayment>(session, session.email, (input) => emailEvmConfirmer(input));
    }
    const gateAuth = passkeyGate(session, (payment: ConfirmableEvmPayment, credentialId) =>
      auth.evmTransactionConfirmation(session.token, payment, credentialId),
    );
    return (payment) => confirmEvmTransactionWithPasskey(gateAuth, payment);
  }

  // After a failed payment. A submit wallet-api refuses with TransactionConfirmationRequired was signed while this tab
  // took the feature for off: the state is forgotten, so the next payment reads the config again and confirms. An e-mail
  // session has no passkey: wallet-api's refusals of the confirmation read without it (owner decision of 2026-12-15); a
  // passkey session keeps their texts.
  function notePaymentFailure(session: OpenPasskey, error: unknown): void {
    const refusal = (error as { refusal?: { code?: unknown } | null } | null)?.refusal;
    if (refusal?.code === 'TransactionConfirmationRequired') forgetTransactionConfirmationState(session.token);
    if (session.email) markPasswordConfirmation(error);
  }

  // The wallet-api of EvmSend: a payment, a speed-up and a cancellation that wallet-api answers as `estimating` are
  // answered here once wallet-api's live event has ended the estimate (passkey-evm-estimate.ts), so EvmSend never asks for
  // it in a loop. Everything else is the same WalletApi.
  function estimatedEvmApi(token: string, ended: AbortSignal): WalletApi {
    const estimated = (network: WalletEvmNetworkId, prepare: () => Promise<WalletEvmPayment>) =>
      estimatedEvmPayment(
        {
          prepare,
          read: (prepareId) => api.evmPayment(network, prepareId, token),
          release: (prepareId) => api.evmCancelPrepare(network, prepareId, token),
        },
        ended,
      );
    const evmApi = Object.create(api) as WalletApi;
    evmApi.evmPrepare = (network, request) => estimated(network, () => api.evmPrepare(network, request, token));
    evmApi.evmPrepareSpeedUp = (network, prepareId, request) =>
      estimated(network, () => api.evmPrepareSpeedUp(network, prepareId, request, token));
    evmApi.evmPrepareCancel = (network, prepareId) =>
      estimated(network, () => api.evmPrepareCancel(network, prepareId, token));
    return evmApi;
  }

  // The EVM payments of an open wallet, whose address the page has confirmed before it asks for an account or a payment
  // (passkey-evm-registration.ts). EvmSend carries the gate like every BitcoinSend. It has no check before the
  // signature of its own; instead it ends the calls that have not started their submit (`end`), at once and with their
  // prepared payment released, when the session is no longer the open one of this tab or its keys are wiped (the lock, the
  // sign-out, another sign-in): what openSessionCheck asks for a Bitcoin payment. Its prepares answer once wallet-api has
  // ended the estimate (estimatedEvmApi).
  function openEvmSend(session: OpenPasskey, keys: KeyRing): WalletEvmSend {
    const known = evmSends.get(keys);
    if (known) return known;
    const ended = new AbortController();
    const evm = new EvmSend<WalletSubmitConfirmation>({
      api: estimatedEvmApi(session.token, ended.signal),
      keys,
      env,
      token: session.token,
      confirmTransaction: evmTransactionGate(session),
    });
    const noted = async <T>(payment: Promise<T>): Promise<T> => {
      try {
        return await payment;
      } catch (error) {
        notePaymentFailure(session, error);
        throw error;
      }
    };
    const unsubscribe = subscribeOpenPasskey(() => {
      if (isStillOpen(session, keys)) return;
      unsubscribe();
      evmSends.delete(keys);
      evm.end();
      // After `end`: EvmSend releases what a prepare still answers.
      ended.abort();
    });
    const send: WalletEvmSend = {
      account: (network) => evm.account(network),
      send: (params, confirm) => noted(evm.send(params, confirm)),
      speedUp: (params, confirm) => noted(evm.speedUp(params, confirm)),
      cancelPayment: (params, confirm) => noted(evm.cancelPayment(params, confirm)),
      submit: (signed, options) => noted(evm.submit(signed, options)),
      outcome: (params) => evm.outcome(params),
      release: (network, prepareId) => evm.release(network, prepareId),
    };
    evmSends.set(keys, send);
    return send;
  }

  // Every BitcoinSend of a session carries the gate. A submit wallet-api refuses with TransactionConfirmationRequired
  // was signed while this tab took the feature for off: the state is forgotten, so the next payment reads the config
  // again and confirms. Nothing was queued (the package released the payment); the refusal stands for this one.
  // It carries the app's check before the signature as well (openSessionCheck), for a send of the desk, a sale, the
  // cancellation of a payment and a send of an imported wallet alike.
  // `further`: a check of the caller for the same moment, asked only while the session check answers `true`. The payment
  // of a swap asks there whether its order still holds (wallet-swap-bitcoin.ts): the confirmation can outlast the order.
  function gatedSend(
    session: OpenPasskey,
    options: Omit<BitcoinSendKeyOptions, 'confirmTransaction' | 'beforeSign'>,
    further?: BeforeSignCheck,
  ): WalletBitcoinSend {
    const open = openSessionCheck(session, options.keys);
    const beforeSign: BeforeSignCheck = further
      ? async (...args: Parameters<BeforeSignCheck>) =>
          (await open(...args)) === true && (await further(...args)) === true
      : open;
    const send = new BitcoinSend<WalletSubmitConfirmation>({
      ...options,
      ...transactionGate(session),
      beforeSign,
    });
    const submit = send.submit.bind(send);
    send.submit = (async (...args: Parameters<WalletBitcoinSend['submit']>) => {
      try {
        return await submit(...args);
      } catch (error) {
        notePaymentFailure(session, error);
        throw error;
      }
    }) as WalletBitcoinSend['submit'];
    giveUpUnsent(send);
    return send;
  }

  // A password session opened with the key this device kept holds no password key: neither its imported seeds nor the
  // keys and recovery words of its further wallets open. The password entered on either screen (the imports screen,
  // openImportsWithPassword, or the wallets sheet, passwordWallets) brings the key back for both, so the password is
  // entered once. Each side applies only to the session that is still open, and only where the key is still missing.
  function shareKeyWithWallets(session: OpenPasskey, key: WalletSlotKey): void {
    const open = getOpenPasskey();
    if (!open || !sameSession(open, session) || !open.wallets || !open.walletsWithoutKey) return;
    const previous = open.wallets;
    const { wallets } = walletManagement(session.token, session.accountId, () => key);
    // The switch is read again: off since, the session keeps what it holds.
    if (!wallets) return;
    updateOpenPasskey(session, { wallets, walletsWithoutKey: false });
    previous.wipe();
  }

  // The send of a 2-of-3 wallet of own keys. It carries the gate of every send and the app's check before each signature
  // (the open session, a key ring that is not wiped, the internet), and reads a refused submit as gatedSend does.
  function multisigSend(session: OpenPasskey): MultisigPayment {
    const open = () => sameSession(getOpenPasskey(), session) && session.keys?.wiped !== true && isOnline();
    const sender = new MultisigSend<WalletSubmitConfirmation>({
      api,
      token: session.token,
      bitcoinNetwork,
      gate: { env },
      ...transactionGate(session),
      beforeSign: open,
    });
    const submit = sender.submit.bind(sender);
    sender.submit = async (...args: Parameters<WalletMultisigSend['submit']>) => {
      try {
        return await submit(...args);
      } catch (error) {
        const refusal = (error as { refusal?: { code?: unknown } } | null)?.refusal;
        if (refusal?.code === 'TransactionConfirmationRequired') forgetTransactionConfirmationState(session.token);
        if (session.email) markPasswordConfirmation(error);
        throw error;
      }
    };
    const ended = new AbortController();
    let closed = false;
    const end = (gone = false) => {
      // The first end counts. A view that goes with the session can call it before this send heard of the lock.
      if (!ended.signal.aborted) closed = gone || !open();
      ended.abort();
      sender.end();
    };
    const follow = () => {
      if (!open()) end();
    };
    const unsubscribe = subscribeOpenPasskey(follow);
    const offline = () => end(true);
    window.addEventListener('offline', offline);
    follow();
    return {
      sender,
      ended: ended.signal,
      get closed() {
        return closed;
      },
      get open() {
        return open();
      },
      end: () => end(),
      release: () => {
        unsubscribe();
        window.removeEventListener('offline', offline);
      },
    };
  }

  function shareKeyWithImports(session: OpenPasskey, key: WalletSlotKey): void {
    const open = getOpenPasskey();
    if (!FeatureFlags.walletSeedImport || !open || !sameSession(open, session) || open.imports) return;
    updateOpenPasskey(session, { imports: importedWallets(session.token, accountIdOf(session), key) });
  }

  // Only an `unlocked` result opens the wallet: the SDK hands back keys also for a seed mismatch (the account holds
  // addresses of another seed) and for the other states, and those keys are wiped here, never kept. A `locked`
  // session (a passkey without PRF) keeps its token and account: a password account opens with its password.
  function open(result: WalletApiAuthResult): OpenPasskey {
    const credentialId = credentialIdOf(result);
    const session: WalletApiLogin = result;
    if (typeof session.token !== 'string' || !session.token) {
      session.keys?.wipe();
      throw new Error('wallet-api returned no session token');
    }
    const accountId = typeof session.accountId === 'string' && session.accountId ? session.accountId : undefined;
    if (session.state !== 'unlocked') {
      session.keys?.wipe();
      if (session.state === 'seed-mismatch') {
        // The session never opens a wallet and the caller never sees it, so wallet-api ends it right away (a failure
        // leaves its 12-hour lifetime).
        api.logout(session.token).catch(() => undefined);
        throw new Error(PASSKEY_SEED_MISMATCH);
      }
      // A locked session (a passkey without PRF) has no slot key yet: a password account gets its imported wallets once
      // its password opens the wallet (openWithPassword).
      return { token: session.token, credentialId, accountId, bitcoinNetwork };
    }
    // Imported seeds (M-03 part B, switch walletSeedImport): opened with the slot key of this passkey's second PRF
    // output, in memory only. Off, nothing is built and no request of it is sent.
    const imports = FeatureFlags.walletSeedImport
      ? importedWallets(session.token, session.accountId, session.slotKey)
      : undefined;
    return {
      token: session.token,
      credentialId,
      accountId,
      keys: session.keys,
      bitcoinNetwork,
      ...(imports ? { imports } : {}),
      // A login's slot key is a passkey slot key, which names its passkey (the type also allows a passphrase key).
      slotCredentialId: (session.slotKey as { credentialId?: string } | undefined)?.credentialId,
      ...walletManagement(session.token, accountId, () => session.slotKey),
    };
  }

  // The password wallet of a session: its seed is a ciphertext on wallet-api that only this device opens with the
  // password. The package draws, encrypts, stores and opens it; this app only passes the password through.
  function passwordWallet(session: OpenPasskey, walletApi: WalletApi = api): PasswordWallet {
    return new PasswordWallet(
      { api: walletApi, bitcoinNetwork, env },
      { token: session.token, walletAccountId: accountIdOf(session) },
    );
  }

  // The seed state `seedState` read for a session, kept until the device unlock of the same sign-in uses it: the login
  // reads the state and then opens a kept password wallet from the device, and both read `GET wallet/seed`. Read twice,
  // every load of a kept password wallet spent two of wallet-api's 30 seed reads per account and hour, so the password
  // step showed after about 15 reloads (DFXswiss/app#2088). The state is used once and only by the next device unlock of
  // that session; every other read goes to wallet-api.
  const seedStates = new WeakMap<OpenPasskey, WalletSeedState>();

  // A session without an account id throws at once, as before.
  function readSeedState(session: OpenPasskey): Promise<WalletSeedState> {
    const wallet = passwordWallet(session);
    return wallet.state().then((state) => {
      seedStates.set(session, state);
      return state;
    });
  }

  // The wallet api of a device unlock: its first `GET wallet/seed` answers the state the sign-in just read, if any; every
  // later one (a password entered for the further wallets, say) asks wallet-api again.
  function deviceUnlockApi(session: OpenPasskey): WalletApi {
    let known = seedStates.get(session);
    seedStates.delete(session);
    if (!known) return api;
    const once = Object.create(api) as WalletApi;
    once.walletSeed = (token: string) => {
      const state = known;
      known = undefined;
      return state ? Promise.resolve(state) : api.walletSeed(token);
    };
    return once;
  }

  // The wallet account of a password session; the password wallet and its imported seeds are bound to it.
  function accountIdOf(session: OpenPasskey): string {
    if (!session.accountId) throw new Error('wallet-api returned no account id');
    return session.accountId;
  }

  // Registers the addresses of the families GET /v1/wallet/config enables; nothing else is derived. A Spark address
  // is stored with the proof of its identity, which names the session's account, while wallet-api has the spark family
  // on (the app has no switch of its own for Spark: owner rule of 2026-12-15). `families` can only narrow them. Resolves
  // with the package's list of the account's addresses, which holds the address asked for where wallet-api's answer named
  // none: what wallet-api has stored says `storedAddresses`.
  function syncRing(session: OpenPasskey, keys: KeyRing, families?: Parameters<WalletApiAuth['syncAddresses']>[2]) {
    return auth.syncAddresses(session.token, keys, families, session.accountId);
  }

  // Registers the addresses of a ring the password wallet opened, held to what a PRF login gets (CONTRIBUTING.md,
  // "Password wallets are equal to PRF wallets"). First the seed check, as the PRF login of the package runs it before
  // anything is registered: the account's addresses are read and a stored address of another seed is a seed mismatch;
  // every family is narrowed off, so nothing is registered in this step. A failure here (a seed mismatch, or addresses
  // that cannot be read, so the seed is not checked) wipes the ring and drops the data key, and so does a seed mismatch
  // in the registration that follows. Any other failure of the registration (a Spark identity proof wallet-api
  // refuses, say) is what the package returns as `addressSyncError` for a PRF login: the wallet opens, and the desk's
  // own address sync of the opened keys tries again and shows the error (passkey-desk.tsx). The session itself stays
  // the caller's, which holds it as its locked session: the login screen ends it on wallet-api when it never opens the
  // wallet (connect-passkey.tsx).
  async function syncPasswordRing(session: OpenPasskey, wallet: PasswordWallet, keys: KeyRing): Promise<void> {
    const refuse = (error: unknown): never => {
      keys.wipe();
      wallet.lock();
      if ((error as { code?: unknown })?.code === 'seed-mismatch') throw new Error(PASSKEY_SEED_MISMATCH);
      throw error;
    };
    await auth
      .syncAddresses(session.token, keys, { bitcoin: false, spark: false, evm: false }, session.accountId)
      .catch(refuse);
    try {
      await syncRing(session, keys);
    } catch (error) {
      if ((error as { code?: unknown })?.code === 'seed-mismatch') refuse(error);
    }
  }

  // Opens the wallet with the key ring the password wallet returned after the password was entered. The password
  // wallet stays with the session so the lock can drop its data key. With `remember`, the data key then stays on this
  // device for PASSWORD_DEVICE_UNLOCK_DAYS days; a store that refuses it leaves the wallet open, and the next sign-in
  // asks for the password again.
  // An e-mail account brings the password wallet its sign-in unlocked (`wallet`); every other caller gets a new one.
  async function openWithPassword(
    session: OpenPasskey,
    remember: boolean,
    action: (wallet: PasswordWallet) => Promise<KeyRing>,
    wallet: PasswordWallet = passwordWallet(session),
  ): Promise<OpenPasskey> {
    const keys = await action(wallet);
    await syncPasswordRing(session, wallet, keys);
    const store = passwordDeviceStore();
    if (remember) {
      await wallet.rememberOnDevice({ store, days: PASSWORD_DEVICE_UNLOCK_DAYS }).catch(() => undefined);
    } else {
      await wallet.forgetOnDevice(store).catch(() => undefined);
    }
    // The password key opens the imported seeds and the further wallets as the passkey's slot key does after a PRF
    // sign-in.
    return {
      ...session,
      keys,
      password: wallet,
      ...(FeatureFlags.walletSeedImport
        ? { imports: importedWallets(session.token, accountIdOf(session), wallet.slotKey()) }
        : {}),
      ...walletManagement(session.token, session.accountId, () => wallet.slotKey()),
    };
  }

  // Opens a password wallet with the data key this device kept (rememberOnDevice), without the password. Runs only
  // after the passkey sign-in of the account; undefined when there is no usable entry (none, ended, another seed).
  // The device keeps no password key, so the session carries no imported seeds: their screen asks for the password
  // (openImportsWithPassword).
  async function openFromDevice(session: OpenPasskey): Promise<OpenPasskey | undefined> {
    const wallet = passwordWallet(session, deviceUnlockApi(session));
    const keys = await wallet.unlockOnDevice(passwordDeviceStore());
    if (!keys) return undefined;
    await syncPasswordRing(session, wallet, keys);
    // The key this device kept opens the seed, not the password key: the further wallets come without it, and the
    // session says so (`walletsWithoutKey`), so the wallets sheet asks for the password instead of showing the names of
    // keys and recovery words as not readable.
    const further = walletManagement(session.token, session.accountId, () => wallet.slotKey());
    return {
      ...session,
      keys,
      password: wallet,
      ...further,
      ...(further.wallets && wallet.slotKey() === undefined ? { walletsWithoutKey: true } : {}),
    };
  }

  // The further wallets of a password session after its password changed: they held the old password key and drop it
  // (`wipe`), so no key or recovery words stay encrypted under the old password. The package's password wallet keeps the
  // key of the new password while it is unlocked (`slotKey()` returns it), so the new further wallets take that key. Only
  // a session whose password wallet holds no key (opened with the key this device kept) gets further wallets without one
  // (`walletsWithoutKey`). When the session is no longer the open one, the new wallets are wiped as well.
  function renewWalletsAfterChange(session: OpenPasskey, password: PasswordWallet): void {
    if (!session.wallets) return;
    session.wallets.wipe();
    const { wallets } = walletManagement(session.token, session.accountId, () => password.slotKey());
    if (!wallets) return;
    const walletsWithoutKey = password.slotKey() === undefined;
    if (!updateOpenPasskey(session, { wallets, walletsWithoutKey })) wallets.wipe();
  }

  // The account of an e-mail address and a password (wallet-api feature emailPasswordLogin): no passkey. The package
  // (EmailPasswordWallet) derives the login proof and the seed's password key from the password on this device
  // (Argon2id, then HKDF for the proof), sends wallet-api only the proof, and opens or sets up the seed with the existing
  // PasswordWallet. This app passes the e-mail address and the password through and keeps neither: the address stays in
  // the tab's memory with the open session (`email`), the password nowhere.
  // While wallet-api's config does not name the feature as on (not loaded yet, failed, absent, off), or the app's
  // password wallet it builds on is off, nothing of it is built and no request goes to the e-mail routes. A config that is
  // not in yet (a first load that failed, or one still on its way) is awaited once before the refusal, so a call never
  // refuses only because the screen asked before wallet-api answered.
  async function emailWallet(): Promise<EmailPasswordWallet> {
    if (!FeatureFlags.passwordWallet) throw new Error(EMAIL_LOGIN_SWITCHED_OFF);
    if (!isLoadedWalletFeatureEnabled(EMAIL_LOGIN_FEATURE)) await loadWalletFeatures();
    if (!isLoadedWalletFeatureEnabled(EMAIL_LOGIN_FEATURE) || !FeatureFlags.passwordWallet) {
      throw new Error(EMAIL_LOGIN_SWITCHED_OFF);
    }
    return new EmailPasswordWallet({ api, bitcoinNetwork, env });
  }

  // Opens the session an e-mail sign-in brought, like a password wallet after its password: the addresses of its ring are
  // registered (WalletApiAuth.syncAddresses; a stored address of another seed is a seed mismatch), the data key stays on
  // this device with `remember`, and the password key opens the imported seeds and the further wallets. A session that
  // does not open (a seed mismatch, the network) ends on wallet-api at once: the screen never saw it.
  async function openEmailSession(
    signedIn: EmailWalletSignIn,
    address: string,
    remember: boolean,
  ): Promise<OpenPasskey> {
    const session: OpenPasskey = {
      token: signedIn.token,
      accountId: signedIn.accountId,
      bitcoinNetwork,
      email: { address },
    };
    try {
      return await openWithPassword(session, remember, () => Promise.resolve(signedIn.keys), signedIn.wallet);
    } catch (error) {
      signedIn.keys.wipe();
      signedIn.wallet.lock();
      api.logout(signedIn.token).catch(() => undefined);
      throw error;
    }
  }

  // wallet-api holds no confirmation key of an account from before the key existed (409 ConfirmationKeyMissing): a new
  // sign-in sends it. The prompt asks for the password (and the address, which a session a reload reopened does not
  // know); a wrong one is asked again with wallet-api's refusal. The extra session ends at once. A sign-in into another
  // account (an address typed after a reload that is not this wallet's) sends that account's key, never this one's: it
  // ends as well and the prompt asks again as for a wrong password, so the payment is never confirmed with another
  // account's password. Answers the password, which then confirms the payment without a second prompt.
  async function signInForConfirmationKey(session: OpenPasskey, email: { address?: string }): Promise<string> {
    let refusal: unknown;
    for (;;) {
      const answer = await requestConfirmationPassword({ error: refusal, askAddress: email.address === undefined });
      const address = (answer.address ?? email.address) as string;
      let signedIn: EmailWalletSignIn;
      try {
        const wallet = await emailWallet();
        signedIn = await wallet.login({ email: address, password: answer.password });
      } catch (error) {
        if (passkeyErrorCode(error) !== 'EmailLoginFailed' && !passkeyPasswordWrong(error)) throw error;
        refusal = error;
        continue;
      }
      signedIn.keys.wipe();
      signedIn.wallet.lock();
      api.logout(signedIn.token).catch(() => undefined);
      if (signedIn.accountId !== session.accountId) {
        refusal = otherAccountRefusal();
        continue;
      }
      return answer.password;
    }
  }

  // The confirmation of one payment by an e-mail session (wallet-api#176, packages#358, packages#356): the package's
  // `emailPasswordConfirmer` begins the confirmation (`confirm/begin`), asks the wallet password through the prompt of
  // passkey-confirm-password.tsx, checks it against the seed's password slot on this device, signs the challenge with the
  // key it derives from the password and answers `{ challengeId, signature }`. The package asks once per run: a wrong
  // password rejects the run (`slot-auth-failed`) with nothing signed, and the run starts again with a new challenge and a
  // prompt that shows the refusal. A cancelled prompt rejects (`send-cancelled`): BitcoinSend releases the prepared
  // payment. On 409 ConfirmationKeyMissing the account signs in again (signInForConfirmationKey), once per payment, and
  // the run starts again with the password just entered. `confirmerOf` builds the package's confirmer of the payment's
  // kind: `emailPasswordConfirmer` for Bitcoin, `emailEvmConfirmer` for an EVM network.
  function emailConfirmation<P>(
    session: OpenPasskey,
    email: { address?: string },
    wallet: PasswordWallet,
    confirmerOf: PasswordConfirmerOf<P>,
  ): (payment: P) => Promise<WalletSubmitConfirmation | undefined> {
    return async (payment) => {
      let refusal: unknown;
      // A password entered for this payment already (the sign-in above), used once without asking again.
      let known: string | undefined;
      const askPassword = async (): Promise<string> => {
        if (known !== undefined) {
          const password = known;
          known = undefined;
          return password;
        }
        return (await requestConfirmationPassword({ error: refusal })).password;
      };
      let signedInAgain = false;
      for (;;) {
        try {
          return await confirmerOf({ api, wallet, token: session.token, askPassword })(payment);
        } catch (error) {
          if (passkeyPasswordWrong(error)) {
            refusal = error;
            continue;
          }
          if (!isConfirmationKeyMissing(error) || signedInAgain) throw error;
          signedInAgain = true;
          refusal = undefined;
          known = await signInForConfirmationKey(session, email);
        }
      }
    };
  }

  // The confirmation of a Lightning send by an e-mail session (packages' emailSparkSendConfirmer), as for a Bitcoin
  // payment: the package begins the confirmation of the send before the user is asked, the confirming click asks the
  // wallet password through the prompt of passkey-confirm-password.tsx, the password is checked against the seed's
  // password slot on this device (a wrong one asks again with the refusal shown; a cancelled prompt ends the send
  // unsigned), and its key signs the challenge bound to the send. On 409 ConfirmationKeyMissing at the begin nothing is
  // asked: the begin answers a confirmation whose confirming click signs the account in again
  // (signInForConfirmationKey) and runs the begin again; the password entered for that sign-in then confirms the send
  // without a second prompt. A refresh of the challenge while the confirm step shows runs the begin again and asks
  // nothing either: the password is asked only by the confirming click (CONTRIBUTING.md, the passkey confirmation of a
  // Lightning payment).
  function sparkEmailConfirmer(session: OpenPasskey, email: { address?: string }, wallet: PasswordWallet) {
    return async (
      send: Parameters<ReturnType<typeof emailSparkSendConfirmer>>[0],
    ): Promise<PreparedSparkConfirmation | undefined> => {
      // A password entered for this send already (the sign-in below), used once without asking again.
      let known: string | undefined;
      const askPassword = async (): Promise<string> => {
        if (known !== undefined) {
          const password = known;
          known = undefined;
          return password;
        }
        let refusal: unknown;
        for (;;) {
          const { password } = await requestConfirmationPassword({ error: refusal });
          try {
            await wallet.slotKeyFromPassword(password);
            return password;
          } catch (error) {
            if (!passkeyPasswordWrong(error)) throw error;
            refusal = error;
          }
        }
      };
      const confirmer = emailSparkSendConfirmer({ api, wallet, token: session.token, askPassword });
      try {
        return await confirmer(send);
      } catch (error) {
        if (!isConfirmationKeyMissing(error)) throw error;
        return {
          // It holds no challenge that could run out: the begin in the click fetches a new one.
          expiresAt: Number.POSITIVE_INFINITY,
          confirm: async () => {
            known = await signInForConfirmationKey(session, email);
            const prepared = await confirmer(send);
            // wallet-api switched the confirmation off meanwhile: the send stands as wallet-api refused it.
            if (!prepared) throw error;
            return prepared.confirm();
          },
        };
      }
    };
  }

  // The gate of every payment an e-mail session signs (a send from the desk or an imported wallet, a sale, the
  // replacement that cancels a payment), in place of the passkey ceremony of passkey-transaction-gate.ts, which an
  // e-mail session never reaches. It reads wallet-api's switch `transactionPasskeyConfirmation` (wallet-api#176) for each
  // payment, from the same state as the passkey gate (transactionConfirmationOn: the last config this tab saw for the
  // session, else GET /v1/wallet/config). Off, it answers no confirmation and the payment goes out as before. A state
  // that cannot be read refuses the payment (`confirmation-unavailable`, fail closed) and BitcoinSend releases it. On, it
  // runs the password gate (emailConfirmation). A session without its password wallet cannot confirm and refuses too.
  // A refusal that says the switch is off now forgets the kept state, as the passkey gate does.
  function emailTransactionGate<P>(
    session: OpenPasskey,
    email: { address?: string },
    confirmerOf: PasswordConfirmerOf<P>,
  ): (payment: P) => Promise<WalletSubmitConfirmation | undefined> {
    return async (payment) => {
      let on: boolean;
      try {
        on = await transactionConfirmationOn(session.token, () => api.config());
      } catch {
        throw passwordConfirmationUnavailable();
      }
      if (!on) return undefined;
      if (!session.password) throw passwordConfirmationUnavailable();
      try {
        return await emailConfirmation(session, email, session.password, confirmerOf)(payment);
      } catch (error) {
        if (transactionGateFeatureOff(error)) forgetTransactionConfirmationState(session.token);
        markPasswordConfirmation(error);
        throw error;
      }
    };
  }

  // Where the wallet reads its Lightning address (passkey-lightning-address.tsx): wallet-api's answer through WalletApi,
  // checked against the device's own derivation on the address domain the package pins for this environment. An
  // environment without a pinned domain reads nothing and keeps the address off. Built when the address is read.
  function lightningAddressSource(): LightningAddressSource {
    return {
      sparkLightningAddress: (token) => api.sparkLightningAddress(token),
      lightningAddressOf,
      domain: LIGHTNING_ADDRESS_DOMAINS[env],
    };
  }

  return {
    bitcoinNetwork,
    // GET /v1/wallet/config (public): the families and `features` wallet-api offers (passkey-wallet-features.ts).
    walletConfig: () => api.config(),
    // The confirmation of a Waystone payment on the shared DEV network (passkey-waystone.tsx, util/waystone-wallet.ts):
    // the same gate as every Bitcoin payment (transactionGate: the session's passkey, an e-mail session's password, on
    // wallet-api's feature transactionPasskeyConfirmation), for the confirmation target BitcoinRegtest, the chain
    // underneath, with the prepareId and the txid the package computed from the transaction it checked. wallet-api's
    // begin recognises an authenticated stable Waystone prepare of the account there (DFXswiss/wallet-api#224). It answers
    // the confirmation wallet-api checks at the Waystone submit, `undefined` while the feature is off.
    waystoneConfirmation:
      (session: OpenPasskey) =>
      (payment: { prepareId: string; txid: string }): Promise<WalletSubmitConfirmation | undefined> =>
        transactionGate(session).confirmTransaction({
          blockchain: 'BitcoinRegtest',
          prepareId: payment.prepareId,
          txid: payment.txid,
        }),
    // wallet-api refused a Waystone submit for its confirmation (the package's waystone-triple-confirmation-rejected, on
    // TransactionConfirmationRequired or TransactionConfirmationInvalid): like gatedSend for a Bitcoin submit, the kept
    // state of the feature is forgotten, so the next payment reads the config again and confirms.
    waystoneConfirmationRejected: (session: OpenPasskey): void => forgetTransactionConfirmationState(session.token),
    // The device store where a reload finds the open session (passkey-reload.ts).
    reloadStore: passwordDeviceStore,
    // The key ring of the words a reload kept, derived as WalletApiAuth derives the ring of a PRF login.
    keysFromWords: (words: string): KeyRing => KeyRing.fromMnemonic(words, { bitcoinNetwork, env }),
    // `automatic`: the sign-in /wallet starts by itself (connect-passkey.tsx). No click precedes its prompt, so the
    // package is asked to leave out its user-activation check for this one login; the browser still applies its own rule.
    login: async (automatic = false): Promise<OpenPasskey> =>
      open(await (automatic ? auth.login(undefined, { withoutUserActivation: true }) : auth.login())),
    // The welcome step hands over the wallet name the customer chose; the SDK sets it as the WebAuthn user
    // name and display name of the new passkey. An invalid name throws a WalletError before the ceremony.
    // With `allowPassword` (switch passwordWallet), a passkey without PRF registers a password account
    // (seedProtection "password") and comes back locked, without keys: the customer then sets the password.
    register: async (walletName: string, allowPassword = false): Promise<OpenPasskey> =>
      open(await auth.register(allowPassword ? { walletName, allowPassword: true } : { walletName })),
    // Gives the passkey ceremony of this client up for good (login, or create() and the confirming get() of register):
    // a running navigator.credentials call is aborted by the package (CeremonySupersededError), and no later one opens,
    // also not after a wallet-api request that was still running. On iOS and iPadOS the package passes no abort signal,
    // so a system prompt that is already open stays open there.
    cancelCeremony: (): void => {
      givenUp = true;
      ceremonies.cancel();
    },
    // GET /v1/wallet/seed of the session's account; the next device unlock of the session reuses the answer.
    seedState: readSeedState,
    // A new password account: the package draws the seed, encrypts it under the password and stores the ciphertext.
    createPasswordWallet: (session: OpenPasskey, password: string, remember: boolean): Promise<OpenPasskey> =>
      openWithPassword(session, remember, (wallet) => wallet.create(password)),
    // A password account with a stored seed: the package opens it with the password on this device.
    unlockWithPassword: (session: OpenPasskey, password: string, remember: boolean): Promise<OpenPasskey> =>
      openWithPassword(session, remember, (wallet) => wallet.unlock(password)),
    // A password account with a stored seed, opened with the data key this device kept; undefined asks for the password.
    unlockFromDevice: openFromDevice,
    // Until when the open password wallet stays unlocked on this device; undefined when it does not.
    deviceUnlockUntil: (session: OpenPasskey): Promise<Date | undefined> =>
      session.password ? session.password.deviceUnlockUntil(passwordDeviceStore()) : Promise.resolve(undefined),
    // Removes the data key this device kept for the session's password wallet: the next sign-in asks for the password.
    forgetOnDevice: (session: OpenPasskey): Promise<void> =>
      session.password ? session.password.forgetOnDevice(passwordDeviceStore()) : Promise.resolve(),
    // The recovery words of a password wallet, after its password is entered again (as the passkey confirms the words of
    // a PRF wallet). A wallet of its own opens the seed on this device, gives the words and is wiped and locked at once,
    // so the open session's wallet and ring are not touched. A wrong password fails like the unlock (`slot-auth-failed`).
    passwordWords: async (session: OpenPasskey, password: string): Promise<string[]> => {
      const wallet = passwordWallet(session);
      const ring = await wallet.unlock(password);
      try {
        return ring.mnemonic().split(' ');
      } finally {
        ring.wipe();
        wallet.lock();
      }
    },
    // The further wallets of a password session with the key of its password, for a session that holds none (opened
    // with the key this device kept): the package derives the key from the password the
    // user entered and checks it against the seed's password slot without opening the seed (only GET wallet/seed goes
    // out). A wrong password fails like the unlock (`slot-auth-failed`). The new wallets replace the old ones, which
    // are wiped; the caller puts them into the open session. The imported seeds of the open session take the same key
    // when they are missing (shareKeyWithImports), so the imports screen does not ask for the password again.
    passwordWallets: async (session: OpenPasskey, password: string): Promise<WalletManagement> => {
      if (!session.password) throw new Error('The wallet is not a password wallet');
      const key = await session.password.slotKeyFromPassword(password);
      const { wallets } = walletManagement(session.token, session.accountId, () => key);
      if (!wallets) throw new Error('Further wallets are not available');
      session.wallets?.wipe();
      shareKeyWithImports(session, key);
      return wallets;
    },
    // Re-wraps every passphrase slot of the account under the new password after a passkey step-up.
    // The further wallets hold the old password key: after the change they drop it (`wipe`), so no key or recovery
    // words are encrypted under the old password. The package's password wallet keeps the key of the new password while
    // it is unlocked (`slotKey()` returns it), so the new further wallets take that key and the wallets sheet shows the
    // names of keys and recovery words and adds one without asking again. Only a session whose password wallet holds no
    // key (opened with the key this device kept) gets further wallets without one (`walletsWithoutKey`): the sheet then
    // asks for the password (passwordWallets) instead of calling them not readable. When the session is no longer the
    // open one, the new wallets are wiped as well. The imported seeds of the session need the new key too (renewImports,
    // called by the caller after this).
    changePassword: async (session: OpenPasskey, currentPassword: string, newPassword: string): Promise<void> => {
      const password = session.password;
      if (!password) throw new Error('The wallet is not a password wallet');
      await password.changePassword({
        currentPassword,
        newPassword,
        assert: (options) => auth.seedPasswordAssertion(options),
      });
      renewWalletsAfterChange(session, password);
    },
    // A new e-mail account (POST wallet/email/register, then the password wallet's seed set-up). wallet-api answers an
    // address that has an account with 409 EmailTaken.
    emailRegister: async (
      address: string,
      password: string,
      walletName: string,
      remember: boolean,
    ): Promise<OpenPasskey> => {
      const wallet = await emailWallet();
      return openEmailSession(await wallet.register({ email: address, password, walletName }), address, remember);
    },
    // An e-mail sign-in (prelogin, login, GET wallet/seed, unwrap): a wrong password and an unknown address both answer
    // 401 EmailLoginFailed, too many attempts 429 EmailLoginRateLimited.
    emailLogin: async (address: string, password: string, remember: boolean): Promise<OpenPasskey> => {
      const wallet = await emailWallet();
      return openEmailSession(await wallet.login({ email: address, password }), address, remember);
    },
    // The password change of an e-mail account (POST wallet/email/password): the current password confirms it instead of
    // a passkey, every passphrase slot is re-wrapped and the login proof replaced in one step. The package needs the
    // address for the current sign-in parameters; it is the one of the session, or the one typed after a reload (the
    // device keeps none).
    changeEmailPassword: async (
      session: OpenPasskey,
      address: string,
      currentPassword: string,
      newPassword: string,
    ): Promise<void> => {
      const password = session.password;
      if (!password || !session.email) throw new Error('The wallet is not an e-mail wallet');
      const wallet = await emailWallet();
      await wallet.changePassword({ wallet: password, email: address, currentPassword, newPassword });
      renewWalletsAfterChange(session, password);
    },
    // The imported seeds of a password session after its password key changed (a password change) or came back (the
    // password entered on the imports screen after a device unlock); undefined while the key is not in memory.
    renewImports: (session: OpenPasskey): ImportedWallets | undefined => {
      const slotKey = FeatureFlags.walletSeedImport ? session.password?.slotKey() : undefined;
      return slotKey ? importedWallets(session.token, accountIdOf(session), slotKey) : undefined;
    },
    // A password session opened from the device holds no password key: the password entered on the imports screen
    // brings it back into the session's password wallet. The ring this opens again is wiped at once; the session keeps
    // its own. A wrong password fails like the unlock (`slot-auth-failed`). Further wallets the session holds without the
    // key take it as well (shareKeyWithWallets), so the wallets sheet does not ask for the password again.
    openImportsWithPassword: async (session: OpenPasskey, password: string): Promise<ImportedWallets> => {
      if (!session.password) throw new Error('The wallet is not a password wallet');
      (await session.password.unlock(password)).wipe();
      const key = session.password.slotKey();
      if (key) shareKeyWithWallets(session, key);
      return importedWallets(session.token, accountIdOf(session), key);
    },
    syncAddresses: syncRing,
    // GET /v1/wallet/addresses of the session: the addresses wallet-api has stored for the account.
    storedAddresses: (session: OpenPasskey) => api.addresses(session.token),
    // The Spark (Lightning) session of an unlocked wallet: the device only signs, every request goes to wallet-api
    // (/v1/wallet/spark/*). It runs only with the spark family on in wallet-api's config,
    // on the network that config names; otherwise connect() ends at once (`disabled`), loads nothing and sends nothing.
    // The session signs Lightning transfers only to the SSP the package pins for that network, and works with the Spark
    // operators the package pins for it; no server names either.
    sparkSession: (session: OpenPasskey, config: SparkSessionConfig) => {
      // The passkey of the session confirms its sends (a PRF session and a password session alike); an e-mail session
      // has no passkey and confirms with its wallet password (sparkEmailConfirmer); a session without a known passkey
      // passes none.
      const credential = session.email ? undefined : credentialBytesOf(session);
      const confirmTransaction = credential
        ? auth.sparkSendConfirmer(session.token, credential)
        : session.email && session.password
          ? sparkEmailConfirmer(session, session.email, session.password)
          : undefined;
      return new SparkDeviceSession({
        enabled: config.families.spark === true,
        // No call of the session's wallet api leaves the device while the browser is offline (offlineGuardedApi).
        api: offlineGuardedApi(api),
        token: session.token,
        accountId: session.accountId,
        network: sparkNetworkOf(config, { env }),
        env,
        // The passkey confirmation of every send (wallet-api feature transactionPasskeyConfirmation, its only switch):
        // the package fetches wallet-api's challenge of the send it shows before the confirm step, the confirming click
        // opens the prompt of the session's passkey (`approval.approve()`), and wallet-api takes the assertion before the
        // device signs. Without a passkey of the session none is passed, and while the feature is on wallet-api refuses
        // the send before anything is signed.
        ...(confirmTransaction ? { confirmTransaction } : {}),
        // Scan to pay, owner decision D1 of 17.12. (docs/spark-scan-to-pay.md of wallet-api, section 3): after the
        // user's yes and before it signs, the device asks the DFX API itself for the invoice of the scanned link and
        // signs only exactly the invoice of the package. The package chooses the URL (its own host list per
        // environment, host and link id from the scanned text); this page sends the one GET (passkey-lnurl-direct.ts,
        // the named exception of the wallet client rule). Required for every send of a lookup.
        lnurlDirectCheck: { get: (url: string) => lnurlDirectGet(url) },
        // The device's own record of each payment started here, per wallet identity: a payment taken up again (after a
        // reload) is bound to it, never to wallet-api's row; without it the payment can only be declined. A payment
        // this device signed is marked there and never signed again. The records go at the sign-out
        // (forgetSparkPayments) and at the latest a week after the last activity.
        sendRecords: passwordDeviceStore(),
      });
    },
    // Scan to pay of a Lightning address or an LNURL-pay of a third-party server (owner decision D2, reversed flow):
    // the device fetches the pay request from the scanned server itself and then the invoice of the entered amount from
    // the callback it names (that host or another public https host, LUD-06) and
    // checks it for the environment and the Spark network of the session (the same config as `sparkSession`). The
    // package takes the pay request's URL from the scanned text and asks a callback only when it passes its host rule;
    // this page sends each GET (passkey-lnurl-direct.ts). The invoice
    // it answers is the one the send pays (`send({ lnurlInvoice })`).
    sparkLnurl: (config: SparkSessionConfig): SparkLnurlDevice => {
      const direct = { get: (url: string) => lnurlDirectGet(url) };
      const network = sparkNetworkOf(config, { env });
      return {
        payRequest: (scanned: string) => fetchSparkLnurlPayRequest(scanned, direct, env),
        invoice: (payRequest: SparkLnurlPayRequest, amountSats: number) =>
          fetchSparkLnurlInvoice(payRequest, amountSats, direct, { env, network }),
      };
    },
    // confirmLast only after the sheet showed that this is the last passkey; while its switch lastPasskeyConfirmation
    // is on, wallet-api refuses the last passkey otherwise.
    revoke: (session: OpenPasskey, options: { confirmLast: boolean }) =>
      auth.revoke(session.token, credentialBytesOf(session), options),
    credentials: (session: OpenPasskey) => auth.credentials(session.token),
    // The reload secret of the session (passkey-reload.ts opens the kept words with it), only while it is live.
    reloadSecret: (session: OpenPasskey) => api.sessionReloadSecret(session.token),
    exportMnemonic: (session: OpenPasskey) => auth.exportMnemonic(credentialBytesOf(session)),
    diagnostics: (session: OpenPasskey, payload: DiagnosticPayload) => api.diagnostics(payload, session.token),
    // Prepare, verify, confirm, sign and submit run inside the SDK; the seed never leaves this ring. Every payment it
    // signs passes the gate first (transactionGate), which follows wallet-api's transactionPasskeyConfirmation: the
    // session's passkey, or the wallet password of an e-mail session.
    // `beforeSign`: the caller's own check between the confirmation and the signature (gatedSend).
    bitcoinSend: (session: OpenPasskey, keys: KeyRing, beforeSign?: BeforeSignCheck): WalletBitcoinSend =>
      gatedSend(session, { api, keys, token: session.token }, beforeSign),
    // The same for the networks of Ethereum & EVM (openEvmSend): send, speed up and cancel, each in one call of the
    // package, and the submit of a payment whose answer was lost.
    evmSend: openEvmSend,
    // The own-key multisig wallets under /wallet/ultra: the send, and wallet-api's routes of a key set. They are asked
    // only where wallet-api's Ultra account view names its signal `ownKeys` (SWI-2 of docs/own-key-wallets.md).
    multisigSend,
    ultraAccount: (session: OpenPasskey) => api.ultraAccount(ultraBlockchain, undefined, session.token),
    ultraChallenge: (session: OpenPasskey, descriptor: string) =>
      api.ultraDescriptorChallenge(ultraBlockchain, { descriptor }, session.token),
    // Without a proof the key set is stored unbound; with one it is bound to this account, with two it moves here.
    ultraRegister: (
      session: OpenPasskey,
      descriptor: string,
      proof?: { challengeId: string; proofs: WalletUltraDescriptorProof[] },
    ) => api.ultraRegisterDescriptor(ultraBlockchain, { descriptor, ...proof }, session.token),
    ultraRemove: (session: OpenPasskey, id: string) =>
      api.ultraDeleteDescriptor(ultraBlockchain, { id }, session.token),
    // Discards a payment of a key set that is prepared and not submitted.
    ultraDiscard: (session: OpenPasskey, preparedId: string) =>
      api.bitcoinCancelPrepare(ultraBlockchain, preparedId, session.token),
    // OpenCryptoPay (wallet-api feature openCryptoPay): the payment of a link as wallet-api reads and follows it. The
    // device asks wallet-api only; which methods there are and how the payment ended is wallet-api's answer.
    openCryptoPay: (session: OpenPasskey) => ({
      create: (input: string) => api.openCryptoPayCreate({ input }, session.token),
      read: (id: string, waitSeconds: number) => api.openCryptoPayPayment(id, { waitSeconds }, session.token),
      renew: (id: string) => api.openCryptoPayRenew(id, session.token),
      select: (id: string, methodId: string) => api.openCryptoPaySelect(id, { methodId }, session.token),
    }),
    // Its Bitcoin payment: the send of the wallet with the same gate, on the payment's own prepare and submit routes. The
    // package binds the transaction to the payment (its address and amount); the provider broadcasts it, never this
    // device.
    openCryptoPaySend: (session: OpenPasskey, keys: KeyRing, payment: WalletOpenCryptoPayPayment) => ({
      sender: gatedSend(session, { api: openCryptoPaySendApi(api, payment), keys, token: session.token }),
      params: (own: OpenCryptoPaySendOptions) => openCryptoPaySendParams(payment, own),
    }),
    // The recovery of its coins, with the same gate: `cancelPayment` of this send, which the package binds to
    // `changeAddress`, an address of this wallet.
    openCryptoPayRecovery: (
      session: OpenPasskey,
      keys: KeyRing,
      payment: WalletOpenCryptoPayPayment,
      options: OpenCryptoPayRecoveryOptions,
    ): WalletBitcoinSend =>
      gatedSend(session, { api: openCryptoPayRecoveryApi(api, payment, options), keys, token: session.token }),
    // Mutinynet of the Testnet (switch walletExpertMode): registers the Bitcoin addresses of its ring once (no other
    // family), then reads the account on BitcoinMutinynet. Undefined where wallet-api does not offer it; any other
    // failure is thrown, for Try again.
    mutinynetAccount: async (session: OpenPasskey, keys: KeyRing): Promise<MutinynetAccount | undefined> => {
      const ring = mutinynetRing(keys);
      try {
        if (!mutinynetRegistered.has(ring)) {
          await auth.syncAddresses(session.token, ring, { bitcoin: true, spark: false, evm: false }, session.accountId);
          mutinynetRegistered.add(ring);
        }
        const answer = await gatedSend(session, { api, keys: ring, token: session.token }).receiveAccount();
        const index = answeredReceiveIndex(ring, answer);
        if (index === undefined) throw new Error(RECEIVE_PENDING);
        return {
          address: receiveAddress(ring, index),
          balanceSats: answer.balance.total,
          history: Array.isArray(answer.history) ? answer.history : [],
        };
      } catch (error) {
        if (MUTINYNET_UNAVAILABLE.includes(passkeyErrorCode(error) ?? '')) return undefined;
        throw error;
      }
    },
    // The same send for an opened import: its own ring, its own BIP-84 addresses (the caller passes them), and the
    // wider key search an existing wallet may need. The gate is the session's, as for the wallet's own seed.
    importSend: (session: OpenPasskey, opened: OpenedImportedWallet): WalletBitcoinSend =>
      gatedSend(session, { api, keys: opened.keys, token: session.token, scan: IMPORT_SEND_SCAN }),
    // The wallet's Lightning address for the Receive screen: off, pending, registered (only the device's own derivation)
    // or failed; off while wallet-api answers 403 WalletFeatureDisabled.
    lightningAddress: (session: OpenPasskey, keys: KeyRing): Promise<LightningAddressState> =>
      readLightningAddress(lightningAddressSource(), session.token, keys),
    // Signs out: wallet-api ends this session, so its token is refused from then on.
    logout: (session: OpenPasskey) => whenSessionMayEnd(session.token, () => api.logout(session.token)),
    // Switch walletDataCentral: the account's display currency and the names of watch-only wallets on wallet-api.
    walletSettings: (session: OpenPasskey) => notingCurrency(session, walletDataRoutes().settings(session.token)),
    saveWalletSettings: (session: OpenPasskey, currency: string) =>
      notingCurrency(session, api.saveWalletSettings({ currency: currency as WalletDisplayCurrency }, session.token)),
    // Switch walletExpertMode: saves one field of the account's mode, Expert mode or the network mode, and nothing else.
    saveWalletMode: (session: OpenPasskey, patch: { expertMode: boolean } | { networkMode: WalletNetworkMode }) =>
      api.saveWalletSettings(patch, session.token),
    renameWallet: (session: OpenPasskey, walletId: string, name: string | null) =>
      walletDataRoutes().rename(session.token, walletId, name),
    // The balance of one further wallet of the list, as wallet-api answers it for that wallet (`importId`).
    walletAccount: (session: OpenPasskey, walletId: string) => {
      const wallet: WalletSelector = { importId: walletId };
      return api.bitcoinAccount(bitcoinBlockchain(bitcoinNetwork), { ...wallet, historyLimit: 1 }, session.token);
    },
  };
}

export type WalletClient = ReturnType<typeof createWalletClient>;
