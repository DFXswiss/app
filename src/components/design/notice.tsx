import type { JSX, ReactNode } from 'react';
import { Icon, ICONS } from './icon';

const KINDS = {
  info: { icon: ICONS.info, role: undefined },
  warning: { icon: ICONS.warning, role: undefined },
  error: { icon: ICONS.failed, role: 'alert' },
  success: { icon: ICONS.done, role: 'status' },
};

// A message that stays at the place it is about. With `children` the title is its heading.
export function Notice({
  kind = 'info',
  title,
  action,
  onCard = false,
  children,
}: {
  kind?: keyof typeof KINDS;
  title: ReactNode;
  // A text button below the text.
  action?: ReactNode;
  // An info notice on a white card needs another ground to be seen.
  onCard?: boolean;
  children?: ReactNode;
}): JSX.Element {
  const { icon, role } = KINDS[kind];
  return (
    <div role={role} className={`ds-notice ds-notice-${kind}${onCard ? ' ds-notice-on-card' : ''}`}>
      <Icon path={icon} />
      <div className="ds-notice-body">
        <p className={children ? 'ds-notice-title ds-notice-heading' : 'ds-notice-title'}>{title}</p>
        {children && <div className="ds-notice-text">{children}</div>}
        {action}
      </div>
    </div>
  );
}

// One or two words for a state. It cannot be pressed. `onGround`: not on a card, as in the header of a staff page.
export function Badge({
  tone = 'neutral',
  onGround = false,
  children,
}: {
  tone?: 'neutral' | 'warning' | 'danger' | 'success';
  onGround?: boolean;
  children: ReactNode;
}): JSX.Element {
  return <span className={`ds-badge ds-badge-${tone}${onGround ? ' ds-badge-on-ground' : ''}`}>{children}</span>;
}
