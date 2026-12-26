import type { JSX } from 'react';

// The passkey icon of the wallet's sign-in and of the passkey tile on /login. A file of its own, so the start screen
// (home.screen.tsx, in the entry chunk) takes only this icon and not the sign-in frame with the wallet card.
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
