import type { ReactNode } from 'react';
import PasskeyDfxLogo from './passkey-dfx-logo';
import { PASSKEY_CARD_BACKGROUND } from './passkey-wallet-card';

// Outside the sign-in card (the layout without the standalone design) the host layout adds 20px and a
// 56px bar. Pulling the column back by that padding keeps the 20px gutters. Below 640px the column is
// only as tall as its content, and the buttons sit 24px under that content. From 640px the column stays
// content-sized, 560px at most, with the desktop spacing.
// Inside the sign-in card of the standalone design the card already frames the column: no pull-back and
// no own gutters there ([.dfx-wallet-auth-content_&] variants; Tailwind needs them written out), so the
// column stays centred in the card.
const SHELL =
  '-mt-5 flex w-[calc(100%+2.5rem)] flex-col text-dfxBlue-800 sm:-mb-5 sm:h-auto sm:min-h-0 sm:flex-none [.dfx-wallet-auth-content_&]:mt-0 [.dfx-wallet-auth-content_&]:w-full sm:[.dfx-wallet-auth-content_&]:mb-0';
const COLUMN =
  'mx-auto flex w-full min-w-0 max-w-[560px] flex-col [font-family:var(--passkey-font)] [will-change:opacity] sm:flex-none';
const BOTTOM = 'grid w-full gap-2 px-5 pt-6 sm:pt-5 [.dfx-wallet-auth-content_&]:px-0';
const GROW = {
  start: 'grid content-start gap-6 px-5 pt-6 sm:flex-none [.dfx-wallet-auth-content_&]:px-0',
  signup: 'grid content-start gap-5 px-5 pt-5 sm:flex-none [.dfx-wallet-auth-content_&]:px-0',
  preparing:
    'grid content-start justify-items-center gap-4 px-5 pt-8 sm:flex-none sm:content-start [.dfx-wallet-auth-content_&]:px-0',
};

const PRIMARY_BUTTON =
  'inline-flex min-h-[52px] w-full items-center justify-center gap-2 hyphens-auto break-words rounded-[12px] border-0 bg-dfxBlue-800 px-4 py-2 text-center text-base font-normal leading-[1.5] text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2';
const SECONDARY_BUTTON =
  'inline-flex min-h-[52px] w-full items-center justify-center gap-2 hyphens-auto break-words rounded-[12px] border border-dfxGray-500 bg-white px-4 py-2 text-center text-base font-normal leading-[1.5] text-dfxBlue-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2';

// Fingerprint outline icon "finger-print" from Heroicons (https://heroicons.com), MIT License, Copyright (c) Tailwind Labs, Inc.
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
      <path d="M7.864 4.243A7.5 7.5 0 0 1 19.5 10.5c0 2.92-.556 5.709-1.568 8.268M5.742 6.364A7.465 7.465 0 0 0 4.5 10.5a7.464 7.464 0 0 1-1.15 3.993m1.989 3.559A11.209 11.209 0 0 0 8.25 10.5a3.75 3.75 0 1 1 7.5 0c0 .527-.021 1.049-.064 1.565M12 10.5a14.94 14.94 0 0 1-3.6 9.75m6.633-4.596a18.666 18.666 0 0 1-2.485 5.33" />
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
        <span className="grid h-12 w-12 shrink-0 place-items-center">
          <PasskeyGlyph className="h-9 w-9" strokeWidth={1.75} />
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
  disabled = false,
}: {
  tone: 'primary' | 'secondary';
  label: string;
  onClick: () => void;
  icon?: boolean;
  disabled?: boolean;
}): JSX.Element {
  return (
    <button
      type="button"
      className={`${tone === 'primary' ? PRIMARY_BUTTON : SECONDARY_BUTTON} disabled:cursor-not-allowed disabled:opacity-50`}
      onClick={onClick}
      disabled={disabled}
    >
      {icon ? <PasskeyGlyph className="h-5 w-5" strokeWidth={1.75} /> : null}
      {label}
    </button>
  );
}

// `back` is the step's way back, at the top left (CONTRIBUTING.md, "Navigation: the way back"); a step without one is
// the start of the wallet's sign-in, or a running ceremony that only Cancel (an action of its own) gives up.
export function PasskeyFlowFrame({
  variant,
  children,
  actions,
  back,
}: {
  variant: keyof typeof GROW;
  children: ReactNode;
  actions: ReactNode;
  back?: { label: string; onClick: () => void };
}): JSX.Element {
  return (
    <div className={SHELL}>
      <div className={COLUMN} data-testid="passkey-flow" data-variant={variant}>
        {back ? (
          <div className="flex px-3 pt-2 [.dfx-wallet-auth-content_&]:px-0" data-testid="passkey-flow-back">
            <button
              type="button"
              className="grid h-11 w-11 place-items-center rounded-[12px] focus-visible:outline focus-visible:outline-2"
              aria-label={back.label}
              onClick={back.onClick}
            >
              <svg
                aria-hidden="true"
                viewBox="0 0 24 24"
                className="h-[18px] w-[18px]"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M15 6l-6 6 6 6" />
              </svg>
            </button>
          </div>
        ) : null}
        {/* Named for the layout checks of the visual gate (e2e/helpers/passkey-spec.ts), which must not depend on
            whether the back row comes first. */}
        <div className={GROW[variant]} data-testid="passkey-flow-content">
          {children}
        </div>
        <div
          className={BOTTOM}
          style={{ paddingBottom: 'max(24px, env(safe-area-inset-bottom))' }}
          data-testid="passkey-flow-actions"
        >
          {actions}
        </div>
      </div>
    </div>
  );
}
