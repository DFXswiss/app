import type { JSX, ReactNode, Ref } from 'react';

// The building blocks of the passkey wallet's support pages, in the form of the wallet settings
// (passkey-settings-sheet.tsx): rows of 60px in a grey card, a white icon of 40x40, a chevron, and the wallet's buttons.

// The stroke paths of the icons; support is the one of the settings, the others are drawn in the same way.
export const SUPPORT_ICONS = {
  support: 'M12 3a9 9 0 110 18 9 9 0 010-18zM9.5 9.5a2.5 2.5 0 114 2c-1 .6-1.5 1.2-1.5 2.5M12 17h.01',
  write: 'M4 20h4L19 9l-4-4L4 16zM13 7l4 4',
  bug: 'M12 4l9 16H3zM12 10v4M12 17h.01',
  id: 'M3 6h18v12H3zM8.5 10a1.5 1.5 0 110 3 1.5 1.5 0 010-3zM6 16c.5-1.2 1.4-1.8 2.5-1.8s2 .6 2.5 1.8M14 10h4M14 13.5h4',
  clip: 'M20 11l-8.5 8.5a5 5 0 01-7-7L13 4a3.5 3.5 0 015 5l-8.5 8.5a2 2 0 01-3-3L14 7',
  file: 'M6 3h8l4 4v14H6zM14 3v4h4M9 12h6M9 16h4',
  mail: 'M3 6h18v12H3zM3 7l9 7 9-7',
  x: 'M6 6l12 12M18 6L6 18',
  chevron: 'M9 6l6 6-6 6',
  external: 'M14 4h6v6M20 4l-9 9M10 5H5v14h14v-5',
  check: 'M5 12.5l4.5 4.5L19 7.5',
  up: 'M12 19V5M6 11l6-6 6 6',
};

export function SupportSvg({
  path,
  size = 20,
  stroke = 1.75,
  className = '',
}: {
  path: string;
  size?: number;
  stroke?: number;
  className?: string;
}): JSX.Element {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      width={size}
      height={size}
      className={`shrink-0 ${className}`}
      fill="none"
      stroke="currentColor"
      strokeWidth={stroke}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={path} />
    </svg>
  );
}

// The white tile of 40x40 that starts a row.
export function SupportIcon({ path }: { path?: string }): JSX.Element {
  return (
    <span className="grid h-10 w-10 shrink-0 place-items-center rounded-[12px] bg-white text-dfxBlue-800">
      {path && <SupportSvg path={path} />}
    </span>
  );
}

export function SupportChevron({ external = false }: { external?: boolean }): JSX.Element {
  return (
    <SupportSvg
      path={external ? SUPPORT_ICONS.external : SUPPORT_ICONS.chevron}
      size={18}
      stroke={2}
      className="text-dfxBlue-400"
    />
  );
}

// The state of a ticket: open (green) or closed (white, or grey in the page bar).
export function SupportBadge({
  closed,
  label,
  inBar = false,
}: {
  closed: boolean;
  label: string;
  inBar?: boolean;
}): JSX.Element {
  const look = closed
    ? `${inBar ? 'bg-dfxGray-300' : 'bg-white'} text-dfxBlue-400`
    : 'bg-dfxGreen-50 text-dfxGreen-300';
  return (
    <span
      className={`passkey-support-badge inline-flex shrink-0 whitespace-nowrap rounded-[6px] px-2 py-1 text-xs font-semibold leading-[1.33] ${look}`}
    >
      {label}
    </span>
  );
}

// passkey-support-card: inside the wallet shell its rows keep their focus ring inside the card (wallet-transfer.css).
export const SUPPORT_CARD = 'passkey-support-card overflow-hidden rounded-[16px] bg-dfxGray-300';
// A row of a card; the rows after the first carry a line on top.
export const SUPPORT_ROW =
  'flex min-h-[60px] w-full items-center gap-3 border-0 border-dfxGray-400 px-4 py-3 text-left text-dfxBlue-800 no-underline [&+*]:border-t focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-dfxBlue-800 disabled:cursor-not-allowed';
