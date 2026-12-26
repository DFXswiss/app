jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({
    translate: (_namespace: string, text: string) => text,
    locale: 'en-US',
  }),
}));

import { act, fireEvent, render, renderHook, screen } from '@testing-library/react';
import PasskeyPullIndicator, { RELOADING_HEIGHT } from '../components/home/wallet/passkey-pull-indicator';
import {
  PULL_MAX,
  PULL_RESISTANCE,
  PULL_SLOP,
  PULL_THRESHOLD,
  atScrollTop,
  createPullStore,
  isStandaloneDisplay,
  pullOffset,
  usePullToRefresh,
  useStandaloneDisplay,
} from '../components/home/wallet/passkey-pull-refresh';
import PasskeyWalletCard from '../components/home/wallet/passkey-wallet-card';

// Pull to reload and the reload button of the passkey wallet home in the installed app (switch walletPullToRefresh).
// The desk's use of both, with the reload of «Reload data», is tested in passkey-desk.test.tsx ("the reload of the
// home").

// The finger's way for an indicator offset: the inverse of pullOffset below PULL_MAX.
const fingerFor = (offset: number) => PULL_SLOP + offset / PULL_RESISTANCE;

type Point = number | [number, number];

function touchEvent(type: string, touches: Point[], cancelable = true): Event {
  const event = new Event(type, { bubbles: true, cancelable });
  const points = touches.map((point) => (Array.isArray(point) ? point : [0, point]));
  Object.defineProperty(event, 'touches', { value: points.map(([clientX, clientY]) => ({ clientX, clientY })) });
  return event;
}

function dispatch(target: EventTarget, type: string, touches: Point[] = [], cancelable = true): Event {
  const event = touchEvent(type, touches, cancelable);
  act(() => {
    target.dispatchEvent(event);
  });
  return event;
}

function setPageScroll(top: number): void {
  Object.defineProperty(window, 'scrollY', { configurable: true, value: top });
}

const matchMedia = window.matchMedia;

afterEach(() => {
  setPageScroll(0);
  window.matchMedia = matchMedia;
  document.documentElement.style.overscrollBehaviorY = '';
  document.body.innerHTML = '';
});

describe('isStandaloneDisplay', () => {
  function view(matches: boolean | undefined, standalone?: boolean): Window {
    return {
      matchMedia:
        matches === undefined
          ? undefined
          : (query: string) => ({ matches: matches && query === '(display-mode: standalone)' }),
      navigator: standalone === undefined ? {} : { standalone },
    } as unknown as Window;
  }

  it('is true for the display mode standalone and for the home screen app of iOS Safari', () => {
    expect(isStandaloneDisplay(view(true))).toBe(true);
    expect(isStandaloneDisplay(view(false, true))).toBe(true);
    expect(isStandaloneDisplay(view(undefined, true))).toBe(true);
  });

  it('is false in a browser tab', () => {
    expect(isStandaloneDisplay(view(false))).toBe(false);
    expect(isStandaloneDisplay(view(false, false))).toBe(false);
    expect(isStandaloneDisplay(view(undefined))).toBe(false);
  });

  it('reads the window of the page by default', () => {
    expect(isStandaloneDisplay()).toBe(false);
  });
});

describe('useStandaloneDisplay', () => {
  it('is false without matchMedia', () => {
    window.matchMedia = undefined as unknown as typeof window.matchMedia;
    const { result, unmount } = renderHook(() => useStandaloneDisplay());
    expect(result.current).toBe(false);
    unmount();
  });

  it('follows a change of the display mode and stops listening when unmounted', () => {
    let matches = false;
    const listeners = new Set<() => void>();
    window.matchMedia = ((query: string) => ({
      matches: matches && query === '(display-mode: standalone)',
      addEventListener: (_type: string, listener: () => void) => listeners.add(listener),
      removeEventListener: (_type: string, listener: () => void) => listeners.delete(listener),
    })) as unknown as typeof window.matchMedia;
    const { result, unmount } = renderHook(() => useStandaloneDisplay());
    expect(result.current).toBe(false);
    expect(listeners.size).toBe(1);
    matches = true;
    act(() => listeners.forEach((listener) => listener()));
    expect(result.current).toBe(true);
    unmount();
    expect(listeners.size).toBe(0);
  });

  it('does not listen where the media list has no change event', () => {
    window.matchMedia = (() => ({ matches: true })) as unknown as typeof window.matchMedia;
    const { result, unmount } = renderHook(() => useStandaloneDisplay());
    expect(result.current).toBe(true);
    unmount();
  });
});

