const mockAssets = jest.fn();
const mockRegistry = jest.fn();
const mockRoutes = jest.fn();
jest.mock('../components/home/wallet/wallet-client', () => ({
  swapAssetRoutes: () => {
    mockRoutes();
    return { assets: () => mockAssets(), registry: () => mockRegistry() };
  },
}));

import type { WalletAssetRegistry } from '@dfx.swiss/core';
import { act, renderHook } from '@testing-library/react';
import {
  swapPairs,
  useSwapPairs,
  type SwapOrder,
  type SwapPair,
  type SwapServes,
} from '../components/home/wallet/passkey-swap';
import {
  ASSET_LIST_FEATURE,
  DFX_SWAP_FEATURE,
  swapMark,
  withSwapMark,
} from '../components/home/wallet/passkey-swap-support';

// The pairs of /wallet/swap: only what wallet-api names as swappable at DFX (GET /v1/wallet/swap/assets), its registry
// describes and this wallet can pay and receive. The page has no list of its own.
const REGISTRY = {
  networks: [
    { id: 'Bitcoin', name: 'Bitcoin' },
    { id: 'Lightning', name: 'Lightning' },
    { id: 'Spark', name: 'Spark' },
    { id: 'Ethereum', name: 'Ethereum' },
  ],
  assets: [
    { id: 'Bitcoin:BTC', symbol: 'BTC', decimals: 8 },
    { id: 'Spark:BTC', symbol: 'BTC', decimals: 8 },
    { id: 'Ethereum:USDT', symbol: 'USDT', decimals: 6 },
  ],
} as unknown as WalletAssetRegistry;

const FROM_BITCOIN = { assetId: 'Bitcoin:BTC', networkId: 'Bitcoin', dfxAssetId: 1, payment: 'bitcoin' };
const FROM_LIGHTNING = { assetId: 'Spark:BTC', networkId: 'Lightning', dfxAssetId: 2, payment: 'lightning' };
const FROM_SPARK = { assetId: 'Spark:BTC', networkId: 'Spark', dfxAssetId: 3, payment: 'spark' };
const FROM_USDT = { assetId: 'Ethereum:USDT', networkId: 'Ethereum', dfxAssetId: 4, payment: 'evm' };
const TO_BITCOIN = { assetId: 'Bitcoin:BTC', networkId: 'Bitcoin', dfxAssetId: 1, login: 'bitcoin' };
const TO_SPARK = { assetId: 'Spark:BTC', networkId: 'Spark', dfxAssetId: 3, login: 'spark' };

const answer = (sources: unknown[], targets: unknown[] = [TO_BITCOIN]) => ({ updated: 'now', sources, targets });
const ALL: SwapServes = { bitcoin: 'Bitcoin', lightning: true, spark: true };

const BITCOIN = { id: 'Bitcoin:BTC@Bitcoin', symbol: 'BTC', network: 'Bitcoin', decimals: 8, dfxAssetId: 1 };
const LIGHTNING = { id: 'Spark:BTC@Lightning', symbol: 'BTC', network: 'Lightning', decimals: 8, dfxAssetId: 2 };
const LIGHTNING_PAIR: SwapPair = { source: LIGHTNING, target: BITCOIN, payment: 'lightning', login: 'bitcoin' };

const names = (value: unknown, serves: SwapServes = ALL) =>
  swapPairs(value, REGISTRY, serves).map(({ source, target }) => `${source.id} > ${target.id}`);

