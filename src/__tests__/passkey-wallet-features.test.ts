// The wallet features wallet-api offers, read from `features` of GET /v1/wallet/config (owner rule of 2026-12-15: the
// switch of a wallet feature lives only in wallet-api). Off before the answer, after a failure and for a missing key.
const mockWalletConfig = jest.fn();
jest.mock('../components/home/wallet/wallet-client', () => ({
  createWalletClient: () => ({ walletConfig: () => mockWalletConfig() }),
}));

import { act, renderHook, waitFor } from '@testing-library/react';
import {
  EMAIL_LOGIN_FEATURE,
  isLoadedWalletFeatureEnabled,
  isWalletFeatureEnabled,
  loadedWalletConfig,
  loadWalletFeatures,
  refreshWalletFeatures,
  resetWalletFeatures,
  RETRY_DELAYS_MS,
  subscribeWalletFeatures,
  useWalletFeature,
  useWalletFeatureState,
} from '../components/home/wallet/passkey-wallet-features';

describe('isWalletFeatureEnabled', () => {
  it('reads a switch that wallet-api reports on', () => {
    expect(
      isWalletFeatureEnabled(
        {
          networks: {
            Bitcoin: true,
            BitcoinMutinynet: true,
            BitcoinTestnet4: true,
            BitcoinRegtest: true,
            Spark: true,
            Lightning: true,
            Ethereum: true,
            Waystone: true,
          },
          families: {},
          features: { fiatBalances: true },
        },
        'fiatBalances',
      ),
    ).toBe(true);
  });

  it('reads a switch that wallet-api reports off', () => {
    expect(
      isWalletFeatureEnabled(
        {
          networks: {
            Bitcoin: true,
            BitcoinMutinynet: true,
            BitcoinTestnet4: true,
            BitcoinRegtest: true,
            Spark: true,
            Lightning: true,
            Ethereum: true,
            Waystone: true,
          },
          families: {},
          features: { fiatBalances: false },
        },
        'fiatBalances',
      ),
    ).toBe(false);
  });

  it('counts a switch that wallet-api does not report as off', () => {
    expect(
      isWalletFeatureEnabled(
        {
          networks: {
            Bitcoin: true,
            BitcoinMutinynet: true,
            BitcoinTestnet4: true,
            BitcoinRegtest: true,
            Spark: true,
            Lightning: true,
            Ethereum: true,
            Waystone: true,
          },
          families: {},
          features: { liveUpdates: true },
        },
        'fiatBalances',
      ),
    ).toBe(false);
  });

  it('counts every switch as off for a config without features', () => {
    expect(
      isWalletFeatureEnabled(
        {
          networks: {
            Bitcoin: true,
            BitcoinMutinynet: true,
            BitcoinTestnet4: true,
            BitcoinRegtest: true,
            Spark: true,
            Lightning: true,
            Ethereum: true,
            Waystone: true,
          },
          families: {},
        },
        'fiatBalances',
      ),
    ).toBe(false);
    expect(
      isWalletFeatureEnabled(
        {
          networks: {
            Bitcoin: true,
            BitcoinMutinynet: true,
            BitcoinTestnet4: true,
            BitcoinRegtest: true,
            Spark: true,
            Lightning: true,
            Ethereum: true,
            Waystone: true,
          },
          families: {},
          features: null,
        },
        'fiatBalances',
      ),
    ).toBe(false);
    expect(
      isWalletFeatureEnabled(
        {
          networks: {
            Bitcoin: true,
            BitcoinMutinynet: true,
            BitcoinTestnet4: true,
            BitcoinRegtest: true,
            Spark: true,
            Lightning: true,
            Ethereum: true,
            Waystone: true,
          },
          families: {},
          features: 'fiatBalances',
        },
        'fiatBalances',
      ),
    ).toBe(false);
    expect(isWalletFeatureEnabled(undefined, 'fiatBalances')).toBe(false);
    expect(isWalletFeatureEnabled(null, 'fiatBalances')).toBe(false);
  });

  it('takes only true as on', () => {
    expect(isWalletFeatureEnabled({ features: { fiatBalances: 'true' } }, 'fiatBalances')).toBe(false);
    expect(isWalletFeatureEnabled({ features: { fiatBalances: 1 } }, 'fiatBalances')).toBe(false);
  });

  it('never reads a name of the object prototype as a switch', () => {
    expect(isWalletFeatureEnabled({ features: {} }, 'toString')).toBe(false);
    expect(isWalletFeatureEnabled({ features: {} }, '__proto__')).toBe(false);
  });
});

