// Unit tests of the useSplitPane hook, as the coverage rule requires. They drive the drag with real mouse events
// on the document and are not the real test of a website function.

import { act, fireEvent, renderHook } from '@testing-library/react';
import { MouseEvent as ReactMouseEvent } from 'react';
import { useSplitPane } from 'src/hooks/split-pane.hook';

type SplitPane = ReturnType<typeof useSplitPane>;

// A container that spans x = 100 .. 500, so that clientX 300 is the middle (50 %).
function attachContainer(pane: SplitPane): HTMLDivElement {
  const container = document.createElement('div');
  jest.spyOn(container, 'getBoundingClientRect').mockReturnValue({ left: 100, width: 400 } as DOMRect);
  pane.containerRef.current = container;
  return container;
}

function startDrag(pane: SplitPane): jest.Mock {
  const preventDefault = jest.fn();
  act(() => {
    pane.handleSplitDrag({ preventDefault } as unknown as ReactMouseEvent);
  });
  return preventDefault;
}

describe('useSplitPane', () => {
  afterEach(() => {
    // ends a drag a test left open, so its listeners do not reach the next test
    fireEvent.mouseUp(document);
    document.body.style.cursor = '';
    document.body.style.userSelect = '';
  });

  it('starts at 70 % with an unattached container ref by default', () => {
    const { result } = renderHook(() => useSplitPane());

    expect(result.current.splitPercent).toBe(70);
    expect(result.current.containerRef.current).toBeNull();
  });

  it('starts at the initial value of its options', () => {
    const { result } = renderHook(() => useSplitPane({ initial: 45 }));

    expect(result.current.splitPercent).toBe(45);
  });

  it('sets the split directly', () => {
    const { result } = renderHook(() => useSplitPane());

    act(() => {
      result.current.setSplitPercent(55);
    });

    expect(result.current.splitPercent).toBe(55);
  });

  it('only prevents the default action when no container is attached', () => {
    const { result } = renderHook(() => useSplitPane());

    const preventDefault = startDrag(result.current);
    fireEvent.mouseMove(document, { clientX: 300 });

    expect(preventDefault).toHaveBeenCalledTimes(1);
    expect(document.body.style.cursor).toBe('');
    expect(document.body.style.userSelect).toBe('');
    expect(result.current.splitPercent).toBe(70);
  });

  it('shows the resize cursor and disables text selection while dragging', () => {
    const { result } = renderHook(() => useSplitPane());
    attachContainer(result.current);

    const preventDefault = startDrag(result.current);

    expect(preventDefault).toHaveBeenCalledTimes(1);
    expect(document.body.style.cursor).toBe('col-resize');
    expect(document.body.style.userSelect).toBe('none');
    expect(result.current.splitPercent).toBe(70);
  });

  it('follows the mouse relative to the container', () => {
    const { result } = renderHook(() => useSplitPane());
    const container = attachContainer(result.current);
    startDrag(result.current);

    fireEvent.mouseMove(document, { clientX: 300 });
    expect(result.current.splitPercent).toBe(50);

    fireEvent.mouseMove(document, { clientX: 340 });
    expect(result.current.splitPercent).toBe(60);
    expect(container.getBoundingClientRect).toHaveBeenCalledTimes(2);
  });

  it('clamps the split to the default limits of 30 % and 80 %', () => {
    const { result } = renderHook(() => useSplitPane());
    attachContainer(result.current);
    startDrag(result.current);

    fireEvent.mouseMove(document, { clientX: 1000 });
    expect(result.current.splitPercent).toBe(80);

    fireEvent.mouseMove(document, { clientX: 0 });
    expect(result.current.splitPercent).toBe(30);
  });

  it('clamps the split to the limits of its options', () => {
    const { result } = renderHook(() => useSplitPane({ initial: 50, min: 40, max: 60 }));
    attachContainer(result.current);
    startDrag(result.current);

    fireEvent.mouseMove(document, { clientX: 1000 });
    expect(result.current.splitPercent).toBe(60);

    fireEvent.mouseMove(document, { clientX: 0 });
    expect(result.current.splitPercent).toBe(40);

    fireEvent.mouseMove(document, { clientX: 300 });
    expect(result.current.splitPercent).toBe(50);
  });

  it('ends the drag on mouse up: restores the body styles and ignores later moves', () => {
    const { result } = renderHook(() => useSplitPane());
    attachContainer(result.current);
    startDrag(result.current);
    fireEvent.mouseMove(document, { clientX: 300 });

    fireEvent.mouseUp(document);

    expect(document.body.style.cursor).toBe('');
    expect(document.body.style.userSelect).toBe('');

    fireEvent.mouseMove(document, { clientX: 340 });
    expect(result.current.splitPercent).toBe(50);
  });

  it('starts a new drag after the previous one ended', () => {
    const { result } = renderHook(() => useSplitPane());
    attachContainer(result.current);
    startDrag(result.current);
    fireEvent.mouseUp(document);

    startDrag(result.current);
    fireEvent.mouseMove(document, { clientX: 260 });

    expect(document.body.style.cursor).toBe('col-resize');
    expect(result.current.splitPercent).toBe(40);
  });
});
