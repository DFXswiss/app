// The networks of the wallet as wallet-api offers them: `networks` of GET /v1/wallet/config, one entry per network of the
// wallet registry by its exact identifier, each the effective state wallet-api decided. wallet-api is the only
// authority: the app has no switch, list or default of its own for a network, and a network whose entry is missing, not
// exactly `true`, or that the answer does not name at all grants no access - no choice, row, balance, history, link
// target or request of it. A wallet-api before this field answers without it, so it offers no network.
//
// The installed WalletConfig of @dfx.swiss/core does not name `networks` yet; the answer carries it, as it carries
// `features` (passkey-wallet-feature-switch.ts). `families` and `features` keep their meaning: a family is the capability
// of a kind of address (registration, derivation), a feature a function of wallet-api; a network needs its own entry
// on top of them.

// The identifiers of the wallet registry's networks the app knows; another identifier wallet-api names is ignored.
export const WALLET_NETWORK_IDS = [
  'Bitcoin',
  'BitcoinMutinynet',
  'BitcoinTestnet4',
  'BitcoinRegtest',
  'Spark',
  'Lightning',
  'Ethereum',
  'Waystone',
] as const;

export type WalletNetworkId = (typeof WALLET_NETWORK_IDS)[number];

// The networks wallet-api offers: exactly those whose entry is `true`.
export type WalletNetworkPolicy = Readonly<Record<WalletNetworkId, boolean>>;

// Whether a registry network identifier is one the app knows.
export function isWalletNetworkId(value: unknown): value is WalletNetworkId {
  return (WALLET_NETWORK_IDS as readonly unknown[]).includes(value);
}

// The policy of a config answer: every known network, on only where its entry is exactly `true`.
export function networkPolicyOf(config: unknown): WalletNetworkPolicy {
  const networks = (config as { networks?: unknown } | null | undefined)?.networks;
  const entries =
    typeof networks === 'object' && networks !== null && !Array.isArray(networks)
      ? (networks as Record<string, unknown>)
      : {};
  const policy = {} as Record<WalletNetworkId, boolean>;
  for (const id of WALLET_NETWORK_IDS) policy[id] = Object.hasOwn(entries, id) && entries[id] === true;
  return Object.freeze(policy);
}

// Whether wallet-api offers a registry network: false for an identifier the app does not know.
export function registryNetworkOn(policy: WalletNetworkPolicy, network: unknown): boolean {
  return isWalletNetworkId(network) && policy[network];
}
