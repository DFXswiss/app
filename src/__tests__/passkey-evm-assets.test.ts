let mockEnv = 'prd';
jest.mock('../components/home/wallet/passkey-host', () => ({
  ...jest.requireActual('../components/home/wallet/passkey-host'),
  walletEnvForHost: () => mockEnv,
}));

import {
  evmAssetOf,
  evmAssets,
  evmNetworkLabel,
  evmNetworks,
  evmSimulated,
  nativeAmount,
  parseAssetAmount,
  reviewAmount,
} from '../components/home/wallet/passkey-evm-assets';
import { evmConfig, evmReview, REGISTRY, registryAsset, TOKEN } from '../__fixtures__/evm-wallet';

describe('evmNetworks', () => {
  it('names exactly the EVM networks the config reports as on while the family is on', () => {
    expect(evmNetworks(evmConfig(['Polygon', 'Ethereum']))).toEqual(['Ethereum', 'Polygon']);
    expect(evmNetworks(evmConfig([]))).toEqual([]);
  });

  it('is empty while the family is off or absent, and without a config', () => {
    expect(evmNetworks(evmConfig(['Ethereum'], false))).toEqual([]);
    expect(evmNetworks(evmConfig(['Ethereum'], null))).toEqual([]);
    expect(evmNetworks({} as never)).toEqual([]);
    expect(evmNetworks(undefined)).toEqual([]);
  });
});

describe('evmAssets', () => {
  it('lists the registry’s EVM assets of the offered networks with the registry’s names', () => {
    const assets = evmAssets(REGISTRY, ['Ethereum', 'Polygon']);
    expect(assets.map(({ id, networkName }) => [id, networkName])).toEqual([
      ['Ethereum/ETH', 'Ethereum'],
      ['Ethereum/ZCHF', 'Ethereum'],
      ['Polygon/ZCHF', 'Polygon PoS'],
      ['Polygon/POL', 'Polygon PoS'],
    ]);
    expect(assets[0]).toEqual({
      id: 'Ethereum/ETH',
      key: 'ETH',
      symbol: 'ETH',
      name: 'Ether',
      decimals: 18,
      network: 'Ethereum',
      networkName: 'Ethereum',
      asset: 'native',
      send: true,
    });
    expect(assets[1].asset).toEqual({ token: TOKEN });
    expect(evmAssets(REGISTRY, ['Polygon']).map(({ id }) => id)).toEqual(['Polygon/ZCHF', 'Polygon/POL']);
  });

  it('leaves out a token without a contract, and names a network the registry does not describe by its id', () => {
    const registry = {
      ...REGISTRY,
      networks: [],
      assets: [registryAsset(), registryAsset({ id: 'Ethereum/X', type: 'token', contractAddress: null })],
    };
    expect(evmAssets(registry, ['Ethereum'])).toEqual([
      expect.objectContaining({ id: 'Ethereum/ETH', networkName: 'Ethereum' }),
    ]);
  });

  it('leaves out a network whose own coin the registry does not name: its fee could not be shown', () => {
    const assets = REGISTRY.assets.filter(({ id }) => id !== 'Polygon/POL');
    expect(evmAssets({ ...REGISTRY, assets }, ['Ethereum', 'Polygon']).map(({ id }) => id)).toEqual([
      'Ethereum/ETH',
      'Ethereum/ZCHF',
    ]);
  });
});

it('finds the asset a payment moves by its network and contract, whatever the case of the address', () => {
  const assets = evmAssets(REGISTRY, ['Ethereum', 'Polygon']);
  expect(evmAssetOf(assets, 'Polygon', 'native')?.id).toBe('Polygon/POL');
  expect(evmAssetOf(assets, 'Polygon', { token: TOKEN.toLowerCase() })?.id).toBe('Polygon/ZCHF');
  expect(evmAssetOf(assets, 'Ethereum', { token: '0x3' })).toBeUndefined();
  expect(evmAssetOf(assets, 'Base', 'native')).toBeUndefined();
});

it.each([
  ['1.5', 18, '.', '1500000000000000000'],
  ['0.000001', 6, '.', '1'],
  [' 12 ', 0, '.', '12'],
  ['.5', 2, '.', '50'],
  ['5.', 2, '.', '500'],
  ['1,5', 2, ',', '150'],
  ['1.5', 2, ',', '150'],
  // Large amounts keep every digit.
  ['123456789012.123456789012345678', 18, '.', '123456789012123456789012345678'],
  ['1,5', 2, '.', undefined],
  ['1.234', 2, '.', undefined],
  ['1.2.3', 2, '.', undefined],
  ['0', 18, '.', undefined],
  ['', 18, '.', undefined],
  ['-1', 18, '.', undefined],
  ['1e3', 18, '.', undefined],
])('reads the typed amount %s with %i decimals and the separator %s as %s', (input, decimals, separator, units) => {
  expect(parseAssetAmount(input, decimals, separator)).toBe(units);
});

it('takes the point as the separator when none is named', () => {
  expect(parseAssetAmount('1.5', 1)).toBe('15');
});

it('shows amounts in the asset the checked transaction moves', () => {
  const assets = evmAssets(REGISTRY, ['Ethereum']);
  const review = evmReview();
  expect(nativeAmount(BigInt('42000000000000'), 'Ethereum', assets)).toBe('0.000042 ETH');
  expect(reviewAmount(review, assets)).toBe('1.5 ETH');
  const token = { summary: { ...review.summary, amount: BigInt(2_500_000), token: { symbol: 'USDT', decimals: 6 } } };
  expect(reviewAmount(token as never, assets)).toBe('2.5 USDT');
});

it('takes the decimals of a network’s own coin from the registry, and names no amount without them', () => {
  const coin = registryAsset({ symbol: 'SIX', decimals: 6 });
  const assets = evmAssets({ ...REGISTRY, assets: [coin] }, ['Ethereum']);
  expect(nativeAmount(BigInt(2_500_000), 'Ethereum', assets)).toBe('2.5 SIX');
  expect(nativeAmount(BigInt(1), 'Polygon', assets)).toBeUndefined();
  expect(reviewAmount(evmReview(), [])).toBeUndefined();
});

// Outside Production the package signs for simulated chains with ids of their own.
describe('the simulated networks', () => {
  const label = (network: 'Ethereum') =>
    evmNetworkLabel(network, 'Ethereum', (key, values) => key.replace('{{network}}', values.network));

  it.each(['loc', 'dev', 'stg'])('are named as simulated on %s', (env) => {
    mockEnv = env;
    expect(evmSimulated('Ethereum')).toBe(true);
    expect(label('Ethereum')).toBe('Ethereum (simulated)');
  });

  it('are the real ones in Production, and a network the package does not sign for is none', () => {
    mockEnv = 'prd';
    expect(evmSimulated('Ethereum')).toBe(false);
    expect(label('Ethereum')).toBe('Ethereum');
    mockEnv = 'dev';
    expect(evmSimulated('Unknown' as never)).toBe(false);
  });
});
