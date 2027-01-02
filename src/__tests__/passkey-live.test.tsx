const mockOpenStream = jest.fn();
const mockUseWalletApi = jest.fn();

jest.mock('../util/wallet-event-stream', () => ({
  ...jest.requireActual('../util/wallet-event-stream'),
  openWalletEventStream: (...args: unknown[]) => mockOpenStream(...args),
}));
jest.mock('@dfx.swiss/react', () => ({
  useWalletApi: (token?: string) => mockUseWalletApi(token),
}));

import { act, render, renderHook } from '@testing-library/react';
import {
  accountNews,
  changedKinds,
  getLiveVersion,
  isLiveStreamOpen,
  LIVE_BACKOFF_MAX_MS,
  LIVE_BACKOFF_MIN_MS,
  LIVE_DEBOUNCE_MS,
  LIVE_FALLBACK_POLL_MS,
  LIVE_HEARTBEAT_TIMEOUT_MS,
  LIVE_INTERRUPTED_AFTER_MS,
  LIVE_STABLE_MS,
  liveUpdatesOffered,
  liveVersionPolled,
  LOST_LIVE_EVENT,
  noteLiveChange,
  noteNews,
  paymentNews,
  publishAssetChange,
  publishLiveVersion,
  startLiveUpdates,
  subscribeLiveVersion,
  subscribeSparkEvents,
  useAssetVersion,
  useLiveInterrupted,
  useLiveStreamOpen,
  useLiveVersion,
  usePasskeyLiveUpdates,
  usePushedVersion,
} from '../components/home/wallet/passkey-live';
import { FeatureFlags } from '../config/feature-flags';
import { WalletStreamRefused, type WalletStreamEvent } from '../util/wallet-event-stream';

interface StreamCall {
  token: string;
  handlers: {
    signal: AbortSignal;
    onOpen: () => void;
    onActivity: () => void;
    onEvent: (event: WalletStreamEvent) => void;
  };
  resolve: () => void;
  reject: (error: unknown) => void;
}

let calls: StreamCall[] = [];
let visibility: DocumentVisibilityState = 'visible';
let refreshes: jest.Mock;
let unsubscribe: () => void;
let stop: (() => void) | undefined;

const lastCall = () => calls[calls.length - 1];

async function flush(): Promise<void> {
  for (let round = 0; round < 5; round++) await Promise.resolve();
}

async function advance(ms: number): Promise<void> {
  await act(async () => {
    jest.advanceTimersByTime(ms);
    await flush();
  });
}

function setVisibility(state: DocumentVisibilityState): void {
  visibility = state;
  document.dispatchEvent(new Event('visibilitychange'));
}

let onLine = true;

// The browser loses or gets back its network: navigator.onLine and the window's event, as a browser sets them.
function setOnline(state: boolean): void {
  onLine = state;
  window.dispatchEvent(new Event(state ? 'online' : 'offline'));
}

beforeAll(() => {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility });
  Object.defineProperty(window.navigator, 'onLine', { configurable: true, get: () => onLine });
});

beforeEach(() => {
  jest.useFakeTimers();
  jest.spyOn(Math, 'random').mockReturnValue(0);
  calls = [];
  visibility = 'visible';
  onLine = true;
  mockOpenStream.mockReset();
  mockOpenStream.mockImplementation(
    (token: string, handlers: StreamCall['handlers']) =>
      new Promise<void>((resolve, reject) => {
        calls.push({ token, handlers, resolve, reject });
        handlers.signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
      }),
  );
  refreshes = jest.fn();
  unsubscribe = subscribeLiveVersion(refreshes);
  stop = undefined;
  FeatureFlags.walletLiveUpdates = true;
});

afterEach(() => {
  stop?.();
  unsubscribe();
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe('the live version', () => {
  it('raises the version and tells every listener until it unsubscribes', () => {
    const before = getLiveVersion();
    const other = jest.fn();
    const leave = subscribeLiveVersion(other);
    publishLiveVersion();
    expect(getLiveVersion()).toBe(before + 1);
    expect(other).toHaveBeenCalledTimes(1);
    leave();
    publishLiveVersion();
    expect(other).toHaveBeenCalledTimes(1);
    expect(refreshes).toHaveBeenCalledTimes(2);
  });

  it('renders a screen again with the new version', () => {
    const { result } = renderHook(() => useLiveVersion());
    const before = result.current;
    act(() => publishLiveVersion());
    expect(result.current).toBe(before + 1);
  });

  it('raises the version of one part of one asset only, and leaves the live version as it is', () => {
    const { result, unmount } = renderHook(() => ({
      price: useAssetVersion('BTC', 'price'),
      history: useAssetVersion('BTC', 'history'),
      other: useAssetVersion('ETH', 'price'),
    }));
    const live = getLiveVersion();
    expect(result.current).toEqual({ price: 0, history: 0, other: 0 });
    act(() => publishAssetChange('BTC', 'price'));
    act(() => publishAssetChange('BTC', 'price'));
    act(() => publishAssetChange('BTC', 'history'));
    expect(result.current).toEqual({ price: 2, history: 1, other: 0 });
    expect(getLiveVersion()).toBe(live);
    expect(refreshes).not.toHaveBeenCalled();
    unmount();
    publishAssetChange('BTC', 'price');
    expect(result.current.price).toBe(2);
  });
});

describe('liveUpdatesOffered', () => {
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
        features: { liveUpdates: true },
      },
      true,
    ],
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
        features: { liveUpdates: false },
      },
      false,
    ],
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
        features: { liveUpdates: 'true' },
      },
      false,
    ],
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
        features: {},
      },
      false,
    ],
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
      false,
    ],
  ])('reads %j as %s', (config, offered) => {
    expect(liveUpdatesOffered(config)).toBe(offered);
  });
});

describe('changedKinds', () => {
  it.each([
    ['{"kinds":["spark","history"]}', ['spark', 'history']],
    ['{"kinds":["spark",7]}', ['spark']],
    ['{"kinds":[]}', undefined],
    ['{"kinds":"spark"}', undefined],
    ['null', undefined],
    ['', undefined],
  ])('reads %s', (data, kinds) => {
    expect(changedKinds(data)).toEqual(kinds);
  });
});

describe('startLiveUpdates without the stream', () => {
  it('opens no stream and loads once, debounced, on focus and when the tab becomes visible', async () => {
    stop = startLiveUpdates('token', false);
    expect(mockOpenStream).not.toHaveBeenCalled();

    window.dispatchEvent(new Event('focus'));
    window.dispatchEvent(new Event('focus'));
    await advance(LIVE_DEBOUNCE_MS - 1);
    expect(refreshes).not.toHaveBeenCalled();
    await advance(1);
    expect(refreshes).toHaveBeenCalledTimes(1);

    setVisibility('hidden');
    await advance(LIVE_DEBOUNCE_MS);
    expect(refreshes).toHaveBeenCalledTimes(1);
    setVisibility('visible');
    await advance(LIVE_DEBOUNCE_MS);
    expect(refreshes).toHaveBeenCalledTimes(2);
    expect(mockOpenStream).not.toHaveBeenCalled();
    // No safety poll without the stream.
    await advance(LIVE_FALLBACK_POLL_MS * 2);
    expect(refreshes).toHaveBeenCalledTimes(2);
  });

  // The offline view sends nothing (CONTRIBUTING.md, walletOfflineView).
  it('loads nothing while the browser is offline, and once when it is online again', async () => {
    stop = startLiveUpdates('token', false);
    window.dispatchEvent(new Event('focus'));
    setOnline(false);
    await advance(LIVE_DEBOUNCE_MS);
    window.dispatchEvent(new Event('focus'));
    setVisibility('hidden');
    setVisibility('visible');
    await advance(LIVE_DEBOUNCE_MS);
    expect(refreshes).not.toHaveBeenCalled();

    setOnline(true);
    await advance(LIVE_DEBOUNCE_MS);
    expect(refreshes).toHaveBeenCalledTimes(1);
    expect(mockOpenStream).not.toHaveBeenCalled();
  });

  it('drops a pending load when the network is gone before the browser tells it', async () => {
    stop = startLiveUpdates('token', false);
    window.dispatchEvent(new Event('focus'));
    onLine = false;
    await advance(LIVE_DEBOUNCE_MS);
    expect(refreshes).not.toHaveBeenCalled();
  });

  it('stops listening and drops a pending load when it stops', async () => {
    stop = startLiveUpdates('token', false);
    window.dispatchEvent(new Event('focus'));
    stop();
    await advance(LIVE_DEBOUNCE_MS);
    window.dispatchEvent(new Event('focus'));
    setVisibility('hidden');
    setVisibility('visible');
    await advance(LIVE_DEBOUNCE_MS);
    expect(refreshes).not.toHaveBeenCalled();
  });
});