export const SUPPORT_ROW_TEXT = 'min-w-0 flex-1 text-base font-medium leading-[1.5]';
export const SUPPORT_ROW_SUB = 'block text-sm font-normal leading-[1.43] text-dfxBlue-400';
export const SUPPORT_SECTION = 'mb-[10px] mt-7 text-[20px] font-bold leading-[1.3]';
// A field with its label and hint: one white card in the glass design (passkey-step-card, wallet-glass.css); without it
// the block only keeps the distance its label had.
export const SUPPORT_FIELD = 'passkey-support-field passkey-step-card mt-5';
export const SUPPORT_LABEL = 'mb-2 mt-5 block text-sm font-semibold leading-[1.43] text-dfxBlue-800 first:mt-0';
// The red border of a refused field must win over the wallet shell's rule that gives every border-dfxGray-500 the
// wallet's line colour (wallet-design.css, same specificity, later in the cascade).
export const SUPPORT_INPUT =
  'block w-full rounded-[12px] border border-dfxGray-500 bg-white px-[14px] py-3 text-base leading-[1.5] text-dfxBlue-800 placeholder:text-dfxGray-800 placeholder:opacity-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-dfxBlue-800 aria-[invalid=true]:!border-dfxRedBlue-400 disabled:bg-dfxGray-300';
export const SUPPORT_HELP = 'mt-2 text-sm leading-[1.43] text-dfxGray-800';
export const SUPPORT_ERROR = 'mt-2 text-sm font-semibold leading-[1.43] text-dfxRedBlue-400';
export const SUPPORT_NOTICE = 'rounded-[16px] bg-dfxBlue-100 px-4 py-3 text-sm leading-[1.43]';
export const SUPPORT_DANGER =
  'rounded-[16px] bg-[#f7ecef] px-4 py-3 text-sm font-semibold leading-[1.43] text-dfxRedBlue-400';
// The main button: the wallet's accent blue (--wallet-accent of wallet-design.css), which the theme has no name for.
export const SUPPORT_BUTTON =
  'flex min-h-[52px] w-full items-center justify-center gap-[10px] rounded-[12px] border-0 bg-[#1e6ef7] px-4 text-base font-semibold text-white shadow-[0_8px_20px_rgba(30,110,247,0.2)] hover:bg-[#0b57cf] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-dfxBlue-800 disabled:cursor-not-allowed disabled:bg-dfxGray-400 disabled:text-dfxGray-800 disabled:shadow-none';
// The same button while it sends: it keeps its colour.
export const SUPPORT_BUTTON_BUSY = 'disabled:!bg-[#1e6ef7] disabled:!text-white';
export const SUPPORT_BUTTON_SECOND =
  'flex min-h-[52px] w-full items-center justify-center rounded-[12px] border border-dfxGray-500 bg-white px-4 text-base font-semibold text-dfxBlue-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-dfxBlue-800 disabled:cursor-not-allowed disabled:text-dfxGray-800';
export const SUPPORT_ICON_BUTTON =
  'grid h-11 w-11 shrink-0 place-items-center rounded-[12px] border-0 text-dfxBlue-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-dfxBlue-800 disabled:cursor-not-allowed disabled:text-dfxGray-800';

// The frame of a support page below the wallet's page bar: the content scrolls, the foot (the main button, the chat's
// input line) stays visible below it on every screen height, also while the on-screen keyboard takes a part of it.
const SUPPORT_FOOT = 'bg-white px-5 pb-[max(20px,calc(env(safe-area-inset-bottom)+4px))] pt-3';
// The foot of the chat: its input line, under a line.
export const SUPPORT_COMPOSER =
  'border-t border-dfxGray-400 bg-white px-3 pb-[max(12px,calc(env(safe-area-inset-bottom)+4px))] pt-2';

export function SupportFrame({
  children,
  foot,
  footClassName = SUPPORT_FOOT,
  body,
}: {
  children: ReactNode;
  foot?: ReactNode;
  footClassName?: string;
  // Props of the scrolling part (the chat keeps a handle on it).
  body?: { ref?: Ref<HTMLDivElement>; onScroll?: () => void };
}): JSX.Element {
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="wallet-support-frame">
      <div
        ref={body?.ref}
        onScroll={body?.onScroll}
        className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden px-5 pb-6 pt-3"
      >
        {children}
      </div>
      {foot && <div className={`shrink-0 ${footClassName}`}>{foot}</div>}
    </div>
  );
}

// The rows of a card while its content loads: they stand still (no animation).
export function SupportPlaceholderRows({ label, rows = 2 }: { label: string; rows?: number }): JSX.Element {
  return (
    <div className={SUPPORT_CARD} aria-busy="true" aria-label={label} role="status">
      {Array.from({ length: rows }, (_, index) => (
        <div key={index} className={SUPPORT_ROW}>
          <SupportIcon />
          <span className="flex-1">
            <span className="block h-[14px] w-[55%] rounded-[6px] bg-[#e2e6ec]" />
            <span className="mt-2 block h-[14px] w-[80%] rounded-[6px] bg-[#e2e6ec]" />
          </span>
        </div>
      ))}
    </div>
  );
}
