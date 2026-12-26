// Unit tests of the useAnchor hook, as the coverage rule requires. They run the hook inside a real MemoryRouter
// and are not the real test of a website function.

import { act, renderHook } from '@testing-library/react';
import { PropsWithChildren, RefObject } from 'react';
import { MemoryRouter, NavigationType, useLocation, useNavigationType } from 'react-router-dom';
import { useAnchor } from 'src/hooks/anchor.hook';

interface AnchorProps {
  anchorName: string;
  isReady?: boolean;
}

function createTarget(): { ref: RefObject<HTMLElement | null>; scrollIntoView: jest.Mock } {
  const element = document.createElement('div');
  const scrollIntoView = jest.fn();
  element.scrollIntoView = scrollIntoView;
  return { ref: { current: element }, scrollIntoView };
}

function renderAnchor(path: string, ref: RefObject<HTMLElement | null>, initialProps: AnchorProps) {
  return renderHook(
    ({ anchorName, isReady }: AnchorProps) => {
      // The hook's own default for isReady is only used when the argument is left out.
      if (isReady === undefined) useAnchor(anchorName, ref);
      else useAnchor(anchorName, ref, isReady);

      const { pathname, search } = useLocation();
      return { pathname, search, navigationType: useNavigationType() };
    },
    {
      initialProps,
      wrapper: ({ children }: PropsWithChildren) => <MemoryRouter initialEntries={[path]}>{children}</MemoryRouter>,
    },
  );
}

function advance(ms: number): void {
  act(() => {
    jest.advanceTimersByTime(ms);
  });
}

describe('useAnchor', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.clearAllTimers();
    jest.useRealTimers();
  });

  it('scrolls to the element after 100 ms and replaces the URL without the anchor parameter', () => {
    const { ref, scrollIntoView } = createTarget();
    const { result } = renderAnchor('/settings?a=bank&lang=de', ref, { anchorName: 'bank' });

    advance(99);
    expect(scrollIntoView).not.toHaveBeenCalled();
    expect(result.current.search).toBe('?a=bank&lang=de');
    expect(result.current.navigationType).toBe(NavigationType.Pop);

    advance(1);
    expect(scrollIntoView).toHaveBeenCalledTimes(1);
    expect(scrollIntoView).toHaveBeenCalledWith({ behavior: 'smooth', block: 'start' });
    expect(result.current.pathname).toBe('/settings');
    expect(result.current.search).toBe('?lang=de');
    expect(result.current.navigationType).toBe(NavigationType.Replace);
  });

  it('does not scroll again once the anchor parameter was removed', () => {
    const { ref, scrollIntoView } = createTarget();
    const { result } = renderAnchor('/settings?a=bank', ref, { anchorName: 'bank' });

    advance(100);
    expect(result.current.search).toBe('');

    advance(1000);
    expect(scrollIntoView).toHaveBeenCalledTimes(1);
  });

  it('leaves the URL alone when the anchor parameter names another anchor', () => {
    const { ref, scrollIntoView } = createTarget();
    const { result } = renderAnchor('/settings?a=addresses', ref, { anchorName: 'bank' });

    advance(1000);

    expect(scrollIntoView).not.toHaveBeenCalled();
    expect(result.current.search).toBe('?a=addresses');
    expect(result.current.navigationType).toBe(NavigationType.Pop);
  });

  it('does nothing when the URL has no anchor parameter', () => {
    const { ref, scrollIntoView } = createTarget();
    const { result } = renderAnchor('/settings?lang=de', ref, { anchorName: 'bank' });

    advance(1000);

    expect(scrollIntoView).not.toHaveBeenCalled();
    expect(result.current.search).toBe('?lang=de');
  });

  it('keeps the anchor parameter while the element is not mounted', () => {
    const ref: RefObject<HTMLElement | null> = { current: null };
    const { result } = renderAnchor('/settings?a=bank', ref, { anchorName: 'bank' });

    advance(1000);

    expect(result.current.search).toBe('?a=bank');
    expect(result.current.navigationType).toBe(NavigationType.Pop);
  });

  it('waits until it is ready before it scrolls', () => {
    const { ref, scrollIntoView } = createTarget();
    const { result, rerender } = renderAnchor('/settings?a=bank', ref, { anchorName: 'bank', isReady: false });

    advance(1000);
    expect(scrollIntoView).not.toHaveBeenCalled();
    expect(result.current.search).toBe('?a=bank');

    rerender({ anchorName: 'bank', isReady: true });
    advance(99);
    expect(scrollIntoView).not.toHaveBeenCalled();

    advance(1);
    expect(scrollIntoView).toHaveBeenCalledWith({ behavior: 'smooth', block: 'start' });
    expect(result.current.search).toBe('');
  });

  it('scrolls when the anchor name changes to the one in the URL', () => {
    const { ref, scrollIntoView } = createTarget();
    const { result, rerender } = renderAnchor('/settings?a=bank', ref, { anchorName: 'addresses' });

    advance(1000);
    expect(scrollIntoView).not.toHaveBeenCalled();

    rerender({ anchorName: 'bank' });
    advance(100);

    expect(scrollIntoView).toHaveBeenCalledTimes(1);
    expect(result.current.search).toBe('');
  });

  it('still removes the anchor parameter when the element is gone before the timeout fires', () => {
    const { ref, scrollIntoView } = createTarget();
    const { result } = renderAnchor('/settings?a=bank&lang=de', ref, { anchorName: 'bank' });

    ref.current = null;
    advance(100);

    expect(scrollIntoView).not.toHaveBeenCalled();
    expect(result.current.search).toBe('?lang=de');
    expect(result.current.navigationType).toBe(NavigationType.Replace);
  });
});
