import type { JSX } from 'react';
import { BLOCK_ICONS, LineIcon, type LineIconProps } from '../home/wallet/passkey-glass/blocks';

// The line icons of the components, each a path on a 24 × 24 grid. A page passes the path of its own icon.
export const ICONS = {
  ...BLOCK_ICONS,
  add: 'M12 5v14M5 12h14',
  back: 'M19 12H5M11 6l-6 6 6 6',
  download: 'M12 4v11M7 10.5l5 4.5 5-4.5M5 19.5h14',
  more: 'M5 11.5a.5.5 0 100 1 .5.5 0 000-1zM12 11.5a.5.5 0 100 1 .5.5 0 000-1zM19 11.5a.5.5 0 100 1 .5.5 0 000-1z',
  failed: 'M12 3a9 9 0 100 18 9 9 0 000-18zM12 7.5v5.5M12 16.5h.01',
  info: 'M12 3a9 9 0 100 18 9 9 0 000-18zM12 11v5.5M12 7.5h.01',
  done: 'M12 3a9 9 0 100 18 9 9 0 000-18zM8 12.5l2.5 2.5L16 9.5',
  warning: 'M12 4L2.5 20h19L12 4zM12 10v4.5M12 17h.01',
  sortDown: 'M12 5v14M6 13l6 6 6-6',
  sortUp: 'M12 19V5M6 11l6-6 6 6',
};

export function Icon({ className = 'ds-icon', ...icon }: LineIconProps): JSX.Element {
  return <LineIcon {...icon} className={className} />;
}
