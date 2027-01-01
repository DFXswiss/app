const mockAssets = jest.fn();
const mockRegistry = jest.fn();
const mockApi = jest.fn();
jest.mock('../components/home/wallet/wallet-client', () => ({
  createWalletApi: () => {
    mockApi();
    return { swapAssets: () => mockAssets(), assets: () => mockRegistry() };
  },
}));

// passkey-live, whose version the pairs are read for, takes a hook of the SDK; nothing here calls it.
jest.mock('@dfx.swiss/react', () => ({ useWalletApi: jest.fn() }));

import type { WalletAssetRegistry } from '@dfx.swiss/core';
import { act, renderHook } from '@testing-library/react';
import { publishLiveVersion } from '../components/home/wallet/passkey-live';
import {
  SWAP_FEATURES,
  swapPairs,
  useSwapPairs,
  type SwapPair,
  type SwapServes,
} from '../components/home/wallet/passkey-swap';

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
const TO_USDT = { ...TO_BITCOIN, assetId: 'Ethereum:USDT', dfxAssetId: 4 };

const answer = (sources: unknown[], targets: unknown[] = [TO_SPARK]) => ({ updated: 'now', sources, targets });
const ALL: SwapServes = { bitcoin: 'Bitcoin', spark: true };

const BITCOIN = { id: 'Bitcoin:BTC@Bitcoin', symbol: 'BTC', network: 'Bitcoin', decimals: 8, dfxAssetId: 1 };
const SPARK = { id: 'Spark:BTC@Spark', symbol: 'BTC', network: 'Spark', decimals: 8, dfxAssetId: 3 };
const BITCOIN_PAIR: SwapPair = { source: BITCOIN, target: SPARK, payment: 'bitcoin', login: 'spark' };

const names = (value: unknown, serves: SwapServes = ALL) =>
  swapPairs(value, REGISTRY, serves).map(({ source, target }) => `${source.id} > ${target.id}`);

describe('swapPairs', () => {
  it('describes a pair with the registry and names both assets by their id at DFX', () => {
    expect(swapPairs(answer([FROM_BITCOIN]), REGISTRY, ALL)).toEqual([BITCOIN_PAIR]);
  });

  it('pairs a source with every target of another asset, in the order of wallet-api', () => {
    expect(names(answer([FROM_BITCOIN], [TO_BITCOIN, TO_USDT, TO_SPARK]))).toEqual([
      'Bitcoin:BTC@Bitcoin > Ethereum:USDT@Bitcoin',
      'Bitcoin:BTC@Bitcoin > Spark:BTC@Spark',
    ]);
  });

  it('follows the list: another target of wallet-api is offered without a change of the page', () => {
    expect(swapPairs(answer([FROM_BITCOIN], [TO_BITCOIN, TO_USDT]), REGISTRY, ALL)).toEqual([
      {
        source: BITCOIN,
        target: { id: 'Ethereum:USDT@Bitcoin', symbol: 'USDT', network: 'Bitcoin', decimals: 6, dfxAssetId: 4 },
        payment: 'bitcoin',
        login: 'bitcoin',
      },
    ]);
  });

  it('offers the Lightning balance as the target of Bitcoin, over the sign-in of the Spark address', () => {
    expect(swapPairs(answer([FROM_BITCOIN], [TO_BITCOIN, TO_SPARK]), REGISTRY, ALL)).toEqual([BITCOIN_PAIR]);
    expect(names(answer([FROM_BITCOIN], [TO_SPARK]), { ...ALL, spark: false })).toEqual([]);
  });

  // wallet-api sends no live event for the status of a Spark send, so the page could follow such a payment only on a
  // timer: it is not offered, whatever wallet-api names and the wallet serves.
  it('leaves out every source that is paid over Lightning or Spark, and keeps the Bitcoin source beside them', () => {
    expect(names(answer([FROM_LIGHTNING, FROM_SPARK], [TO_BITCOIN]))).toEqual([]);
    expect(names(answer([FROM_LIGHTNING, FROM_BITCOIN, FROM_SPARK], [TO_BITCOIN, TO_SPARK]))).toEqual([
      'Bitcoin:BTC@Bitcoin > Spark:BTC@Spark',
    ]);
  });

  it.each([
    ['Bitcoin is not served', [FROM_BITCOIN], { ...ALL, bitcoin: undefined }],
    ['the wallet is on another Bitcoin network', [FROM_BITCOIN], { ...ALL, bitcoin: 'BitcoinTestnet4' }],
    ['the way to pay is not built', [FROM_USDT], ALL],
    ['the way to pay is not known', [{ ...FROM_BITCOIN, payment: 'pigeon' }], ALL],
    ['the registry does not describe the source', [{ ...FROM_BITCOIN, assetId: 'Bitcoin:NEW' }], ALL],
    ['there is no source', [], ALL],
  ])('offers nothing while %s', (_, sources, serves) => {
    expect(names(answer(sources), serves)).toEqual([]);
  });

  it('leaves out a target that needs another DFX sign-in, or that the registry does not describe', () => {
    expect(names(answer([FROM_BITCOIN], [{ ...TO_SPARK, login: 'evm' }]))).toEqual([]);
    expect(names(answer([FROM_BITCOIN], [{ ...TO_SPARK, assetId: 'Spark:NEW' }]))).toEqual([]);
  });

  it('names a network the registry does not describe by its id', () => {
    const pairs = swapPairs(answer([FROM_BITCOIN]), { ...REGISTRY, networks: [] }, ALL);
    expect(pairs.map(({ source, target }) => [source.network, target.network])).toEqual([['Bitcoin', 'Spark']]);
  });

  it.each([
    ['no answer', undefined],
    ['null', null],
    ['an empty object', {}],
    ['lists that are none', { sources: 'x', targets: 1 }],
    ['a null row', answer([null])],
    ['a row without ids', answer([{ payment: 'bitcoin' }])],
    ['a network that is no text', answer([{ ...FROM_BITCOIN, networkId: 7 }])],
    ['a DFX id that is no whole number', answer([{ ...FROM_BITCOIN, dfxAssetId: '1' }])],
  ])('reads %s as no pair', (_, value) => {
    expect(names(value)).toEqual([]);
  });
});

