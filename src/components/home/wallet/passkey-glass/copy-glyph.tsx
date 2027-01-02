import { useContext, type JSX } from 'react';
import { Icon, ICONS } from '../../../design/icon';
import { GlassDesignContext } from './context';

// The sign of a copy button. Without the glass design it is the character "⧉", whose shape depends on the font that
// has it; the glass design draws it, so it is never stretched.
export function CopyGlyph(): JSX.Element {
  const glass = useContext(GlassDesignContext);
  if (!glass) return <>⧉</>;
  return <Icon path={ICONS.copy} className="passkey-copy-icon h-5 w-5" />;
}
