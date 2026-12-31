import {
  isWalletNetworkEnabled,
  WALLET_EVM_NETWORK_IDS,
  type WalletAssetRegistry,
  type WalletConfig,
  type WalletEvmNetworkId,
  type WalletRegistryAsset,
} from '@dfx.swiss/core';
import type { EvmKeptPayment, EvmPaymentReview } from '@dfx.swiss/wallet';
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

export function evmAssets(registry: WalletAssetRegistry, networks: readonly WalletEvmNetworkId[]): EvmAsset[] {
  return registry.assets.flatMap((entry) => {
    const network = networks.find((id) => id === entry.network);
    const asset = registryAsset(entry);
    if (entry.family !== 'evm' || network === undefined || asset === undefined) return [];
    const networkName = registry.networks.find((item) => item.id === network)?.name ?? network;
    const { id, asset: key, symbol, name, decimals, send } = entry;
    return [{ id, key, symbol, name, decimals, network, networkName, asset, send }];
  });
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

// Every network of the wallet package pays its fees in a coin of 18 decimals (EvmNetwork.nativeSymbol).
const NATIVE_DECIMALS = 18;

/** An amount of the network's own coin, for example the network fee of a review. */
export function nativeAmount(value: bigint, review: Pick<EvmPaymentReview, 'summary'>): string {
  return formatAssetBalance(value.toString(), {
    symbol: review.summary.network.nativeSymbol,
    decimals: NATIVE_DECIMALS,
  });
}

/** What the transaction the device checked pays out; for a cancellation it is nothing. */
export function reviewAmount(review: Pick<EvmPaymentReview, 'summary'>): string {
  const { amount, token } = review.summary;
  return token ? formatAssetBalance(amount.toString(), token) : nativeAmount(amount, review);
}
