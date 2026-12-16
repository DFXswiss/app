import type { JSX } from 'react';

// The symbols of the trade screens, drawn as SVG (no characters as symbols). All decorative: the control that holds
// one carries its name.
const STROKE = {
  fill: 'none',
  stroke: 'currentColor',
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
};

export function ChevronDownIcon(): JSX.Element {
  return (
    <svg
      aria-hidden="true"
      className="wtk-chevron"
      width="18"
      height="18"
      viewBox="0 0 24 24"
      {...STROKE}
      strokeWidth="2"
    >
      <path d="M6 9l6 6 6-6" />
    </svg>
  );
}

export function ArrowDownIcon(): JSX.Element {
  return (
    <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" {...STROKE} strokeWidth="2">
      <path d="M12 5v14M6 13l6 6 6-6" />
    </svg>
  );
}

export function CopyIcon(): JSX.Element {
  return (
    <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" {...STROKE} strokeWidth="1.75">
      <path d="M9 9h10v10H9zM5 15V5h10" />
    </svg>
  );
}

export function CheckIcon({ size = 20, strokeWidth = 2 }: { size?: number; strokeWidth?: number }): JSX.Element {
  return (
    <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" {...STROKE} strokeWidth={strokeWidth}>
      <path d="M5 12.5l4.5 4.5L19 7.5" />
    </svg>
  );
}

export function InfoIcon(): JSX.Element {
  return (
    <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" {...STROKE} stroke="#124370" strokeWidth="1.75">
      <circle cx="12" cy="12" r="9" />
      <path d="M12 11v5M12 8h.01" />
    </svg>
  );
}

export function SwapIcon(): JSX.Element {
  return (
    <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" {...STROKE} strokeWidth="1.75">
      <path d="M7 4L4 7l3 3M4 7h13M17 20l3-3-3-3M20 17H7" />
    </svg>
  );
}
