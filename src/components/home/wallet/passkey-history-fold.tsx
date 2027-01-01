import { useEffect, useId, useRef, type JSX, type ReactNode } from 'react';
import { useSettingsContext } from '../../../contexts/settings.context';
import { GlassIcon } from './passkey-glass/page-parts';
import { GlassReveal } from './passkey-glass/reveal';

// Whether the history of the glass home page is open. The caller keeps it: it is closed on every arrival at the home
// page except on the way back from a transaction (historyLeftOpen of passkey-desk.tsx), in page memory only.
export interface HistoryFold {
  open: boolean;
  onToggle: () => void;
}

// As long as the panel unfolds (--glass-fold-duration of wallet-glass.css), with a margin for the last frame.
const FOLLOW_MS = 500;

// The history of the glass home page: one centred line that unfolds the list below it. While the list opens the page
// follows, only as far as the list would otherwise lie under the dock, and stops as soon as the customer scrolls. Where
// the customer asks for less motion the list is open at once, so the page moves at most once.
export default function PasskeyHistoryFold({
  open,
  onToggle,
  children,
}: HistoryFold & { children: ReactNode }): JSX.Element {
  const { translate } = useSettingsContext();
  const section = useRef<HTMLElement>(null);
  const shown = useRef(open);
  const panel = useId();

  useEffect(() => {
    if (shown.current === open) return;
    shown.current = open;
    if (!open) return;
    const start = performance.now();
    const once = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    let frame = requestAnimationFrame(function follow() {
      section.current?.scrollIntoView?.({ block: 'nearest' });
      if (!once && performance.now() - start < FOLLOW_MS) frame = requestAnimationFrame(follow);
    });
    const stop = () => cancelAnimationFrame(frame);
    // Every way to scroll: the wheel, a finger or the scrollbar, the keyboard.
    const ways = ['wheel', 'touchstart', 'pointerdown', 'keydown'];
    ways.forEach((way) => window.addEventListener(way, stop, { passive: true }));
    return () => {
      stop();
      ways.forEach((way) => window.removeEventListener(way, stop));
    };
  }, [open]);

  return (
    <section ref={section} className="passkey-history-fold" aria-label={translate('screens/home', 'History')}>
      <h2>
        <button type="button" aria-expanded={open} aria-controls={panel} onClick={onToggle}>
          <GlassIcon path="M6 9l6 6 6-6" className="passkey-turn h-5 w-5 shrink-0" />
          {translate('screens/home', 'History')}
        </button>
      </h2>
      <GlassReveal id={panel} open={open}>
        {children}
      </GlassReveal>
    </section>
  );
}