describe('swapPairs', () => {
  it('describes a pair with the registry and names both assets by their id at DFX', () => {
    expect(swapPairs(answer([FROM_LIGHTNING]), REGISTRY, ALL)).toEqual([LIGHTNING_PAIR]);
  });

  it('pairs every source with every target of another asset, in the order of wallet-api', () => {
    expect(names(answer([FROM_BITCOIN, FROM_SPARK, FROM_LIGHTNING]))).toEqual([
      'Spark:BTC@Spark > Bitcoin:BTC@Bitcoin',
      'Spark:BTC@Lightning > Bitcoin:BTC@Bitcoin',
    ]);
  });

  it('follows the list: another target of wallet-api is offered without a change of the page', () => {
    const usdt = { ...TO_BITCOIN, assetId: 'Ethereum:USDT', dfxAssetId: 4 };
    expect(swapPairs(answer([FROM_BITCOIN], [TO_BITCOIN, usdt]), REGISTRY, ALL)).toEqual([
      {
        source: BITCOIN,
        target: { id: 'Ethereum:USDT@Bitcoin', symbol: 'USDT', network: 'Bitcoin', decimals: 6, dfxAssetId: 4 },
        payment: 'bitcoin',
        login: 'bitcoin',
      },
    ]);
  });

  it('offers the Lightning balance as the target of Bitcoin, over the sign-in of the Spark address', () => {
    const [pair, ...others] = swapPairs(answer([FROM_BITCOIN], [TO_BITCOIN, TO_SPARK]), REGISTRY, ALL);
    expect(pair).toEqual({
      source: BITCOIN,
      target: { id: 'Spark:BTC@Spark', symbol: 'BTC', network: 'Spark', decimals: 8, dfxAssetId: 3 },
      payment: 'bitcoin',
      login: 'spark',
    });
    expect(others).toEqual([]);
    // Lightning and Spark are the same balance: neither is swapped into the other.
    expect(names(answer([FROM_LIGHTNING, FROM_SPARK], [TO_SPARK]))).toEqual([]);
    expect(names(answer([FROM_BITCOIN], [TO_SPARK]), { ...ALL, spark: false })).toEqual([]);
  });

  it.each([
    ['Lightning is not served', [FROM_LIGHTNING], { ...ALL, lightning: false }],
    ['Spark is not served', [FROM_SPARK], { ...ALL, spark: false }],
    ['Bitcoin is not served', [FROM_LIGHTNING], { ...ALL, bitcoin: undefined }],
    ['the wallet is on another Bitcoin network', [FROM_LIGHTNING], { ...ALL, bitcoin: 'BitcoinTestnet4' }],
    ['the way to pay is not built', [FROM_USDT], ALL],
    ['the way to pay is not known', [{ ...FROM_LIGHTNING, payment: 'pigeon' }], ALL],
    ['the registry does not describe the source', [{ ...FROM_LIGHTNING, assetId: 'Spark:NEW' }], ALL],
    ['there is no source', [], ALL],
  ])('offers nothing while %s', (_, sources, serves) => {
    expect(names(answer(sources), serves)).toEqual([]);
  });

  it('leaves out a target that needs another DFX sign-in, or that the registry does not describe', () => {
    expect(names(answer([FROM_BITCOIN], [{ ...TO_SPARK, login: 'evm' }]))).toEqual([]);
    expect(names(answer([FROM_LIGHTNING], [{ ...TO_BITCOIN, assetId: 'Bitcoin:NEW' }]))).toEqual([]);
  });

  it('names a network the registry does not describe by its id', () => {
    const pairs = swapPairs(answer([FROM_LIGHTNING]), { ...REGISTRY, networks: [] }, ALL);
    expect(pairs.map(({ source, target }) => [source.network, target.network])).toEqual([['Lightning', 'Bitcoin']]);
  });

  it.each([
    ['no answer', undefined],
    ['null', null],
    ['an empty object', {}],
    ['lists that are none', { sources: 'x', targets: 1 }],
    ['a null row', answer([null])],
    ['a row without ids', answer([{ payment: 'lightning' }])],
    ['a network that is no text', answer([{ ...FROM_LIGHTNING, networkId: 7 }])],
    ['a DFX id that is no whole number', answer([{ ...FROM_LIGHTNING, dfxAssetId: '2' }])],
  ])('reads %s as no pair', (_, value) => {
    expect(names(value)).toEqual([]);
  });
});

describe('the mark of a payment', () => {
  const order = (patch: Partial<SwapOrder> = {}) => ({ uid: 'Q1', estimatedAmount: 0.00000099, ...patch }) as SwapOrder;

  it('names the order, the target asset of wallet-api and its amount as a decimal text', () => {
    const mark = { orderUid: 'Q1', targetAssetId: 'Bitcoin:BTC', targetAmount: '0.00000099' };
    expect(swapMark(LIGHTNING_PAIR, order())).toEqual(mark);
    const request = { destination: 'x' };
    expect(withSwapMark(request, mark)).toEqual({ destination: 'x', swap: mark });
  });

  it('is none for an order without a public id, and leaves such a request as it is', () => {
    expect(swapMark(LIGHTNING_PAIR, order({ uid: undefined }))).toBeUndefined();
    const request = { destination: 'x' };
    expect(withSwapMark(request, undefined)).toBe(request);
  });
});