describe('pullOffset', () => {
  it('is 0 for an upward move and within the slop of a tap', () => {
    expect(pullOffset(-30)).toBe(0);
    expect(pullOffset(0)).toBe(0);
    expect(pullOffset(PULL_SLOP)).toBe(0);
  });

  it('follows the finger with resistance up to the maximum', () => {
    expect(pullOffset(PULL_SLOP + 20)).toBe(20 * PULL_RESISTANCE);
    expect(pullOffset(fingerFor(PULL_THRESHOLD))).toBe(PULL_THRESHOLD);
    expect(pullOffset(10_000)).toBe(PULL_MAX);
    expect(PULL_MAX).toBeGreaterThan(PULL_THRESHOLD);
  });
});

describe('atScrollTop', () => {
  it('is true at the top of the page, of the scroll box and of every box under the finger', () => {
    const outer = document.createElement('div');
    const inner = document.createElement('span');
    outer.appendChild(inner);
    document.body.appendChild(outer);
    expect(atScrollTop(inner, outer)).toBe(true);
    expect(atScrollTop(inner)).toBe(true);
    expect(atScrollTop(null)).toBe(true);
    expect(atScrollTop(window, null)).toBe(true);
  });

  it('is false while the page is scrolled', () => {
    setPageScroll(12);
    expect(atScrollTop(document.body)).toBe(false);
  });

  it('is false while the scroll box is scrolled, also for a finger outside it', () => {
    const scroller = document.createElement('div');
    Object.defineProperty(scroller, 'scrollTop', { configurable: true, value: 1 });
    expect(atScrollTop(document.body, scroller)).toBe(false);
  });

  it('is false while the scrolling element of the document is scrolled', () => {
    const doc = { scrollingElement: { scrollTop: 5 }, defaultView: { scrollY: 0 } } as unknown as Document;
    expect(atScrollTop(null, null, doc)).toBe(false);
    const top = { scrollingElement: null, defaultView: null } as unknown as Document;
    expect(atScrollTop(null, null, top)).toBe(true);
  });

  it('is false while a box between the finger and the page is scrolled', () => {
    const list = document.createElement('div');
    const row = document.createElement('div');
    list.appendChild(row);
    document.body.appendChild(list);
    Object.defineProperty(list, 'scrollTop', { configurable: true, value: 30 });
    expect(atScrollTop(row)).toBe(false);
  });
});

describe('createPullStore', () => {
  it('tells its listeners each new value once, and none after they leave', () => {
    const store = createPullStore();
    const listener = jest.fn();
    const leave = store.subscribe(listener);
    expect(store.get()).toBe(0);
    store.set(10);
    store.set(10);
    expect(store.get()).toBe(10);
    expect(listener).toHaveBeenCalledTimes(1);
    leave();
    store.set(0);
    expect(listener).toHaveBeenCalledTimes(1);
  });
});

