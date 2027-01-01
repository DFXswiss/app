// useRetriedLoad: a load of the app start that failed (an offline start) is tried again by itself, at once on the
// browser's online event and otherwise after 5, 15, 30 and 60 seconds; useBrowserOnline follows the browser's state.

import { act, renderHook } from '@testing-library/react';
import { RETRY_DELAYS_MS, RetriedLoad, useBrowserOnline, useRetriedLoad } from '../hooks/retried-load.hook';

let online = true;

function setOnline(value: boolean): void {
  online = value;
  act(() => {
    window.dispatchEvent(new Event(value ? 'online' : 'offline'));
  });
}

function offline(): TypeError {
  return new TypeError('Failed to fetch');
}

// Lets the promise callbacks of the hook run.
async function settle(): Promise<void> {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

beforeAll(() => {
  Object.defineProperty(window.navigator, 'onLine', { configurable: true, get: () => online });
});

beforeEach(() => {
  online = true;
  jest.useFakeTimers();
});

afterEach(() => {
  jest.useRealTimers();
});

// The state of the hook without its retry function.
function stateOf<T>({ retry: _retry, ...state }: RetriedLoad<T>): Omit<RetriedLoad<T>, 'retry'> {
  return state;
}

describe('useRetriedLoad', () => {
  it('waits 5, 15, 30 and 60 seconds between the tries', () => {
    expect(RETRY_DELAYS_MS).toEqual([5_000, 15_000, 30_000, 60_000]);
  });

  it('loads once and keeps the answer; a later online event loads nothing', async () => {
    const load = jest.fn().mockResolvedValue(['a']);
    const { result } = renderHook(() => useRetriedLoad(load));
    await settle();

    expect(stateOf(result.current)).toEqual({ loaded: true, value: ['a'], failed: false });
    setOnline(true);
    await act(async () => {
      jest.advanceTimersByTime(600_000);
    });
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('keeps an answer of undefined apart from no answer', async () => {
    const load = jest.fn().mockResolvedValue(undefined);
    const { result } = renderHook(() => useRetriedLoad(load));
    expect(stateOf(result.current)).toEqual({ loaded: false, failed: false });
    await settle();
    expect(stateOf(result.current)).toEqual({ loaded: true, value: undefined, failed: false });
  });

  it('starts only once `start` is true and stays started when it turns false again', async () => {
    const load = jest.fn().mockRejectedValueOnce(offline()).mockResolvedValue('later');
    const { result, rerender } = renderHook(({ start }) => useRetriedLoad(load, start), {
      initialProps: { start: false },
    });
    await settle();
    expect(load).not.toHaveBeenCalled();
    expect(stateOf(result.current)).toEqual({ loaded: false, failed: false });

    rerender({ start: true });
    await settle();
    expect(load).toHaveBeenCalledTimes(1);
    expect(result.current.failed).toBe(true);

    // The online event that ends the reason to start must not stop the retry it triggers.
    rerender({ start: false });
    setOnline(true);
    await settle();
    expect(load).toHaveBeenCalledTimes(2);
    expect(stateOf(result.current)).toEqual({ loaded: true, value: 'later', failed: false });
  });

  it('tries again after each delay until it succeeds', async () => {
    const load = jest
      .fn()
      .mockRejectedValueOnce(offline())
      .mockRejectedValueOnce(offline())
      .mockResolvedValue('answer');
    const { result } = renderHook(() => useRetriedLoad(load));
    await settle();
    expect(stateOf(result.current)).toEqual({ loaded: false, failed: true });

    await act(async () => {
      jest.advanceTimersByTime(4_999);
    });
    expect(load).toHaveBeenCalledTimes(1);
    await act(async () => {
      jest.advanceTimersByTime(1);
    });
    await settle();
    expect(load).toHaveBeenCalledTimes(2);
    expect(stateOf(result.current)).toEqual({ loaded: false, failed: true });

    await act(async () => {
      jest.advanceTimersByTime(15_000);
    });
    await settle();
    expect(load).toHaveBeenCalledTimes(3);
    expect(stateOf(result.current)).toEqual({ loaded: true, value: 'answer', failed: false });

    await act(async () => {
      jest.advanceTimersByTime(600_000);
    });
    setOnline(true);
    expect(load).toHaveBeenCalledTimes(3);
  });

  it('after the last delay tries again only on the online event', async () => {
    const load = jest.fn().mockRejectedValue(offline());
    renderHook(() => useRetriedLoad(load));
    await settle();
    for (const delay of RETRY_DELAYS_MS) {
      await act(async () => {
        jest.advanceTimersByTime(delay);
      });
      await settle();
    }
    expect(load).toHaveBeenCalledTimes(1 + RETRY_DELAYS_MS.length);

    await act(async () => {
      jest.advanceTimersByTime(3_600_000);
    });
    expect(load).toHaveBeenCalledTimes(1 + RETRY_DELAYS_MS.length);

    load.mockResolvedValue('back');
    setOnline(true);
    await settle();
    expect(load).toHaveBeenCalledTimes(2 + RETRY_DELAYS_MS.length);
  });

  it('an online event tries at once and replaces the pending delay', async () => {
    const load = jest.fn().mockRejectedValueOnce(offline()).mockResolvedValue('online');
    const { result } = renderHook(() => useRetriedLoad(load));
    await settle();

    setOnline(true);
    await settle();
    expect(load).toHaveBeenCalledTimes(2);
    expect(result.current.value).toBe('online');

    await act(async () => {
      jest.advanceTimersByTime(5_000);
    });
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('sends no second request while one is running', async () => {
    let resolve: (value: string) => void = () => undefined;
    const load = jest.fn(() => new Promise<string>((r) => (resolve = r)));
    const { result } = renderHook(() => useRetriedLoad(load));

    setOnline(true);
    setOnline(true);
    expect(load).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolve('done');
    });
    expect(result.current.value).toBe('done');
  });

  it('counts a load that throws at once as a failure', async () => {
    const load = jest
      .fn()
      .mockImplementationOnce(() => {
        throw offline();
      })
      .mockResolvedValue('second');
    const { result } = renderHook(() => useRetriedLoad(load));
    await settle();
    expect(stateOf(result.current)).toEqual({ loaded: false, failed: true });

    await act(async () => {
      jest.advanceTimersByTime(5_000);
    });
    await settle();
    expect(result.current.value).toBe('second');
  });

  it('retry tries again at once, without the error while the load runs, and does nothing after a success', async () => {
    const load = jest
      .fn()
      .mockRejectedValueOnce(offline())
      .mockRejectedValueOnce(offline())
      .mockResolvedValue('answer');
    const { result } = renderHook(() => useRetriedLoad(load));
    await settle();
    expect(result.current.failed).toBe(true);

    act(() => result.current.retry());
    expect(load).toHaveBeenCalledTimes(2);
    expect(stateOf(result.current)).toEqual({ loaded: false, failed: false });
    await settle();
    expect(stateOf(result.current)).toEqual({ loaded: false, failed: true });

    act(() => result.current.retry());
    await settle();
    expect(stateOf(result.current)).toEqual({ loaded: true, value: 'answer', failed: false });

    // neither a later retry nor a delay of the failed tries loads again
    act(() => result.current.retry());
    await act(async () => {
      jest.advanceTimersByTime(600_000);
    });
    expect(load).toHaveBeenCalledTimes(3);
    expect(stateOf(result.current)).toEqual({ loaded: true, value: 'answer', failed: false });
  });

  it('retry starts nothing before the start', async () => {
    const load = jest.fn().mockResolvedValue('answer');
    const { result } = renderHook(() => useRetriedLoad(load, false));

    act(() => result.current.retry());
    await settle();
    expect(load).not.toHaveBeenCalled();
    expect(stateOf(result.current)).toEqual({ loaded: false, failed: false });
  });

  it('uses the newest load function of the component', async () => {
    const first = jest.fn().mockRejectedValue(offline());
    const second = jest.fn().mockResolvedValue('newest');
    const { result, rerender } = renderHook(({ load }) => useRetriedLoad(load), { initialProps: { load: first } });
    await settle();
    rerender({ load: second });

    setOnline(true);
    await settle();
    expect(first).toHaveBeenCalledTimes(1);
    expect(second).toHaveBeenCalledTimes(1);
    expect(result.current.value).toBe('newest');
  });

  it('after unmount takes no answer, schedules nothing and ignores the online event', async () => {
    let resolve: (value: string) => void = () => undefined;
    const resolving = jest.fn(() => new Promise<string>((r) => (resolve = r)));
    const first = renderHook(() => useRetriedLoad(resolving));
    first.unmount();
    await act(async () => {
      resolve('late');
    });
    expect(stateOf(first.result.current)).toEqual({ loaded: false, failed: false });

    let reject: (error: unknown) => void = () => undefined;
    const rejecting = jest.fn(() => new Promise<string>((_r, j) => (reject = j)));
    const second = renderHook(() => useRetriedLoad(rejecting));
    second.unmount();
    await act(async () => {
      reject(offline());
    });
    expect(stateOf(second.result.current)).toEqual({ loaded: false, failed: false });
    await act(async () => {
      jest.advanceTimersByTime(600_000);
    });
    setOnline(true);
    expect(rejecting).toHaveBeenCalledTimes(1);

    const failing = jest.fn().mockRejectedValue(offline());
    const third = renderHook(() => useRetriedLoad(failing));
    await settle();
    third.unmount();
    await act(async () => {
      jest.advanceTimersByTime(600_000);
    });
    setOnline(true);
    expect(failing).toHaveBeenCalledTimes(1);
  });
});

describe('useBrowserOnline', () => {
  it('follows the online and offline events of the browser', () => {
    online = false;
    const { result } = renderHook(() => useBrowserOnline());
    expect(result.current).toBe(false);
    setOnline(true);
    expect(result.current).toBe(true);
    setOnline(false);
    expect(result.current).toBe(false);
  });
});
