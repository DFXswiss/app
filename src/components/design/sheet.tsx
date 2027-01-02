import { useRef, type JSX, type ReactNode } from 'react';
import { Modal } from '../modal';
import { useKeptFocus } from './focus';

interface SheetProps {
  isOpen: boolean;
  onClose: () => void;
  title: string;
  // Money or data is on its way: the sheet cannot be closed.
  busy?: boolean;
  children: ReactNode;
}

// In the page only while the sheet is open.
function Content({ children }: { children: ReactNode }): JSX.Element {
  const content = useRef<HTMLDivElement>(null);
  useKeptFocus(content);
  return (
    <div ref={content} tabIndex={-1} className="ds-sheet-content">
      {children}
    </div>
  );
}

// One short task or a confirmation over the page. It is the `dialog` of src/components/modal.tsx, which brings the layer,
// the close button, Escape and the press beside it. The two class names, one of the layer and one of the surface, let
// design.css give it the look of DESIGN.md, and its content keeps the focus.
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
      <Content>{children}</Content>
    </Modal>
  );
}