describe('startLiveUpdates with the stream', () => {
  // CONTRIBUTING.md, hard rule on events, point 3: an event after a quiet time waits for no timer.
  it('opens the stream of the session and loads at once on ready and changed, not on other events', async () => {
    stop = startLiveUpdates('session-token', true);
    expect(calls).toHaveLength(1);
    expect(lastCall().token).toBe('session-token');
    const { handlers } = lastCall();
    handlers.onOpen();

    handlers.onEvent({ event: 'ready', data: '{}' });
    expect(refreshes).toHaveBeenCalledTimes(1);
    await advance(LIVE_DEBOUNCE_MS);
    handlers.onEvent({ event: 'changed', data: '{"kinds":["chain"]}' });
    expect(refreshes).toHaveBeenCalledTimes(2);
    await advance(LIVE_DEBOUNCE_MS);
    handlers.onEvent({ event: 'changed', data: '{"kinds":["history"]}' });
    expect(refreshes).toHaveBeenCalledTimes(3);

    handlers.onEvent({ event: 'message', data: 'x' });
    await advance(LIVE_DEBOUNCE_MS);
    expect(refreshes).toHaveBeenCalledTimes(3);
    expect(calls).toHaveLength(1);
  });

  describe('the events that follow a load', () => {
    let handlers: StreamCall['handlers'];
    const changed = () => handlers.onEvent({ event: 'changed', data: '{"kinds":["chain"]}' });

    beforeEach(() => {
      stop = startLiveUpdates('token', true);
      handlers = lastCall().handlers;
      handlers.onOpen();
    });

    it('load at once after a quiet time, and leave no second load behind', async () => {
      changed();
      expect(refreshes).toHaveBeenCalledTimes(1);
      await advance(LIVE_DEBOUNCE_MS);
      expect(refreshes).toHaveBeenCalledTimes(1);
      changed();
      expect(refreshes).toHaveBeenCalledTimes(2);
      await advance(LIVE_DEBOUNCE_MS * 4);
      expect(refreshes).toHaveBeenCalledTimes(2);
    });

    it('load in a burst at once, then every 250 ms, and once after the last event', async () => {
      const start = Date.now();
      const loads: number[] = [];
      refreshes.mockImplementation(() => loads.push(Date.now() - start));
      changed();
      expect(loads).toEqual([0]);
      for (let at = 100; at <= 2000; at += 100) {
        await advance(100);
        changed();
      }
      await advance(LIVE_DEBOUNCE_MS * 4);
      // The last event came at 2000.
      expect(loads).toEqual([0, 250, 500, 750, 1000, 1250, 1500, 1750, 2000, 2250]);
    });

    it('load at once on ready, which takes the waiting load with it and starts the time anew', async () => {
      changed();
      await advance(100);
      changed();
      await advance(50);
      expect(refreshes).toHaveBeenCalledTimes(1);
      handlers.onEvent({ event: 'ready', data: '{}' });
      expect(refreshes).toHaveBeenCalledTimes(2);
      changed();
      await advance(LIVE_DEBOUNCE_MS - 1);
      expect(refreshes).toHaveBeenCalledTimes(2);
      await advance(1);
      expect(refreshes).toHaveBeenCalledTimes(3);

      // Without a further event no load is left.
      changed();
      handlers.onEvent({ event: 'ready', data: '{}' });
      expect(refreshes).toHaveBeenCalledTimes(4);
      await advance(LIVE_DEBOUNCE_MS * 4);
      expect(refreshes).toHaveBeenCalledTimes(4);
    });

    it('give way to the load of a 401, which waits for nothing', async () => {
      changed();
      await advance(100);
      changed();
      await act(async () => {
        lastCall().reject(new WalletStreamRefused(401, 'SessionRequired'));
        await flush();
      });
      expect(refreshes).toHaveBeenCalledTimes(2);
      await advance(LIVE_DEBOUNCE_MS * 4);
      expect(refreshes).toHaveBeenCalledTimes(2);
    });

    it('take the load of a focus with them', async () => {
      changed();
      await advance(100);
      window.dispatchEvent(new Event('focus'));
      changed();
      await advance(LIVE_DEBOUNCE_MS - 101);
      expect(refreshes).toHaveBeenCalledTimes(1);
      await advance(1);
      expect(refreshes).toHaveBeenCalledTimes(2);
      await advance(LIVE_DEBOUNCE_MS * 4);
      expect(refreshes).toHaveBeenCalledTimes(2);
    });

    it('wait after the load of a focus as after that of an event', async () => {
      window.dispatchEvent(new Event('focus'));
      await advance(LIVE_DEBOUNCE_MS);
      expect(refreshes).toHaveBeenCalledTimes(1);
      await advance(100);
      changed();
      await advance(LIVE_DEBOUNCE_MS - 101);
      expect(refreshes).toHaveBeenCalledTimes(1);
      await advance(1);
      expect(refreshes).toHaveBeenCalledTimes(2);
    });

    it.each([
      ['the browser goes offline', () => setOnline(false)],
      ['the network is gone before the browser tells it', () => void (onLine = false)],
      ['the live updates stop', () => stop?.()],
    ])('load no more when %s', async (_case, end) => {
      changed();
      await advance(100);
      changed();
      end();
      await advance(LIVE_DEBOUNCE_MS * 4);
      expect(refreshes).toHaveBeenCalledTimes(1);
    });

    it('give way to the load of a network that was gone and is back', async () => {
      changed();
      await advance(100);
      changed();
      setOnline(false);
      setOnline(true);
      await advance(LIVE_DEBOUNCE_MS - 1);
      expect(refreshes).toHaveBeenCalledTimes(1);
      await advance(1);
      expect(refreshes).toHaveBeenCalledTimes(2);
      await advance(LIVE_DEBOUNCE_MS * 4);
      expect(refreshes).toHaveBeenCalledTimes(2);
    });

    it('leave no load behind while the network is gone', async () => {
      changed();
      onLine = false;
      changed();
      onLine = true;
      await advance(LIVE_DEBOUNCE_MS * 4);
      expect(refreshes).toHaveBeenCalledTimes(1);
    });
  });

  it('loads once for a return of the tab and the event that comes before its load', async () => {
    stop = startLiveUpdates('token', true);
    const { handlers } = lastCall();
    handlers.onOpen();
    window.dispatchEvent(new Event('focus'));
    await advance(LIVE_DEBOUNCE_MS - 1);
    expect(refreshes).not.toHaveBeenCalled();
    handlers.onEvent({ event: 'ready', data: '{}' });
    expect(refreshes).toHaveBeenCalledTimes(1);
    await advance(LIVE_DEBOUNCE_MS * 2);
    expect(refreshes).toHaveBeenCalledTimes(1);
    // The next return waits and loads as before.
    window.dispatchEvent(new Event('focus'));
    await advance(LIVE_DEBOUNCE_MS);
    expect(refreshes).toHaveBeenCalledTimes(2);
  });

  it('loads nothing on an event while the network is gone, before the browser tells it', async () => {
    stop = startLiveUpdates('token', true);
    const { handlers } = lastCall();
    handlers.onOpen();
    onLine = false;
    handlers.onEvent({ event: 'changed', data: '{"kinds":["chain"]}' });
    await advance(LIVE_DEBOUNCE_MS);
    expect(refreshes).not.toHaveBeenCalled();
  });

  it('hands the news of assets to the pages of these assets at once, and loads no other screen', () => {
    const { result } = renderHook(() => ({
      price: useAssetVersion('test:BTC', 'price'),
      history: useAssetVersion('test:BTC', 'history'),
      other: useAssetVersion('ZCHF', 'price'),
    }));
    stop = startLiveUpdates('token', true);
    const { handlers } = lastCall();
    handlers.onOpen();
    act(() => handlers.onEvent({ event: 'assets', data: '{"price":["ETH","test:BTC"],"history":[]}' }));
    expect(result.current).toEqual({ price: 1, history: 0, other: 0 });
    act(() => handlers.onEvent({ event: 'assets', data: '{"price":["test:BTC"],"history":["test:BTC"]}' }));
    expect(result.current).toEqual({ price: 2, history: 1, other: 0 });
    act(() => {
      jest.advanceTimersByTime(LIVE_DEBOUNCE_MS);
    });
    expect(refreshes).not.toHaveBeenCalled();
  });

  it.each(['no json', 'null', '[]', '{"price":"test:DGC"}', '{"price":[1,null],"history":{}}'])(
    'takes no news from data of another form (%s) and keeps the stream',
    (data) => {
      const { result } = renderHook(() => useAssetVersion('test:DGC', 'price'));
      stop = startLiveUpdates('token', true);
      const { handlers } = lastCall();
      expect(() => act(() => handlers.onEvent({ event: 'assets', data }))).not.toThrow();
      expect(result.current).toBe(0);
      expect(handlers.signal.aborted).toBe(false);
    },
  );

  it('opens no stream while the tab is hidden, and opens it with a load once it shows', async () => {
    visibility = 'hidden';
    stop = startLiveUpdates('token', true);
    expect(calls).toHaveLength(0);
    setVisibility('visible');
    expect(calls).toHaveLength(1);
    await advance(LIVE_DEBOUNCE_MS);
    expect(refreshes).toHaveBeenCalledTimes(1);
    // Visible again while the stream is open: no second stream.
    setVisibility('visible');
    expect(calls).toHaveLength(1);
  });

  it('closes the stream when the tab hides, without a retry or a poll, and opens it again when it shows', async () => {
    stop = startLiveUpdates('token', true);
    const first = lastCall();
    first.handlers.onOpen();
    setVisibility('hidden');
    expect(first.handlers.signal.aborted).toBe(true);
    await advance(LIVE_FALLBACK_POLL_MS * 2);
    expect(calls).toHaveLength(1);
    expect(refreshes).not.toHaveBeenCalled();

    setVisibility('visible');
    expect(calls).toHaveLength(2);
  });

  // The offline view sends nothing (CONTRIBUTING.md, walletOfflineView): passkey-offline.spec.ts counts every request
  // below /v1/wallet/ while the browser is offline.
  it('closes the stream when the browser goes offline, sends nothing until it is online, then opens it with a load', async () => {
    stop = startLiveUpdates('token', true);
    const first = lastCall();
    first.handlers.onOpen();
    setOnline(false);
    expect(first.handlers.signal.aborted).toBe(true);
    window.dispatchEvent(new Event('focus'));
    setVisibility('hidden');
    setVisibility('visible');
    await advance(LIVE_FALLBACK_POLL_MS * 2);
    expect(calls).toHaveLength(1);
    expect(refreshes).not.toHaveBeenCalled();

    setOnline(true);
    expect(calls).toHaveLength(2);
    await advance(LIVE_DEBOUNCE_MS);
    expect(refreshes).toHaveBeenCalledTimes(1);
  });

  it('opens a stream the lost network broke only once the browser is online, with the first delay again', async () => {
    stop = startLiveUpdates('token', true);
    // Two failures first: the next delay would be 2 s.
    for (let round = 0; round < 2; round++) {
      await act(async () => {
        lastCall().reject(new WalletStreamRefused(502, undefined));
        await flush();
      });
      const count = calls.length;
      while (calls.length === count) await advance(100);
    }
    expect(calls).toHaveLength(3);
    // The network goes before the browser tells it: the stream breaks while navigator.onLine is false already.
    onLine = false;
    await act(async () => {
      lastCall().reject(new TypeError('Failed to fetch'));
      await flush();
    });
    await advance(LIVE_FALLBACK_POLL_MS * 2);
    expect(calls).toHaveLength(3);
    expect(refreshes).not.toHaveBeenCalled();

    setOnline(true);
    expect(calls).toHaveLength(4);
    // A failure right after it waits the first delay again (half of 1 s with the jitter at 0).
    await act(async () => {
      lastCall().reject(new WalletStreamRefused(502, undefined));
      await flush();
    });
    await advance(499);
    expect(calls).toHaveLength(4);
    await advance(1);
    expect(calls).toHaveLength(5);
  });

  it('counts 45 s without a byte as a dead stream; every chunk, also the heartbeat, keeps it alive', async () => {
    stop = startLiveUpdates('token', true);
    const first = lastCall();
    first.handlers.onOpen();
    await advance(LIVE_HEARTBEAT_TIMEOUT_MS - 1000);
    first.handlers.onActivity();
    await advance(LIVE_HEARTBEAT_TIMEOUT_MS - 1000);
    expect(first.handlers.signal.aborted).toBe(false);
    await advance(1000);
    expect(first.handlers.signal.aborted).toBe(true);
    // It lived longer than 30 s: opened again at once.
    expect(calls).toHaveLength(2);
  });

  it('opens the stream again with a growing delay up to 30 s, and loads every 60 s only while it is down', async () => {
    stop = startLiveUpdates('token', true);
    const delays: number[] = [];
    for (let round = 0; round < 7; round++) {
      const before = Date.now();
      await act(async () => {
        lastCall().reject(new WalletStreamRefused(502, undefined));
        await flush();
      });
      const count = calls.length;
      while (calls.length === count) await advance(100);
      delays.push(Date.now() - before);
    }
    // Jitter 0: half of 1 s, 2 s, 4 s, 8 s, 16 s, 30 s, 30 s.
    expect(delays).toEqual([500, 1000, 2000, 4000, 8000, LIVE_BACKOFF_MAX_MS / 2, LIVE_BACKOFF_MAX_MS / 2]);
    const down = delays.reduce((sum, delay) => sum + delay, 0);
    expect(refreshes).not.toHaveBeenCalled();
    // The poll runs while the stream is down: 60 s after the first failure.
    await advance(LIVE_FALLBACK_POLL_MS - down - 1);
    lastCall().handlers.onActivity();
    expect(refreshes).not.toHaveBeenCalled();
    await advance(1 + LIVE_DEBOUNCE_MS);
    expect(refreshes).toHaveBeenCalledTimes(1);

    // An open stream ends the poll.
    lastCall().handlers.onOpen();
    for (let waited = 0; waited < LIVE_FALLBACK_POLL_MS * 2; waited += 20_000) {
      lastCall().handlers.onActivity();
      await advance(20_000);
    }
    expect(calls).toHaveLength(8);
    expect(refreshes).toHaveBeenCalledTimes(1);
  });

  // CONTRIBUTING.md, hard rule on events, point 6: the poll is only a safety net, and a change a screen finds with it
  // is an event the stream lost. The version the poll raises alone is marked, so that such a change is logged.
  describe('the version the safety poll raises', () => {
    const lostEvents = (logged: jest.SpyInstance) =>
      logged.mock.calls.filter(([text]) => String(text).includes('safety poll'));
    // The stream fails, and the poll fires 60 s later.
    async function pollOnce(): Promise<void> {
      stop = startLiveUpdates('token', true);
      await act(async () => {
        lastCall().reject(new WalletStreamRefused(502, undefined));
        await flush();
      });
      // The retries of the stream fail as well: it stays down.
      mockOpenStream.mockImplementation(() => Promise.reject(new WalletStreamRefused(502, undefined)));
      await advance(LIVE_FALLBACK_POLL_MS + LIVE_DEBOUNCE_MS);
    }

    it('is marked: a change found with it is logged as a lost event, naming the kind of data only', async () => {
      const logged = jest.spyOn(console, 'error').mockImplementation(() => undefined);
      await pollOnce();
      expect(refreshes).toHaveBeenCalledTimes(1);
      noteLiveChange(getLiveVersion(), 'the balance');
      expect(lostEvents(logged)).toEqual([
        ['The safety poll of the open wallet found a change its event stream did not deliver: the balance.'],
      ]);
      // An older version is not the poll's.
      noteLiveChange(getLiveVersion() - 1, 'the balance');
      expect(lostEvents(logged)).toHaveLength(1);
    });

    it('is not marked when an event, a focus or a direct refresh raised the version', async () => {
      const logged = jest.spyOn(console, 'error').mockImplementation(() => undefined);
      stop = startLiveUpdates('token', true);
      lastCall().handlers.onOpen();
      lastCall().handlers.onEvent({ event: 'changed' } as WalletStreamEvent);
      await advance(LIVE_DEBOUNCE_MS);
      noteLiveChange(getLiveVersion(), 'the balance');
      window.dispatchEvent(new Event('focus'));
      await advance(LIVE_DEBOUNCE_MS);
      noteLiveChange(getLiveVersion(), 'the balance');
      act(() => publishLiveVersion());
      noteLiveChange(getLiveVersion(), 'the balance');
      expect(refreshes).toHaveBeenCalledTimes(3);
      expect(lostEvents(logged)).toHaveLength(0);
    });

    it('loses its mark with the next version, and when the focus asks during its debounce', async () => {
      const logged = jest.spyOn(console, 'error').mockImplementation(() => undefined);
      await pollOnce();
      const polled = getLiveVersion();
      act(() => publishLiveVersion());
      noteLiveChange(polled, 'the balance');
      noteLiveChange(getLiveVersion(), 'the balance');
      expect(lostEvents(logged)).toHaveLength(0);

      // The next poll waits in its debounce when the window gets the focus: the person asked as well.
      await advance(LIVE_FALLBACK_POLL_MS - LIVE_DEBOUNCE_MS);
      window.dispatchEvent(new Event('focus'));
      await advance(LIVE_DEBOUNCE_MS);
      expect(getLiveVersion()).toBe(polled + 2);
      noteLiveChange(getLiveVersion(), 'the balance');
      expect(lostEvents(logged)).toHaveLength(0);
    });
  });

  it('leaves the load every 60 s out of the pushed version, unless an event asks for the same load', async () => {
    const { result } = renderHook(() => usePushedVersion());
    const before = result.current;
    stop = startLiveUpdates('token', true);
    const fail = () =>
      act(async () => {
        lastCall().reject(new Error('network'));
        await flush();
      });
    await fail();
    // Every retry fails at once, so the stream stays down for two loads.
    const failFor = async (ms: number) => {
      for (let waited = 0; waited < ms; waited += 250) {
        const count = calls.length;
        await advance(250);
        if (calls.length > count) await fail();
      }
    };
    await failFor(LIVE_FALLBACK_POLL_MS + LIVE_DEBOUNCE_MS);
    expect(refreshes).toHaveBeenCalledTimes(1);
    expect(result.current).toBe(before);

    // The focus comes while the second load is pending: the load counts.
    await failFor(LIVE_FALLBACK_POLL_MS - LIVE_DEBOUNCE_MS);
    window.dispatchEvent(new Event('focus'));
    await advance(LIVE_DEBOUNCE_MS);
    expect(refreshes).toHaveBeenCalledTimes(2);
    expect(result.current).toBe(before + 1);
  });

  it('says that live updates are interrupted once the stream is down for 3 s, until one opens', async () => {
    const { result } = renderHook(() => useLiveInterrupted());
    stop = startLiveUpdates('token', true);
    act(() => lastCall().handlers.onOpen());
    await advance(10_000);
    expect(result.current).toBe(false);

    // The end wallet-api sets for a stream: open again at once, no interruption.
    await act(async () => {
      lastCall().resolve();
      await flush();
    });
    await advance(500);
    expect(calls).toHaveLength(2);
    act(() => lastCall().handlers.onOpen());
    await advance(LIVE_INTERRUPTED_AFTER_MS * 2);
    expect(result.current).toBe(false);

    // A new connection that does not come up.
    await act(async () => {
      lastCall().reject(new Error('network'));
      await flush();
    });
    await advance(LIVE_INTERRUPTED_AFTER_MS - 1);
    expect(result.current).toBe(false);
    await advance(1);
    expect(result.current).toBe(true);
    act(() => lastCall().handlers.onOpen());
    expect(result.current).toBe(false);
  });

  it('counts no interruption while the tab is hidden or the browser offline, and forgets it on stop', async () => {
    const { result, unmount } = renderHook(() => useLiveInterrupted());
    stop = startLiveUpdates('token', true);
    setVisibility('hidden');
    await advance(LIVE_INTERRUPTED_AFTER_MS * 2);
    expect(result.current).toBe(false);
    setVisibility('visible');
    setOnline(false);
    await advance(LIVE_INTERRUPTED_AFTER_MS * 2);
    expect(result.current).toBe(false);
    setOnline(true);
    await advance(LIVE_INTERRUPTED_AFTER_MS);
    expect(result.current).toBe(true);
    act(() => stop?.());
    expect(result.current).toBe(false);
    unmount();
  });

  it.each([401, 403])(
    'says at once that live updates are interrupted when the stream is refused with %s',
    async (status) => {
      const { result } = renderHook(() => useLiveInterrupted());
      stop = startLiveUpdates('token', true);
      await act(async () => {
        lastCall().reject(new WalletStreamRefused(status, undefined));
        await flush();
      });
      expect(result.current).toBe(true);
    },
  );

  it('takes the jitter into the delay', async () => {
    jest.spyOn(Math, 'random').mockReturnValue(0.999);
    stop = startLiveUpdates('token', true);
    await act(async () => {
      lastCall().reject(new Error('network'));
      await flush();
    });
    // 500 ms plus the jitter of up to 500 ms more.
    await advance(998);
    expect(calls).toHaveLength(1);
    await advance(2);
    expect(calls).toHaveLength(2);
  });

  it('opens a stream that lived longer than 30 s again at once, and starts the delay over; not after a short one', async () => {
    stop = startLiveUpdates('token', true);
    // Two failures without an open stream: the next delay would be 2 s.
    await act(async () => {
      lastCall().reject(new Error('network'));
      await flush();
    });
    await advance(500);
    await act(async () => {
      lastCall().reject(new Error('network'));
      await flush();
    });
    await advance(1000);
    expect(calls).toHaveLength(3);

    // A short stream that the server ends: the delay keeps growing (2 s).
    lastCall().handlers.onOpen();
    await advance(1000);
    await act(async () => {
      lastCall().resolve();
      await flush();
    });
    await advance(1999);
    expect(calls).toHaveLength(3);
    await advance(1);
    expect(calls).toHaveLength(4);

    // A stream that lived over 30 s and ended (the server's limit): opened again without a delay.
    lastCall().handlers.onOpen();
    for (let waited = 0; waited <= LIVE_STABLE_MS; waited += 10_000) {
      lastCall().handlers.onActivity();
      await advance(10_000);
    }
    await act(async () => {
      lastCall().resolve();
      await flush();
    });
    expect(calls).toHaveLength(5);

    // The next one fails: the first delay again, not the one it had grown to.
    await act(async () => {
      lastCall().reject(new Error('network'));
      await flush();
    });
    await advance(499);
    expect(calls).toHaveLength(5);
    await advance(1);
    expect(calls).toHaveLength(6);
  });

  describe('the events of the Spark wallet', () => {
    let spark: jest.Mock;
    let leave: () => void;

    beforeEach(() => {
      spark = jest.fn();
      leave = subscribeSparkEvents(spark);
      stop = startLiveUpdates('token', true);
      lastCall().handlers.onOpen();
    });

    afterEach(() => leave());

    it('tells the listeners at once, every time, and loads nothing else for the kind spark alone', async () => {
      lastCall().handlers.onEvent({ event: 'changed', data: '{"kinds":["spark"]}' });
      expect(spark).toHaveBeenCalledTimes(1);
      lastCall().handlers.onEvent({ event: 'changed', data: '{"kinds":["spark"]}' });
      expect(spark).toHaveBeenCalledTimes(2);
      await advance(LIVE_DEBOUNCE_MS);
      expect(refreshes).not.toHaveBeenCalled();

      leave();
      lastCall().handlers.onEvent({ event: 'changed', data: '{"kinds":["spark"]}' });
      expect(spark).toHaveBeenCalledTimes(2);
    });

    it('leaves the Spark wallet alone for other kinds', async () => {
      lastCall().handlers.onEvent({ event: 'changed', data: '{"kinds":["history","portfolio"]}' });
      await advance(LIVE_DEBOUNCE_MS);
      expect(spark).not.toHaveBeenCalled();
      expect(refreshes).toHaveBeenCalledTimes(1);
    });

    it.each([
      ['ready', 'ready', '{}'],
      ['a change of both', 'changed', '{"kinds":["history","spark"]}'],
      ['a change without kinds', 'changed', '{}'],
      ['a change that cannot be read', 'changed', 'x'],
    ])('does both for %s', async (_name, event, data) => {
      lastCall().handlers.onEvent({ event, data });
      expect(spark).toHaveBeenCalledTimes(1);
      await advance(LIVE_DEBOUNCE_MS);
      expect(refreshes).toHaveBeenCalledTimes(1);
    });
  });

  it('says whether the stream is open', async () => {
    const { result } = renderHook(() => useLiveStreamOpen());
    act(() => void (stop = startLiveUpdates('token', true)));
    expect(result.current).toBe(false);
    act(() => lastCall().handlers.onOpen());
    expect(result.current).toBe(true);
    await act(async () => {
      lastCall().reject(new Error('network'));
      await flush();
    });
    expect(result.current).toBe(false);

    await advance(500);
    act(() => lastCall().handlers.onOpen());
    expect(isLiveStreamOpen()).toBe(true);
    const closed = lastCall();
    act(() => setVisibility('hidden'));
    expect(result.current).toBe(false);
    // An answer of the stream that was closed meanwhile opens nothing.
    act(() => closed.handlers.onOpen());
    expect(result.current).toBe(false);
  });

  // After a 401 one load lets the screens find the end of the session; a switched off feature says nothing about it.
  it.each([
    [401, 'SessionRequired', 1],
    [403, 'WalletFeatureDisabled', 0],
  ])('ends the stream for the session on %s %s: no retry, no poll, %s load', async (status, code, loads) => {
    const { result } = renderHook(() => usePushedVersion());
    const before = result.current;
    stop = startLiveUpdates('token', true);
    await act(async () => {
      lastCall().reject(new WalletStreamRefused(status, code));
      await flush();
    });
    // At once, and not once more after the time the focus waits.
    expect(refreshes).toHaveBeenCalledTimes(loads);
    await advance(LIVE_DEBOUNCE_MS);
    expect(refreshes).toHaveBeenCalledTimes(loads);
    // Also for the page of an asset, which leaves out the load every 60 s.
    expect(result.current).toBe(before + loads);
    await advance(LIVE_FALLBACK_POLL_MS * 3);
    expect(calls).toHaveLength(1);
    expect(refreshes).toHaveBeenCalledTimes(loads);
    // The tab shows again: still no stream, but a load.
    setVisibility('hidden');
    setVisibility('visible');
    await advance(LIVE_DEBOUNCE_MS);
    expect(calls).toHaveLength(1);
    expect(refreshes).toHaveBeenCalledTimes(loads + 1);
  });

  it('ends the poll after a 401 that follows a failure, and loads once', async () => {
    stop = startLiveUpdates('token', true);
    await act(async () => {
      lastCall().reject(new Error('network'));
      await flush();
    });
    await advance(500);
    await act(async () => {
      lastCall().reject(new WalletStreamRefused(401, 'SessionRequired'));
      await flush();
    });
    await advance(LIVE_FALLBACK_POLL_MS * 2);
    expect(refreshes).toHaveBeenCalledTimes(1);
  });

  it('drops a pending retry when the tab hides and opens the stream at once when it shows', async () => {
    stop = startLiveUpdates('token', true);
    await act(async () => {
      lastCall().reject(new Error('network'));
      await flush();
    });
    setVisibility('hidden');
    await advance(LIVE_BACKOFF_MAX_MS);
    expect(calls).toHaveLength(1);
    setVisibility('visible');
    expect(calls).toHaveLength(2);
  });

  it('closes the stream on stop and ignores what it sends afterwards', async () => {
    stop = startLiveUpdates('token', true);
    const first = lastCall();
    first.handlers.onOpen();
    stop();
    stop = undefined;
    expect(first.handlers.signal.aborted).toBe(true);
    first.handlers.onEvent({ event: 'changed', data: '{}' });
    await advance(LIVE_BACKOFF_MAX_MS + LIVE_FALLBACK_POLL_MS);
    expect(calls).toHaveLength(1);
    expect(refreshes).not.toHaveBeenCalled();
  });
});

