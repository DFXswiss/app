import { useEffect, useSyncExternalStore } from 'react';

// The wallet features wallet-api offers (owner rule of 2026-12-15: a feature switch never exists twice across
// repositories; the switch of a wallet feature lives only in wallet-api, and the app has none of its own). The app reads
// them from `features` of the public `GET /v1/wallet/config`, once per page load, and holds them in this tab's memory
// only. Until that answer is in, when it fails, or when it does not name a feature, the feature counts as off: its entry
// points do not show and no request goes to its routes. A failed load is tried again by the next screen that asks.

// wallet-api's feature of the e-mail and password account: its effective state, true only while its e-mail routes work
// (DFXswiss/wallet-api#183).
export const EMAIL_LOGIN_FEATURE = 'emailPasswordLogin';

type WalletFeatures = Readonly<Record<string, unknown>>;

let features: WalletFeatures | undefined;
let loading: Promise<void> | undefined;
const listeners = new Set<() => void>();

function publish(): void {
  listeners.forEach((listener) => listener());
}

/** Whether wallet-api's config named `name` as on; false before it is loaded, after a failure and for a missing key. */
export function isWalletFeatureEnabled(name: string): boolean {
  return features?.[name] === true;
}

/** Loads `features` of `GET /v1/wallet/config` once; a failure leaves every feature off and allows a later try. */
export function loadWalletFeatures(): Promise<void> {
  loading ??= import('./wallet-client')
    .then(({ createWalletClient }) => createWalletClient().walletConfig())
    .then((config) => {
      const value = (config as { features?: unknown } | null | undefined)?.features;
      features = typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as WalletFeatures) : {};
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
  const enabled = useSyncExternalStore(subscribeWalletFeatures, () => isWalletFeatureEnabled(name));
  useEffect(() => {
    void loadWalletFeatures();
  }, []);
  return enabled;
}

/** Forgets the loaded features (tests). */
export function resetWalletFeatures(): void {
  features = undefined;
  loading = undefined;
  publish();
}
