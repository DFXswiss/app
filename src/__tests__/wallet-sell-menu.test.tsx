import { act, fireEvent, render, renderHook } from '@testing-library/react';
import { useRef, type JSX } from 'react';
import { FITTED_EVENT } from '../components/home/wallet-trade-kit/fit-screen';
import { useMenuDismiss, useMenuPlacement } from '../components/home/wallet-sell/wallet-sell-menu.hook';

// The window of jsdom is 1024 x 768: the visible area ends at 768 unless a case shrinks it.
const WINDOW_HEIGHT = 768;

function rect(top: number, bottom: number): DOMRect {
  return { top, bottom, left: 0, right: 0, width: 0, height: bottom - top, x: 0, y: top, toJSON: () => ({}) };
}

describe('useMenuDismiss', () => {
  function setup(open: boolean) {
    const close = jest.fn();
    const anchor = document.createElement('div');
    const button = document.createElement('button');
    const inside = document.createElement('span');
    anchor.append(button, inside);
    document.body.append(anchor);
    const hook = renderHook(
      ({ shown }: { shown: boolean }) => useMenuDismiss(shown, close, { current: button }, { current: anchor }),
      { initialProps: { shown: open } },
    );
    return { close, anchor, button, inside, ...hook };
  }

  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('listens to nothing while the menu is closed', () => {
    const { close } = setup(false);
    fireEvent.keyDown(document, { key: 'Escape' });
    fireEvent.pointerDown(document.body);
    expect(close).not.toHaveBeenCalled();
  });

  it('closes on Escape and gives the focus back to the button, and on no other key', () => {
    const { close, button } = setup(true);
    fireEvent.keyDown(document, { key: 'a' });
    expect(close).not.toHaveBeenCalled();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(close).toHaveBeenCalledTimes(1);
    expect(button).toHaveFocus();
  });

  it('closes on a press outside its anchor, not on one inside', () => {
    const { close, inside } = setup(true);
    fireEvent.pointerDown(inside);
    expect(close).not.toHaveBeenCalled();
    fireEvent.pointerDown(document.body);
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('ends its listeners when the menu closes and when it leaves the page', () => {
    const first = setup(true);
    first.rerender({ shown: false });
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(first.close).not.toHaveBeenCalled();

    const second = setup(true);
    second.unmount();
    fireEvent.pointerDown(document.body);
    expect(second.close).not.toHaveBeenCalled();
  });
});

describe('useMenuPlacement', () => {
  // What the menu measures: its anchor, its own height, the content area and the screen around it.
  let anchorBox = rect(100, 140);
  let bodyBox = rect(0, WINDOW_HEIGHT);
  let screenBox = rect(0, WINDOW_HEIGHT);
  let menuHeight = 100;

  function Menu({ framed, scrolls }: { framed: boolean; scrolls?: boolean }): JSX.Element {
    const menu = useRef<HTMLUListElement>(null);
    const place = useMenuPlacement(menu, '[aria-selected="true"], .option');
    const list = (
      <ul ref={menu} data-testid="menu" data-up={place.up || undefined} data-max={place.maxHeight}>
        <li>
          <button className="option">first</button>
        </li>
        <li>
          <button className="option" aria-selected="true">
            chosen
          </button>
        </li>
      </ul>
    );
    return framed ? (
      <div className="wtk-fit" data-scroll={scrolls ? '' : undefined}>
        <div className="wtk-body">
          <div className="wtk-anchor">{list}</div>
        </div>
      </div>
    ) : (
      <div className="plain">{list}</div>
    );
  }

  const realRect = Element.prototype.getBoundingClientRect;
  const realScrollHeight = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollHeight');
  const realViewport = Object.getOwnPropertyDescriptor(window, 'visualViewport');

  beforeAll(() => {
    Element.prototype.getBoundingClientRect = function getBoundingClientRect(this: Element) {
      if (this.classList.contains('wtk-anchor') || this.classList.contains('plain')) return anchorBox;
      if (this.classList.contains('wtk-body')) return bodyBox;
      if (this.classList.contains('wtk-fit')) return screenBox;
      return rect(0, 0);
    };
    Object.defineProperty(Element.prototype, 'scrollHeight', { configurable: true, get: () => menuHeight });
  });

  afterAll(() => {
    Element.prototype.getBoundingClientRect = realRect;
    if (realScrollHeight) Object.defineProperty(Element.prototype, 'scrollHeight', realScrollHeight);
  });

  beforeEach(() => {
    anchorBox = rect(100, 140);
    bodyBox = rect(0, WINDOW_HEIGHT);
    screenBox = rect(0, WINDOW_HEIGHT);
    menuHeight = 100;
  });

  afterEach(() => {
    if (realViewport) Object.defineProperty(window, 'visualViewport', realViewport);
    else delete (window as unknown as { visualViewport?: unknown }).visualViewport;
  });

  const menu = (view: ReturnType<typeof render>) => view.getByTestId('menu');

  it('opens below its row where it fits there whole, and moves the focus to the chosen entry', () => {
    const view = render(<Menu framed />);
    expect(menu(view)).not.toHaveAttribute('data-up');
    expect(menu(view)).not.toHaveAttribute('data-max');
    expect(view.getByText('chosen')).toHaveFocus();
  });

  it('opens above its row where there is more room, limited to that room', () => {
    anchorBox = rect(600, 640);
    menuHeight = 400;
    const view = render(<Menu framed />);
    expect(menu(view)).toHaveAttribute('data-up', 'true');
    // From the top of the content area to the row, less the gap and the edge.
    expect(menu(view)).toHaveAttribute('data-max', String(600 - 6 - 8));
  });

  it('stays below, limited to the room there, where below has more room than above', () => {
    anchorBox = rect(100, 140);
    menuHeight = 700;
    const view = render(<Menu framed />);
    expect(menu(view)).not.toHaveAttribute('data-up');
    expect(menu(view)).toHaveAttribute('data-max', String(WINDOW_HEIGHT - 140 - 6 - 8));
  });

  it('ends at the screen while it fits, and at the content area once that scrolls', () => {
    // The pinned action takes the bottom of the screen: the content area ends at 500.
    bodyBox = rect(60, 500);
    anchorBox = rect(300, 340);
    menuHeight = 250;
    const fits = render(<Menu framed />);
    // Down to the screen's bottom (768) the menu fits whole.
    expect(menu(fits)).not.toHaveAttribute('data-max');
    fits.unmount();

    const scrolls = render(<Menu framed scrolls />);
    // Down to the content area's bottom (500) it does not: above (from 60) has more room.
    expect(menu(scrolls)).toHaveAttribute('data-up', 'true');
    expect(menu(scrolls)).toHaveAttribute('data-max', String(300 - 60 - 6 - 8));
  });

  it('measures against the window outside a fitted screen', () => {
    anchorBox = rect(700, 740);
    menuHeight = 300;
    const view = render(<Menu framed={false} />);
    expect(menu(view)).toHaveAttribute('data-up', 'true');
    expect(menu(view)).toHaveAttribute('data-max', String(700 - 6 - 8));
  });

  it('measures again when the window resizes, the content scrolls or the screen fitted, until the menu closes', () => {
    const view = render(<Menu framed />);
    const again = (fire: () => void, top: number) => {
      anchorBox = rect(top, top + 40);
      menuHeight = 600;
      act(fire);
      return menu(view).getAttribute('data-max');
    };
    expect(again(() => fireEvent(window, new Event('resize')), 500)).toBe(String(500 - 6 - 8));
    const body = view.container.querySelector('.wtk-body') as HTMLElement;
    expect(again(() => fireEvent.scroll(body), 520)).toBe(String(520 - 6 - 8));
    const screen = view.container.querySelector('.wtk-fit') as HTMLElement;
    expect(again(() => fireEvent(screen, new Event(FITTED_EVENT)), 540)).toBe(String(540 - 6 - 8));

    const removed = jest.spyOn(window, 'removeEventListener');
    view.unmount();
    expect(removed).toHaveBeenCalledWith('resize', expect.any(Function));
    removed.mockRestore();
  });

  it('follows the visible area while the on-screen keyboard shrinks it', () => {
    const listeners: Record<string, () => void> = {};
    const viewport = {
      scale: 1,
      height: 400,
      offsetTop: 0,
      addEventListener: jest.fn((name: string, run: () => void) => (listeners[name] = run)),
      removeEventListener: jest.fn(),
    };
    Object.defineProperty(window, 'visualViewport', { configurable: true, value: viewport });
    anchorBox = rect(300, 340);
    menuHeight = 200;
    const view = render(<Menu framed />);
    // The keyboard leaves 400: below the row there are 400 - 340, above it 300.
    expect(menu(view)).toHaveAttribute('data-up', 'true');
    expect(menu(view)).toHaveAttribute('data-max', String(300 - 6 - 8));
    expect(viewport.addEventListener).toHaveBeenCalledWith('resize', expect.any(Function));
    expect(viewport.addEventListener).toHaveBeenCalledWith('scroll', expect.any(Function));

    // The keyboard closes: the menu fits below again.
    viewport.height = WINDOW_HEIGHT;
    act(() => listeners.resize());
    expect(menu(view)).not.toHaveAttribute('data-up');
    // The browser scrolled the visual viewport: measured again.
    viewport.height = 400;
    viewport.offsetTop = 100;
    act(() => listeners.scroll());
    expect(menu(view)).toHaveAttribute('data-max', String(300 - 100 - 6 - 8));

    view.unmount();
    expect(viewport.removeEventListener).toHaveBeenCalledWith('resize', expect.any(Function));
    expect(viewport.removeEventListener).toHaveBeenCalledWith('scroll', expect.any(Function));
  });
});