// The events of a stream that is alive again beside the safety poll, which still runs.
describe('a live version the safety poll raises', () => {
  // The stream fails once: the poll runs from then on. The retry is on its way and has not opened yet, so the poll goes
  // on, and an event of it counts: one of a stream that has ended is dropped.
  async function streamDown(): Promise<void> {
    stop = startLiveUpdates('token', true);
    await act(async () => {
      lastCall().reject(new WalletStreamRefused(502, undefined));
      await flush();
    });
    await advance(LIVE_BACKOFF_MIN_MS);
    expect(calls).toHaveLength(2);
  }

  // Up to the first tick of the poll and `after` beyond it. A byte on the way keeps the retried stream from counting as
  // dead before the tick.
  async function untilPoll(after = 0): Promise<void> {
    await advance(LIVE_FALLBACK_POLL_MS / 2);
    lastCall().handlers.onActivity();
    await advance(LIVE_FALLBACK_POLL_MS / 2 - LIVE_BACKOFF_MIN_MS + after);
    expect(calls).toHaveLength(2);
  }

  it('is marked as its own, and the version of the next event is not', async () => {
    publishLiveVersion();
    expect(liveVersionPolled()).toBe(false);
    await streamDown();
    await untilPoll(LIVE_DEBOUNCE_MS);
    expect(refreshes).toHaveBeenCalledTimes(2);
    expect(liveVersionPolled()).toBe(true);
    lastCall().handlers.onEvent({ event: 'changed' } as WalletStreamEvent);
    await advance(LIVE_DEBOUNCE_MS);
    expect(refreshes).toHaveBeenCalledTimes(3);
    expect(liveVersionPolled()).toBe(false);
  });

  it('is not marked when an event asks for the same load', async () => {
    await streamDown();
    await untilPoll();
    expect(refreshes).not.toHaveBeenCalled();
    lastCall().handlers.onEvent({ event: 'changed' } as WalletStreamEvent);
    await advance(LIVE_DEBOUNCE_MS);
    expect(refreshes).toHaveBeenCalledTimes(1);
    expect(liveVersionPolled()).toBe(false);
  });

  it('is not marked when a burst of events overtakes the waiting poll', async () => {
    await streamDown();
    await untilPoll();
    const { onEvent } = lastCall().handlers;
    onEvent({ event: 'changed', data: '{}' });
    expect(refreshes).toHaveBeenCalledTimes(1);
    expect(liveVersionPolled()).toBe(false);
    onEvent({ event: 'changed', data: '{}' });
    await advance(LIVE_DEBOUNCE_MS);
    expect(refreshes).toHaveBeenCalledTimes(2);
    expect(liveVersionPolled()).toBe(false);
    await advance(LIVE_DEBOUNCE_MS * 4);
    expect(refreshes).toHaveBeenCalledTimes(2);
  });

  // An event loads 100 ms before the tick of the poll; the second one comes 50 ms before or after that tick.
  it.each([
    ['before', 50, 200],
    ['after', 150, 100],
  ])('is not marked when it shares the load of an event that came %s the poll', async (_case, second, rest) => {
    await streamDown();
    await untilPoll(-100);
    const { onEvent } = lastCall().handlers;
    onEvent({ event: 'changed', data: '{}' });
    await advance(second);
    onEvent({ event: 'changed', data: '{}' });
    await advance(rest - 1);
    expect(refreshes).toHaveBeenCalledTimes(1);
    await advance(1);
    expect(refreshes).toHaveBeenCalledTimes(2);
    expect(liveVersionPolled()).toBe(false);
    await advance(LIVE_DEBOUNCE_MS * 4);
    expect(refreshes).toHaveBeenCalledTimes(2);
  });

  it('is marked after the load of a focus that came before it', async () => {
    await streamDown();
    window.dispatchEvent(new Event('focus'));
    await advance(LIVE_DEBOUNCE_MS);
    expect(liveVersionPolled()).toBe(false);
    await advance(LIVE_FALLBACK_POLL_MS);
    expect(refreshes).toHaveBeenCalledTimes(2);
    expect(liveVersionPolled()).toBe(true);
  });
});