describe('usePullToRefresh', () => {
  function setup(enabled = true, reloading = false, withScroller = false) {
    const onReload = jest.fn();
    const scroller = document.createElement('div');
    const target = document.createElement('div');
    scroller.appendChild(target);
    document.body.appendChild(scroller);
    const scrollRef = withScroller ? { current: scroller } : undefined;
    const hook = renderHook(({ on, busy }) => usePullToRefresh(on, busy, onReload, scrollRef), {
      initialProps: { on: enabled, busy: reloading },
    });
    const offset = () => hook.result.current.get();
    return { onReload, target, scroller, hook, offset };
  }

  it('keeps the overscroll of the document to itself while enabled and gives it back after', () => {
    document.documentElement.style.overscrollBehaviorY = 'auto';
    const { hook } = setup();
    expect(document.documentElement.style.overscrollBehaviorY).toBe('contain');
    hook.rerender({ on: false, busy: false });
    expect(document.documentElement.style.overscrollBehaviorY).toBe('auto');
    hook.rerender({ on: true, busy: false });
    expect(document.documentElement.style.overscrollBehaviorY).toBe('contain');
    hook.unmount();
    expect(document.documentElement.style.overscrollBehaviorY).toBe('auto');
  });

  it('sets the overscroll on the scroll box it is given, and reloads nothing while that box is scrolled', () => {
    const { scroller, target, onReload, hook } = setup(true, false, true);
    expect(scroller.style.overscrollBehaviorY).toBe('contain');
    // jsdom has no overscroll-behavior: a value never set reads undefined, as a browser's reads ''.
    expect(document.documentElement.style.overscrollBehaviorY || '').toBe('');
    Object.defineProperty(scroller, 'scrollTop', { configurable: true, value: 50 });
    dispatch(target, 'touchstart', [0]);
    expect(dispatch(target, 'touchmove', [400]).defaultPrevented).toBe(false);
    dispatch(target, 'touchend');
    expect(onReload).not.toHaveBeenCalled();
    hook.unmount();
    // The hook writes back '' for an element that had no value, also where the DOM reads it as undefined.
    expect(scroller.style.overscrollBehaviorY).toBe('');
  });

  it('reloads once on a release past the threshold and stops the page scroll only while it pulls', () => {
    const { onReload, target, offset } = setup();
    dispatch(target, 'touchstart', [100]);
    // Within the slop: a tap, the browser keeps the move.
    expect(dispatch(target, 'touchmove', [100 + PULL_SLOP]).defaultPrevented).toBe(false);
    expect(offset()).toBe(0);
    const move = dispatch(target, 'touchmove', [100 + fingerFor(PULL_THRESHOLD)]);
    expect(move.defaultPrevented).toBe(true);
    expect(offset()).toBe(PULL_THRESHOLD);
    dispatch(target, 'touchend');
    expect(onReload).toHaveBeenCalledTimes(1);
    expect(offset()).toBe(0);
    // A release without a pull reloads nothing.
    dispatch(target, 'touchend');
    expect(onReload).toHaveBeenCalledTimes(1);
  });

  it('follows a move it may not cancel, without cancelling it', () => {
    const { onReload, target, offset } = setup();
    dispatch(target, 'touchstart', [0]);
    const move = dispatch(target, 'touchmove', [400], false);
    expect(move.defaultPrevented).toBe(false);
    expect(offset()).toBe(PULL_MAX);
    dispatch(target, 'touchend');
    expect(onReload).toHaveBeenCalledTimes(1);
  });

  it('reloads nothing when the release comes before the threshold', () => {
    const { onReload, target, offset } = setup();
    dispatch(target, 'touchstart', [0]);
    dispatch(target, 'touchmove', [fingerFor(PULL_THRESHOLD - 1)]);
    expect(offset()).toBe(PULL_THRESHOLD - 1);
    dispatch(target, 'touchend');
    expect(onReload).not.toHaveBeenCalled();
    expect(offset()).toBe(0);
  });

  it('does not start while the page is not at its top, and leaves its scroll alone', () => {
    const { onReload, target, offset } = setup();
    setPageScroll(40);
    dispatch(target, 'touchstart', [0]);
    const move = dispatch(target, 'touchmove', [400]);
    expect(move.defaultPrevented).toBe(false);
    expect(offset()).toBe(0);
    dispatch(target, 'touchend');
    expect(onReload).not.toHaveBeenCalled();
  });

  it('ends on a first move that goes more sideways than down, and on one that goes up', () => {
    const { onReload, target, offset } = setup();
    dispatch(target, 'touchstart', [[100, 100]]);
    expect(dispatch(target, 'touchmove', [[160, 140]]).defaultPrevented).toBe(false);
    expect(offset()).toBe(0);
    // The gesture is over: a later move down does not pull.
    expect(dispatch(target, 'touchmove', [[160, 500]]).defaultPrevented).toBe(false);
    expect(offset()).toBe(0);
    dispatch(target, 'touchend');

    dispatch(target, 'touchstart', [[100, 100]]);
    expect(dispatch(target, 'touchmove', [[100, 60]]).defaultPrevented).toBe(false);
    dispatch(target, 'touchmove', [[100, 500]]);
    expect(offset()).toBe(0);
    dispatch(target, 'touchend');

    // A pull that started down keeps going when the finger drifts sideways later.
    dispatch(target, 'touchstart', [[100, 100]]);
    dispatch(target, 'touchmove', [[100, 140]]);
    dispatch(target, 'touchmove', [[300, 100 + fingerFor(PULL_THRESHOLD)]]);
    expect(offset()).toBe(PULL_THRESHOLD);
    dispatch(target, 'touchend');
    expect(onReload).toHaveBeenCalledTimes(1);
  });

  it('ends without a reload when the finger moves back up, a second finger touches or the touch is cancelled', () => {
    const { onReload, target, offset } = setup();
    dispatch(target, 'touchstart', [100]);
    dispatch(target, 'touchmove', [300]);
    expect(dispatch(target, 'touchmove', [90]).defaultPrevented).toBe(false);
    expect(offset()).toBe(0);
    dispatch(target, 'touchend');

    dispatch(target, 'touchstart', [0]);
    dispatch(target, 'touchmove', [400]);
    dispatch(target, 'touchmove', [400, 420]);
    expect(offset()).toBe(0);
    dispatch(target, 'touchend');

    dispatch(target, 'touchstart', [0]);
    dispatch(target, 'touchmove', [400]);
    dispatch(target, 'touchcancel');
    expect(offset()).toBe(0);
    dispatch(target, 'touchend');

    // A gesture of two fingers never starts.
    dispatch(target, 'touchstart', [0, 10]);
    dispatch(target, 'touchmove', [400]);
    expect(offset()).toBe(0);
    dispatch(target, 'touchend');
    expect(onReload).not.toHaveBeenCalled();
  });

  it('ignores a pull while a reload runs, also one that started before it', () => {
    const { onReload, target, hook, offset } = setup(true, true);
    dispatch(target, 'touchstart', [0]);
    expect(dispatch(target, 'touchmove', [400]).defaultPrevented).toBe(false);
    dispatch(target, 'touchend');
    expect(onReload).not.toHaveBeenCalled();

    hook.rerender({ on: true, busy: false });
    dispatch(target, 'touchstart', [0]);
    dispatch(target, 'touchmove', [400]);
    expect(offset()).toBe(PULL_MAX);
    hook.rerender({ on: true, busy: true });
    dispatch(target, 'touchmove', [410]);
    expect(offset()).toBe(0);
    dispatch(target, 'touchend');
    expect(onReload).not.toHaveBeenCalled();
  });

  it('reloads nothing on a release past the threshold when a reload started after the last move', () => {
    const { onReload, target, hook, offset } = setup();
    dispatch(target, 'touchstart', [0]);
    dispatch(target, 'touchmove', [400]);
    expect(offset()).toBe(PULL_MAX);
    hook.rerender({ on: true, busy: true });
    dispatch(target, 'touchend');
    expect(onReload).not.toHaveBeenCalled();
    expect(offset()).toBe(0);
  });

  it('follows nothing while disabled and closes a running pull when it gets disabled', () => {
    const { onReload, target, hook, offset } = setup(false);
    dispatch(target, 'touchstart', [0]);
    dispatch(target, 'touchmove', [400]);
    expect(offset()).toBe(0);
    dispatch(target, 'touchend');
    expect(onReload).not.toHaveBeenCalled();

    hook.rerender({ on: true, busy: false });
    dispatch(target, 'touchstart', [0]);
    dispatch(target, 'touchmove', [400]);
    expect(offset()).toBe(PULL_MAX);
    hook.rerender({ on: false, busy: false });
    expect(offset()).toBe(0);
    dispatch(target, 'touchend');
    expect(onReload).not.toHaveBeenCalled();
  });

  it('keeps one offset store across renders and calls the newest reload it was given', () => {
    const first = jest.fn();
    const second = jest.fn();
    const target = document.createElement('div');
    document.body.appendChild(target);
    const hook = renderHook(({ reload }) => usePullToRefresh(true, false, reload), {
      initialProps: { reload: first },
    });
    const store = hook.result.current;
    hook.rerender({ reload: second });
    expect(hook.result.current).toBe(store);
    dispatch(target, 'touchstart', [0]);
    dispatch(target, 'touchmove', [400]);
    dispatch(target, 'touchend');
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);
  });
});

