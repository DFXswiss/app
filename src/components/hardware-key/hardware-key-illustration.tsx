import type { JSX } from 'react';
// A plain drawing of a USB security key (own artwork, no product picture or logo). Decorative: every screen
// that shows it says in words what is needed.
export function HardwareKeyIllustration({ plugged = false }: { plugged?: boolean }): JSX.Element {
  return (
    <svg
      width="168"
      height="72"
      viewBox="0 0 168 72"
      aria-hidden="true"
      focusable="false"
      data-testid="hardware-key-illustration"
    >
      {/* connector */}
      <rect x="4" y="22" width="34" height="28" rx="2" fill="#B8C4D8" />
      <rect x="12" y="29" width="7" height="5" fill="#65728A" />
      <rect x="23" y="29" width="7" height="5" fill="#65728A" />
      {/* body */}
      <rect x="34" y="12" width="122" height="48" rx="14" fill="#072440" />
      {/* key ring hole */}
      <circle cx="140" cy="36" r="7" fill="#ffffff" />
      {/* contact plate */}
      <circle cx="94" cy="36" r="12" fill={plugged ? '#27AE60' : '#5A81BB'} />
      <circle cx="94" cy="36" r="6" fill="none" stroke="#ffffff" strokeWidth="2" />
    </svg>
  );
}
