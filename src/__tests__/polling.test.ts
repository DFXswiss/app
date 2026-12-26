// Mock @dfx.swiss/react to avoid ES module issues
jest.mock('@dfx.swiss/react', () => ({}));
jest.mock('src/dto/safe.dto', () => ({}));

import { renderHook, act } from '@testing-library/react';
import { usePolling } from '../hooks/polling';

// Mock fetchJson
jest.mock('src/util/utils', () => ({
  ...jest.requireActual('src/util/utils'),
  fetchJson: jest.fn(),
}));

import { fetchJson } from 'src/util/utils';

const mockFetchJson = fetchJson as jest.Mock;

describe('usePolling', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    mockFetchJson.mockReset();
    mockFetchJson.mockResolvedValue({ data: 'test' });
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('should initialize with isPolling false', () => {
    const { result } = renderHook(() => usePolling());
    expect(result.current.isPolling).toBe(false);
  });

  it('should start polling when init is called', async () => {
    const { result } = renderHook(() => usePolling());
    const callback = jest.fn();

    await act(async () => {
      result.current.init('https://api.example.com', callback);
      await Promise.resolve(); // Wait for initial fetch
    });

    expect(result.current.isPolling).toBe(true);
    expect(mockFetchJson).toHaveBeenCalledWith('https://api.example.com');
  });

  it('should call callback with response', async () => {
    const { result } = renderHook(() => usePolling());
    const callback = jest.fn();
    const mockResponse = { status: 'ok' };
    mockFetchJson.mockResolvedValue(mockResponse);

    await act(async () => {
      result.current.init('https://api.example.com', callback);
      await Promise.resolve();
    });

    expect(callback).toHaveBeenCalledWith(mockResponse);
  });

  it('should stop polling when stop is called', async () => {
    const { result } = renderHook(() => usePolling());
    const callback = jest.fn();

    await act(async () => {
      result.current.init('https://api.example.com', callback);
      await Promise.resolve();
    });

    expect(result.current.isPolling).toBe(true);

    act(() => {
      result.current.stop();
    });

    expect(result.current.isPolling).toBe(false);
  });

  it('should use custom time interval', async () => {
    const { result } = renderHook(() => usePolling({ timeInterval: 5000 }));
    const callback = jest.fn();

    await act(async () => {
      result.current.init('https://api.example.com', callback);
      await Promise.resolve();
    });

    // Initial call
    expect(mockFetchJson).toHaveBeenCalledTimes(1);

    // Advance time by less than interval
    await act(async () => {
      jest.advanceTimersByTime(4000);
      await Promise.resolve();
    });

    expect(mockFetchJson).toHaveBeenCalledTimes(1);

    // Advance time past interval
    await act(async () => {
      jest.advanceTimersByTime(1000);
      await Promise.resolve();
    });

    expect(mockFetchJson).toHaveBeenCalledTimes(2);
  });

  it('should call error callback on fetch error', async () => {
    const { result } = renderHook(() => usePolling());
    const callback = jest.fn();
    const errorCallback = jest.fn();
    const error = new Error('Network error');
    mockFetchJson.mockRejectedValue(error);

    await act(async () => {
      result.current.init('https://api.example.com', callback, errorCallback);
      await Promise.resolve();
    });

    expect(errorCallback).toHaveBeenCalledWith(error);
  });

  it('should not start new polling if already polling same URL', async () => {
    const { result } = renderHook(() => usePolling());
    const callback = jest.fn();

    await act(async () => {
      result.current.init('https://api.example.com', callback);
      await Promise.resolve();
    });

    await act(async () => {
      result.current.init('https://api.example.com', callback);
      await Promise.resolve();
    });

    // Should only have called once
    expect(mockFetchJson).toHaveBeenCalledTimes(1);
  });

  it('should ignore the same URL also through an init of an earlier render', async () => {
    const { result } = renderHook(() => usePolling());
    const { init } = result.current;

    await act(async () => {
      init('https://api.example.com', jest.fn());
      init('https://api.example.com', jest.fn());
      await Promise.resolve();
    });

    expect(mockFetchJson).toHaveBeenCalledTimes(1);
  });

  it('should send no second request while one is open', async () => {
    mockFetchJson.mockReturnValue(new Promise(() => undefined));
    const { result } = renderHook(() => usePolling());

    await act(async () => {
      result.current.init('https://api.example.com', jest.fn());
      jest.advanceTimersByTime(10 * 1000);
    });

    expect(mockFetchJson).toHaveBeenCalledTimes(1);
  });

  it('should keep polling after a failed request without an error callback', async () => {
    mockFetchJson.mockRejectedValueOnce(new Error('Network error')).mockRejectedValueOnce(new Error('Network error'));
    const { result } = renderHook(() => usePolling());
    const callback = jest.fn();

    await act(async () => {
      result.current.init('https://api.example.com', callback);
    });
    for (let request = 0; request < 2; request++) {
      expect(callback).not.toHaveBeenCalled();
      await act(async () => {
        jest.advanceTimersByTime(3 * 1000);
      });
    }

    expect(callback).toHaveBeenCalledTimes(1);
  });

  it('should poll again for the same URL after being stopped', async () => {
    // the wait for a payment keeps its URL as long as the payment is pending
    const { result } = renderHook(() => usePolling());
    const callback = jest.fn();

    await act(async () => {
      result.current.init('https://api.example.com', callback);
      await Promise.resolve();
    });

    act(() => {
      result.current.stop();
    });

    await act(async () => {
      result.current.init('https://api.example.com', callback);
      await Promise.resolve();
    });

    expect(mockFetchJson).toHaveBeenCalledTimes(2);
  });

  it('should clean up interval on unmount', async () => {
    const clearIntervalSpy = jest.spyOn(global, 'clearInterval');

    const { result, unmount } = renderHook(() => usePolling());
    const callback = jest.fn();

    await act(async () => {
      result.current.init('https://api.example.com', callback);
      await Promise.resolve();
    });

    unmount();

    expect(clearIntervalSpy).toHaveBeenCalled();
    clearIntervalSpy.mockRestore();
  });
});