describe('PasskeyPullIndicator', () => {
  it('renders nothing while nothing is pulled and no reload runs', () => {
    const view = render(<PasskeyPullIndicator pull={createPullStore()} reloading={false} />);
    expect(view.container).toBeEmptyDOMElement();
  });

  it('follows the pull on its own, turns its arrow and says when a release reloads', () => {
    const pull = createPullStore();
    const view = render(<PasskeyPullIndicator pull={pull} reloading={false} />);
    act(() => pull.set(PULL_THRESHOLD / 2));
    const indicator = screen.getByTestId('passkey-pull-indicator');
    expect(indicator).toHaveAttribute('data-state', 'pulling');
    expect(indicator).toHaveStyle({ height: `${PULL_THRESHOLD / 2}px` });
    expect(screen.getByRole('status')).toHaveTextContent('Pull down to reload');
    expect(indicator.querySelector('svg')).toHaveStyle({ transform: 'rotate(135deg)' });

    act(() => pull.set(PULL_MAX));
    expect(indicator).toHaveAttribute('data-state', 'armed');
    expect(screen.getByRole('status')).toHaveTextContent('Release to reload');
    expect(indicator.querySelector('svg')).toHaveStyle({ transform: 'rotate(270deg)' });

    act(() => pull.set(0));
    expect(view.container).toBeEmptyDOMElement();
  });

  it('spins while the reload runs', () => {
    render(<PasskeyPullIndicator pull={createPullStore()} reloading />);
    const indicator = screen.getByTestId('passkey-pull-indicator');
    expect(indicator).toHaveAttribute('data-state', 'reloading');
    expect(indicator).toHaveStyle({ height: `${RELOADING_HEIGHT}px` });
    expect(screen.getByRole('status')).toHaveTextContent('Reloading…');
    expect(indicator.querySelector('svg')).toHaveClass('motion-safe:animate-spin');
  });
});

