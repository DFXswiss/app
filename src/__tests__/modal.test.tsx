import { act, fireEvent, render, screen } from '@testing-library/react';
import { MutableRefObject, ReactNode } from 'react';
import { Modal } from '../components/modal';
import { LayoutContextProvider } from '../contexts/layout.context';

// undefined: a render without the settings provider; otherwise the app's translate.
let mockSettings: { translate: (ns: string, key: string) => string } | undefined;
jest.mock('../contexts/settings.context', () => ({ useSettingsContext: () => mockSettings }));

interface HarnessProps {
  isOpen: boolean;
  onClose?: () => void;
  closable?: boolean;
  variant?: 'fullscreen' | 'dialog' | 'sheet';
  attachRoot?: boolean;
  attachModalRoot?: boolean;
  className?: string;
  maxWidthClass?: string;
  label?: string;
  title?: ReactNode;
  providedModalRootRef?: MutableRefObject<HTMLDivElement | null>;
}

function Harness({
  attachRoot = true,
  attachModalRoot = true,
  providedModalRootRef,
  onClose = () => undefined,
  label = 'Test dialog',
  unnamed = false,
  ...modalProps
}: HarnessProps & { unnamed?: boolean }): JSX.Element {
  const rootRef: MutableRefObject<HTMLDivElement | null> = { current: null };
  const modalRootRef: MutableRefObject<HTMLDivElement | null> = providedModalRootRef ?? { current: null };
  const scrollRef: MutableRefObject<HTMLDivElement | null> = { current: null };

  return (
    <>
      {attachRoot ? <div data-testid="portal-root" ref={rootRef} /> : null}
      {attachModalRoot ? <div data-testid="modal-root" ref={modalRootRef} /> : null}
      <LayoutContextProvider modalRootRef={modalRootRef} scrollRef={scrollRef} rootRef={rootRef}>
        {unnamed ? (
          // A full-screen overlay without a label, as the app's PDF and invitation forms open it.
          <Modal onClose={onClose} isOpen={modalProps.isOpen}>
            <button type="button">Inside</button>
          </Modal>
        ) : (
          <Modal onClose={onClose} label={label} {...modalProps}>
            <button type="button">Inside</button>
          </Modal>
        )}
      </LayoutContextProvider>
    </>
  );
}

