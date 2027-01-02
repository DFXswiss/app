import type { JSX, ReactNode } from 'react';
import { Modal } from '../modal';

interface SheetProps {
  isOpen: boolean;
  onClose: () => void;
  title: string;
  // Money or data is on its way: the sheet cannot be closed.
  busy?: boolean;
  children: ReactNode;
}

// One short task or a confirmation over the page: the `sheet` of src/components/modal.tsx, which also keeps the focus.
export function Sheet({ isOpen, onClose, title, busy = false, children }: SheetProps): JSX.Element {
  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      closable={!busy}
      variant="sheet"
      label={title}
      title={<h2 className="ds-sheet-title">{title}</h2>}
    >
      <div className="ds-sheet-content">{children}</div>
    </Modal>
  );
}
