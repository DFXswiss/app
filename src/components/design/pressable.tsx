import type { HTMLAttributes, JSX } from 'react';
import { Link } from 'react-router-dom';

// What a press does: open a page of the app (`to`), open another site (`href`) or act (`onPress`).
export interface PressTarget {
  to?: string;
  href?: string;
  onPress?: () => void;
}

export const isPressable = ({ to, href, onPress }: PressTarget): boolean => Boolean(to ?? href ?? onPress);

// The real element of a press: a link where it opens an address, else a button.
export function Pressable({
  to,
  href,
  onPress,
  disabled,
  ...element
}: PressTarget & HTMLAttributes<HTMLElement> & { disabled?: boolean }): JSX.Element {
  if (to && !disabled) return <Link to={to} onClick={onPress} {...element} />;
  if (href && !disabled) {
    return <a href={href} target="_blank" rel="noopener noreferrer" onClick={onPress} {...element} />;
  }
  return <button type="button" disabled={disabled} onClick={onPress} {...element} />;
}
