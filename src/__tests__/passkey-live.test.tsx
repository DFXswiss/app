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
  getLiveVersion,
  LIVE_BACKOFF_MAX_MS,
  LIVE_DEBOUNCE_MS,
  LIVE_FALLBACK_POLL_MS,
  LIVE_HEARTBEAT_TIMEOUT_MS,
  LIVE_STABLE_MS,
  liveUpdatesOffered,
  publishLiveVersion,
  startLiveUpdates,
  subscribeLiveVersion,
  useLiveVersion,
  usePasskeyLiveUpdates,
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
  it('opens the stream of the session and loads on ready and changed, not on other events', async () => {
    stop = startLiveUpdates('session-token', true);
    expect(calls).toHaveLength(1);
    expect(lastCall().token).toBe('session-token');
    const { handlers } = lastCall();
    handlers.onOpen();

    handlers.onEvent({ event: 'ready', data: '{}' });
    await advance(LIVE_DEBOUNCE_MS);
    expect(refreshes).toHaveBeenCalledTimes(1);

    // A burst of events is one load.
    handlers.onEvent({ event: 'changed', data: '{"kinds":["chain"]}' });
    handlers.onEvent({ event: 'changed', data: '{"kinds":["history"]}' });
    await advance(LIVE_DEBOUNCE_MS);
    expect(refreshes).toHaveBeenCalledTimes(2);

    handlers.onEvent({ event: 'message', data: 'x' });
    await advance(LIVE_DEBOUNCE_MS);
    expect(refreshes).toHaveBeenCalledTimes(2);
    expect(calls).toHaveLength(1);
  });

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
    // Reconnect after the first delay of the backoff (1 s, half of it with the jitter at 0).
    await advance(499);
    expect(calls).toHaveLength(1);
    await advance(1);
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

  it('starts the delay over after a stream that lived longer than 30 s, not after a short one', async () => {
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

    // A stream that lived over 30 s and ended (the server's limit): back to 1 s.
    lastCall().handlers.onOpen();
    for (let waited = 0; waited <= LIVE_STABLE_MS; waited += 10_000) {
      lastCall().handlers.onActivity();
      await advance(10_000);
    }
    await act(async () => {
      lastCall().resolve();
      await flush();
    });
    await advance(499);
    expect(calls).toHaveLength(4);
    await advance(1);
    expect(calls).toHaveLength(5);
  });

  it.each([401, 403])('ends the stream for the session on %s, with no retry and no poll', async (status) => {
    stop = startLiveUpdates('token', true);
    await act(async () => {
      lastCall().reject(new WalletStreamRefused(status, status === 401 ? 'SessionRequired' : 'WalletFeatureDisabled'));
      await flush();
    });
    await advance(LIVE_FALLBACK_POLL_MS * 3);
    expect(calls).toHaveLength(1);
    expect(refreshes).not.toHaveBeenCalled();
    // The tab shows again: still no stream, but a load.
    setVisibility('hidden');
    setVisibility('visible');
    await advance(LIVE_DEBOUNCE_MS);
    expect(calls).toHaveLength(1);
    expect(refreshes).toHaveBeenCalledTimes(1);
  });

  it('ends the poll after a 401 that follows a failure', async () => {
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
    expect(refreshes).not.toHaveBeenCalled();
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
    const view = render(<Probe token="t" />);
    await act(flush);
    expect(calls).toHaveLength(0);
    window.dispatchEvent(new Event('focus'));
    await advance(LIVE_DEBOUNCE_MS);
    expect(refreshes).toHaveBeenCalledTimes(1);
    view.unmount();
    window.dispatchEvent(new Event('focus'));
    await advance(LIVE_DEBOUNCE_MS);
    expect(refreshes).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['a config that fails', { getConfig: () => Promise.reject(new Error('down')) }],
    ['a client without the call', {}],
  ])('opens no stream after %s, but loads on focus', async (_case, api) => {
    mockUseWalletApi.mockReturnValue(api);
    const view = render(<Probe token="t" />);
    await act(flush);
    expect(calls).toHaveLength(0);
    window.dispatchEvent(new Event('focus'));
    await advance(LIVE_DEBOUNCE_MS);
    expect(refreshes).toHaveBeenCalledTimes(1);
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

  // A config that does not answer must not leave the wallet without its events for good: what happens meanwhile would
  // stay unseen in a tab that keeps the focus.
  it('reads a config that failed again, opens the stream once it answers and loads once with its ready', async () => {
    const getConfig = jest
      .fn()
      .mockRejectedValueOnce(new Error('down'))
      .mockRejectedValueOnce(new Error('down'))
      .mockResolvedValue(offered);
    mockUseWalletApi.mockReturnValue({ getConfig });
    const view = render(<Probe token="session-token" />);
    await act(flush);
    expect(getConfig).toHaveBeenCalledTimes(1);
    expect(calls).toHaveLength(0);

    // Half of 1 s with the jitter at 0, then half of 2 s.
    await advance(499);
    expect(getConfig).toHaveBeenCalledTimes(1);
    await advance(1);
    expect(getConfig).toHaveBeenCalledTimes(2);
    expect(calls).toHaveLength(0);
    await advance(999);
    expect(getConfig).toHaveBeenCalledTimes(2);
    await advance(1);
    expect(getConfig).toHaveBeenCalledTimes(3);
    expect(calls).toHaveLength(1);
    expect(lastCall().token).toBe('session-token');
    expect(refreshes).not.toHaveBeenCalled();

    lastCall().handlers.onOpen();
    lastCall().handlers.onEvent({ event: 'ready', data: '{}' });
    await advance(LIVE_DEBOUNCE_MS);
    expect(refreshes).toHaveBeenCalledTimes(1);

    // The start without the stream ended with the one with it: the focus loads once, not twice.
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
    expect(calls).toHaveLength(0);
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
    setVisibility('visible');
    await act(flush);
    expect(getConfig).toHaveBeenCalledTimes(2);

    setOnline(false);
    await advance(LIVE_BACKOFF_MAX_MS * 2);
    expect(getConfig).toHaveBeenCalledTimes(2);
    getConfig.mockResolvedValue(offered);
    setOnline(true);
    await act(flush);
    expect(getConfig).toHaveBeenCalledTimes(3);
    expect(calls).toHaveLength(1);
    view.unmount();
  });

  // After a failed read the live updates run without the stream. A tab that shows again then loads once and reads the
  // config at once; its answer must not drop that load, whether it offers the stream or not.
  it.each([
    ['does not offer the stream', { ...offered, features: {} }, 0],
    ['offers the stream', offered, 1],
  ])(
    'keeps the load of a tab that shows again when the config read at that moment %s',
    async (_case, config, streams) => {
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
      expect(calls).toHaveLength(streams);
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
