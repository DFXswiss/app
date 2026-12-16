import { useEffect, useSyncExternalStore } from 'react';

// The switches of wallet-api, as GET /v1/wallet/config reports them in `features`. A feature that spans wallet-api and
// this app has its switch only in wallet-api: the app reads it here and has no switch of its own for it. The installed
// WalletConfig of @dfx.swiss/core does not name `features` yet; the answer carries it. An older wallet-api answers
// without `features`, and a switch it does not report counts as off.
export function isWalletFeatureEnabled(config: unknown, name: string): boolean {
  const features = (config as { features?: unknown } | null | undefined)?.features;
  if (typeof features !== 'object' || features === null || !Object.hasOwn(features, name)) return false;
  return (features as Record<string, unknown>)[name] === true;
}

// A screen that has no config of its own at hand (the sign-in screens, before a wallet is open) reads the switches
// from the config this module loads: once per page load, held in this tab's memory only. Until that answer is in,
// when it fails, or when it does not name a feature, the feature counts as off: its entry points do not show and no
// request goes to its routes. A failed load is tried again by the next screen that asks.

// wallet-api's feature of the e-mail and password account: its effective state, true only while its e-mail routes work
// (DFXswiss/wallet-api#183).
export const EMAIL_LOGIN_FEATURE = 'emailPasswordLogin';

// wallet-api's confirmation of a prepared payment (`confirm/begin`, checked at submit; DFXswiss/wallet-api#176): only
// while it is on does an e-mail session confirm its payments with its password.
export const TRANSACTION_CONFIRMATION_FEATURE = 'transactionPasskeyConfirmation';

let loaded: unknown;
// Whether wallet-api answered the config on this page: off because it says so, or off because it was never read.
let answered = false;
let loading: Promise<void> | undefined;
const listeners = new Set<() => void>();

function publish(): void {
  listeners.forEach((listener) => listener());
}

/** Whether the loaded config named `name` as on; false before it is loaded, after a failure and for a missing key. */
export function isLoadedWalletFeatureEnabled(name: string): boolean {
  return isWalletFeatureEnabled(loaded, name);
}

/** Whether wallet-api's config was read on this page (a failed load leaves it unread until a later try succeeds). */
export function isWalletConfigLoaded(): boolean {
  return answered;
}

/** Loads `GET /v1/wallet/config` once; a failure leaves every feature off and allows a later try. */
export function loadWalletFeatures(): Promise<void> {
  loading ??= import('./wallet-client')
    .then(({ createWalletClient }) => createWalletClient().walletConfig())
    .then((config) => {
      loaded = config;
      answered = true;
      publish();
    })
    .catch(() => {
      loading = undefined;
    });
  return loading;
}

export function subscribeWalletFeatures(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** A screen's view of one wallet feature: off until wallet-api's config says it is on; starts the load on mount. */
export function useWalletFeature(name: string): boolean {
  const enabled = useSyncExternalStore(subscribeWalletFeatures, () => isLoadedWalletFeatureEnabled(name));
  useEffect(() => {
    void loadWalletFeatures();
  }, []);
  return enabled;
}

/** Forgets the loaded features (tests). */
export function resetWalletFeatures(): void {
  loaded = undefined;
  answered = false;
  loading = undefined;
  publish();
}