// The config this module loads once per page for the screens without a config of their own (the sign-in screens).
describe('the loaded wallet features', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    resetWalletFeatures();
  });

  it('names the feature of the e-mail account', () => {
    expect(EMAIL_LOGIN_FEATURE).toBe('emailPasswordLogin');
  });

  it('is off before the config is in, then follows `features`', async () => {
    mockWalletConfig.mockResolvedValue({ features: { emailPasswordLogin: true, liveUpdates: 'yes' } });
    expect(isLoadedWalletFeatureEnabled('emailPasswordLogin')).toBe(false);
    await loadWalletFeatures();
    expect(isLoadedWalletFeatureEnabled('emailPasswordLogin')).toBe(true);
    // Only `true` counts as on.
    expect(isLoadedWalletFeatureEnabled('liveUpdates')).toBe(false);
    expect(isLoadedWalletFeatureEnabled('unknown')).toBe(false);
  });

  it('reads the config again on refresh, keeps the loaded one until the answer and after a failure', async () => {
    const first = { features: { waystoneRegtest: true, transactionPasskeyConfirmation: true } };
    const second = { features: { waystoneRegtest: true, transactionPasskeyConfirmation: false } };
    mockWalletConfig.mockResolvedValueOnce(first);
    await loadWalletFeatures();
    // A plain load after the answer reads nothing again.
    await loadWalletFeatures();
    expect(mockWalletConfig).toHaveBeenCalledTimes(1);

    let answer!: (config: unknown) => void;
    mockWalletConfig.mockReturnValueOnce(
      new Promise((resolve) => {
        answer = resolve;
      }),
    );
    const listener = jest.fn();
    const unsubscribe = subscribeWalletFeatures(listener);
    const refreshing = refreshWalletFeatures();
    // A refresh under way is not started twice: the second call hands out the same one.
    const again = refreshWalletFeatures();
    expect(again).toBe(refreshing);
    // Once the request went out (the client loads lazily), there is exactly one more, and the loaded config stays.
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(mockWalletConfig).toHaveBeenCalledTimes(2);
    expect(loadedWalletConfig()).toBe(first);
    answer(second);
    await Promise.all([refreshing, again]);
    expect(mockWalletConfig).toHaveBeenCalledTimes(2);
    expect(loadedWalletConfig()).toBe(second);
    expect(listener).toHaveBeenCalled();
    // After it ended, a new refresh reads again.
    mockWalletConfig.mockResolvedValueOnce(first);
    await refreshWalletFeatures();
    expect(mockWalletConfig).toHaveBeenCalledTimes(3);
    expect(loadedWalletConfig()).toBe(first);

    mockWalletConfig.mockRejectedValueOnce(new Error('offline'));
    await refreshWalletFeatures();
    expect(loadedWalletConfig()).toBe(first);
    unsubscribe();
  });

  it('loads the config once on a refresh before any answer', async () => {
    mockWalletConfig.mockResolvedValue({ features: {} });
    await refreshWalletFeatures();
    expect(mockWalletConfig).toHaveBeenCalledTimes(1);
  });

  it('hands out the loaded config itself, none before it is in or after a reset', async () => {
    const config = { features: { waystoneRegtest: true } };
    mockWalletConfig.mockResolvedValue(config);
    expect(loadedWalletConfig()).toBeUndefined();
    await loadWalletFeatures();
    expect(loadedWalletConfig()).toBe(config);
    resetWalletFeatures();
    expect(loadedWalletConfig()).toBeUndefined();
  });

  it('asks wallet-api once per page', async () => {
    mockWalletConfig.mockResolvedValue({ features: {} });
    await Promise.all([loadWalletFeatures(), loadWalletFeatures()]);
    await loadWalletFeatures();
    expect(mockWalletConfig).toHaveBeenCalledTimes(1);
  });

  it.each([
    [
      {
        networks: {
          Bitcoin: true,
          BitcoinMutinynet: true,
          BitcoinTestnet4: true,
          BitcoinRegtest: true,
          Spark: true,
          Lightning: true,
          Ethereum: true,
          Waystone: true,
        },
        families: {},
      },
    ],
    [{ features: null }],
    [{ features: ['emailPasswordLogin'] }],
    [null],
    [undefined],
  ])('counts every feature off for the answer %j', async (config) => {
    mockWalletConfig.mockResolvedValue(config);
    await loadWalletFeatures();
    expect(isLoadedWalletFeatureEnabled('emailPasswordLogin')).toBe(false);
  });

  it('stays off after a failure and asks again on the next load', async () => {
    mockWalletConfig.mockRejectedValueOnce(new Error('network'));
    await loadWalletFeatures();
    expect(isLoadedWalletFeatureEnabled('emailPasswordLogin')).toBe(false);
    mockWalletConfig.mockResolvedValue({ features: { emailPasswordLogin: true } });
    await loadWalletFeatures();
    expect(isLoadedWalletFeatureEnabled('emailPasswordLogin')).toBe(true);
    expect(mockWalletConfig).toHaveBeenCalledTimes(2);
  });

  it('tells its listeners when the answer is in, until they leave', async () => {
    const listener = jest.fn();
    const stop = subscribeWalletFeatures(listener);
    mockWalletConfig.mockResolvedValue({ features: {} });
    await loadWalletFeatures();
    expect(listener).toHaveBeenCalledTimes(1);
    stop();
    resetWalletFeatures();
    expect(listener).toHaveBeenCalledTimes(1);
  });

  describe('while a screen stays mounted', () => {
    // The load goes through a dynamic import and promises: let them settle.
    async function settle(): Promise<void> {
      for (let step = 0; step < 20; step += 1) await Promise.resolve();
    }

    beforeEach(() => {
      jest.useFakeTimers();
    });

    afterEach(() => {
      jest.useRealTimers();
    });

    it('tries a failed load again by itself and shows the feature without a remount', async () => {
      mockWalletConfig
        .mockRejectedValueOnce(new Error('network'))
        .mockRejectedValueOnce(new Error('network'))
        .mockResolvedValue({ features: { emailPasswordLogin: true } });
      const { result, unmount } = renderHook(() => useWalletFeature('emailPasswordLogin'));
      await act(settle);
      expect(mockWalletConfig).toHaveBeenCalledTimes(1);
      expect(result.current).toBe(false);
      // First wait, then a second failure; the wait doubles.
      await act(async () => {
        jest.advanceTimersByTime(RETRY_DELAYS_MS[0]);
        await settle();
      });
      expect(mockWalletConfig).toHaveBeenCalledTimes(2);
      expect(result.current).toBe(false);
      await act(async () => {
        jest.advanceTimersByTime(RETRY_DELAYS_MS[0]);
        await settle();
      });
      expect(mockWalletConfig).toHaveBeenCalledTimes(2);
      await act(async () => {
        jest.advanceTimersByTime(RETRY_DELAYS_MS[1] - RETRY_DELAYS_MS[0]);
        await settle();
      });
      expect(mockWalletConfig).toHaveBeenCalledTimes(3);
      expect(result.current).toBe(true);
      // Answered: no further try.
      await act(async () => {
        jest.advanceTimersByTime(RETRY_DELAYS_MS[RETRY_DELAYS_MS.length - 1] * 2);
        await settle();
      });
      expect(mockWalletConfig).toHaveBeenCalledTimes(3);
      unmount();
    });

    it('tries again at once when the browser is online again', async () => {
      mockWalletConfig
        .mockRejectedValueOnce(new Error('offline'))
        .mockResolvedValue({ features: { emailPasswordLogin: true } });
      const { result, unmount } = renderHook(() => useWalletFeature('emailPasswordLogin'));
      await act(settle);
      expect(result.current).toBe(false);
      await act(async () => {
        window.dispatchEvent(new Event('online'));
        await settle();
      });
      expect(mockWalletConfig).toHaveBeenCalledTimes(2);
      expect(result.current).toBe(true);
      unmount();
    });

    it('asks nothing more when the browser is online again after the answer is in', async () => {
      mockWalletConfig.mockResolvedValue({ features: {} });
      const stop = subscribeWalletFeatures(jest.fn());
      await act(async () => {
        await loadWalletFeatures();
        window.dispatchEvent(new Event('online'));
        await settle();
      });
      expect(mockWalletConfig).toHaveBeenCalledTimes(1);
      stop();
    });

    it('starts the tries again for a screen that comes after a failure', async () => {
      mockWalletConfig.mockRejectedValueOnce(new Error('network')).mockResolvedValue({ features: {} });
      // No screen listens yet: the failure schedules nothing.
      await loadWalletFeatures();
      jest.advanceTimersByTime(RETRY_DELAYS_MS[RETRY_DELAYS_MS.length - 1] * 2);
      await settle();
      expect(mockWalletConfig).toHaveBeenCalledTimes(1);

      const stop = subscribeWalletFeatures(jest.fn());
      await act(async () => {
        jest.advanceTimersByTime(RETRY_DELAYS_MS[0]);
        await settle();
      });
      expect(mockWalletConfig).toHaveBeenCalledTimes(2);
      stop();
    });

    it('keeps trying while another screen still listens', async () => {
      mockWalletConfig.mockRejectedValueOnce(new Error('offline')).mockResolvedValue({ features: {} });
      const first = subscribeWalletFeatures(jest.fn());
      const second = subscribeWalletFeatures(jest.fn());
      await loadWalletFeatures();
      first();
      await act(async () => {
        window.dispatchEvent(new Event('online'));
        await settle();
      });
      expect(mockWalletConfig).toHaveBeenCalledTimes(2);
      second();
    });

    it('keeps the delays bounded', () => {
      expect(Math.max(...RETRY_DELAYS_MS)).toBeLessThanOrEqual(30_000);
    });

    it('stops trying when the last screen leaves', async () => {
      mockWalletConfig.mockRejectedValue(new Error('network'));
      const { unmount } = renderHook(() => useWalletFeature('emailPasswordLogin'));
      await act(settle);
      expect(mockWalletConfig).toHaveBeenCalledTimes(1);
      unmount();
      jest.advanceTimersByTime(RETRY_DELAYS_MS[RETRY_DELAYS_MS.length - 1] * 4);
      await settle();
      window.dispatchEvent(new Event('online'));
      await settle();
      expect(mockWalletConfig).toHaveBeenCalledTimes(1);
    });
  });

  it('tells a config on its way from a feature that is off or on', async () => {
    let answer!: (config: unknown) => void;
    mockWalletConfig.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    const on = renderHook(() => useWalletFeatureState('walletManagement'));
    const off = renderHook(() => useWalletFeatureState('hardwareWallets'));
    expect([on.result.current, off.result.current]).toEqual(['loading', 'loading']);
    await act(async () => answer({ features: { walletManagement: true } }));
    expect([on.result.current, off.result.current]).toEqual(['on', 'off']);
    on.unmount();
    off.unmount();
  });

  it('says off after a failed load, and on once a later one answers', async () => {
    mockWalletConfig.mockRejectedValueOnce(new Error('network'));
    const { result, unmount } = renderHook(() => useWalletFeatureState('walletManagement'));
    await waitFor(() => expect(result.current).toBe('off'));
    mockWalletConfig.mockResolvedValue({ features: { walletManagement: true } });
    await act(async () => loadWalletFeatures());
    expect(result.current).toBe('on');
    unmount();
  });

  it('renders a screen again once the config is in', async () => {
    let answer!: (config: unknown) => void;
    mockWalletConfig.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    const { result } = renderHook(() => useWalletFeature('emailPasswordLogin'));
    expect(result.current).toBe(false);
    await act(async () => answer({ features: { emailPasswordLogin: true } }));
    expect(result.current).toBe(true);
  });
});
