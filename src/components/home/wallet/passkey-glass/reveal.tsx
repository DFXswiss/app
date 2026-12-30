import type { JSX, ReactNode } from 'react';

// What a row of the glass wallet unfolds below itself. Every such row uses it, so all of them open and close with one
// duration and one curve (wallet-glass.css, .passkey-reveal), and at once with reduced motion. Closed, the content is
// `hidden`: out of sight, of the tab order and of screen readers.
export function GlassReveal({
  id,
  open,
  className,
  children,
}: {
  id: string;
  open: boolean;
  className?: string;
  children: ReactNode;
}): JSX.Element {
  return (
    <div id={id} hidden={!open} className="passkey-reveal">
      <div className={className}>{children}</div>
    </div>
  );
}
