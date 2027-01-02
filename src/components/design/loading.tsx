import { useEffect, useState, type JSX, type ReactNode } from 'react';
import { useDesignText } from './text';

const SLOW_AFTER = 10_000;

// A part turned into a circle; it appears 300ms after it enters the page (design.css), so a short wait shows none.
export function Spinner({ className = 'ds-spinner' }: { className?: string }): JSX.Element {
  return (
    <svg
      viewBox="0 0 24 24"
      className={className}
      fill="none"
      stroke="currentColor"
      strokeWidth="2.5"
      aria-hidden="true"
    >
      <path d="M12 3a9 9 0 109 9" strokeLinecap="round" />
    </svg>
  );
}

// The text of a wait in its live region; after ten seconds it adds that it takes longer than usual.
function LoadingText({ children }: { children?: ReactNode }): JSX.Element {
  const text = useDesignText();
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), SLOW_AFTER);
    return () => clearTimeout(timer);
  }, []);
  return (
    <span role="status">
      {children ?? text('Loading …')}
      {slow && ` ${text('This is taking longer than usual.')}`}
    </span>
  );
}

// The first load of a part: one line in its card.
export function LoadingLine({ children }: { children?: ReactNode }): JSX.Element {
  return (
    <p className="ds-loading-line">
      <LoadingText>{children}</LoadingText>
    </p>
  );
}

// The load of a whole page of which nothing is known yet.
export function PageLoading({ children }: { children?: ReactNode }): JSX.Element {
  return (
    <div className="ds-page-loading">
      <Spinner className="ds-spinner ds-spinner-large" />
      <LoadingText>{children}</LoadingText>
    </div>
  );
}

// Bars in place of a known number of lines.
export function Skeleton({ lines, children }: { lines: number; children?: ReactNode }): JSX.Element {
  return (
    <div className="ds-skeleton">
      {Array.from({ length: lines }, (_, line) => (
        <span key={line} className="ds-skeleton-line" aria-hidden="true" />
      ))}
      <span className="ds-unseen">
        <LoadingText>{children}</LoadingText>
      </span>
    </div>
  );
}
