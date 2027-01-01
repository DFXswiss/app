import { act, renderHook } from '@testing-library/react';
import { useIsHandheld } from 'src/hooks/device.hook';

const originalMatchMedia = window.matchMedia;

// the pointer of the device as a browser reports it, changeable while the page is open
function devicePointer(initial: string) {
  let pointer = initial;
  const listeners = new Set<() => void>();
  window.matchMedia = ((query: string) => ({
    get matches() {
      return query === `(pointer: ${pointer})`;
    },
    addEventListener: (_type: string, listener: () => void) => listeners.add(listener),
    removeEventListener: (_type: string, listener: () => void) => listeners.delete(listener),
  })) as unknown as typeof window.matchMedia;
  return {
    listeners,
    change: (next: string) => {
      pointer = next;
      listeners.forEach((listener) => listener());
    },
  };
}

afterEach(() => {
  window.matchMedia = originalMatchMedia;
  jest.restoreAllMocks();
});

describe('useIsHandheld', () => {
  it.each([
    ['coarse', true],
    ['fine', false],
    ['none', false],
  ])('answers for the main pointer %s: %s', (pointer, expected) => {
    devicePointer(pointer);

    expect(renderHook(() => useIsHandheld()).result.current).toBe(expected);
  });

  it('stays true on a phone that asks for the desktop site, whose user agent is the one of a desktop', () => {
    jest
      .spyOn(window.navigator, 'userAgent', 'get')
      .mockReturnValue(
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/17.0 Safari/605.1.15',
      );
    devicePointer('coarse');

    expect(renderHook(() => useIsHandheld()).result.current).toBe(true);
  });

  it('follows a pointer that changes while the page is open, and stops with the page', () => {
    const device = devicePointer('coarse');
    const { result, unmount } = renderHook(() => useIsHandheld());

    act(() => device.change('fine'));
    expect(result.current).toBe(false);

    act(() => device.change('coarse'));
    expect(result.current).toBe(true);

    unmount();
    expect(device.listeners.size).toBe(0);
  });

  it('answers false without matchMedia', () => {
    window.matchMedia = undefined as unknown as typeof window.matchMedia;

    const { result, unmount } = renderHook(() => useIsHandheld());

    expect(result.current).toBe(false);
    expect(unmount).not.toThrow();
  });

  it('answers in a Safari whose media query has no addEventListener', () => {
    window.matchMedia = (() => ({ matches: true })) as unknown as typeof window.matchMedia;

    const { result, unmount } = renderHook(() => useIsHandheld());

    expect(result.current).toBe(true);
    expect(unmount).not.toThrow();
  });
});
