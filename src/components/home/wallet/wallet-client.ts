import {
  DfxHttpClient,
  WalletApi,
  type WalletSessionReloadSecret,
  type WalletTransactionConfirmation,
} from '@dfx.swiss/core';
import {
  BitcoinSend,
  createDefaultKeyValueStore,
  CredentialCache,
  IMPORT_SEND_SCAN,
  ImportedWallets,
  KeyRing,
  PasskeyCeremonies,
  PasswordWallet,
  RP_IDS,
  WalletApiAuth,
  rpIdFor,
  walletApiBitcoinNetwork,
  WalletManagement,
  type KeyValueStore,
  type BitcoinSendKeyOptions,
  type ConfirmableBitcoinPayment,
  type OpenedImportedWallet,
  type TransactionConfirmer,
} from '@dfx.swiss/wallet';
import { Api } from '../../../config/api';
import { FeatureFlags } from '../../../config/feature-flags';
import { bitcoinBlockchain, type PasskeyBitcoinNetwork } from './passkey-bitcoin';
import { credentialBytes } from './passkey-bytes';
import {
  browserStorage,
  credentialCacheStorageKey,
  dropLegacyArchives,
  dropLegacyCredentialEntries,
  moveCredentialEntries,
} from './passkey-cache-legacy';
import { PASSKEY_SEED_MISMATCH, walletEnvForHost } from './passkey-host';
import { forgetWalletCurrency } from './passkey-price';
import { getOpenPasskey, sameSession, updateOpenPasskey, type OpenPasskey } from './passkey-session';
import {
  confirmTransactionWithPasskey,
  forgetTransactionConfirmationState,
  transactionConfirmationOn,
  type TransactionGateAuth,
} from './passkey-transaction-gate';
import { forgetWalletLabels } from './passkey-wallet-labels';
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

// How long a password wallet stays unlocked on this device after the password was entered: the longest time the
// package allows (its DEVICE_UNLOCK_MAX_DAYS; rememberOnDevice refuses more). Opening it from the device still needs
// the passkey sign-in of the account first.
export const PASSWORD_DEVICE_UNLOCK_DAYS = 7;

type DiagnosticPayload = Parameters<WalletApi['diagnostics']>[0];
export type BitcoinSendParams = Parameters<BitcoinSend['send']>[0];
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
  /** The passkey confirmation the payment was signed after (wallet-api transactionPasskeyConfirmation); a retry sends it again. */
  confirmation?: WalletTransactionConfirmation;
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

// The display currency of the account (wallet-api feature walletSettings): CHF, EUR or USD, CHF until it is changed.
export interface WalletDataSettings {
  currency: string;
}

// One request of a wallet-api route of the switch walletDataCentral, with the wallet session token.
type WalletDataRequest = { url: string; method: 'GET' | 'POST'; data?: unknown };