describe('useSwapPairs', () => {
  beforeEach(() => {
    mockRoutes.mockReset();
    mockAssets.mockReset().mockResolvedValue(answer([FROM_LIGHTNING]));
    mockRegistry.mockReset().mockResolvedValue(REGISTRY);
  });

  interface Props {
    on?: boolean;
    token?: string;
    serves?: SwapServes;
    reload?: number;
  }
  const settle = () => act(async () => undefined);
  const hook = (initialProps: Props) =>
    renderHook(({ on, token, serves = ALL, reload = 0 }: Props) => useSwapPairs(on, token, serves, reload), {
      initialProps,
    });

  it('reads the features wallet-api names', () => {
    expect([DFX_SWAP_FEATURE, ASSET_LIST_FEATURE]).toEqual(['dfxSwap', 'assetList']);
  });

  it.each([
    ['the swap', mockAssets],
    ['the asset registry', mockRegistry],
  ])('drops the pairs when %s was switched off since', async (_, route) => {
    const view = hook({ on: true, token: 'a' });
    await settle();
    expect(view.result.current).toEqual([LIGHTNING_PAIR]);
    route.mockRejectedValue(Object.assign(new Error('WalletFeatureDisabled'), { statusCode: 403 }));
    view.rerender({ on: true, token: 'a', reload: 1 });
    await settle();
    expect(view.result.current).toEqual([]);
  });

  it('asks nothing while the feature is off, not known, or no wallet is open', async () => {
    const view = hook({ on: false, token: 'a' });
    await settle();
    expect(view.result.current).toEqual([]);
    view.rerender({ on: undefined, token: 'a' });
    await settle();
    expect(view.result.current).toBeUndefined();
    view.rerender({ on: true, token: undefined });
    await settle();
    expect(view.result.current).toBeUndefined();
    expect(mockRoutes).not.toHaveBeenCalled();
  });

  it('answers the pairs of the open wallet, and nothing of them for another session or after the feature went off', async () => {
    const view = hook({ on: true, token: 'a' });
    expect(view.result.current).toBeUndefined();
    await settle();
    expect(view.result.current).toEqual([LIGHTNING_PAIR]);
    expect(mockAssets).toHaveBeenCalledTimes(1);
    expect(mockRegistry).toHaveBeenCalledTimes(1);

    // The served networks change the pairs without another request.
    view.rerender({ on: true, token: 'a', serves: { ...ALL, lightning: false } });
    expect(view.result.current).toEqual([]);
    expect(mockAssets).toHaveBeenCalledTimes(1);

    mockAssets.mockReturnValue(new Promise(() => undefined));
    view.rerender({ on: true, token: 'b' });
    expect(view.result.current).toBeUndefined();
    view.rerender({ on: false, token: 'b' });
    expect(view.result.current).toEqual([]);
  });

  it.each([
    ['the pairs', mockAssets],
    ['the registry', mockRegistry],
  ])('offers nothing when %s cannot be read', async (_, route) => {
    route.mockRejectedValue(Object.assign(new Error('WalletFeatureDisabled'), { statusCode: 403 }));
    const view = hook({ on: true, token: 'a' });
    await settle();
    expect(view.result.current).toEqual([]);
  });

  it('keeps the last pairs while it reads them again, and after a failed second read', async () => {
    const view = hook({ on: true, token: 'a' });
    await settle();
    let fail: (error: Error) => void = () => undefined;
    mockAssets.mockReturnValue(new Promise((_, reject) => (fail = reject)));
    view.rerender({ on: true, token: 'a', reload: 1 });
    expect(view.result.current).toEqual([LIGHTNING_PAIR]);
    await act(async () => fail(new Error('offline')));
    expect(view.result.current).toEqual([LIGHTNING_PAIR]);

    mockAssets.mockResolvedValue(answer([]));
    view.rerender({ on: true, token: 'a', reload: 2 });
    await settle();
    expect(view.result.current).toEqual([]);
  });

  it('reads the pairs again after a failed first read', async () => {
    mockAssets.mockRejectedValueOnce(new Error('offline'));
    const view = hook({ on: true, token: 'a' });
    await settle();
    expect(view.result.current).toEqual([]);
    view.rerender({ on: true, token: 'a', reload: 1 });
    await settle();
    expect(view.result.current).toEqual([LIGHTNING_PAIR]);
  });

  it.each(['resolve', 'reject'])('ignores an answer of a session that is over (%s)', async (way) => {
    let end: () => void = () => undefined;
    mockAssets.mockReturnValueOnce(
      new Promise((resolve, reject) => {
        end = () => (way === 'resolve' ? resolve(answer([])) : reject(new Error('late')));
      }),
    );
    const view = hook({ on: true, token: 'a' });
    view.rerender({ on: true, token: 'b' });
    await settle();
    expect(view.result.current).toEqual([LIGHTNING_PAIR]);
    await act(async () => end());
    expect(view.result.current).toEqual([LIGHTNING_PAIR]);
  });
});