// CONTRIBUTING.md, hard rule, point 6: what the periodic comparison finds is logged as a defect of the event path.
describe('the safety poll', () => {
  async function untilPoll(): Promise<void> {
    stop = startLiveUpdates('token', true);
    mockOpenStream.mockImplementation(() => new Promise(() => undefined));
    await act(async () => {
      lastCall().reject(new Error('network'));
      await flush();
    });
    await advance(LIVE_FALLBACK_POLL_MS);
  }

  it('marks a load it alone asked for', async () => {
    await untilPoll();
    await advance(LIVE_DEBOUNCE_MS);
    expect(refreshes).toHaveBeenCalledTimes(1);
    expect(liveVersionPolled()).toBe(true);
    publishLiveVersion();
    expect(liveVersionPolled()).toBe(false);
  });

  it('marks no load that a focus asked for as well', async () => {
    await untilPoll();
    window.dispatchEvent(new Event('focus'));
    await advance(LIVE_DEBOUNCE_MS);
    expect(refreshes).toHaveBeenCalledTimes(1);
    expect(liveVersionPolled()).toBe(false);
  });

  it('marks no load of a focus the poll joins', async () => {
    stop = startLiveUpdates('token', true);
    mockOpenStream.mockImplementation(() => new Promise(() => undefined));
    await act(async () => {
      lastCall().reject(new Error('network'));
      await flush();
    });
    await advance(LIVE_FALLBACK_POLL_MS - 1);
    window.dispatchEvent(new Event('focus'));
    await advance(LIVE_DEBOUNCE_MS);
    expect(refreshes).toHaveBeenCalledTimes(1);
    expect(liveVersionPolled()).toBe(false);
  });

  it('logs only news a poll finds after a first answer, without any data of the wallet', () => {
    const log = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const seen: { current: string | undefined } = { current: undefined };
    noteNews(seen, 'a', true);
    noteNews(seen, 'a', true);
    noteNews(seen, 'b', false);
    expect(log).not.toHaveBeenCalled();
    noteNews(seen, 'c', true);
    expect(log.mock.calls).toEqual([[LOST_LIVE_EVENT]]);
    expect(seen.current).toBe('c');
  });

  it('takes the balance, the chain rows and the payments of an account answer as its news, nothing else', () => {
    const answer = {
      balance: { total: 5 },
      history: [{ txid: 'a', height: 0, confirmations: 1 }],
      outgoing: [{ txid: 'b', status: 'queued', attempts: 1 }],
      receiveIndex: 3,
    };
    const news = accountNews(answer);
    expect(accountNews({ ...answer, receiveIndex: 4 })).toBe(news);
    expect(accountNews({ ...answer, outgoing: [{ txid: 'b', status: 'queued', attempts: 2 }] })).toBe(news);
    expect(accountNews({ ...answer, outgoing: [{ txid: 'b', status: 'broadcast', attempts: 1 }] })).not.toBe(news);
    expect(accountNews({ ...answer, history: [{ txid: 'a', height: 7 }] })).not.toBe(news);
    expect(accountNews({ ...answer, balance: { total: 6 } })).not.toBe(news);
  });

  it('takes the cancellation and the versions of a payment as its news, not what the visitor may ask for', () => {
    const payment = { txid: 'b', status: 'broadcast', cancellable: true, cancellation: null, currentTxid: 'b' };
    const same = { ...payment, cancellable: false, speedUp: { possible: false } };
    const changes = [
      { ...payment, cancellation: { txid: 'c', state: 'pending' } },
      { ...payment, cancellation: { txid: 'c', state: 'cancelled' } },
      { ...payment, currentTxid: 'd' },
      { ...payment, replacesTxid: 'a', replacementKind: 'speedUp' },
      { ...payment, parentTxid: 'a' },
    ];
    for (const news of [
      paymentNews,
      (row: object) => accountNews({ outgoing: [row] }),
      (row: object) => accountNews({ outgoing: [], unresolvedPayment: row }),
    ]) {
      expect(news(same)).toBe(news(payment));
      expect(new Set([payment, ...changes].map(news)).size).toBe(changes.length + 1);
    }
  });
});

