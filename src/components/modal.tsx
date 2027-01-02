import { MouseEvent, PropsWithChildren, ReactNode, RefObject, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { MdOutlineClose } from 'react-icons/md';
import { useLayoutContext } from 'src/contexts/layout.context';
import { useSettingsContext } from 'src/contexts/settings.context';

// The one overlay of this app (CONTRIBUTING.md, "Overlays"). Every overlay goes through it, and it owns what every
// overlay needs, so a caller cannot forget it: an opaque surface (nothing of the page behind shows through), a
// visible close control, Escape, and for a dialog a click on the backdrop. `onClose` is therefore required.
// src/__tests__/overlay-contract.test.ts refuses a hand-made overlay elsewhere in src/.
interface ModalBaseProps extends PropsWithChildren {
  isOpen: boolean;
  // The way back. Called by the close button, Escape and (dialog) a click on the backdrop.
  onClose: () => void;
  // false while an action runs that must not be left: the close button is disabled, Escape and the backdrop do
  // nothing. The control stays visible.
  closable?: boolean;
  className?: string;
  maxWidthClass?: string;
  // Shown in the header row, before the close control.
  title?: ReactNode;
}

// The open Modals, in the order they opened.
const openModals: object[] = [];

// A dialog is announced as one and needs its accessible name. A full-screen overlay lies below the app header, which
// names the page; with a label it is announced as a dialog of that name, without one as part of the page.
// `sheet` is the dialog of DESIGN.md, from the bottom on a phone: only the shared Sheet (src/components/design/sheet.tsx)
// opens it, and the styles come with it. It also keeps the focus, which the other two leave to the browser.
type ModalProps = ModalBaseProps &
  ({ variant: 'dialog' | 'sheet'; label: string } | { variant?: 'fullscreen'; label?: string });

// Every element the Tab key stops at.
const stopsOf = (surface: HTMLElement) =>
  Array.from(surface.querySelectorAll<HTMLElement>('a[href], button, input, select, textarea, [tabindex]')).filter(
    (element) => element.tabIndex >= 0 && !element.matches(':disabled'),
  );

// Puts the focus on the close button when the surface opens, unless a field of it takes the cursor itself, keeps it
// inside while the surface is the topmost one, and returns it where it was.
function KeepFocus({ surfaceRef, layer }: { surfaceRef: RefObject<HTMLDivElement | null>; layer: object }): null {
  // Read before the surface is in the page, where a field of it may take the focus at once.
  const [before] = useState(() => document.activeElement as HTMLElement);

  useEffect(() => {
    const surface = surfaceRef.current as HTMLElement;
    if (!surface.contains(document.activeElement)) stopsOf(surface)[0]?.focus();

    const keepInside = (event: KeyboardEvent) => {
      if (event.key !== 'Tab' || openModals[openModals.length - 1] !== layer) return;
      const stops = stopsOf(surface);
      const first = stops[0];
      const last = stops[stops.length - 1];
      const [from, to] = event.shiftKey ? [first, last] : [last, first];
      if (surface.contains(document.activeElement) && document.activeElement !== from) return;
      event.preventDefault();
      to?.focus();
    };
    document.addEventListener('keydown', keepInside);
    return () => {
      document.removeEventListener('keydown', keepInside);
      if (before.isConnected) before.focus();
    };
  }, [before, surfaceRef, layer]);

  return null;
}

export function Modal({
  isOpen,
  onClose,
  closable = true,
  children,
  variant = 'fullscreen',
  className = '',
  maxWidthClass = 'max-w-screen-md',
  label,
  title,
}: ModalProps): JSX.Element | null {
  const [mounted, setMounted] = useState(false);
  const [topOffset, setTopOffset] = useState(0);
  const { modalRootRef, rootRef } = useLayoutContext();
  // The settings context is absent in some isolated renders; the close control keeps an English name there.
  const settings = useSettingsContext() as ReturnType<typeof useSettingsContext> | undefined;
  const observerRef = useRef<ResizeObserver>();
  const centringRef = useRef<HTMLDivElement>(null);
  const pressBesideRef = useRef(false);
  const surfaceRef = useRef<HTMLDivElement>(null);
  const [layer] = useState(() => ({}));
  const isSheet = variant === 'sheet';

  useEffect(() => {
    setMounted(true);
    return () => setMounted(false);
  }, []);

  const closeRef = useRef({ onClose, closable });
  closeRef.current = { onClose, closable };

  // Only the most recently opened Modal answers Escape: a dialog opened from another one closes alone, and the one
  // below keeps its state.
  useEffect(() => {
    if (!isOpen) return;
    openModals.push(layer);

    const handleEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || openModals[openModals.length - 1] !== layer) return;
      if (closeRef.current.closable) closeRef.current.onClose();
    };

    document.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('keydown', handleEscape);
      openModals.splice(openModals.indexOf(layer), 1);
    };
  }, [isOpen, layer]);

  useEffect(() => {
    if (!isOpen || variant !== 'fullscreen' || !modalRootRef?.current) return;

    const updateOffset = () => {
      if (modalRootRef.current) {
        setTopOffset(modalRootRef.current.getBoundingClientRect().top);
      }
    };

    updateOffset();

    observerRef.current = new ResizeObserver(updateOffset);
    observerRef.current.observe(document.documentElement);

    return () => observerRef.current?.disconnect();
  }, [isOpen, variant, modalRootRef]);

  if (!mounted || !isOpen) return null;
  if (!rootRef?.current) {
    console.warn('Modal root element is not available.');
    return null;
  }

  // The header row: the close control at its start (top left, CONTRIBUTING.md, "Navigation: the way back"), then an
  // optional title, above the content so nothing covers it.
  const closeControl = (
    <div className={isSheet ? 'ds-sheet-header' : 'dfx-modal-header flex items-center gap-2'}>
      <button
        type="button"
        data-testid="modal-close"
        aria-label={settings?.translate('general/actions', 'Close') ?? 'Close'}
        className={
          isSheet
            ? 'ds-icon-button ds-icon-button-raised'
            : 'grid h-10 w-10 shrink-0 place-items-center rounded-md text-dfxBlue-800 hover:bg-dfxGray-300 disabled:opacity-40 focus-visible:outline focus-visible:outline-2 focus-visible:outline-dfxBlue-800'
        }
        disabled={!closable}
        onClick={onClose}
      >
        <MdOutlineClose className={isSheet ? 'ds-icon' : 'text-2xl'} aria-hidden="true" />
      </button>
      <div className={isSheet ? 'ds-sheet-heading' : 'min-w-0 flex-1 text-left'}>{title}</div>
    </div>
  );

  if (variant !== 'fullscreen') {
    // Beside the surface lies the backdrop or the centring layer that fills it. Only a click that also began there
    // closes: a text selection that starts in a field and ends beside the card sends its click to the common ancestor,
    // the centring layer, and must not discard the input.
    const isBeside = (e: MouseEvent<HTMLDivElement>) =>
      e.target === e.currentTarget || e.target === centringRef.current;
    const notePress = (e: MouseEvent<HTMLDivElement>) => {
      pressBesideRef.current = isBeside(e);
    };
    const closeOnBackdrop = (e: MouseEvent<HTMLDivElement>) => {
      const pressBeside = pressBesideRef.current;
      pressBesideRef.current = false;
      if (closable && pressBeside && isBeside(e)) onClose();
    };

    return createPortal(
      <div
        className={
          isSheet ? 'ds-sheet' : `dfx-wallet-modal-backdrop fixed inset-0 z-50 bg-black/40 overflow-y-auto ${className}`
        }
        data-testid="modal-backdrop"
        onMouseDown={notePress}
        onClick={closeOnBackdrop}
      >
        <div
          ref={centringRef}
          className={isSheet ? 'ds-sheet-place' : 'flex min-h-full items-center justify-center p-4'}
        >
          <div
            ref={surfaceRef}
            role="dialog"
            aria-modal="true"
            aria-label={label}
            data-testid="modal-surface"
            className={
              isSheet
                ? 'ds-sheet-surface'
                : `dfx-wallet-modal-surface dfx-modal-dialog-surface relative w-full ${maxWidthClass} flex flex-col rounded-lg bg-white text-dfxBlue-800 shadow-xl`
            }
          >
            {isSheet ? closeControl : <div className="py-2 pl-2 pr-4">{closeControl}</div>}
            {children}
            {isSheet && <KeepFocus surfaceRef={surfaceRef} layer={layer} />}
          </div>
        </div>
      </div>,
      rootRef.current,
    );
  }

  return createPortal(
    <div
      className={`dfx-wallet-modal-backdrop fixed left-0 right-0 bottom-0 z-50 bg-white overflow-y-auto ${className}`}
      data-testid="modal-backdrop"
      style={{ top: topOffset }}
    >
      <div className="flex flex-grow justify-center h-full">
        <div
          role={label ? 'dialog' : undefined}
          aria-modal={label ? 'true' : undefined}
          aria-label={label}
          data-testid="modal-surface"
          className={`dfx-wallet-modal-surface w-full ${maxWidthClass} flex flex-grow flex-col p-4`}
        >
          {closeControl}
          {children}
        </div>
      </div>
    </div>,
    rootRef.current,
  );
}
