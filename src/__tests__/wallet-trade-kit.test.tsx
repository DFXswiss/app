import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useState } from 'react';

jest.mock('@dfx.swiss/react-components', () => ({
  AssetIconSize: { MD: 'md' },
  AssetIconVariant: { BTC: 'BTC', CHF: 'CHF', EUR: 'EUR' },
  DfxAssetIcon: ({ asset }: { asset: string }) => <svg data-testid={`icon-${asset}`} />,
}));

import {
  FitScreen,
  FITTED_EVENT,
  fitAndRecord,
  fitFrameToViewport,
  fitScreen,
  fitTexts,
  MAX_DENSITY,
  changesLayout,
  overflowOf,
  releaseFrame,
  visibleTop,
} from '../components/home/wallet-trade-kit/fit-screen';
import { RateDisclosure } from '../components/home/wallet-trade-kit/rate-disclosure';
import {
  ArrowDownIcon,
  CheckIcon,
  ChevronDownIcon,
  CopyIcon,
  InfoIcon,
  SwapIcon,
} from '../components/home/wallet-trade-kit/trade-icons';
import {
  AmountCard,
  CardArrow,
  menuPlacement,
  Segment,
  TradeNotice,
  TradeUnit,
  UnitIcon,
} from '../components/home/wallet-trade-kit/trade-parts';
import { GlassDesignContext } from '../components/home/wallet/passkey-glass/context';

// jsdom lays nothing out: each test gives the elements it measures their boxes and sizes.
function box(element: Element, rect: Partial<DOMRect>): void {
  const full = { x: 0, y: 0, top: 0, left: 0, bottom: 0, right: 0, width: 0, height: 0, ...rect };
  element.getBoundingClientRect = () => ({ ...full, toJSON: () => full }) as DOMRect;
}

function size(element: Element, sizes: Record<string, number | (() => number)>): void {
  for (const [name, value] of Object.entries(sizes)) {
    Object.defineProperty(element, name, {
      configurable: true,
      get: typeof value === 'function' ? value : () => value,
    });
  }
}

