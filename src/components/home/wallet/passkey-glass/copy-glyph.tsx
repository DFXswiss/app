import { useContext, type JSX } from 'react';
import { GlassDesignContext } from './context';

// The sign of a copy button. Without the glass design it is the character "⧉", whose shape depends on the font that
// has it; the glass design draws it, so it is never stretched.
export function CopyGlyph(): JSX.Element {
  const glass = useContext(GlassDesignContext);
  if (!glass) return <>⧉</>;
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      className="passkey-copy-icon h-5 w-5"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M9 9h10v10H9zM5 15V5h10" />
    </svg>
  );
}
