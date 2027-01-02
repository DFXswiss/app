// `networks` of GET /v1/wallet/config, read by the typed checks of @dfx.swiss/core (DFXswiss/packages#398), which the
// wallet uses (passkey-desk.tsx, passkey-network-mode.ts, passkey-tx-detail.tsx, util/waystone-wallet.ts): wallet-api is
// the only authority over each network of the wallet; a missing, invalid, unknown or false entry grants no access. These
// cases pin that contract of the installed package, so a release that changes it fails here.
import {
  enabledWalletNetworks,
  isWalletNetworkEnabled,
  isWalletNetworkId,
  WALLET_EVM_NETWORK_IDS,
  WALLET_NETWORK_IDS,
  walletNetworkAvailability,
  type WalletConfig,
} from '@dfx.swiss/core';

const NONE = Object.fromEntries(WALLET_NETWORK_IDS.map((id) => [id, false]));

// A config answer as wallet-api may send it, also malformed.
function config(value: unknown): WalletConfig | undefined {
  return value as WalletConfig | undefined;
}

describe('walletNetworkAvailability of @dfx.swiss/core', () => {
  it('names exactly the thirteen networks of the registry', () => {
    expect(WALLET_NETWORK_IDS).toEqual([
      'Bitcoin',
      'BitcoinMutinynet',
      'BitcoinTestnet4',
      'BitcoinRegtest',
      'Spark',
      'Lightning',
      'Ethereum',
      'BinanceSmartChain',
      'Polygon',
      'Arbitrum',
      'Optimism',
      'Base',
      'Waystone',
    ]);
  });

  it('names the six EVM networks, each one of the registry', () => {
    expect(WALLET_EVM_NETWORK_IDS).toEqual([
      'Ethereum',
      'BinanceSmartChain',
      'Polygon',
      'Arbitrum',
      'Optimism',
      'Base',
    ]);
    expect(WALLET_NETWORK_IDS).toEqual(expect.arrayContaining([...WALLET_EVM_NETWORK_IDS]));
  });

  it.each([
    ['no answer', undefined],
    ['null', null],
    ['a wallet-api before the field', { families: { bitcoin: true, spark: true, evm: true }, features: {} }],
    ['networks null', { networks: null }],
    ['networks a list', { networks: ['Bitcoin', 'Waystone'] }],
    ['networks a text', { networks: 'Bitcoin' }],
    ['an empty object', { networks: {} }],
  ])('offers no network for %s', (_name, value) => {
    expect(walletNetworkAvailability(config(value))).toEqual(NONE);
    expect(enabledWalletNetworks(config(value))).toEqual([]);
  });

  it('offers a network only where its entry is exactly true', () => {
    const availability = walletNetworkAvailability(
      config({
        networks: {
          Bitcoin: true,
          BitcoinMutinynet: false,
          BitcoinTestnet4: 'true',
          BitcoinRegtest: 1,
          Spark: null,
          Lightning: true,
          Waystone: true,
          // Unknown identifiers are ignored and grant nothing.
          Avalanche: true,
          waystone: true,
        },
      }),
    );
    expect(availability).toEqual({ ...NONE, Bitcoin: true, Lightning: true, Waystone: true });
    expect(Object.isFrozen(availability)).toBe(true);
  });

  it('reads the DEV contract: Waystone on Testnet, every Bitcoin test chain off', () => {
    const availability = walletNetworkAvailability(
      config({
        networks: {
          Bitcoin: true,
          BitcoinMutinynet: false,
          BitcoinTestnet4: false,
          BitcoinRegtest: false,
          Spark: true,
          Lightning: true,
          Ethereum: true,
          Waystone: true,
        },
      }),
    );
    expect(availability.Waystone).toBe(true);
    expect(availability.BitcoinMutinynet || availability.BitcoinTestnet4 || availability.BitcoinRegtest).toBe(false);
  });

  it('takes no entry inherited from the prototype', () => {
    const networks = Object.create({ Bitcoin: true }) as Record<string, unknown>;
    expect(walletNetworkAvailability(config({ networks })).Bitcoin).toBe(false);
    expect(isWalletNetworkEnabled(config({ networks }), 'Bitcoin')).toBe(false);
  });
});

describe('isWalletNetworkEnabled and isWalletNetworkId of @dfx.swiss/core', () => {
  it('offers a registry network only where it is known and on', () => {
    const answer = config({ networks: { Ethereum: true, Spark: false, Polygon: true, Avalanche: true } });
    expect(isWalletNetworkEnabled(answer, 'Ethereum')).toBe(true);
    expect(isWalletNetworkEnabled(answer, 'Spark')).toBe(false);
    expect(isWalletNetworkEnabled(answer, 'Polygon')).toBe(true);
    expect(isWalletNetworkEnabled(answer, 'Avalanche' as never)).toBe(false);
    expect(isWalletNetworkEnabled(undefined, 'Ethereum')).toBe(false);
    expect(isWalletNetworkId('Waystone')).toBe(true);
    expect(isWalletNetworkId('waystone')).toBe(false);
    expect(isWalletNetworkId(undefined)).toBe(false);
  });
});
