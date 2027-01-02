import type { JSX, SVGProps } from 'react';

// The line icons of the components, each a path on a 24 × 24 grid. A page passes the path of its own icon.
export const ICONS = {
  add: 'M12 5v14M5 12h14',
  back: 'M19 12H5M11 6l-6 6 6 6',
  check: 'M5 12.5l4.5 4.5L19 7.5',
  copy: 'M9 9h10v10H9zM5 15V5h10',
  down: 'M6 9l6 6 6-6',
  download: 'M12 4v11M7 10.5l5 4.5 5-4.5M5 19.5h14',
  more: 'M5 11.5a.5.5 0 100 1 .5.5 0 000-1zM12 11.5a.5.5 0 100 1 .5.5 0 000-1zM19 11.5a.5.5 0 100 1 .5.5 0 000-1z',
  next: 'M9 6l6 6-6 6',
  failed: 'M12 3a9 9 0 100 18 9 9 0 000-18zM12 7.5v5.5M12 16.5h.01',
  info: 'M12 3a9 9 0 100 18 9 9 0 000-18zM12 11v5.5M12 7.5h.01',
  done: 'M12 3a9 9 0 100 18 9 9 0 000-18zM8 12.5l2.5 2.5L16 9.5',
  warning: 'M12 4L2.5 20h19L12 4zM12 10v4.5M12 17h.01',
  sortDown: 'M12 5v14M6 13l6 6 6-6',
  sortUp: 'M12 19V5M6 11l6-6 6 6',
};

type IconProps = Omit<SVGProps<SVGSVGElement>, 'path'> & { path: string };

export function Icon({ path, className = 'ds-icon', ...svg }: IconProps): JSX.Element {
  return (
    <svg
      viewBox="0 0 24 24"
      className={className}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      {...svg}
    >
      <path d={path} />
    </svg>
  );
}
