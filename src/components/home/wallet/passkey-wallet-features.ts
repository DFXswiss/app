// The switches of wallet-api, as GET /v1/wallet/config reports them in `features`. A feature that spans wallet-api and
// this app has its switch only in wallet-api: the app reads it here and has no switch of its own for it. The installed
// WalletConfig of @dfx.swiss/core does not name `features` yet; the answer carries it. An older wallet-api answers
// without `features`, and a switch it does not report counts as off.
export function isWalletFeatureEnabled(config: unknown, name: string): boolean {
  const features = (config as { features?: unknown } | null | undefined)?.features;
  if (typeof features !== 'object' || features === null || !Object.hasOwn(features, name)) return false;
  return (features as Record<string, unknown>)[name] === true;
}
