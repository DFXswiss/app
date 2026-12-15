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
  isStandaloneDisplay,
  pullOffset,
  usePullToRefresh,
} from '../components/home/wallet/passkey-pull-refresh';
import PasskeyWalletCard from '../components/home/wallet/passkey-wallet-card';

// Pull to reload and the reload button of the passkey wallet home (switch walletPullToRefresh). The desk's use of both,
// with the reload of «Reload data», is tested in passkey-desk.test.tsx ("the reload of the home").

// The finger's way for an indicator offset: the inverse of pullOffset below PULL_MAX.
const fingerFor = (offset: number) => PULL_SLOP + offset / PULL_RESISTANCE;

function touchEvent(type: string, touches: number[]): Event {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'touches', { value: touches.map((clientY) => ({ clientY })) });
  return event;
}

function dispatch(target: EventTarget, type: string, touches: number[] = []): Event {
  const event = touchEvent(type, touches);
  act(() => {
    target.dispatchEvent(event);
  });
  return event;
}

function setPageScroll(top: number): void {
  Object.defineProperty(window, 'scrollY', { configurable: true, value: top });
}

afterEach(() => {
  setPageScroll(0);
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
  it('is true at the top of the page and of every box under the finger', () => {
    const outer = document.createElement('div');
    const inner = document.createElement('span');
    outer.appendChild(inner);
    document.body.appendChild(outer);
    expect(atScrollTop(inner)).toBe(true);
    expect(atScrollTop(null)).toBe(true);
    expect(atScrollTop(window)).toBe(true);
  });

  it('is false while the page is scrolled', () => {
    setPageScroll(12);
    expect(atScrollTop(document.body)).toBe(false);
  });

  it('is false while the scrolling element of the document is scrolled', () => {
    const doc = { scrollingElement: { scrollTop: 5 }, defaultView: { scrollY: 0 } } as unknown as Document;
    expect(atScrollTop(null, doc)).toBe(false);
    const top = { scrollingElement: null, defaultView: null } as unknown as Document;
    expect(atScrollTop(null, top)).toBe(true);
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

describe('usePullToRefresh', () => {
  function setup(enabled = true, reloading = false) {
    const onReload = jest.fn();
    const target = document.createElement('div');
    document.body.appendChild(target);
    const hook = renderHook(({ on, busy }) => usePullToRefresh(on, busy, onReload), {
      initialProps: { on: enabled, busy: reloading },
    });
    return { onReload, target, hook };
  }

  it('keeps the overscroll of the page to itself while enabled and gives it back after', () => {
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

  it('reloads once on a release past the threshold and stops the page scroll only while it pulls', () => {
    const { onReload, target, hook } = setup();
    dispatch(target, 'touchstart', [100]);
    // Within the slop: a tap, the browser keeps the move.
    expect(dispatch(target, 'touchmove', [100 + PULL_SLOP]).defaultPrevented).toBe(false);
    expect(hook.result.current).toBe(0);
    const move = dispatch(target, 'touchmove', [100 + fingerFor(PULL_THRESHOLD)]);
    expect(move.defaultPrevented).toBe(true);
    expect(hook.result.current).toBe(PULL_THRESHOLD);
    dispatch(target, 'touchend');
    expect(onReload).toHaveBeenCalledTimes(1);
    expect(hook.result.current).toBe(0);
    // A release without a pull reloads nothing.
    dispatch(target, 'touchend');
    expect(onReload).toHaveBeenCalledTimes(1);
  });

  it('reloads nothing when the release comes before the threshold', () => {
    const { onReload, target, hook } = setup();
    dispatch(target, 'touchstart', [0]);
    dispatch(target, 'touchmove', [fingerFor(PULL_THRESHOLD - 1)]);
    expect(hook.result.current).toBe(PULL_THRESHOLD - 1);
    dispatch(target, 'touchend');
    expect(onReload).not.toHaveBeenCalled();
    expect(hook.result.current).toBe(0);
  });

  it('does not start while the page is not at its top, and leaves its scroll alone', () => {
    const { onReload, target, hook } = setup();
    setPageScroll(40);
    dispatch(target, 'touchstart', [0]);
    const move = dispatch(target, 'touchmove', [400]);
    expect(move.defaultPrevented).toBe(false);
    expect(hook.result.current).toBe(0);
    dispatch(target, 'touchend');
    expect(onReload).not.toHaveBeenCalled();
  });

  it('ends without a reload when the finger moves up, a second finger touches or the touch is cancelled', () => {
    const { onReload, target, hook } = setup();
    dispatch(target, 'touchstart', [100]);
    dispatch(target, 'touchmove', [300]);
    expect(dispatch(target, 'touchmove', [90]).defaultPrevented).toBe(false);
    expect(hook.result.current).toBe(0);
    dispatch(target, 'touchend');

    dispatch(target, 'touchstart', [0]);
    dispatch(target, 'touchmove', [400]);
    dispatch(target, 'touchmove', [400, 420]);
    expect(hook.result.current).toBe(0);
    dispatch(target, 'touchend');

    dispatch(target, 'touchstart', [0]);
    dispatch(target, 'touchmove', [400]);
    dispatch(target, 'touchcancel');
    expect(hook.result.current).toBe(0);
    dispatch(target, 'touchend');

    // A gesture of two fingers never starts.
    dispatch(target, 'touchstart', [0, 10]);
    dispatch(target, 'touchmove', [400]);
    expect(hook.result.current).toBe(0);
    dispatch(target, 'touchend');
    expect(onReload).not.toHaveBeenCalled();
  });

  it('ignores a pull while a reload runs, also one that started before it', () => {
    const { onReload, target, hook } = setup(true, true);
    dispatch(target, 'touchstart', [0]);
    expect(dispatch(target, 'touchmove', [400]).defaultPrevented).toBe(false);
    dispatch(target, 'touchend');
    expect(onReload).not.toHaveBeenCalled();

    hook.rerender({ on: true, busy: false });
    dispatch(target, 'touchstart', [0]);
    dispatch(target, 'touchmove', [400]);
    expect(hook.result.current).toBe(PULL_MAX);
    hook.rerender({ on: true, busy: true });
    dispatch(target, 'touchmove', [410]);
    expect(hook.result.current).toBe(0);
    dispatch(target, 'touchend');
    expect(onReload).not.toHaveBeenCalled();
  });

  it('follows nothing while disabled and closes a running pull when it gets disabled', () => {
    const { onReload, target, hook } = setup(false);
    dispatch(target, 'touchstart', [0]);
    dispatch(target, 'touchmove', [400]);
    expect(hook.result.current).toBe(0);
    dispatch(target, 'touchend');
    expect(onReload).not.toHaveBeenCalled();

    hook.rerender({ on: true, busy: false });
    dispatch(target, 'touchstart', [0]);
    dispatch(target, 'touchmove', [400]);
    expect(hook.result.current).toBe(PULL_MAX);
    hook.rerender({ on: false, busy: false });
    expect(hook.result.current).toBe(0);
    dispatch(target, 'touchend');
    expect(onReload).not.toHaveBeenCalled();
  });

  it('calls the newest reload it was given', () => {
    const first = jest.fn();
    const second = jest.fn();
    const target = document.createElement('div');
    document.body.appendChild(target);
    const hook = renderHook(({ reload }) => usePullToRefresh(true, false, reload), {
      initialProps: { reload: first },
    });
    hook.rerender({ reload: second });
    dispatch(target, 'touchstart', [0]);
    dispatch(target, 'touchmove', [400]);
    dispatch(target, 'touchend');
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);
  });
});

describe('PasskeyPullIndicator', () => {
  it('renders nothing while nothing is pulled and no reload runs', () => {
    const view = render(<PasskeyPullIndicator offset={0} reloading={false} />);
    expect(view.container).toBeEmptyDOMElement();
  });

  it('opens with the pull, turns its arrow and says when a release reloads', () => {
    const view = render(<PasskeyPullIndicator offset={PULL_THRESHOLD / 2} reloading={false} />);
    const indicator = screen.getByTestId('passkey-pull-indicator');
    expect(indicator).toHaveAttribute('data-state', 'pulling');
    expect(indicator).toHaveStyle({ height: `${PULL_THRESHOLD / 2}px` });
    expect(screen.getByRole('status')).toHaveTextContent('Pull down to reload');
    expect(indicator.querySelector('svg')).toHaveStyle({ transform: 'rotate(135deg)' });

    view.rerender(<PasskeyPullIndicator offset={PULL_MAX} reloading={false} />);
    expect(indicator).toHaveAttribute('data-state', 'armed');
    expect(screen.getByRole('status')).toHaveTextContent('Release to reload');
    expect(indicator.querySelector('svg')).toHaveStyle({ transform: 'rotate(270deg)' });
  });

  it('spins while the reload runs', () => {
    render(<PasskeyPullIndicator offset={0} reloading />);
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
