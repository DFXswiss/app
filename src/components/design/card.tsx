import { Children, useLayoutEffect, useRef, type JSX, type ReactNode, type RefObject } from 'react';

// The white block for one subject. `hero`: the one card of a page that shows a balance.
export function Card({ hero = false, children }: { hero?: boolean; children: ReactNode }): JSX.Element {
  return <div className={hero ? 'ds-card ds-card-hero' : 'ds-card'}>{children}</div>;
}

// An amount that is longer than its line stands in the size of a title, so it stays in one piece. It is measured after
// every render, with a new width of the line, and once the fonts are there.
function useFittingAmount(): RefObject<HTMLSpanElement | null> {
  const ref = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const amount = ref.current as HTMLElement;
    const fit = () => {
      amount.classList.remove('ds-amount-small');
      amount.classList.toggle('ds-amount-small', amount.scrollWidth > amount.clientWidth);
    };
    fit();
    const widths = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(fit);
    // The label is as wide as the line. The line itself gets another height here, which the browser reports as an error.
    widths?.observe(amount.parentElement?.previousElementSibling as Element);
    const fonts = document.fonts as FontFaceSet | undefined;
    fonts?.addEventListener('loadingdone', fit);
    return () => {
      widths?.disconnect();
      fonts?.removeEventListener('loadingdone', fit);
    };
  });
  return ref;
}

// The one amount a page is about, with its label, its unit and a line of detail; in a card.
export function Amount({
  label,
  value,
  unit,
  detail,
}: {
  label: ReactNode;
  value: ReactNode;
  unit: ReactNode;
  detail?: ReactNode;
}): JSX.Element {
  const amount = useFittingAmount();
  return (
    <div>
      <p className="ds-amount-label">{label}</p>
      <p className="ds-amount-line">
        <span ref={amount} className="ds-amount">
          {value}
        </span>
        <span className="ds-amount-unit">{unit}</span>
      </p>
      {detail && <p className="ds-amount-detail">{detail}</p>}
    </div>
  );
}

// Rows of one kind in one card, with a line between them.
export function Rows({ label, children }: { label?: string; children: ReactNode }): JSX.Element {
  return (
    <ul className="ds-card ds-rows" aria-label={label}>
      {Children.toArray(children).map((row, index) => (
        <li key={index}>{row}</li>
      ))}
    </ul>
  );
}

// The card of a list without entries: what will appear here and, where possible, how to start.
export function EmptyState({ children, action }: { children: ReactNode; action?: ReactNode }): JSX.Element {
  return (
    <div className="ds-card ds-empty">
      <p>{children}</p>
      {action}
    </div>
  );
}
