import type {
  WalletAssetRegistry,
  WalletConfig,
  WalletEvmAccount,
  WalletEvmNetworkId,
  WalletEvmPayment,
  WalletRegistryAsset,
} from '@dfx.swiss/core';
import type { EvmPaymentReview } from '@dfx.swiss/wallet';

// Answers of wallet-api and of the wallet package for the EVM networks, as their types describe them. The contracts and
// addresses are invented.
export const RECIPIENT = '0x1111111111111111111111111111111111111111';
export const TOKEN = '0xAbCdEf2222222222222222222222222222222222';
export const HASH = `0x${'ab'.repeat(32)}`;

export function evmConfig(networks: WalletEvmNetworkId[] = ['Ethereum', 'Polygon'], evm: boolean | null = true) {
  return {
    // `null`: a wallet-api that does not name the family.
    families: { bitcoin: true, spark: false, ...(evm === null ? {} : { evm }) },
    networks: Object.fromEntries(networks.map((network) => [network, true])),
  } as unknown as WalletConfig;
}

export function registryAsset(change: Partial<WalletRegistryAsset> = {}): WalletRegistryAsset {
  return {
    id: 'Ethereum/ETH',
    asset: 'ETH',
    network: 'Ethereum',
    family: 'evm',
    symbol: 'ETH',
    name: 'Ether',
    decimals: 18,
    type: 'native',
    contractAddress: null,
    send: true,
    receive: true,
    sortOrder: 1,
    ...change,
  };
}

export const REGISTRY = {
  networks: [
    { id: 'Bitcoin', name: 'Bitcoin', family: 'bitcoin', testnet: false },
    { id: 'Ethereum', name: 'Ethereum', family: 'evm', testnet: false },
    { id: 'Polygon', name: 'Polygon PoS', family: 'evm', testnet: false },
  ],
  assets: [
    registryAsset({
      id: 'Bitcoin/BTC',
      asset: 'BTC',
      network: 'Bitcoin',
      family: 'bitcoin',
      symbol: 'BTC',
      decimals: 8,
    }),
    registryAsset(),
    registryAsset({
      id: 'Ethereum/ZCHF',
      asset: 'ZCHF',
      symbol: 'ZCHF',
      name: 'ZCHF',
      type: 'token',
      contractAddress: TOKEN,
    }),
    registryAsset({
      id: 'Polygon/ZCHF',
      asset: 'ZCHF',
      network: 'Polygon',
      symbol: 'ZCHF',
      name: 'ZCHF',
      type: 'token',
      contractAddress: TOKEN,
    }),
    registryAsset({ id: 'Polygon/POL', asset: 'POL', network: 'Polygon', symbol: 'POL', name: 'POL' }),
  ],
  updatedAt: '2026-12-31T00:00:00.000Z',
} as unknown as WalletAssetRegistry;

export function evmPayment(change: Partial<WalletEvmPayment> = {}): WalletEvmPayment {
  return {
    prepareId: 'p-1',
    network: 'Ethereum',
    from: '0x2222222222222222222222222222222222222222',
    state: 'broadcast',
    kind: 'payment',
    replaces: null,
    versionTransactions: [],
    action: { type: 'transfer', assetId: 'Ethereum/ETH', recipient: RECIPIENT, amount: '1500000000000000000' },
    signing: null,
    fee: null,
    speedUp: { possible: true },
    cancel: { possible: true },
    refusal: null,
    expiresAt: '2026-12-31T00:10:00.000Z',
    hash: HASH,
    confirmations: 0,
    ...change,
  } as WalletEvmPayment;
}

export function evmAccountOf(network: WalletEvmNetworkId, change: Partial<WalletEvmAccount> = {}): WalletEvmAccount {
  return {
    network,
    address: '0x2222222222222222222222222222222222222222',
    chainId: 1,
    syncedAt: null,
    complete: true,
    balances: [],
    outgoing: [],
    unresolved: false,
    ...change,
  } as unknown as WalletEvmAccount;
}

export function evmReview(change: Partial<EvmPaymentReview> = {}): EvmPaymentReview {
  return {
    network: 'Ethereum',
    prepareId: 'p-1',
    kind: 'payment',
    summary: {
      network: { nativeSymbol: 'ETH' },
      amount: BigInt('1500000000000000000'),
      recipient: RECIPIENT,
    },
    payment: { asset: 'native', recipient: RECIPIENT, amount: '1500000000000000000', nonce: '7' },
    feeCeiling: BigInt('42000000000000'),
    l1DataFee: BigInt(0),
    expiresAt: '2026-12-31T00:10:00.000Z',
    ...change,
  } as unknown as EvmPaymentReview;
}
