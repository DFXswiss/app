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
// request goes to its routes. A failed load is tried again by the next caller that asks, and, while a screen reads the
// switches (a listener), by itself: after RETRY_DELAYS_MS (doubling, at most 30 seconds apart) and at once when the
// browser is online again, until an answer is in. A screen that stays mounted therefore shows the feature once
// wallet-api answers, without a reload.

// wallet-api's feature of the e-mail and password account: its effective state, true only while its e-mail routes work
// (DFXswiss/wallet-api#183).
export const EMAIL_LOGIN_FEATURE = 'emailPasswordLogin';

// The waits before the next try after the first, second, ... failed load; the last one repeats.
export const RETRY_DELAYS_MS: readonly number[] = [1_000, 2_000, 4_000, 8_000, 16_000, 30_000];

let loaded: unknown;
let answered = false;
let loading: Promise<void> | undefined;
let failures = 0;
let retryTimer: ReturnType<typeof setTimeout> | undefined;
const listeners = new Set<() => void>();

function publish(): void {
  listeners.forEach((listener) => listener());
}

function clearRetry(): void {
  if (retryTimer !== undefined) clearTimeout(retryTimer);
  retryTimer = undefined;
}

// The next try after a failure, only while a screen reads the switches and no answer is in.
function scheduleRetry(): void {
  if (retryTimer !== undefined || answered || listeners.size === 0) return;
  const delay = RETRY_DELAYS_MS[Math.max(1, Math.min(failures, RETRY_DELAYS_MS.length)) - 1];
  retryTimer = setTimeout(() => {
    retryTimer = undefined;
    void loadWalletFeatures();
  }, delay);
}

function retryWhenOnline(): void {
  if (answered) return;
  clearRetry();
  void loadWalletFeatures();
}

/** Whether the loaded config named `name` as on; false before it is loaded, after a failure and for a missing key. */
export function isLoadedWalletFeatureEnabled(name: string): boolean {
  return isWalletFeatureEnabled(loaded, name);
}

/**
 * The config this module loaded (`GET /v1/wallet/config`), for a package call that checks a switch itself (the Waystone
 * offline demo); undefined before it is loaded and after `resetWalletFeatures`.
 */
export function loadedWalletConfig(): unknown {
  return loaded;
}

/**
 * Loads `GET /v1/wallet/config` once; a failure leaves every feature off and allows a later try (by the next caller, and
 * by itself while a screen listens). Resolves when this try ended, also after a failure.
 */
export function loadWalletFeatures(): Promise<void> {
  loading ??= import('./wallet-client')
    .then(({ createWalletClient }) => createWalletClient().walletConfig())
    .then((config) => {
      loaded = config;
      answered = true;
      failures = 0;
      clearRetry();
      publish();
    })
    .catch(() => {
      loading = undefined;
      failures += 1;
      scheduleRetry();
    });
  return loading;
}

export function subscribeWalletFeatures(listener: () => void): () => void {
  if (listeners.size === 0) window.addEventListener('online', retryWhenOnline);
  listeners.add(listener);
  // A screen that comes after a failure starts the tries again.
  if (failures > 0 && !loading) scheduleRetry();
  return () => {
    listeners.delete(listener);
    if (listeners.size > 0) return;
    window.removeEventListener('online', retryWhenOnline);
    clearRetry();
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
  failures = 0;
  clearRetry();
  publish();
}
