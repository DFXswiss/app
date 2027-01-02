import type { ComponentPropsWithRef, JSX, MouseEvent } from 'react';
import { Icon } from './icon';
import { Spinner } from './loading';

type NativeButton = Omit<ComponentPropsWithRef<'button'>, 'className'>;

// While its action runs, a button keeps its place, its name and the focus, and ignores further presses.
function press(loading: boolean, onClick: NativeButton['onClick']) {
  return (event: MouseEvent<HTMLButtonElement>) => {
    if (loading) event.preventDefault();
    else onClick?.(event);
  };
}

export interface ButtonProps extends NativeButton {
  kind?: 'primary' | 'secondary' | 'danger' | 'text';
  // 44px and as wide as its label: within a card or a row, in a filter bar and on staff pages.
  small?: boolean;
  loading?: boolean;
  icon?: string;
}

export function Button({
  kind = 'primary',
  small = false,
  loading = false,
  icon,
  type = 'button',
  onClick,
  children,
  ...button
}: ButtonProps): JSX.Element {
  // The spinner takes the place of the icon; without one it takes its room from the padding, so the width stays.
  const needsRoom = small && loading && !icon && kind !== 'text';
  const size = small ? ` ds-button-small${needsRoom ? ' ds-button-room' : ''}` : '';
  return (
    <button
      type={type}
      className={`ds-button ds-button-${kind}${size}`}
      aria-busy={loading || undefined}
      onClick={press(loading, onClick)}
      {...button}
    >
      {loading ? <Spinner /> : icon && <Icon path={icon} />}
      <span>{children}</span>
    </button>
  );
}

export interface IconButtonProps extends Omit<NativeButton, 'children'> {
  label: string;
  icon: string;
  loading?: boolean;
  // The round button that lies on the ground: the way back and the one action of a page's header.
  raised?: boolean;
}

export function IconButton({
  label,
  icon,
  loading = false,
  raised = false,
  type = 'button',
  onClick,
  ...button
}: IconButtonProps): JSX.Element {
  return (
    <button
      type={type}
      className={raised ? 'ds-icon-button ds-icon-button-raised' : 'ds-icon-button'}
      aria-label={label}
      aria-busy={loading || undefined}
      onClick={press(loading, onClick)}
      {...button}
    >
      {loading ? <Spinner /> : <Icon path={icon} />}
    </button>
  );
}