describe('usePasskeyLiveUpdates', () => {
  function Probe({ token }: { token?: string }): null {
    usePasskeyLiveUpdates(token);
    return null;
  }

  it('opens the stream of the open session when wallet-api offers it, and ends it when the wallet closes', async () => {
    const getConfig = jest.fn().mockResolvedValue({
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
    });
    mockUseWalletApi.mockReturnValue({ getConfig });
    const view = render(<Probe token="session-token" />);
    await act(flush);
    expect(mockUseWalletApi).toHaveBeenCalledWith('session-token');
    expect(calls).toHaveLength(1);
    const first = lastCall();
    view.rerender(<Probe />);
    expect(first.handlers.signal.aborted).toBe(true);
    view.unmount();
  });

  it('opens no stream while wallet-api does not offer it, but loads on focus', async () => {
    mockUseWalletApi.mockReturnValue({
      getConfig: jest.fn().mockResolvedValue({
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
      }),
    });
    const interrupted = renderHook(() => useLiveInterrupted());
    const view = render(<Probe token="t" />);
    await act(flush);
    expect(calls).toHaveLength(0);
    // wallet-api answered that it has none: nothing is interrupted.
    expect(interrupted.result.current).toBe(false);
    window.dispatchEvent(new Event('focus'));
    await advance(LIVE_DEBOUNCE_MS);
    expect(refreshes).toHaveBeenCalledTimes(1);
    view.unmount();
    window.dispatchEvent(new Event('focus'));
    await advance(LIVE_DEBOUNCE_MS);
    expect(refreshes).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['a config that fails, with the stream', { getConfig: () => Promise.reject(new Error('down')) }, 1],
    ['a client without the call, without a stream', {}, 0],
  ])('loads on focus after %s', async (_case, api, streams) => {
    mockUseWalletApi.mockReturnValue(api);
    const view = render(<Probe token="t" />);
    await act(flush);
    expect(calls).toHaveLength(streams);
    window.dispatchEvent(new Event('focus'));
    await advance(LIVE_DEBOUNCE_MS);
    expect(refreshes).toHaveBeenCalledTimes(1);
    view.unmount();
  });

  // A failed read of the config never leaves the page without events: the stream itself says whether it is offered.
  it('asks for the stream after a config that fails, again until wallet-api answers, and ends it on a 403', async () => {
    mockUseWalletApi.mockReturnValue({ getConfig: () => Promise.reject(new Error('down')) });
    const interrupted = renderHook(() => useLiveInterrupted());
    const view = render(<Probe token="t" />);
    await act(flush);
    expect(calls).toHaveLength(1);
    // The unread config interrupts nothing by itself: the stream it starts is judged like any other.
    expect(interrupted.result.current).toBe(false);
    await act(async () => {
      lastCall().reject(new TypeError('Failed to fetch'));
      await flush();
    });
    await advance(500);
    expect(calls).toHaveLength(2);
    await act(async () => {
      lastCall().reject(new WalletStreamRefused(403, 'WalletFeatureDisabled'));
      await flush();
    });
    // Refused for this session: a screen that shows live data says that it gets none.
    expect(interrupted.result.current).toBe(true);
    await advance(LIVE_FALLBACK_POLL_MS * 2);
    expect(calls).toHaveLength(2);
    expect(refreshes).not.toHaveBeenCalled();
    view.unmount();
    expect(interrupted.result.current).toBe(false);
  });

  // "Live updates are interrupted" is about a stream that should run: a wallet-api that has none interrupts nothing.
  it('says no longer that live updates are interrupted once the config answers that it offers no stream', async () => {
    const getConfig = jest
      .fn()
      .mockRejectedValueOnce(new Error('down'))
      .mockRejectedValueOnce(new Error('down'))
      .mockRejectedValueOnce(new Error('down'))
      .mockResolvedValue({ ...offered, features: {} });
    mockUseWalletApi.mockReturnValue({ getConfig });
    const interrupted = renderHook(() => useLiveInterrupted());
    const view = render(<Probe token="t" />);
    await act(flush);
    // The stream the failed config started gets no connection.
    expect(calls).toHaveLength(1);
    // The config is read again after 500 ms and after 1 s more, and fails.
    await advance(500);
    await act(flush);
    await advance(1000);
    await act(flush);
    expect(getConfig).toHaveBeenCalledTimes(3);
    expect(interrupted.result.current).toBe(false);
    await advance(LIVE_INTERRUPTED_AFTER_MS - 1500);
    expect(interrupted.result.current).toBe(true);
    // Its fourth read, 2 s after the third, answers.
    await advance(500);
    await act(flush);
    expect(getConfig).toHaveBeenCalledTimes(4);
    expect(lastCall().handlers.signal.aborted).toBe(true);
    expect(interrupted.result.current).toBe(false);
    view.unmount();
  });

  // The config is read on next to that stream, and its answer decides: where wallet-api does not offer the stream,
  // neither the stream nor its safety poll stays.
  it.each([
    ['open', false],
    ['down', true],
  ])('ends a stream that is %s when the config answers later that it is not offered', async (_case, down) => {
    const getConfig = jest
      .fn()
      .mockRejectedValueOnce(new Error('down'))
      .mockResolvedValue({ ...offered, features: {} });
    mockUseWalletApi.mockReturnValue({ getConfig });
    const view = render(<Probe token="t" />);
    await act(flush);
    expect(calls).toHaveLength(1);
    if (down) {
      await act(async () => {
        lastCall().reject(new TypeError('Failed to fetch'));
        await flush();
      });
    }
    await advance(500);
    await act(flush);
    expect(getConfig).toHaveBeenCalledTimes(2);
    const streams = calls.length;
    if (!down) expect(lastCall().handlers.signal.aborted).toBe(true);
    await advance(LIVE_FALLBACK_POLL_MS * 2);
    setVisibility('hidden');
    setVisibility('visible');
    await advance(LIVE_DEBOUNCE_MS);
    expect(calls).toHaveLength(streams);
    // The return alone loaded.
    expect(refreshes).toHaveBeenCalledTimes(1);
    expect(getConfig).toHaveBeenCalledTimes(2);
    view.unmount();
  });

  const offered = {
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
  };

  // A config that fails must not leave the wallet without its events: what happens meanwhile would stay unseen in a tab
  // that keeps the focus. The stream opens with the first failure, and the config that answers later keeps that one.
  it('reads a config that failed again, keeps the one stream once it answers and loads once with its ready', async () => {
    const getConfig = jest
      .fn()
      .mockRejectedValueOnce(new Error('down'))
      .mockRejectedValueOnce(new Error('down'))
      .mockResolvedValue(offered);
    mockUseWalletApi.mockReturnValue({ getConfig });
    const view = render(<Probe token="session-token" />);
    await act(flush);
    expect(getConfig).toHaveBeenCalledTimes(1);
    expect(calls).toHaveLength(1);

    // Half of 1 s with the jitter at 0, then half of 2 s.
    await advance(499);
    expect(getConfig).toHaveBeenCalledTimes(1);
    await advance(1);
    expect(getConfig).toHaveBeenCalledTimes(2);
    expect(calls).toHaveLength(1);
    await advance(999);
    expect(getConfig).toHaveBeenCalledTimes(2);
    await advance(1);
    expect(getConfig).toHaveBeenCalledTimes(3);
    expect(calls).toHaveLength(1);
    expect(lastCall().token).toBe('session-token');
    expect(lastCall().handlers.signal.aborted).toBe(false);
    expect(refreshes).not.toHaveBeenCalled();

    lastCall().handlers.onOpen();
    lastCall().handlers.onEvent({ event: 'ready', data: '{}' });
    await advance(LIVE_DEBOUNCE_MS);
    expect(refreshes).toHaveBeenCalledTimes(1);

    // One set of live updates: the focus loads once, not twice.
    window.dispatchEvent(new Event('focus'));
    await advance(LIVE_DEBOUNCE_MS);
    expect(refreshes).toHaveBeenCalledTimes(2);

    // The config answered: nothing reads it again.
    lastCall().handlers.onActivity();
    await advance(LIVE_BACKOFF_MAX_MS);
    expect(getConfig).toHaveBeenCalledTimes(3);
    expect(calls).toHaveLength(1);
    view.unmount();
  });

  it('reads a failing config with a growing delay up to 30 s, and no more once the wallet closes', async () => {
    const getConfig = jest.fn().mockRejectedValue(new Error('down'));
    mockUseWalletApi.mockReturnValue({ getConfig });
    const view = render(<Probe token="t" />);
    await act(flush);
    // wallet-api refuses the stream: no later failure of the config opens it again in this session.
    expect(calls).toHaveLength(1);
    await act(async () => {
      lastCall().reject(new WalletStreamRefused(403, 'WalletFeatureDisabled'));
      await flush();
    });
    const delays: number[] = [];
    for (let round = 0; round < 7; round++) {
      const before = Date.now();
      const count = getConfig.mock.calls.length;
      // At most twice the longest delay: a config that is never read again fails the test instead of holding it.
      for (let waited = 0; waited < LIVE_BACKOFF_MAX_MS * 2 && getConfig.mock.calls.length === count; waited += 100) {
        await advance(100);
      }
      delays.push(Date.now() - before);
    }
    expect(delays).toEqual([500, 1000, 2000, 4000, 8000, LIVE_BACKOFF_MAX_MS / 2, LIVE_BACKOFF_MAX_MS / 2]);
    expect(calls).toHaveLength(1);
    // A retry of the connection is no load of the screens.
    expect(refreshes).not.toHaveBeenCalled();

    view.unmount();
    await advance(LIVE_BACKOFF_MAX_MS * 2);
    expect(getConfig).toHaveBeenCalledTimes(8);
  });

  it('reads a failing config neither in a hidden tab nor offline, and at once when the tab shows or the network is back', async () => {
    const getConfig = jest.fn().mockRejectedValue(new Error('down'));
    mockUseWalletApi.mockReturnValue({ getConfig });
    const view = render(<Probe token="t" />);
    await act(flush);
    expect(getConfig).toHaveBeenCalledTimes(1);

    setVisibility('hidden');
    await advance(LIVE_BACKOFF_MAX_MS * 2);
    expect(getConfig).toHaveBeenCalledTimes(1);
    expect(calls).toHaveLength(1);
    setVisibility('visible');
    await act(flush);
    expect(getConfig).toHaveBeenCalledTimes(2);
    expect(calls).toHaveLength(2);

    setOnline(false);
    await advance(LIVE_BACKOFF_MAX_MS * 2);
    expect(getConfig).toHaveBeenCalledTimes(2);
    expect(calls).toHaveLength(2);
    getConfig.mockResolvedValue(offered);
    setOnline(true);
    await act(flush);
    expect(getConfig).toHaveBeenCalledTimes(3);
    // The return opened the stream; the answer of the config opens no second one.
    expect(calls).toHaveLength(3);
    view.unmount();
  });

  // The wallet was left while its config was on the way: the failure that comes then starts nothing, the return does.
  it.each([
    ['the tab is hidden', () => setVisibility('hidden'), () => setVisibility('visible')],
    ['the browser is offline', () => setOnline(false), () => setOnline(true)],
  ])('waits for the return with a config read that fails while %s', async (_case, leave, comeBack) => {
    let fail: (error: unknown) => void = () => undefined;
    const getConfig = jest
      .fn()
      .mockReturnValueOnce(new Promise((_resolve, reject) => (fail = reject)))
      .mockResolvedValue(offered);
    mockUseWalletApi.mockReturnValue({ getConfig });
    const view = render(<Probe token="t" />);
    await act(flush);
    expect(getConfig).toHaveBeenCalledTimes(1);

    leave();
    await act(async () => {
      fail(new Error('down'));
      await flush();
    });
    await advance(LIVE_BACKOFF_MAX_MS * 2);
    expect(getConfig).toHaveBeenCalledTimes(1);
    expect(calls).toHaveLength(0);
    expect(refreshes).not.toHaveBeenCalled();

    // The return reads the config at once, opens the one stream and loads once.
    comeBack();
    await act(flush);
    expect(getConfig).toHaveBeenCalledTimes(2);
    expect(calls).toHaveLength(1);
    await advance(LIVE_DEBOUNCE_MS);
    expect(refreshes).toHaveBeenCalledTimes(1);
    await advance(LIVE_BACKOFF_MAX_MS);
    expect(getConfig).toHaveBeenCalledTimes(2);
    view.unmount();
  });

  // A tab that shows again after a failed read loads once and reads the config at once; its answer must not drop that
  // load, whether it offers the stream, which goes on, or not, which ends it.
  it.each([
    ['does not offer the stream', { ...offered, features: {} }, true],
    ['offers the stream', offered, false],
  ])(
    'keeps the load of a tab that shows again when the config read at that moment %s',
    async (_case, config, ended) => {
      const getConfig = jest.fn().mockRejectedValueOnce(new Error('down')).mockResolvedValue(config);
      mockUseWalletApi.mockReturnValue({ getConfig });
      const view = render(<Probe token="t" />);
      await act(flush);
      setVisibility('hidden');
      await advance(LIVE_BACKOFF_MAX_MS);
      expect(getConfig).toHaveBeenCalledTimes(1);

      // The return schedules the load and reads the config, which answers before the load runs.
      setVisibility('visible');
      await act(flush);
      expect(getConfig).toHaveBeenCalledTimes(2);
      expect(calls).toHaveLength(2);
      expect(lastCall().handlers.signal.aborted).toBe(ended);
      expect(refreshes).not.toHaveBeenCalled();
      await advance(LIVE_DEBOUNCE_MS);
      expect(refreshes).toHaveBeenCalledTimes(1);

      // Still one set of live updates: the next focus loads once.
      window.dispatchEvent(new Event('focus'));
      await advance(LIVE_DEBOUNCE_MS);
      expect(refreshes).toHaveBeenCalledTimes(2);
      await advance(LIVE_BACKOFF_MAX_MS);
      expect(getConfig).toHaveBeenCalledTimes(2);
      view.unmount();
    },
  );

  // The refresh on focus, visibility and network holds before the config has answered: a return in that time loads.
  it.each([
    ['does not offer the stream', { ...offered, features: {} }, 0],
    ['offers the stream', offered, 1],
  ])('loads on a return before the first config answer, which then %s', async (_case, config, streams) => {
    let answer: (config: unknown) => void = () => undefined;
    const getConfig = jest.fn(() => new Promise((resolve) => (answer = resolve)));
    mockUseWalletApi.mockReturnValue({ getConfig });
    const view = render(<Probe token="t" />);
    await act(flush);
    expect(getConfig).toHaveBeenCalledTimes(1);

    window.dispatchEvent(new Event('focus'));
    await advance(LIVE_DEBOUNCE_MS);
    expect(refreshes).toHaveBeenCalledTimes(1);
    setOnline(false);
    setOnline(true);
    await advance(LIVE_DEBOUNCE_MS);
    expect(refreshes).toHaveBeenCalledTimes(2);

    // A return right before the answer: its load is still pending when the answer comes, and it runs.
    setVisibility('hidden');
    setVisibility('visible');
    await act(async () => {
      answer(config);
      await flush();
    });
    expect(calls).toHaveLength(streams);
    expect(refreshes).toHaveBeenCalledTimes(2);
    await advance(LIVE_DEBOUNCE_MS);
    expect(refreshes).toHaveBeenCalledTimes(3);
    // One config read, one set of live updates.
    expect(getConfig).toHaveBeenCalledTimes(1);
    window.dispatchEvent(new Event('focus'));
    await advance(LIVE_DEBOUNCE_MS);
    expect(refreshes).toHaveBeenCalledTimes(4);
    view.unmount();
  });

  it.each([401, 403])('does not read a config again that was refused with %s', async (statusCode) => {
    const getConfig = jest.fn().mockRejectedValue(Object.assign(new Error('refused'), { statusCode }));
    mockUseWalletApi.mockReturnValue({ getConfig });
    const view = render(<Probe token="t" />);
    await act(flush);
    await advance(LIVE_BACKOFF_MAX_MS * 2);
    setVisibility('hidden');
    setVisibility('visible');
    await advance(LIVE_BACKOFF_MAX_MS * 2);
    expect(getConfig).toHaveBeenCalledTimes(1);
    expect(calls).toHaveLength(0);
    view.unmount();
  });

  // A page without a client, and a client without the call: nothing to ask, so nothing fails and nothing is tried again.
  it('asks a client without the config call once, and still loads on a return', async () => {
    const call = jest.fn(() => undefined);
    mockUseWalletApi.mockReturnValue(Object.defineProperty({}, 'getConfig', { get: call }));
    const view = render(<Probe token="t" />);
    await act(flush);
    await advance(LIVE_BACKOFF_MAX_MS * 2);
    expect(call).toHaveBeenCalledTimes(1);
    expect(calls).toHaveLength(0);
    const before = refreshes.mock.calls.length;
    window.dispatchEvent(new Event('focus'));
    await advance(LIVE_DEBOUNCE_MS);
    expect(refreshes).toHaveBeenCalledTimes(before + 1);
    view.unmount();
  });

  it('reads a failing config once for all screens of a session, and on after one of them closes', async () => {
    const getConfig = jest.fn().mockRejectedValueOnce(new Error('down')).mockResolvedValue(offered);
    mockUseWalletApi.mockReturnValue({ getConfig });
    const wallet = render(<Probe token="shared" />);
    const payment = render(<Probe token="shared" />);
    await act(flush);
    expect(getConfig).toHaveBeenCalledTimes(1);
    wallet.unmount();
    await advance(500);
    expect(getConfig).toHaveBeenCalledTimes(2);
    expect(calls).toHaveLength(1);
    // One return to the page is one load, however many screens hold the live updates.
    const again = render(<Probe token="shared" />);
    window.dispatchEvent(new Event('focus'));
    await advance(LIVE_DEBOUNCE_MS);
    expect(refreshes).toHaveBeenCalledTimes(1);
    again.unmount();
    payment.unmount();
  });

  it('shares one stream between the screens of a session and ends it with the last one', async () => {
    const getConfig = jest.fn().mockResolvedValue({ features: { liveUpdates: true } });
    mockUseWalletApi.mockReturnValue({ getConfig });
    const wallet = render(<Probe token="shared" />);
    const payment = render(<Probe token="shared" />);
    const other = render(<Probe token="other" />);
    await act(flush);
    expect(getConfig).toHaveBeenCalledTimes(2);
    expect(calls.map(({ token }) => token)).toEqual(['shared', 'other']);
    wallet.unmount();
    expect(calls[0].handlers.signal.aborted).toBe(false);
    payment.unmount();
    expect(calls[0].handlers.signal.aborted).toBe(true);
    expect(calls[1].handlers.signal.aborted).toBe(false);
    other.unmount();
  });

  it('starts nothing when the wallet closes before the config answers', async () => {
    let answer: (config: unknown) => void = () => undefined;
    mockUseWalletApi.mockReturnValue({ getConfig: () => new Promise((resolve) => (answer = resolve)) });
    const view = render(<Probe token="t" />);
    await act(flush);
    view.unmount();
    await act(async () => {
      answer({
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
      });
      await flush();
    });
    expect(calls).toHaveLength(0);
    window.dispatchEvent(new Event('focus'));
    await advance(LIVE_DEBOUNCE_MS);
    expect(refreshes).not.toHaveBeenCalled();
  });

  it('does nothing without an open session or with the switch walletLiveUpdates off', async () => {
    const getConfig = jest.fn().mockResolvedValue({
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
    });
    mockUseWalletApi.mockReturnValue({ getConfig });
    const closed = render(<Probe />);
    FeatureFlags.walletLiveUpdates = false;
    const off = render(<Probe token="t" />);
    await act(flush);
    expect(getConfig).not.toHaveBeenCalled();
    expect(calls).toHaveLength(0);
    window.dispatchEvent(new Event('focus'));
    await advance(LIVE_DEBOUNCE_MS);
    expect(refreshes).not.toHaveBeenCalled();
    closed.unmount();
    off.unmount();
  });
});