describe('the reload button of the wallet card', () => {
  const props = {
    currency: 'CHF' as const,
    expanded: false,
    onExpandedChange: jest.fn(),
    onSettings: jest.fn(),
    onHome: jest.fn(),
  };

  it('is not there without onReload, and Settings keeps its place', () => {
    render(<PasskeyWalletCard {...props} />);
    expect(screen.queryByRole('button', { name: 'Reload wallet' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Settings' })).toHaveClass('ml-auto');
  });

  it('sits before Settings, reloads on a click, spins while reloading and is disabled while busy', () => {
    const onReload = jest.fn();
    const view = render(<PasskeyWalletCard {...props} onReload={onReload} />);
    const button = screen.getByRole('button', { name: 'Reload wallet' });
    const settings = screen.getByRole('button', { name: 'Settings' });
    expect(button.compareDocumentPosition(settings)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(button).toHaveClass('ml-auto', 'h-11', 'w-11');
    expect(settings).not.toHaveClass('ml-auto');
    expect(button).toHaveAttribute('aria-busy', 'false');
    expect(button.querySelector('svg')).not.toHaveClass('motion-safe:animate-spin');
    fireEvent.click(button);
    expect(onReload).toHaveBeenCalledTimes(1);

    view.rerender(<PasskeyWalletCard {...props} onReload={onReload} busy reloading />);
    expect(button).toBeDisabled();
    expect(button).toHaveAttribute('aria-busy', 'true');
    expect(button.querySelector('svg')).toHaveClass('motion-safe:animate-spin');
    fireEvent.click(button);
    expect(onReload).toHaveBeenCalledTimes(1);
  });
});
