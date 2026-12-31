import { useState, type JSX, type ReactNode } from 'react';

// What a row of the glass wallet unfolds below itself. Every such row uses it, so all of them open and close with one
// duration and one curve (wallet-glass.css, .passkey-reveal), and at once with reduced motion. Closed, the content is
// `hidden`: out of sight, of the tab order and of screen readers. `late`: the content enters the page with the first
// opening; it stays there afterwards, because a panel that emptied at once could not fold away.
export function GlassReveal({
  id,
  open,
  late = false,
  className,
  children,
}: {
  id: string;
  open: boolean;
  late?: boolean;
  className?: string;
  children: ReactNode;
}): JSX.Element {
  const [filled, setFilled] = useState(open || !late);
  if (open && !filled) setFilled(true);
  return (
    <div id={id} hidden={!open} className="passkey-reveal">
      <div className={className}>{filled && children}</div>
    </div>
  );
}
