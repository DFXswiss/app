import { act, cleanup, renderHook } from '@testing-library/react';
import { useGlassChoice } from '../components/home/wallet/passkey-glass/choice';

const key = 'dfx.wallet.glass';
const transparency = '(prefers-reduced-transparency: reduce)';
const contrast = '(prefers-contrast: more)';
const forced = '(forced-colors: active)';
const motion = '(prefers-reduced-motion: reduce)';
const originalMedia = window.matchMedia;
const originalCss = window.CSS;
const media = new Map<string, EventTarget & { matches: boolean }>();

function preference(query: string, matches: boolean) {
  const list = media.get(query) ?? Object.assign(new EventTarget(), { matches: false });
  media.set(query, list);
  list.matches = matches;
  list.dispatchEvent(new Event('change'));
  return list;
}

function mount() {
  return renderHook(() => useGlassChoice(true));
}

beforeEach(() => {
  jest.useFakeTimers();
  Object.defineProperty(window, 'CSS', { configurable: true, value: { supports: () => true } });
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    value: jest.fn((query: string) => media.get(query) ?? preference(query, false)),
  });
});

afterEach(() => {
  cleanup();
  jest.restoreAllMocks();
  jest.useRealTimers();
  media.clear();
  localStorage.removeItem(key);
  Object.defineProperty(window, 'CSS', { configurable: true, value: originalCss });
  Object.defineProperty(window, 'matchMedia', { configurable: true, value: originalMedia });
});

describe('device display choice', () => {
  it('does no work outside the glass layout', () => {
    const read = jest.spyOn(Storage.prototype, 'getItem');
    const listen = jest.spyOn(window, 'addEventListener');
    const { result } = renderHook(() => useGlassChoice(false));
    expect(result.current).toBeNull();
    expect(read).not.toHaveBeenCalled();
    expect(window.matchMedia).not.toHaveBeenCalled();
    expect(listen.mock.calls.some(([type]) => type === 'storage' || type === 'pageshow')).toBe(false);
  });

  it.each([null, 'OFF', 'on', 'off'])('resolves %s on the first render without saving a default', (value) => {
    if (value !== null) localStorage.setItem(key, value);
    const write = jest.spyOn(Storage.prototype, 'setItem');
    const initial: boolean[] = [];
    renderHook(() => {
      const choice = useGlassChoice(true);
      initial.push(Boolean(choice?.effect));
    });
    expect(initial[0]).toBe(value !== 'off');
    expect(write).not.toHaveBeenCalled();
  });

  it.each([transparency, contrast])('follows changes to %s unless explicitly overridden', (query) => {
    localStorage.setItem(key, 'ON');
    preference(query, true);
    const { result } = mount();
    expect(result.current?.effect).toBe(false);
    act(() => {
      preference(query, false);
    });
    expect(result.current?.effect).toBe(true);
    localStorage.setItem(key, 'on');
    act(() => {
      preference(query, true);
    });
    expect(result.current?.effect).toBe(true);
    localStorage.setItem(key, 'off');
    act(() => {
      preference(query, false);
    });
    expect(result.current?.effect).toBe(false);
  });

  it('gives forced colors priority over On and restores On when they end', () => {
    localStorage.setItem(key, 'on');
    preference(forced, true);
    const { result } = mount();
    expect(result.current).toMatchObject({ checked: false, effect: false, available: false });
    act(() => {
      preference(forced, false);
    });
    expect(result.current?.effect).toBe(true);
  });

  it('has a solid surface without either backdrop implementation', () => {
    Object.defineProperty(window, 'CSS', { configurable: true, value: undefined });
    localStorage.setItem(key, 'on');
    expect(mount().result.current).toMatchObject({ available: false, effect: false });
  });

  it('supports a prefixed implementation without media queries', () => {
    Object.defineProperty(window, 'matchMedia', { configurable: true, value: undefined });
    Object.defineProperty(window, 'CSS', {
      configurable: true,
      value: { supports: (property: string) => property.startsWith('-webkit-') },
    });
    expect(mount().result.current?.effect).toBe(true);
  });

  it('handles denied reads and writes without losing control of the current view', () => {
    const denied = () => {
      throw new Error('Access denied');
    };
    jest.spyOn(Storage.prototype, 'getItem').mockImplementation(denied);
    jest.spyOn(Storage.prototype, 'setItem').mockImplementation(denied);
    const { result } = mount();
    expect(result.current?.effect).toBe(true);
    act(() => result.current?.toggle());
    expect(result.current?.effect).toBe(false);
  });

  it('reads another tab’s change, a clear and a restored page, and unsubscribes', () => {
    const { result, unmount } = mount();
    localStorage.setItem(key, 'off');
    act(() => {
      window.dispatchEvent(new StorageEvent('storage', { key: 'other' }));
    });
    expect(result.current?.effect).toBe(true);
    act(() => {
      window.dispatchEvent(new StorageEvent('storage', { key }));
    });
    expect(result.current?.effect).toBe(false);
    localStorage.removeItem(key);
    act(() => {
      window.dispatchEvent(new StorageEvent('storage'));
    });
    expect(result.current?.effect).toBe(true);
    localStorage.setItem(key, 'off');
    act(() => {
      window.dispatchEvent(new Event('pageshow'));
    });
    expect(result.current?.effect).toBe(false);
    unmount();
    const read = jest.spyOn(Storage.prototype, 'getItem');
    window.dispatchEvent(new StorageEvent('storage', { key }));
    window.dispatchEvent(new Event('pageshow'));
    preference(contrast, true);
    expect(read).not.toHaveBeenCalled();
  });

  it('turns opaque immediately and waits for the thumb to land before restoring optics', () => {
    const { result } = mount();
    act(() => result.current?.toggle());
    expect(localStorage.getItem(key)).toBe('off');
    expect(result.current?.effect).toBe(false);
    act(() => result.current?.toggle());
    expect(localStorage.getItem(key)).toBe('on');
    expect(result.current).toMatchObject({ checked: true, effect: false });
    act(() => {
      jest.advanceTimersByTime(529);
    });
    expect(result.current?.effect).toBe(false);
    act(() => {
      jest.advanceTimersByTime(1);
    });
    expect(result.current?.effect).toBe(true);
  });

  it('cancels the lift on the second click and on leaving the wallet', () => {
    localStorage.setItem(key, 'off');
    const { result, unmount } = mount();
    act(() => {
      const toggle = result.current?.toggle;
      if (!toggle) throw new Error('Missing glass switch');
      toggle();
      toggle();
      jest.advanceTimersByTime(600);
    });
    expect(result.current).toMatchObject({ checked: false, effect: false });
    expect(localStorage.getItem(key)).toBe('off');
    act(() => result.current?.toggle());
    expect(jest.getTimerCount()).toBe(1);
    unmount();
    expect(jest.getTimerCount()).toBe(0);
  });

  it('skips the delay with reduced motion', () => {
    preference(motion, true);
    localStorage.setItem(key, 'off');
    const { result } = mount();
    act(() => result.current?.toggle());
    expect(result.current?.effect).toBe(true);
    expect(jest.getTimerCount()).toBe(0);
  });
});
