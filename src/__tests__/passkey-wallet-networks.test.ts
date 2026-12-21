// `networks` of GET /v1/wallet/config (passkey-wallet-networks.ts): wallet-api is the only authority over each network
// of the wallet; a missing, invalid, unknown or false entry grants no access.
import {
  isWalletNetworkId,
  networkPolicyOf,
  registryNetworkOn,
  WALLET_NETWORK_IDS,
} from '../components/home/wallet/passkey-wallet-networks';

const NONE = Object.fromEntries(WALLET_NETWORK_IDS.map((id) => [id, false]));

describe('networkPolicyOf', () => {
  it('names exactly the eight networks of the registry', () => {
    expect(WALLET_NETWORK_IDS).toEqual([
      'Bitcoin',
      'BitcoinMutinynet',
      'BitcoinTestnet4',
      'BitcoinRegtest',
      'Spark',
      'Lightning',
      'Ethereum',
      'Waystone',
    ]);
  });

  it.each([
    ['no answer', undefined],
    ['null', null],
    ['a wallet-api before the field', { families: { bitcoin: true, spark: true, evm: true }, features: {} }],
    ['networks null', { networks: null }],
    ['networks a list', { networks: ['Bitcoin', 'Waystone'] }],
    ['networks a text', { networks: 'Bitcoin' }],
    ['an empty object', { networks: {} }],
  ])('offers no network for %s', (_name, config) => {
    expect(networkPolicyOf(config)).toEqual(NONE);
  });

  it('offers a network only where its entry is exactly true', () => {
    const policy = networkPolicyOf({
      networks: {
        Bitcoin: true,
        BitcoinMutinynet: false,
        BitcoinTestnet4: 'true',
        BitcoinRegtest: 1,
        Spark: null,
        Lightning: true,
        Waystone: true,
        // Unknown identifiers are ignored and grant nothing.
        Polygon: true,
        waystone: true,
      },
    });
    expect(policy).toEqual({ ...NONE, Bitcoin: true, Lightning: true, Waystone: true });
    expect(Object.isFrozen(policy)).toBe(true);
  });

  it('reads the DEV contract: Waystone on Testnet, every Bitcoin test chain off', () => {
    const policy = networkPolicyOf({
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
    });
    expect(policy.Waystone).toBe(true);
    expect(policy.BitcoinMutinynet || policy.BitcoinTestnet4 || policy.BitcoinRegtest).toBe(false);
  });

  it('takes no entry inherited from the prototype', () => {
    const networks = Object.create({ Bitcoin: true }) as Record<string, unknown>;
    expect(networkPolicyOf({ networks }).Bitcoin).toBe(false);
  });
});

describe('registryNetworkOn and isWalletNetworkId', () => {
  it('offers a registry network only where it is known and on', () => {
    const policy = networkPolicyOf({ networks: { Ethereum: true, Spark: false } });
    expect(registryNetworkOn(policy, 'Ethereum')).toBe(true);
    expect(registryNetworkOn(policy, 'Spark')).toBe(false);
    expect(registryNetworkOn(policy, 'Polygon')).toBe(false);
    expect(registryNetworkOn(policy, undefined)).toBe(false);
    expect(isWalletNetworkId('Waystone')).toBe(true);
    expect(isWalletNetworkId('waystone')).toBe(false);
  });
});
