import { act, fireEvent, render, screen } from '@testing-library/react';
import { MutableRefObject } from 'react';
import { Modal } from '../components/modal';
import { LayoutContextProvider } from '../contexts/layout.context';

interface HarnessProps {
  isOpen: boolean;
  onClose?: () => void;
  variant?: 'fullscreen' | 'dialog';
  attachRoot?: boolean;
  attachModalRoot?: boolean;
  className?: string;
  maxWidthClass?: string;
  providedModalRootRef?: MutableRefObject<HTMLDivElement | null>;
}

function Harness({
  attachRoot = true,
  attachModalRoot = true,
  providedModalRootRef,
  ...modalProps
}: HarnessProps): JSX.Element {
  const rootRef: MutableRefObject<HTMLDivElement | null> = { current: null };
  const modalRootRef: MutableRefObject<HTMLDivElement | null> = providedModalRootRef ?? { current: null };
  const scrollRef: MutableRefObject<HTMLDivElement | null> = { current: null };

  return (
    <>
      {attachRoot ? <div data-testid="portal-root" ref={rootRef} /> : null}
      {attachModalRoot ? <div data-testid="modal-root" ref={modalRootRef} /> : null}
      <LayoutContextProvider modalRootRef={modalRootRef} scrollRef={scrollRef} rootRef={rootRef}>
        <Modal {...modalProps}>
          <button type="button">Inside</button>
        </Modal>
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
    render(
      <Harness
        isOpen
        onClose={onClose}
        variant="dialog"
        className="custom-backdrop"
        maxWidthClass="max-w-sm"
      />,
    );

    const inside = screen.getByRole('button', { name: 'Inside' });
    const backdrop = inside.closest('.dfx-wallet-modal-backdrop');
    expect(backdrop).toHaveClass('custom-backdrop');
    expect(inside.closest('.dfx-wallet-modal-surface')).toHaveClass('max-w-sm');
    expect(ResizeObserver).not.toHaveBeenCalled();

    fireEvent.click(inside);
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(backdrop as HTMLElement);
    expect(onClose).toHaveBeenCalledTimes(1);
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
