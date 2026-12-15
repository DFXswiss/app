// The features of wallet-api, as GET /v1/wallet/config answers them under `features` (DFXswiss/wallet-api,
// src/config/wallet-features.ts). A feature that spans wallet-api and this app has its switch only in wallet-api; the
// app reads it here and adapts, and has no switch of its own for it. Every screen reads these features through this
// module, never `config.features` directly.
//
// The names the app reads. wallet-api answers more; a name that is absent, or a value other than `true` (an older
// wallet-api without `features`, a malformed answer), counts as off.
export const WALLET_FEATURE_NAMES = ['liveUpdates', 'opaqueHistoryIds', 'portfolioHistory'] as const;

export type WalletFeatureName = (typeof WALLET_FEATURE_NAMES)[number];

export type WalletFeatures = Readonly<Record<WalletFeatureName, boolean>>;

// The installed WalletConfig of @dfx.swiss/core does not name `features`; the answer carries it.
interface ConfigWithFeatures {
  features?: unknown;
}

/** The features of one GET /v1/wallet/config answer: each name the app reads, on only when wallet-api answers `true`. */
export function walletFeatures(config: object): WalletFeatures {
  const features = (config as ConfigWithFeatures).features;
  const record = typeof features === 'object' && features !== null ? (features as Record<string, unknown>) : {};
  const switches = {} as Record<WalletFeatureName, boolean>;
  for (const name of WALLET_FEATURE_NAMES) switches[name] = record[name] === true;
  return switches;
}

/** Whether wallet-api has the feature `name` on, by its GET /v1/wallet/config answer `config`. */
export function walletFeatureOn(config: object, name: WalletFeatureName): boolean {
  return walletFeatures(config)[name];
}
