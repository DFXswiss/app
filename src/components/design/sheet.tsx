import { useEffect, useRef, type JSX, type ReactNode } from 'react';
import { Modal } from '../modal';

interface SheetProps {
  isOpen: boolean;
  onClose: () => void;
  title: string;
  // Money or data is on its way: the sheet cannot be closed.
  busy?: boolean;
  children: ReactNode;
}

// One short task or a confirmation over the page: the dialog of src/components/modal.tsx in this look.
export function Sheet({ isOpen, onClose, title, busy = false, children }: SheetProps): JSX.Element {
  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      closable={!busy}
      variant="dialog"
      label={title}
      title={<h2 className="ds-sheet-title">{title}</h2>}
      className="ds-sheet"
      maxWidthClass="ds-sheet-surface"
    >
      <SheetContent>{children}</SheetContent>
    </Modal>
  );
}

const STOPS = ':is(a[href], button, input, select, textarea, [tabindex="0"]):not([disabled], [tabindex="-1"])';

// Keeps the focus: on the close button when the sheet opens, unless a field of it has the cursor already, inside while
// it is open, and back where it was when it closes.
function SheetContent({ children }: { children: ReactNode }): JSX.Element {
  const content = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const before = document.activeElement as HTMLElement;
    const dialog = (content.current as HTMLElement).closest('[role="dialog"]') as HTMLElement;
    const stops = () => Array.from(dialog.querySelectorAll<HTMLElement>(STOPS));
    if (!dialog.contains(before)) stops()[0]?.focus();

    function keydown(event: KeyboardEvent) {
      if (event.key !== 'Tab') return;
      const all = stops();
      const [from, to] = event.shiftKey ? [all[0], all[all.length - 1]] : [all[all.length - 1], all[0]];
      if (dialog.contains(document.activeElement) && document.activeElement !== from) return;
      event.preventDefault();
      to?.focus();
    }
    document.addEventListener('keydown', keydown);
    return () => {
      document.removeEventListener('keydown', keydown);
      if (before.isConnected) before.focus();
    };
  }, []);

  return (
    <div ref={content} className="ds-sheet-content">
      {children}
    </div>
  );
}
