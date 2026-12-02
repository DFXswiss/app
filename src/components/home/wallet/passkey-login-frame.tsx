import type { ReactNode } from 'react';
import PasskeyDfxLogo from './passkey-dfx-logo';
import { PASSKEY_CARD_BACKGROUND } from './passkey-wallet-card';

// The host layout already adds 20px and a 56px bar. Pulling the column back by that padding, and
// keeping it at least the viewport under the bar, puts the prototype's 20px gutters and bottom
// buttons on the phone. min-height (not a fixed height) lets the on-screen keyboard scroll the
// field and the buttons instead of cropping them. From 640px the column is content-sized, 560px
// at most, so the buttons sit under the copy the way the desktop prototype does.
const SHELL =
  '-mt-5 flex w-[calc(100%+2.5rem)] min-h-[calc(100dvh-3.5rem)] flex-1 flex-col text-dfxBlue-800 sm:-mb-5 sm:h-auto sm:min-h-0 sm:flex-none';
const COLUMN = 'mx-auto flex w-full min-w-0 max-w-[560px] flex-1 flex-col [font-family:var(--passkey-camera-font)] [will-change:opacity] sm:flex-none';
const BOTTOM =
  'grid w-full gap-2 bg-[linear-gradient(180deg,rgba(255,255,255,0),#ffffff_24%)] px-5 pt-4 sm:bg-none sm:pt-5';
const GROW = {
  start: 'grid flex-1 content-start gap-6 px-5 pb-8 pt-6 sm:flex-none sm:pb-0',
  signup: 'grid flex-1 content-start gap-5 px-5 pb-8 pt-5 sm:flex-none sm:pb-0',
  preparing: 'grid flex-1 content-center justify-items-center gap-4 px-5 pb-8 pt-8 sm:flex-none sm:content-start sm:pb-0',
};

const PRIMARY_BUTTON =
  'inline-flex min-h-[52px] w-full items-center justify-center gap-2 hyphens-auto break-words rounded-[12px] border-0 bg-dfxBlue-800 px-4 py-2 text-center text-base font-normal leading-[1.5] text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2';
const SECONDARY_BUTTON =
  'inline-flex min-h-[52px] w-full items-center justify-center gap-2 hyphens-auto break-words rounded-[12px] border border-dfxGray-500 bg-white px-4 py-2 text-center text-base font-normal leading-[1.5] text-dfxBlue-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2';

export function PasskeyGlyph({ className, strokeWidth }: { className: string; strokeWidth: number }): JSX.Element {
  return (
    <svg
      viewBox="0 0 24 24"
      className={className}
      aria-hidden="true"
      focusable="false"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M12 11v3" />
      <path d="M8.5 8.8A4.5 4.5 0 0116.5 11.5c0 2.6-.5 4.8-1.4 6.6" />
      <path d="M7.6 12c0 2.3-.4 4.2-1.2 5.8" />
      <path d="M12 7a5 5 0 00-5 4" />
      <path d="M5.3 6.4A8.5 8.5 0 0120.5 11.5c0 1.6-.2 3.2-.5 4.6" />
      <path d="M10.2 14.5c0 2-.4 3.8-1.2 5.3" />
      <path d="M13.8 14.6c0 2.1-.3 4-1 5.6" />
    </svg>
  );
}

export function PasskeyMiniCard({
  testId,
  idPrefix,
  walletLabel,
  name,
}: {
  testId: string;
  idPrefix: string;
  walletLabel: string;
  name: string;
}): JSX.Element {
  return (
    <div
      data-testid={testId}
      aria-hidden="true"
      className="relative overflow-hidden rounded-[20px] px-5 pb-5 pt-4 text-left text-white shadow-[0_3px_20px_-10px_rgba(0,0,0,0.25),0_12px_32px_rgba(7,36,64,0.14)]"
      style={{ background: `${PASSKEY_CARD_BACKGROUND.backgroundImage} center / cover` }}
    >
      <div className="flex items-center gap-3 text-lg font-semibold leading-[1.5]">
        <PasskeyDfxLogo className="h-5 w-auto" idPrefix={idPrefix} />
        <span className="h-4 w-px bg-white/20" />
        {walletLabel}
      </div>
      <div className="mt-8 flex items-end justify-between gap-3 sm:mt-3">
        <span className="min-w-0 truncate text-[18px] font-semibold">{name}</span>
        <span className="grid h-12 w-12 shrink-0 place-items-center rounded-full border border-white/20 bg-white/10">
          <PasskeyGlyph className="h-7 w-7" strokeWidth={1.6} />
        </span>
      </div>
    </div>
  );
}

export function PasskeyFlowNotice({
  title,
  body,
  tone = 'info',
}: {
  title?: string;
  body: string;
  tone?: 'info' | 'danger';
}): JSX.Element {
  return (
    <div
      data-testid={tone === 'info' ? 'passkey-login-notice' : undefined}
      role={tone === 'danger' ? 'alert' : undefined}
      className={`grid grid-cols-[auto_1fr] items-start gap-3 rounded-[16px] p-4 text-left text-sm leading-[1.43] ${tone === 'danger' ? 'bg-[#f7ecef] text-dfxRedBlue-400' : 'bg-[#eef2f8] text-dfxBlue-800'}`}
    >
      <svg
        viewBox="0 0 24 24"
        className="h-5 w-5 shrink-0"
        aria-hidden="true"
        focusable="false"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M12 3a9 9 0 110 18 9 9 0 010-18zM12 8v5M12 16h.01" />
      </svg>
      <p>
        {title && <span className="mb-1 block text-base font-semibold leading-[1.5]">{title}</span>}
        {body}
      </p>
    </div>
  );
}

export function PasskeyFlowButton({
  tone,
  label,
  onClick,
  icon,
}: {
  tone: 'primary' | 'secondary';
  label: string;
  onClick: () => void;
  icon?: boolean;
}): JSX.Element {
  return (
    <button type="button" className={tone === 'primary' ? PRIMARY_BUTTON : SECONDARY_BUTTON} onClick={onClick}>
      {icon ? <PasskeyGlyph className="h-5 w-5" strokeWidth={1.75} /> : null}
      {label}
    </button>
  );
}

export function PasskeyFlowFrame({
  variant,
  children,
  actions,
}: {
  variant: keyof typeof GROW;
  children: ReactNode;
  actions: ReactNode;
}): JSX.Element {
  return (
    <div className={SHELL}>
      <div className={COLUMN} data-testid="passkey-flow" data-variant={variant}>
        <div className={GROW[variant]}>{children}</div>
        <div className={BOTTOM} style={{ paddingBottom: 'max(24px, env(safe-area-inset-bottom))' }}>
          {actions}
        </div>
      </div>
    </div>
  );
}