describe('fit-screen', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  // The on-screen keyboard shrinks the visual viewport, not the window: the screen is measured against the visible
  // bottom (offsetTop + height at scale 1), and a change of the visual viewport fits the screen again.
  it('measures against the visible area of the visual viewport and fits again when it changes', async () => {
    const listeners: Record<string, () => void> = {};
    const viewport = {
      height: 300,
      offsetTop: 20,
      scale: 1,
      addEventListener: jest.fn((name: string, run: () => void) => (listeners[name] = run)),
      removeEventListener: jest.fn(),
    };
    Object.defineProperty(window, 'visualViewport', { configurable: true, value: viewport });
    try {
      document.body.innerHTML = '<div id="root"><p id="a"></p></div>';
      const root = document.getElementById('root') as HTMLElement;
      box(root, { bottom: 600, right: 300, width: 300, height: 600 });
      box(document.getElementById('a') as Element, { bottom: 500, right: 100, width: 100, height: 20 });
      // Visible bottom 320: the element reaches 180px below it.
      expect(overflowOf(root)).toBe(180);
      // Pinch zoom does not clip: the window counts.
      viewport.scale = 2;
      expect(overflowOf(root)).toBe(Math.max(0, 500 - Math.min(600, window.innerHeight)));
      viewport.scale = 1;

      const view = render(<FitScreen main={<p>keyboard</p>} actions={<button>go</button>} testId="keyboard" />);
      const fit = screen.getByTestId('keyboard');
      expect(Object.keys(listeners).sort()).toEqual(['resize', 'scroll']);
      fit.dataset.density = '3';
      act(() => listeners.resize());
      await waitFor(() => expect(fit.dataset.density).toBe('0'));
      fit.dataset.density = '2';
      act(() => listeners.scroll());
      await waitFor(() => expect(fit.dataset.density).toBe('0'));
      view.unmount();
      expect(viewport.removeEventListener).toHaveBeenCalledWith('resize', listeners.resize);
      expect(viewport.removeEventListener).toHaveBeenCalledWith('scroll', listeners.scroll);
    } finally {
      delete (window as unknown as { visualViewport?: unknown }).visualViewport;
    }
  });

  // The on-screen keyboard: the frame of the fitted page fills exactly the visible area, its top edge at the visible top
  // (the title bar and its Back in sight) and its end at the visible bottom (the pinned primary action above the
  // keyboard); it is set again on every change of the visual viewport, and without the keyboard (and when the screen
  // leaves) the CSS height and place count again.
  it.each([
    // [case, offsetTop of the visual viewport]
    ['at the top of the window', 0],
    ['scrolled down, ending above the window bottom', 200],
    ['scrolled down to the window bottom', window.innerHeight - 300],
  ])(
    'puts the frame of the fitted page on the visible area while the keyboard is open (%s), and frees it after',
    (_, offsetTop) => {
      const listeners: Record<string, () => void> = {};
      const viewport = {
        height: 300,
        offsetTop,
        scale: 1,
        addEventListener: jest.fn((name: string, run: () => void) => (listeners[name] = run)),
        removeEventListener: jest.fn(),
      };
      Object.defineProperty(window, 'visualViewport', { configurable: true, value: viewport });
      const frame = jest.spyOn(window, 'requestAnimationFrame').mockImplementation((run) => {
        run(0);
        return 0;
      });
      try {
        const view = render(
          <main className="passkey-fit-main" data-testid="frame">
            <FitScreen main={<p>keyboard</p>} actions={<button className="wtk-primary">go</button>} testId="fit" />
          </main>,
        );
        const main = screen.getByTestId('frame');
        // Where its CSS puts the frame (top 12), plus the move it carries: the measurement must not count its own move.
        const cssTop = 12;
        main.getBoundingClientRect = () => {
          const moved = Number(/translateY\((-?[\d.]+)px\)/.exec(main.style.transform)?.[1] ?? 0);
          const top = cssTop + moved;
          const height = main.style.height ? parseFloat(main.style.height) : window.innerHeight;
          const rect = { x: 0, y: top, top, left: 0, bottom: top + height, right: 300, width: 300, height };
          return { ...rect, toJSON: () => rect } as DOMRect;
        };
        act(() => listeners.resize());
        // Fitted twice (the render and the change): the move is measured from the CSS place each time.
        act(() => listeners.scroll());
        const placed = main.getBoundingClientRect();
        expect(main.style.transform).toBe(`translateY(${offsetTop - cssTop}px)`);
        expect(placed.top).toBe(offsetTop);
        expect(main.style.height).toBe('300px');
        expect(placed.bottom).toBe(offsetTop + 300);
        // Never below the window: the document does not scroll.
        expect(placed.bottom).toBeLessThanOrEqual(window.innerHeight);
        expect(main).toContainElement(screen.getByRole('button', { name: 'go' }));

        // The keyboard closes: the CSS height and place again.
        viewport.height = window.innerHeight;
        viewport.offsetTop = 0;
        act(() => listeners.resize());
        expect(main.style.height).toBe('');
        expect(main.style.transform).toBe('');

        // Open again, then the screen leaves: releaseFrame frees the frame.
        viewport.height = 300;
        viewport.offsetTop = offsetTop;
        act(() => listeners.resize());
        expect(main.style.transform).toBe(`translateY(${offsetTop - cssTop}px)`);
        expect(main.style.height).toBe('300px');
        view.unmount();
        expect(main.style.height).toBe('');
        expect(main.style.transform).toBe('');
      } finally {
        frame.mockRestore();
        delete (window as unknown as { visualViewport?: unknown }).visualViewport;
      }
    },
  );

  // Every finished fit tells its root once (FITTED_EVENT), so what lies over the screen (the open unit menu) measures
  // again after the density step is set.
  it('tells the screen once per fit that the fit is done', () => {
    document.body.innerHTML = '<div id="root" class="wtk-fit"><p></p></div>';
    const root = document.getElementById('root') as HTMLElement;
    const fitted = jest.fn();
    root.addEventListener(FITTED_EVENT, fitted);
    fitAndRecord(root, new WeakMap());
    expect(fitted).toHaveBeenCalledTimes(1);
    fitAndRecord(root, new WeakMap());
    expect(fitted).toHaveBeenCalledTimes(2);
  });

  it('leaves a screen outside the fitted frame as it is', () => {
    document.body.innerHTML = '<div id="root"></div>';
    const root = document.getElementById('root') as HTMLElement;
    expect(() => fitFrameToViewport(root)).not.toThrow();
    expect(() => releaseFrame(root)).not.toThrow();
  });

  it('measures the overflow of the page, the screen and the elements that reach out of it, ignoring an open menu', () => {
    document.body.innerHTML = `<div id="root"><p id="a"></p><p id="b"></p><ul class="wtk-menu"><li id="m"></li></ul></div>`;
    const root = document.getElementById('root') as HTMLElement;
    box(root, { bottom: 500, right: 300, width: 300, height: 500 });
    box(document.getElementById('a') as Element, { bottom: 520, right: 100, width: 100, height: 20 });
    box(document.getElementById('b') as Element, { bottom: 0, right: 0, width: 0, height: 0 });
    box(document.getElementById('m') as Element, { bottom: 900, right: 900, width: 10, height: 10 });
    expect(overflowOf(root)).toBe(20);

    box(document.getElementById('a') as Element, { bottom: 400, right: 330, width: 100, height: 20 });
    expect(overflowOf(root)).toBe(30);
  });

  it('takes the layers of the sliding selection for no part of the layout', async () => {
    document.body.innerHTML =
      '<div id="root"><p id="text">1</p><span id="lens" data-glass-lens-layer="clip"></span></div>';
    const root = document.getElementById('root') as HTMLElement;
    const lens = document.getElementById('lens') as HTMLElement;
    box(root, { bottom: 500, right: 300, width: 300, height: 500 });
    box(lens, { bottom: 530, right: 340, width: 100, height: 60 });
    expect(overflowOf(root)).toBe(0);

    const seen: MutationRecord[] = [];
    const observer = new MutationObserver((records) => seen.push(...records));
    observer.observe(root, { childList: true, characterData: true, subtree: true });
    const changed = async (change: () => void) => {
      change();
      await Promise.resolve();
      return changesLayout(seen.splice(0));
    };
    expect(await changed(() => lens.append(document.createElement('i')))).toBe(false);
    expect(await changed(() => lens.remove())).toBe(false);
    expect(await changed(() => root.append(lens))).toBe(false);
    const text = document.getElementById('text') as HTMLElement;
    expect(await changed(() => ((text.firstChild as Text).data = '2'))).toBe(true);
    expect(await changed(() => root.append(document.createElement('p')))).toBe(true);
    expect(
      await changed(() => {
        lens.remove();
        text.remove();
      }),
    ).toBe(true);
    observer.disconnect();
  });

  it('counts the page itself and the screen scrolling, and works without a scrolling element', () => {
    document.body.innerHTML = '<div id="root"></div>';
    const root = document.getElementById('root') as HTMLElement;
    box(root, { bottom: 500, right: 300 });
    size(root, { scrollHeight: 560, clientHeight: 500, scrollWidth: 300, clientWidth: 300 });
    expect(overflowOf(root)).toBe(60);

    // jsdom has no scrolling element; a browser's page scrolls by its own sizes.
    const page = document.createElement('div');
    Object.defineProperty(document, 'scrollingElement', { configurable: true, get: () => page });
    try {
      size(page, { scrollHeight: window.innerHeight + 90, scrollWidth: 0 });
      expect(overflowOf(root)).toBe(90);
      size(page, { scrollHeight: 0, scrollWidth: window.innerWidth + 120 });
      expect(overflowOf(root)).toBe(120);
    } finally {
      delete (document as unknown as Record<string, unknown>).scrollingElement;
    }
  });

  it('shrinks a long amount until it shows whole, never below 14px, and resets it first', () => {
    document.body.innerHTML = '<div id="root"><span id="a" data-fit-text style="font-size: 20px"></span></div>';
    const root = document.getElementById('root') as HTMLElement;
    const amount = document.getElementById('a') as HTMLElement;
    const getComputed = jest
      .spyOn(window, 'getComputedStyle')
      .mockReturnValue({ fontSize: '20px' } as CSSStyleDeclaration);
    size(amount, { clientWidth: 100, scrollWidth: () => (parseFloat(amount.style.fontSize || '20') > 17 ? 120 : 100) });
    fitTexts(root);
    expect(amount.style.fontSize).toBe('17px');

    size(amount, { clientWidth: 100, scrollWidth: 400 });
    fitTexts(root);
    expect(amount.style.fontSize).toBe('14px');
    getComputed.mockRestore();
  });

  it('shrinks a text to its own minimum and lets one marked to wrap break when it is still too long', () => {
    document.body.innerHTML =
      '<div id="root"><span id="iban" data-fit-text data-fit-min="12" data-fit-wrap></span><span id="plain" data-fit-text data-fit-min="12"></span></div>';
    const root = document.getElementById('root') as HTMLElement;
    const iban = document.getElementById('iban') as HTMLElement;
    const plain = document.getElementById('plain') as HTMLElement;
    const getComputed = jest
      .spyOn(window, 'getComputedStyle')
      .mockReturnValue({ fontSize: '14px' } as CSSStyleDeclaration);
    // Too long at every size: the IBAN breaks at 12px, the other text stays cut at its minimum.
    size(iban, { clientWidth: 100, scrollWidth: 300 });
    size(plain, { clientWidth: 100, scrollWidth: 300 });
    fitTexts(root);
    expect(iban.style.fontSize).toBe('12px');
    expect(iban.dataset.wrapped).toBe('true');
    expect(plain.style.fontSize).toBe('12px');
    expect(plain.dataset.wrapped).toBeUndefined();
    // Fitting again starts unbroken: one that fits on a line breaks no more.
    size(iban, { clientWidth: 100, scrollWidth: 90 });
    fitTexts(root);
    expect(iban.dataset.wrapped).toBeUndefined();
    expect(iban.style.fontSize).toBe('');
    getComputed.mockRestore();
  });

  it('gets denser step by step while the screen overflows, up to the densest step', () => {
    document.body.innerHTML = '<div id="root"></div>';
    const root = document.getElementById('root') as HTMLElement;
    box(root, { bottom: 500, right: 300 });
    size(root, {
      clientHeight: 500,
      clientWidth: 300,
      scrollWidth: 300,
      scrollHeight: () => 560 - Number(root.dataset.density) * 30,
    });
    expect(fitScreen(root)).toBe(2);
    expect(root.dataset.density).toBe('2');

    size(root, { scrollHeight: 900 });
    expect(fitScreen(root)).toBe(MAX_DENSITY);

    size(root, { scrollHeight: 400 });
    expect(fitScreen(root)).toBe(0);
    expect(root.dataset.density).toBe('0');
  });

  describe('a window too low for the compact step', () => {
    const viewport = { width: window.innerWidth, height: window.innerHeight };
    function windowSize(width: number, height: number): void {
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: width });
      Object.defineProperty(window, 'innerHeight', { configurable: true, value: height });
    }
    afterEach(() => windowSize(viewport.width, viewport.height));

    function overflowing(): HTMLElement {
      document.body.innerHTML = '<div id="root"></div>';
      const root = document.getElementById('root') as HTMLElement;
      box(root, { bottom: 200, right: 600 });
      size(root, { clientHeight: 200, clientWidth: 600, scrollWidth: 600, scrollHeight: 400 });
      return root;
    }

    // Owner decision of 2026-12-21: the limit is measured, not a fixed height. Whenever the compact step does not fit,
    // at any size and orientation, the content area scrolls; content that fits never does.
    it.each([
      ['held across, 250px high', 667, 250],
      ['held across, 320px high', 568, 320],
      ['held across, just above 320px', 568, 321],
      ['held across, 360px high', 430, 360],
      ['held upright', 250, 300],
      ['square', 320, 320],
    ])('scrolls the content area %s when the compact step does not fit, on the compact step only', (_, w, h) => {
      windowSize(w, h);
      const root = overflowing();
      expect(fitScreen(root)).toBe(4);
      expect(root.dataset.scroll).toBe('true');

      // Fitting again starts without scrolling: content that fits scrolls no more.
      size(root, { scrollHeight: 200 });
      expect(fitScreen(root)).toBe(0);
      expect(root.dataset.scroll).toBeUndefined();
    });
  });

  it('fits nothing after the screen is gone, also when the fonts are ready only then', async () => {
    let fontsReady!: () => void;
    const ready = new Promise<void>((resolve) => (fontsReady = resolve));
    Object.defineProperty(document, 'fonts', { configurable: true, value: { ready } });
    const frames: FrameRequestCallback[] = [];
    const raf = jest.spyOn(window, 'requestAnimationFrame').mockImplementation((run) => {
      frames.push(run);
      return frames.length;
    });
    // A browser may still run a frame it was asked for before the screen left.
    const cancel = jest.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => undefined);
    const view = render(<FitScreen main={<p>late fonts</p>} actions={<button>go</button>} testId="late" />);
    const root = screen.getByTestId('late');
    act(() => {
      window.dispatchEvent(new Event('resize'));
    });
    expect(frames).toHaveLength(1);
    view.unmount();
    root.dataset.density = '3';
    await act(async () => {
      fontsReady();
      await ready;
    });
    frames.forEach((run) => run(0));
    // The fonts' promise came after the screen left: no further frame, and the late frame writes no fit.
    expect(frames).toHaveLength(1);
    expect(root.dataset.density).toBe('3');
    raf.mockRestore();
    cancel.mockRestore();
    delete (document as unknown as { fonts?: unknown }).fonts;
  });

  it('does not fit again while the lens of the sliding selection comes and goes, but does for a new part', async () => {
    const raf = jest.spyOn(window, 'requestAnimationFrame').mockImplementation(() => 1);
    const view = render(<FitScreen main={<p>selection</p>} actions={<button>go</button>} testId="lens" />);
    raf.mockClear();
    const root = screen.getByTestId('lens');
    const lens = document.createElement('span');
    lens.dataset.glassLensLayer = 'clip';
    await act(async () => root.append(lens));
    await act(async () => lens.remove());
    expect(raf).not.toHaveBeenCalled();
    await act(async () => root.append(document.createElement('p')));
    expect(raf).toHaveBeenCalledTimes(1);
    view.unmount();
    raf.mockRestore();
  });

  it('comes to rest: the observer refits only for a size changed from outside, not for its own fit or a render', () => {
    let report: (entries: { target: Element }[]) => void = () => undefined;
    const observe = jest.fn();
    (window as unknown as { ResizeObserver: unknown }).ResizeObserver = class {
      constructor(run: (entries: { target: Element }[]) => void) {
        report = run;
      }
      observe = observe;
      disconnect = jest.fn();
    };
    const frames: FrameRequestCallback[] = [];
    const raf = jest.spyOn(window, 'requestAnimationFrame').mockImplementation((run) => {
      frames.push(run);
      return frames.length;
    });
    const cancel = jest.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => undefined);
    const view = render(
      <FitScreen main={<span data-fit-text>100.00</span>} actions={<button>go</button>} testId="rest" />,
    );
    const root = screen.getByTestId('rest');
    const amount = screen.getByText('100.00');
    box(root, { width: 390, height: 700 });
    box(amount, { width: 120, height: 30 });
    // A render fits at once and notes the sizes it left.
    view.rerender(<FitScreen main={<span data-fit-text>100.00</span>} actions={<button>go</button>} testId="rest" />);
    const observed = observe.mock.calls.length;

    // The browser reports the sizes the fit itself left, frame after frame: no refit is asked for, so the layout rests.
    for (let frame = 0; frame < 20; frame++) {
      act(() => report([{ target: root }, { target: amount }]));
      frames.splice(0).forEach((run) => run(0));
    }
    expect(raf).not.toHaveBeenCalled();
    // A further render watches nothing again (observing would reset the last size and report it once more).
    view.rerender(<FitScreen main={<span data-fit-text>100.00</span>} actions={<button>go</button>} testId="rest" />);
    expect(observe).toHaveBeenCalledTimes(observed);

    // A size changed from outside (an icon that arrived beside the amount) fits again, once, and then rests. The same
    // call also reports the screen at the size the fit left: one changed size among own sizes is enough for a refit.
    box(amount, { width: 150, height: 30 });
    act(() => report([{ target: root }, { target: amount }]));
    expect(raf).toHaveBeenCalledTimes(1);
    frames.splice(0).forEach((run) => run(0));
    act(() => report([{ target: amount }]));
    expect(raf).toHaveBeenCalledTimes(1);

    view.unmount();
    raf.mockRestore();
    cancel.mockRestore();
    delete (window as unknown as { ResizeObserver?: unknown }).ResizeObserver;
  });

  it('lays out content, side and actions and fits again on resize, with and without ResizeObserver', async () => {
    const observed: Element[] = [];
    const disconnect = jest.fn();
    let callback: () => void = () => undefined;
    (window as unknown as { ResizeObserver: unknown }).ResizeObserver = class {
      constructor(run: () => void) {
        callback = run;
      }
      observe(element: Element) {
        observed.push(element);
      }
      disconnect = disconnect;
    };
    const ready = Promise.resolve();
    Object.defineProperty(document, 'fonts', { configurable: true, value: { ready } });
    const view = render(
      <FitScreen
        main={<span data-fit-text>content</span>}
        side={<p>side</p>}
        actions={<button>go</button>}
        qr
        testId="fit"
      />,
    );
    const root = screen.getByTestId('fit');
    const amount = screen.getByText('content');
    expect(root).toHaveAttribute('data-qr', 'true');
    expect(root).toHaveAttribute('data-density', '0');
    // The screen and its amounts; a render watches only a new amount, never one it watches already (observing it again
    // would reset its last size and ask for a refit after every render).
    expect(observed).toEqual([root, amount]);
    view.rerender(
      <FitScreen main={<span data-fit-text>content</span>} actions={<button>go</button>} qr testId="fit" />,
    );
    expect(observed).toEqual([root, amount]);
    view.rerender(
      <FitScreen main={<strong data-fit-text>other</strong>} actions={<button>go</button>} qr testId="fit" />,
    );
    const other = screen.getByText('other');
    expect(observed).toEqual([root, amount, other]);
    view.rerender(
      <FitScreen main={<span data-fit-text>content</span>} actions={<button>go</button>} qr testId="fit" />,
    );

    // Several triggers fit once, in the next frame.
    root.dataset.density = '3';
    act(() => {
      callback();
      callback();
    });
    expect(root.dataset.density).toBe('3');
    await waitFor(() => expect(root.dataset.density).toBe('0'));
    root.dataset.density = '2';
    act(() => {
      window.dispatchEvent(new Event('resize'));
    });
    await waitFor(() => expect(root.dataset.density).toBe('0'));
    // A fit still due when the screen leaves is dropped.
    act(() => callback());
    view.unmount();
    expect(disconnect).toHaveBeenCalled();

    // A font face that loads later fits the screen again.
    const listeners: Record<string, () => void> = {};
    const fonts = {
      ready,
      addEventListener: jest.fn((name: string, run: () => void) => (listeners[name] = run)),
      removeEventListener: jest.fn(),
    };
    Object.defineProperty(document, 'fonts', { configurable: true, value: fonts });
    const second = render(<FitScreen main={<p>fonts</p>} actions={<button>go</button>} testId="fonts" />);
    const fontRoot = screen.getByTestId('fonts');
    fontRoot.dataset.density = '1';
    act(() => listeners.loadingdone());
    await waitFor(() => expect(fontRoot.dataset.density).toBe('0'));
    second.unmount();
    expect(fonts.removeEventListener).toHaveBeenCalledWith('loadingdone', listeners.loadingdone);

    // Content that changes on its own (details that open) fits the screen again.
    delete (window as unknown as { ResizeObserver?: unknown }).ResizeObserver;
    delete (document as unknown as { fonts?: unknown }).fonts;
    const Toggle = () => {
      const [open, setOpen] = useState(false);
      return (
        <button type="button" onClick={() => setOpen(true)}>
          {open ? 'open' : 'closed'}
        </button>
      );
    };
    render(<FitScreen main={<Toggle />} actions={<button>go</button>} testId="plain" />);
    const plain = screen.getByTestId('plain');
    expect(plain).not.toHaveAttribute('data-qr');
    plain.dataset.density = '2';
    fireEvent.click(screen.getByRole('button', { name: 'closed' }));
    await waitFor(() => expect(plain.dataset.density).toBe('0'));
  });
});