describe('useSwapPairs', () => {
  beforeEach(() => {
    mockApi.mockReset();
    mockAssets.mockReset().mockResolvedValue(answer([FROM_BITCOIN]));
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
    expect(SWAP_FEATURES).toEqual(['dfxSwap', 'assetList']);
  });

  it.each([
    ['the swap', mockAssets],
    ['the asset registry', mockRegistry],
  ])('drops the pairs when %s was switched off since', async (_, route) => {
    const view = hook({ on: true, token: 'a' });
    await settle();
    expect(view.result.current).toEqual([BITCOIN_PAIR]);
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
    expect(mockApi).not.toHaveBeenCalled();
  });

  it('answers the pairs of the open wallet, and nothing of them for another session or after the feature went off', async () => {
    const view = hook({ on: true, token: 'a' });
    expect(view.result.current).toBeUndefined();
    await settle();
    expect(view.result.current).toEqual([BITCOIN_PAIR]);
    expect(mockAssets).toHaveBeenCalledTimes(1);
    expect(mockRegistry).toHaveBeenCalledTimes(1);

    // The served networks change the pairs without another request.
    view.rerender({ on: true, token: 'a', serves: { ...ALL, spark: false } });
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
    expect(view.result.current).toEqual([BITCOIN_PAIR]);
    await act(async () => fail(new Error('offline')));
    expect(view.result.current).toEqual([BITCOIN_PAIR]);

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
    expect(view.result.current).toEqual([BITCOIN_PAIR]);
  });

  // A read wallet-api did not answer says nothing about the pairs, and the event that announced a change is not sent a
  // second time: the read is repeated until it is answered, so old pairs do not stay until unrelated news arrive.
  describe('a read wallet-api did not answer', () => {
    beforeEach(() => jest.useFakeTimers());
    afterEach(() => jest.useRealTimers());
    const wait = (ms: number) =>
      act(async () => {
        jest.advanceTimersByTime(ms);
      });

    it.each([
      ['the pairs', mockAssets],
      ['the registry', mockRegistry],
    ])('is repeated for %s until it is answered, without another reload', async (_, route) => {
      const view = hook({ on: true, token: 'a' });
      await settle();
      expect(view.result.current).toEqual([BITCOIN_PAIR]);

      // wallet-api names no source any more; the read that an event announced fails twice.
      mockAssets.mockResolvedValue(answer([]));
      route.mockRejectedValueOnce(new Error('offline')).mockRejectedValueOnce(new Error('offline'));
      view.rerender({ on: true, token: 'a', reload: 1 });
      await settle();
      expect(mockAssets).toHaveBeenCalledTimes(2);
      expect(view.result.current).toEqual([BITCOIN_PAIR]);
      await wait(1000);
      expect(mockAssets).toHaveBeenCalledTimes(3);
      expect(view.result.current).toEqual([BITCOIN_PAIR]);
      await wait(2000);
      expect(mockAssets).toHaveBeenCalledTimes(4);
      expect(view.result.current).toEqual([]);
      await wait(120_000);
      expect(mockAssets).toHaveBeenCalledTimes(4);
    });

    it('is repeated from the first read on, and ends with the page', async () => {
      mockAssets.mockRejectedValue(new Error('offline'));
      const view = hook({ on: true, token: 'a' });
      await settle();
      expect(view.result.current).toEqual([]);
      await wait(1000);
      expect(mockAssets).toHaveBeenCalledTimes(2);
      mockAssets.mockResolvedValue(answer([FROM_BITCOIN]));
      await wait(2000);
      expect(view.result.current).toEqual([BITCOIN_PAIR]);
      expect(mockAssets).toHaveBeenCalledTimes(3);

      mockAssets.mockRejectedValue(new Error('offline'));
      view.rerender({ on: true, token: 'a', reload: 1 });
      await settle();
      view.unmount();
      await wait(120_000);
      expect(mockAssets).toHaveBeenCalledTimes(4);
    });

    it('is not repeated when wallet-api refuses it: the swap is off', async () => {
      mockAssets.mockRejectedValue(Object.assign(new Error('WalletFeatureDisabled'), { statusCode: 403 }));
      const view = hook({ on: true, token: 'a' });
      await settle();
      await wait(120_000);
      expect(mockAssets).toHaveBeenCalledTimes(1);
      expect(view.result.current).toEqual([]);
    });

    it('gives way to the next reload: one read, not two', async () => {
      mockAssets.mockRejectedValue(new Error('offline'));
      const view = hook({ on: true, token: 'a' });
      await settle();
      view.rerender({ on: true, token: 'a', reload: 1 });
      await settle();
      expect(mockAssets).toHaveBeenCalledTimes(2);
      await wait(999);
      expect(mockAssets).toHaveBeenCalledTimes(2);
      await wait(1);
      expect(mockAssets).toHaveBeenCalledTimes(3);
    });
  });

  // CONTRIBUTING.md, hard rule on events, point 6: pairs that changed with a version only the safety poll raised are an
  // event the stream lost, and are logged as that.
  it('logs pairs the safety poll found changed, and none an event announced or that stayed the same', async () => {
    const logged = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const lostEvents = () => logged.mock.calls.filter(([text]) => String(text).includes('safety poll'));
    try {
      const view = hook({ on: true, token: 'a' });
      await settle();
      act(() => publishLiveVersion(true));
      view.rerender({ on: true, token: 'a', reload: 1 });
      await settle();
      expect(lostEvents()).toHaveLength(0);

      mockAssets.mockResolvedValue(answer([]));
      act(() => publishLiveVersion());
      view.rerender({ on: true, token: 'a', reload: 2 });
      await settle();
      expect(view.result.current).toEqual([]);
      expect(lostEvents()).toHaveLength(0);

      mockAssets.mockResolvedValue(answer([FROM_BITCOIN]));
      act(() => publishLiveVersion(true));
      view.rerender({ on: true, token: 'a', reload: 3 });
      await settle();
      expect(view.result.current).toEqual([BITCOIN_PAIR]);
      expect(lostEvents().map(([text]) => text)).toEqual([
        'The safety poll of the open wallet found a change its event stream did not deliver: the pairs of the swap.',
      ]);
    } finally {
      logged.mockRestore();
    }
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
    expect(view.result.current).toEqual([BITCOIN_PAIR]);
    await act(async () => end());
    expect(view.result.current).toEqual([BITCOIN_PAIR]);
  });
});
