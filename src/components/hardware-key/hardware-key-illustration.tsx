import type { JSX } from 'react';

// A plain drawing of a YubiKey 5C Nano at the side of a computer, seen from the side (own artwork, no product picture
// or logo): a short USB-C plug and a tiny body with the touch contact on its end face. Plugged in, the plug is inside
// the port (drawn cut open), the body sits nearly flush at the edge and its contact glows green with a touch hint;
// otherwise the key waits in front of the port with its plug visible. Decorative: every screen that shows it says in
// words what is needed. The colours are classes of the Tailwind theme.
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
      {/* computer, cut open at its USB-C port */}
      <rect x="20" y="10" width="56" height="52" rx="6" className="fill-dfxGray-400" />
      <rect x="38" y="27" width="38" height="18" className="fill-dfxGray-500" data-testid="hardware-key-port" />
      <g transform={plugged ? undefined : 'translate(40 0)'} data-testid="hardware-key-nano">
        {/* short USB-C plug */}
        <rect x="42" y="29" width="40" height="14" rx="7" className="fill-dfxGray-600" />
        <rect x="47" y="34.5" width="26" height="3" rx="1.5" className="fill-dfxGray-800" />
        {/* tiny body */}
        <rect x="76" y="20" width="28" height="32" rx="6" className="fill-dfxBlue-800" />
        {/* touch contact on the end face */}
        <rect
          x="100"
          y="25"
          width="8"
          height="22"
          rx="4"
          className={plugged ? 'fill-dfxGreen-100' : 'fill-dfxBlue-300'}
          data-testid="hardware-key-contact"
        />
      </g>
      {plugged && (
        <g
          fill="none"
          strokeWidth="2.5"
          strokeLinecap="round"
          className="stroke-dfxGreen-100"
          data-testid="hardware-key-touch"
        >
          <path d="M116 29 a8 8 0 0 1 0 14" />
          <path d="M123 24 a14 14 0 0 1 0 24" />
        </g>
      )}
    </svg>
  );
}