describe('trade icons', () => {
  it('draws every symbol as a decorative SVG', () => {
    const { container } = render(
      <>
        <ChevronDownIcon />
        <ArrowDownIcon />
        <CopyIcon />
        <CheckIcon />
        <CheckIcon size={24} strokeWidth={2.4} />
        <InfoIcon />
        <SwapIcon />
      </>,
    );
    const icons = container.querySelectorAll('svg');
    expect(icons).toHaveLength(7);
    icons.forEach((icon) => expect(icon).toHaveAttribute('aria-hidden', 'true'));
    expect(icons[4]).toHaveAttribute('width', '24');
  });
});

describe('trade parts', () => {
  const BTC = { value: 'Bitcoin/BTC', symbol: 'BTC', name: 'Bitcoin' };
  const ETH = { value: 'Ethereum/ETH', symbol: 'ETH', name: 'Ethereum', detail: 'Ethereum mainnet' };

  it('draws CHF and EUR as round flags, never as the lettered coin of the icon set', () => {
    const { container, rerender } = render(<UnitIcon symbol="CHF" />);
    expect(container.querySelector('[data-flag="CHF"] circle')).toHaveAttribute('fill', '#D52B1E');
    expect(container.querySelector('[data-flag="CHF"] path')).toHaveAttribute('fill', '#fff');
    expect(screen.queryByTestId('icon-CHF')).not.toBeInTheDocument();
    rerender(<UnitIcon symbol="EUR" />);
    const dots = container.querySelectorAll('[data-flag="EUR"] circle[fill="#FFCC00"]');
    expect(container.querySelector('[data-flag="EUR"] circle')).toHaveAttribute('fill', '#003399');
    expect(dots).toHaveLength(12);
    expect(dots[0]).toHaveAttribute('cx', '18.00');
    expect(screen.queryByTestId('icon-EUR')).not.toBeInTheDocument();
  });

  it('shows the round icon only for a symbol of the icon set', () => {
    const { container, rerender } = render(<UnitIcon symbol="BTC" />);
    expect(screen.getByTestId('icon-BTC')).toBeInTheDocument();
    rerender(<UnitIcon symbol="XYZ" />);
    expect(container).toBeEmptyDOMElement();
  });

  it('shows a single unit as text named for a screen reader', () => {
    render(<TradeUnit options={[BTC]} value="Bitcoin/BTC" menuLabel="Choose" changeLabel={() => 'change'} />);
    expect(screen.getByRole('img', { name: 'Bitcoin' })).toHaveTextContent('BTC');
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('falls back to the first option and stays text without a change handler', () => {
    render(<TradeUnit options={[BTC, ETH]} value="unknown" menuLabel="Choose" changeLabel={() => 'change'} />);
    expect(screen.getByRole('img', { name: 'Bitcoin' })).toBeInTheDocument();
  });

  it('opens the menu of several units at the field, chooses one and closes on Escape or outside', () => {
    const onChange = jest.fn();
    const innerHeight = window.innerHeight;
    render(
      <div>
        <p>outside</p>
        <div>
          <TradeUnit
            options={[BTC, ETH]}
            value="Bitcoin/BTC"
            onChange={onChange}
            menuLabel="Choose an asset"
            changeLabel={(option) => `${option.name}, change`}
          />
        </div>
      </div>,
    );
    const button = screen.getByRole('button', { name: 'Bitcoin, change' });
    expect(button).toHaveAttribute('aria-expanded', 'false');

    // Not enough room below, more above: the menu turns upwards.
    const rect = Element.prototype.getBoundingClientRect;
    Element.prototype.getBoundingClientRect = function () {
      return { top: innerHeight - 100, bottom: innerHeight + 50 } as DOMRect;
    };
    fireEvent.click(button);
    Element.prototype.getBoundingClientRect = rect;
    const menu = screen.getByRole('listbox', { name: 'Choose an asset' });
    expect(menu).toHaveAttribute('data-up', 'true');
    expect(button).toHaveAttribute('aria-controls', menu.id);
    expect(screen.getByRole('option', { name: /BTC/ })).toHaveFocus();
    expect(screen.getByText('Ethereum mainnet')).toBeInTheDocument();

    // Another key and a click inside keep it open; Escape closes it and returns the focus.
    fireEvent.keyDown(document, { key: 'Enter' });
    fireEvent.pointerDown(menu);
    expect(screen.getByRole('listbox')).toBeInTheDocument();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    expect(button).toHaveFocus();

    // A click outside closes it.
    fireEvent.click(button);
    expect(screen.getByRole('listbox')).not.toHaveAttribute('data-up');
    fireEvent.pointerDown(screen.getByText('outside'));
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();

    // The chosen unit again changes nothing; another one is handed on.
    fireEvent.click(button);
    fireEvent.click(screen.getByRole('option', { name: /BTC/ }));
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.click(button);
    fireEvent.click(screen.getByRole('option', { name: /ETH/ }));
    expect(onChange).toHaveBeenCalledWith('Ethereum/ETH');
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();

    // The button toggles the menu.
    fireEvent.click(button);
    fireEvent.click(button);
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
  });

  // The open menu stays open when its room changes (a resize of the window, a resize or scroll of the visual viewport, a
  // scroll of the content area) and is measured again: the side with more room, and the limit of that room. Opening a
  // menu closes the on-screen keyboard of the amount field on a phone, which is such a change. Only the opening moves
  // the focus; the listeners end with the menu. The list's full height is its scrollHeight, also while a limit cuts it.
  describe('measuring the open menu again when its room changes', () => {
    // The screen (.wtk-fit) ends at 700px, the content area spans 60 to 700px, the card stands at 200 to 280px; the list
    // is 200px high.
    function openIn(): { body: HTMLElement; fit: HTMLElement; viewport: EventTarget & { height: number } } {
      const viewport = Object.assign(new EventTarget(), { height: window.innerHeight, offsetTop: 0, scale: 1 });
      Object.defineProperty(window, 'visualViewport', { configurable: true, value: viewport });
      Object.defineProperty(HTMLElement.prototype, 'scrollHeight', {
        configurable: true,
        get() {
          return (this as HTMLElement).getAttribute('role') === 'listbox' ? 200 : 0;
        },
      });
      render(
        <div className="wtk-fit" data-testid="fit">
          <div className="wtk-body" data-testid="body">
            <AmountCard label="You get about" testId="card">
              <TradeUnit
                options={[BTC, ETH]}
                value="Bitcoin/BTC"
                onChange={jest.fn()}
                menuLabel="Choose an asset"
                changeLabel={(option) => `${option.name}, change`}
              />
            </AmountCard>
          </div>
        </div>,
      );
      box(screen.getByTestId('fit'), { top: 0, bottom: 700 });
      box(screen.getByTestId('body'), { top: 60, bottom: 700 });
      box(screen.getByTestId('card'), { top: 200, bottom: 280 });
      fireEvent.click(screen.getByRole('button', { name: 'Bitcoin, change' }));
      const menu = screen.getByRole('listbox', { name: 'Choose an asset' });
      // Room enough below (to the screen's end at 700px): below, without a limit.
      expect(menu).not.toHaveAttribute('data-up');
      expect(menu.style.maxHeight).toBe('');
      return { body: screen.getByTestId('body'), fit: screen.getByTestId('fit'), viewport };
    }

    // A fit of the screen moves the card (another density step, an offer that came): the menu measures again after it.
    // The card now stands at 560 to 640px: below 700 - 640 - 14 = 46px, above 560 - 60 - 14 = 486px.
    it('measures again after a fit of its screen', () => {
      const { fit } = openIn();
      box(screen.getByTestId('card'), { top: 560, bottom: 640 });
      act(() => fit.dispatchEvent(new Event(FITTED_EVENT)));
      const menu = screen.getByRole('listbox', { name: 'Choose an asset' });
      expect(menu).toHaveAttribute('data-up', 'true');
      expect(menu.style.maxHeight).toBe('486px');
    });

    // A resize measures at once, before the screen fits in the next frame; the fit after it measures again, so the
    // menu ends with the measurement after the fit.
    it('ends with the measurement after the fit that follows a resize', () => {
      const { fit } = openIn();
      act(() => window.dispatchEvent(new Event('resize')));
      const menu = screen.getByRole('listbox', { name: 'Choose an asset' });
      expect(menu).not.toHaveAttribute('data-up');
      box(screen.getByTestId('card'), { top: 560, bottom: 640 });
      act(() => fit.dispatchEvent(new Event(FITTED_EVENT)));
      expect(menu).toHaveAttribute('data-up', 'true');
      expect(menu.style.maxHeight).toBe('486px');
    });

    // The bottom is the box that clips the menu: the content area while the screen scrolls (data-scroll), else the
    // screen. With the content area ending at 450px: below 450 - 280 - 14 = 156px, above 126px, so below with 156px.
    it('measures down to the content area while the screen scrolls, and to the screen otherwise', () => {
      const { fit, body } = openIn();
      box(body, { top: 60, bottom: 450 });
      fit.dataset.scroll = 'true';
      act(() => fit.dispatchEvent(new Event(FITTED_EVENT)));
      const menu = screen.getByRole('listbox', { name: 'Choose an asset' });
      expect(menu).not.toHaveAttribute('data-up');
      expect(menu.style.maxHeight).toBe('156px');
      delete fit.dataset.scroll;
      act(() => fit.dispatchEvent(new Event(FITTED_EVENT)));
      expect(menu.style.maxHeight).toBe('');
    });

    afterEach(() => {
      delete (HTMLElement.prototype as unknown as { scrollHeight?: number }).scrollHeight;
      delete (window as unknown as { visualViewport?: unknown }).visualViewport;
    });

    it.each([
      ['a resize of the window', () => window.dispatchEvent(new Event('resize'))],
      ['a resize of the visual viewport', (_: HTMLElement, v: EventTarget) => v.dispatchEvent(new Event('resize'))],
      ['a scroll of the visual viewport', (_: HTMLElement, v: EventTarget) => v.dispatchEvent(new Event('scroll'))],
      ['a scroll of the content area', (body: HTMLElement) => body.dispatchEvent(new Event('scroll'))],
    ] as [string, (body: HTMLElement, viewport: EventTarget) => void][])(
      'stays open and is measured again on %s',
      (_, fire) => {
        const { body, viewport } = openIn();
        // The keyboard leaves 320px in sight: below 320 - 280 - 14 = 26px, above 200 - 60 - 14 = 126px.
        viewport.height = 320;
        act(() => fire(body, viewport));
        const menu = screen.getByRole('listbox', { name: 'Choose an asset' });
        expect(menu).toHaveAttribute('data-up', 'true');
        expect(menu.style.maxHeight).toBe('126px');
      },
    );

    it('keeps the focus where it stands when it measures again', () => {
      const { viewport } = openIn();
      expect(screen.getByRole('option', { name: /BTC/ })).toHaveFocus();
      const other = screen.getByRole('option', { name: /ETH/ });
      act(() => other.focus());
      viewport.height = 320;
      act(() => viewport.dispatchEvent(new Event('resize')));
      expect(screen.getByRole('listbox')).toHaveAttribute('data-up', 'true');
      expect(other).toHaveFocus();
    });

    it.each([
      ['a choice', () => fireEvent.click(screen.getByRole('option', { name: /ETH/ }))],
      ['Escape', () => fireEvent.keyDown(document, { key: 'Escape' })],
    ])('listens no more once it is closed by %s', (_, close) => {
      const removed: string[] = [];
      const { body, fit, viewport } = openIn();
      const track = (target: EventTarget, name: string) => {
        const remove = target.removeEventListener.bind(target);
        jest.spyOn(target, 'removeEventListener').mockImplementation((type, listener, options) => {
          removed.push(`${name}:${type}`);
          remove(type, listener, options);
        });
      };
      track(window, 'window');
      track(viewport, 'viewport');
      track(body, 'body');
      track(fit, 'fit');
      act(() => close());
      expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
      expect(removed).toEqual(
        expect.arrayContaining([
          'window:resize',
          'viewport:resize',
          'viewport:scroll',
          'body:scroll',
          `fit:${FITTED_EVENT}`,
        ]),
      );
      // Another change after the close opens nothing.
      viewport.height = 320;
      act(() => {
        window.dispatchEvent(new Event('resize'));
        viewport.dispatchEvent(new Event('resize'));
        viewport.dispatchEvent(new Event('scroll'));
        body.dispatchEvent(new Event('scroll'));
        fit.dispatchEvent(new Event(FITTED_EVENT));
      });
      expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Bitcoin, change' })).toHaveAttribute('aria-expanded', 'false');
      jest.restoreAllMocks();
    });
  });

  // Where the menu opens (menuPlacement): the room below and above the card, the gap of 6px and a distance of 8px from
  // the edge taken off each side.
  describe('menuPlacement', () => {
    it('opens below where the menu fits there whole, without a limit', () => {
      expect(menuPlacement({ top: 100, bottom: 150 }, 200, { top: 0, bottom: 800 })).toEqual({ up: false });
    });

    it('opens above, limited to its room, where below is too little and above is more', () => {
      // Below 800 - 650 - 14 = 136, above 600 - 14 = 586.
      expect(menuPlacement({ top: 600, bottom: 650 }, 200, { top: 0, bottom: 800 })).toEqual({
        up: true,
        maxHeight: 586,
      });
    });

    it('takes the larger side, limited to its room, where both are too little', () => {
      // Below 320 - 200 - 14 = 106, above 150 - 14 = 136: above.
      expect(menuPlacement({ top: 150, bottom: 200 }, 400, { top: 0, bottom: 320 })).toEqual({
        up: true,
        maxHeight: 136,
      });
      // Below 320 - 110 - 14 = 196, above 60 - 14 = 46: below.
      expect(menuPlacement({ top: 60, bottom: 110 }, 400, { top: 0, bottom: 320 })).toEqual({
        up: false,
        maxHeight: 196,
      });
      // No room on either side: no negative limit.
      expect(menuPlacement({ top: 10, bottom: 330 }, 400, { top: 0, bottom: 320 })).toEqual({
        up: true,
        maxHeight: 0,
      });
    });
  });

  // The on-screen keyboard leaves 300px of the window in sight from 40px on; the content area of the screen starts at
  // 60px. The card of the unit stands at 200 to 280px, its menu needs 200px: below are 340 - 280 - 14 = 46px, above
  // 200 - 60 - 14 = 126px. The menu opens above, limited to 126px, inside which it scrolls.
  it('opens the menu on the side with more visible room and limits it there', () => {
    const viewport = {
      height: 300,
      offsetTop: 40,
      scale: 1,
      addEventListener: jest.fn(),
      removeEventListener: jest.fn(),
    };
    Object.defineProperty(window, 'visualViewport', { configurable: true, value: viewport });
    Object.defineProperty(HTMLElement.prototype, 'scrollHeight', {
      configurable: true,
      get() {
        return (this as HTMLElement).getAttribute('role') === 'listbox' ? 200 : 0;
      },
    });
    try {
      render(
        <div className="wtk-body" data-testid="body">
          <AmountCard label="You get about" testId="card">
            <TradeUnit
              options={[BTC, ETH]}
              value="Bitcoin/BTC"
              onChange={jest.fn()}
              menuLabel="Choose an asset"
              changeLabel={(option) => `${option.name}, change`}
            />
          </AmountCard>
        </div>,
      );
      box(screen.getByTestId('body'), { top: 60, bottom: 700 });
      box(screen.getByTestId('card'), { top: 200, bottom: 280 });
      fireEvent.click(screen.getByRole('button', { name: 'Bitcoin, change' }));
      const menu = screen.getByRole('listbox', { name: 'Choose an asset' });
      expect(menu).toHaveAttribute('data-up', 'true');
      expect(menu.style.maxHeight).toBe('126px');
    } finally {
      delete (HTMLElement.prototype as unknown as { scrollHeight?: number }).scrollHeight;
      delete (window as unknown as { visualViewport?: unknown }).visualViewport;
    }
  });

  it('measures the top of the visible area only while the keyboard shrinks it', () => {
    expect(visibleTop()).toBe(0);
    const viewport = { height: 300, offsetTop: 40, scale: 1 };
    Object.defineProperty(window, 'visualViewport', { configurable: true, value: viewport });
    try {
      expect(visibleTop()).toBe(40);
      viewport.scale = 2;
      expect(visibleTop()).toBe(0);
      viewport.scale = 1;
      viewport.height = window.innerHeight;
      expect(visibleTop()).toBe(0);
    } finally {
      delete (window as unknown as { visualViewport?: unknown }).visualViewport;
    }
  });

  it('offers a segment choice with the chosen option pressed', () => {
    const onChange = jest.fn();
    render(
      <Segment
        label="Pay with"
        options={[
          { value: 'CHF', label: 'CHF', symbol: 'CHF', name: 'Swiss franc' },
          { value: 'EUR', label: 'EUR' },
        ]}
        value="CHF"
        onChange={onChange}
        testId="seg"
      />,
    );
    expect(screen.getByRole('group', { name: 'Pay with' })).toBe(screen.getByTestId('seg'));
    expect(screen.getByRole('button', { name: 'Swiss franc' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByRole('button', { name: 'EUR' }));
    expect(onChange).toHaveBeenCalledWith('EUR');
    expect(screen.getByRole('button', { name: 'EUR' })).toBeEnabled();
  });

  it('holds a segment choice: every option shows, none can be pressed', () => {
    const onChange = jest.fn();
    render(
      <Segment
        label="Pay with"
        options={[
          { value: 'CHF', label: 'CHF' },
          { value: 'EUR', label: 'EUR' },
        ]}
        value="CHF"
        onChange={onChange}
        disabled
      />,
    );
    expect(screen.getByRole('button', { name: 'CHF' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'EUR' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'EUR' }));
    expect(onChange).not.toHaveBeenCalled();
  });

  it('labels an amount card and draws the arrow between the cards', () => {
    render(
      <>
        <AmountCard label="You spend" labelId="spend" testId="card">
          <p>100</p>
        </AmountCard>
        <CardArrow />
      </>,
    );
    expect(screen.getByRole('region', { name: 'You spend' })).toBe(screen.getByTestId('card'));
    expect(document.querySelector('.wtk-arrow')).toHaveAttribute('aria-hidden', 'true');
  });

  it('shows an information notice with a title and an action, and a fault as an alert', () => {
    const onClick = jest.fn();
    const { rerender } = render(
      <TradeNotice title="Verify identity" action={{ label: 'Continue', onClick }} testId="notice">
        <span>text</span>
      </TradeNotice>,
    );
    expect(screen.getByTestId('notice')).toHaveClass('wtk-notice-info');
    expect(screen.getByText('Verify identity')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(onClick).toHaveBeenCalled();

    rerender(<TradeNotice tone="danger">fault</TradeNotice>);
    expect(screen.getByRole('alert')).toHaveClass('wtk-notice-danger');
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });
});

describe('RateDisclosure', () => {
  const texts = { key: 'Exchange rate', details: 'Details' };
  const pending = { title: 'Loading offer', details: 'Fees come with the offer.' };

  it('shows the pending offer and opens its details in place', () => {
    render(<RateDisclosure texts={texts} pending={pending} testId="rate" />);
    const toggle = screen.getByRole('button', { name: /Exchange rate/ });
    expect(screen.getByTestId('wallet-trade-rate')).toHaveTextContent('Loading offer');
    // Under the rate only the rate and Details: no line of the fees.
    expect(toggle).toHaveTextContent(/^Exchange rateLoading offerDetails$/);
    expect(document.querySelector('.wtk-rate-fee')).toBeNull();
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByTestId('wallet-trade-fees')).toHaveTextContent('Fees come with the offer.');
    fireEvent.click(toggle);
    expect(screen.queryByTestId('wallet-trade-fees')).not.toBeInTheDocument();
  });

  it('unfolds its details in the glass design like every other row of the wallet', () => {
    render(
      <GlassDesignContext.Provider value={{ current: new Set<string>() }}>
        <RateDisclosure texts={texts} pending={pending} />
      </GlassDesignContext.Provider>,
    );
    const toggle = screen.getByRole('button', { name: /Exchange rate/ });
    const panel = document.getElementById(toggle.getAttribute('aria-controls') as string);
    expect(panel).toHaveClass('passkey-reveal');
    expect(panel).not.toBeVisible();
    expect(screen.queryByTestId('wallet-trade-fees')).not.toBeInTheDocument();
    fireEvent.click(toggle);
    expect(screen.getByTestId('wallet-trade-fees')).toBeVisible();
    fireEvent.click(toggle);
    expect(screen.getByTestId('wallet-trade-fees')).not.toBeVisible();
  });

  it('shows a placeholder for the rate while it loads and says so to a screen reader', () => {
    const { rerender } = render(<RateDisclosure texts={texts} pending={pending} loading />);
    const rate = screen.getByTestId('wallet-trade-rate');
    expect(rate.querySelector('.wtk-placeholder')).toHaveAttribute('aria-hidden', 'true');
    expect(within(rate).getByText('Loading offer')).toHaveClass('sr-only');
    // A rate that is known shows, whatever still loads.
    const known = { rate: '1 BTC = 2 CHF', rows: [], disclaimer: '', disclaimerShort: '' };
    rerender(<RateDisclosure texts={texts} pending={pending} loading quote={known} />);
    expect(rate).toHaveTextContent('1 BTC = 2 CHF');
    expect(rate.querySelector('.wtk-placeholder')).not.toBeInTheDocument();
  });

  it('shows the rate, and the fee lines with their total, hint and both disclaimers only in the details', () => {
    const quote = {
      rate: '1 BTC = 86 420.50 CHF',
      rows: [
        { label: 'DFX fee', value: '0.99 CHF (0.99%)' },
        { label: 'Total fee', value: '1.44 CHF', total: true },
      ],
      hint: 'Use Lightning',
      disclaimer: 'Not guaranteed, long',
      disclaimerShort: 'Not guaranteed',
    };
    const { rerender } = render(<RateDisclosure texts={texts} pending={pending} quote={quote} />);
    expect(screen.getByTestId('wallet-trade-rate')).toHaveTextContent('1 BTC = 86 420.50 CHF');
    // Closed, no fee shows: the total stands only in the open details.
    expect(screen.queryByText(/1\.44 CHF/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Exchange rate/ }));
    expect(screen.getByRole('button', { name: /Exchange rate/ })).toHaveTextContent(
      /^Exchange rate1 BTC = 86 420\.50 CHFDetails$/,
    );
    expect(screen.getByText('DFX fee').tagName).toBe('DT');
    expect(screen.getByText('0.99 CHF (0.99%)')).not.toHaveClass('wtk-fees-total');
    expect(screen.getByText('1.44 CHF')).toHaveClass('wtk-fees-total');
    expect(screen.getByText('Use Lightning')).toHaveClass('wtk-optional');
    expect(screen.getByText('Not guaranteed, long')).toHaveClass('wtk-long');
    expect(screen.getByText('Not guaranteed')).toHaveClass('wtk-short');

    rerender(<RateDisclosure texts={texts} pending={pending} quote={{ ...quote, hint: undefined }} />);
    expect(screen.queryByText('Use Lightning')).not.toBeInTheDocument();
  });
});
