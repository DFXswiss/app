import { useId, useState, type JSX, type ReactNode } from 'react';
import { CopyGlyph } from './copy-glyph';
import { GlassReveal } from './reveal';

// The parts of the glass wallet's pages: rows with an icon tile, folds and values with a copy control.

const CHEVRON_RIGHT = 'M9 6l6 6-6 6';
const CHEVRON_DOWN = 'M6 9l6 6 6-6';

export function GlassIcon({ path, className = 'h-6 w-6' }: { path: string; className?: string }): JSX.Element {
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
    >
      <path d={path} />
    </svg>
  );
}

// One row of a white card: icon tile, title and a gray line. With onOpen the whole row is a button with a chevron; `end`
// is a control at the right of a row that only says something. The parts are inline elements, as a button holds them.
export function GlassRow({
  icon,
  title,
  sub,
  end,
  onOpen,
  children,
}: {
  icon: string;
  title: ReactNode;
  sub?: ReactNode;
  end?: ReactNode;
  onOpen?: () => void;
  children?: ReactNode;
}): JSX.Element {
  const content = (
    <>
      <span className="passkey-row-tile">
        <GlassIcon path={icon} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-base font-medium [overflow-wrap:anywhere]">{title}</span>
        {sub && <span className="block text-sm text-dfxGray-800">{sub}</span>}
        {children}
      </span>
    </>
  );
  return onOpen ? (
    <button type="button" className="passkey-row" onClick={onOpen}>
      {content}
      <GlassIcon path={CHEVRON_RIGHT} className="h-[18px] w-[18px] shrink-0" />
    </button>
  ) : (
    <div className="passkey-row">
      {content}
      {end}
    </div>
  );
}

// A part of a card that opens below its own line. Its content stays out of the page until it is opened.
export function GlassDisclosure({
  title,
  sub,
  open: held = false,
  children,
}: {
  title: string;
  sub?: string;
  // Holds it open: something inside waits for the customer.
  open?: boolean;
  children: ReactNode;
}): JSX.Element {
  const id = useId();
  const [chosen, setChosen] = useState(false);
  const open = held || chosen;
  return (
    <div className="passkey-disclosure">
      <button type="button" aria-expanded={open} aria-controls={id} onClick={() => setChosen(!open)}>
        <span className="min-w-0 flex-1">
          <span className="block text-base font-semibold">{title}</span>
          {sub && <span className="block text-sm text-dfxGray-800">{sub}</span>}
        </span>
        <GlassIcon path={CHEVRON_DOWN} className="passkey-turn h-5 w-5 shrink-0" />
      </button>
      <GlassReveal id={id} open={open} late>
        {children}
      </GlassReveal>
    </div>
  );
}

// The copy icon at the right of a value; it has no surface of its own.
export function CopyIconButton({
  name,
  onCopy,
  disabled = false,
}: {
  name: string;
  onCopy: () => void;
  disabled?: boolean;
}): JSX.Element {
  return (
    <button type="button" className="passkey-icon-button" aria-label={name} disabled={disabled} onClick={onCopy}>
      <CopyGlyph />
    </button>
  );
}
