import {
  isWalletNetworkEnabled,
  WALLET_EVM_NETWORK_IDS,
  type WalletAssetRegistry,
  type WalletConfig,
  type WalletEvmNetworkId,
  type WalletRegistryAsset,
} from '@dfx.swiss/core';
import { evmNetworksOf, findEvmNetwork, type EvmKeptPayment, type EvmPaymentReview } from '@dfx.swiss/wallet';
import { walletEnvForHost } from './passkey-host';
import { formatAssetBalance } from './passkey-portfolio';

// What the wallet can send on the EVM networks: the assets of wallet-api's registry (GET /v1/wallet/assets) on the
// networks its config reports as on. The app keeps no list of networks, assets or contracts of its own.
// `WALLET_EVM_NETWORK_IDS` of @dfx.swiss/core names which ids of the config's `networks` are EVM networks.

/** The EVM networks wallet-api offers now: none while the family `evm` is off or absent, or no config was loaded. */
export function evmNetworks(config: WalletConfig | undefined): WalletEvmNetworkId[] {
  if (config?.families?.evm !== true) return [];
  return WALLET_EVM_NETWORK_IDS.filter((network) => isWalletNetworkEnabled(config, network));
}

/** One asset on one network, as the registry names it and as the wallet package takes it. */
export interface EvmAsset {
  id: string;
  /** The same on every network the asset exists on (`asset` of the registry). */
  key: string;
  symbol: string;
  name: string;
  decimals: number;
  network: WalletEvmNetworkId;
  networkName: string;
  asset: 'native' | { token: string };
  send: boolean;
}

/**
 * The assets of the registry on `networks`. A network whose own coin the registry does not name is left out: every
 * payment pays its fee in that coin, and without its entry the page could not say how much.
 */
export function evmAssets(registry: WalletAssetRegistry, networks: readonly WalletEvmNetworkId[]): EvmAsset[] {
  const listed = registry.assets.flatMap((entry) => {
    const network = networks.find((id) => id === entry.network);
    const asset = registryAsset(entry);
    if (entry.family !== 'evm' || network === undefined || asset === undefined) return [];
    const networkName = registry.networks.find((item) => item.id === network)?.name ?? network;
    const { id, asset: key, symbol, name, decimals, send } = entry;
    return [{ id, key, symbol, name, decimals, network, networkName, asset, send }];
  });
  return listed.filter(({ network }) => evmAssetOf(listed, network, 'native') !== undefined);
}

function registryAsset(entry: WalletRegistryAsset): EvmAsset['asset'] | undefined {
  if (entry.type === 'native') return 'native';
  return entry.contractAddress ? { token: entry.contractAddress } : undefined;
}

/** The registry's entry of what a payment moves; undefined for an asset the registry does not list (any more). */
export function evmAssetOf(
  assets: readonly EvmAsset[],
  network: WalletEvmNetworkId,
  asset: EvmKeptPayment['asset'],
): EvmAsset | undefined {
  return assets.find(
    (item) =>
      item.network === network &&
      (asset === 'native' || item.asset === 'native'
        ? asset === item.asset
        : item.asset.token.toLowerCase() === asset.token.toLowerCase()),
  );
}

// The typed amount in the smallest unit of the asset, or undefined for anything that is no amount above zero: digits
// with at most one decimal separator and at most `decimals` of them. '.' is always a separator, ',' only where the
// language writes it so. The conversion is on the digits only, as parseBtc (passkey-bitcoin.ts).
export function parseAssetAmount(input: string, decimals: number, separator = '.'): string | undefined {
  const match = (separator === ',' ? /^(\d*)(?:[.,](\d*))?$/ : /^(\d*)(?:\.(\d*))?$/).exec(input.trim());
  const [, whole = '', fraction = ''] = match ?? [];
  if (fraction.length > decimals) return undefined;
  const digits = `${whole}${fraction.padEnd(decimals, '0')}`.replace(/^0+/, '');
  return digits === '' ? undefined : digits;
}

/**
 * An amount of the network's own coin, for example the network fee of a review, with the decimals the registry gives that
 * coin; undefined while the registry is not loaded.
 */
export function nativeAmount(
  value: bigint,
  network: WalletEvmNetworkId,
  assets: readonly EvmAsset[],
): string | undefined {
  const coin = evmAssetOf(assets, network, 'native');
  return coin && formatAssetBalance(value.toString(), coin);
}

/** What the transaction the device checked pays out; for a cancellation it is nothing. */
export function reviewAmount(
  review: Pick<EvmPaymentReview, 'network' | 'summary'>,
  assets: readonly EvmAsset[],
): string | undefined {
  const { amount, token } = review.summary;
  return token ? formatAssetBalance(amount.toString(), token) : nativeAmount(amount, review.network, assets);
}

export const EVM_SIMULATED_NETWORK = '{{network}} (simulated)';

/**
 * Whether `network` is a simulated chain here. The package signs for the mainnets in Production only and for simulated
 * chains with ids of their own everywhere else, and it refuses an account or a payment of any other chain; so its table
 * for this environment says which one a payment goes to.
 */
export function evmSimulated(network: WalletEvmNetworkId): boolean {
  const env = walletEnvForHost(window.location.hostname);
  const own = evmNetworksOf(env).find(({ blockchain }) => blockchain === network);
  return own !== undefined && findEvmNetwork(own.chainId) === undefined;
}

/** `name` of `network` as the pages show it: a simulated chain never reads like the real network. */
export function evmNetworkLabel(
  network: WalletEvmNetworkId,
  name: string,
  translate: (key: string, values: Record<string, string>) => string,
): string {
  return evmSimulated(network) ? translate(EVM_SIMULATED_NETWORK, { network: name }) : name;
}