describe('Modal', () => {
  const originalResizeObserver = globalThis.ResizeObserver;
  let resizeCallback: (() => void) | undefined;
  const observe = jest.fn();
  const disconnect = jest.fn();
  let top = 42;
  let rectSpy: jest.SpyInstance;

  beforeEach(() => {
    mockSettings = undefined;
    resizeCallback = undefined;
    observe.mockReset();
    disconnect.mockReset();
    top = 42;
    Object.defineProperty(globalThis, 'ResizeObserver', {
      configurable: true,
      value: jest.fn().mockImplementation((callback: () => void) => {
        resizeCallback = callback;
        return { observe, disconnect };
      }),
    });
    rectSpy = jest.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(
      () =>
        ({
          top,
          bottom: top + 100,
          left: 0,
          right: 100,
          width: 100,
          height: 100,
          x: 0,
          y: top,
          toJSON: () => ({}),
        }) as DOMRect,
    );
  });

  afterEach(() => {
    rectSpy.mockRestore();
    jest.restoreAllMocks();
  });

  afterAll(() => {
    Object.defineProperty(globalThis, 'ResizeObserver', { configurable: true, value: originalResizeObserver });
  });

  it('renders nothing and installs no keyboard handler while closed', () => {
    const onClose = jest.fn();
    render(<Harness isOpen={false} onClose={onClose} />);

    expect(screen.queryByRole('button', { name: 'Inside' })).not.toBeInTheDocument();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).not.toHaveBeenCalled();
    expect(ResizeObserver).not.toHaveBeenCalled();
  });

  it('uses fullscreen defaults, tracks its embedded top and cleans up listeners', () => {
    const onClose = jest.fn();
    const modalRootRef: MutableRefObject<HTMLDivElement | null> = { current: null };
    const view = render(<Harness isOpen onClose={onClose} providedModalRootRef={modalRootRef} />);

    const backdrop = screen.getByRole('button', { name: 'Inside' }).closest('.dfx-wallet-modal-backdrop');
    const surface = screen.getByRole('button', { name: 'Inside' }).closest('.dfx-wallet-modal-surface');
    expect(screen.getByTestId('portal-root')).toContainElement(backdrop as HTMLElement);
    expect(backdrop).toHaveStyle({ top: '42px' });
    expect(surface).toHaveClass('max-w-screen-md');
    expect(observe).toHaveBeenCalledWith(document.documentElement);

    top = 64;
    act(() => resizeCallback?.());
    expect(backdrop).toHaveStyle({ top: '64px' });
    modalRootRef.current = null;
    top = 80;
    act(() => resizeCallback?.());
    expect(backdrop).toHaveStyle({ top: '64px' });
    fireEvent.keyDown(document, { key: 'Enter' });
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);

    view.unmount();
    expect(disconnect).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('renders a custom dialog, ignores surface clicks and closes from its backdrop', () => {
    const onClose = jest.fn();
    render(<Harness isOpen onClose={onClose} variant="dialog" className="custom-backdrop" maxWidthClass="max-w-sm" />);

    const inside = screen.getByRole('button', { name: 'Inside' });
    const backdrop = inside.closest('.dfx-wallet-modal-backdrop');
    expect(backdrop).toHaveClass('custom-backdrop');
    expect(inside.closest('.dfx-wallet-modal-surface')).toHaveClass('max-w-sm');
    expect(ResizeObserver).not.toHaveBeenCalled();

    fireEvent.mouseDown(inside);
    fireEvent.click(inside);
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.mouseDown(backdrop as HTMLElement);
    fireEvent.click(backdrop as HTMLElement);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('keeps the dialog open when a press that began on the surface ends beside it', () => {
    const onClose = jest.fn();
    render(<Harness isOpen onClose={onClose} variant="dialog" />);
    const centring = screen.getByTestId('modal-surface').parentElement as HTMLElement;

    // A text selection from a field to beside the card: the browser sends the click to the common ancestor.
    fireEvent.mouseDown(screen.getByRole('button', { name: 'Inside' }));
    fireEvent.click(centring);
    fireEvent.click(screen.getByTestId('modal-backdrop'));
    expect(onClose).not.toHaveBeenCalled();

    // A press beside the card counts once: the next click without a new press does not close.
    fireEvent.mouseDown(centring);
    fireEvent.click(centring);
    fireEvent.click(centring);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  // The overlay contract (CONTRIBUTING.md, "Overlays"): every Modal has an opaque surface and a close control.
  it.each(['dialog', 'fullscreen'] as const)('gives the %s an opaque surface and a close control', (variant) => {
    const onClose = jest.fn();
    render(<Harness isOpen onClose={onClose} variant={variant} label="Accounts" title={<h2>Accounts</h2>} />);

    const surface = screen.getByRole('dialog', { name: 'Accounts' });
    expect(surface).toHaveAttribute('aria-modal', 'true');
    expect(surface).toHaveAttribute('data-testid', 'modal-surface');
    // dialog: the surface itself is white; fullscreen: the layer that fills the page is.
    const opaque = variant === 'dialog' ? surface : screen.getByTestId('modal-backdrop');
    expect(opaque).toHaveClass('bg-white');
    expect(screen.getByRole('heading', { name: 'Accounts' })).toBeInTheDocument();

    const close = screen.getByRole('button', { name: 'Close' });
    expect(surface).toContainElement(close);
    // the way back at the top left (CONTRIBUTING.md, "Navigation: the way back"): first in the header row, before the title
    const header = close.parentElement as HTMLElement;
    expect(header).toHaveClass('dfx-modal-header');
    expect(header.firstElementChild).toBe(close);
    expect(close.compareDocumentPosition(screen.getByRole('heading', { name: 'Accounts' }))).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
    fireEvent.click(close);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it.each(['dialog', 'fullscreen'] as const)('names the %s by its label', (variant) => {
    render(<Harness isOpen variant={variant} />);
    expect(screen.getByRole('dialog', { name: 'Test dialog' })).toBeInTheDocument();
  });

  it('announces a full-screen overlay without a label as part of the page, still with its close control', () => {
    const onClose = jest.fn();
    render(<Harness isOpen unnamed onClose={onClose} />);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByTestId('modal-surface')).not.toHaveAttribute('aria-modal');
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('names the close control in the language of the app', () => {
    mockSettings = { translate: (ns, key) => `${ns}:${key}` };
    render(<Harness isOpen variant="dialog" />);
    expect(screen.getByRole('button', { name: 'general/actions:Close' })).toBeInTheDocument();
  });

  it('closes a dialog from the centring layer beside its surface', () => {
    const onClose = jest.fn();
    render(<Harness isOpen onClose={onClose} variant="dialog" />);

    const centring = screen.getByTestId('modal-surface').parentElement as HTMLElement;
    fireEvent.mouseDown(screen.getByTestId('modal-surface'));
    fireEvent.click(screen.getByTestId('modal-surface'));
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.mouseDown(centring);
    fireEvent.click(centring);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('keeps the close control visible but inert while it may not close', () => {
    const onClose = jest.fn();
    render(<Harness isOpen onClose={onClose} variant="dialog" closable={false} />);

    const close = screen.getByRole('button', { name: 'Close' });
    expect(close).toBeDisabled();
    fireEvent.click(close);
    fireEvent.keyDown(document, { key: 'Escape' });
    fireEvent.mouseDown(screen.getByTestId('modal-backdrop'));
    fireEvent.click(screen.getByTestId('modal-backdrop'));
    fireEvent.mouseDown(screen.getByTestId('modal-surface').parentElement as HTMLElement);
    fireEvent.click(screen.getByTestId('modal-surface').parentElement as HTMLElement);
    expect(onClose).not.toHaveBeenCalled();
  });

  it('lets only the most recently opened Modal answer Escape, and the one below answers again once it is alone', () => {
    const outerClose = jest.fn();
    const innerClose = jest.fn();
    const rootRef: MutableRefObject<HTMLDivElement | null> = { current: null };
    const empty: MutableRefObject<HTMLDivElement | null> = { current: null };
    function Nested({ innerOpen }: { innerOpen: boolean }): JSX.Element {
      return (
        <>
          <div ref={rootRef} />
          <LayoutContextProvider modalRootRef={empty} scrollRef={empty} rootRef={rootRef}>
            <Modal isOpen onClose={outerClose} variant="dialog" label="Outer">
              <Modal isOpen={innerOpen} onClose={innerClose} variant="dialog" label="Inner">
                <p>inner</p>
              </Modal>
            </Modal>
          </LayoutContextProvider>
        </>
      );
    }
    const view = render(<Nested innerOpen={false} />);
    view.rerender(<Nested innerOpen />);
    expect(screen.getByRole('dialog', { name: 'Inner' })).toBeInTheDocument();

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(innerClose).toHaveBeenCalledTimes(1);
    expect(outerClose).not.toHaveBeenCalled();

    view.rerender(<Nested innerOpen={false} />);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(outerClose).toHaveBeenCalledTimes(1);
    expect(innerClose).toHaveBeenCalledTimes(1);
  });

  it('lets an inert topmost Modal swallow Escape instead of the one below', () => {
    const outerClose = jest.fn();
    const rootRef: MutableRefObject<HTMLDivElement | null> = { current: null };
    const empty: MutableRefObject<HTMLDivElement | null> = { current: null };
    function Tree({ second }: { second: boolean }): JSX.Element {
      return (
        <>
          <div ref={rootRef} />
          <LayoutContextProvider modalRootRef={empty} scrollRef={empty} rootRef={rootRef}>
            <Modal isOpen onClose={outerClose} variant="dialog" label="Outer" />
            <Modal isOpen={second} onClose={jest.fn()} closable={false} variant="dialog" label="Busy" />
          </LayoutContextProvider>
        </>
      );
    }
    const view = render(<Tree second={false} />);
    view.rerender(<Tree second />);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(outerClose).not.toHaveBeenCalled();
  });

  it('gives the sheet of DESIGN.md its own look, with the close control first, and closes it beside its surface', () => {
    const onClose = jest.fn();
    render(<Harness isOpen onClose={onClose} variant="sheet" label="Delete it?" title={<h2>Delete it?</h2>} />);
    const surface = screen.getByRole('dialog', { name: 'Delete it?' });
    const layer = screen.getByTestId('modal-backdrop');
    expect(surface).toHaveAttribute('aria-modal', 'true');
    expect(surface).toHaveAttribute('class', 'ds-sheet-surface');
    expect(layer).toHaveAttribute('class', 'ds-sheet');
    // No class of the other variants, which the shell look and the dark mode match.
    expect(layer.innerHTML).not.toMatch(/dfx-|dfxBlue|bg-white/);
    expect(surface.firstElementChild?.firstElementChild).toBe(screen.getByRole('button', { name: 'Close' }));
    fireEvent.mouseDown(layer);
    fireEvent.click(layer);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('moves the focus only for the sheet: into it, around in it, and back', () => {
    const opener = document.body.appendChild(document.createElement('button'));
    for (const variant of ['dialog', 'fullscreen'] as const) {
      opener.focus();
      const { unmount } = render(<Harness isOpen variant={variant} />);
      expect(opener).toHaveFocus();
      expect(fireEvent.keyDown(opener, { key: 'Tab' })).toBe(true);
      unmount();
    }

    const { unmount } = render(<Harness isOpen variant="sheet" />);
    const close = screen.getByRole('button', { name: 'Close' });
    expect(close).toHaveFocus();
    expect(fireEvent.keyDown(close, { key: 'Tab', shiftKey: true })).toBe(false);
    expect(screen.getByRole('button', { name: 'Inside' })).toHaveFocus();
    unmount();
    expect(opener).toHaveFocus();
    opener.remove();
  });

  it('keeps the focus in the sheet where its last elements take none', () => {
    const rootRef: MutableRefObject<HTMLDivElement | null> = { current: null };
    const radio = (name: string, label: string, more = {}) => (
      <input type="radio" name={name} aria-label={label} onChange={jest.fn()} {...more} />
    );
    function Form({ chosen }: { chosen: boolean }): JSX.Element {
      return (
        <>
          <div ref={rootRef} />
          <LayoutContextProvider modalRootRef={rootRef} scrollRef={rootRef} rootRef={rootRef}>
            <Modal isOpen onClose={jest.fn()} variant="sheet" label="Form">
              <input aria-label="Name" />
              {radio('', 'Alone')}
              {radio('period', 'Day')}
              {radio('period', 'Week', { checked: chosen })}
              {radio('period', 'Month')}
              <div hidden>
                <button>In a closed panel</button>
              </div>
              <button style={{ visibility: 'hidden' }}>Not visible</button>
              <button disabled>Off</button>
              <p tabIndex={-1}>After the last stop</p>
            </Modal>
          </LayoutContextProvider>
        </>
      );
    }
    const view = render(<Form chosen />);
    view.rerender(<Form chosen />);
    const close = screen.getByRole('button', { name: 'Close' });
    const tab = (shiftKey = false) =>
      fireEvent.keyDown(document.activeElement as HTMLElement, { key: 'Tab', shiftKey });
    expect(close).toHaveFocus();
    expect(tab()).toBe(true);
    expect(tab(true)).toBe(false);
    expect(screen.getByRole('radio', { name: 'Week' })).toHaveFocus();
    expect(tab(true)).toBe(true);
    expect(tab()).toBe(false);
    expect(close).toHaveFocus();
    // From behind the last stop the way on leads to the first one, and the way back stays with the browser.
    const after = screen.getByText('After the last stop');
    after.focus();
    expect(tab(true)).toBe(true);
    expect(tab()).toBe(false);
    expect(close).toHaveFocus();
    // A group without a choice is entered at its first one, and a radio without a name is a group of its own.
    view.rerender(<Form chosen={false} />);
    tab(true);
    expect(screen.getByRole('radio', { name: 'Day' })).toHaveFocus();
    screen.getByRole('radio', { name: 'Alone' }).focus();
    expect(tab()).toBe(true);
  });

  it('leaves the focus to an overlay that lies over the sheet', () => {
    const rootRef: MutableRefObject<HTMLDivElement | null> = { current: null };
    const empty: MutableRefObject<HTMLDivElement | null> = { current: null };
    function Tree({ second }: { second: boolean }): JSX.Element {
      return (
        <>
          <div ref={rootRef} />
          <LayoutContextProvider modalRootRef={empty} scrollRef={empty} rootRef={rootRef}>
            <Modal isOpen onClose={jest.fn()} variant="sheet" label="Sheet" />
            <Modal isOpen={second} onClose={jest.fn()} variant="dialog" label="Above" />
          </LayoutContextProvider>
        </>
      );
    }
    const view = render(<Tree second={false} />);
    view.rerender(<Tree second />);
    const above = screen.getAllByRole('button', { name: 'Close' })[1];
    above.focus();
    expect(fireEvent.keyDown(above, { key: 'Tab' })).toBe(true);
    expect(above).toHaveFocus();
  });

  it('keeps an open fullscreen modal at zero without an embedded modal root', () => {
    render(<Harness isOpen attachModalRoot={false} />);
    expect(screen.getByRole('button', { name: 'Inside' }).closest('.dfx-wallet-modal-backdrop')).toHaveStyle({
      top: '0px',
    });
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(ResizeObserver).not.toHaveBeenCalled();
  });

  it('warns and omits the portal when the layout root is absent', () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    render(<Harness isOpen attachRoot={false} />);
    expect(screen.queryByRole('button', { name: 'Inside' })).not.toBeInTheDocument();
    expect(warn).toHaveBeenCalledWith('Modal root element is not available.');
  });
});