// The wallet-api routes of the switch walletDataCentral (DFXswiss/wallet-api#145) for which the pinned @dfx.swiss/core
// has no WalletApi method yet; DFXswiss/packages#334 adds `walletSettings`, `saveWalletSettings` and `renameWallet`.
// Until a release of it is pinned they go through the same DfxHttpClient on the same versioned URL that WalletApi uses,
// with the wallet session token and only below `wallet/` (a declared deviation of the wallet client rule in the pull
// request); then they move to those WalletApi methods and this goes away.
//   GET  wallet/settings              -> { currency }   403 WalletFeatureDisabled, 429 WalletSettingsRateLimited
//   POST wallet/settings { currency } -> { currency }   400 CurrencyInvalid
//   POST wallet/wallets/:id/name { name: string | null } -> the wallet   400 WalletNameInvalid, 404 WalletNotFound,
//        409 WalletNameNotSupported, 403 WalletFeatureDisabled
export function walletDataRoutes() {
  const http = walletHttp();
  const call = <T>(token: string, request: WalletDataRequest): Promise<T> => http.request<T>({ ...request, token });
  return {
    settings: (token: string) => call<WalletDataSettings>(token, { url: 'wallet/settings', method: 'GET' }),
    saveSettings: (token: string, currency: string) =>
      call<WalletDataSettings>(token, { url: 'wallet/settings', method: 'POST', data: { currency } }),
    rename: (token: string, id: string, name: string | null) =>
      call<unknown>(token, { url: `wallet/wallets/${encodeURIComponent(id)}/name`, method: 'POST', data: { name } }),
  };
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
    logout: (token: string) => createWalletApi().logout(token),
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
  const ceremonies = new PasskeyCeremonies(env);
  const auth = new WalletApiAuth({ api, ceremonies, env, cache });
  const bitcoinNetwork: PasskeyBitcoinNetwork = walletApiBitcoinNetwork(env);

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
  // how to open the wallet again.
  function transactionGate(session: OpenPasskey): { confirmTransaction: TransactionConfirmer } {
    const credentialId = credentialBytesOf(session);
    const gateAuth: TransactionGateAuth = {
      featureOn: () => transactionConfirmationOn(session.token, () => api.config()),
      forgetFeature: () => forgetTransactionConfirmationState(session.token),
      ...(credentialId
        ? {
            confirmTransaction: (payment: ConfirmableBitcoinPayment) =>
              auth.transactionConfirmation(session.token, payment, credentialId),
          }
        : {}),
    };
    return { confirmTransaction: (payment) => confirmTransactionWithPasskey(gateAuth, payment) };
  }

  // Every BitcoinSend of a session carries the gate. A submit wallet-api refuses with TransactionConfirmationRequired
  // was signed while this tab took the feature for off: the state is forgotten, so the next payment reads the config
  // again and confirms. Nothing was queued (the package released the payment); the refusal stands for this one.
  function gatedSend(session: OpenPasskey, options: Omit<BitcoinSendKeyOptions, 'confirmTransaction'>): BitcoinSend {
    const send = new BitcoinSend({ ...options, ...transactionGate(session) });
    const submit = send.submit.bind(send);
    send.submit = (async (...args: Parameters<BitcoinSend['submit']>) => {
      try {
        return await submit(...args);
      } catch (error) {
        const refusal = (error as { refusal?: { code?: unknown } } | null)?.refusal;
        if (refusal?.code === 'TransactionConfirmationRequired') forgetTransactionConfirmationState(session.token);
        throw error;
      }
    }) as BitcoinSend['submit'];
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

  // Registers the addresses of a ring the password wallet opened, as after a PRF login: a stored address of another
  // seed is a seed mismatch, and then the ring is wiped and the data key dropped. The session itself stays the
  // caller's, which holds it as its locked session: the login screen ends it on wallet-api when it never opens the
  // wallet (connect-passkey.tsx), for a seed mismatch as for every other reason.
  async function syncPasswordRing(session: OpenPasskey, wallet: PasswordWallet, keys: KeyRing): Promise<void> {
    try {
      await auth.syncAddresses(session.token, keys);
    } catch (error) {
      keys.wipe();
      wallet.lock();
      if ((error as { code?: unknown })?.code === 'seed-mismatch') throw new Error(PASSKEY_SEED_MISMATCH);
      throw error;
    }
  }

  // Opens the wallet with the key ring the password wallet returned after the password was entered. The password
  // wallet stays with the session so the lock can drop its data key. With `remember`, the data key then stays on this
  // device for PASSWORD_DEVICE_UNLOCK_DAYS days; a store that refuses it leaves the wallet open, and the next sign-in
  // asks for the password again.
  async function openWithPassword(
    session: OpenPasskey,
    remember: boolean,
    action: (wallet: PasswordWallet) => Promise<KeyRing>,
  ): Promise<OpenPasskey> {
    const wallet = passwordWallet(session);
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

  return {
    bitcoinNetwork,
    // The device store where a reload finds the open session (passkey-reload.ts).
    reloadStore: passwordDeviceStore,
    // The key ring of the words a reload kept, derived as WalletApiAuth derives the ring of a PRF login.
    keysFromWords: (words: string): KeyRing => KeyRing.fromMnemonic(words, { bitcoinNetwork, env }),
    login: async (): Promise<OpenPasskey> => open(await auth.login()),
    // The welcome step hands over the wallet name the customer chose; the SDK sets it as the WebAuthn user
    // name and display name of the new passkey. An invalid name throws a WalletError before the ceremony.
    // With `allowPassword` (switch passwordWallet), a passkey without PRF registers a password account
    // (seedProtection "password") and comes back locked, without keys: the customer then sets the password.
    register: async (walletName: string, allowPassword = false): Promise<OpenPasskey> =>
      open(await auth.register(allowPassword ? { walletName, allowPassword: true } : { walletName })),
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
      if (!session.wallets) return;
      session.wallets.wipe();
      const { wallets } = walletManagement(session.token, session.accountId, () => password.slotKey());
      if (!wallets) return;
      const walletsWithoutKey = password.slotKey() === undefined;
      if (!updateOpenPasskey(session, { wallets, walletsWithoutKey })) wallets.wipe();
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
    // Registers the addresses of the families GET /v1/wallet/config enables; nothing else is derived.
    syncAddresses: (session: OpenPasskey, keys: KeyRing) => auth.syncAddresses(session.token, keys),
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
    // signs passes the passkey gate first (transactionGate), which follows wallet-api's transactionPasskeyConfirmation.
    bitcoinSend: (session: OpenPasskey, keys: KeyRing) => gatedSend(session, { api, keys, token: session.token }),
    // The same send for an opened import: its own ring, its own BIP-84 addresses (the caller passes them), and the
    // wider key search an existing wallet may need. The gate is the session's passkey, as for the wallet's own seed.
    importSend: (session: OpenPasskey, opened: OpenedImportedWallet) =>
      gatedSend(session, { api, keys: opened.keys, token: session.token, scan: IMPORT_SEND_SCAN }),
    // Signs out: wallet-api ends this session, so its token is refused from then on.
    logout: (session: OpenPasskey) => api.logout(session.token),
    // Switch walletDataCentral: the account's display currency and the names of watch-only wallets on wallet-api.
    walletSettings: (session: OpenPasskey) => walletDataRoutes().settings(session.token),
    saveWalletSettings: (session: OpenPasskey, currency: string) =>
      walletDataRoutes().saveSettings(session.token, currency),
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
